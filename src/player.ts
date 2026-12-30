import { unpack, Played, type Batch, type Filters } from './batches'
import { create } from 'zustand'
import { call, useApp } from './state'
import { notify } from './ui'
import { retryNetwork, waitForConnection } from './reconnect'
import { link, playSource, release, type Link } from './stream'
export type Track = {
  id: string
  title: string
  artist: string
  cover: string[]
  seconds: number
  rotor?: { session: string; batch: string }
}
export type Card = {
  id: string
  kind: 'playlist' | 'artist' | 'album'
  title: string
  cover: string[]
}
export type Page = { tracks: Track[]; cards: Card[]; ids: string[] }
export type Entry = Track | string
export const query = (query: object) => call<Page>('catalog', { query })
export const key = (e: Entry) => (typeof e === 'string' ? e : e.id)
export const time = (n: number) =>
  Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')
export const usePlayer = create(() => ({
  current: null as Track | null,
  playing: false,
  loading: false,
  reconnecting: false,
  waveRetry: false,
  hasQueue: false,
  position: 0,
  duration: 0,
  repeat: 0,
  shuffle: false,
  muted: false,
  likes: [] as string[],
  dislikes: [] as string[],
  tuning: false,
  pending: [] as string[],
}))
const set = usePlayer.setState,
  get = usePlayer.getState
const audio = new Audio()
let list: Entry[] = [],
  order: number[] = [],
  index = -1,
  playback = new AbortController(),
  account = new AbortController(),
  wanted = false,
  awaitingNext = false,
  failures = 0
let warm: { id: string; date: number; promise: Promise<Link | null> } | undefined
function preload() {
  const next = list[order[index + 1]]
  if (next && key(next) !== warm?.id)
    warm = { id: key(next), date: Date.now(), promise: link(key(next)).catch(() => null) }
}
function reorder(current: number) {
  order = list.map((_, i) => i)
  if (get().shuffle) {
    order.splice(current, 1)
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[order[i], order[j]] = [order[j], order[i]]
    }
    if (list.length) order.unshift(current)
  }
  index = order.indexOf(current)
}
export function shuffle() {
  set({ shuffle: !get().shuffle })
  reorder(order[index] ?? 0)
  preload()
}
export function play(queue: Entry[], start = 0) {
  if (!queue.length) return
  cancelWave()
  filling?.controller.abort()
  filling = undefined
  set({ hasQueue: true })
  list = queue.slice()
  failures = 0
  reorder(start)
  void load(index)
}
function stopStream() {
  playback.abort()
  clock.pause()
  release(audio)
}
function reconnecting() {
  set({ reconnecting: true, loading: true, playing: false })
}
async function load(at: number, resume = false) {
  const item = list[order[at]]
  if (!item) return
  stopStream()
  awaitingNext = false
  playback = new AbortController()
  const { signal } = playback
  if (!resume) {
    finish('skip')
    set({ position: 0, duration: 0, current: null })
  }
  wanted = true
  index = at
  set({ loading: true, playing: false, reconnecting: false })
  const id = key(item)
  try {
    const track =
      get().current ??
      (typeof item === 'string'
        ? (await retryNetwork(() => query({ kind: 'tracks', ids: [item] }), signal, reconnecting))
            .tracks[0]
        : item)
    if (signal.aborted) return
    if (!track) throw Error('Трек недоступен')
    set({ current: track, duration: track.seconds })
    // Rotor and search can return a short item without any album artwork.
    // Fetch full metadata only for the current song, without delaying playback.
    if (!track.cover.length && typeof item !== 'string') {
      void query({ kind: 'tracks', ids: [id] })
        .then(({ tracks }) => {
          const cover = tracks[0]?.cover
          if (!signal.aborted && cover?.length) set({ current: { ...track, cover } })
        })
        .catch(() => {
          /* Keep the fallback icon if metadata is unavailable. */
        })
    }
    if (track.rotor) void replenish()
    let source = warm?.id === id && Date.now() - warm.date < 180000 ? await warm.promise : null
    if (signal.aborted) return
    warm = undefined
    let variant = 0,
      attempt = 0
    while (!signal.aborted) {
      source ??= await retryNetwork(() => link(id, variant), signal, reconnecting)
      const before = get().position
      const outcome = await playSource(
        audio,
        source,
        signal,
        () => get().position,
        (position) => set({ position }),
      )
      if (signal.aborted) return
      if (outcome === 'ended') {
        finish('trackFinished')
        move(1, true)
        return
      }
      clock.pause()
      release(audio)
      if (!wanted) return
      set({ loading: true, playing: false })
      if (outcome === 'network') {
        // A new URL resumes the same track. Preserve its Rotor session,
        // feedback clock and queue index even after a prolonged outage.
        reconnecting()
        if (get().position - before > 5) attempt = 0
        await waitForConnection(signal, attempt++)
        variant = 0
      } else {
        variant = source.next
      }
      source = null
    }
  } catch {
    if (!signal.aborted) skipBroken()
  }
}
function skipBroken() {
  notify('Трек недоступен · ' + (get().current?.title || 'нет потока'))
  set({ loading: false, playing: false, reconnecting: false })
  if (++failures >= 6) return
  if (index + 1 < order.length) void load(index + 1)
  else if (get().current?.rotor) move(1)
}
export function move(delta: number, ended = false) {
  if (!list.length) return
  if (!ended) cancelWave()
  const at = ended && get().repeat === 2 ? index : index + delta
  if (at >= 0 && at < order.length) void load(at)
  else if (at >= order.length && get().current?.rotor) {
    void continueWave()
  } else if (get().repeat === 1) void load(at < 0 ? order.length - 1 : 0)
  else if (at < 0) seek(0)
  else if (ended) set({ playing: false })
}
export function toggle() {
  const tuning = get().tuning
  cancelWave()
  if (get().loading || !audio.paused) {
    wanted = false
    if (get().loading) {
      stopStream()
      set({ loading: false, reconnecting: false, playing: false })
    } else audio.pause()
  } else if (!tuning && index >= 0) {
    wanted = true
    if (awaitingNext) move(1)
    else if (audio.ended) void load(index)
    else if (!audio.src || audio.error) void load(index, true)
    else {
      const { signal } = playback
      void audio.play().catch(() => {
        if (!signal.aborted && wanted && !audio.error) void load(index, true)
      })
    }
  }
}
export function seek(t: number) {
  if (!get().current) return
  if (audio.src && audio.readyState > 0) audio.currentTime = t
  set({ position: t })
}
audio.onwaiting = audio.onseeking = () => clock.pause()
audio.onseeked = () => {
  if (!audio.paused && audio.readyState >= 3) clock.resume()
}
audio.onplaying = () => {
  if (!wanted || playback.signal.aborted || audio.paused) return
  failures = 0
  const t = get().current
  if (t?.rotor && !started) {
    started = true
    report(t, 'trackStarted')
  }
  clock.resume()
  set({ playing: true, loading: false, reconnecting: false })
  preload()
}
audio.onpause = () => {
  clock.pause()
  set({ playing: false })
}
audio.ondurationchange = () => {
  if (Number.isFinite(audio.duration)) set({ duration: audio.duration })
}
usePlayer.subscribe((s) => {
  audio.muted = s.muted
})
useApp.subscribe((s, old) => {
  audio.volume = s.volume
  if (s.profile === old.profile) return
  cancelWave()
  account.abort()
  account = new AbortController()
  const { signal } = account
  filling?.controller.abort()
  filling = undefined
  wanted = false
  awaitingNext = false
  stopStream()
  started = false
  clock = new Played()
  list = []
  order = []
  index = -1
  warm = undefined
  last = { seeds: [] }
  set(usePlayer.getInitialState())
  if (s.profile)
    for (const negative of [false, true]) {
      void retryNetwork(() => query({ kind: 'ratings', negative }), signal)
        .then(({ ids }) => {
          if (useApp.getState().profile === s.profile)
            set(negative ? { dislikes: ids } : { likes: ids })
        })
        .catch((e) => {
          if (!signal.aborted) notify(e)
        })
    }
})
export async function rate(track: Track, negative = false) {
  const profile = useApp.getState().profile
  const id = track.id,
    s = get()
  if (s.pending.includes(id)) return
  const field = negative ? 'dislikes' : 'likes',
    other = negative ? 'likes' : 'dislikes'
  const add = !s[field].includes(id)
  const without = (arr: string[]) => arr.filter((v) => v !== id)
  const update = (arr: string[], yes: boolean) => (yes ? [id, ...without(arr)] : without(arr))
  set({
    pending: [...s.pending, id],
    [field]: update(s[field], add),
    [other]: add ? without(s[other]) : s[other],
  })
  try {
    const t = s.current
    const seconds = clock.seconds()
    await call('rate', { id, negative, add })
    if (useApp.getState().profile !== profile) return
    if (t?.rotor && id === t.id)
      report(t, (add ? '' : 'un') + (negative ? 'dislike' : 'like'), seconds)
  } catch (e) {
    if (useApp.getState().profile !== profile) return
    set({
      likes: update(get().likes, s.likes.includes(id)),
      dislikes: update(get().dislikes, s.dislikes.includes(id)),
    })
    notify(e)
  } finally {
    if (useApp.getState().profile === profile) set({ pending: without(get().pending) })
  }
}

let clock = new Played(),
  started = false,
  feedbackQueue = Promise.resolve()
function report(track: Track, kind: string, seconds = clock.seconds()) {
  if (!track.rotor) return
  const data = { ...track.rotor, id: track.id, kind, seconds, timestamp: Date.now() }
  const { signal } = account
  feedbackQueue = feedbackQueue
    .then(() => retryNetwork(() => call<void>('feedback', { data }), signal))
    .catch((e) => {
      if (!signal.aborted) notify(e)
    })
}
function finish(kind: string) {
  const t = get().current
  if (started && t) report(t, kind)
  started = false
  clock = new Played()
}
let waveRequest: AbortController | undefined,
  last: Filters = { seeds: [] }
let filling:
  | {
      session: string
      controller: AbortController
      promise: Promise<void>
      retrying: boolean
      waiting?: AbortSignal
    }
  | undefined
function cancelWave() {
  waveRequest?.abort()
  waveRequest = undefined
  set({ tuning: false, waveRetry: false })
}
export async function startWave(filters = last) {
  waveRequest?.abort()
  waveRequest = new AbortController()
  const { signal } = waveRequest
  set({ tuning: true, waveRetry: false })
  try {
    const request = (session?: string) =>
      retryNetwork(
        () => call<Batch>('wave', { filters, session, queue: [] }),
        signal,
        () => set({ waveRetry: true }),
      )
    let b = await request()
    if (!b.tracks.length) b = await request(b.session)
    if (signal.aborted) return
    const tracks = unpack(b)
    if (!tracks.length) throw 'Волна не вернула треки'
    last = filters
    set({ shuffle: false })
    finish('skip')
    report(tracks[0], 'radioStarted')
    play(tracks)
  } catch (e) {
    if (!signal.aborted) notify(e)
  } finally {
    if (!signal.aborted) cancelWave()
  }
}

// At the end of the queue, wait for the same in-flight batch as the preloader.
// A pause or a new selection must prevent a late batch from starting playback.
async function continueWave() {
  stopStream()
  awaitingNext = true
  playback = new AbortController()
  const { signal } = playback
  const next = replenish()
  if (filling) filling.waiting = signal
  if (filling?.retrying) reconnecting()
  else set({ loading: true, playing: false, reconnecting: false })
  await next
  if (signal.aborted) return
  if (index + 1 < order.length) void load(index + 1)
  else {
    set({ loading: false, reconnecting: false })
    if (!waveRequest) void startWave()
  }
}
async function replenish() {
  const session = get().current?.rotor?.session
  if (!session || order.length - index > 4) return
  if (filling?.session === session) return filling.promise
  filling?.controller.abort()
  const controller = new AbortController()
  const { signal } = controller
  const target = list
  const promise = (async () => {
    try {
      const queue = order.slice(Math.max(index - 10, 0)).map((i) => key(list[i]))
      const b = await retryNetwork(
        () => call<Batch>('wave', { session, queue, filters: last }),
        signal,
        () => {
          if (filling?.controller !== controller) return
          filling.retrying = true
          if (filling.waiting && !filling.waiting.aborted) reconnecting()
        },
      )
      if (signal.aborted || target !== list) return
      const tracks = unpack(b, queue.slice(-4))
      if (!tracks.length) throw 'Волна не вернула новые треки'
      for (const t of tracks) {
        order.push(list.length)
        list.push(t)
      }
      if (index > 80 && !get().shuffle) {
        const cut = index - 30
        list = list.slice(cut)
        index -= cut
        order = list.map((_, i) => i)
      }
      preload()
    } catch (e) {
      if (!signal.aborted && target === list && !filling?.waiting) notify(e)
    } finally {
      if (filling?.controller === controller) filling = undefined
    }
  })()
  filling = { session, controller, promise, retrying: false }
  return promise
}

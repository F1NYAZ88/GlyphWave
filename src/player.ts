import { unpack, Played, type Batch, type Filters } from './batches'
import { create } from 'zustand'
import { call, useApp } from './state'
import { notify } from './ui'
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
  generation = 0,
  failures = 0
type Link = { url: string; next: number }
let warm: { id: string; date: number; promise: Promise<Link | null> } | undefined
function link(id: string, start = 0) {
  return call<Link>('stream', { id, start })
}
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
  waveRequest++
  set({ tuning: false })
  list = queue.slice()
  failures = 0
  reorder(start)
  void load(index)
}
async function load(at: number) {
  const item = list[order[at]]
  if (!item) return
  finish('skip')
  const g = ++generation
  index = at
  audio.onerror = null
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  set({ position: 0, duration: 0, current: null, loading: true, playing: false })
  const id = key(item)
  try {
    const track =
      typeof item === 'string' ? (await query({ kind: 'tracks', ids: [item] })).tracks[0] : item
    if (g !== generation) return
    if (!track) throw Error('Трек недоступен')
    set({ current: track, duration: track.seconds })
    // Rotor and search can return a short item without any album artwork.
    // Fetch full metadata only for the current song, without delaying playback.
    if (!track.cover.length && typeof item !== 'string') {
      void query({ kind: 'tracks', ids: [id] })
        .then(({ tracks }) => {
          const cover = tracks[0]?.cover
          if (g === generation && cover?.length) set({ current: { ...track, cover } })
        })
        .catch(() => {
          /* Keep the fallback icon if metadata is unavailable. */
        })
    }
    if (track.rotor) void replenish()
    let source = warm?.id === id && Date.now() - warm.date < 180000 ? await warm.promise : null
    if (g !== generation) return
    warm = undefined
    if (!source) source = await link(id)
    function startStream(s: Link) {
      if (g !== generation) return
      let failed = false
      async function recover() {
        if (failed || g !== generation) return
        failed = true
        try {
          startStream(await link(id, s.next))
        } catch {
          skipBroken(g)
        }
      }
      audio.src = s.url
      audio.onerror = recover
      void audio.play().catch((e) => {
        if (e.name !== 'AbortError') void recover()
      })
    }
    startStream(source)
  } catch {
    skipBroken(g)
  }
}
function skipBroken(g: number) {
  if (g !== generation) return
  notify('Трек недоступен · ' + (get().current?.title || 'нет потока'))
  set({ loading: false, playing: false })
  if (++failures >= 6) return
  if (index + 1 < order.length) void load(index + 1)
  else if (get().current?.rotor) move(1)
}
export function move(delta: number, ended = false) {
  if (!list.length) return
  const at = ended && get().repeat === 2 ? index : index + delta
  if (at >= 0 && at < order.length) void load(at)
  else if (at >= order.length && get().current?.rotor) {
    const g = generation
    void replenish().then(() => {
      if (g === generation && at < order.length) void load(at)
    })
  } else if (get().repeat === 1) void load(at < 0 ? order.length - 1 : 0)
  else if (at < 0) seek(0)
  else if (ended) set({ playing: false })
}
export function toggle() {
  if (!get().current || get().loading) return
  if (audio.paused) void audio.play().catch(() => void load(index))
  else audio.pause()
}
export function seek(t: number) {
  if (audio.src) {
    audio.currentTime = t
    set({ position: t })
  }
}
audio.onwaiting = audio.onseeking = () => clock.pause()
audio.onseeked = () => {
  if (!audio.paused && audio.readyState >= 3) clock.resume()
}
audio.onplaying = () => {
  failures = 0
  const t = get().current
  if (t?.rotor && !started) {
    started = true
    report(t, 'trackStarted')
  }
  clock.resume()
  set({ playing: true, loading: false })
  preload()
}
audio.onpause = () => {
  clock.pause()
  set({ playing: false })
}
audio.ontimeupdate = () => set({ position: audio.currentTime })
audio.ondurationchange = () => {
  if (Number.isFinite(audio.duration)) set({ duration: audio.duration })
}
audio.onended = () => {
  finish('trackFinished')
  move(1, true)
}
usePlayer.subscribe((s) => {
  audio.muted = s.muted
})
useApp.subscribe((s, old) => {
  audio.volume = s.volume
  if (s.profile === old.profile) return
  waveRequest++
  generation++
  started = false
  clock = new Played()
  list = []
  order = []
  index = -1
  warm = undefined
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  set(usePlayer.getInitialState())
  if (s.profile)
    for (const negative of [false, true]) {
      void query({ kind: 'ratings', negative })
        .then(({ ids }) => {
          if (useApp.getState().profile === s.profile)
            set(negative ? { dislikes: ids } : { likes: ids })
        })
        .catch(notify)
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
  const profile = useApp.getState().profile
  feedbackQueue = feedbackQueue
    .then(async () => {
      if (useApp.getState().profile === profile) await call('feedback', { data })
    })
    .catch(notify)
}
function finish(kind: string) {
  const t = get().current
  if (started && t) report(t, kind)
  started = false
  clock = new Played()
}
let waveRequest = 0,
  last: Filters = { seeds: [] }
let filling: { session: string; promise: Promise<void> } | undefined
export async function startWave(filters = last) {
  const id = ++waveRequest
  set({ tuning: true })
  try {
    let b = await call<Batch>('wave', { filters, queue: [] })
    if (!b.tracks.length) b = await call<Batch>('wave', { filters, session: b.session, queue: [] })
    if (id !== waveRequest) return
    const tracks = unpack(b)
    if (!tracks.length) throw 'Волна не вернула треки'
    last = filters
    set({ shuffle: false })
    finish('skip')
    report(tracks[0], 'radioStarted')
    play(tracks)
  } catch (e) {
    if (id === waveRequest) notify(e)
  } finally {
    if (id === waveRequest) set({ tuning: false })
  }
}
async function replenish() {
  const session = get().current?.rotor?.session
  if (!session || order.length - index > 4) return
  if (filling?.session === session) return filling.promise
  const target = list
  const promise = (async () => {
    try {
      const queue = order.slice(Math.max(index - 10, 0)).map((i) => key(list[i]))
      const b = await call<Batch>('wave', { session, queue, filters: last })
      if (target !== list) return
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
      if (target === list) {
        if (index + 1 >= order.length && (audio.ended || failures > 0)) void startWave()
        else notify(e)
      }
    } finally {
      if (filling?.session === session) filling = undefined
    }
  })()
  filling = { session, promise }
  return promise
}

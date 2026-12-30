import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { reconnectNow, retryDelay, retryNetwork } from './reconnect'
import type { Track } from './player'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('./ui', () => ({ notify: vi.fn() }))
const request = vi.mocked(invoke)
const offline = 'Не удалось подключиться к Яндексу'
const track = (id: string): Track => ({ id, title: id, artist: '', seconds: 100, cover: ['x'] })
const url = (id: string) => ({ url: 'http://127.0.0.1:8000/' + id, next: 1 })
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const commands = (cmd: string) =>
  request.mock.calls.filter(([name]) => name === cmd).map(([, args]) => args)

class PlayerAudio extends EventTarget {
  src = ''
  paused = true
  currentTime = 0
  duration = 100
  ended = false
  error?: { code: number }
  readyState = 4
  onplaying?: () => void
  onpause?: () => void
  onloadedmetadata?: () => void
  ontimeupdate?: () => void
  onended?: () => void
  onerror?: () => void
  load() {
    this.error = undefined
    this.ended = false
    this.currentTime = 0
  }
  removeAttribute() {
    this.src = ''
  }
  pause() {
    this.paused = true
    this.dispatchEvent(new Event('pause'))
    this.onpause?.()
  }
  play = vi.fn(async () => {
    this.paused = false
    this.dispatchEvent(new Event('play'))
    this.onloadedmetadata?.()
    this.onplaying?.()
  })
  advance(t: number) {
    this.currentTime = t
    this.ontimeupdate?.()
  }
  fail(code: number) {
    this.error = { code }
    this.onerror?.()
  }
  finish() {
    this.advance(this.duration)
    this.pause()
    this.ended = true
    this.onended?.()
  }
}

let player: typeof import('./player')
let media: PlayerAudio
const state = () => player.usePlayer.getState()
beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal(
    'Audio',
    class extends PlayerAudio {
      constructor() {
        super()
        media = this
      }
    },
  )
  vi.resetModules()
  player = await import('./player')
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('caps retry delays and never retries permanent errors', async () => {
  expect([0, 1, 2, 3, 4, 50].map(retryDelay)).toEqual([2000, 4000, 8000, 16000, 30000, 30000])
  const task = vi.fn().mockRejectedValue('Войдите в Яндекс Музыку заново')
  await expect(retryNetwork(task, new AbortController().signal)).rejects.toBe(
    'Войдите в Яндекс Музыку заново',
  )
  expect(task).toHaveBeenCalledOnce()
})

it('deduplicates timed, online and manual retries and discards a late result', async () => {
  const c = new AbortController()
  let resolve!: (value: string) => void
  const pending = new Promise<string>((done) => {
    resolve = done
  })
  const task = vi.fn().mockRejectedValueOnce(offline).mockReturnValueOnce(pending)
  const output = retryNetwork(task, c.signal)
  await tick()
  reconnectNow()
  window.dispatchEvent(new Event('online'))
  await tick(30000)
  expect(task).toHaveBeenCalledTimes(2)
  c.abort()
  resolve('stale')
  await expect(output).rejects.toMatchObject({ name: 'AbortError' })
})

it('reconnects the original wave, keeps its filters and submits just one trackStarted', async () => {
  const filters = { seeds: ['genre:rock'] }
  const batch = { session: 's', batch: 'b', tracks: ['1', '2', '3', '4', '5'].map(track) }
  request.mockRejectedValueOnce(offline).mockImplementation(async (name, args) => {
    if (name === 'wave') return batch
    if (name === 'stream') return url(String((args as { id: string }).id))
    return null
  })
  const started = player.startWave(filters)
  await tick()
  expect(state().waveRetry).toBe(true)
  window.dispatchEvent(new Event('online'))
  await started
  await tick()
  expect(commands('wave')).toEqual([
    { filters, queue: [] },
    { filters, queue: [] },
  ])
  media.advance(42.25)
  media.fail(2)
  await tick()
  expect(state()).toMatchObject({ reconnecting: true, position: 42.25, playing: false })
  await tick(2000)
  expect(media.currentTime).toBe(42.25)
  expect(state()).toMatchObject({ reconnecting: false, playing: true, current: { id: '1' } })
  expect(commands('feedback').map((x) => (x as { data: { kind: string } }).data.kind)).toEqual([
    'radioStarted',
    'trackStarted',
  ])
  media.finish()
  await tick()
  expect(state().current?.id).toBe('2')
})

it('waits for the same metadata and track when offline rather than skipping the queue', async () => {
  request
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce({ tracks: [track('1')] })
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(url('fresh'))
  player.play(['1', '2'])
  await tick()
  expect(state().reconnecting).toBe(true)
  await tick(2000)
  expect(commands('stream')).toEqual([{ id: '1', start: 0 }])
  await tick(2000)
  expect(state()).toMatchObject({ playing: true, current: { id: '1' } })
})

it('recovers a proxy failure reported by WebView as an unsupported source', async () => {
  request
    .mockResolvedValueOnce(url('abc'))
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(url('xyz'))
  player.play([track('1')])
  await tick()
  media.advance(19)
  media.fail(4)
  await tick()
  expect(commands('stream_failure')).toEqual([{ key: '/abc' }])
  player.seek(28)
  window.dispatchEvent(new Event('online'))
  await tick()
  expect(commands('stream')).toEqual([
    { id: '1', start: 0 },
    { id: '1', start: 0 },
  ])
  expect(media.currentTime).toBe(28)
})

it('falls back to the next quality on a real codec failure', async () => {
  request
    .mockResolvedValueOnce(url('a'))
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(url('b'))
  player.play([track('1')])
  await tick()
  media.fail(4)
  await tick()
  expect(commands('stream').at(-1)).toEqual({ id: '1', start: 1 })
  expect(media.src).toBe(url('b').url)
})

it('pause stops a stalled connection retry and manual play continues from the same time', async () => {
  request.mockResolvedValue(url('file'))
  player.play([track('a')])
  await tick()
  media.advance(24)
  await tick(15000)
  expect(state().reconnecting).toBe(true)
  player.toggle()
  window.dispatchEvent(new Event('online'))
  await tick(60000)
  expect(media.play).toHaveBeenCalledOnce()
  expect(state()).toMatchObject({ playing: false, loading: false, reconnecting: false })
  player.toggle()
  await tick()
  expect(media.currentTime).toBe(24)
  player.toggle()
  await tick(60000)
  expect(media.play).toHaveBeenCalledTimes(2)
})

it('ignores a pending wave after a manual selection', async () => {
  request.mockRejectedValueOnce(offline).mockResolvedValueOnce(url('manual'))
  void player.startWave()
  await tick()
  player.play([track('manual')])
  window.dispatchEvent(new Event('online'))
  await tick(5000)
  expect(commands('wave')).toHaveLength(1)
  expect(state()).toMatchObject({ current: { id: 'manual' }, playing: true, waveRetry: false })
})

it('waits for the next Rotor batch even when the previous track has ended', async () => {
  let calls = 0
  request.mockImplementation(async (name) => {
    if (name === 'wave') {
      if (++calls === 1) throw offline
      return { session: 's', batch: 'more', tracks: ['2', '3', '4', '5', '6'].map(track) }
    }
    if (name === 'stream') return url('song')
    return null
  })
  player.play([{ ...track('1'), rotor: { session: 's', batch: 'first' } }])
  await tick()
  media.finish()
  await tick()
  expect(state().reconnecting).toBe(true)
  await tick(2000)
  expect(state()).toMatchObject({ playing: true, current: { id: '2' } })
  expect(commands('wave')).toHaveLength(2)
})

it('allows Next after cancelling a reconnect at the end of a wave queue', async () => {
  let online = false
  request.mockImplementation(async (name, args) => {
    if (!online) throw offline
    if (name === 'wave')
      return { session: 's', batch: 'more', tracks: ['2', '3', '4', '5', '6'].map(track) }
    if (name === 'stream') return url((args as { id: string }).id)
    return null
  })
  player.play([{ ...track('1'), rotor: { session: 's', batch: 'first' } }])
  await tick()
  player.toggle()
  expect(state().reconnecting).toBe(false)
  player.move(1)
  expect(state().reconnecting).toBe(true)
  online = true
  window.dispatchEvent(new Event('online'))
  await tick()
  expect(state()).toMatchObject({ playing: true, loading: false, current: { id: '2' } })
  expect(media.src).toBe(url('2').url)
  expect(media.play).toHaveBeenCalledOnce()
})

it('does not resume a stale media request after switching queues', async () => {
  let resolve!: (value: unknown) => void
  const pending = new Promise((done) => {
    resolve = done
  })
  request
    .mockRejectedValueOnce(offline)
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(url('new'))
  player.play([track('old')])
  await tick(2000)
  player.play([track('new')])
  await tick()
  resolve(url('old'))
  await tick()
  expect(media.src).toBe(url('new').url)
  expect(media.play).toHaveBeenCalledOnce()
})

it('stops retrying on logout even when the browser signals it is online', async () => {
  const { useApp } = await import('./state')
  request.mockImplementation(async (name) => {
    if (name === 'catalog') return { ids: [] }
    throw offline
  })
  useApp.setState({ profile: { uid: '1', name: 'test', plus: false } })
  player.play([track('first')])
  await tick()
  expect(state().reconnecting).toBe(true)
  useApp.setState({ profile: null })
  window.dispatchEvent(new Event('online'))
  await tick(60000)
  expect(commands('stream')).toHaveLength(1)
  expect(state()).toMatchObject({ playing: false, current: null, reconnecting: false })
})

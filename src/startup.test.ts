import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { init, useApp } from './state'
import { notify } from './ui'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('./ui', () => ({ notify: vi.fn() }))
const request = vi.mocked(invoke)
const offline = 'Не удалось подключиться к Яндексу · тайм-аут'
const account = { uid: '123', name: 'Слушатель', plus: true }
const startup = () => useApp.getState().startup
function pending() {
  const state = startup()
  if (!state || state === 'checking') throw Error('Expected a pending retry')
  return state
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout }))
  useApp.setState(useApp.getInitialState())
  request.mockResolvedValueOnce(null) // load_settings
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('keeps the saved account and restores it with increasing delays', async () => {
  request
    .mockRejectedValueOnce(offline)
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce(account)
  await init()
  expect(useApp.getState().loaded).toBe(true)
  expect(pending().at - Date.now()).toBe(2000)
  await vi.advanceTimersByTimeAsync(2000)
  expect(pending().at - Date.now()).toBe(4000)
  await vi.advanceTimersByTimeAsync(4000)
  expect(useApp.getState().profile).toEqual(account)
  expect(startup()).toBeNull()
  window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(60000)
  expect(request.mock.calls.map(([cmd]) => cmd)).toEqual([
    'load_settings',
    'restore',
    'restore',
    'restore',
  ])
  expect(notify).not.toHaveBeenCalled()
})

it('coalesces an online event, a manual retry and the timer into a single restore', async () => {
  let resolve!: (p: typeof account) => void
  const waiting = new Promise((done) => {
    resolve = done
  })
  request.mockRejectedValueOnce(offline).mockReturnValueOnce(waiting)
  await init()
  const previous = pending()
  window.dispatchEvent(new Event('online'))
  expect(startup()).toBe('checking')
  previous.retry()
  previous.cancel()
  await vi.advanceTimersByTimeAsync(30000)
  expect(request).toHaveBeenCalledTimes(3)
  resolve(account)
  await vi.advanceTimersByTimeAsync(0)
  expect(useApp.getState().profile).toEqual(account)
})

it('can retry immediately and cancel the next retry without logging out', async () => {
  request.mockRejectedValue(offline)
  await init()
  const previous = pending()
  previous.retry()
  await vi.advanceTimersByTimeAsync(0)
  previous.cancel()
  pending().cancel()
  window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(60000)
  expect(startup()).toBeNull()
  expect(request.mock.calls.map(([cmd]) => cmd)).toEqual(['load_settings', 'restore', 'restore'])
})

it('returns to login when the saved session is no longer valid', async () => {
  request.mockRejectedValueOnce(offline).mockResolvedValueOnce(null)
  await init()
  await vi.advanceTimersByTimeAsync(60000)
  expect(startup()).toBeNull()
  expect(useApp.getState().profile).toBeNull()
  expect(request).toHaveBeenCalledTimes(3)
})

it('does not retry unrelated errors from the credentials manager', async () => {
  request.mockRejectedValueOnce('Ошибка диспетчера учётных данных Windows')
  await init()
  await vi.advanceTimersByTimeAsync(60000)
  expect(startup()).toBeNull()
  expect(notify).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledTimes(2)
})

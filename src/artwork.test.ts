import { expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { artwork } from './artwork'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const request = vi.mocked(invoke)

it('shares the downloaded image across the player and library', async () => {
  request.mockResolvedValueOnce(Uint8Array.from([255, 216, 255, 1]).buffer)
  const sources = ['avatars.yandex.net/get-music-content/a/%%']
  const first = artwork(sources)
  expect(artwork([...sources])).toBe(first)
  const blob = await first
  expect(blob.type).toBe('image/jpeg')
  expect(await artwork(sources)).toBe(blob)
  expect(request).toHaveBeenCalledExactlyOnceWith('load_artwork', { sources })
})
it('can load the same artwork after a network failure', async () => {
  const sources = ['avatars.yandex.net/get-music-content/b/%%']
  request.mockRejectedValueOnce('offline')
  await expect(artwork(sources)).rejects.toBe('offline')
  request.mockResolvedValueOnce(Uint8Array.from([137, 80, 78, 71]).buffer)
  expect((await artwork(sources)).type).toBe('image/png')
})

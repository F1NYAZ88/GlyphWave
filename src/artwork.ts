import { invoke } from '@tauri-apps/api/core'

const MAX_BYTES = 12 * 1024 * 1024
const cache = new Map<string, Blob>()
const requests = new Map<string, Promise<Blob>>()
let used = 0

function asBlob(data: ArrayBuffer) {
  const magic = new Uint8Array(data)[0]
  const type =
    magic === 0xff
      ? 'image/jpeg'
      : magic === 0x89
        ? 'image/png'
        : magic === 0x47
          ? 'image/gif'
          : 'image/webp'
  return new Blob([data], { type })
}

// The same track may appear in the queue, transport and stage at once.
export function artwork(sources: string[]): Promise<Blob> {
  const key = JSON.stringify(sources)
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return Promise.resolve(hit)
  }
  const pending = requests.get(key)
  if (pending) return pending
  const result = invoke<ArrayBuffer>('load_artwork', { sources })
    .then((data) => {
      const blob = asBlob(data)
      cache.set(key, blob)
      used += blob.size
      for (const [old, image] of cache) {
        if (used <= MAX_BYTES && cache.size <= 160) break
        cache.delete(old)
        used -= image.size
      }
      return blob
    })
    .finally(() => requests.delete(key))
  requests.set(key, result)
  return result
}

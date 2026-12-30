import { call } from './state'

export type Link = { url: string; next: number }
export function link(id: string, start = 0) {
  return call<Link>('stream', { id, start })
}

// WebView2 can turn a local HTTP 502 into MEDIA_ERR_SRC_NOT_SUPPORTED.
// Check the proxy before treating it as a codec error.
async function connectionFailed(source: Link, code?: number) {
  if (code === 2 || navigator.onLine === false) return true
  return call<boolean>('stream_failure', { key: new URL(source.url).pathname }).catch(() => false)
}

export function release(audio: HTMLAudioElement) {
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
}

// A single URL is valid until playback ends, the proxy fails, or the user
// replaces the track. Only the current URL owns the media event handlers.
export function playSource(
  audio: HTMLAudioElement,
  source: Link,
  signal: AbortSignal,
  position: () => number,
  progress: (seconds: number) => void,
): Promise<'ended' | 'network' | 'unsupported'> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    let done = false
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    let last = position()
    let ready = false
    function disarm() {
      clearTimeout(stallTimer)
    }
    function watch() {
      disarm()
      // Some connections stop delivering bytes without raising a media error.
      stallTimer = setTimeout(() => {
        if (!audio.paused && !audio.ended) complete('network')
      }, 15_000)
    }
    function cleanup() {
      done = true
      disarm()
      signal.removeEventListener('abort', abort)
      audio.removeEventListener('play', watch)
      audio.removeEventListener('pause', disarm)
      audio.onloadedmetadata = audio.ontimeupdate = audio.onended = audio.onerror = null
    }
    function abort() {
      cleanup()
      reject(signal.reason)
    }
    function complete(reason: 'ended' | 'network' | 'unsupported') {
      if (done) return
      cleanup()
      resolve(reason)
    }
    async function fail() {
      if (done) return
      if (ready && audio.currentTime > last && Number.isFinite(audio.currentTime)) {
        progress(audio.currentTime)
      }
      cleanup()
      resolve((await connectionFailed(source, audio.error?.code)) ? 'network' : 'unsupported')
    }
    signal.addEventListener('abort', abort)
    audio.addEventListener('play', watch)
    audio.addEventListener('pause', disarm)
    audio.onloadedmetadata = () => {
      last = position()
      if (last > 0) audio.currentTime = last
      ready = true
    }
    audio.ontimeupdate = () => {
      if (!ready || audio.error || !Number.isFinite(audio.currentTime)) return
      if (last !== audio.currentTime && !audio.paused) watch()
      last = audio.currentTime
      progress(last)
    }
    audio.onended = () => {
      if (audio.duration - audio.currentTime > 2) complete('network')
      else complete('ended')
    }
    audio.onerror = fail
    audio.src = source.url
    watch()
    void audio.play().catch((e) => {
      if (e.name !== 'AbortError') void fail()
    })
  })
}

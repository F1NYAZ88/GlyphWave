import { defaults, type Visual } from './visual/model'
import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'
import { notify } from './ui'
import { isNetworkError, retryDelay } from './reconnect'
export type Profile = { uid: string; name: string; plus: boolean }
export type StartupRetry = 'checking' | { at: number; retry: () => void; cancel: () => void }
export const useApp = create(() => ({
  page: 0,
  profile: null as Profile | null,
  startup: null as StartupRetry | null,
  loaded: false,
  volume: 0.7,
  visual: defaults,
  guest: false,
}))
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args)
  } catch (e) {
    if (e === 'Войдите в Яндекс Музыку заново') useApp.setState({ profile: null, page: 0 })
    throw e
  }
}
async function restore(attempt = 0) {
  try {
    const profile = await call<Profile | null>('restore')
    useApp.setState({ profile, startup: null })
  } catch (e) {
    if (!isNetworkError(e)) {
      useApp.setState({ startup: null })
      notify(e)
      return
    }

    // The timer, online event and buttons all consume the same pending retry.
    // Keep the login form closed while the native command can still set a session.
    const delay = retryDelay(attempt)
    const pending = {
      at: Date.now() + delay,
      retry: () => finish(true),
      cancel: () => finish(false),
    }
    function finish(retry: boolean) {
      if (useApp.getState().startup !== pending) return
      clearTimeout(timer)
      window.removeEventListener('online', pending.retry)
      useApp.setState({ startup: retry ? 'checking' : null })
      if (retry) void restore(attempt + 1)
    }
    const timer = window.setTimeout(pending.retry, delay)
    window.addEventListener('online', pending.retry)
    useApp.setState({ startup: pending })
  }
}
export async function init() {
  try {
    const settings = await call<{ volume: number; visual?: Visual } | null>('load_settings')
    if (settings?.volume != null)
      useApp.setState({ volume: settings.volume, visual: { ...defaults, ...settings.visual } })
  } catch (e) {
    notify(e)
  }
  await restore()
  useApp.setState({ loaded: true })
  let save = 0
  useApp.subscribe((s, old) => {
    if (s.volume === old.volume && s.visual === old.visual) return
    clearTimeout(save)
    save = window.setTimeout(
      () =>
        call('save_settings', { settings: { volume: s.volume, visual: s.visual } }).catch(notify),
      200,
    )
  })
}

import { defaults, type Visual } from './visual/model'
import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'
import { notify } from './ui'
export type Profile = { uid: string; name: string; plus: boolean }
export const useApp = create(() => ({
  page: 0,
  profile: null as Profile | null,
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
export async function init() {
  try {
    const settings = await call<{ volume: number; visual?: Visual } | null>('load_settings')
    if (settings?.volume != null)
      useApp.setState({ volume: settings.volume, visual: { ...defaults, ...settings.visual } })
  } catch (e) {
    notify(e)
  }
  try {
    useApp.setState({ profile: await call<Profile | null>('restore') })
  } catch (e) {
    notify(e)
  }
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

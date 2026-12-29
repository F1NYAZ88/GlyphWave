import { invoke } from '@tauri-apps/api/core'
import { parseAscii, demos, type Animation } from './ascii'
export type Preset = { id: string; name: string; kind: 'gif' | 'ascii'; split?: string }
export const builtin: Preset[] = [
  { id: 'tide', name: 'Прилив', kind: 'ascii' },
  { id: 'orbit', name: 'Орбита', kind: 'ascii' },
]
export const defaults = {
  files: [] as Preset[],
  scene: 'cover',
  back: 'orbit',
  background: false,
  dim: 0.24,
  blur: 2,
  fit: 'cover' as 'cover' | 'contain',
  fps: 0,
  size: 15,
  color: '#81ead0',
  opacity: 1,
  freeze: true,
}
export type Visual = typeof defaults
export function presets(v: Visual) {
  return [...builtin, ...v.files]
}
export const read = (id: string) => invoke<ArrayBuffer>('read_visual', { id })
export async function frames(preset: Preset): Promise<Animation> {
  if (demos[preset.id]) return demos[preset.id]
  return parseAscii(
    new TextDecoder().decode(await read(preset.id)),
    preset.id.endsWith('.json'),
    preset.split,
  )
}
export async function save(data: Uint8Array, ext: string) {
  return invoke<string>('save_visual', data, { headers: { 'x-format': ext } })
}

import type { Track } from './player'
export type Batch = { tracks: Track[]; session: string; batch: string }
export type Filters = {
  seeds: string[]
  moodEnergy?: string
  language?: string
  diversity?: string
}
export function unpack({ session, batch, tracks }: Batch, recent: string[] = []) {
  const seen = new Set(recent)
  return tracks
    .filter((t) => {
      if (seen.has(t.id)) return false
      seen.add(t.id)
      return true
    })
    .map((t) => ({ ...t, rotor: { session, batch } }))
}
export class Played {
  private elapsed = 0
  private start: number | null = null
  resume(now = performance.now()) {
    this.start ??= now
  }
  pause(now = performance.now()) {
    this.elapsed = this.seconds(now)
    this.start = null
  }
  seconds(now = performance.now()) {
    return this.elapsed + (this.start == null ? 0 : (now - this.start) / 1000)
  }
}

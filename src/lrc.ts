export type Line = { at: number; text: string }
export function parseLrc(input: string) {
  const lines: Line[] = []
  const offset = Number(input.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0) / 1000
  for (const raw of input.split(/\r?\n/)) {
    const times: number[] = []
    const text = raw
      .replace(/\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]/g, (_, m, s, f) => {
        times.push(Math.max(0, +m * 60 + +s + Number('0.' + (f || 0)) + offset))
        return ''
      })
      .trim()
    if (text) for (const at of times) lines.push({ at, text })
  }
  return lines.sort((a, b) => a.at - b.at)
}

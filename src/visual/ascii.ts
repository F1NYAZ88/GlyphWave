export type Animation = { frames: string[]; fps: number }
export const separator = '---FRAME---'
export const limit = 2 * 1024 * 1024
export function parseAscii(text: string, json = false, split = separator): Animation {
  if (text.length > limit || new TextEncoder().encode(text).length > limit)
    throw Error('Максимальный размер ASCII — 2 МБ')
  if (!split && !json) throw Error('Нужен разделитель')
  let data: Animation
  try {
    data = json
      ? JSON.parse(text)
      : {
          fps: 10,
          frames: text
            .replace(/\r\n?/g, '\n')
            .split(split, 601)
            .map((f) => f.replace(/^\n|\n$/g, '')),
        }
  } catch {
    throw Error('Неверный формат JSON')
  }
  if (!data || !Number.isFinite(data.fps) || data.fps < 1 || data.fps > 60)
    throw Error('Укажите FPS от 1 до 60')
  if (!Array.isArray(data.frames) || !data.frames.length || data.frames.length > 600)
    throw Error('Допустимо от 1 до 600 кадров')
  for (const f of data.frames) {
    if (typeof f !== 'string' || !f.trim()) throw Error('Пустой или некорректный кадр')
    const rows = f.split('\n')
    if (rows.length > 240 || rows.some((l) => l.length > 400))
      throw Error('Кадр больше 400 × 240 символов')
  }
  return data
}
function demo(orbit: boolean) {
  return {
    fps: 16,
    frames: Array.from({ length: 64 }, (_, i) => {
      const t = (i * Math.PI) / 32
      return Array.from({ length: 25 }, (_, y) =>
        Array.from({ length: 64 }, (_, x) => {
          const u = (x - 31.5) / 28,
            v = (y - 12) / 11
          const d = orbit
            ? Math.abs(
                Math.hypot(u, v) -
                  0.59 -
                  0.15 * Math.sin(5 * Math.atan2(v, u) + t) -
                  0.09 * Math.cos(3 * Math.atan2(v, u) - t * 2),
              )
            : Math.abs(v - 0.54 * Math.sin(u * 5 + t) * Math.cos(u * 2 - t)) + 0.2 * u * u
          return '@%#*+=-:. '[Math.min(9, Math.floor(d * 22))]
        }).join(''),
      ).join('\n')
    }),
  }
}
export const demos: Record<string, Animation> = { tide: demo(false), orbit: demo(true) }

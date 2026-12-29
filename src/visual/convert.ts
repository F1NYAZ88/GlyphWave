import { parseGIF, decompressFrame } from 'gifuct-js'
import { parseAscii } from './ascii'
function canvas(width: number, height: number) {
  const node = document.createElement('canvas')
  node.width = width
  node.height = height
  return node.getContext('2d', { willReadFrequently: true })!
}
export async function convert(bytes: ArrayBuffer, cols: number, palette: string, invert: boolean) {
  const chars = Array.from(palette)
  if (chars.length < 2 || chars.length > 64 || !palette.trim())
    throw Error('Выберите от 2 до 64 символов')
  const gif = parseGIF(bytes)
  const { width: w, height: h } = gif.lsd
  const rows = Math.max(1, Math.round((h / w) * cols * 0.51))
  if (!w || !h || w * h > 8000000 || rows > 240) throw Error('Слишком большое разрешение GIF')
  const full = canvas(w, h),
    small = canvas(cols, rows)
  const frames: string[] = []
  let delay = 0,
    work = 0
  for (const block of gif.frames) {
    if (!('image' in block)) continue
    const desc = block.image.descriptor
    work += w * h
    if (
      work > 100000000 ||
      desc.width * desc.height > w * h ||
      frames.length >= 600 ||
      cols * rows * (frames.length + 1) > 1900000
    )
      throw Error('Слишком длинная анимация для конвертации')
    const f = decompressFrame(block, gif.gct, true)
    const { width, height, left, top } = f.dims
    const before = f.disposalType === 3 ? full.getImageData(0, 0, w, h) : null
    const patch = canvas(width, height)
    patch.putImageData(new ImageData(new Uint8ClampedArray(f.patch), width, height), 0, 0)
    full.drawImage(patch.canvas, left, top)
    small.clearRect(0, 0, cols, rows)
    small.drawImage(full.canvas, 0, 0, cols, rows)
    const { data } = small.getImageData(0, 0, cols, rows)
    let text = ''
    for (let i = 0; i < data.length; i += 4) {
      const l = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
      if (i && i % (4 * cols) === 0) text += '\n'
      text += data[i + 3] < 32 ? ' ' : chars[Math.round((invert ? 1 - l : l) * (chars.length - 1))]
    }
    if (text.trim()) {
      frames.push(text)
      delay += f.delay || 100
    }
    if (before) full.putImageData(before, 0, 0)
    if (f.disposalType === 2) full.clearRect(left, top, width, height)
    if (frames.length % 8 === 0) await new Promise((r) => setTimeout(r, 0))
  }
  const fps = Math.max(1, Math.min(60, Math.round((frames.length * 1000) / (delay || 100))))
  return parseAscii(JSON.stringify({ frames, fps }), true)
}

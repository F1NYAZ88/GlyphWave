import { useEffect, useRef, useState } from 'react'
import { frames, read, presets, type Visual } from './model'
import type { Animation } from './ascii'
import { notify } from '../ui'
import { useApp } from '../state'

export function change(update: Partial<Visual>) {
  useApp.setState((s) => ({ visual: { ...s.visual, ...update } }))
}
export function Ascii({
  data,
  v,
  paused = false,
  fill = false,
}: {
  data: Animation
  v: Visual
  paused?: boolean
  fill?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const frame = useRef(0)
  useEffect(() => {
    const node = ref.current!,
      ctx = node.getContext('2d')!
    let width = 1,
      height = 1
    const lines = data.frames.map((f) => f.split('\n'))
    const cols = lines.reduce((n, rows) => Math.max(n, ...rows.map((row) => row.length)), 1)
    const rows = lines.reduce((n, f) => Math.max(n, f.length), 1)
    function draw() {
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const x = width / (cols * 0.61),
        y = height / (rows * 1.04)
      const size = fill ? (Math.max(x, y) * v.size) / 15 : Math.min(x, y, v.size)
      ctx.fillStyle = v.color
      ctx.font = size + 'px Consolas, monospace'
      ctx.textBaseline = 'middle'
      const left = (width - ctx.measureText('M').width * cols) / 2
      lines[frame.current % lines.length].forEach((row, i) =>
        ctx.fillText(row, left, height / 2 + (i - (rows - 1) / 2) * size * 1.04),
      )
    }
    const resize = new ResizeObserver(() => {
      width = node.clientWidth
      height = node.clientHeight
      node.width = width * devicePixelRatio
      node.height = height * devicePixelRatio
      draw()
    })
    resize.observe(node)
    const timer = paused
      ? 0
      : setInterval(
          () => {
            frame.current = (frame.current + 1) % lines.length
            draw()
          },
          1000 / (v.fps || data.fps),
        )
    return () => {
      clearInterval(timer)
      resize.disconnect()
    }
  }, [data, paused, v.fps, v.color, v.size, fill])
  return <canvas ref={ref} style={{ opacity: v.opacity }} />
}
function Picture({ url, fit, paused }: { url: string; fit: Visual['fit']; paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const image = useRef<HTMLImageElement>(null)
  function freeze() {
    const n = ref.current!,
      i = image.current!
    if (!i.naturalWidth) return
    const k = Math.min(1, 1800 / Math.max(i.naturalWidth, i.naturalHeight))
    n.width = i.naturalWidth * k
    n.height = i.naturalHeight * k
    n.getContext('2d')!.drawImage(i, 0, 0, n.width, n.height)
  }
  useEffect(() => {
    if (paused) freeze()
  }, [paused, url])
  return (
    <>
      <img
        ref={image}
        alt=""
        src={url}
        onLoad={freeze}
        style={{ objectFit: fit, display: paused ? 'none' : 'block' }}
      />
      <canvas ref={ref} style={{ objectFit: fit, display: paused ? 'block' : 'none' }} />
    </>
  )
}
export function Scene({
  id,
  v,
  playing,
  background = false,
}: {
  id: string
  v: Visual
  playing: boolean
  background?: boolean
}) {
  const file = presets(v).find((p) => p.id === id)
  const [data, set] = useState<Animation | string>()
  useEffect(() => {
    let alive = true,
      url = ''
    set(undefined)
    if (file) {
      if (file.kind === 'ascii')
        void frames(file)
          .then((f) => {
            if (alive) set(f)
          })
          .catch(notify)
      else
        void read(id)
          .then((bytes) => {
            if (!alive) return
            url = URL.createObjectURL(new Blob([bytes], { type: 'image/' + id.split('.').pop() }))
            set(url)
          })
          .catch(notify)
    }
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, file?.split])
  const paused = v.freeze && !playing,
    fit = background ? v.fit : 'contain'
  return (
    <div
      className={background ? 'background' : 'scene'}
      style={background ? { opacity: v.dim, filter: 'blur(' + v.blur + 'px)' } : undefined}
    >
      {data &&
        (typeof data === 'string' ? (
          <Picture url={data} paused={paused} fit={fit} />
        ) : (
          <Ascii data={data} v={v} paused={paused} fill={fit === 'cover'} />
        ))}
    </div>
  )
}
export function Quick({ v }: { v: Visual }) {
  const selected = presets(v).find((p) => p.id === v.scene)?.kind || 'cover'
  return (
    <div className="row quick">
      {(['cover', 'gif', 'ascii'] as const).map((kind, i) => (
        <button
          key={kind}
          className={selected === kind ? 'active' : ''}
          onClick={() => {
            if (kind === selected) return
            const file = presets(v).findLast((p) => p.kind === kind)
            if (!file && kind === 'gif') {
              useApp.setState({ page: 4 })
              notify('Добавьте GIF в библиотеку')
              return
            }
            change({ scene: file?.id || 'cover' })
          }}
        >
          {['Обложка', 'GIF', 'ASCII'][i]}
        </button>
      ))}
      <button
        className={v.background ? 'active' : ''}
        onClick={() => change({ background: !v.background })}
      >
        Фон
      </button>
    </div>
  )
}

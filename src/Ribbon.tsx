import { useEffect, useRef } from 'react'

// Displaced rows of points give the idle screen a lightweight animated surface.
export function Ribbon() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext('2d')!
    let timer = 0
    function paint() {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        scale = devicePixelRatio
      if (w > 0 && h > 0) {
        if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
          canvas.width = w * scale
          canvas.height = h * scale
        }
        ctx.setTransform(scale, 0, 0, scale, 0, 0)
        ctx.clearRect(0, 0, w, h)
        const t = performance.now() / 2000
        ctx.fillStyle = '#81ead0'
        for (let i = 0; i < 42; i++) {
          const r = i / 41
          for (let x = 0; x < w; x += 5) {
            const u = x / w
            const a = Math.sin(u * Math.PI)
            const y =
              h *
              (0.5 +
                0.2 * Math.sin(u * 7 + r * 3 + t) +
                0.1 * Math.cos(u * 11 - r * 2 - t * 0.5) +
                0.37 * (r - 0.5))
            ctx.globalAlpha = a * (0.13 + 0.82 * (1 - r) ** 2)
            ctx.fillRect(x, y, 1.7, 1.7)
          }
        }
      }
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        timer = window.setTimeout(paint, 55)
    }
    paint()
    return () => clearTimeout(timer)
  }, [])
  return <canvas className="ribbon" ref={ref} aria-hidden />
}

import { create } from 'zustand'
import { type LucideIcon, Activity, LoaderCircle } from 'lucide-react'
import type { ButtonHTMLAttributes } from 'react'

export function Brand() {
  return (
    <b className="brand row">
      <Activity size={29} strokeWidth={2.6} />
      GlyphWave
    </b>
  )
}
export function Icon({
  icon: Symbol,
  title,
  size = 19,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; title: string; size?: number }) {
  return (
    <button aria-label={title} title={title} {...props}>
      <Symbol size={size} />
    </button>
  )
}
export function Loading() {
  return (
    <div className="center muted">
      <LoaderCircle className="spin" />
      Загрузка…
    </div>
  )
}
const useNotice = create(() => ({ text: '' }))
let timer = 0
export function notify(error: unknown) {
  useNotice.setState({ text: String(error) })
  clearTimeout(timer)
  timer = window.setTimeout(() => useNotice.setState({ text: '' }), 4800)
}
export function Toast() {
  const text = useNotice((s) => s.text)
  return text ? (
    <div className="toast" role="status">
      {text}
    </div>
  ) : null
}

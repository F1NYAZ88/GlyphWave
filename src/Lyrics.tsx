import { useEffect, useRef, useState } from 'react'
import { usePlayer, seek } from './player'
import { call } from './state'
import { Loading, notify } from './ui'
import { parseLrc, type Line } from './lrc'
import { retryNetwork } from './reconnect'

export function Lyrics({ id }: { id?: string }) {
  const [lines, set] = useState<Line[] | string>()
  const panel = useRef<HTMLDivElement>(null)
  const time = usePlayer((s) => s.position)
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const { signal } = controller
    void retryNetwork(
      () => call<string | null>('lyrics', { id }),
      signal,
      () => set('Переподключаемся…'),
    )
      .then((text) => {
        if (signal.aborted) return
        const synced = parseLrc(text || '')
        set(synced.length ? synced : text?.trim() || 'Текст недоступен')
      })
      .catch((e) => {
        if (signal.aborted) return
        set('Текст недоступен')
        notify(e)
      })
    return () => controller.abort()
  }, [id])
  let active = -1
  if (Array.isArray(lines)) for (let i = 0; i < lines.length && lines[i].at <= time; i++) active = i
  useEffect(() => {
    const box = panel.current
    const node = box?.children[Math.max(0, active)] as HTMLElement | undefined
    if (box && node)
      box.scrollTo({
        top: node.offsetTop - (box.clientHeight - node.offsetHeight) / 2,
        behavior: 'smooth',
      })
  }, [active, lines])
  return (
    <div className="lyrics" ref={panel}>
      {!id ? (
        'Выберите трек'
      ) : lines === undefined ? (
        <Loading />
      ) : typeof lines === 'string' ? (
        lines
      ) : (
        lines.map(({ at, text }, i) => (
          <button key={i} className={i === active ? 'now' : ''} onClick={() => seek(at)}>
            {text}
          </button>
        ))
      )}
    </div>
  )
}

import { emitTo, listen } from '@tauri-apps/api/event'
import { useEffect, useState } from 'react'
import { Heart, ThumbsDown, SkipBack, SkipForward, Pause, Play, Maximize2 } from 'lucide-react'
import { Icon } from './ui'
import { Art, Song } from './Controls'
import { useApp, call } from './state'
import { usePlayer, move, rate, toggle, seek } from './player'
import { Scene } from './visual/Scene'

function snapshot() {
  const {
    current,
    playing,
    loading,
    tuning,
    reconnecting,
    waveRetry,
    position,
    duration,
    likes,
    dislikes,
  } = usePlayer.getState()
  const v = useApp.getState().visual
  return {
    current,
    playing,
    pause: playing || loading || tuning,
    reconnecting: reconnecting || waveRetry,
    position,
    duration,
    like: !!current && likes.includes(current.id),
    dislike: !!current && dislikes.includes(current.id),
    v: { ...v, files: v.files.filter((p) => p.id === v.scene) },
  }
}
type Snapshot = ReturnType<typeof snapshot>
type Action = 'toggle' | 'prev' | 'next' | 'like' | 'dislike' | 'ready' | number
const send = (event: Action) => emitTo('main', 'player-action', event)
let enabled = false
function publish() {
  if (enabled) void emitTo('mini', 'player-state', snapshot())
}
export async function compact() {
  enabled = true
  await call('switch_window', { compact: true })
  publish()
}
export function bridge() {
  void listen<Action>('player-action', ({ payload: a }) => {
    const t = usePlayer.getState().current
    if (a === 'ready') publish()
    else if (typeof a === 'number') seek(a)
    else if (a === 'toggle') toggle()
    else if (a === 'prev' || a === 'next') move(a === 'next' ? 1 : -1)
    else if (t) void rate(t, a === 'dislike')
  })
  usePlayer.subscribe(publish)
  useApp.subscribe((s, old) => {
    if (!s.profile && old.profile && enabled) void call('switch_window', { compact: false })
    publish()
  })
}
export function Mini() {
  const [s, set] = useState<Snapshot>(snapshot)
  useEffect(() => {
    const stop = listen<Snapshot>('player-state', (e) => set(e.payload))
    void stop.then(() => send('ready'))
    return () => {
      void stop.then((fn) => fn())
    }
  }, [])
  return (
    <div className="mini" data-tauri-drag-region>
      <div className="miniArt">
        {s.v.scene === 'cover' ? (
          <Art sources={s.current?.cover} />
        ) : (
          <Scene id={s.v.scene} v={s.v} playing={s.playing} />
        )}
      </div>
      <div className="miniInfo" data-tauri-drag-region>
        <div className="row" data-tauri-drag-region>
          {s.reconnecting ? (
            <span className="muted" role="status">
              Переподключаемся…
            </span>
          ) : (
            <Song track={s.current} />
          )}
          <Icon
            icon={Maximize2}
            title="К плееру"
            onClick={() => call('switch_window', { compact: false })}
          />
        </div>
        <div className="row">
          <Icon icon={SkipBack} title="Назад" onClick={() => send('prev')} />
          <Icon
            icon={s.pause ? Pause : Play}
            className="primary round"
            title={s.pause ? 'Пауза' : 'Играть'}
            onClick={() => send('toggle')}
          />
          <Icon icon={SkipForward} title="Далее" onClick={() => send('next')} />
          <Icon
            icon={Heart}
            className={s.like ? 'active' : ''}
            title="Нравится"
            onClick={() => send('like')}
          />
          <Icon
            icon={ThumbsDown}
            className={s.dislike ? 'active' : ''}
            title="Не рекомендовать"
            onClick={() => send('dislike')}
          />
        </div>
      </div>
      <input
        aria-label="Перемотка"
        type="range"
        min="0"
        max={s.duration || 1}
        value={s.position}
        step=".1"
        onChange={(e) => send(+e.target.value)}
      />
    </div>
  )
}

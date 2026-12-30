import {
  Heart,
  ThumbsDown,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  LoaderCircle,
} from 'lucide-react'
import { Icon } from './ui'
import { reconnectNow } from './reconnect'
import { useApp } from './state'
import { usePlayer, time, type Track, rate, toggle, move, seek, shuffle } from './player'
import type { ReactNode } from 'react'

import { Art } from './Art'
export { Art } from './Art'
export function ConnectionStatus() {
  const retrying = usePlayer((s) => s.reconnecting || s.waveRetry)
  if (!retrying) return null
  return (
    <div className="connection">
      <div role="status" className="row">
        <LoaderCircle size={15} className="spin" />
        Переподключаемся…
      </div>
      <button onClick={reconnectNow}>Повторить сейчас</button>
    </div>
  )
}
export function Song({ track }: { track: Track | null }) {
  return (
    <div className="song">
      <b>{track?.title || 'Выберите трек'}</b>
      <small>{track?.artist || 'GlyphWave'}</small>
    </div>
  )
}
export function Ratings({ track }: { track: Track }) {
  const likes = usePlayer((s) => s.likes),
    dislikes = usePlayer((s) => s.dislikes)
  return (
    <>
      <Icon
        title="Нравится"
        className={likes.includes(track.id) ? 'active' : ''}
        icon={Heart}
        onClick={() => rate(track)}
      />
      <Icon
        title="Не рекомендовать"
        className={dislikes.includes(track.id) ? 'active' : ''}
        icon={ThumbsDown}
        onClick={() => rate(track, true)}
      />
    </>
  )
}
export function Bar({ children }: { children?: ReactNode }) {
  const s = usePlayer(),
    volume = useApp((a) => a.volume)
  const pause = s.playing || s.loading || s.tuning
  return (
    <footer>
      <div className="row">
        <Art sources={s.current?.cover} />
        <Song track={s.current} />
        {s.current && <Ratings track={s.current} />}
      </div>
      <div>
        <div className="row transport">
          <Icon
            icon={Shuffle}
            title="Перемешать"
            className={s.shuffle ? 'active' : ''}
            onClick={shuffle}
          />
          <Icon icon={SkipBack} title="Назад" onClick={() => move(-1)} />
          <Icon
            icon={pause ? Pause : Play}
            title={pause ? 'Пауза' : 'Играть'}
            className="primary round"
            disabled={!s.hasQueue && !s.tuning}
            onClick={toggle}
          />
          <Icon icon={SkipForward} title="Далее" onClick={() => move(1)} />
          <Icon
            icon={s.repeat === 2 ? Repeat1 : Repeat}
            title={['Повтор выключен', 'Повтор очереди', 'Повтор трека'][s.repeat]}
            className={s.repeat ? 'active' : ''}
            onClick={() => usePlayer.setState({ repeat: (s.repeat + 1) % 3 })}
          />
        </div>
        <div className="row progress">
          {time(s.position)}
          <input
            aria-label="Перемотка"
            type="range"
            min={0}
            step={0.1}
            max={s.duration || 1}
            value={s.position}
            onChange={(e) => seek(+e.target.value)}
          />
          {time(s.duration)}
        </div>
      </div>
      <div className="row tools">
        <Icon
          title="Звук"
          icon={!s.muted && volume ? Volume2 : VolumeX}
          onClick={() => usePlayer.setState({ muted: !s.muted })}
        />
        <input
          aria-label="Громкость"
          type="range"
          min="0"
          max="1"
          step=".01"
          value={s.muted ? 0 : volume}
          onChange={(e) => {
            usePlayer.setState({ muted: false })
            useApp.setState({ volume: +e.target.value })
          }}
        />
        {children}
      </div>
    </footer>
  )
}

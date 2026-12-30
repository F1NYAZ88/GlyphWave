import { compact } from './Mini'
import { PictureInPicture2 } from 'lucide-react'
import { useState } from 'react'
import {
  AudioLines,
  Heart,
  ListMusic,
  Search,
  SlidersHorizontal,
  LogOut,
  Mic2,
  Image,
} from 'lucide-react'
import { Brand, Toast, Loading, notify, Icon } from './ui'
import { Login } from './Login'
import { useApp, call } from './state'
import { Wave } from './Wave'
import { Bar, Art, Song, ConnectionStatus } from './Controls'
import { usePlayer } from './player'
import { Library } from './Library'
import { Ribbon } from './Ribbon'
import { Lyrics } from './Lyrics'
import { Settings } from './visual/Settings'
import { Scene, Quick } from './visual/Scene'
const sections = ['Моя волна', 'Мне нравится', 'Плейлисты', 'Поиск', 'Визуал и настройки']
const icons = [AudioLines, Heart, ListMusic, Search, SlidersHorizontal]
export default function App() {
  const { page, profile, loaded, visual: v, guest } = useApp()
  const [lyrics, toggle] = useState(false)
  const track = usePlayer((s) => s.current),
    playing = usePlayer((s) => s.playing)
  if (!loaded) return <Loading />
  if (!profile && !guest)
    return (
      <>
        <Login />
        <Toast />
      </>
    )
  const nav = (page: number) => useApp.setState({ page })
  return (
    <>
      {v.background && <Scene id={v.back} v={v} playing={playing || guest} background />}
      <div className="shell">
        <aside>
          <Brand />
          {sections.map((s, i) => {
            const Icon = icons[i]
            return (
              <button
                key={i}
                disabled={guest && i > 0 && i < 4}
                className={page === i ? 'active' : ''}
                onClick={() => nav(i)}
              >
                <Icon size={18} />
                {s}
              </button>
            )
          })}
          <ConnectionStatus />
        </aside>
        <main>
          <header className="row">
            <h1>{sections[page]}</h1>
            {page === 0 && <Quick v={v} />}
            {(page === 4 || guest) && (
              <div className="row muted">
                {profile?.name} {profile?.plus ? '· Плюс' : ''}
                <button
                  onClick={() =>
                    guest
                      ? useApp.setState({ guest: false, page: 0 })
                      : call('logout')
                          .then(() => useApp.setState({ profile: null, page: 0 }))
                          .catch(notify)
                  }
                >
                  <LogOut size={18} />
                  {guest ? 'Ко входу' : 'Выйти'}
                </button>
              </div>
            )}
          </header>
          {page === 0 ? (
            <div className="performance">
              <section className="stage">
                {v.scene !== 'cover' ? (
                  <Scene id={v.scene} v={v} playing={playing || guest} />
                ) : track ? (
                  <Art sources={track.cover} />
                ) : (
                  <Ribbon />
                )}
                {track && <Song track={track} />}
                {!guest && <Wave />}
              </section>
              {lyrics && <Lyrics key={track?.id} id={track?.id} />}
            </div>
          ) : page === 4 ? (
            <Settings />
          ) : (
            <Library key={page} page={page} />
          )}
        </main>
        <Bar>
          <Icon
            title="Текст"
            icon={Mic2}
            className={lyrics && page === 0 ? 'active' : ''}
            onClick={() => {
              toggle(page !== 0 || !lyrics)
              nav(0)
            }}
          />
          <Icon title="Визуал" icon={Image} onClick={() => nav(page === 4 ? 0 : 4)} />
          <Icon
            title="Мини-плеер"
            icon={PictureInPicture2}
            onClick={() => compact().catch(notify)}
          />
        </Bar>
        <Toast />
      </div>
    </>
  )
}

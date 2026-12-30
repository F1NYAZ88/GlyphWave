import { useEffect, useState, useRef } from 'react'
import { ArrowLeft, Play } from 'lucide-react'
import { usePlayer, query, play, time, type Card, type Track } from './player'
import { Icon, Loading, notify } from './ui'
import { Art, Song, Ratings } from './Controls'
import { retryNetwork } from './reconnect'
export function Library({ page }: { page: number }) {
  const likes = usePlayer((s) => s.likes),
    current = usePlayer((s) => s.current)
  const [text, search] = useState(''),
    [card, open] = useState<Card>()
  const [tracks, show] = useState<Track[]>([]),
    [cards, grid] = useState<Card[]>([])
  const [ids, queue] = useState<string[]>([])
  const cursor = useRef(0),
    active = useRef<AbortSignal | null>(null)
  const [loadingMore, setMore] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [busy, wait] = useState(false),
    [more, expand] = useState(false)
  const favorite = page === 1 ? likes : null
  useEffect(() => {
    cursor.current = 0
    setMore(false)
    setReconnecting(false)
    show([])
    grid([])
    queue([])
    expand(false)
    if (page === 3 && !text.trim() && !card) {
      wait(false)
      return
    }
    const controller = new AbortController()
    const signal = controller.signal
    active.current = signal
    const request = (params: object) =>
      retryNetwork(
        () => query(params),
        signal,
        () => setReconnecting(true),
      )
    wait(true)
    async function fetchPage() {
      if (card?.kind === 'artist') {
        const p = await request({ ...card, page: 0 })
        if (signal.aborted) return
        cursor.current = 1
        show(p.tracks)
        expand(p.tracks.length === 50)
        return
      }
      const data = favorite
        ? { ids: favorite, tracks: [], cards: [] }
        : await request(
            card ?? (page === 2 ? { kind: 'playlists' } : { kind: 'search', text: text.trim() }),
          )
      if (signal.aborted) return
      grid(data.cards)
      if (!data.ids.length) {
        show(data.tracks)
        return
      }
      const p = await request({ kind: 'tracks', ids: data.ids.slice(0, 50) })
      if (signal.aborted) return
      cursor.current = 50
      show(p.tracks)
      queue(data.ids)
      expand(data.ids.length > 50)
    }
    const timer = setTimeout(
      () =>
        void fetchPage()
          .catch((e) => {
            if (!signal.aborted) notify(e)
          })
          .finally(() => {
            if (!signal.aborted) {
              wait(false)
              setReconnecting(false)
            }
          }),
      page === 3 && !card ? 350 : 0,
    )
    return () => {
      controller.abort()
      active.current = null
      clearTimeout(timer)
    }
  }, [page, card, text, favorite])
  async function nextPage() {
    const signal = active.current,
      n = cursor.current
    if (!signal || signal.aborted || loadingMore) return
    setMore(true)
    try {
      const artist = card?.kind === 'artist'
      const params = artist ? { ...card, page: n } : { kind: 'tracks', ids: ids.slice(n, n + 50) }
      const p = await retryNetwork(
        () => query(params),
        signal,
        () => setReconnecting(true),
      )
      if (signal.aborted) return
      show((old) => [...old, ...p.tracks])
      cursor.current += artist ? 1 : 50
      expand(artist ? p.tracks.length === 50 : cursor.current < ids.length)
    } catch (e) {
      if (!signal.aborted) notify(e)
    } finally {
      if (!signal.aborted) {
        setMore(false)
        setReconnecting(false)
      }
    }
  }
  const start = (i: number) => {
    if (!ids.length) {
      play(tracks, i)
      return
    }
    const loaded = new Map(tracks.map((t) => [t.id, t]))
    const entries = ids.map((id) => loaded.get(id) ?? id)
    let match = -1
    for (const t of tracks.slice(0, i + 1)) match = ids.indexOf(t.id, match + 1)
    play(entries, Math.max(0, match))
  }
  return (
    <section className="library">
      {card ? (
        <div className="row">
          <Icon
            title="Назад"
            icon={ArrowLeft}
            onClick={() => {
              open(undefined)
            }}
          />
          <h2>{card.title}</h2>
        </div>
      ) : (
        page === 3 && (
          <input
            autoFocus
            type="search"
            placeholder="Трек, исполнитель или альбом"
            value={text}
            onChange={(e) => {
              search(e.target.value)
            }}
          />
        )
      )}
      {busy ? (
        reconnecting ? (
          <div className="center muted" role="status">
            Переподключаемся…
          </div>
        ) : (
          <Loading />
        )
      ) : (
        <>
          {cards.length > 0 && (
            <div className="cards">
              {cards.map((c) => (
                <button
                  key={c.kind + c.id}
                  onClick={() => {
                    open(c)
                  }}
                >
                  <Art sources={c.cover} />
                  <b>{c.title}</b>
                  <small>
                    {{ artist: 'Исполнитель', album: 'Альбом', playlist: 'Плейлист' }[c.kind]}
                  </small>
                </button>
              ))}
            </div>
          )}
          {!!tracks.length && (
            <button className="primary" onClick={() => start(0)}>
              <Play size={16} />
              Слушать
            </button>
          )}
          {tracks.map((t, i) => (
            <div className={'row track ' + (current?.id === t.id ? 'selected' : '')} key={t.id + i}>
              <button onClick={() => start(i)}>
                <Art sources={t.cover} />
                <Song track={t} />
              </button>
              <Ratings track={t} />
              <small>{time(t.seconds)}</small>
            </div>
          ))}
          {more && (
            <button disabled={loadingMore} onClick={nextPage}>
              {reconnecting ? 'Переподключаемся…' : loadingMore ? 'Загрузка…' : 'Показать ещё'}
            </button>
          )}
          {!tracks.length && !cards.length && !more && (
            <p>
              {page === 3
                ? text
                  ? 'Ничего не найдено'
                  : 'Начните вводить название'
                : page === 1
                  ? 'Здесь появятся любимые треки.'
                  : 'Здесь пока пусто'}
            </p>
          )}
        </>
      )}
    </section>
  )
}

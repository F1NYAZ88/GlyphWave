import { useEffect, useState, useRef } from 'react'
import { ArrowLeft, Play } from 'lucide-react'
import { usePlayer, query, play, time, type Card, type Track } from './player'
import { Icon, Loading, notify } from './ui'
import { Art, Song, Ratings } from './Controls'
export function Library({ page }: { page: number }) {
  const likes = usePlayer((s) => s.likes),
    current = usePlayer((s) => s.current)
  const [text, search] = useState(''),
    [card, open] = useState<Card>()
  const [tracks, show] = useState<Track[]>([]),
    [cards, grid] = useState<Card[]>([])
  const [ids, queue] = useState<string[]>([])
  const cursor = useRef(0),
    revision = useRef(0)
  const [loadingMore, setMore] = useState(false)
  const [busy, wait] = useState(false),
    [more, expand] = useState(false)
  const favorite = page === 1 ? likes : null
  useEffect(() => {
    let alive = true
    revision.current++
    cursor.current = 0
    setMore(false)
    show([])
    grid([])
    queue([])
    expand(false)
    if (page === 3 && !text.trim() && !card) {
      wait(false)
      return
    }
    wait(true)
    async function fetchPage() {
      if (card?.kind === 'artist') {
        const p = await query({ ...card, page: 0 })
        if (!alive) return
        cursor.current = 1
        show(p.tracks)
        expand(p.tracks.length === 50)
        return
      }
      const data = favorite
        ? { ids: favorite, tracks: [], cards: [] }
        : await query(
            card ?? (page === 2 ? { kind: 'playlists' } : { kind: 'search', text: text.trim() }),
          )
      if (!alive) return
      grid(data.cards)
      if (!data.ids.length) {
        show(data.tracks)
        return
      }
      const p = await query({ kind: 'tracks', ids: data.ids.slice(0, 50) })
      if (!alive) return
      cursor.current = 50
      show(p.tracks)
      queue(data.ids)
      expand(data.ids.length > 50)
    }
    const timer = setTimeout(
      () =>
        void fetchPage()
          .catch((e) => {
            if (alive) notify(e)
          })
          .finally(() => {
            if (alive) wait(false)
          }),
      page === 3 && !card ? 350 : 0,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [page, card, text, favorite])
  async function nextPage() {
    const rev = revision.current,
      n = cursor.current
    setMore(true)
    try {
      const artist = card?.kind === 'artist'
      const p = await query(
        artist ? { ...card, page: n } : { kind: 'tracks', ids: ids.slice(n, n + 50) },
      )
      if (revision.current !== rev) return
      show((old) => [...old, ...p.tracks])
      cursor.current += artist ? 1 : 50
      expand(artist ? p.tracks.length === 50 : cursor.current < ids.length)
    } catch (e) {
      notify(e)
    } finally {
      if (rev === revision.current) setMore(false)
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
        <Loading />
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
              {loadingMore ? 'Загрузка…' : 'Показать ещё'}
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

import { useEffect, useRef, useState } from 'react'
import { Disc3 } from 'lucide-react'
import { artwork } from './artwork'

export function Art({ sources = [] }: { sources?: string[] }) {
  // Mini-player snapshots contain new arrays even for a progress-only change.
  return <Artwork key={JSON.stringify(sources)} sources={sources} />
}

function Artwork({ sources }: { sources: string[] }) {
  const box = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const initial = useRef(sources)
  useEffect(() => {
    if (!initial.current.length) return
    let cancelled = false,
      local = ''
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || cancelled) return
        observer.disconnect()
        void artwork(initial.current)
          .then((blob) => {
            if (cancelled) return
            local = URL.createObjectURL(blob)
            setUrl(local)
          })
          .catch(() => {
            if (!cancelled) setFailed(true)
          })
      },
      { rootMargin: '240px' },
    )
    observer.observe(box.current!)
    return () => {
      cancelled = true
      observer.disconnect()
      if (local) URL.revokeObjectURL(local)
    }
  }, [])
  return (
    <span className="art" ref={box} title={failed ? 'Не удалось загрузить обложку' : undefined}>
      <Disc3 />
      {url && !failed && <img src={url} alt="" decoding="async" onError={() => setFailed(true)} />}
    </span>
  )
}

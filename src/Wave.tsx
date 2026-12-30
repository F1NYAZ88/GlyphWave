import { useEffect, useState } from 'react'
import { SlidersHorizontal, AudioLines } from 'lucide-react'
import { startWave, usePlayer } from './player'
import type { Filters } from './batches'
import { call } from './state'
import { Loading, notify } from './ui'
import { retryNetwork } from './reconnect'
type Choice = { group: string; label: string; value: string; seed: boolean }
const groups = {
  moodEnergy: 'Настроение',
  diversity: 'Разнообразие',
  language: 'Язык',
  station: 'Жанр или занятие',
}
let saved: Record<string, string> = {}
export function Wave() {
  const [open, toggle] = useState(false),
    [choices, options] = useState<Choice[]>()
  const [selected, select] = useState(saved)
  const [reconnecting, setReconnecting] = useState(false)
  const busy = usePlayer((s) => s.tuning),
    active = usePlayer((s) => !!s.current?.rotor)
  useEffect(() => {
    if (!open || choices) return
    const controller = new AbortController()
    const { signal } = controller
    setReconnecting(false)
    void retryNetwork(
      () => call<Choice[]>('wave_options'),
      signal,
      () => setReconnecting(true),
    )
      .then((data) => {
        if (!signal.aborted) options(data)
      })
      .catch((e) => {
        if (signal.aborted) return
        notify(e)
        toggle(false)
      })
    return () => controller.abort()
  }, [open, choices])
  function apply() {
    const f: Filters = { seeds: [] }
    for (const c of choices || [])
      if (selected[c.group] === c.value) {
        if (c.seed) f.seeds.push(c.value)
        else Object.assign(f, { [c.group]: c.value })
      }
    saved = selected
    toggle(false)
    void startWave(f)
  }
  return (
    <div className="row wave">
      <button className="primary" disabled={busy} onClick={() => startWave()}>
        <AudioLines size={18} />
        {busy ? 'Настраиваем…' : active ? 'Новая волна' : 'Включить волну'}
      </button>
      <button onClick={() => toggle(!open)} title="Настроить волну">
        <SlidersHorizontal size={17} />
        Настроить
      </button>
      {open && (
        <div className="popover">
          {!choices ? (
            reconnecting ? (
              <div className="center muted" role="status">
                Переподключаемся…
              </div>
            ) : (
              <Loading />
            )
          ) : (
            <>
              {Object.entries(groups).map(([id, title]) => (
                <label key={id}>
                  {title}
                  <select
                    value={selected[id] || ''}
                    onChange={(e) => select({ ...selected, [id]: e.target.value })}
                  >
                    <option value="">Авто</option>
                    {choices
                      .filter((c) => c.group === id)
                      .map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
              <button className="primary" onClick={apply}>
                Применить и включить
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

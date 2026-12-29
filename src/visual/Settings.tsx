import { useState, useRef } from 'react'
import { Upload, Plus, Trash2, WandSparkles, X } from 'lucide-react'
import { call, useApp } from '../state'
import { Icon, notify } from '../ui'
import { parseAscii, separator, limit, type Animation } from './ascii'
import { save, read, presets, type Preset } from './model'
import { convert } from './convert'
import { Ascii, Scene, change } from './Scene'

function Slider({
  title,
  min = 0,
  max,
  value,
  onChange,
}: {
  title: string
  min?: number
  max: number
  value: number
  onChange: (v: number) => void
}) {
  return (
    <label>
      {title}
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
      />
      <small>{value}</small>
    </label>
  )
}
export function Settings() {
  const v = useApp((s) => s.visual),
    all = presets(v)
  const input = useRef<HTMLInputElement>(null)
  const [split, delimiter] = useState(separator)
  const [modal, open] = useState<string>()
  const [name, rename] = useState(''),
    [text, edit] = useState('')
  const [width, resize] = useState(68),
    [palette, pick] = useState('@%#*+=-:. '),
    [inverse, invert] = useState(false)
  const [preview, show] = useState<Animation>(),
    [busy, wait] = useState(false)
  function start(id: string, name: string) {
    open(id)
    rename(name)
    edit('')
    show(undefined)
  }
  async function add(bytes: Uint8Array, ext: string, title: string) {
    const kind = ['txt', 'json'].includes(ext) ? 'ascii' : 'gif'
    if (kind === 'ascii') parseAscii(new TextDecoder().decode(bytes), ext === 'json', split)
    else {
      if (!['gif', 'webp', 'png'].includes(ext)) throw Error('Неподдерживаемый тип файла')
      const sig = new TextDecoder().decode(bytes.slice(0, 12))
      if (
        !(ext === 'gif'
          ? sig.startsWith('GIF8')
          : ext === 'png'
            ? sig.slice(1, 4) === 'PNG'
            : sig.slice(8) === 'WEBP')
      )
        throw Error('Проверьте формат изображения')
    }
    const id = await save(bytes, ext)
    const preset: Preset = {
      id,
      name: title.trim().slice(0, 70) || 'Без названия',
      kind,
      split: ext === 'txt' ? split : undefined,
    }
    change({ files: [...useApp.getState().visual.files, preset], scene: id })
    open(undefined)
  }
  async function file(f: File) {
    const ext = f.name.split('.').pop()!.toLowerCase()
    if (f.size > (['txt', 'json'].includes(ext) ? limit : 16 * 1024 * 1024))
      throw Error('Лимит для ASCII — 2 МБ, для изображений — 16 МБ')
    await add(new Uint8Array(await f.arrayBuffer()), ext, f.name)
  }
  async function remove(id: string) {
    await call('delete_visual', { id })
    change({
      files: v.files.filter((p) => p.id !== id),
      scene: v.scene === id ? 'cover' : v.scene,
      back: v.back === id ? 'orbit' : v.back,
      background: v.back !== id && v.background,
    })
  }
  async function prepare() {
    wait(true)
    try {
      show(
        modal === 'paste'
          ? parseAscii(text, text.trimStart().startsWith('{'), split)
          : await convert(await read(modal!), width, palette, inverse),
      )
    } catch (e) {
      notify(e)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="settings">
      <div>
        <div className="preview">
          <Scene v={v} id={v.scene === 'cover' ? v.back : v.scene} playing />
        </div>
        <div className="row import">
          <input
            hidden
            ref={input}
            type="file"
            accept=".gif,.png,.webp,.txt,.json"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void file(f).catch(notify)
              e.target.value = ''
            }}
          />
          <button className="primary" onClick={() => input.current?.click()}>
            <Upload size={15} />
            Импорт
          </button>
          <button onClick={() => start('paste', 'Новая анимация')}>
            <Plus size={16} />
            Вставить ASCII
          </button>
        </div>
        <label>
          Разделитель TXT
          <input value={split} maxLength={70} onChange={(e) => delimiter(e.target.value)} />
        </label>
        <h3>Библиотека</h3>
        {all.map((p) => (
          <div className="row preset" key={p.id}>
            <button
              className={p.id === v.scene ? 'active' : ''}
              onClick={() => change({ scene: p.id })}
            >
              <small>{p.kind.toUpperCase()}</small>
              <span>{p.name}</span>
            </button>
            {p.id.endsWith('.gif') && (
              <Icon
                icon={WandSparkles}
                title="В ASCII"
                onClick={() => start(p.id, p.name + ' · ASCII')}
              />
            )}
            {p.id.includes('.') && (
              <Icon icon={Trash2} title="Удалить" onClick={() => remove(p.id).catch(notify)} />
            )}
          </div>
        ))}
      </div>
      <div className="adjust">
        <label>
          Сцена
          <select value={v.scene} onChange={(e) => change({ scene: e.target.value })}>
            <option value="cover">Обложка</option>
            {all.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Фон окна
          <select
            value={v.background ? v.back : ''}
            onChange={(e) =>
              change({ background: !!e.target.value, back: e.target.value || v.back })
            }
          >
            <option value="">Выключен</option>
            {all.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Масштаб
          <select
            value={v.fit}
            onChange={(e) => change({ fit: e.target.value === 'cover' ? 'cover' : 'contain' })}
          >
            <option value="cover">Заполнить</option>
            <option value="contain">Вписать</option>
          </select>
        </label>
        <Slider
          title="Яркость фона, %"
          max={100}
          value={Math.round(100 * v.dim)}
          onChange={(x) => change({ dim: x / 100 })}
        />
        <Slider title="Размытие" max={30} value={v.blur} onChange={(blur) => change({ blur })} />
        <h3>Символы</h3>
        <Slider
          title={v.fps ? 'FPS' : 'FPS · авто'}
          max={60}
          value={v.fps}
          onChange={(fps) => change({ fps })}
        />
        <Slider
          title="Размер"
          min={5}
          max={42}
          value={v.size}
          onChange={(size) => change({ size })}
        />
        <Slider
          title="Видимость, %"
          max={100}
          value={Math.round(100 * v.opacity)}
          onChange={(x) => change({ opacity: x / 100 })}
        />
        <label>
          Цвет
          <div className="row">
            {['#81ead0', '#ffffff', '#5ee96c', '#ffbe55'].map((color) => (
              <button
                key={color}
                title={color}
                style={{ background: color }}
                onClick={() => change({ color })}
              />
            ))}
            <input
              type="color"
              value={v.color}
              onChange={(e) => change({ color: e.target.value })}
            />
          </div>
        </label>
        <label>
          <input
            type="checkbox"
            checked={v.freeze}
            onChange={(e) => change({ freeze: e.target.checked })}
          />
          Пауза вместе с музыкой
        </label>
      </div>
      {modal && (
        <div className="shade">
          <div role="dialog" className="dialog">
            <div className="row">
              <h2>{modal === 'paste' ? 'Добавить ASCII' : 'GIF → ASCII'}</h2>
              <Icon icon={X} title="Закрыть" onClick={() => open(undefined)} />
            </div>
            <input value={name} onChange={(e) => rename(e.target.value)} placeholder="Название" />
            {modal === 'paste' ? (
              <>
                <label>
                  Разделитель
                  <input
                    value={split}
                    onChange={(e) => {
                      delimiter(e.target.value)
                      show(undefined)
                    }}
                  />
                </label>
                <textarea
                  rows={5}
                  placeholder="Кадры TXT или JSON"
                  value={text}
                  onChange={(e) => {
                    edit(e.target.value)
                    show(undefined)
                  }}
                />
              </>
            ) : (
              <>
                <Slider
                  title="Ширина"
                  min={12}
                  max={160}
                  value={width}
                  onChange={(x) => {
                    resize(x)
                    show(undefined)
                  }}
                />
                <label>
                  Палитра
                  <input
                    value={palette}
                    onChange={(e) => {
                      pick(e.target.value)
                      show(undefined)
                    }}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={inverse}
                    onChange={(e) => {
                      invert(e.target.checked)
                      show(undefined)
                    }}
                  />
                  Инверсия
                </label>
              </>
            )}
            {preview && (
              <div className="preview">
                <Ascii v={v} data={preview} />
              </div>
            )}
            <div className="row">
              <button disabled={busy} onClick={prepare}>
                {busy ? 'Обработка…' : 'Предпросмотр'}
              </button>
              <button
                disabled={!preview || busy}
                className="primary"
                onClick={() =>
                  add(new TextEncoder().encode(JSON.stringify(preview)), 'json', name).catch(notify)
                }
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

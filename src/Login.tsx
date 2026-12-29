import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Check, Copy, ExternalLink, KeyRound, LoaderCircle } from 'lucide-react'
import { Brand, notify } from './ui'
import { call, useApp, type Profile } from './state'
import { Ribbon } from './Ribbon'

type Device = {
  id: string
  user_code: string
  verification_url: string
  expires_in: number
  shared_client: boolean
}

function Confirmation({ device, close }: { device: Device; close: () => void }) {
  const [expires] = useState(() => Date.now() + device.expires_in * 1000)
  const [remaining, setRemaining] = useState(device.expires_in)
  const [copied, setCopied] = useState(false)
  const { id, user_code } = device

  useEffect(() => {
    let active = true
    const clock = window.setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((expires - Date.now()) / 1000)))
    }, 1000)
    void call<Profile | null>('device_wait', { id })
      .then((profile) => {
        if (!active) return
        if (profile) useApp.setState({ profile })
        else close()
      })
      .catch((e) => {
        if (active) {
          notify(e)
          close()
        }
      })
    return () => {
      active = false
      clearInterval(clock)
      void call('device_cancel', { id }).catch(() => {})
    }
  }, [id, expires, close])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2200)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(user_code)
      setCopied(true)
    } catch {
      notify('Выделите код и нажмите Ctrl+C')
    }
  }
  return (
    <>
      <h1>Подтвердите вход</h1>
      <p>
        Откройте Яндекс ID и введите этот код. После подтверждения плеер откроется автоматически.
      </p>
      <div className="codeBox row">
        <strong>{user_code}</strong>
        <button
          onClick={copy}
          title={copied ? 'Скопировано' : 'Скопировать код'}
          aria-label="Скопировать код"
        >
          {copied ? <Check size={19} /> : <Copy size={19} />}
        </button>
      </div>
      <div className="row codeStatus" role="status">
        <LoaderCircle className="spin" size={14} />
        {copied ? 'Код скопирован' : remaining ? 'Ждём подтверждения' : 'Проверяем вход'}
        <time>
          {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
        </time>
      </div>
      <button className="primary" onClick={() => call('device_open', { id }).catch(notify)}>
        Открыть Яндекс ID <ExternalLink size={16} />
      </button>
      <p className="codeHint">
        На другом устройстве откройте <span>{device.verification_url}</span>.{' '}
        {device.shared_client && 'Яндекс может показать «Яндекс Музыку» для Android.'}
      </p>
      <button onClick={() => void call('device_cancel', { id }).catch(notify)}>Отменить</button>
    </>
  )
}

export function Login() {
  const [device, setDevice] = useState<Device>()
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState(false)
  const close = useCallback(() => setDevice(undefined), [])
  async function enter(token?: string) {
    setBusy(true)
    try {
      if (token !== undefined) useApp.setState({ profile: await call<Profile>('login', { token }) })
      else setDevice(await call<Device>('device_begin'))
    } catch (e) {
      notify(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="login">
      <section>
        <Brand />
        <Ribbon />
        <div className="caption">ПЛЕЕР ДЛЯ ЯНДЕКС МУЗЫКИ</div>
      </section>
      <div className="center">
        <div className="form">
          {device ? (
            <Confirmation device={device} close={close} />
          ) : manual ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const input = e.currentTarget.elements.namedItem('access') as HTMLInputElement
                void enter(input.value)
                input.value = ''
              }}
            >
              <h1>Вход по токену</h1>
              <p>
                Получите access_token в Яндекс OAuth для приложения с доступом к Музыке. Вставьте
                только значение, без «OAuth».
              </p>
              <input
                name="access"
                placeholder="access_token"
                autoComplete="off"
                type="password"
                autoFocus
                required
              />
              <button className="primary" disabled={busy}>
                {busy ? 'Проверяем…' : 'Войти'}
              </button>
              <button type="button" disabled={busy} onClick={() => setManual(false)}>
                Назад
              </button>
            </form>
          ) : (
            <>
              <h1>Войти в плеер</h1>
              <p>Подключите Яндекс ID, чтобы слушать свою волну и любимые плейлисты.</p>
              <button className="primary" disabled={busy} onClick={() => enter()}>
                {busy ? 'Получаем код…' : 'Войти по коду'}
                <ArrowRight size={18} />
              </button>
              <button disabled={busy} onClick={() => setManual(true)}>
                <KeyRound size={16} />
                Использовать токен
              </button>
            </>
          )}
          {!manual && !device && (
            <button disabled={busy} onClick={() => useApp.setState({ page: 4, guest: true })}>
              Попробовать визуалы
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

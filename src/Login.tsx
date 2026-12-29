import { useEffect, useState } from 'react'
import { ArrowRight, ExternalLink, KeyRound } from 'lucide-react'
import { Brand, notify } from './ui'
import { call, useApp, type Profile } from './state'
import { Ribbon } from './Ribbon'
type Device = { user_code: string; verification_url: string; interval: number }

export function Login() {
  const [device, setDevice] = useState<Device>()
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState(false)
  useEffect(() => {
    if (!device) return
    let active = true,
      timer = 0
    function wait() {
      timer = window.setTimeout(
        async () => {
          try {
            const profile = await call<Profile | null>('device_poll')
            if (!active) return
            if (profile) useApp.setState({ profile })
            else wait()
          } catch (e) {
            if (active) {
              notify(e)
              setDevice(undefined)
            }
          }
        },
        Math.max(1, device!.interval) * 1000,
      )
    }
    wait()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [device])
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
            <>
              <h1>Подтвердите вход</h1>
              <p>Введите код на странице Яндекса. Это окно можно оставить открытым.</p>
              <strong>{device.user_code}</strong>
              <button className="primary" onClick={() => call('device_open').catch(notify)}>
                Открыть Яндекс ID <ExternalLink size={16} />
              </button>
              <button
                onClick={() => {
                  setDevice(undefined)
                  void call('device_cancel').catch(notify)
                }}
              >
                Отменить
              </button>
            </>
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
            <button onClick={() => useApp.setState({ page: 4, guest: true })}>
              Попробовать визуалы
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

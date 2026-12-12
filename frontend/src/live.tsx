import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { BellRing, DoorOpen, Pill, Siren, X } from 'lucide-react'
import { getToken } from './api'
import { useAuth } from './auth'
import { useT } from './i18n'

export type LiveAlert = { kind: string; title: string; body: string; link: string | null }

const BASE = import.meta.env.VITE_API_URL ?? ''
const LOUD = new Set(['turn', 'next', 'medicine', 'urgent'])

/** Pages call this to refetch when the server says something changed for this user. */
export function useLiveRefresh(fn: () => void) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    const h = () => ref.current()
    window.addEventListener('samai:live', h)
    return () => window.removeEventListener('samai:live', h)
  }, [])
}

type Ctx = { connected: boolean; canNotify: boolean; notifyOn: boolean; enableNotify: () => Promise<void> }
const LiveCtx = createContext<Ctx>({ connected: false, canNotify: false, notifyOn: false, enableNotify: async () => {} })
export const useLive = () => useContext(LiveCtx)

function chime(urgent = false) {
  try {
    const ac = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
    const notes = urgent ? [880, 660, 880] : [660, 880]
    notes.forEach((f, i) => {
      const o = ac.createOscillator(), g = ac.createGain()
      o.type = 'sine'
      o.frequency.value = f
      o.connect(g)
      g.connect(ac.destination)
      const t = ac.currentTime + i * 0.22
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)
      o.start(t)
      o.stop(t + 0.22)
    })
    setTimeout(() => ac.close(), 1200)
  } catch {
    /* no audio */
  }
}

/**
 * Keeps one open connection (server-sent events over fetch, so the login token stays in a
 * header, never in the URL). When something changes for this user, pages refresh themselves,
 * and queue / medicine / urgent alerts pop up with a sound, a vibration and, if allowed,
 * a phone notification.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [connected, setConnected] = useState(false)
  const [alerts, setAlerts] = useState<(LiveAlert & { id: number })[]>([])
  const canNotify = typeof window !== 'undefined' && 'Notification' in window
  const [notifyOn, setNotifyOn] = useState(canNotify && Notification.permission === 'granted')
  const uid = user?.id

  const show = useCallback((a: LiveAlert) => {
    window.dispatchEvent(new CustomEvent('samai:live', { detail: a }))
    if (!a || !LOUD.has(a.kind)) return
    const id = Date.now() + Math.random()
    setAlerts((x) => [...x.slice(-2), { ...a, id }])
    setTimeout(() => setAlerts((x) => x.filter((i) => i.id !== id)), a.kind === 'turn' || a.kind === 'urgent' ? 30000 : 12000)
    chime(a.kind === 'turn' || a.kind === 'urgent')
    navigator.vibrate?.(a.kind === 'turn' ? [300, 120, 300, 120, 300] : [200, 100, 200])
    if (canNotify && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      try { new Notification(a.title, { body: a.body, icon: '/icon.png', tag: `samai-${a.kind}` }) } catch { /* some phones only allow this from a service worker */ }
    }
  }, [canNotify])

  useEffect(() => {
    if (!uid) return
    let stop = false
    let ctrl: AbortController | null = null
    let retry = 1000
    async function run() {
      while (!stop) {
        const token = getToken()
        if (!token) return
        ctrl = new AbortController()
        try {
          const res = await fetch(`${BASE}/api/live`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal })
          if (res.status === 401) return
          if (!res.ok || !res.body) throw new Error(String(res.status))
          setConnected(true)
          retry = 1000
          const reader = res.body.getReader()
          const dec = new TextDecoder()
          let buf = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buf += dec.decode(value, { stream: true })
            let i
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const chunk = buf.slice(0, i)
              buf = buf.slice(i + 2)
              const ev = /^event: (.+)$/m.exec(chunk)?.[1]
              const data = /^data: (.+)$/m.exec(chunk)?.[1]
              if (ev === 'change' && data) {
                try { show(JSON.parse(data).alert) } catch { /* ignore */ }
              }
            }
          }
        } catch {
          /* dropped: reconnect below */
        }
        setConnected(false)
        if (stop) return
        await new Promise((r) => setTimeout(r, retry))
        retry = Math.min(retry * 2, 20000)
      }
    }
    run()
    return () => { stop = true; ctrl?.abort() }
  }, [uid, show])

  const enableNotify = async () => {
    if (!canNotify) return
    const p = await Notification.requestPermission()
    setNotifyOn(p === 'granted')
  }

  return (
    <LiveCtx.Provider value={{ connected, canNotify, notifyOn, enableNotify }}>
      {children}
      {alerts.length > 0 && createPortal(<AlertStack alerts={alerts} onClose={(id) => setAlerts((x) => x.filter((a) => a.id !== id))} />, document.body)}
    </LiveCtx.Provider>
  )
}

function AlertStack({ alerts, onClose }: { alerts: (LiveAlert & { id: number })[]; onClose: (id: number) => void }) {
  const nav = useNavigate()
  const t = useT()
  const icon = { turn: <DoorOpen size={22} />, next: <BellRing size={22} />, medicine: <Pill size={22} />, urgent: <Siren size={22} /> }
  return (
    <div className="live-stack" role="status" aria-live="assertive">
      {alerts.map((a) => (
        <div key={a.id} className={`live-alert k-${a.kind}`}>
          <span className="la-icon" aria-hidden>{icon[a.kind as keyof typeof icon] ?? <BellRing size={22} />}</span>
          <div className="la-text">
            <b>{t(a.title)}</b>
            {a.body && <span>{a.body}</span>}
            {a.link && <button className="link small" onClick={() => { onClose(a.id); nav(a.link!) }}>{t('Open')}</button>}
          </div>
          <button className="icon-btn" aria-label={t('Close')} onClick={() => onClose(a.id)}><X size={18} /></button>
        </div>
      ))}
    </div>
  )
}

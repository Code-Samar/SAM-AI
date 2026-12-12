import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { HeartPulse, Monitor, Search, Activity, BadgeCheck, Bell, Building2, CalendarDays, House, ScrollText, Stethoscope, UserCog, Users, CalendarPlus, ClipboardList, Clock3, Inbox, LayoutDashboard, LogOut, MessagesSquare, Plus, ShieldCheck, Trash2, UserRound } from 'lucide-react'
import { api } from './api'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from './auth'
import { LangSwitch, t, useLang } from './i18n'
import { useLiveRefresh } from './live'
import type { AppNotification, LabValue, RxItem, Triage } from './types'

export const TRIAGE_LABEL: Record<Triage, string> = {
  self_care: 'Self-care',
  doctor_soon: 'See doctor soon',
  doctor_today: 'See doctor today',
  emergency: 'Emergency',
}

export const STATUS_LABEL: Record<string, string> = {
  intake: 'In progress',
  ai_assessed: 'AI assessed',
  awaiting_review: 'With doctor',
  emergency: 'Emergency',
  reviewed: 'Doctor replied',
}

export function TriageBadge({ level }: { level: Triage | null }) {
  if (!level) return <span className="badge muted">{t('Not triaged')}</span>
  return <span className={`badge t-${level}`}>{t(TRIAGE_LABEL[level])}</span>
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge s-${status}`}>{t(STATUS_LABEL[status] ?? status)}</span>
}

export function fmtDate(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
}

function range(lv: LabValue) {
  if (lv.ref_low != null && lv.ref_high != null) return `${lv.ref_low} – ${lv.ref_high}`
  if (lv.ref_high != null) return `< ${lv.ref_high}`
  if (lv.ref_low != null) return `> ${lv.ref_low}`
  return '—'
}

export function LabTable({ values }: { values: LabValue[] }) {
  if (!values.length) return <p className="muted small">{t("No test values could be read automatically.")}</p>
  return (
    <div className="table-wrap">
      <table className="labs">
        <thead>
          <tr>
            <th>{t("Test")}</th>
            <th>{t("Result")}</th>
            <th>{t("Range on report")}</th>
          </tr>
        </thead>
        <tbody>
          {values.map((lv, i) => (
            <tr key={i} className={lv.flag !== 'normal' ? 'abn' : ''}>
              <td>
                {lv.name}
                {lv.confidence === 'low' && <span className="tiny muted" title={t("Test name not recognised; check the original report")}> {t("(check)")}</span>}
              </td>
              <td className="num">
                {lv.value} <span className="muted">{lv.unit}</span>
                <div>
                  {lv.flag === 'normal' ? <span className="flag ok">{t("In range")}</span> : <span className={`flag ${lv.flag}`}>{lv.flag === 'high' ? t("▲ High") : t("▼ Low")}</span>}
                </div>
              </td>
              <td className="num muted">{range(lv)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type NavItem = { to: string; label: string; icon: ReactNode; end?: boolean; also?: string[]; short?: string }

function navFor(role: string): NavItem[] {
  if (role === 'patient')
    return [
      { to: '/patient', label: 'Home', icon: <House size={18} />, end: true },
      { to: '/patient/check', label: 'Symptom check', icon: <Activity size={18} />, short: 'Check' },
      { to: '/patient/consultations', label: 'Consultations', icon: <MessagesSquare size={18} />, short: 'Consults' },
      { to: '/hospital', label: 'Hospital visit', icon: <CalendarPlus size={18} />, short: 'Visit' },
      { to: '/patient/timeline', label: 'My health', icon: <HeartPulse size={18} />, short: 'Health', also: ['/patient/labs', '/patient/medicines'] },
      { to: '/account', label: 'Account', icon: <UserRound size={18} /> },
    ]
  const items: NavItem[] = []
  if (role === 'admin') {
    return [
      { to: '/admin', label: 'Overview', icon: <LayoutDashboard size={18} />, end: true },
      { to: '/admin/hospitals', label: 'Hospitals', icon: <Building2 size={18} /> },
      { to: '/admin/doctors', label: 'Doctors', icon: <Stethoscope size={18} /> },
      { to: '/admin/staff', label: 'Staff', icon: <UserCog size={18} /> },
      { to: '/admin/patients', label: 'Patients', icon: <Users size={18} /> },
      { to: '/reception', label: 'Front desk', icon: <ClipboardList size={18} />, end: true },
      { to: '/reception/patients', label: 'Find patient', icon: <Search size={18} /> },
      { to: '/doctor', label: 'Review queue', icon: <Inbox size={18} />, end: true },
      { to: '/admin/safety', label: 'Safety and AI', icon: <ShieldCheck size={18} /> },
      { to: '/admin/audit', label: 'Audit log', icon: <ScrollText size={18} /> },
    ]
  }
  if (role === 'doctor') items.push({ to: '/doctor/today', label: 'Today', icon: <LayoutDashboard size={18} /> })
  if (role === 'doctor') items.push({ to: '/doctor', label: 'Review queue', icon: <Inbox size={18} />, end: true })
  if (role === 'doctor') {
    items.push({ to: '/doctor/appointments', label: 'My OPD', icon: <CalendarDays size={18} /> })
    items.push({ to: '/doctor/availability', label: 'My availability', icon: <Clock3 size={18} /> })
    items.push({ to: '/doctor/profile', label: 'My profile', icon: <BadgeCheck size={18} /> })
  }
  if (role === 'hospital_admin') {
    return [
      { to: '/hadmin', label: 'Overview', icon: <LayoutDashboard size={18} />, end: true },
      { to: '/hadmin/team', label: 'Team', icon: <Users size={18} /> },
      { to: '/hadmin/hospital', label: 'Hospital & departments', icon: <Building2 size={18} /> },
      { to: '/reception', label: 'Front desk', icon: <ClipboardList size={18} />, end: true },
      { to: '/reception/patients', label: 'Find patient', icon: <Search size={18} /> },
      { to: '/reception/display', label: 'Queue screen', icon: <Monitor size={18} /> },
    ]
  }
  if (role === 'reception') {
    return [
      { to: '/reception', label: 'Front desk', icon: <LayoutDashboard size={18} />, end: true },
      { to: '/reception/patients', label: 'Patients', icon: <Users size={18} /> },
      { to: '/reception/display', label: 'Queue screen', icon: <Monitor size={18} /> },
    ]
  }
  return items
}

const ROLE_NAME: Record<string, string> = { patient: 'Patient', doctor: 'Doctor', reception: 'Reception', hospital_admin: 'Hospital admin', admin: 'System admin' }

const AVATAR_TINTS = ['#0e9f86', '#1f6fd1', '#7c5ce0', '#c76a06', '#0f7c9e', '#b8336a']

export function Avatar({ name, src, size = 36, className = '' }: { name: string; src?: string | null; size?: number; className?: string }) {
  const clean = name.replace(/^Dr\.?\s*/i, '')
  const ini = clean.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const tint = AVATAR_TINTS[[...clean].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TINTS.length]
  const style = { width: size, height: size, fontSize: Math.max(11, size * 0.36) }
  if (src) return <img className={`avatar img ${className}`} src={src} alt="" style={style} />
  return <span className={`avatar ${className}`} aria-hidden style={{ ...style, background: tint, color: '#fff' }}>{ini}</span>
}

function Initials({ name, src }: { name: string; src?: string | null }) {
  return <Avatar name={name} src={src} size={36} />
}

/** Gradient hero band with the SAM "care pattern" (small crosses). */
export function PageHero({ title, subtitle, children, aside, compact }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode; aside?: ReactNode; compact?: boolean }) {
  return (
    <section className={`hero-band ${compact ? 'compact' : ''}`}>
      <div className="hb-text">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
        {children && <div className="hb-actions">{children}</div>}
      </div>
      {aside && <div className="hb-aside">{aside}</div>}
    </section>
  )
}

export function IconChip({ children, tone = 'teal' }: { children: ReactNode; tone?: 'teal' | 'blue' | 'violet' | 'amber' | 'red' }) {
  return <span className={`ic ic-${tone}`} aria-hidden>{children}</span>
}

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth()
  const nav = useNavigate()
  const { pathname } = useLocation()
  const signOut = () => {
    logout()
    nav('/login')
  }
  const routeBar = <RouteBar key={pathname} />
  const { lang } = useLang()
  const demo = <div className="demo-banner">{t('Project demo, not a real medical service. In an emergency call 112 or 108.')}</div>
  const navCls = (i: NavItem) => ({ isActive }: { isActive: boolean }) => (isActive || i.also?.some((p) => pathname.startsWith(p)) ? 'active' : '')

  // Marketing and auth pages draw their own full-screen layout
  if (!user && ['/', '/privacy', '/login', '/register', '/login/phone'].includes(pathname)) return <>{children}</>
  if (pathname === '/claim' || pathname === '/reception/display' || pathname.startsWith('/reception/slip/') || pathname === '/forgot' || pathname.startsWith('/reset/') || pathname.startsWith('/invite/')) return <>{children}</>
  if (!user)
    return (
      <div className="shell-public">
        {demo}
        <main className="public-main">{children}</main>
      </div>
    )

  const items = navFor(user.role)

  if (user.role === 'patient')
    return (
      <div className="shell-patient">
        {routeBar}
        {demo}
        <header className="topbar">
          <Link to="/" className="brand"><img src="/icon.png" alt="" /><span>{t("SAM AI")}</span></Link>
          <nav className="topnav" aria-label={t("Main")}>
            {items.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={navCls(i)} aria-label={t(i.label)}>{i.icon}<span className="nl-long">{t(i.label)}</span><span className="nl-short" aria-hidden>{t(i.short ?? i.label)}</span></NavLink>)}
          </nav>
          <div className="me">
            <LangSwitch />
            <NotificationBell />
            <Initials name={user.name} />
            <button className="icon-btn" onClick={signOut} title={t("Log out")} aria-label={t("Log out")}><LogOut size={18} /></button>
          </div>
        </header>
        <main className="page" key={pathname + lang}>{children}</main>
        <footer className="footer">{t('SAM AI supports, and does not replace, a doctor.')}</footer>
      </div>
    )

  return (
    <div className="shell-staff">
      <aside className="sidebar">
        <Link to="/" className="brand light"><img src="/icon.png" alt="" /><span>{t("SAM AI")}</span></Link>
        <nav className="sidenav" aria-label={t("Main")}>
          {items.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={navCls(i)}>{i.icon}<span>{t(i.label)}</span></NavLink>)}
        </nav>
        <div className="side-user">
          {user.role === 'doctor' ? (
            <Link to="/doctor/profile" className="side-me" title={t("My profile")}>
              <Initials name={user.name} src={user.photo_url} />
              <div className="who"><b>{user.name}</b><span>{user.specialization || t(ROLE_NAME[user.role])}</span></div>
            </Link>
          ) : (
            <div className="side-me">
              <Initials name={user.name} />
              <div className="who"><b>{user.name}</b><span>{t(ROLE_NAME[user.role])}</span></div>
            </div>
          )}
          <button className="icon-btn light" onClick={signOut} title={t("Log out")} aria-label={t("Log out")}><LogOut size={18} /></button>
        </div>
      </aside>
      <div className="staff-body">
        {routeBar}
        {demo}
        <div className="staff-top">
          <span className="muted small">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}</span>
          <span className="row gap"><LangSwitch /><NotificationBell /></span>
        </div>
        <main className="page" key={pathname + lang}>{children}</main>
      </div>
    </div>
  )
}

export function ErrorBox({ error }: { error: string | null }) {
  return error ? <div className="alert error">{error}</div> : null
}

export function RxTable({ items }: { items: RxItem[] }) {
  return (
    <div className="table-wrap">
      <table className="rx">
        <thead>
          <tr><th>{t("Medicine")}</th><th>{t("Dose")}</th><th>{t("How often")}</th><th>{t("For")}</th><th>{t("Instructions")}</th></tr>
        </thead>
        <tbody>
          {items.map((i, k) => (
            <tr key={k}>
              <td><b>{i.drug}</b> {i.strength}</td>
              <td>{i.dose}</td>
              <td>{i.frequency}</td>
              <td>{i.duration}</td>
              <td className="muted">{i.instructions}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function VideoCall({ domain, room, name }: { domain: string; room: string; name: string }) {
  const url = `https://${domain}/${room}#config.prejoinPageEnabled=false&userInfo.displayName=%22${encodeURIComponent(name)}%22`
  return (
    <div className="video">
      <iframe src={url} title={t("Video consultation")} allow="camera; microphone; fullscreen; display-capture; autoplay" />
      <p className="tiny muted">
        {t("Video not loading? ")}<a href={url} target="_blank" rel="noreferrer">{t("Open the call in a new tab")}</a>.
      </p>
    </div>
  )
}

export function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}

export const APPT_LABEL: Record<string, string> = {
  booked: 'Booked', checked_in: 'Checked in', in_consultation: 'With doctor', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show',
}

function timeAgo(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
}

export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<{ unread: number; items: AppNotification[] }>({ unread: 0, items: [] })
  const ref = useRef<HTMLDivElement>(null)
  const nav = useNavigate()

  useEffect(() => {
    const load = () => api.get<typeof data>('/api/notifications').then(setData).catch(() => {})
    load()
    const id = setInterval(load, 60000)  // live updates refresh it sooner; this is a fallback
    return () => clearInterval(id)
  }, [])
  useLiveRefresh(() => { api.get<typeof data>('/api/notifications').then(setData).catch(() => {}) })

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  async function openItem(n: AppNotification) {
    if (!n.read) await api.post(`/api/notifications/${n.id}/read`).catch(() => {})
    setData((d) => ({ unread: Math.max(0, d.unread - (n.read ? 0 : 1)), items: d.items.map((i) => (i.id === n.id ? { ...i, read: true } : i)) }))
    setOpen(false)
    if (n.link) nav(n.link)
  }

  async function readAll() {
    await api.post('/api/notifications/read-all').catch(() => {})
    setData((d) => ({ unread: 0, items: d.items.map((i) => ({ ...i, read: true })) }))
  }

  return (
    <div className="bell" ref={ref}>
      <button className="icon-btn" aria-label={`Notifications${data.unread ? `, ${data.unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Bell size={19} />
        {data.unread > 0 && <span className="bell-dot">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label={t("Notifications")}>
          <div className="bell-head">
            <b>{t("Notifications")}</b>
            {data.unread > 0 && <button className="link small" onClick={readAll}>{t("Mark all as read")}</button>}
          </div>
          {data.items.length === 0 ? <p className="small muted bell-empty">{t("You're all caught up.")}</p> : (
            <ul>
              {data.items.map((n) => (
                <li key={n.id}>
                  <button className={`bell-item k-${n.kind} ${n.read ? '' : 'unread'}`} onClick={() => openItem(n)}>
                    <span className="bi-title">{t(n.title)}</span>
                    {n.body && <span className="bi-body">{t(n.body)}</span>}
                    <span className="bi-time">{timeAgo(n.created_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

const EMPTY_RX: RxItem = { drug: '', strength: '', dose: '', frequency: '', duration: '', instructions: '' }

export function RxEditor({ items, onChange }: { items: RxItem[]; onChange: (items: RxItem[]) => void }) {
  return (
    <div className="rx-editor">
      <div className="row-between">
        <b className="small">{t("Prescription")}</b>
        <button type="button" className="btn ghost small" onClick={() => onChange([...items, { ...EMPTY_RX }])}><Plus size={15} /> {t("Add medicine")}</button>
      </div>
      {items.length === 0 ? <p className="small muted">{t("No medicines added.")}</p> : items.map((item, i) => (
        <div key={i} className="rx-row">
          {(['drug', 'strength', 'dose', 'frequency', 'duration', 'instructions'] as const).map((k) => (
            <input key={k} aria-label={k} placeholder={{ drug: 'Medicine', strength: 'Strength', dose: 'Dose', frequency: 'How often', duration: 'For how long', instructions: 'Instructions' }[k]}
              value={item[k]} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
          ))}
          <button type="button" className="icon-btn danger-link" aria-label={t("Remove medicine")} onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
        </div>
      ))}
    </div>
  )
}

export function fmtDay(isoDate: string) {
  return new Date(isoDate + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function istDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

export function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

export function addDays(isoDate: string, n: number) {
  const d = new Date(isoDate + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function realAllergy(a: string | null | undefined) {
  return a && !/^\s*(none|no|nil|na|n\/a|nka|nkda|no known allergies)\s*$/i.test(a) ? a : null
}

export function DoctorCard({ d, children, compact }: { d: import('./types').DoctorPublic; children?: ReactNode; compact?: boolean }) {
  return (
    <article className={`doc-card ${compact ? 'compact' : ''}`}>
      <div className="dc-head">
        <Avatar name={d.name} src={d.photo_url} size={compact ? 56 : 72} className="dc-photo" />
        <div className="dc-id">
          <h3>{d.name}</h3>
          <p className="dc-spec">{d.specialization || t("Doctor")}</p>
          {d.qualifications && <p className="dc-quals">{d.qualifications}</p>}
        </div>
      </div>
      <ul className="dc-facts">
        {d.experience_years != null && <li><b>{d.experience_years}{t("+ years")}</b><span>{t("experience")}</span></li>}
        {d.consultation_fee != null && <li><b>₹{d.consultation_fee}</b><span>{t("hospital visit")}</span></li>}
        {d.video_fee != null && <li><b>₹{d.video_fee}</b><span>{t("video call")}</span></li>}
      </ul>
      {d.languages.length > 0 && (
        <div className="dc-langs" aria-label={t("Languages")}>
          {d.languages.map((l) => <span key={l} className="lang">{l}</span>)}
        </div>
      )}
      {!compact && d.bio && <p className="dc-bio">{d.bio}</p>}
      {!compact && (d.hospital || d.department) && <p className="small muted">{[d.department, d.hospital].filter(Boolean).join(', ')}</p>}
      {children}
    </article>
  )
}


/* ---------- motion helpers ---------- */

const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** A thin bar that sweeps across the top on every page change. */
function RouteBar() {
  return <div className="route-bar" aria-hidden />
}

/** Counts a number up from 0 when it first appears or changes. */
export function CountUp({ value, ms = 700 }: { value: number; ms?: number }) {
  const [shown, setShown] = useState(reduceMotion() ? value : 0)
  const from = useRef(0)
  useEffect(() => {
    if (reduceMotion() || !Number.isFinite(value)) { setShown(value); return }
    const start = performance.now(), a = from.current
    let raf = 0
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms)
      const e = 1 - Math.pow(1 - k, 3)
      setShown(Math.round(a + (value - a) * e))
      if (k < 1) raf = requestAnimationFrame(tick)
      else from.current = value
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, ms])
  return <>{shown}</>
}

/** Placeholder blocks shown while a list or page loads. */
export function Skeleton({ rows = 3, page = false }: { rows?: number; page?: boolean }) {
  return (
    <div className={`skeleton ${page ? 'page-sk' : ''}`} role="status" aria-label={t("Loading")}>
      {page && <div className="sk sk-hero" />}
      {page && <div className="sk-tiles">{[0, 1, 2, 3].map((i) => <div key={i} className="sk sk-tile" />)}</div>}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk-row"><span className="sk sk-av" /><span className="sk-lines"><span className="sk sk-l1" /><span className="sk sk-l2" /></span></div>
      ))}
    </div>
  )
}

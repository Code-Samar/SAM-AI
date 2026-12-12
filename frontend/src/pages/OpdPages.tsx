import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, CalendarDays, CheckCircle2, Clock3, Inbox, PhoneOff, Play, UserX, Video } from 'lucide-react'
import { api, getConfig } from '../api'
import { BarChart } from '../charts'
import { useAuth } from '../auth'
import {
  APPT_LABEL, Avatar, ErrorBox, IconChip, RxEditor, RxTable, TriageBadge, VideoCall, addDays, fmtDate, fmtDay, fmtTime, istDate, realAllergy, todayIST, CountUp, Skeleton } from '../components'
import type { Appointment, RxItem, Triage } from '../types'

const greeting = () => {
  const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const who = (a: Appointment) => [a.patient.age && `${a.patient.age} y`, a.patient.sex].filter(Boolean).join(', ')

function StatusPill({ status }: { status: Appointment['status'] }) {
  return <span className={`badge a-${status}`}>{APPT_LABEL[status] ?? status}</span>
}

function ModeChip({ a }: { a: Appointment }) {
  return a.mode === 'video' ? <span className="chip video"><Video size={13} /> Video</span> : null
}

function Token({ n }: { n: number | null }) {
  return n == null ? null : <span className="token" title="OPD token">#{n}</span>
}

/* ---------------- Doctor: Today ---------------- */

function DashArt() {
  return (
    <svg className="dash-art" viewBox="0 0 260 170" aria-hidden>
      <circle cx="170" cy="86" r="70" fill="#dfeaff" />
      <circle cx="232" cy="30" r="14" fill="#d6f2ea" />
      <rect x="92" y="34" width="132" height="112" rx="16" fill="#fff" stroke="#d7e3f4" strokeWidth="2" />
      <rect x="92" y="34" width="132" height="28" rx="16" fill="#1764e8" />
      <rect x="92" y="50" width="132" height="12" fill="#1764e8" />
      <circle cx="120" cy="34" r="5" fill="#0f2d4a" /><circle cx="196" cy="34" r="5" fill="#0f2d4a" />
      {[0, 1, 2, 3].map((c) => [0, 1, 2].map((r) => (
        <rect key={`${c}${r}`} x={106 + c * 28} y={74 + r * 22} width="20" height="14" rx="4" fill={c === 2 && r === 1 ? '#0e9f86' : '#eef3fa'} />
      )))}
      <path d="M161 101l4 4 7-8" stroke="#fff" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <g transform="translate(40 92)">
        <circle cx="26" cy="26" r="26" fill="#fff" stroke="#d7e3f4" strokeWidth="2" />
        <path d="M18 14v10a8 8 0 0 0 16 0V14" stroke="#1764e8" strokeWidth="3" fill="none" strokeLinecap="round" />
        <path d="M26 32v6a7 7 0 0 0 14 0v-3" stroke="#1764e8" strokeWidth="3" fill="none" strokeLinecap="round" />
        <circle cx="40" cy="33" r="4" fill="#0e9f86" />
      </g>
      <path d="M30 40h8v-8h6v8h8v6h-8v8h-6v-8h-8z" fill="#1764e8" opacity=".18" />
    </svg>
  )
}

function EmptyArt() {
  return (
    <svg className="empty-art" viewBox="0 0 120 100" aria-hidden>
      <circle cx="60" cy="52" r="44" fill="#eaf1ff" />
      <rect x="34" y="26" width="52" height="56" rx="8" fill="#fff" stroke="#c9d9f2" strokeWidth="2" />
      <rect x="48" y="20" width="24" height="12" rx="4" fill="#1764e8" />
      <rect x="42" y="44" width="36" height="5" rx="2.5" fill="#dbe6f6" />
      <rect x="42" y="55" width="28" height="5" rx="2.5" fill="#dbe6f6" />
      <circle cx="82" cy="74" r="13" fill="#0e9f86" />
      <path d="M76 74l4 4 8-8" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

interface Dashboard {
  today: { total: number; waiting: number; seen: number; no_show: number }
  current: Appointment | null
  next: Appointment | null
  today_list: Appointment[]
  upcoming: Appointment[]
  reviews: {
    open: number; emergency: number; video: number
    top: { id: number; patient: string; triage_level: Triage | null; consult_requested: boolean; complaint: string; submitted_at: string | null }[]
  }
  has_hours: boolean
  linked_to_hospital: boolean
}

export function DoctorToday() {
  const { user } = useAuth()
  const nav = useNavigate()
  const [d, setD] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [week, setWeek] = useState<Appointment[]>([])
  const load = useCallback(() => {
    api.get<Dashboard>('/api/doctor/dashboard').then(setD).catch((e) => setError(e.message))
    api.get<Appointment[]>(`/api/doctor/appointments?date=${todayIST()}&days=7`).then(setWeek).catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [load])

  async function start(id: number, video = false) {
    try {
      await api.post(`/api/doctor/appointments/${id}/${video ? 'video' : 'start'}`)
      nav(`/doctor/visits/${id}`)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!d) return <div className="container"><ErrorBox error={error} />{!error && <Skeleton page />}</div>
  const name = user?.name.replace(/^Dr\.?\s*/i, '').split(' ')[0]
  const focus = d.current ?? d.next
  const done = d.today.seen + d.today.no_show

  return (
    <div className="container">
      <section className="dash-hero">
        <div className="dh-text">
          <p className="dh-date">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}</p>
          <h1>{greeting()}, Dr. {name}</h1>
          <p>
            {d.today.total === 0 ? 'No OPD patients today.' : `${d.today.total} OPD patient${d.today.total > 1 ? 's' : ''} today, ${d.today.waiting} still waiting.`}
            {d.reviews.open > 0 && ` ${d.reviews.open} online case${d.reviews.open > 1 ? 's' : ''} need review.`}
          </p>
          <div className="row gap wrap dh-actions">
            <Link to="/doctor/appointments" className="btn primary"><CalendarDays size={17} /> OPD schedule</Link>
            <Link to="/doctor/availability" className="btn secondary"><Clock3 size={17} /> My hours</Link>
          </div>
        </div>
        <DashArt />
      </section>
      <ErrorBox error={error} />
      {!d.linked_to_hospital && (
        <div className="callout">
          <IconChip tone="amber"><AlertTriangle size={20} /></IconChip>
          <div><b>You're not linked to a hospital yet</b><p>Patients can't find you until the admin links your account to a department.</p></div>
        </div>
      )}
      {d.linked_to_hospital && !d.has_hours && (
        <div className="callout">
          <IconChip tone="amber"><Clock3 size={20} /></IconChip>
          <div><b>Set your working hours</b><p>Patients can only book the hours you open. It takes a minute.</p></div>
          <Link to="/doctor/availability" className="btn primary">Set availability</Link>
        </div>
      )}

      <div className="stat-tiles">
        <div className="stat-tile"><IconChip tone="blue"><CalendarDays size={20} /></IconChip><div><b><CountUp value={d.today.total} /></b><span>OPD patients today</span></div></div>
        <div className="stat-tile"><IconChip tone="amber"><Clock3 size={20} /></IconChip><div><b><CountUp value={d.today.waiting} /></b><span>Waiting</span></div></div>
        <div className="stat-tile"><IconChip tone="teal"><CheckCircle2 size={20} /></IconChip><div><b><CountUp value={d.today.seen} /></b><span>Seen today</span></div></div>
        <Link to="/doctor" className="stat-tile link"><IconChip tone="violet"><Inbox size={20} /></IconChip><div><b><CountUp value={d.reviews.open} /></b><span>Online cases to review{d.reviews.video > 0 && `, ${d.reviews.video} video`}</span></div></Link>
      </div>

      <div className="today-top">
        <section className={`focus-card ${d.current ? 'live' : ''}`}>
          {focus ? (
            <>
              <div className="focus-label">{d.current ? 'With you now' : 'Next patient'}{focus.mode === 'video' && ', video consultation'}</div>
              <div className="focus-main">
                <div className="focus-token">#{focus.token}</div>
                <div className="focus-who">
                  <h2>{focus.patient.name}</h2>
                  <p>{who(focus)}{who(focus) && ', '}{fmtTime(focus.start_at)}{istDate(focus.start_at) !== todayIST() && `, ${fmtDay(istDate(focus.start_at))}`}</p>
                </div>
              </div>
              <p className="focus-reason">{focus.reason}</p>
              {realAllergy(focus.patient.allergies) && <p className="focus-allergy">Allergies: {focus.patient.allergies}</p>}
              <div className="row gap wrap">
                {d.current
                  ? <Link className="btn primary" to={`/doctor/visits/${focus.id}`}>Continue visit</Link>
                  : focus.mode === 'video'
                    ? <button className="btn primary" onClick={() => start(focus.id, true)}><Video size={16} /> Start video call</button>
                    : <button className="btn primary" onClick={() => start(focus.id)}><Play size={16} /> Start consultation</button>}
                <Link className="btn secondary" to={`/doctor/visits/${focus.id}`}>Open details</Link>
              </div>
            </>
          ) : (
            <div className="focus-empty">
              <EmptyArt />
              <div>
                <div className="focus-label">Next patient</div>
                <h2>No one is waiting</h2>
                {d.upcoming[0] ? (
                  <p>Your next booking is {d.upcoming[0].patient.name} on {fmtDay(istDate(d.upcoming[0].start_at))} at {fmtTime(d.upcoming[0].start_at)}.</p>
                ) : <p>You have no upcoming OPD bookings. {d.has_hours ? 'New bookings will appear here.' : 'Open your hours so patients can book you.'}</p>}
                <Link className="btn secondary small" to={d.has_hours ? '/doctor/appointments' : '/doctor/availability'}>{d.has_hours ? 'View schedule' : 'Set availability'}</Link>
              </div>
            </div>
          )}
        </section>

        <section className="panel day-progress">
          <h2>Today's progress</h2>
          <div className="progress" role="img" aria-label={`${d.today.seen} seen, ${d.today.no_show} no-show, ${d.today.waiting} waiting`}>
            {d.today.total > 0 && (
              <>
                <span className="seg-seen" style={{ width: `${(d.today.seen / d.today.total) * 100}%` }} />
                <span className="seg-noshow" style={{ width: `${(d.today.no_show / d.today.total) * 100}%` }} />
              </>
            )}
          </div>
          <p className="big-line"><b>{done}</b> of {d.today.total} done</p>
          <ul className="legend">
            <li><i className="dot seen" />Seen <b>{d.today.seen}</b></li>
            <li><i className="dot waiting" />Waiting <b>{d.today.waiting}</b></li>
            <li><i className="dot noshow" />No-show <b>{d.today.no_show}</b></li>
          </ul>
        </section>
      </div>

      <div className="today-grid">
        <section className="panel flush">
          <div className="panel-title row-between">
            <span>Today's OPD</span>
            <Link to="/doctor/appointments" className="small">Full schedule</Link>
          </div>
          {d.today_list.length === 0 ? (
            <div className="empty">
              <Clock3 size={22} />
              <p>No OPD patients today.</p>
              {d.upcoming[0] && <Link to="/doctor/appointments" className="small">See upcoming bookings</Link>}
            </div>
          ) : (
            <ul className="timeline">
              {d.today_list.map((a) => (
                <li key={a.id} className={`tl-item rail-${a.triage_level ?? 'none'} st-${a.status}`}>
                  <span className="tl-time">{fmtTime(a.start_at)}</span>
                  <Token n={a.token} />
                  <Link to={`/doctor/visits/${a.id}`} className="tl-main">
                    <b>{a.patient.name}</b> <span className="muted small">{who(a)}</span> <ModeChip a={a} />
                    <span className="tl-reason">{a.reason}</span>
                  </Link>
                  <StatusPill status={a.status} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="stack">
          <section className="panel flush">
            <div className="panel-title row-between">
              <span>Online cases to review</span>
              <Link to="/doctor" className="small">Review queue</Link>
            </div>
            {d.reviews.top.length === 0 ? <div className="empty"><CheckCircle2 size={22} /><p>Nothing waiting for review.</p></div> : (
              <ul className="mini-list">
                {d.reviews.top.map((c) => (
                  <li key={c.id} className={`rail-${c.triage_level ?? 'none'}`}>
                    <Link to={`/doctor/cases/${c.id}`}>
                      <span className="ml-top"><b>{c.patient}</b>{c.consult_requested && <span className="chip video"><Video size={13} /> Video</span>}</span>
                      <span className="ml-sub">{c.complaint || 'No description'}</span>
                    </Link>
                    <TriageBadge level={c.triage_level} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Your next 7 days</h2><span className="small muted">OPD bookings</span></div>
            <BarChart
              height={150}
              color="#1764e8"
              label="OPD bookings per day for the next 7 days"
              data={Array.from({ length: 7 }, (_, i) => {
                const day = addDays(todayIST(), i)
                const dt = new Date(day + 'T00:00:00')
                return {
                  label: i === 0 ? 'Today' : dt.toLocaleDateString('en-IN', { weekday: 'short' }),
                  full: fmtDay(day),
                  value: week.filter((a) => istDate(a.start_at) === day && a.status !== 'cancelled').length,
                }
              })}
            />
          </section>

          <section className="panel flush">
            <div className="panel-title">Coming up</div>
            {d.upcoming.length === 0 ? <div className="empty"><p>No bookings after today.</p></div> : (
              <ul className="mini-list">
                {d.upcoming.map((a) => (
                  <li key={a.id}>
                    <Link to={`/doctor/visits/${a.id}`}>
                      <span className="ml-top"><b>{a.patient.name}</b></span>
                      <span className="ml-sub">{fmtDay(istDate(a.start_at))}, {fmtTime(a.start_at)}. {a.reason}</span>
                    </Link>
                    <Token n={a.token} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

/* ---------------- Doctor: OPD schedule (14 days) ---------------- */

export function OpdSchedule() {
  const today = todayIST()
  const nav = useNavigate()
  const [rows, setRows] = useState<Appointment[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today])

  const load = useCallback(() => api.get<Appointment[]>(`/api/doctor/appointments?date=${today}&days=14`).then(setRows).catch((e) => setError(e.message)), [today])
  useEffect(() => {
    load()
    const t = setInterval(load, 30000)
    return () => clearInterval(t)
  }, [load])

  const byDay = useMemo(() => {
    const m: Record<string, Appointment[]> = {}
    for (const a of rows ?? []) (m[istDate(a.start_at)] ??= []).push(a)
    return m
  }, [rows])

  // Default to today, or the first day that has bookings
  useEffect(() => {
    if (rows && selected === null) setSelected(byDay[today]?.length ? today : days.find((d) => byDay[d]?.length) ?? today)
  }, [rows, selected, byDay, days, today])

  async function act(id: number, action: 'start' | 'video' | 'no-show') {
    setError(null)
    try {
      await api.post(`/api/doctor/appointments/${id}/${action}`)
      if (action !== 'no-show') nav(`/doctor/visits/${id}`)
      else load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const day = selected ?? today
  const list = (byDay[day] ?? []).filter((a) => a.status !== 'cancelled')
  const cancelled = (byDay[day] ?? []).filter((a) => a.status === 'cancelled').length
  const nextDay = days.find((d) => d > day && byDay[d]?.some((a) => a.status !== 'cancelled'))
  const total = (rows ?? []).filter((a) => a.status !== 'cancelled').length

  return (
    <div className="container">
      <div className="page-head">
        <div>
          <h1>OPD schedule</h1>
          <p className="muted">{rows ? `${total} booking${total === 1 ? '' : 's'} in the next 14 days.` : 'Loading…'}</p>
        </div>
        <Link to="/doctor/availability" className="btn secondary"><Clock3 size={17} /> Edit hours</Link>
      </div>
      <ErrorBox error={error} />

      <div className="stat-tiles">
        <div className="stat-tile"><IconChip tone="blue"><CalendarDays size={20} /></IconChip><div><b><CountUp value={total} /></b><span>Booked, next 14 days</span></div></div>
        <div className="stat-tile"><IconChip tone="amber"><Clock3 size={20} /></IconChip><div><b><CountUp value={(byDay[today] ?? []).filter((a) => a.status !== 'cancelled').length} /></b><span>Today</span></div></div>
        <div className="stat-tile"><IconChip tone="violet"><Video size={20} /></IconChip><div><b><CountUp value={(rows ?? []).filter((a) => a.mode === 'video' && a.status !== 'cancelled').length} /></b><span>Video consultations</span></div></div>
        <div className="stat-tile"><IconChip tone="teal"><CheckCircle2 size={20} /></IconChip><div><b><CountUp value={(rows ?? []).filter((a) => a.status === 'completed').length} /></b><span>Completed</span></div></div>
      </div>

      <div className="day-strip" role="tablist" aria-label="Choose a day">
        {days.map((d) => {
          const n = (byDay[d] ?? []).filter((a) => a.status !== 'cancelled').length
          const dt = new Date(d + 'T00:00:00')
          return (
            <button key={d} role="tab" aria-selected={d === day} className={`ds-day ${d === day ? 'on' : ''} ${n ? 'has' : ''}`} onClick={() => setSelected(d)}>
              <span className="ds-wd">{d === today ? 'Today' : dt.toLocaleDateString('en-IN', { weekday: 'short' })}</span>
              <span className="ds-num">{dt.getDate()}</span>
              <span className="ds-count">{n ? `${n} patient${n > 1 ? 's' : ''}` : '—'}</span>
            </button>
          )
        })}
      </div>

      <section className="panel flush">
        <div className="panel-title row-between">
          <span>{new Date(day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          {cancelled > 0 && <span className="small muted">{cancelled} cancelled</span>}
        </div>
        {rows === null ? <Skeleton /> : list.length === 0 ? (
          <div className="empty">
            <CalendarDays size={24} />
            <p>No appointments on this day.</p>
            {nextDay ? (
              <button className="btn secondary small" onClick={() => setSelected(nextDay)}>
                Go to {fmtDay(nextDay)} ({byDay[nextDay].filter((a) => a.status !== 'cancelled').length} booked)
              </button>
            ) : total === 0 && <p className="small muted">No bookings in the next two weeks. Check that your <Link to="/doctor/availability">hours</Link> are set.</p>}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="opd">
              <thead><tr><th>Token</th><th>Time</th><th>Patient</th><th>Reason</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id} className={`rail-${a.triage_level ?? 'none'} st-${a.status}`}>
                    <td><Token n={a.token} /></td>
                    <td className="num"><b>{fmtTime(a.start_at)}</b></td>
                    <td><div className="user-cell"><Avatar name={a.patient.name} size={34} /><div><span><Link to={`/doctor/visits/${a.id}`}><b>{a.patient.name}</b></Link> <ModeChip a={a} /></span><span className="small muted">{who(a)}</span></div></div></td>
                    <td className="reason-cell">{a.reason}{a.routing?.reasons?.length ? <div className="tiny muted">Routed for: {a.routing.reasons.join(', ')}</div> : null}</td>
                    <td><StatusPill status={a.status} /></td>
                    <td className="actions">
                      {(a.status === 'booked' || a.status === 'checked_in') && (
                        <>
                          {a.mode === 'video'
                            ? <button className="btn primary small" onClick={() => act(a.id, 'video')}><Video size={14} /> Call</button>
                            : <button className="btn primary small" onClick={() => act(a.id, 'start')}><Play size={14} /> Start</button>}
                          <button className="icon-btn" title="Mark as no-show" aria-label="Mark as no-show" onClick={() => act(a.id, 'no-show')}><UserX size={17} /></button>
                        </>
                      )}
                      {a.status === 'in_consultation' && <Link className="btn primary small" to={`/doctor/visits/${a.id}`}>Continue</Link>}
                      {(a.status === 'completed' || a.status === 'no_show') && <Link className="btn secondary small" to={`/doctor/visits/${a.id}`}>View</Link>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

/* ---------------- Doctor: visit ---------------- */

interface VisitDetail {
  appointment: Appointment
  history: { id: number; date: string; doctor: string; department: string; diagnosis: string | null; advice: string | null }[]
  prescriptions: { id: number; date: string; diagnosis: string; items: RxItem[]; author: string; doctor: string | null }[]
  linked_case: { id: number; ai_assessment: { likely_condition?: string; prescription?: RxItem[] } | null; triage_level: Triage | null } | null
}

export function VisitPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const [v, setV] = useState<VisitDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ diagnosis: '', advice: '', notes: '', follow_up_days: '' })
  const [rx, setRx] = useState<RxItem[]>([])
  const [jitsi, setJitsi] = useState('meet.jit.si')
  useEffect(() => { getConfig().then((c) => setJitsi(c.jitsi_domain)).catch(() => {}) }, [])

  const load = useCallback(() => api.get<VisitDetail>(`/api/doctor/appointments/${id}`).then((r) => {
    setV(r)
    setRx((prev) => (prev.length ? prev : r.linked_case?.ai_assessment?.prescription?.map((i) => ({ ...i })) ?? []))
    setF((prev) => ({ ...prev, diagnosis: prev.diagnosis || r.appointment.diagnosis || r.linked_case?.ai_assessment?.likely_condition || '' }))
  }).catch((e) => setError(e.message)), [id])
  useEffect(() => { load() }, [load])

  async function act(action: 'start' | 'no-show' | 'video' | 'video/end') {
    setBusy(true); setError(null)
    try { await api.post(`/api/doctor/appointments/${id}/${action}`); await load() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  async function complete(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      await api.post(`/api/doctor/appointments/${id}/complete`, {
        diagnosis: f.diagnosis, advice: f.advice, notes: f.notes,
        follow_up_days: f.follow_up_days ? Number(f.follow_up_days) : null,
        prescription_items: rx.filter((i) => i.drug.trim()),
      })
      await load()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  if (!v) return <div className="container"><ErrorBox error={error} />{!error && <Skeleton page />}</div>
  const a = v.appointment
  const waiting = a.status === 'booked' || a.status === 'checked_in'
  const closed = a.status === 'completed' || a.status === 'no_show' || a.status === 'cancelled'
  const visitRx = v.prescriptions.find((p) => p.id === a.prescription_id)

  return (
    <div className="container">
      <Link to="/doctor/appointments" className="back"><ArrowLeft size={16} /> OPD schedule</Link>
      <div className="page-head">
        <div>
          <h1 className="row gap">{a.patient.name} <Token n={a.token} /></h1>
          <p className="muted">{who(a)}{who(a) && '. '}{fmtDay(istDate(a.start_at))} at {fmtTime(a.start_at)}, {a.department.name}{a.mode === 'video' && '. Booked as a video consultation'}</p>
        </div>
        <div className="row gap wrap">
          <StatusPill status={a.status} />
          {waiting && <button className="btn secondary" disabled={busy} onClick={() => act('no-show')}><UserX size={16} /> No-show</button>}
          {!closed && !a.video_active && (
            <button className={`btn ${a.mode === 'video' || !waiting ? 'primary' : 'secondary'}`} disabled={busy} onClick={() => act('video')}>
              <Video size={16} /> {a.video_room ? 'Rejoin video call' : 'Start video call'}
            </button>
          )}
          {waiting && a.mode !== 'video' && <button className="btn primary" disabled={busy} onClick={() => act('start')}><Play size={16} /> Start consultation</button>}
        </div>
      </div>
      <ErrorBox error={error} />

      <div className="visit-layout">
        <div className="stack">
          <section className="panel">
            <h2>Reason for visit</h2>
            <p className="lead">{a.reason}</p>
            {a.routing?.reasons?.length ? <p className="small muted">SAM AI routed to {a.department.name} because of: {a.routing.reasons.join(', ')}.</p> : null}
            {a.triage_level && <p className="small">Urgency at booking: <TriageBadge level={a.triage_level} /></p>}
          </section>

          <section className="panel">
            <h2>Patient</h2>
            <div className="kv">
              <span>Age, sex</span><b>{who(a) || '—'}</b>
              <span>Allergies</span><b className={realAllergy(a.patient.allergies) ? 'allergy' : ''}>{realAllergy(a.patient.allergies) ?? 'None recorded'}</b>
              <span>Conditions</span><b>{a.patient.conditions || '—'}</b>
              <span>Medicines</span><b>{a.patient.medications || '—'}</b>
            </div>
          </section>

          {v.linked_case?.ai_assessment && (
            <section className="panel ai-seen">
              <h2>Earlier AI assessment</h2>
              <p><b>{v.linked_case.ai_assessment.likely_condition}</b></p>
              <Link to={`/doctor/cases/${v.linked_case.id}`} className="small">Open the online case</Link>
            </section>
          )}

          <section className="panel">
            <h2>Past visits</h2>
            {v.history.length === 0 ? <p className="small muted">First visit on SAM AI.</p> : (
              <ul className="history">
                {v.history.map((h) => (
                  <li key={h.id}>
                    <span className="small muted">{fmtDate(h.date)}, {h.doctor}, {h.department}</span>
                    <b>{h.diagnosis || 'No diagnosis recorded'}</b>
                    {h.advice && <span className="small">{h.advice}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {v.prescriptions.filter((p) => p.id !== a.prescription_id).length > 0 && (
            <section className="panel">
              <h2>Previous prescriptions</h2>
              {v.prescriptions.filter((p) => p.id !== a.prescription_id).slice(0, 3).map((p) => (
                <div key={p.id} className="prev-rx">
                  <div className="small muted">{fmtDate(p.date)}, {p.author === 'ai' ? 'AI (demo)' : p.doctor}: {p.diagnosis}</div>
                  <RxTable items={p.items} />
                </div>
              ))}
            </section>
          )}
        </div>

        <div className="stack">
          {a.video_active && a.video_room && !closed && (
            <section className="panel call-panel">
              <div className="panel-head">
                <h2 className="row gap"><Video size={18} /> Video consultation</h2>
                <button className="btn danger small" disabled={busy} onClick={() => act('video/end')}><PhoneOff size={15} /> End call</button>
              </div>
              <p className="small muted">The patient was notified and can join from their appointment. Keep writing your notes below while you talk.</p>
              <VideoCall domain={jitsi} room={a.video_room} name={user?.name ?? 'Doctor'} />
            </section>
          )}
          {closed ? (
            <section className="panel">
              <h2>{a.status === 'completed' ? 'Visit summary' : APPT_LABEL[a.status]}</h2>
              {a.status === 'completed' && (
                <>
                  <p className="small muted">Completed {a.completed_at ? fmtDate(a.completed_at) : ''}</p>
                  <h4>Diagnosis</h4><p>{a.diagnosis}</p>
                  {a.patient_advice && (<><h4>Advice to patient</h4><p className="pre">{a.patient_advice}</p></>)}
                  {visitRx && (<><h4>Prescription</h4><RxTable items={visitRx.items} /><Link className="btn secondary small top" to={`/prescriptions/${visitRx.id}`}>View and print</Link></>)}
                  {a.visit_notes && (<><h4>Private notes</h4><p className="pre small">{a.visit_notes}</p></>)}
                </>
              )}
            </section>
          ) : (
            <form className="panel visit-form" onSubmit={complete}>
              <div className="panel-head">
                <h2>Consultation</h2>
                {a.status === 'in_consultation' && <span className="live-dot">In progress</span>}
              </div>
              {waiting && <p className="small muted">Start the consultation to let the patient know it's their turn. You can also write the summary directly.</p>}
              <label>Diagnosis
                <input required value={f.diagnosis} onChange={(e) => setF({ ...f, diagnosis: e.target.value })} placeholder="e.g. Acute viral fever" />
              </label>
              <RxEditor items={rx} onChange={setRx} />
              <label>Advice to patient <span className="muted">(the patient sees this)</span>
                <textarea rows={3} value={f.advice} onChange={(e) => setF({ ...f, advice: e.target.value })} placeholder="Rest, fluids, what to watch for" />
              </label>
              <label>Follow-up
                <select value={f.follow_up_days} onChange={(e) => setF({ ...f, follow_up_days: e.target.value })}>
                  <option value="">No follow-up needed</option>
                  {[3, 5, 7, 14, 30].map((n) => <option key={n} value={n}>In {n} days</option>)}
                </select>
              </label>
              <label>Private notes <span className="muted">(only doctors see this)</span>
                <textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
              </label>
              <button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : `Complete visit and send to patient`}</button>
              <p className="tiny muted center">Signed as {user?.name}</p>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}


import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, ArrowRight, BellRing, CalendarClock, Check, CheckCircle2, Clock3, ExternalLink, Hourglass,
  Monitor, Phone, Printer, Search, Stethoscope, UserCheck, UserPlus, UserRound, UserX, Users, Volume2, VolumeX, X,
} from 'lucide-react'
import { api } from '../api'
import { APPT_LABEL, Avatar, CountUp, ErrorBox, Skeleton, addDays, fmtDate, fmtTime, todayIST } from '../components'
import type { Appointment } from '../types'
import '../reception.css'

/* ---------------- types ---------------- */
interface BoardDoctor {
  id: number; name: string; specialization: string | null; department: string | null; department_id: number | null; photo_url: string | null
  on_leave: boolean; hours: string[]; total: number; waiting: number; checked_in: number; done: number; no_show: number; free_slots: number
  now_serving: { token: number; patient: string; appt_id: number } | null
  next: { token: number; patient: string; appt_id: number; status: string } | null
  avg_wait_min: number | null
}
interface Summary {
  date: string; hospital: { id: number; name: string; emergency_phone: string }
  counts: Record<string, number>; doctors: BoardDoctor[]; late: Appointment[]; departments: { id: number; code: string; name: string }[]
}
interface DeskPatient {
  id: number; name: string; phone: string | null; email: string | null; age: number | null; sex: string | null
  allergies: string | null; conditions: string | null; medications: string | null; visits: number; next_appointment: Appointment | null
  appointments?: Appointment[]
}
interface SlotDoctor { id: number; name: string; specialization: string | null; photo_url?: string | null; slots: string[]; next_available: string | null }
interface RouteRes { department_code: string; department_name: string; reasons: string[]; department: { id: number; name: string } | null; doctors: SlotDoctor[]; message?: string | null }

const STATUS_FILTERS = [
  { key: 'all', label: 'All', match: (s: string) => s !== 'cancelled' },
  { key: 'booked', label: 'Expected', match: (s: string) => s === 'booked' },
  { key: 'checked_in', label: 'Checked in', match: (s: string) => s === 'checked_in' },
  { key: 'in_consultation', label: 'With doctor', match: (s: string) => s === 'in_consultation' },
  { key: 'completed', label: 'Done', match: (s: string) => s === 'completed' },
  { key: 'missed', label: 'No-show / cancelled', match: (s: string) => s === 'no_show' || s === 'cancelled' },
]

/** Overlays render on <body> so page animations (transform) can't trap position: fixed. */
const Portal = ({ children }: { children: ReactNode }) => createPortal(children, document.body)

const useClock = () => {
  const [now, setNow] = useState(new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t) }, [])
  return now
}

/* =====================================================================================
   FRONT DESK DASHBOARD
   ===================================================================================== */
export function FrontDesk() {
  const [date, setDate] = useState(todayIST())
  const [sum, setSum] = useState<Summary | null>(null)
  const [rows, setRows] = useState<Appointment[] | null>(null)
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [drawer, setDrawer] = useState<{ doctorId?: number; patient?: DeskPatient } | null>(null)
  const [moving, setMoving] = useState<Appointment | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const now = useClock()
  const isToday = date === todayIST()

  const load = useCallback(() => {
    api.get<Summary>(`/api/reception/summary?date=${date}`).then((s) => {
      setSum(s)
      return api.get<Appointment[]>(`/api/hospital/appointments?date=${date}&hospital_id=${s.hospital.id}`)
    }).then(setRows).catch((e) => setError(e.message))
  }, [date])

  useEffect(() => {
    load()
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [load])
  useEffect(() => { if (flash) { const t = setTimeout(() => setFlash(null), 3000); return () => clearTimeout(t) } }, [flash])

  async function setStatus(a: Appointment, status: string, msg: string) {
    setError(null)
    try {
      await api.patch(`/api/hospital/appointments/${a.id}`, { status })
      setFlash(msg)
      load()
    } catch (e) { setError((e as Error).message) }
  }

  const list = useMemo(() => {
    const f = STATUS_FILTERS.find((x) => x.key === filter)!
    const term = q.trim().toLowerCase()
    return (rows ?? []).filter((a) => f.match(a.status)).filter((a) =>
      !term || a.patient.name.toLowerCase().includes(term) || a.doctor.name.toLowerCase().includes(term) || String(a.token ?? '') === term.replace('#', ''))
  }, [rows, filter, q])

  const c = sum?.counts ?? {}
  const tiles = [
    { k: 'booked', label: 'Expected', icon: <CalendarClock size={18} />, tone: 'blue', filter: 'booked' },
    { k: 'checked_in', label: 'Waiting (checked in)', icon: <Hourglass size={18} />, tone: 'amber', filter: 'checked_in' },
    { k: 'in_consultation', label: 'With doctor', icon: <Stethoscope size={18} />, tone: 'violet', filter: 'in_consultation' },
    { k: 'completed', label: 'Done', icon: <CheckCircle2 size={18} />, tone: 'teal', filter: 'completed' },
    { k: 'no_show', label: 'No-show', icon: <UserX size={18} />, tone: 'red', filter: 'missed' },
    { k: 'walk_in', label: 'Walk-ins today', icon: <UserPlus size={18} />, tone: 'slate', filter: 'all' },
  ]

  return (
    <div className="container fd">
      <section className="fd-hero">
        <div>
          <span className="fd-kicker"><span className="fd-live" /> Front desk{sum ? ` · ${sum.hospital.name}` : ''}</span>
          <h1>{isToday ? now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
          <p>{isToday ? new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }) : 'Viewing another day'}</p>
        </div>
        <div className="fd-hero-actions">
          <button className="btn primary" onClick={() => setDrawer({})}><UserPlus size={17} /> New walk-in</button>
          <Link className="btn ghost" to="/reception/patients"><Search size={16} /> Find patient</Link>
          <a className="btn ghost" href="/reception/display" target="_blank" rel="noreferrer"><Monitor size={16} /> Queue screen <ExternalLink size={13} /></a>
        </div>
      </section>

      <div className="fd-daybar">
        <div className="fd-days" role="radiogroup" aria-label="Day">
          {[-1, 0, 1, 2].map((n) => {
            const d = addDays(todayIST(), n)
            return <button key={d} role="radio" aria-checked={date === d} className={date === d ? 'on' : ''} onClick={() => setDate(d)}>{n === 0 ? 'Today' : n === -1 ? 'Yesterday' : n === 1 ? 'Tomorrow' : new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</button>
          })}
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Pick a date" />
        </div>
        {sum && <span className="fd-emer"><Phone size={14} /> Emergency desk {sum.hospital.emergency_phone || '—'}</span>}
      </div>

      <ErrorBox error={error} />
      {flash && <Portal><div className="fd-toast" role="status"><Check size={16} /> {flash}</div></Portal>}

      {!sum ? <Skeleton page /> : (
        <>
          <div className="fd-tiles">
            {tiles.map((t) => (
              <button key={t.k} className={`fd-tile t-${t.tone} ${filter === t.filter && t.k !== 'walk_in' ? 'on' : ''}`} onClick={() => setFilter(t.filter)}>
                <span className="fd-tile-ic">{t.icon}</span>
                <b><CountUp value={c[t.k] ?? 0} /></b>
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          {isToday && sum.late.length > 0 && (
            <section className="fd-late">
              <header><AlertTriangle size={18} /> <b>{sum.late.length} patient{sum.late.length > 1 ? 's' : ''} late</b> <span>Booked more than 15 minutes ago and not checked in.</span></header>
              <div className="fd-late-list">
                {sum.late.slice(0, 6).map((a) => (
                  <div key={a.id} className="fd-late-row">
                    <span className="token">#{a.token}</span>
                    <span className="fd-late-who"><b>{a.patient.name}</b><small>{fmtTime(a.start_at)} · {a.doctor.name}</small></span>
                    <button className="btn small primary" onClick={() => setStatus(a, 'checked_in', `${a.patient.name} checked in`)}><UserCheck size={14} /> Arrived</button>
                    <button className="btn small ghost" onClick={() => setStatus(a, 'no_show', `${a.patient.name} marked no-show`)}>No-show</button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="fd-sec">
            <div className="fd-sec-head"><h2>Doctors today</h2><span className="fd-muted">Live queue for each doctor. Refreshes every 20 seconds.</span></div>
            <div className="fd-board">
              {sum.doctors.map((d) => (
                <article key={d.id} className={`fd-doc ${d.on_leave ? 'leave' : ''} ${d.now_serving ? 'busy' : ''}`}>
                  <header>
                    <Avatar name={d.name} src={d.photo_url} size={42} />
                    <div className="fd-doc-id"><b>{d.name}</b><small>{d.department ?? d.specialization}</small></div>
                    <span className={`fd-doc-state ${d.on_leave ? 'off' : d.now_serving ? 'busy' : d.hours.length ? 'on' : 'off'}`}>
                      {d.on_leave ? 'On leave' : d.now_serving ? 'In consultation' : d.hours.length ? 'Available' : 'Not in today'}
                    </span>
                  </header>
                  {!d.on_leave && d.hours.length > 0 && <p className="fd-hours"><Clock3 size={13} /> {d.hours.join(', ')}</p>}
                  <div className="fd-serving">
                    <div><span>Now serving</span><b>{d.now_serving ? `#${d.now_serving.token}` : '—'}</b><small>{d.now_serving?.patient ?? ' '}</small></div>
                    <div><span>Next</span><b>{d.next ? `#${d.next.token}` : '—'}</b><small>{d.next ? `${d.next.patient}${d.next.status === 'booked' ? ' · not arrived' : ''}` : ' '}</small></div>
                  </div>
                  <div className="fd-doc-stats">
                    <span><b>{d.waiting}</b> waiting</span><span><b>{d.done}</b> done</span><span><b>{d.free_slots}</b> free slots</span>
                    {d.avg_wait_min != null && <span><b>{d.avg_wait_min}m</b> avg wait</span>}
                  </div>
                  <footer>
                    {d.next && d.next.status === 'booked' && rows && (
                      <button className="btn small secondary" onClick={() => { const a = rows.find((r) => r.id === d.next!.appt_id); if (a) setStatus(a, 'checked_in', `${a.patient.name} checked in`) }}>
                        <UserCheck size={14} /> Check in #{d.next.token}
                      </button>
                    )}
                    <button className="btn small ghost" disabled={d.on_leave || !isToday} onClick={() => setDrawer({ doctorId: d.id })}><UserPlus size={14} /> Walk-in</button>
                  </footer>
                </article>
              ))}
              {sum.doctors.length === 0 && <p className="fd-muted">No doctors linked to this hospital yet. Ask the admin to add them.</p>}
            </div>
          </section>

          <section className="fd-sec">
            <div className="fd-sec-head">
              <h2>Appointments</h2>
              <div className="fd-search"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, doctor or token" aria-label="Search appointments" /></div>
            </div>
            <div className="fd-filters" role="tablist" aria-label="Filter by status">
              {STATUS_FILTERS.map((f) => (
                <button key={f.key} role="tab" aria-selected={filter === f.key} className={filter === f.key ? 'on' : ''} onClick={() => setFilter(f.key)}>
                  {f.label} <span className="count">{(rows ?? []).filter((a) => f.match(a.status)).length}</span>
                </button>
              ))}
            </div>
            {rows === null ? <Skeleton /> : list.length === 0 ? (
              <div className="fd-empty"><Users size={22} /><p>{rows.length ? 'Nothing matches this filter.' : 'No appointments on this day.'}</p>
                {isToday && <button className="btn small primary" onClick={() => setDrawer({})}><UserPlus size={14} /> Add a walk-in</button>}</div>
            ) : (
              <div className="fd-list">
                {list.map((a) => (
                  <div key={a.id} className={`fd-row st-${a.status} rail-${a.triage_level ?? 'none'}`}>
                    <span className="fd-token">#{a.token ?? '–'}</span>
                    <span className="fd-time"><b>{fmtTime(a.start_at)}</b>{a.checked_in_at && <small>in {fmtTime(a.checked_in_at)}</small>}</span>
                    <span className="fd-who">
                      <b>{a.patient.name}</b>
                      <small>{[a.patient.age && `${a.patient.age}y`, a.patient.sex].filter(Boolean).join(' · ')}{a.reason ? ` · ${a.reason.slice(0, 60)}` : ''}</small>
                    </span>
                    <span className="fd-doc-cell"><b>{a.doctor.name}</b><small>{a.department.name}</small></span>
                    <span className="fd-tags">
                      {a.source === 'walk_in' && <em className="tag walk">Walk-in</em>}
                      {a.source === 'phone' && <em className="tag phone">Phone</em>}
                      {a.mode === 'video' && <em className="tag video">Video</em>}
                      <em className={`tag st st-${a.status}`}>{APPT_LABEL[a.status] ?? a.status}</em>
                    </span>
                    <span className="fd-actions">
                      {a.status === 'booked' && a.mode === 'in_person' && <button className="btn small primary" onClick={() => setStatus(a, 'checked_in', `${a.patient.name} checked in`)}><UserCheck size={14} /> Check in</button>}
                      {a.status === 'checked_in' && <button className="btn small ghost" onClick={() => setStatus(a, 'booked', 'Check-in undone')}>Undo</button>}
                      {(a.status === 'booked' || a.status === 'checked_in') && (
                        <>
                          <button className="icon-btn" title="Move to another time" aria-label="Move to another time" onClick={() => setMoving(a)}><CalendarClock size={16} /></button>
                          <button className="icon-btn" title="Mark no-show" aria-label="Mark no-show" onClick={() => setStatus(a, 'no_show', `${a.patient.name} marked no-show`)}><UserX size={16} /></button>
                          <button className="icon-btn danger" title="Cancel appointment" aria-label="Cancel appointment" onClick={() => window.confirm(`Cancel ${a.patient.name}'s appointment?`) && setStatus(a, 'cancelled', 'Appointment cancelled')}><X size={16} /></button>
                        </>
                      )}
                      {a.status !== 'cancelled' && <a className="icon-btn" title="Print token slip" aria-label="Print token slip" href={`/reception/slip/${a.id}`} target="_blank" rel="noreferrer"><Printer size={16} /></a>}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {drawer && sum && (
        <WalkInDrawer hospitalId={sum.hospital.id} departments={sum.departments} doctorId={drawer.doctorId} initialPatient={drawer.patient}
          onClose={() => setDrawer(null)} onBooked={() => { load(); }} />
      )}
      {moving && sum && <MoveDialog appt={moving} hospitalId={sum.hospital.id} onClose={() => setMoving(null)} onDone={() => { setMoving(null); setFlash('Appointment moved'); load() }} />}
    </div>
  )
}

/* =====================================================================================
   WALK-IN / BOOKING DRAWER
   ===================================================================================== */
function WalkInDrawer({ hospitalId, departments, doctorId, initialPatient, onClose, onBooked }: {
  hospitalId: number; departments: Summary['departments']; doctorId?: number; initialPatient?: DeskPatient; onClose: () => void; onBooked: () => void
}) {
  const [step, setStep] = useState<1 | 2 | 3>(initialPatient ? 2 : 1)
  const [patient, setPatient] = useState<DeskPatient | null>(initialPatient ?? null)
  const [booked, setBooked] = useState<Appointment | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <Portal>
    <div className="fd-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="fd-drawer" role="dialog" aria-modal="true" aria-label="Book a patient">
        <header className="fd-dr-head">
          <div>
            <h2>{booked ? 'Booked' : 'New walk-in'}</h2>
            <ol className="fd-dr-steps">
              {['Patient', 'Doctor & time', 'Token'].map((t, i) => <li key={t} className={step > i + 1 ? 'done' : step === i + 1 ? 'on' : ''}><span>{step > i + 1 ? <Check size={12} /> : i + 1}</span>{t}</li>)}
            </ol>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="fd-dr-body">
          {step === 1 && <PatientStep onPick={(p) => { setPatient(p); setStep(2) }} />}
          {step === 2 && patient && (
            <BookStep hospitalId={hospitalId} departments={departments} patient={patient} doctorId={doctorId}
              onBack={initialPatient ? undefined : () => setStep(1)} onBooked={(a) => { setBooked(a); setStep(3); onBooked() }} />
          )}
          {step === 3 && booked && (
            <div className="fd-done">
              <div className="fd-done-ic"><Check size={30} /></div>
              <h3>{booked.patient.name}</h3>
              <div className="fd-done-token"><span>Token</span><b>#{booked.token}</b></div>
              <p>{booked.doctor.name} · {booked.department.name}<br />{fmtDate(booked.start_at)} · {booked.status === 'checked_in' ? 'Checked in' : 'Booked'}</p>
              <div className="fd-done-actions">
                <a className="btn primary" href={`/reception/slip/${booked.id}`} target="_blank" rel="noreferrer"><Printer size={16} /> Print token slip</a>
                <button className="btn ghost" onClick={() => { setPatient(null); setBooked(null); setStep(1) }}><UserPlus size={16} /> Next patient</button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
    </Portal>
  )
}

function PatientStep({ onPick }: { onPick: (p: DeskPatient) => void }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<DeskPatient[] | null>(null)
  const [mode, setMode] = useState<'search' | 'new'>('search')
  const [f, setF] = useState({ name: '', phone: '', age: '', sex: '', allergies: '', conditions: '', consent_given: false })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { inputRef.current?.focus() }, [mode])
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return }
    const t = setTimeout(() => api.get<DeskPatient[]>(`/api/reception/patients?q=${encodeURIComponent(q.trim())}`).then(setRes).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [q])

  async function register(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const p = await api.post<DeskPatient>('/api/reception/patients', { ...f, age: f.age ? Number(f.age) : null, sex: f.sex || null, allergies: f.allergies || null, conditions: f.conditions || null })
      onPick(p)
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  if (mode === 'new') {
    return (
      <form className="fd-form" onSubmit={register}>
        <button type="button" className="fd-back" onClick={() => setMode('search')}><ArrowLeft size={15} /> Back to search</button>
        <h3>Register a new patient</h3>
        <ErrorBox error={error} />
        <label>Full name<input ref={inputRef} required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Mobile number<input required inputMode="tel" placeholder="10-digit mobile" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        <div className="fd-two">
          <label>Age<input type="number" min={0} max={120} value={f.age} onChange={(e) => setF({ ...f, age: e.target.value })} /></label>
          <label>Sex<select value={f.sex} onChange={(e) => setF({ ...f, sex: e.target.value })}><option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label>
        </div>
        <label>Allergies <small>(ask: "any medicine allergies?")</small><input value={f.allergies} onChange={(e) => setF({ ...f, allergies: e.target.value })} placeholder="e.g. Penicillin, or None" /></label>
        <label>Existing conditions<input value={f.conditions} onChange={(e) => setF({ ...f, conditions: e.target.value })} placeholder="e.g. Diabetes, BP" /></label>
        <label className="fd-consent">
          <input type="checkbox" checked={f.consent_given} onChange={(e) => setF({ ...f, consent_given: e.target.checked })} />
          <span>The patient (or guardian) has read or been read the consent terms and agrees to SAM AI storing their details.</span>
        </label>
        <button className="btn primary block" disabled={busy || !f.consent_given}>{busy ? 'Saving…' : <>Register and continue <ArrowRight size={16} /></>}</button>
      </form>
    )
  }
  return (
    <div className="fd-form">
      <label className="fd-big-search"><Search size={18} />
        <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by mobile number or name" aria-label="Search patient" />
      </label>
      {res && res.length > 0 && (
        <ul className="fd-results">
          {res.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p)}>
                <Avatar name={p.name} size={36} />
                <span><b>{p.name}</b><small>{[p.phone, p.age && `${p.age}y`, p.sex].filter(Boolean).join(' · ')}{p.visits ? ` · ${p.visits} visit${p.visits > 1 ? 's' : ''}` : ''}</small></span>
                {p.next_appointment && <em className="tag walk">Has booking {fmtTime(p.next_appointment.start_at)}</em>}
                <ArrowRight size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {res && res.length === 0 && <p className="fd-muted">No patient found for “{q}”.</p>}
      <button type="button" className="fd-new" onClick={() => { setMode('new'); if (/^\+?\d[\d\s-]{5,}$/.test(q.trim())) setF((x) => ({ ...x, phone: q.trim() })); else if (q.trim()) setF((x) => ({ ...x, name: q.trim() })) }}>
        <UserPlus size={18} /><span><b>Register a new patient</b><small>First visit? Takes under a minute.</small></span><ArrowRight size={16} />
      </button>
    </div>
  )
}

function BookStep({ hospitalId, departments, patient, doctorId, onBack, onBooked }: {
  hospitalId: number; departments: Summary['departments']; patient: DeskPatient; doctorId?: number; onBack?: () => void; onBooked: (a: Appointment) => void
}) {
  const [reason, setReason] = useState('')
  const [route, setRoute] = useState<RouteRes | null>(null)
  const [deptId, setDeptId] = useState<number | null>(null)
  const [doctors, setDoctors] = useState<SlotDoctor[] | null>(null)
  const [docId, setDocId] = useState<number | null>(doctorId ?? null)
  const [source, setSource] = useState<'walk_in' | 'phone'>('walk_in')
  const [date, setDate] = useState(todayIST())
  const [slot, setSlot] = useState<string | null>(null)
  const [checkIn, setCheckIn] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [full, setFull] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const loadDoctors = useCallback(async (dep: number, d: string) => {
    setDoctors(null)
    setDoctors(await api.get<SlotDoctor[]>(`/api/hospitals/${hospitalId}/slots?department_id=${dep}&date=${d}`))
  }, [hospitalId])

  // A doctor picked from the board: start in their department
  useEffect(() => {
    if (!doctorId) return
    api.get<{ id: number; department_id: number }[]>(`/api/hospital/doctors?hospital_id=${hospitalId}`).then((ds) => {
      const d = ds.find((x) => x.id === doctorId)
      if (d) { setDeptId(d.department_id); loadDoctors(d.department_id, date) }
    }).catch(() => {})
  }, [doctorId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function suggest() {
    if (reason.trim().length < 3) return
    setError(null)
    try {
      const r = await api.post<RouteRes>('/api/reception/route', { reason, age: patient.age, date })
      setRoute(r)
      if (r.department) {
        setDeptId(r.department.id); setDoctors(r.doctors)
        const keep = r.doctors.find((d) => d.id === docId && d.slots.length)
        if (!keep) setDocId((r.doctors.find((d) => d.slots.length) ?? null)?.id ?? null)
      }
    } catch (e) { setError((e as Error).message) }
  }

  async function book(overflow = false) {
    if (!docId) return
    setBusy(true)
    setError(null)
    setFull(null)
    try {
      const walk = source === 'walk_in' && date === todayIST() && !slot
      const a = await api.post<Appointment>('/api/reception/appointments', {
        patient_id: patient.id, doctor_id: docId, reason: reason.trim() || 'General consultation', source,
        start_at: slot, walk_in: walk, overflow, check_in: source === 'walk_in' && checkIn && date === todayIST(),
      })
      onBooked(a)
    } catch (e) {
      const m = (e as Error).message
      if (/no free slot left today/i.test(m)) setFull(m); else setError(m)
    } finally { setBusy(false) }
  }

  const doc = doctors?.find((d) => d.id === docId)
  const emergency = route?.department_code === 'emergency'

  return (
    <div className="fd-form">
      {onBack && <button type="button" className="fd-back" onClick={onBack}><ArrowLeft size={15} /> Change patient</button>}
      <div className="fd-pt-card">
        <Avatar name={patient.name} size={40} />
        <div><b>{patient.name}</b><small>{[patient.phone, patient.age && `${patient.age}y`, patient.sex].filter(Boolean).join(' · ')}</small></div>
        {patient.allergies && !/^none$/i.test(patient.allergies) && <em className="tag allergy"><AlertTriangle size={12} /> {patient.allergies}</em>}
      </div>

      <div className="fd-seg" role="radiogroup" aria-label="Booking type">
        <button type="button" role="radio" aria-checked={source === 'walk_in'} className={source === 'walk_in' ? 'on' : ''} onClick={() => { setSource('walk_in'); setDate(todayIST()); setSlot(null) }}><UserRound size={15} /> Walk-in now</button>
        <button type="button" role="radio" aria-checked={source === 'phone'} className={source === 'phone' ? 'on' : ''} onClick={() => setSource('phone')}><Phone size={15} /> Phone booking</button>
      </div>

      <label>What's the problem?
        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} onBlur={suggest} placeholder="e.g. fever for 2 days, knee pain" />
      </label>
      <div className="fd-row-inline">
        <button type="button" className="btn small secondary" onClick={suggest} disabled={reason.trim().length < 3}><Stethoscope size={14} /> Suggest department</button>
        {route?.department && <span className="fd-suggest-txt">Suggested: <b>{route.department.name}</b> <small>({route.reasons.join(', ')})</small></span>}
      </div>
      {emergency && (
        <div className="alert emergency"><b>🚨 Emergency warning signs.</b> {route?.message ?? 'Send the patient to the emergency department now.'} Don't book an OPD slot.</div>
      )}

      {!emergency && (
        <>
          <div className="fd-two">
            <label>Department
              <select value={deptId ?? ''} onChange={(e) => { const v = Number(e.target.value); setDeptId(v); setDocId(null); setSlot(null); loadDoctors(v, date) }}>
                <option value="" disabled>Choose…</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
            {source === 'phone' && (
              <label>Date<input type="date" min={todayIST()} value={date} onChange={(e) => { setDate(e.target.value); setSlot(null); if (deptId) loadDoctors(deptId, e.target.value) }} /></label>
            )}
          </div>

          {deptId && doctors === null && <Skeleton rows={2} />}
          {doctors && (
            <div className="fd-docs">
              {doctors.length === 0 && <p className="fd-muted">No doctors in this department.</p>}
              {[...doctors].sort((x, y) => Number(!x.slots.length) - Number(!y.slots.length)).map((d) => (
                <button type="button" key={d.id} className={`fd-docpick ${docId === d.id ? 'on' : ''}`} disabled={!d.slots.length && !d.next_available && source === 'walk_in'}
                  onClick={() => { setDocId(d.id); setSlot(null); setFull(null) }}>
                  <Avatar name={d.name} src={d.photo_url} size={34} />
                  <span><b>{d.name}</b><small>{d.slots.length ? `${d.slots.length} free · next ${fmtTime(d.slots[0])}` : d.next_available ? `No slots ${source === 'walk_in' ? 'today' : 'this day'} · next free ${d.next_available}` : 'Not working this week'}</small></span>
                  {docId === d.id && <Check size={16} />}
                </button>
              ))}
            </div>
          )}

          {doc && (source === 'phone' || doc.slots.length > 0) && (
            <div className="fd-slots">
              <span className="fd-label">{source === 'walk_in' ? 'Time (leave empty for the next free slot)' : 'Pick a time'}</span>
              <div className="slots">
                {doc.slots.slice(0, 16).map((s) => <button type="button" key={s} className={`slot ${slot === s ? 'on' : ''}`} onClick={() => setSlot(slot === s ? null : s)}>{fmtTime(s)}</button>)}
                {doc.slots.length === 0 && <span className="fd-muted">No free slots on this date.</span>}
              </div>
            </div>
          )}

          {source === 'walk_in' && (
            <label className="fd-check"><input type="checkbox" checked={checkIn} onChange={(e) => setCheckIn(e.target.checked)} /> Patient is here: check in now</label>
          )}
          <ErrorBox error={error} />
          {full && (
            <div className="alert warn">
              {full}
              <div className="fd-row-inline"><button className="btn small primary" onClick={() => book(true)} disabled={busy}>Add at the end of today's queue</button></div>
            </div>
          )}
          <button className="btn primary block fd-book" disabled={busy || !docId || (source === 'phone' && !slot)} onClick={() => book(false)}>
            {busy ? 'Booking…' : source === 'walk_in' ? (slot ? `Book ${fmtTime(slot)} and give token` : 'Give next token') : 'Book appointment'}
          </button>
        </>
      )}
    </div>
  )
}

/* ---------------- move / reschedule ---------------- */
function MoveDialog({ appt, hospitalId, onClose, onDone }: { appt: Appointment; hospitalId: number; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(todayIST())
  const [doctors, setDoctors] = useState<SlotDoctor[] | null>(null)
  const [docId, setDocId] = useState(appt.doctor.id)
  const [slot, setSlot] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setDoctors(null)
    api.get<SlotDoctor[]>(`/api/hospitals/${hospitalId}/slots?department_id=${appt.department.id}&date=${date}`).then(setDoctors).catch((e) => setError(e.message))
  }, [date, hospitalId, appt.department.id])
  const doc = doctors?.find((d) => d.id === docId)
  async function save() {
    if (!slot) return
    try { await api.post(`/api/reception/appointments/${appt.id}/reschedule`, { start_at: slot, doctor_id: docId }); onDone() } catch (e) { setError((e as Error).message) }
  }
  return (
    <Portal>
    <div className="fd-overlay center" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="fd-modal" role="dialog" aria-modal="true" aria-label="Move appointment">
        <header className="fd-dr-head"><div><h2>Move appointment</h2><p className="fd-muted">{appt.patient.name} · now {fmtDate(appt.start_at)}</p></div><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
        <div className="fd-form">
          <div className="fd-two">
            <label>Date<input type="date" min={todayIST()} value={date} onChange={(e) => { setDate(e.target.value); setSlot(null) }} /></label>
            <label>Doctor<select value={docId} onChange={(e) => { setDocId(Number(e.target.value)); setSlot(null) }}>{(doctors ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          </div>
          {doctors === null ? <Skeleton rows={1} /> : (
            <div className="slots">
              {(doc?.slots ?? []).slice(0, 24).map((s) => <button key={s} type="button" className={`slot ${slot === s ? 'on' : ''}`} onClick={() => setSlot(s)}>{fmtTime(s)}</button>)}
              {doc && doc.slots.length === 0 && <span className="fd-muted">No free slots{doc.next_available ? `. Next free day: ${doc.next_available}` : ''}.</span>}
            </div>
          )}
          <ErrorBox error={error} />
          <button className="btn primary block" disabled={!slot} onClick={save}>Move to {slot ? fmtTime(slot) : '…'}</button>
        </div>
      </div>
    </div>
    </Portal>
  )
}

/* =====================================================================================
   PATIENTS
   ===================================================================================== */
export function ReceptionPatients() {
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const [res, setRes] = useState<DeskPatient[] | null>(null)
  const [sel, setSel] = useState<DeskPatient | null>(null)
  const [edit, setEdit] = useState<Partial<DeskPatient> | null>(null)
  const [sum, setSum] = useState<Summary | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = params.get('id')

  useEffect(() => { api.get<Summary>('/api/reception/summary').then(setSum).catch(() => {}) }, [])
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return }
    const t = setTimeout(() => api.get<DeskPatient[]>(`/api/reception/patients?q=${encodeURIComponent(q.trim())}`).then(setRes).catch((e) => setError(e.message)), 250)
    return () => clearTimeout(t)
  }, [q])
  const open = useCallback((pid: number | string) => {
    api.get<DeskPatient>(`/api/reception/patients/${pid}`).then((p) => { setSel(p); setEdit(null) }).catch((e) => setError(e.message))
  }, [])
  useEffect(() => { if (id) open(id) }, [id, open])

  async function saveEdit() {
    if (!sel || !edit) return
    try {
      await api.patch(`/api/reception/patients/${sel.id}`, { phone: edit.phone, age: edit.age ? Number(edit.age) : null, sex: edit.sex || null, allergies: edit.allergies, conditions: edit.conditions })
      open(sel.id)
    } catch (e) { setError((e as Error).message) }
  }

  return (
    <div className="container fd">
      <section className="fd-hero slim">
        <div><span className="fd-kicker"><Users size={14} /> Patients</span><h1>Find a patient</h1><p>Search by mobile number or name to see visits, update details or book.</p></div>
        <button className="btn primary" onClick={() => { setSel(null); setDrawer(true) }}><UserPlus size={17} /> New walk-in</button>
      </section>
      <ErrorBox error={error} />
      <div className="fd-pgrid">
        <div className="fd-pcol">
          <label className="fd-big-search"><Search size={18} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mobile number or name" aria-label="Search patients" /></label>
          {res === null ? <p className="fd-muted pad">Type at least 2 characters.</p> : res.length === 0 ? <p className="fd-muted pad">No patients found.</p> : (
            <ul className="fd-results">
              {res.map((p) => (
                <li key={p.id}><button type="button" className={sel?.id === p.id ? 'on' : ''} onClick={() => setParams({ id: String(p.id) })}>
                  <Avatar name={p.name} size={36} /><span><b>{p.name}</b><small>{[p.phone, p.age && `${p.age}y`, p.sex].filter(Boolean).join(' · ')}</small></span><ArrowRight size={16} />
                </button></li>
              ))}
            </ul>
          )}
        </div>
        <div className="fd-pdetail">
          {!sel ? (
            <div className="fd-empty tall"><Search size={24} /><p>Select a patient to see their details and visits.</p></div>
          ) : (
            <>
              <div className="fd-pcard">
                <header>
                  <Avatar name={sel.name} size={56} />
                  <div><h2>{sel.name}</h2><p>{[sel.age && `${sel.age} years`, sel.sex].filter(Boolean).join(' · ') || 'Age and sex not set'}{sel.email ? ` · ${sel.email}` : ''}</p></div>
                  <button className="btn primary small" onClick={() => setDrawer(true)}><CalendarClock size={15} /> Book</button>
                </header>
                {edit ? (
                  <div className="fd-form">
                    <div className="fd-two">
                      <label>Mobile<input value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label>
                      <label>Age<input type="number" value={edit.age ?? ''} onChange={(e) => setEdit({ ...edit, age: e.target.value as unknown as number })} /></label>
                    </div>
                    <label>Sex<select value={edit.sex ?? ''} onChange={(e) => setEdit({ ...edit, sex: e.target.value })}><option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label>
                    <label>Allergies<input value={edit.allergies ?? ''} onChange={(e) => setEdit({ ...edit, allergies: e.target.value })} /></label>
                    <label>Conditions<input value={edit.conditions ?? ''} onChange={(e) => setEdit({ ...edit, conditions: e.target.value })} /></label>
                    <div className="fd-row-inline"><button className="btn primary small" onClick={saveEdit}>Save</button><button className="btn ghost small" onClick={() => setEdit(null)}>Cancel</button></div>
                  </div>
                ) : (
                  <dl className="fd-kv">
                    <div><dt>Mobile</dt><dd>{sel.phone ?? '—'}</dd></div>
                    <div><dt>Allergies</dt><dd className={sel.allergies && !/^none$/i.test(sel.allergies) ? 'warn' : ''}>{sel.allergies || 'Not recorded'}</dd></div>
                    <div><dt>Conditions</dt><dd>{sel.conditions || '—'}</dd></div>
                    <div><dt>Visits here</dt><dd>{sel.visits}</dd></div>
                    <button className="btn ghost small" onClick={() => setEdit({ phone: sel.phone, age: sel.age, sex: sel.sex, allergies: sel.allergies, conditions: sel.conditions })}>Edit details</button>
                  </dl>
                )}
              </div>
              <h3 className="fd-h3">Appointments</h3>
              {(sel.appointments ?? []).length === 0 ? <p className="fd-muted">No appointments at this hospital yet.</p> : (
                <div className="fd-list">
                  {sel.appointments!.map((a) => (
                    <div key={a.id} className={`fd-row compact st-${a.status}`}>
                      <span className="fd-time"><b>{new Date(a.start_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</b><small>{fmtTime(a.start_at)}</small></span>
                      <span className="fd-who"><b>{a.doctor.name}</b><small>{a.department.name}{a.diagnosis ? ` · ${a.diagnosis}` : ''}</small></span>
                      <span className="fd-tags"><em className={`tag st st-${a.status}`}>{APPT_LABEL[a.status] ?? a.status}</em></span>
                      {a.status !== 'cancelled' && <a className="icon-btn" href={`/reception/slip/${a.id}`} target="_blank" rel="noreferrer" aria-label="Print slip"><Printer size={16} /></a>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {drawer && sum && <WalkInDrawer hospitalId={sum.hospital.id} departments={sum.departments} initialPatient={sel ?? undefined} onClose={() => setDrawer(false)} onBooked={() => sel && open(sel.id)} />}
    </div>
  )
}

/* =====================================================================================
   WAITING-ROOM QUEUE SCREEN (no app shell)
   ===================================================================================== */
interface DisplayData { hospital: string; updated_at: string; doctors: { doctor: string; department: string; now_serving: number | null; now_initials: string | null; next: { token: number; initials: string; here: boolean }[]; waiting: number }[] }

export function QueueDisplay() {
  const [data, setData] = useState<DisplayData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sound, setSound] = useState(false)
  const [changed, setChanged] = useState<string[]>([])
  const prev = useRef<Record<string, number | null>>({})
  const now = useClock()

  const announce = useCallback((doctor: string, token: number) => {
    try {
      const ctx = new AudioContext()
      ;[0, 0.22].forEach((t, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain()
        o.frequency.value = i ? 660 : 880
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t)
        g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + t + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.35)
        o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.4)
      })
      const u = new SpeechSynthesisUtterance(`Token number ${token}, please go to ${doctor.replace(/^Dr\.?\s*/i, 'Doctor ')}.`)
      u.lang = 'en-IN'
      setTimeout(() => speechSynthesis.speak(u), 600)
    } catch { /* audio not available */ }
  }, [])

  useEffect(() => {
    const load = () => api.get<DisplayData>('/api/reception/display').then((d) => {
      const fresh: string[] = []
      d.doctors.forEach((x) => {
        const before = prev.current[x.doctor]
        if (x.now_serving != null && before !== undefined && before !== x.now_serving) {
          fresh.push(x.doctor)
          if (sound) announce(x.doctor, x.now_serving)
        }
        prev.current[x.doctor] = x.now_serving
      })
      if (fresh.length) { setChanged(fresh); setTimeout(() => setChanged([]), 6000) }
      setData(d); setError(null)
    }).catch((e) => setError(e.message))
    load()
    const t = setInterval(load, 8000)
    return () => clearInterval(t)
  }, [sound, announce])

  return (
    <div className="qd">
      <header className="qd-head">
        <div className="qd-brand"><img src="/icon.png" alt="" /><div><b>{data?.hospital ?? 'SAM AI'}</b><span>OPD queue</span></div></div>
        <div className="qd-clock">{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</div>
        <button className="qd-sound" onClick={() => setSound(!sound)} aria-pressed={sound}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />} {sound ? 'Announcements on' : 'Turn on announcements'}</button>
      </header>
      {error && <p className="qd-err">{error}</p>}
      <main className="qd-grid">
        {data?.doctors.map((d) => (
          <section key={d.doctor} className={`qd-card ${changed.includes(d.doctor) ? 'flash' : ''}`}>
            <header><b>{d.doctor}</b><span>{d.department}</span></header>
            <div className="qd-now"><span>Now serving</span><b>{d.now_serving != null ? d.now_serving : '—'}</b><small>{d.now_initials ?? 'Please wait'}</small></div>
            <div className="qd-next">
              <span>Next</span>
              <div>{d.next.length ? d.next.map((n) => <em key={n.token} className={n.here ? 'here' : ''}>{n.token}<small>{n.initials}</small></em>) : <small className="qd-none">No one waiting</small>}</div>
            </div>
          </section>
        ))}
        {data && data.doctors.length === 0 && <p className="qd-empty"><BellRing size={28} /> No OPD patients today yet.</p>}
      </main>
      <footer className="qd-foot">Please keep your token slip ready. In an emergency, go straight to the emergency desk or call 112 / 108.</footer>
    </div>
  )
}

/* =====================================================================================
   TOKEN SLIP (printable, no app shell)
   ===================================================================================== */
type SlipData = Appointment & { hospital: Appointment['hospital'] & { address?: string; city?: string; emergency_phone?: string } }

export function TokenSlip() {
  const { id } = useParams()
  const nav = useNavigate()
  const [a, setA] = useState<SlipData | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api.get<SlipData>(`/api/reception/appointments/${id}/slip`).then(setA).catch((e) => setError(e.message)) }, [id])
  useEffect(() => { if (a) { const t = setTimeout(() => window.print(), 400); return () => clearTimeout(t) } }, [a])
  if (error) return <div className="slip-wrap"><p>{error}</p></div>
  if (!a) return <div className="slip-wrap"><Skeleton rows={2} /></div>
  return (
    <div className="slip-wrap">
      <div className="slip-actions no-print">
        <button className="btn ghost small" onClick={() => (window.history.length > 1 ? nav(-1) : window.close())}><ArrowLeft size={15} /> Back</button>
        <button className="btn primary small" onClick={() => window.print()}><Printer size={15} /> Print</button>
      </div>
      <article className="slip">
        <header><img src="/icon.png" alt="" /><div><b>{a.hospital.name}</b><small>{[a.hospital.address, a.hospital.city].filter(Boolean).join(', ')}</small></div></header>
        <div className="slip-token"><span>OPD token</span><b>{a.token ?? '—'}</b></div>
        <dl>
          <div><dt>Patient</dt><dd>{a.patient.name}{a.patient.age ? `, ${a.patient.age}y` : ''}</dd></div>
          <div><dt>Doctor</dt><dd>{a.doctor.name}</dd></div>
          <div><dt>Department</dt><dd>{a.department.name}</dd></div>
          <div><dt>Time</dt><dd>{fmtDate(a.start_at)}</dd></div>
          <div><dt>Booking</dt><dd>#{a.id} · {a.source === 'walk_in' ? 'Walk-in' : a.source === 'phone' ? 'Phone' : 'Online'}</dd></div>
        </dl>
        <p className="slip-note">Watch the screen in the waiting area for your token. Feeling much worse while waiting? Tell the desk immediately.</p>
        <footer>Emergency: {a.hospital.emergency_phone || '112 / 108'} · Powered by SAM AI</footer>
      </article>
    </div>
  )
}

export function Pill({ children }: { children: ReactNode }) { return <span className="pill">{children}</span> }

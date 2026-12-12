import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { t } from '../i18n'
import { Link, useSearchParams } from 'react-router-dom'
import { Activity, ArrowRight, BellRing, Building2, CalendarDays, Check, ChevronDown, DoorOpen, Phone, Stethoscope, Ticket, Video, X } from 'lucide-react'
import { useLive, useLiveRefresh } from '../live'
import { AllClearIllo, HospitalIllo } from '../illustrations'
import '../patient-pages.css'
import { api, getConfig } from '../api'
import { useAuth } from '../auth'
import { APPT_LABEL, Avatar, DoctorCard, addDays, ErrorBox, TriageBadge, VideoCall, fmtDate, fmtTime, istDate, todayIST as todayISTc } from '../components'
import type { Appointment, DoctorSlots, Hospital, RouteResult } from '../types'

const todayIST = todayISTc

export function HospitalBooking() {
  const [hospitals, setHospitals] = useState<Hospital[]>([])
  const [hospitalId, setHospitalId] = useState<number | null>(null)
  const [params] = useSearchParams()
  const [symptoms, setSymptoms] = useState(params.get('symptoms') ?? '')
  const [date, setDate] = useState(todayIST())
  const [route, setRoute] = useState<RouteResult | null>(null)
  const [deptId, setDeptId] = useState<number | null>(null)
  const [doctors, setDoctors] = useState<DoctorSlots[]>([])
  const [picked, setPicked] = useState<{ doctor: DoctorSlots; slot: string } | null>(null)
  const [mode, setMode] = useState<'in_person' | 'video'>('in_person')
  const [expanded, setExpanded] = useState<number[]>([])
  const [booked, setBooked] = useState<Appointment | null>(null)
  const [mine, setMine] = useState<Appointment[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const loadMine = useCallback(() => api.get<Appointment[]>('/api/appointments').then(setMine).catch(() => {}), [])
  useEffect(() => {
    api.get<Hospital[]>('/api/hospitals').then((h) => {
      setHospitals(h)
      if (h.length) setHospitalId(h[0].id)
    })
    loadMine()
  }, [loadMine])

  async function findDepartment(e: FormEvent) {
    e.preventDefault()
    if (!hospitalId) return
    setBusy(true)
    setError(null)
    setPicked(null)
    setBooked(null)
    try {
      const r = await api.post<RouteResult>('/api/hospitals/route', { hospital_id: hospitalId, symptoms, date })
      setRoute(r)
      setDeptId(r.department?.id ?? null)
      setDoctors(r.doctors)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function changeDeptOrDate(newDept: number | null, newDate: string) {
    setDeptId(newDept)
    setDate(newDate)
    setPicked(null)
    if (!hospitalId || !newDept) return
    setDoctors(await api.get<DoctorSlots[]>(`/api/hospitals/${hospitalId}/slots?department_id=${newDept}&date=${newDate}`))
  }

  async function book() {
    if (!picked || !route) return
    setBusy(true)
    setError(null)
    try {
      const a = await api.post<Appointment>('/api/appointments', {
        doctor_id: picked.doctor.id, start_at: picked.slot, reason: symptoms, mode,
        routing: { department_code: route.department_code, department_name: route.department_name, triage_level: route.triage_level, reasons: route.reasons },
      })
      setBooked(a)
      setPicked(null)
      setRoute(null)
      setSymptoms('')
      loadMine()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const hospital = hospitals.find((h) => h.id === hospitalId)
  const step = booked ? 4 : picked ? 3 : route?.department ? 2 : 1

  return (
    <div className="container hb">
      <section className="hb-hero">
        <div>
          <h1>{t("Book a hospital visit")}</h1>
          <p>{t("Tell us what's wrong. SAM AI picks the right department and shows doctors with free slots.")}</p>
        </div>
        <ol className="hb-steps" aria-label={t("Booking steps")}>
          {['Describe the problem', 'Pick doctor and time', 'Confirm'].map((t, i) => (
            <li key={t} className={step > i + 1 ? 'done' : step === i + 1 ? 'on' : ''} aria-current={step === i + 1 ? 'step' : undefined}>
              <span className="hbs-dot">{step > i + 1 ? <Check size={14} /> : i + 1}</span><span className="hbs-label">{t}</span>
            </li>
          ))}
        </ol>
      </section>

      <ErrorBox error={error} />
      {booked && (
        <div className="hb-booked" role="status">
          <span className="hbk-ic"><Check size={24} /></span>
          <div>
            <h2>{t("You're booked")}{booked.mode === 'video' ? t(" for a video consultation") : ''}</h2>
            <p><b>{booked.doctor.name}</b>, {booked.department.name}. {fmtDate(booked.start_at)}{booked.mode === 'video' ? t(". The doctor will call you here at that time.") : `, ${booked.hospital.name}.`}</p>
          </div>
          {booked.token != null && <span className="token big">{t("Token #")}{booked.token}</span>}
        </div>
      )}

      <div className="hb-layout">
        <form className="hb-card hb-form" onSubmit={findDepartment}>
          <div className="hb-field">
            <span className="hb-label">{t("Hospital")}</span>
            <div className="hb-hospital">
              <span className="hb-h-ic"><Building2 size={20} /></span>
              <select value={hospitalId ?? ''} onChange={(e) => setHospitalId(Number(e.target.value))} aria-label={t("Hospital")}>
                {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}{h.city ? `, ${h.city}` : ''}</option>)}
              </select>
              <ChevronDown size={18} className="hb-h-chev" />
            </div>
            {hospital?.emergency_phone && <small className="hb-hint"><Phone size={13} /> {t("Emergency desk: ")}<a href={`tel:${hospital.emergency_phone}`}>{hospital.emergency_phone}</a></small>}
          </div>

          <label className="hb-field">
            <span className="hb-label">{t("What problem are you facing?")}</span>
            <textarea rows={3} required minLength={3} value={symptoms} onChange={(e) => setSymptoms(e.target.value)}
              placeholder={t("e.g. itchy rash on my arms for a week, or knee pain when climbing stairs")} />
          </label>
          <div className="hb-quick" aria-label={t("Common problems")}>
            {QUICK.map((q) => (
              <button key={q} type="button" onClick={() => setSymptoms((s) => (s.trim() ? `${s.trim()}, ${q.toLowerCase()}` : q))}>{q}</button>
            ))}
          </div>

          <div className="hb-field">
            <span className="hb-label">{t("When?")}</span>
            <DayStrip value={date} onChange={setDate} />
          </div>

          <button className="btn primary block hb-go" disabled={busy || !symptoms.trim()}>
            {busy ? t("Finding…") : <>{t("Find the right doctor ")}<ArrowRight size={17} /></>}
          </button>
          <Link to="/patient/check" className="hb-alt"><Activity size={15} /> {t("Not sure? Do a symptom check first")}</Link>
        </form>

        <div className="hb-results">
          {route?.department_code === 'emergency' && (
            <div className="alert emergency">
              <b>🚨 {route.message}</b>
              <div className="small">{t("Reason: ")}{route.reasons.join(', ')}. {hospital?.emergency_phone && <>{t("Hospital emergency: ")}<a href={`tel:${hospital.emergency_phone}`}>{hospital.emergency_phone}</a></>}</div>
            </div>
          )}

          {!route && (
            <div className="hb-card hb-intro">
              <div className="hb-intro-art"><HospitalIllo /></div>
              <h2>{t("How booking works")}</h2>
              <ul>
                <li><span><Stethoscope size={16} /></span><div><b>{t("We find the department")}</b><small>{t("From what you describe, so you don't queue at the wrong counter.")}</small></div></li>
                <li><span><CalendarDays size={16} /></span><div><b>{t("You pick a doctor and time")}</b><small>{t("See experience, fees, languages and free slots.")}</small></div></li>
                <li><span><Ticket size={16} /></span><div><b>{t("Get a live token")}</b><small>{t("Watch the queue from your phone. Visit in person or by video.")}</small></div></li>
              </ul>
            </div>
          )}

          {route && route.department && (
            <div className="hb-card">
              <div className="hb-dept">
                <div>
                  <span className="hb-label">{t("Suggested department")}</span>
                  <h2>{route.department.name}</h2>
                  <p className="small muted">{t("Why: ")}{route.reasons.join(', ')}</p>
                </div>
                <TriageBadge level={route.triage_level} />
              </div>
              {route.triage_level === 'doctor_today' && <div className="alert warn small">{t("Your symptoms suggest seeing a doctor ")}<b>{t("today")}</b>{t(". Pick the earliest slot or visit the emergency department.")}</div>}
              <div className="hb-filters">
                <label className="hb-field">
                  <span className="hb-label">{t("Department")}</span>
                  <select value={deptId ?? ''} onChange={(e) => changeDeptOrDate(Number(e.target.value), date)}>
                    {hospital?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
                <div className="hb-field">
                  <span className="hb-label">{t("Date")}</span>
                  <DayStrip value={date} onChange={(d) => changeDeptOrDate(deptId, d)} compact />
                </div>
              </div>

              {doctors.length === 0 && <p className="muted">{t("No doctors available in this department.")}</p>}
              <div className="doc-grid">
                {doctors.map((d) => (
                  <DoctorCard key={d.id} d={d} compact>
                    <div className="dc-slots">
                      {d.slots.length === 0 ? (
                        d.next_available ? (
                          <p className="small">{t("No free slots on this date.")}{' '}
                            <button type="button" className="link" onClick={() => changeDeptOrDate(deptId, d.next_available!)}>
                              {t("Next available: ")}{new Date(d.next_available + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
                            </button>
                          </p>
                        ) : <p className="small muted">{t("Not taking bookings in the next three weeks.")}</p>
                      ) : (
                        <>
                          <p className="small muted">{d.slots.length} {t("free slot")}{d.slots.length > 1 ? 's' : ''}</p>
                          <div className="slots">
                            {(expanded.includes(d.id) ? d.slots : d.slots.slice(0, 9)).map((sl) => (
                              <button key={sl} type="button" className={`slot ${picked?.slot === sl && picked.doctor.id === d.id ? 'on' : ''}`}
                                onClick={() => setPicked({ doctor: d, slot: sl })}>{fmtTime(sl)}</button>
                            ))}
                            {d.slots.length > 9 && !expanded.includes(d.id) && (
                              <button type="button" className="slot more" onClick={() => setExpanded([...expanded, d.id])}>+{d.slots.length - 9} {t("more")}</button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </DoctorCard>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {picked && (
        <div className="hb-confirm" role="region" aria-label={t("Confirm booking")}>
          <Avatar name={picked.doctor.name} src={picked.doctor.photo_url} size={42} />
          <div className="hbc-info">
            <b>{picked.doctor.name}</b>
            <span>{fmtDate(picked.slot)}{(mode === 'video' ? picked.doctor.video_fee : picked.doctor.consultation_fee) != null && ` · ₹${mode === 'video' ? picked.doctor.video_fee : picked.doctor.consultation_fee}`}</span>
          </div>
          <div className="mode-toggle" role="radiogroup" aria-label={t("Consultation type")}>
            <button type="button" role="radio" aria-checked={mode === 'in_person'} className={mode === 'in_person' ? 'on' : ''} onClick={() => setMode('in_person')}><Building2 size={15} /> {t("Visit")}</button>
            <button type="button" role="radio" aria-checked={mode === 'video'} className={mode === 'video' ? 'on' : ''} onClick={() => setMode('video')}><Video size={15} /> {t("Video")}</button>
          </div>
          <button className="btn primary" disabled={busy} onClick={book}>{busy ? t("Booking…") : t("Confirm booking")}</button>
          <button type="button" className="hbc-x" aria-label={t("Cancel selection")} onClick={() => setPicked(null)}><X size={18} /></button>
        </div>
      )}

      <MyAppointments items={mine} onChange={loadMine} />
    </div>
  )
}

const QUICK = ['Fever', 'Stomach pain', 'Back pain', 'Skin rash', 'Eye problem', 'Child is unwell', 'Pregnancy check-up', 'Tooth pain']

function DayStrip({ value, onChange, compact }: { value: string; onChange: (d: string) => void; compact?: boolean }) {
  const today = todayIST()
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const inStrip = days.includes(value)
  return (
    <div className={`daystrip ${compact ? 'compact' : ''}`} role="radiogroup" aria-label={t("Date")}>
      {days.map((d, i) => {
        const dt = new Date(d + 'T00:00:00')
        return (
          <button key={d} type="button" role="radio" aria-checked={value === d} className={value === d ? 'on' : ''} onClick={() => onChange(d)}>
            <small>{i === 0 ? t("Today") : i === 1 ? t("Tomorrow") : dt.toLocaleDateString('en-IN', { weekday: 'short' })}</small>
            <b>{dt.getDate()}</b>
            <small>{dt.toLocaleDateString('en-IN', { month: 'short' })}</small>
          </button>
        )
      })}
      <label className={`ds-other ${!inStrip ? 'on' : ''}`}>
        <CalendarDays size={16} />
        <small>{!inStrip ? new Date(value + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : t("Other")}</small>
        <input type="date" min={today} value={value} onChange={(e) => e.target.value && onChange(e.target.value)} aria-label={t("Pick another date")} />
      </label>
    </div>
  )
}

function MyAppointments({ items, onChange }: { items: Appointment[]; onChange: () => void }) {
  const now = Date.now()
  const { user } = useAuth()
  const [jitsi, setJitsi] = useState('meet.jit.si')
  const [inCall, setInCall] = useState<number | null>(null)
  useEffect(() => { getConfig().then((c) => setJitsi(c.jitsi_domain)).catch(() => {}) }, [])
  const live = useLive()
  // The live connection refreshes this list the moment the queue moves. Polling is only a fallback.
  useLiveRefresh(onChange)
  useEffect(() => {
    if (!items.some((a) => ['booked', 'checked_in', 'in_consultation'].includes(a.status))) return
    const t = setInterval(onChange, live.connected ? 60000 : 15000)
    return () => clearInterval(t)
  }, [items, onChange, live.connected])
  const active = items.filter((a) => ['booked', 'checked_in', 'in_consultation'].includes(a.status)).sort((x, y) => x.start_at.localeCompare(y.start_at))
  const past = items.filter((a) => !active.includes(a))
  return (
    <>
      <div className="hb-sec-head"><h2>{t("Upcoming appointments")}</h2>{active.length > 0 && <span className="count">{active.length}</span>}
        {active.length > 0 && <span className={`live-dot ${live.connected ? 'on' : ''}`} title={live.connected ? t("Updates arrive instantly") : t("Reconnecting…")}>{live.connected ? t("Live") : t("Reconnecting")}</span>}
      </div>
      {active.some((a) => istDate(a.start_at) === todayIST() && a.mode === 'in_person') && live.canNotify && !live.notifyOn && (
        <div className="alert info med-notify">
          <BellRing size={18} />
          <span>{t("Get a phone alert when you're next and when it's your turn, even with this tab in the background.")}</span>
          <button className="btn secondary small" onClick={live.enableNotify}>{t("Turn on alerts")}</button>
        </div>
      )}
      {active.length === 0 ? (
        <div className="hb-card hb-empty">
          <div className="empty-illo sm"><AllClearIllo /></div>
          <div><b>{t("No visits booked yet")}</b><p>{t("When you book, your appointment shows here with a live token and queue position.")}</p></div>
        </div>
      ) : (
        <div className="appt-cards">
          {active.map((a) => {
            const isToday = istDate(a.start_at) === todayIST()
            return (
              <article key={a.id} className={`appt-card ${a.status === 'in_consultation' ? 'turn' : ''}`}>
                <div className="ac-date">
                  <span className="ac-day">{new Date(a.start_at).toLocaleDateString('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' })}</span>
                  <span className="ac-mon">{new Date(a.start_at).toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' })}</span>
                </div>
                <div className="ac-body">
                  <div className="row-between">
                    <span className="row gap"><Avatar name={a.doctor.name} src={a.doctor.photo_url} size={30} /><b>{a.doctor.name}</b></span>
                    {a.token != null && <span className="token">{t("Token #")}{a.token}</span>}
                  </div>
                  <div className="small muted">{a.department.name}, {a.mode === 'video' ? t("video consultation") : a.hospital.name}</div>
                  <div className="small">{fmtTime(a.start_at)}{isToday ? t(", today") : `, ${new Date(a.start_at).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' })}`}</div>
                  {a.video_active && a.video_room ? (
                    <div className="queue-box turn call-ready">
                      <span><b>{a.doctor.name} {t("is waiting for you on video.")}</b></span>
                      <button className="btn primary small" onClick={() => setInCall(inCall === a.id ? null : a.id)}><Video size={15} /> {inCall === a.id ? t("Hide call") : t("Join video call")}</button>
                    </div>
                  ) : a.status === 'in_consultation' ? (
                    <div className="queue-box turn"><b>{t("It's your turn.")}</b> {a.mode === 'video' ? t("The doctor will start the video call shortly.") : a.room ? <>{t("Please go to ")}<span className="room"><DoorOpen size={15} /> {a.room}</span> {t("now.")}</> : t("Please go in to see the doctor.")}</div>
                  ) : a.queue && isToday ? (
                    <div className="queue-box">
                      {a.queue.now_serving ? <>{t("Now with the doctor: ")}<b>#{a.queue.now_serving}</b>. </> : null}
                      {a.queue.ahead === 0 ? <b>{t("You're next.")}</b> : <><b>{a.queue.ahead}</b> {t("patient")}{a.queue.ahead > 1 ? 's' : ''} {t("ahead of you.")}</>}
                      {a.room && a.mode === 'in_person' && <> {t("Wait near ")}<span className="room"><DoorOpen size={15} /> {a.room}</span>.</>}
                    </div>
                  ) : null}
                </div>
                {inCall === a.id && a.video_active && a.video_room && (
                  <div className="ac-call"><VideoCall domain={jitsi} room={a.video_room} name={user?.name ?? 'Patient'} /></div>
                )}
                {a.status === 'booked' && new Date(a.start_at).getTime() > now && (
                  <button className="btn ghost small" onClick={async () => { await api.post(`/api/appointments/${a.id}/cancel`); onChange() }}>{t("Cancel")}</button>
                )}
              </article>
            )
          })}
        </div>
      )}

      {past.length > 0 && (
        <>
          <div className="hb-sec-head"><h2>{t("Past visits")}</h2></div>
          <div className="list">
            {past.map((a) => (
              <div key={a.id} className="past-visit">
                <div className="row-between">
                  <div><b>{a.doctor.name}</b> <span className="muted small">{a.department.name}, {fmtDate(a.start_at)}{a.mode === 'video' ? t(", video") : ''}</span></div>
                  <span className={`badge a-${a.status}`}>{APPT_LABEL[a.status] ?? a.status}</span>
                </div>
                {a.diagnosis && <p className="small"><b>{t("Diagnosis:")}</b> {a.diagnosis}</p>}
                {a.patient_advice && <p className="small pre"><b>{t("Advice:")}</b> {a.patient_advice}</p>}
                {a.prescription_id && <Link className="btn secondary small" to={`/prescriptions/${a.prescription_id}`}>{t("View prescription")}</Link>}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}

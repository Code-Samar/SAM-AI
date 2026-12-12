import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CheckCircle2, Clock3, Inbox, Plus, Siren, Trash2, Video } from 'lucide-react'
import { api, getConfig } from '../api'
import { AllClearIllo } from '../illustrations'
import { EnginePanel } from './SymptomCheck'
import { useAuth } from '../auth'
import { Avatar, ErrorBox, IconChip, LabTable, RxTable, StatusBadge, TRIAGE_LABEL, TriageBadge, VideoCall, fmtDate, fmtTime, CountUp, Skeleton } from '../components'
import type { DoctorCase, QueueItem, RxItem, Triage } from '../types'

export function DoctorQueue() {
  const [tab, setTab] = useState<'open' | 'reviewed'>('open')
  const [items, setItems] = useState<QueueItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const load = () => api.get<QueueItem[]>(`/api/doctor/queue?status=${tab}`).then(setItems).catch((e) => setError(e.message))
    setItems(null)
    load()
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [tab])

  const [filter, setFilter] = useState<'all' | 'emergency' | 'video' | 'today'>('all')
  const all = items ?? []
  const counts = {
    all: all.length,
    emergency: all.filter((q) => q.triage_level === 'emergency').length,
    video: all.filter((q) => q.consult_requested).length,
    today: all.filter((q) => q.triage_level === 'doctor_today').length,
  }
  const shown = all.filter((q) => filter === 'all' || (filter === 'emergency' && q.triage_level === 'emergency')
    || (filter === 'video' && q.consult_requested) || (filter === 'today' && q.triage_level === 'doctor_today'))
  const waitMin = (iso: string | null) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)) : null)
  const wait = (iso: string | null) => {
    const m = waitMin(iso)
    if (m == null) return '—'
    return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d`
  }

  return (
    <div className="container">
      <div className="page-head">
        <div><h1>Review queue</h1><p className="muted">Online cases sent by patients. Most urgent first, then longest waiting.</p></div>
        <div className="tabs">
          <button className={tab === 'open' ? 'active' : ''} onClick={() => setTab('open')}>Open</button>
          <button className={tab === 'reviewed' ? 'active' : ''} onClick={() => setTab('reviewed')}>Reviewed</button>
        </div>
      </div>
      <ErrorBox error={error} />

      {tab === 'open' && (
        <div className="stat-tiles">
          <button className={`stat-tile link ${filter === 'all' ? 'sel' : ''}`} onClick={() => setFilter('all')}><IconChip tone="blue"><Inbox size={20} /></IconChip><div><b><CountUp value={counts.all} /></b><span>Open cases</span></div></button>
          <button className={`stat-tile link ${filter === 'emergency' ? 'sel' : ''}`} onClick={() => setFilter('emergency')}><IconChip tone="red"><Siren size={20} /></IconChip><div><b><CountUp value={counts.emergency} /></b><span>Emergencies</span></div></button>
          <button className={`stat-tile link ${filter === 'today' ? 'sel' : ''}`} onClick={() => setFilter('today')}><IconChip tone="amber"><Clock3 size={20} /></IconChip><div><b><CountUp value={counts.today} /></b><span>Need a doctor today</span></div></button>
          <button className={`stat-tile link ${filter === 'video' ? 'sel' : ''}`} onClick={() => setFilter('video')}><IconChip tone="violet"><Video size={20} /></IconChip><div><b><CountUp value={counts.video} /></b><span>Video requests</span></div></button>
        </div>
      )}

      {items === null ? <Skeleton /> : shown.length === 0 ? (
        <div className="panel empty">{tab === 'open' ? <div className="empty-illo sm"><AllClearIllo /></div> : <CheckCircle2 size={22} />}<p>{tab === 'open' ? 'No cases waiting. You are all caught up.' : 'No reviewed cases yet.'}</p></div>
      ) : (
        <div className="case-cards">
          {shown.map((q) => (
            <Link key={q.id} to={`/doctor/cases/${q.id}`} className={`case-card rail-${q.triage_level ?? 'none'}`}>
              <div className="cc-who">
                <Avatar name={q.patient_name} size={42} />
                <div>
                  <b>{q.patient_name}</b>
                  <span className="small muted">{[q.patient_age && `${q.patient_age} y`, q.patient_sex].filter(Boolean).join(', ') || 'Age not given'}</span>
                </div>
              </div>
              <p className="cc-complaint">{q.chief_complaint || 'No description'}</p>
              <div className="cc-tags">
                <TriageBadge level={q.triage_level} />
                {q.consult_requested && <span className="chip video"><Video size={13} /> Video</span>}
                {q.red_flag_labels.map((l) => <span key={l} className="chip red">{l}</span>)}
              </div>
              <div className="cc-foot">
                <span className="small muted"><Clock3 size={13} /> {tab === 'open' ? `Waiting ${wait(q.submitted_at)}` : fmtDate(q.submitted_at)}</span>
                <span className="btn primary small">{tab === 'open' ? 'Review' : 'View'}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

const LEVELS: Triage[] = ['self_care', 'doctor_soon', 'doctor_today', 'emergency']

export function DoctorCasePage() {
  const { id } = useParams()
  const { user } = useAuth()
  const [c, setC] = useState<DoctorCase | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showText, setShowText] = useState<number | null>(null)
  const [f, setF] = useState({ decision: 'agree', doctor_triage_level: 'doctor_soon' as Triage, diagnosis: '', final_response: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [rx, setRx] = useState<RxItem[]>([])
  const [advice, setAdvice] = useState('')
  const [jitsi, setJitsi] = useState('meet.jit.si')
  const [inCall, setInCall] = useState(false)

  useEffect(() => {
    getConfig().then((c) => setJitsi(c.jitsi_domain)).catch(() => {})
  }, [])

  useEffect(() => {
    api.get<DoctorCase>(`/api/doctor/cases/${id}`).then((data) => {
      setRx(data.ai_assessment?.prescription?.map((i) => ({ ...i })) ?? [])
      setAdvice(data.ai_assessment?.self_care?.join('\n') ?? '')
      setC(data)
      const d = data.ai_draft
      const top = data.ai_assessment?.likely_condition ?? d?.differential?.[0]?.condition ?? ''
      setF((prev) => ({
        ...prev,
        doctor_triage_level: data.triage_level ?? 'doctor_soon',
        diagnosis: data.doctor_diagnosis ?? top,
        final_response: data.final_response ?? d?.patient_message_draft ?? '',
      }))
    }).catch((e) => setError(e.message))
  }, [id])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      setC(await api.post<DoctorCase>(`/api/doctor/cases/${id}/review`, {
        ...f, advice, prescription_items: rx.filter((i) => i.drug.trim()),
      }))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!c) return <div className="container"><ErrorBox error={error} />{!error && <Skeleton page />}</div>
  const d = c.ai_draft
  const p = c.patient
  const reviewed = c.status === 'reviewed'

  return (
    <div className="container">
      <Link to="/doctor" className="small">← Queue</Link>
      <div className="row-between">
        <h1>Case #{c.id}</h1>
        <div className="row gap"><StatusBadge status={c.status} /><TriageBadge level={c.triage_level} /></div>
      </div>

      <div className="review-layout">
        <div className="col">
          {c.consult_requested && c.consult_room && !reviewed && (
            <div className="card consult-box">
              <div className="row-between">
                <div><b>📹 Patient requested a video consultation</b><div className="small muted">Join, examine what you can, then sign your decision.</div></div>
                <button className="btn primary" onClick={() => setInCall(!inCall)}>{inCall ? 'Hide call' : 'Start video call'}</button>
              </div>
              {inCall && <VideoCall domain={jitsi} room={c.consult_room} name={user?.name ?? 'Doctor'} />}
            </div>
          )}

          {c.ai_assessment && (
            <div className="card ai-seen">
              <h3>What the AI told the patient</h3>
              <p><b>{c.ai_assessment.likely_condition}</b> <span className="muted small">({c.ai_assessment.confidence} confidence)</span></p>
              {c.ai_assessment.prescription?.length ? <RxTable items={c.ai_assessment.prescription} /> : <p className="small muted">No medicines given by AI.</p>}
              {c.ai_assessment.safety_warnings?.length ? <ul className="small">{c.ai_assessment.safety_warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
              <p className="tiny muted">Model: {c.model_version ?? '—'}</p>
            </div>
          )}

          <div className="card">
            <h3>Patient</h3>
            <div className="kv">
              <span>Name</span><b>{p.name}</b>
              <span>Age / sex</span><b>{p.age ?? '—'} / {p.sex ?? '—'}</b>
              <span>Conditions</span><b>{p.conditions || '—'}</b>
              <span>Allergies</span><b>{p.allergies || '—'}</b>
              <span>Medicines</span><b>{p.medications || '—'}</b>
            </div>
          </div>

          <EnginePanel caseId={c.id} />

          {c.red_flags.length > 0 && (
            <div className="card">
              <h3>Red flags (rule engine)</h3>
              {c.red_flags.map((r) => (
                <div key={r.rule_id} className={`flag-row ${r.negated ? 'negated' : r.level}`}>
                  <b>{r.label}</b> <span className="muted small">“{r.matched_text}”</span>
                  {r.negated ? <span className="chip">patient denied</span> : <span className="chip red">{TRIAGE_LABEL[r.level]}</span>}
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <h3>Conversation</h3>
            <div className="messages compact">
              {c.messages.map((m) => (
                <div key={m.id} className={`msg ${m.role}${m.content.startsWith('🚨') ? ' urgent' : ''}`}><div className="bubble">{m.content}</div></div>
              ))}
            </div>
          </div>

          {c.reports.length > 0 && (
            <div className="card">
              <h3>Reports</h3>
              {c.reports.map((r) => (
                <div key={r.id} className="report">
                  <div className="row-between small">
                    <b>{r.filename}</b>
                    <button className="link" onClick={() => setShowText(showText === r.id ? null : r.id)}>
                      {showText === r.id ? 'Hide' : 'Show'} raw text ({r.extraction_method})
                    </button>
                  </div>
                  <LabTable values={r.lab_values} />
                  {showText === r.id && <pre className="raw">{r.extracted_text || '(no text extracted)'}</pre>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="col">
          <div className="card ai-draft">
            <div className="row-between">
              <h3>AI draft</h3>
              <span className="small muted">AI triage: {c.ai_triage_level ? TRIAGE_LABEL[c.ai_triage_level] : '—'}</span>
            </div>
            <p className="tiny muted">Decision support only. Verify everything. The patient has not seen this.</p>
            {!d ? <p className="muted">No draft (emergency cases skip the AI draft).</p> : d.error ? <div className="alert error">{d.error}</div> : (
              <>
                {d.summary && <p>{d.summary}</p>}
                {d.differential?.length ? (
                  <>
                    <h4>Differential</h4>
                    <ul className="diff">
                      {d.differential.map((x, i) => (
                        <li key={i}><b>{x.condition}</b> <span className={`chip l-${x.likelihood}`}>{x.likelihood}</span><div className="small muted">{x.reasoning}</div></li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {d.abnormal_labs_noted?.length ? <><h4>Abnormal labs</h4><ul>{d.abnormal_labs_noted.map((x) => <li key={x}>{x}</li>)}</ul></> : null}
                {d.missing_information?.length ? <><h4>Still to ask</h4><ul>{d.missing_information.map((x) => <li key={x}>{x}</li>)}</ul></> : null}
                {d.suggested_tests?.length ? <><h4>Suggested tests</h4><ul>{d.suggested_tests.map((x) => <li key={x}>{x}</li>)}</ul></> : null}
                {d.suggested_plan && <><h4>Suggested plan</h4><p>{d.suggested_plan}</p></>}
                {d.red_flags_to_watch?.length ? <><h4>Safety-net advice</h4><ul>{d.red_flags_to_watch.map((x) => <li key={x}>{x}</li>)}</ul></> : null}
              </>
            )}
          </div>

          <form className="card review-form" onSubmit={submit}>
            <h3>{reviewed ? 'Your review' : 'Your decision'}</h3>
            <ErrorBox error={error} />
            <fieldset disabled={reviewed || busy}>
              <div className="seg">
                {(['agree', 'edit', 'reject'] as const).map((k) => (
                  <label key={k} className={f.decision === k ? 'on' : ''}>
                    <input type="radio" name="decision" checked={(reviewed ? c.review_decision : f.decision) === k} onChange={() => setF({ ...f, decision: k })} />
                    {k === 'agree' ? 'Agree with AI' : k === 'edit' ? 'Agree with edits' : 'Reject AI draft'}
                  </label>
                ))}
              </div>
              <label>Your triage level
                <select value={reviewed ? c.doctor_triage_level ?? '' : f.doctor_triage_level} onChange={(e) => setF({ ...f, doctor_triage_level: e.target.value as Triage })}>
                  {LEVELS.map((l) => <option key={l} value={l}>{TRIAGE_LABEL[l]}</option>)}
                </select>
              </label>
              <label>Diagnosis / impression
                <input required value={reviewed ? c.doctor_diagnosis ?? '' : f.diagnosis} onChange={(e) => setF({ ...f, diagnosis: e.target.value })} />
              </label>
              <label>Message to patient <span className="muted">(the patient sees exactly this)</span>
                <textarea required rows={7} value={reviewed ? c.final_response ?? '' : f.final_response} onChange={(e) => setF({ ...f, final_response: e.target.value })} />
              </label>
              <div className="rx-editor">
                <div className="row-between">
                  <b className="small">Prescription {rx.length > 0 && <span className="muted">(pre-filled from AI; edit before signing)</span>}</b>
                  {!reviewed && <button type="button" className="link" onClick={() => setRx([...rx, { drug: '', strength: '', dose: '', frequency: '', duration: '', instructions: '' }])}>+ Add medicine</button>}
                </div>
                {reviewed ? (
                  c.prescriptions.filter((p) => p.author === 'doctor').map((p) => <RxTable key={p.id} items={p.items} />)
                ) : rx.length === 0 ? <p className="small muted">No medicines.</p> : rx.map((item, i) => (
                  <div key={i} className="rx-row">
                    {(['drug', 'strength', 'dose', 'frequency', 'duration', 'instructions'] as const).map((k) => (
                      <input key={k} placeholder={k} value={item[k]} onChange={(e) => setRx(rx.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
                    ))}
                    <button type="button" className="link danger-link" onClick={() => setRx(rx.filter((_, j) => j !== i))}>✕</button>
                  </div>
                ))}
                {!reviewed && (
                  <label>Advice
                    <textarea rows={2} value={advice} onChange={(e) => setAdvice(e.target.value)} />
                  </label>
                )}
              </div>
              <label>Private notes <span className="muted">(not shown to patient)</span>
                <textarea rows={2} value={reviewed ? c.doctor_notes ?? '' : f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
              </label>
              {!reviewed && <button className="btn primary block">{busy ? 'Sending…' : `Sign and send as ${/^dr\.?\s/i.test(user?.name ?? '') ? user?.name : `Dr. ${user?.name}`}`}</button>}
            </fieldset>
            {reviewed && <p className="small muted">Reviewed {fmtDate(c.reviewed_at)}</p>}
          </form>
        </div>
      </div>
    </div>
  )
}


const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
interface Win { weekday: number; start: string; end: string; slot_minutes: number }
interface Leave { id: number; date: string; reason: string }

export function AvailabilityPage() {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const [wins, setWins] = useState<Win[] | null>(null)
  const [linked, setLinked] = useState(true)
  const [leaves, setLeaves] = useState<Leave[]>([])
  const [leaveDate, setLeaveDate] = useState('')
  const [leaveReason, setLeaveReason] = useState('')
  const [pvDate, setPvDate] = useState(today)
  const [preview, setPreview] = useState<{ start: string; taken: boolean }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)

  const loadPreview = (d: string) =>
    api.get<{ slots: { start: string; taken: boolean }[] }>(`/api/doctor/availability/preview?date=${d}`).then((r) => setPreview(r.slots)).catch(() => {})

  useEffect(() => {
    api.get<{ windows: Win[]; linked_to_hospital: boolean }>('/api/doctor/availability').then((r) => { setWins(r.windows); setLinked(r.linked_to_hospital) })
    api.get<Leave[]>('/api/doctor/leaves').then(setLeaves)
  }, [])
  useEffect(() => { loadPreview(pvDate) }, [pvDate])

  if (!wins) return <Skeleton rows={4} />

  const edit = (next: Win[]) => { setWins(next); setDirty(true); setSaved(null) }
  const update = (idx: number, patch: Partial<Win>) => edit(wins.map((w, i) => (i === idx ? { ...w, ...patch } : w)))
  const addHours = (day: number) => {
    const last = wins.filter((w) => w.weekday === day).sort((a, b) => a.start.localeCompare(b.start)).at(-1)
    const start = last ? (last.end < '16:00' ? '16:00' : last.end) : '09:00'
    const end = last ? (start < '19:00' ? '19:00' : '23:00') : '13:00'
    edit([...wins, { weekday: day, start, end, slot_minutes: last?.slot_minutes ?? 15 }])
  }
  const copyMonday = () => {
    const mon = wins.filter((w) => w.weekday === 0)
    edit([...wins.filter((w) => w.weekday < 1 || w.weekday > 4), ...[1, 2, 3, 4].flatMap((d) => mon.map((w) => ({ ...w, weekday: d })))])
  }

  async function save() {
    setBusy(true); setError(null)
    try {
      const r = await api.put<{ windows: Win[] }>('/api/doctor/availability', { windows: wins })
      setWins(r.windows); setDirty(false); setSaved('Hours saved. Patients can now book these slots.')
      loadPreview(pvDate)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  async function addLeave(e: FormEvent) {
    e.preventDefault(); setError(null)
    try {
      setLeaves(await api.post<Leave[]>('/api/doctor/leaves', { date: leaveDate, reason: leaveReason }))
      setLeaveDate(''); setLeaveReason(''); loadPreview(pvDate)
    } catch (err) { setError((err as Error).message) }
  }

  const free = preview.filter((p) => !p.taken).length
  const weeklyHours = wins.reduce((h, w) => {
    const [a, b] = [w.start, w.end].map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)))
    return h + Math.max(0, b - a) / 60
  }, 0)

  return (
    <div className="container">
      <div className="page-head">
        <div>
          <h1>My availability</h1>
          <p className="muted">Set the hours patients can book you. Changes apply to new bookings; existing appointments stay.</p>
        </div>
        <button className="btn primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : dirty ? 'Save hours' : 'Saved'}</button>
      </div>
      {!linked && <div className="alert warn">Your account isn't linked to a hospital department yet, so patients can't find you. Ask the admin to link it.</div>}
      <ErrorBox error={error} />
      {saved && <div className="alert ok">{saved}</div>}

      <div className="avail-layout">
        <section className="panel">
          <div className="panel-head">
            <h2>Weekly hours</h2>
            <div className="row gap">
              <span className="muted small">{weeklyHours.toFixed(1)} hours a week</span>
              <button className="btn ghost small" onClick={copyMonday} disabled={!wins.some((w) => w.weekday === 0)}>Copy Monday to Tue–Fri</button>
            </div>
          </div>
          {DAYS.map((name, day) => {
            const rows = wins.map((w, i) => ({ w, i })).filter(({ w }) => w.weekday === day).sort((a, b) => a.w.start.localeCompare(b.w.start))
            return (
              <div key={day} className={`day-row ${rows.length ? '' : 'closed'}`}>
                <div className="day-name">
                  <b>{name}</b>
                  <span className="small muted">{rows.length ? `${rows.length} session${rows.length > 1 ? 's' : ''}` : 'Not available'}</span>
                </div>
                <div className="day-windows">
                  {rows.map(({ w, i }) => (
                    <div key={i} className="win">
                      <input type="time" aria-label={`${name} start`} value={w.start} onChange={(e) => update(i, { start: e.target.value })} />
                      <span className="muted">to</span>
                      <input type="time" aria-label={`${name} end`} value={w.end} onChange={(e) => update(i, { end: e.target.value })} />
                      <select aria-label="Slot length" value={w.slot_minutes} onChange={(e) => update(i, { slot_minutes: Number(e.target.value) })}>
                        {[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} min slots</option>)}
                      </select>
                      <button className="icon-btn" aria-label="Remove hours" title="Remove" onClick={() => edit(wins.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                    </div>
                  ))}
                  <button className="btn ghost small" onClick={() => addHours(day)}><Plus size={15} /> Add hours</button>
                </div>
              </div>
            )
          })}
        </section>

        <div className="stack">
          <section className="panel">
            <h2>Days off</h2>
            <form className="leave-form" onSubmit={addLeave}>
              <input type="date" min={today} required value={leaveDate} onChange={(e) => setLeaveDate(e.target.value)} aria-label="Date" />
              <input placeholder="Reason (optional)" value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} />
              <button className="btn secondary">Add day off</button>
            </form>
            {leaves.length === 0 ? <p className="small muted">No upcoming days off.</p> : (
              <ul className="leave-list">
                {leaves.map((l) => (
                  <li key={l.id}>
                    <div><b>{new Date(l.date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</b>{l.reason && <span className="muted small"> {l.reason}</span>}</div>
                    <button className="icon-btn" aria-label="Remove day off" onClick={async () => { setLeaves(await api.del<Leave[]>(`/api/doctor/leaves/${l.id}`)); loadPreview(pvDate) }}><Trash2 size={16} /></button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>What patients see</h2>
              <input type="date" className="date-input" min={today} value={pvDate} onChange={(e) => setPvDate(e.target.value)} aria-label="Preview date" />
            </div>
            {dirty && <p className="small warn-text">Save your changes to update this preview.</p>}
            {preview.length === 0 ? <p className="small muted">No bookable slots on this date.</p> : (
              <>
                <p className="small muted">{free} free of {preview.length} slots</p>
                <div className="slots">
                  {preview.map((p) => <span key={p.start} className={`slot static ${p.taken ? 'taken' : ''}`} title={p.taken ? 'Booked' : 'Free'}>{fmtTime(p.start)}</span>)}
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { t } from '../i18n'
import { TodayMedsCard } from './RecordsPages'
import { MicButton } from '../speech'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Activity, CalendarPlus, FileText, HeartPulse, MessageSquarePlus, Siren } from 'lucide-react'
import { api, ApiError, getConfig } from '../api'
import { SamaiExplainer } from '../Explainer'
import { DoctorCallIllo } from '../illustrations'
import { useAuth } from '../auth'
import { ErrorBox, IconChip, LabTable, PageHero, RxTable, StatusBadge, TriageBadge, VideoCall, fmtDate, fmtTime, realAllergy, Skeleton } from '../components'
import type { AiAssessment, Appointment, CaseListItem, PatientCase, User } from '../types'

function ConsentGate({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('')
  const { setUser } = useAuth()
  useEffect(() => {
    api.get<{ text: string }>('/api/auth/consent').then((c) => setText(c.text))
  }, [])
  return (
    <div className="card">
      <h2>{t("Our terms have changed")}</h2>
      <div className="consent-box"><pre>{text}</pre></div>
      <button className="btn primary" onClick={async () => { setUser(await api.post<User>('/api/auth/consent')); onDone() }}>
        {t("I accept")}
      </button>
    </div>
  )
}

/** Shared "start a consultation" action, including the re-consent step. */
function useStartConsult() {
  const nav = useNavigate()
  const [needsConsent, setNeedsConsent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function start() {
    try {
      const c = await api.post<PatientCase>('/api/cases')
      nav(`/patient/cases/${c.id}`)
    } catch (e) {
      if (e instanceof ApiError && e.status === 428) setNeedsConsent(true)
      else setError((e as Error).message)
    }
  }
  const gate = needsConsent ? <div className="narrow"><ConsentGate onDone={() => { setNeedsConsent(false); start() }} /></div> : null
  return { start, gate, error }
}

interface RxListItem { id: number; author: 'ai' | 'doctor'; diagnosis: string; items: number; doctor: string | null; created_at: string; valid: boolean }

const CASE_FILTERS: { key: string; label: string; match: (s: string) => boolean }[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'open', label: 'In progress', match: (s) => s === 'intake' || s === 'ai_assessed' },
  { key: 'doctor', label: 'With doctor', match: (s) => s === 'awaiting_review' || s === 'emergency' },
  { key: 'replied', label: 'Doctor replied', match: (s) => s === 'reviewed' },
]

function CaseRow({ c }: { c: CaseListItem }) {
  return (
    <Link to={`/patient/cases/${c.id}`} className={`list-item rail-${c.triage_level ?? 'none'}`}>
      <div>
        <div className="li-title">{c.preview || t("New consultation")}</div>
        <div className="muted small">{t("Started ")}{fmtDate(c.created_at)}{c.reviewed_at ? `. Doctor replied ${fmtDate(c.reviewed_at)}` : ''}</div>
      </div>
      <StatusBadge status={c.status} />
    </Link>
  )
}

export function PatientHome() {
  const { user } = useAuth()
  const { start, gate, error: startError } = useStartConsult()
  const [cases, setCases] = useState<CaseListItem[] | null>(null)
  const [appts, setAppts] = useState<Appointment[]>([])
  const [rx, setRx] = useState<RxListItem[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.get<CaseListItem[]>('/api/cases').then(setCases).catch((e) => setError(e.message))
    api.get<Appointment[]>('/api/appointments').then(setAppts).catch(() => {})
    api.get<RxListItem[]>('/api/patient/prescriptions').then(setRx).catch(() => {})
  }, [])

  if (gate) return gate
  const next = appts.filter((a) => ['booked', 'checked_in', 'in_consultation'].includes(a.status)).sort((a, b) => a.start_at.localeCompare(b.start_at))[0]
  const waitingReply = (cases ?? []).filter((c) => c.status === 'awaiting_review' || c.status === 'emergency').length

  return (
    <div className="container">
      <PageHero
        title={<>{t("Hello, ")}{user?.name.split(' ')[0]}</>}
        subtitle={t("Tell us how you feel. SAM AI asks the right questions, and a doctor is one tap away.")}
        aside={
          <div className="hero-art" aria-hidden>
            <div className="ha-orb"><img src="/icon.png" alt="" /></div>
            <div className="ha-card ha-1"><span className="ha-dot teal" /><div><b>{t("Token #2")}</b><small>{t("You're next")}</small></div></div>
            <div className="ha-card ha-2"><span className="ha-dot blue" /><div><b>{t("Doctor replied")}</b><small>{t("Prescription ready")}</small></div></div>
          </div>
        }
      >
        <Link to="/patient/check" className="btn light"><Activity size={17} /> {t("Check my symptoms")}</Link>
        <button className="btn on-dark" onClick={start}><MessageSquarePlus size={17} /> {t("Start a consultation")}</button>
        <Link to="/hospital" className="btn on-dark"><CalendarPlus size={17} /> {t("Book a hospital visit")}</Link>
      </PageHero>
      <ErrorBox error={error || startError} />
      <TodayMedsCard />

      <div className="home-grid">
        <section className="panel home-card">
          <div className="hc-head"><IconChip tone="blue"><CalendarPlus size={20} /></IconChip><h2>{t("Next appointment")}</h2></div>
          {next ? (
            <div className="hc-appt">
              <div className="ac-date">
                <span className="ac-day">{new Date(next.start_at).toLocaleDateString('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' })}</span>
                <span className="ac-mon">{new Date(next.start_at).toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' })}</span>
              </div>
              <div>
                <b>{next.doctor.name}</b>
                <div className="small muted">{next.department.name}, {fmtTime(next.start_at)}{next.mode === 'video' ? t(", video call") : ''}</div>
                {next.token != null && <span className="token">{t("Token #")}{next.token}</span>}
              </div>
            </div>
          ) : <p className="muted">{t("No upcoming appointments.")}</p>}
          <Link to="/hospital" className="btn secondary small">{next ? t("View appointments") : t("Book a hospital visit")}</Link>
        </section>

        <section className="panel home-card">
          <div className="hc-head"><IconChip tone="teal"><MessageSquarePlus size={20} /></IconChip><h2>{t("Consultations")}</h2></div>
          {cases === null ? <Skeleton /> : cases.length === 0 ? (
            <p className="muted">{t("No consultations yet. Start one whenever you feel unwell.")}</p>
          ) : (
            <>
              <p className="small muted">{cases.length} {t("in total")}{waitingReply > 0 && `, ${waitingReply} waiting for a doctor`}</p>
              <ul className="hc-list">
                {cases.slice(0, 3).map((c) => (
                  <li key={c.id}><Link to={`/patient/cases/${c.id}`}>{c.preview || t("New consultation")}</Link><StatusBadge status={c.status} /></li>
                ))}
              </ul>
            </>
          )}
          <Link to="/patient/consultations" className="btn secondary small">{t("View all consultations")}</Link>
        </section>

        <section className="panel home-card">
          <div className="hc-head"><IconChip tone="violet"><FileText size={20} /></IconChip><h2>{t("Prescriptions")}</h2></div>
          {rx.length === 0 ? <p className="muted">{t("Your prescriptions will appear here after a consultation.")}</p> : (
            <ul className="hc-list">
              {rx.slice(0, 3).map((r) => (
                <li key={r.id}>
                  <Link to={`/prescriptions/${r.id}`}>{r.diagnosis || t("Prescription")}</Link>
                  <span className={`badge ${r.valid ? 's-reviewed' : 'muted'}`}>{r.valid ? (r.doctor ?? t("Doctor")) : t("AI demo")}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel home-card">
          <div className="hc-head"><IconChip tone="amber"><HeartPulse size={20} /></IconChip><h2>{t("My health profile")}</h2></div>
          <div className="kv">
            <span>{t("Age, sex")}</span><b>{[user?.age && `${user.age} y`, user?.sex].filter(Boolean).join(', ') || t("Not added")}</b>
            <span>{t("Allergies")}</span><b className={realAllergy(user?.allergies) ? 'allergy' : ''}>{realAllergy(user?.allergies) ?? t("None recorded")}</b>
            <span>{t("Conditions")}</span><b>{user?.conditions || t("None recorded")}</b>
            <span>{t("Medicines")}</span><b>{user?.medications || t("None recorded")}</b>
          </div>
          <span className="row gap wrap">
            <Link to="/patient/timeline" className="btn secondary small">{t("Health timeline")}</Link>
            <Link to="/patient/labs" className="btn secondary small">{t("Lab trends")}</Link>
            <Link to="/account" className="btn ghost small">{t("Update profile")}</Link>
          </span>
        </section>
      </div>

      <div className="emergency-strip">
        <IconChip tone="red"><Siren size={20} /></IconChip>
        <p><b>{t("Emergency?")}</b> {t("Chest pain, trouble breathing, stroke signs, heavy bleeding or thoughts of self-harm. Don't wait for an online reply.")}</p>
        <a className="btn danger small" href="tel:112">{t("Call 112")}</a>
      </div>

      <SamaiExplainer variant="app" onStartConsult={start} />
    </div>
  )
}

export function ConsultationsPage() {
  const { start, gate, error: startError } = useStartConsult()
  const [cases, setCases] = useState<CaseListItem[] | null>(null)
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.get<CaseListItem[]>('/api/cases').then(setCases).catch((e) => setError(e.message))
  }, [])

  if (gate) return gate
  const f = CASE_FILTERS.find((x) => x.key === filter) ?? CASE_FILTERS[0]
  const list = (cases ?? []).filter((c) => f.match(c.status))

  return (
    <div className="container">
      <div className="page-head">
        <div>
          <h1>{t("Consultations")}</h1>
          <p className="muted">{t("Every conversation with SAM AI and your doctors, newest first.")}</p>
        </div>
        <button className="btn primary" onClick={start}><MessageSquarePlus size={17} /> {t("Start a consultation")}</button>
      </div>
      <ErrorBox error={error || startError} />

      <div className="tabs filter-tabs" role="tablist" aria-label={t("Filter consultations")}>
        {CASE_FILTERS.map((x) => {
          const n = (cases ?? []).filter((c) => x.match(c.status)).length
          return <button key={x.key} role="tab" aria-selected={filter === x.key} className={filter === x.key ? 'active' : ''} onClick={() => setFilter(x.key)}>{t(x.label)} <span className="count">{n}</span></button>
        })}
      </div>

      {cases === null ? <Skeleton /> : list.length === 0 ? (
        <div className="panel empty">
          {cases.length === 0 ? <div className="empty-illo"><DoctorCallIllo /></div> : <MessageSquarePlus size={22} />}
          <p>{cases.length === 0 ? t("No consultations yet. When you feel unwell, a doctor is a message away.") : t("Nothing in this list.")}</p>
          {cases.length === 0 && <button className="btn primary small" onClick={start}>{t("Start your first consultation")}</button>}
        </div>
      ) : (
        <div className="list">{list.map((c) => <CaseRow key={c.id} c={c} />)}</div>
      )}
    </div>
  )
}

function AssessmentCard({ a }: { a: AiAssessment }) {
  return (
    <div className="assessment">
      <div className="as-head">
        <span>{t("🤖 SAM AI assessment")}</span>
        <span className="tiny">{t("Project demo, not medical advice")}</span>
      </div>
      <div className="as-body">
        <div className="row-between">
          <h3>{a.likely_condition}</h3>
          <div className="row gap">
            {a.confidence && <span className="chip">{t("confidence: ")}{a.confidence}</span>}
            <TriageBadge level={a.triage_level ?? null} />
          </div>
        </div>
        {a.explanation && <p>{a.explanation}</p>}
        {a.other_possibilities?.length ? <p className="small muted">{t("Other possibilities: ")}{a.other_possibilities.join(', ')}</p> : null}

        {a.doctor_required && (
          <div className="alert warn">
            <b>{t("Please consult a doctor.")}</b> {t("The AI did not prescribe because:")}
            <ul>{a.doctor_required_reasons?.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        )}
        {a.prescription?.length ? (<><h4>{t("Suggested medicines")}</h4><RxTable items={a.prescription} /></>) : null}
        {a.safety_warnings?.length ? (
          <div className="alert warn small">
            <b>{t("Safety checks")}</b>
            <ul>{a.safety_warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </div>
        ) : null}
        {a.self_care?.length ? (<><h4>{t("Self-care")}</h4><ul>{a.self_care.map((x) => <li key={x}>{x}</li>)}</ul></>) : null}
        {a.tests?.length ? (<><h4>{t("Tests to consider")}</h4><ul>{a.tests.map((x) => <li key={x}>{x}</li>)}</ul></>) : null}
        {a.see_doctor_if?.length ? (
          <div className="alert error small">
            <b>{t("See a doctor or go to hospital if:")}</b>
            <ul>{a.see_doctor_if.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        ) : null}
        {a.follow_up && <p className="small"><b>{t("Follow-up:")}</b> {a.follow_up}</p>}
      </div>
    </div>
  )
}

const FOLLOWUP_SUGGESTIONS = [
  'Can I take other painkillers with this?',
  'What should I eat and avoid?',
  'How long until I feel better?',
  'Can I go to work or college?',
  'When should I see a doctor?',
  'Is it contagious?',
]

export function CasePage() {
  const { id } = useParams()
  const [c, setC] = useState<PatientCase | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [follow, setFollow] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const fuEnd = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const { user } = useAuth()
  const [jitsi, setJitsi] = useState('meet.jit.si')
  const [inCall, setInCall] = useState(false)

  useEffect(() => {
    getConfig().then((c) => setJitsi(c.jitsi_domain)).catch(() => {})
  }, [])

  useEffect(() => {
    api.get<PatientCase>(`/api/cases/${id}`).then(setC).catch((e) => setError(e.message))
  }, [id])

  // Poll for the doctor's reply while waiting
  useEffect(() => {
    if (c?.status !== 'awaiting_review' && c?.status !== 'emergency') return
    const t = setInterval(() => api.get<PatientCase>(`/api/cases/${id}`).then(setC).catch(() => {}), 15000)
    return () => clearInterval(t)
  }, [c?.status, id])

  useEffect(() => {
    // scrollIntoView returns a Promise in newer browsers; don't return it from the effect
    const inThread = !!pending || !!c?.messages.some((m) => m.role === 'system' && m.content.startsWith('🤖 SAM AI has prepared'))
    ;(inThread && (pending || (c?.messages.at(-1)?.role === 'assistant')) ? fuEnd : endRef).current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [c?.messages.length, pending])

  async function run(label: string, fn: () => Promise<PatientCase>) {
    setBusy(label)
    setError(null)
    try {
      setC(await fn())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  function send(e: FormEvent) {
    e.preventDefault()
    const content = text.trim()
    if (!content) return
    setText('')
    run('send', () => api.post(`/api/cases/${id}/messages`, { content }))
  }

  function ask(question: string) {
    const content = question.trim()
    if (!content) return
    setFollow('')
    setPending(content)
    run('followup', () => api.post(`/api/cases/${id}/followup`, { content })).finally(() => setPending(null))
  }

  if (!c) return <div className="container"><ErrorBox error={error} />{!error && <Skeleton page />}</div>

  const open = c.status === 'intake'
  const canFollowUp = ['ai_assessed', 'awaiting_review', 'reviewed'].includes(c.status) && !!(c.ai_assessment || c.final_response)
  // Messages after the assessment are the follow-up thread, shown under the assessment card.
  const markerIdx = c.messages.findIndex((m) => m.role === 'system' && m.content.startsWith('🤖 SAM AI has prepared'))
  const mainMsgs = markerIdx >= 0 ? c.messages.slice(0, markerIdx + 1) : c.messages
  const thread = markerIdx >= 0 ? c.messages.slice(markerIdx + 1).filter((m) => !m.content.startsWith('✅ Your case has been sent')) : []
  const askedText = thread.filter((m) => m.role === 'patient').map((m) => m.content)
  const suggestions = FOLLOWUP_SUGGESTIONS.filter((q) => !askedText.includes(q)).slice(0, 4)
  const canAskDoctor = c.status === 'intake' || c.status === 'ai_assessed'
  const patientMsgs = c.messages.filter((m) => m.role === 'patient').length
  const hasPatientMsg = patientMsgs > 0

  return (
    <div className="container case-layout">
      <div className="chat card">
        <div className="chat-head">
          <div>
            <Link to="/patient/consultations" className="small">{t("← All consultations")}</Link>
            <h2>{t("Consultation #")}{c.id}</h2>
          </div>
          <StatusBadge status={c.status} />
        </div>

        {c.status === 'emergency' && (
          <div className="alert emergency">
            <b>{t("🚨 Possible emergency.")}</b> {t("Call ")}<a href="tel:112">112</a> {t("or ")}<a href="tel:108">108</a> {t("now, or go to the nearest hospital.")}
          </div>
        )}

        <div className="messages">
          {mainMsgs.map((m) => (
            <div key={m.id} className={`msg ${m.role}${m.content.startsWith('🚨') ? ' urgent' : ''}`}>
              <div className="bubble">{m.content}</div>
            </div>
          ))}
          {busy === 'send' && <div className="msg assistant"><div className="bubble typing">…</div></div>}
          <div ref={endRef} />
        </div>

        {c.ai_assessment && <AssessmentCard a={c.ai_assessment} />}

        {(thread.length > 0 || canFollowUp) && (
          <section className="followup" aria-label={t("Follow-up questions to SAM AI")}>
            <div className="fu-head">
              <span className="fu-av"><img src="/icon.png" alt="" /></span>
              <div>
                <h3>{t("Ask SAM AI a follow-up question")}</h3>
                <p>{t("About your medicines, food, rest, or when to see a doctor.")}{c.final_response ? t(" Your doctor's advice always comes first.") : ''}</p>
              </div>
            </div>
            {thread.length > 0 && (
              <div className="messages fu-thread">
                {thread.map((m) => (
                  <div key={m.id} className={`msg ${m.role}${m.content.startsWith('🚨') || m.content.startsWith('⚠️') ? ' urgent' : ''}`}>
                    <div className="bubble">{m.content.replace(/^\[MOCK AI\] /, '')}</div>
                  </div>
                ))}
              </div>
            )}
            {pending && (
              <div className="messages fu-thread">
                <div className="msg patient"><div className="bubble">{pending}</div></div>
                <div className="msg assistant"><div className="bubble typing-dots" aria-label={t("SAM AI is typing")}><i /><i /><i /></div></div>
              </div>
            )}
            {canFollowUp && (
              <>
                {suggestions.length > 0 && !pending && (
                  <div className="fu-suggest">
                    {suggestions.map((q) => <button key={q} type="button" onClick={() => ask(q)} disabled={!!busy}>{q}</button>)}
                  </div>
                )}
                <form className="composer fu-composer" onSubmit={(e) => { e.preventDefault(); ask(follow) }}>
                  <textarea
                    value={follow}
                    onChange={(e) => setFollow(e.target.value)}
                    placeholder={t("Type your question… (English or Hindi)")}
                    rows={2}
                    maxLength={2000}
                    aria-label={t("Your follow-up question")}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(follow) } }}
                  />
                  <MicButton compact value={follow} onText={setFollow} />
                  <button className="btn primary" disabled={!!busy || !follow.trim()}>{t("Ask")}</button>
                </form>
                <p className="fu-foot">{t("Project demo. SAM AI won't start new medicines. New or worse symptoms? Use \"Video call a doctor\".")}</p>
              </>
            )}
            <div ref={fuEnd} />
          </section>
        )}

        {c.consult_room && c.status === 'awaiting_review' && (
          <div className="consult-box">
            <div className="row-between">
              <div>
                <b>{t("📹 Video consultation")}</b>
                <div className="small muted">{t("A doctor will join this call. Allow camera and microphone when asked.")}</div>
              </div>
              <button className="btn primary" onClick={() => setInCall(!inCall)}>{inCall ? t("Hide call") : t("Join video call")}</button>
            </div>
            {inCall && <VideoCall domain={jitsi} room={c.consult_room} name={user?.name ?? 'Patient'} />}
          </div>
        )}

        {c.final_response && (
          <div className="doctor-reply">
            <div className="dr-head">{t("Doctor's reply ")}<span className="muted small">{fmtDate(c.reviewed_at)}</span></div>
            <div className="dr-body">{c.final_response}</div>
          </div>
        )}

        <ErrorBox error={error} />
        {open && (
          <form className="composer" onSubmit={send}>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("Describe your problem… (English or Hindi)")}
              rows={2}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send(e)
                }
              }}
            />
            <MicButton compact value={text} onText={setText} />
            <button className="btn primary" disabled={!!busy || !text.trim()}>{t("Send")}</button>
          </form>
        )}
      </div>

      <aside className="side">
        <div className="card">
          <h3>{t("Reports")}</h3>
          <p className="muted small">{t("Upload blood tests or other reports (PDF, JPG, PNG). Values are checked against the range printed on your report.")}</p>
          {open && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,image/png,image/jpeg"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) run('upload', () => api.upload(`/api/cases/${id}/reports`, f))
                  e.target.value = ''
                }}
              />
              <button className="btn outline block" disabled={!!busy} onClick={() => fileRef.current?.click()}>
                {busy === 'upload' ? t("Reading report…") : t("⬆ Upload report")}
              </button>
            </>
          )}
          {c.reports.map((r) => (
            <div key={r.id} className="report">
              <div className="small"><b>{r.filename}</b></div>
              <LabTable values={r.lab_values} />
            </div>
          ))}
          {!open && c.reports.length === 0 && <p className="muted small">{t("No reports uploaded.")}</p>}
        </div>

        {c.prescriptions.length > 0 && (
          <div className="card">
            <h3>{t("Prescriptions")}</h3>
            {c.prescriptions.map((rx) => (
              <Link key={rx.id} to={`/prescriptions/${rx.id}`} className="rx-link">
                <span><b>{rx.diagnosis || t("Prescription")}</b></span>
                <span className="small muted">{rx.author === 'doctor' ? t("Signed by doctor") : t("AI demo, not valid")}, {rx.items.length} {t("medicine")}{rx.items.length === 1 ? '' : 's'}</span>
              </Link>
            ))}
          </div>
        )}

        {canAskDoctor && (
          <div className="card">
            <h3>{open ? t("Next step") : t("Want a doctor too?")}</h3>
            {open && (
              <>
                <p className="muted small">{t("After answering a few questions, choose how you want to be treated.")}</p>
                <button
                  className="btn primary block"
                  disabled={!!busy || patientMsgs < 2}
                  title={patientMsgs < 2 ? t("Answer a few questions first") : ''}
                  onClick={() => run('assess', () => api.post(`/api/cases/${id}/assessment`))}
                >
                  {busy === 'assess' ? t("AI is assessing…") : t("🤖 Get AI diagnosis & treatment")}
                </button>
                <div className="or">{t("or talk to a doctor")}</div>
              </>
            )}
            <button className="btn outline block" disabled={!!busy || !hasPatientMsg}
              onClick={() => run('consult', () => api.post(`/api/cases/${id}/consult`))}>
              {busy === 'consult' ? t("Requesting…") : t("📹 Video call a doctor")}
            </button>
            <button className="btn link-btn block" disabled={!!busy || !hasPatientMsg}
              onClick={() => run('submit', () => api.post(`/api/cases/${id}/submit`))}>
              {busy === 'submit' ? t("Sending…") : t("Send to a doctor by message")}
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}

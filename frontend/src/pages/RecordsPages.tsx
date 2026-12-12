import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink } from 'react-router-dom'
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, BellRing, CalendarDays, Check, ChevronLeft, ChevronRight,
  Download, FileText, FlaskConical, Hospital, Minus, Pill, Plus, Table2, Upload, X,
} from 'lucide-react'
import { api, ApiError, getToken } from '../api'
import { ErrorBox, Skeleton, TriageBadge, addDays, todayIST } from '../components'
import { locale, t, useT } from '../i18n'
import { useLive, useLiveRefresh } from '../live'
import type { Dose, LabPoint, LabSeries, MedPlanT, PlanSuggestion, TimelineItem } from '../types'

const Portal = ({ children }: { children: ReactNode }) => createPortal(children, document.body)

const fmtD = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleDateString(locale(), { timeZone: 'Asia/Kolkata', ...opts })
const fmtT = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

/* ---------------------------------------------------------------- shared header */

function RecordsHeader({ title, sub, actions }: { title: string; sub: string; actions?: ReactNode }) {
  useT()
  return (
    <header className="rec-head">
      <div>
        <h1>{t(title)}</h1>
        <p>{t(sub)}</p>
      </div>
      {actions && <div className="rec-actions">{actions}</div>}
      <nav className="rec-tabs" aria-label={t('My health')}>
        <NavLink to="/patient/timeline"><CalendarDays size={16} /> {t('Timeline')}</NavLink>
        <NavLink to="/patient/labs"><FlaskConical size={16} /> {t('Lab trends')}</NavLink>
        <NavLink to="/patient/medicines"><Pill size={16} /> {t('Medicines')}</NavLink>
      </nav>
    </header>
  )
}

/* ---------------------------------------------------------------- timeline */

const TYPE_META: Record<TimelineItem['type'], { label: string; icon: ReactNode }> = {
  check: { label: 'Symptom check', icon: <Activity size={16} /> },
  visit: { label: 'Visit', icon: <Hospital size={16} /> },
  rx: { label: 'Prescription', icon: <Pill size={16} /> },
  report: { label: 'Lab report', icon: <FileText size={16} /> },
}
const STATUS_TXT: Record<string, string> = {
  booked: 'Booked', checked_in: 'Checked in', in_consultation: 'With doctor', completed: 'Completed', cancelled: 'Cancelled',
  no_show: 'Missed', reviewed: 'Doctor replied', ai_assessed: 'AI assessed', awaiting_review: 'With doctor', intake: 'Not finished', emergency: 'Emergency',
}

async function downloadPdf() {
  const res = await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api/me/timeline.pdf`, { headers: { Authorization: `Bearer ${getToken()}` } })
  if (!res.ok) throw new Error(t('Could not make the PDF. Please try again.'))
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = /filename="(.+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'health-timeline.pdf'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

type PatientCard = { name: string; age: number | null; sex: string | null; allergies: string | null; conditions: string | null; medications: string | null }

export function TimelinePage() {
  useT()
  const [data, setData] = useState<{ patient: PatientCard; items: TimelineItem[] } | null>(null)
  const [filter, setFilter] = useState<'all' | TimelineItem['type']>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api.get<typeof data>('/api/me/timeline').then(setData).catch((e) => setError(e.message)), [])
  useEffect(() => { load() }, [load])
  useLiveRefresh(load)

  const items = (data?.items ?? []).filter((i) => filter === 'all' || i.type === filter)
  const groups = useMemo(() => {
    const out: { key: string; label: string; items: TimelineItem[] }[] = []
    for (const it of items) {
      const key = it.date ? fmtD(it.date, { year: 'numeric', month: 'long' }) : '—'
      const g = out.find((x) => x.key === key)
      if (g) g.items.push(it)
      else out.push({ key, label: key, items: [it] })
    }
    return out
  }, [items])
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: data?.items.length ?? 0 }
    for (const i of data?.items ?? []) c[i.type] = (c[i.type] ?? 0) + 1
    return c
  }, [data])

  async function pdf() {
    setBusy(true)
    setError(null)
    try { await downloadPdf() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="rec container">
      <RecordsHeader title={t("My health record")} sub={t("Every check, visit, prescription and lab report in one place, newest first.")}
        actions={<button className="btn primary" onClick={pdf} disabled={busy || !data?.items.length}><Download size={17} /> {busy ? t('Making PDF…') : t('Download PDF')}</button>} />
      <ErrorBox error={error} />
      {!data ? <Skeleton rows={5} /> : (
        <div className="ht-grid">
          <div>
            <div className="ht-filter" role="group" aria-label={t('Show')}>
              {(['all', 'check', 'visit', 'rx', 'report'] as const).map((k) => (
                <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {k === 'all' ? t('All') : t(TYPE_META[k].label + 's')} <span>{counts[k] ?? 0}</span>
                </button>
              ))}
            </div>
            {items.length === 0 ? (
              <div className="rec-empty">
                <CalendarDays size={28} />
                <b>{t('Nothing here yet')}</b>
                <p>{t('Your symptom checks, hospital visits, prescriptions and lab reports will appear here.')}</p>
                <Link className="btn primary small" to="/patient/check">{t('Start a symptom check')}</Link>
              </div>
            ) : groups.map((g) => (
              <section key={g.key} className="ht-month">
                <h2>{t(g.label)}</h2>
                <ol className="ht">
                  {g.items.map((it) => <TimelineRow key={it.id} it={it} />)}
                </ol>
              </section>
            ))}
          </div>
          <aside className="ht-side">
            <div className="rec-card">
              <h3>{t('Health summary')}</h3>
              <dl className="ht-facts">
                <div><dt>{t('Age')}</dt><dd>{data.patient.age ?? t('Not given')}</dd></div>
                <div><dt>{t('Sex')}</dt><dd>{data.patient.sex ? t(data.patient.sex[0].toUpperCase() + data.patient.sex.slice(1)) : t('Not given')}</dd></div>
                <div><dt>{t('Allergies')}</dt><dd className={data.patient.allergies ? 'warn' : ''}>{data.patient.allergies || t('None recorded')}</dd></div>
                <div><dt>{t('Long-term conditions')}</dt><dd>{data.patient.conditions || t('None recorded')}</dd></div>
                <div><dt>{t('Regular medicines')}</dt><dd>{data.patient.medications || t('None recorded')}</dd></div>
              </dl>
              <Link to="/account" className="btn secondary small block">{t('Edit in Account')}</Link>
            </div>
            <div className="rec-card tip">
              <FileText size={18} />
              <p>{t('Take the PDF to any doctor. It lists your allergies first, then every visit and result.')}</p>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}

function TimelineRow({ it }: { it: TimelineItem }) {
  const meta = TYPE_META[it.type]
  return (
    <li className={`ht-item ty-${it.type}`}>
      <span className="ht-dot" aria-hidden>{meta.icon}</span>
      <Link to={it.link} className="ht-card">
        <div className="ht-top">
          <span className="ht-kind">{t(meta.label)}</span>
          <time>{it.date ? `${fmtD(it.date, { day: 'numeric', month: 'short' })}, ${fmtT(it.date)}` : ''}</time>
        </div>
        <b className="ht-title">{t(it.title)}</b>
        {it.detail && <p className="ht-detail">{it.detail}</p>}
        <div className="ht-meta">
          {it.result && <span className="ht-result">{t('Result')}: <b>{it.result}</b>{it.by ? ` (${t(it.by)})` : ''}</span>}
          {it.triage && <TriageBadge level={it.triage} />}
          {it.type === 'visit' && it.status && <span className={`badge a-${it.status}`}>{t(STATUS_TXT[it.status] ?? it.status)}</span>}
          {it.type === 'rx' && (it.valid ? <span className="badge ok">{t('Signed by doctor')}</span> : <span className="badge warn">{t('Not valid')}</span>)}
          {it.medicines && it.medicines.length > 0 && <span className="ht-meds">{it.medicines.join(' · ')}</span>}
          {it.type === 'report' && <span className="small muted">{t('{n} values read', { n: it.values ?? 0 })}</span>}
          {it.abnormal && it.abnormal.length > 0 && <span className="ht-abn"><AlertTriangle size={14} /> {it.abnormal.join(', ')}</span>}
        </div>
        {it.advice && <p className="ht-advice">{it.advice}</p>}
      </Link>
    </li>
  )
}

/* ---------------------------------------------------------------- lab trends */

export function LabTrendsPage() {
  useT()
  const [data, setData] = useState<{ reports: number; series: LabSeries[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'warn' | 'bad'; text: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [tableFor, setTableFor] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const load = useCallback(() => api.get<typeof data>('/api/me/labs').then(setData).catch((e) => setError(e.message)), [])
  useEffect(() => { load() }, [load])

  async function upload(f: File | undefined) {
    if (!f) return
    setUploading(true)
    setMsg(null)
    setError(null)
    try {
      const r = await api.upload<{ read: number; alert: { level: string; labels: string[] } | null }>('/api/me/reports', f)
      if (r.alert?.level === 'emergency') setMsg({ tone: 'bad', text: t('Some results need urgent care: {x}. Call 112 or 108, or go to the nearest emergency now.', { x: r.alert.labels.join(', ') }) })
      else if (r.alert) setMsg({ tone: 'warn', text: t('Show these results to a doctor today: {x}.', { x: r.alert.labels.join(', ') }) })
      else if (r.read) setMsg({ tone: 'ok', text: t('Report added. We read {n} values from it.', { n: r.read }) })
      else setMsg({ tone: 'warn', text: t("Report saved, but we couldn't read any values from it. A clear PDF from the lab works best.") })
      await load()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setUploading(false)
      if (file.current) file.current.value = ''
    }
  }

  const multi = data?.series.filter((s) => s.points.length > 1) ?? []
  const single = data?.series.filter((s) => s.points.length === 1) ?? []

  return (
    <div className="rec container">
      <RecordsHeader title={t("Lab trends")} sub={t("Your test results over time, from the reports you upload. High and low are judged by the range printed on each report.")}
        actions={<>
          <input ref={file} type="file" accept="application/pdf,image/png,image/jpeg" hidden onChange={(e) => upload(e.target.files?.[0])} />
          <button className="btn primary" onClick={() => file.current?.click()} disabled={uploading}><Upload size={17} /> {uploading ? t('Reading report…') : t('Add a lab report')}</button>
        </>} />
      <ErrorBox error={error} />
      {msg && <div className={`alert ${msg.tone === 'ok' ? 'ok' : msg.tone === 'bad' ? 'error' : 'warn'}`} role="status">{t(msg.text)}</div>}
      {!data ? <Skeleton rows={4} /> : data.series.length === 0 ? (
        <div className="rec-empty">
          <FlaskConical size={28} />
          <b>{t('No lab values yet')}</b>
          <p>{t('Upload a blood test report (PDF or photo). Upload a few over time and you will see how each value changes.')}</p>
          <button className="btn primary small" onClick={() => file.current?.click()}><Upload size={15} /> {t('Add a lab report')}</button>
        </div>
      ) : (
        <>
          <p className="small muted lab-count">{t('From {n} reports.', { n: data.reports })}</p>
          <div className="lab-grid">
            {multi.map((s) => <LabCard key={s.key} s={s} table={tableFor === s.key} onTable={() => setTableFor(tableFor === s.key ? null : s.key)} />)}
          </div>
          {single.length > 0 && (
            <>
              <h2 className="lab-sub">{t('Only one result so far')}</h2>
              <div className="lab-singles">
                {single.map((s) => (
                  <div key={s.key} className="lab-single">
                    <span>{t(s.label)}</span>
                    <b>{s.latest.value} <small>{s.unit}</small></b>
                    <FlagPill p={s.latest} />
                  </div>
                ))}
              </div>
            </>
          )}
          <p className="tiny muted lab-note">{t('This shows your numbers; it is not a diagnosis. Ask your doctor what a change means for you.')}</p>
        </>
      )}
    </div>
  )
}

function FlagPill({ p }: { p: LabPoint }) {
  if (p.flag === 'normal') return <span className="flag-pill ok"><Check size={13} /> {t('In range')}</span>
  return <span className={`flag-pill ${p.flag}`}>{p.flag === 'high' ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />} {t(p.flag === 'high' ? 'High' : 'Low')}</span>
}

function rangeText(p: LabPoint, unit: string) {
  if (p.ref_low != null && p.ref_high != null) return `${p.ref_low}–${p.ref_high} ${unit}`
  if (p.ref_high != null) return `< ${p.ref_high} ${unit}`
  if (p.ref_low != null) return `> ${p.ref_low} ${unit}`
  return '—'
}

function LabCard({ s, table, onTable }: { s: LabSeries; table: boolean; onTable: () => void }) {
  const first = s.points[0]
  return (
    <article className="lab-card">
      <header>
        <div>
          <h3>{t(s.label)}</h3>
          <span className="tiny muted">{t('Normal range')}: {rangeText(s.latest, s.unit)}</span>
        </div>
        <button className="icon-btn" onClick={onTable} aria-pressed={table} title={t(table ? 'Show chart' : 'Show as table')} aria-label={t(table ? 'Show chart' : 'Show as table')}>
          {table ? <Activity size={17} /> : <Table2 size={17} />}
        </button>
      </header>
      <div className="lab-now">
        <b className="num">{s.latest.value}</b><span>{s.unit}</span>
        <FlagPill p={s.latest} />
      </div>
      {s.change != null && (
        <p className="lab-change">
          {s.change === 0 ? <Minus size={15} /> : s.change < 0 ? <ArrowDownRight size={15} /> : <ArrowUpRight size={15} />}
          <span>
            {s.change === 0 ? t('Same as last time') : t('{d} {unit} since last report', { d: `${s.change > 0 ? '+' : '−'}${Math.abs(s.change)}`, unit: s.unit })}
            {s.direction && <em className={s.direction}>{t(s.direction === 'back_in' ? 'back in the normal range' : s.direction === 'closer' ? 'closer to the normal range' : 'further from the normal range')}</em>}
          </span>
        </p>
      )}
      {table ? (
        <table className="lab-table">
          <thead><tr><th>{t('Date')}</th><th>{t('Result')}</th><th>{t('Range')}</th></tr></thead>
          <tbody>
            {[...s.points].reverse().map((p, i) => (
              <tr key={i}><td>{fmtD(p.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td className="num"><b>{p.value}</b> {s.unit} <FlagPill p={p} /></td><td className="num muted">{rangeText(p, s.unit)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : <TrendChart s={s} />}
      <p className="tiny muted">{t('First: {v} on {d}', { v: `${first.value} ${s.unit}`, d: fmtD(first.date, { day: 'numeric', month: 'short', year: 'numeric' }) })}</p>
    </article>
  )
}

function niceStep(raw: number) {
  if (!(raw > 0)) return 1
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
}

/** One series over time: 2px line, ≥8px markers, the normal range as a quiet band,
 *  out-of-range points ringed and labelled in the tooltip (never colour alone). */
function TrendChart({ s }: { s: LabSeries }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 340, H = 150, pad = { l: 40, r: 16, t: 12, b: 24 }, inset = 10
  const pts = s.points
  const times = pts.map((p) => new Date(p.date).getTime())
  const t0 = Math.min(...times), t1 = Math.max(...times)
  const lows = pts.map((p) => p.ref_low).filter((x): x is number => x != null)
  const highs = pts.map((p) => p.ref_high).filter((x): x is number => x != null)
  const bandLo = lows.length ? Math.max(...lows) : null
  const bandHi = highs.length ? Math.min(...highs) : null
  const vals = pts.map((p) => p.value)
  let lo = Math.min(...vals, ...(bandLo != null && bandLo > 0 ? [bandLo] : []), ...(bandHi != null ? [bandHi] : []))
  let hi = Math.max(...vals, ...(bandHi != null ? [bandHi] : []), ...(bandLo != null && bandLo > 0 ? [bandLo] : []))
  const span = hi - lo || Math.abs(hi) || 1
  lo -= span * 0.15
  hi += span * 0.15
  if (Math.min(...vals) >= 0 && lo < 0) lo = 0
  const step = niceStep((hi - lo) / 3)
  lo = Math.floor(lo / step) * step
  hi = Math.ceil(hi / step) * step
  const iw = W - pad.l - pad.r - 2 * inset
  const x = (tm: number) => pad.l + inset + (t1 === t0 ? iw / 2 : ((tm - t0) / (t1 - t0)) * iw)
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b)
  const ticks: number[] = []
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(6)))
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(times[i]).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const hp = hover != null ? pts[hover] : null
  return (
    <div className="trend">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('{label} over time', { label: t(s.label) })} onMouseLeave={() => setHover(null)}>
        {bandLo != null || bandHi != null ? (
          <rect x={pad.l} width={W - pad.l - pad.r}
            y={y(Math.min(hi, bandHi ?? hi))} height={Math.max(0, y(Math.max(lo, bandLo ?? lo)) - y(Math.min(hi, bandHi ?? hi)))}
            className="trend-band" />
        ) : null}
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="trend-grid" />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="trend-tick">{v}</text>
          </g>
        ))}
        <path d={path} className="trend-line" />
        {pts.map((p, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}
            aria-label={`${fmtD(p.date, { day: 'numeric', month: 'short', year: 'numeric' })}: ${p.value} ${s.unit}, ${t(p.flag === 'normal' ? 'In range' : p.flag === 'high' ? 'High' : 'Low')}`}>
            <circle cx={x(times[i])} cy={y(p.value)} r={16} fill="transparent" />
            <circle cx={x(times[i])} cy={y(p.value)} r={hover === i ? 6 : 4.5} className={`trend-pt ${p.flag}`} />
          </g>
        ))}
        {pts.map((p, i) => (i === 0 || i === pts.length - 1) ? (
          <text key={`l${i}`} x={x(times[i])} y={H - 6} textAnchor={i === 0 ? 'start' : 'end'} className="trend-tick">
            {fmtD(p.date, { month: 'short', year: 'numeric' })}
          </text>
        ) : null)}
      </svg>
      {hp && hover != null && (
        <div className="trend-tip" style={{ left: `${(x(times[hover]) / W) * 100}%`, top: `${(y(hp.value) / H) * 100}%` }}>
          <b>{hp.value} {s.unit}</b> <span className={`tt-flag ${hp.flag}`}>{t(hp.flag === 'normal' ? 'In range' : hp.flag === 'high' ? 'High' : 'Low')}</span>
          <small>{fmtD(hp.date, { day: 'numeric', month: 'short', year: 'numeric' })}</small>
        </div>
      )}
      <span className="trend-key"><i /> {t('Normal range')}</span>
    </div>
  )
}

/* ---------------------------------------------------------------- medicines */

type RemindersData = {
  date: string
  doses: Dose[]
  plans: MedPlanT[]
  prescriptions: { id: number; date: string; doctor: string | null; diagnosis: string; medicines: number; has_reminders: boolean }[]
}

const SLOT_NAME = (hhmm: string) => {
  const h = Number(hhmm.slice(0, 2))
  return h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 20 ? 'Evening' : 'Night'
}

export function MedicinesPage() {
  useT()
  const [day, setDay] = useState(todayIST())
  const [data, setData] = useState<RemindersData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [setupRx, setSetupRx] = useState<number | null>(null)
  const live = useLive()
  const load = useCallback(() => api.get<RemindersData>(`/api/me/reminders?date=${day}`).then(setData).catch((e) => setError(e.message)), [day])
  useEffect(() => { load() }, [load])
  useLiveRefresh(load)

  async function mark(d: Dose, status: Dose['status']) {
    setError(null)
    try {
      const out = await api.post<Dose>(`/api/me/doses/${d.id}`, { status })
      setData((x) => x && { ...x, doses: x.doses.map((i) => (i.id === d.id ? out : i)) })
      load()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function stop(p: MedPlanT) {
    if (!window.confirm(t('Stop reminders for {drug}? Doses you already ticked stay in your record.', { drug: p.drug }))) return
    await api.del(`/api/me/reminders/${p.id}`).catch((e) => setError(e.message))
    load()
  }

  const doses = data?.doses ?? []
  const groups = useMemo(() => {
    const g: { slot: string; time: string; items: Dose[] }[] = []
    for (const d of doses) {
      const time = new Date(d.due_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
      const last = g[g.length - 1]
      if (last && last.time === time) last.items.push(d)
      else g.push({ slot: SLOT_NAME(time), time, items: [d] })
    }
    return g
  }, [doses])
  const taken = doses.filter((d) => d.status === 'taken').length
  const isToday = day === todayIST()
  const now = Date.now()
  const active = data?.plans.filter((p) => p.active && !p.finished) ?? []
  const done = data?.plans.filter((p) => !p.active || p.finished) ?? []
  const todo = data?.prescriptions.filter((r) => !r.has_reminders) ?? []

  return (
    <div className="rec container">
      <RecordsHeader title={t("Medicines")} sub={t("Reminders made from your doctor's prescription. Tick each dose when you take it.")} />
      <ErrorBox error={error} />
      {live.canNotify && !live.notifyOn && (
        <div className="alert info med-notify">
          <BellRing size={18} />
          <span>{t('Get a pop-up on this phone or computer when a dose is due, even if SAM AI is in another tab.')}</span>
          <button className="btn secondary small" onClick={live.enableNotify}>{t('Turn on alerts')}</button>
        </div>
      )}
      {!data ? <Skeleton rows={4} /> : (
        <div className="med-grid">
          <section className="rec-card med-day">
            <div className="med-day-head">
              <button className="icon-btn" aria-label={t('Previous day')} onClick={() => setDay(addDays(day, -1))}><ChevronLeft size={18} /></button>
              <div>
                <b>{isToday ? t('Today') : fmtD(day + 'T06:00:00Z', { weekday: 'long' })}</b>
                <span>{fmtD(day + 'T06:00:00Z', { day: 'numeric', month: 'long' })}</span>
              </div>
              <button className="icon-btn" aria-label={t('Next day')} onClick={() => setDay(addDays(day, 1))}><ChevronRight size={18} /></button>
              {doses.length > 0 && (
                <div className="med-progress" aria-label={t('{a} of {b} doses taken', { a: taken, b: doses.length })}>
                  <svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18" className="mp-bg" /><circle cx="22" cy="22" r="18" className="mp-fg"
                    strokeDasharray={`${(taken / doses.length) * 113.1} 113.1`} /></svg>
                  <span><b>{taken}/{doses.length}</b> {t('taken')}</span>
                </div>
              )}
            </div>
            {doses.length === 0 ? (
              <div className="rec-empty slim">
                <Pill size={24} />
                <b>{t('No doses on this day')}</b>
                {todo.length > 0 && <p>{t('Set up reminders from a prescription below.')}</p>}
              </div>
            ) : groups.map((g) => (
              <div key={g.time} className="med-slot">
                <div className="med-slot-head"><span>{t(g.slot)}</span><time>{fmtT(g.items[0].due_at)}</time></div>
                {g.items.map((d) => {
                  const late = d.status === 'due' && new Date(d.due_at).getTime() < now - 2 * 3600e3
                  const dueSoon = new Date(d.due_at).getTime() <= now + 3 * 3600e3
                  return (
                    <div key={d.id} className={`dose s-${d.status} ${late ? 'late' : ''}`}>
                      <span className="dose-ic" aria-hidden>{d.status === 'taken' ? <Check size={18} /> : d.status === 'skipped' ? <X size={18} /> : <Pill size={18} />}</span>
                      <div className="dose-txt">
                        <b>{d.drug}</b>
                        <span>{[d.dose, d.instructions].filter(Boolean).join(', ')}</span>
                        {d.status === 'taken' && d.marked_at && <small>{t('Taken at {time}', { time: fmtT(d.marked_at) })}</small>}
                        {d.status === 'skipped' && <small>{t('Skipped')}</small>}
                        {late && <small className="late-txt">{t('Missed? Take it only if your doctor said a late dose is okay.')}</small>}
                      </div>
                      <div className="dose-act">
                        {d.status === 'due' && !dueSoon ? (
                          <span className="dose-later">{t('Due at {time}', { time: fmtT(d.due_at) })}</span>
                        ) : d.status === 'due' ? (
                          <>
                            <button className="btn primary small" onClick={() => mark(d, 'taken')}><Check size={15} /> {t('Taken')}</button>
                            <button className="btn ghost small" onClick={() => mark(d, 'skipped')}>{t('Skip')}</button>
                          </>
                        ) : <button className="btn ghost small" onClick={() => mark(d, 'due')}>{t('Undo')}</button>}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </section>

          <aside className="med-side">
            {todo.length > 0 && (
              <div className="rec-card">
                <h3>{t('Set up reminders')}</h3>
                <p className="small muted">{t("From your doctor's prescriptions.")}</p>
                {todo.map((r) => (
                  <div key={r.id} className="rx-offer">
                    <div><b>{r.diagnosis || t('Prescription')}</b><span>{r.doctor} · {fmtD(r.date, { day: 'numeric', month: 'short' })} · {t('{n} medicines', { n: r.medicines })}</span></div>
                    <button className="btn primary small" onClick={() => setSetupRx(r.id)}><Plus size={15} /> {t('Set reminders')}</button>
                  </div>
                ))}
              </div>
            )}
            <div className="rec-card">
              <h3>{t('Current courses')}</h3>
              {active.length === 0 ? <p className="small muted">{t('No medicine courses running.')}</p> : active.map((p) => <PlanRow key={p.id} p={p} onStop={() => stop(p)} />)}
            </div>
            {done.length > 0 && (
              <details className="rec-card">
                <summary><b>{t('Finished or stopped')}</b> <span className="muted small">({done.length})</span></summary>
                {done.map((p) => <PlanRow key={p.id} p={p} />)}
              </details>
            )}
            <p className="tiny muted">{t("Reminders help you remember. They don't replace your doctor's instructions. Don't stop or change a medicine without asking your doctor.")}</p>
          </aside>
        </div>
      )}
      {setupRx != null && <ReminderSetup rxId={setupRx} onClose={() => setSetupRx(null)} onDone={() => { setSetupRx(null); setDay(todayIST()); load() }} />}
    </div>
  )
}

function PlanRow({ p, onStop }: { p: MedPlanT; onStop?: () => void }) {
  return (
    <div className="plan-row">
      <div className="plan-top">
        <b>{p.drug}</b>
        {onStop && <button className="link small" onClick={onStop}>{t('Stop')}</button>}
      </div>
      <span className="small muted">{p.times.map((x) => x).join(', ')} · {p.finished || !p.active ? t('Ended {d}', { d: fmtD(p.end_date + 'T06:00:00Z', { day: 'numeric', month: 'short' }) }) : t('until {d}', { d: fmtD(p.end_date + 'T06:00:00Z', { day: 'numeric', month: 'short' }) })}</span>
      {p.adherence != null && (
        <div className="adh">
          <div className="adh-bar"><span style={{ width: `${p.adherence}%` }} /></div>
          <small>{t('{a} of {b} doses taken so far', { a: p.taken, b: p.past })}{p.missed ? ` · ${t('{n} missed', { n: p.missed })}` : ''}</small>
        </div>
      )}
    </div>
  )
}

const PRESETS = [
  { label: 'Morning', time: '08:00' }, { label: 'Afternoon', time: '14:00' }, { label: 'Evening', time: '18:00' }, { label: 'Night', time: '21:00' },
]

/** Turn a prescription into reminder times. The patient checks what we read before saving. */
export function ReminderSetup({ rxId, onClose, onDone }: { rxId: number; onClose: () => void; onDone: () => void }) {
  useT()
  const [sug, setSug] = useState<{ valid: boolean; doctor: string | null; diagnosis: string; items: PlanSuggestion[] } | null>(null)
  const [rows, setRows] = useState<Record<number, { on: boolean; times: string[]; days: number }>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api.get<NonNullable<typeof sug>>(`/api/me/reminders/suggest/${rxId}`).then((s) => {
      setSug(s)
      setRows(Object.fromEntries(s.items.map((i) => [i.index, { on: !i.as_needed, times: i.times, days: i.days }])))
    }).catch((e) => setError(e.message))
  }, [rxId])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  const upd = (i: number, patch: Partial<{ on: boolean; times: string[]; days: number }>) => setRows((r) => ({ ...r, [i]: { ...r[i], ...patch } }))
  const toggleTime = (i: number, tm: string) => {
    const cur = rows[i].times
    upd(i, { times: cur.includes(tm) ? cur.filter((x) => x !== tm) : [...cur, tm].sort() })
  }
  const chosen = Object.entries(rows).filter(([, r]) => r.on && r.times.length > 0)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await api.post('/api/me/reminders', { prescription_id: rxId, items: chosen.map(([i, r]) => ({ index: Number(i), times: r.times, days: r.days })) })
      onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Portal>
      <div className="fd-overlay center" onClick={onClose}>
        <div className="fd-modal rs-modal" role="dialog" aria-modal="true" aria-labelledby="rs-title" onClick={(e) => e.stopPropagation()}>
          <div className="rs-head">
            <div>
              <h2 id="rs-title">{t('Set medicine reminders')}</h2>
              {sug && <p className="small muted">{sug.diagnosis}{sug.doctor ? ` · ${sug.doctor}` : ''}</p>}
            </div>
            <button className="icon-btn" aria-label={t('Close')} onClick={onClose}><X size={18} /></button>
          </div>
          <div className="rs-body">
            <ErrorBox error={error} />
            {!sug ? <Skeleton rows={3} /> : !sug.valid ? (
              <div className="alert warn">{t('Reminders are only made from a doctor\'s prescription. AI prescriptions in this demo are not valid.')}</div>
            ) : sug.items.map((it) => {
              const r = rows[it.index]
              if (!r) return null
              return (
                <div key={it.index} className={`rs-item ${r.on ? '' : 'off'}`}>
                  <label className="rs-check">
                    <input type="checkbox" checked={r.on} disabled={it.as_needed} onChange={(e) => upd(it.index, { on: e.target.checked })} />
                    <span><b>{it.drug}</b><small>{[it.dose, it.frequency, it.duration, it.instructions].filter(Boolean).join(' · ')}</small></span>
                  </label>
                  {it.as_needed ? <p className="small muted rs-note">{t('Only when needed, so no fixed reminder.')}</p> : r.on && (
                    <>
                      {it.guessed && <p className="rs-guess"><AlertTriangle size={14} /> {t("We weren't sure how to read “{f} / {d}”. Please check the times and days.", { f: it.frequency || '—', d: it.duration || '—' })}</p>}
                      {it.already && <p className="small muted rs-note">{t('Reminders already exist for this medicine. Saving replaces them.')}</p>}
                      <div className="rs-times" role="group" aria-label={t('Reminder times')}>
                        {PRESETS.map((p) => (
                          <button key={p.time} type="button" aria-pressed={r.times.includes(p.time)} onClick={() => toggleTime(it.index, p.time)}>
                            {t(p.label)} <small>{p.time}</small>
                          </button>
                        ))}
                        {r.times.filter((x) => !PRESETS.some((p) => p.time === x)).map((x) => (
                          <button key={x} type="button" aria-pressed onClick={() => toggleTime(it.index, x)}>{x} <X size={12} /></button>
                        ))}
                        <input type="time" aria-label={t('Add another time')} onChange={(e) => { if (e.target.value && !r.times.includes(e.target.value)) upd(it.index, { times: [...r.times, e.target.value].sort() }); e.target.value = '' }} />
                      </div>
                      <label className="rs-days">{t('For')} <input type="number" min={1} max={90} value={r.days} onChange={(e) => upd(it.index, { days: Math.max(1, Math.min(90, Number(e.target.value) || 1)) })} /> {t('days')}</label>
                    </>
                  )}
                </div>
              )
            })}
          </div>
          <div className="rs-foot">
            <button className="btn ghost" onClick={onClose}>{t('Cancel')}</button>
            <button className="btn primary" disabled={busy || !sug?.valid || chosen.length === 0} onClick={save}>
              <BellRing size={16} /> {busy ? t('Saving…') : t('Start {n} reminders', { n: chosen.length })}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  )
}

/* Small card for the patient home page */
export function TodayMedsCard() {
  useT()
  const [data, setData] = useState<RemindersData | null>(null)
  const load = useCallback(() => api.get<RemindersData>('/api/me/reminders').then(setData).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  useLiveRefresh(load)
  if (!data || (data.doses.length === 0 && !data.prescriptions.some((r) => !r.has_reminders))) return null
  const next = data.doses.find((d) => d.status === 'due')
  const taken = data.doses.filter((d) => d.status === 'taken').length
  return (
    <Link to="/patient/medicines" className="today-meds">
      <span className="tm-ic"><Pill size={20} /></span>
      <div>
        <b>{data.doses.length ? t('{a} of {b} doses taken today', { a: taken, b: data.doses.length }) : t('Set up medicine reminders')}</b>
        <span>{next ? t('Next: {drug} at {time}', { drug: next.drug, time: fmtT(next.due_at) }) : data.doses.length ? t('All done for today') : t('From your doctor\'s prescription')}</span>
      </div>
      <ChevronRight size={18} />
    </Link>
  )
}


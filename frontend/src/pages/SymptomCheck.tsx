import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getLang, t } from '../i18n'
import { MicButton } from '../speech'
import { Link, useNavigate } from 'react-router-dom'
import { Bot,
  Activity, AlertTriangle, ArrowRight, Brain, CalendarPlus, Check, ChevronDown, CircleHelp, ClipboardList, FlaskConical,
  HeartPulse, Info, Minus, Phone, Plus, RotateCcw, Search, Sparkles, Stethoscope, UserRound, X,
} from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { AssistantIllo } from '../illustrations'
import '../symptomcheck.css'

/* ---------------- types ---------------- */
type Level = 'self_care' | 'doctor_soon' | 'doctor_today' | 'emergency'
interface CatSymptom { id: string; label: string; region: string; en?: string }
interface Catalog { regions: { id: string; label: string }[]; symptoms: CatSymptom[]; duration_options: { label: string; value: number }[] }
interface EngSymptom { id: string; label: string; region: string; region_label: string; present: boolean; duration_days: number | null; duration_label: string | null; severity: string | null; source: string }
interface Question { id: string; kind: string; type: 'yesno' | 'choice'; text: string; why: string; options?: { label: string; value: string | number }[] }
interface Explanation { id: string; name: string; plain: string; fit: number; fit_label: string; matched: string[]; missing_labels: string[]; notes: string[]; level: Level; advice: string; tests: string[]; department: string }
export interface EngineResult {
  symptoms: EngSymptom[]; absent: EngSymptom[]
  history: { age: number | null; sex: string | null; pregnant: boolean; factors: { key: string; label: string; effect: string }[] }
  questions: Question[]; explanations: Explanation[]
  triage: { level: Level; label: string; action: string; reasons: { level: Level; text: string }[]; department_code: string; department_name: string }
  score: { value: number; parts: { label: string; value: number; max: number }[]; hint: string }
  disclaimer: string
}
type Picked = Record<string, { duration_days?: number; severity?: string }>

/* ---------------- body map ---------------- */
type Pin = { region: string; x: number; y: number }
const PINS: Record<'front' | 'back', Pin[]> = {
  front: [
    { region: 'head', x: 136, y: 30 }, { region: 'eyes', x: 163, y: 54 }, { region: 'ent', x: 150, y: 108 },
    { region: 'chest', x: 126, y: 168 }, { region: 'abdomen', x: 158, y: 246 }, { region: 'pelvis', x: 150, y: 318 },
    { region: 'arms', x: 92, y: 150 }, { region: 'legs', x: 126, y: 442 },
  ],
  back: [
    { region: 'head', x: 150, y: 46 }, { region: 'back', x: 150, y: 212 }, { region: 'arms', x: 208, y: 150 }, { region: 'legs', x: 174, y: 442 },
  ],
}
const EXTRA_REGIONS = [
  { id: 'general', icon: <HeartPulse size={16} /> }, { id: 'skin', icon: <Sparkles size={16} /> }, { id: 'mind', icon: <Brain size={16} /> },
]

// Right half of the body outline (neck → arm → hand → torso → leg → foot → crotch). Mirrored for the left half.
const RIGHT: [number, number][] = [
  [163, 98], [165, 118], [182, 124], [202, 129], [213, 140], [220, 162], [226, 198], [232, 234], [237, 254], [243, 292], [248, 322],
  [251, 336], [257, 352], [255, 372], [245, 381], [236, 371], [235, 350], [233, 334], [226, 300], [218, 268], [212, 246], [206, 214],
  [200, 188], [196, 178], [194, 202], [190, 238], [186, 270], [187, 288], [195, 318], [197, 342], [195, 382], [189, 420], [185, 448],
  [187, 478], [183, 510], [177, 528], [186, 541], [181, 551], [160, 551], [157, 540], [160, 526], [158, 500], [160, 470], [160, 448],
  [158, 410], [156, 372], [150, 352],
]
const OUTLINE = (() => {
  const left = RIGHT.slice(0, -1).reverse().map(([x, y]) => [300 - x, y] as [number, number])
  const pts = [...RIGHT, ...left]
  const n = pts.length
  const at = (i: number) => pts[(i + n) % n]
  let d = `M${pts[0][0]} ${pts[0][1]}`
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0]} ${p2[1]}`
  }
  return d + 'Z'
})()

function BodyFigure({ side }: { side: 'front' | 'back' }) {
  return (
    <g>
      <path d={OUTLINE} fill="url(#sc-body)" />
      <ellipse cx="150" cy="58" rx="31" ry="38" fill="url(#sc-body)" />
      {/* soft light from the upper left gives the figure some volume */}
      <path d={OUTLINE} fill="url(#sc-shine)" />
      <ellipse cx="150" cy="58" rx="31" ry="38" fill="url(#sc-shine)" />
      <g stroke="#ffffff" strokeOpacity=".5" strokeWidth="1.5" fill="none" strokeLinecap="round">
        {side === 'front' ? (
          <>
            <path d="M118 136 C 132 144 142 142 150 136 C 158 142 168 144 182 136" />
            <path d="M116 158 C 126 186 144 190 150 176 C 156 190 174 186 184 158" />
            <path d="M150 192 L 150 298" /><path d="M136 220 h28 M135 244 h30 M137 268 h26" />
            <path d="M122 330 C 136 344 164 344 178 330" />
            <path d="M118 442 q8 7 16 0 M166 442 q8 7 16 0" />
            <path d="M80 248 q-4 8 -2 14 M220 248 q4 8 2 14" />
            <ellipse cx="139" cy="54" rx="5.5" ry="2.8" /><ellipse cx="161" cy="54" rx="5.5" ry="2.8" />
            <path d="M144 76 q6 4 12 0" />
          </>
        ) : (
          <>
            <path d="M150 104 L 150 330" strokeDasharray="2 6" strokeWidth="2.4" />
            <path d="M116 156 C 124 194 140 196 143 176 M184 156 C 176 194 160 196 157 176" />
            <path d="M126 300 C 138 312 162 312 174 300" />
            <path d="M150 330 L 150 352" />
            <path d="M118 456 q8 -7 16 0 M166 456 q8 -7 16 0" />
            <path d="M124 46 C 132 26 168 26 176 46 M134 34 C 140 44 140 56 136 66 M166 34 C 160 44 160 56 164 66" />
          </>
        )}
      </g>
    </g>
  )
}

function BodyMap({ side, setSide, active, onRegion, counts }: {
  side: 'front' | 'back'; setSide: (s: 'front' | 'back') => void; active: string | null; onRegion: (r: string) => void; counts: Record<string, number>
}) {
  const [zoom, setZoom] = useState(1)
  const pin = PINS[side].find((p) => p.region === active)
  const vb = useMemo(() => {
    const w = 300 / zoom, h = 580 / zoom
    const cx = zoom > 1 && pin ? pin.x : 150, cy = zoom > 1 && pin ? pin.y : 290
    const x = Math.min(Math.max(cx - w / 2, 0), 300 - w), y = Math.min(Math.max(cy - h / 2, 0), 580 - h)
    return `${x} ${y} ${w} ${h}`
  }, [zoom, pin])
  return (
    <div className="sc-map">
      <div className="sc-map-top">
        <div className="sc-seg" role="tablist" aria-label={t("Body side")}>
          {(['front', 'back'] as const).map((s) => (
            <button key={s} role="tab" aria-selected={side === s} className={side === s ? 'on' : ''} onClick={() => setSide(s)}>{s === 'front' ? t("Front") : t("Back")}</button>
          ))}
        </div>
        <span className="sc-map-hint">{t("Tap a point on the body")}</span>
      </div>
      <div className="sc-stage">
        <svg className="sc-grid" viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden>
          {Array.from({ length: 13 }, (_, i) => <line key={i} x1={200 + (i - 6) * 20} y1="0" x2={200 + (i - 6) * 70} y2="120" />)}
          {[10, 28, 50, 76, 106].map((y) => <line key={y} x1="0" y1={y} x2="400" y2={y} />)}
        </svg>
        <svg className="sc-body" viewBox={vb} role="group" aria-label={`Body, ${side} view`}>
          <defs>
            <linearGradient id="sc-body" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#8cc0f6" /><stop offset=".55" stopColor="#4d8fe8" /><stop offset="1" stopColor="#2a64c9" />
            </linearGradient>
            <linearGradient id="sc-shine" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#ffffff" stopOpacity=".28" /><stop offset=".45" stopColor="#ffffff" stopOpacity="0" /><stop offset="1" stopColor="#0b2f7a" stopOpacity=".18" />
            </linearGradient>
            <radialGradient id="sc-glow"><stop offset="0" stopColor="#ffffff" stopOpacity=".9" /><stop offset="1" stopColor="#ffffff" stopOpacity="0" /></radialGradient>
          </defs>
          <g key={side} className="sc-figure"><BodyFigure side={side} /></g>
          {PINS[side].map((p) => {
            const on = active === p.region
            const n = counts[p.region] || 0
            return (
              <g key={p.region} className={`sc-pin ${on ? 'on' : ''} ${n ? 'has' : ''}`} transform={`translate(${p.x} ${p.y}) scale(${1 / zoom})`}
                role="button" tabIndex={0} aria-pressed={on} aria-label={`${t(REGION_LABEL[p.region])}${n ? `, ${n} selected` : ''}`}
                onClick={() => onRegion(p.region)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRegion(p.region) } }}>
                <circle r="26" fill="url(#sc-glow)" className="sc-pin-glow" />
                <circle r="20" fill="transparent" />
                <circle r="11" className="sc-pin-ring" />
                <circle r="5.5" className="sc-pin-dot" />
                {n > 0 && <g transform="translate(10 -12)"><circle r="8" className="sc-pin-badge" /><text y="3.5" textAnchor="middle">{n}</text></g>}
              </g>
            )
          })}
        </svg>
        <div className="sc-zoom">
          <button type="button" aria-label={t("Zoom in")} onClick={() => setZoom((z) => Math.min(2.2, z + 0.6))} disabled={zoom >= 2.2}><Plus size={18} /></button>
          <button type="button" aria-label={t("Zoom out")} onClick={() => setZoom((z) => Math.max(1, z - 0.6))} disabled={zoom <= 1}><Minus size={18} /></button>
        </div>
      </div>
      <div className="sc-extra">
        {EXTRA_REGIONS.map((r) => (
          <button key={r.id} type="button" className={`sc-extra-btn ${active === r.id ? 'on' : ''}`} onClick={() => onRegion(r.id)} aria-pressed={active === r.id}>
            {r.icon} {t(REGION_LABEL[r.id])}{counts[r.id] ? <span className="count">{counts[r.id]}</span> : null}
          </button>
        ))}
      </div>
    </div>
  )
}

const REGION_LABEL: Record<string, string> = {
  head: 'Head', eyes: 'Eyes', ent: 'Ear, nose & throat', chest: 'Chest & lungs', abdomen: 'Stomach', pelvis: 'Urinary & women\'s health',
  back: 'Back & neck', arms: 'Shoulders & arms', legs: 'Legs & joints', skin: 'Skin & hair', general: 'Whole body', mind: 'Mind & sleep',
}
const LEVEL_ICON: Record<Level, ReactNode> = {
  emergency: <AlertTriangle size={22} />, doctor_today: <Stethoscope size={22} />, doctor_soon: <CalendarPlus size={22} />, self_care: <Check size={22} />,
}
const SEVERITIES = [['mild', 'Mild'], ['moderate', 'Moderate'], ['severe', 'Severe']] as const

/* ---------------- page ---------------- */
export function SymptomCheckPage() {
  const { user } = useAuth()
  const nav = useNavigate()
  const [cat, setCat] = useState<Catalog | null>(null)
  const [side, setSide] = useState<'front' | 'back'>('front')
  const [region, setRegion] = useState<string | null>(null)
  const [picked, setPicked] = useState<Picked>({})
  const [removed, setRemoved] = useState<string[]>([])
  const [answers, setAnswers] = useState<Record<string, string | number>>({})
  const [text, setText] = useState('')
  const [draft, setDraft] = useState('')
  const [pregnant, setPregnant] = useState<boolean | null>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [res, setRes] = useState<EngineResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState<null | 'ai' | 'doctor'>(null)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)

  useEffect(() => { api.get<Catalog>(`/api/assess/catalog?lang=${getLang()}`).then(setCat).catch((e) => setError(e.message)) }, [])

  // Re-run the engine whenever the inputs change (small debounce so taps feel instant but don't flood the API)
  useEffect(() => {
    const id = ++seq.current
    const t = setTimeout(() => {
      setBusy(true)
      api.post<EngineResult>('/api/assess/analyze', {
        text, removed, answers, pregnant, lang: getLang(),
        picked: Object.entries(picked).map(([sid, v]) => ({ id: sid, ...v })),
      }).then((r) => { if (id === seq.current) { setRes(r); setError(null) } })
        .catch((e) => setError(e.message))
        .finally(() => { if (id === seq.current) setBusy(false) })
    }, 250)
    return () => clearTimeout(t)
  }, [picked, removed, answers, text, pregnant])

  const present = res?.symptoms ?? []
  const presentIds = new Set(present.map((s) => s.id))
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    present.forEach((s) => { c[s.region] = (c[s.region] || 0) + 1 })
    return c
  }, [present])

  function add(id: string) {
    setRemoved((r) => r.filter((x) => x !== id))
    setPicked((p) => (p[id] ? p : { ...p, [id]: {} }))
    setAnswers((a) => { const n = { ...a }; delete n[`sym:${id}`]; return n })
  }
  function remove(id: string) {
    setPicked((p) => { const n = { ...p }; delete n[id]; return n })
    setRemoved((r) => (r.includes(id) ? r : [...r, id]))
    setAnswers((a) => Object.fromEntries(Object.entries(a).filter(([k]) => !k.endsWith(`:${id}`))))
    if (editing === id) setEditing(null)
  }
  function toggle(id: string) { if (presentIds.has(id)) remove(id); else add(id) }
  function setDetail(id: string, patch: { duration_days?: number; severity?: string }) {
    setPicked((p) => ({ ...p, [id]: { ...p[id], ...patch } }))
  }
  function answer(q: Question, value: string | number) {
    setAnswers((a) => ({ ...a, [q.id]: value }))
    const [kind, sid] = q.id.split(':')
    if (kind === 'sym' && value === 'yes') add(sid)
    if (kind === 'dur') setDetail(sid, { duration_days: Number(value) })
    if (kind === 'sev') setDetail(sid, { severity: String(value) })
  }
  function reset() {
    setPicked({}); setRemoved([]); setAnswers({}); setText(''); setDraft(''); setRegion(null); setEditing(null); setPregnant(null)
  }
  function onRegion(r: string) {
    setRegion((cur) => (cur === r ? null : r))
    if (r === 'back') setSide('back')
  }

  async function startConsult(mode: 'ai' | 'doctor') {
    setSending(mode)
    setError(null)
    try {
      const out = await api.post<{ case_id: number }>('/api/assess/start-case', {
        mode, text, removed, answers, pregnant, picked: Object.entries(picked).map(([sid, v]) => ({ id: sid, ...v })),
      })
      nav(`/patient/cases/${out.case_id}`)
    } catch (e) {
      setError((e as Error).message)
      setSending(null)
    }
  }

  const suggestions = useMemo(() => {
    if (!cat || !query.trim()) return []
    const q = query.trim().toLowerCase()
    return cat.symptoms.filter((s) => s.label.toLowerCase().includes(q) || (s.en ?? '').toLowerCase().includes(q) || t(REGION_LABEL[s.region]).toLowerCase().includes(q) || REGION_LABEL[s.region].toLowerCase().includes(q)).slice(0, 7)
  }, [cat, query])
  const regionSymptoms = cat && region ? cat.symptoms.filter((s) => s.region === region) : []
  const firstName = user?.name?.split(' ')[0] ?? 'there'
  const tri = res?.triage
  const showPregnancy = res && res.history.sex !== 'male' && (res.history.age == null || (res.history.age >= 12 && res.history.age <= 55))

  return (
    <div className="sc">
      {sending === 'ai' && (
        <div className="sc-preparing" role="status" aria-live="polite">
          <div className="sc-prep-card">
            <div className="sc-prep-orb"><img src="/icon.png" alt="" /><span /><span /></div>
            <h2>{t("SAM AI is reviewing your symptoms")}</h2>
            <ul>
              <li>{t("Checking warning signs")}</li>
              <li>{t("Matching your symptoms and history")}</li>
              <li>{t("Writing your care plan")}</li>
            </ul>
          </div>
        </div>
      )}
      <header className="sc-head">
        <div>
          <span className="sc-kicker"><Activity size={15} /> {t("Symptom check")}</span>
          <h1>{t("What are your symptoms, ")}{firstName}?</h1>
          <p>{t("Tap the body, search, or describe it in your own words. SAM AI asks a few questions and tells you what to do next.")}</p>
        </div>
        {present.length > 0 && <button type="button" className="btn ghost small" onClick={reset}><RotateCcw size={15} /> {t("Start over")}</button>}
      </header>
      <div className="sc-layout">
        {/* ---------- left: body map ---------- */}
        <section className="sc-left" aria-label={t("Body map")}>
          <BodyMap side={side} setSide={setSide} active={region} onRegion={onRegion} counts={counts} />
          {region && (
            <div className="sc-sheet" key={region}>
              <div className="sc-sheet-head">
                <div><h3>{t(REGION_LABEL[region])}</h3><p>{t("Tap what you feel")}</p></div>
                <button type="button" className="sc-icon-btn" onClick={() => setRegion(null)} aria-label={t("Close")}><X size={18} /></button>
              </div>
              <div className="sc-chips">
                {regionSymptoms.map((s) => {
                  const on = presentIds.has(s.id)
                  return (
                    <button key={s.id} type="button" className={`sc-chip pick ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => toggle(s.id)}>
                      {on ? <Check size={15} /> : <Plus size={15} />} {t(s.label)}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </section>

        {/* ---------- right: input + results ---------- */}
        <section className="sc-right">

          <div className="sc-search">
            <Search size={18} className="sc-search-ic" />
            <input
              value={query} onChange={(e) => { setQuery(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)}
              onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder={t("Search a symptom, e.g. fever, back pain")}
              aria-label={t("Search symptoms")} role="combobox" aria-expanded={open && suggestions.length > 0} aria-controls="sc-suggest"
              onKeyDown={(e) => { if (e.key === 'Enter' && suggestions[0]) { add(suggestions[0].id); setQuery('') } }}
            />
            {open && suggestions.length > 0 && (
              <ul className="sc-suggest" id="sc-suggest" role="listbox">
                {suggestions.map((s) => (
                  <li key={s.id} role="option" aria-selected={false}>
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { add(s.id); setQuery(''); setOpen(false) }}>
                      <span>{t(s.label)}</span><small>{t(REGION_LABEL[s.region])}</small>{presentIds.has(s.id) && <Check size={15} />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <details className="sc-words" open={!!text}>
            <summary><span>{t("Describe it in your own words")}</span><ChevronDown size={16} /></summary>
            <textarea rows={3} value={draft} onChange={(e) => setDraft(e.target.value)}
              placeholder={t("e.g. 2 din se bukhar hai, sir dard bahut tez, no cough")} aria-label={t("Describe your symptoms")} />
            <MicButton value={draft} onText={setDraft} className="sc-mic" />
            <div className="sc-words-foot">
              <small>{t("English, Hindi or Hinglish. We pick out symptoms, how long, and how bad.")}</small>
              <button type="button" className="btn primary small" disabled={!draft.trim() || draft === text} onClick={() => { setRemoved([]); setText(draft) }}>
                <Sparkles size={15} /> {t("Read my words")}
              </button>
            </div>
          </details>

          {error && <div className="error" role="alert">{error}</div>}

          {present.length === 0 && !busy ? (
            <div className="sc-empty">
              <div className="sc-empty-art"><AssistantIllo /></div>
              <div>
                <h2>{t("Start with what bothers you most")}</h2>
                <ul>
                  <li><span>1</span> {t("Add your symptoms on the body or with search")}</li>
                  <li><span>2</span> {t("Answer a few quick questions")}</li>
                  <li><span>3</span> {t("See possible causes and what to do next")}</li>
                </ul>
                <p className="sc-emergency"><Phone size={15} /> {t("Chest pain, trouble breathing or fainting? Call ")}<a href="tel:112">112</a> {t("or ")}<a href="tel:108">108</a> {t("now.")}</p>
              </div>
            </div>
          ) : (
            <>
              {/* my symptoms */}
              <div className="sc-card">
                <div className="sc-card-head"><h2>{t("My symptoms")}</h2><span className="sc-muted">{t("Tap a symptom to add how long and how bad")}</span></div>
                <div className="sc-chips">
                  {present.map((s) => (
                    <span key={s.id} className={`sc-chip mine ${editing === s.id ? 'editing' : ''} sev-${s.severity ?? 'none'}`}>
                      <button type="button" className="sc-chip-main" onClick={() => setEditing(editing === s.id ? null : s.id)} aria-expanded={editing === s.id}>
                        {t(s.label)}
                        {(s.duration_label || s.severity) && <small>{[s.duration_label, s.severity && t(s.severity[0].toUpperCase() + s.severity.slice(1))].filter(Boolean).join(' · ')}</small>}
                      </button>
                      <button type="button" className="sc-chip-x" onClick={() => remove(s.id)} aria-label={`Remove ${s.label}`}><X size={14} /></button>
                    </span>
                  ))}
                  {res?.absent.map((s) => <span key={s.id} className="sc-chip absent" title={t("You said you don't have this")}>{t("No ")}{s.label.toLowerCase()}</span>)}
                </div>
                {editing && presentIds.has(editing) && cat && (() => {
                  const s = present.find((x) => x.id === editing)!
                  return (
                    <div className="sc-detail">
                      <div>
                        <span className="sc-detail-label">{t("How long?")}</span>
                        <div className="sc-opts">
                          {cat.duration_options.map((o) => (
                            <button key={o.label} type="button" className={s.duration_days != null && Math.abs(s.duration_days - o.value) < 0.01 ? 'on' : ''}
                              onClick={() => setDetail(s.id, { duration_days: o.value })}>{t(o.label)}</button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="sc-detail-label">{t("How bad?")}</span>
                        <div className="sc-opts">
                          {SEVERITIES.map(([v, l]) => (
                            <button key={v} type="button" className={`sev ${v} ${s.severity === v ? 'on' : ''}`} onClick={() => setDetail(s.id, { severity: v })}>{t(l)}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )
                })()}
                {showPregnancy && (
                  <label className="sc-preg">
                    <input type="checkbox" checked={!!(pregnant ?? res?.history.pregnant)} onChange={(e) => setPregnant(e.target.checked)} />
                    {t("I am pregnant")}
                  </label>
                )}
              </div>

              {/* score */}
              {res && (
                <div className="sc-score" aria-live="polite">
                  <div className="sc-score-top">
                    <span><Sparkles size={17} /> {t("Detail score")}</span>
                    <b>{res.score.value}<small>/100</small></b>
                  </div>
                  <div className="sc-bar" role="meter" aria-valuenow={res.score.value} aria-valuemin={0} aria-valuemax={100} aria-label={t("Detail score")}>
                    <span style={{ width: `${res.score.value}%` }} />
                  </div>
                  <p>{t(res.score.hint)} {t("More detail gives a more accurate result.")}</p>
                </div>
              )}

              {/* triage */}
              {tri && (
                <div className={`sc-triage lv-${tri.level}`}>
                  <div className="sc-tri-ic">{LEVEL_ICON[tri.level]}</div>
                  <div className="sc-tri-body">
                    <span className="sc-tri-kicker">{t("Our recommendation")}</span>
                    <h2>{t(tri.label)}</h2>
                    <p>{tri.action}</p>
                    {tri.reasons.length > 0 && (
                      <ul className="sc-reasons">{tri.reasons.map((r) => <li key={r.text} className={`lv-${r.level}`}>{t(r.text)}</li>)}</ul>
                    )}
                    {tri.level !== 'emergency' && (
                      <p className="sc-ai-note">
                        <Bot size={15} />
                        {tri.level === 'doctor_today'
                          ? t("SAM AI can explain what may be going on, but with these symptoms a doctor should still see you today.")
                          : t("SAM AI uses your answers above to give an assessment and care plan right away. Project demo: AI prescriptions are marked not valid.")}
                      </p>
                    )}
                    <div className="sc-tri-actions">
                      {tri.level === 'emergency' ? (
                        <>
                          <a className="btn danger" href="tel:112"><Phone size={16} /> {t("Call 112")}</a>
                          <a className="btn ghost" href="tel:108">{t("Ambulance 108")}</a>
                        </>
                      ) : (
                        <>
                          <button type="button" className="btn primary sc-ai-btn" onClick={() => startConsult('ai')} disabled={!!sending || !present.length}>
                            <Bot size={17} /> {sending === 'ai' ? t("Preparing…") : t("Consult SAM AI")}
                          </button>
                          <button type="button" className="btn ghost" onClick={() => startConsult('doctor')} disabled={!!sending || !present.length}>
                            <Stethoscope size={16} /> {sending === 'doctor' ? t("Sending…") : t("Ask a doctor")}
                          </button>
                          <Link className="btn ghost" to={`/hospital?symptoms=${encodeURIComponent(present.map((s) => s.label).join(', '))}`}>
                            <CalendarPlus size={16} /> {t('Book {dept}', { dept: tri.department_name })}
                          </Link>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* follow-up questions */}
              {res && res.questions.length > 0 && (
                <div className="sc-card">
                  <div className="sc-card-head"><h2><CircleHelp size={19} /> {t("A few quick questions")}</h2><span className="sc-muted">{busy ? t("Updating…") : t("Each answer sharpens the result")}</span></div>
                  <ol className="sc-qs">
                    {res.questions.map((q) => (
                      <li key={q.id} className={`sc-q k-${q.kind}`}>
                        <p>{t(q.text)}</p>
                        <small><Info size={13} /> {q.why}</small>
                        <div className="sc-opts">
                          {q.type === 'yesno'
                            ? [['yes', 'Yes'], ['no', 'No']].map(([v, l]) => <button key={v} type="button" onClick={() => answer(q, v)}>{t(l)}</button>)
                            : q.options!.map((o) => <button key={o.label} type="button" onClick={() => answer(q, o.value)}>{t(o.label)}</button>)}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* explanations */}
              {res && tri?.level !== 'emergency' && (
                <div className="sc-card">
                  <div className="sc-card-head"><h2><ClipboardList size={19} /> {t("Possible explanations")}</h2><span className="sc-muted">{t("Not a diagnosis")}</span></div>
                  {res.explanations.length === 0 ? (
                    <p className="sc-muted">{t("Not enough to suggest likely causes yet. Add more symptoms or answer the questions above, or send this to a doctor.")}</p>
                  ) : (
                    <div className="sc-exps">
                      {res.explanations.map((e, i) => (
                        <details key={e.id} className="sc-exp" open={i === 0}>
                          <summary>
                            <span className="sc-exp-name">{e.name}</span>
                            <span className={`sc-fit f${Math.round(e.fit * 10)}`}><i style={{ width: `${Math.round(e.fit * 100)}%` }} /></span>
                            <span className="sc-fit-label">{e.fit_label}</span>
                            <ChevronDown size={16} />
                          </summary>
                          <div className="sc-exp-body">
                            <p>{e.plain}</p>
                            <div className="sc-exp-grid">
                              <div><span className="sc-detail-label">{t("Fits because of")}</span><ul className="ticks">{e.matched.map((m) => <li key={m}><Check size={14} /> {m}</li>)}</ul></div>
                              {e.missing_labels.length > 0 && <div><span className="sc-detail-label">{t("Often also has")}</span><ul className="dots">{e.missing_labels.map((m) => <li key={m}>{m}</li>)}</ul></div>}
                            </div>
                            {e.notes.map((n) => <p key={n} className="sc-note"><Info size={14} /> {n}</p>)}
                            <p className="sc-advice"><b>{t("What helps:")}</b> {e.advice}</p>
                            {e.tests.length > 0 && <p className="sc-tests"><FlaskConical size={15} /> {t("Tests a doctor may ask for: ")}{e.tests.join(', ')}</p>}
                          </div>
                        </details>
                      ))}
                    </div>
                  )}
                  <p className="sc-disclaimer">{res.disclaimer}</p>
                </div>
              )}

              {/* history */}
              {res && (
                <div className="sc-card sc-history">
                  <div className="sc-card-head"><h2><UserRound size={19} /> {t("Your health details we used")}</h2><Link to="/account" className="sc-link">{t("Update ")}<ArrowRight size={14} /></Link></div>
                  <div className="sc-hist-facts">
                    <span>{t("Age ")}<b>{res.history.age ?? t("not set")}</b></span>
                    <span>{t("Sex ")}<b>{res.history.sex ? t(res.history.sex[0].toUpperCase() + res.history.sex.slice(1)) : t("not set")}</b></span>
                  </div>
                  {res.history.factors.length ? (
                    <ul className="sc-factors">{res.history.factors.map((f) => <li key={f.key}><b>{t(f.label)}</b><span>{f.effect}</span></li>)}</ul>
                  ) : (
                    <p className="sc-muted">{t("No conditions on your profile. If you have diabetes, BP, asthma or another condition, add it in your account so advice is safer.")}</p>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}

/** Compact engine summary for a doctor reviewing a case. */
export function EnginePanel({ caseId }: { caseId: number }) {
  const [r, setR] = useState<EngineResult | null>(null)
  useEffect(() => { api.get<EngineResult>(`/api/assess/case/${caseId}`).then(setR).catch(() => {}) }, [caseId])
  if (!r || (!r.symptoms.length && !r.absent.length)) return null
  return (
    <div className="panel sc-panel">
      <h3 className="panel-title"><Activity size={17} /> {t("Symptom profile ")}<span className="sc-muted">{t("auto-extracted, check against the chat")}</span></h3>
      <div className="sc-chips">
        {r.symptoms.map((s) => (
          <span key={s.id} className={`sc-chip mine static sev-${s.severity ?? 'none'}`}>
            <span className="sc-chip-main">{t(s.label)}{(s.duration_label || s.severity) && <small>{[s.duration_label, s.severity && t(s.severity[0].toUpperCase() + s.severity.slice(1))].filter(Boolean).join(' · ')}</small>}</span>
          </span>
        ))}
        {r.absent.map((s) => <span key={s.id} className="sc-chip absent">{t("No ")}{s.label.toLowerCase()}</span>)}
      </div>
      <div className="sc-panel-grid">
        <div>
          <span className="sc-detail-label">{t("Engine triage")}</span>
          <p className={`sc-panel-level lv-${r.triage.level}`}>{t(r.triage.label)} · {r.triage.department_name}</p>
          <ul className="sc-reasons small">{r.triage.reasons.map((x) => <li key={x.text} className={`lv-${x.level}`}>{t(x.text)}</li>)}</ul>
        </div>
        <div>
          <span className="sc-detail-label">{t("Differential (rules)")}</span>
          <ul className="sc-panel-dx">{r.explanations.slice(0, 3).map((e) => <li key={e.id}><span>{e.name}</span><em>{Math.round(e.fit * 100)}%</em></li>)}</ul>
          {!r.explanations.length && <p className="sc-muted">{t("No pattern matched.")}</p>}
        </div>
        {r.history.factors.length > 0 && (
          <div>
            <span className="sc-detail-label">{t("Risk factors")}</span>
            <ul className="dots">{r.history.factors.map((f) => <li key={f.key}>{t(f.label)}</li>)}</ul>
          </div>
        )}
      </div>
    </div>
  )
}

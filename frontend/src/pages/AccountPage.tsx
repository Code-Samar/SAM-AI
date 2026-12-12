import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle, Check, Eye, EyeOff, HeartPulse, KeyRound, Languages, Lock, Pill, Plus, ShieldCheck, Trash2, UserRound, X,
} from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { Avatar } from '../components'
import type { User } from '../types'
import '../patient-pages.css'

/* ---------- tag field: stored as a comma-separated string, shown as chips ---------- */
const NONE = 'None'
const split = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean)

function TagField({ label, hint, icon, value, onChange, suggestions, noneLabel }: {
  label: string; hint: string; icon: ReactNode; value: string; onChange: (v: string) => void; suggestions: string[]; noneLabel: string
}) {
  const [draft, setDraft] = useState('')
  const tags = split(value)
  const isNone = tags.length === 1 && tags[0].toLowerCase() === NONE.toLowerCase()
  const add = (t: string) => {
    const clean = t.trim().replace(/,/g, ' ')
    if (!clean) return
    const base = isNone ? [] : tags
    if (!base.some((x) => x.toLowerCase() === clean.toLowerCase())) onChange([...base, clean].join(', '))
    setDraft('')
  }
  const remove = (t: string) => onChange(tags.filter((x) => x !== t).join(', '))
  const left = suggestions.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()))
  return (
    <div className="tf">
      <div className="tf-top">
        <span className="tf-ic">{icon}</span>
        <div><b>{label}</b><small>{hint}</small></div>
      </div>
      <div className="tf-box" onClick={(e) => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
        {isNone ? (
          <span className="tf-tag none">{noneLabel}<button type="button" aria-label={`Remove ${noneLabel}`} onClick={() => onChange('')}><X size={13} /></button></span>
        ) : tags.map((t) => (
          <span key={t} className="tf-tag">{t}<button type="button" aria-label={`Remove ${t}`} onClick={() => remove(t)}><X size={13} /></button></span>
        ))}
        <input
          value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={`Add ${label.toLowerCase()}`}
          placeholder={tags.length ? t("Add another…") : t("Type and press Enter")}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(draft) }
            if (e.key === 'Backspace' && !draft && tags.length) remove(tags[tags.length - 1])
          }}
          onBlur={() => add(draft)}
        />
      </div>
      <div className="tf-suggest">
        {!tags.length && <button type="button" className="none" onClick={() => onChange(NONE)}><Check size={13} /> {noneLabel}</button>}
        {left.slice(0, 7).map((s) => <button key={s} type="button" onClick={() => add(s)}><Plus size={13} /> {s}</button>)}
      </div>
    </div>
  )
}

function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  )
}

function Ring({ pct }: { pct: number }) {
  const r = 30, c = 2 * Math.PI * r
  return (
    <svg className="ring" viewBox="0 0 76 76" role="img" aria-label={`Profile ${pct}% complete`}>
      <circle cx="38" cy="38" r={r} className="ring-bg" />
      <circle cx="38" cy="38" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
      <text x="38" y="43" textAnchor="middle">{pct}%</text>
    </svg>
  )
}

/* ---------- page ---------- */
type Form = { name: string; age: string; sex: string; preferred_language: string; conditions: string; allergies: string; medications: string; research_consent: boolean }
const fromUser = (u: User): Form => ({
  name: u.name ?? '', age: u.age?.toString() ?? '', sex: u.sex ?? '', preferred_language: u.preferred_language ?? 'en',
  conditions: u.conditions ?? '', allergies: u.allergies ?? '', medications: u.medications ?? '', research_consent: u.research_consent ?? false,
})

export function AccountPage() {
  const { user, setUser, logout } = useAuth()
  const nav = useNavigate()
  const [f, setF] = useState<Form>(() => (user ? fromUser(user) : fromUser({} as User)))
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pw, setPw] = useState({ current: '', next: '' })
  const [showPw, setShowPw] = useState(false)
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [delText, setDelText] = useState('')
  const [touched, setTouched] = useState(false)

  // The saved profile can arrive after first render (session refresh); follow it until the user edits something.
  useEffect(() => { if (user && !touched) setF(fromUser(user)) }, [user, touched])

  useEffect(() => { if (saved) { const t = setTimeout(() => setSaved(false), 2500); return () => clearTimeout(t) } }, [saved])

  const base = useMemo(() => (user ? fromUser(user) : null), [user])
  const dirty = !!base && JSON.stringify(base) !== JSON.stringify(f)
  const checks = [
    ['Age', !!f.age], ['Sex', !!f.sex], ['Conditions', !!f.conditions.trim()], ['Allergies', !!f.allergies.trim()], ['Medicines', !!f.medications.trim()],
  ] as const
  const pct = Math.round((checks.filter(([, ok]) => ok).length / checks.length) * 100)
  if (!user) return null
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setTouched(true); setF((x) => ({ ...x, [k]: v })) }

  async function save(e?: FormEvent) {
    e?.preventDefault()
    setSaving(true)
    setError(null)
    try {
      setUser(await api.patch<User>('/api/auth/me', { ...f, age: f.age ? Number(f.age) : null, sex: f.sex || null }))
      setTouched(false)
      setSaved(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault()
    setPwMsg(null)
    try {
      await api.post('/api/auth/password', { current_password: pw.current, new_password: pw.next })
      setPw({ current: '', next: '' })
      setPwMsg({ ok: true, text: 'Password changed.' })
    } catch (err) {
      setPwMsg({ ok: false, text: (err as Error).message })
    }
  }

  async function del() {
    await api.del('/api/auth/me')
    logout()
    nav('/login')
  }

  return (
    <div className="container acc">
      <section className="acc-hero">
        <Avatar name={f.name || user.name} size={76} className="acc-avatar" />
        <div className="acc-id">
          <h1>{f.name || user.name}</h1>
          <p>{user.email}</p>
          <div className="acc-tags">
            <span className="pill"><UserRound size={14} /> {t("Patient")}</span>
            {f.age && <span className="pill">{f.age} {t("years")}</span>}
            {f.sex && <span className="pill cap">{f.sex}</span>}
            <span className="pill"><Languages size={14} /> {f.preferred_language === 'hi' ? 'हिन्दी' : t("English")}</span>
          </div>
        </div>
        <div className="acc-progress">
          <Ring pct={pct} />
          <div>
            <b>{pct === 100 ? t("Health profile complete") : t("Complete your health profile")}</b>
            <small>{pct === 100 ? t("SAM AI uses this to keep advice safe for you.") : `Missing: ${checks.filter(([, ok]) => !ok).map(([l]) => l.toLowerCase()).join(', ')}. It keeps AI advice safer.`}</small>
          </div>
        </div>
      </section>

      {error && <div className="error" role="alert">{error}</div>}

      <div className="acc-grid">
        <form className="acc-main" onSubmit={save}>
          <section className="acc-card">
            <header><span className="acc-ic"><UserRound size={18} /></span><div><h2>{t("Personal details")}</h2><p>{t("How doctors and SAM AI address you.")}</p></div></header>
            <div className="acc-fields">
              <label className="fld wide">{t("Full name")}<input value={f.name} onChange={(e) => set('name', e.target.value)} autoComplete="name" /></label>
              <label className="fld">{t("Age")}<input type="number" min={0} max={120} value={f.age} onChange={(e) => set('age', e.target.value)} /></label>
              <div className="fld wide"><span>{t("Sex")}</span>
                <Seg label={t("Sex")} value={f.sex} onChange={(v) => set('sex', v)} options={[['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['', 'Prefer not to say']]} />
              </div>
              <div className="fld wide"><span>{t("Language for SAM AI")}</span>
                <Seg label={t("Language")} value={f.preferred_language} onChange={(v) => set('preferred_language', v)} options={[['en', 'English'], ['hi', 'हिन्दी (Hindi)']]} />
              </div>
            </div>
          </section>

          <section className="acc-card">
            <header><span className="acc-ic red"><HeartPulse size={18} /></span><div><h2>{t("Health profile")}</h2><p>{t("Used to check every AI suggestion for safety. Only you, your doctor and authorised staff can see it.")}</p></div></header>
            <div className="acc-tagfields">
              <TagField label={t("Existing conditions")} hint={t("Long-term health problems")} icon={<HeartPulse size={16} />} noneLabel="No conditions"
                value={f.conditions} onChange={(v) => set('conditions', v)}
                suggestions={['Diabetes', 'High BP', 'Asthma', 'Thyroid', 'Heart disease', 'Kidney disease', 'PCOS', 'Migraine']} />
              <TagField label={t("Allergies")} hint={t("Medicines or foods that cause a reaction")} icon={<AlertTriangle size={16} />} noneLabel="No known allergies"
                value={f.allergies} onChange={(v) => set('allergies', v)}
                suggestions={['Penicillin', 'Sulfa drugs', 'Aspirin / NSAIDs', 'Peanuts', 'Dust', 'Latex']} />
              <TagField label={t("Current medicines")} hint={t("Anything you take regularly")} icon={<Pill size={16} />} noneLabel="No regular medicines"
                value={f.medications} onChange={(v) => set('medications', v)}
                suggestions={['Metformin', 'Amlodipine', 'Thyroxine', 'Inhaler', 'Vitamin D']} />
            </div>
          </section>
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>

        <aside className="acc-side">
          <section className="acc-card">
            <header><span className="acc-ic teal"><ShieldCheck size={18} /></span><div><h2>{t("Privacy")}</h2></div></header>
            <label className="switch-row">
              <span>
                <b>{t("Help improve SAM AI")}</b>
                <small>{t("Use my reviewed cases, with name and contact removed, for research.")}</small>
              </span>
              <input type="checkbox" role="switch" className="switch" checked={f.research_consent} onChange={(e) => set('research_consent', e.target.checked)} />
            </label>
            <p className="acc-small">{t("Consent version ")}{user.consent_version ?? '—'}. <Link to="/privacy">{t("Read the privacy terms")}</Link></p>
          </section>

          <section className="acc-card">
            <header><span className="acc-ic violet"><KeyRound size={18} /></span><div><h2>{t("Change password")}</h2></div></header>
            <form className="acc-pw" onSubmit={changePassword}>
              <label className="fld">{t("Current password")}
                <span className="pw-wrap"><input type={showPw ? 'text' : 'password'} required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" />
                  <button type="button" className="pw-eye" onClick={() => setShowPw(!showPw)} aria-label={showPw ? t("Hide passwords") : t("Show passwords")}>{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button></span>
              </label>
              <label className="fld">{t("New password")}
                <input type={showPw ? 'text' : 'password'} required minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" placeholder={t("At least 8 characters")} />
              </label>
              {pwMsg && <p className={pwMsg.ok ? 'acc-ok' : 'acc-err'} role="status">{t(pwMsg.text)}</p>}
              <button className="btn secondary small" disabled={!pw.current || pw.next.length < 8}><Lock size={15} /> {t("Update password")}</button>
            </form>
          </section>

          <section className="acc-card danger">
            <header><span className="acc-ic red"><Trash2 size={18} /></span><div><h2>{t("Delete my data")}</h2><p>{t("Removes your account, consultations, reports and appointments. This can't be undone.")}</p></div></header>
            <label className="fld">{t("Type DELETE to confirm")}<input value={delText} onChange={(e) => setDelText(e.target.value)} aria-label={t("Type DELETE to confirm")} /></label>
            <button type="button" className="btn danger small" disabled={delText !== 'DELETE'} onClick={del}><Trash2 size={15} /> {t("Delete account")}</button>
          </section>
        </aside>
      </div>

      <div className={`savebar ${dirty || saved ? 'show' : ''}`} role="region" aria-label={t("Save changes")}>
        {saved && !dirty ? (
          <span className="sb-ok"><Check size={17} /> {t("Changes saved")}</span>
        ) : (
          <>
            <span>{t("You have unsaved changes")}</span>
            <div className="sb-actions">
              <button type="button" className="btn ghost small" onClick={() => { if (base) setF(base); setTouched(false) }} disabled={saving}>{t("Discard")}</button>
              <button type="button" className="btn primary small" onClick={() => save()} disabled={saving}>{saving ? t("Saving…") : t("Save changes")}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Camera, KeyRound, Trash2 } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { DoctorCard, ErrorBox, PageHero, Skeleton } from '../components'
import type { DoctorPublic } from '../types'

interface Profile extends DoctorPublic {
  email: string
  phone: string | null
  room: string | null
  languages_text: string
  completeness: number
}

function Ring({ value }: { value: number }) {
  const r = 26
  const c = 2 * Math.PI * r
  return (
    <div className="ring" role="img" aria-label={`Profile ${value}% complete`}>
      <svg width="68" height="68" viewBox="0 0 68 68">
        <circle cx="34" cy="34" r={r} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="7" />
        <circle cx="34" cy="34" r={r} fill="none" stroke="#5fd6bf" strokeWidth="7" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} transform="rotate(-90 34 34)" />
      </svg>
      <span>{value}%</span>
    </div>
  )
}

export function DoctorProfilePage() {
  const { refresh } = useAuth()
  const [p, setP] = useState<Profile | null>(null)
  const [f, setF] = useState({ name: '', specialization: '', qualifications: '', experience_years: '', languages: '', bio: '', consultation_fee: '', video_fee: '', phone: '', room: '' })
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' })
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const fill = (r: Profile) => {
    setP(r)
    setF({
      name: r.name, specialization: r.specialization ?? '', qualifications: r.qualifications ?? '',
      experience_years: r.experience_years?.toString() ?? '', languages: r.languages_text, bio: r.bio ?? '',
      consultation_fee: r.consultation_fee?.toString() ?? '', video_fee: r.video_fee?.toString() ?? '', phone: r.phone ?? '', room: r.room ?? '',
    })
  }
  useEffect(() => { api.get<Profile>('/api/doctor/profile').then(fill).catch((e) => setError(e.message)) }, [])

  if (!p) return <div className="container"><ErrorBox error={error} />{!error && <Skeleton page />}</div>

  const num = (v: string) => (v === '' ? null : Number(v))
  // Live preview uses the form values
  const preview: DoctorPublic = {
    ...p, name: f.name || p.name, specialization: f.specialization || null, qualifications: f.qualifications || null,
    experience_years: num(f.experience_years), bio: f.bio || null, consultation_fee: num(f.consultation_fee), video_fee: num(f.video_fee),
    languages: f.languages.split(',').map((x) => x.trim()).filter(Boolean),
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setOk(null) }

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      fill(await api.patch<Profile>('/api/doctor/profile', {
        ...f, experience_years: num(f.experience_years), consultation_fee: num(f.consultation_fee), video_fee: num(f.video_fee),
      }))
      setOk('Profile saved. Patients will see the new details when they book.')
      refresh()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  async function upload(file: File) {
    setError(null)
    // Only update the photo; keep any unsaved text the doctor typed in the form
    try { const r = await api.upload<Profile>('/api/doctor/profile/photo', file); setP(r); refresh() } catch (e) { setError((e as Error).message) }
  }

  async function changePw(e: FormEvent) {
    e.preventDefault()
    if (pw.new_password !== pw.confirm) { setPwMsg({ ok: false, text: 'The new passwords do not match.' }); return }
    try {
      await api.post('/api/auth/password', { current_password: pw.current_password, new_password: pw.new_password })
      setPw({ current_password: '', new_password: '', confirm: '' })
      setPwMsg({ ok: true, text: 'Password changed.' })
    } catch (err) { setPwMsg({ ok: false, text: (err as Error).message }) }
  }

  return (
    <div className="container">
      <PageHero
        compact
        title="My profile"
        subtitle="Patients see these details when they choose a doctor. A complete profile with a photo builds trust."
        aside={<div className="hb-ring"><Ring value={p.completeness} /><span>Profile complete</span></div>}
      />
      <ErrorBox error={error} />
      {ok && <div className="alert ok">{ok}</div>}

      <div className="profile-layout">
        <aside className="profile-side">
          <p className="side-caption">How patients see you</p>
          <DoctorCard d={preview} />
          <div className="photo-actions">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { const x = e.target.files?.[0]; if (x) upload(x); e.target.value = '' }} />
            <button className="btn secondary" onClick={() => fileRef.current?.click()}><Camera size={16} /> {p.photo_url ? 'Change photo' : 'Upload photo'}</button>
            {p.photo_url && <button className="btn ghost" onClick={async () => { setP(await api.del<Profile>('/api/doctor/profile/photo')); refresh() }}><Trash2 size={16} /> Remove</button>}
          </div>
          <p className="tiny muted">JPG or PNG, up to 2 MB. A clear, front-facing photo works best.</p>
        </aside>

        <div className="stack">
          <form className="panel" onSubmit={save}>
            <div className="panel-head">
              <h2>Professional details</h2>
              <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
            </div>
            <div className="grid2">
              <label>Full name<input required value={f.name} onChange={set('name')} /></label>
              <label>Specialization<input value={f.specialization} onChange={set('specialization')} placeholder="e.g. General Physician" /></label>
            </div>
            <label>Qualifications<input value={f.qualifications} onChange={set('qualifications')} placeholder="e.g. MBBS, MD (Internal Medicine)" /></label>
            <div className="grid2">
              <label>Years of experience<input type="number" min={0} max={70} value={f.experience_years} onChange={set('experience_years')} /></label>
              <label>Languages you consult in<input value={f.languages} onChange={set('languages')} placeholder="English, Hindi" /></label>
            </div>
            <label>About you <span className="muted">({f.bio.length}/1500)</span>
              <textarea rows={4} maxLength={1500} value={f.bio} onChange={set('bio')} placeholder="Your areas of interest and how you work with patients." />
            </label>
            <h3 className="form-sub">Fees</h3>
            <div className="grid2">
              <label>Hospital visit (₹)<input type="number" min={0} value={f.consultation_fee} onChange={set('consultation_fee')} /></label>
              <label>Video consultation (₹)<input type="number" min={0} value={f.video_fee} onChange={set('video_fee')} /></label>
            </div>
            <h3 className="form-sub">Where patients find you</h3>
            <label>OPD room <span className="muted">(patients see this in their "You're next" and "It's your turn" alerts)</span>
              <input value={f.room} onChange={set('room')} placeholder="e.g. Room 4, Ground floor" maxLength={40} /></label>
            <h3 className="form-sub">Contact</h3>
            <div className="grid2">
              <label>Phone <span className="muted">(only staff see this)</span><input value={f.phone} onChange={set('phone')} placeholder="+91" /></label>
              <label>Email<input value={p.email} disabled /></label>
            </div>
          </form>

          <section className="panel">
            <h2>Hospital and registration</h2>
            <div className="kv">
              <span>Hospital</span><b>{p.hospital ?? 'Not linked'}</b>
              <span>Department</span><b>{p.department ?? '—'}</b>
              <span>Registration</span><b>{p.registration_number ?? '—'}</b>
            </div>
            <p className="small muted top">These are verified by the hospital admin. Ask the admin to change them.</p>
          </section>

          <form className="panel" onSubmit={changePw}>
            <h2 className="row gap"><KeyRound size={18} /> Change password</h2>
            {pwMsg && <div className={`alert ${pwMsg.ok ? 'ok' : 'error'}`}>{pwMsg.text}</div>}
            <div className="grid3">
              <label>Current password<input type="password" required value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} autoComplete="current-password" /></label>
              <label>New password<input type="password" required minLength={8} value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} autoComplete="new-password" /></label>
              <label>Repeat new password<input type="password" required minLength={8} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} autoComplete="new-password" /></label>
            </div>
            <button className="btn secondary">Change password</button>
          </form>
        </div>
      </div>
    </div>
  )
}

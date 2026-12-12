import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, ArrowRight, BadgeCheck, CalendarCheck, Check, Eye, EyeOff, HeartPulse, Lock, Mail, ShieldCheck, Siren,
  Smartphone, Stethoscope, User as UserIcon,
} from 'lucide-react'
import { api, getConfig } from '../api'
import { useAuth } from '../auth'
import type { User } from '../types'
import '../auth.css'

interface TokenOut {
  token: string
  user: User
}

export function homeFor(u: User) {
  if (u.role === 'patient') return '/patient'
  if (u.role === 'reception') return '/reception'
  if (u.role === 'doctor') return '/doctor/today'
  if (u.role === 'admin') return '/admin'
  if (u.role === 'hospital_admin') return '/hadmin'
  return '/doctor'
}

/* ---------------- shared shell ---------------- */

function BrandPanel({ title, text }: { title: string; text: string }) {
  return (
    <aside className="ab-panel" aria-label={t("About SAM AI")}>
      <div className="ab-blob one" aria-hidden />
      <div className="ab-blob two" aria-hidden />
      <Link to="/" className="ab-logo"><img src="/icon.png" alt="" /><span><b>{t("SAM AI")}</b><small>{t("Smart Artificial Medical Assistance & Intelligence")}</small></span></Link>

      <div className="ab-copy">
        <h1>{title}</h1>
        <p>{text}</p>
      </div>

      <div className="ab-stage" aria-hidden>
        <div className="ab-card ab-chat">
          <div className="abc-row me"><span>{t("I have fever and body pain since yesterday")}</span></div>
          <div className="abc-row ai"><img src="/icon.png" alt="" /><span>{t("How high is the fever? Any cough or rash?")}</span></div>
          <div className="abc-row ai typing"><img src="/icon.png" alt="" /><span><i /><i /><i /></span></div>
        </div>
        <div className="ab-card ab-doc">
          <span className="abd-av">{t("AR")}</span>
          <div><b>{t("Dr. Ananya Rao")}</b><small>{t("General Physician, 12 years")}</small></div>
          <span className="abd-live">{t("Video")}</span>
        </div>
        <div className="ab-card ab-token">
          <span className="abt-ic"><CalendarCheck size={18} /></span>
          <div><b>{t("Token #4")}</b><small>{t("You're next")}</small></div>
        </div>
        <div className="ab-card ab-rx">
          <span className="abr-ic"><BadgeCheck size={18} /></span>
          <div><b>{t("Prescription signed")}</b><small>{t("by a registered doctor")}</small></div>
        </div>
      </div>

      <ul className="ab-trust">
        <li><Stethoscope size={16} /> {t("Doctors review every case")}</li>
        <li><ShieldCheck size={16} /> {t("Your data, your consent")}</li>
        <li><HeartPulse size={16} /> {t("English and Hindi")}</li>
      </ul>
    </aside>
  )
}

function AuthShell({ children, title, text, wide }: { children: ReactNode; title: string; text: string; wide?: boolean }) {
  return (
    <div className="auth2">
      <BrandPanel title={title} text={text} />
      <main className={`af-side ${wide ? 'wide' : ''}`}>
        <div className="af-top">
          <Link to="/" className="af-back"><ArrowLeft size={16} /> {t("Back to home")}</Link>
          <Link to="/" className="af-mini-logo" aria-label={t("SAM AI home")}><img src="/icon.png" alt="" /> {t("SAM AI")}</Link>
        </div>
        <div className="af-body">{children}</div>
        <footer className="af-foot">
          <span><Siren size={14} /> {t("Emergency? Call ")}<a href="tel:112">112</a> {t("or ")}<a href="tel:108">108</a></span>
          <span>{t("Project demo. ")}<Link to="/privacy">{t("Privacy and consent")}</Link></span>
        </footer>
      </main>
    </div>
  )
}

function Field({ icon, label, children, hint }: { icon: ReactNode; label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="af-field">
      <span className="af-label">{label}</span>
      <span className="af-input">
        <span className="af-ic" aria-hidden>{icon}</span>
        {children}
      </span>
      {hint && <span className="af-hint">{hint}</span>}
    </label>
  )
}

function PasswordInput({ value, onChange, autoComplete, minLength }: { value: string; onChange: (v: string) => void; autoComplete: string; minLength?: number }) {
  const [show, setShow] = useState(false)
  return (
    <>
      <input type={show ? 'text' : 'password'} required minLength={minLength} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} placeholder="••••••••" />
      <button type="button" className="af-eye" onClick={() => setShow(!show)} aria-label={show ? t("Hide password") : t("Show password")}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </>
  )
}

function Spinner() {
  return <span className="spinner" aria-hidden />
}

/* ---------------- login ---------------- */

const DEMO = [
  { role: 'Patient', email: 'patient@samai.dev', pw: 'patient12345' },
  { role: 'Doctor', email: 'doctor@samai.dev', pw: 'doctor12345' },
  { role: 'Reception', email: 'reception@samai.dev', pw: 'reception12345' },
  { role: 'Admin', email: 'admin@samai.dev', pw: 'admin12345' },
]

export function LoginPage() {
  const { login } = useAuth()
  const nav = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [shake, setShake] = useState(0)
  const [busy, setBusy] = useState(false)
  const [demo, setDemo] = useState(false)
  useEffect(() => { getConfig().then((c) => setDemo(!!c.show_demo_logins)).catch(() => {}) }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<TokenOut>('/api/auth/login', { email, password })
      login(r.token, r.user)
      nav(homeFor(r.user))
    } catch (err) {
      setError((err as Error).message)
      setShake((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title={t("Care that starts with a conversation.")} text={t("Describe what you feel. SAM AI asks the right questions, reads your reports and connects you with the right doctor.")}>
      <form className={`af-form ${shake ? 'shake' : ''}`} key={shake} onSubmit={submit} noValidate={false}>
        <h2>{t("Welcome back")}</h2>
        <p className="af-sub">{t("Log in to your SAM AI account. Patients, doctors and hospital staff all use this page.")}</p>

        {error && <div className="af-error" role="alert">{error}</div>}

        <Field icon={<Mail size={18} />} label={t("Email")}>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder={t("you@example.com")} />
        </Field>
        <Field icon={<Lock size={18} />} label={t("Password")}>
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" />
        </Field>

        <div className="af-row">
          <Link to="/login/phone" className="af-link"><Smartphone size={15} /> {t("Log in with phone (OTP)")}</Link>
          <Link to="/forgot" className="af-link">{t("Forgot password?")}</Link>
        </div>

        <button className="af-submit" disabled={busy}>
          {busy ? <><Spinner /> {t("Logging in…")}</> : <>{t("Log in ")}<ArrowRight size={18} /></>}
        </button>

        <p className="af-switch">{t("New to SAM AI? ")}<Link to="/register">{t("Create a free account")}</Link></p>

        {demo && <>
        <div className="af-divider"><span>{t("Try the demo")}</span></div>
        <div className="af-demo">
          {DEMO.map((d) => (
            <button key={d.role} type="button" className="af-chip" onClick={() => { setEmail(d.email); setPassword(d.pw); setError(null) }}>
              {d.role}
            </button>
          ))}
        </div>
        <p className="af-tiny">{t("Fills in a demo account. Press Log in to continue.")}</p>
        </>}
      </form>
    </AuthShell>
  )
}

/* ---------------- register (3 steps) ---------------- */

const STEPS = ['Your account', 'Health details', 'Consent']

export function RegisterPage() {
  const { login } = useAuth()
  const nav = useNavigate()
  const [step, setStep] = useState(0)
  const [consent, setConsent] = useState<{ version: string; text: string } | null>(null)
  const [f, setF] = useState({
    name: '', email: '', password: '', age: '', sex: '', conditions: '', allergies: '', medications: '',
    preferred_language: 'en', accept_consent: false, research_consent: false,
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.get<{ version: string; text: string }>('/api/auth/consent').then(setConsent).catch(() => {})
  }, [])

  const set = (k: keyof typeof f) => (e: { target: { value: string; checked?: boolean; type?: string } }) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  const strength = (() => {
    const p = f.password
    let s = 0
    if (p.length >= 8) s++
    if (p.length >= 12) s++
    if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++
    if (/\d/.test(p) || /[^A-Za-z0-9]/.test(p)) s++
    return s
  })()
  const strengthLabel = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'][strength]

  function next(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (step < 2) setStep(step + 1)
    else submit()
  }

  async function submit() {
    setBusy(true)
    try {
      const r = await api.post<TokenOut>('/api/auth/register', {
        ...f,
        age: f.age ? Number(f.age) : null,
        sex: f.sex || null,
        conditions: f.conditions || null,
        allergies: f.allergies || null,
        medications: f.medications || null,
      })
      login(r.token, r.user)
      nav('/patient')
    } catch (err) {
      setError((err as Error).message)
      if (/email/i.test((err as Error).message)) setStep(0)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell wide title={t("Your health companion, in your language.")} text={t("Create a free account in under a minute. Your details help doctors give you safer, more personal advice.")}>
      <form className="af-form" onSubmit={next}>
        <h2>{t("Create your account")}</h2>
        <ol className="af-steps" aria-label={t("Sign-up steps")}>
          {STEPS.map((s, i) => (
            <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>
              <span className="afs-dot">{i < step ? <Check size={14} /> : i + 1}</span>
              <span className="afs-label">{s}</span>
            </li>
          ))}
        </ol>
        {error && <div className="af-error" role="alert">{error}</div>}

        <div className="af-step" key={step}>
          {step === 0 && (
            <>
              <Field icon={<UserIcon size={18} />} label={t("Full name")}>
                <input required value={f.name} onChange={set('name')} autoComplete="name" placeholder={t("As on your ID")} />
              </Field>
              <Field icon={<Mail size={18} />} label={t("Email")}>
                <input type="email" required value={f.email} onChange={set('email')} autoComplete="email" placeholder={t("you@example.com")} />
              </Field>
              <Field icon={<Lock size={18} />} label={t("Password")} hint={f.password && (
                <span className="pw-meter"><span className={`pw-bar s${strength}`} /><em>{strengthLabel}</em></span>
              )}>
                <PasswordInput value={f.password} onChange={(v) => setF({ ...f, password: v })} autoComplete="new-password" minLength={8} />
              </Field>
            </>
          )}

          {step === 1 && (
            <>
              <p className="af-sub">{t("Optional, but it helps the doctor. You can change these later.")}</p>
              <div className="af-grid">
                <label className="af-plain">{t("Age")}<input type="number" min={0} max={120} value={f.age} onChange={set('age')} /></label>
                <label className="af-plain">{t("Sex")}
                  <select value={f.sex} onChange={set('sex')}>
                    <option value="">{t("Prefer not to say")}</option>
                    <option value="female">{t("Female")}</option>
                    <option value="male">{t("Male")}</option>
                    <option value="other">{t("Other")}</option>
                  </select>
                </label>
              </div>
              <label className="af-plain">{t("Preferred language")}
                <select value={f.preferred_language} onChange={set('preferred_language')}>
                  <option value="en">{t("English")}</option>
                  <option value="hi">{t("हिन्दी (Hindi)")}</option>
                </select>
              </label>
              <label className="af-plain">{t("Existing conditions")}<input value={f.conditions} onChange={set('conditions')} placeholder={t("e.g. diabetes, BP, asthma")} /></label>
              <label className="af-plain">{t("Allergies")}<input value={f.allergies} onChange={set('allergies')} placeholder={t("e.g. penicillin")} /></label>
              <label className="af-plain">{t("Current medicines")}<input value={f.medications} onChange={set('medications')} /></label>
            </>
          )}

          {step === 2 && (
            <>
              <div className="consent-box af-consent"><pre>{consent?.text ?? t("Loading consent terms…")}</pre></div>
              <label className="af-check">
                <input type="checkbox" checked={f.accept_consent} onChange={set('accept_consent')} required />
                <span>{t("I have read and accept the terms above. ")}<em>{t("(Required)")}</em></span>
              </label>
              <label className="af-check">
                <input type="checkbox" checked={f.research_consent} onChange={set('research_consent')} />
                <span>{t("My reviewed cases may be used, with name and contact details removed, to improve SAM AI. ")}<em>{t("(Optional)")}</em></span>
              </label>
            </>
          )}
        </div>

        <div className="af-nav">
          {step > 0 && <button type="button" className="af-ghost" onClick={() => setStep(step - 1)}><ArrowLeft size={17} /> {t("Back")}</button>}
          <button className="af-submit" disabled={busy || (step === 2 && !f.accept_consent)}>
            {busy ? <><Spinner /> {t("Creating…")}</> : step < 2 ? <>{t("Continue ")}<ArrowRight size={18} /></> : <>{t("Create account ")}<Check size={18} /></>}
          </button>
        </div>
        <p className="af-switch">{t("Already have an account? ")}<Link to="/login">{t("Log in")}</Link></p>
      </form>
    </AuthShell>
  )
}


/* ---------------- forgot / reset / invite ---------------- */

export function ForgotPage() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState<{ message: string; email_enabled: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try { setSent(await api.post('/api/auth/forgot', { email })) } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <AuthShell title={t("Locked out? It happens.")} text={t("We'll email you a link to set a new password. Hospital staff can also ask their hospital admin for a reset link.")}>
      {sent ? (
        <div className="af-form">
          <div className="af-done-ic"><Mail size={26} /></div>
          <h2>{t("Check your email")}</h2>
          <p className="af-sub">{sent.message} {t("The link works for one hour.")}</p>
          {!sent.email_enabled && (
            <div className="af-note">{t("This demo has no email service connected yet. Hospital staff: ask your hospital admin for a reset link from the Team page. Patients: contact support.")}</div>
          )}
          <Link to="/login" className="af-submit as-link"><ArrowLeft size={18} /> {t("Back to log in")}</Link>
        </div>
      ) : (
        <form className="af-form" onSubmit={submit}>
          <h2>{t("Reset your password")}</h2>
          <p className="af-sub">{t("Enter the email you use for SAM AI.")}</p>
          {error && <div className="af-error" role="alert">{error}</div>}
          <Field icon={<Mail size={18} />} label={t("Email")}>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder={t("you@example.com")} />
          </Field>
          <button className="af-submit" disabled={busy}>{busy ? <><Spinner /> {t("Sending…")}</> : <>{t("Send reset link ")}<ArrowRight size={18} /></>}</button>
          <p className="af-switch"><Link to="/login">{t("Back to log in")}</Link></p>
        </form>
      )}
    </AuthShell>
  )
}

function NewPasswordForm({ title, sub, cta, onSubmit, extra }: {
  title: string; sub: ReactNode; cta: string; onSubmit: (password: string, name?: string) => Promise<void>; extra?: { name: string }
}) {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [name, setName] = useState(extra?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pw !== pw2) { setError("The two passwords don't match"); return }
    setBusy(true)
    setError(null)
    try { await onSubmit(pw, extra ? name : undefined) } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <form className="af-form" onSubmit={submit}>
      <h2>{title}</h2>
      <div className="af-sub">{sub}</div>
      {error && <div className="af-error" role="alert">{error}</div>}
      {extra && (
        <Field icon={<UserIcon size={18} />} label={t("Your name")}>
          <input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </Field>
      )}
      <Field icon={<Lock size={18} />} label={t("New password")} hint={t("At least 8 characters.")}>
        <PasswordInput value={pw} onChange={setPw} autoComplete="new-password" minLength={8} />
      </Field>
      <Field icon={<Lock size={18} />} label={t("Type it again")}>
        <PasswordInput value={pw2} onChange={setPw2} autoComplete="new-password" minLength={8} />
      </Field>
      <button className="af-submit" disabled={busy || pw.length < 8}>{busy ? <><Spinner /> {t("Saving…")}</> : <>{cta} <ArrowRight size={18} /></>}</button>
    </form>
  )
}

function LinkProblem({ message }: { message: string }) {
  return (
    <div className="af-form">
      <div className="af-done-ic bad"><Siren size={24} /></div>
      <h2>{t("This link doesn't work")}</h2>
      <p className="af-sub">{message}</p>
      <Link to="/login" className="af-submit as-link">{t("Go to log in")}</Link>
    </div>
  )
}

export function ResetPage() {
  const { token } = useParams()
  const { login } = useAuth()
  const nav = useNavigate()
  const [info, setInfo] = useState<{ email: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api.get<{ email: string }>(`/api/auth/reset/${token}`).then(setInfo).catch((e) => setError(e.message)) }, [token])
  return (
    <AuthShell title={t("Set a new password.")} text={t("Choose something you don't use anywhere else.")}>
      {error ? <LinkProblem message={error} /> : !info ? <div className="af-form"><Spinner /></div> : (
        <NewPasswordForm title={t("New password")} sub={<>{t("For ")}<b>{info.email}</b></>} cta={t("Save and log in")}
          onSubmit={async (password) => { const r = await api.post<TokenOut>(`/api/auth/reset/${token}`, { password }); login(r.token, r.user); nav(homeFor(r.user)) }} />
      )}
    </AuthShell>
  )
}

const ROLE_TITLE: Record<string, string> = { doctor: 'Doctor', reception: 'Front desk', hospital_admin: 'Hospital admin' }

export function InvitePage() {
  const { token } = useParams()
  const { login } = useAuth()
  const nav = useNavigate()
  const [info, setInfo] = useState<{ email: string; name: string | null; role: string; hospital: string | null; department: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api.get<typeof info>(`/api/auth/invite/${token}`).then(setInfo).catch((e) => setError(e.message)) }, [token])
  return (
    <AuthShell title={t("Welcome to the team.")} text={t("SAM AI helps your hospital route patients, run the OPD queue and keep doctors in the loop.")}>
      {error ? <LinkProblem message={error} /> : !info ? <div className="af-form"><Spinner /></div> : (
        <NewPasswordForm
          title={`Join ${info.hospital ?? 'SAM AI'}`}
          sub={<>
            <div className="af-invite-card">
              <span className="af-role">{ROLE_TITLE[info.role] ?? info.role}</span>
              <b>{info.hospital}</b>{info.department && <small>{info.department}</small>}
              <small>{info.email}</small>
            </div>
            {t("Set a password to finish creating your account.")}
          </>}
          cta={t("Create my account")}
          extra={{ name: info.name ?? '' }}
          onSubmit={async (password, name) => { const r = await api.post<TokenOut>(`/api/auth/invite/${token}/accept`, { password, name }); login(r.token, r.user); nav(homeFor(r.user)) }}
        />
      )}
    </AuthShell>
  )
}


/* ---------------- phone OTP login ---------------- */

export function PhoneLoginPage() {
  const { login } = useAuth()
  const nav = useNavigate()
  const [phone, setPhone] = useState('')
  const [sent, setSent] = useState<{ to: string; demo_code?: string; resend_in: number } | null>(null)
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', ''])
  const [wait, setWait] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const boxes = useRef<(HTMLInputElement | null)[]>([])

  useEffect(() => {
    if (wait <= 0) return
    const id = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(id)
  }, [wait])

  async function send(e?: FormEvent) {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ to: string; demo_code?: string; resend_in: number }>('/api/auth/otp/start', { phone })
      setSent(r)
      setWait(r.resend_in)
      setDigits(['', '', '', '', '', ''])
      setTimeout(() => boxes.current[0]?.focus(), 50)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function verify(code: string) {
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<TokenOut>('/api/auth/otp/verify', { phone, code })
      login(r.token, r.user)
      nav(r.user.needs_setup ? '/claim' : homeFor(r.user))
    } catch (err) {
      setError((err as Error).message)
      setDigits(['', '', '', '', '', ''])
      boxes.current[0]?.focus()
    } finally {
      setBusy(false)
    }
  }

  function setDigit(i: number, v: string) {
    const clean = v.replace(/\D/g, '')
    if (clean.length > 1) {  // pasted the whole code
      const all = clean.slice(0, 6).split('')
      const next = [...all, ...Array(6 - all.length).fill('')]
      setDigits(next)
      if (all.length === 6) verify(all.join(''))
      else boxes.current[all.length]?.focus()
      return
    }
    const next = digits.map((d, k) => (k === i ? clean : d))
    setDigits(next)
    if (clean && i < 5) boxes.current[i + 1]?.focus()
    if (next.every(Boolean)) verify(next.join(''))
  }

  return (
    <AuthShell title={t("Registered at the hospital desk?")} text={t("Use the mobile number you gave at the front desk. We send a one-time code, and you can set up your own password after that.")}>
      {!sent ? (
        <form className="af-form" onSubmit={send}>
          <h2>{t("Log in with your phone")}</h2>
          <p className="af-sub">{t("We'll send a 6-digit code to your mobile number.")}</p>
          {error && <div className="af-error" role="alert">{error}</div>}
          <Field icon={<Smartphone size={18} />} label={t("Mobile number")}>
            <input type="tel" inputMode="numeric" required value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="98765 43210" />
          </Field>
          <button className="af-submit" disabled={busy || phone.replace(/\D/g, '').length < 10}>
            {busy ? <><Spinner /> {t("Sending…")}</> : <>{t("Send code ")}<ArrowRight size={18} /></>}
          </button>
          <p className="af-switch"><Link to="/login">{t("Log in with email instead")}</Link></p>
        </form>
      ) : (
        <form className="af-form" onSubmit={(e) => { e.preventDefault(); verify(digits.join('')) }}>
          <h2>{t("Enter the code")}</h2>
          <p className="af-sub">{t("Sent to ")}{sent.to}{t(". It works for 10 minutes.")}</p>
          {sent.demo_code && (
            <div className="demo-code" role="note">
              <span>{t("Demo mode, no SMS is sent. Your code is")}</span> <b>{sent.demo_code}</b>
            </div>
          )}
          {error && <div className="af-error" role="alert">{error}</div>}
          <div className="otp-boxes" role="group" aria-label={t("6-digit code")}>
            {digits.map((d, i) => (
              <input key={i} ref={(el) => { boxes.current[i] = el }} value={d} inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'}
                aria-label={`Digit ${i + 1}`} maxLength={i === 0 ? 6 : 1}
                onChange={(e) => setDigit(i, e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Backspace' && !d && i > 0) boxes.current[i - 1]?.focus() }} />
            ))}
          </div>
          <button className="af-submit" disabled={busy || !digits.every(Boolean)}>
            {busy ? <><Spinner /> {t("Checking…")}</> : <>{t("Log in ")}<ArrowRight size={18} /></>}
          </button>
          <div className="af-row">
            <button type="button" className="af-link link-btn" onClick={() => { setSent(null); setError(null) }}>{t("Change number")}</button>
            <button type="button" className="af-link link-btn" disabled={wait > 0 || busy} onClick={() => send()}>{wait > 0 ? `Resend in ${wait}s` : t("Resend code")}</button>
          </div>
        </form>
      )}
    </AuthShell>
  )
}

/* ---------------- claim a desk-registered account ---------------- */

export function ClaimPage() {
  const { user, setUser, logout } = useAuth()
  const nav = useNavigate()
  const [consent, setConsent] = useState<{ version: string; text: string } | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [agree, setAgree] = useState(false)
  const [research, setResearch] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get<{ version: string; text: string }>('/api/auth/consent').then(setConsent).catch(() => {}) }, [])
  if (!user) return null
  if (!user.needs_setup) return <Navigate to={homeFor(user)} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const u = await api.post<User>('/api/auth/claim', { password, email: email.trim() || null, accept_consent: agree, research_consent: research })
      setUser(u)
      nav('/patient', { replace: true })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell wide title={`Welcome, ${user.name.split(' ')[0]}.`} text={t("The hospital desk created this account for you. Set a password and agree to the terms yourself, then you can see your visits, prescriptions and reports any time.")}>
      <form className="af-form" onSubmit={submit}>
        <h2>{t("Set up your account")}</h2>
        <p className="af-sub">{t("This is a one-time step.")}</p>
        {error && <div className="af-error" role="alert">{error}</div>}
        <Field icon={<Mail size={18} />} label={t("Email (optional)")} hint={t("Add one to log in with email and password too. You can always log in with your phone.")}>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder={t("you@example.com")} />
        </Field>
        <Field icon={<Lock size={18} />} label={t("New password")} hint={t("At least 8 characters.")}>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" minLength={8} />
        </Field>
        {consent && <div className="consent-box af-consent" tabIndex={0} aria-label={t("Consent terms")}><pre>{t(consent.text)}</pre></div>}
        <label className="af-check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> <span>{t("I have read and agree to the consent terms.")}</span></label>
        <label className="af-check"><input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} /> <span>{t("Optional: my reviewed cases may be used, without my name, to improve SAM AI.")}</span></label>
        <button className="af-submit" disabled={busy || !agree || password.length < 8}>
          {busy ? <><Spinner /> {t("Saving…")}</> : <>{t("Finish setup ")}<Check size={18} /></>}
        </button>
        <p className="af-switch"><button type="button" className="af-link link-btn" onClick={() => { logout(); nav('/login') }}>{t("Not you? Log out")}</button></p>
      </form>
    </AuthShell>
  )
}

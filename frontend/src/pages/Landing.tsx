import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import { Link } from 'react-router-dom'
import {
  ArrowRight, BadgeCheck, CalendarCheck, Check, ClipboardList, Database, EyeOff, FileText, FolderHeart, KeyRound, Lock,
  Menu, MessageCircleHeart, MessagesSquare, Mic, Send, ShieldCheck, Sparkles, Stethoscope, UserRound, Video, X,
} from 'lucide-react'
import '@fontsource/caveat/600.css'
import { api } from '../api'
import { SamaiExplainer } from '../Explainer'
import '../landing.css'

/* ---------- small helpers ---------- */

function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>('[data-reveal]')
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach((el) => el.classList.add('in'))
      return
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('in')
          io.unobserve(e.target)
        }
      })
    }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' })
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])
}

function Reveal({ children, delay = 0, className = '', as: Tag = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'section' | 'li' | 'article' }) {
  return <Tag data-reveal="" className={`reveal ${className}`} style={{ transitionDelay: `${delay}ms` }}>{children}</Tag>
}

export function BrandMark({ light = false }: { light?: boolean }) {
  return (
    <span className={`lp-brand ${light ? 'light' : ''}`}>
      <img src="/icon.png" alt="" />
      <span className="lp-brand-text">
        <b>{t("SAM AI")}</b>
        <small>{t("Smart Artificial Medical Assistance & Intelligence")}</small>
      </span>
    </span>
  )
}

/* ---------- navbar ---------- */

function Nav() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12)
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  const links = [['#features', 'Features'], ['#how', 'How it works'], ['#doctors', 'For doctors'], ['#security', 'Security']]
  return (
    <header className={`lp-nav ${scrolled ? 'scrolled' : ''} ${open ? 'open' : ''}`}>
      <div className="lp-wrap lp-nav-inner">
        <a href="#top" className="lp-logo-link" aria-label={t("SAM AI home")}><BrandMark /></a>
        <nav className="lp-links" aria-label={t("Sections")}>
          {links.map(([h, l]) => <a key={h} href={h} onClick={() => setOpen(false)}>{l}</a>)}
        </nav>
        <div className="lp-nav-cta">
          <Link to="/login" className="lp-btn ghost">{t("Log in")}</Link>
          <Link to="/register" className="lp-btn primary">{t("Get started")}</Link>
        </div>
        <button className="lp-burger" aria-label={open ? t("Close menu") : t("Open menu")} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>
    </header>
  )
}

/* ---------- hero mockups ---------- */

function PhoneMock() {
  const items = [
    { icon: <MessagesSquare size={16} />, t: 'Chat with SAM AI', s: 'Describe how you feel' },
    { icon: <ClipboardList size={16} />, t: 'Symptom check', s: 'Know your next step' },
    { icon: <FileText size={16} />, t: 'Upload a report', s: 'Values explained simply' },
    { icon: <Video size={16} />, t: 'Video call a doctor', s: 'Real doctors, same day' },
  ]
  return (
    <div className="phone" aria-hidden>
      <div className="phone-notch" />
      <div className="phone-screen">
        <div className="ph-status"><span>9:41</span><span className="ph-dots">●●●</span></div>
        <div className="ph-brand"><img src="/icon.png" alt="" /> {t("SAM AI")}</div>
        <p className="ph-hello">{t("Hello, Priya 👋")}</p>
        <p className="ph-sub">{t("How can I help you today?")}</p>
        <ul className="ph-list">
          {items.map((i, k) => (
            <li key={i.t} style={{ animationDelay: `${900 + k * 140}ms` }}>
              <span className="ph-ic">{i.icon}</span>
              <span><b>{i.t}</b><small>{i.s}</small></span>
            </li>
          ))}
        </ul>
        <div className="ph-tabs"><span className="on">{t("Home")}</span><span>{t("Chat")}</span><span>{t("Reports")}</span><span>{t("Profile")}</span></div>
      </div>
    </div>
  )
}

const CHAT = [
  { who: 'me', text: 'What does a high WBC count in my report mean?' },
  { who: 'ai', text: 'A high WBC (white blood cell) count usually means your body is fighting an infection or inflammation. Stress and some medicines can also raise it.' },
  { who: 'ai', text: 'Your value: 12,800 /µL. Range on your report: 4,000–11,000. A doctor will read it with your symptoms. Want me to connect you?' },
] as const

function ChatMock() {
  const [step, setStep] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setStep(CHAT.length * 2); return }
    // step: 0..5 => message i shows at 2i+1, typing indicator at even steps before AI messages
    const t = setInterval(() => setStep((s) => (s >= CHAT.length * 2 + 3 ? 0 : s + 1)), 1100)
    return () => clearInterval(t)
  }, [])
  const visible = Math.min(CHAT.length, Math.floor((step + 1) / 2))
  const typing = step % 2 === 0 && step > 0 && visible < CHAT.length && CHAT[visible]?.who === 'ai'
  return (
    <div className="chatwin" aria-hidden>
      <div className="cw-bar"><span className="cw-dot r" /><span className="cw-dot y" /><span className="cw-dot g" /><span className="cw-title">{t("SAM AI Assistant")}</span></div>
      <div className="cw-body">
        {CHAT.slice(0, visible).map((m, i) => (
          <div key={i} className={`cw-msg ${m.who}`}>
            {m.who === 'ai' && <span className="cw-av"><img src="/icon.png" alt="" /></span>}
            <p>{t(m.text)}</p>
          </div>
        ))}
        {typing && <div className="cw-msg ai"><span className="cw-av"><img src="/icon.png" alt="" /></span><p className="cw-typing"><i /><i /><i /></p></div>}
      </div>
      <div className="cw-input"><Mic size={15} /><span>{t("Type in English or Hindi…")}</span><span className="cw-send"><Send size={14} /></span></div>
    </div>
  )
}

/* ---------- illustrations (original SVG) ---------- */

function DoctorIllustration() {
  return (
    <svg className="doc-illus" viewBox="0 0 360 420" role="img" aria-label={t("Illustration of a doctor reading a tablet")}>
      <defs>
        <linearGradient id="dbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#e6f1ff" /><stop offset="1" stopColor="#dff5ef" /></linearGradient>
        <linearGradient id="coat" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#eef3f8" /></linearGradient>
      </defs>
      <rect x="10" y="10" width="340" height="400" rx="34" fill="url(#dbg)" />
      <circle cx="270" cy="90" r="58" fill="#cfe2fb" opacity=".7" />
      <path d="M40 120 h16 v-16 h12 v16 h16 v12 h-16 v16 h-12 v-16 h-16z" fill="#1f6fd1" opacity=".15" />
      <path d="M290 300 h10 v-10 h8 v10 h10 v8 h-10 v10 h-8 v-10 h-10z" fill="#0e9f86" opacity=".25" />
      {/* hair back */}
      <path d="M128 150c-6-58 30-92 70-90 44 2 70 36 64 92 l-4 70 c-10 8-24 10-36 8z" fill="#2a2633" />
      <path d="M232 168c18 20 24 60 14 92-6-22-12-40-26-52z" fill="#2a2633" />
      {/* neck */}
      <path d="M176 204h34v30c-10 8-24 8-34 0z" fill="#d99c78" />
      {/* coat body */}
      <path d="M92 420 c0-100 30-182 101-192 71 10 101 92 101 192z" fill="url(#coat)" stroke="#dbe4ee" strokeWidth="2" />
      {/* shirt + lapels */}
      <path d="M170 230 l23 56 23-56z" fill="#0e9f86" />
      <path d="M158 230 l35 80 -28 34 -20-102z" fill="#f4f7fb" stroke="#dbe4ee" strokeWidth="2" />
      <path d="M228 230 l-35 80 28 34 20-102z" fill="#f4f7fb" stroke="#dbe4ee" strokeWidth="2" />
      {/* face */}
      <ellipse cx="193" cy="160" rx="44" ry="52" fill="#eab48f" />
      <path d="M149 150c4-40 30-56 52-56 26 0 44 18 46 48-22-2-44-14-56-30-8 18-24 32-42 38z" fill="#2a2633" />
      <ellipse cx="176" cy="166" rx="4" ry="5" fill="#2a2633" />
      <ellipse cx="210" cy="166" rx="4" ry="5" fill="#2a2633" />
      <path d="M180 188c8 7 18 7 26 0" stroke="#a3573b" strokeWidth="3" fill="none" strokeLinecap="round" />
      <ellipse cx="166" cy="182" rx="7" ry="4" fill="#f09a8a" opacity=".45" />
      <ellipse cx="220" cy="182" rx="7" ry="4" fill="#f09a8a" opacity=".45" />
      {/* stethoscope */}
      <path d="M166 236c-6 46 4 82 28 84 24-2 34-38 28-84" stroke="#33455a" strokeWidth="5" fill="none" strokeLinecap="round" />
      <circle cx="194" cy="326" r="9" fill="#33455a" /><circle cx="194" cy="326" r="4" fill="#a9b8c8" />
      {/* arms + tablet */}
      <path d="M112 360c10-30 40-46 66-40l10 26c-24 2-46 14-58 34z" fill="#eef3f8" stroke="#dbe4ee" strokeWidth="2" />
      <g transform="rotate(-12 230 350)">
        <rect x="170" y="300" width="128" height="90" rx="12" fill="#1b2b44" />
        <rect x="178" y="308" width="112" height="74" rx="7" fill="#ffffff" />
        <polyline points="186,360 204,352 218,364 234,334 250,346 266,326 282,338" fill="none" stroke="#1f6fd1" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="186" y="316" width="40" height="6" rx="3" fill="#cfe2fb" />
        <rect x="186" y="370" width="60" height="5" rx="2.5" fill="#dff5ef" />
      </g>
      <path d="M252 372c-6-14-2-30 10-36 10 4 12 18 8 32z" fill="#eab48f" />
      <circle cx="306" cy="232" r="20" fill="#fff" /><path d="M298 232l6 6 11-12" stroke="#0e9f86" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function SecurityIllustration() {
  return (
    <svg className="sec-illus" viewBox="0 0 360 300" role="img" aria-label={t("Illustration of a protected health record")}>
      <circle cx="80" cy="210" r="70" fill="#d7ecff" />
      <circle cx="300" cy="90" r="46" fill="#dff5ef" />
      <rect x="70" y="40" width="200" height="220" rx="22" fill="#e9f1fb" transform="rotate(-6 170 150)" />
      <rect x="96" y="54" width="200" height="220" rx="22" fill="#ffffff" stroke="#dbe5f0" strokeWidth="2" />
      <path d="M150 88 l26-10 26 10 v22 c0 18-12 30-26 36 -14-6-26-18-26-36z" fill="#1f6fd1" />
      <path d="M165 110l8 8 15-16" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="128" y="168" width="22" height="18" rx="4" fill="#0f2d4a" /><path d="M133 168v-6a6 6 0 0 1 12 0v6" stroke="#0f2d4a" strokeWidth="3" fill="none" />
      <rect x="158" y="166" width="96" height="9" rx="4.5" fill="#0f2d4a" /><rect x="158" y="181" width="70" height="8" rx="4" fill="#9fb3c8" />
      <rect x="126" y="212" width="140" height="34" rx="17" fill="#f2f6fa" stroke="#dbe5f0" />
      <circle cx="146" cy="229" r="8" fill="#0e9f86" opacity=".2" /><circle cx="146" cy="229" r="3.5" fill="#0e9f86" />
      <rect x="160" y="225" width="86" height="8" rx="4" fill="#9fb3c8" />
      {/* plant */}
      <path d="M48 300h52l-6-40H54z" fill="#f2f6fa" stroke="#dbe5f0" strokeWidth="2" />
      <path d="M74 262c-2-30-12-50-30-62 22 2 34 22 32 60z" fill="#2fa36b" />
      <path d="M76 262c4-36 18-58 40-66-14 18-28 40-36 68z" fill="#3cb878" />
      <path d="M74 264c-14-20-30-26-44-24 16 8 28 16 40 28z" fill="#2c9a62" />
    </svg>
  )
}

/* ---------- sections ---------- */

const FEATURES = [
  { icon: <MessageCircleHeart size={26} />, tone: 'blue', t: 'AI health assistant', d: 'Ask questions in simple English or Hindi and get clear, careful answers that keep the conversation going.' },
  { icon: <ClipboardList size={26} />, tone: 'teal', t: 'Symptom assessment', d: 'SAM asks the right follow-up questions and tells you when self-care is fine and when to see a doctor.' },
  { icon: <FileText size={26} />, tone: 'violet', t: 'Report analysis', d: 'Upload a blood report. Every value is checked against the range printed on your own report.' },
  { icon: <Video size={26} />, tone: 'amber', t: 'Doctor consults', d: 'Send your case to a registered doctor or talk by video. Doctors sign every prescription.' },
  { icon: <CalendarCheck size={26} />, tone: 'blue', t: 'Hospital appointments', d: 'Describe your problem, get the right department, pick a slot and follow your token live.' },
  { icon: <FolderHeart size={26} />, tone: 'teal', t: 'Health records', d: 'Consultations, reports, prescriptions and visit summaries in one private place.' },
] as const

const STEPS = [
  { icon: <UserRound size={22} />, t: 'Create your account', d: 'Sign up in a minute and add your age, allergies and conditions.' },
  { icon: <MessagesSquare size={22} />, t: 'Tell SAM how you feel', d: 'Chat about symptoms or upload a report. Red-flag signs are checked first.' },
  { icon: <Sparkles size={22} />, t: 'Get clear guidance', d: 'Understand what may be going on and what to do next, in plain words.' },
  { icon: <Stethoscope size={22} />, t: 'See the right doctor', d: 'Message, video call or book a hospital slot with the right specialist.' },
]

const SECURITY = [
  { icon: <Lock size={22} />, t: 'Consent first', d: 'Nothing is used without your permission' },
  { icon: <KeyRound size={22} />, t: 'Secure login', d: 'Protected sessions and hashed passwords' },
  { icon: <Database size={22} />, t: 'Private records', d: 'Every access by staff is logged' },
  { icon: <EyeOff size={22} />, t: 'No selling data', d: 'Research use only if you opt in' },
  { icon: <ShieldCheck size={22} />, t: 'Delete anytime', d: 'Remove your account and data yourself' },
]

function Newsletter() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle')
  async function submit(e: FormEvent) {
    e.preventDefault()
    setState('busy')
    try { await api.post('/api/public/subscribe', { email }); setState('done'); setEmail('') } catch { setState('error') }
  }
  return (
    <form className="lp-news" onSubmit={submit}>
      <label htmlFor="news-email" className="sr-only">{t("Email")}</label>
      <input id="news-email" type="email" required placeholder={t("Your email")} value={email} onChange={(e) => { setEmail(e.target.value); setState('idle') }} />
      <button className="lp-btn primary" disabled={state === 'busy'}>{state === 'busy' ? t("Saving…") : t("Subscribe")}</button>
      {state === 'done' && <p className="lp-news-msg">{t("Subscribed. We'll send product updates only.")}</p>}
      {state === 'error' && <p className="lp-news-msg err">{t("That didn't work. Check the email and try again.")}</p>}
    </form>
  )
}

export function LandingPage() {
  useReveal()
  const [stats, setStats] = useState<{ doctors: number; hospitals: number } | null>(null)
  useEffect(() => { api.get<{ doctors: number; hospitals: number }>('/api/public/stats').then(setStats).catch(() => {}) }, [])
  const heroRef = useRef<HTMLDivElement>(null)

  // Gentle parallax on the hero mockups (pointer devices only)
  useEffect(() => {
    const el = heroRef.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce), (hover: none)').matches) return
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      el.style.setProperty('--px', `${((e.clientX - r.left) / r.width - 0.5).toFixed(3)}`)
      el.style.setProperty('--py', `${((e.clientY - r.top) / r.height - 0.5).toFixed(3)}`)
    }
    el.addEventListener('pointermove', move)
    return () => el.removeEventListener('pointermove', move)
  }, [])

  return (
    <div className="lp" id="top">
      <Nav />

      {/* HERO */}
      <section className="lp-hero">
        <div className="lp-hero-bg" aria-hidden><span className="blob b1" /><span className="blob b2" /><span className="blob b3" /></div>
        <div className="lp-wrap lp-hero-grid">
          <div className="lp-hero-text">
            <span className="lp-pill load l1"><Sparkles size={15} /> {t("AI-powered healthcare assistant")}</span>
            <h1 className="load l2">{t("Your health, understood. ")}<span className="grad">{t("Care, connected.")}</span></h1>
            <p className="lp-lead load l3">
              {t("Describe how you feel, understand your medical reports and reach the right doctor, in English or Hindi. SAM AI helps you make sense of your health safely, with real doctors in the loop.")}
            </p>
            <div className="lp-hero-cta load l4">
              <Link to="/register" className="lp-btn primary lg">{t("Start your health journey ")}<ArrowRight size={18} /></Link>
              <a href="#how" className="lp-btn outline lg">{t("See how it works")}</a>
            </div>
            <ul className="lp-checks load l5">
              <li><Check size={16} /> {t("Doctors review every case")}</li>
              <li><Check size={16} /> {t("Reports explained simply")}</li>
              <li><Check size={16} /> {t("Private and secure")}</li>
            </ul>
          </div>
          <div className="lp-hero-art load l3" ref={heroRef}>
            <div className="ring-deco" aria-hidden />
            <div className="art-phone"><PhoneMock /></div>
            <div className="art-chat"><ChatMock /></div>
            <div className="float-chip fc1" aria-hidden><span className="fc-ic teal"><BadgeCheck size={16} /></span><span><b>{t("Prescription signed")}</b><small>{t("by a registered doctor")}</small></span></div>
            <div className="float-chip fc2" aria-hidden><span className="fc-ic blue"><CalendarCheck size={16} /></span><span><b>{t("Token #4")}</b><small>{t("You're next")}</small></span></div>
          </div>
        </div>
      </section>

      {/* FEATURES */}
      <section className="lp-section" id="features">
        <div className="lp-wrap">
          <Reveal className="lp-head center">
            <p className="lp-kicker">{t("What SAM AI does")}</p>
            <h2>{t("Everything you need for better health")}</h2>
            <p>{t("One place to ask, understand, consult and book, built around how care actually works in India.")}</p>
          </Reveal>
          <div className="lp-features">
            {FEATURES.map((f, i) => (
              <Reveal as="article" key={f.t} delay={i * 80} className="lp-feature">
                <span className={`lp-fic ${f.tone}`}>{f.icon}</span>
                <h3>{f.t}</h3>
                <p>{f.d}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="lp-section tint" id="how">
        <div className="lp-wrap lp-how">
          <div>
            <Reveal className="lp-head">
              <p className="lp-kicker">{t("How it works")}</p>
              <h2>{t("Get started in four simple steps")}</h2>
              <p>{t("From your first message to the right doctor, usually in minutes.")}</p>
            </Reveal>
            <ol className="lp-steps">
              {STEPS.map((s, i) => (
                <Reveal as="li" key={s.t} delay={i * 120} className="lp-step">
                  <span className="lp-step-num">{i + 1}</span>
                  <span className="lp-step-ic">{s.icon}</span>
                  <h3>{s.t}</h3>
                  <p>{s.d}</p>
                </Reveal>
              ))}
            </ol>
          </div>
          <Reveal className="lp-how-art" delay={150}>
            <p className="lp-script">{t("Better health starts with better information")}</p>
            <svg className="lp-script-arrow" viewBox="0 0 120 60" aria-hidden><path d="M5 10 C40 50, 80 50, 110 30" fill="none" stroke="#1f6fd1" strokeWidth="2.5" strokeLinecap="round" /><path d="M100 24 L111 30 L101 38" fill="none" stroke="#1f6fd1" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <DoctorIllustration />
          </Reveal>
        </div>
      </section>

      {/* FOR DOCTORS */}
      <section className="lp-section" id="doctors">
        <div className="lp-wrap lp-docs">
          <Reveal className="lp-docs-mock">
            <div className="dm-card dm-focus">
              <small>{t("Next patient")}</small>
              <div className="dm-row"><b className="dm-token">#3</b><div><b>{t("Ravi Kumar")}</b><span>{t("54 y, male, 10:30 am")}</span></div></div>
              <p>{t("Fever with chills since 2 days")}</p>
              <span className="dm-btn">{t("Start consultation")}</span>
            </div>
            <div className="dm-card dm-list">
              {[['09:45', 'Sunita Devi', 'Seen'], ['10:15', 'Aman Gupta', 'Video'], ['10:30', 'Ravi Kumar', 'Next']].map(([t, n, s]) => (
                <div key={n} className="dm-li"><span>{t}</span><b>{n}</b><em className={s.toLowerCase()}>{s}</em></div>
              ))}
            </div>
          </Reveal>
          <Reveal className="lp-docs-text" delay={120}>
            <p className="lp-kicker">{t("For doctors and hospitals")}</p>
            <h2>{t("Less typing. More time with patients.")}</h2>
            <ul className="lp-ticks">
              <li><Check size={18} /><span><b>{t("History taken before the visit.")}</b> {t("SAM collects symptoms and reads reports, so you start with a clear summary.")}</span></li>
              <li><Check size={18} /><span><b>{t("Your hours, your schedule.")}</b> {t("Set availability, days off and video slots. Patients book only what you open.")}</span></li>
              <li><Check size={18} /><span><b>{t("Right patient, right department.")}</b> {t("Symptom-based routing sends patients to the specialist they need.")}</span></li>
              <li><Check size={18} /><span><b>{t("Sign once, done.")}</b> {t("Prescriptions pre-filled from the AI draft, edited and signed by you.")}</span></li>
            </ul>
            {stats && stats.doctors > 0 && <p className="lp-stat">{t("Already ")}{stats.doctors} {t("doctors across ")}{stats.hospitals} {t("hospital")}{stats.hospitals === 1 ? '' : 's'} {t("on this SAM AI installation.")}</p>}
          </Reveal>
        </div>
      </section>

      {/* SECURITY */}
      <section className="lp-section tint" id="security">
        <div className="lp-wrap lp-sec">
          <Reveal className="lp-sec-art"><SecurityIllustration /></Reveal>
          <div>
            <Reveal className="lp-head">
              <p className="lp-kicker">{t("Trust and security")}</p>
              <h2>{t("Your health data, protected")}</h2>
              <p>{t("Health information is personal. SAM AI is built so you stay in control of yours.")}</p>
            </Reveal>
            <ul className="lp-sec-list">
              {SECURITY.map((s, i) => (
                <Reveal as="li" key={s.t} delay={i * 80}>
                  <span className="lp-sec-ic">{s.icon}</span>
                  <b>{s.t}</b>
                  <span>{s.d}</span>
                </Reveal>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <SamaiExplainer variant="public" />

      {/* CTA */}
      <section className="lp-cta-wrap">
        <Reveal className="lp-wrap lp-cta">
          <div>
            <h2>{t("Feeling unwell? Start with a conversation.")}</h2>
            <p>{t("It takes less than a minute to create an account.")}</p>
          </div>
          <div className="lp-cta-btns">
            <Link to="/register" className="lp-btn white lg">{t("Create free account ")}<ArrowRight size={18} /></Link>
            <Link to="/login" className="lp-btn on-dark lg">{t("Log in")}</Link>
          </div>
        </Reveal>
      </section>

      {/* FOOTER */}
      <footer className="lp-footer">
        <div className="lp-wrap lp-foot-grid">
          <div>
            <BrandMark light />
            <p className="lp-foot-tag">{t("Smarter health information. A healthier you.")}</p>
          </div>
          <div>
            <h4>{t("Explore")}</h4>
            <a href="#features">{t("Features")}</a><a href="#how">{t("How it works")}</a><a href="#doctors">{t("For doctors")}</a><a href="#security">{t("Security")}</a>
          </div>
          <div>
            <h4>{t("Account")}</h4>
            <Link to="/register">{t("Create account")}</Link><Link to="/login">{t("Log in")}</Link><Link to="/privacy">{t("Privacy and consent")}</Link>
          </div>
          <div>
            <h4>{t("Stay updated")}</h4>
            <p className="lp-foot-small">{t("Product news only. No spam.")}</p>
            <Newsletter />
          </div>
        </div>
        <div className="lp-wrap lp-foot-bottom">
          <span>© {new Date().getFullYear()} {t("SAM AI. Project demo.")}</span>
          <span>{t("Not a substitute for professional medical advice. In an emergency call 112 or 108.")}</span>
        </div>
      </footer>
    </div>
  )
}

export function PrivacyPage() {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => { api.get<{ text: string }>('/api/auth/consent').then((c) => setText(c.text)).catch(() => setText('')) }, [])
  return (
    <div className="lp lp-plain">
      <Nav />
      <div className="lp-wrap lp-privacy">
        <h1>{t("Privacy and consent")}</h1>
        <p className="lp-lead">{t("This is the consent every patient accepts before using SAM AI.")}</p>
        <pre className="lp-consent">{text ?? t("Loading…")}</pre>
        <Link to="/register" className="lp-btn primary">{t("Create an account")}</Link>
      </div>
    </div>
  )
}

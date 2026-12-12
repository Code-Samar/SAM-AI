/* "How SAM AI works" documentation-style sections, shared by the patient home and the landing page. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { t } from './i18n'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, ArrowRight, BadgeCheck, CalendarCheck, CalendarX2, CheckCircle2, ChevronDown, ClipboardList, Clock3,
  FileQuestion, FileText, HeartHandshake, Hospital, Lock, MessageCircleHeart, PhoneMissed, ShieldCheck, Siren,
  Stethoscope, TrendingUp, UserCheck, Users, Video,
} from 'lucide-react'
import './explainer.css'

const iv = (i: number) => ({ '--i': i }) as CSSProperties

/** Scroll reveal for everything inside the explainer. */
function useSectionReveal(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const els = root.querySelectorAll<HTMLElement>('.sx-reveal')
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach((e) => e.classList.add('in'))
      return
    }
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) }
    }), { threshold: 0.12 })
    els.forEach((e) => io.observe(e))
    return () => io.disconnect()
  }, [ref])
}

function R({ children, d = 0, className = '' }: { children: ReactNode; d?: number; className?: string }) {
  return <div className={`sx-reveal ${className}`} style={{ transitionDelay: `${d}ms` }}>{children}</div>
}

function Pill({ children }: { children: ReactNode }) {
  return <span className="sx-pill">{children}</span>
}

function Orb({ label, sub }: { label: string; sub: string }) {
  return (
    <div className="sx-orb-wrap">
      <span className="sx-orb-kicker">{t("SAM AI")}</span>
      <div className="sx-orb"><span className="sx-orb-ring" /><span className="sx-orb-ring r2" /><img src="/icon.png" alt="" /></div>
      <b>{label}</b>
      <small>{sub}</small>
    </div>
  )
}

/* 1. The everyday problem */
function ProblemSolution() {
  const left = [
    { icon: <Clock3 size={18} />, t: 'Hours in an OPD queue', s: 'Not sure which doctor to see', time: '9:10 am' },
    { icon: <FileQuestion size={18} />, t: 'A report you can\'t read', s: 'WBC 12,800. Is that bad?', time: '11:30 am' },
    { icon: <PhoneMissed size={18} />, t: 'Clinic phone not answered', s: 'No slot information', time: '2:05 pm' },
    { icon: <CalendarX2 size={18} />, t: 'Follow-up forgotten', s: 'Medicines stopped early', time: '7:40 pm' },
  ]
  const right = [
    { icon: <MessageCircleHeart size={18} />, t: 'Symptoms understood', s: 'Red-flag signs checked first' },
    { icon: <FileText size={18} />, t: 'Report explained', s: 'Each value vs. your report\'s range' },
    { icon: <CalendarCheck size={18} />, t: 'Right doctor booked', s: 'General Medicine, 10:30 am, token #3' },
    { icon: <BadgeCheck size={18} />, t: 'Prescription signed', s: 'With advice and a follow-up date' },
  ]
  return (
    <section className="sx-section">
      <R className="sx-head center">
        <Pill>{t("The everyday problem")}</Pill>
        <h2>{t("Feeling unwell is confusing.")}<br /><span>{t("Getting care shouldn't be.")}</span></h2>
        <p>{t("Most of the stress isn't the illness. It's not knowing what to do next.")}</p>
      </R>
      <R className="sx-compare" d={100}>
        <div className="sx-side bad">
          <small className="sx-side-kicker">{t("Without SAM AI")}</small>
          <h3>{t("Guesswork and waiting.")}</h3>
          <ul>
            {left.map((x, i) => (
              <li key={x.t} style={iv(i)}><span className="sx-ic bad">{x.icon}</span><span className="sx-li-text"><b>{x.t}</b><small>{x.s}</small></span><time>{x.time}</time></li>
            ))}
          </ul>
          <p className="sx-foot"><Users size={15} /> {t("You carry the whole burden")}</p>
        </div>
        <div className="sx-hub">
          <span className="sx-line l" aria-hidden><i /></span>
          <Orb label={t("Guides you")} sub={t("Day or night, in English or Hindi")} />
          <span className="sx-line r" aria-hidden><i /></span>
        </div>
        <div className="sx-side good">
          <small className="sx-side-kicker">{t("With SAM AI")}</small>
          <h3>{t("A clear next step, every time.")}</h3>
          <ul>
            {right.map((x, i) => (
              <li key={x.t} style={iv(i)}><span className="sx-ic good">{x.icon}</span><span className="sx-li-text"><b>{x.t}</b><small>{x.s}</small></span><CheckCircle2 size={20} className="sx-ok" /></li>
            ))}
          </ul>
          <p className="sx-foot"><HeartHandshake size={15} /> {t("A doctor stays in the loop")}</p>
        </div>
        <div className="sx-benefits">
          <span style={iv(0)}><Clock3 size={16} /> {t("Less time waiting")}</span>
          <span style={iv(1)}><Stethoscope size={16} /> {t("The right specialist first")}</span>
          <span style={iv(2)}><TrendingUp size={16} /> {t("Reports you understand")}</span>
          <span style={iv(3)}><ShieldCheck size={16} /> {t("Safer decisions")}</span>
        </div>
      </R>
    </section>
  )
}

/* 2. What SAM AI does: product cards with tiny previews */
type CardAction = { to?: string; onClick?: () => void; label: string }

function ProductCards({ consult, booking }: { consult: CardAction; booking: CardAction }) {
  const cards: { color: string; icon: ReactNode; t: string; d: string; preview: ReactNode; action: CardAction }[] = [
    {
      color: 'green', icon: <MessageCircleHeart size={22} />, t: 'AI symptom check', d: 'A guided chat that asks what a doctor would ask.',
      preview: <><div className="pv-bubble me">{t("I have fever since yesterday")}</div><div className="pv-bubble">{t("How high is it? Any cough?")}</div></>,
      action: consult,
    },
    {
      color: 'violet', icon: <FileText size={22} />, t: 'Report explainer', d: 'Upload a lab report and see what each value means.',
      preview: <><div className="pv-row"><span>{t("Haemoglobin")}</span><em className="low">{t("Low")}</em></div><div className="pv-row"><span>{t("Platelets")}</span><em className="ok">{t("In range")}</em></div></>,
      action: consult,
    },
    {
      color: 'blue', icon: <Video size={22} />, t: 'Doctor consults', d: 'Send your case to a doctor or talk by video.',
      preview: <><div className="pv-row"><span>{t("Case sent")}</span><CheckCircle2 size={15} /></div><div className="pv-row"><span>{t("Doctor joined call")}</span><CheckCircle2 size={15} /></div></>,
      action: consult,
    },
    {
      color: 'amber', icon: <Hospital size={22} />, t: 'Hospital booking', d: 'The right department, a free slot and a live token.',
      preview: <><div className="pv-row"><span>{t("Booked")}</span></div><div className="pv-row"><span>{t("Token #4, you're next")}</span></div><div className="pv-row"><span>{t("Visit summary sent")}</span></div></>,
      action: booking,
    },
    {
      color: 'rose', icon: <ClipboardList size={22} />, t: 'Prescriptions & records', d: 'Signed prescriptions and visit notes in one place.',
      preview: <><div className="pv-row"><span>{t("Paracetamol 650 mg")}</span></div><div className="pv-row"><span>{t("Follow up in 5 days")}</span></div></>,
      action: booking,
    },
  ]
  return (
    <section className="sx-section">
      <R className="sx-head center">
        <Pill>{t("What SAM AI does")}</Pill>
        <h2>{t("One assistant for ")}<span>{t("symptoms, reports, doctors and hospital visits.")}</span></h2>
      </R>
      <div className="sx-cards">
        {cards.map((c, i) => (
          <R key={c.t} d={i * 90} className="sx-card">
            <div className="sx-card-top"><span className={`sx-tile ${c.color}`}>{c.icon}</span></div>
            <h3>{c.t}</h3>
            <p>{c.d}</p>
            <div className="sx-preview">{c.preview}</div>
            {c.action.to
              ? <Link to={c.action.to} className="sx-explore">{t(c.action.label)} <ArrowRight size={15} /></Link>
              : <button type="button" className="sx-explore" onClick={c.action.onClick}>{t(c.action.label)} <ArrowRight size={15} /></button>}
          </R>
        ))}
      </div>
    </section>
  )
}

/* 3. How it works: a real sequence, so numbered */
function HowSteps() {
  const steps = [
    { icon: <MessageCircleHeart size={20} />, t: 'Tell us how you feel', d: 'Type or speak in English or Hindi. Add a report if you have one.' },
    { icon: <Siren size={20} />, t: 'Safety check first', d: 'Emergency signs are checked on every message before the AI replies.' },
    { icon: <Stethoscope size={20} />, t: 'Get guidance or a doctor', d: 'An AI assessment, a doctor review, or a video call. You choose.' },
    { icon: <CalendarCheck size={20} />, t: 'Visit and follow up', d: 'Book the right department, follow your token, keep your prescription.' },
  ]
  return (
    <section className="sx-section">
      <R className="sx-head center">
        <Pill>{t("How it works")}</Pill>
        <h2>{t("From \"I feel unwell\" to ")}<span>{t("the right care.")}</span></h2>
      </R>
      <ol className="sx-steps">
        {steps.map((s, i) => (
          <R key={s.t} d={i * 120} className="sx-step">
            <span className="sx-step-n">{i + 1}</span>
            <span className="sx-step-ic">{s.icon}</span>
            <h3>{s.t}</h3>
            <p>{s.d}</p>
          </R>
        ))}
      </ol>
    </section>
  )
}

/* 4. Responsible AI flow */
function ResponsibleAI() {
  const inputs = [
    { icon: <MessageCircleHeart size={17} />, t: 'Your symptoms' },
    { icon: <FileText size={17} />, t: 'Lab reports' },
    { icon: <Video size={17} />, t: 'Video consult' },
    { icon: <CalendarCheck size={17} />, t: 'Appointments' },
  ]
  const outputs = ['Emergency signs checked', 'Report values explained', 'Doctor reviews your case', 'Prescription signed by a doctor']
  const principles = [
    { icon: <UserCheck size={24} />, t: 'Doctor in the loop', d: 'Registered doctors review cases and sign every valid prescription.' },
    { icon: <AlertTriangle size={24} />, t: 'Emergency first', d: 'Chest pain, breathing trouble or stroke signs stop the chat and show 112 / 108.' },
    { icon: <Lock size={24} />, t: 'Your data, your control', d: 'Consent before use, every staff access logged, delete your account anytime.' },
    { icon: <ShieldCheck size={24} />, t: 'Checks the AI can\'t skip', d: 'Allergy and medicine safety rules run in code after every AI answer.' },
  ]
  return (
    <section className="sx-section">
      <R className="sx-resp">
        <div className="sx-resp-text">
          <Pill><ShieldCheck size={14} /> {t("Responsible AI")}</Pill>
          <h2>{t("AI when it helps.")}<br /><span>{t("Doctors when it matters.")}</span></h2>
          <p>{t("SAM AI does the asking, sorting and explaining, so doctors spend their time where judgement counts.")}</p>
        </div>
        <div className="sx-flow">
          <ul className="sx-flow-col">{inputs.map((x, i) => <li key={x.t} style={iv(i)}><span className="sx-flow-ic">{x.icon}</span>{x.t}</li>)}</ul>
          <div className="sx-flow-core"><span className="sx-orb-kicker">{t("SAM AI")}</span><div className="sx-orb small"><span className="sx-orb-ring" /><img src="/icon.png" alt="" /></div><small>{t("Understands. Checks. Guides.")}</small></div>
          <ul className="sx-flow-col out">{outputs.map((x, i) => <li key={x} style={iv(i)}><CheckCircle2 size={18} className="sx-ok" />{x}</li>)}</ul>
        </div>
      </R>
      <div className="sx-principles">
        {principles.map((p, i) => (
          <R key={p.t} d={i * 90} className="sx-principle">
            <span className="sx-pr-ic">{p.icon}</span>
            <h3>{p.t}</h3>
            <p>{p.d}</p>
          </R>
        ))}
      </div>
    </section>
  )
}

/* 5. FAQ */
const FAQ = [
  ['Is SAM AI a doctor?', 'No. SAM AI helps you describe symptoms, understand reports and reach the right doctor. Medical decisions and valid prescriptions come from registered doctors. In this project demo, AI-generated prescriptions are clearly marked "not valid".'],
  ['What happens in an emergency?', 'If you mention signs like chest pain, trouble breathing, stroke signs, heavy bleeding or thoughts of self-harm, SAM AI stops the chat, asks you to call 112 or 108, and flags your case to doctors as urgent.'],
  ['How are my lab values checked?', 'SAM AI reads your report and compares each value with the reference range printed on your own report. The comparison is done by code, not guessed by the AI. Unclear values are left for the doctor.'],
  ['Can I choose my doctor?', 'Yes. SAM AI suggests a department based on your symptoms, then shows the doctors in it with their qualifications, experience, languages, fees and free slots. You pick.'],
  ['Who can see my health information?', 'You, the doctor reviewing your case, and authorised staff. Every staff access is logged. Your cases are used for research only if you tick the separate research box, with your name and contact details removed.'],
  ['Can I delete my data?', 'Yes. Go to Account and choose Delete account. Your consultations, reports and appointments are removed.'],
]

function Faq() {
  const [open, setOpen] = useState<number | null>(0)
  return (
    <section className="sx-section">
      <div className="sx-faq-grid">
        <R className="sx-head">
          <Pill>{t("Questions")}</Pill>
          <h2>{t("Good to know ")}<span>{t("before you start.")}</span></h2>
          <p>{t("Straight answers about safety, privacy and how SAM AI works with doctors.")}</p>
        </R>
        <R d={100} className="sx-faq">
          {FAQ.map(([q, a], i) => (
            <div key={q} className={`sx-faq-item ${open === i ? 'open' : ''}`}>
              <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                          <span>{q}</span><ChevronDown size={18} />
              </button>
              <div className="sx-faq-a" hidden={open !== i}><p>{a}</p></div>
            </div>
          ))}
        </R>
      </div>
    </section>
  )
}

/** All sections. `variant="app"` for logged-in patients, `"public"` for the landing page. */
export function SamaiExplainer({ variant, onStartConsult }: { variant: 'app' | 'public'; onStartConsult?: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useSectionReveal(ref)
  const consult: CardAction = variant === 'app' && onStartConsult ? { onClick: onStartConsult, label: 'Try it now' } : { to: '/register', label: 'Get started' }
  const booking: CardAction = variant === 'app' ? { to: '/hospital', label: 'Open' } : { to: '/register', label: 'Get started' }
  return (
    <div className={`sx ${variant}`} ref={ref}>
      <ProblemSolution />
      <ProductCards consult={consult} booking={booking} />
      {variant === 'app' && <HowSteps />}
      <ResponsibleAI />
      <Faq />
    </div>
  )
}

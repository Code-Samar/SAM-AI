import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { useNavigate, useParams } from 'react-router-dom'
import { BellRing } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { ReminderSetup } from './RecordsPages'
import { ErrorBox, RxTable, fmtDate, Skeleton } from '../components'
import type { RxItem } from '../types'

interface RxFull {
  id: number
  case_id: number
  author: 'ai' | 'doctor'
  created_at: string
  diagnosis: string
  items: RxItem[]
  advice: string
  warnings: string[]
  model_version: string | null
  patient: { name: string; age: number | null; sex: string | null; allergies: string | null }
  doctor: { name: string; registration_number: string | null; specialization: string | null } | null
  valid: boolean
  notice: string | null
  emergency_numbers: string
}

export function PrescriptionPage() {
  const { id } = useParams()
  const [rx, setRx] = useState<RxFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [remind, setRemind] = useState(false)
  const { user } = useAuth()
  const nav = useNavigate()
  useEffect(() => {
    api.get<RxFull>(`/api/prescriptions/${id}`).then(setRx).catch((e) => setError(e.message))
  }, [id])

  if (!rx) return <div className="narrow"><ErrorBox error={error} />{!error && <Skeleton page />}</div>

  return (
    <div className="rx-page-wrap">
      <div className="no-print row-between narrow">
        <button className="link" onClick={() => window.history.back()}>{t("← Back")}</button>
        <span className="row gap">
          {rx.valid && user?.role === 'patient' && rx.items.length > 0 && (
            <button className="btn secondary" onClick={() => setRemind(true)}><BellRing size={16} /> {t("Set medicine reminders")}</button>
          )}
          <button className="btn primary" onClick={() => window.print()}>{t("🖨 Print / Save as PDF")}</button>
        </span>
      </div>
      {remind && <ReminderSetup rxId={rx.id} onClose={() => setRemind(false)} onDone={() => nav('/patient/medicines')} />}
      <article className={`rx-page ${rx.valid ? '' : 'invalid'}`}>
        {!rx.valid && <div className="watermark">{t("NOT VALID · DEMO")}</div>}
        <header className="rx-head">
          <div className="brand"><img src="/icon.png" alt="" /><span>{t("SAM ")}<b>{t("AI")}</b></span></div>
          <div className="right small">
            <div>{t("Prescription ")}{rx.id}{t(", case ")}{rx.case_id}</div>
            <div>{fmtDate(rx.created_at)}</div>
          </div>
        </header>

        {rx.notice && <div className="alert error"><b>{rx.notice}</b></div>}

        <section className="rx-grid">
          <div><span className="muted small">{t("Patient")}</span><div><b>{rx.patient.name}</b></div><div className="small">{[rx.patient.age && `${rx.patient.age} y`, rx.patient.sex].filter(Boolean).join(', ')}</div></div>
          <div><span className="muted small">{t("Allergies")}</span><div>{rx.patient.allergies || t("None recorded")}</div></div>
          <div><span className="muted small">{t("Prescribed by")}</span>
            {rx.doctor ? <div><b>{rx.doctor.name}</b><div className="small">{rx.doctor.specialization}</div><div className="small">{t("Reg. no. ")}{rx.doctor.registration_number}</div></div>
              : <div><b>{t("SAM AI")}</b><div className="small">{rx.model_version}</div></div>}
          </div>
        </section>

        <h3>{t("Diagnosis")}</h3>
        <p>{rx.diagnosis || '—'}</p>

        <h3 className="rx-symbol">℞</h3>
        {rx.items.length ? <RxTable items={rx.items} /> : <p className="muted">{t("No medicines.")}</p>}

        {rx.advice && (<><h3>{t("Advice")}</h3><p className="pre">{rx.advice}</p></>)}
        {rx.warnings.length > 0 && (<><h4>{t("Safety checks applied")}</h4><ul className="small">{rx.warnings.map((w) => <li key={w}>{w}</li>)}</ul></>)}

        <footer className="rx-foot">
          {rx.doctor ? <div className="sign">{t("Digitally signed by ")}{rx.doctor.name}</div> : <div className="sign">{t("No doctor signature")}</div>}
          <div className="small muted">{t("In an emergency call ")}{rx.emergency_numbers}.</div>
        </footer>
      </article>
    </div>
  )
}

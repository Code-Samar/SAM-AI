import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { ErrorBox } from '../components'

interface Metrics {
  ai_mode: {
    ai_assessments: number
    ai_prescriptions_issued: number
    ai_referred_to_doctor: number
    medicines_removed_by_safety_checks: number
    patients_who_still_wanted_a_doctor: number
  }
  cases_total: number
  cases_open: number
  emergency_locks: number
  reviewed: number
  doctor_decisions: Record<string, number>
  doctor_agreement_rate: number | null
  triage: {
    exact: number
    over_triage: number
    under_triage: number
    under_triage_rate: number | null
    ai_alone_under_triage: number
    under_triaged_cases: { case_id: number; system: string; doctor: string }[]
  }
  median_review_minutes: number | null
}

const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`)

export function AdminPage() {
  const [m, setM] = useState<Metrics | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok] = useState<string | null>(null)

  const load = () => {
    api.get<Metrics>('/api/admin/metrics').then(setM).catch((e) => setError(e.message))
  }
  useEffect(() => {
    load()
  }, [])

  async function exportData() {
    const text = await api.get<string>('/api/admin/export/training.jsonl')
    const url = URL.createObjectURL(new Blob([text], { type: 'application/x-ndjson' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `samai-reviewed-cases-${new Date().toISOString().slice(0, 10)}.jsonl`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="container">
      <div className="page-head"><div><h1>Safety and AI</h1><p className="muted">How often doctors agree with the AI, missed urgency, and research data export.</p></div></div>
      <ErrorBox error={error} />
      {ok && <div className="alert ok">{ok}</div>}

      <h2>Safety & accuracy</h2>
      {m && (
        <>
          <div className="stats">
            <div className="stat card"><span>Cases</span><b>{m.cases_total}</b><small>{m.cases_open} open</small></div>
            <div className="stat card"><span>Reviewed</span><b>{m.reviewed}</b><small>median {m.median_review_minutes?.toFixed(0) ?? '—'} min to reply</small></div>
            <div className="stat card"><span>Doctor agreed with AI</span><b>{pct(m.doctor_agreement_rate)}</b><small>{m.doctor_decisions.edit ?? 0} edited, {m.doctor_decisions.reject ?? 0} rejected</small></div>
            <div className={`stat card ${m.triage.under_triage ? 'bad' : ''}`}><span>Under-triage</span><b>{pct(m.triage.under_triage_rate)}</b><small>{m.triage.under_triage} cases less urgent than doctor said</small></div>
            <div className="stat card"><span>Emergency locks</span><b>{m.emergency_locks}</b><small>{m.triage.over_triage} over-triaged</small></div>
          </div>
          <h3>AI-direct mode (project)</h3>
          <div className="stats">
            <div className="stat card"><span>AI assessments</span><b>{m.ai_mode.ai_assessments}</b></div>
            <div className="stat card"><span>AI prescriptions</span><b>{m.ai_mode.ai_prescriptions_issued}</b></div>
            <div className="stat card"><span>AI referred to doctor</span><b>{m.ai_mode.ai_referred_to_doctor}</b></div>
            <div className="stat card"><span>Medicines removed by safety checks</span><b>{m.ai_mode.medicines_removed_by_safety_checks}</b></div>
            <div className="stat card"><span>Still wanted a doctor</span><b>{m.ai_mode.patients_who_still_wanted_a_doctor}</b></div>
          </div>
          {m.triage.under_triaged_cases.length > 0 && (
            <div className="card">
              <h3>Under-triaged cases: medical director must review each one</h3>
              <ul>
                {m.triage.under_triaged_cases.map((u) => (
                  <li key={u.case_id}><Link to={`/doctor/cases/${u.case_id}`}>Case #{u.case_id}</Link>: system said <b>{u.system}</b>, doctor said <b>{u.doctor}</b></li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      <div className="top">
        <div className="card">
          <h3>Training data</h3>
          <p className="small muted">Doctor-reviewed cases from patients who gave research consent. Name, phone and email are removed. Check before any use.</p>
          <button className="btn outline" onClick={exportData}>⬇ Export reviewed cases (JSONL)</button>
        </div>

      </div>
    </div>
  )
}

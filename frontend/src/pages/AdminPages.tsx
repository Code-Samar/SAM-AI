import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { UserPlus,
  Activity, AlertTriangle, Building2, CalendarDays, Copy, FileText, Hospital as HospitalIcon, KeyRound, MapPin, Pencil,
  Phone, Plus, Search, ShieldCheck, Stethoscope, UserCheck, UserX, Users, X,
} from 'lucide-react'
import { api } from '../api'
import { InviteDialog, ShareLink } from './HospitalAdmin'
import { Avatar, ErrorBox, IconChip, fmtDate, CountUp, Skeleton } from '../components'
import { BarChart, HBars } from '../charts'

/* ---------------- shared ---------------- */

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', esc)
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus()
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <div className="drawer-wrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="drawer-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  )
}

function Tile({ icon, tone, value, label, to }: { icon: ReactNode; tone: 'blue' | 'teal' | 'violet' | 'amber' | 'red'; value: ReactNode; label: string; to?: string }) {
  const body = <><IconChip tone={tone}>{icon}</IconChip><div><b>{typeof value === 'number' ? <CountUp value={value} /> : value}</b><span>{label}</span></div></>
  return to ? <Link to={to} className="stat-tile link">{body}</Link> : <div className="stat-tile">{body}</div>
}

const ACTION_LABEL: Record<string, string> = {
  register: 'Patient signed up', login: 'Logged in', create_case: 'Started a consultation', submit_case: 'Sent case to doctor',
  emergency_lock: 'Emergency flagged', ai_assessment: 'AI assessment', review_case: 'Doctor replied to case',
  book_appointment: 'Booked appointment', cancel_appointment: 'Cancelled appointment', start_visit: 'Started OPD visit',
  complete_visit: 'Completed OPD visit', start_video: 'Started video call', create_hospital: 'Added hospital',
  update_hospital: 'Edited hospital', add_department: 'Added department', remove_department: 'Removed department',
  create_doctor: 'Added doctor', create_staff: 'Added staff', update_user: 'Edited user', reset_password: 'Reset a password',
  set_availability: 'Changed hours', view_case: 'Viewed a case', view_prescription: 'Viewed a prescription',
  export_training: 'Exported research data', upload_report: 'Uploaded report', update_doctor_profile: 'Updated doctor profile',
}
const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
const timeAgo = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.round(m / 60)} h ago`
  return fmtDate(iso)
}

/* ---------------- Overview ---------------- */

interface Overview {
  counts: Record<'patients' | 'doctors' | 'reception' | 'hospitals' | 'appointments_today' | 'appointments_week' | 'open_cases' | 'open_emergencies' | 'prescriptions' | 'doctors_without_hours', number>
  series: { date: string; consultations: number; appointments: number }[]
  by_department: { name: string; count: number }[]
  recent_activity: { id: number; action: string; user: string | null; detail: string | null; at: string }[]
}

export function AdminOverview() {
  const [o, setO] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api.get<Overview>('/api/admin/overview').then(setO).catch((e) => setError(e.message)) }, [])
  if (!o) return <div className="container"><ErrorBox error={error} />{!error && <Skeleton page />}</div>
  const c = o.counts
  const series = o.series.map((s) => {
    const d = new Date(s.date + 'T00:00:00')
    return { ...s, label: String(d.getDate()), full: d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) }
  })
  return (
    <div className="container">
      <section className="dash-hero">
        <div className="dh-text">
          <p className="dh-date">Admin</p>
          <h1>SAM AI overview</h1>
          <p>Everything happening across your hospitals, doctors and patients.</p>
          <div className="row gap wrap dh-actions">
            <Link to="/admin/hospitals" className="btn primary"><Plus size={17} /> Add hospital</Link>
            <Link to="/admin/doctors" className="btn secondary"><Stethoscope size={17} /> Manage doctors</Link>
          </div>
        </div>
      </section>

      {c.open_emergencies > 0 && (
        <div className="callout danger"><IconChip tone="red"><AlertTriangle size={20} /></IconChip>
          <div><b>{c.open_emergencies} emergency case{c.open_emergencies > 1 ? 's' : ''} waiting</b><p>Make sure a doctor has picked them up.</p></div>
          <Link to="/doctor" className="btn primary">Open review queue</Link></div>
      )}
      {c.doctors_without_hours > 0 && (
        <div className="callout"><IconChip tone="amber"><CalendarDays size={20} /></IconChip>
          <div><b>{c.doctors_without_hours} doctor{c.doctors_without_hours > 1 ? 's have' : ' has'} no working hours</b><p>Patients can't book them until they set availability.</p></div>
          <Link to="/admin/doctors" className="btn secondary">See doctors</Link></div>
      )}

      <div className="stat-tiles six">
        <Tile icon={<Users size={20} />} tone="blue" value={c.patients} label="Patients" to="/admin/patients" />
        <Tile icon={<Stethoscope size={20} />} tone="teal" value={c.doctors} label="Active doctors" to="/admin/doctors" />
        <Tile icon={<Building2 size={20} />} tone="violet" value={c.hospitals} label="Hospitals" to="/admin/hospitals" />
        <Tile icon={<CalendarDays size={20} />} tone="amber" value={c.appointments_today} label={`Appointments today, ${c.appointments_week} next 7 days`} to="/reception" />
        <Tile icon={<Activity size={20} />} tone="red" value={c.open_cases} label="Online cases open" to="/doctor" />
        <Tile icon={<FileText size={20} />} tone="blue" value={c.prescriptions} label="Prescriptions issued" />
      </div>

      <div className="admin-charts">
        <section className="panel">
          <div className="panel-head"><h2>Consultations</h2><span className="small muted">Last 14 days</span></div>
          <BarChart data={series.map((s) => ({ label: s.label, full: s.full, value: s.consultations }))} color="#0e9f86" label="Consultations started per day, last 14 days" />
        </section>
        <section className="panel">
          <div className="panel-head"><h2>Hospital appointments</h2><span className="small muted">Last 14 days</span></div>
          <BarChart data={series.map((s) => ({ label: s.label, full: s.full, value: s.appointments }))} color="#1764e8" label="Hospital appointments per day, last 14 days" />
        </section>
      </div>

      <div className="admin-two">
        <section className="panel">
          <div className="panel-head"><h2>Busiest departments</h2><span className="small muted">All appointments</span></div>
          {o.by_department.length ? <HBars data={o.by_department} /> : <p className="muted small">No appointments yet.</p>}
        </section>
        <section className="panel flush">
          <div className="panel-title row-between"><span>Recent activity</span><Link to="/admin/audit" className="small">Full audit log</Link></div>
          <ul className="activity">
            {o.recent_activity.map((r) => (
              <li key={r.id}><span className="act-dot" /><div><b>{actionLabel(r.action)}</b><span className="small muted">{r.user ?? 'System'}, {timeAgo(r.at)}</span></div></li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}

/* ---------------- Hospitals ---------------- */

interface AdminHospital {
  id: number; name: string; city: string; address: string; emergency_phone: string
  departments: { id: number; code: string; name: string; doctors: number }[]
  doctors: number; reception: number; appointments_today: number
  admins: { id: number; name: string; email: string; is_active: boolean }[]; pending_invites: number
}
interface DeptType { code: string; name: string }

export function AdminHospitals() {
  const [list, setList] = useState<AdminHospital[] | null>(null)
  const [types, setTypes] = useState<DeptType[]>([])
  const [drawer, setDrawer] = useState<'new' | AdminHospital | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [inviteFor, setInviteFor] = useState<AdminHospital | null>(null)
  const [share, setShare] = useState<{ title: string; link: string; emailed: boolean; to: string } | null>(null)
  const load = useCallback(() => api.get<AdminHospital[]>('/api/admin/hospitals').then(setList).catch((e) => setError(e.message)), [])
  useEffect(() => { load(); api.get<DeptType[]>('/api/admin/department-types').then(setTypes) }, [load])

  async function removeDept(h: AdminHospital, d: AdminHospital['departments'][0]) {
    if (!window.confirm(`Remove ${d.name} from ${h.name}?`)) return
    setError(null)
    try { await api.del(`/api/admin/departments/${d.id}`); load() } catch (e) { setError((e as Error).message) }
  }

  return (
    <div className="container">
      <div className="page-head">
        <div><h1>Hospitals</h1><p className="muted">Add hospitals, choose their departments, and see who works where.</p></div>
        <button className="btn primary" onClick={() => setDrawer('new')}><Plus size={17} /> Add hospital</button>
      </div>
      <ErrorBox error={error} />
      {ok && <div className="alert ok">{ok}</div>}
      {list === null ? <Skeleton /> : list.length === 0 ? (
        <div className="panel empty"><HospitalIcon size={22} /><p>No hospitals yet.</p><button className="btn primary small" onClick={() => setDrawer('new')}>Add your first hospital</button></div>
      ) : (
        <div className="hosp-grid">
          {list.map((h) => (
            <article key={h.id} className="hosp-card">
              <div className="hc-top">
                <IconChip tone="blue"><HospitalIcon size={22} /></IconChip>
                <div className="hc-id">
                  <h3>{h.name}</h3>
                  <p className="small muted"><MapPin size={13} /> {[h.address, h.city].filter(Boolean).join(', ') || 'No address'}</p>
                </div>
                <button className="icon-btn" aria-label={`Edit ${h.name}`} onClick={() => setDrawer(h)}><Pencil size={17} /></button>
              </div>
              <ul className="hc-stats">
                <li><b>{h.doctors}</b><span>doctors</span></li>
                <li><b>{h.departments.length}</b><span>departments</span></li>
                <li><b>{h.reception}</b><span>reception</span></li>
                <li><b>{h.appointments_today}</b><span>visits today</span></li>
              </ul>
              {h.emergency_phone && <p className="small"><Phone size={13} /> Emergency: <b>{h.emergency_phone}</b></p>}
              <div className="dept-chips">
                {h.departments.map((d) => (
                  <span key={d.id} className="dept-chip">
                    {d.name} <em>{d.doctors}</em>
                    <button aria-label={`Remove ${d.name}`} title="Remove department" onClick={() => removeDept(h, d)}><X size={12} /></button>
                  </span>
                ))}
              </div>
              <div className={`hc-admin ${h.admins.length ? '' : 'missing'}`}>
                <KeyRound size={16} />
                {h.admins.length ? (
                  <span><b>Hospital admin:</b> {h.admins.map((a) => a.name).join(', ')}</span>
                ) : (
                  <span><b>No hospital admin yet.</b> {h.pending_invites ? `${h.pending_invites} invite pending.` : 'Invite one so the hospital can run itself.'}</span>
                )}
                <button className="btn small primary" onClick={() => setInviteFor(h)}><UserPlus size={14} /> Invite admin</button>
              </div>
              <div className="row gap wrap">
                <Link to={`/admin/team?hospital=${h.id}`} className="btn secondary small"><Users size={14} /> Team &amp; invites</Link>
                <Link to={`/admin/doctors?hospital=${h.id}`} className="btn ghost small">Doctors</Link>
                <Link to="/reception" className="btn ghost small">Appointments</Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {inviteFor && (
        <InviteDialog hospital={inviteFor} fixedRole="hospital_admin" onClose={() => setInviteFor(null)}
          onDone={(r) => { setInviteFor(null); setShare(r); load() }} />
      )}
      {share && <ShareLink {...share} onClose={() => setShare(null)} />}
      {drawer && (
        <HospitalDrawer
          hospital={drawer === 'new' ? null : drawer}
          types={types}
          onClose={() => setDrawer(null)}
          onSaved={(msg) => { setDrawer(null); setOk(msg); load() }}
        />
      )}
    </div>
  )
}

function HospitalDrawer({ hospital, types, onClose, onSaved }: { hospital: AdminHospital | null; types: DeptType[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState({ name: hospital?.name ?? '', city: hospital?.city ?? '', address: hospital?.address ?? '', emergency_phone: hospital?.emergency_phone ?? '' })
  const existing = new Set(hospital?.departments.map((d) => d.code) ?? [])
  const [codes, setCodes] = useState<string[]>(hospital ? [] : types.map((t) => t.code))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      if (hospital) {
        await api.patch(`/api/admin/hospitals/${hospital.id}`, f)
        for (const code of codes) await api.post(`/api/admin/hospitals/${hospital.id}/departments`, { code })
        onSaved(`Saved ${f.name}.`)
      } else {
        await api.post('/api/admin/hospitals', { ...f, department_codes: codes })
        onSaved(`Added ${f.name} with ${codes.length} departments.`)
      }
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  const available = types.filter((t) => !existing.has(t.code))
  return (
    <Drawer title={hospital ? `Edit ${hospital.name}` : 'Add a hospital'} onClose={onClose}>
      <form onSubmit={save}>
        <ErrorBox error={error} />
        <label>Hospital name<input required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. City Care Hospital" /></label>
        <div className="grid2">
          <label>City<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
          <label>Emergency phone<input value={f.emergency_phone} onChange={(e) => setF({ ...f, emergency_phone: e.target.value })} placeholder="108" /></label>
        </div>
        <label>Address<textarea rows={2} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
        <div className="row-between"><h3 className="form-sub no-border">{hospital ? 'Add departments' : 'Departments'}</h3>
          {available.length > 0 && <button type="button" className="link small" onClick={() => setCodes(codes.length === available.length ? [] : available.map((t) => t.code))}>{codes.length === available.length ? 'Clear all' : 'Select all'}</button>}
        </div>
        {available.length === 0 ? <p className="small muted">This hospital already has every department.</p> : (
          <div className="check-grid">
            {available.map((t) => (
              <label key={t.code} className={`check-pill ${codes.includes(t.code) ? 'on' : ''}`}>
                <input type="checkbox" checked={codes.includes(t.code)} onChange={(e) => setCodes(e.target.checked ? [...codes, t.code] : codes.filter((c) => c !== t.code))} />
                {t.name}
              </label>
            ))}
          </div>
        )}
        <div className="drawer-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : hospital ? 'Save changes' : 'Add hospital'}</button>
        </div>
      </form>
    </Drawer>
  )
}

/* ---------------- Users (doctors, staff, patients) ---------------- */

interface AdminUser {
  id: number; name: string; email: string; role: string; is_active: boolean; created_at: string; photo_url: string | null
  specialization: string | null; registration_number: string | null; hospital_id: number | null; department_id: number | null
  hospital: string | null; department: string | null; age: number | null; sex: string | null
  cases?: number; appointments?: number; has_hours?: boolean; upcoming?: number
}

type Kind = 'doctors' | 'staff' | 'patients'
const KIND_META: Record<Kind, { title: string; sub: string; role: string; add?: string }> = {
  doctors: { title: 'Doctors', sub: 'Add doctors after checking their registration, link them to a department, and manage access.', role: 'doctor', add: 'Add doctor' },
  staff: { title: 'Staff', sub: 'Reception teams run hospital front desks. Admins manage SAM AI.', role: 'reception,admin', add: 'Add staff' },
  patients: { title: 'Patients', sub: 'Everyone who has signed up. Open a patient to see activity counts or block access.', role: 'patient' },
}

export function AdminUsers({ kind }: { kind: Kind }) {
  const meta = KIND_META[kind]
  const [rows, setRows] = useState<AdminUser[] | null>(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all')
  const [hospitals, setHospitals] = useState<AdminHospital[]>([])
  const [hosp, setHosp] = useState<string>(() => new URLSearchParams(window.location.search).get('hospital') ?? '')
  const [drawer, setDrawer] = useState<'new' | AdminUser | null>(null)
  const [temp, setTemp] = useState<{ name: string; pw: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  const load = useCallback(() => {
    const p = new URLSearchParams({ role: meta.role })
    if (q.trim()) p.set('q', q.trim())
    if (hosp) p.set('hospital_id', hosp)
    if (status !== 'all') p.set('active', String(status === 'active'))
    api.get<AdminUser[]>(`/api/admin/users?${p}`).then(setRows).catch((e) => setError(e.message))
  }, [meta.role, q, hosp, status])
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t) }, [load])
  useEffect(() => { api.get<AdminHospital[]>('/api/admin/hospitals').then(setHospitals).catch(() => {}) }, [])
  useEffect(() => { setRows(null); setQ(''); setOk(null); setError(null) }, [kind])

  async function toggle(u: AdminUser) {
    if (u.is_active && !window.confirm(`Block ${u.name}? They won't be able to log in.`)) return
    setError(null)
    try { await api.patch(`/api/admin/users/${u.id}`, { is_active: !u.is_active }); setOk(`${u.name} is now ${u.is_active ? 'blocked' : 'active'}.`); load() } catch (e) { setError((e as Error).message) }
  }
  async function reset(u: AdminUser) {
    if (!window.confirm(`Create a new temporary password for ${u.name}? Their current password stops working.`)) return
    try { const r = await api.post<{ temporary_password: string }>(`/api/admin/users/${u.id}/reset-password`); setTemp({ name: u.name, pw: r.temporary_password }) } catch (e) { setError((e as Error).message) }
  }

  const activeCount = (rows ?? []).filter((r) => r.is_active).length
  return (
    <div className="container">
      <div className="page-head">
        <div><h1>{meta.title}</h1><p className="muted">{meta.sub}</p></div>
        {meta.add && <button className="btn primary" onClick={() => setDrawer('new')}><Plus size={17} /> {meta.add}</button>}
      </div>
      <ErrorBox error={error} />
      {ok && <div className="alert ok">{ok}</div>}
      {temp && (
        <div className="callout">
          <IconChip tone="blue"><KeyRound size={20} /></IconChip>
          <div><b>Temporary password for {temp.name}</b><p>Share it privately. It's shown only once: <code className="pw">{temp.pw}</code></p></div>
          <button className="btn secondary" onClick={() => navigator.clipboard?.writeText(temp.pw)}><Copy size={16} /> Copy</button>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setTemp(null)}><X size={18} /></button>
        </div>
      )}

      <div className="toolbar">
        <label className="search"><Search size={17} /><input placeholder={`Search ${meta.title.toLowerCase()} by name or email`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" /></label>
        {kind !== 'patients' && (
          <select value={hosp} onChange={(e) => setHosp(e.target.value)} aria-label="Hospital">
            <option value="">All hospitals</option>
            {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        )}
        <div className="tabs">
          {(['all', 'active', 'inactive'] as const).map((s) => <button key={s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{s === 'all' ? 'All' : s === 'active' ? 'Active' : 'Blocked'}</button>)}
        </div>
        {rows && <span className="small muted">{rows.length} shown, {activeCount} active</span>}
      </div>

      <section className="panel flush">
        {rows === null ? <Skeleton /> : rows.length === 0 ? (
          <div className="empty"><Users size={22} /><p>No {meta.title.toLowerCase()} match.</p></div>
        ) : (
          <div className="table-wrap">
            <table className="users">
              <thead><tr>
                <th>Name</th>
                {kind === 'doctors' && <><th>Hospital and department</th><th>Hours</th><th>Upcoming</th></>}
                {kind === 'staff' && <><th>Role</th><th>Hospital</th></>}
                {kind === 'patients' && <><th>Age, sex</th><th>Consultations</th><th>Appointments</th></>}
                <th>Joined</th><th>Status</th><th><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className={u.is_active ? '' : 'blocked'}>
                    <td><div className="user-cell"><Avatar name={u.name} src={u.photo_url} size={36} /><div><b>{u.name}</b><span className="small muted">{u.email}</span></div></div></td>
                    {kind === 'doctors' && <>
                      <td>{u.hospital ? <><b className="small">{u.department ?? 'No department'}</b><div className="small muted">{u.hospital}</div></> : <span className="badge muted">Online only</span>}<div className="tiny muted">{u.specialization}{u.registration_number && `, reg. ${u.registration_number}`}</div></td>
                      <td>{u.has_hours ? <span className="badge s-reviewed">Set</span> : <span className="badge a-checked_in">Not set</span>}</td>
                      <td className="num">{u.upcoming}</td>
                    </>}
                    {kind === 'staff' && <>
                      <td><span className={`badge ${u.role === 'admin' ? 's-ai_assessed' : 's-awaiting_review'}`}>{u.role === 'admin' ? 'Admin' : 'Reception'}</span></td>
                      <td className="small">{u.hospital ?? '—'}</td>
                    </>}
                    {kind === 'patients' && <>
                      <td className="small">{[u.age && `${u.age} y`, u.sex].filter(Boolean).join(', ') || '—'}</td>
                      <td className="num">{u.cases}</td>
                      <td className="num">{u.appointments}</td>
                    </>}
                    <td className="small muted">{fmtDate(u.created_at).split(',')[0]}</td>
                    <td>{u.is_active ? <span className="badge s-reviewed">Active</span> : <span className="badge s-emergency">Blocked</span>}</td>
                    <td className="actions">
                      {kind === 'doctors' && <button className="icon-btn" title="Edit" aria-label={`Edit ${u.name}`} onClick={() => setDrawer(u)}><Pencil size={16} /></button>}
                      <button className="icon-btn" title="Reset password" aria-label={`Reset password for ${u.name}`} onClick={() => reset(u)}><KeyRound size={16} /></button>
                      <button className={`icon-btn ${u.is_active ? 'danger-link' : ''}`} title={u.is_active ? 'Block' : 'Unblock'} aria-label={u.is_active ? `Block ${u.name}` : `Unblock ${u.name}`} onClick={() => toggle(u)}>
                        {u.is_active ? <UserX size={16} /> : <UserCheck size={16} />}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {drawer && kind === 'doctors' && (
        <DoctorDrawer user={drawer === 'new' ? null : drawer} hospitals={hospitals} onClose={() => setDrawer(null)} onSaved={(m) => { setDrawer(null); setOk(m); load() }} />
      )}
      {drawer === 'new' && kind === 'staff' && (
        <StaffDrawer hospitals={hospitals} onClose={() => setDrawer(null)} onSaved={(m) => { setDrawer(null); setOk(m); load() }} />
      )}
    </div>
  )
}

function HospitalDeptSelect({ hospitals, hospitalId, departmentId, onChange }: {
  hospitals: AdminHospital[]; hospitalId: string; departmentId: string; onChange: (h: string, d: string) => void
}) {
  const h = hospitals.find((x) => String(x.id) === hospitalId)
  return (
    <div className="grid2">
      <label>Hospital
        <select value={hospitalId} onChange={(e) => onChange(e.target.value, '')}>
          <option value="">Online only (no hospital)</option>
          {hospitals.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <label>Department
        <select value={departmentId} disabled={!h} onChange={(e) => onChange(hospitalId, e.target.value)}>
          <option value="">—</option>
          {h?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
    </div>
  )
}

function DoctorDrawer({ user, hospitals, onClose, onSaved }: { user: AdminUser | null; hospitals: AdminHospital[]; onClose: () => void; onSaved: (m: string) => void }) {
  const [f, setF] = useState({
    name: user?.name ?? '', email: user?.email ?? '', password: '', registration_number: user?.registration_number ?? '',
    specialization: user?.specialization ?? '', hospital_id: user?.hospital_id ? String(user.hospital_id) : '', department_id: user?.department_id ? String(user.department_id) : '',
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    const ids = { hospital_id: f.hospital_id ? Number(f.hospital_id) : null, department_id: f.department_id ? Number(f.department_id) : null }
    try {
      if (user) {
        await api.patch(`/api/admin/users/${user.id}`, { name: f.name, registration_number: f.registration_number, specialization: f.specialization || null, ...ids })
        onSaved(`Saved ${f.name}.`)
      } else {
        await api.post('/api/admin/doctors', { name: f.name, email: f.email, password: f.password, registration_number: f.registration_number, specialization: f.specialization || null, ...ids })
        onSaved(`Added ${f.name}. Ask them to set their hours and profile after logging in.`)
      }
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <Drawer title={user ? `Edit ${user.name}` : 'Add a doctor'} onClose={onClose}>
      <form onSubmit={save}>
        <ErrorBox error={error} />
        {!user && <div className="callout soft"><IconChip tone="teal"><ShieldCheck size={18} /></IconChip><p>Check the registration number on the NMC or State Medical Council register before adding a doctor.</p></div>}
        <label>Full name<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Dr. Firstname Lastname" /></label>
        {!user && <div className="grid2">
          <label>Email<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label>Temporary password<input type="password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        </div>}
        <div className="grid2">
          <label>Registration number<input required minLength={3} value={f.registration_number} onChange={(e) => setF({ ...f, registration_number: e.target.value })} /></label>
          <label>Specialization<input value={f.specialization} onChange={(e) => setF({ ...f, specialization: e.target.value })} placeholder="e.g. Cardiologist" /></label>
        </div>
        <HospitalDeptSelect hospitals={hospitals} hospitalId={f.hospital_id} departmentId={f.department_id} onChange={(h, d) => setF({ ...f, hospital_id: h, department_id: d })} />
        <div className="drawer-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : user ? 'Save changes' : 'Add doctor'}</button>
        </div>
      </form>
    </Drawer>
  )
}

function StaffDrawer({ hospitals, onClose, onSaved }: { hospitals: AdminHospital[]; onClose: () => void; onSaved: (m: string) => void }) {
  const [f, setF] = useState({ role: 'reception', name: '', email: '', password: '', hospital_id: hospitals[0] ? String(hospitals[0].id) : '' })
  const [error, setError] = useState<string | null>(null)
  async function save(e: FormEvent) {
    e.preventDefault(); setError(null)
    try {
      await api.post('/api/admin/staff', { ...f, hospital_id: f.role === 'reception' ? Number(f.hospital_id) : null })
      onSaved(`Added ${f.name}.`)
    } catch (err) { setError((err as Error).message) }
  }
  return (
    <Drawer title="Add staff" onClose={onClose}>
      <form onSubmit={save}>
        <ErrorBox error={error} />
        <div className="seg">
          {(['reception', 'admin'] as const).map((r) => (
            <label key={r} className={f.role === r ? 'on' : ''}><input type="radio" checked={f.role === r} onChange={() => setF({ ...f, role: r })} />{r === 'reception' ? 'Reception (one hospital)' : 'Admin (everything)'}</label>
          ))}
        </div>
        <label>Full name<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="grid2">
          <label>Email<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label>Temporary password<input type="password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        </div>
        {f.role === 'reception' && (
          <label>Hospital
            <select required value={f.hospital_id} onChange={(e) => setF({ ...f, hospital_id: e.target.value })}>
              {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </label>
        )}
        {f.role === 'admin' && <p className="small warn-text">Admins can see and change everything, including research exports. Add only people you trust.</p>}
        <div className="drawer-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          <button className="btn primary">Add staff</button>
        </div>
      </form>
    </Drawer>
  )
}

/* ---------------- Audit log ---------------- */

interface AuditItem { id: number; action: string; detail: string | null; case_id: number | null; at: string; user: { id: number; name: string; role: string } | null }

export function AdminAudit() {
  const [data, setData] = useState<{ actions: string[]; items: AuditItem[] } | null>(null)
  const [action, setAction] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api.get<{ actions: string[]; items: AuditItem[] }>(`/api/admin/audit?limit=200${action ? `&action=${action}` : ''}`).then(setData).catch((e) => setError(e.message))
  }, [action])
  return (
    <div className="container">
      <div className="page-head">
        <div><h1>Audit log</h1><p className="muted">Who did what, and when. Every view of patient data by staff is recorded here.</p></div>
      </div>
      <ErrorBox error={error} />
      <div className="toolbar">
        <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Filter by action">
          <option value="">All actions</option>
          {data?.actions.map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
        </select>
        {data && <span className="small muted">Latest {data.items.length} entries</span>}
      </div>
      <section className="panel flush">
        {!data ? <Skeleton /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="small nowrap">{fmtDate(r.at)}</td>
                    <td>{r.user ? <div className="user-cell"><Avatar name={r.user.name} size={28} /><div><b className="small">{r.user.name}</b><span className="tiny muted">{r.user.role}</span></div></div> : <span className="muted small">System</span>}</td>
                    <td><b className="small">{actionLabel(r.action)}</b></td>
                    <td className="small muted">{r.detail}{r.case_id ? ` (case ${r.case_id})` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

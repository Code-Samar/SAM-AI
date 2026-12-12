import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowRight, Building2, CalendarDays, CalendarX2, Check, CheckCircle2, Circle, Clock3, Copy, KeyRound, Link2, Mail, MessageCircle,
  Plus, RefreshCw, Stethoscope, Trash2, UserCheck, UserPlus, UserX, Users, X,
} from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { Avatar, CountUp, ErrorBox, Skeleton, addDays, todayIST } from '../components'
import { BarChart } from '../charts'
import '../hadmin.css'

/* ---------------- types ---------------- */
interface Member { id: number; name: string; email: string; role: 'doctor' | 'reception' | 'hospital_admin'; is_active: boolean; department_id: number | null; department: string | null; specialization: string | null; registration_number: string | null; photo_url: string | null; has_hours?: boolean; upcoming?: number; room?: string | null }
interface Invite { id: number; email: string; name: string | null; role: string; hospital: string | null; department: string | null; expires_at: string; expired: boolean }
interface HospitalInfo { id: number; name: string; city: string | null; address: string | null; emergency_phone: string | null; departments: { id: number; code: string; name: string; doctors: number }[]; available_departments: { code: string; name: string }[] }
interface Overview {
  hospital: { id: number; name: string; city: string | null }
  counts: Record<string, number>; doctors_without_hours: { id: number; name: string }[]
  series: { date: string; appointments: number }[]; by_department: { name: string; count: number }[]
  setup: { key: string; label: string; done: boolean }[]
}
interface Win { weekday: number; start: string; end: string; slot_minutes: number }
interface Leave { id: number; date: string; reason: string }

const ROLE_LABEL: Record<string, string> = { doctor: 'Doctor', reception: 'Front desk', hospital_admin: 'Hospital admin' }
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const Portal = ({ children }: { children: ReactNode }) => createPortal(children, document.body)

/** Platform admins pass ?hospital=ID; hospital admins never need it. */
function useScope() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const hid = user?.role === 'admin' ? params.get('hospital') : null
  return { q: hid ? `hospital_id=${hid}` : '', hid, isPlatform: user?.role === 'admin' }
}
const withQ = (path: string, q: string) => (q ? `${path}${path.includes('?') ? '&' : '?'}${q}` : path)

/* =====================================================================================
   OVERVIEW
   ===================================================================================== */
export function HAOverview() {
  const { q } = useScope()
  const [o, setO] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api.get<Overview>(withQ('/api/team/overview', q)).then(setO).catch((e) => setError(e.message)) }, [q])
  if (error) return <div className="container"><ErrorBox error={error} /></div>
  if (!o) return <div className="container"><Skeleton page /></div>
  const done = o.setup.filter((s) => s.done).length
  const links: Record<string, string> = { departments: '/hadmin/hospital', doctors: '/hadmin/team', hours: '/hadmin/team', reception: '/hadmin/team', emergency: '/hadmin/hospital' }
  const c = o.counts
  return (
    <div className="container ha">
      <section className="ha-hero">
        <div>
          <span className="ha-kicker"><Building2 size={15} /> Hospital admin</span>
          <h1>{o.hospital.name}</h1>
          <p>{o.hospital.city ?? ''}{o.hospital.city ? ' · ' : ''}Run your team, departments and OPD from here.</p>
        </div>
        <div className="ha-hero-actions">
          <Link className="btn primary" to="/hadmin/team?invite=1"><UserPlus size={17} /> Invite staff</Link>
          <Link className="btn ghost" to="/reception"><CalendarDays size={16} /> Front desk</Link>
        </div>
      </section>

      {done < o.setup.length && (
        <section className="ha-setup">
          <header>
            <div><h2>Finish setting up</h2><p>{done} of {o.setup.length} done. Patients can book once doctors have hours.</p></div>
            <div className="ha-setup-bar"><span style={{ width: `${(done / o.setup.length) * 100}%` }} /></div>
          </header>
          <ol>
            {o.setup.map((s) => (
              <li key={s.key} className={s.done ? 'done' : ''}>
                {s.done ? <CheckCircle2 size={20} /> : <Circle size={20} />}
                <span>{s.label}</span>
                {!s.done && <Link to={links[s.key]} className="ha-setup-go">Do it <ArrowRight size={14} /></Link>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="ha-tiles">
        {[
          ['today', "Today's visits", <CalendarDays size={18} key="i" />, 'blue'], ['today_done', 'Seen today', <UserCheck size={18} key="i" />, 'teal'],
          ['next_7_days', 'Booked next 7 days', <Clock3 size={18} key="i" />, 'violet'], ['doctors', 'Doctors', <Stethoscope size={18} key="i" />, 'slate'],
          ['reception', 'Front-desk staff', <Users size={18} key="i" />, 'slate'], ['pending_invites', 'Invites pending', <Mail size={18} key="i" />, 'amber'],
        ].map(([k, label, icon, tone]) => (
          <div key={k as string} className={`ha-tile t-${tone}`}>
            <span className="ha-tile-ic">{icon}</span><b><CountUp value={c[k as string] ?? 0} /></b><span>{label as string}</span>
          </div>
        ))}
      </div>

      {o.doctors_without_hours.length > 0 && (
        <div className="ha-warn">
          <Clock3 size={18} />
          <span><b>{o.doctors_without_hours.length} doctor{o.doctors_without_hours.length > 1 ? 's have' : ' has'} no consultation hours,</b> so patients can't book them: {o.doctors_without_hours.map((d) => d.name).join(', ')}.</span>
          <Link to="/hadmin/team" className="btn small secondary">Set hours</Link>
        </div>
      )}

      <div className="ha-grid2">
        <section className="hm-card">
          <header><h2>Appointments, last 14 days</h2><span className="ha-muted">No-show rate last 7 days: <b>{c.no_show_rate_7d}%</b></span></header>
          <BarChart data={o.series.map((s) => ({ label: s.date.slice(8), full: s.date, value: s.appointments }))} label="Appointments per day" />
        </section>
        <section className="hm-card">
          <header><h2>Busiest departments</h2><Link to="/hadmin/hospital" className="ha-link">Departments</Link></header>
          {o.by_department.length === 0 ? <p className="ha-muted">No appointments yet.</p> : (
            <ul className="ha-bars">
              {o.by_department.map((d) => (
                <li key={d.name}><span>{d.name}</span><i style={{ width: `${(d.count / o.by_department[0].count) * 100}%` }} /><b>{d.count}</b></li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

/* =====================================================================================
   TEAM
   ===================================================================================== */
export function HATeam() {
  const { q, isPlatform, hid } = useScope()
  const [params, setParams] = useSearchParams()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [invites, setInvites] = useState<Invite[]>([])
  const [hosp, setHosp] = useState<HospitalInfo | null>(null)
  const [tab, setTab] = useState<'all' | 'doctor' | 'reception' | 'hospital_admin'>('all')
  const [inviting, setInviting] = useState(params.get('invite') === '1')
  const [share, setShare] = useState<{ title: string; link: string; emailed: boolean; to: string } | null>(null)
  const [hours, setHours] = useState<Member | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api.get<Member[]>(withQ('/api/team/members', q)).then(setMembers).catch((e) => setError(e.message))
    api.get<Invite[]>(withQ('/api/team/invites', q)).then(setInvites).catch(() => {})
    api.get<HospitalInfo>(withQ('/api/team/hospital', q)).then(setHosp).catch(() => {})
  }, [q])
  useEffect(() => { load() }, [load])

  async function act(fn: () => Promise<unknown>) {
    setError(null)
    try { await fn(); load() } catch (e) { setError((e as Error).message) }
  }
  async function resetLink(m: Member) {
    try {
      const r = await api.post<{ link: string; emailed: boolean }>(`/api/team/members/${m.id}/reset-link`)
      setShare({ title: `Password reset link for ${m.name}`, link: r.link, emailed: r.emailed, to: m.email })
    } catch (e) { setError((e as Error).message) }
  }
  async function renew(i: Invite) {
    try {
      const r = await api.post<{ link: string; emailed: boolean }>(`/api/team/invites/${i.id}/renew`)
      setShare({ title: `New invite link for ${i.name ?? i.email}`, link: r.link, emailed: r.emailed, to: i.email }); load()
    } catch (e) { setError((e as Error).message) }
  }

  const list = (members ?? []).filter((m) => tab === 'all' || m.role === tab)
  const counts = (r: string) => (members ?? []).filter((m) => r === 'all' || m.role === r).length

  return (
    <div className="container ha">
      <section className="ha-hero slim">
        <div>
          <span className="ha-kicker"><Users size={15} /> Team{hosp ? ` · ${hosp.name}` : ''}</span>
          <h1>Doctors and staff</h1>
          <p>Invite people with a link. They set their own password. You set doctors' hours and leave.</p>
        </div>
        <button className="btn primary" onClick={() => setInviting(true)} disabled={!hosp}><UserPlus size={17} /> Invite</button>
      </section>
      <ErrorBox error={error} />

      {invites.length > 0 && (
        <section className="hm-card ha-invites">
          <header><h2>Waiting to join <span className="count">{invites.length}</span></h2><span className="ha-muted">Links work once and expire after 48 hours.</span></header>
          <ul>
            {invites.map((i) => (
              <li key={i.id} className={i.expired ? 'expired' : ''}>
                <span className="ha-inv-ic"><Mail size={16} /></span>
                <span className="ha-inv-who"><b>{i.name ?? i.email}</b><small>{ROLE_LABEL[i.role]}{i.department ? ` · ${i.department}` : ''} · {i.email}</small></span>
                <em className={`ha-tag ${i.expired ? 'bad' : ''}`}>{i.expired ? 'Expired' : `Expires ${new Date(i.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`}</em>
                <button className="btn small ghost" onClick={() => renew(i)}><RefreshCw size={14} /> New link</button>
                <button className="icon-btn danger" aria-label="Cancel invite" title="Cancel invite" onClick={() => act(() => api.del(`/api/team/invites/${i.id}`))}><X size={16} /></button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="ha-tabs" role="tablist" aria-label="Filter team">
        {(['all', 'doctor', 'reception', 'hospital_admin'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'all' ? 'Everyone' : ROLE_LABEL[t]} <span className="count">{counts(t)}</span>
          </button>
        ))}
      </div>

      {members === null ? <Skeleton /> : list.length === 0 ? (
        <div className="ha-empty"><Users size={24} /><p>No one here yet. Invite your first {tab === 'reception' ? 'front-desk staff' : tab === 'all' ? 'doctor' : ROLE_LABEL[tab].toLowerCase()}.</p>
          <button className="btn small primary" onClick={() => setInviting(true)}><UserPlus size={14} /> Invite</button></div>
      ) : (
        <div className="ha-members">
          {list.map((m) => (
            <article key={m.id} className={`ha-member ${m.is_active ? '' : 'off'}`}>
              <Avatar name={m.name} src={m.photo_url} size={44} />
              <div className="ha-m-id">
                <b>{m.name}</b>
                <small>{m.email}</small>
                <div className="ha-m-tags">
                  <em className={`ha-tag r-${m.role}`}>{ROLE_LABEL[m.role]}</em>
                  {m.department && <em className="ha-tag">{m.department}</em>}
                  {m.role === 'doctor' && (m.has_hours ? <em className="ha-tag ok"><Clock3 size={11} /> Hours set</em> : <em className="ha-tag warn"><Clock3 size={11} /> No hours</em>)}
                  {!m.is_active && <em className="ha-tag bad">Deactivated</em>}
                </div>
              </div>
              <div className="ha-m-actions">
                {m.role === 'doctor' && <button className="btn small secondary" onClick={() => setHours(m)}><Clock3 size={14} /> Hours & leave</button>}
                {m.role === 'doctor' && hosp && (
                  <select className="compact" value={m.department_id ?? ''} aria-label="Department"
                    onChange={(e) => act(() => api.patch(`/api/team/members/${m.id}`, { department_id: Number(e.target.value) }))}>
                    {hosp.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                )}
                <button className="icon-btn" title="Send a password reset link" aria-label="Password reset link" onClick={() => resetLink(m)}><KeyRound size={16} /></button>
                {(m.role !== 'hospital_admin' || isPlatform) && (
                  m.is_active
                    ? <button className="icon-btn danger" title="Deactivate (can't log in)" aria-label="Deactivate" onClick={() => window.confirm(`Deactivate ${m.name}? They won't be able to log in.`) && act(() => api.patch(`/api/team/members/${m.id}`, { is_active: false }))}><UserX size={16} /></button>
                    : <button className="icon-btn" title="Reactivate" aria-label="Reactivate" onClick={() => act(() => api.patch(`/api/team/members/${m.id}`, { is_active: true }))}><UserCheck size={16} /></button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {inviting && hosp && (
        <InviteDialog hospital={hosp} hospitalId={hid ? Number(hid) : undefined} allowAdmin={isPlatform}
          onClose={() => { setInviting(false); if (params.get('invite')) { params.delete('invite'); setParams(params) } }}
          onDone={(r) => { setInviting(false); setShare(r); load() }} />
      )}
      {share && <ShareLink {...share} onClose={() => setShare(null)} />}
      {hours && <HoursDrawer member={hours} onClose={() => { setHours(null); load() }} />}
    </div>
  )
}

/* ---------------- invite dialog (also used by the platform admin on the Hospitals page) ---------------- */
export function InviteDialog({ hospital, hospitalId, allowAdmin, fixedRole, onClose, onDone }: {
  hospital: { id: number; name: string; departments: { id: number; name: string }[] }; hospitalId?: number; allowAdmin?: boolean
  fixedRole?: 'hospital_admin'; onClose: () => void; onDone: (r: { title: string; link: string; emailed: boolean; to: string }) => void
}) {
  const [f, setF] = useState({ role: fixedRole ?? 'doctor', name: '', email: '', department_id: hospital.departments[0]?.id ?? 0, registration_number: '', specialization: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const roles = fixedRole ? [fixedRole] : allowAdmin ? ['doctor', 'reception', 'hospital_admin'] : ['doctor', 'reception']
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ link: string; emailed: boolean }>('/api/team/invites', {
        ...f, hospital_id: hospitalId ?? hospital.id,
        department_id: f.role === 'doctor' ? f.department_id : null, registration_number: f.role === 'doctor' ? f.registration_number : null,
        specialization: f.role === 'doctor' && f.specialization ? f.specialization : null,
      })
      onDone({ title: `Invite for ${f.name}`, link: r.link, emailed: r.emailed, to: f.email })
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <Portal>
      <div className="ha-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <form className="ha-modal" onSubmit={submit} role="dialog" aria-modal="true" aria-label="Invite">
          <header><div><h2>{fixedRole ? 'Invite a hospital admin' : 'Invite to the team'}</h2><p>{hospital.name}</p></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
          <div className="ha-form">
            {!fixedRole && (
              <div className="ha-seg" role="radiogroup" aria-label="Role">
                {roles.map((r) => <button key={r} type="button" role="radio" aria-checked={f.role === r} className={f.role === r ? 'on' : ''} onClick={() => setF({ ...f, role: r })}>{ROLE_LABEL[r]}</button>)}
              </div>
            )}
            {fixedRole && <p className="ha-note">A hospital admin manages this hospital's doctors, front-desk staff, departments and hours. They can't see other hospitals.</p>}
            <label>Full name<input required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={f.role === 'doctor' ? 'Dr. Ananya Rao' : 'Full name'} /></label>
            <label>Work email<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@hospital.in" /></label>
            {f.role === 'doctor' && (
              <>
                <div className="ha-two">
                  <label>Department
                    <select required value={f.department_id} onChange={(e) => setF({ ...f, department_id: Number(e.target.value) })}>
                      {hospital.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>
                  <label>Registration number<input required value={f.registration_number} onChange={(e) => setF({ ...f, registration_number: e.target.value })} placeholder="e.g. DMC-12345" /></label>
                </div>
                <label>Specialisation <small>(optional)</small><input value={f.specialization} onChange={(e) => setF({ ...f, specialization: e.target.value })} placeholder="e.g. Consultant Physician" /></label>
                {hospital.departments.length === 0 && <p className="ha-note warn">Add departments to this hospital first.</p>}
              </>
            )}
            <ErrorBox error={error} />
            <button className="btn primary block" disabled={busy || (f.role === 'doctor' && !hospital.departments.length)}>{busy ? 'Creating…' : <><Link2 size={16} /> Create invite link</>}</button>
          </div>
        </form>
      </div>
    </Portal>
  )
}

export function ShareLink({ title, link, emailed, to, onClose }: { title: string; link: string; emailed: boolean; to: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const msg = `Hello! Use this link to set your SAM AI password: ${link} (works once, for a limited time)`
  async function copy() {
    try { await navigator.clipboard.writeText(link) } catch { /* ignore */ }
    setCopied(true); setTimeout(() => setCopied(false), 2000)
  }
  return (
    <Portal>
      <div className="ha-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <div className="ha-modal" role="dialog" aria-modal="true" aria-label={title}>
          <header><div><h2>{title}</h2><p>{emailed ? `We emailed it to ${to}.` : 'Email is not connected yet, so send this link yourself.'}</p></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
          <div className="ha-form">
            <div className="ha-linkbox"><code>{link}</code><button type="button" className="btn small primary" onClick={copy}>{copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}</button></div>
            <div className="ha-share">
              <a className="btn ghost small" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a>
              <a className="btn ghost small" href={`mailto:${to}?subject=${encodeURIComponent('Your SAM AI account')}&body=${encodeURIComponent(msg)}`}><Mail size={15} /> Email</a>
            </div>
            <p className="ha-note">Anyone with this link can set the password, so send it only to {to}. It works once.</p>
            <button type="button" className="btn secondary block" onClick={onClose}>Done</button>
          </div>
        </div>
      </div>
    </Portal>
  )
}

/* ---------------- doctor hours & leave ---------------- */
const PRESETS: { label: string; wins: (d: number) => Win[]; days: number[] }[] = [
  { label: 'Mon–Sat, 9–1 & 4–7', days: [0, 1, 2, 3, 4, 5], wins: (d) => [{ weekday: d, start: '09:00', end: '13:00', slot_minutes: 15 }, { weekday: d, start: '16:00', end: '19:00', slot_minutes: 15 }] },
  { label: 'Mon–Fri, 9–5', days: [0, 1, 2, 3, 4], wins: (d) => [{ weekday: d, start: '09:00', end: '17:00', slot_minutes: 15 }] },
  { label: 'Mornings, 8–12', days: [0, 1, 2, 3, 4, 5], wins: (d) => [{ weekday: d, start: '08:00', end: '12:00', slot_minutes: 15 }] },
]

function HoursDrawer({ member, onClose }: { member: Member; onClose: () => void }) {
  const [wins, setWins] = useState<Win[] | null>(null)
  const [leaves, setLeaves] = useState<Leave[]>([])
  const [slot, setSlot] = useState(15)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [leaveDate, setLeaveDate] = useState(addDays(todayIST(), 1))
  const [leaveReason, setLeaveReason] = useState('')
  const [room, setRoom] = useState(member.room ?? '')
  const [roomSaved, setRoomSaved] = useState(false)
  async function saveRoom() {
    if ((member.room ?? '') === room.trim()) return
    try {
      await api.patch(`/api/team/members/${member.id}`, { room: room.trim() || null })
      member.room = room.trim() || null
      setRoomSaved(true)
    } catch (e) { setError((e as Error).message) }
  }
  useEffect(() => {
    api.get<{ windows: Win[]; leaves: Leave[] }>(`/api/team/members/${member.id}/availability`).then((r) => {
      setWins(r.windows); setLeaves(r.leaves); if (r.windows[0]) setSlot(r.windows[0].slot_minutes)
    }).catch((e) => setError(e.message))
  }, [member.id])
  const byDay = useMemo(() => DAYS.map((_, d) => (wins ?? []).filter((w) => w.weekday === d)), [wins])
  const upd = (next: Win[]) => { setWins(next); setSaved(false) }
  const setDay = (d: number, list: Win[]) => upd([...(wins ?? []).filter((w) => w.weekday !== d), ...list])

  async function save() {
    setError(null)
    try {
      const r = await api.put<{ windows: Win[] }>(`/api/team/members/${member.id}/availability`, { windows: (wins ?? []).map((w) => ({ ...w, slot_minutes: slot })) })
      setWins(r.windows); setSaved(true)
    } catch (e) { setError((e as Error).message) }
  }
  async function addLeave() {
    setError(null)
    try { setLeaves(await api.post<Leave[]>(`/api/team/members/${member.id}/leaves`, { date: leaveDate, reason: leaveReason })); setLeaveReason('') } catch (e) { setError((e as Error).message) }
  }

  return (
    <Portal>
      <div className="ha-overlay right" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <aside className="ha-drawer" role="dialog" aria-modal="true" aria-label={`Hours for ${member.name}`}>
          <header><div><h2>{member.name}</h2><p>{member.department} · consultation hours and leave</p></div><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
          <div className="ha-dr-body">
            <label className="ha-room">OPD room <small>Shown to patients in their queue alerts</small>
              <input value={room} maxLength={40} placeholder="e.g. Room 4" onChange={(e) => { setRoom(e.target.value); setRoomSaved(false) }} onBlur={saveRoom} />
              {roomSaved && <span className="ha-saved"><Check size={14} /> Saved</span>}
            </label>
            {wins === null ? <Skeleton rows={3} /> : (
              <>
                <div className="ha-presets"><span>Quick fill:</span>{PRESETS.map((p) => <button key={p.label} type="button" onClick={() => upd(p.days.flatMap(p.wins))}>{p.label}</button>)}</div>
                <div className="ha-week">
                  {DAYS.map((name, d) => (
                    <div key={name} className={`ha-day ${byDay[d].length ? 'on' : ''}`}>
                      <label className="ha-day-toggle">
                        <input type="checkbox" checked={byDay[d].length > 0} onChange={(e) => setDay(d, e.target.checked ? [{ weekday: d, start: '09:00', end: '13:00', slot_minutes: slot }] : [])} />
                        <b>{name}</b>
                      </label>
                      <div className="ha-sessions">
                        {byDay[d].length === 0 && <span className="ha-muted">Off</span>}
                        {byDay[d].map((w, i) => (
                          <span key={i} className="ha-session">
                            <input type="time" value={w.start} aria-label={`${name} start`} onChange={(e) => setDay(d, byDay[d].map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                            <span>–</span>
                            <input type="time" value={w.end} aria-label={`${name} end`} onChange={(e) => setDay(d, byDay[d].map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                            <button type="button" className="icon-btn" aria-label="Remove session" onClick={() => setDay(d, byDay[d].filter((_, j) => j !== i))}><X size={14} /></button>
                          </span>
                        ))}
                        {byDay[d].length > 0 && byDay[d].length < 3 && (
                          <button type="button" className="ha-add" onClick={() => setDay(d, [...byDay[d], { weekday: d, start: '16:00', end: '19:00', slot_minutes: slot }])}><Plus size={13} /> Session</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <label className="ha-slot">Appointment length
                  <select value={slot} onChange={(e) => { setSlot(Number(e.target.value)); setSaved(false) }}>{[10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>
                </label>
                <ErrorBox error={error} />
                <button className="btn primary block" onClick={save}>{saved ? <><Check size={16} /> Saved</> : 'Save hours'}</button>
                <p className="ha-note">Existing bookings are kept if hours change. The front desk can move them.</p>

                <h3 className="ha-h3"><CalendarX2 size={17} /> Leave days</h3>
                <div className="ha-leave-add">
                  <input type="date" min={todayIST()} value={leaveDate} onChange={(e) => setLeaveDate(e.target.value)} aria-label="Leave date" />
                  <input value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} placeholder="Reason (optional)" aria-label="Leave reason" />
                  <button className="btn small secondary" onClick={addLeave}><Plus size={14} /> Add</button>
                </div>
                {leaves.length === 0 ? <p className="ha-muted">No upcoming leave.</p> : (
                  <ul className="ha-leaves">
                    {leaves.map((l) => (
                      <li key={l.id}>
                        <b>{new Date(l.date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</b>
                        <span>{l.reason || '—'}</span>
                        <button className="icon-btn danger" aria-label="Remove leave" onClick={async () => setLeaves(await api.del<Leave[]>(`/api/team/members/${member.id}/leaves/${l.id}`))}><Trash2 size={14} /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </aside>
      </div>
    </Portal>
  )
}

/* =====================================================================================
   HOSPITAL & DEPARTMENTS
   ===================================================================================== */
export function HAHospital() {
  const { q } = useScope()
  const [h, setH] = useState<HospitalInfo | null>(null)
  const [f, setF] = useState({ name: '', city: '', address: '', emergency_phone: '' })
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [add, setAdd] = useState('')
  const load = useCallback(() => api.get<HospitalInfo>(withQ('/api/team/hospital', q)).then((r) => {
    setH(r); setF({ name: r.name, city: r.city ?? '', address: r.address ?? '', emergency_phone: r.emergency_phone ?? '' })
  }).catch((e) => setError(e.message)), [q])
  useEffect(() => { load() }, [load])

  async function save(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try { setH(await api.patch<HospitalInfo>(withQ('/api/team/hospital', q), f)); setSaved(true); setTimeout(() => setSaved(false), 2000) } catch (err) { setError((err as Error).message) }
  }
  async function addDept() {
    if (!add) return
    setError(null)
    try { setH(await api.post<HospitalInfo>(withQ('/api/team/hospital/departments', q), { code: add })); setAdd('') } catch (e) { setError((e as Error).message) }
  }
  async function removeDept(id: number, name: string) {
    if (!window.confirm(`Remove ${name}?`)) return
    setError(null)
    try { setH(await api.del<HospitalInfo>(withQ(`/api/team/hospital/departments/${id}`, q))) } catch (e) { setError((e as Error).message) }
  }
  if (!h) return <div className="container"><ErrorBox error={error} />{!error && <Skeleton page />}</div>
  return (
    <div className="container ha">
      <section className="ha-hero slim">
        <div><span className="ha-kicker"><Building2 size={15} /> Hospital</span><h1>{h.name}</h1><p>Details patients see when booking, and the departments you run.</p></div>
      </section>
      <ErrorBox error={error} />
      <div className="ha-grid2 top">
        <form className="hm-card ha-form" onSubmit={save}>
          <header><h2>Hospital details</h2></header>
          <label>Name<input required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <div className="ha-two">
            <label>City<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
            <label>Emergency phone<input value={f.emergency_phone} onChange={(e) => setF({ ...f, emergency_phone: e.target.value })} placeholder="e.g. 011-2345 6789" /></label>
          </div>
          <label>Address<textarea rows={2} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
          <button className="btn primary">{saved ? <><Check size={16} /> Saved</> : 'Save details'}</button>
        </form>
        <section className="hm-card">
          <header><h2>Departments <span className="count">{h.departments.length}</span></h2></header>
          <div className="ha-depts">
            {h.departments.map((d) => (
              <span key={d.id} className="ha-dept">
                <b>{d.name}</b><small>{d.doctors} doctor{d.doctors === 1 ? '' : 's'}</small>
                <button type="button" aria-label={`Remove ${d.name}`} onClick={() => removeDept(d.id, d.name)} disabled={d.doctors > 0} title={d.doctors > 0 ? 'Move its doctors first' : 'Remove'}><X size={14} /></button>
              </span>
            ))}
            {h.departments.length === 0 && <p className="ha-muted">No departments yet. Add the ones your hospital runs.</p>}
          </div>
          {h.available_departments.length > 0 && (
            <div className="ha-dept-add">
              <select value={add} onChange={(e) => setAdd(e.target.value)} aria-label="Department to add">
                <option value="">Add a department…</option>
                {h.available_departments.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
              </select>
              <button className="btn secondary small" onClick={addDept} disabled={!add}><Plus size={14} /> Add</button>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

"""Hospital teams: invites, members, doctors' hours and leave, departments, hospital overview.

Used by two roles:
- admin (SAM AI platform owner): any hospital, can invite hospital admins.
- hospital_admin: only their own hospital; can invite doctors and reception staff.

Public endpoints for accepting an invite and resetting a password live at the bottom
(under /api/auth)."""
from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import date as date_cls
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import routing
from ..config import settings
from ..db import get_db
from ..mailer import email_enabled, send_email
from ..models import AccessToken, Appointment, Department, DoctorAvailability, DoctorLeave, Hospital, User
from ..schemas import TokenOut
from ..security import audit, create_token, hash_password, require_role
from .availability import AvailabilityIn, _out as availability_out, add_leave_for, leaves_of, save_windows
from .hospital import TZ, day_bounds, utc

log = logging.getLogger("samai.team")
router = APIRouter(prefix="/api/team", tags=["team"])
public = APIRouter(prefix="/api/auth", tags=["access"])
managers = require_role("admin", "hospital_admin")
TEAM_ROLES = ("doctor", "reception", "hospital_admin")


# ---------------------------------------------------------------- helpers

def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _scope(db: Session, user: User, hospital_id: int | None) -> Hospital:
    """The hospital this request may touch."""
    hid = user.hospital_id if user.role == "hospital_admin" else hospital_id
    h = db.get(Hospital, hid) if hid else None
    if not h:
        raise HTTPException(400 if user.role == "admin" else 403, "Choose a hospital" if user.role == "admin" else "No hospital linked to your account")
    return h


def _member(db: Session, user: User, uid: int) -> User:
    m = db.get(User, uid)
    if not m or m.role not in TEAM_ROLES:
        raise HTTPException(404, "Team member not found")
    if user.role == "hospital_admin" and m.hospital_id != user.hospital_id:
        raise HTTPException(404, "Team member not found")
    return m


def _new_token(db: Session, kind: str, email: str, minutes: int, **fields) -> tuple[AccessToken, str]:
    raw = secrets.token_urlsafe(32)
    t = AccessToken(kind=kind, token_hash=_hash(raw), email=email.lower(), expires_at=_now() + timedelta(minutes=minutes), **fields)
    db.add(t)
    db.flush()
    return t, raw


def _link(kind: str, raw: str) -> str:
    return f"{settings.app_url}/{'invite' if kind == 'invite' else 'reset'}/{raw}"


ROLE_NAME = {"doctor": "doctor", "reception": "reception staff", "hospital_admin": "hospital admin"}


def _invite_out(db: Session, t: AccessToken) -> dict:
    h = db.get(Hospital, t.hospital_id) if t.hospital_id else None
    d = db.get(Department, t.department_id) if t.department_id else None
    return {"id": t.id, "email": t.email, "name": t.name, "role": t.role, "hospital_id": t.hospital_id,
            "hospital": h.name if h else None, "department": d.name if d else None,
            "created_at": t.created_at, "expires_at": utc(t.expires_at).isoformat(), "expired": utc(t.expires_at) < _now()}


def _send_invite(db: Session, t: AccessToken, raw: str, inviter: User) -> bool:
    h = db.get(Hospital, t.hospital_id) if t.hospital_id else None
    body = (f"Hello {t.name or ''},\n\n{inviter.name} has invited you to join {h.name if h else 'SAM AI'} on SAM AI "
            f"as {ROLE_NAME.get(t.role or '', t.role)}.\n\nSet your password here (valid for {settings.invite_hours} hours):\n"
            f"{_link('invite', raw)}\n\nIf you weren't expecting this, ignore this email.")
    return send_email(t.email, f"You're invited to {h.name if h else 'SAM AI'} on SAM AI", body)


# ---------------------------------------------------------------- invites

class InviteIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=2, max_length=120)
    role: str = Field(pattern="^(doctor|reception|hospital_admin)$")
    hospital_id: int | None = None
    department_id: int | None = None
    specialization: str | None = Field(default=None, max_length=80)
    registration_number: str | None = Field(default=None, max_length=60)


@router.post("/invites")
def create_invite(data: InviteIn, user: User = Depends(managers), db: Session = Depends(get_db)):
    h = _scope(db, user, data.hospital_id)
    if data.role == "hospital_admin" and user.role != "admin":
        raise HTTPException(403, "Only the SAM AI admin can invite hospital admins")
    email = data.email.lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise HTTPException(409, "Someone already has an account with this email")
    dept = None
    if data.role == "doctor":
        dept = db.get(Department, data.department_id) if data.department_id else None
        if not dept or dept.hospital_id != h.id:
            raise HTTPException(400, "Choose the doctor's department in this hospital")
        if not (data.registration_number or "").strip():
            raise HTTPException(400, "Doctors need a medical registration number (NMC / state council)")
    # One open invite per email and hospital: revoke older ones
    for old in db.scalars(select(AccessToken).where(AccessToken.kind == "invite", AccessToken.email == email,
                                                    AccessToken.used_at.is_(None), AccessToken.revoked.is_(False))):
        old.revoked = True
    t, raw = _new_token(db, "invite", email, settings.invite_hours * 60, name=data.name.strip(), role=data.role,
                        hospital_id=h.id, department_id=dept.id if dept else None,
                        specialization=(data.specialization or (dept.name if dept else None)),
                        registration_number=(data.registration_number or "").strip() or None, created_by_id=user.id)
    emailed = _send_invite(db, t, raw, user)
    audit(db, user, "create_invite", detail=f"{data.role} {email} hospital={h.id} emailed={emailed}")
    db.commit()
    return {"invite": _invite_out(db, t), "link": _link("invite", raw), "emailed": emailed}


@router.get("/invites")
def list_invites(hospital_id: int | None = None, user: User = Depends(managers), db: Session = Depends(get_db)):
    stmt = select(AccessToken).where(AccessToken.kind == "invite", AccessToken.used_at.is_(None), AccessToken.revoked.is_(False))
    if user.role == "hospital_admin":
        stmt = stmt.where(AccessToken.hospital_id == user.hospital_id)
    elif hospital_id:
        stmt = stmt.where(AccessToken.hospital_id == hospital_id)
    return [_invite_out(db, t) for t in db.scalars(stmt.order_by(AccessToken.id.desc())).all()]


def _own_invite(db: Session, user: User, iid: int) -> AccessToken:
    t = db.get(AccessToken, iid)
    if not t or t.kind != "invite" or (user.role == "hospital_admin" and t.hospital_id != user.hospital_id):
        raise HTTPException(404, "Invite not found")
    return t


@router.delete("/invites/{iid}")
def revoke_invite(iid: int, user: User = Depends(managers), db: Session = Depends(get_db)):
    t = _own_invite(db, user, iid)
    t.revoked = True
    audit(db, user, "revoke_invite", detail=t.email)
    db.commit()
    return {"ok": True}


@router.post("/invites/{iid}/renew")
def renew_invite(iid: int, user: User = Depends(managers), db: Session = Depends(get_db)):
    """New link and a fresh expiry; the old link stops working."""
    t = _own_invite(db, user, iid)
    if t.used_at:
        raise HTTPException(409, "This invite was already used")
    raw = secrets.token_urlsafe(32)
    t.token_hash, t.expires_at, t.revoked = _hash(raw), _now() + timedelta(hours=settings.invite_hours), False
    emailed = _send_invite(db, t, raw, user)
    audit(db, user, "renew_invite", detail=t.email)
    db.commit()
    return {"invite": _invite_out(db, t), "link": _link("invite", raw), "emailed": emailed}


# ---------------------------------------------------------------- members

def _member_out(db: Session, m: User) -> dict:
    dept = db.get(Department, m.department_id) if m.department_id else None
    out = {"id": m.id, "name": m.name, "email": m.email, "role": m.role, "is_active": m.is_active,
           "department_id": m.department_id, "department": dept.name if dept else None,
           "specialization": m.specialization, "registration_number": m.registration_number,
           "photo_url": m.photo_url, "room": m.room, "created_at": m.created_at}
    if m.role == "doctor":
        out["has_hours"] = bool(db.scalar(select(DoctorAvailability.id).where(DoctorAvailability.doctor_id == m.id)))
        out["upcoming"] = db.scalar(select(func.count()).select_from(Appointment).where(
            Appointment.doctor_id == m.id, Appointment.status.in_(("booked", "checked_in")), Appointment.start_at >= _now())) or 0
    return out


@router.get("/members")
def list_members(hospital_id: int | None = None, user: User = Depends(managers), db: Session = Depends(get_db)):
    h = _scope(db, user, hospital_id)
    rows = db.scalars(select(User).where(User.hospital_id == h.id, User.role.in_(TEAM_ROLES)).order_by(User.role, User.name)).all()
    return [_member_out(db, m) for m in rows]


class MemberEdit(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    is_active: bool | None = None
    department_id: int | None = None
    specialization: str | None = Field(default=None, max_length=80)
    room: str | None = Field(default=None, max_length=40)


@router.patch("/members/{uid}")
def edit_member(uid: int, data: MemberEdit, user: User = Depends(managers), db: Session = Depends(get_db)):
    m = _member(db, user, uid)
    patch = data.model_dump(exclude_unset=True)
    if m.id == user.id and patch.get("is_active") is False:
        raise HTTPException(400, "You can't deactivate your own account")
    if m.role == "hospital_admin" and user.role != "admin" and "is_active" in patch:
        raise HTTPException(403, "Only the SAM AI admin can change hospital admins")
    if patch.get("department_id"):
        d = db.get(Department, patch["department_id"])
        if not d or d.hospital_id != m.hospital_id:
            raise HTTPException(400, "That department isn't in this hospital")
    for k, v in patch.items():
        setattr(m, k, v)
    audit(db, user, "edit_member", detail=f"user={m.id} {sorted(patch)}")
    db.commit()
    return _member_out(db, m)


@router.post("/members/{uid}/reset-link")
def member_reset_link(uid: int, user: User = Depends(managers), db: Session = Depends(get_db)):
    """A one-time password-reset link for a team member (emailed if email is set up)."""
    m = _member(db, user, uid)
    if m.role == "hospital_admin" and user.role != "admin" and m.id != user.id:
        raise HTTPException(403, "Only the SAM AI admin can reset another hospital admin")
    t, raw = _new_token(db, "reset", m.email, settings.reset_minutes * 24, user_id=m.id, created_by_id=user.id)
    emailed = send_email(m.email, "Reset your SAM AI password",
                         f"Hello {m.name},\n\nUse this link to set a new password (valid for {settings.reset_minutes * 24 // 60} hours):\n"
                         f"{_link('reset', raw)}\n")
    audit(db, user, "member_reset_link", detail=f"user={m.id} emailed={emailed}")
    db.commit()
    return {"link": _link("reset", raw), "emailed": emailed, "expires_at": utc(t.expires_at).isoformat()}


# doctors' hours & leave (hospital admin can set them for their doctors)

def _doctor(db: Session, user: User, uid: int) -> User:
    m = _member(db, user, uid)
    if m.role != "doctor":
        raise HTTPException(400, "Only doctors have consultation hours")
    return m


@router.get("/members/{uid}/availability")
def member_hours(uid: int, user: User = Depends(managers), db: Session = Depends(get_db)):
    d = _doctor(db, user, uid)
    return {**availability_out(db, d), "leaves": leaves_of(db, d.id)}


@router.put("/members/{uid}/availability")
def set_member_hours(uid: int, data: AvailabilityIn, user: User = Depends(managers), db: Session = Depends(get_db)):
    d = _doctor(db, user, uid)
    return {**save_windows(db, d, data.windows, user), "leaves": leaves_of(db, d.id)}


class LeaveAdd(BaseModel):
    date: date_cls
    reason: str = Field(default="", max_length=200)


@router.post("/members/{uid}/leaves")
def add_member_leave(uid: int, data: LeaveAdd, user: User = Depends(managers), db: Session = Depends(get_db)):
    d = _doctor(db, user, uid)
    return add_leave_for(db, d, data.date, data.reason, user)


@router.delete("/members/{uid}/leaves/{lid}")
def remove_member_leave(uid: int, lid: int, user: User = Depends(managers), db: Session = Depends(get_db)):
    d = _doctor(db, user, uid)
    row = db.get(DoctorLeave, lid)
    if not row or row.doctor_id != d.id:
        raise HTTPException(404, "Leave not found")
    db.delete(row)
    audit(db, user, "remove_leave", detail=f"doctor={d.id} {row.date}")
    db.commit()
    return leaves_of(db, d.id)


# ---------------------------------------------------------------- my hospital

@router.get("/hospital")
def my_hospital(hospital_id: int | None = None, user: User = Depends(managers), db: Session = Depends(get_db)):
    h = _scope(db, user, hospital_id)
    doctors = db.scalars(select(User).where(User.role == "doctor", User.hospital_id == h.id, User.is_active.is_(True))).all()
    have = {d.code for d in h.departments}
    return {"id": h.id, "name": h.name, "city": h.city, "address": h.address, "emergency_phone": h.emergency_phone,
            "departments": [{"id": d.id, "code": d.code, "name": d.name, "doctors": sum(1 for x in doctors if x.department_id == d.id)}
                            for d in sorted(h.departments, key=lambda d: d.name)],
            "available_departments": [{"code": c, "name": n} for c, (n, _) in routing.DEPARTMENTS.items() if c != "emergency" and c not in have]}


class HospitalEdit(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    city: str | None = Field(default=None, max_length=80)
    address: str | None = Field(default=None, max_length=300)
    emergency_phone: str | None = Field(default=None, max_length=40)


@router.patch("/hospital")
def edit_hospital(data: HospitalEdit, hospital_id: int | None = None, user: User = Depends(managers), db: Session = Depends(get_db)):
    h = _scope(db, user, hospital_id)
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(h, k, v.strip() if isinstance(v, str) else v)
    audit(db, user, "edit_hospital", detail=h.name)
    db.commit()
    return my_hospital(h.id, user, db)


class DeptAdd(BaseModel):
    code: str


@router.post("/hospital/departments")
def add_dept(data: DeptAdd, hospital_id: int | None = None, user: User = Depends(managers), db: Session = Depends(get_db)):
    h = _scope(db, user, hospital_id)
    if data.code not in routing.DEPARTMENTS or data.code == "emergency":
        raise HTTPException(400, "Unknown department")
    if any(d.code == data.code for d in h.departments):
        raise HTTPException(409, "This hospital already has that department")
    db.add(Department(hospital_id=h.id, code=data.code, name=routing.DEPARTMENTS[data.code][0]))
    audit(db, user, "add_department", detail=f"{h.name}: {data.code}")
    db.commit()
    db.refresh(h)
    return my_hospital(h.id, user, db)


@router.delete("/hospital/departments/{did}")
def remove_dept(did: int, hospital_id: int | None = None, user: User = Depends(managers), db: Session = Depends(get_db)):
    h = _scope(db, user, hospital_id)
    d = db.get(Department, did)
    if not d or d.hospital_id != h.id:
        raise HTTPException(404, "Department not found")
    if db.scalar(select(User.id).where(User.department_id == d.id)) or db.scalar(select(Appointment.id).where(Appointment.department_id == d.id)):
        raise HTTPException(409, "Move its doctors and appointments first; this department is in use")
    db.delete(d)
    audit(db, user, "remove_department", detail=f"{h.name}: {d.name}")
    db.commit()
    db.refresh(h)
    return my_hospital(h.id, user, db)


@router.get("/overview")
def overview(hospital_id: int | None = None, user: User = Depends(managers), db: Session = Depends(get_db)):
    h = _scope(db, user, hospital_id)
    t_start, t_end = day_bounds(None)
    start_14 = t_start - timedelta(days=13)
    rows = db.scalars(select(Appointment).where(Appointment.hospital_id == h.id, Appointment.start_at >= start_14,
                                                Appointment.start_at < t_end + timedelta(days=7))).all()
    days = [(start_14 + timedelta(days=i)).astimezone(TZ).date().isoformat() for i in range(14)]
    series = {d: 0 for d in days}
    for a in rows:
        d = utc(a.start_at).astimezone(TZ).date().isoformat()
        if d in series and a.status != "cancelled":
            series[d] += 1
    today = [a for a in rows if t_start <= utc(a.start_at) < t_end and a.status != "cancelled"]
    last7 = [a for a in rows if t_start - timedelta(days=7) <= utc(a.start_at) < t_start]
    members = db.scalars(select(User).where(User.hospital_id == h.id, User.role.in_(TEAM_ROLES), User.is_active.is_(True))).all()
    doctors = [m for m in members if m.role == "doctor"]
    no_hours = [d for d in doctors if not db.scalar(select(DoctorAvailability.id).where(DoctorAvailability.doctor_id == d.id))]
    by_dept: dict[str, int] = {}
    for a in rows:
        if a.status != "cancelled":
            by_dept[a.department.name] = by_dept.get(a.department.name, 0) + 1
    pending = db.scalar(select(func.count()).select_from(AccessToken).where(
        AccessToken.kind == "invite", AccessToken.hospital_id == h.id, AccessToken.used_at.is_(None), AccessToken.revoked.is_(False))) or 0
    setup = [
        {"key": "departments", "label": "Choose your departments", "done": len(h.departments) > 0},
        {"key": "doctors", "label": "Invite your doctors", "done": len(doctors) > 0},
        {"key": "hours", "label": "Set every doctor's hours", "done": bool(doctors) and not no_hours},
        {"key": "reception", "label": "Invite front-desk staff", "done": any(m.role == "reception" for m in members)},
        {"key": "emergency", "label": "Add the emergency phone number", "done": bool((h.emergency_phone or "").strip())},
    ]
    return {
        "hospital": {"id": h.id, "name": h.name, "city": h.city},
        "counts": {"doctors": len(doctors), "reception": sum(m.role == "reception" for m in members),
                   "departments": len(h.departments), "pending_invites": pending,
                   "today": len(today), "today_done": sum(a.status == "completed" for a in today),
                   "today_walk_in": sum((a.source or "") == "walk_in" for a in today),
                   "next_7_days": sum(1 for a in rows if utc(a.start_at) >= t_end and a.status in ("booked", "checked_in")),
                   "no_show_rate_7d": round(100 * sum(a.status == "no_show" for a in last7) / max(1, sum(a.status != "cancelled" for a in last7)))},
        "doctors_without_hours": [{"id": d.id, "name": d.name} for d in no_hours],
        "series": [{"date": d, "appointments": series[d]} for d in days],
        "by_department": sorted([{"name": k, "count": v} for k, v in by_dept.items()], key=lambda x: -x["count"])[:6],
        "setup": setup,
    }


# ---------------------------------------------------------------- public: invites & password reset

def _valid(db: Session, raw: str, kind: str) -> AccessToken:
    t = db.scalar(select(AccessToken).where(AccessToken.token_hash == _hash(raw), AccessToken.kind == kind))
    if not t or t.revoked or t.used_at:
        raise HTTPException(404, "This link is no longer valid. Ask for a new one.")
    if utc(t.expires_at) < _now():
        raise HTTPException(410, "This link has expired. Ask for a new one.")
    return t


@public.get("/invite/{token}")
def read_invite(token: str, db: Session = Depends(get_db)):
    t = _valid(db, token, "invite")
    out = _invite_out(db, t)
    return {k: out[k] for k in ("email", "name", "role", "hospital", "department", "expires_at")}


class AcceptIn(BaseModel):
    password: str = Field(min_length=8, max_length=128)
    name: str | None = Field(default=None, min_length=2, max_length=120)


@public.post("/invite/{token}/accept", response_model=TokenOut)
def accept_invite(token: str, data: AcceptIn, db: Session = Depends(get_db)):
    t = _valid(db, token, "invite")
    if db.scalar(select(User).where(func.lower(User.email) == t.email)):
        raise HTTPException(409, "An account with this email already exists. Log in instead.")
    u = User(email=t.email, password_hash=hash_password(data.password), name=(data.name or t.name or t.email).strip(),
             role=t.role or "reception", hospital_id=t.hospital_id,
             department_id=t.department_id if t.role == "doctor" else None,
             specialization=t.specialization if t.role == "doctor" else None,
             registration_number=t.registration_number if t.role == "doctor" else None,
             consent_version=settings.consent_version)
    db.add(u)
    t.used_at = _now()
    db.flush()
    audit(db, u, "accept_invite", detail=f"{u.role} hospital={u.hospital_id}")
    db.commit()
    db.refresh(u)
    return {"token": create_token(u), "user": u}


class ForgotIn(BaseModel):
    email: EmailStr


@public.post("/forgot")
def forgot(data: ForgotIn, db: Session = Depends(get_db)):
    """Always answers the same way, so it can't be used to find out who has an account."""
    email = data.email.lower()
    u = db.scalar(select(User).where(func.lower(User.email) == email, User.is_active.is_(True)))
    if u and not u.email.endswith("@patients.samai.local"):
        recent = db.scalar(select(AccessToken).where(AccessToken.kind == "reset", AccessToken.user_id == u.id,
                                                     AccessToken.created_at > _now() - timedelta(minutes=2)))
        if not recent:
            t, raw = _new_token(db, "reset", u.email, settings.reset_minutes, user_id=u.id)
            sent = send_email(u.email, "Reset your SAM AI password",
                              f"Hello {u.name},\n\nSomeone asked to reset your SAM AI password. If it was you, open this link "
                              f"(valid for {settings.reset_minutes} minutes):\n{_link('reset', raw)}\n\nIf it wasn't you, ignore this email.")
            if not sent:
                log.warning("Email not configured. Password reset link for %s: %s", u.email, _link("reset", raw))
            audit(db, u, "forgot_password", detail=f"emailed={sent}")
            db.commit()
    return {"ok": True, "email_enabled": email_enabled(),
            "message": "If an account exists for this email, we've sent a link to reset the password."}


@public.get("/reset/{token}")
def read_reset(token: str, db: Session = Depends(get_db)):
    t = _valid(db, token, "reset")
    return {"email": t.email, "expires_at": utc(t.expires_at).isoformat()}


class ResetIn(BaseModel):
    password: str = Field(min_length=8, max_length=128)


@public.post("/reset/{token}", response_model=TokenOut)
def do_reset(token: str, data: ResetIn, db: Session = Depends(get_db)):
    t = _valid(db, token, "reset")
    u = db.get(User, t.user_id) if t.user_id else None
    if not u or not u.is_active:
        raise HTTPException(404, "This link is no longer valid. Ask for a new one.")
    u.password_hash = hash_password(data.password)
    t.used_at = _now()
    # any other open reset links for this user stop working
    for other in db.scalars(select(AccessToken).where(AccessToken.kind == "reset", AccessToken.user_id == u.id, AccessToken.used_at.is_(None))):
        other.revoked = True
    audit(db, u, "reset_password_self")
    db.commit()
    db.refresh(u)
    return {"token": create_token(u), "user": u}

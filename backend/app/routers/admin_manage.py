"""Admin management: overview, hospitals and departments, users, audit log."""
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import routing
from ..db import get_db
from ..models import AccessToken, Appointment, AuditLog, Case, Department, Hospital, Prescription, User
from ..security import audit, hash_password, require_role
from .hospital import TZ, day_bounds, utc

router = APIRouter(prefix="/api/admin", tags=["admin"])
admin_only = require_role("admin")


def _count(db: Session, stmt) -> int:
    return db.scalar(stmt) or 0


# ---------------- Overview ----------------

@router.get("/overview")
def overview(user: User = Depends(admin_only), db: Session = Depends(get_db)):
    users_by_role = dict(db.execute(select(User.role, func.count()).where(User.is_active.is_(True)).group_by(User.role)).all())
    t_start, t_end = day_bounds(None)
    week_end = t_end + timedelta(days=7)
    open_cases = db.scalars(select(Case).where(Case.status.in_(("awaiting_review", "emergency")))).all()

    # Last 14 local days of consultations and appointments
    start_14 = t_start - timedelta(days=13)
    days = [(start_14 + timedelta(days=i)).astimezone(TZ).date().isoformat() for i in range(14)]
    cons = {d: 0 for d in days}
    appts = {d: 0 for d in days}
    for (created,) in db.execute(select(Case.created_at).where(Case.created_at >= start_14, Case.status != "records")):
        d = utc(created).astimezone(TZ).date().isoformat()
        if d in cons:
            cons[d] += 1
    for (st,) in db.execute(select(Appointment.start_at).where(Appointment.start_at >= start_14, Appointment.start_at < t_end,
                                                              Appointment.status != "cancelled")):
        d = utc(st).astimezone(TZ).date().isoformat()
        if d in appts:
            appts[d] += 1

    by_dept = db.execute(select(Department.name, func.count(Appointment.id)).join(Appointment, Appointment.department_id == Department.id)
                         .where(Appointment.status != "cancelled").group_by(Department.name)
                         .order_by(func.count(Appointment.id).desc()).limit(6)).all()

    recent = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(8)).all()
    names = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_({r.user_id for r in recent if r.user_id})))}

    return {
        "counts": {
            "patients": users_by_role.get("patient", 0),
            "doctors": users_by_role.get("doctor", 0),
            "reception": users_by_role.get("reception", 0),
            "hospitals": _count(db, select(func.count()).select_from(Hospital)),
            "appointments_today": _count(db, select(func.count()).select_from(Appointment).where(
                Appointment.start_at >= t_start, Appointment.start_at < t_end, Appointment.status != "cancelled")),
            "appointments_week": _count(db, select(func.count()).select_from(Appointment).where(
                Appointment.start_at >= t_end, Appointment.start_at < week_end, Appointment.status.in_(("booked", "checked_in")))),
            "open_cases": len(open_cases),
            "open_emergencies": sum(1 for c in open_cases if c.triage_level == "emergency"),
            "prescriptions": _count(db, select(func.count()).select_from(Prescription)),
            "doctors_without_hours": _count(db, select(func.count()).select_from(User).where(
                User.role == "doctor", User.is_active.is_(True),
                ~User.id.in_(select(func.distinct(_avail_doctor_id()))))),
        },
        "series": [{"date": d, "consultations": cons[d], "appointments": appts[d]} for d in days],
        "by_department": [{"name": n, "count": c} for n, c in by_dept],
        "recent_activity": [{"id": r.id, "action": r.action, "user": names.get(r.user_id), "detail": r.detail,
                             "case_id": r.case_id, "at": r.created_at} for r in recent],
    }


def _avail_doctor_id():
    from ..models import DoctorAvailability
    return DoctorAvailability.doctor_id


# ---------------- Hospitals ----------------

@router.get("/department-types")
def department_types(user: User = Depends(admin_only)):
    return [{"code": c, "name": n} for c, (n, _) in routing.DEPARTMENTS.items() if c != "emergency"]


@router.get("/hospitals")
def list_hospitals(user: User = Depends(admin_only), db: Session = Depends(get_db)):
    t_start, t_end = day_bounds(None)
    out = []
    for h in db.scalars(select(Hospital).order_by(Hospital.name)):
        doctors = db.scalars(select(User).where(User.role == "doctor", User.hospital_id == h.id)).all()
        out.append({
            "id": h.id, "name": h.name, "city": h.city, "address": h.address, "emergency_phone": h.emergency_phone,
            "departments": [{"id": d.id, "code": d.code, "name": d.name,
                             "doctors": sum(1 for x in doctors if x.department_id == d.id and x.is_active)} for d in h.departments],
            "doctors": sum(1 for x in doctors if x.is_active),
            "reception": _count(db, select(func.count()).select_from(User).where(User.role == "reception", User.hospital_id == h.id)),
            "admins": [{"id": a.id, "name": a.name, "email": a.email, "is_active": a.is_active} for a in db.scalars(
                select(User).where(User.role == "hospital_admin", User.hospital_id == h.id))],
            "pending_invites": _count(db, select(func.count()).select_from(AccessToken).where(
                AccessToken.kind == "invite", AccessToken.hospital_id == h.id, AccessToken.used_at.is_(None), AccessToken.revoked.is_(False))),
            "appointments_today": _count(db, select(func.count()).select_from(Appointment).where(
                Appointment.hospital_id == h.id, Appointment.start_at >= t_start, Appointment.start_at < t_end,
                Appointment.status != "cancelled")),
        })
    return out


class HospitalUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    city: str | None = Field(default=None, max_length=80)
    address: str | None = None
    emergency_phone: str | None = Field(default=None, max_length=40)


@router.patch("/hospitals/{hid}")
def update_hospital(hid: int, data: HospitalUpdate, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    h = db.get(Hospital, hid)
    if not h:
        raise HTTPException(404, "Hospital not found")
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(h, k, v.strip() if isinstance(v, str) else v)
    audit(db, user, "update_hospital", detail=h.name)
    db.commit()
    return {"ok": True}


class DeptIn(BaseModel):
    code: str


@router.post("/hospitals/{hid}/departments")
def add_department(hid: int, data: DeptIn, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    h = db.get(Hospital, hid)
    if not h:
        raise HTTPException(404, "Hospital not found")
    if data.code not in routing.DEPARTMENTS or data.code == "emergency":
        raise HTTPException(400, "Unknown department")
    if any(d.code == data.code for d in h.departments):
        raise HTTPException(400, "This hospital already has that department")
    db.add(Department(hospital_id=h.id, code=data.code, name=routing.DEPARTMENTS[data.code][0]))
    audit(db, user, "add_department", detail=f"{h.name}: {data.code}")
    db.commit()
    return {"ok": True}


@router.delete("/departments/{did}")
def remove_department(did: int, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    d = db.get(Department, did)
    if not d:
        raise HTTPException(404, "Department not found")
    if db.scalar(select(User.id).where(User.department_id == d.id)) or db.scalar(select(Appointment.id).where(Appointment.department_id == d.id)):
        raise HTTPException(409, "Move its doctors and appointments first; this department is in use")
    audit(db, user, "remove_department", detail=d.name)
    db.delete(d)
    db.commit()
    return {"ok": True}


# ---------------- Users ----------------

def _user_row(db: Session, u: User) -> dict:
    hospital = db.get(Hospital, u.hospital_id) if u.hospital_id else None
    dept = db.get(Department, u.department_id) if u.department_id else None
    row = {
        "id": u.id, "name": u.name, "email": u.email, "role": u.role, "is_active": u.is_active,
        "created_at": u.created_at, "photo_url": u.photo_url, "specialization": u.specialization,
        "registration_number": u.registration_number, "hospital_id": u.hospital_id, "department_id": u.department_id,
        "hospital": hospital.name if hospital else None, "department": dept.name if dept else None,
        "age": u.age, "sex": u.sex,
    }
    if u.role == "patient":
        row["cases"] = _count(db, select(func.count()).select_from(Case).where(Case.patient_id == u.id, Case.status != "records"))
        row["appointments"] = _count(db, select(func.count()).select_from(Appointment).where(Appointment.patient_id == u.id))
    if u.role == "doctor":
        from ..models import DoctorAvailability
        row["has_hours"] = bool(db.scalar(select(DoctorAvailability.id).where(DoctorAvailability.doctor_id == u.id)))
        row["upcoming"] = _count(db, select(func.count()).select_from(Appointment).where(
            Appointment.doctor_id == u.id, Appointment.status.in_(("booked", "checked_in")),
            Appointment.start_at >= datetime.now(timezone.utc)))
    return row


@router.get("/users")
def list_users(role: str | None = None, q: str | None = None, hospital_id: int | None = None, active: bool | None = None,
               user: User = Depends(admin_only), db: Session = Depends(get_db)):
    stmt = select(User)
    if role:
        stmt = stmt.where(User.role.in_(role.split(",")))
    if hospital_id:
        stmt = stmt.where(User.hospital_id == hospital_id)
    if active is not None:
        stmt = stmt.where(User.is_active.is_(active))
    if q:
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(User.name).like(like), func.lower(User.email).like(like)))
    rows = db.scalars(stmt.order_by(User.created_at.desc()).limit(300)).all()
    return [_user_row(db, u) for u in rows]


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    is_active: bool | None = None
    hospital_id: int | None = None
    department_id: int | None = None
    specialization: str | None = None
    registration_number: str | None = None


@router.patch("/users/{uid}")
def update_user(uid: int, data: UserUpdate, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    patch = data.model_dump(exclude_unset=True)
    if u.id == user.id and patch.get("is_active") is False:
        raise HTTPException(400, "You can't deactivate your own account")
    if "department_id" in patch and patch["department_id"]:
        dept = db.get(Department, patch["department_id"])
        hid = patch.get("hospital_id", u.hospital_id)
        if not dept or dept.hospital_id != hid:
            raise HTTPException(400, "That department doesn't belong to the chosen hospital")
    if "hospital_id" in patch and patch["hospital_id"] and not db.get(Hospital, patch["hospital_id"]):
        raise HTTPException(404, "Hospital not found")
    if "hospital_id" in patch and patch["hospital_id"] != u.hospital_id and "department_id" not in patch:
        patch["department_id"] = None  # moving hospitals clears the old department
    for k, v in patch.items():
        setattr(u, k, v)
    audit(db, user, "update_user", detail=f"user={u.id} {sorted(patch)}")
    db.commit()
    return _user_row(db, u)


@router.post("/users/{uid}/reset-password")
def reset_password(uid: int, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Sets a one-time temporary password and returns it once. Share it privately."""
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    temp = secrets.token_urlsafe(9)
    u.password_hash = hash_password(temp)
    audit(db, user, "reset_password", detail=f"user={u.id}")
    db.commit()
    return {"temporary_password": temp}


class StaffCreate(BaseModel):
    role: str = Field(pattern="^(reception|admin)$")
    email: EmailStr
    password: str = Field(min_length=8)
    name: str = Field(min_length=2)
    hospital_id: int | None = None


@router.post("/staff")
def create_staff(data: StaffCreate, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    if db.scalar(select(User).where(User.email == data.email.lower())):
        raise HTTPException(400, "Email already exists")
    if data.role == "reception" and (not data.hospital_id or not db.get(Hospital, data.hospital_id)):
        raise HTTPException(400, "Reception staff need a hospital")
    u = User(email=data.email.lower(), password_hash=hash_password(data.password), name=data.name, role=data.role,
             hospital_id=data.hospital_id if data.role == "reception" else None)
    db.add(u)
    db.flush()
    audit(db, user, "create_staff", detail=f"{data.role} {data.email}")
    db.commit()
    return _user_row(db, u)


# ---------------- Audit log ----------------

@router.get("/audit")
def audit_log(action: str | None = None, user_id: int | None = None, limit: int = 100,
              user: User = Depends(admin_only), db: Session = Depends(get_db)):
    stmt = select(AuditLog).order_by(AuditLog.id.desc()).limit(max(1, min(limit, 500)))
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if user_id:
        stmt = stmt.where(AuditLog.user_id == user_id)
    rows = db.scalars(stmt).all()
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_({r.user_id for r in rows if r.user_id})))}
    actions = [a for (a,) in db.execute(select(AuditLog.action).distinct().order_by(AuditLog.action))]
    return {
        "actions": actions,
        "items": [{"id": r.id, "action": r.action, "detail": r.detail, "case_id": r.case_id, "at": r.created_at,
                   "user": ({"id": users[r.user_id].id, "name": users[r.user_id].name, "role": users[r.user_id].role}
                            if r.user_id in users else None)} for r in rows],
    }

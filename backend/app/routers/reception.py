"""Front desk (reception): today's board, walk-in registration, booking on behalf of
patients, check-in, rescheduling, token slips and the waiting-room queue screen.

Reception staff see only their own hospital. Admins pass hospital_id."""
from __future__ import annotations

import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import routing, triage
from ..config import settings
from ..db import get_db
from ..models import Appointment, Department, DoctorAvailability, DoctorLeave, Hospital, User
from ..notify import notify
from ..security import audit, hash_password, require_role
from .hospital import (
    TZ, WAITING, _dept_for, _doctors_with_slots, appointment_out, day_bounds, doctor_slots, next_available, parse_day, queue_changed, utc,
)

router = APIRouter(prefix="/api/reception", tags=["reception"])
desk = require_role("reception", "hospital_admin", "admin")
LATE_AFTER = timedelta(minutes=15)


def _hospital(db: Session, user: User, hospital_id: int | None) -> Hospital:
    hid = user.hospital_id if user.role in ("reception", "hospital_admin") else hospital_id
    if not hid and user.role == "admin":
        hid = db.scalar(select(Hospital.id).order_by(Hospital.id))
    h = db.get(Hospital, hid) if hid else None
    if not h:
        raise HTTPException(400, "No hospital linked to this account")
    return h


def _own_appt(db: Session, user: User, appt_id: int) -> Appointment:
    a = db.get(Appointment, appt_id)
    if not a or (user.role in ("reception", "hospital_admin") and a.hospital_id != user.hospital_id):
        raise HTTPException(404, "Appointment not found")
    return a


def _initials(name: str) -> str:
    parts = [p for p in re.split(r"\s+", name.strip()) if p]
    return " ".join(p[0].upper() + "." for p in parts[:2]) or "—"


def _dept_name(db: Session, dept_id: int | None) -> str | None:
    d = db.get(Department, dept_id) if dept_id else None
    return d.name if d else None


def _hours(db: Session, doctor_id: int, weekday: int) -> list[str]:
    rows = db.scalars(select(DoctorAvailability).where(DoctorAvailability.doctor_id == doctor_id,
                                                       DoctorAvailability.weekday == weekday).order_by(DoctorAvailability.start)).all()
    return [f"{r.start}–{r.end}" for r in rows]


# ---------------------------------------------------------------- today's board

@router.get("/summary")
def summary(date: str | None = None, hospital_id: int | None = None, user: User = Depends(desk), db: Session = Depends(get_db)):
    h = _hospital(db, user, hospital_id)
    day = parse_day(date)
    start, end = day_bounds(day.isoformat())
    rows = db.scalars(select(Appointment).where(Appointment.hospital_id == h.id, Appointment.start_at >= start,
                                                Appointment.start_at < end).order_by(Appointment.start_at, Appointment.id)).all()
    now = datetime.now(timezone.utc)
    counts = {k: 0 for k in ("booked", "checked_in", "in_consultation", "completed", "no_show", "cancelled")}
    for a in rows:
        counts[a.status] = counts.get(a.status, 0) + 1
    live = [a for a in rows if a.status != "cancelled"]

    doctors = db.scalars(select(User).where(User.role == "doctor", User.is_active.is_(True), User.hospital_id == h.id)
                         .order_by(User.name)).all()
    board = []
    for d in doctors:
        mine = [a for a in live if a.doctor_id == d.id]
        tokens = {a.id: i for i, a in enumerate(mine, start=1)}
        serving = next((a for a in mine if a.status == "in_consultation"), None)
        waiting = [a for a in mine if a.status in WAITING]
        checked = [a for a in waiting if a.status == "checked_in"]
        nxt = (checked or waiting or [None])[0]
        waits = [(utc(a.started_at) - utc(a.checked_in_at)).total_seconds() / 60 for a in mine
                 if a.started_at and a.checked_in_at and a.started_at > a.checked_in_at]
        on_leave = bool(db.scalar(select(DoctorLeave).where(DoctorLeave.doctor_id == d.id, DoctorLeave.date == day.isoformat())))
        board.append({
            "id": d.id, "name": d.name, "specialization": d.specialization,
            "department": _dept_name(db, d.department_id), "department_id": d.department_id,
            "photo_url": f"/api/doctors/{d.id}/photo?v={d.photo_version}" if d.photo_path else None,
            "on_leave": on_leave, "hours": [] if on_leave else _hours(db, d.id, day.weekday()),
            "total": len(mine), "waiting": len(waiting), "checked_in": len(checked),
            "done": sum(a.status == "completed" for a in mine), "no_show": sum(a.status == "no_show" for a in mine),
            "free_slots": 0 if on_leave else len(doctor_slots(db, d, day)),
            "now_serving": {"token": tokens[serving.id], "patient": serving.patient.name, "appt_id": serving.id} if serving else None,
            "next": {"token": tokens[nxt.id], "patient": nxt.patient.name, "appt_id": nxt.id, "status": nxt.status} if nxt else None,
            "avg_wait_min": round(sum(waits) / len(waits)) if waits else None,
        })

    board.sort(key=lambda d: (d["on_leave"] or not d["hours"], d["name"]))
    late = [appointment_out(a, db, room=False) for a in live
            if a.status == "booked" and a.mode == "in_person" and utc(a.start_at) + LATE_AFTER < now]
    return {
        "date": day.isoformat(), "hospital": {"id": h.id, "name": h.name, "emergency_phone": h.emergency_phone},
        "counts": {**counts, "total": len(live), "walk_in": sum((a.source or "") == "walk_in" for a in live),
                   "video": sum(a.mode == "video" for a in live)},
        "doctors": board, "late": late,
        "departments": [{"id": dp.id, "code": dp.code, "name": dp.name} for dp in h.departments],
    }


# ---------------------------------------------------------------- patients

PHONE_RE = re.compile(r"^(\+91[\s-]?)?[6-9]\d{9}$")


def _norm_phone(p: str | None) -> str | None:
    if not p:
        return None
    digits = re.sub(r"\D", "", p)
    return digits[-10:] if len(digits) >= 10 else digits


def _patient_out(db: Session, u: User) -> dict:
    now = datetime.now(timezone.utc)
    nxt = db.scalar(select(Appointment).where(Appointment.patient_id == u.id, Appointment.status.in_(WAITING),
                                              Appointment.start_at >= now - timedelta(hours=12)).order_by(Appointment.start_at))
    visits = db.scalar(select(func.count()).select_from(Appointment).where(Appointment.patient_id == u.id,
                                                                            Appointment.status == "completed")) or 0
    return {"id": u.id, "name": u.name, "phone": u.phone, "email": None if u.email.endswith("@patients.samai.local") else u.email,
            "age": u.age, "sex": u.sex, "allergies": u.allergies, "conditions": u.conditions, "medications": u.medications,
            "visits": visits, "next_appointment": appointment_out(nxt, db, room=False) if nxt else None}


@router.get("/patients")
def search_patients(q: str = "", user: User = Depends(desk), db: Session = Depends(get_db)):
    q = q.strip()
    if len(q) < 2:
        return []
    like = f"%{q}%"
    digits = re.sub(r"\D", "", q)
    conds = [User.name.ilike(like), User.email.ilike(like)]
    if len(digits) >= 4:
        conds.append(User.phone.like(f"%{digits}%"))
    rows = db.scalars(select(User).where(User.role == "patient", User.is_active.is_(True), or_(*conds))
                      .order_by(User.name).limit(15)).all()
    audit(db, user, "reception_search", detail=f"q_len={len(q)} hits={len(rows)}")
    db.commit()
    return [_patient_out(db, u) for u in rows]


class NewPatient(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str
    age: int | None = Field(default=None, ge=0, le=120)
    sex: str | None = Field(default=None, pattern="^(male|female|other)$")
    allergies: str | None = Field(default=None, max_length=500)
    conditions: str | None = Field(default=None, max_length=500)
    consent_given: bool

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        if not PHONE_RE.match(v.strip().replace(" ", "")):
            raise ValueError("Enter a valid 10-digit Indian mobile number")
        return _norm_phone(v)  # type: ignore[return-value]


@router.post("/patients")
def register_patient(data: NewPatient, user: User = Depends(desk), db: Session = Depends(get_db)):
    """Register a walk-in patient at the desk. They can claim the account online later."""
    if not data.consent_given:
        raise HTTPException(400, "The patient must agree to the consent terms before registration")
    dup = db.scalar(select(User).where(User.role == "patient", User.phone == data.phone))
    if dup:
        raise HTTPException(409, f"A patient with this phone already exists: {dup.name} (#{dup.id})")
    u = User(email=f"walkin.{uuid.uuid4().hex[:12]}@patients.samai.local",
             password_hash=hash_password(secrets.token_urlsafe(24)), name=data.name.strip(), role="patient",
             phone=data.phone, age=data.age, sex=data.sex, allergies=data.allergies, conditions=data.conditions,
             consent_version=settings.consent_version, research_consent=False, claimed=False)
    db.add(u)
    db.flush()
    audit(db, user, "register_walkin_patient", detail=f"patient={u.id} consent=desk")
    db.commit()
    db.refresh(u)
    return _patient_out(db, u)


class PatientEdit(BaseModel):
    phone: str | None = None
    age: int | None = Field(default=None, ge=0, le=120)
    sex: str | None = Field(default=None, pattern="^(male|female|other)$")
    allergies: str | None = Field(default=None, max_length=500)
    conditions: str | None = Field(default=None, max_length=500)


@router.get("/patients/{patient_id}")
def patient_detail(patient_id: int, user: User = Depends(desk), db: Session = Depends(get_db)):
    u = db.get(User, patient_id)
    if not u or u.role != "patient":
        raise HTTPException(404, "Patient not found")
    rows = db.scalars(select(Appointment).where(Appointment.patient_id == u.id).order_by(Appointment.start_at.desc()).limit(30)).all()
    if user.role in ("reception", "hospital_admin"):
        rows = [a for a in rows if a.hospital_id == user.hospital_id]
    audit(db, user, "reception_view_patient", detail=f"patient={u.id}")
    db.commit()
    return {**_patient_out(db, u), "appointments": [appointment_out(a, db, room=False) for a in rows]}


@router.patch("/patients/{patient_id}")
def edit_patient(patient_id: int, data: PatientEdit, user: User = Depends(desk), db: Session = Depends(get_db)):
    u = db.get(User, patient_id)
    if not u or u.role != "patient":
        raise HTTPException(404, "Patient not found")
    patch = data.model_dump(exclude_unset=True)
    if "phone" in patch and patch["phone"]:
        if not PHONE_RE.match(patch["phone"].strip().replace(" ", "")):
            raise HTTPException(422, "Enter a valid 10-digit Indian mobile number")
        patch["phone"] = _norm_phone(patch["phone"])
    for k, v in patch.items():
        setattr(u, k, v)
    audit(db, user, "reception_edit_patient", detail=f"patient={u.id} fields={','.join(patch)}")
    db.commit()
    return _patient_out(db, u)


# ---------------------------------------------------------------- routing & booking

class RouteIn(BaseModel):
    reason: str = Field(min_length=3, max_length=2000)
    age: int | None = None
    date: str | None = None
    hospital_id: int | None = None


@router.post("/route")
def route(data: RouteIn, user: User = Depends(desk), db: Session = Depends(get_db)):
    h = _hospital(db, user, data.hospital_id)
    r = routing.route(data.reason, data.age)
    if r["department_code"] == "emergency":
        return {**r, "department": None, "doctors": [], "hospital_emergency_phone": h.emergency_phone}
    dept = _dept_for(h, r["department_code"])
    return {**r, "department": {"id": dept.id, "name": dept.name} if dept else None,
            "doctors": _doctors_with_slots(db, h.id, dept.id, parse_day(data.date)) if dept else []}


class DeskBook(BaseModel):
    patient_id: int
    doctor_id: int
    reason: str = Field(min_length=2, max_length=2000)
    start_at: datetime | None = None   # a free slot; leave empty with walk_in=True for the next free one today
    walk_in: bool = False
    overflow: bool = False             # walk-in with no free slot: add at the end of today's queue
    source: str = Field(default="walk_in", pattern="^(walk_in|phone)$")
    mode: str = Field(default="in_person", pattern="^(in_person|video)$")
    check_in: bool = False


@router.post("/appointments")
def desk_book(data: DeskBook, user: User = Depends(desk), db: Session = Depends(get_db)):
    patient = db.get(User, data.patient_id)
    doctor = db.get(User, data.doctor_id)
    if not patient or patient.role != "patient":
        raise HTTPException(404, "Patient not found")
    if not doctor or doctor.role != "doctor" or not doctor.department_id:
        raise HTTPException(404, "Doctor not found")
    if user.role in ("reception", "hospital_admin") and doctor.hospital_id != user.hospital_id:
        raise HTTPException(404, "Doctor not found in your hospital")
    hits = triage.active_hits(triage.check_text(data.reason))
    if triage.level_from_hits(hits) == "emergency":
        raise HTTPException(409, "Emergency warning signs: " + ", ".join(h.label for h in hits)
                            + ". Send the patient to the emergency department now. Don't book an OPD slot.")

    today = datetime.now(TZ).date()
    if data.start_at is not None:
        start = utc(data.start_at)
        if start not in doctor_slots(db, doctor, start.astimezone(TZ).date()):
            raise HTTPException(409, "That slot is no longer free. Pick another time.")
    elif data.walk_in:
        free = doctor_slots(db, doctor, today)
        if free:
            start = free[0]
        elif data.overflow:
            on_leave = db.scalar(select(DoctorLeave).where(DoctorLeave.doctor_id == doctor.id, DoctorLeave.date == today.isoformat()))
            if on_leave or not _hours(db, doctor.id, today.weekday()):
                raise HTTPException(409, f"{doctor.name} is not working today. Choose another doctor.")
            s, e = day_bounds(today.isoformat())
            last = db.scalar(select(func.max(Appointment.start_at)).where(
                Appointment.doctor_id == doctor.id, Appointment.status != "cancelled",
                Appointment.start_at >= s, Appointment.start_at < e))
            base = max(utc(last) if last else datetime.now(timezone.utc), datetime.now(timezone.utc))
            start = (base + timedelta(minutes=1)).replace(second=0, microsecond=0)
        else:
            nxt = next_available(db, doctor, today)
            raise HTTPException(409, f"{doctor.name} has no free slot left today."
                                + (f" Next free day: {nxt}." if nxt else "") + " You can add the patient at the end of today's queue.")
    else:
        raise HTTPException(400, "Pick a slot, or book as a walk-in")

    a = Appointment(hospital_id=doctor.hospital_id, department_id=doctor.department_id, doctor_id=doctor.id,
                    patient_id=patient.id, start_at=start, reason=data.reason, mode=data.mode, source=data.source,
                    booked_by_id=user.id, triage_level=triage.level_from_hits(hits),
                    routing={"booked_at_desk_by": user.name})
    if data.check_in:
        a.status, a.checked_in_at = "checked_in", datetime.now(timezone.utc)
    db.add(a)
    db.flush()
    when = start.astimezone(TZ).strftime("%a %d %b, %I:%M %p")
    notify(db, doctor.id, f"New {'walk-in' if data.source == 'walk_in' else 'phone'} booking: {patient.name}", f"{when}. {data.reason[:100]}",
           "/doctor/appointments", "booking")
    notify(db, patient.id, f"Appointment booked with {doctor.name}", when, "/hospital", "booking")
    queue_changed(db, a)
    audit(db, user, "desk_book", detail=f"appt={a.id} patient={patient.id} doctor={doctor.id} src={data.source}")
    db.commit()
    db.refresh(a)
    return appointment_out(a, db, room=False)


class Reschedule(BaseModel):
    start_at: datetime
    doctor_id: int | None = None


@router.post("/appointments/{appt_id}/reschedule")
def reschedule(appt_id: int, data: Reschedule, user: User = Depends(desk), db: Session = Depends(get_db)):
    a = _own_appt(db, user, appt_id)
    if a.status not in WAITING:
        raise HTTPException(409, "Only waiting appointments can be moved")
    doctor = db.get(User, data.doctor_id or a.doctor_id)
    if not doctor or doctor.role != "doctor" or doctor.hospital_id != a.hospital_id:
        raise HTTPException(404, "Doctor not found in this hospital")
    start = utc(data.start_at)
    if start not in doctor_slots(db, doctor, start.astimezone(TZ).date()):
        raise HTTPException(409, "That slot is no longer free. Pick another time.")
    old_doc, old_when = a.doctor_id, utc(a.start_at).astimezone(TZ).strftime("%a %d %b, %I:%M %p")
    a.start_at, a.doctor_id, a.department_id = start, doctor.id, doctor.department_id
    a.status, a.checked_in_at, a.next_alert_at = "booked", None, None
    queue_changed(db, a)
    when = start.astimezone(TZ).strftime("%a %d %b, %I:%M %p")
    notify(db, a.patient_id, "Your appointment was moved", f"New time: {when} with {doctor.name}", "/hospital")
    notify(db, doctor.id, f"Appointment moved: {a.patient.name}", when, "/doctor/appointments", "booking")
    if old_doc != doctor.id:
        notify(db, old_doc, f"Appointment moved away: {a.patient.name}", old_when, "/doctor/appointments")
    audit(db, user, "desk_reschedule", detail=f"appt={a.id} -> {start.isoformat()} doctor={doctor.id}")
    db.commit()
    db.refresh(a)
    return appointment_out(a, db, room=False)


@router.get("/appointments/{appt_id}/slip")
def slip(appt_id: int, user: User = Depends(desk), db: Session = Depends(get_db)):
    a = _own_appt(db, user, appt_id)
    out = appointment_out(a, db, room=False)
    out["hospital"].update({"address": a.hospital.address, "city": a.hospital.city, "emergency_phone": a.hospital.emergency_phone})
    return out


# ---------------------------------------------------------------- waiting-room screen

@router.get("/display")
def display(hospital_id: int | None = None, user: User = Depends(desk), db: Session = Depends(get_db)):
    """What the waiting-room TV shows. Initials only, never full names or reasons."""
    h = _hospital(db, user, hospital_id)
    start, end = day_bounds(None)
    rows = db.scalars(select(Appointment).where(Appointment.hospital_id == h.id, Appointment.start_at >= start,
                                                Appointment.start_at < end, Appointment.status != "cancelled",
                                                Appointment.mode == "in_person").order_by(Appointment.start_at, Appointment.id)).all()
    out = []
    for d in db.scalars(select(User).where(User.role == "doctor", User.is_active.is_(True), User.hospital_id == h.id).order_by(User.name)):
        mine = [a for a in rows if a.doctor_id == d.id]
        if not mine:
            continue
        tokens = {a.id: i for i, a in enumerate(mine, start=1)}
        serving = next((a for a in mine if a.status == "in_consultation"), None)
        queue = [a for a in mine if a.status == "checked_in"] + [a for a in mine if a.status == "booked"]
        out.append({"doctor": d.name, "department": _dept_name(db, d.department_id) or "",
                    "now_serving": tokens[serving.id] if serving else None,
                    "now_initials": _initials(serving.patient.name) if serving else None,
                    "next": [{"token": tokens[a.id], "initials": _initials(a.patient.name), "here": a.status == "checked_in"} for a in queue[:4]],
                    "waiting": len(queue)})
    return {"hospital": h.name, "updated_at": datetime.now(timezone.utc).isoformat(), "doctors": out}

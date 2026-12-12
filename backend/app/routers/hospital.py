"""Hospital version: symptom-based department routing, doctor slots, appointments,
reception dashboard."""
from datetime import date as date_cls
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import routing, triage
from ..notify import notify
from ..config import settings
from ..db import get_db
from ..models import Appointment, Case, Department, DoctorAvailability, DoctorLeave, Hospital, User
from ..security import audit, current_user, require_consent, require_role

router = APIRouter(prefix="/api", tags=["hospital"])
TZ = ZoneInfo(settings.hospital_tz)
staff_only = require_role("reception", "hospital_admin", "admin")


# ---------- helpers ----------

def utc(dt: datetime) -> datetime:
    """SQLite returns naive datetimes; we always store UTC."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def parse_day(day: str | None) -> date_cls:
    if not day:
        return datetime.now(TZ).date()
    try:
        return date_cls.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "date must be YYYY-MM-DD")


def day_bounds(day: str | None) -> tuple[datetime, datetime]:
    d = parse_day(day)
    start = datetime.combine(d, time.min, TZ).astimezone(timezone.utc)
    return start, start + timedelta(days=1)


def _hm(s: str) -> time:
    h, m = s.split(":")
    return time(int(h), int(m))


def doctor_slots(db: Session, doctor: User, day: date_cls, include_taken: bool = False) -> list[datetime] | list[dict]:
    """Slot start times (UTC) for one doctor on one local day, from the hours the
    doctor set in "My availability", minus leave days, booked slots and past times.
    With include_taken=True returns [{start, taken}] for the doctor's own preview."""
    if db.scalar(select(DoctorLeave).where(DoctorLeave.doctor_id == doctor.id, DoctorLeave.date == day.isoformat())):
        return []
    windows = db.scalars(select(DoctorAvailability).where(
        DoctorAvailability.doctor_id == doctor.id, DoctorAvailability.weekday == day.weekday())
        .order_by(DoctorAvailability.start)).all()
    if not windows:
        return []

    day_start, day_end = day_bounds(day.isoformat())
    taken = {
        utc(a.start_at) for a in db.scalars(select(Appointment).where(
            Appointment.doctor_id == doctor.id, Appointment.status != "cancelled",
            Appointment.start_at >= day_start, Appointment.start_at < day_end))
    }
    now = datetime.now(timezone.utc) + timedelta(minutes=10)  # no booking in the next 10 minutes
    out: list = []
    seen: set[datetime] = set()
    for w in windows:
        t, end = datetime.combine(day, _hm(w.start), TZ), datetime.combine(day, _hm(w.end), TZ)
        step = timedelta(minutes=w.slot_minutes or 15)
        while t + step <= end:
            tu = t.astimezone(timezone.utc)
            if tu > now and tu not in seen:
                seen.add(tu)
                if include_taken:
                    out.append({"start": tu.isoformat(), "taken": tu in taken})
                elif tu not in taken:
                    out.append(tu)
            t += step
    return out


def next_available(db: Session, doctor: User, after: date_cls, days: int = 21) -> str | None:
    for i in range(1, days + 1):
        d = after + timedelta(days=i)
        if doctor_slots(db, doctor, d):
            return d.isoformat()
    return None


ACTIVE = ("booked", "checked_in", "in_consultation", "completed", "no_show")
WAITING = ("booked", "checked_in")


def _same_day_rows(db: Session, a: Appointment) -> list[Appointment]:
    local_day = utc(a.start_at).astimezone(TZ).date().isoformat()
    start, end = day_bounds(local_day)
    return db.scalars(select(Appointment).where(
        Appointment.doctor_id == a.doctor_id, Appointment.status != "cancelled",
        Appointment.start_at >= start, Appointment.start_at < end).order_by(Appointment.start_at, Appointment.id)).all()


def token_for(db: Session, a: Appointment) -> int | None:
    """OPD token = position in the doctor's day, by slot time (cancelled ones don't count)."""
    if a.status == "cancelled":
        return None
    for i, row in enumerate(_same_day_rows(db, a), start=1):
        if row.id == a.id:
            return i
    return None


def queue_for(db: Session, a: Appointment) -> dict | None:
    """Live queue for a waiting patient: who is with the doctor now and how many are ahead."""
    if a.status not in WAITING:
        return None
    rows = _same_day_rows(db, a)
    tokens = {r.id: i for i, r in enumerate(rows, start=1)}
    serving = next((r for r in rows if r.status == "in_consultation"), None)
    ahead = sum(1 for r in rows if r.status in WAITING + ("in_consultation",) and tokens[r.id] < tokens[a.id])
    return {"now_serving": tokens[serving.id] if serving else None, "ahead": ahead}


def where_to_go(doctor: User, dept: Department | None) -> str:
    if doctor.room:
        return doctor.room
    return f"the {dept.name} OPD" if dept else "the OPD"


def queue_changed(db: Session, a: Appointment) -> None:
    """Call (before commit) after anything that moves a doctor's queue. Pushes a live
    refresh to everyone waiting in that queue, and sends a one-time "You're next" alert
    to the first person waiting, once the doctor has started seeing patients that day."""
    from ..live import touch

    db.flush()
    rows = _same_day_rows(db, a)
    if not rows:
        return
    for r in rows:
        if r.status in WAITING + ("in_consultation",):
            touch(db, r.patient_id)
    local_day = utc(a.start_at).astimezone(TZ).date()
    if local_day != datetime.now(TZ).date():
        return
    started = any(r.status in ("in_consultation", "completed", "no_show") for r in rows)
    waiting = [r for r in rows if r.status in WAITING]
    if not started or not waiting:
        return
    first = waiting[0]
    if first.next_alert_at or first.mode == "video":
        return
    tokens = {r.id: i for i, r in enumerate(rows, start=1)}
    first.next_alert_at = datetime.now(timezone.utc)
    notify(db, first.patient_id, f"You're next with {first.doctor.name}",
           f"Token {tokens[first.id]}. Please wait near {where_to_go(first.doctor, first.department)}.", "/hospital", "next")


def appointment_out(a: Appointment, db: Session | None = None, staff: bool = False, room: bool = True) -> dict:
    rx = None
    if db is not None and a.status == "completed":
        from ..models import Prescription
        rx = db.scalar(select(Prescription.id).where(Prescription.appointment_id == a.id))
    out = {
        "id": a.id, "start_at": utc(a.start_at).isoformat(), "status": a.status, "reason": a.reason,
        "triage_level": a.triage_level, "routing": a.routing, "case_id": a.case_id,
        "mode": a.mode, "video_active": a.video_active,
        "video_room": a.video_room if room else None,
        "token": token_for(db, a) if db is not None else None,
        "queue": queue_for(db, a) if db is not None else None,
        "started_at": a.started_at.isoformat() if a.started_at else None,
        "completed_at": a.completed_at.isoformat() if a.completed_at else None,
        "diagnosis": a.diagnosis, "patient_advice": a.patient_advice, "prescription_id": rx,
        "source": a.source or "online", "checked_in_at": utc(a.checked_in_at).isoformat() if a.checked_in_at else None,
        "room": a.doctor.room,
        "hospital": {"id": a.hospital.id, "name": a.hospital.name},
        "department": {"id": a.department.id, "name": a.department.name},
        "doctor": {"id": a.doctor.id, "name": a.doctor.name, "specialization": a.doctor.specialization,
                   "photo_url": f"/api/doctors/{a.doctor.id}/photo?v={a.doctor.photo_version}" if a.doctor.photo_path else None},
        "patient": {"id": a.patient.id, "name": a.patient.name, "age": a.patient.age, "sex": a.patient.sex},
    }
    if staff:
        out["visit_notes"] = a.visit_notes
        out["patient"].update({"allergies": a.patient.allergies, "conditions": a.patient.conditions,
                               "medications": a.patient.medications})
    return out


def _dept_for(hospital: Hospital, code: str) -> Department | None:
    by_code = {d.code: d for d in hospital.departments}
    return by_code.get(code) or by_code.get("general_medicine")


# ---------- public (logged-in) ----------

@router.get("/hospitals")
def list_hospitals(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [{"id": h.id, "name": h.name, "city": h.city, "address": h.address, "emergency_phone": h.emergency_phone,
             "departments": [{"id": d.id, "code": d.code, "name": d.name} for d in h.departments]}
            for h in db.scalars(select(Hospital).order_by(Hospital.name))]


class RouteIn(BaseModel):
    hospital_id: int
    symptoms: str = Field(min_length=3, max_length=2000)
    date: str | None = None


@router.post("/hospitals/route")
def route_patient(data: RouteIn, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    hospital = db.get(Hospital, data.hospital_id)
    if not hospital:
        raise HTTPException(404, "Hospital not found")
    result = routing.route(data.symptoms, user.age)
    audit(db, user, "route_patient", detail=f"h={hospital.id} -> {result['department_code']}")
    db.commit()
    if result["department_code"] == "emergency":
        return {**result, "department": None, "doctors": [], "hospital_emergency_phone": hospital.emergency_phone}

    dept = _dept_for(hospital, result["department_code"])
    if not dept:
        raise HTTPException(404, "This hospital has no matching department")
    if dept.code != result["department_code"]:
        result["reasons"].append(f"{result['department_name']} is not available here, so starting with {dept.name}")
    alternatives = [{"id": d.id, "name": d.name} for a in result["alternatives"]
                    if (d := next((x for x in hospital.departments if x.code == a["code"]), None))]
    return {**result, "department": {"id": dept.id, "name": dept.name}, "alternatives": alternatives,
            "doctors": _doctors_with_slots(db, hospital.id, dept.id, parse_day(data.date))}


def _doctors_with_slots(db: Session, hospital_id: int, department_id: int, day: date_cls) -> list[dict]:
    doctors = db.scalars(select(User).where(User.role == "doctor", User.is_active.is_(True),
                                            User.hospital_id == hospital_id, User.department_id == department_id)).all()
    out = []
    for d in doctors:
        slots = [s.isoformat() for s in doctor_slots(db, d, day)]
        from .profile import public_profile
        out.append({**public_profile(d), "slots": slots,
                    "next_available": None if slots else next_available(db, d, day)})
    return out


@router.get("/hospitals/{hospital_id}/slots")
def slots(hospital_id: int, department_id: int, date: str | None = None,
          user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _doctors_with_slots(db, hospital_id, department_id, parse_day(date))


class BookIn(BaseModel):
    mode: str = Field(default="in_person", pattern="^(in_person|video)$")
    doctor_id: int
    start_at: datetime
    reason: str = Field(min_length=3, max_length=2000)
    case_id: int | None = None
    routing: dict | None = None


@router.post("/appointments")
def book(data: BookIn, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    if user.role != "patient":
        raise HTTPException(403, "Only patients can book")
    level = triage.level_from_hits(triage.check_text(data.reason))
    if level == "emergency":
        raise HTTPException(409, f"This sounds like an emergency. Go to the nearest emergency department or call {settings.emergency_numbers}. Don't wait for an appointment.")
    doctor = db.get(User, data.doctor_id)
    if not doctor or doctor.role != "doctor" or not doctor.hospital_id or not doctor.department_id:
        raise HTTPException(404, "Doctor not found")
    if data.case_id is not None:
        case = db.get(Case, data.case_id)
        if not case or case.patient_id != user.id:
            raise HTTPException(404, "Case not found")

    start = utc(data.start_at)
    local_day = start.astimezone(TZ).date()
    if start not in doctor_slots(db, doctor, local_day):
        raise HTTPException(409, "That slot is no longer available. Please pick another time.")

    appt = Appointment(hospital_id=doctor.hospital_id, department_id=doctor.department_id, doctor_id=doctor.id,
                       patient_id=user.id, case_id=data.case_id, start_at=start, reason=data.reason, mode=data.mode,
                       triage_level=level or (data.routing or {}).get("triage_level"), routing=data.routing)
    db.add(appt)
    db.flush()
    when = start.astimezone(TZ).strftime("%a %d %b, %I:%M %p")
    kind_txt = "video consultation" if data.mode == "video" else "OPD booking"
    notify(db, doctor.id, f"New {kind_txt}: {user.name}", f"{when}. {data.reason[:120]}", "/doctor/appointments", "booking")
    notify(db, user.id, f"Appointment booked with {doctor.name}", f"{when}, {appt.department.name if appt.department else ''}".strip(", "), "/hospital", "booking")
    audit(db, user, "book_appointment", data.case_id, f"appt={appt.id} doctor={doctor.id}")
    db.commit()
    db.refresh(appt)
    return appointment_out(appt, db)


@router.get("/appointments")
def my_bookings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Appointment).where(Appointment.patient_id == user.id)
                      .order_by(Appointment.start_at.desc())).all()
    return [appointment_out(a, db) for a in rows]


@router.post("/appointments/{appt_id}/cancel")
def cancel(appt_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    appt = db.get(Appointment, appt_id)
    if not appt or appt.patient_id != user.id:
        raise HTTPException(404, "Not found")
    if appt.status != "booked":
        raise HTTPException(409, "Only booked appointments can be cancelled")
    appt.status = "cancelled"
    queue_changed(db, appt)
    notify(db, appt.doctor_id, f"Appointment cancelled: {user.name}",
           utc(appt.start_at).astimezone(TZ).strftime("%a %d %b, %I:%M %p"), "/doctor/appointments")
    audit(db, user, "cancel_appointment", detail=f"appt={appt.id}")
    db.commit()
    return appointment_out(appt, db)


# ---------- reception ----------

@router.get("/hospital/appointments")
def reception_list(date: str | None = None, hospital_id: int | None = None,
                   user: User = Depends(staff_only), db: Session = Depends(get_db)):
    hid = user.hospital_id if user.role in ("reception", "hospital_admin") else hospital_id
    if not hid:
        raise HTTPException(400, "hospital_id required")
    start, end = day_bounds(date)
    rows = db.scalars(select(Appointment).where(Appointment.hospital_id == hid, Appointment.start_at >= start,
                                                Appointment.start_at < end).order_by(Appointment.start_at)).all()
    return [appointment_out(a, db, room=False) for a in rows]


class ApptUpdate(BaseModel):
    status: str | None = Field(default=None, pattern="^(booked|checked_in|in_consultation|completed|cancelled|no_show)$")
    doctor_id: int | None = None  # re-route to another doctor (same slot time)


@router.patch("/hospital/appointments/{appt_id}")
def reception_update(appt_id: int, data: ApptUpdate, user: User = Depends(staff_only), db: Session = Depends(get_db)):
    appt = db.get(Appointment, appt_id)
    if not appt or (user.role in ("reception", "hospital_admin") and appt.hospital_id != user.hospital_id):
        raise HTTPException(404, "Not found")
    if data.doctor_id and data.doctor_id != appt.doctor_id:
        doc = db.get(User, data.doctor_id)
        if not doc or doc.role != "doctor" or doc.hospital_id != appt.hospital_id:
            raise HTTPException(404, "Doctor not found in this hospital")
        clash = db.scalar(select(Appointment).where(Appointment.doctor_id == doc.id, Appointment.status != "cancelled",
                                                    Appointment.start_at == appt.start_at))
        if clash:
            raise HTTPException(409, "That doctor already has a patient at this time")
        old_doc = appt.doctor_id
        appt.doctor_id, appt.department_id = doc.id, doc.department_id
        appt.routing = {**(appt.routing or {}), "rerouted_by": user.name}
        when = utc(appt.start_at).astimezone(TZ).strftime("%a %d %b, %I:%M %p")
        notify(db, doc.id, f"Patient moved to you: {appt.patient.name}", when, "/doctor/appointments", "booking")
        notify(db, old_doc, f"Patient moved to another doctor: {appt.patient.name}", when, "/doctor/appointments")
        notify(db, appt.patient_id, f"Your doctor changed to {doc.name}", f"Same time: {when}", "/hospital")
    if data.status:
        if data.status == "checked_in" and appt.status != "checked_in":
            appt.checked_in_at = datetime.now(timezone.utc)
        if data.status == "booked":
            appt.checked_in_at = None
        appt.status = data.status
        if data.status == "in_consultation":
            notify(db, appt.patient_id, "It's your turn",
                   f"{appt.doctor.name} is ready to see you. Please go to {where_to_go(appt.doctor, appt.department)} now.", "/hospital", "turn")
    queue_changed(db, appt)
    audit(db, user, "update_appointment", detail=f"appt={appt.id} status={appt.status} doctor={appt.doctor_id}")
    db.commit()
    db.refresh(appt)
    return appointment_out(appt, db, room=False)


@router.get("/hospital/doctors")
def hospital_doctors(hospital_id: int | None = None, user: User = Depends(staff_only), db: Session = Depends(get_db)):
    hid = user.hospital_id if user.role in ("reception", "hospital_admin") else hospital_id
    docs = db.scalars(select(User).where(User.role == "doctor", User.hospital_id == hid)).all()
    return [{"id": d.id, "name": d.name, "specialization": d.specialization, "department_id": d.department_id} for d in docs]

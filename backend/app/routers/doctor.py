"""Doctor side: priority queue, case review. Every case view is audit-logged."""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import TRIAGE_LEVELS, Appointment, Case, DoctorAvailability, Message, Prescription, User
from ..notify import notify
from ..schemas import CaseDoctorOut, QueueItem, ReviewIn, RxItem
from ..security import audit, require_role

router = APIRouter(prefix="/api/doctor", tags=["doctor"])
doctor_only = require_role("doctor", "admin")


def _priority(case: Case) -> tuple:
    level = TRIAGE_LEVELS.index(case.triage_level) if case.triage_level in TRIAGE_LEVELS else 1
    return (-level, case.submitted_at or case.created_at)


@router.get("/queue", response_model=list[QueueItem])
def queue(status: str = "open", user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    statuses = ["awaiting_review", "emergency"] if status == "open" else ["reviewed"]
    cases = db.scalars(select(Case).where(Case.status.in_(statuses))).all()
    if status == "open":
        cases = sorted(cases, key=_priority)
    else:
        cases = sorted(cases, key=lambda c: c.reviewed_at or c.created_at, reverse=True)[:100]
    out = []
    for c in cases:
        cc = (c.ai_draft or {}).get("history", {}).get("chief_complaint") if isinstance(c.ai_draft, dict) else None
        first = next((m.content for m in c.messages if m.role == "patient"), "")
        out.append(QueueItem(
            id=c.id, status=c.status, triage_level=c.triage_level, consult_requested=c.consult_requested,
            patient_name=c.patient.name, patient_age=c.patient.age, patient_sex=c.patient.sex,
            chief_complaint=(cc or first)[:140],
            red_flag_labels=[f["label"] for f in c.red_flags or [] if not f.get("negated")],
            submitted_at=c.submitted_at,
        ))
    return out


@router.get("/cases/{case_id}", response_model=CaseDoctorOut)
def get_case(case_id: int, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    case = db.get(Case, case_id)
    if not case or case.status == "intake":
        raise HTTPException(404, "Case not found or not submitted yet")
    audit(db, user, "view_case", case.id)
    db.commit()
    return case


@router.post("/cases/{case_id}/review", response_model=CaseDoctorOut)
def review(case_id: int, data: ReviewIn, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    case = db.get(Case, case_id)
    if not case or case.status not in ("awaiting_review", "emergency"):
        raise HTTPException(409, "Case is not open for review")
    case.doctor_id = user.id
    case.review_decision = data.decision
    case.doctor_triage_level = data.doctor_triage_level
    case.doctor_diagnosis = data.diagnosis
    case.doctor_notes = data.notes
    case.final_response = data.final_response
    case.status = "reviewed"
    case.reviewed_at = datetime.now(timezone.utc)
    if data.prescription_items:
        db.add(Prescription(case_id=case.id, patient_id=case.patient_id, author="doctor", doctor_id=user.id, diagnosis=data.diagnosis,
                            items=[i.model_dump() for i in data.prescription_items], advice=data.advice,
                            model_version=case.model_version))
    notify(db, case.patient_id, f"{user.name} replied to your consultation",
           "A prescription is attached." if data.prescription_items else "Open the consultation to read it.",
           f"/patient/cases/{case.id}", "reply")
    db.add(Message(case_id=case.id, role="system", content=f"🩺 {user.name} has replied to your case."
                   + (" A prescription has been issued." if data.prescription_items else "")))
    audit(db, user, "review_case", case.id, f"{data.decision}, triage={data.doctor_triage_level}")
    db.commit()
    db.refresh(case)
    return case


@router.get("/appointments")
def my_appointments(date: str | None = None, days: int = 1, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    """This doctor's OPD appointments from `date` (default today) for `days` days (max 31)."""
    from .hospital import appointment_out, day_bounds, parse_day

    days = max(1, min(days, 31))
    start, _ = day_bounds(parse_day(date).isoformat())
    end = start + timedelta(days=days)
    rows = db.scalars(select(Appointment).where(Appointment.doctor_id == user.id, Appointment.start_at >= start,
                                                Appointment.start_at < end).order_by(Appointment.start_at)).all()
    return [appointment_out(a, db, staff=True) for a in rows]


@router.get("/dashboard")
def dashboard(user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    """Everything the doctor needs at the start of the day."""
    from .hospital import appointment_out, day_bounds

    start, end = day_bounds(None)
    today = db.scalars(select(Appointment).where(Appointment.doctor_id == user.id, Appointment.start_at >= start,
                                                 Appointment.start_at < end, Appointment.status != "cancelled")
                       .order_by(Appointment.start_at)).all()
    current = next((a for a in today if a.status == "in_consultation"), None)
    waiting = [a for a in today if a.status in ("booked", "checked_in")]
    upcoming = db.scalars(select(Appointment).where(Appointment.doctor_id == user.id, Appointment.start_at >= end,
                                                    Appointment.status.in_(("booked", "checked_in")))
                          .order_by(Appointment.start_at).limit(5)).all()
    open_cases = db.scalars(select(Case).where(Case.status.in_(("awaiting_review", "emergency")))).all()
    open_cases = sorted(open_cases, key=_priority)
    return {
        "today": {
            "total": len(today),
            "waiting": len(waiting),
            "seen": sum(1 for a in today if a.status == "completed"),
            "no_show": sum(1 for a in today if a.status == "no_show"),
        },
        "current": appointment_out(current, db, staff=True) if current else None,
        "next": appointment_out(waiting[0], db, staff=True) if waiting else None,
        "today_list": [appointment_out(a, db, staff=True) for a in today],
        "upcoming": [appointment_out(a, db, staff=True) for a in upcoming],
        "reviews": {
            "open": len(open_cases),
            "emergency": sum(1 for c in open_cases if c.triage_level == "emergency"),
            "video": sum(1 for c in open_cases if c.consult_requested),
            "top": [{"id": c.id, "patient": c.patient.name, "triage_level": c.triage_level,
                     "consult_requested": c.consult_requested,
                     "complaint": next((m.content for m in c.messages if m.role == "patient"), "")[:100],
                     "submitted_at": c.submitted_at} for c in open_cases[:5]],
        },
        "has_hours": bool(db.scalar(select(DoctorAvailability.id).where(DoctorAvailability.doctor_id == user.id))),
        "linked_to_hospital": bool(user.hospital_id and user.department_id),
    }


def _own_appt(db: Session, appt_id: int, user: User) -> Appointment:
    a = db.get(Appointment, appt_id)
    if not a or a.doctor_id != user.id:
        raise HTTPException(404, "Appointment not found")
    return a


@router.get("/appointments/{appt_id}")
def appointment_detail(appt_id: int, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    from .hospital import appointment_out

    a = _own_appt(db, appt_id, user)
    history = db.scalars(select(Appointment).where(Appointment.patient_id == a.patient_id, Appointment.id != a.id,
                                                   Appointment.status == "completed")
                         .order_by(Appointment.start_at.desc()).limit(10)).all()
    rx = db.scalars(select(Prescription).where(Prescription.patient_id == a.patient_id)
                    .order_by(Prescription.id.desc()).limit(10)).all()
    case = db.get(Case, a.case_id) if a.case_id else None
    audit(db, user, "view_appointment", a.case_id, f"appt={a.id}")
    db.commit()
    return {
        "appointment": appointment_out(a, db, staff=True),
        "history": [{"id": h.id, "date": h.start_at, "doctor": h.doctor.name, "department": h.department.name,
                     "diagnosis": h.diagnosis, "advice": h.patient_advice} for h in history],
        "prescriptions": [{"id": r.id, "date": r.created_at, "diagnosis": r.diagnosis, "items": r.items,
                           "author": r.author, "doctor": r.doctor.name if r.doctor else None} for r in rx],
        "linked_case": ({"id": case.id, "ai_assessment": case.ai_assessment, "triage_level": case.triage_level}
                        if case else None),
    }


@router.post("/appointments/{appt_id}/start")
def start_visit(appt_id: int, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    from .hospital import appointment_out

    a = _own_appt(db, appt_id, user)
    if a.status not in ("booked", "checked_in", "in_consultation"):
        raise HTTPException(409, f"Can't start a visit that is {a.status.replace('_', ' ')}")
    # Only one patient in the room at a time: return any other current patient to waiting.
    for other in db.scalars(select(Appointment).where(Appointment.doctor_id == user.id,
                                                      Appointment.status == "in_consultation",
                                                      Appointment.id != a.id)):
        other.status = "checked_in"
    a.status = "in_consultation"
    a.started_at = a.started_at or datetime.now(timezone.utc)
    from .hospital import queue_changed, where_to_go
    notify(db, a.patient_id, "It's your turn",
           f"{user.name} is ready to see you. Please go to {where_to_go(user, a.department)} now.", "/hospital", "turn")
    queue_changed(db, a)
    audit(db, user, "start_visit", detail=f"appt={a.id}")
    db.commit()
    db.refresh(a)
    return appointment_out(a, db, staff=True)


@router.post("/appointments/{appt_id}/video")
def start_video(appt_id: int, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    """Start (or rejoin) a video call for this OPD visit. Also starts the consultation."""
    import secrets

    from .hospital import appointment_out

    a = _own_appt(db, appt_id, user)
    if a.status not in ("booked", "checked_in", "in_consultation"):
        raise HTTPException(409, f"Can't start a call for a visit that is {a.status.replace('_', ' ')}")
    for other in db.scalars(select(Appointment).where(Appointment.doctor_id == user.id,
                                                      Appointment.status == "in_consultation",
                                                      Appointment.id != a.id)):
        other.status, other.video_active = "checked_in", False
    a.video_room = a.video_room or f"samai-opd-{a.id}-{secrets.token_urlsafe(10)}"
    a.status = "in_consultation"
    a.started_at = a.started_at or datetime.now(timezone.utc)
    if not a.video_active:
        a.video_active = True
        notify(db, a.patient_id, f"{user.name} is calling you on video",
               "Open your appointment and tap Join video call.", "/hospital", "turn")
    from .hospital import queue_changed
    queue_changed(db, a)
    audit(db, user, "start_video", detail=f"appt={a.id}")
    db.commit()
    db.refresh(a)
    return appointment_out(a, db, staff=True)


@router.post("/appointments/{appt_id}/video/end")
def end_video(appt_id: int, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    from .hospital import appointment_out

    a = _own_appt(db, appt_id, user)
    a.video_active = False
    audit(db, user, "end_video", detail=f"appt={a.id}")
    db.commit()
    db.refresh(a)
    return appointment_out(a, db, staff=True)


class CompleteIn(BaseModel):
    diagnosis: str = Field(min_length=1, max_length=2000)
    notes: str = Field(default="", max_length=8000)
    advice: str = Field(default="", max_length=4000)
    prescription_items: list[RxItem] = []
    follow_up_days: int | None = Field(default=None, ge=1, le=365)


@router.post("/appointments/{appt_id}/complete")
def complete_visit(appt_id: int, data: CompleteIn, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    from .hospital import appointment_out

    a = _own_appt(db, appt_id, user)
    if a.status in ("cancelled", "completed", "no_show"):
        raise HTTPException(409, f"This visit is already {a.status.replace('_', ' ')}")
    advice = data.advice.strip()
    if data.follow_up_days:
        advice = (advice + "\n" if advice else "") + f"Follow up in {data.follow_up_days} day{'s' if data.follow_up_days > 1 else ''}."
    a.status = "completed"
    a.video_active = False
    a.started_at = a.started_at or datetime.now(timezone.utc)
    a.completed_at = datetime.now(timezone.utc)
    a.diagnosis, a.visit_notes, a.patient_advice = data.diagnosis, data.notes, advice
    if data.prescription_items:
        db.add(Prescription(appointment_id=a.id, case_id=a.case_id, patient_id=a.patient_id, author="doctor",
                            doctor_id=user.id, diagnosis=data.diagnosis,
                            items=[i.model_dump() for i in data.prescription_items], advice=advice))
    notify(db, a.patient_id, f"Visit summary from {user.name}",
           "Your diagnosis and advice are ready" + (", with a prescription." if data.prescription_items else "."),
           "/hospital", "reply")
    from .hospital import queue_changed
    queue_changed(db, a)
    audit(db, user, "complete_visit", detail=f"appt={a.id} rx={len(data.prescription_items)}")
    db.commit()
    db.refresh(a)
    return appointment_out(a, db, staff=True)


@router.post("/appointments/{appt_id}/no-show")
def no_show(appt_id: int, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    from .hospital import appointment_out

    a = _own_appt(db, appt_id, user)
    if a.status not in ("booked", "checked_in"):
        raise HTTPException(409, "Only waiting patients can be marked as no-show")
    a.status = "no_show"
    a.video_active = False
    from .hospital import queue_changed
    queue_changed(db, a)
    audit(db, user, "no_show", detail=f"appt={a.id}")
    db.commit()
    db.refresh(a)
    return appointment_out(a, db, staff=True)

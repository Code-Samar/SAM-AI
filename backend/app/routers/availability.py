"""Doctors manage their own weekly hours and leave days."""
import re
from datetime import date as date_cls

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import DoctorAvailability, DoctorLeave, User
from ..security import audit, require_role
from .hospital import doctor_slots, parse_day

router = APIRouter(prefix="/api/doctor", tags=["availability"])
doctor_only = require_role("doctor")
HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class Window(BaseModel):
    weekday: int = Field(ge=0, le=6)
    start: str
    end: str
    slot_minutes: int = Field(default=15, ge=5, le=120)

    @field_validator("start", "end")
    @classmethod
    def _time(cls, v: str) -> str:
        if not HHMM.match(v):
            raise ValueError("Use 24-hour time like 09:30")
        return v


class AvailabilityIn(BaseModel):
    windows: list[Window] = Field(max_length=50)


def _out(db: Session, doctor: User) -> dict:
    rows = db.scalars(select(DoctorAvailability).where(DoctorAvailability.doctor_id == doctor.id)
                      .order_by(DoctorAvailability.weekday, DoctorAvailability.start)).all()
    return {
        "linked_to_hospital": bool(doctor.hospital_id and doctor.department_id),
        "windows": [{"weekday": r.weekday, "start": r.start, "end": r.end, "slot_minutes": r.slot_minutes} for r in rows],
    }


@router.get("/availability")
def get_availability(user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    return _out(db, user)


def save_windows(db: Session, doctor: User, windows: list[Window], actor: User) -> dict:
    """Replace a doctor's weekly hours (shared by the doctor and their hospital admin)."""
    by_day: dict[int, list[Window]] = {}
    for w in windows:
        if w.start >= w.end:
            raise HTTPException(400, f"End time must be after start time ({w.start}–{w.end})")
        by_day.setdefault(w.weekday, []).append(w)
    for day, ws in by_day.items():
        ws.sort(key=lambda w: w.start)
        for a, b in zip(ws, ws[1:]):
            if b.start < a.end:
                raise HTTPException(400, f"Overlapping hours on the same day ({a.start}–{a.end} and {b.start}–{b.end})")
    # Booked appointments are kept even if hours change; reception can reschedule them.
    db.execute(delete(DoctorAvailability).where(DoctorAvailability.doctor_id == doctor.id))
    for w in windows:
        db.add(DoctorAvailability(doctor_id=doctor.id, **w.model_dump()))
    audit(db, actor, "set_availability", detail=f"doctor={doctor.id} {len(windows)} windows")
    db.commit()
    return _out(db, doctor)


def leaves_of(db: Session, doctor_id: int) -> list[dict]:
    rows = db.scalars(select(DoctorLeave).where(DoctorLeave.doctor_id == doctor_id).order_by(DoctorLeave.date)).all()
    today = date_cls.today().isoformat()
    return [{"id": r.id, "date": r.date, "reason": r.reason} for r in rows if r.date >= today]


def add_leave_for(db: Session, doctor: User, day: date_cls, reason: str, actor: User) -> list[dict]:
    if day < date_cls.today():
        raise HTTPException(400, "Pick today or a future date")
    d = day.isoformat()
    if db.scalar(select(DoctorLeave).where(DoctorLeave.doctor_id == doctor.id, DoctorLeave.date == d)):
        raise HTTPException(400, "There is already leave on that date")
    db.add(DoctorLeave(doctor_id=doctor.id, date=d, reason=reason))
    audit(db, actor, "add_leave", detail=f"doctor={doctor.id} {d}")
    db.commit()
    return leaves_of(db, doctor.id)


@router.put("/availability")
def set_availability(data: AvailabilityIn, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    return save_windows(db, user, data.windows, user)


class LeaveIn(BaseModel):
    date: date_cls
    reason: str = Field(default="", max_length=200)


@router.get("/leaves")
def list_leaves(user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    return leaves_of(db, user.id)


@router.post("/leaves")
def add_leave(data: LeaveIn, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    return add_leave_for(db, user, data.date, data.reason, user)


@router.delete("/leaves/{leave_id}")
def remove_leave(leave_id: int, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    row = db.get(DoctorLeave, leave_id)
    if not row or row.doctor_id != user.id:
        raise HTTPException(404, "Not found")
    db.delete(row)
    audit(db, user, "remove_leave", detail=row.date)
    db.commit()
    return list_leaves(user, db)


@router.get("/availability/preview")
def preview(date: str | None = None, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    """What patients will see for this doctor on a date (taken slots marked)."""
    return {"date": parse_day(date).isoformat(), "slots": doctor_slots(db, user, parse_day(date), include_taken=True)}

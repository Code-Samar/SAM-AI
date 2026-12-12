"""Admin: create doctors, safety metrics, training-data export."""
import json
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from .. import routing
from ..models import TRIAGE_LEVELS, Case, Department, Hospital, User
from ..schemas import DoctorCreate, UserOut
from ..security import audit, hash_password, require_role

router = APIRouter(prefix="/api/admin", tags=["admin"])
admin_only = require_role("admin")


@router.post("/doctors", response_model=UserOut)
def create_doctor(data: DoctorCreate, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Doctors are added by an admin after checking their registration number
    with the State Medical Council / NMC register. There is no self-signup."""
    if db.scalar(select(User).where(User.email == data.email.lower())):
        raise HTTPException(400, "Email already exists")
    if data.department_id:
        dept = db.get(Department, data.department_id)
        if not dept or dept.hospital_id != data.hospital_id:
            raise HTTPException(400, "Department does not belong to that hospital")
    doc = User(email=data.email.lower(), password_hash=hash_password(data.password), name=data.name,
               role="doctor", registration_number=data.registration_number, specialization=data.specialization,
               hospital_id=data.hospital_id, department_id=data.department_id)
    db.add(doc)
    audit(db, user, "create_doctor", detail=f"{data.email} reg={data.registration_number}")
    db.commit()
    return doc


class HospitalCreate(BaseModel):
    name: str = Field(min_length=2)
    city: str = ""
    address: str = ""
    emergency_phone: str = ""
    department_codes: list[str] | None = None  # default: all known departments


@router.post("/hospitals")
def create_hospital(data: HospitalCreate, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    h = Hospital(name=data.name, city=data.city, address=data.address, emergency_phone=data.emergency_phone)
    db.add(h)
    db.flush()
    for code in data.department_codes or [c for c in routing.DEPARTMENTS if c != "emergency"]:
        if code in routing.DEPARTMENTS:
            db.add(Department(hospital_id=h.id, code=code, name=routing.DEPARTMENTS[code][0]))
    audit(db, user, "create_hospital", detail=h.name)
    db.commit()
    return {"id": h.id, "name": h.name}


class ReceptionCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    name: str
    hospital_id: int


@router.post("/reception", response_model=UserOut)
def create_reception(data: ReceptionCreate, user: User = Depends(admin_only), db: Session = Depends(get_db)):
    if not db.get(Hospital, data.hospital_id):
        raise HTTPException(404, "Hospital not found")
    if db.scalar(select(User).where(User.email == data.email.lower())):
        raise HTTPException(400, "Email already exists")
    staff = User(email=data.email.lower(), password_hash=hash_password(data.password), name=data.name,
                 role="reception", hospital_id=data.hospital_id)
    db.add(staff)
    audit(db, user, "create_reception", detail=data.email)
    db.commit()
    return staff


@router.get("/doctors", response_model=list[UserOut])
def list_doctors(user: User = Depends(admin_only), db: Session = Depends(get_db)):
    return db.scalars(select(User).where(User.role == "doctor")).all()


def _idx(level: str | None) -> int | None:
    return TRIAGE_LEVELS.index(level) if level in TRIAGE_LEVELS else None


@router.get("/metrics")
def metrics(user: User = Depends(admin_only), db: Session = Depends(get_db)):
    """The numbers that tell you whether the AI is safe and useful.

    under_triage = system said LESS urgent than the doctor decided. This is the
    most important safety number. Every under-triaged case should be reviewed
    by your medical director.
    """
    reviewed = db.scalars(select(Case).where(Case.status == "reviewed")).all()
    n = len(reviewed)
    decisions = {"agree": 0, "edit": 0, "reject": 0}
    under, over, exact, ai_under = [], 0, 0, 0
    review_minutes = []
    for c in reviewed:
        decisions[c.review_decision] = decisions.get(c.review_decision, 0) + 1
        sys_i, doc_i, ai_i = _idx(c.triage_level), _idx(c.doctor_triage_level), _idx(c.ai_triage_level)
        if sys_i is not None and doc_i is not None:
            if sys_i < doc_i:
                under.append({"case_id": c.id, "system": c.triage_level, "doctor": c.doctor_triage_level})
            elif sys_i > doc_i:
                over += 1
            else:
                exact += 1
        if ai_i is not None and doc_i is not None and ai_i < doc_i:
            ai_under += 1
        if c.submitted_at and c.reviewed_at:
            review_minutes.append((c.reviewed_at - c.submitted_at).total_seconds() / 60)

    all_cases = db.scalars(select(Case).where(Case.status != "records")).all()
    assessed = [c for c in all_cases if c.ai_assessment]
    ai_mode = {
        "ai_assessments": len(assessed),
        "ai_prescriptions_issued": sum(1 for c in assessed if (c.ai_assessment or {}).get("prescription")),
        "ai_referred_to_doctor": sum(1 for c in assessed if (c.ai_assessment or {}).get("doctor_required")),
        "medicines_removed_by_safety_checks": sum(len((c.ai_assessment or {}).get("safety_warnings") or []) for c in assessed),
        "patients_who_still_wanted_a_doctor": sum(1 for c in assessed if c.consult_requested or c.status in ("awaiting_review", "reviewed")),
    }
    return {
        "ai_mode": ai_mode,
        "cases_total": len(all_cases),
        "cases_open": sum(1 for c in all_cases if c.status in ("awaiting_review", "emergency")),
        "emergency_locks": sum(1 for c in all_cases if c.status == "emergency" or c.triage_level == "emergency"),
        "reviewed": n,
        "doctor_decisions": decisions,
        "doctor_agreement_rate": round(decisions["agree"] / n, 3) if n else None,
        "triage": {
            "exact": exact, "over_triage": over, "under_triage": len(under),
            "under_triage_rate": round(len(under) / n, 3) if n else None,
            "ai_alone_under_triage": ai_under,
            "under_triaged_cases": under,
        },
        "median_review_minutes": sorted(review_minutes)[len(review_minutes) // 2] if review_minutes else None,
    }


_PHONE = re.compile(r"(?:\+?91[\s-]?)?\b[6-9]\d{9}\b")
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")


def _scrub(text: str, names: list[str]) -> str:
    text = _PHONE.sub("[PHONE]", text)
    text = _EMAIL.sub("[EMAIL]", text)
    for name in names:
        for part in name.split():
            if len(part) > 2:
                text = re.sub(rf"\b{re.escape(part)}\b", "[NAME]", text, flags=re.IGNORECASE)
    return text


@router.get("/export/training.jsonl", response_class=PlainTextResponse)
def export_training(user: User = Depends(admin_only), db: Session = Depends(get_db)):
    """Doctor-reviewed cases, ONLY from patients who gave research consent.
    Basic de-identification (name, phone, email). Not perfect: review before use."""
    cases = db.scalars(select(Case).where(Case.status == "reviewed")).all()
    lines = []
    for c in cases:
        p = c.patient
        if not p.research_consent:
            continue
        names = [p.name]
        lines.append(json.dumps({
            "case_ref": f"c{c.id}",
            "patient": {"age": p.age, "sex": p.sex, "conditions": p.conditions, "allergies": p.allergies},
            "transcript": [{"role": m.role, "content": _scrub(m.content, names)} for m in c.messages],
            "lab_values": [{k: lv[k] for k in ("canonical", "name", "value", "unit", "ref_low", "ref_high", "flag")}
                           for r in c.reports for lv in r.lab_values],
            "red_flags": c.red_flags,
            "ai_draft": json.loads(_scrub(json.dumps(c.ai_draft or {}, ensure_ascii=False), names)),
            "ai_assessment": json.loads(_scrub(json.dumps(c.ai_assessment or {}, ensure_ascii=False), names)),
            "model_version": c.model_version,
            "prescriptions": [{"author": rx.author, "diagnosis": _scrub(rx.diagnosis, names), "items": rx.items,
                               "warnings": rx.warnings} for rx in c.prescriptions],
            "system_triage": c.triage_level,
            "ai_triage": c.ai_triage_level,
            "doctor": {"decision": c.review_decision, "triage": c.doctor_triage_level,
                       "diagnosis": _scrub(c.doctor_diagnosis or "", names),
                       "response": _scrub(c.final_response or "", names)},
        }, ensure_ascii=False, default=str))
    audit(db, user, "export_training", detail=f"{len(lines)} cases")
    db.commit()
    return "\n".join(lines)

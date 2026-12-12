"""Printable prescriptions. AI-authored ones are always marked NOT VALID."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Prescription, User
from ..security import audit, current_user

router = APIRouter(prefix="/api", tags=["prescriptions"])


@router.get("/prescriptions/{rx_id}")
def get_prescription(rx_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rx = db.get(Prescription, rx_id)
    if not rx:
        raise HTTPException(404, "Not found")
    patient = rx.patient or (rx.case.patient if rx.case else None)
    if patient is None:
        raise HTTPException(404, "Not found")
    if user.role == "patient" and patient.id != user.id:
        raise HTTPException(404, "Not found")
    if user.role in ("reception", "hospital_admin"):
        raise HTTPException(403, "Not allowed")
    audit(db, user, "view_prescription", rx.case_id, f"rx={rx.id}")
    db.commit()
    return {
        "id": rx.id, "case_id": rx.case_id, "author": rx.author, "created_at": rx.created_at,
        "diagnosis": rx.diagnosis, "items": rx.items, "advice": rx.advice, "warnings": rx.warnings,
        "model_version": rx.model_version,
        "patient": {"name": patient.name, "age": patient.age, "sex": patient.sex, "allergies": patient.allergies},
        "doctor": ({"name": rx.doctor.name, "registration_number": rx.doctor.registration_number,
                    "specialization": rx.doctor.specialization} if rx.doctor else None),
        "valid": rx.author == "doctor",
        "notice": (None if rx.author == "doctor" else
                   "AI-GENERATED · PROJECT DEMO · NOT A VALID PRESCRIPTION. Do not use at a pharmacy. "
                   "In India, prescription medicines require a Registered Medical Practitioner's prescription."),
        "emergency_numbers": settings.emergency_numbers,
    }


@router.get("/config")
def public_config():
    return {"jitsi_domain": settings.jitsi_domain, "emergency_numbers": settings.emergency_numbers,
            "show_demo_logins": settings.show_demo_logins}

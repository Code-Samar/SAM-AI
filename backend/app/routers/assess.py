"""Symptom Assessment Engine API."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import symptoms, symptoms_hi, triage
from ..config import settings
from ..db import get_db
from ..models import Case, Message, User
from ..schemas import MessageIn
from ..security import audit, current_user, require_consent
from . import cases as cases_router

router = APIRouter(prefix="/api/assess", tags=["assess"])

AI_GREETING = (
    "Hello, I'm SAM AI. I've read your symptom check and prepared an assessment below.\n\n"
    "This is a project demo, not real medical advice. If you want a human opinion, you can send this to a doctor "
    "or start a video call at any time.\n\n"
    "⚠️ If things get worse, or you get chest pain, trouble breathing, stroke signs or heavy bleeding, call {emergency} now."
)


class Picked(BaseModel):
    id: str
    duration_days: float | None = Field(default=None, ge=0, le=3650)
    severity: str | None = None


class AnalyzeIn(BaseModel):
    mode: str = Field(default="doctor", pattern="^(doctor|ai)$")
    text: str = Field(default="", max_length=4000)
    picked: list[Picked] = Field(default_factory=list, max_length=40)
    answers: dict[str, str | float | int | None] = Field(default_factory=dict)
    pregnant: bool | None = None
    removed: list[str] = Field(default_factory=list, max_length=60)
    lang: str | None = Field(default=None, pattern="^(en|hi)$")  # language of what the patient sees


def _run(data: AnalyzeIn, user: User) -> dict:
    return symptoms.analyze(data.text, [p.model_dump() for p in data.picked], data.answers, user=user,
                            pregnant=data.pregnant, removed=data.removed)


@router.get("/catalog")
def catalog(lang: str | None = None, user: User = Depends(current_user)):
    return symptoms_hi.localize_catalog(symptoms.catalog(), lang or user.preferred_language)


@router.post("/analyze")
def analyze(data: AnalyzeIn, user: User = Depends(current_user)):
    # The engine works in English; only the patient-facing copy is translated
    return symptoms_hi.localize(_run(data, user), data.lang or user.preferred_language)


@router.post("/start-case")
def start_case(data: AnalyzeIn, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    """Turn a finished symptom check into a consultation. The summary goes in as the
    patient's first message, so all the usual safety rules and the AI intake run on it."""
    result = _run(data, user)
    if not result["symptoms"]:
        raise HTTPException(400, "Add at least one symptom first")
    case = cases_router.create_case(user=user, db=db)
    if data.mode == "ai" and result["triage"]["level"] != "emergency":
        greeting = next((m for m in case.messages if m.role == "assistant"), None)
        if greeting:
            greeting.content = AI_GREETING.format(emergency=settings.emergency_numbers)
    content = symptoms.summary_text(result)
    if data.text.strip():
        content += f"\n\nIn my words: {data.text.strip()}"
    level = result["triage"]["level"]
    if data.mode == "ai" and level != "emergency":
        # AI consultation: the symptom check already asked the follow-up questions,
        # so go straight to the AI assessment instead of another round of chat.
        db.add(Message(case_id=case.id, role="patient", content=content[:4000]))
        db.flush()
        hits = triage.check_text(content)
        cases_router.apply_hits(case, hits)
        if case.triage_level == "emergency":
            cases_router._lock_as_emergency(db, case, hits)
        else:
            db.refresh(case)
            case = cases_router.run_ai_assessment(db, case, user, min_messages=1, floor_level=level)
    else:
        case = cases_router.post_message(case.id, MessageIn(content=content[:4000]), user=user, db=db)
    audit(db, user, "symptom_check_to_case", case.id, f"mode={data.mode} triage={level}")
    db.commit()
    db.refresh(case)
    return {"case_id": case.id, "triage_level": case.triage_level, "status": case.status}


@router.get("/case/{case_id}")
def for_case(case_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Engine output for an existing consultation: for the patient who owns it, or staff."""
    case = db.get(Case, case_id)
    if not case:
        raise HTTPException(404, "Consultation not found")
    if user.role == "patient" and case.patient_id != user.id:
        raise HTTPException(404, "Consultation not found")
    if user.role not in {"patient", "doctor", "admin"}:
        raise HTTPException(403, "Not allowed")
    patient = db.get(User, case.patient_id)
    text = "\n".join(m.content for m in case.messages if m.role == "patient")
    return symptoms.analyze(text, user=patient)

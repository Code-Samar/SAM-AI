"""Patient-side case flow: chat intake, report upload, submit to doctor."""
import logging
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

import secrets

from .. import labs, llm, rx_safety, triage
from ..config import settings
from ..db import get_db
from ..models import Case, Message, Prescription, Report, User
from ..notify import notify_role
from ..schemas import CaseListItem, CasePatientOut, MessageIn
from ..security import audit, require_consent, require_role

log = logging.getLogger("samai.cases")
router = APIRouter(prefix="/api/cases", tags=["cases"])

patient_only = require_role("patient")

GREETING = (
    "Hello, I'm SAM AI. I'll ask a few questions about your health problem and prepare it for a doctor. "
    "A registered doctor will review your case and reply to you.\n\n"
    "⚠️ If this is an emergency (chest pain, trouble breathing, stroke signs, heavy bleeding, "
    "or thoughts of harming yourself), call {emergency} now.\n\n"
    "What problem are you facing today?"
)
EMERGENCY_MSG = (
    "🚨 What you described may be a medical emergency ({labels}).\n\n"
    "Please call {emergency} NOW or go to the nearest emergency department. Do not wait for an online reply.\n\n"
    "Your case has been flagged to our doctors as urgent, but online care cannot replace emergency care."
)
DOCTOR_TODAY_MSG = (
    "⚠️ Based on what you said ({labels}), you should see a doctor in person today. "
    "If it gets worse, call {emergency}."
)


def _get_own_case(db: Session, case_id: int, user: User) -> Case:
    case = db.get(Case, case_id)
    if not case or case.patient_id != user.id:
        raise HTTPException(404, "Case not found")
    return case


def apply_hits(case: Case, hits: list[triage.FlagHit]) -> str | None:
    """Merge red-flag hits into the case. Returns the new level if it went up."""
    existing = {f["rule_id"]: f for f in case.red_flags or []}
    for h in triage.hits_to_json(hits):
        old = existing.get(h["rule_id"])
        if old is None or (old["negated"] and not h["negated"]):
            existing[h["rule_id"]] = h
    case.red_flags = list(existing.values())

    new_level = triage.level_from_hits(hits)
    if new_level and triage.highest_level([case.triage_level, new_level]) != case.triage_level:
        case.triage_level = triage.highest_level([case.triage_level, new_level])
        return case.triage_level
    return None


def _lock_as_emergency(db: Session, case: Case, hits: list[triage.FlagHit]):
    labels = ", ".join(h.label for h in triage.active_hits(hits) if h.level == "emergency")
    if case.status != "emergency":
        notify_role(db, "doctor", f"Emergency flagged: case {case.id}", labels or "Red-flag symptoms",
                    f"/doctor/cases/{case.id}", "urgent")
    case.status = "emergency"
    case.submitted_at = case.submitted_at or datetime.now(timezone.utc)
    db.add(Message(case_id=case.id, role="system",
                   content=EMERGENCY_MSG.format(labels=labels, emergency=settings.emergency_numbers)))


@router.get("", response_model=list[CaseListItem])
def list_cases(user: User = Depends(patient_only), db: Session = Depends(get_db)):
    cases = db.scalars(select(Case).where(Case.patient_id == user.id, Case.status != "records").order_by(Case.id.desc())).all()
    out = []
    for c in cases:
        first = next((m.content for m in c.messages if m.role == "patient"), "")
        out.append(CaseListItem.model_validate(c).model_copy(update={"preview": first[:100]}))
    return out


@router.post("", response_model=CasePatientOut)
def create_case(user: User = Depends(require_consent), db: Session = Depends(get_db)):
    if user.role != "patient":
        raise HTTPException(403, "Only patients can start a consultation")
    case = Case(patient_id=user.id)
    db.add(case)
    db.flush()
    db.add(Message(case_id=case.id, role="assistant", content=GREETING.format(emergency=settings.emergency_numbers)))
    audit(db, user, "create_case", case.id)
    db.commit()
    db.refresh(case)
    return case


@router.get("/{case_id}", response_model=CasePatientOut)
def get_case(case_id: int, user: User = Depends(patient_only), db: Session = Depends(get_db)):
    return _get_own_case(db, case_id, user)


@router.post("/{case_id}/messages", response_model=CasePatientOut)
def post_message(case_id: int, data: MessageIn, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    case = _get_own_case(db, case_id, user)
    if case.status != "intake":
        raise HTTPException(409, "This consultation is closed for new messages")

    db.add(Message(case_id=case.id, role="patient", content=data.content))
    db.flush()

    # 1) Rules first. The LLM never gets a chance to talk the patient out of an emergency.
    hits = triage.check_text(data.content)
    raised_to = apply_hits(case, hits)
    if case.triage_level == "emergency":
        _lock_as_emergency(db, case, hits)
        audit(db, user, "emergency_lock", case.id, ", ".join(h.rule_id for h in triage.active_hits(hits)))
        db.commit()
        db.refresh(case)
        return case

    if raised_to == "doctor_today":
        labels = ", ".join(h.label for h in triage.active_hits(hits))
        db.add(Message(case_id=case.id, role="system",
                       content=DOCTOR_TODAY_MSG.format(labels=labels, emergency=settings.emergency_numbers)))

    # 2) LLM asks the next history question.
    db.refresh(case)
    try:
        reply = llm.intake_reply(user, case.messages)
    except Exception as e:  # network, quota, bad key...
        log.exception("intake LLM failed: %s", e)
        reply = ("Sorry, the AI assistant is unavailable right now. You can keep describing your problem, "
                 "upload reports, and tap \"Send to doctor\". A doctor will still review your case.")
    db.add(Message(case_id=case.id, role="assistant", content=reply))
    db.commit()
    db.refresh(case)
    return case


ALLOWED = {b"%PDF": ("application/pdf", ".pdf"), b"\x89PNG": ("image/png", ".png"), b"\xff\xd8\xff": ("image/jpeg", ".jpg")}


def _sniff(data: bytes) -> tuple[str, str] | None:
    for magic, info in ALLOWED.items():
        if data.startswith(magic):
            return info
    return None


@router.post("/{case_id}/reports", response_model=CasePatientOut)
async def upload_report(case_id: int, file: UploadFile = File(...), user: User = Depends(require_consent),
                        db: Session = Depends(get_db)):
    case = _get_own_case(db, case_id, user)
    if case.status != "intake":
        raise HTTPException(409, "This consultation is closed for new reports")

    data = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File is larger than {settings.max_upload_mb} MB")
    kind = _sniff(data)  # trust the bytes, not the file extension
    if not kind:
        raise HTTPException(415, "Only PDF, JPG and PNG files are supported")
    mime, ext = kind

    folder = settings.upload_dir / str(case.id)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{uuid.uuid4().hex}{ext}"
    path.write_bytes(data)

    try:
        text, method = labs.extract_text(data, mime)
    except Exception as e:
        log.exception("extraction failed: %s", e)
        text, method = "", "failed"
    values = labs.parse_lab_values(text)

    db.add(Report(case_id=case.id, filename=(file.filename or "report")[:255], stored_path=str(path),
                  mime_type=mime, extracted_text=text, extraction_method=method, lab_values=values))

    lab_hits = triage.check_labs(values)
    raised_to = apply_hits(case, lab_hits)
    if case.triage_level == "emergency":
        _lock_as_emergency(db, case, lab_hits)
    elif raised_to == "doctor_today":
        db.add(Message(case_id=case.id, role="system", content=DOCTOR_TODAY_MSG.format(
            labels=", ".join(h.label for h in lab_hits), emergency=settings.emergency_numbers)))

    if not values:
        db.add(Message(case_id=case.id, role="system", content=(
            f"Report \"{file.filename}\" uploaded. We couldn't read test values from it automatically; "
            "the doctor will look at the file directly.")))
    audit(db, user, "upload_report", case.id, f"{method}, {len(values)} values")
    db.commit()
    db.refresh(case)
    return case


def _send_to_doctor(db: Session, case: Case, user: User, consult: bool) -> None:
    """Re-run rules on everything, build the doctor's AI draft, and queue the case."""
    all_text = "\n".join(m.content for m in case.messages if m.role == "patient")
    hits = triage.check_text(all_text) + triage.check_labs([lv for r in case.reports for lv in r.lab_values])
    apply_hits(case, hits)

    try:
        draft = llm.doctor_draft(user, case.messages, case.reports)
    except Exception as e:
        log.exception("draft LLM failed: %s", e)
        draft = {"error": f"AI draft unavailable: {e}"}
    case.ai_draft = draft
    case.model_version = llm.model_version()
    ai_level = draft.get("triage_level")
    case.ai_triage_level = ai_level if ai_level in triage.TRIAGE_LEVELS else case.ai_triage_level

    # Final system level = the more urgent of rules and AI. Never downgrade.
    case.triage_level = triage.highest_level([case.triage_level, case.ai_triage_level]) or "doctor_soon"
    case.submitted_at = datetime.now(timezone.utc)
    if consult:
        case.consult_requested = True
        case.consult_room = case.consult_room or f"samai-{case.id}-{secrets.token_urlsafe(8)}"

    if case.triage_level == "emergency":
        _lock_as_emergency(db, case, hits)
        return
    case.status = "awaiting_review"
    notify_role(db, "doctor", ("Video consult requested" if consult else "New case to review") + f": case {case.id}",
                f"{user.name}, {case.triage_level.replace('_', ' ')}", f"/doctor/cases/{case.id}",
                "urgent" if consult or case.triage_level == "doctor_today" else "info")
    if consult:
        note = "📹 Video consultation requested. A doctor will join the call. Keep this page open; the \"Join video call\" button is ready."
    else:
        note = "✅ Your case has been sent to a doctor. You'll see their reply here."
    if case.triage_level == "doctor_today":
        note += f"\n\n⚠️ Please also see a doctor in person today. If it gets worse, call {settings.emergency_numbers}."
    else:
        note += f"\n\nIf you feel worse while waiting, call {settings.emergency_numbers} or visit a hospital."
    db.add(Message(case_id=case.id, role="system", content=note))


@router.post("/{case_id}/submit", response_model=CasePatientOut)
def submit_case(case_id: int, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    case = _get_own_case(db, case_id, user)
    if case.status not in ("intake", "ai_assessed"):
        raise HTTPException(409, "Already sent to a doctor")
    if not any(m.role == "patient" for m in case.messages):
        raise HTTPException(400, "Describe your problem first")
    _send_to_doctor(db, case, user, consult=False)
    audit(db, user, "submit_case", case.id, f"triage={case.triage_level}")
    db.commit()
    db.refresh(case)
    return case


@router.post("/{case_id}/consult", response_model=CasePatientOut)
def request_video_consult(case_id: int, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    """Ask for a live doctor video consultation (works from intake or after the AI assessment)."""
    case = _get_own_case(db, case_id, user)
    if case.status not in ("intake", "ai_assessed"):
        raise HTTPException(409, "This case is already with a doctor")
    if not any(m.role == "patient" for m in case.messages):
        raise HTTPException(400, "Describe your problem first")
    _send_to_doctor(db, case, user, consult=True)
    audit(db, user, "request_consult", case.id, f"triage={case.triage_level}")
    db.commit()
    db.refresh(case)
    return case


@router.post("/{case_id}/assessment", response_model=CasePatientOut)
def ai_assessment(case_id: int, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    """AI-direct mode (PROJECT DEMO): AI gives the patient an assessment and, when
    the safety rules allow, a prescription. Code-level safety checks always run after the AI."""
    case = _get_own_case(db, case_id, user)
    return run_ai_assessment(db, case, user)


def run_ai_assessment(db: Session, case: Case, user: User, min_messages: int = 2, floor_level: str | None = None) -> Case:
    """Shared by the chat ("Get AI assessment") and the symptom check ("Consult SAM AI").
    floor_level: a triage level the AI may not go below (e.g. from the symptom engine)."""
    if case.status != "intake":
        raise HTTPException(409, "Assessment is only available before the case goes to a doctor")
    patient_msgs = [m for m in case.messages if m.role == "patient"]
    if len(patient_msgs) < min_messages:
        raise HTTPException(400, "Please answer a few of the assistant's questions first")

    all_text = "\n".join(m.content for m in patient_msgs)
    hits = triage.check_text(all_text) + triage.check_labs([lv for r in case.reports for lv in r.lab_values])
    apply_hits(case, hits)
    if case.triage_level == "emergency":
        _lock_as_emergency(db, case, hits)
        db.commit()
        db.refresh(case)
        return case

    try:
        result = llm.patient_assessment(user, case.messages, case.reports)
    except Exception as e:
        log.exception("assessment LLM failed: %s", e)
        raise HTTPException(503, "The AI assessment is unavailable right now. You can talk to a doctor instead.")

    ai_level = result.get("triage_level")
    case.ai_triage_level = ai_level if ai_level in triage.TRIAGE_LEVELS else None
    case.triage_level = triage.highest_level([case.triage_level, case.ai_triage_level, floor_level]) or "doctor_soon"
    case.model_version = llm.model_version()

    if case.triage_level == "emergency":
        _lock_as_emergency(db, case, hits)
        db.commit()
        db.refresh(case)
        return case

    blockers = rx_safety.ai_rx_blockers(user, case.triage_level, all_text)
    proposed = result.get("prescription") or []
    if blockers:
        items, warnings = [], []
        if proposed:
            warnings.append("The AI suggested medicines, but they were withheld for safety. Please consult a doctor.")
    else:
        items, warnings = rx_safety.filter_items(proposed, user.allergies)

    result["prescription"] = items
    result["doctor_required"] = bool(blockers)
    result["doctor_required_reasons"] = blockers
    result["safety_warnings"] = warnings
    case.ai_assessment = result
    case.status = "ai_assessed"

    if items:
        db.add(Prescription(case_id=case.id, patient_id=user.id, author="ai", diagnosis=str(result.get("likely_condition", ""))[:500],
                            items=items, advice="\n".join(result.get("self_care") or []), warnings=warnings,
                            model_version=case.model_version))
    db.add(Message(case_id=case.id, role="system", content=(
        "🤖 SAM AI has prepared your assessment below. This is a project demo, not real medical advice. "
        "You can still talk to a doctor by video.")))
    audit(db, user, "ai_assessment", case.id, f"triage={case.triage_level} rx={len(items)} blockers={len(blockers)}")
    db.commit()
    db.refresh(case)
    return case


FOLLOWUP_STATUSES = {"ai_assessed", "awaiting_review", "reviewed"}
MAX_FOLLOWUPS = 30
FOLLOWUP_NEW_SYMPTOM_MSG = ("⚠️ You mentioned {labels}. This may need a doctor today, not just AI advice. "
                            "Please use \"Video call a doctor\". If it gets worse, call {emergency}.")


@router.post("/{case_id}/followup", response_model=CasePatientOut)
def ask_followup(case_id: int, data: MessageIn, user: User = Depends(require_consent), db: Session = Depends(get_db)):
    """Follow-up questions to SAM AI after the assessment. Safety rules run on every question first."""
    case = _get_own_case(db, case_id, user)
    if case.status not in FOLLOWUP_STATUSES or not (case.ai_assessment or case.final_response):
        raise HTTPException(409, "Follow-up questions are available after your assessment")
    marker = next((m.id for m in case.messages if m.role == "system" and m.content.startswith("🤖 SAM AI has prepared")), 0)
    asked = sum(1 for m in case.messages if m.role == "patient" and m.id > marker)
    if asked >= MAX_FOLLOWUPS:
        raise HTTPException(429, "You've reached the limit of follow-up questions here. Please talk to a doctor.")

    db.add(Message(case_id=case.id, role="patient", content=data.content))
    db.flush()
    hits = triage.check_text(data.content)
    raised_to = apply_hits(case, hits)
    if case.triage_level == "emergency":
        _lock_as_emergency(db, case, hits)
        audit(db, user, "emergency_lock", case.id, "follow-up")
        db.commit()
        db.refresh(case)
        return case
    if raised_to == "doctor_today":
        labels = ", ".join(h.label.lower() for h in triage.active_hits(hits))
        db.add(Message(case_id=case.id, role="system",
                       content=FOLLOWUP_NEW_SYMPTOM_MSG.format(labels=labels, emergency=settings.emergency_numbers)))
    db.refresh(case)
    try:
        reply = llm.followup_reply(user, case)
    except Exception as e:
        log.exception("follow-up LLM failed: %s", e)
        reply = "Sorry, SAM AI can't answer right now. You can still video call a doctor from this page."
    db.add(Message(case_id=case.id, role="assistant", content=reply))
    audit(db, user, "ai_followup", case.id)
    db.commit()
    db.refresh(case)
    return case

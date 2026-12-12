"""A patient's own health record: timeline (with PDF), lab trends, medicine reminders."""
from __future__ import annotations

import asyncio
import html
import logging
import uuid
from datetime import date as date_cls
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import doses as doses_mod
from ..config import settings
from ..db import SessionLocal, get_db
from ..models import Appointment, Case, MedDose, MedPlan, Prescription, Report, User
from ..notify import notify
from ..security import audit, require_consent, require_role

router = APIRouter(prefix="/api/me", tags=["records"])
patient_only = require_role("patient")
TZ = ZoneInfo(settings.hospital_tz)
log = logging.getLogger("samai.records")

LAB_LABELS = {
    "hemoglobin": ("Haemoglobin", "g/dL"), "glucose": ("Blood sugar", "mg/dL"), "hba1c": ("HbA1c", "%"),
    "wbc": ("White blood cells", ""), "platelets": ("Platelets", ""), "rbc": ("Red blood cells", ""),
    "hematocrit": ("Haematocrit", "%"), "creatinine": ("Creatinine", "mg/dL"), "urea": ("Urea", "mg/dL"),
    "cholesterol": ("Total cholesterol", "mg/dL"), "ldl": ("LDL cholesterol", "mg/dL"), "hdl": ("HDL cholesterol", "mg/dL"),
    "triglycerides": ("Triglycerides", "mg/dL"), "tsh": ("TSH (thyroid)", ""), "t3": ("T3", ""), "t4": ("T4", ""),
    "sgpt": ("SGPT / ALT (liver)", "U/L"), "sgot": ("SGOT / AST (liver)", "U/L"), "bilirubin": ("Bilirubin", "mg/dL"),
    "vitamin_d": ("Vitamin D", "ng/mL"), "vitamin_b12": ("Vitamin B12", "pg/mL"), "sodium": ("Sodium", "mmol/L"),
    "potassium": ("Potassium", "mmol/L"), "mcv": ("MCV", "fL"), "mch": ("MCH", "pg"), "mchc": ("MCHC", "g/dL"),
    "neutrophils": ("Neutrophils", "%"), "lymphocytes": ("Lymphocytes", "%"),
}
# Shown first when present: the values people usually track
LAB_ORDER = ["glucose", "hba1c", "hemoglobin", "cholesterol", "ldl", "hdl", "triglycerides", "creatinine", "tsh",
             "vitamin_d", "vitamin_b12", "platelets", "wbc"]


def _iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return (dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt).isoformat()


# ---------------------------------------------------------------- timeline

def _first_words(case: Case) -> str:
    msg = next((m.content for m in case.messages if m.role == "patient"), "")
    lines = [ln.strip() for ln in msg.splitlines() if ln.strip()]
    if lines and lines[0].lower().startswith("symptom check summary"):
        # "- Fever, 2 days, mild" lines from the symptom engine -> "Fever (2 days, mild) · Headache"
        items = [ln[2:] for ln in lines[1:] if ln.startswith("- ")]
        line = " · ".join(items)
    else:
        line = next((ln for ln in lines if not ln.lower().startswith(("no:", "warning signs"))), "")
        line = line.replace("Symptoms:", "").strip()
    return (line[:110] + "…") if len(line) > 110 else line


def build_timeline(db: Session, user: User) -> list[dict]:
    items: list[dict] = []
    for c in db.scalars(select(Case).where(Case.patient_id == user.id)):
        a = c.ai_assessment or {}
        if c.status != "records":
            items.append({
                "type": "check", "id": f"c{c.id}", "date": _iso(c.created_at),
                "title": "Symptom check", "detail": _first_words(c),
                "result": c.doctor_diagnosis or a.get("likely_condition"),
                "by": "Doctor" if c.status == "reviewed" else ("SAM AI" if a else None),
                "triage": c.doctor_triage_level or c.triage_level, "status": c.status, "link": f"/patient/cases/{c.id}",
            })
        for r in c.reports:
            vals = r.lab_values or []
            items.append({
                "type": "report", "id": f"r{r.id}", "date": _iso(r.created_at), "title": "Lab report",
                "detail": r.filename, "values": len(vals),
                "abnormal": [f"{v['name']} {v['flag']}" for v in vals if v.get("flag") in ("high", "low")][:4],
                "link": "/patient/labs" if c.status == "records" else f"/patient/cases/{c.id}",
            })
    for ap in db.scalars(select(Appointment).where(Appointment.patient_id == user.id)):
        items.append({
            "type": "visit", "id": f"v{ap.id}", "date": _iso(ap.start_at),
            "title": f"{'Video consult' if ap.mode == 'video' else 'Hospital visit'} with {ap.doctor.name}",
            "detail": ", ".join(x for x in (ap.department.name if ap.department else None, ap.hospital.name) if x),
            "result": ap.diagnosis, "advice": ap.patient_advice, "status": ap.status, "link": "/hospital",
        })
    for rx in db.scalars(select(Prescription).where(Prescription.patient_id == user.id)):
        items.append({
            "type": "rx", "id": f"p{rx.id}", "date": _iso(rx.created_at),
            "title": "Prescription" + (f" from {rx.doctor.name}" if rx.doctor else " (AI demo, not valid)"),
            "detail": rx.diagnosis, "valid": rx.author == "doctor",
            "medicines": [" ".join(x for x in (i.get("drug"), i.get("strength")) if x) for i in rx.items or []],
            "link": f"/prescriptions/{rx.id}",
        })
    items.sort(key=lambda i: i["date"] or "", reverse=True)
    return items


@router.get("/timeline")
def timeline(user: User = Depends(patient_only), db: Session = Depends(get_db)):
    return {"patient": _patient_card(user), "items": build_timeline(db, user)}


def _patient_card(u: User) -> dict:
    return {"name": u.name, "age": u.age, "sex": u.sex, "allergies": u.allergies, "conditions": u.conditions,
            "medications": u.medications, "phone": u.phone}


TYPE_NAME = {"check": "Symptom check", "visit": "Visit", "rx": "Prescription", "report": "Lab report"}
TRIAGE_NAME = {"self_care": "Self-care", "doctor_soon": "See a doctor soon", "doctor_today": "See a doctor today",
               "emergency": "Emergency"}
STATUS_NAME = {"booked": "Booked", "checked_in": "Checked in", "in_consultation": "With doctor", "completed": "Completed",
               "cancelled": "Cancelled", "no_show": "Missed", "reviewed": "Doctor replied", "ai_assessed": "AI assessed",
               "awaiting_review": "With doctor", "intake": "Not finished", "emergency": "Emergency"}


def _local(iso: str | None) -> str:
    if not iso:
        return ""
    return datetime.fromisoformat(iso).astimezone(TZ).strftime("%d %b %Y, %I:%M %p")


def timeline_pdf(user: User, items: list[dict]) -> bytes:
    import pymupdf

    e = html.escape
    card = _patient_card(user)
    facts = [("Age", f"{card['age']}" if card["age"] is not None else "Not given"), ("Sex", (card["sex"] or "Not given").title()),
             ("Allergies", card["allergies"] or "None recorded"), ("Long-term conditions", card["conditions"] or "None recorded"),
             ("Regular medicines", card["medications"] or "None recorded")]
    rows = []
    for it in items:
        bits = []
        if it.get("detail"):
            bits.append(e(it["detail"]))
        if it.get("result"):
            bits.append(f"<b>Result:</b> {e(it['result'])}" + (f" ({e(it['by'])})" if it.get("by") else ""))
        if it.get("triage"):
            bits.append(f"<b>Urgency:</b> {TRIAGE_NAME.get(it['triage'], it['triage'])}")
        if it.get("advice"):
            bits.append(f"<b>Advice:</b> {e(it['advice'])}")
        if it.get("medicines"):
            bits.append(f"<b>Medicines:</b> {e(', '.join(it['medicines']))}")
        if it.get("abnormal"):
            bits.append(f"<b>Out of range:</b> {e(', '.join(it['abnormal']))}")
        if it.get("status") and it["type"] == "visit":
            bits.append(f"<b>Status:</b> {STATUS_NAME.get(it['status'], it['status'])}")
        rows.append(f"""<tr><td class="d">{_local(it['date'])}</td><td><span class="k">{TYPE_NAME[it['type']]}</span><br/>
            <b>{e(it['title'])}</b><br/>{'<br/>'.join(bits)}</td></tr>""")
    body = f"""
    <h1>Health timeline</h1>
    <p class="sub">{e(user.name)} &#183; made on {datetime.now(TZ).strftime('%d %b %Y')} by SAM AI</p>
    <table class="facts">{''.join(f'<tr><th>{k}</th><td>{e(str(v))}</td></tr>' for k, v in facts)}</table>
    <h2>Everything, newest first ({len(items)} {'entry' if len(items) == 1 else 'entries'})</h2>
    <table class="tl">{''.join(rows) or '<tr><td>No records yet.</td></tr>'}</table>
    <p class="note">This is a project demo. AI results are not a diagnosis, and AI prescriptions are not valid.
    Show this record to your doctor. In an emergency call 112 or 108.</p>"""
    css = """
    * { font-family: sans-serif; }
    body { font-size: 10pt; color: #0f2d4a; line-height: 1.4; }
    h1 { font-size: 20pt; color: #1764e8; margin: 0 0 2px 0; }
    h2 { font-size: 12pt; margin: 18px 0 6px 0; }
    .sub { color: #5b6b7f; margin: 0 0 12px 0; }
    table { width: 100%; border-collapse: collapse; }
    .facts th { text-align: left; width: 32%; color: #5b6b7f; font-weight: normal; padding: 3px 0; }
    .facts td { padding: 3px 0; }
    .tl td { padding: 7px 6px; border-bottom: 1px solid #dfe6ee; vertical-align: top; }
    .tl td.d { width: 26%; color: #5b6b7f; }
    .k { color: #0e9f86; font-size: 8.5pt; }
    .note { margin-top: 16px; color: #8a4b00; font-size: 8.5pt; }
    """
    story = pymupdf.Story(html=f"<html><body>{body}</body></html>", user_css=css)
    import io
    buf = io.BytesIO()
    writer = pymupdf.DocumentWriter(buf)
    mediabox = pymupdf.paper_rect("a4")
    where = mediabox + (42, 42, -42, -48)
    more = 1
    while more:
        dev = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(dev)
        writer.end_page()
    writer.close()
    # page numbers
    doc = pymupdf.open(stream=buf.getvalue(), filetype="pdf")
    for i, page in enumerate(doc, start=1):
        page.insert_text((42, mediabox.height - 24), f"SAM AI health timeline - {user.name} - page {i} of {doc.page_count}",
                         fontsize=7.5, color=(0.45, 0.5, 0.56))
    doc.set_metadata({"title": f"Health timeline - {user.name}", "producer": "SAM AI"})
    out = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return out


@router.get("/timeline.pdf")
def timeline_pdf_download(user: User = Depends(patient_only), db: Session = Depends(get_db)):
    data = timeline_pdf(user, build_timeline(db, user))
    audit(db, user, "download_timeline_pdf")
    db.commit()
    name = f"health-timeline-{datetime.now(TZ).strftime('%Y-%m-%d')}.pdf"
    return Response(data, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ---------------------------------------------------------------- lab trends

@router.get("/labs")
def lab_trends(user: User = Depends(patient_only), db: Session = Depends(get_db)):
    """Every lab value from the patient's uploaded reports, grouped by test.
    The flag (high/low) comes from the range printed on that report, not from the AI."""
    reports = db.scalars(select(Report).join(Case).where(Case.patient_id == user.id).order_by(Report.created_at)).all()
    series: dict[str, dict] = {}
    for r in reports:
        for v in r.lab_values or []:
            key = v.get("canonical")
            if not key or v.get("value") is None:
                continue
            label, unit = LAB_LABELS.get(key, (v.get("name") or key, ""))
            s = series.setdefault(key, {"key": key, "label": label, "unit": v.get("unit") or unit, "points": []})
            s["points"].append({"date": _iso(r.created_at), "value": v["value"], "flag": v.get("flag"),
                                "ref_low": v.get("ref_low"), "ref_high": v.get("ref_high"),
                                "report": r.filename, "case_id": r.case_id})
    out = []
    for s in series.values():
        pts = s["points"]
        last = pts[-1]
        prev = pts[-2] if len(pts) > 1 else None
        s["latest"] = last
        s["change"] = (round(last["value"] - prev["value"], 2) if prev else None)
        # Direction is judged only against the range printed on the report, never by the AI:
        # "back_in" = moved into range, "closer"/"further" = how far outside the range it is now.
        s["direction"] = None
        if prev:
            def outside(p):
                lo, hi = p.get("ref_low"), p.get("ref_high")
                if lo is not None and p["value"] < lo:
                    return lo - p["value"]
                if hi is not None and p["value"] > hi:
                    return p["value"] - hi
                return 0.0
            now_out, before_out = outside(last), outside(prev)
            if now_out == 0 and before_out > 0:
                s["direction"] = "back_in"
            elif now_out > 0:
                s["direction"] = "closer" if now_out < before_out else "further" if now_out > before_out else None
        out.append(s)
    rank = {k: i for i, k in enumerate(LAB_ORDER)}
    out.sort(key=lambda s: (-(len(s["points"]) > 1), rank.get(s["key"], 99), s["label"]))
    return {"reports": len(reports), "series": out}


def _records_case(db: Session, user: User) -> Case:
    """Reports added straight to the record (not part of a symptom check) live in one
    hidden "records" case per patient, so the existing report storage is reused."""
    c = db.scalar(select(Case).where(Case.patient_id == user.id, Case.status == "records"))
    if not c:
        c = Case(patient_id=user.id, status="records")
        db.add(c)
        db.flush()
    return c


@router.post("/reports")
async def add_report(file: UploadFile = File(...), user: User = Depends(require_consent), db: Session = Depends(get_db)):
    """Add a lab report to the health record. Values are read, compared to the range printed
    on the report, and the same lab safety rules as a consultation are applied."""
    from .. import labs, triage
    from .cases import _sniff

    if user.role != "patient":
        raise HTTPException(403, "Not allowed")
    data = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File is larger than {settings.max_upload_mb} MB")
    kind = _sniff(data)
    if not kind:
        raise HTTPException(415, "Only PDF, JPG and PNG files are supported")
    mime, ext = kind
    case = _records_case(db, user)
    folder = settings.upload_dir / str(case.id)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{uuid.uuid4().hex}{ext}"
    path.write_bytes(data)
    try:
        text, method = labs.extract_text(data, mime)
    except Exception:
        log.exception("extraction failed")
        text, method = "", "failed"
    values = labs.parse_lab_values(text)
    db.add(Report(case_id=case.id, filename=(file.filename or "report")[:255], stored_path=str(path),
                  mime_type=mime, extracted_text=text, extraction_method=method, lab_values=values))
    hits = triage.check_labs(values)
    level = triage.level_from_hits(hits) if hits else None
    if level == "emergency":
        notify(db, user.id, "Some results need urgent care",
               f"{', '.join(h.label for h in hits)}. Call {settings.emergency_numbers} or go to the nearest emergency now.",
               "/patient/labs", "urgent")
    elif level:
        notify(db, user.id, "Show these results to a doctor today", ", ".join(h.label for h in hits),
               "/patient/check", "urgent")
    audit(db, user, "add_record_report", case.id, f"{method}, {len(values)} values")
    db.commit()
    return {"values": values, "read": len(values), "method": method,
            "alert": {"level": level, "labels": [h.label for h in hits]} if level else None}


# ---------------------------------------------------------------- medicine reminders

def _own_rx(db: Session, user: User, rx_id: int) -> Prescription:
    rx = db.get(Prescription, rx_id)
    owner = rx.patient_id if rx and rx.patient_id else (rx.case.patient_id if rx and rx.case else None)
    if not rx or owner != user.id:
        raise HTTPException(404, "Prescription not found")
    return rx


@router.get("/reminders/suggest/{rx_id}")
def suggest_plan(rx_id: int, user: User = Depends(patient_only), db: Session = Depends(get_db)):
    """What the reminder schedule would look like, for the patient to check before saving."""
    rx = _own_rx(db, user, rx_id)
    existing = {p.item_index for p in db.scalars(select(MedPlan).where(MedPlan.prescription_id == rx.id, MedPlan.active.is_(True)))}
    return {"prescription_id": rx.id, "valid": rx.author == "doctor",
            "doctor": rx.doctor.name if rx.doctor else None, "diagnosis": rx.diagnosis,
            "items": [{**doses_mod.plan_for(i), "index": k, "already": k in existing} for k, i in enumerate(rx.items or [])]}


class PlanItem(BaseModel):
    index: int = Field(ge=0)
    times: list[str] = Field(min_length=1, max_length=6)
    days: int = Field(ge=1, le=doses_mod.MAX_DAYS)

    @field_validator("times")
    @classmethod
    def _times(cls, v: list[str]) -> list[str]:
        for t in v:
            try:
                hh, mm = t.split(":")
                assert 0 <= int(hh) <= 23 and 0 <= int(mm) <= 59 and len(t) == 5
            except Exception:
                raise ValueError("Times must look like 08:00")
        return sorted(set(v))


class PlanIn(BaseModel):
    prescription_id: int
    items: list[PlanItem] = Field(min_length=1, max_length=20)
    start: str | None = None  # YYYY-MM-DD, default today


@router.post("/reminders")
def create_plans(data: PlanIn, user: User = Depends(patient_only), db: Session = Depends(get_db)):
    rx = _own_rx(db, user, data.prescription_id)
    if rx.author != "doctor":
        raise HTTPException(400, "Reminders are only made from a doctor's prescription. AI prescriptions in this demo are not valid.")
    start = date_cls.fromisoformat(data.start) if data.start else datetime.now(TZ).date()
    now = datetime.now(timezone.utc)
    made = []
    for it in data.items:
        if it.index >= len(rx.items or []):
            raise HTTPException(400, "That medicine isn't on this prescription")
        info = doses_mod.plan_for(rx.items[it.index])
        if info["as_needed"]:
            continue
        for old in db.scalars(select(MedPlan).where(MedPlan.prescription_id == rx.id, MedPlan.item_index == it.index,
                                                    MedPlan.active.is_(True))):
            _stop(db, old)
        plan = MedPlan(patient_id=user.id, prescription_id=rx.id, item_index=it.index, drug=info["drug"][:160],
                       dose=info["dose"][:80], instructions=info["instructions"], times=it.times,
                       start_date=start.isoformat(), days=it.days)
        db.add(plan)
        db.flush()
        for d in range(it.days):
            day = start + timedelta(days=d)
            for t in it.times:
                hh, mm = map(int, t.split(":"))
                due = datetime.combine(day, time(hh, mm), TZ).astimezone(timezone.utc)
                if due < now - timedelta(minutes=30):
                    continue  # don't fill the list with doses that were already due before saving
                db.add(MedDose(plan_id=plan.id, patient_id=user.id, due_at=due))
        made.append(plan.id)
    audit(db, user, "create_reminders", detail=f"rx={rx.id} plans={len(made)}")
    db.commit()
    return {"created": made}


def _stop(db: Session, plan: MedPlan) -> None:
    plan.active = False
    now = datetime.now(timezone.utc)
    for d in plan.doses:
        if d.status == "due" and d.due_at > now:
            db.delete(d)


def _dose_out(d: MedDose) -> dict:
    return {"id": d.id, "plan_id": d.plan_id, "drug": d.plan.drug, "dose": d.plan.dose,
            "instructions": d.plan.instructions, "due_at": _iso(d.due_at), "status": d.status,
            "marked_at": _iso(d.marked_at)}


def _plan_out(p: MedPlan, now: datetime) -> dict:
    past = [d for d in p.doses if d.due_at <= now]
    taken = sum(1 for d in past if d.status == "taken")
    end = date_cls.fromisoformat(p.start_date) + timedelta(days=p.days - 1)
    return {"id": p.id, "drug": p.drug, "dose": p.dose, "instructions": p.instructions, "times": p.times,
            "start_date": p.start_date, "end_date": end.isoformat(), "days": p.days, "active": p.active,
            "prescription_id": p.prescription_id, "total": len(p.doses), "past": len(past), "taken": taken,
            "missed": sum(1 for d in past if d.status != "taken" and d.due_at < now - timedelta(hours=2)),
            "adherence": round(100 * taken / len(past)) if past else None,
            "finished": end < datetime.now(TZ).date()}


@router.get("/reminders")
def reminders(date: str | None = None, user: User = Depends(patient_only), db: Session = Depends(get_db)):
    day = date_cls.fromisoformat(date) if date else datetime.now(TZ).date()
    s = datetime.combine(day, time.min, TZ).astimezone(timezone.utc)
    doses = db.scalars(select(MedDose).where(MedDose.patient_id == user.id, MedDose.due_at >= s,
                                             MedDose.due_at < s + timedelta(days=1)).order_by(MedDose.due_at)).all()
    now = datetime.now(timezone.utc)
    plans = db.scalars(select(MedPlan).where(MedPlan.patient_id == user.id).order_by(MedPlan.active.desc(), MedPlan.id.desc())).all()
    rx_ids = {p.prescription_id for p in plans if p.active}
    # Doctor prescriptions without reminders yet, to offer "Set reminders"
    available = db.scalars(select(Prescription).where(Prescription.patient_id == user.id, Prescription.author == "doctor")
                           .order_by(Prescription.id.desc()).limit(10)).all()
    return {
        "date": day.isoformat(),
        "doses": [_dose_out(d) for d in doses],
        "plans": [_plan_out(p, now) for p in plans],
        "prescriptions": [{"id": r.id, "date": _iso(r.created_at), "doctor": r.doctor.name if r.doctor else None,
                           "diagnosis": r.diagnosis, "medicines": len(r.items or []), "has_reminders": r.id in rx_ids}
                          for r in available],
    }


class MarkIn(BaseModel):
    status: str = Field(pattern="^(taken|skipped|due)$")


@router.post("/doses/{dose_id}")
def mark_dose(dose_id: int, data: MarkIn, user: User = Depends(patient_only), db: Session = Depends(get_db)):
    d = db.get(MedDose, dose_id)
    if not d or d.patient_id != user.id:
        raise HTTPException(404, "Dose not found")
    if data.status != "due" and d.due_at > datetime.now(timezone.utc) + timedelta(hours=3):
        raise HTTPException(409, "This dose isn't due yet")
    d.status = data.status
    d.marked_at = datetime.now(timezone.utc) if data.status != "due" else None
    db.commit()
    return _dose_out(d)


@router.delete("/reminders/{plan_id}")
def stop_plan(plan_id: int, user: User = Depends(patient_only), db: Session = Depends(get_db)):
    p = db.get(MedPlan, plan_id)
    if not p or p.patient_id != user.id:
        raise HTTPException(404, "Reminder not found")
    _stop(db, p)
    audit(db, user, "stop_reminder", detail=f"plan={p.id}")
    db.commit()
    return {"stopped": True}


# ---------------------------------------------------------------- reminder sender

def send_due_reminders(db: Session, now: datetime | None = None) -> int:
    """Turn doses that are due now into a notification (bell + live alert). Runs every minute."""
    now = now or datetime.now(timezone.utc)
    due = db.scalars(select(MedDose).join(MedPlan).where(
        MedPlan.active.is_(True), MedDose.status == "due", MedDose.reminded.is_(False),
        MedDose.due_at <= now, MedDose.due_at >= now - timedelta(minutes=30))).all()
    by_user: dict[tuple[int, datetime], list[MedDose]] = {}
    for d in due:
        by_user.setdefault((d.patient_id, d.due_at), []).append(d)
        d.reminded = True
    for (uid, at), ds in by_user.items():
        names = ", ".join(f"{d.plan.drug}{' (' + d.plan.dose + ')' if d.plan.dose else ''}" for d in ds)
        notify(db, uid, "Time for your medicine", f"{at.astimezone(TZ).strftime('%I:%M %p')}: {names}. Tap to mark it taken.",
               "/patient/medicines", "medicine")
    db.commit()
    return len(due)


async def reminder_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(_tick)
        except Exception:  # never let the loop die
            log.exception("reminder loop failed")
        await asyncio.sleep(30)


def _tick() -> None:
    with SessionLocal() as db:
        send_due_reminders(db)

"""AI-direct mode, prescriptions, video consult, hospital routing and booking."""
import os
import tempfile
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

_tmp = tempfile.mkdtemp()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/test.db")
os.environ.setdefault("UPLOAD_DIR", f"{_tmp}/uploads")
os.environ.setdefault("LLM_PROVIDER", "mock")

from fastapi.testclient import TestClient  # noqa: E402

from app import routing, rx_safety  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Department, Hospital, User  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


# ---------- pure functions ----------

def test_allergy_family_and_blocked_drugs_removed():
    items = [
        {"drug": "Amoxicillin", "strength": "500 mg"},
        {"drug": "Paracetamol", "strength": "500 mg"},
        {"drug": "Alprazolam", "strength": "0.25 mg"},
    ]
    safe, warnings = rx_safety.filter_items(items, "Penicillin allergy")
    assert [i["drug"] for i in safe] == ["Paracetamol"]
    assert len(warnings) == 2


def test_no_allergies_text_keeps_items():
    safe, warnings = rx_safety.filter_items([{"drug": "Cetirizine"}], "none")
    assert len(safe) == 1 and not warnings


def test_blockers():
    child = SimpleNamespace(age=8, conditions=None)
    adult_ckd = SimpleNamespace(age=50, conditions="CKD stage 3")
    adult = SimpleNamespace(age=30, conditions=None)
    assert rx_safety.ai_rx_blockers(child, "self_care", "")
    assert rx_safety.ai_rx_blockers(adult_ckd, "self_care", "")
    assert rx_safety.ai_rx_blockers(adult, "self_care", "I am pregnant")
    assert rx_safety.ai_rx_blockers(adult, "doctor_today", "")
    assert rx_safety.ai_rx_blockers(adult, "self_care", "mild cold") == []


def test_routing():
    assert routing.route("itching and red rash on arms")["department_code"] == "dermatology"
    assert routing.route("knee pain while climbing stairs")["department_code"] == "orthopedics"
    assert routing.route("my ear hurts and throat pain")["department_code"] == "ent"
    assert routing.route("fever and cough", age=6)["department_code"] == "pediatrics"
    assert routing.route("I feel unwell")["department_code"] == "general_medicine"
    em = routing.route("sudden chest pain and sweating")
    assert em["department_code"] == "emergency" and em["triage_level"] == "emergency"


# ---------- API flows ----------

def _patient(email, **extra):
    body = {"email": email, "password": "password123", "name": "Test Patient", "age": 30, "sex": "male",
            "accept_consent": True, **extra}
    r = client.post("/api/auth/register", json=body)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _login(email, password="password123"):
    return {"Authorization": f"Bearer {client.post('/api/auth/login', json={'email': email, 'password': password}).json()['token']}"}


def _chat(h, cid, *msgs):
    for m in msgs:
        r = client.post(f"/api/cases/{cid}/messages", headers=h, json={"content": m})
        assert r.status_code == 200, r.text
    return r.json()


def test_ai_assessment_prescribes_and_filters_allergy():
    h = _patient("ai1@test.com", allergies="cetirizine")
    cid = client.post("/api/cases", headers=h).json()["id"]
    _chat(h, cid, "runny nose and sneezing since yesterday", "mild, 3 out of 10, no fever")
    r = client.post(f"/api/cases/{cid}/assessment", headers=h)
    assert r.status_code == 200, r.text
    c = r.json()
    assert c["status"] == "ai_assessed"
    drugs = [i["drug"] for i in c["ai_assessment"]["prescription"]]
    assert "Paracetamol" in drugs and "Cetirizine" not in drugs  # allergy removed
    assert c["ai_assessment"]["safety_warnings"]
    rx = c["prescriptions"][0]
    assert rx["author"] == "ai"
    full = client.get(f"/api/prescriptions/{rx['id']}", headers=h).json()
    assert full["valid"] is False and "NOT A VALID PRESCRIPTION" in full["notice"]

    # another patient cannot read it
    other = _patient("ai1b@test.com")
    assert client.get(f"/api/prescriptions/{rx['id']}", headers=other).status_code == 404


def test_ai_refers_child_to_doctor_without_prescription():
    h = _patient("ai2@test.com", age=9)
    cid = client.post("/api/cases", headers=h).json()["id"]
    _chat(h, cid, "fever and body pain since 1 day", "around 100 F")
    c = client.post(f"/api/cases/{cid}/assessment", headers=h).json()
    assert c["ai_assessment"]["doctor_required"] is True
    assert c["ai_assessment"]["prescription"] == []
    assert c["prescriptions"] == []


def test_emergency_blocks_assessment():
    h = _patient("ai3@test.com")
    cid = client.post("/api/cases", headers=h).json()["id"]
    c = _chat(h, cid, "I fainted this morning")
    assert c["status"] == "emergency"
    assert client.post(f"/api/cases/{cid}/assessment", headers=h).status_code == 409


def test_video_consult_and_doctor_prescription():
    h = _patient("vc@test.com")
    with SessionLocal() as db:
        db.add(User(email="vcdoc@test.com", password_hash=hash_password("password123"), name="VC Doc",
                    role="doctor", registration_number="R1"))
        db.commit()
    d = _login("vcdoc@test.com")
    cid = client.post("/api/cases", headers=h).json()["id"]
    _chat(h, cid, "acidity and burning after meals", "for a week, 4 out of 10")
    client.post(f"/api/cases/{cid}/assessment", headers=h)
    c = client.post(f"/api/cases/{cid}/consult", headers=h).json()
    assert c["status"] == "awaiting_review" and c["consult_requested"] and c["consult_room"].startswith(f"samai-{cid}-")

    q = client.get("/api/doctor/queue", headers=d).json()
    assert next(x for x in q if x["id"] == cid)["consult_requested"] is True
    dc = client.get(f"/api/doctor/cases/{cid}", headers=d).json()
    assert dc["ai_assessment"]["likely_condition"].startswith("Acidity")
    assert dc["consult_room"] == c["consult_room"]

    r = client.post(f"/api/doctor/cases/{cid}/review", headers=d, json={
        "decision": "agree", "doctor_triage_level": "self_care", "diagnosis": "GERD",
        "final_response": "Take as prescribed.", "advice": "Avoid late dinners",
        "prescription_items": [{"drug": "Pantoprazole", "strength": "40 mg", "dose": "1 tab",
                                "frequency": "OD", "duration": "14 days", "instructions": "before breakfast"}],
    })
    assert r.status_code == 200, r.text
    rxs = client.get(f"/api/cases/{cid}", headers=h).json()["prescriptions"]
    doc_rx = next(x for x in rxs if x["author"] == "doctor")
    full = client.get(f"/api/prescriptions/{doc_rx['id']}", headers=h).json()
    assert full["valid"] is True and full["doctor"]["registration_number"] == "R1"


def _hospital():
    with SessionLocal() as db:
        h = Hospital(name="Test Hospital", city="Delhi", emergency_phone="108")
        db.add(h)
        db.flush()
        derm = Department(hospital_id=h.id, code="dermatology", name="Dermatology")
        gm = Department(hospital_id=h.id, code="general_medicine", name="General Medicine")
        db.add_all([derm, gm])
        db.flush()
        doc = User(email="derm@test.com", password_hash=hash_password("password123"), name="Derm Doc",
                   role="doctor", registration_number="R2", hospital_id=h.id, department_id=derm.id)
        doc2 = User(email="derm2@test.com", password_hash=hash_password("password123"), name="Derm Doc 2",
                    role="doctor", registration_number="R3", hospital_id=h.id, department_id=derm.id)
        rec = User(email="rec@test.com", password_hash=hash_password("password123"), name="Rec",
                   role="reception", hospital_id=h.id)
        db.add_all([doc, doc2, rec])
        db.commit()
        return h.id


def _set_hours(email):
    """Doctor sets every day 00:00-23:45 through the real API."""
    hd = _login(email)
    r = client.put("/api/doctor/availability", headers=hd, json={"windows": [
        {"weekday": d, "start": "00:00", "end": "23:45", "slot_minutes": 15} for d in range(7)]})
    assert r.status_code == 200, r.text
    return hd


def test_hospital_route_book_and_reception():
    hid = _hospital()
    _set_hours("derm@test.com")
    _set_hours("derm2@test.com")
    h = _patient("hosp@test.com")
    # pick a weekday so slots exist (Sunday is closed)
    day = datetime.now(timezone.utc).date() + timedelta(days=1)
    while day.weekday() == 6:
        day += timedelta(days=1)

    r = client.post("/api/hospitals/route", headers=h,
                    json={"hospital_id": hid, "symptoms": "itchy rash on my hands for a week", "date": day.isoformat()})
    body = r.json()
    assert body["department"]["name"] == "Dermatology"
    doc = body["doctors"][0]
    slot = doc["slots"][0]

    appt = client.post("/api/appointments", headers=h, json={
        "doctor_id": doc["id"], "start_at": slot, "reason": "itchy rash", "routing": body}).json()
    assert appt["status"] == "booked" and appt["department"]["name"] == "Dermatology"

    # same slot can't be booked twice
    h2 = _patient("hosp2@test.com")
    r = client.post("/api/appointments", headers=h2, json={"doctor_id": doc["id"], "start_at": slot, "reason": "rash"})
    assert r.status_code == 409

    # emergency text can't be booked as OPD
    r = client.post("/api/appointments", headers=h2, json={"doctor_id": doc["id"], "start_at": doc["slots"][1],
                                                           "reason": "severe chest pain right now"})
    assert r.status_code == 409 and "emergency" in r.json()["detail"].lower()

    # emergency routing returns no OPD doctors
    em = client.post("/api/hospitals/route", headers=h, json={"hospital_id": hid, "symptoms": "can't breathe"}).json()
    assert em["department_code"] == "emergency" and em["doctors"] == []

    rec = _login("rec@test.com")
    lst = client.get(f"/api/hospital/appointments?date={day.isoformat()}", headers=rec).json()
    assert any(a["id"] == appt["id"] for a in lst)
    docs = client.get("/api/hospital/doctors", headers=rec).json()
    other = next(d for d in docs if d["id"] != doc["id"])
    r = client.patch(f"/api/hospital/appointments/{appt['id']}", headers=rec,
                     json={"status": "checked_in", "doctor_id": other["id"]})
    assert r.json()["status"] == "checked_in" and r.json()["doctor"]["id"] == other["id"]

    # patients can't use reception routes
    assert client.get("/api/hospital/appointments", headers=h).status_code == 403
    # cancel own booking only works while booked
    assert client.post(f"/api/appointments/{appt['id']}/cancel", headers=h).status_code == 409


def test_doctor_availability_rules_and_leave():
    with SessionLocal() as db:
        h = Hospital(name="Avail Hospital")
        db.add(h)
        db.flush()
        dept = Department(hospital_id=h.id, code="ent", name="ENT")
        db.add(dept)
        db.flush()
        db.add(User(email="avail@test.com", password_hash=hash_password("password123"), name="Avail Doc",
                    role="doctor", registration_number="R9", hospital_id=h.id, department_id=dept.id))
        db.commit()
        hid, did = h.id, dept.id
    hd = _login("avail@test.com")
    pat = _patient("availpat@test.com")
    day = (datetime.now(timezone.utc) + timedelta(days=2)).date()

    # no hours set yet -> no slots, and nothing in the next weeks either
    docs = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pat).json()
    assert docs[0]["slots"] == [] and docs[0]["next_available"] is None

    # invalid: end before start, overlap
    bad = client.put("/api/doctor/availability", headers=hd, json={"windows": [{"weekday": 0, "start": "12:00", "end": "09:00"}]})
    assert bad.status_code == 400
    bad = client.put("/api/doctor/availability", headers=hd, json={"windows": [
        {"weekday": 0, "start": "09:00", "end": "12:00"}, {"weekday": 0, "start": "11:00", "end": "13:00"}]})
    assert bad.status_code == 400

    # only the weekday of `day`, 10:00-11:00, 20-minute slots -> 3 slots
    r = client.put("/api/doctor/availability", headers=hd, json={"windows": [
        {"weekday": day.weekday(), "start": "10:00", "end": "11:00", "slot_minutes": 20}]})
    assert r.status_code == 200 and r.json()["linked_to_hospital"] is True
    docs = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pat).json()
    assert len(docs[0]["slots"]) == 3

    # the day before has no hours -> next_available points to `day`
    prev = day - timedelta(days=1)
    docs = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={prev}", headers=pat).json()
    assert docs[0]["slots"] == [] and docs[0]["next_available"] == day.isoformat()

    # leave on that day removes the slots
    client.post("/api/doctor/leaves", headers=hd, json={"date": day.isoformat(), "reason": "Conference"})
    docs = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pat).json()
    assert docs[0]["slots"] == []
    leaves = client.get("/api/doctor/leaves", headers=hd).json()
    client.delete(f"/api/doctor/leaves/{leaves[0]['id']}", headers=hd)

    # preview marks booked slots as taken
    slot = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pat).json()[0]["slots"][0]
    doc_id = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pat).json()[0]["id"]
    client.post("/api/appointments", headers=pat, json={"doctor_id": doc_id, "start_at": slot, "reason": "ear pain"})
    pv = client.get(f"/api/doctor/availability/preview?date={day}", headers=hd).json()["slots"]
    assert pv[0]["taken"] is True and pv[1]["taken"] is False

    # patients can't edit availability
    assert client.put("/api/doctor/availability", headers=pat, json={"windows": []}).status_code == 403

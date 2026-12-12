"""v1.7: phone OTP + account claim, live queue alerts, health timeline + PDF,
lab trends, medicine reminders."""
import io
import os
import tempfile
from datetime import datetime, timedelta, timezone

_tmp = tempfile.mkdtemp()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/v17.db")
os.environ.setdefault("UPLOAD_DIR", f"{_tmp}/uploads")
os.environ["LLM_PROVIDER"] = "mock"

from fastapi.testclient import TestClient  # noqa: E402

from app import doses, live  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Department, DoctorAvailability, Hospital, MedDose, Notification, Prescription, User  # noqa: E402
from app.routers.records import send_due_reminders  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


def _login(email, pw="password123"):
    r = client.post("/api/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _setup():
    with SessionLocal() as db:
        h = Hospital(name="V17 Hospital", city="Delhi", emergency_phone="108")
        db.add(h)
        db.flush()
        dept = Department(hospital_id=h.id, code="general_medicine", name="General Medicine")
        db.add(dept)
        db.flush()
        doc = User(email="v17doc@example.com", password_hash=hash_password("password123"), name="Dr. Live", role="doctor",
                   registration_number="R17", hospital_id=h.id, department_id=dept.id, room="Room 4")
        rec = User(email="v17desk@example.com", password_hash=hash_password("password123"), name="Desk V17",
                   role="reception", hospital_id=h.id)
        db.add_all([doc, rec])
        db.flush()
        for wd in range(7):
            db.add(DoctorAvailability(doctor_id=doc.id, weekday=wd, start="00:00", end="23:59", slot_minutes=15))
        db.commit()
        return doc.id


DOC = _setup()
DESK = _login("v17desk@example.com")
DOCH = _login("v17doc@example.com")


def _walk_in(name, phone):
    p = client.post("/api/reception/patients", headers=DESK, json={"name": name, "phone": phone, "consent_given": True})
    assert p.status_code == 200, p.text
    return p.json()["id"]


def _book(pid):
    r = client.post("/api/reception/appointments", headers=DESK, json={
        "patient_id": pid, "doctor_id": DOC, "reason": "Fever", "walk_in": True, "check_in": True})
    if r.status_code == 409:  # late at night: no slot left today
        r = client.post("/api/reception/appointments", headers=DESK, json={
            "patient_id": pid, "doctor_id": DOC, "reason": "Fever", "walk_in": True, "overflow": True, "check_in": True})
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------- dose parser

def test_dose_parser():
    assert doses.parse_frequency("1-0-1") == (["08:00", "21:00"], False)
    assert doses.parse_frequency("1-1-1")[0] == ["08:00", "14:00", "21:00"]
    assert doses.parse_frequency("0-0-1")[0] == ["21:00"]
    assert doses.parse_frequency("BD")[0] == ["08:00", "21:00"]
    assert doses.parse_frequency("twice daily")[0] == ["08:00", "21:00"]
    assert doses.parse_frequency("TDS")[0] == ["08:00", "14:00", "21:00"]
    assert doses.parse_frequency("OD")[0] == ["08:00"]
    assert doses.parse_frequency("HS")[0] == ["21:00"]
    assert doses.parse_frequency("every 8 hours")[0] == ["06:00", "14:00", "22:00"]
    assert doses.parse_frequency("SOS")[0] is None
    assert doses.parse_frequency("as needed")[0] is None
    assert doses.parse_frequency("whenever")[1] is True  # unknown: marked guessed
    assert doses.parse_days("5 days") == (5, False)
    assert doses.parse_days("2 weeks") == (14, False)
    assert doses.parse_days("1 month") == (30, False)
    assert doses.parse_days("10 din") == (10, False)
    assert doses.parse_days("")[1] is True
    assert doses.parse_days("6 months")[0] == doses.MAX_DAYS


# ---------------------------------------------------------------- OTP + claim

def test_otp_login_and_claim():
    pid = _walk_in("Sunita Devi", "9811122233")
    assert client.post("/api/auth/otp/start", json={"phone": "12345"}).status_code == 400
    assert client.post("/api/auth/otp/start", json={"phone": "9000000001"}).status_code == 404  # demo mode says so
    r = client.post("/api/auth/otp/start", json={"phone": "+91 98111 22233"})
    assert r.status_code == 200, r.text
    code = r.json()["demo_code"]
    assert len(code) == 6 and r.json()["to"].endswith("2233")
    # resend too soon
    assert client.post("/api/auth/otp/start", json={"phone": "9811122233"}).status_code == 429
    wrong = "000000" if code != "000000" else "111111"
    bad = client.post("/api/auth/otp/verify", json={"phone": "9811122233", "code": wrong})
    assert bad.status_code == 400 and "4 tries left" in bad.json()["detail"]
    ok = client.post("/api/auth/otp/verify", json={"phone": "9811122233", "code": code})
    assert ok.status_code == 200, ok.text
    assert ok.json()["user"]["id"] == pid and ok.json()["user"]["needs_setup"] is True
    # the code works only once
    assert client.post("/api/auth/otp/verify", json={"phone": "9811122233", "code": code}).status_code == 400
    h = {"Authorization": f"Bearer {ok.json()['token']}"}
    assert client.post("/api/auth/claim", headers=h, json={"password": "newpass123", "accept_consent": False}).status_code == 400
    c = client.post("/api/auth/claim", headers=h, json={"password": "newpass123", "email": "sunita@example.com", "accept_consent": True})
    assert c.status_code == 200, c.text
    assert c.json()["needs_setup"] is False and c.json()["email"] == "sunita@example.com"
    assert client.post("/api/auth/claim", headers=h, json={"password": "newpass123", "accept_consent": True}).status_code == 409
    # and now they can log in with email + password
    _login("sunita@example.com", "newpass123")


def test_otp_lockout_after_wrong_tries():
    _walk_in("Lock Test", "9822233344")
    code = client.post("/api/auth/otp/start", json={"phone": "9822233344"}).json()["demo_code"]
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        client.post("/api/auth/otp/verify", json={"phone": "9822233344", "code": wrong})
    # even the right code is refused now
    assert client.post("/api/auth/otp/verify", json={"phone": "9822233344", "code": code}).status_code == 429


# ---------------------------------------------------------------- live queue alerts

def test_queue_alerts_and_live_updates():
    p1, p2 = _walk_in("Queue One", "9833344455"), _walk_in("Queue Two", "9844455566")
    a1, a2 = _book(p1), _book(p2)
    assert a1["room"] == "Room 4"
    v_before = live.version(p2)
    r = client.post(f"/api/doctor/appointments/{a1['id']}/start", headers=DOCH)
    assert r.status_code == 200, r.text
    assert live.version(p2) > v_before  # p2's page is told to refresh
    with SessionLocal() as db:
        n1 = db.query(Notification).filter_by(user_id=p1, kind="turn").all()
        n2 = db.query(Notification).filter_by(user_id=p2, kind="next").all()
        assert n1 and "Room 4" in n1[-1].body
        assert len(n2) == 1 and "Room 4" in n2[0].body and n2[0].title.startswith("You're next")
    # completing patient 1 doesn't send "you're next" to patient 2 a second time
    client.post(f"/api/doctor/appointments/{a1['id']}/complete", headers=DOCH, json={"diagnosis": "Viral fever"})
    with SessionLocal() as db:
        assert db.query(Notification).filter_by(user_id=p2, kind="next").count() == 1


def test_live_stream_requires_login():
    assert client.get("/api/live").status_code == 401


# ---------------------------------------------------------------- records

def _patient(email="rec@example.com"):
    r = client.post("/api/auth/register", json={"email": email, "password": "password123", "name": "Record Patient",
                                                 "accept_consent": True, "age": 40, "sex": "female"})
    assert r.status_code == 200, r.text
    return r.json()["user"]["id"], {"Authorization": f"Bearer {r.json()['token']}"}


def _lab_pdf(lines):
    import pymupdf
    doc = pymupdf.open()
    page = doc.new_page()
    for i, line in enumerate(lines):
        page.insert_text((50, 60 + 20 * i), line, fontsize=11)
    return doc.tobytes()


def test_lab_upload_trends_and_alert():
    pid, h = _patient("labs@example.com")
    r1 = client.post("/api/me/reports", headers=h, files={"file": ("jan.pdf", _lab_pdf(
        ["Glucose (Fasting) 140 mg/dL 70 - 100", "Haemoglobin 11.0 g/dL 12.0 - 15.0"]), "application/pdf")})
    assert r1.status_code == 200, r1.text
    assert r1.json()["read"] == 2
    r2 = client.post("/api/me/reports", headers=h, files={"file": ("mar.pdf", _lab_pdf(
        ["Glucose (Fasting) 110 mg/dL 70 - 100", "Haemoglobin 12.4 g/dL 12.0 - 15.0"]), "application/pdf")})
    assert r2.status_code == 200
    t = client.get("/api/me/labs", headers=h).json()
    assert t["reports"] == 2
    g = next(s for s in t["series"] if s["key"] == "glucose")
    assert [p["value"] for p in g["points"]] == [140, 110]
    assert g["change"] == -30 and g["direction"] == "closer"
    hb = next(x for x in t["series"] if x["key"] == "hemoglobin")
    assert hb["direction"] == "back_in"  # 11.0 (low) -> 12.4 (in range) and g["label"] == "Blood sugar"
    # report cases don't show up as consultations
    assert client.get("/api/cases", headers=h).json() == []
    # a dangerous value triggers an urgent alert
    r3 = client.post("/api/me/reports", headers=h, files={"file": ("bad.pdf", _lab_pdf(
        ["Haemoglobin 5.1 g/dL 12.0 - 15.0"]), "application/pdf")})
    assert r3.json()["alert"] is not None
    with SessionLocal() as db:
        assert db.query(Notification).filter_by(user_id=pid, kind="urgent").count() >= 1
    # other files are refused
    assert client.post("/api/me/reports", headers=h, files={"file": ("x.txt", b"hello", "text/plain")}).status_code == 415


def _doctor_rx(pid, items, author="doctor"):
    with SessionLocal() as db:
        rx = Prescription(patient_id=pid, author=author, doctor_id=DOC if author == "doctor" else None,
                          diagnosis="Viral fever", items=items)
        db.add(rx)
        db.commit()
        return rx.id


RX_ITEMS = [
    {"drug": "Paracetamol", "strength": "650 mg", "dose": "1 tablet", "frequency": "1-0-1", "duration": "5 days", "instructions": "After food"},
    {"drug": "ORS", "strength": "", "dose": "1 sachet", "frequency": "SOS", "duration": "", "instructions": ""},
]


def test_medicine_reminders():
    pid, h = _patient("meds@example.com")
    ai_rx = _doctor_rx(pid, RX_ITEMS, author="ai")
    assert client.post("/api/me/reminders", headers=h, json={"prescription_id": ai_rx, "items": [
        {"index": 0, "times": ["08:00"], "days": 5}]}).status_code == 400
    rx = _doctor_rx(pid, RX_ITEMS)
    sug = client.get(f"/api/me/reminders/suggest/{rx}", headers=h).json()
    assert sug["valid"] and sug["items"][0]["times"] == ["08:00", "21:00"] and sug["items"][0]["days"] == 5
    assert sug["items"][1]["as_needed"] is True
    start = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()  # tomorrow: all doses in the future
    r = client.post("/api/me/reminders", headers=h, json={"prescription_id": rx, "start": start, "items": [
        {"index": 0, "times": ["21:00", "08:00"], "days": 5}, {"index": 1, "times": ["08:00"], "days": 3}]})
    assert r.status_code == 200, r.text
    assert len(r.json()["created"]) == 1  # the "as needed" one gets no schedule
    day = client.get(f"/api/me/reminders?date={start}", headers=h).json()
    assert [d["drug"] for d in day["doses"]] == ["Paracetamol 650 mg"] * 2
    plan = day["plans"][0]
    assert plan["total"] == 10 and plan["times"] == ["08:00", "21:00"]
    # can't tick a dose days ahead
    assert client.post(f"/api/me/doses/{day['doses'][0]['id']}", headers=h, json={"status": "taken"}).status_code == 409
    # another patient can't see or tick it
    _, h2 = _patient("other@example.com")
    assert client.get(f"/api/me/reminders/suggest/{rx}", headers=h2).status_code == 404
    # make the first dose due now, then the sender reminds once and the patient ticks it
    with SessionLocal() as db:
        d = db.get(MedDose, day["doses"][0]["id"])
        d.due_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    with SessionLocal() as db:
        assert send_due_reminders(db) >= 1
        assert send_due_reminders(db) == 0
        assert db.query(Notification).filter_by(user_id=pid, kind="medicine").count() == 1
    t = client.post(f"/api/me/doses/{day['doses'][0]['id']}", headers=h, json={"status": "taken"})
    assert t.status_code == 200 and t.json()["status"] == "taken"
    plans = client.get("/api/me/reminders", headers=h).json()["plans"]
    assert plans[0]["taken"] == 1 and plans[0]["adherence"] == 100
    # stopping removes future doses
    assert client.delete(f"/api/me/reminders/{plans[0]['id']}", headers=h).status_code == 200
    assert [d["status"] for d in client.get("/api/me/reminders", headers=h).json()["doses"]] == ["taken"]  # kept
    assert client.get(f"/api/me/reminders?date={start}", headers=h).json()["doses"] == []  # future ones gone


def test_timeline_and_pdf():
    pid, h = _patient("timeline@example.com")
    _doctor_rx(pid, RX_ITEMS)
    client.post("/api/me/reports", headers=h, files={"file": ("cbc.pdf", _lab_pdf(["Haemoglobin 11.0 g/dL 12.0 - 15.0"]), "application/pdf")})
    client.post("/api/assess/start-case", headers=h, json={"text": "bukhar 2 din se", "mode": "ai"})
    t = client.get("/api/me/timeline", headers=h).json()
    types = {i["type"] for i in t["items"]}
    assert {"rx", "report"} <= types
    rxs = [i for i in t["items"] if i["type"] == "rx"]
    doc_rx = next(i for i in rxs if i["valid"])
    assert doc_rx["medicines"][0] == "Paracetamol 650 mg"
    assert all("not valid" in i["title"] for i in rxs if not i["valid"])  # AI prescriptions are labelled
    assert "check" in types  # the symptom check is on the timeline too
    pdf = client.get("/api/me/timeline.pdf", headers=h)
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    assert "attachment" in pdf.headers["content-disposition"]
    import pymupdf
    text = pymupdf.open(stream=io.BytesIO(pdf.content), filetype="pdf")[0].get_text()
    assert "Health timeline" in text and "Record Patient" in text and "Paracetamol" in text
    # staff can't use patient record endpoints
    assert client.get("/api/me/timeline", headers=DESK).status_code == 403


def test_symptom_engine_in_hindi():
    from app import symptoms, symptoms_hi
    en = symptoms.analyze("2 din se bukhar hai, sir dard bahut tez")
    hi = symptoms_hi.localize(en, "hi")
    assert {s["label"] for s in hi["symptoms"]} == {"बुखार", "सिर दर्द"}
    assert hi["triage"]["label"] == "आज डॉक्टर को दिखाएँ"
    assert all(q["text"] and not q["text"].isascii() for q in hi["questions"])
    assert en["symptoms"][0]["label"] in ("Headache", "Fever")  # the English result is untouched
    assert symptoms_hi.localize(en, "en") is en
    _, h = _patient("hindi@example.com")
    cat = client.get("/api/assess/catalog?lang=hi", headers=h).json()
    fever = next(s for s in cat["symptoms"] if s["id"] == "fever")
    assert fever["label"] == "बुखार" and fever["en"] == "Fever"
    r = client.post("/api/assess/analyze", headers=h, json={"text": "fever and cough", "lang": "hi"}).json()
    assert "बुखार" in [s["label"] for s in r["symptoms"]]

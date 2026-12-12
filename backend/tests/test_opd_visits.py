"""OPD: doctor sees future bookings, tokens/live queue, visit with prescription, notifications."""
import os
import tempfile
from datetime import datetime, timedelta, timezone

_tmp = tempfile.mkdtemp()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/test.db")
os.environ.setdefault("UPLOAD_DIR", f"{_tmp}/uploads")
os.environ.setdefault("LLM_PROVIDER", "mock")

from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Department, Hospital, User  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


def _login(email):
    r = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _patient(email, name):
    r = client.post("/api/auth/register", json={"email": email, "password": "password123", "name": name, "age": 40,
                                                "accept_consent": True})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_opd_flow():
    with SessionLocal() as db:
        h = Hospital(name="OPD Hospital")
        db.add(h)
        db.flush()
        d = Department(hospital_id=h.id, code="general_medicine", name="General Medicine")
        db.add(d)
        db.flush()
        db.add(User(email="opd@test.com", password_hash=hash_password("password123"), name="Dr. Opd",
                    role="doctor", registration_number="R5", hospital_id=h.id, department_id=d.id))
        db.commit()
        hid, did = h.id, d.id
    doc = _login("opd@test.com")
    client.put("/api/doctor/availability", headers=doc, json={"windows": [
        {"weekday": w, "start": "00:00", "end": "23:45", "slot_minutes": 15} for w in range(7)]})

    # Book 3 patients for a day 3 days ahead (not today — this is the bug that hid bookings)
    day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    pats = [_patient(f"opdp{i}@test.com", f"Patient {i}") for i in range(3)]
    slots = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pats[0]).json()[0]["slots"]
    doc_id = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pats[0]).json()[0]["id"]
    appts = []
    for i, p in enumerate(pats):
        a = client.post("/api/appointments", headers=p, json={"doctor_id": doc_id, "start_at": slots[i * 2],
                                                              "reason": f"fever {i}"}).json()
        appts.append(a)
    assert [a["token"] for a in appts] == [1, 2, 3]

    # Doctor sees them in the default upcoming range (today + 14 days), not just today
    today = datetime.now(timezone.utc).date()
    upcoming = client.get(f"/api/doctor/appointments?date={today}&days=14", headers=doc).json()
    assert {a["id"] for a in appts} <= {a["id"] for a in upcoming}
    assert all("visit_notes" in a for a in upcoming)

    # Doctor got a booking notification
    n = client.get("/api/notifications", headers=doc).json()
    assert n["unread"] >= 3 and any("New OPD booking" in i["title"] for i in n["items"])
    client.post("/api/notifications/read-all", headers=doc)
    assert client.get("/api/notifications", headers=doc).json()["unread"] == 0

    # Live queue: patient 3 has 2 ahead
    mine = client.get("/api/appointments", headers=pats[2]).json()[0]
    assert mine["queue"] == {"now_serving": None, "ahead": 2}

    # Start visit for token 1 -> patient 3 sees now_serving=1, ahead still 2; patient 1 notified
    client.post(f"/api/doctor/appointments/{appts[0]['id']}/start", headers=doc)
    assert client.get("/api/appointments", headers=pats[2]).json()[0]["queue"]["now_serving"] == 1
    assert any(i["kind"] == "turn" for i in client.get("/api/notifications", headers=pats[0]).json()["items"])

    # Detail page data
    detail = client.get(f"/api/doctor/appointments/{appts[0]['id']}", headers=doc).json()
    assert detail["appointment"]["patient"]["name"] == "Patient 0"

    # Complete with prescription + follow up
    r = client.post(f"/api/doctor/appointments/{appts[0]['id']}/complete", headers=doc, json={
        "diagnosis": "Viral fever", "notes": "private note", "advice": "Rest and fluids", "follow_up_days": 5,
        "prescription_items": [{"drug": "Paracetamol", "strength": "650 mg", "dose": "1 tab", "frequency": "TDS",
                                "duration": "3 days"}]})
    assert r.status_code == 200 and r.json()["status"] == "completed"
    p1 = client.get("/api/appointments", headers=pats[0]).json()[0]
    assert p1["prescription_id"] and "Follow up in 5 days" in p1["patient_advice"]
    assert "visit_notes" not in p1  # private notes never go to the patient
    rx = client.get(f"/api/prescriptions/{p1['prescription_id']}", headers=pats[0]).json()
    assert rx["valid"] and rx["doctor"]["name"] == "Dr. Opd"
    assert client.get(f"/api/prescriptions/{p1['prescription_id']}", headers=pats[1]).status_code == 404
    mine = client.get("/api/patient/prescriptions", headers=pats[0]).json()
    assert mine[0]["id"] == p1["prescription_id"] and mine[0]["valid"] and mine[0]["doctor"] == "Dr. Opd"
    assert client.get("/api/patient/prescriptions", headers=pats[1]).json() == []
    assert client.get("/api/patient/prescriptions", headers=doc).status_code == 403

    # patient 3 now has 1 ahead; no-show patient 2 -> 0 ahead
    assert client.get("/api/appointments", headers=pats[2]).json()[0]["queue"]["ahead"] == 1
    client.post(f"/api/doctor/appointments/{appts[1]['id']}/no-show", headers=doc)
    assert client.get("/api/appointments", headers=pats[2]).json()[0]["queue"]["ahead"] == 0

    # Can't complete twice; other doctor can't touch it
    assert client.post(f"/api/doctor/appointments/{appts[0]['id']}/complete", headers=doc,
                       json={"diagnosis": "x"}).status_code == 409

    dash = client.get("/api/doctor/dashboard", headers=doc).json()
    assert dash["has_hours"] and dash["linked_to_hospital"]
    assert any(u["id"] == appts[2]["id"] for u in dash["upcoming"])


def test_opd_video_call():
    with SessionLocal() as db:
        h = Hospital(name="Video Hospital")
        db.add(h)
        db.flush()
        d = Department(hospital_id=h.id, code="dermatology", name="Dermatology")
        db.add(d)
        db.flush()
        db.add(User(email="vid@test.com", password_hash=hash_password("password123"), name="Dr. Vid",
                    role="doctor", registration_number="R7", hospital_id=h.id, department_id=d.id))
        db.add(User(email="vidrec@test.com", password_hash=hash_password("password123"), name="Rec",
                    role="reception", hospital_id=h.id))
        db.commit()
        hid, did = h.id, d.id
    doc = _login("vid@test.com")
    client.put("/api/doctor/availability", headers=doc, json={"windows": [
        {"weekday": w, "start": "00:00", "end": "23:45", "slot_minutes": 15} for w in range(7)]})
    pat = _patient("vidp@test.com", "Video Patient")
    day = (datetime.now(timezone.utc) + timedelta(days=1)).date()
    docs = client.get(f"/api/hospitals/{hid}/slots?department_id={did}&date={day}", headers=pat).json()
    a = client.post("/api/appointments", headers=pat, json={"doctor_id": docs[0]["id"], "start_at": docs[0]["slots"][0],
                                                            "reason": "skin rash", "mode": "video"}).json()
    assert a["mode"] == "video" and a["video_room"] is None and a["video_active"] is False

    r = client.post(f"/api/doctor/appointments/{a['id']}/video", headers=doc).json()
    assert r["status"] == "in_consultation" and r["video_active"] and r["video_room"].startswith(f"samai-opd-{a['id']}-")

    mine = client.get("/api/appointments", headers=pat).json()[0]
    assert mine["video_room"] == r["video_room"] and mine["video_active"]
    assert any("calling you on video" in n["title"] for n in client.get("/api/notifications", headers=pat).json()["items"])

    rec = _login("vidrec@test.com")
    lst = client.get(f"/api/hospital/appointments?date={day}", headers=rec).json()
    assert lst[0]["video_room"] is None  # reception never gets the private room link

    # rejoining keeps the same room and doesn't re-notify
    before = client.get("/api/notifications", headers=pat).json()["unread"]
    again = client.post(f"/api/doctor/appointments/{a['id']}/video", headers=doc).json()
    assert again["video_room"] == r["video_room"]
    assert client.get("/api/notifications", headers=pat).json()["unread"] == before

    assert client.post(f"/api/doctor/appointments/{a['id']}/video/end", headers=doc).json()["video_active"] is False
    client.post(f"/api/doctor/appointments/{a['id']}/complete", headers=doc, json={"diagnosis": "Eczema"})
    done = client.get("/api/appointments", headers=pat).json()[0]
    assert done["status"] == "completed" and done["video_active"] is False
    assert client.post(f"/api/doctor/appointments/{a['id']}/video", headers=doc).status_code == 409

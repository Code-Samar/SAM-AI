"""Front desk: walk-in registration, booking, check-in, reschedule, board, display."""
import os
import tempfile
from datetime import datetime, timedelta, timezone

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/rec.db"
os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
os.environ["LLM_PROVIDER"] = "mock"

from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Department, DoctorAvailability, Hospital, User  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


def _setup():
    with SessionLocal() as db:
        h = Hospital(name="Desk Hospital", city="Delhi", emergency_phone="108")
        db.add(h)
        db.flush()
        dept = Department(hospital_id=h.id, code="general_medicine", name="General Medicine")
        db.add(dept)
        db.flush()
        doc = User(email="deskdoc@x.com", password_hash=hash_password("password123"), name="Dr. Desk", role="doctor",
                   registration_number="R1", hospital_id=h.id, department_id=dept.id)
        rec = User(email="desk@x.com", password_hash=hash_password("password123"), name="Front Desk", role="reception", hospital_id=h.id)
        db.add_all([doc, rec])
        db.flush()
        for wd in range(7):  # open all day, every day, so tests don't depend on the clock
            db.add(DoctorAvailability(doctor_id=doc.id, weekday=wd, start="00:00", end="23:59", slot_minutes=15))
        db.commit()
        doc_id = doc.id
    tok = client.post("/api/auth/login", json={"email": "desk@x.com", "password": "password123"}).json()["token"]
    return {"Authorization": f"Bearer {tok}"}, doc_id


H, DOC = _setup()


def test_full_front_desk_flow():
    # register walk-in (consent required, phone validated, duplicates caught)
    bad = client.post("/api/reception/patients", headers=H, json={"name": "Ravi Kumar", "phone": "12345", "consent_given": True})
    assert bad.status_code == 422
    no_consent = client.post("/api/reception/patients", headers=H, json={"name": "Ravi Kumar", "phone": "9876543210", "consent_given": False})
    assert no_consent.status_code == 400
    p = client.post("/api/reception/patients", headers=H, json={"name": "Ravi Kumar", "phone": "+91 98765 43210", "age": 40, "sex": "male", "consent_given": True})
    assert p.status_code == 200, p.text
    pid = p.json()["id"]
    assert p.json()["phone"] == "9876543210" and p.json()["email"] is None
    assert client.post("/api/reception/patients", headers=H, json={"name": "Other", "phone": "9876543210", "consent_given": True}).status_code == 409

    # search by phone fragment and by name
    assert pid in [x["id"] for x in client.get("/api/reception/patients?q=43210", headers=H).json()]
    assert pid in [x["id"] for x in client.get("/api/reception/patients?q=ravi", headers=H).json()]

    # routing suggestion
    r = client.post("/api/reception/route", headers=H, json={"reason": "fever and body ache"}).json()
    assert r["department"]["name"] == "General Medicine" and r["doctors"]

    # emergency reason is refused
    em = client.post("/api/reception/appointments", headers=H, json={"patient_id": pid, "doctor_id": DOC, "reason": "severe chest pain", "walk_in": True})
    assert em.status_code == 409 and "emergency" in em.json()["detail"].lower()

    # walk-in gets next free slot and is checked in
    a = client.post("/api/reception/appointments", headers=H, json={"patient_id": pid, "doctor_id": DOC, "reason": "fever", "walk_in": True, "check_in": True})
    assert a.status_code == 200, a.text
    a = a.json()
    assert a["status"] == "checked_in" and a["source"] == "walk_in" and a["checked_in_at"] and a["token"] == 1

    # board shows it
    s = client.get("/api/reception/summary", headers=H).json()
    d = next(x for x in s["doctors"] if x["id"] == DOC)
    assert d["checked_in"] == 1 and d["next"]["token"] == 1 and s["counts"]["walk_in"] == 1

    # display uses initials only
    disp = client.get("/api/reception/display", headers=H).json()
    mine = next(x for x in disp["doctors"] if x["doctor"] == "Dr. Desk")
    assert mine["next"][0]["initials"] == "R. K."
    assert "Ravi" not in str(disp)

    # reschedule to a later free slot resets check-in
    later = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()
    slots = client.get(f"/api/hospitals/{s['hospital']['id']}/slots?department_id={d['department_id']}&date={later}", headers=H).json()
    new_start = slots[0]["slots"][0]
    m = client.post(f"/api/reception/appointments/{a['id']}/reschedule", headers=H, json={"start_at": new_start}).json()
    assert m["status"] == "booked" and m["checked_in_at"] is None

    # check-in through the status update sets the time
    c = client.patch(f"/api/hospital/appointments/{a['id']}", headers=H, json={"status": "checked_in"}).json()
    assert c["checked_in_at"]

    # slip + patient history
    assert client.get(f"/api/reception/appointments/{a['id']}/slip", headers=H).json()["hospital"]["emergency_phone"] == "108"
    det = client.get(f"/api/reception/patients/{pid}", headers=H).json()
    assert len(det["appointments"]) == 1


def test_patients_cannot_use_front_desk():
    r = client.post("/api/auth/register", json={"email": "pt@x.com", "password": "password123", "name": "Pt", "accept_consent": True})
    h = {"Authorization": f"Bearer {r.json()['token']}"}
    assert client.get("/api/reception/summary", headers=h).status_code == 403
    assert client.get("/api/reception/patients?q=ra", headers=h).status_code == 403

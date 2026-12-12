import io
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/test.db")
os.environ.setdefault("UPLOAD_DIR", f"{_tmp}/uploads")
os.environ.setdefault("LLM_PROVIDER", "mock")

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Department, Hospital, User  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


def _login(email, pw="password123"):
    return {"Authorization": f"Bearer {client.post('/api/auth/login', json={'email': email, 'password': pw}).json()['token']}"}


def test_doctor_profile_photo_and_public_view():
    with SessionLocal() as db:
        h = Hospital(name="Profile Hospital")
        db.add(h)
        db.flush()
        d = Department(hospital_id=h.id, code="ent", name="ENT")
        db.add(d)
        db.flush()
        db.add(User(email="prof@test.com", password_hash=hash_password("password123"), name="Dr. Prof",
                    role="doctor", registration_number="R10", hospital_id=h.id, department_id=d.id))
        db.commit()
        hid, did = h.id, d.id
    doc = _login("prof@test.com")
    p = client.get("/api/doctor/profile", headers=doc).json()
    assert p["completeness"] < 50 and p["hospital"] == "Profile Hospital" and p["department"] == "ENT"

    r = client.patch("/api/doctor/profile", headers=doc, json={
        "specialization": "ENT Surgeon", "qualifications": "MBBS, MS (ENT)", "experience_years": 9,
        "languages": "English, Hindi, Tamil", "bio": "Ear, nose and throat care.", "consultation_fee": 700,
        "video_fee": 500, "phone": "+91 98765 43210"})
    assert r.status_code == 200 and r.json()["languages"] == ["English", "Hindi", "Tamil"]
    assert client.patch("/api/doctor/profile", headers=doc, json={"experience_years": -1}).status_code == 422

    buf = io.BytesIO()
    Image.new("RGB", (40, 40), (20, 160, 130)).save(buf, "PNG")
    r = client.post("/api/doctor/profile/photo", headers=doc, files={"file": ("me.png", buf.getvalue(), "image/png")})
    assert r.status_code == 200 and r.json()["photo_url"].startswith("/api/doctors/")
    assert client.post("/api/doctor/profile/photo", headers=doc, files={"file": ("x.png", b"nope", "image/png")}).status_code == 415
    assert client.get(r.json()["photo_url"]).status_code == 200  # public for <img> tags
    assert client.get("/api/doctor/profile", headers=doc).json()["completeness"] == 100

    # patient sees public profile in booking list, but never phone/email
    pat = {"Authorization": "Bearer " + client.post("/api/auth/register", json={
        "email": "profpat@test.com", "password": "password123", "name": "P", "accept_consent": True}).json()["token"]}
    docs = client.get(f"/api/hospitals/{hid}/slots?department_id={did}", headers=pat).json()
    assert docs[0]["qualifications"] == "MBBS, MS (ENT)" and docs[0]["consultation_fee"] == 700
    assert "phone" not in docs[0] and "email" not in docs[0]
    pub = client.get(f"/api/doctors/{docs[0]['id']}", headers=pat).json()
    assert pub["experience_years"] == 9 and "phone" not in pub

    # patients can't edit doctor profiles
    assert client.patch("/api/doctor/profile", headers=pat, json={"bio": "x"}).status_code == 403


def test_change_password():
    client.post("/api/auth/register", json={"email": "pw@test.com", "password": "password123", "name": "Pw",
                                            "accept_consent": True})
    h = _login("pw@test.com")
    assert client.post("/api/auth/password", headers=h, json={"current_password": "wrong", "new_password": "newpass123"}).status_code == 400
    assert client.post("/api/auth/password", headers=h, json={"current_password": "password123", "new_password": "newpass123"}).status_code == 200
    assert client.post("/api/auth/login", json={"email": "pw@test.com", "password": "newpass123"}).status_code == 200


def test_public_subscribe_and_stats():
    assert client.post("/api/public/subscribe", json={"email": "News@Test.com"}).json() == {"ok": True}
    assert client.post("/api/public/subscribe", json={"email": "news@test.com"}).json() == {"ok": True}
    assert client.post("/api/public/subscribe", json={"email": "bad"}).status_code == 422
    s = client.get("/api/public/stats").json()
    assert s["doctors"] >= 1 and "hospitals" in s

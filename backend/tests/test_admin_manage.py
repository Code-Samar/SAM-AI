import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/test.db")
os.environ.setdefault("UPLOAD_DIR", f"{_tmp}/uploads")
os.environ.setdefault("LLM_PROVIDER", "mock")

from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


def _login(email, pw="password123"):
    r = client.post("/api/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_admin_full_management():
    with SessionLocal() as db:
        db.add(User(email="boss@test.com", password_hash=hash_password("password123"), name="Boss", role="admin"))
        db.commit()
    a = _login("boss@test.com")

    # create hospital with 2 departments, then add/remove one
    h = client.post("/api/admin/hospitals", headers=a, json={"name": "City Care", "city": "Pune",
                                                              "department_codes": ["general_medicine", "ent"]}).json()
    types = client.get("/api/admin/department-types", headers=a).json()
    assert any(t["code"] == "cardiology" for t in types) and not any(t["code"] == "emergency" for t in types)
    assert client.post(f"/api/admin/hospitals/{h['id']}/departments", headers=a, json={"code": "cardiology"}).status_code == 200
    assert client.post(f"/api/admin/hospitals/{h['id']}/departments", headers=a, json={"code": "cardiology"}).status_code == 400
    hs = client.get("/api/admin/hospitals", headers=a).json()
    city = next(x for x in hs if x["id"] == h["id"])
    assert {d["code"] for d in city["departments"]} == {"general_medicine", "ent", "cardiology"}
    client.patch(f"/api/admin/hospitals/{h['id']}", headers=a, json={"emergency_phone": "108", "address": "MG Road"})
    ent = next(d for d in city["departments"] if d["code"] == "ent")
    gm = next(d for d in city["departments"] if d["code"] == "general_medicine")

    # doctor in ENT -> ENT can't be removed
    doc = client.post("/api/admin/doctors", headers=a, json={"email": "entdoc@test.com", "password": "password123",
                                                              "name": "Dr. Ent", "registration_number": "R-1",
                                                              "hospital_id": h["id"], "department_id": ent["id"]}).json()
    assert client.delete(f"/api/admin/departments/{ent['id']}", headers=a).status_code == 409

    # move doctor to GM, then ENT can go
    r = client.patch(f"/api/admin/users/{doc['id']}", headers=a, json={"department_id": gm["id"]})
    assert r.json()["department"] == "General Medicine"
    assert client.delete(f"/api/admin/departments/{ent['id']}", headers=a).status_code == 200

    # staff: reception needs hospital; admin doesn't
    assert client.post("/api/admin/staff", headers=a, json={"role": "reception", "email": "r@test.com", "password": "password123", "name": "Rec"}).status_code == 400
    rec = client.post("/api/admin/staff", headers=a, json={"role": "reception", "email": "r@test.com", "password": "password123",
                                                          "name": "Rec", "hospital_id": h["id"]}).json()
    assert rec["hospital"] == "City Care"
    assert client.post("/api/admin/staff", headers=a, json={"role": "admin", "email": "a2@test.com", "password": "password123", "name": "Admin Two"}).status_code == 200

    # search + deactivate + reset password
    found = client.get("/api/admin/users?role=doctor&q=ent", headers=a).json()
    assert [u["id"] for u in found] == [doc["id"]] and found[0]["has_hours"] is False
    client.patch(f"/api/admin/users/{doc['id']}", headers=a, json={"is_active": False})
    assert client.post("/api/auth/login", json={"email": "entdoc@test.com", "password": "password123"}).status_code == 401
    client.patch(f"/api/admin/users/{doc['id']}", headers=a, json={"is_active": True})
    temp = client.post(f"/api/admin/users/{doc['id']}/reset-password", headers=a).json()["temporary_password"]
    assert client.post("/api/auth/login", json={"email": "entdoc@test.com", "password": temp}).status_code == 200
    me = client.get("/api/auth/me", headers=a).json()
    assert client.patch(f"/api/admin/users/{me['id']}", headers=a, json={"is_active": False}).status_code == 400

    # overview + audit
    ov = client.get("/api/admin/overview", headers=a).json()
    assert ov["counts"]["hospitals"] >= 1 and len(ov["series"]) == 14 and ov["counts"]["doctors_without_hours"] >= 1
    log = client.get("/api/admin/audit?action=reset_password", headers=a).json()
    assert log["items"][0]["user"]["name"] == "Boss" and "reset_password" in log["actions"]

    # non-admins are blocked
    assert client.get("/api/admin/users", headers=_login("r@test.com")).status_code == 403

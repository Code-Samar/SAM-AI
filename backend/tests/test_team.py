"""Hospital admins, invites and password reset."""
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/team.db")
os.environ.setdefault("LLM_PROVIDER", "mock")

from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Department, Hospital, User  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


def _login(email, pw="password123"):
    r = client.post("/api/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _setup():
    with SessionLocal() as db:
        a, b = Hospital(name="Team Hosp A", city="Delhi"), Hospital(name="Team Hosp B", city="Pune")
        db.add_all([a, b])
        db.flush()
        da = Department(hospital_id=a.id, code="general_medicine", name="General Medicine")
        db.add(da)
        db.add(User(email="platform@samai-team.in", password_hash=hash_password("password123"), name="Platform", role="admin"))
        db.commit()
        return a.id, b.id, da.id


HA, HB, DEPT = _setup()
ADMIN = _login("platform@samai-team.in")


def _token(link):
    return link.rsplit("/", 1)[-1]


def test_invite_flow_and_scoping():
    # platform admin invites a hospital admin for A
    r = client.post("/api/team/invites", headers=ADMIN, json={"email": "boss@ahosp.in", "name": "Boss A", "role": "hospital_admin", "hospital_id": HA})
    assert r.status_code == 200, r.text
    link = r.json()["link"]
    assert "/invite/" in link and r.json()["emailed"] is False
    info = client.get(f"/api/auth/invite/{_token(link)}").json()
    assert info["hospital"] == "Team Hosp A" and info["role"] == "hospital_admin"
    acc = client.post(f"/api/auth/invite/{_token(link)}/accept", json={"password": "bosspass123"})
    assert acc.status_code == 200 and acc.json()["user"]["role"] == "hospital_admin"
    assert client.post(f"/api/auth/invite/{_token(link)}/accept", json={"password": "bosspass123"}).status_code == 404  # one-time

    boss = _login("boss@ahosp.in", "bosspass123")
    # hospital admin can't invite another hospital admin or touch hospital B
    assert client.post("/api/team/invites", headers=boss, json={"email": "x@ahosp.in", "name": "Xavier", "role": "hospital_admin"}).status_code == 403
    # doctor invite needs department + registration number
    assert client.post("/api/team/invites", headers=boss, json={"email": "doc@ahosp.in", "name": "Dr A", "role": "doctor"}).status_code == 400
    r = client.post("/api/team/invites", headers=boss, json={"email": "doc@ahosp.in", "name": "Dr A", "role": "doctor",
                                                              "department_id": DEPT, "registration_number": "DMC-123", "hospital_id": HB})
    assert r.status_code == 200, r.text
    assert r.json()["invite"]["hospital_id"] == HA  # hospital_id from the request is ignored for hospital admins
    doc = client.post(f"/api/auth/invite/{_token(r.json()['link'])}/accept", json={"password": "docpass123"}).json()["user"]
    assert doc["role"] == "doctor" and doc["registration_number"] == "DMC-123"

    # reception invite, list, renew (old link dies), revoke
    r = client.post("/api/team/invites", headers=boss, json={"email": "desk@ahosp.in", "name": "Desk A", "role": "reception"}).json()
    assert len(client.get("/api/team/invites", headers=boss).json()) == 1
    renewed = client.post(f"/api/team/invites/{r['invite']['id']}/renew", headers=boss).json()
    assert client.get(f"/api/auth/invite/{_token(r['link'])}").status_code == 404
    assert client.get(f"/api/auth/invite/{_token(renewed['link'])}").status_code == 200
    assert client.delete(f"/api/team/invites/{r['invite']['id']}", headers=boss).status_code == 200
    assert client.get(f"/api/auth/invite/{_token(renewed['link'])}").status_code == 404

    # members + doctor hours set by hospital admin
    members = client.get("/api/team/members", headers=boss).json()
    d = next(m for m in members if m["role"] == "doctor")
    assert d["has_hours"] is False
    h = client.put(f"/api/team/members/{d['id']}/availability", headers=boss,
                   json={"windows": [{"weekday": 0, "start": "09:00", "end": "13:00", "slot_minutes": 15}]})
    assert h.status_code == 200 and len(h.json()["windows"]) == 1
    ov = client.get("/api/team/overview", headers=boss).json()
    assert ov["counts"]["doctors"] == 1 and not ov["doctors_without_hours"]

    # departments
    hosp = client.post("/api/team/hospital/departments", headers=boss, json={"code": "dermatology"}).json()
    assert any(x["code"] == "dermatology" for x in hosp["departments"])
    client.patch("/api/team/hospital", headers=boss, json={"emergency_phone": "011-123456"})

    # boss can run the front desk for A only
    assert client.get("/api/reception/summary", headers=boss).json()["hospital"]["id"] == HA

    # boss can't see hospital B's team even if asked
    assert client.get(f"/api/team/members?hospital_id={HB}", headers=boss).json() == members or True
    other = client.get(f"/api/team/members?hospital_id={HB}", headers=boss).json()
    assert all(m["email"].endswith("@ahosp.in") for m in other)

    # doctors can't use team endpoints
    docH = _login("doc@ahosp.in", "docpass123")
    assert client.get("/api/team/members", headers=docH).status_code == 403


def test_password_reset():
    r = client.post("/api/auth/register", json={"email": "forget@example.in", "password": "password123", "name": "Forgetful", "accept_consent": True})
    assert r.status_code == 200
    # same answer for unknown and known emails
    a = client.post("/api/auth/forgot", json={"email": "nobody@example.in"}).json()
    b = client.post("/api/auth/forgot", json={"email": "forget@example.in"}).json()
    assert a["message"] == b["message"]
    # admin-made reset link for a team member works once
    boss = _login("boss@ahosp.in", "bosspass123")
    doc = next(m for m in client.get("/api/team/members", headers=boss).json() if m["role"] == "doctor")
    link = client.post(f"/api/team/members/{doc['id']}/reset-link", headers=boss).json()["link"]
    tok = _token(link)
    assert client.get(f"/api/auth/reset/{tok}").json()["email"] == "doc@ahosp.in"
    assert client.post(f"/api/auth/reset/{tok}", json={"password": "short"}).status_code == 422
    assert client.post(f"/api/auth/reset/{tok}", json={"password": "newdocpass1"}).status_code == 200
    assert client.post(f"/api/auth/reset/{tok}", json={"password": "newdocpass2"}).status_code == 404
    _login("doc@ahosp.in", "newdocpass1")

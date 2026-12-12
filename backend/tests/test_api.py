"""End-to-end API flow with the mock LLM."""
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
os.environ["LLM_PROVIDER"] = "mock"

import pymupdf  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402
from app.security import hash_password  # noqa: E402

client = TestClient(app)


def _register(email, research=True):
    r = client.post("/api/auth/register", json={
        "email": email, "password": "password123", "name": "Asha Verma", "age": 30, "sex": "female",
        "accept_consent": True, "research_consent": research,
    })
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _staff(email, role):
    with SessionLocal() as db:
        db.add(User(email=email, password_hash=hash_password("password123"), name=f"Test {role}", role=role,
                    registration_number="REG1" if role == "doctor" else None))
        db.commit()
    r = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _pdf():
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((50, 100), "Haemoglobin 10.1 g/dL 13.0 - 17.0")
    page.insert_text((50, 120), "WBC 7000 /cumm 4000 - 11000")
    return doc.tobytes()


def test_consent_required():
    r = client.post("/api/auth/register", json={"email": "x@test.com", "password": "password123",
                                                "name": "X", "accept_consent": False})
    assert r.status_code == 400


def test_full_flow_routine_case():
    patient = _register("asha@test.com")
    doctor = _staff("doc@test.com", "doctor")
    admin = _staff("admin@test.com", "admin")

    case = client.post("/api/cases", headers=patient).json()
    cid = case["id"]
    r = client.post(f"/api/cases/{cid}/messages", headers=patient,
                    json={"content": "I have a mild headache and cold since 2 days. Call me on 9876543210"})
    assert r.status_code == 200 and r.json()["status"] == "intake"
    assert r.json()["messages"][-1]["role"] == "assistant"

    r = client.post(f"/api/cases/{cid}/reports", headers=patient,
                    files={"file": ("cbc.pdf", _pdf(), "application/pdf")})
    labs = r.json()["reports"][0]["lab_values"]
    assert any(lv["canonical"] == "hemoglobin" and lv["flag"] == "low" for lv in labs)

    # fake file type is rejected by content sniffing
    r = client.post(f"/api/cases/{cid}/reports", headers=patient, files={"file": ("x.pdf", b"hello", "application/pdf")})
    assert r.status_code == 415

    r = client.post(f"/api/cases/{cid}/submit", headers=patient)
    body = r.json()
    assert body["status"] == "awaiting_review"
    assert "ai_draft" not in body  # patient never sees the AI draft

    # patients can't use doctor routes
    assert client.get("/api/doctor/queue", headers=patient).status_code == 403

    q = client.get("/api/doctor/queue", headers=doctor).json()
    assert q[0]["id"] == cid
    detail = client.get(f"/api/doctor/cases/{cid}", headers=doctor).json()
    assert detail["ai_draft"]["summary"].startswith("[MOCK DRAFT")

    r = client.post(f"/api/doctor/cases/{cid}/review", headers=doctor, json={
        "decision": "edit", "doctor_triage_level": "doctor_today", "diagnosis": "Viral URTI; mild anaemia",
        "final_response": "Rest, fluids. Please get a repeat CBC.", "notes": "follow up 1 week",
    })
    assert r.status_code == 200 and r.json()["status"] == "reviewed"

    mine = client.get(f"/api/cases/{cid}", headers=patient).json()
    assert mine["final_response"].startswith("Rest")

    m = client.get("/api/admin/metrics", headers=admin).json()
    assert m["reviewed"] == 1
    assert m["triage"]["under_triage"] == 1  # system said doctor_soon, doctor said doctor_today

    export = client.get("/api/admin/export/training.jsonl", headers=admin).text
    assert "9876543210" not in export and "[PHONE]" in export
    assert "Asha" not in export


def test_emergency_locks_chat():
    patient = _register("ravi@test.com")
    doctor = _staff("doc2@test.com", "doctor")
    cid = client.post("/api/cases", headers=patient).json()["id"]
    r = client.post(f"/api/cases/{cid}/messages", headers=patient,
                    json={"content": "I have crushing chest pain and sweating"})
    body = r.json()
    assert body["status"] == "emergency" and body["triage_level"] == "emergency"
    assert "112" in body["messages"][-1]["content"]
    # no further chatting
    assert client.post(f"/api/cases/{cid}/messages", headers=patient, json={"content": "hello"}).status_code == 409
    # emergency case is at the top of the doctor queue
    assert client.get("/api/doctor/queue", headers=doctor).json()[0]["id"] == cid


def test_no_research_consent_excluded_from_export_and_delete_account():
    patient = _register("norsch@test.com", research=False)
    doctor = _staff("doc3@test.com", "doctor")
    admin = _staff("admin3@test.com", "admin")
    cid = client.post("/api/cases", headers=patient).json()["id"]
    client.post(f"/api/cases/{cid}/messages", headers=patient, json={"content": "UNIQUE_MARKER mild rash"})
    client.post(f"/api/cases/{cid}/submit", headers=patient)
    client.post(f"/api/doctor/cases/{cid}/review", headers=doctor, json={
        "decision": "agree", "doctor_triage_level": "self_care", "diagnosis": "contact dermatitis",
        "final_response": "ok"})
    assert "UNIQUE_MARKER" not in client.get("/api/admin/export/training.jsonl", headers=admin).text

    assert client.delete("/api/auth/me", headers=patient).json()["deleted"]
    assert client.get("/api/auth/me", headers=patient).status_code == 401


def test_symptom_engine_api_and_start_case():
    h = _register("engine@x.com")
    assert client.get("/api/assess/catalog").status_code == 401
    cat = client.get("/api/assess/catalog", headers=h).json()
    assert len(cat["symptoms"]) > 40 and any(r["id"] == "chest" for r in cat["regions"])

    r = client.post("/api/assess/analyze", headers=h, json={"text": "fever since 2 days", "picked": [{"id": "chills", "severity": "mild"}]}).json()
    assert {x["id"] for x in r["symptoms"]} == {"fever", "chills"}
    assert r["history"]["age"] == 30  # profile used
    assert r["questions"] and r["explanations"]

    out = client.post("/api/assess/start-case", headers=h, json={"text": "", "picked": [{"id": "fever", "duration_days": 2}]})
    assert out.status_code == 200, out.text
    case_id = out.json()["case_id"]
    case = client.get(f"/api/cases/{case_id}", headers=h).json()
    assert "Symptom check summary" in next(m["content"] for m in case["messages"] if m["role"] == "patient")

    eng = client.get(f"/api/assess/case/{case_id}", headers=h).json()
    assert "fever" in {x["id"] for x in eng["symptoms"]}
    other = _register("engine2@x.com")
    assert client.get(f"/api/assess/case/{case_id}", headers=other).status_code == 404
    doc = _staff("engdoc@x.com", "doctor")
    assert client.get(f"/api/assess/case/{case_id}", headers=doc).status_code == 200

    # emergency from picked symptom locks the new case
    em = client.post("/api/assess/start-case", headers=h, json={"picked": [{"id": "chest_pain"}]}).json()
    assert em["triage_level"] == "emergency"


def test_symptom_check_ai_consultation():
    h = _register("aiconsult@x.com")
    out = client.post("/api/assess/start-case", headers=h, json={
        "mode": "ai", "picked": [{"id": "headache", "duration_days": 1, "severity": "mild"}],
        "answers": {"safe:headache": "no", "sym:cough": "no"},
    })
    assert out.status_code == 200, out.text
    body = out.json()
    assert body["status"] == "ai_assessed"
    case = client.get(f"/api/cases/{body['case_id']}", headers=h).json()
    assert case["ai_assessment"]["likely_condition"].startswith("Tension")
    first = next(m["content"] for m in case["messages"] if m["role"] == "patient")
    assert "Warning signs checked and denied" in first and "No: cough" in first
    assert "read your symptom check" in case["messages"][0]["content"]

    # engine level is a floor: fever for 4 days must not come back as self-care
    out = client.post("/api/assess/start-case", headers=h, json={"mode": "ai", "picked": [{"id": "fever", "duration_days": 4}]}).json()
    assert out["triage_level"] == "doctor_today"

    # emergencies never go to the AI
    em = client.post("/api/assess/start-case", headers=h, json={"mode": "ai", "picked": [{"id": "chest_pain"}]}).json()
    assert em["triage_level"] == "emergency" and em["status"] != "ai_assessed"


def test_ai_followup_questions():
    h = _register("followup@x.com")
    cid = client.post("/api/assess/start-case", headers=h, json={
        "mode": "ai", "picked": [{"id": "headache", "duration_days": 1, "severity": "mild"}], "answers": {"safe:headache": "no"},
    }).json()["case_id"]
    r = client.post(f"/api/cases/{cid}/followup", headers=h, json={"content": "Can I take ibuprofen with it?"})
    assert r.status_code == 200, r.text
    last = r.json()["messages"][-1]
    assert last["role"] == "assistant" and "Paracetamol" in last["content"]
    # status stays assessed, chat continues
    assert r.json()["status"] == "ai_assessed"
    # a red flag in a follow-up still locks as emergency
    r = client.post(f"/api/cases/{cid}/followup", headers=h, json={"content": "now I have chest pain"})
    assert r.json()["status"] == "emergency"
    # not available before an assessment
    c2 = client.post("/api/cases", headers=h).json()["id"]
    assert client.post(f"/api/cases/{c2}/followup", headers=h, json={"content": "hi"}).status_code == 409

"""Create the first admin (and optionally a demo doctor).

    python -m app.seed --admin-email you@example.com --admin-password '...'
    python -m app.seed --demo   # adds demo doctor + demo patient (dev only)
"""
import argparse
from datetime import datetime, timezone

from sqlalchemy import select

from .config import settings
from .db import Base, SessionLocal, engine
from . import routing
from .models import Department, DoctorAvailability, Hospital, User
from .security import hash_password


def upsert(db, **kw):
    user = db.scalar(select(User).where(User.email == kw["email"]))
    if user:
        print(f"exists: {kw['email']}")
        return user
    pw = kw.pop("password")
    user = User(password_hash=hash_password(pw), **kw)
    db.add(user)
    print(f"created {kw['role']}: {kw['email']}")
    return user


# Fictional demo doctors (code, name, specialization, qualifications, years, languages, fee)
DEMO_DOCTORS = [
    ("general_medicine", "Dr. Ananya Rao", "General Physician", "MBBS, MD (Internal Medicine)", 12, "English, Hindi, Kannada", 500),
    ("cardiology", "Dr. Vikram Mehta", "Cardiologist", "MBBS, MD, DM (Cardiology)", 18, "English, Hindi, Gujarati", 1200),
    ("pulmonology", "Dr. Farah Khan", "Pulmonologist", "MBBS, MD (Respiratory Medicine)", 9, "English, Hindi, Urdu", 800),
    ("gastroenterology", "Dr. Rohit Iyer", "Gastroenterologist", "MBBS, MD, DM (Gastroenterology)", 14, "English, Tamil, Hindi", 1000),
    ("orthopedics", "Dr. Sameer Joshi", "Orthopedic Surgeon", "MBBS, MS (Orthopaedics)", 11, "English, Hindi, Marathi", 900),
    ("dermatology", "Dr. Kavya Nair", "Dermatologist", "MBBS, MD (Dermatology)", 7, "English, Malayalam, Hindi", 700),
    ("ent", "Dr. Arjun Bose", "ENT Specialist", "MBBS, MS (ENT)", 10, "English, Bengali, Hindi", 700),
    ("neurology", "Dr. Meera Pillai", "Neurologist", "MBBS, MD, DM (Neurology)", 16, "English, Hindi, Tamil", 1200),
    ("pediatrics", "Dr. Nikhil Das", "Pediatrician", "MBBS, MD (Paediatrics)", 8, "English, Hindi, Odia", 600),
    ("gynecology", "Dr. Priya Sethi", "Gynecologist", "MBBS, MS (Obstetrics & Gynaecology)", 13, "English, Hindi, Punjabi", 800),
]


def seed_demo_hospital(db):
    h = db.scalar(select(Hospital).where(Hospital.name == "SAM Demo Hospital"))
    if h:
        return
    h = Hospital(name="SAM Demo Hospital", city="New Delhi", address="Demo address, New Delhi", emergency_phone="108")
    db.add(h)
    db.flush()
    depts = {}
    for code, (name, _) in routing.DEPARTMENTS.items():
        if code == "emergency":
            continue
        d = Department(hospital_id=h.id, code=code, name=name)
        db.add(d)
        depts[code] = d
    db.flush()
    for i, (code, name, spec, quals, years, langs, fee) in enumerate(DEMO_DOCTORS):
        slug = name.split()[-1].lower()
        doc = upsert(db, email=f"{slug}@samai.dev", password="doctor12345", name=name, role="doctor",
                     registration_number=f"DEMO-{1000 + i}", specialization=spec, hospital_id=h.id,
                     department_id=depts[code].id, qualifications=quals, experience_years=years, languages=langs,
                     consultation_fee=fee, video_fee=int(round(fee * 0.8, -1)),
                     bio=f"{spec} with {years} years of experience. (Fictional demo profile.)")
        db.flush()
        for wd in range(6):  # Mon-Sat: morning OPD + evening OPD
            db.add(DoctorAvailability(doctor_id=doc.id, weekday=wd, start="09:00", end="13:00", slot_minutes=15))
            db.add(DoctorAvailability(doctor_id=doc.id, weekday=wd, start="16:00", end="19:00", slot_minutes=15))
        if code == "general_medicine":  # Sunday clinic
            db.add(DoctorAvailability(doctor_id=doc.id, weekday=6, start="10:00", end="13:00", slot_minutes=15))
    # The main demo doctor joins General Medicine with NO hours, so you can try "My availability".
    main_doc = db.scalar(select(User).where(User.email == "doctor@samai.dev"))
    if main_doc:
        main_doc.hospital_id, main_doc.department_id = h.id, depts["general_medicine"].id
        main_doc.specialization = main_doc.specialization or "General Physician"
    upsert(db, email="reception@samai.dev", password="reception12345", name="Demo Reception", role="reception",
           hospital_id=h.id)
    print("created demo hospital with", len(DEMO_DOCTORS), "doctors")


DEMO_ROOMS = {"Dr. Ananya Rao": "Room 4", "Dr. Vikram Mehta": "Room 12", "Dr. Farah Khan": "Room 9",
              "Dr. Rohit Iyer": "Room 7", "Dr. Sameer Joshi": "Room 15", "Dr. Kavya Nair": "Room 6",
              "Dr. Arjun Bose": "Room 8", "Dr. Meera Pillai": "Room 11", "Dr. Nikhil Das": "Room 3",
              "Dr. Priya Sethi": "Room 5", "Demo Doctor": "Room 1"}

# Three fictional lab reports a few months apart, so "Lab trends" has something to show
DEMO_LABS = [
    (120, {"glucose": 132, "hba1c": 7.1, "hemoglobin": 11.2, "cholesterol": 228, "vitamin_d": 14, "creatinine": 0.9}),
    (60, {"glucose": 118, "hba1c": 6.6, "hemoglobin": 12.1, "cholesterol": 212, "vitamin_d": 22, "creatinine": 0.95}),
    (14, {"glucose": 104, "hba1c": 6.2, "hemoglobin": 13.1, "cholesterol": 194, "vitamin_d": 31, "creatinine": 0.9, "tsh": 2.1}),
]
LAB_LINES = {"glucose": "Glucose (Fasting) {v} mg/dL 70 - 100", "hba1c": "HbA1c {v} % 4.0 - 5.6",
             "hemoglobin": "Haemoglobin {v} g/dL 13.0 - 17.0", "cholesterol": "Total Cholesterol {v} mg/dL 0 - 200",
             "vitamin_d": "Vitamin D {v} ng/mL 30 - 100", "creatinine": "Serum Creatinine {v} mg/dL 0.7 - 1.3",
             "tsh": "TSH {v} uIU/mL 0.4 - 4.0"}


def seed_rooms(db):
    for name, room in DEMO_ROOMS.items():
        doc = db.scalar(select(User).where(User.name == name, User.role == "doctor"))
        if doc and not doc.room:
            doc.room = room


def seed_demo_records(db):
    """Demo patient: phone number (for OTP login), past lab reports, a doctor visit with a
    prescription (for medicine reminders). A walk-in patient who hasn't claimed an account."""
    import uuid
    from datetime import timedelta

    import pymupdf

    from . import labs
    from .models import Appointment, Case, Message, Prescription, Report

    pat = db.scalar(select(User).where(User.email == "patient@samai.dev"))
    if not pat:
        return
    pat.phone = pat.phone or "9812345678"
    if db.scalar(select(Case).where(Case.patient_id == pat.id, Case.status == "records")):
        return
    now = datetime.now(timezone.utc)
    rec = Case(patient_id=pat.id, status="records", created_at=now - timedelta(days=130))
    db.add(rec)
    db.flush()
    folder = settings.upload_dir / str(rec.id)
    folder.mkdir(parents=True, exist_ok=True)
    for days_ago, vals in DEMO_LABS:
        when = now - timedelta(days=days_ago)
        text = "\n".join(LAB_LINES[k].format(v=v) for k, v in vals.items())
        doc = pymupdf.open()
        page = doc.new_page()
        page.insert_text((50, 60), "SAM Demo Diagnostics - fictional sample report", fontsize=13)
        page.insert_text((50, 82), f"Patient: Demo Patient    Date: {when.strftime('%d %b %Y')}", fontsize=10)
        y = 120
        for line in text.splitlines():
            page.insert_text((50, y), line, fontsize=11)
            y += 20
        path = folder / f"{uuid.uuid4().hex}.pdf"
        doc.save(path)
        doc.close()
        db.add(Report(case_id=rec.id, filename=f"Blood test {when.strftime('%b %Y')}.pdf", stored_path=str(path),
                      mime_type="application/pdf", extracted_text=text, extraction_method="pdf_text",
                      lab_values=labs.parse_lab_values(text), created_at=when))

    # A finished hospital visit with a doctor's prescription, 2 days ago
    doc_u = db.scalar(select(User).where(User.name == "Dr. Ananya Rao"))
    if doc_u and doc_u.hospital_id and doc_u.department_id:
        when = (now - timedelta(days=2)).replace(hour=5, minute=0, second=0, microsecond=0)  # 10:30 IST
        case = Case(patient_id=pat.id, status="reviewed", triage_level="doctor_soon", doctor_id=doc_u.id,
                    doctor_diagnosis="Viral fever with acidity", review_decision="edit", created_at=when - timedelta(hours=3),
                    reviewed_at=when, ai_assessment={"likely_condition": "Viral fever", "confidence": "medium"})
        db.add(case)
        db.flush()
        db.add(Message(case_id=case.id, role="patient", content="Symptoms: fever for 2 days, body ache, burning in stomach",
                       created_at=when - timedelta(hours=3)))
        appt = Appointment(hospital_id=doc_u.hospital_id, department_id=doc_u.department_id, doctor_id=doc_u.id,
                           patient_id=pat.id, case_id=case.id, start_at=when, status="completed", reason="Fever and acidity",
                           started_at=when, completed_at=when + timedelta(minutes=12), diagnosis="Viral fever with acidity",
                           patient_advice="Drink plenty of fluids and rest. Avoid spicy food. Come back if fever lasts beyond 3 more days.")
        db.add(appt)
        db.flush()
        db.add(Prescription(appointment_id=appt.id, case_id=case.id, patient_id=pat.id, author="doctor", doctor_id=doc_u.id,
                            diagnosis="Viral fever with acidity", created_at=when + timedelta(minutes=12),
                            advice=appt.patient_advice, items=[
                                {"drug": "Paracetamol", "strength": "650 mg", "dose": "1 tablet", "frequency": "1-0-1",
                                 "duration": "5 days", "instructions": "After food"},
                                {"drug": "Pantoprazole", "strength": "40 mg", "dose": "1 tablet", "frequency": "OD",
                                 "duration": "7 days", "instructions": "Before breakfast"},
                                {"drug": "Cetirizine", "strength": "10 mg", "dose": "1 tablet", "frequency": "HS",
                                 "duration": "5 days", "instructions": "May cause sleepiness"},
                                {"drug": "ORS", "strength": "", "dose": "1 sachet in 1 litre water", "frequency": "SOS",
                                 "duration": "", "instructions": "After each loose motion"},
                            ]))
    print("added demo lab reports and a doctor visit with prescription")


def seed_walkin(db):
    if db.scalar(select(User).where(User.phone == "9876543210", User.role == "patient")):
        return
    import secrets
    import uuid
    db.add(User(email=f"walkin.{uuid.uuid4().hex[:12]}@patients.samai.local", password_hash=hash_password(secrets.token_urlsafe(24)),
                name="Ramesh Kumar", role="patient", phone="9876543210", age=54, sex="male", claimed=False,
                consent_version=settings.consent_version, research_consent=False))
    print("created walk-in patient Ramesh Kumar (phone 9876543210), not yet claimed")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--admin-email")
    ap.add_argument("--admin-password")
    ap.add_argument("--demo", action="store_true")
    args = ap.parse_args()

    Base.metadata.create_all(engine)
    from .db import ensure_columns
    ensure_columns()
    with SessionLocal() as db:
        if args.admin_email and args.admin_password:
            upsert(db, email=args.admin_email.lower(), password=args.admin_password, name="Admin", role="admin")
        if args.demo:
            upsert(db, email="admin@samai.dev", password="admin12345", name="Demo Admin", role="admin")
            upsert(db, email="doctor@samai.dev", password="doctor12345", name="Demo Doctor", role="doctor",
                   registration_number="DEMO-0000")
            upsert(db, email="patient@samai.dev", password="patient12345", name="Demo Patient", role="patient",
                   age=32, sex="male", consent_version=settings.consent_version,
                   consent_at=datetime.now(timezone.utc), research_consent=True)
            seed_demo_hospital(db)
            db.flush()
            seed_rooms(db)
            seed_demo_records(db)
            seed_walkin(db)
        db.commit()


if __name__ == "__main__":
    main()

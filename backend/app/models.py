"""Database tables."""
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.types import TypeDecorator
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def now() -> datetime:
    return datetime.now(timezone.utc)


class UTCDateTime(TypeDecorator):
    """Always store UTC and always return timezone-aware datetimes
    (SQLite drops the time zone otherwise, and browsers then show wrong times)."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


# Triage levels, lowest to highest urgency
TRIAGE_LEVELS = ["self_care", "doctor_soon", "doctor_today", "emergency"]


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(20), default="patient")  # patient | doctor | reception | admin
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)

    # Patient profile (used as context for the doctor and the AI)
    age: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sex: Mapped[str | None] = mapped_column(String(20), nullable=True)
    allergies: Mapped[str | None] = mapped_column(Text, nullable=True)
    conditions: Mapped[str | None] = mapped_column(Text, nullable=True)
    medications: Mapped[str | None] = mapped_column(Text, nullable=True)
    preferred_language: Mapped[str] = mapped_column(String(10), default="en")

    # Consent (DPDP): which consent text they agreed to, and when
    consent_version: Mapped[str | None] = mapped_column(String(40), nullable=True)
    consent_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    research_consent: Mapped[bool] = mapped_column(Boolean, default=False)

    # Doctors / hospital staff
    registration_number: Mapped[str | None] = mapped_column(String(60), nullable=True)
    specialization: Mapped[str | None] = mapped_column(String(80), nullable=True)
    # Doctor public profile (patients see this when booking)
    qualifications: Mapped[str | None] = mapped_column(String(200), nullable=True)  # "MBBS, MD (Medicine)"
    experience_years: Mapped[int | None] = mapped_column(Integer, nullable=True)
    languages: Mapped[str | None] = mapped_column(String(200), nullable=True)  # "English, Hindi"
    bio: Mapped[str | None] = mapped_column(Text, nullable=True)
    consultation_fee: Mapped[int | None] = mapped_column(Integer, nullable=True)  # INR, hospital visit
    video_fee: Mapped[int | None] = mapped_column(Integer, nullable=True)  # INR, video consult
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)  # private, not shown to patients
    photo_path: Mapped[str | None] = mapped_column(String(300), nullable=True)
    photo_version: Mapped[int] = mapped_column(Integer, default=0)
    room: Mapped[str | None] = mapped_column(String(40), nullable=True)  # doctor's OPD room, e.g. "Room 4"
    # Walk-in patients registered at the desk have no password they know until they claim the account by OTP
    claimed: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    hospital_id: Mapped[int | None] = mapped_column(ForeignKey("hospitals.id"), nullable=True)
    department_id: Mapped[int | None] = mapped_column(ForeignKey("departments.id"), nullable=True)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)

    cases: Mapped[list["Case"]] = relationship(
        back_populates="patient", foreign_keys="Case.patient_id", cascade="all, delete-orphan"
    )

    @property
    def needs_setup(self) -> bool:
        return self.role == "patient" and not self.claimed

    @property
    def photo_url(self) -> str | None:
        return f"/api/doctors/{self.id}/photo?v={self.photo_version}" if self.photo_path else None


class Case(Base):
    """One consultation. Status flow:
    intake -> ai_assessed                     (AI-direct mode, project demo)
    intake | ai_assessed -> awaiting_review -> reviewed   (doctor mode / video consult)
    any open state -> emergency               (red flag hit; chat locked, top of doctor queue)
    """

    __tablename__ = "cases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="intake")
    triage_level: Mapped[str | None] = mapped_column(String(20), nullable=True)
    red_flags: Mapped[list] = mapped_column(JSON, default=list)

    ai_draft: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    ai_triage_level: Mapped[str | None] = mapped_column(String(20), nullable=True)
    model_version: Mapped[str | None] = mapped_column(String(80), nullable=True)

    # AI-direct mode (project demo): assessment shown to the patient
    ai_assessment: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    # Doctor video consult
    consult_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    consult_room: Mapped[str | None] = mapped_column(String(120), nullable=True)

    # Doctor review
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    review_decision: Mapped[str | None] = mapped_column(String(10), nullable=True)  # agree | edit | reject
    doctor_triage_level: Mapped[str | None] = mapped_column(String(20), nullable=True)
    doctor_diagnosis: Mapped[str | None] = mapped_column(Text, nullable=True)
    doctor_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    final_response: Mapped[str | None] = mapped_column(Text, nullable=True)  # what the patient sees

    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)
    submitted_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    patient: Mapped[User] = relationship(back_populates="cases", foreign_keys=[patient_id])
    messages: Mapped[list["Message"]] = relationship(
        back_populates="case", cascade="all, delete-orphan", order_by="Message.id"
    )
    reports: Mapped[list["Report"]] = relationship(
        back_populates="case", cascade="all, delete-orphan", order_by="Report.id"
    )
    prescriptions: Mapped[list["Prescription"]] = relationship(
        back_populates="case", cascade="all, delete-orphan", order_by="Prescription.id"
    )


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    case_id: Mapped[int] = mapped_column(ForeignKey("cases.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(20))  # patient | assistant | system
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)

    case: Mapped[Case] = relationship(back_populates="messages")


class Report(Base):
    __tablename__ = "reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    case_id: Mapped[int] = mapped_column(ForeignKey("cases.id", ondelete="CASCADE"), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    stored_path: Mapped[str] = mapped_column(String(500))
    mime_type: Mapped[str] = mapped_column(String(100))
    extracted_text: Mapped[str] = mapped_column(Text, default="")
    extraction_method: Mapped[str] = mapped_column(String(30), default="")
    lab_values: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)

    case: Mapped[Case] = relationship(back_populates="reports")


class AuditLog(Base):
    """Who looked at or changed which case. Needed for health-data accountability."""

    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    action: Mapped[str] = mapped_column(String(60))
    case_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)


class Prescription(Base):
    """author = "ai" (project demo, never valid at a pharmacy) or "doctor"."""

    __tablename__ = "prescriptions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    case_id: Mapped[int | None] = mapped_column(ForeignKey("cases.id", ondelete="CASCADE"), index=True, nullable=True)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id", ondelete="CASCADE"), nullable=True)
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    author: Mapped[str] = mapped_column(String(10))
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    diagnosis: Mapped[str] = mapped_column(Text, default="")
    items: Mapped[list] = mapped_column(JSON, default=list)  # [{drug, strength, dose, frequency, duration, instructions}]
    advice: Mapped[str] = mapped_column(Text, default="")
    warnings: Mapped[list] = mapped_column(JSON, default=list)  # safety checks applied
    model_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)

    case: Mapped[Case | None] = relationship(back_populates="prescriptions")
    doctor: Mapped[User | None] = relationship(foreign_keys=[doctor_id])
    patient: Mapped[User | None] = relationship(foreign_keys=[patient_id])


class Hospital(Base):
    __tablename__ = "hospitals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    city: Mapped[str] = mapped_column(String(80), default="")
    address: Mapped[str] = mapped_column(Text, default="")
    emergency_phone: Mapped[str] = mapped_column(String(40), default="")

    departments: Mapped[list["Department"]] = relationship(back_populates="hospital", order_by="Department.name")


class Department(Base):
    __tablename__ = "departments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    hospital_id: Mapped[int] = mapped_column(ForeignKey("hospitals.id"), index=True)
    code: Mapped[str] = mapped_column(String(40))  # matches routing.DEPARTMENTS keys
    name: Mapped[str] = mapped_column(String(80))

    hospital: Mapped[Hospital] = relationship(back_populates="departments")


class Appointment(Base):
    __tablename__ = "appointments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    hospital_id: Mapped[int] = mapped_column(ForeignKey("hospitals.id"), index=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"))
    doctor_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    case_id: Mapped[int | None] = mapped_column(ForeignKey("cases.id", ondelete="SET NULL"), nullable=True)
    start_at: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)
    status: Mapped[str] = mapped_column(String(20), default="booked")  # booked | checked_in | in_consultation | completed | cancelled | no_show
    reason: Mapped[str] = mapped_column(Text, default="")
    triage_level: Mapped[str | None] = mapped_column(String(20), nullable=True)
    routing: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # why this department
    mode: Mapped[str] = mapped_column(String(12), default="in_person")  # in_person | video
    video_room: Mapped[str | None] = mapped_column(String(120), nullable=True)
    video_active: Mapped[bool] = mapped_column(Boolean, default=False)
    # OPD visit (filled by the doctor)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    diagnosis: Mapped[str | None] = mapped_column(Text, nullable=True)
    visit_notes: Mapped[str | None] = mapped_column(Text, nullable=True)  # private to doctors
    patient_advice: Mapped[str | None] = mapped_column(Text, nullable=True)  # shown to the patient
    # Front desk
    source: Mapped[str] = mapped_column(String(12), default="online", server_default="online")  # online | walk_in | phone
    checked_in_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    booked_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)  # reception user who booked it
    next_alert_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)  # "you're next" sent
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)

    department: Mapped[Department] = relationship()
    doctor: Mapped[User] = relationship(foreign_keys=[doctor_id])
    patient: Mapped[User] = relationship(foreign_keys=[patient_id])
    hospital: Mapped[Hospital] = relationship()


class DoctorAvailability(Base):
    """A doctor's weekly working hours. Several rows per weekday are allowed
    (e.g. 09:00-13:00 and 17:00-20:00). Times are hospital local time."""

    __tablename__ = "doctor_availability"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    weekday: Mapped[int] = mapped_column(Integer)  # 0 = Monday ... 6 = Sunday
    start: Mapped[str] = mapped_column(String(5))  # "HH:MM"
    end: Mapped[str] = mapped_column(String(5))
    slot_minutes: Mapped[int] = mapped_column(Integer, default=15)


class DoctorLeave(Base):
    """A day the doctor is not available (holiday, conference, sick leave)."""

    __tablename__ = "doctor_leaves"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    date: Mapped[str] = mapped_column(String(10), index=True)  # "YYYY-MM-DD"
    reason: Mapped[str] = mapped_column(String(200), default="")


class Notification(Base):
    """In-app notifications (bell icon)."""

    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30), default="info")  # info | booking | urgent | reply | turn
    title: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str | None] = mapped_column(String(200), nullable=True)
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)


class Subscriber(Base):
    """Email list for product updates from the landing page."""

    __tablename__ = "subscribers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)


class AccessToken(Base):
    """One-time links: staff invites and password resets. Only a SHA-256 hash of the
    token is stored, so a database leak doesn't expose usable links."""

    __tablename__ = "access_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))  # invite | reset
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(255), index=True)
    name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    role: Mapped[str | None] = mapped_column(String(20), nullable=True)
    hospital_id: Mapped[int | None] = mapped_column(ForeignKey("hospitals.id", ondelete="CASCADE"), nullable=True)
    department_id: Mapped[int | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"), nullable=True)
    specialization: Mapped[str | None] = mapped_column(String(80), nullable=True)
    registration_number: Mapped[str | None] = mapped_column(String(60), nullable=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True)  # reset target
    created_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class OtpCode(Base):
    """Phone one-time codes (simulated SMS). Only a hash of the code is stored."""

    __tablename__ = "otp_codes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    phone: Mapped[str] = mapped_column(String(20), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class MedPlan(Base):
    """A reminder schedule made from one medicine on a doctor's prescription."""

    __tablename__ = "med_plans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    prescription_id: Mapped[int] = mapped_column(ForeignKey("prescriptions.id", ondelete="CASCADE"), index=True)
    item_index: Mapped[int] = mapped_column(Integer)
    drug: Mapped[str] = mapped_column(String(160))
    dose: Mapped[str] = mapped_column(String(80), default="")
    instructions: Mapped[str] = mapped_column(Text, default="")
    times: Mapped[list] = mapped_column(JSON, default=list)  # ["08:00", "21:00"] local time
    start_date: Mapped[str] = mapped_column(String(10))  # YYYY-MM-DD
    days: Mapped[int] = mapped_column(Integer)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)

    doses: Mapped[list["MedDose"]] = relationship(back_populates="plan", cascade="all, delete-orphan", order_by="MedDose.due_at")


class MedDose(Base):
    __tablename__ = "med_doses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("med_plans.id", ondelete="CASCADE"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    due_at: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)
    status: Mapped[str] = mapped_column(String(10), default="due")  # due | taken | skipped
    marked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    reminded: Mapped[bool] = mapped_column(Boolean, default=False)

    plan: Mapped[MedPlan] = relationship(back_populates="doses")

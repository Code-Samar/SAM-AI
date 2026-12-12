from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

TriageLevel = Literal["self_care", "doctor_soon", "doctor_today", "emergency"]


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(min_length=1, max_length=120)
    age: int | None = Field(default=None, ge=0, le=120)
    sex: str | None = None
    allergies: str | None = None
    conditions: str | None = None
    medications: str | None = None
    preferred_language: Literal["en", "hi"] = "en"
    accept_consent: bool
    research_consent: bool = False


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    email: str
    name: str
    role: str
    age: int | None
    sex: str | None
    allergies: str | None
    conditions: str | None
    medications: str | None
    preferred_language: str
    consent_version: str | None
    research_consent: bool
    registration_number: str | None
    specialization: str | None = None
    photo_url: str | None = None
    phone: str | None = None
    needs_setup: bool = False  # walk-in account that hasn't set its own password yet


class TokenOut(BaseModel):
    token: str
    user: UserOut


class ProfileUpdate(BaseModel):
    name: str | None = None
    age: int | None = Field(default=None, ge=0, le=120)
    sex: str | None = None
    allergies: str | None = None
    conditions: str | None = None
    medications: str | None = None
    preferred_language: Literal["en", "hi"] | None = None
    research_consent: bool | None = None


class MessageIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    role: str
    content: str
    created_at: datetime


class ReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    filename: str
    mime_type: str
    extraction_method: str
    lab_values: list
    created_at: datetime


class ReportDetailOut(ReportOut):
    extracted_text: str


class PrescriptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    case_id: int | None
    author: str
    diagnosis: str
    items: list
    advice: str
    warnings: list
    model_version: str | None
    created_at: datetime


class CasePatientOut(BaseModel):
    """What the patient sees. Never the doctor-facing AI draft."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    status: str
    triage_level: str | None
    final_response: str | None
    ai_assessment: dict | None = None
    consult_requested: bool = False
    consult_room: str | None = None
    prescriptions: list[PrescriptionOut] = []
    created_at: datetime
    submitted_at: datetime | None
    reviewed_at: datetime | None
    messages: list[MessageOut] = []
    reports: list[ReportOut] = []


class CaseListItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    status: str
    triage_level: str | None
    created_at: datetime
    submitted_at: datetime | None
    reviewed_at: datetime | None
    preview: str = ""


class CaseDoctorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    status: str
    ai_assessment: dict | None = None
    consult_requested: bool = False
    consult_room: str | None = None
    model_version: str | None = None
    prescriptions: list[PrescriptionOut] = []
    triage_level: str | None
    red_flags: list
    ai_draft: dict | None
    ai_triage_level: str | None
    review_decision: str | None
    doctor_triage_level: str | None
    doctor_diagnosis: str | None
    doctor_notes: str | None
    final_response: str | None
    created_at: datetime
    submitted_at: datetime | None
    reviewed_at: datetime | None
    patient: UserOut
    messages: list[MessageOut]
    reports: list[ReportDetailOut]


class QueueItem(BaseModel):
    id: int
    status: str
    consult_requested: bool = False
    triage_level: str | None
    patient_name: str
    patient_age: int | None
    patient_sex: str | None
    chief_complaint: str
    red_flag_labels: list[str]
    submitted_at: datetime | None


class RxItem(BaseModel):
    drug: str = Field(min_length=1, max_length=120)
    strength: str = ""
    dose: str = ""
    frequency: str = ""
    duration: str = ""
    instructions: str = ""


class ReviewIn(BaseModel):
    prescription_items: list[RxItem] = []
    advice: str = ""
    decision: Literal["agree", "edit", "reject"]
    doctor_triage_level: TriageLevel
    diagnosis: str = Field(min_length=1, max_length=2000)
    final_response: str = Field(min_length=1, max_length=8000)
    notes: str | None = Field(default=None, max_length=4000)


class DoctorCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    name: str
    registration_number: str = Field(min_length=3)
    specialization: str | None = None
    hospital_id: int | None = None
    department_id: int | None = None

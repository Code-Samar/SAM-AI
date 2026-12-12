"""Doctor profile (public details patients see) + photo, and password change for everyone."""
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Department, Hospital, Prescription, User
from ..security import audit, current_user, hash_password, require_role, verify_password

router = APIRouter(prefix="/api", tags=["profile"])
doctor_only = require_role("doctor")
MAX_PHOTO = 2 * 1024 * 1024


def photo_url(u: User) -> str | None:
    return f"/api/doctors/{u.id}/photo?v={u.photo_version}" if u.photo_path else None


def public_profile(u: User, db: Session | None = None) -> dict:
    """What patients may see about a doctor. Never includes phone or email."""
    hospital = db.get(Hospital, u.hospital_id) if db and u.hospital_id else None
    dept = db.get(Department, u.department_id) if db and u.department_id else None
    return {
        "id": u.id, "name": u.name, "specialization": u.specialization, "qualifications": u.qualifications,
        "experience_years": u.experience_years,
        "languages": [x.strip() for x in (u.languages or "").split(",") if x.strip()],
        "bio": u.bio, "consultation_fee": u.consultation_fee, "video_fee": u.video_fee,
        "registration_number": u.registration_number, "photo_url": photo_url(u),
        "hospital": hospital.name if hospital else None, "department": dept.name if dept else None,
    }


def _completeness(u: User) -> int:
    fields = [u.photo_path, u.specialization, u.qualifications, u.experience_years is not None, u.languages,
              u.bio, u.consultation_fee is not None, u.phone]
    return round(100 * sum(1 for f in fields if f) / len(fields))


@router.get("/doctor/profile")
def get_profile(user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    return {**public_profile(user, db), "email": user.email, "phone": user.phone, "room": user.room,
            "languages_text": user.languages or "", "completeness": _completeness(user)}


class ProfileIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    specialization: str | None = Field(default=None, max_length=80)
    qualifications: str | None = Field(default=None, max_length=200)
    experience_years: int | None = Field(default=None, ge=0, le=70)
    languages: str | None = Field(default=None, max_length=200)
    bio: str | None = Field(default=None, max_length=1500)
    consultation_fee: int | None = Field(default=None, ge=0, le=100000)
    video_fee: int | None = Field(default=None, ge=0, le=100000)
    phone: str | None = Field(default=None, pattern=r"^[0-9+\- ]{0,20}$")
    room: str | None = Field(default=None, max_length=40)


@router.patch("/doctor/profile")
def update_profile(data: ProfileIn, user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    for k, v in data.model_dump(exclude_unset=True).items():
        if isinstance(v, str):
            v = v.strip() or None
        if k == "name" and not v:
            continue
        setattr(user, k, v)
    audit(db, user, "update_doctor_profile")
    db.commit()
    return get_profile(user, db)


SNIFF = {b"\x89PNG": ".png", b"\xff\xd8\xff": ".jpg"}


@router.post("/doctor/profile/photo")
async def upload_photo(file: UploadFile = File(...), user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    data = await file.read(MAX_PHOTO + 1)
    if len(data) > MAX_PHOTO:
        raise HTTPException(413, "Photo must be 2 MB or smaller")
    ext = next((e for m, e in SNIFF.items() if data.startswith(m)), None)
    if not ext:
        raise HTTPException(415, "Use a JPG or PNG photo")
    folder = settings.upload_dir / "doctors"
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob(f"{user.id}.*"):
        old.unlink(missing_ok=True)
    path = folder / f"{user.id}{ext}"
    path.write_bytes(data)
    user.photo_path = str(path)
    user.photo_version = (user.photo_version or 0) + 1
    audit(db, user, "upload_photo")
    db.commit()
    return get_profile(user, db)


@router.delete("/doctor/profile/photo")
def delete_photo(user: User = Depends(doctor_only), db: Session = Depends(get_db)):
    if user.photo_path:
        from pathlib import Path
        Path(user.photo_path).unlink(missing_ok=True)
    user.photo_path = None
    user.photo_version = (user.photo_version or 0) + 1
    db.commit()
    return get_profile(user, db)


@router.get("/doctors/{doctor_id}/photo")
def doctor_photo(doctor_id: int, db: Session = Depends(get_db)):
    """Public on purpose: doctor photos are shown to patients (like a hospital website),
    and <img> tags can't send a login token."""
    u = db.get(User, doctor_id)
    if not u or u.role != "doctor" or not u.photo_path:
        raise HTTPException(404, "No photo")
    return FileResponse(u.photo_path, headers={"Cache-Control": "public, max-age=86400"})


@router.get("/doctors/{doctor_id}")
def doctor_public(doctor_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    u = db.get(User, doctor_id)
    if not u or u.role != "doctor":
        raise HTTPException(404, "Doctor not found")
    return public_profile(u, db)


class PasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


@router.post("/auth/password")
def change_password(data: PasswordIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(400, "Your current password is wrong")
    if data.current_password == data.new_password:
        raise HTTPException(400, "Choose a password different from the current one")
    user.password_hash = hash_password(data.new_password)
    audit(db, user, "change_password")
    db.commit()
    return {"ok": True}


@router.get("/patient/prescriptions")
def my_prescriptions(user: User = Depends(require_role("patient")), db: Session = Depends(get_db)):
    """The patient's own prescriptions, newest first (AI demo ones are marked not valid)."""
    from sqlalchemy import select
    rows = db.scalars(select(Prescription).where(Prescription.patient_id == user.id)
                      .order_by(Prescription.id.desc()).limit(20)).all()
    return [{"id": r.id, "author": r.author, "diagnosis": r.diagnosis, "items": len(r.items or []),
             "doctor": r.doctor.name if r.doctor else None, "created_at": r.created_at,
             "valid": r.author == "doctor"} for r in rows]

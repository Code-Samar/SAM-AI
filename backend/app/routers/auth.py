import shutil
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import User
from ..schemas import LoginIn, ProfileUpdate, RegisterIn, TokenOut, UserOut
from ..security import audit, create_token, current_user, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])

CONSENT_TEXT = """SAM AI — consent to process your health information

1. What SAM AI is: an AI assistant collects your symptoms and reads your reports, and a registered doctor reviews every case before you get medical advice. The AI does not diagnose or prescribe on its own.
2. Not for emergencies: if you have chest pain, trouble breathing, signs of stroke, heavy bleeding, or thoughts of harming yourself, call {emergency} immediately.
3. What we collect: your profile, messages, and uploaded reports.
4. Who sees it: the reviewing doctor and authorised SAM AI staff. Every access is logged. Your messages are processed by an AI service provider.
5. Your rights: you can view, correct, or delete your data at any time from your account page. Deleting your account removes your cases and reports.
6. Optional research use: only if you tick the separate box, your reviewed cases may be used, with your name and contact details removed, to improve SAM AI's accuracy.
"""


@router.get("/consent")
def consent_text():
    return {"version": settings.consent_version, "text": CONSENT_TEXT.format(emergency=settings.emergency_numbers)}


@router.post("/register", response_model=TokenOut)
def register(data: RegisterIn, db: Session = Depends(get_db)):
    if not data.accept_consent:
        raise HTTPException(400, "You must accept the consent terms to use SAM AI")
    email = data.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(400, "An account with this email already exists")
    user = User(
        email=email, password_hash=hash_password(data.password), name=data.name, role="patient",
        age=data.age, sex=data.sex, allergies=data.allergies, conditions=data.conditions,
        medications=data.medications, preferred_language=data.preferred_language,
        consent_version=settings.consent_version, consent_at=datetime.now(timezone.utc),
        research_consent=data.research_consent,
    )
    db.add(user)
    db.flush()
    audit(db, user, "register", detail=f"consent={settings.consent_version} research={data.research_consent}")
    db.commit()
    return TokenOut(token=create_token(user), user=UserOut.model_validate(user))


@router.post("/login", response_model=TokenOut)
def login(data: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == data.email.lower()))
    if not user or not verify_password(data.password, user.password_hash) or not user.is_active:
        raise HTTPException(401, "Wrong email or password")
    audit(db, user, "login")
    db.commit()
    return TokenOut(token=create_token(user), user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


@router.patch("/me", response_model=UserOut)
def update_me(data: ProfileUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(user, key, value)
    audit(db, user, "update_profile")
    db.commit()
    return user


@router.post("/consent", response_model=UserOut)
def accept_consent(user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.consent_version = settings.consent_version
    user.consent_at = datetime.now(timezone.utc)
    audit(db, user, "accept_consent", detail=settings.consent_version)
    db.commit()
    return user


@router.delete("/me")
def delete_me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Right to erasure: deletes the account, all cases, messages and report files."""
    if user.role != "patient":
        raise HTTPException(400, "Staff accounts are removed by an admin")
    for case in user.cases:
        shutil.rmtree(settings.upload_dir / str(case.id), ignore_errors=True)
    audit(db, None, "delete_account", detail=f"user_id={user.id}")
    db.delete(user)
    db.commit()
    return {"deleted": True}

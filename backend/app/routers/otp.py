"""Log in with a phone number and a one-time code, and claim a desk-registered account.

There is no SMS provider in this project. With OTP_DEMO on (the default outside production)
the code is returned to the browser and shown on screen, clearly marked as a demo.
To make it real: send `code` with an SMS gateway in `_deliver` and turn OTP_DEMO off.
"""
import hashlib
import logging
import re
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import OtpCode, User
from ..schemas import TokenOut, UserOut
from ..security import audit, create_token, current_user, hash_password

router = APIRouter(prefix="/api/auth", tags=["otp"])
log = logging.getLogger("samai.otp")

CODE_MINUTES = 10
RESEND_SECONDS = 45
MAX_ATTEMPTS = 5
MAX_PER_HOUR = 5
PHONE_RE = re.compile(r"^(\+?91[\s-]?)?[6-9]\d{9}$")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _norm(phone: str) -> str:
    raw = phone.strip().replace(" ", "").replace("-", "")
    if not PHONE_RE.match(raw):
        raise HTTPException(400, "Enter a valid 10-digit Indian mobile number")
    return re.sub(r"\D", "", raw)[-10:]


def _hash(phone: str, code: str) -> str:
    return hashlib.sha256(f"{settings.jwt_secret}:{phone}:{code}".encode()).hexdigest()


def _patient(db: Session, phone: str) -> User | None:
    return db.scalar(select(User).where(User.role == "patient", User.is_active.is_(True), User.phone == phone)
                     .order_by(User.id))


def _deliver(phone: str, code: str) -> None:
    """Hook for a real SMS gateway (MSG91, Twilio, ...). Not connected in this project."""
    log.info("OTP for ******%s generated (SMS not connected)", phone[-4:])


def _mask(phone: str) -> str:
    return f"+91 ******{phone[-4:]}"


class StartIn(BaseModel):
    phone: str


@router.post("/otp/start")
def start(data: StartIn, db: Session = Depends(get_db)):
    phone = _norm(data.phone)
    user = _patient(db, phone)
    if not user:
        if settings.otp_demo:
            raise HTTPException(404, "No patient account uses this number. Ask the front desk, or sign up with email.")
        return {"sent": True, "to": _mask(phone), "expires_in": CODE_MINUTES * 60, "resend_in": RESEND_SECONDS}
    last = db.scalar(select(OtpCode).where(OtpCode.phone == phone).order_by(OtpCode.id.desc()))
    if last and (_now() - last.created_at).total_seconds() < RESEND_SECONDS:
        wait = RESEND_SECONDS - int((_now() - last.created_at).total_seconds())
        raise HTTPException(429, f"Please wait {wait} seconds before asking for a new code.")
    recent = db.scalar(select(func.count()).select_from(OtpCode).where(
        OtpCode.phone == phone, OtpCode.created_at >= _now() - timedelta(hours=1))) or 0
    if recent >= MAX_PER_HOUR:
        raise HTTPException(429, "Too many codes for this number. Try again in an hour.")
    # Only the newest code works
    for old in db.scalars(select(OtpCode).where(OtpCode.phone == phone, OtpCode.used_at.is_(None))):
        old.used_at = _now()
    code = f"{secrets.randbelow(1_000_000):06d}"
    db.add(OtpCode(phone=phone, code_hash=_hash(phone, code), expires_at=_now() + timedelta(minutes=CODE_MINUTES)))
    audit(db, user, "otp_sent", detail="demo" if settings.otp_demo else "sms")
    db.commit()
    _deliver(phone, code)
    out = {"sent": True, "to": _mask(phone), "expires_in": CODE_MINUTES * 60, "resend_in": RESEND_SECONDS}
    if settings.otp_demo:
        out["demo_code"] = code
    return out


class VerifyIn(BaseModel):
    phone: str
    code: str = Field(pattern=r"^\d{6}$")


@router.post("/otp/verify", response_model=TokenOut)
def verify(data: VerifyIn, db: Session = Depends(get_db)):
    phone = _norm(data.phone)
    row = db.scalar(select(OtpCode).where(OtpCode.phone == phone, OtpCode.used_at.is_(None)).order_by(OtpCode.id.desc()))
    if not row or row.expires_at < _now():
        raise HTTPException(400, "This code has expired. Ask for a new one.")
    if row.attempts >= MAX_ATTEMPTS:
        raise HTTPException(429, "Too many wrong tries. Ask for a new code.")
    row.attempts += 1
    if not secrets.compare_digest(row.code_hash, _hash(phone, data.code)):
        db.commit()
        left = MAX_ATTEMPTS - row.attempts
        raise HTTPException(400, f"Wrong code. {left} {'try' if left == 1 else 'tries'} left." if left else "Too many wrong tries. Ask for a new code.")
    user = _patient(db, phone)
    if not user:
        raise HTTPException(400, "This code has expired. Ask for a new one.")
    row.used_at = _now()
    audit(db, user, "login_otp")
    db.commit()
    return TokenOut(token=create_token(user), user=UserOut.model_validate(user))


class ClaimIn(BaseModel):
    password: str = Field(min_length=8, max_length=128)
    email: EmailStr | None = None
    accept_consent: bool
    research_consent: bool = False


@router.post("/claim", response_model=UserOut)
def claim(data: ClaimIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A desk-registered patient sets their own password (and email) and agrees to the
    consent terms themselves. The desk's tick-box is replaced by the patient's own consent."""
    if not user.needs_setup:
        raise HTTPException(409, "This account is already set up")
    if not data.accept_consent:
        raise HTTPException(400, "Please read and accept the consent terms to continue")
    if data.email:
        email = data.email.lower()
        if db.scalar(select(User).where(User.email == email, User.id != user.id)):
            raise HTTPException(409, "Another account already uses this email")
        user.email = email
    user.password_hash = hash_password(data.password)
    user.claimed = True
    user.consent_version, user.consent_at = settings.consent_version, _now()
    user.research_consent = data.research_consent
    audit(db, user, "claim_account", detail=f"consent=self research={data.research_consent} email={'yes' if data.email else 'no'}")
    db.commit()
    return user

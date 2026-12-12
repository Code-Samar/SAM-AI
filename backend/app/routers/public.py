"""Public endpoints used by the landing page (no login)."""
from fastapi import APIRouter, Depends
from pydantic import BaseModel, EmailStr
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Hospital, Subscriber, User

router = APIRouter(prefix="/api/public", tags=["public"])


class SubscribeIn(BaseModel):
    email: EmailStr


@router.post("/subscribe")
def subscribe(data: SubscribeIn, db: Session = Depends(get_db)):
    email = data.email.lower()
    if not db.scalar(select(Subscriber).where(Subscriber.email == email)):
        db.add(Subscriber(email=email))
        db.commit()
    return {"ok": True}  # same answer either way, so the list can't be probed


@router.get("/stats")
def stats(db: Session = Depends(get_db)):
    """Real counts for the landing page (never invented numbers)."""
    return {
        "doctors": db.scalar(select(func.count()).select_from(User).where(User.role == "doctor")) or 0,
        "hospitals": db.scalar(select(func.count()).select_from(Hospital)) or 0,
    }

"""Create in-app notifications. Kept tiny on purpose; swap for SMS/WhatsApp/push later."""
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Notification, User


def notify(db: Session, user_id: int | None, title: str, body: str = "", link: str | None = None, kind: str = "info"):
    if user_id:
        db.add(Notification(user_id=user_id, title=title[:160], body=body, link=link, kind=kind))


def notify_role(db: Session, role: str, title: str, body: str = "", link: str | None = None, kind: str = "info",
                hospital_id: int | None = None):
    q = select(User.id).where(User.role == role, User.is_active.is_(True))
    if hospital_id:
        q = q.where(User.hospital_id == hospital_id)
    for uid in db.scalars(q):
        notify(db, uid, title, body, link, kind)

"""Live updates without page refresh.

Every user has a small "version" number kept in memory. It goes up after any committed
change that concerns them (a new notification, their place in a queue moved). Browsers keep
one open stream (/api/live) and refetch when the number changes.

This works for a single server process, which is what a project demo runs. With several
workers you would swap the dict for Redis pub/sub; nothing else changes.
"""
from __future__ import annotations

import asyncio
import json
import threading

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import event
from sqlalchemy.orm import Session

from .db import SessionLocal
from .models import Notification
from .security import bearer, current_user

_versions: dict[int, int] = {}
_last_event: dict[int, dict] = {}
_lock = threading.Lock()


def version(user_id: int) -> int:
    return _versions.get(user_id, 0)


def bump(user_id: int, info: dict | None = None) -> None:
    with _lock:
        _versions[user_id] = _versions.get(user_id, 0) + 1
        if info:
            _last_event[user_id] = info


def touch(db: Session, user_id: int | None, info: dict | None = None) -> None:
    """Ask for a live update for this user once the current transaction commits."""
    if user_id:
        db.info.setdefault("live_touch", {})[user_id] = info or db.info.get("live_touch", {}).get(user_id)


@event.listens_for(Session, "before_flush")
def _collect_notifications(session: Session, _ctx, _instances) -> None:
    for obj in session.new:
        if isinstance(obj, Notification):
            info = {"kind": obj.kind, "title": obj.title, "body": obj.body, "link": obj.link}
            session.info.setdefault("live_touch", {})[obj.user_id] = info


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    pending = session.info.pop("live_touch", None)
    for uid, info in (pending or {}).items():
        bump(uid, info)


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop("live_touch", None)


router = APIRouter(prefix="/api", tags=["live"])


@router.get("/live")
async def live_stream(creds: HTTPAuthorizationCredentials | None = Depends(bearer)):
    """Server-sent events. Sends `change` with the newest alert whenever something
    concerning this user is committed, and a heartbeat every 15 s.
    The token goes in the Authorization header (never the URL), and the database
    session is closed straight after the login check, so open streams hold no connection."""
    with SessionLocal() as db:
        uid = current_user(creds, db).id

    async def gen():
        seen = version(uid)
        yield f"event: hello\ndata: {json.dumps({'v': seen})}\n\n"
        idle = 0.0
        while True:
            await asyncio.sleep(0.5)
            idle += 0.5
            v = version(uid)
            if v != seen:
                seen = v
                idle = 0
                yield f"event: change\ndata: {json.dumps({'v': v, 'alert': _last_event.pop(uid, None)})}\n\n"
            elif idle >= 15:
                idle = 0
                yield ": ping\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

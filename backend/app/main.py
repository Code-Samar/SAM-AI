import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .db import Base, engine, ensure_columns
from . import live
from .routers import otp, records
from .routers import admin, admin_manage, assess, auth, reception, team, availability, cases, doctor, hospital, notifications, prescriptions, profile, public

logging.basicConfig(level=logging.INFO)

# For production use Alembic migrations instead of create_all.
Base.metadata.create_all(engine)
ensure_columns()
settings.upload_dir.mkdir(parents=True, exist_ok=True)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Sends medicine reminders when doses fall due
    task = asyncio.create_task(records.reminder_loop())
    yield
    task.cancel()


app = FastAPI(title="SAM AI API", version="1.7.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
    allow_methods=["*"], allow_headers=["*"],
)
app.include_router(auth.router)
app.include_router(cases.router)
app.include_router(doctor.router)
app.include_router(admin.router)
app.include_router(admin_manage.router)
app.include_router(hospital.router)
app.include_router(prescriptions.router)
app.include_router(availability.router)
app.include_router(notifications.router)
app.include_router(profile.router)
app.include_router(public.router)
app.include_router(assess.router)
app.include_router(reception.router)
app.include_router(team.router)
app.include_router(team.public)
app.include_router(otp.router)
app.include_router(records.router)
app.include_router(live.router)


@app.get("/api/health")
def health():
    return {"ok": True, "llm_provider": settings.llm_provider}

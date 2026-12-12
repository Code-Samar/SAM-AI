"""App settings, read from environment variables (see .env.example)."""
import os
from pathlib import Path


def _load_dotenv() -> None:
    """Tiny .env loader so we don't need python-dotenv."""
    env_file = Path(__file__).resolve().parent.parent / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()


class Settings:
    database_url: str = os.getenv("DATABASE_URL", "sqlite:///./samai.db")
    jwt_secret: str = os.getenv("JWT_SECRET", "dev-only-change-me-not-for-production-use")
    jwt_expire_minutes: int = int(os.getenv("JWT_EXPIRE_MINUTES", "720"))

    # LLM: "mock" (no key needed), "anthropic" or "openai"
    llm_provider: str = os.getenv("LLM_PROVIDER", "mock").lower()
    llm_api_key: str = os.getenv("LLM_API_KEY", "")
    llm_model: str = os.getenv("LLM_MODEL", "")

    upload_dir: Path = Path(os.getenv("UPLOAD_DIR", "./uploads"))
    max_upload_mb: int = int(os.getenv("MAX_UPLOAD_MB", "10"))

    cors_origins: list[str] = [
        o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()
    ]

    # Bump this when the consent text changes; users must re-consent.
    consent_version: str = os.getenv("CONSENT_VERSION", "2026-12-v1")

    # Video consults: Jitsi Meet domain. meet.jit.si is fine for a demo; self-host
    # Jitsi (or use a paid provider) for anything real, so health calls stay private.
    jitsi_domain: str = os.getenv("JITSI_DOMAIN", "meet.jit.si")
    # Hospital time zone for appointment slots
    # Show one-click demo account buttons on the login page. Turn OFF for any real deployment.
    show_demo_logins: bool = os.getenv("SHOW_DEMO_LOGINS", "true" if os.getenv("ENV", "dev") != "prod" else "false").lower() == "true"
    hospital_tz: str = os.getenv("HOSPITAL_TZ", "Asia/Kolkata")

    # Links in invite / reset emails point here (the web app's address)
    app_url: str = os.getenv("APP_URL", "http://localhost:5173").rstrip("/")
    # Email (optional). Without SMTP_HOST, invite links are shown on screen for the admin to share,
    # and password-reset links are only written to the server log.
    smtp_host: str = os.getenv("SMTP_HOST", "")
    smtp_port: int = int(os.getenv("SMTP_PORT", "587"))
    smtp_user: str = os.getenv("SMTP_USER", "")
    smtp_password: str = os.getenv("SMTP_PASSWORD", "")
    smtp_from: str = os.getenv("SMTP_FROM", "SAM AI <no-reply@samai.local>")
    invite_hours: int = int(os.getenv("INVITE_HOURS", "48"))
    reset_minutes: int = int(os.getenv("RESET_MINUTES", "60"))

    # Phone OTP: no SMS provider is connected, so in a demo the code is shown on screen.
    # Turn OFF (and connect an SMS gateway in routers/otp.py) for any real deployment.
    otp_demo: bool = os.getenv("OTP_DEMO", "true" if os.getenv("ENV", "dev") != "prod" else "false").lower() == "true"

    # Emergency numbers shown to patients (India)
    emergency_numbers: str = os.getenv("EMERGENCY_NUMBERS", "112 (all emergencies) or 108 (ambulance)")


settings = Settings()

if settings.jwt_secret == "dev-only-change-me-not-for-production-use" and os.getenv("ENV", "dev") == "prod":
    raise RuntimeError("Set JWT_SECRET before running in production.")

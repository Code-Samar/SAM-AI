from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings

connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def ensure_columns() -> list[tuple[str, str]]:
    """Tiny dev-time migration: add columns that exist in the models but not yet in the
    database (SQLite create_all never alters tables). Use Alembic for production."""
    from sqlalchemy import inspect, text
    insp = inspect(engine)
    added: list[tuple[str, str]] = []
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if not insp.has_table(table.name):
                continue
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                ddl = f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {col.type.compile(engine.dialect)}'
                if col.server_default is not None:
                    ddl += f" DEFAULT '{col.server_default.arg}'"
                conn.execute(text(ddl))
                added.append((table.name, col.name))
        if ("users", "claimed") in added:
            # Desk-registered patients from before this column existed have not claimed their account
            conn.execute(text("UPDATE users SET claimed = :f WHERE email LIKE '%@patients.samai.local'"), {"f": False})
    return added

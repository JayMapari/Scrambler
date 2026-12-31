import os
from functools import lru_cache

from fastapi import HTTPException
from sqlalchemy import (
    JSON, Column, Engine, ForeignKey, ForeignKeyConstraint, Integer, MetaData, String, Table, Text,
    create_engine, text,
)

metadata = MetaData()
projects = Table(
    "projects", metadata,
    Column("id", String(36), primary_key=True),
    Column("owner", String(128), nullable=False, index=True),
    Column("name", String(80), nullable=False),
    Column("source", Text, nullable=False),
    Column("version", Integer, nullable=False),
)
revisions = Table(
    "revisions", metadata,
    Column("project_id", ForeignKey("projects.id"), primary_key=True),
    Column("version", Integer, primary_key=True),
    Column("time", String(40), nullable=False),
    Column("snapshot", JSON, nullable=False),
)
members = Table(
    "project_members", metadata,
    Column("project_id", ForeignKey("projects.id"), primary_key=True),
    Column("subject", String(128), primary_key=True, index=True),
    Column("role", String(20), nullable=False),
)
access_log = Table(
    "project_access_log", metadata,
    Column("id", Integer, primary_key=True),
    Column("project_id", ForeignKey("projects.id"), nullable=False, index=True),
    Column("subject", String(128), nullable=False),
    Column("actor", String(128), nullable=False),
    Column("time", String(40), nullable=False),
    Column("previous_role", String(20)),
    Column("role", String(20)),
)
documents = Table(
    "documents", metadata,
    Column("project_id", String(36), primary_key=True),
    Column("version", Integer, primary_key=True),
    Column("format", String(10), primary_key=True),
    Column("bucket", String(63), nullable=False),
    Column("object_key", Text, nullable=False),
    Column("actor", String(128), nullable=False),
    Column("time", String(40), nullable=False),
    ForeignKeyConstraint(["project_id", "version"], ["revisions.project_id", "revisions.version"]),
)
users = Table(
    "users", metadata,
    Column("id", String(36), primary_key=True),
    Column("email", String(254), nullable=False, unique=True, index=True),
    Column("name", String(80), nullable=False),
    Column("password_hash", String(256), nullable=False),
    Column("created_at", String(40), nullable=False),
)
sessions = Table(
    "sessions", metadata,
    Column("token_hash", String(64), primary_key=True),
    Column("user_id", ForeignKey("users.id"), nullable=False, index=True),
    Column("expires_at", Integer, nullable=False, index=True),
    Column("created_at", String(40), nullable=False),
)


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise HTTPException(503, "Project storage is not configured.")
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+psycopg://", 1)
    elif url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    return create_engine(url, hide_parameters=True, pool_pre_ping=True)


def initialize(engine: Engine) -> None:
    with engine.begin() as db:
        if engine.dialect.name == "postgresql":
            # Serialize additive schema creation across simultaneous ECS starts.
            db.execute(text("SELECT pg_advisory_xact_lock(724601120)"))
        metadata.create_all(db)


if __name__ == "__main__":
    initialize(get_engine())

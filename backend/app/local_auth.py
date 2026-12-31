"""Local email/password accounts backed by scrypt hashes and opaque DB sessions."""
import hashlib
import hmac
import os
import re
import secrets
import time
from datetime import datetime, timezone
from functools import lru_cache
from threading import Lock
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field, field_validator
from sqlalchemy import Engine, delete, insert, select
from sqlalchemy.exc import IntegrityError

from .database import initialize, sessions, users
from .schemas import NonBlank, StrictModel

TOKEN_PREFIX = "scr_"
SESSION_TTL_SECONDS = 86400
_SCRYPT_N = 16384
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
# Static dummy hash used when an email is unknown so login timing stays uniform.
_DUMMY_SALT = b"scrambler-dummy!"
_DUMMY_DIGEST = hashlib.scrypt(
    b"not-a-real-password", salt=_DUMMY_SALT, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=_SCRYPT_DKLEN
).hex()


def local_auth_enabled() -> bool:
    # Both users and sessions require persistent storage, even with an explicit opt-in.
    return (
        bool(os.getenv("DATABASE_URL", "").strip())
        and not os.getenv("COGNITO_ISSUER", "").strip()
        and os.getenv("SCRAMBLER_LOCAL_AUTH", "").strip() != "0"
    )


def _normalize_email(value: str) -> str:
    email = value.strip().lower()
    if not email or len(email) > 254 or not _EMAIL_RE.fullmatch(email):
        raise ValueError("Invalid email address.")
    return email


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=_SCRYPT_DKLEN
    )
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    parts = stored.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = bytes.fromhex(parts[1])
    except ValueError:
        return False
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=_SCRYPT_DKLEN
    ).hex()
    return hmac.compare_digest(digest, parts[2])


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


_setup_lock = Lock()


@lru_cache(maxsize=1)
def _prepare_storage(engine: Engine) -> None:
    # Direct FastAPI deployments can skip Docker's schema setup. Only add missing
    # tables, and let the next request retry if the database was unavailable.
    with _setup_lock:
        initialize(engine)


def _require_storage(engine: Engine) -> None:
    if not local_auth_enabled():
        raise HTTPException(503, "Local sign-in is not enabled.")
    _prepare_storage(engine)


class SignupRequest(StrictModel):
    name: NonBlank = Field(max_length=80)
    email: str = Field(max_length=254)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _normalize_email(value)


class LoginRequest(StrictModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _normalize_email(value)


class AuthUser(StrictModel):
    subject: str
    email: str
    name: str


class AuthSession(StrictModel):
    access_token: str
    expires_in: int
    user: AuthUser


def _issue_session(db, user_id: str, now: int) -> tuple[str, int]:
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    db.execute(delete(sessions).where(sessions.c.expires_at <= now))
    db.execute(insert(sessions).values(
        token_hash=_hash_token(token),
        user_id=user_id,
        expires_at=now + SESSION_TTL_SECONDS,
        created_at=datetime.now(timezone.utc).isoformat(),
    ))
    return token, SESSION_TTL_SECONDS


def signup_user(engine: Engine, request: SignupRequest) -> AuthSession:
    _require_storage(engine)
    user_id = str(uuid4())
    clean_name = request.name.strip()
    pw_hash = hash_password(request.password)
    now = int(time.time())
    try:
        with engine.begin() as db:
            existing = db.scalar(select(users.c.id).where(users.c.email == request.email))
            if existing is not None:
                raise HTTPException(409, "An account with this email already exists.")
            db.execute(insert(users).values(
                id=user_id,
                email=request.email,
                name=clean_name,
                password_hash=pw_hash,
                created_at=datetime.now(timezone.utc).isoformat(),
            ))
            token, expires_in = _issue_session(db, user_id, now)
    except IntegrityError:
        raise HTTPException(409, "An account with this email already exists.") from None
    return AuthSession(
        access_token=token,
        expires_in=expires_in,
        user=AuthUser(subject=user_id, email=request.email, name=clean_name),
    )


def login_user(engine: Engine, request: LoginRequest) -> AuthSession:
    _require_storage(engine)
    now = int(time.time())
    with engine.begin() as db:
        row = db.execute(
            select(users.c.id, users.c.email, users.c.name, users.c.password_hash)
            .where(users.c.email == request.email)
        ).first()
        if row is None:
            verify_password(request.password, f"scrypt${_DUMMY_SALT.hex()}${_DUMMY_DIGEST}")
            raise HTTPException(401, "Invalid email or password.")
        if not verify_password(request.password, row.password_hash):
            raise HTTPException(401, "Invalid email or password.")
        token, expires_in = _issue_session(db, row.id, now)
    return AuthSession(
        access_token=token,
        expires_in=expires_in,
        user=AuthUser(subject=row.id, email=row.email, name=row.name),
    )


def logout_token(engine: Engine, token: str | None) -> None:
    if not token or not token.startswith(TOKEN_PREFIX) or not local_auth_enabled():
        return
    with engine.begin() as db:
        db.execute(delete(sessions).where(sessions.c.token_hash == _hash_token(token)))


def verify_local_token(engine: Engine, token: str) -> str | None:
    if not token.startswith(TOKEN_PREFIX):
        return None
    now = int(time.time())
    with engine.connect() as db:
        return db.scalar(
            select(sessions.c.user_id).where(
                sessions.c.token_hash == _hash_token(token),
                sessions.c.expires_at > now,
            )
        )


def get_local_user(engine: Engine, user_id: str) -> AuthUser | None:
    with engine.connect() as db:
        row = db.execute(
            select(users.c.id, users.c.email, users.c.name).where(users.c.id == user_id)
        ).first()
    if row is None:
        return None
    return AuthUser(subject=row.id, email=row.email, name=row.name)

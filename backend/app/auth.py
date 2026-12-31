"""Verify access tokens from Cognito or local database-backed sessions."""
import os
from functools import lru_cache
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import Engine

from .database import get_engine
from .local_auth import TOKEN_PREFIX, local_auth_enabled, verify_local_token

bearer = HTTPBearer(auto_error=False)


@lru_cache(maxsize=1)
def _keys(issuer: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(issuer + "/.well-known/jwks.json", timeout=5)


def auth_engine(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> Engine | None:
    if not credentials or not credentials.credentials.startswith(TOKEN_PREFIX) or not local_auth_enabled():
        return None
    provider = request.app.dependency_overrides.get(get_engine, get_engine)
    return provider()


def current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    engine: Annotated[Engine | None, Depends(auth_engine)] = None,
) -> str:
    unauthorized = HTTPException(401, "Sign in required.", headers={"WWW-Authenticate": "Bearer"})
    if not credentials:
        raise unauthorized
    token = credentials.credentials
    if engine is not None and token.startswith(TOKEN_PREFIX) and local_auth_enabled():
        subject = verify_local_token(engine, token)
        if not subject:
            raise unauthorized
        return subject
    issuer = os.getenv("COGNITO_ISSUER", "").rstrip("/")
    client = os.getenv("COGNITO_CLIENT_ID")
    if not issuer.startswith("https://") or not client:
        raise HTTPException(503, "Identity service is not configured.")
    try:
        key = _keys(issuer).get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token, key.key, algorithms=["RS256"], issuer=issuer,
            options={"require": ["sub", "exp", "iat", "iss", "client_id", "token_use"]},
        )
    except jwt.exceptions.PyJWKClientConnectionError:
        raise HTTPException(503, "Identity service unavailable.") from None
    except (jwt.PyJWTError, TypeError, ValueError, OverflowError):
        raise unauthorized from None
    if claims["client_id"] != client or claims["token_use"] != "access":
        raise unauthorized
    # The stable Cognito subject is the actor. Never trust display names sent by clients.
    subject = claims["sub"]
    if not isinstance(subject, str) or not subject.strip() or len(subject) > 128:
        raise unauthorized
    return subject

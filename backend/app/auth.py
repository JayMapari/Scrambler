"""Verify access tokens from the configured Cognito user pool."""
import os
from functools import lru_cache
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

bearer = HTTPBearer(auto_error=False)


@lru_cache(maxsize=1)
def _keys(issuer: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(issuer + "/.well-known/jwks.json", timeout=5)


def current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> str:
    unauthorized = HTTPException(401, "Sign in required.", headers={"WWW-Authenticate": "Bearer"})
    if not credentials:
        raise unauthorized
    issuer = os.getenv("COGNITO_ISSUER", "").rstrip("/")
    client = os.getenv("COGNITO_CLIENT_ID")
    if not issuer.startswith("https://") or not client:
        raise HTTPException(503, "Identity service is not configured.")
    token = credentials.credentials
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

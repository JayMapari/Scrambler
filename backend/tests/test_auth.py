import os
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient

from app.auth import _keys, current_user
from app.main import app
from tests.jwks import local_pool, public_jwk


class Authentication(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def setUp(self):
        self.claims = dict(iss="https://identity.invalid/pool", sub="owner",
                           token_use="access", client_id="web", iat=int(time.time()),
                           exp=int(time.time()) + 600)
        self.enterContext(patch.dict(os.environ, COGNITO_ISSUER=self.claims["iss"],
                                     COGNITO_CLIENT_ID="web"))
        self.keys = self.enterContext(patch("app.auth._keys")).return_value
        self.keys.get_signing_key_from_jwt.return_value = SimpleNamespace(key=self.key.public_key())

    def verify(self, claims):
        token = jwt.encode(claims, self.key, algorithm="RS256", headers={"kid": "fixture"})
        return current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))

    def test_identity_from_verified_subject_only(self):
        self.assertEqual(self.verify({**self.claims, "name": "other"}), "owner")

    def test_wrong_claims(self):
        for change in (dict(token_use="id"), dict(iss="https://another.invalid"),
                       dict(client_id="different"), dict(sub=" "), dict(exp=1)):
            with self.subTest(change=change), self.assertRaises(HTTPException) as error:
                self.verify({**self.claims, **change})
            self.assertEqual(error.exception.status_code, 401)

    def test_no_token_or_configuration(self):
        with self.assertRaises(HTTPException) as error:
            current_user(None)
        self.assertEqual(error.exception.status_code, 401)
        with patch.dict(os.environ, COGNITO_ISSUER=""), self.assertRaises(HTTPException) as error:
            self.verify(self.claims)
        self.assertEqual(error.exception.status_code, 503)
        self.keys.get_signing_key_from_jwt.assert_not_called()


class SigningKeyEndpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.alternate = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def setUp(self):
        self.pool = self.enterContext(local_pool(self.key))
        self.client = self.enterContext(TestClient(app))

    def me(self, key, kid="fixture", **changes):
        now = int(time.time())
        claims = dict(iss=self.pool.issuer, sub="member", token_use="access",
                      client_id="fixture", iat=now, exp=now + 600)
        token = jwt.encode({**claims, **changes}, key, algorithm="RS256", headers={"kid": kid})
        return self.client.get("/api/v1/me", headers={"Authorization": "Bearer " + token})

    def test_fetch_cache_and_rotation(self):
        for _ in range(2):
            self.assertEqual(self.me(self.key).json(), {"subject": "member"})
        self.assertEqual(self.pool.paths, ["/pool/.well-known/jwks.json"])
        self.pool.keys = [public_jwk(self.alternate, "rotated")]
        # Skip the provider refresh cooldown without waiting for a wall-clock timeout.
        _keys(self.pool.issuer).cooldown_duration = 0
        self.assertEqual(self.me(self.alternate, kid="rotated").status_code, 200)
        self.assertEqual(len(self.pool.paths), 2)
        self.assertEqual(self.me(self.key).status_code, 401)

    def test_reject_signature_unknown_key_and_wrong_claims(self):
        for response in (self.me(self.alternate), self.me(self.key, kid="unknown"),
                         self.me(self.key, token_use="id"), self.me(self.key, exp=1),
                         self.me(self.key, client_id="another-client")):
            self.assertEqual(response.status_code, 401)
            self.assertEqual(response.headers["WWW-Authenticate"], "Bearer")
            self.assertEqual(response.json(), {"detail": "Sign in required."})

    def test_service_unavailable_and_recovers(self):
        self.pool.status = 503
        response = self.me(self.key)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"detail": "Identity service unavailable."})
        self.pool.status = 200
        self.assertEqual(self.me(self.key).status_code, 200)

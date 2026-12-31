"""Unit tests for local email/password authentication and DB-backed opaque sessions."""
import hashlib
import json
import os
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, update
from sqlalchemy.pool import StaticPool

from app.database import get_engine, metadata, sessions, users
from app.gemini import get_provider
from app.local_auth import TOKEN_PREFIX, verify_password
from app.main import app


class FakeProvider:
    async def generate(self, source):
        return json.dumps({
            "items": [dict(text=source, source=source, status="Needs review", category="Functional")],
            "questions": [],
        })


class LocalAuthTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
        )
        self.addCleanup(self.engine.dispose)
        metadata.create_all(self.engine)
        self.enterContext(patch.dict(os.environ, {
            "COGNITO_ISSUER": "",
            "COGNITO_CLIENT_ID": "",
            "DATABASE_URL": "sqlite://",
            "SCRAMBLER_LOCAL_AUTH": "1",
            "SCRAMBLER_PREVIEW": "0",
        }))
        self.enterContext(patch.dict(app.dependency_overrides, {
            get_engine: lambda: self.engine,
            get_provider: FakeProvider,
        }))
        self.client = self.enterContext(TestClient(app))

    def signup(self, name="Alex Rivera", email="Alex@Example.com", password="correct horse battery"):
        return self.client.post("/api/v1/auth/signup", json={
            "name": name, "email": email, "password": password,
        })

    def test_signup_login_me_and_logout_lifecycle(self):
        config = self.client.get("/api/v1/auth/config")
        self.assertEqual(config.status_code, 200)
        self.assertEqual(config.json(), {"local": True, "cognito": False})

        created = self.signup()
        self.assertEqual(created.status_code, 201)
        data = created.json()
        token = data["access_token"]
        subject = data["user"]["subject"]
        self.assertTrue(token.startswith(TOKEN_PREFIX))
        self.assertEqual(data["user"]["email"], "alex@example.com")
        self.assertEqual(data["user"]["name"], "Alex Rivera")
        self.assertGreater(data["expires_in"], 0)
        self.assertEqual(created.headers.get("cache-control"), "no-store")

        # Database stores scrypt hash and SHA-256 token digest only.
        with self.engine.connect() as db:
            user_row = db.execute(select(users)).one()
            self.assertTrue(user_row.password_hash.startswith("scrypt$"))
            self.assertNotIn("correct horse battery", user_row.password_hash)
            self.assertTrue(verify_password("correct horse battery", user_row.password_hash))
            self.assertFalse(verify_password("wrong password", user_row.password_hash))
            self.assertFalse(verify_password("anything", "malformed"))
            session_row = db.execute(select(sessions)).one()
            self.assertNotEqual(session_row.token_hash, token)
            self.assertEqual(session_row.token_hash, hashlib.sha256(token.encode("ascii")).hexdigest())

        headers = {"Authorization": f"Bearer {token}"}
        self.assertEqual(self.client.get("/api/v1/me", headers=headers).json(), {"subject": subject})
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=headers).json(), data["user"])

        # Authenticated local session unlocks analysis and projects even with SCRAMBLER_PREVIEW=0.
        self.assertEqual(
            self.client.post("/api/v1/analysis", json={"source": "Users can search."}).status_code,
            401,
        )
        draft = self.client.post("/api/v1/analysis", headers=headers, json={"source": "Users can search."})
        self.assertEqual(draft.status_code, 200)
        project = self.client.post(
            "/api/v1/projects", headers=headers, json={"name": "Catalog", "source": "Users can search."}
        )
        self.assertEqual(project.status_code, 200)
        self.assertEqual(project.json()["history"][0]["actor"], subject)

        # Logout revokes immediately and is idempotent.
        self.assertEqual(self.client.post("/api/v1/auth/logout", headers=headers).status_code, 204)
        self.assertEqual(self.client.post("/api/v1/auth/logout", headers=headers).status_code, 204)
        self.assertEqual(self.client.get("/api/v1/me", headers=headers).status_code, 401)
        self.assertEqual(
            self.client.post("/api/v1/analysis", headers=headers, json={"source": "Users can search."}).status_code,
            401,
        )

        # Logging back in works case-insensitively on email.
        logged_in = self.client.post("/api/v1/auth/login", json={
            "email": "ALEX@example.com", "password": "correct horse battery",
        })
        self.assertEqual(logged_in.status_code, 200)
        new_token = logged_in.json()["access_token"]
        self.assertNotEqual(new_token, token)
        self.assertEqual(
            self.client.get("/api/v1/me", headers={"Authorization": f"Bearer {new_token}"}).json(),
            {"subject": subject},
        )

    def test_duplicate_email_and_validation_errors(self):
        self.assertEqual(self.signup().status_code, 201)
        dup = self.signup(email="alex@example.com")
        self.assertEqual(dup.status_code, 409)

        for payload in (
            {"name": " ", "email": "b@example.com", "password": "password123"},
            {"name": "Bob", "email": "not-an-email", "password": "password123"},
            {"name": "Bob", "email": "b@example.com", "password": "short"},
            {"name": "Bob", "email": "b@example.com", "password": "password123", "extra": "no"},
        ):
            with self.subTest(payload=payload):
                resp = self.client.post("/api/v1/auth/signup", json=payload)
                self.assertEqual(resp.status_code, 422)
                self.assertNotIn("password123", resp.text)

    def test_bad_credentials_and_expired_session(self):
        created = self.signup()
        token = created.json()["access_token"]

        for email, password in (
            ("missing@example.com", "correct horse battery"),
            ("alex@example.com", "wrong password"),
        ):
            resp = self.client.post("/api/v1/auth/login", json={"email": email, "password": password})
            self.assertEqual(resp.status_code, 401)
            self.assertEqual(resp.json(), {"detail": "Invalid email or password."})

        with self.engine.begin() as db:
            db.execute(update(sessions).values(expires_at=int(time.time()) - 10))
        self.assertEqual(
            self.client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"}).status_code,
            401,
        )
        # Expired sessions are pruned when issuing a new session.
        fresh = self.client.post("/api/v1/auth/login", json={
            "email": "alex@example.com", "password": "correct horse battery",
        })
        self.assertEqual(fresh.status_code, 200)
        with self.engine.connect() as db:
            self.assertEqual(len(db.execute(select(sessions)).all()), 1)

    def test_disabled_without_storage_with_cognito_or_flag_off(self):
        for env in (
            {"DATABASE_URL": "", "SCRAMBLER_LOCAL_AUTH": "1"},
            {"COGNITO_ISSUER": "https://identity.invalid/pool", "COGNITO_CLIENT_ID": "web", "SCRAMBLER_LOCAL_AUTH": "1"},
            {"COGNITO_ISSUER": "", "COGNITO_CLIENT_ID": "", "SCRAMBLER_LOCAL_AUTH": "0"},
        ):
            with self.subTest(env=env), patch.dict(os.environ, env):
                self.assertFalse(self.client.get("/api/v1/auth/config").json()["local"])
                self.assertEqual(self.signup(email="c@example.com").status_code, 503)
                self.assertEqual(
                    self.client.post("/api/v1/auth/login", json={
                        "email": "c@example.com", "password": "password123",
                    }).status_code,
                    503,
                )

    def test_readyz_passes_with_auth_tables(self):
        with patch("app.main.get_engine", return_value=self.engine):
            self.assertEqual(self.client.get("/readyz").status_code, 200)


if __name__ == "__main__":
    unittest.main()

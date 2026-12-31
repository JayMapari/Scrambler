"""Browser integration against FastAPI and SQLite, with no external network access."""
import base64
import hashlib
import json
import os
import sys
import time
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import jwt
from docx import Document
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from playwright.sync_api import expect, sync_playwright
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.database import get_engine, metadata
from app.main import app
from app.gemini import get_provider
from tests.jwks import local_pool

ORIGIN = "http://127.0.0.1:5186"
AUTH = "https://identity.invalid"
SOURCE = "Users can view the catalog."
ATTACHED_SOURCE = "[catalog.png]\n" + SOURCE
DEADLINE = "Is there a fixed deadline?"
SCREENSHOT = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")


class Provider:
    async def review_version(self, source):
        context = json.loads(source)
        assert context["newMessage"] == "Support French."
        assert context["answeredQuestions"][1]["answer"] == "Soon"
        return json.dumps({
            "additions": [{"source": "Support French.", "category": "Functional", "excluded": False}],
            "checks": [
                {"question": 0, "result": "Valid", "reason": "The deadline is fixed.", "prompt": ""},
                {"question": 1, "result": "Ambiguous", "reason": "Soon is not a calendar date.",
                 "prompt": "What is the exact launch date?"},
            ],
            "issues": [{"item": context["firstNewItem"], "type": "Missing",
                        "prompt": "Which screens must support French?"}],
        })

    async def extract(self, content, mime_type):
        assert content == SCREENSHOT and mime_type == "image/png"
        return json.dumps({"text": SOURCE})

    async def criterion(self, requirement):
        assert requirement == f"{SOURCE}\n{DEADLINE}\nYes\nWhen?\nMay 1"
        return json.dumps({"text": "A user can open the catalog by May 1."})

    async def generate(self, source):
        assert source in (SOURCE, ATTACHED_SOURCE)
        return json.dumps({
            "items": [
                dict(text=SOURCE, source=SOURCE, status="Needs review", category="Functional"),
                dict(text="Public catalog", source="", status="Assumed", category="Functional"),
            ],
            "questions": [dict(item=0, type="Missing", prompt=DEADLINE, followUp="When?")],
        })


class ServerUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        driver = cls.enterClassContext(sync_playwright())
        cls.browser = driver.chromium.launch(chromium_sandbox=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool,
                               connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        metadata.create_all(engine)
        self.enterContext(patch.dict(app.dependency_overrides, {
            get_engine: lambda: engine, get_provider: Provider,
        }))
        self.enterContext(patch.dict(os.environ, SCRAMBLER_BUCKET="test-bucket"))
        self.storage = self.enterContext(patch("app.documents.s3")).return_value
        self.storage.get_object.side_effect = lambda **kw: {
            "Body": BytesIO(self.storage.put_object.call_args.kwargs["Body"])
        }
        self.pool = self.enterContext(local_pool(self.key))
        self.client = self.enterContext(TestClient(app))
        self.subject = "owner"
        self.callback_mode = "success"
        self.exchanges = 0
        self.api_requests = []
        self.page = page = self.browser.new_page(service_workers="block")
        self.addCleanup(page.context.close)
        page.set_default_timeout(8000)
        self.errors = []
        page.on("pageerror", lambda error: self.errors.append(str(error)))

        def offline(route):
            req = route.request
            url = urlsplit(req.url)
            if req.url.startswith(AUTH + "/oauth2/authorize?"):
                query = parse_qs(url.query)
                self.assertEqual(query["code_challenge_method"], ["S256"])
                self.assertEqual(query["redirect_uri"], [ORIGIN + "/"])
                self.assertEqual(query["client_id"], ["fixture"])
                self.challenge = query["code_challenge"][0]
                callback = ORIGIN + "/?code=fixture&state=" + query["state"][0]
                if self.callback_mode == "wrong-state":
                    callback += "mismatch"
                if self.callback_mode == "duplicate-state":
                    callback += "&state=second"
                if self.callback_mode == "duplicate-code":
                    callback += "&code=second"
                if self.callback_mode == "denied":
                    callback = ORIGIN + "/?error=access_denied&state=" + query["state"][0]
                return route.fulfill(status=302, headers={"Location": callback})
            if req.url == AUTH + "/oauth2/token":
                self.exchanges += 1
                form = parse_qs(req.post_data)
                self.assertEqual(form["redirect_uri"], [ORIGIN + "/"])
                self.assertEqual(form["grant_type"], ["authorization_code"])
                digest = hashlib.sha256(form["code_verifier"][0].encode()).digest()
                self.assertEqual(base64.urlsafe_b64encode(digest).decode().rstrip("="), self.challenge)
                return route.fulfill(json={"access_token": self.token(self.subject), "expires_in": 600},
                                     headers={"Access-Control-Allow-Origin": ORIGIN})
            if req.url.startswith(AUTH + "/logout?"):
                self.assertEqual(parse_qs(url.query), {"client_id": ["fixture"], "logout_uri": [ORIGIN + "/"]})
                return route.fulfill(status=302, headers={"Location": ORIGIN + "/"})
            if not req.url.startswith(ORIGIN + "/"):
                return route.abort()
            if url.path.startswith("/api/"):
                self.api_requests.append(url.path)
                if url.path == "/api/v1/projects" and req.method == "POST":
                    self.assertEqual(req.post_data_json, {"name": "Demo", "source": ATTACHED_SOURCE})
                response = self.client.request(req.method, url.path, content=req.post_data_buffer,
                                               headers={"Authorization": req.headers["authorization"],
                                                        "Content-Type": req.headers.get("content-type", "application/json")})
                self.assertEqual(response.headers.get("x-content-type-options"), "nosniff")
                return route.fulfill(status=response.status_code, body=response.content,
                                     headers={"Content-Type": response.headers["content-type"],
                                              "X-Content-Type-Options": response.headers["x-content-type-options"]})
            return route.continue_()

        page.route("**/*", offline)
        page.goto(ORIGIN + "/#account")

    def token(self, subject):
        now = int(time.time())
        return jwt.encode(dict(iss=self.pool.issuer, sub=subject, client_id="fixture",
                               token_use="access", iat=now, exp=now + 600),
                          self.key, algorithm="RS256", headers={"kid": "fixture"})

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def test_account_lifecycle(self):
        page = self.page

        def click(name):
            page.get_by_role("button", name=name, exact=True).click()

        click("Sign in with Cognito")
        page.get_by_role("link", name="New server project").click()
        page.get_by_label("Project name", exact=True).fill("Demo")
        click("Send project name")
        page.get_by_label("Your name", exact=True).fill("Sample reviewer")
        click("Send your name")
        page.get_by_label("Attach images or PDFs").set_input_files(
            {"name": "catalog.png", "mimeType": "image/png", "buffer": SCREENSHOT})
        click("Analyze and save")
        expect(page.get_by_text("AI inference", exact=False)).to_be_visible()
        self.assertEqual(self.api_requests.count("/api/v1/analysis/extract"), 1)
        expect(page.get_by_text("Project access · owner")).to_have_count(0)
        expect(page.get_by_label("Member account ID")).to_have_count(0)
        click("Questions")
        click("Yes")
        page.get_by_role("textbox", name="When?", exact=True).fill("May 1")
        click("Save answer")
        expect(page.get_by_text("No open questions.", exact=False)).to_be_visible()
        click("Scope")
        click("Confirm")
        click("Acceptance")
        expect(page.get_by_role("textbox")).to_have_value("A user can open the catalog by May 1.")
        click("Approve")
        expect(page.get_by_text("Approved", exact=True)).to_be_visible()
        page.get_by_role("main").get_by_role("link", name="My projects").click()
        page.get_by_role("link", name="Demo Version 1").click()
        click("Brief")
        expect(page.get_by_text("Approved acceptance criteria", exact=True)).to_be_visible()
        expect(page.get_by_text("Unconfirmed assumptions", exact=True)).to_be_visible()
        click("All edits · 5")
        page.get_by_label("Brief version").select_option("0")
        expect(page.get_by_text("Approved acceptance criteria", exact=True)).to_have_count(0)
        with page.expect_download() as download:
            click("Archive and download DOCX")
        paragraphs = [p.text for p in Document(download.value.path()).paragraphs]
        self.assertIn("Demo — Project brief v1", paragraphs)
        self.assertNotIn("Approved acceptance criteria", paragraphs)
        self.storage.put_object.assert_called_once()
        self.assertEqual(self.pool.paths, ["/pool/.well-known/jwks.json"])
        self.assertEqual(page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('scrambler.projects.'))"), [])

    def review_next_version(self, server):
        page = self.page
        def click(name):
            page.get_by_role("button", name=name, exact=True).click()

        click("Sign in with Cognito")
        expect(page.get_by_role("heading", name="My projects")).to_be_visible()
        if server:
            owner = {"Authorization": "Bearer " + self.token("owner")}
            created = self.client.post("/api/v1/projects", headers=owner, json={"name": "Demo", "source": SOURCE})
            page.goto(ORIGIN + "/#account/" + created.json()["id"])
        else:
            page.get_by_role("link", name="New browser project").click()
            for label, text in (("Project name", "Browser"), ("Your name", "Sam"), ("Project description", SOURCE)):
                field = page.get_by_label(label, exact=True)
                field.fill(text)
                field.press("Enter")
        click("Questions")
        click("Yes")
        page.get_by_role("textbox", name="When?", exact=True).fill("Soon")
        click("Save answer")
        click("Brief")
        expect(page.get_by_label("New client requirements")).to_have_count(0)
        if not server:
            page.set_viewport_size({"width": 375, "height": 812})
        click("Create new version")
        expect(page.get_by_role("heading", name="Create version 2")).to_be_visible()
        self.assertTrue(page.url.endswith("/new-version"))
        expect(page.locator(".brief")).to_have_count(0)
        expect(page.get_by_role("button", name="Recheck answers")).to_be_enabled()
        update = page.get_by_label("New client requirements")
        update.fill("Support French.")
        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        endpoint = "**/api/v1/projects/*/actions" if server else "**/api/v1/analysis/revision"
        page.route(endpoint, lambda route: route.fulfill(status=502), times=1)
        click("Analyze new version")
        expect(page.get_by_role("alert")).to_be_visible()
        expect(update).to_have_value("Support French.")
        click("Analyze new version")
        expect(page.get_by_text("Version 2 created")).to_be_visible()
        expect(page.get_by_role("button", name="Scope", exact=True)).to_have_attribute("aria-pressed", "true")
        expect(page.get_by_role("article", name="Support French.")).to_be_visible()
        for tab in ("Risks", "History", "Acceptance"):
            click(tab)
            expect(page.get_by_role("button", name=tab, exact=True)).to_have_attribute("aria-pressed", "true")
        page.get_by_role("link", name="Compare versions").click()
        expect(page.get_by_role("heading", name="Compare versions")).to_be_visible()
        self.assertTrue(page.url.endswith("/compare"))
        click("All edits · 4")
        earlier, later = page.get_by_label("Earlier version"), page.get_by_label("Later version")
        expect(earlier).to_have_value("0")
        expect(later).to_have_value("3")
        expect(page.locator(".version-diff")).to_contain_text("Soon is not a calendar date.")
        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        earlier.select_option("1")
        later.select_option("2")
        expect(page.locator(".version-diff")).not_to_contain_text("Support French.")
        page.get_by_role("link", name="Back to project").click()
        click("Brief")
        report = page.locator(".brief")
        expect(report).to_contain_text("Soon is not a calendar date.")
        expect(report).to_contain_text("Which screens must support French?")
        expect(report).to_contain_text("1 requirement added · 2 answers checked")
        click("All edits · 4")
        page.get_by_label("Brief version").select_option("2")
        expect(report).not_to_contain_text("Support French.")
        expect(report).not_to_contain_text("Soon is not a calendar date.")
        page.get_by_label("Brief version").select_option("3")
        click("Scope")
        click("Review questions and answers")
        expect(page.get_by_role("article", name="What is the exact launch date?")).to_be_focused()
        expect(page.get_by_role("textbox", name="What is the exact launch date?")).to_be_enabled()
        expect(page.locator("#question-1").get_by_role("button", name="Accept answer")).to_have_count(0)
        click("Scope")
        expect(page.get_by_role("article", name="Support French.")).to_be_visible()
        click("Undo last change")
        expect(page.get_by_role("article", name="Support French.")).to_have_count(0)

    def test_browser_version_review(self):
        self.review_next_version(False)

    def test_server_version_review(self):
        self.review_next_version(True)

    def test_owner_undo_survives_reopening_and_preserves_prior_brief(self):
        page = self.page
        owner = {"Authorization": "Bearer " + self.token("owner")}
        project = self.client.post("/api/v1/projects", headers=owner, json={"name": "Demo", "source": SOURCE})
        path = "/api/v1/projects/" + project.json()["id"]
        page.get_by_role("button", name="Sign in with Cognito").click()
        page.get_by_role("link", name="Demo Version 1").click()
        undo = page.get_by_role("button", name="Undo last change")
        expect(undo).to_be_disabled()
        page.get_by_role("button", name="Questions", exact=True).click()
        page.get_by_role("button", name="Yes", exact=True).click()
        expect(page.get_by_role("textbox", name="When?")).to_be_visible()
        undo.click()
        expect(page.get_by_text("Version 1 · 2 edits", exact=False)).to_be_visible()
        expect(undo).to_be_disabled()
        expect(page.get_by_role("textbox", name="When?")).to_have_count(0)
        page.get_by_role("main").get_by_role("link", name="My projects").click()
        page.get_by_role("link", name="Demo Version 1").click()
        expect(undo).to_be_disabled()
        page.get_by_role("button", name="History", exact=True).click()
        page.get_by_text("Show 2 edits in Version 1", exact=True).click()
        page.locator(".history-subentry").filter(has_text="Edit 1").get_by_role("button", name="View brief").click()
        expect(page.get_by_text("1. When?", exact=True)).to_be_visible()
        history = self.client.get(path, headers=owner).json()["history"]
        self.assertEqual(len(history), 3)
        self.assertEqual(history[2]["questions"], history[0]["questions"])
        self.assertEqual(history[2]["actor"], "owner")

    def test_rejected_callback_clears_state_without_exchange(self):
        page = self.page
        for mode in ("wrong-state", "denied", "duplicate-state", "duplicate-code"):
            with self.subTest(mode=mode):
                self.callback_mode = mode
                page.get_by_role("button", name="Sign in with Cognito").click()
                expect(page.get_by_role("alert")).to_have_text("Could not complete sign-in. Please try again.")
                self.assertEqual(page.url, ORIGIN + "/#account")
                self.assertIsNone(page.evaluate("sessionStorage.getItem('scrambler.login')"))
                self.assertEqual(self.exchanges, 0)
                self.assertEqual(self.api_requests, [])

        page.evaluate("""sessionStorage.setItem('scrambler.login', JSON.stringify({
            state: 'old', verifier: 'expired', start: Date.now() - 610000
        }))""")
        page.goto(ORIGIN + "/?state=old&code=fixture")
        expect(page.get_by_role("alert")).to_contain_text("Could not complete sign-in")
        self.assertIsNone(page.evaluate("sessionStorage.getItem('scrambler.login')"))
        self.assertEqual(self.exchanges, 0)

    def test_expiration_and_logout(self):
        page = self.page
        page.clock.install()
        login = page.get_by_role("button", name="Sign in with Cognito")
        login.click()
        expect(page).to_have_url(ORIGIN + "/#projects")
        page.get_by_role("link", name="Account", exact=True).click()
        expect(page.get_by_role("heading", name="Your account")).to_be_visible()
        expect(page.get_by_text("Your account ID")).to_have_count(0)
        self.assertIsNone(page.evaluate("sessionStorage.getItem('scrambler.login')"))
        page.clock.fast_forward(601_000)
        expect(login).to_be_visible()
        expect(page.get_by_role("heading", name="Your account")).to_have_count(0)
        login.click()
        page.get_by_role("link", name="Account", exact=True).click()
        page.get_by_role("button", name="Sign out").click()
        expect(page).to_have_url(ORIGIN + "/")
        page.goto(ORIGIN + "/#account")
        expect(login).to_be_visible()

    def test_shared_project_visibility_and_revocation(self):
        page = self.page
        owner = {"Authorization": "Bearer " + self.token("owner")}
        project = self.client.post("/api/v1/projects", headers=owner, json={"name": "Demo", "source": SOURCE})
        self.assertEqual(project.status_code, 200)
        project_id = project.json()["id"]

        def grant(role):
            result = self.client.post(f"/api/v1/projects/{project_id}/access", headers=owner,
                                      json={"subject": "member", "role": role})
            self.assertEqual(result.status_code, 200)

        self.subject = "member"
        page.get_by_role("button", name="Sign in with Cognito").click()
        expect(page.get_by_text("No saved projects yet")).to_be_visible()
        page.goto(ORIGIN + "/#account/" + project_id)
        expect(page.get_by_role("alert")).to_contain_text("unavailable to this account")
        expect(page.get_by_text(SOURCE)).to_have_count(0)
        grant("viewer")
        page.get_by_role("main").get_by_role("link", name="My projects").click()
        page.get_by_role("link", name="Demo Version 1").click()
        expect(page.get_by_text("Project access · viewer")).to_have_count(0)
        page.get_by_role("button", name="Brief", exact=True).click()
        expect(page.get_by_role("button", name="Create new version")).to_have_count(0)
        expect(page.get_by_role("button", name="Undo last change")).to_have_count(0)
        expect(page.get_by_label("Member account ID")).to_have_count(0)
        page.get_by_role("button", name="Brief", exact=True).click()
        page.get_by_role("button", name="Download archived DOCX").click()
        expect(page.get_by_role("alert")).to_contain_text("No archived brief")
        expect(page.get_by_role("heading", name="Demo", exact=True)).to_be_visible()
        page.get_by_role("button", name="Questions", exact=True).click()
        expect(page.get_by_text(DEADLINE, exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Yes", exact=True)).to_have_count(0)
        grant("client")
        page.get_by_role("main").get_by_role("link", name="My projects").click()
        page.get_by_role("link", name="Demo Version 1").click()
        expect(page.get_by_role("heading", name="Demo", exact=True)).to_be_visible()
        page.get_by_role("button", name="Questions", exact=True).click()
        page.get_by_role("button", name="Yes", exact=True).click()
        answer = page.get_by_role("textbox", name="When?", exact=True)
        answer.fill("May 1")
        grant(None)
        page.get_by_role("button", name="Save answer").click()
        expect(page.get_by_role("alert")).to_contain_text("unavailable to this account")
        expect(page.get_by_role("heading", name="Demo", exact=True)).to_have_count(0)
        saved = self.client.get("/api/v1/projects/" + project_id, headers=owner).json()
        self.assertEqual(len(saved["history"]), 2)
        self.assertEqual(saved["history"][-1]["actor"], "member")


if __name__ == "__main__":
    unittest.main()

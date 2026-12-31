"""Exercise the local account forms against FastAPI with a disposable database."""
import os
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlsplit

from fastapi.testclient import TestClient
from playwright.sync_api import expect, sync_playwright
from sqlalchemy import delete, select

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.database import get_engine, sessions, users
from app.main import app
from app.projects import ProjectRequest, create_project
from app.schemas import Review

ORIGIN = "http://127.0.0.1:5185/"


class LocalAuthUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        driver = cls.enterClassContext(sync_playwright())
        cls.browser = driver.chromium.launch(chromium_sandbox=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, COGNITO_ISSUER="", COGNITO_CLIENT_ID="",
                                     SCRAMBLER_LOCAL_AUTH="", SCRAMBLER_PREVIEW="0",
                                     DATABASE_URL="sqlite:///" + Path(folder, "test.db").as_posix()))
        self.engine = get_engine()
        self.addCleanup(get_engine.cache_clear)
        self.addCleanup(self.engine.dispose)
        client = self.enterContext(TestClient(app))
        self.page = self.browser.new_page(service_workers="block")
        self.addCleanup(self.page.context.close)
        self.page.set_default_timeout(8000)

        def offline(route):
            req = route.request
            if not req.url.startswith(ORIGIN):
                return route.abort()
            path = urlsplit(req.url).path
            if not path.startswith("/api/"):
                return route.continue_()
            headers = {k: v for k, v in req.headers.items() if k in ("authorization", "content-type")}
            result = client.request(req.method, path, content=req.post_data_buffer, headers=headers)
            route.fulfill(status=result.status_code, body=result.content, headers=dict(result.headers))

        self.page.context.route("**/*", offline)

    def create_catalog(self):
        with self.engine.connect() as db:
            subject = db.scalar(select(users.c.id))
        source = "Guests can browse."
        create_project(self.engine, subject, ProjectRequest(name="Catalog", source=source), Review(
            items=[dict(text=source, source=source, status="Needs review", category="Functional")],
            questions=[]))

    def test_signup_reload_and_sign_in(self):
        page = self.page
        page.set_viewport_size({"width": 375, "height": 812})
        page.goto(ORIGIN + "#signup")
        page.get_by_label("Full name").fill("Sam Lee")
        page.get_by_label("Email address").fill("Sam@Example.com")
        password = page.get_by_label("Password", exact=True)
        password.fill("test password")
        confirm = page.get_by_label("Confirm password")
        confirm.fill("different")
        submit = page.get_by_role("button", name="Create account")
        submit.click()
        expect(page.get_by_role("alert")).to_have_text("Passwords do not match.")
        confirm.fill("test password")
        expect(page.get_by_role("alert")).to_have_count(0)
        expect(page.locator(".auth-match")).to_be_visible()
        submit.click()
        expect(page).to_have_url(ORIGIN + "#projects")
        expect(page.get_by_text("No saved projects yet")).to_be_visible()
        self.create_catalog()
        project = page.get_by_role("link", name="Catalog Version 1")
        page.reload()
        expect(project).to_be_visible()
        page.goto(ORIGIN + "#login")
        expect(page).to_have_url(ORIGIN + "#projects")
        expect(project).to_be_visible()
        page.get_by_role("link", name="Account", exact=True).click()
        page.get_by_role("button", name="Sign out").click()
        expect(page).to_have_url(ORIGIN + "#login")
        page.reload()
        page.get_by_label("Email address").fill("sam@example.com")
        password.fill("incorrect")
        password.press("Enter")
        expect(page.get_by_role("alert")).to_have_text("Invalid email or password.")
        page.get_by_role("button", name="Show password").click()
        page.get_by_role("tab", name="Sign in").press("ArrowRight")
        expect(page.get_by_role("tab", name="Sign up")).to_be_focused()
        expect(password).to_have_value("")
        expect(password).to_have_attribute("type", "password")
        page.get_by_role("tab", name="Sign in").click()
        password.fill("test password")
        password.press("Enter")
        expect(page).to_have_url(ORIGIN + "#projects")
        expect(page.get_by_role("heading", name="My projects")).to_be_visible()
        expect(project).to_be_visible()
        self.save_browser_project("Browser draft", "Users can search.")
        page.get_by_role("link", name="Account", exact=True).click()
        expect(page.get_by_text("sam@example.com", exact=True)).to_be_visible()
        expect(project).to_have_count(0)
        page.get_by_role("banner").get_by_role("link", name="My projects").click()
        expect(project).to_be_visible()
        expect(page.get_by_role("link", name="Browser draft")).to_be_visible()
        expect(page.get_by_text("No saved projects yet")).to_have_count(0)
        project.click()
        expect(page.get_by_role("heading", name="Catalog", exact=True)).to_be_visible()
        page.get_by_role("main").get_by_role("link", name="My projects").click()
        expect(project).to_be_visible()
        self.sign_out()
        self.signup("other@example.com")
        expect(project).to_have_count(0)
        expect(page.get_by_role("link", name="Browser draft")).to_have_count(0)

    def test_server_list_retry_preserves_browser_projects(self):
        page = self.page
        self.signup("retry@example.com")
        self.create_catalog()
        self.save_browser_project("Local copy", "Visitors can browse.")
        page.route("**/api/v1/projects", lambda route: route.fulfill(status=503), times=1)
        page.get_by_role("banner").get_by_role("link", name="My projects").click()
        expect(page.get_by_role("alert")).to_contain_text("temporarily unavailable")
        local = page.get_by_role("link", name="Local copy")
        expect(local).to_be_visible()
        expect(page.get_by_text("No saved projects yet")).to_have_count(0)
        page.get_by_role("button", name="Retry").click()
        expect(page.get_by_role("alert")).to_have_count(0)
        expect(page.get_by_role("link", name="Catalog Version 1")).to_be_visible()
        expect(local).to_be_visible()
        expect(page.get_by_text("No saved projects yet")).to_have_count(0)
        page.get_by_role("button", name="Delete Catalog", exact=True).click()
        page.get_by_role("button", name="Confirm delete Catalog", exact=True).click()
        expect(page.get_by_role("link", name="Catalog Version 1")).to_have_count(0)
        expect(local).to_be_visible()
        expect(page.get_by_text("No saved projects yet")).to_have_count(0)

    def test_unavailable_then_retry(self):
        page = self.page
        page.route("**/api/v1/auth/config", lambda route: route.abort(), times=1)
        page.goto(ORIGIN + "#login")
        expect(page.get_by_role("status")).to_contain_text("Could not reach")
        expect(page.get_by_label("Email address")).to_have_count(0)
        page.get_by_role("button", name="Retry").click()
        expect(page.get_by_label("Email address")).to_be_enabled()

    def signup(self, email):
        page = self.page
        page.goto(ORIGIN + "#signup")
        page.get_by_label("Full name").fill("Same Name")
        page.get_by_label("Email address").fill(email)
        page.get_by_label("Password", exact=True).fill("test password")
        page.get_by_label("Confirm password").fill("test password")
        page.get_by_role("button", name="Create account").click()
        expect(page.get_by_text("No saved projects yet")).to_be_visible()

    def save_browser_project(self, name, source):
        page = self.page
        page.route("**/api/v1/analysis", lambda route: route.fulfill(json={
            "items": [dict(text=source, source=source, status="Needs review", category="Functional")],
            "questions": [],
        }), times=1)
        page.goto(ORIGIN + "#new")
        for label, value in (("Project name", name), ("Your name", "Reviewer"), ("Project description", source)):
            field = page.get_by_label(label, exact=True)
            field.fill(value)
            field.press("Enter")
        expect(page.get_by_role("heading", name=name, exact=True)).to_be_visible()
        return page.url

    def sign_out(self):
        page = self.page
        page.get_by_role("link", name="Account", exact=True).click()
        page.get_by_role("button", name="Sign out").click()
        expect(page.get_by_label("Email address")).to_be_visible()

    def test_browser_projects_and_drafts_are_isolated_on_logout_and_account_change(self):
        page = self.page
        self.signup("first@example.com")
        private = self.save_browser_project("First private project", "Only the first account sees this.")
        page.goto(ORIGIN + "#new")
        page.get_by_label("Project name", exact=True).fill("Unsubmitted private draft")
        self.sign_out()
        page.goto(ORIGIN + "#projects")
        expect(page.get_by_label("Email address")).to_be_visible()
        expect(page.get_by_role("link", name="First private project")).to_have_count(0)
        page.goto(private)
        expect(page.get_by_label("Email address")).to_be_visible()
        expect(page.get_by_text("Only the first account sees this.")).to_have_count(0)
        page.goto(ORIGIN + "#new")
        expect(page.get_by_label("Project name", exact=True)).to_have_value("")

        self.signup("second@example.com")
        page.goto(ORIGIN + "#projects")
        expect(page.get_by_text("No saved projects yet")).to_be_visible()
        page.goto(private)
        expect(page.get_by_role("heading", name="First private project")).to_have_count(0)
        self.save_browser_project("Second private project", "Second account only.")
        self.sign_out()
        page.get_by_label("Email address").fill("first@example.com")
        page.get_by_label("Password", exact=True).fill("test password")
        page.get_by_role("button", name="Sign in", exact=True).click()
        expect(page).to_have_url(ORIGIN + "#projects")
        expect(page.get_by_role("link", name="First private project")).to_be_visible()
        page.reload()
        expect(page.get_by_role("link", name="First private project")).to_be_visible()
        expect(page.get_by_role("link", name="Second private project")).to_have_count(0)
        page.goto(private)
        expect(page.get_by_role("heading", name="First private project")).to_be_visible()

    def test_unowned_legacy_projects_remain_untouched_and_hidden(self):
        page = self.page
        page.goto(ORIGIN + "#login")
        legacy = '[{"id":"legacy","name":"Unowned","source":"private","history":[{"time":"2026-01-01"}]}]'
        page.evaluate("data => localStorage.setItem('scrambler.projects.v1', data)", legacy)
        page.goto(ORIGIN + "#projects")
        page.reload()
        expect(page.get_by_role("link", name="Unowned")).to_have_count(0)
        self.signup("new@example.com")
        page.goto(ORIGIN + "#projects")
        expect(page.get_by_text("No saved projects yet")).to_be_visible()
        self.assertEqual(page.evaluate("localStorage.getItem('scrambler.projects.v1')"), legacy)

    def test_logout_clears_an_open_project_in_another_tab(self):
        page = self.page
        self.signup("tabs@example.com")
        private = self.save_browser_project("Tabs project", "Members can view reports.")
        with page.expect_popup() as popup:
            page.evaluate("void window.open(location.href, '_blank')")
        second = popup.value
        expect(second.get_by_role("heading", name="Tabs project")).to_be_visible()
        self.sign_out()
        expect(second.get_by_label("Email address")).to_be_visible()
        expect(second.get_by_text("Tabs project", exact=True)).to_have_count(0)
        self.assertIsNone(second.evaluate("sessionStorage.getItem('scrambler.local_session')"))
        second.goto(private)
        second.reload()
        expect(second.get_by_label("Email address")).to_be_visible()

    def test_cached_profile_cannot_select_another_library_or_reopen_a_revoked_session(self):
        page = self.page
        self.signup("restored@example.com")
        self.save_browser_project("Restored project", "Users can search.")
        page.evaluate("""() => {
            const key = 'scrambler.local_session'
            const saved = JSON.parse(sessionStorage.getItem(key))
            saved.user = {subject:'wrong', name:'Other', email:'other@example.com'}
            sessionStorage.setItem(key, JSON.stringify(saved))
        }""")
        page.reload()
        expect(page.get_by_role("heading", name="Restored project")).to_be_visible()
        with self.engine.begin() as db:
            db.execute(delete(sessions))
        page.reload()
        expect(page.get_by_label("Email address")).to_be_visible()
        expect(page.get_by_text("Restored project", exact=True)).to_have_count(0)

    def test_session_expiry_closes_the_active_project(self):
        page = self.page
        page.clock.install()
        self.signup("expire@example.com")
        self.save_browser_project("Expired project", "Users can search.")
        page.clock.fast_forward(86_401_000)
        expect(page.get_by_label("Email address")).to_be_visible()
        expect(page.get_by_text("Expired project", exact=True)).to_have_count(0)

    def test_version_links_are_account_specific_even_for_identical_names(self):
        page = self.page
        self.signup("versions@example.com")
        self.save_browser_project("Confidential", "Users can browse.")
        self.save_browser_project("Confidential", "Users can search.")
        page.get_by_role("link", name="All 2 versions").click()
        expect(page.get_by_role("link", name="Version 2")).to_be_visible()
        group_url = page.url
        self.assertNotIn("confidential", group_url.lower())
        self.sign_out()
        self.signup("another@example.com")
        self.save_browser_project("Confidential", "Users can order.")
        page.goto(group_url)
        expect(page.get_by_text("No saved versions left")).to_be_visible()
        expect(page.get_by_role("link", name="Version 2")).to_have_count(0)


if __name__ == "__main__":
    unittest.main()

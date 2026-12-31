"""Offline Chromium acceptance checks. See docs/acceptance.md for prerequisites."""

import base64
import os
import re
import sys
import unicodedata
import unittest
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".tools"))
from pypdf import PdfReader


ORIGIN = os.getenv("SCRAMBLER_TEST_ORIGIN", "http://127.0.0.1:5184")
GUEST = "Guests can browse products without signing in."
DRAFT = "A guest can open a product page without signing in."
REVISION = "A guest can view one product in a private window."


def item(text, status="Needs review", category="Functional"):
    return dict(text=text, source="" if status == "Unmentioned" else text,
                status=status, category=category)


def tickets():
    return {
        "items": [item("Users can print tickets.")],
        "questions": [dict(item=0, type="Missing", prompt="Is there a fixed launch deadline?",
                           followUp="What date is required?")],
    }


def docx_text(path):
    with ZipFile(path) as archive:
        root = ElementTree.fromstring(archive.read("word/document.xml"))
    return "\n".join("".join(p.itertext()) for p in root.findall(".//{*}p"))


def tiny_png():
    return base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )


def tiny_image(page, mime):
    data = page.evaluate("""mime => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 2
        return canvas.toDataURL(mime)
    }""", mime)
    return base64.b64decode(data.split(",")[1])


def tiny_pdf():
    objects = [
        b"1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n",
        b"2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n",
        b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        out.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer<</Size {len(offsets)}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


class Acceptance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        driver = sync_playwright().start()
        cls.addClassCleanup(driver.stop)
        cls.browser = driver.chromium.launch(chromium_sandbox=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.page = self.browser.new_page(service_workers="block")
        self.addCleanup(self.page.context.close)
        self.page.set_default_timeout(15000)
        self.requests = []
        self.analysis_response = None
        self.criterion_response = {"text": DRAFT}
        self.criterion_requests = []
        self.extract_requests = []
        self.extract_handler = None

        def offline(route):
            url = urlsplit(route.request.url)
            if url.path == "/api/v1/auth/config":
                route.fulfill(json={"local": False, "cognito": False})
            elif url.path == "/api/v1/analysis/extract":
                self.extract_requests.append(route.request)
                if self.extract_handler is not None:
                    self.extract_handler(route)
                else:
                    route.fulfill(json={"text": ""})
            elif url.path == "/api/v1/analysis":
                self.requests.append(route.request)
                if self.analysis_response is None:
                    route.abort()
                else:
                    route.fulfill(json=self.analysis_response)
            elif url.path == "/api/v1/criterion":
                self.criterion_requests.append(route.request.post_data_json)
                route.fulfill(json=self.criterion_response)
            elif url.netloc == urlsplit(ORIGIN).netloc and route.request.method == "GET":
                route.continue_()
            else:
                route.abort()

        self.page.route("**/*", offline)
        self.page.goto(ORIGIN + "/#new", timeout=30000)

    def test_optional_preview_accounts_preserve_guest_chat(self):
        page = self.page
        page.route("**/api/v1/auth/config", lambda route: route.fulfill(
            json={"local": True, "cognito": False}))
        page.reload()
        page.get_by_role("link", name="Sign in", exact=True).click()
        expect(page).to_have_url(ORIGIN + "/#login")
        page.get_by_role("tab", name="Sign up").click()
        expect(page).to_have_url(ORIGIN + "/#signup")
        page.reload()
        expect(page.get_by_label("Full name")).to_be_visible()
        page.get_by_role("link", name="Scrambler").click()
        expect(page.get_by_label("Project name", exact=True)).to_be_enabled()
        expect(page.get_by_text("Sign in to use Gemini")).to_have_count(0)

    def test_preview_keeps_guest_and_account_projects_separate(self):
        page = self.page
        page.route("**/api/v1/auth/config", lambda route: route.fulfill(
            json={"local": True, "cognito": False}))
        page.route("**/api/v1/auth/login", lambda route: route.fulfill(json={
            "access_token": "scr_fixture", "expires_in": 3600,
            "user": {"subject": "member", "email": "member@example.com", "name": "Sam"},
        }))
        page.route("**/api/v1/auth/logout", lambda route: route.fulfill(status=204))
        page.route("**/api/v1/projects", lambda route: route.fulfill(json=[]))
        page.reload()
        self.start(GUEST, "Guest project", items=[item(GUEST)])
        page.get_by_role("link", name="Sign in", exact=True).click()
        page.get_by_label("Email address").fill("member@example.com")
        page.get_by_label("Password", exact=True).fill("test password")
        self.click("Sign in")
        expect(page).to_have_url(ORIGIN + "/#projects")
        expect(page.get_by_text("No saved projects yet")).to_be_visible()
        page.goto(ORIGIN + "/#new")
        self.start(REVISION, "Member project", items=[item(REVISION)])
        private = page.url
        page.goto(ORIGIN + "/#account")
        self.click("Sign out")
        expect(page.get_by_label("Email address")).to_be_visible()
        for url in (ORIGIN + "/#projects", private):
            page.goto(url)
            page.reload()
            expect(page.get_by_role("link", name="Guest project")).to_be_visible()
            expect(page.get_by_text("Member project", exact=True)).to_have_count(0)
            expect(page.get_by_text(REVISION, exact=True)).to_have_count(0)

    def click(self, name, within=None):
        (within or self.page).get_by_role("button", name=name, exact=True).click()

    def requirements_step(self, name="Sample shop"):
        for label, answer in (("Project name", name), ("Your name", "Sample reviewer")):
            field = self.page.get_by_label(label, exact=True)
            field.fill(answer)
            field.press("Enter")
        expect(self.page.get_by_label("Project description", exact=True)).to_be_visible()

    def intake(self, source, name="Sample shop"):
        self.requirements_step(name)
        self.page.get_by_label("Project description", exact=True).fill(source)

    def start(self, source, name="Sample shop", *, items=None, questions=None):
        if items is not None:
            self.analysis_response = {"items": items, "questions": questions or []}
        elif source == "Users can print tickets." and self.analysis_response is None:
            self.analysis_response = tickets()
        self.intake(source, name)
        self.click("Analyze project")
        expect(self.page.get_by_role("heading", name=name, exact=True)).to_be_visible()

    def counts(self, questions, conflicts, approvals):
        for number, label in zip(
            (questions, conflicts, approvals),
            ("Open questions", "Potential conflicts", "Pending approvals"),
        ):
            expect(self.page.get_by_role("button", name=f"{number} {label}", exact=True)).to_be_visible()

    def group(self, name):
        return self.page.locator("section").filter(
            has=self.page.get_by_role("heading", name=name, exact=True)
        )

    def test_home_theme_and_cube(self):
        """The home page opens chat directly. Theme and motion choices apply independently."""
        self.page.goto(ORIGIN + "/")
        expect(self.page.get_by_label("Project name", exact=True)).to_be_visible()
        expect(self.page.get_by_role("button", name="Dark mode")).to_have_attribute("aria-pressed", "true")
        cube = self.page.locator("main .puzzle")
        expect(cube).to_be_visible()
        expect(cube.locator(".slice")).to_have_count(4)
        expect(cube.locator(".lid i")).to_have_count(16)
        expect(cube.locator(".strip")).to_have_count(16)
        self.assertTrue(cube.locator(".strip").evaluate_all("rows => rows.every(row => row.children.length === 4)"))
        self.assertGreater(cube.evaluate("el => el.getAnimations({subtree:true}).length"), 0)
        expect(self.page.get_by_role("button", name="Pause animation")).to_have_count(0)
        self.page.emulate_media(reduced_motion="reduce")
        self.assertEqual(cube.evaluate("el => el.getAnimations({subtree:true}).length"), 0)

        self.click("Light mode")
        self.page.reload()
        expect(self.page.get_by_role("button", name="Light mode")).to_have_attribute("aria-pressed", "true")
        expect(self.page.locator("html")).to_have_css("color-scheme", "light")
        self.page.get_by_role("link", name="View example", exact=True).click()
        expect(self.page.get_by_role("heading", name="Online store")).to_be_visible()
        expect(self.page.locator("html")).to_have_css("color-scheme", "light")
        self.click("Dark mode")
        self.page.reload()
        expect(self.page.locator("html")).to_have_css("color-scheme", "dark")
        self.assertEqual(self.requests, [])

    def test_mobile_chat_edit_and_multiline(self):
        """One prompt at a time, edit replies in place and submit only the final requirements."""
        self.page.set_viewport_size({"width": 375, "height": 812})

        def prompt(label):
            field = self.page.get_by_role("textbox", name=label, exact=True)
            expect(field).to_be_visible()
            expect(self.page.get_by_role("textbox")).to_have_count(1)
            self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
            return field

        name = prompt("Project name")
        name.fill("  ")
        name.press("Enter")
        prompt("Project name").fill("Printing")
        self.click("Send project name")
        prompt("Your name").fill("Alex")
        self.click("Send your name")
        source = prompt("Project description")
        self.click("Use example")
        expect(source).to_have_value(re.compile("online store"))
        source.fill("Users can print tickets.")
        source.press("End")
        source.press("Shift+Enter")
        source.press_sequentially("No color printing.")
        text = "Users can print tickets.\nNo color printing."
        expect(source).to_have_value(text)

        self.click("Edit project name")
        prompt("Project name").fill("Discarded name")
        self.click("Cancel")
        expect(self.page.get_by_role("log")).to_contain_text("Printing")
        self.click("Edit project name")
        prompt("Project name").fill("Ticket desk")
        self.click("Save edit")
        self.click("Edit your name")
        prompt("Your name").fill("Taylor")
        self.click("Save edit")
        expect(prompt("Project description")).to_have_value(text)
        self.assertEqual(self.requests, [])
        self.analysis_response = tickets()
        source.press("Enter")
        expect(self.page.get_by_role("heading", name="Ticket desk")).to_be_visible()
        self.assertEqual([r.post_data_json for r in self.requests], [{"source": text}])
        self.click("History")
        expect(self.page.get_by_role("article")).to_contain_text("Taylor")

    def test_scope_and_dashboard(self):
        """AT-01–05, AT-12. Resolve a conflict while a separate ambiguity stays open."""
        launch = "Launch on May 1."
        photos = "Product photos arrive May 8."
        self.start(f"{GUEST} The store must load fast. No online payments. {launch} {photos}",
                   items=[item(GUEST), item("The store must load fast.", "Ambiguous", "Non-functional"),
                          item("No online payments.", "Excluded"), item(launch, "Conflicting", "Constraint"),
                          item(photos, "Conflicting", "Constraint"), item("Product reviews", "Unmentioned"),
                          item("Wishlists", "Unmentioned")],
                   questions=[dict(item=3, related=4, type="Conflict",
                                   prompt="A dependency may arrive after launch. Which date or deliverable should change?"),
                              dict(item=1, type="Ambiguous", prompt="How fast?")])
        self.counts(2, 1, 0)

        confirmed = self.group("Confirmed")
        expect(confirmed.get_by_role("article", name=GUEST)).to_contain_text("Client statement")
        expect(confirmed.get_by_role("article", name=GUEST)).to_contain_text("Criterion pending")
        expect(confirmed).not_to_contain_text("online payments")
        expect(self.group("Excluded")).to_contain_text("No online payments.")
        for feature in ("Product reviews", "Wishlists"):
            card = self.group("Unmentioned").get_by_role("article", name=feature)
            expect(card).to_contain_text("Suggestion")
            expect(card).not_to_contain_text("Confirmed")
            expect(confirmed).not_to_contain_text(feature)

        self.click("Confirm", confirmed.get_by_role("article", name=GUEST))
        self.counts(2, 1, 1)
        expect(self.group("Confirmed").get_by_role("article", name=GUEST)).to_be_visible()
        expect(self.group("Confirmed").get_by_role("article", name=GUEST)).not_to_contain_text("Criterion pending")
        self.click("1 Potential conflicts")
        conflict = self.page.get_by_role("article", name=re.compile("after launch"))
        expect(conflict).to_be_focused()
        expect(conflict.locator("blockquote")).to_have_text([launch, photos])
        expect(conflict).to_contain_text("may arrive after launch")
        expect(conflict).to_contain_text("Which date or deliverable should change?")
        conflict.get_by_role("textbox").fill("Move launch to May 9.")
        self.click("Save answer", conflict)
        self.counts(1, 0, 1)
        self.click("1 Open questions")
        vague = self.page.get_by_role("article", name=re.compile("fast"))
        expect(vague).to_be_focused()
        expect(vague.locator("blockquote")).to_have_text("The store must load fast.")
        self.click("Brief")
        expect(self.group("Confirmed requirements").locator("p")).to_have_text([GUEST, launch, photos])
        expect(self.group("Unmentioned suggestions").locator("p")).to_have_text(["Product reviews", "Wishlists"])
        expect(self.group("Excluded from scope").locator("p")).to_have_text(["No online payments."])
        expect(self.page.get_by_text("Approved acceptance criteria", exact=True)).to_have_count(0)

    def test_keyboard_dashboard_and_live_counts(self):
        """AT-02/12. Navigate the review and record decisions solely with a keyboard."""
        page = self.page
        page.set_viewport_size({"width": 320, "height": 640})
        page.goto(ORIGIN + "/#example")
        status = page.get_by_role("status").filter(has_text="Open questions")
        expect(status).to_have_attribute("aria-live", "polite")
        expect(status).to_have_attribute("aria-atomic", "true")

        def activate(name, backwards=False, within=page):
            target = within.get_by_role("button", name=name, exact=True)
            for _ in range(30):
                if target.evaluate("el => el === document.activeElement"):
                    break
                page.keyboard.press("Shift+Tab" if backwards else "Tab")
            expect(target).to_be_focused()
            expect(target).to_be_in_viewport()
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
            page.keyboard.press("Enter")

        activate("1 Potential conflicts")
        card = page.get_by_role("article", name=re.compile("after launch"))
        expect(card).to_be_focused()
        expect(card).to_be_in_viewport()
        evidence = "Statement 1 Launch on May 1. Statement 2 Product photos arrive May 8."
        expect(card).to_have_accessible_description(evidence)
        page.keyboard.press("Tab")
        field = card.get_by_role("textbox")
        expect(field).to_be_focused()
        expect(field).to_have_accessible_description(evidence)
        page.keyboard.insert_text("Move launch to May 9.")
        page.keyboard.press("Tab")
        expect(card.get_by_role("button", name="Save answer")).to_be_focused()
        page.keyboard.press("Space")
        expect(card).to_be_focused()
        expect(status).to_have_text("Open questions 2. Potential conflicts 0. Pending approvals 0")
        activate("2 Open questions", backwards=True)
        expect(page.get_by_role("article", name=re.compile("modern"))).to_be_focused()
        activate("Scope", backwards=True)
        activate("Confirm", within=page.get_by_role("article", name=GUEST, exact=True))
        expect(status).to_have_text("Open questions 2. Potential conflicts 0. Pending approvals 1")
        activate("1 Pending approvals", backwards=True)
        criterion = page.get_by_role("article", name=GUEST, exact=True)
        expect(criterion).to_be_focused()
        activate("Approve")
        expect(criterion).to_be_focused()
        expect(status).to_have_text("Open questions 2. Potential conflicts 0. Pending approvals 0")

    def test_negative_answer(self):
        """AT-06. A negative answer ends the branch and releases the requirement."""
        source = "Users can print tickets."
        self.start(source)
        self.click("1 Open questions")
        self.click("No")
        self.counts(0, 0, 0)
        expect(self.page.get_by_role("article")).to_have_count(1)
        self.click("Scope")
        self.click("Confirm")
        self.counts(0, 0, 1)

    def test_conditional_edit(self):
        """AT-06/09. Use real intake and reload the edited requirement before checking history."""
        source = "Users can print tickets."
        self.start(source)
        self.click("1 Open questions")
        follow = self.page.get_by_role("textbox", name=re.compile("What date"))
        expect(follow).to_have_count(0)
        self.click("Yes")
        self.counts(1, 0, 0)
        follow.fill("May 5 for printing.")
        self.click("Save answer")
        self.counts(0, 0, 0)
        self.click("Scope")
        self.click("Edit")
        field = self.page.get_by_label("Requirement", exact=True)
        before = field.input_value()
        self.assertTrue(before.startswith(source))
        self.assertIn("May 5 for printing.", before)
        after = "Users can print two tickets by May 5."
        field.fill(after)
        self.click("Save for review")
        self.page.reload()
        self.page.get_by_text("Source text", exact=True).click()
        expect(self.page.locator("blockquote")).to_have_text(source)
        self.click("History")
        self.page.get_by_text("Show 3 edits in Version 1", exact=True).click()
        edit = self.page.locator(".history-subentry").filter(has_text="Edit 3")
        expect(edit).to_contain_text("Before ·")
        expect(edit).to_contain_text("Needs review · Users can print tickets.")
        expect(edit.locator(".qa-question").nth(0)).to_have_text("Is there a fixed launch deadline?")
        expect(edit.locator(".qa-answer").nth(0)).to_have_text("Yes")
        expect(edit.locator(".qa-question").nth(1)).to_have_text("What date is required?")
        expect(edit.locator(".qa-answer").nth(1)).to_have_text("May 5 for printing.")
        expect(edit).to_contain_text("After · Needs review · " + after)
        expect(edit).to_contain_text(re.compile(r"Sample reviewer · .*\d+:\d+"))
        self.click("View brief", self.page.locator(".history-subentry").filter(has_text="Edit 2"))
        brief = self.page.get_by_role("article")
        expect(brief).to_contain_text("Users can print tickets.")
        expect(brief.locator(".qa-question").nth(0)).to_have_text("Is there a fixed launch deadline?")
        expect(brief.locator(".qa-answer").nth(0)).to_have_text("Yes")
        expect(brief.locator(".qa-question").nth(1)).to_have_text("What date is required?")
        expect(brief.locator(".qa-answer").nth(1)).to_have_text("May 5 for printing.")
        expect(brief).not_to_contain_text(after)

    def test_repeated_requirement_edits_start_from_current_text(self):
        original = "Users can print tickets."
        self.start(original, items=[item(original)])
        first = "Users can print three tickets."
        second = "Users can print three tickets by May 5."
        self.click("Scope")
        card = self.page.get_by_role("article", name=original, exact=True)
        self.click("Edit", card)
        field = self.page.get_by_label("Requirement", exact=True)
        field.fill(first)
        self.click("Save for review")
        updated = self.page.get_by_role("article", name=first, exact=True)
        self.click("Edit", updated)
        field = self.page.get_by_label("Requirement", exact=True)
        expect(field).to_have_value(first)
        field.fill(second)
        self.click("Save for review")
        expect(self.page.get_by_role("article", name=second, exact=True)).to_be_visible()

    def test_followup_insertion_preserves_history_diff_target(self):
        first = "Users can print tickets."
        second = "Managers can export monthly reports."
        self.start(first + " " + second, items=[item(first), item(second)], questions=[
            dict(item=0, type="Missing", prompt="Is there a fixed launch deadline?",
                 followUp="What date is required?"),
            dict(item=1, type="Ambiguous", prompt="Which managers can export reports?"),
        ])
        self.click("Questions")
        self.click("Yes")
        date_card = self.page.get_by_role("article", name="What date is required?", exact=True)
        date_card.get_by_role("textbox").fill("May 5")
        self.click("Save answer", date_card)
        manager_card = self.page.get_by_role("article", name="Which managers can export reports?", exact=True)
        manager_card.get_by_role("textbox").fill("Finance managers")
        self.click("Save answer", manager_card)
        self.click("History")
        self.page.get_by_text("Show 3 edits in Version 1", exact=True).click()
        entry = self.page.locator(".history-subentry").filter(has_text="Edit 3")
        expect(entry).to_contain_text("Requirement 2")
        expect(entry).to_contain_text("Before · " + second)
        expect(entry).to_contain_text("After ·")
        expect(entry).to_contain_text(second)
        expect(entry.locator(".qa-question")).to_have_text("Which managers can export reports?")
        expect(entry.locator(".qa-answer")).to_have_text("Finance managers")
        expect(entry).not_to_contain_text("Requirement 1")

    def test_risk_conflict_accessibility_and_resolved_questions(self):
        launch = "Launch on May 1."
        photos = "Product photos arrive May 8."
        question = "How should the launch date change?"
        self.start(launch + " " + photos,
                   items=[item(launch, "Conflicting", "Constraint"),
                          item(photos, "Conflicting", "Constraint")],
                   questions=[dict(item=0, related=1, type="Conflict", prompt=question)])
        self.click("Risks")
        group = self.page.get_by_role("heading", name=re.compile("High impact"))
        card = self.page.get_by_role("article").filter(
            has=self.page.get_by_role("heading", name=question, exact=True)
        )
        expect(card.get_by_text("Statement 1", exact=True)).to_be_visible()
        expect(card.get_by_text("Statement 2", exact=True)).to_be_visible()
        expect(card.locator("blockquote")).to_have_text([launch, photos])
        expect(card).to_contain_text("High impact (advisory)")
        self.assertEqual(group.evaluate("el => el.tagName"), "H3")
        prompt = card.get_by_role("heading", name=question, exact=True)
        self.assertEqual(prompt.evaluate("el => el.tagName"), "H4")
        self.click("Answer question", card)
        answer_card = self.page.get_by_role("article", name=re.compile(question))
        answer_card.get_by_role("textbox").fill("Move launch to May 9.")
        self.click("Save answer", answer_card)
        self.click("Risks")
        details = self.page.locator("details").filter(has=self.page.get_by_text("Answered questions · 1", exact=True))
        expect(details).to_be_visible()
        self.assertFalse(details.evaluate("el => el.open"))
        details.locator("summary").click()
        expect(details.get_by_role("heading", name=question, exact=True)).to_be_visible()
        expect(details).to_contain_text("Move launch to May 9.")

    def test_reject_revise_approve(self):
        """AT-07/08. Each explicit decision must survive revision and reopening."""
        self.start(GUEST + " Launch May 1.", items=[item(GUEST), item("Launch May 1.")])
        self.click("Confirm", self.page.get_by_role("article", name=GUEST))
        self.click("1 Pending approvals")
        card = self.page.get_by_role("article", name=GUEST)
        expect(card).to_be_focused()
        expect(card).to_contain_text("Proposed")
        field = card.get_by_role("textbox")
        expect(field).to_have_value(DRAFT)
        self.click("Reject")
        expect(card).to_contain_text("Rejected")
        self.counts(0, 0, 0)
        field.fill(REVISION)
        expect(self.page.get_by_role("button", name="Approve")).to_have_count(0)
        self.click("Propose revision")
        expect(card).to_contain_text("Proposed")
        self.counts(0, 0, 1)
        self.click("Approve")
        expect(card).to_contain_text("Approved")
        self.counts(0, 0, 0)
        self.page.reload()
        self.click("History")
        self.page.get_by_text("Show 4 edits in Version 1", exact=True).click()
        for edit_no, old, new in [
            (2, "Proposed · " + DRAFT, "Rejected · " + DRAFT),
            (3, "Rejected · " + DRAFT, "Proposed · " + REVISION),
            (4, "Proposed · " + REVISION, "Approved · " + REVISION),
        ]:
            entry = self.page.locator(".history-subentry").filter(has_text=f"Edit {edit_no}")
            expect(entry).to_contain_text("Before · " + old)
            expect(entry).to_contain_text("After · " + new)
            expect(entry).to_contain_text(re.compile(r"Sample reviewer · .*\d+:\d+"))
        self.click("Scope")
        self.click("Edit", card)
        self.page.get_by_label("Requirement", exact=True).fill("Guests can browse two products.")
        self.click("Save for review")
        self.click("Brief")
        expect(self.page.get_by_role("article")).not_to_contain_text(REVISION)
        self.click("All edits · 6")
        self.page.get_by_label("Brief version").select_option("4")
        expect(self.page.get_by_role("article")).to_contain_text("Approved acceptance criteria")
        expect(self.page.get_by_role("article")).to_contain_text(REVISION)

    def test_selected_exports(self):
        """AT-10. Export two historical versions after replacing the approved requirement."""
        self.start(GUEST + " The site must load fast. Launch May 1.",
                   items=[item(GUEST), item("The site must load fast.", "Ambiguous", "Non-functional"),
                          item("Launch May 1.")],
                   questions=[dict(item=1, type="Ambiguous", prompt="What response time is fast?")])
        self.click("Confirm", self.page.get_by_role("article", name=GUEST))
        self.click("Acceptance")
        self.click("Approve")
        self.click("Scope")
        self.click("Edit", self.page.get_by_role("article", name=GUEST))
        replacement = "Guests can compare two products."
        self.page.get_by_label("Requirement", exact=True).fill(replacement)
        self.click("Save for review")
        self.page.get_by_role("banner").get_by_role("link", name="My projects").click()
        self.page.get_by_role("link", name="New project").click()
        self.analysis_response = tickets()
        self.start("Users can print tickets.", "Ticket office")
        self.page.get_by_role("banner").get_by_role("link", name="My projects").click()
        self.page.get_by_role("link", name=re.compile("Sample shop")).click()
        self.click("Brief")
        expect(self.page.get_by_role("article")).to_contain_text(replacement)
        self.click("All edits · 4")
        for version, section, absent in [
            (3, "Approved acceptance criteria", "Proposed criteria"),
            (2, "Proposed criteria", "Approved acceptance criteria"),
        ]:
            self.page.get_by_label("Brief version").select_option(str(version - 1))
            title = f"Sample shop · Project brief v{version}"
            expect(self.page.get_by_role("heading", name=title)).to_be_visible()
            with self.page.expect_download() as download:
                self.click("Download DOCX")
            self.assertTrue(download.value.suggested_filename.endswith(f"v{version}.docx"))
            document = docx_text(download.value.path())
            self.click("Print / Save PDF")
            pdf = PdfReader(BytesIO(self.page.pdf()))
            printed = "\n".join(page.extract_text() for page in pdf.pages)
            for kind, text in [("DOCX", document), ("PDF", printed)]:
                with self.subTest(kind=kind, version=version):
                    # Chromium embeds the "fi" in Confirmed as a single ligature.
                    body = " ".join(unicodedata.normalize("NFKC", text).split())
                    self.assertIn("Sample shop", body)
                    self.assertNotIn("Ticket office", body)
                    self.assertNotIn("Users can print tickets.", body)
                    self.assertIn(f"Project brief v{version}", body)
                    self.assertIn(f"Confirmed requirements {GUEST} Launch May 1. {section} {DRAFT}", body)
                    self.assertNotIn(absent, body)
                    self.assertNotIn(replacement, body)
                    self.assertIn("Ambiguous 1. The site must load fast.", body)
                    self.assertIn("Open questions 1. What response time is fast?", body)
                    self.assertNotIn("Pending approvals", body)

    def test_developer_handoff_multiple_rounds_and_pdf(self):
        page = self.page
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(ORIGIN + "/#example")
        self.click("Questions")
        first = page.locator("#question-0")
        first.get_by_role("textbox").fill("Ship as soon as possible.")
        self.click("Save answer", first)
        self.click("Ask follow-up", first)
        first.get_by_role("button", name=re.compile("Use suggestion")).click()
        expect(first.get_by_label("Follow-up question")).to_have_value(re.compile("measurable"))
        first.get_by_label("Follow-up question").fill("What date replaces the deadline?")
        self.click("Post question", first)
        second = page.locator("#question-3")
        expect(second).to_be_focused()
        expect(second).to_contain_text("Follow-up to Q1")
        expect(second).to_contain_text("Ship as soon as possible.")
        second.get_by_role("textbox").fill("Launch on May 12.")
        self.click("Save answer", second)
        self.click("Accept answer", second)
        expect(second).to_contain_text("Accepted by Example client in v1")
        self.click("Developer handoff")
        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        self.click("All edits · 5")
        for v in (5, 4, 2, 1):
            page.get_by_label("Brief version").select_option(str(v - 1))
            with page.expect_download(timeout=25000) as saved:
                self.click("Download PDF")
            self.assertTrue(saved.value.suggested_filename.endswith(f"Developer handoff v{v}.pdf"))
            pdf = PdfReader(saved.value.path())
            body = " ".join(" ".join(sheet.extract_text() for sheet in pdf.pages).split())
            self.assertIn(f"Developer handoff v{v}", body)
            self.assertEqual("Launch on May 12." in body, v >= 4)
            self.assertEqual("Accepted by Example client in v5" in body, v == 5)
            self.assertEqual("Ship as soon as possible." in body, v >= 2)
            self.assertEqual("Follow-up to Q1" in body, v >= 3)
            self.assertNotIn("Source description", body)
        self.click("Full brief")
        with page.expect_download(timeout=25000) as saved:
            self.click("Download PDF")
        body = " ".join(sheet.extract_text() for sheet in PdfReader(saved.value.path()).pages)
        self.assertIn("Source description", body)
        self.assertNotIn("Launch on May 12.", body)

    def test_review_reopens_both_sides_and_suggestions_require_posting(self):
        page = self.page
        page.goto(ORIGIN + "/#example")
        self.click("Questions")
        first = page.locator("#question-0")
        first.get_by_role("textbox").fill("We will use placeholders.")
        self.click("Save answer", first)
        self.click("Accept answer", first)
        self.click("Ask follow-up", first)
        prompts = []

        def draft(route):
            prompts.append(route.request.post_data_json["source"])
            route.fulfill(json={"text": "When must the final photos replace placeholders?"})

        page.route("**/api/v1/analysis/follow-up", draft)
        self.click("Suggest with Gemini", first)
        field = first.get_by_label("Follow-up question")
        expect(field).to_have_value("When must the final photos replace placeholders?")
        self.assertIn("We will use placeholders.", prompts[0])
        self.assertNotIn("Example client", prompts[0])
        self.counts(2, 0, 0)
        field.fill("When will the photos be ready?")
        self.click("Post question", first)
        self.counts(3, 1, 0)
        second = page.locator("#question-3")
        expect(second.locator("blockquote")).to_have_count(2)
        second.get_by_role("textbox").fill("May 8")
        self.click("Save answer", second)
        self.click("Ask follow-up", second)
        second.get_by_label("Follow-up question").fill("Who will upload the photos?")
        self.click("Post question", second)
        expect(page.locator("#question-4")).to_contain_text("Follow-up to Q4")
        self.click("Undo last change")
        expect(page.locator("#question-4")).to_have_count(0)
        self.counts(2, 0, 0)

    def test_multiline_print_layout(self):
        """AT-10. Preserve line breaks and use printable margins on every sheet."""
        lines = [f"Requirement {i} allows the member to request an export of report {i}."
                 for i in range(1, 37)]
        self.start("\n".join(lines), "Report builder", items=[item(line) for line in lines])
        self.click("Brief")
        with self.page.expect_download() as download:
            self.click("Download DOCX")
        with ZipFile(download.value.path()) as archive:
            root = ElementTree.fromstring(archive.read("word/document.xml"))
        self.assertEqual(len(root.findall(".//{*}br")), len(lines) - 1)
        self.assertGreaterEqual(len(root.findall(".//{*}keepNext")), 3)
        self.page.evaluate("document.fonts.ready")
        pdf = PdfReader(BytesIO(self.page.pdf(format="A4")))
        self.assertGreater(len(pdf.pages), 1)
        pages = []
        for page in pdf.pages:
            # Transform text origins into PDF points, leaving at least half an inch.
            def check_position(text, ctm, tm, _font, _size):
                if text.strip():
                    x = ctm[0] * tm[4] + ctm[2] * tm[5] + ctm[4]
                    y = ctm[1] * tm[4] + ctm[3] * tm[5] + ctm[5]
                    self.assertTrue(36 <= x <= float(page.mediabox.width) - 36, x)
                    self.assertTrue(36 <= y <= float(page.mediabox.height) - 36, y)

            text = page.extract_text(visitor_text=check_position).strip()
            self.assertTrue(text)
            self.assertFalse(text.endswith("Source description"))
            pages.append(text)
        body = " ".join("\n".join(pages).split())
        for line in lines:
            self.assertEqual(body.count(line), 2)

    def test_suggested_feature(self):
        """AT-01. A synthetic provider suggestion must stay outside confirmed scope."""
        source = "Users can print tickets."
        idea = "Reserve train seats"
        self.analysis_response = {
            "items": [
                {"text": source, "source": source, "category": "Functional", "status": "Needs review"},
                {"text": idea, "source": "", "category": "Functional", "status": "Unmentioned"},
            ],
            "questions": [],
        }
        self.start(source)
        self.assertEqual([r.post_data_json for r in self.requests], [{"source": source}])
        expect(self.page.get_by_role("article", name=source)).to_contain_text("Client statement")
        suggestion = self.page.get_by_role("article", name=idea)
        expect(suggestion).to_contain_text("Suggestion")
        expect(suggestion).to_contain_text("Unmentioned")
        self.counts(0, 0, 0)
        self.click("Brief")
        expect(self.group("Confirmed requirements").locator("p")).to_have_text([source])
        expect(self.group("Unmentioned suggestions").locator("p")).to_have_text([idea])

    def test_invalid_draft(self):
        """AT-11 client guard. The provider path is intercepted before reaching Vite."""
        source = "Users can print tickets."
        self.analysis_response = {
            "items": [
                {"text": source, "source": source, "category": "Functional", "status": "Confirmed"}
            ],
            "questions": [],
        }
        expect(self.page.get_by_label("Analysis method")).to_have_count(0)
        self.intake(source)
        self.click("Analyze project")
        expect(self.page.get_by_role("alert")).to_contain_text("Nothing was saved")
        self.assertEqual([r.post_data_json for r in self.requests], [{"source": source}])
        self.page.get_by_role("banner").get_by_role("link", name="My projects").click()
        expect(self.page.get_by_text("No saved projects yet")).to_be_visible()
        self.page.get_by_role("link", name="New project").click()
        expect(self.page.get_by_label("Project description", exact=True)).to_have_value(source)
        self.analysis_response = tickets()
        self.click("Analyze project")
        expect(self.page.get_by_role("heading", name="Sample shop")).to_be_visible()
        self.assertEqual(len(self.requests), 2)

    def test_failed_criterion_and_retry(self):
        self.start("Users can print tickets.")
        self.click("1 Open questions")
        self.click("No")
        self.click("Scope")
        self.criterion_response = {"text": "Forged", "status": "Approved"}
        self.click("Confirm")
        expect(self.page.get_by_role("alert")).to_contain_text("Nothing was saved")
        self.page.reload()
        self.counts(0, 0, 0)
        expect(self.page.get_by_text("Version 1", exact=False)).to_be_visible()
        self.criterion_response = {"text": "Print a ticket and verify its number."}
        self.click("Confirm")
        self.click("1 Pending approvals")
        expect(self.page.get_by_role("textbox")).to_have_value(self.criterion_response["text"])
        expected = {"requirement": "Users can print tickets.\nIs there a fixed launch deadline?\nNo"}
        self.assertEqual(self.criterion_requests, [expected, expected])
        self.assertEqual(len(self.requests), 1)

    def test_example_needs_no_analysis(self):
        self.page.goto(ORIGIN + "/#example")
        expect(self.page.get_by_role("heading", name="Online store")).to_be_visible()
        self.counts(3, 1, 0)
        self.assertEqual(self.requests, [])
        self.assertEqual(self.criterion_requests, [])

    def test_example_filter_search_and_reset(self):
        self.page.goto(ORIGIN + "/#example")
        search = self.page.get_by_label("Search requirements", exact=True)
        status = self.page.get_by_role("combobox", name="Requirement status", exact=True)
        expect(search).to_be_visible()
        expect(status).to_be_visible()
        self.assertEqual(status.evaluate("el => el.tagName"), "SELECT")

        status.select_option(label="Ambiguous")
        expect(self.page.get_by_role("article", name="We need a modern online store with a product catalog.", exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name="The site must load fast.", exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name=GUEST, exact=True)).to_have_count(0)
        expect(self.page.get_by_role("article", name="Wishlists", exact=True)).to_have_count(0)

        search.fill("fast")
        expect(self.page.get_by_role("article")).to_have_count(1)
        expect(self.page.get_by_role("article", name="The site must load fast.", exact=True)).to_be_visible()

        search.fill("wishlists")
        expect(self.page.get_by_role("article")).to_have_count(0)
        clear = self.page.get_by_role("button", name="Clear filters", exact=True)
        expect(clear).to_be_visible()
        clear.click()

        expect(search).to_have_value("")
        expect(status).to_have_value("All")
        expect(self.page.get_by_role("article")).to_have_count(8)
        expect(self.page.get_by_role("article", name=GUEST, exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name="Wishlists", exact=True)).to_be_visible()
        self.assertEqual(self.requests, [])
        self.assertEqual(self.criterion_requests, [])

    def test_source_links_reveal_filtered_cards_and_preserve_shared_excerpts(self):
        page = self.page
        page.set_viewport_size({"width": 320, "height": 640})
        source = "Visitors can search and save products. Staff can edit."
        self.start(source, items=[
            item("Visitors can search and save products."),
            item("save products"),
            item("Staff can edit."),
        ])
        search = page.get_by_label("Search requirements")
        search.fill("missing")
        page.get_by_text("Original description", exact=True).click()
        self.assertEqual(page.locator(".scope-tools__source").text_content(), source)
        page.get_by_role("button", name=re.compile("Choose from 2 linked requirements")).click()
        choices = page.get_by_role("group", name="Choose a linked requirement")
        choices.get_by_role("button").nth(1).press("Enter")
        expect(page.get_by_role("article", name="save products", exact=True)).to_be_focused()
        expect(search).to_have_value("")
        page.get_by_role("button", name=re.compile("Jump to requirement 3")).click()
        expect(page.get_by_role("article", name="Staff can edit.", exact=True)).to_be_focused()
        self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    def test_filtered_edit_uses_original_index_and_undo_appends_history(self):
        self.page.goto(ORIGIN + "/#example")
        undo = self.page.get_by_role("button", name="Undo last change", exact=True)
        expect(undo).to_be_disabled()

        search = self.page.get_by_label("Search requirements", exact=True)
        status = self.page.get_by_role("combobox", name="Requirement status", exact=True)
        status.select_option(label="Unmentioned")
        search.fill("Wishlists")

        card = self.page.get_by_role("article", name="Wishlists", exact=True)
        expect(self.page.get_by_role("article")).to_have_count(1)
        updated = "Wishlists for signed-in shoppers."
        self.click("Edit", card)
        self.page.get_by_label("Requirement", exact=True).fill(updated)
        self.click("Save for review")

        expect(undo).to_be_enabled()
        expect(self.page.get_by_text("Version 1", exact=False)).to_be_visible()
        self.click("Clear filters")
        expect(self.page.get_by_role("article", name="We need a modern online store with a product catalog.", exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name="Product reviews", exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name=updated, exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name="Wishlists", exact=True)).to_have_count(0)

        self.click("History")
        self.page.get_by_text("Show 1 edit in Version 1", exact=True).click()
        edit_entry = self.page.locator(".history-subentry").filter(has_text="Edit 1")
        expect(edit_entry).to_contain_text("Updated requirement 8")
        expect(edit_entry).to_contain_text("Before · Unmentioned · Wishlists")
        expect(edit_entry).to_contain_text("After · Unmentioned · " + updated)

        self.click("Scope")
        undo.click()
        expect(self.page.get_by_text("Version 1", exact=False)).to_be_visible()
        expect(self.page.get_by_role("article", name="Wishlists", exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name=updated, exact=True)).to_have_count(0)

        self.click("History")
        self.page.get_by_text("Show 2 edits in Version 1", exact=True).click()
        expect(self.page.get_by_role("article").filter(has_text="View brief v1")).to_be_visible()
        expect(self.page.locator(".history-subentry").filter(has_text="Edit 1")).to_be_visible()
        expect(self.page.locator(".history-subentry").filter(has_text="Edit 2")).to_be_visible()
        self.assertEqual(self.requests, [])
        self.assertEqual(self.criterion_requests, [])

    def test_undo_after_answer_restores_state_and_appends_history(self):
        self.page.goto(ORIGIN + "/#example")
        undo = self.page.get_by_role("button", name="Undo last change", exact=True)
        expect(undo).to_be_disabled()
        self.counts(3, 1, 0)

        self.click("1 Potential conflicts")
        conflict = self.page.get_by_role("article", name=re.compile("after launch"))
        conflict.get_by_role("textbox").fill("Move launch to May 9.")
        self.click("Save answer", conflict)
        self.counts(2, 0, 0)
        expect(self.page.get_by_text("Version 1", exact=False)).to_be_visible()
        expect(undo).to_be_enabled()

        undo.click()
        expect(self.page.get_by_text("Version 1", exact=False)).to_be_visible()
        self.counts(3, 1, 0)
        restored = self.page.get_by_role("article", name=re.compile("after launch"))
        expect(restored.get_by_role("textbox")).to_be_visible()
        expect(restored).not_to_contain_text("Move launch to May 9.")

        self.click("Scope")
        expect(self.page.get_by_role("article", name="Launch on May 1.", exact=True)).to_be_visible()
        expect(self.page.get_by_role("article", name="Product photos arrive May 8.", exact=True)).to_be_visible()

        self.click("History")
        self.page.get_by_text("Show 2 edits in Version 1", exact=True).click()
        expect(self.page.get_by_role("article").filter(has_text="View brief v1")).to_be_visible()
        expect(self.page.locator(".history-subentry").filter(has_text="Edit 1")).to_be_visible()
        expect(self.page.locator(".history-subentry").filter(has_text="Edit 2")).to_be_visible()
        self.assertEqual(self.requests, [])
        self.assertEqual(self.criterion_requests, [])

    def test_chat_upload_mixed_file_only_and_analyze(self):
        self.requirements_step()
        expect(self.page.get_by_role("button", name="Attach files", exact=True)).to_be_visible()
        file_input = self.page.locator("input[type=file]")
        self.assertTrue(file_input.evaluate("el => el.multiple"))

        payloads = [
            ("wireframe.png", "image/png", tiny_png(), "Header shows sign-in button."),
            ("sketch.jpg", "image/jpeg", tiny_image(self.page, "image/jpeg"), "Checkout has two steps."),
            ("spec.pdf", "application/pdf", tiny_pdf(), "Launch target is June 1."),
        ]
        extracted = iter([item[3] for item in payloads])
        self.extract_handler = lambda route: route.fulfill(json={"text": next(extracted)})

        file_input.set_input_files(
            [{"name": name, "mimeType": mime, "buffer": data} for name, mime, data, _ in payloads]
        )
        analyze_button = self.page.get_by_role("button", name="Analyze project", exact=True)
        expect(analyze_button).to_be_enabled()
        self.assertEqual(self.requests, [])

        self.analysis_response = {"items": [item("Launch target is June 1.")], "questions": []}
        analyze_button.click()
        expect(self.page.get_by_role("heading", name="Sample shop", exact=True)).to_be_visible()

        self.assertEqual(len(self.extract_requests), 3)
        self.assertEqual(
            [r.post_data_buffer for r in self.extract_requests],
            [data for _, _, data, _ in payloads],
        )
        self.assertTrue(all(r.method == "POST" for r in self.extract_requests))
        expected_source = "\n\n".join(f"[{name}]\n{text}" for name, _, _, text in payloads)
        self.assertEqual([r.post_data_json for r in self.requests], [{"source": expected_source}])
        self.assertNotIn("base64", self.page.evaluate("localStorage.getItem('scrambler.projects.v2:guest')"))

    def test_chat_upload_removal_and_webp(self):
        self.requirements_step()
        description = self.page.get_by_label("Project description", exact=True)
        description.fill("Existing notes.")
        webp = tiny_image(self.page, "image/webp")
        self.extract_handler = lambda route: route.fulfill(json={"text": "Support dark theme."})

        self.page.locator("input[type=file]").set_input_files([
            {"name": "draft.webp", "mimeType": "image/webp", "buffer": webp},
            {"name": "extra.png", "mimeType": "image/png", "buffer": tiny_png()},
        ])
        self.page.get_by_role("button", name="Remove extra.png", exact=True).click()
        expect(self.page.get_by_role("button", name="Remove extra.png", exact=True)).to_have_count(0)
        expect(self.page.get_by_role("button", name="Remove draft.webp", exact=True)).to_be_visible()

        self.analysis_response = {"items": [item("Support dark theme.")], "questions": []}
        self.click("Analyze project")
        expect(self.page.get_by_role("heading", name="Sample shop", exact=True)).to_be_visible()
        self.assertEqual(len(self.extract_requests), 1)
        self.assertEqual(self.extract_requests[0].post_data_buffer, webp)
        self.assertEqual(
            [r.post_data_json for r in self.requests],
            [{"source": "Existing notes.\n\n[draft.webp]\nSupport dark theme."}],
        )

    def test_chat_upload_validation_and_retry_after_422(self):
        self.requirements_step()
        file_input = self.page.locator("input[type=file]")

        file_input.set_input_files(
            [{"name": "notes.txt", "mimeType": "text/plain", "buffer": b"hello"}]
        )
        expect(self.page.get_by_role("alert")).to_be_visible()
        self.assertEqual(self.extract_requests, [])
        self.assertEqual(self.requests, [])

        file_input.set_input_files([
            {"name": f"page-{i}.png", "mimeType": "image/png", "buffer": tiny_png()}
            for i in range(1, 5)
        ])
        expect(self.page.get_by_role("alert")).to_be_visible()
        self.assertEqual(self.extract_requests, [])
        self.assertEqual(self.requests, [])

        expect(self.page.get_by_role("button", name=re.compile(r"^Remove "))).to_have_count(0)

        pdf = tiny_pdf()
        attempts = {"count": 0}

        def flaky(route):
            attempts["count"] += 1
            if attempts["count"] == 1:
                route.fulfill(status=422, json={"detail": "Could not read file."})
            else:
                route.fulfill(json={"text": "Recovered requirement from PDF."})

        self.extract_handler = flaky
        file_input.set_input_files([{"name": "retry.pdf", "mimeType": "application/pdf", "buffer": pdf}])
        analyze_button = self.page.get_by_role("button", name="Analyze project", exact=True)
        analyze_button.click()

        expect(self.page.get_by_role("alert")).to_be_visible()
        expect(self.page.get_by_role("button", name="Remove retry.pdf", exact=True)).to_be_visible()
        description = self.page.get_by_label("Project description", exact=True)
        expect(description).to_have_value("")
        self.assertEqual(len(self.extract_requests), 1)
        self.assertEqual(self.requests, [])

        self.analysis_response = {"items": [item("Recovered requirement from PDF.")], "questions": []}
        analyze_button.click()
        expect(self.page.get_by_role("heading", name="Sample shop", exact=True)).to_be_visible()
        self.assertEqual(len(self.extract_requests), 2)
        self.assertEqual(self.extract_requests[1].post_data_buffer, pdf)
        self.assertEqual(
            [r.post_data_json for r in self.requests],
            [{"source": "[retry.pdf]\nRecovered requirement from PDF."}],
        )

    def test_chat_upload_mobile(self):
        self.page.set_viewport_size({"width": 375, "height": 812})
        self.requirements_step()
        expect(self.page.get_by_role("button", name="Attach files", exact=True)).to_be_visible()
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

        self.extract_handler = lambda route: route.fulfill(json={"text": "Mobile barcode scan."})
        self.page.locator("input[type=file]").set_input_files([
            {"name": "mobile.png", "mimeType": "image/png", "buffer": tiny_png()}
        ])
        analyze_button = self.page.get_by_role("button", name="Analyze project", exact=True)
        expect(analyze_button).to_be_enabled()
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

        self.analysis_response = {"items": [item("Mobile barcode scan.")], "questions": []}
        analyze_button.click()
        expect(self.page.get_by_role("heading", name="Sample shop", exact=True)).to_be_visible()
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        self.assertEqual(
            [r.post_data_json for r in self.requests],
            [{"source": "[mobile.png]\nMobile barcode scan."}],
        )

    def test_drop_paste_partial_retry_and_length_limit(self):
        self.requirements_step()
        description = self.page.get_by_label("Project description", exact=True)
        description.fill("Keep this note.")
        for event in ("drop", "paste"):
            description.evaluate("""(el, [name, bytes]) => {
                const data = new DataTransfer()
                data.items.add(new File([new Uint8Array(bytes)], name + '.png', {type: 'image/png'}))
                el.dispatchEvent(name === 'drop'
                  ? new DragEvent(name, {dataTransfer: data, bubbles: true, cancelable: true})
                  : new ClipboardEvent(name, {clipboardData: data, bubbles: true, cancelable: true}))
            }""", [event, list(tiny_png())])
            expect(self.page.get_by_role("button", name=f"Remove {event}.png")).to_be_visible()
        self.assertEqual(self.extract_requests, [])

        def extract(route):
            if len(self.extract_requests) == 2:
                route.fulfill(status=504)
            else:
                route.fulfill(json={"text": "First result." if len(self.extract_requests) == 1 else "X" * 500000})

        self.extract_handler = extract
        self.click("Analyze project")
        expect(self.page.get_by_role("alert")).to_be_visible()
        expect(description).to_have_value("Keep this note.")
        expect(self.page.get_by_role("button", name="Remove drop.png")).to_be_visible()
        expect(self.page.get_by_role("button", name="Remove paste.png")).to_be_visible()
        self.click("Analyze project")
        expect(self.page.get_by_role("alert")).to_contain_text("500,000")
        self.assertEqual(len(self.extract_requests), 3)
        self.assertEqual(self.requests, [])
        self.page.get_by_role("button", name="Remove paste.png").click()
        self.analysis_response = {"items": [item("First result.")], "questions": []}
        self.click("Analyze project")
        expect(self.page.get_by_role("heading", name="Sample shop", exact=True)).to_be_visible()
        self.assertEqual(len(self.extract_requests), 3)
        self.assertEqual(
            [r.post_data_json for r in self.requests],
            [{"source": "Keep this note.\n\n[drop.png]\nFirst result."}],
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)

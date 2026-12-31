import json
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx2
from fastapi.testclient import TestClient

from app.main import app
from app.gemini import Gemini, get_provider

PATH = "/api/v1/analysis"
SOURCE = "Users can browse products."
ITEM = {"text": SOURCE, "source": SOURCE, "category": "Functional", "status": "Needs review"}
DRAFT = {"items": [ITEM], "questions": []}
MISSING = {"item": 0, "type": "Missing", "prompt": "Is a deadline fixed?"}
CONFLICT = {
    "item": 0,
    "related": 1,
    "type": "Conflict",
    "prompt": "Photos may arrive after launch. Which date should change?",
}


def completion(content, reason="STOP"):
    return httpx2.Response(200, json={
        "candidates": [{"finishReason": reason, "content": {"parts": [{"text": content}]}}]
    })


class AnalysisTests(unittest.TestCase):
    def setUp(self):
        preview = patch.dict(os.environ, {"SCRAMBLER_PREVIEW": "1", "COGNITO_ISSUER": ""})
        preview.start()
        self.addCleanup(preview.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.provider = AsyncMock()
        self.provider.generate.return_value = json.dumps(DRAFT)
        app.dependency_overrides[get_provider] = lambda: self.provider
        self.addCleanup(app.dependency_overrides.pop, get_provider, None)

    def post(self, source=SOURCE):
        return self.client.post(PATH, json={"source": source})

    def test_follow_up_is_an_optional_draft_only(self):
        path = PATH + "/follow-up"
        body = {"source": "Which date? As soon as possible."}
        with patch.dict(os.environ, SCRAMBLER_PREVIEW="0"):
            self.assertEqual(self.client.post(path, json=body).status_code, 401)
        self.provider.follow_up.assert_not_awaited()
        for result in ({"text": "What calendar date can we commit to?"}, {"text": ""}):
            self.provider.follow_up.return_value = json.dumps(result)
            self.assertEqual(self.client.post(path, json=body).json(), result)
        for invalid in ({"text": "ok", "acceptedBy": "owner"}, {"text": "x" * 1001}, {}):
            self.provider.follow_up.return_value = json.dumps(invalid)
            self.assertEqual(self.client.post(path, json=body).status_code, 502)

    def test_criterion_preview_boundary(self):
        path = "/api/v1/criterion"
        body = {"requirement": SOURCE}
        for invalid in [{}, {"requirement": " "}, {"requirement": "x" * 32001},
                        dict(body, status="Confirmed")]:
            self.assertEqual(self.client.post(path, json=invalid).status_code, 422)
        with patch.dict(os.environ, SCRAMBLER_PREVIEW="0"):
            self.assertEqual(self.client.post(path, json=body).status_code, 401)
        self.provider.criterion.assert_not_awaited()
        for output in ['{"text":"ok","text":"again"}', '{"text":" "}', '{"text":123}',
                       '{"text":"ok","actor":"owner"}', 'private', json.dumps({"text": "a" * 16001})]:
            self.provider.criterion.return_value = output
            response = self.client.post(path, json=body)
            self.assertEqual(response.status_code, 502)
            self.assertNotIn("private", response.text)

    def test_gemini_criterion_contract(self):
        result = {"text": "A visitor opens the catalog and sees available products."}
        requests = []
        def respond(request):
            requests.append(json.loads(request.content))
            return completion(json.dumps(result))
        self.provider = Gemini("sample-key", "sample", transport=httpx2.MockTransport(respond))
        response = self.client.post("/api/v1/criterion", json={"requirement": SOURCE})
        self.assertEqual(response.json(), result)
        payload, = requests
        self.assertEqual(payload["contents"][0]["parts"], [{"text": SOURCE}])
        self.assertEqual(payload["generationConfig"]["responseJsonSchema"]["required"], ["text"])
        self.assertIn("acceptance criterion", payload["systemInstruction"]["parts"][0]["text"])

    def test_exact_request_limit_and_response(self):
        source = "  " + SOURCE + "\n" * (499998 - len(SOURCE))
        response = self.post(source)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), DRAFT)
        self.provider.generate.assert_awaited_once_with(source)

    def test_invalid_requests_are_private_and_skip_provider(self):
        for body in [
            {}, [], {"source": None}, {"source": 123}, {"source": ""}, {"source": " \n\t"},
            {"source": "\ufeff"}, {"source": "x" * 500001}, {"source": SOURCE, "extra": "private"},
        ]:
            with self.subTest(body=str(body)[:50]):
                response = self.client.post(PATH, json=body)
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json(), {"detail": "Invalid request."})
        for content in [b'{"source":"private"', b'\xffprivate']:
            response = self.client.post(PATH, content=content, headers={"Content-Type": "application/json"})
            self.assertEqual(response.status_code, 422)
            self.assertNotIn("private", response.text)
        self.provider.generate.assert_not_awaited()

    def test_preview_requires_explicit_opt_in_and_no_issuer(self):
        for preview, issuer in [("", ""), ("true", ""), ("1", "https://example.invalid")]:
            with patch.dict(os.environ, {"SCRAMBLER_PREVIEW": preview, "COGNITO_ISSUER": issuer}):
                response = self.post()
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["cache-control"], "no-store")
        self.provider.generate.assert_not_awaited()

    def test_authenticated_draft_uses_the_shared_identity_check(self):
        with patch.dict(os.environ, {"COGNITO_ISSUER": "https://example.invalid"}):
            with patch("app.api.current_user", return_value="sample-owner") as verify:
                response = self.client.post(
                    PATH, json={"source": SOURCE}, headers={"Authorization": "Bearer sample"}
                )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["cache-control"], "no-store")
                self.assertEqual(verify.call_args.args[0].credentials, "sample")
        self.provider.generate.assert_awaited_once_with(SOURCE)

    def test_scope_questions_and_exact_spans(self):
        items = []
        for text, category, status in [
            ("Launch May 1.", "Constraint", "Conflicting"),
            ("Photos arrive May 8.", "Constraint", "Conflicting"),
            ("Load fast.", "Non-functional", "Ambiguous"),
            ("No payments.", "Functional", "Excluded"),
            ("Wishlists", "Functional", "Unmentioned"),
        ]:
            items.append({
                "text": text, "source": "" if status == "Unmentioned" else text,
                "category": category, "status": status,
            })
        draft = {
            "items": items,
            "questions": [
                CONFLICT,
                {"item": 2, "type": "Ambiguous", "prompt": "How fast?"},
                MISSING,
                {**MISSING, "item": 1, "prompt": "Do photos need editing?", "followUp": "By whom?"},
            ],
        }
        self.provider.generate.return_value = json.dumps(draft)
        response = self.post(" ".join(item["source"] for item in items))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), draft)

    def test_filters_implementation_detail_and_duplicate_questions(self):
        items = [
            {"text": "The password must be checked against the registered user's stored password hash.",
             "source": "The password must be checked against the registered user's stored password hash.",
             "category": "Functional", "status": "Needs review"},
            {"text": "Pages must load quickly.",
             "source": "Pages must load quickly.",
             "category": "Non-functional", "status": "Ambiguous"},
        ]
        draft = {
            "items": items,
            "questions": [
                {"item": 0, "type": "Missing",
                 "prompt": "Which hashing algorithm and salt configuration should be used for storing passwords?"},
                {"item": 0, "type": "Missing",
                 "prompt": "Should passwords be hashed using bcrypt, Argon2id, or scrypt?"},
                {"item": 0, "type": "Missing",
                 "prompt": "What database column types and indexes should store user accounts?"},
                {"item": 0, "type": "Missing",
                 "prompt": "Which JWT signing algorithm (HS256 vs RS256) should the backend use?"},
                {"item": 0, "type": "Missing",
                 "prompt": "Should users enable multi-factor authentication (MFA) before signing in?"},
                {"item": 0, "type": "Missing",
                 "prompt": "Should users enable multi-factor authentication (MFA) before signing in?!"},
                {"item": 0, "type": "Missing",
                 "prompt": "What password length and account lockout rules should apply?"},
                {"item": 0, "type": "Missing", "prompt": "ログインに失敗したらロックしますか？"},
                {"item": 0, "type": "Missing", "prompt": "管理者はアカウントを削除できますか？"},
                {"item": 1, "type": "Missing", "prompt": "How fast must pages load"},
                {"item": 1, "type": "Ambiguous", "prompt": "How fast must pages load?"},
            ],
        }
        self.provider.generate.return_value = json.dumps(draft)
        with self.assertLogs("uvicorn.error", level="WARNING") as logs:
            response = self.post(items[0]["source"] + " " + items[1]["source"])
        self.assertEqual(response.status_code, 200)
        questions = response.json()["questions"]
        self.assertEqual(
            [q["prompt"] for q in questions],
            [
                "Should users enable multi-factor authentication (MFA) before signing in?",
                "What password length and account lockout rules should apply?",
                "ログインに失敗したらロックしますか？",
                "管理者はアカウントを削除できますか？",
                "How fast must pages load?",
            ],
        )
        self.assertEqual(questions[-1]["type"], "Ambiguous")
        joined = "\n".join(logs.output)
        self.assertIn("question_filtered", joined)
        self.assertIn("implementation_detail", joined)
        self.assertIn("duplicate", joined)
        self.assertNotIn("hashing algorithm", joined)

    def test_follow_up_filters_implementation_detail_to_empty_string(self):
        path = PATH + "/follow-up"
        body = {"source": "Password storage"}
        self.provider.follow_up.return_value = json.dumps({
            "text": "Which hashing algorithm and salt length should be used?"
        })
        with self.assertLogs("uvicorn.error", level="WARNING"):
            response = self.client.post(path, json=body)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"text": ""})

    def test_version_review_merge_filters_implementation_detail_missing_issues(self):
        from app.projects import Revision
        from app.version_review import VersionReview, _merge

        snapshot = Revision.model_validate({
            "items": [ITEM],
            "questions": [],
            "actor": "Jay",
            "time": "2026-12-30T10:00:00Z",
            "change": "Created project",
            "before": "",
            "after": SOURCE,
        })
        review = VersionReview.model_validate({
            "additions": [{"source": "Users sign in.", "category": "Functional", "excluded": False}],
            "checks": [],
            "issues": [
                {"item": 1, "type": "Missing",
                 "prompt": "Which hashing algorithm and salt configuration should be used for storing passwords?"},
                {"item": 1, "type": "Missing",
                 "prompt": "Should users verify their email address before signing in?"},
            ],
        })
        with self.assertLogs("uvicorn.error", level="WARNING"):
            merged = _merge(snapshot, 2, "Jay", "Users sign in.", review)
        self.assertEqual(
            [q.prompt for q in merged.questions],
            ["Should users verify their email address before signing in?"],
        )

    def test_strips_followup_from_non_yes_no_questions(self):
        draft = {
            "items": [ITEM],
            "questions": [
                {
                    "item": 0,
                    "type": "Missing",
                    "prompt": "What specific design style guidelines should define the look?",
                    "followUp": "Do you have brand colors?",
                },
                {
                    "item": 0,
                    "type": "Missing",
                    "prompt": "Do you want login with email, Google, or Apple?",
                    "followUp": "Should users verify email?",
                },
                {
                    "item": 0,
                    "type": "Missing",
                    "prompt": "Do you need guest checkout?",
                    "followUp": "Should guests track orders by email?",
                },
            ],
        }
        self.provider.generate.return_value = json.dumps(draft)
        response = self.post()
        self.assertEqual(response.status_code, 200)
        questions = response.json()["questions"]
        self.assertNotIn("followUp", questions[0])
        self.assertNotIn("followUp", questions[1])
        self.assertEqual(questions[2]["followUp"], "Should guests track orders by email?")

    def test_assumption_is_distinct_from_evidence_and_cannot_anchor_a_question(self):
        assumption = {**ITEM, "text": "Listings use a single currency.", "source": "", "status": "Assumed"}
        draft = {"items": [ITEM, assumption], "questions": []}
        self.provider.generate.return_value = json.dumps(draft)
        self.assertEqual(self.post().json(), draft)
        self.assert_invalid(json.dumps({**draft, "questions": [{**MISSING, "item": 1}]}))
        self.assert_invalid(json.dumps({**draft, "items": [ITEM, {**ITEM, "status": "Assumed"}]}))

    def test_at_11_reject_entire_malformed_draft(self):
        for content in [
            "private provider error", "[]", "null", '{"items":[]', '{"items":[],"questions":[]}',
            '{"items":[],' + json.dumps(DRAFT)[1:],
            json.dumps({"items": [ITEM]}),
            json.dumps({**DRAFT, "decisions": []}),
            json.dumps({**DRAFT, "questions": {}}),
            json.dumps({**DRAFT, "items": [{**ITEM, "status": "Unmentioned", "source": ""}]}),
        ]:
            with self.subTest(content=content):
                self.assert_invalid(content)
        for changes in [
            {"criterion": {"status": "Approved"}}, {"status": "Confirmed"},
            {"category": "Other"}, {"text": "Paraphrase"}, {"text": " ", "source": " "},
            {"text": "Invented", "source": "Invented"}, {"source": ""},
            {"status": "Unmentioned"}, {"status": "Ambiguous"}, {"status": "Conflicting"},
        ]:
            with self.subTest(changes=changes):
                self.assert_invalid(json.dumps({"items": [ITEM, {**ITEM, **changes}], "questions": []}))

    def test_at_11_reject_invalid_links_and_human_actions(self):
        items = [ITEM, {**ITEM, "status": "Excluded"}, {**ITEM, "status": "Unmentioned", "source": ""}]
        for question in [
            {**MISSING, "answer": "Yes"}, {**MISSING, "prompt": "  "},
            {**MISSING, "type": "Other"}, {**MISSING, "followUp": None},
            {**MISSING, "followUp": ""}, {**MISSING, "related": 1},
            {**MISSING, "type": "Ambiguous", "followUp": "When?"},
            {**MISSING, "type": "Conflict"}, {**CONFLICT, "related": 0},
            *[{**MISSING, "item": i} for i in (-1, 1, 2, 3, "0", False, 0.0)],
            *[{**CONFLICT, "related": i} for i in (-1, 1, 2, 3, True, None)],
        ]:
            with self.subTest(question=question):
                self.assert_invalid(json.dumps({"items": items, "questions": [question]}))

    def assert_invalid(self, content):
        self.provider.generate.return_value = content
        response = self.post()
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json(), {"detail": "Could not obtain a valid draft."})

    def test_missing_configuration(self):
        app.dependency_overrides.pop(get_provider)
        for key, model in [("", "sample"), ("sample", "  ")]:
            with patch.dict(os.environ, {"GEMINI_API_KEY": key, "GEMINI_MODEL": model}):
                self.assertEqual(self.post().status_code, 503)

    def test_gemini_request_and_envelope(self):
        requests = []

        def respond(request):
            requests.append(request)
            return completion(json.dumps(DRAFT))

        self.provider = Gemini("sample-key", "sample-model", transport=httpx2.MockTransport(respond))
        source = "  " + SOURCE + "\r\n"
        response = self.post(source)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), DRAFT)
        request, = requests
        self.assertEqual(str(request.url),
                         "https://generativelanguage.googleapis.com/v1beta/models/sample-model:generateContent")
        self.assertEqual(request.headers["x-goog-api-key"], "sample-key")
        body = json.loads(request.content)
        self.assertEqual(body["contents"], [{"role": "user", "parts": [{"text": source}]}])
        self.assertEqual(body["generationConfig"]["responseMimeType"], "application/json")
        schema = body["generationConfig"]["responseJsonSchema"]
        self.assertEqual(schema["required"], ["items", "questions"])
        self.assertNotIn("Confirmed", schema["properties"]["items"]["items"]["properties"]["status"]["enum"])
        self.assertIn("description", schema["properties"]["items"]["items"]["properties"]["text"])
        self.assertIn("description", schema["properties"]["questions"]["items"]["properties"]["related"])
        self.assertNotIn("sample-key", str(body))

    def test_503_retries_and_recovers_without_leaking_data(self):
        attempts = []

        def respond(request):
            attempts.append(request)
            if len(attempts) < 3:
                return httpx2.Response(503, text="private")
            return completion(json.dumps(DRAFT))

        self.provider = Gemini("sample-key", "sample", transport=httpx2.MockTransport(respond))
        with patch("app.gemini.RETRY_DELAYS", (0, 0)), self.assertLogs("uvicorn.error", level="WARNING") as logs:
            response = self.post()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), DRAFT)
        self.assertEqual(len(attempts), 3)
        joined = "\n".join(logs.output)
        self.assertIn("gemini_retry", joined)
        for sensitive in ["sample-key", "private", SOURCE]:
            self.assertNotIn(sensitive, joined)

    def test_persistent_503_returns_502_with_redacted_log(self):
        attempts = []

        def respond(request):
            attempts.append(request)
            return httpx2.Response(503, text="private")

        self.provider = Gemini("sample-key", "sample", transport=httpx2.MockTransport(respond))
        with patch("app.gemini.RETRY_DELAYS", (0, 0)), self.assertLogs("uvicorn.error", level="WARNING") as logs:
            response = self.post()
        self.assertEqual(response.status_code, 502)
        self.assertEqual(len(attempts), 3)
        joined = "\n".join(logs.output)
        self.assertIn("http_503", joined)
        for sensitive in ["sample-key", "private", SOURCE]:
            self.assertNotIn(sensitive, response.text)
            self.assertNotIn(sensitive, joined)

    def test_validation_failure_logs_rule_without_sensitive_input(self):
        bad = json.dumps({"items": [{**ITEM, "text": "private paraphrase"}], "questions": []})
        self.provider.generate.return_value = bad
        with self.assertLogs("uvicorn.error", level="WARNING") as logs:
            response = self.post()
        self.assertEqual(response.status_code, 502)
        joined = "\n".join(logs.output)
        self.assertIn("Draft text must equal its source excerpt", joined)
        for sensitive in ["private", SOURCE]:
            self.assertNotIn(sensitive, joined)

    def test_upstream_errors_are_redacted(self):
        for result, status in [
            (httpx2.ReadTimeout("private"), 504),
            (httpx2.Response(504), 504),
            (httpx2.ConnectError("private"), 502),
            (httpx2.Response(401, text="private"), 502),
            (httpx2.Response(429, text="private"), 502),
            (httpx2.Response(200, text="private"), 502),
            (httpx2.Response(200, json={"candidates": []}), 502),
            (completion(json.dumps(DRAFT), "MAX_TOKENS"), 502),
            (completion(json.dumps(DRAFT), "SAFETY"), 502),
            (httpx2.Response(200, json={
                **completion(json.dumps(DRAFT)).json(), "error": {"message": "private"},
            }), 502),
            (completion(DRAFT), 502),
            (completion("private"), 502),
        ]:
            with self.subTest(result=result):
                def respond(request):
                    if isinstance(result, Exception):
                        raise result
                    return result

                self.provider = Gemini("sample-key", "sample", transport=httpx2.MockTransport(respond))
                response = self.post()
                self.assertEqual(response.status_code, status)
                for sensitive in ["sample-key", "private", SOURCE]:
                    self.assertNotIn(sensitive, response.text)

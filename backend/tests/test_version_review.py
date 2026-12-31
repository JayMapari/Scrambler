import json
from unittest.mock import patch

from tests.test_projects import ProjectFixture, ITEM


class VersionReviews(ProjectFixture):
    def setUp(self):
        super().setUp()
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM], "questions": [{"item": 0, "type": "Missing", "prompt": "What response time?"}],
        })
        self.initial = self.create()
        self.actions = self.path + "/actions"
        self.act("answer", 1, index=0, text="Fast")
        self.original = self.act("acceptAnswer", 2, index=0).json()
        self.update = "Search must finish within two seconds."
        self.check = dict(question=0, result="Ambiguous", reason="Fast has no target.",
                          prompt="How many seconds for the catalog?")
        self.result = dict(additions=[dict(source=self.update, category="Non-functional", excluded=False)],
                           checks=[self.check], issues=[])
        self.provider.review_version.return_value = json.dumps(self.result)

    def act(self, kind, version, **fields):
        return self.client.post(self.actions, json=dict(kind=kind, version=version, **fields))

    def test_recheck_flags_acceptance_and_resolves_with_later_reply(self):
        result = self.act("revise", 3, text=self.update)
        self.assertEqual(result.status_code, 200, result.text)
        history = result.json()["history"]
        self.assertEqual(history[:-1], self.original["history"])
        latest = history[-1]
        self.assertEqual(latest["updates"], [dict(version=4, text=self.update)])
        self.assertEqual(latest["items"][0]["status"], "Ambiguous")
        self.assertEqual(latest["items"][1]["source"], self.update)
        prior, retry = latest["questions"]
        self.assertNotIn("acceptedBy", prior)
        self.assertEqual(prior["assessment"]["result"], "Ambiguous")
        self.assertEqual(retry["parent"], 0)
        self.assertEqual(self.act("acceptAnswer", 4, index=0).status_code, 422)
        self.assertEqual(self.act("confirm", 4, index=0).status_code, 422)
        self.result["additions"] = []
        self.provider.review_version.return_value = json.dumps(self.result)
        again = self.act("revise", 4).json()["history"][-1]
        self.assertEqual(len(again["questions"]), 2)
        self.act("answer", 5, index=1, text="One second")
        self.result["checks"] = [dict(question=i, result="Valid", reason="One second is specific.",
                                      prompt="") for i in (0, 1)]
        self.provider.review_version.return_value = json.dumps(self.result)
        final = self.act("revise", 6).json()["history"][-1]
        self.assertEqual(len(final["questions"]), 2)
        self.assertTrue(all(q["assessment"]["result"] == "Valid" for q in final["questions"]))
        self.assertEqual(final["items"][0]["status"], "Needs review")
        self.assertEqual(self.act("acceptAnswer", 7, index=0).status_code, 200)
        self.assertNotIn(self.owner, self.provider.review_version.call_args.args[0])

    def test_invalid_incomplete_and_stale_reviews_save_nothing(self):
        for invalid in [dict(checks=[]), dict(checks=[self.check, self.check]),
                        dict(additions=[dict(self.result["additions"][0], source="Invented")]),
                        dict(issues=[dict(type="Conflict", item=0, related=77, prompt="Which?")]),
                        dict(checks=[dict(self.check, result="Valid")])]:
            self.provider.review_version.return_value = json.dumps(self.result | invalid)
            self.assertEqual(self.act("revise", 3, text=self.update).status_code, 502)
        self.assertEqual(self.client.get(self.path).json(), self.original)
        self.assertEqual(self.act("revise", 1, text=self.update).status_code, 409)
        self.owner = "someone-else"
        self.assertEqual(self.act("revise", 3, text=self.update).status_code, 404)
        self.assertEqual(self.provider.review_version.await_count, 10)

    def test_open_question_verdict_does_not_fail_or_answer_the_question(self):
        self.act("ask", 3, index=0, text="Which sport?")
        self.result["checks"].append(dict(question=1, result="Valid", reason="Guessed.", prompt=""))
        self.provider.review_version.return_value = json.dumps(self.result)
        response = self.act("revise", 4, text=self.update)
        self.assertEqual(response.status_code, 200, response.text)
        revision = response.json()["history"][-1]
        self.assertNotIn("assessment", revision["questions"][1])
        self.assertNotIn("answer", revision["questions"][1])
        self.assertIn("1 answer checked", revision["after"])
        payload = json.loads(self.provider.review_version.call_args.args[0])
        self.assertEqual(payload["openPrompts"], ["Which sport?"])
        self.assertEqual([q["question"] for q in payload["answeredQuestions"]], [0])

    def test_retry_missing_check_writes_exactly_one_revision(self):
        self.provider.review_version.side_effect = [json.dumps(self.result | {"checks": []}), json.dumps(self.result)]
        response = self.act("revise", 3, text=self.update)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["history"]), 4)
        retry = json.loads(self.provider.review_version.call_args.args[0])
        self.assertEqual(retry["correction"]["requiredCheckIndexes"], [0])

    def test_contextual_reference_on_clarification_does_not_reopen_other_item(self):
        self.result["checks"] = [dict(self.check, result="Valid", prompt="", reason="Target specified.")]
        self.result["issues"] = [dict(item=1, type="Ambiguous", related=0, prompt="Which searches?")]
        self.provider.review_version.return_value = json.dumps(self.result)
        response = self.act("revise", 3, text=self.update)
        self.assertEqual(response.status_code, 200)
        latest = response.json()["history"][-1]
        self.assertEqual(latest["items"][0], self.original["history"][-1]["items"][0])
        self.assertNotIn("related", latest["questions"][-1])
        self.assertEqual(latest["items"][1]["status"], "Ambiguous")
        self.provider.review_version.assert_awaited_once()

    def test_browser_and_server_apply_identical_conflict_review(self):
        self.result["checks"] = [dict(self.check, result="Conflict", related=1)]
        self.provider.review_version.return_value = json.dumps(self.result)
        with patch.dict("os.environ", SCRAMBLER_PREVIEW="1", COGNITO_ISSUER=""):
            response = self.client.post("/api/v1/analysis/revision", json=dict(
                version=3, text=self.update, snapshot=self.original["history"][-1]))
        self.assertEqual(response.status_code, 200, response.text)
        browser = response.json()
        self.assertEqual(self.client.get(self.path).json(), self.original)
        server = self.act("revise", 3, text=self.update).json()["history"][-1]
        self.assertEqual(browser["questions"], server["questions"])
        self.assertEqual([item["status"] for item in server["items"]], ["Conflicting", "Conflicting"])
        undone = self.act("undo", 4).json()["history"][-1]
        self.assertNotIn("updates", undone)
        self.assertEqual(undone["questions"], self.original["history"][-1]["questions"])

    def test_review_rechecks_version_and_role_after_generation(self):
        creator = self.owner
        access = self.path + "/access"
        self.client.post(access, json={"subject": "member", "role": "viewer"})
        self.owner = "member"
        self.assertEqual(self.act("revise", 3, text=self.update).status_code, 403)
        self.provider.review_version.assert_not_awaited()
        self.owner = creator
        self.client.post(access, json={"subject": "member", "role": "manager"})

        async def revoke(_):
            self.owner = creator
            self.client.post(access, json={"subject": "member", "role": None})
            return json.dumps(self.result)

        self.owner = "member"
        self.provider.review_version.side_effect = revoke
        self.assertEqual(self.act("revise", 3, text=self.update).status_code, 404)
        self.assertEqual(self.client.get(self.path).json(), self.original)

        async def edit(_):
            self.act("edit", 3, index=0, text="Only members may view the catalog.")
            return json.dumps(self.result)

        self.provider.review_version.side_effect = edit
        self.assertEqual(self.act("revise", 3, text=self.update).status_code, 409)
        history = self.client.get(self.path).json()["history"]
        self.assertEqual(len(history), 4)
        self.assertNotIn("updates", history[-1])

    def test_can_start_review_from_new_client_text_alone(self):
        self.provider.generate.return_value = json.dumps({"items": [ITEM], "questions": []})
        self.create()
        self.actions = self.path + "/actions"
        self.assertEqual(self.act("revise", 1).status_code, 422)
        self.provider.review_version.assert_not_awaited()
        self.result.update(checks=[], issues=[dict(type="Ambiguous", item=1, prompt="Under what load?")])
        self.provider.review_version.return_value = json.dumps(self.result)
        revision = self.act("revise", 1, text=self.update).json()["history"][-1]
        self.assertEqual(revision["items"][1]["status"], "Ambiguous")
        self.assertEqual(revision["questions"][0]["prompt"], "Under what load?")

    def test_v2_answers_extracted_from_pdf_text_when_no_prior_answers_exist(self):
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM],
            "questions": [
                {"item": 0, "type": "Missing", "prompt": "What login methods are needed?"},
                {"item": 0, "type": "Missing", "prompt": "What is the target response time?"},
            ],
        })
        self.create()
        self.actions = self.path + "/actions"
        pdf_text = (
            "[Banking_Website_Responses.pdf]\n"
            "1. Email and password with optional MFA.\n"
            "2. Pages should feel pretty quick."
        )
        self.provider.review_version.return_value = json.dumps({
            "additions": [],
            "checks": [],
            "replies": [
                {
                    "question": 0,
                    "source": "Email and password with optional MFA.",
                    "result": "Valid",
                    "reason": "Specifies concrete authentication methods.",
                    "prompt": "",
                },
                {
                    "question": 1,
                    "source": "Pages should feel pretty quick.",
                    "result": "Ambiguous",
                    "reason": "Pretty quick is not a measurable target.",
                    "prompt": "What maximum load time in seconds is acceptable?",
                },
            ],
            "issues": [],
        })
        response = self.act("revise", 1, text=pdf_text)
        self.assertEqual(response.status_code, 200, response.text)
        latest = response.json()["history"][-1]
        q0, q1, retry = latest["questions"]
        self.assertEqual(q0["answer"], "Email and password with optional MFA.")
        self.assertEqual(q0["answeredBy"], self.owner)
        self.assertEqual(q0["answeredVersion"], 2)
        self.assertEqual(q0["assessment"]["result"], "Valid")
        self.assertEqual(q1["answer"], "Pages should feel pretty quick.")
        self.assertEqual(q1["assessment"]["result"], "Ambiguous")
        self.assertEqual(retry["parent"], 1)
        self.assertEqual(retry["prompt"], "What maximum load time in seconds is acceptable?")
        self.assertEqual(latest["items"][0]["status"], "Ambiguous")
        self.assertIn("Email and password with optional MFA.", latest["items"][0]["text"])
        self.assertIn("2 answers recorded", latest["after"])
        self.assertIn("2 answers checked", latest["after"])
        self.assertIn("1 flagged", latest["after"])

        # Upcoming version (v3): answering the AI retry question from another PDF also works.
        v3_pdf = "[Follow_Up_Answers.pdf]\nMaximum load time is 2 seconds on 4G."
        self.provider.review_version.return_value = json.dumps({
            "additions": [],
            "checks": [
                {"question": 0, "result": "Valid", "reason": "Still specific.", "prompt": ""},
                {"question": 1, "result": "Valid", "reason": "Resolved by 2 seconds on 4G.", "prompt": ""},
            ],
            "replies": [
                {
                    "question": 2,
                    "source": "Maximum load time is 2 seconds on 4G.",
                    "result": "Valid",
                    "reason": "Provides a measurable target and network condition.",
                    "prompt": "",
                }
            ],
            "issues": [],
        })
        v3_res = self.act("revise", 2, text=v3_pdf)
        self.assertEqual(v3_res.status_code, 200, v3_res.text)
        v3_latest = v3_res.json()["history"][-1]
        self.assertEqual(v3_latest["questions"][2]["answer"], "Maximum load time is 2 seconds on 4G.")
        self.assertEqual(v3_latest["questions"][2]["answeredVersion"], 3)
        self.assertEqual(v3_latest["items"][0]["status"], "Needs review")
        self.assertTrue(all(q["assessment"]["result"] == "Valid" for q in v3_latest["questions"]))

    def test_empty_pdf_review_retries_once_then_succeeds_without_502(self):
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM],
            "questions": [{"item": 0, "type": "Missing", "prompt": "What login methods?"}],
        })
        self.create()
        self.actions = self.path + "/actions"
        self.provider.review_version.return_value = json.dumps({
            "additions": [], "checks": [], "replies": [], "issues": [],
        })
        response = self.act("revise", 1, text="[Unchanged.pdf]\nExisting catalog text.")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.provider.review_version.await_count, 2)
        latest = response.json()["history"][-1]
        self.assertIn("No new requirements or answers found", latest["after"])

    def test_ungrounded_pdf_reply_is_rejected(self):
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM],
            "questions": [{"item": 0, "type": "Missing", "prompt": "What login methods?"}],
        })
        self.create()
        self.actions = self.path + "/actions"
        self.provider.review_version.return_value = json.dumps({
            "additions": [],
            "checks": [],
            "replies": [
                {
                    "question": 0,
                    "source": "Invented answer not in PDF",
                    "result": "Valid",
                    "reason": "Specific.",
                    "prompt": "",
                }
            ],
            "issues": [],
        })
        response = self.act("revise", 1, text="[Doc.pdf]\nDifferent text.")
        self.assertEqual(response.status_code, 502)

    def test_review_mode_answers_and_requirements_enforce_boundaries(self):
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM],
            "questions": [{"item": 0, "type": "Missing", "prompt": "Which login methods?"}],
        })
        self.create()
        self.actions = self.path + "/actions"

        # answers mode drops stray additions and only records replies
        msg = "Email login with MFA. Also add CSV export."
        self.provider.review_version.return_value = json.dumps({
            "additions": [{"source": "Also add CSV export.", "category": "Functional", "excluded": False}],
            "checks": [],
            "replies": [{
                "question": 0, "source": "Email login with MFA.",
                "result": "Valid", "reason": "Concrete login method.", "prompt": "",
            }],
            "issues": [],
        })
        ans_res = self.act("revise", 1, text=msg, mode="answers")
        self.assertEqual(ans_res.status_code, 200, ans_res.text)
        ans_latest = ans_res.json()["history"][-1]
        self.assertEqual(len(ans_latest["items"]), 1)
        self.assertEqual(ans_latest["questions"][0]["answer"], "Email login with MFA.")
        self.assertIn("1 answer recorded", ans_latest["after"])
        self.assertNotIn("requirement added", ans_latest["after"])
        payload = json.loads(self.provider.review_version.call_args.args[0])
        self.assertEqual(payload["reviewMode"], "answers")

        # requirements mode drops stray replies and only adds requirements
        self.create()
        self.actions = self.path + "/actions"
        req_res = self.act("revise", 1, text=msg, mode="requirements")
        self.assertEqual(req_res.status_code, 200, req_res.text)
        req_latest = req_res.json()["history"][-1]
        self.assertEqual(len(req_latest["items"]), 2)
        self.assertNotIn("answer", req_latest["questions"][0])
        self.assertIn("1 requirement added", req_latest["after"])
        payload = json.loads(self.provider.review_version.call_args.args[0])
        self.assertEqual(payload["reviewMode"], "requirements")

        # mode is rejected on non-revise actions
        self.assertEqual(self.act("answer", 2, index=0, text="Yes", mode="answers").status_code, 422)

    def test_both_mode_extracts_assumed_and_excluded_additions_with_replies(self):
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM],
            "questions": [{"item": 0, "type": "Missing", "prompt": "Which region is targeted?"}],
        })
        self.create()
        self.actions = self.path + "/actions"
        pdf_text = (
            "Assumption: Targets India-based banking customers.\n"
            "Loan applications should be deferred."
        )
        self.provider.review_version.return_value = json.dumps({
            "additions": [
                {"source": "Assumption: Targets India-based banking customers.",
                 "category": "Constraint", "excluded": False, "assumed": True},
                {"source": "Loan applications should be deferred.",
                 "category": "Functional", "excluded": True},
            ],
            "checks": [],
            "replies": [{
                "question": 0, "source": "Targets India-based banking customers.",
                "result": "Valid", "reason": "Specifies target region.", "prompt": "",
            }],
            "issues": [],
        })
        res = self.act("revise", 1, text=pdf_text, mode="both")
        self.assertEqual(res.status_code, 200, res.text)
        items = res.json()["history"][-1]["items"]
        self.assertEqual([i["status"] for i in items], ["Needs review", "Assumed", "Excluded"])
        self.assertEqual(res.json()["history"][-1]["questions"][0]["answer"],
                         "Targets India-based banking customers.")

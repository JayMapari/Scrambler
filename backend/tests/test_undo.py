import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Barrier

from sqlalchemy import event
from sqlalchemy.exc import OperationalError

from app.workflow import Action
from tests.test_projects import CONFIRM, ITEM, PATH, ProjectFixture


class UndoTests(ProjectFixture):
    def act(self, kind, version, **fields):
        return self.client.post(self.path + "/actions", json=dict(kind=kind, version=version, **fields))

    def assert_unchanged(self, project):
        self.assertEqual(self.client.get(self.path).json(), project)
        self.assertEqual(self.client.get(PATH).json()[0]["version"], len(project["history"]))

    def test_request_shape(self):
        self.assertEqual(Action(kind="undo", version=2).kind, "undo")
        for fields in ({"index": 0}, {"index": None}, {"text": "x"}, {"text": None},
                       {"actor": "other"}, {"version": True}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                Action(**({"kind": "undo", "version": 2} | fields))
        for fields in ({}, {"index": None}):
            with self.assertRaises(ValueError):
                Action(kind="exclude", version=1, **fields)

    def test_restores_confirmation_and_audits_new_version_without_provider(self):
        original = self.create()
        confirmed = self.client.post(self.path + "/actions", json=CONFIRM).json()
        self.provider.reset_mock()
        earliest = datetime.now(timezone.utc)
        response = self.act("undo", 2)
        self.assertEqual(response.status_code, 200)
        restored = response.json()
        latest = confirmed["history"][-1]
        undo = restored["history"][-1]
        self.assertEqual(restored["history"][:-1], confirmed["history"])
        for key in ("items", "questions"):
            self.assertEqual(undo[key], original["history"][0][key])
        self.assertNotIn("criterion", undo["items"][0])
        self.assertEqual((undo["change"], undo["before"], undo["after"], undo["actor"]),
                         ("Undo: " + latest["change"], latest["after"], latest["before"], self.owner))
        self.assertGreaterEqual(datetime.fromisoformat(undo["time"]), earliest)
        self.assertLessEqual(datetime.fromisoformat(undo["time"]), datetime.now(timezone.utc))
        self.assert_unchanged(restored)
        self.assertEqual(self.act("undo", 2).status_code, 409)
        self.assertEqual(self.act("undo", 3).status_code, 422)
        self.assert_unchanged(restored)
        self.provider.generate.assert_not_awaited()
        self.provider.criterion.assert_not_awaited()

    def test_restores_answer_and_removes_inserted_followup_exactly(self):
        self.provider.generate.return_value = json.dumps({"items": [ITEM], "questions": [
            dict(item=0, type="Missing", prompt="Is there a deadline?", followUp="When?"),
            dict(item=0, type="Missing", prompt="Who?"),
        ]})
        original = self.create()
        answered = self.act("answer", 1, index=0, text="Yes").json()
        self.assertEqual(len(answered["history"][-1]["questions"]), 3)
        response = self.act("undo", 2)
        self.assertEqual(response.status_code, 200)
        for key in ("items", "questions"):
            self.assertEqual(response.json()["history"][-1][key], original["history"][0][key])
        self.provider.criterion.assert_not_awaited()

    def test_restores_approved_criterion_and_allows_a_later_action(self):
        self.create()
        self.client.post(self.path + "/actions", json=CONFIRM)
        approved = self.act("approve", 2, index=0).json()
        self.act("edit", 3, index=0, text="Changed scope.")
        self.provider.reset_mock()
        response = self.act("undo", 4)
        self.assertEqual(response.status_code, 200)
        latest = response.json()["history"][-1]
        for key in ("items", "questions"):
            self.assertEqual(latest[key], approved["history"][-1][key])
        self.assertEqual(latest["items"][0]["criterion"]["status"], "Approved")
        changed = self.act("exclude", 5, index=0)
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(self.act("undo", 6).status_code, 200)
        self.provider.generate.assert_not_awaited()
        self.provider.criterion.assert_not_awaited()

    def test_creation_invalid_shape_and_inaccessible_projects(self):
        original = self.create()
        self.assertEqual(self.act("undo", 1).status_code, 422)
        for fields in ({"index": 0}, {"index": None}, {"text": None}, {"text": "x"}):
            self.assertEqual(self.act("undo", 1, **fields).status_code, 422)
        self.assert_unchanged(original)
        self.owner = "outsider"
        self.assertEqual(self.act("undo", 1).status_code, 404)
        self.assertEqual(self.client.post(PATH + "/unknown/actions", json={"kind": "undo", "version": 1}).status_code, 404)
        self.provider.criterion.assert_not_awaited()

    def test_only_owner_and_only_own_latest_action(self):
        original = self.create()
        creator = self.owner
        for role in ("client", "manager", "developer", "viewer"):
            self.client.post(self.path + "/access", json={"subject": "member", "role": role})
            self.owner = "member"
            self.assertNotIn("undo", self.client.get(self.path + "/access").json()["actions"])
            self.assertEqual(self.act("undo", 1).status_code, 403)
            self.owner = creator
        self.assert_unchanged(original)
        self.assertIn("undo", self.client.get(self.path + "/access").json()["actions"])
        self.client.post(self.path + "/access", json={"subject": "member", "role": "manager"})
        self.act("edit", 1, index=0, text="Owner's edit.")
        self.owner = "member"
        changed = self.act("edit", 2, index=0, text="Member's edit.").json()
        self.assertEqual(self.act("undo", 3).status_code, 403)
        self.owner = creator
        self.assertEqual(self.act("undo", 3).status_code, 422)
        self.assert_unchanged(changed)
        self.provider.criterion.assert_not_awaited()

    def test_insert_failure_rolls_back_and_retry_succeeds(self):
        self.create()
        changed = self.act("exclude", 1, index=0).json()

        def fail_insert(conn, cursor, statement, parameters, context, executemany):
            if statement.startswith("INSERT INTO ") and "revisions (" in statement:
                raise OperationalError(statement, parameters, RuntimeError("private"))

        event.listen(self.engine, "before_cursor_execute", fail_insert)
        try:
            response = self.act("undo", 2)
            self.assertEqual(response.status_code, 503)
            self.assertNotIn("private", response.text)
            self.assert_unchanged(changed)
        finally:
            event.remove(self.engine, "before_cursor_execute", fail_insert)
        self.assertEqual(self.act("undo", 2).status_code, 200)
        self.provider.criterion.assert_not_awaited()

    def test_concurrent_undo_has_one_winner(self):
        self.create()
        self.act("exclude", 1, index=0)
        start = Barrier(2, timeout=10)

        def submit(_):
            start.wait()
            return self.act("undo", 2)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(submit, range(2)))
        self.assertCountEqual([r.status_code for r in results], [200, 409])
        winner = next(r.json() for r in results if r.status_code == 200)
        self.assert_unchanged(winner)
        self.provider.criterion.assert_not_awaited()

import json
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import mkstemp
from threading import Barrier
from unittest.mock import AsyncMock
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.schema import CreateSchema, DropSchema

from app.auth import current_user
from app.database import get_engine, metadata
from app.main import app
from app.gemini import get_provider

PATH = "/api/v1/projects"
SOURCE = "  Visitors may inspect the catalog.\r\n"
REQUEST = {"name": "Sample store", "source": SOURCE}
ITEM = {
    "text": SOURCE.strip(), "source": SOURCE.strip(),
    "category": "Functional", "status": "Needs review",
}
PROPOSAL = {"text": "Opening the catalog shows the available products."}
CONFIRM = {"kind": "confirm", "index": 0, "version": 1}


class ProjectFixture(unittest.TestCase):
    def setUp(self):
        if os.getenv("SCRAMBLER_TEST_POSTGRES") == "1":
            engine = get_engine()
            self.assertEqual(engine.dialect.name, "postgresql")
            schema = "scrambler_test_" + uuid4().hex
            with engine.begin() as db:
                db.execute(CreateSchema(schema))

            def drop_test_schema():
                with engine.begin() as db:
                    db.execute(DropSchema(schema, cascade=True))

            self.addCleanup(drop_test_schema)
            self.engine = engine.execution_options(schema_translate_map={None: schema})
        else:
            handle, filename = mkstemp(suffix=".db")
            os.close(handle)
            self.addCleanup(Path(filename).unlink, missing_ok=True)
            self.engine = create_engine("sqlite:///" + Path(filename).as_posix())
        self.addCleanup(self.engine.dispose)
        metadata.create_all(self.engine)
        self.provider = AsyncMock()
        self.provider.generate.return_value = json.dumps({"items": [ITEM], "questions": []})
        self.provider.criterion.return_value = json.dumps(PROPOSAL)
        self.owner = "sample-owner"
        for dependency, override in [
            (current_user, lambda: self.owner),
            (get_engine, lambda: self.engine),
            (get_provider, lambda: self.provider),
        ]:
            app.dependency_overrides[dependency] = override
            self.addCleanup(app.dependency_overrides.pop, dependency, None)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def create(self):
        response = self.client.post(PATH, json=REQUEST)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        project = response.json()
        self.path = PATH + "/" + project["id"]
        return project


class ProjectTests(ProjectFixture):
    def test_durable_history_and_summaries(self):
        project = self.create()
        self.provider.generate.assert_awaited_once_with(SOURCE)
        self.assertEqual(set(project), {"id", "name", "source", "history"})
        self.assertEqual(project["source"], SOURCE)
        initial, = project["history"]
        self.assertEqual(initial["items"], [ITEM])
        self.assertEqual(initial["actor"], self.owner)
        self.assertEqual(initial["after"], SOURCE)
        self.assertEqual(initial["before"], "")
        response = self.client.post(self.path + "/actions", json=CONFIRM)
        self.assertEqual(response.status_code, 200)
        revised = response.json()
        first, last = revised["history"]
        self.assertEqual(first, initial)
        self.assertEqual(last["actor"], self.owner)
        self.provider.criterion.assert_awaited_once_with(ITEM["text"])
        self.assertEqual(last["items"][0]["criterion"], dict(PROPOSAL, status="Proposed"))
        self.assertNotIn("null", response.text)
        self.engine.dispose()
        self.assertEqual(self.client.get(self.path).json(), revised)
        self.assertEqual(self.client.get(PATH).json(), [{
            "id": project["id"], "name": project["name"], "version": 2, "time": last["time"],
            "display_version": 1,
        }])

    def test_owner_isolation_and_unknown_id(self):
        self.create()
        self.owner = "another-sample-owner"
        self.assertEqual(self.client.get(PATH).json(), [])
        for path in [self.path, PATH + "/unknown"]:
            self.assertEqual(self.client.get(path).status_code, 404)
            for version in (1, 2):
                result = self.client.post(path + "/actions", json={**CONFIRM, "version": version})
                self.assertEqual(result.status_code, 404)
                self.assertNotIn(SOURCE.strip(), result.text)

        self.provider.criterion.assert_not_awaited()

    def test_invalid_generation_preserves_history_and_allows_retry(self):
        original = self.create()
        for output, status in [('{"text":"x","status":"Approved"}', 502), ('{"text":" "}', 502),
                               (TimeoutError("private"), 504)]:
            self.provider.criterion.side_effect = [output]
            response = self.client.post(self.path + "/actions", json=CONFIRM)
            self.assertEqual(response.status_code, status)
            self.assertNotIn("private", response.text)
            self.assertEqual(self.client.get(self.path).json(), original)
        self.provider.criterion.side_effect = None
        self.assertEqual(self.client.post(self.path + "/actions", json=CONFIRM).status_code, 200)

    def test_edit_during_generation_wins_without_holding_database_lock(self):
        self.create()
        path = self.path + "/actions"
        async def edit_during_generation(requirement):
            edit = dict(CONFIRM, kind="edit", text="Show only available products.")
            with TestClient(app) as client:
                self.assertEqual(client.post(path, json=edit).status_code, 200)
            return json.dumps(PROPOSAL)
        self.provider.criterion.side_effect = edit_during_generation
        for _ in range(2):
            self.assertEqual(self.client.post(path, json=CONFIRM).status_code, 409)
        self.provider.criterion.assert_awaited_once_with(ITEM["text"])
        history = self.client.get(self.path).json()["history"]
        self.assertEqual(len(history), 2)
        self.assertEqual(history[-1]["items"][0]["text"], "Show only available products.")
        self.assertNotIn("criterion", history[-1]["items"][0])

    def test_blocked_or_spoofed_confirmation_skips_provider(self):
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM], "questions": [dict(type="Missing", item=0, prompt="Who?")]
        })
        self.create()
        for extra in [{}, {"text": "approve"}, {"criterion": PROPOSAL}]:
            result = self.client.post(self.path + "/actions", json={**CONFIRM, **extra})
            self.assertEqual(result.status_code, 422)
        self.provider.criterion.assert_not_awaited()

    def test_all_project_operations_require_authentication(self):
        self.create()
        app.dependency_overrides.pop(current_user)
        for response in [
            self.client.get(PATH), self.client.post(PATH, json=REQUEST),
            self.client.get(self.path), self.client.post(self.path + "/actions", json=CONFIRM),
        ]:
            self.assertEqual(response.status_code, 401)
            self.assertEqual(response.headers["cache-control"], "no-store")
        self.provider.generate.assert_awaited_once()

    def test_reject_spoofed_identity_and_invalid_draft(self):
        for fields in [{"name": " "}, {"owner": "other"}, {"history": []}, {"source": ""}]:
            response = self.client.post(PATH, json={**REQUEST, **fields})
            self.assertEqual(response.status_code, 422)
        self.provider.generate.assert_not_awaited()
        self.provider.generate.return_value = json.dumps({
            "items": [ITEM, {**ITEM, "status": "Confirmed"}], "questions": []
        })
        self.assertEqual(self.client.post(PATH, json=REQUEST).status_code, 502)
        self.assertEqual(self.client.get(PATH).json(), [])

    def test_rejected_actions_do_not_consume_version(self):
        original = self.create()
        for changes in [{"index": 1}, {"actor": "other"}, {"kind": "approve"}, {"version": True}]:
            response = self.client.post(self.path + "/actions", json={**CONFIRM, **changes})
            self.assertEqual(response.status_code, 422)
        self.assertEqual(self.client.get(self.path).json(), original)
        self.assertEqual(self.client.get(PATH).json()[0]["version"], 1)
        self.assertEqual(self.client.post(self.path + "/actions", json=CONFIRM).status_code, 200)

    def test_write_failure_rolls_back_version_and_snapshot(self):
        original = self.create()

        def fail_insert(conn, cursor, statement, parameters, context, executemany):
            if statement.startswith("INSERT INTO ") and "revisions (" in statement:
                raise OperationalError(statement, parameters, RuntimeError("private data"))

        event.listen(self.engine, "before_cursor_execute", fail_insert)
        self.addCleanup(event.remove, self.engine, "before_cursor_execute", fail_insert)
        response = self.client.post(self.path + "/actions", json=CONFIRM)
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("private", response.text)
        self.assertEqual(self.client.get(self.path).json(), original)
        self.assertEqual(self.client.get(PATH).json()[0]["version"], 1)
        self.assertEqual(self.client.post(PATH, json=REQUEST).status_code, 503)
        self.assertEqual(len(self.client.get(PATH).json()), 1)

    def test_one_winner_for_concurrent_writers(self):
        self.create()
        start = Barrier(2, timeout=10)

        def submit(kind):
            with TestClient(app) as client:
                start.wait()
                return client.post(self.path + "/actions", json={**CONFIRM, "kind": kind})

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(submit, ("confirm", "exclude")))
        self.assertCountEqual([r.status_code for r in results], [200, 409])
        winner = next(r.json() for r in results if r.status_code == 200)
        self.assertEqual(self.client.get(self.path).json(), winner)
        self.assertEqual(len(winner["history"]), 2)
        self.assertEqual(self.client.post(self.path + "/actions", json=CONFIRM).status_code, 409)

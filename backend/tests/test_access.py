import json
import os
from io import BytesIO
from unittest.mock import patch

from botocore.exceptions import ClientError
from docx import Document
from sqlalchemy import event, insert, select
from sqlalchemy.exc import OperationalError

from app.auth import current_user
from app.database import access_log, documents, members, projects, revisions
from app.main import app
from tests.test_projects import CONFIRM, ITEM, PATH, PROPOSAL, ProjectFixture


class SharedProjectTests(ProjectFixture):
    def setUp(self):
        super().setUp()
        self.original = self.create()
        self.access = self.path + "/access"
        self.actions = self.path + "/actions"
        self.briefs = self.path + "/briefs/"
        self.creator = self.owner

    def grant(self, role):
        self.owner = self.creator
        response = self.client.post(self.access, json={"subject": "member", "role": role})
        self.assertEqual(response.status_code, 200)
        self.owner = "member"
        return response.json()["members"]

    def test_membership_lifecycle_and_audit(self):
        self.assertEqual(self.grant("viewer"), [{"subject": "member", "role": "viewer"}])
        self.assertEqual(self.client.get("/api/v1/me").json()["subject"], "member")
        self.assertEqual(len(self.client.get(PATH).json()), 1)
        self.assertEqual(self.client.get(self.path).json(), self.original)
        self.assertEqual(self.client.get(self.access).json()["members"], [])
        self.assertEqual(self.client.post(self.access, json={"subject": "member", "role": "client"}).status_code, 403)
        self.assertEqual(self.client.post(self.actions, json=CONFIRM).status_code, 403)
        self.provider.criterion.assert_not_awaited()
        self.grant("manager")
        self.assertEqual(self.grant(None), [])
        for path in (self.access, self.path, self.briefs + "1"):
            self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.get(PATH).json(), [])
        with self.engine.connect() as db:
            rows = db.execute(select(access_log).order_by(access_log.c.id)).all()
        self.assertEqual([(r.previous_role, r.role) for r in rows],
                         [(None, "viewer"), ("viewer", "manager"), ("manager", None)])
        self.assertTrue(all(r.actor == self.creator and r.subject == "member" for r in rows))

    def test_grants_reject_owner_and_spoofed_fields(self):
        for data in ({"subject": self.creator, "role": None}, {"subject": "other", "role": "owner"},
                     {"subject": "x", "role": "viewer", "actor": "x"}, {"subject": " ", "role": None}):
            self.assertEqual(self.client.post(self.access, json=data).status_code, 422)
        app.dependency_overrides.pop(current_user)
        for path in (self.access, self.briefs + "1", "/api/v1/me"):
            self.assertEqual(self.client.get(path).status_code, 401)

    def test_decisions_are_limited_and_attributed(self):
        def act(kind, version, **extra):
            return self.client.post(self.actions, json=dict(kind=kind, index=0, version=version, **extra))
        self.grant("manager")
        self.assertEqual(act("confirm", 1).status_code, 403)
        self.assertEqual(act("edit", 1, text="Show available inventory.").status_code, 200)
        self.grant("client")
        self.assertEqual(act("exclude", 2).status_code, 403)
        self.assertEqual(act("confirm", 2).status_code, 200)
        self.grant("developer")
        self.assertEqual(act("approve", 3).status_code, 403)
        self.assertEqual(act("propose", 3, text="Display one available item.").status_code, 200)
        self.grant("client")
        history = act("approve", 4).json()["history"]
        self.assertEqual(len(history), 5)
        self.assertTrue(all(r["actor"] == "member" for r in history[1:]))

    def test_developer_review_and_client_follow_up(self):
        def act(kind, version, text=None, index=0):
            body = dict(kind=kind, index=index, version=version)
            if text is not None:
                body["text"] = text
            return self.client.post(self.actions, json=body)

        self.grant("developer")
        self.assertEqual(act("ask", 1, "Who can see the catalog?").status_code, 200)
        self.assertEqual(act("acceptAnswer", 2).status_code, 422)
        self.assertEqual(act("answer", 2, "Members").status_code, 403)
        self.owner = self.creator
        self.assertEqual(act("answer", 2, "Members").status_code, 200)
        self.grant("client")
        self.assertEqual(act("acceptAnswer", 3).status_code, 403)
        self.grant("developer")
        self.assertEqual(act("followUp", 3, "Which members?").status_code, 200)
        self.assertEqual(act("followUp", 4, "Which members?").status_code, 422)
        self.assertEqual(act("acceptAnswer", 3).status_code, 409)
        self.grant("client")
        self.assertEqual(act("answer", 4, "Active members", 1).status_code, 200)
        self.grant("developer")
        history = act("acceptAnswer", 5, index=1).json()["history"]
        self.assertEqual(len(history), 6)
        reply = history[-1]["questions"][1]
        self.assertEqual((reply["parent"], reply["askedVersion"], reply["answeredVersion"]), (0, 4, 5))
        self.assertEqual((reply["acceptedBy"], reply["acceptedVersion"]), ("member", 6))
        self.assertNotIn("acceptedBy", history[4]["questions"][1])
        self.assertEqual(act("acceptAnswer", 6, index=1).status_code, 422)

    def test_revoked_during_generation(self):
        self.grant("client")
        async def revoke(requirement):
            self.grant(None)
            return json.dumps(PROPOSAL)
        self.provider.criterion.side_effect = revoke
        self.assertEqual(self.client.post(self.actions, json=CONFIRM).status_code, 404)
        self.owner = self.creator
        self.assertEqual(self.client.get(self.path).json(), self.original)

    @patch.dict(os.environ, SCRAMBLER_BUCKET="test-bucket")
    @patch("app.documents.s3")
    def test_selected_archived_revision_and_read_permissions(self, client):
        storage = client.return_value
        storage.get_object.side_effect = lambda **kwargs: {
            "Body": BytesIO(storage.put_object.call_args.kwargs["Body"])
        }
        self.client.post(self.actions, json=CONFIRM)
        self.client.post(self.actions, json=dict(CONFIRM, kind="approve", version=2))
        self.assertEqual(self.client.post(self.briefs + "4").status_code, 404)
        self.assertEqual(self.client.get(self.briefs + "2").status_code, 404)
        self.grant("manager")
        url = self.briefs + "2"
        response = self.client.post(url)
        self.assertEqual(response.status_code, 200)
        paragraphs = [p.text for p in Document(BytesIO(response.content)).paragraphs]
        for expected in (ITEM["text"], PROPOSAL["text"], "Proposed criteria"):
            self.assertIn(expected, paragraphs)
        self.assertNotIn("Approved acceptance criteria", paragraphs)
        self.assertEqual(self.client.post(url).content, response.content)
        storage.put_object.assert_called_once()
        args = storage.put_object.call_args.kwargs
        self.assertEqual(args["IfNoneMatch"], "*")
        self.assertRegex(args["Key"], rf'^briefs/{self.original["id"]}/v2/[0-9a-f]{{64}}\.docx$')
        with self.engine.connect() as db:
            ref = db.execute(select(documents)).one()
            self.assertEqual((ref.actor, ref.version, ref.object_key), ("member", 2, args["Key"]))
        self.grant("viewer")
        self.assertEqual(self.client.post(url).status_code, 403)
        self.assertEqual(self.client.get(url).content, response.content)
        self.grant(None)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(storage.get_object.call_count, 3)

    @patch.dict(os.environ, SCRAMBLER_BUCKET="test-bucket")
    @patch("app.documents.s3")
    def test_storage_failure_is_redacted_and_retryable(self, client):
        storage = client.return_value
        storage.put_object.side_effect = [
            ClientError({"Error": {"Message": "private"}, "ResponseMetadata": {"HTTPStatusCode": 500}}, "PutObject"),
            ClientError({"ResponseMetadata": {"HTTPStatusCode": 412}}, "PutObject"),
        ]
        url = self.briefs + "1"
        response = self.client.post(url)
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("private", response.text)
        self.assertEqual(self.client.get(url).status_code, 404)
        storage.get_object.return_value = {"Body": BytesIO(b"previous")}
        self.assertEqual(self.client.post(url).content, b"previous")

    def test_health_and_log_privacy(self):
        self.assertEqual(self.client.get("/healthz").status_code, 200)
        with patch("app.main.get_engine", return_value=self.engine):
            self.assertEqual(self.client.get("/readyz").status_code, 200)
        with self.assertLogs("uvicorn.error", level="INFO") as logs:
            self.client.get(self.path + "?code=secret")
        self.assertIn("/projects/{project_id}", logs.output[0])
        for value in ("secret", self.original["id"], self.creator):
            self.assertNotIn(value, logs.output[0])

    def test_database_failure_disables_readiness_but_keeps_liveness(self):
        with patch("app.main.get_engine") as engine, self.assertLogs("uvicorn.error") as logs:
            engine.return_value.connect.side_effect = OperationalError(None, None, OSError("private"))
            self.assertEqual(self.client.get("/healthz").status_code, 200)
            engine.assert_not_called()
            response = self.client.get("/readyz")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"detail": "Project storage unavailable."})
        entry = json.loads(logs.records[-1].getMessage())
        self.assertEqual((entry["route"], entry["status"]), ("/readyz", 503))
        self.assertNotIn("private", logs.output[-1])

    def test_delete_project_removes_database_records_for_owner_only(self):
        project_id = self.original["id"]
        if self.engine.dialect.name == "sqlite":
            def enable_foreign_keys(dbapi_connection, connection_record):
                cursor = dbapi_connection.cursor()
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.close()
            event.listen(self.engine, "connect", enable_foreign_keys)
            self.addCleanup(event.remove, self.engine, "connect", enable_foreign_keys)
        # Keep a second project to verify deletion is scoped to the target ID.
        other = self.create()
        self.path = PATH + "/" + project_id
        self.access = self.path + "/access"
        self.actions = self.path + "/actions"

        # Add a revision, member access log entry, and archived document row.
        self.assertEqual(self.client.post(self.actions, json=CONFIRM).status_code, 200)
        self.grant("viewer")
        with self.engine.begin() as db:
            db.execute(insert(documents).values(
                project_id=project_id, version=1, format="docx", bucket="test-bucket",
                object_key=f"briefs/{project_id}/v1/sample.docx", actor=self.creator,
                time=other["history"][0]["time"],
            ))

        # Non-owner members cannot delete.
        for role in ("viewer", "developer", "manager", "client"):
            self.grant(role)
            self.assertEqual(self.client.delete(self.path).status_code, 403)

        # Unrelated user and unknown ID return 404.
        self.owner = "stranger"
        self.assertEqual(self.client.delete(self.path).status_code, 404)
        self.assertEqual(self.client.delete(PATH + "/unknown").status_code, 404)

        # Unauthenticated caller returns 401.
        app.dependency_overrides.pop(current_user)
        self.assertEqual(self.client.delete(self.path).status_code, 401)
        app.dependency_overrides[current_user] = lambda: self.creator
        self.owner = self.creator

        # Owner deletes successfully and all dependent rows are removed.
        response = self.client.delete(self.path)
        self.assertEqual(response.status_code, 204)
        self.assertEqual(self.client.get(self.path).status_code, 404)
        self.assertEqual([p["id"] for p in self.client.get(PATH).json()], [other["id"]])

        with self.engine.connect() as db:
            for table, column in (
                (documents, documents.c.project_id),
                (access_log, access_log.c.project_id),
                (members, members.c.project_id),
                (revisions, revisions.c.project_id),
                (projects, projects.c.id),
            ):
                self.assertEqual(db.execute(select(table).where(column == project_id)).all(), [])
            self.assertEqual(len(db.execute(select(projects).where(projects.c.id == other["id"])).all()), 1)

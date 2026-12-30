"""Optional local PostgreSQL round trip. Run from backend with python -m tests.recovery."""
import os
import secrets
import subprocess
import time
import unittest

from sqlalchemy import create_engine, select
from sqlalchemy.engine import URL

from app.access import Grant, ProjectNotFound, project_access
from app.database import initialize, metadata
from app.documents import brief_document
from app.projects import ProjectRequest, create_project, get_project
from app.schemas import CriterionDraft, Review
from app.workflow import Action
from tests.test_archive_transport import local_bucket
from tests.test_projects import CONFIRM, ITEM, PROPOSAL, REQUEST


def docker(*args, **options):
    return subprocess.check_output(["docker", *args], text=True, **options).strip()


def snapshot(engine):
    with engine.connect() as db:
        return {table.name: db.execute(select(table).order_by(*table.primary_key)).all()
                for table in metadata.sorted_tables}


class RecoveryDrill(unittest.TestCase):
    def setUp(self):
        endpoint = os.getenv("DOCKER_HOST") or docker(
            "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
        if not endpoint.startswith(("npipe://", "unix://")):
            self.fail("Use a local Docker Desktop or Unix socket for this drill.")
        password = secrets.token_hex(24)
        container = docker(
            "run", "--pull=never", "--rm", "-d", "--tmpfs", "/var/lib/postgresql/data",
            "--publish", "127.0.0.1::5432", "-e", "POSTGRES_PASSWORD", "postgres:17-alpine",
            env={**os.environ, "POSTGRES_PASSWORD": password},
        )
        self.addCleanup(docker, "stop", "--time", "5", container)
        self.pg = lambda *args: docker("exec", container, *args)
        port = int(docker("port", container, "5432/tcp").split(":")[-1])
        deadline = time.monotonic() + 60
        while True:
            try:
                self.pg("pg_isready", "-h", "127.0.0.1", "-U", "postgres")
                break
            except subprocess.CalledProcessError:
                if time.monotonic() >= deadline:
                    self.fail("Local database failed to start.")
                time.sleep(1)

        def database(name):
            self.pg("createdb", "-U", "postgres", name)
            url = URL.create("postgresql+psycopg", username="postgres", password=password,
                             host="127.0.0.1", port=port, database=name)
            engine = create_engine(url, hide_parameters=True)
            self.addCleanup(engine.dispose)
            return engine

        self.source = database("synthetic")
        self.target = database("restored")
        initialize(self.source)

    def test_restore(self):
        with local_bucket() as (_, requests):
            draft = Review.model_validate({"items": [ITEM], "questions": []})
            pid = create_project(self.source, "owner", ProjectRequest(**REQUEST), draft).id
            for subject, role in [("client", "client"), ("manager", "manager"),
                                  ("former", "viewer"), ("former", None)]:
                project_access(self.source, pid, "owner", Grant(subject=subject, role=role))
            get_project(self.source, "client", pid, Action(**CONFIRM), CriterionDraft(**PROPOSAL))
            approved = get_project(self.source, "client", pid, Action(version=2, kind="approve", index=0))
            archive = brief_document(self.source, pid, "manager", 2, archive=True)
            before = snapshot(self.source)
            self.assertEqual({name: len(rows) for name, rows in before.items()}, {
                "projects": 1, "revisions": 3, "project_members": 2, "project_access_log": 4,
                "documents": 1,
            })
            dump = "/var/lib/postgresql/data/synthetic.dump"
            self.pg("pg_dump", "-U", "postgres", "-Fc", "-f", dump, "synthetic")
            self.pg("pg_restore", "-U", "postgres", "-d", "restored", "--exit-on-error", dump)
            self.assertEqual(before, snapshot(self.target))
            self.assertEqual(approved, get_project(self.target, "client", pid))
            self.assertEqual(brief_document(self.target, pid, "client", 2, archive=False), archive)
            with self.assertRaises(ProjectNotFound):
                brief_document(self.target, pid, "former", 2, archive=False)
            self.assertEqual([method for method, *_ in requests], ["PUT", "GET", "GET"])
            # A fresh insert also exercises the restored audit sequence.
            project_access(self.target, pid, "owner", Grant(subject="manager", role=None))
            with self.assertRaises(ProjectNotFound):
                get_project(self.target, "manager", pid)
            print("Verified 3 revisions, active and revoked roles, audit, and archived v2 on",
                  self.pg("psql", "-U", "postgres", "-Atc", "show server_version"))


if __name__ == "__main__":
    unittest.main(verbosity=2)

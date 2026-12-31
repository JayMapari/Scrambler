"""Exercise the SDK's actual HTTP requests without using AWS or model credentials."""
import json
import os
from contextlib import closing, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from threading import Thread
from unittest.mock import patch

import boto3
from docx import Document
from sqlalchemy import select

from app.database import documents
from app.documents import DOCX, s3
from tests.test_projects import ITEM, ProjectFixture


@contextmanager
def local_bucket():
    """Serve just the subset of S3 needed for an immutable brief and its retry."""
    objects = {}
    requests = []

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def reply(self, status, data=b""):
            requests.append((self.command, self.path, status))
            self.send_response(status)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_PUT(self):
            data = self.rfile.read(int(self.headers["Content-Length"]))
            if (self.headers.get("If-None-Match") != "*"
                    or self.headers.get("x-amz-server-side-encryption") != "AES256"
                    or self.headers.get("Content-Type") != DOCX):
                self.reply(400)
            elif self.path in objects:
                self.reply(412)
            else:
                objects[self.path] = data
                self.reply(200)

        def do_GET(self):
            if self.path in objects:
                self.reply(200, objects[self.path])
            else:
                self.reply(404, b"<Error><Code>NoSuchKey</Code></Error>")

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        endpoint = f"http://127.0.0.1:{server.server_port}"
        settings = {
            **{k: v for k, v in os.environ.items() if not k.upper().startswith("AWS_")},
            "SCRAMBLER_BUCKET": "synthetic-briefs",
            "AWS_ENDPOINT_URL_S3": endpoint,
            "AWS_DEFAULT_REGION": "us-east-1",
            "AWS_ACCESS_KEY_ID": "synthetic",
            "AWS_SECRET_ACCESS_KEY": "fixture-only",
            "AWS_CONFIG_FILE": os.devnull,
            "AWS_SHARED_CREDENTIALS_FILE": os.devnull,
            "AWS_EC2_METADATA_DISABLED": "true",
            "NO_PROXY": "127.0.0.1",
        }
        with patch.dict(os.environ, settings, clear=True), patch.object(boto3, "DEFAULT_SESSION", None):
            s3.cache_clear()
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with closing(s3()) as client:
                    if client.meta.endpoint_url != endpoint:
                        raise RuntimeError("Refusing to use a non-fixture S3 endpoint")
                    yield objects, requests
            finally:
                s3.cache_clear()
                server.shutdown()
                thread.join()


class ArchiveTransportTests(ProjectFixture):
    def test_conditional_retry_after_missing_reference(self):
        project = self.create()
        url = self.path + "/briefs/1"
        with local_bucket() as (objects, requests):
            original = self.client.post(url)
            self.assertEqual(original.status_code, 200)
            path, = objects
            self.assertTrue(path.startswith(f'/synthetic-briefs/briefs/{project["id"]}/v1/'))
            self.assertEqual(original.content, objects[path])
            paragraphs = [p.text for p in Document(BytesIO(original.content)).paragraphs]
            self.assertIn("Confirmed requirements", paragraphs)
            self.assertIn(ITEM["text"], paragraphs)
            # Recreate the state after a successful PUT followed by a failed SQL commit.
            with self.engine.begin() as db:
                db.execute(documents.delete().where(documents.c.project_id == project["id"]))
            self.assertEqual(self.client.post(url).content, original.content)
            self.assertEqual(self.client.get(url).content, original.content)
            self.assertEqual(requests, [
                ("PUT", path, 200), ("GET", path, 200), ("PUT", path, 412),
                ("GET", path, 200), ("GET", path, 200),
            ])
            with self.engine.connect() as db:
                ref = db.execute(select(documents)).one()
                self.assertEqual(path, f"/{ref.bucket}/{ref.object_key}")

    def test_missing_object_returns_redacted_monitored_failure(self):
        project = self.create()
        url = self.path + "/briefs/1"
        with local_bucket() as (objects, requests):
            self.assertEqual(self.client.post(url).status_code, 200)
            objects.clear()
            with self.assertLogs("uvicorn.error", level="INFO") as logs:
                response = self.client.get(url + "?code=private")
            self.assertEqual(requests[-1][2], 404)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json(), {"detail": "Document storage unavailable."})
            record = json.loads(logs.records[-1].getMessage())
            self.assertEqual(record["route"], "/api/v1/projects/{project_id}/briefs/{version}")
            self.assertEqual(record["status"], 503)
            self.assertGreaterEqual(record["duration_ms"], 0)
            for value in (project["id"], "private", "synthetic-briefs"):
                self.assertNotIn(value, logs.output[-1])

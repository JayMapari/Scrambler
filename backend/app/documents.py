"""Archive the selected stored revision. No client-supplied bytes, keys or URLs."""
import hashlib
import json
import os
import re
from contextlib import closing
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from docx import Document
from fastapi import HTTPException
from sqlalchemy import Engine, insert, select

from .access import require_access
from .database import documents, projects, revisions

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@lru_cache(maxsize=1)
def s3():
    return boto3.client("s3", config=Config(
        connect_timeout=3, read_timeout=10, retries={"total_max_attempts": 2},
    ))


_ATTACHMENT_HEADER = re.compile(r"^\[([^\[\]\r\n]+\.(?:pdf|png|jpe?g|webp))\]$", re.IGNORECASE)


def _summarize_source(source: str) -> list[str]:
    typed_lines: list[str] = []
    filenames: list[str] = []
    in_attachment = False
    for line in source.splitlines():
        match = _ATTACHMENT_HEADER.match(line.strip())
        if match:
            filenames.append(match.group(1))
            in_attachment = True
            continue
        if not in_attachment:
            typed_lines.append(line)
    if not filenames:
        return [source]
    result: list[str] = []
    typed = "\n".join(typed_lines).strip()
    if typed:
        result.append(typed)
    if len(filenames) == 1:
        result.append(filenames[0])
    else:
        result.extend(f"{index}. {name}" for index, name in enumerate(filenames, 1))
    return result


def _numbered(values: list[str]) -> list[str]:
    return [f"{index}. {value}" for index, value in enumerate(values, 1)]


def render(name: str, source: str, version: int, snapshot: dict) -> bytes:
    doc = Document()
    doc.add_heading(f"{name} — Project brief v{version}", 0)
    items, questions = snapshot["items"], snapshot["questions"]

    def section(title, lines):
        if lines:
            doc.add_heading(title, 1)
            for line in lines:
                doc.add_paragraph(line)

    def by_status(status):
        return [i["text"] for i in items if i["status"] == status]

    section("Confirmed requirements", by_status("Confirmed"))
    for status, title in [("Approved", "Approved acceptance criteria"),
                          ("Proposed", "Proposed criteria"), ("Rejected", "Rejected criteria")]:
        section(title, [i["criterion"]["text"] for i in items
                        if i.get("criterion", {}).get("status") == status])
    section("Needs review", _numbered(by_status("Needs review")))
    section("Ambiguous", _numbered(by_status("Ambiguous")))
    section("Conflicting", _numbered(by_status("Conflicting")))
    section("Open questions", _numbered([q["prompt"] for q in questions if not q.get("answer")]))
    section("Excluded from scope", by_status("Excluded"))
    section("Unmentioned suggestions", by_status("Unmentioned"))
    section("Unconfirmed assumptions", by_status("Assumed"))
    section("Clarifications", _numbered([q["prompt"] + "\n" + q["answer"].strip() for q in questions if q.get("answer")]))
    section("Source description", _summarize_source(source))
    buffer = BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


def brief_document(engine: Engine, project_id: str, actor: str, version: int, *, archive: bool) -> bytes:
    lookup = select(documents).where(
        documents.c.project_id == project_id, documents.c.version == version,
        documents.c.format == "docx",
    )
    with engine.connect() as db:
        require_access(db, project_id, actor, "archive" if archive else None)
        bucket = os.getenv("SCRAMBLER_BUCKET", "").strip()
        if not bucket:
            raise HTTPException(503, "Document storage is not configured.")
        existing = db.execute(lookup).first()
        if not existing:
            if not archive:
                raise HTTPException(404, "No archived brief for this version.")
            row = db.execute(select(projects.c.name, projects.c.source, revisions.c.snapshot)
                             .join(revisions).where(projects.c.id == project_id,
                                                    revisions.c.version == version)).first()
            if not row:
                raise HTTPException(404, "Revision not found.")

    prefix = f"briefs/{project_id}/v{version}/"
    try:
        if existing:
            key = existing.object_key
            if existing.bucket != bucket or not key.startswith(prefix):
                raise HTTPException(503, "Document location unavailable.")
        else:
            # A point-in-time database restore can reuse version numbers.
            # Bind the key to the exact saved content, independent of DOCX timestamps.
            identity = json.dumps([row.name, row.source, row.snapshot], sort_keys=True)
            key = prefix + hashlib.sha256(identity.encode()).hexdigest() + ".docx"
            body = render(row.name, row.source, version, row.snapshot)
            # Never overwrite an archived revision. Retrying after a lost DB
            # commit or another writer's success can safely adopt the same key.
            try:
                s3().put_object(Bucket=bucket, Key=key, Body=body, ContentType=DOCX,
                                ServerSideEncryption="AES256", IfNoneMatch="*")
            except ClientError as exc:
                if exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode") != 412:
                    raise
        with closing(s3().get_object(Bucket=bucket, Key=key)["Body"]) as stream:
            data = stream.read()
        if not existing:
            with engine.begin() as db:
                require_access(db, project_id, actor, "archive", lock=True)
                if not db.execute(lookup).first():
                    db.execute(insert(documents).values(
                        project_id=project_id, version=version, format="docx", actor=actor,
                        time=datetime.now(timezone.utc).isoformat(), bucket=bucket, object_key=key,
                    ))
        return data
    except (BotoCoreError, ClientError, OSError, ValueError):
        raise HTTPException(503, "Document storage unavailable.") from None

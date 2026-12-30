"""Project-local grants. Only verified Cognito subjects identify users."""
import os
from datetime import datetime, timezone
from typing import Literal

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import Connection, Engine, delete, insert, or_, select

from .database import access_log, members, projects
from .schemas import NonBlank, StrictModel

Role = Literal["client", "manager", "developer", "viewer"]
ACTIONS = {
    "owner": ("answer", "edit", "propose", "confirm", "exclude", "approve", "reject", "undo", "archive"),
    "client": ("answer", "confirm", "approve", "reject"),
    "manager": ("edit", "propose", "exclude", "archive"),
    "developer": ("propose",),
    "viewer": (),
}


class Grant(StrictModel):
    subject: NonBlank = Field(max_length=128, pattern=r"^\S+$")
    role: Role | None


class ProjectNotFound(Exception):
    pass


def accessible(actor: str):
    shared = select(members.c.project_id).where(members.c.subject == actor)
    return or_(projects.c.owner == actor, projects.c.id.in_(shared))


def require_access(db: Connection, project_id: str, actor: str, action: str | None = None,
                   *, lock: bool = False) -> str:
    query = select(projects.c.owner).where(projects.c.id == project_id)
    if lock:
        # Grant changes and actions take the same lock, then read current grants.
        if db.dialect.name == "sqlite":
            db.exec_driver_sql("BEGIN IMMEDIATE")
        else:
            query = query.with_for_update()
    owner = db.scalar(query)
    if owner is None:
        raise ProjectNotFound
    role = "owner" if owner == actor else db.scalar(select(members.c.role).where(
        members.c.project_id == project_id, members.c.subject == actor
    ))
    if role not in ACTIONS:
        raise ProjectNotFound
    if action and action not in ACTIONS[role]:
        raise HTTPException(403, "This project role cannot perform that action.")
    return role


def project_access(engine: Engine, project_id: str, actor: str, grant: Grant | None = None) -> dict:
    with engine.begin() as db:
        role = require_access(db, project_id, actor, lock=grant is not None)
        scope = members.c.project_id == project_id
        if grant:
            if role != "owner":
                raise HTTPException(403, "Only the owner can manage access.")
            if grant.subject == actor:
                raise HTTPException(422, "The owner cannot be reassigned.")
            target = scope & (members.c.subject == grant.subject)
            previous = db.scalar(select(members.c.role).where(target))
            if previous != grant.role:
                db.execute(delete(members).where(target))
                if grant.role:
                    db.execute(insert(members).values(project_id=project_id, **grant.model_dump()))
                db.execute(insert(access_log).values(
                    project_id=project_id, actor=actor, previous_role=previous,
                    time=datetime.now(timezone.utc).isoformat(), **grant.model_dump(),
                ))
        roster = []
        if role == "owner":
            rows = db.execute(select(members.c.subject, members.c.role)
                              .where(scope).order_by(members.c.subject))
            roster = [dict(row) for row in rows.mappings()]
        return {"role": role, "subject": actor, "actions": ACTIONS[role], "members": roster,
                "archiveEnabled": bool(os.getenv("SCRAMBLER_BUCKET", "").strip())}

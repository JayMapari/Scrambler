from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import Engine, and_, delete, func, insert, select, update

from .access import ProjectNotFound, accessible, require_access
from .database import access_log, documents, members, projects, revisions
from .schemas import AnalysisRequest, CriterionDraft, Index, NonBlank, Review, StrictModel
from .workflow import Action, confirmation_target, confirmation_targets, revise


class ProjectRequest(AnalysisRequest):
    name: NonBlank = Field(max_length=80)


class Summary(StrictModel):
    id: str
    name: str
    version: int
    time: str
    display_version: int = 1


class Criterion(StrictModel):
    text: str
    status: Literal["Proposed", "Approved", "Rejected"]


class SavedItem(StrictModel):
    text: str
    source: str
    category: Literal["Functional", "Non-functional", "Constraint"]
    status: Literal["Needs review", "Ambiguous", "Conflicting", "Excluded", "Unmentioned", "Assumed", "Confirmed"]
    criterion: Criterion | None = None


class Assessment(StrictModel):
    result: Literal["Valid", "Ambiguous", "Missing", "Conflict"]
    reason: NonBlank
    version: int


class SavedQuestion(StrictModel):
    item: Index
    prompt: str
    type: Literal["Missing", "Ambiguous", "Conflict"]
    related: Index | None = None
    followUp: str | None = None
    answer: str | None = None
    parent: Index | None = None
    askedVersion: int | None = None
    askedBy: str | None = None
    answeredVersion: int | None = None
    answeredBy: str | None = None
    acceptedVersion: int | None = None
    acceptedBy: str | None = None
    assessment: Assessment | None = None
    generated: bool | None = None


class ClientUpdate(StrictModel):
    version: int
    text: NonBlank


class Revision(StrictModel):
    actor: str
    time: str
    change: str
    before: str
    after: str
    items: list[SavedItem]
    questions: list[SavedQuestion]
    updates: list[ClientUpdate] | None = None


class Project(StrictModel):
    id: str
    name: str
    source: str
    history: list[Revision]


class StaleVersion(Exception):
    pass


def list_projects(engine: Engine, actor: str) -> list[Summary]:
    reviews = (
        select(
            revisions.c.project_id,
            func.count().label("review_count"),
        )
        .where(revisions.c.snapshot["change"].as_string() == "Requirements reviewed")
        .group_by(revisions.c.project_id)
        .subquery()
    )
    query = (
        select(
            projects.c.id,
            projects.c.name,
            projects.c.version,
            revisions.c.time,
            (func.coalesce(reviews.c.review_count, 0) + 1).label("display_version"),
        )
        .join(revisions, and_(
            projects.c.id == revisions.c.project_id, projects.c.version == revisions.c.version
        ))
        .outerjoin(reviews, projects.c.id == reviews.c.project_id)
        .where(accessible(actor))
        .order_by(revisions.c.time.desc(), projects.c.id)
    )
    with engine.connect() as db:
        return [Summary(**row) for row in db.execute(query).mappings()]


def create_project(engine: Engine, owner: str, request: ProjectRequest, draft: Review) -> Project:
    initial = Revision(
        **draft.model_dump(exclude_none=True),
        actor=owner, time=datetime.now(timezone.utc).isoformat(),
        change="Created project", before="", after=request.source,
    )
    project = Project(
        id=str(uuid4()), name=request.name.strip(), source=request.source, history=[initial]
    )
    with engine.begin() as db:
        db.execute(insert(projects).values(
            id=project.id, owner=owner, name=project.name, source=project.source, version=1
        ))
        db.execute(insert(revisions).values(
            project_id=project.id, version=1, time=initial.time,
            snapshot=initial.model_dump(exclude_none=True),
        ))
    return project


def read_snapshot(engine: Engine, actor: str, project_id: str, action: Action) -> dict:
    # Never hold a transaction open while waiting for the provider. The write
    # below must still claim this same version after generation succeeds.
    query = (
        select(projects.c.version, revisions.c.snapshot)
        .join(revisions, and_(
            projects.c.id == revisions.c.project_id, projects.c.version == revisions.c.version
        ))
        .where(projects.c.id == project_id, accessible(actor))
    )
    with engine.connect() as db:
        require_access(db, project_id, actor, action.kind)
        row = db.execute(query).first()
    if row is None:
        raise ProjectNotFound
    if row.version != action.version:
        raise StaleVersion
    return row.snapshot


def read_target(engine: Engine, actor: str, project_id: str, action: Action) -> str:
    return confirmation_target(read_snapshot(engine, actor, project_id, action), action.index)


def read_targets(engine: Engine, actor: str, project_id: str, action: Action) -> list[tuple[int, str]]:
    return confirmation_targets(read_snapshot(engine, actor, project_id, action))


def get_project(engine: Engine, actor: str, project_id: str, action: Action | None = None,
                proposal: CriterionDraft | None = None, reviewed: Revision | None = None,
                proposals: dict[int, CriterionDraft] | None = None) -> Project:
    visible = and_(projects.c.id == project_id, accessible(actor))
    with engine.begin() as db:
        if action:
            require_access(db, project_id, actor, action.kind, lock=True)
            # Claim the version before reading. A rejected action or insert rolls back
            # this update, and competing writers recheck the version after waiting.
            claim = update(projects).where(visible, projects.c.version == action.version)
            result = db.execute(claim.values(version=projects.c.version + 1))
            if result.rowcount != 1:
                raise StaleVersion

        query = (
            select(projects.c.name, projects.c.source, revisions.c.snapshot)
            .join(revisions)
            .where(visible)
            .order_by(revisions.c.version)
        )
        rows = db.execute(query).all()
        if not rows:
            raise ProjectNotFound
        history = [row.snapshot for row in rows]
        if action:
            previous = history[-2] if len(history) > 1 else None
            if action.kind == "revise":
                if reviewed is None:
                    raise ValueError("Review required")
                revision = reviewed
            else:
                revision = Revision.model_validate(
                    revise(history[-1], action, actor, proposal, previous, proposals=proposals)
                )
            snapshot = revision.model_dump(exclude_none=True)
            db.execute(insert(revisions).values(
                project_id=project_id, version=action.version + 1, time=revision.time,
                snapshot=snapshot,
            ))
            history.append(snapshot)
        return Project(id=project_id, name=rows[0].name, source=rows[0].source, history=history)


def delete_project(engine: Engine, actor: str, project_id: str) -> None:
    with engine.begin() as db:
        role = require_access(db, project_id, actor, lock=True)
        if role != "owner":
            raise HTTPException(403, "Only the owner can delete a project.")
        for table in (documents, access_log, members, revisions):
            db.execute(delete(table).where(table.c.project_id == project_id))
        db.execute(delete(projects).where(projects.c.id == project_id))

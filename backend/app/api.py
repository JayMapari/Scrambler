import asyncio
import os
from collections.abc import Awaitable
from typing import Annotated, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import Engine

from .access import Grant, project_access
from .attachments import MIME_TYPES, read_attachment
from .auth import auth_engine, bearer, current_user
from .database import get_engine
from .documents import DOCX, brief_document
from .gemini import get_provider
from .local_auth import (
    AuthSession, AuthUser, LoginRequest, SignupRequest,
    get_local_user, local_auth_enabled, login_user, logout_token, signup_user,
)
from .projects import (
    Project, ProjectRequest, Revision, StaleVersion, Summary,
    create_project, delete_project, get_project, list_projects, read_snapshot, read_target, read_targets,
)
from .schemas import AnalysisRequest, CriterionDraft, CriterionRequest, ExtractedText, FollowUpDraft, Review
from .service import (AnalysisFailed, Provider, ProviderUnavailable, UnreadableAttachment,
                      analyze, draft_criterion, draft_follow_up, extract_text)
from .workflow import Action
from .version_review import BrowserReview, review_version

router = APIRouter(prefix="/api/v1")
Actor = Annotated[str, Depends(current_user)]
Storage = Annotated[Engine, Depends(get_engine)]
Analyzer = Annotated[Provider, Depends(get_provider)]


def authorize_analysis(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    engine: Annotated[Engine | None, Depends(auth_engine)] = None,
) -> None:
    if os.getenv("SCRAMBLER_PREVIEW") == "1" and not os.getenv("COGNITO_ISSUER"):
        return
    current_user(credentials, engine)


@router.get("/auth/config")
def auth_config() -> dict[str, bool]:
    cognito = os.getenv("COGNITO_ISSUER", "").startswith("https://") and bool(os.getenv("COGNITO_CLIENT_ID"))
    return {"local": local_auth_enabled(), "cognito": cognito}


@router.post("/auth/signup", status_code=201)
async def signup(request: SignupRequest, engine: Storage) -> AuthSession:
    return await run_in_threadpool(signup_user, engine, request)


@router.post("/auth/login")
async def login(request: LoginRequest, engine: Storage) -> AuthSession:
    return await run_in_threadpool(login_user, engine, request)


@router.post("/auth/logout", status_code=204, response_class=Response)
async def logout(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    engine: Annotated[Engine | None, Depends(auth_engine)],
) -> Response:
    if engine is not None and credentials is not None:
        await run_in_threadpool(logout_token, engine, credentials.credentials)
    return Response(status_code=204)


@router.get("/auth/me")
def auth_me(actor: Actor, engine: Storage) -> AuthUser:
    user = get_local_user(engine, actor)
    if user is None:
        raise HTTPException(404, "Account profile unavailable.")
    return user


@router.post(
    "/analysis",
    dependencies=[Depends(authorize_analysis)],
    response_model_exclude_none=True,
    responses={
        422: {"description": "Invalid request"},
        502: {"description": "Invalid draft or upstream failure"},
        503: {"description": "Provider unavailable"},
        504: {"description": "Provider timeout"},
    },
)
async def analysis(request: AnalysisRequest, provider: Analyzer) -> Review:
    return await validated_draft(analyze(request.source, provider))


@router.post(
    "/analysis/extract",
    dependencies=[Depends(authorize_analysis)],
    openapi_extra={"requestBody": {
        "required": True,
        "description": "One raw image or PDF, up to 8 MiB.",
        "content": {mime: {"schema": {"type": "string", "format": "binary"}}
                    for mime in sorted(MIME_TYPES)},
    }},
    responses={
        413: {"description": "Attachment exceeds 8 MiB"},
        415: {"description": "Unsupported file type"},
        422: {"description": "Invalid file or unreadable content"},
    },
)
async def extract_attachment(request: Request, provider: Analyzer) -> ExtractedText:
    content, mime_type = await read_attachment(request)
    try:
        return await validated_draft(extract_text(content, mime_type, provider))
    except UnreadableAttachment:
        raise HTTPException(422, "Attachment has no readable content within the text limit.") from None


@router.post("/criterion", dependencies=[Depends(authorize_analysis)])
async def criterion(request: CriterionRequest, provider: Analyzer) -> CriterionDraft:
    return await validated_draft(draft_criterion(request.requirement, provider))


@router.post("/analysis/follow-up", dependencies=[Depends(authorize_analysis)])
async def follow_up(request: AnalysisRequest, provider: Analyzer) -> FollowUpDraft:
    return await validated_draft(draft_follow_up(request.source, provider))


@router.post("/analysis/revision", dependencies=[Depends(authorize_analysis)], response_model_exclude_none=True)
async def review_browser_project(request: BrowserReview, provider: Analyzer) -> Revision:
    try:
        return await validated_draft(review_version(request.snapshot, request.version, request.snapshot.actor,
                                                    request.text, provider, mode=request.mode))
    except ValueError:
        raise HTTPException(422, "Invalid revision request.") from None


Draft = TypeVar("Draft", Review, CriterionDraft, ExtractedText, FollowUpDraft, Revision)


async def validated_draft(request: Awaitable[Draft]) -> Draft:
    try:
        return await request
    except ProviderUnavailable:
        raise HTTPException(503, "Analysis provider is not configured.") from None
    except TimeoutError:
        raise HTTPException(504, "Analysis timed out.") from None
    except AnalysisFailed:
        raise HTTPException(502, "Could not obtain a valid draft.") from None


@router.get("/me")
def me(actor: Actor) -> dict[str, str]:
    return {"subject": actor}


@router.get("/projects")
def summaries(actor: Actor, engine: Storage) -> list[Summary]:
    return list_projects(engine, actor)


@router.post("/projects", response_model_exclude_none=True)
async def create(
    request: ProjectRequest, actor: Actor, engine: Storage, provider: Analyzer
) -> Project:
    draft = await validated_draft(analyze(request.source, provider))
    return await run_in_threadpool(create_project, engine, actor, request, draft)


@router.get("/projects/{project_id}", response_model_exclude_none=True)
def read_project(project_id: str, actor: Actor, engine: Storage) -> Project:
    return get_project(engine, actor, project_id)


@router.delete(
    "/projects/{project_id}",
    status_code=204,
    response_class=Response,
    responses={
        403: {"description": "Only the owner can delete a project"},
        404: {"description": "Project not found"},
    },
)
def remove_project(project_id: str, actor: Actor, engine: Storage) -> Response:
    delete_project(engine, actor, project_id)
    return Response(status_code=204)


@router.post("/projects/{project_id}/actions", response_model_exclude_none=True)
async def apply_action(
    project_id: str, action: Action, actor: Actor, engine: Storage, provider: Analyzer
) -> Project:
    try:
        proposal = None
        if action.kind == "revise":
            snapshot = await run_in_threadpool(read_snapshot, engine, actor, project_id, action)
            reviewed = await validated_draft(review_version(Revision.model_validate(snapshot), action.version,
                                                            actor, action.text or "", provider,
                                                            mode=action.mode or "both"))
            return await run_in_threadpool(get_project, engine, actor, project_id, action, reviewed=reviewed)
        if action.kind == "confirmAll":
            targets = await run_in_threadpool(read_targets, engine, actor, project_id, action)
            semaphore = asyncio.Semaphore(3)

            async def draft_one(index: int, text: str) -> tuple[int, CriterionDraft]:
                async with semaphore:
                    return index, await validated_draft(draft_criterion(text, provider))

            proposals = dict(await asyncio.gather(*(draft_one(index, text) for index, text in targets)))
            return await run_in_threadpool(get_project, engine, actor, project_id, action, proposals=proposals)
        if action.kind == "confirm":
            requirement = await run_in_threadpool(read_target, engine, actor, project_id, action)
            proposal = await validated_draft(draft_criterion(requirement, provider))
        return await run_in_threadpool(get_project, engine, actor, project_id, action, proposal)
    except StaleVersion:
        raise HTTPException(409, "Version changed. Reload the project.") from None
    except ValueError:
        raise HTTPException(422, "Invalid project action.") from None


@router.get("/projects/{project_id}/access")
def access(project_id: str, actor: Actor, engine: Storage) -> dict:
    return project_access(engine, project_id, actor)


@router.post("/projects/{project_id}/access")
def share(project_id: str, grant: Grant, actor: Actor, engine: Storage) -> dict:
    return project_access(engine, project_id, actor, grant)


Version = Annotated[int, Path(ge=1, le=2147483647)]


def document_response(body: bytes, version: int) -> Response:
    return Response(body, media_type=DOCX, headers={
        "Content-Disposition": f'attachment; filename="brief-v{version}.docx"',
        "X-Content-Type-Options": "nosniff",
    })


@router.post("/projects/{project_id}/briefs/{version}", response_class=Response)
def archive_brief(project_id: str, version: Version, actor: Actor, engine: Storage) -> Response:
    return document_response(brief_document(engine, project_id, actor, version, archive=True), version)


@router.get("/projects/{project_id}/briefs/{version}", response_class=Response)
def download_brief(project_id: str, version: Version, actor: Actor, engine: Storage) -> Response:
    return document_response(brief_document(engine, project_id, actor, version, archive=False), version)

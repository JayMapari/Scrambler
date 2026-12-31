import json
import logging
import time

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy import select
from starlette.exceptions import HTTPException

from .api import router
from .access import ProjectNotFound
from .database import get_engine, projects, revisions, documents, members, access_log, users, sessions

app = FastAPI(title="Scrambler", version="1")
app.include_router(router)
logger = logging.getLogger("uvicorn.error")


@app.get("/healthz")
def health():
    return {"status": "ok"}


@app.get("/readyz")
def ready():
    with get_engine().connect() as db:
        for table in (projects, revisions, members, access_log, documents, users, sessions):
            db.execute(select(table).limit(0))
    return {"status": "ready"}


@app.middleware("http")
async def observe(request: Request, call_next):
    start = time.monotonic()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response
    finally:
        route = getattr(request.scope.get("route"), "path", "")
        if route.startswith("/api/") or status >= 500:
            logger.info(json.dumps({
                "route": route, "method": request.method, "status": status,
                "duration_ms": round(1000 * (time.monotonic() - start)),
            }))


@app.exception_handler(ProjectNotFound)
async def missing_project(request: Request, exc: ProjectNotFound) -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": "Project not found."})


@app.exception_handler(SQLAlchemyError)
async def storage_error(request: Request, exc: SQLAlchemyError) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": "Project storage unavailable."})


@app.exception_handler(400)
@app.exception_handler(RequestValidationError)
async def invalid_request(
    request: Request, exc: RequestValidationError | HTTPException
) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": "Invalid request."})

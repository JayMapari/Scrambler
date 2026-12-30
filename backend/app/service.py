import asyncio
import json
import logging
from collections.abc import Awaitable
from typing import Protocol

from pydantic import ValidationError

from .schemas import CriterionDraft, ExtractedText, MissingQuestion, Review, is_yes_no_prompt

logger = logging.getLogger("uvicorn.error")

_KNOWN_RULES = frozenset({
    "Suggestions must have an empty source",
    "Draft text must equal its source excerpt",
    "Omit absent followUp",
    "Invalid question target",
    "Invalid conflict pair",
    "Missing conflict question",
    "Missing ambiguity question",
    "Draft lacks valid source evidence",
    "Duplicate draft field",
})


class Provider(Protocol):
    async def generate(self, source: str) -> str: ...
    async def criterion(self, requirement: str) -> str: ...
    async def extract(self, content: bytes, mime_type: str) -> str: ...


class ProviderUnavailable(Exception):
    """The server lacks provider configuration."""


class AnalysisFailed(Exception):
    """The provider failed or its draft failed validation."""


class UnreadableAttachment(Exception):
    """Extraction did not yield readable text within the source limit."""


def _unique_fields(pairs: list[tuple[str, object]]) -> dict:
    fields = {}
    for key, value in pairs:
        if key in fields:
            raise ValueError("Duplicate draft field")
        fields[key] = value
    return fields


def _log_validation_error(stage: str, error: ValueError) -> None:
    if isinstance(error, ValidationError):
        issues = []
        for err in error.errors(include_input=False, include_url=False)[:5]:
            entry = {
                "loc": ".".join(str(part) for part in err.get("loc", ())),
                "type": err.get("type", ""),
            }
            msg = err.get("msg", "").removeprefix("Value error, ")
            if msg in _KNOWN_RULES:
                entry["rule"] = msg
            issues.append(entry)
        logger.warning(json.dumps({"event": "draft_invalid", "stage": stage, "issues": issues}))
        return
    msg = str(error)
    reason = msg if msg in _KNOWN_RULES else type(error).__name__
    logger.warning(json.dumps({"event": "draft_invalid", "stage": stage, "reason": reason}))


async def _response(request: Awaitable[str], stage: str) -> dict:
    try:
        async with asyncio.timeout(45):
            content = await request
        return json.loads(content, object_pairs_hook=_unique_fields)
    except (ProviderUnavailable, TimeoutError):
        raise
    except json.JSONDecodeError:
        logger.warning(json.dumps({"event": "draft_invalid", "stage": stage, "reason": "json_decode_error"}))
        raise AnalysisFailed from None
    except ValueError as exc:
        if str(exc) == "Duplicate draft field":
            logger.warning(json.dumps({"event": "draft_invalid", "stage": stage, "reason": "Duplicate draft field"}))
        else:
            logger.warning(json.dumps({"event": "provider_error", "stage": stage, "error": type(exc).__name__}))
        raise AnalysisFailed from None
    except Exception as exc:
        # Third-party exceptions and validation errors can contain private data.
        logger.warning(json.dumps({"event": "provider_error", "stage": stage, "error": type(exc).__name__}))
        raise AnalysisFailed from None


async def analyze(source: str, provider: Provider) -> Review:
    try:
        draft = Review.model_validate(await _response(provider.generate(source), "analysis"))
        excerpts = [item.source for item in draft.items if item.source]
        if not excerpts or any(excerpt not in source for excerpt in excerpts):
            raise ValueError("Draft lacks valid source evidence")
        questions = [
            MissingQuestion(type="Missing", item=q.item, prompt=q.prompt)
            if isinstance(q, MissingQuestion) and q.followUp and not is_yes_no_prompt(q.prompt, strict=True)
            else q
            for q in draft.questions
        ]
        return draft.model_copy(update={"questions": questions})
    except ValueError as exc:
        _log_validation_error("analysis", exc)
        raise AnalysisFailed from None


async def draft_criterion(requirement: str, provider: Provider) -> CriterionDraft:
    try:
        return CriterionDraft.model_validate(await _response(provider.criterion(requirement), "criterion"))
    except ValueError as exc:
        _log_validation_error("criterion", exc)
        raise AnalysisFailed from None


async def extract_text(content: bytes, mime_type: str, provider: Provider) -> ExtractedText:
    result = await _response(provider.extract(content, mime_type), "extract")
    try:
        return ExtractedText.model_validate(result)
    except ValueError as exc:
        _log_validation_error("extract", exc)
        raise UnreadableAttachment from None

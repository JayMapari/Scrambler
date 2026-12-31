import asyncio
import json
import logging
from collections.abc import Awaitable
from typing import Protocol

from pydantic import ValidationError

from .schemas import (
    ConflictQuestion, CriterionDraft, DraftQuestion, ExtractedText, FollowUpDraft,
    MissingQuestion, Review, is_implementation_detail_prompt, is_yes_no_prompt,
    normalize_question_prompt,
)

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
    async def follow_up(self, source: str) -> str: ...
    async def review_version(self, source: str) -> str: ...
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


def _filter_draft_questions(questions: list[DraftQuestion], stage: str) -> list[DraftQuestion]:
    # Reserve normalized prompts for Conflict/Ambiguous questions first so deduplication
    # never removes the anchor required for a Conflicting or Ambiguous item.
    reserved = {
        (q.item, q.related if isinstance(q, ConflictQuestion) else None, normalize_question_prompt(q.prompt))
        for q in questions
        if not isinstance(q, MissingQuestion)
    }
    seen_non_missing: set[tuple[str, int, int | None, str]] = set()
    seen_missing: set[tuple[int, str]] = set()
    kept: list[DraftQuestion] = []
    dropped_impl = 0
    dropped_dup = 0
    for q in questions:
        norm = normalize_question_prompt(q.prompt)
        if not isinstance(q, MissingQuestion):
            related = q.related if isinstance(q, ConflictQuestion) else None
            key = (q.type, q.item, related, norm)
            if key in seen_non_missing:
                dropped_dup += 1
                continue
            seen_non_missing.add(key)
            kept.append(q)
            continue
        if (q.item, None, norm) in reserved or (q.item, norm) in seen_missing:
            dropped_dup += 1
            continue
        if is_implementation_detail_prompt(q.prompt):
            dropped_impl += 1
            continue
        seen_missing.add((q.item, norm))
        if q.followUp and not is_yes_no_prompt(q.prompt, strict=True):
            q = MissingQuestion(type="Missing", item=q.item, prompt=q.prompt)
        kept.append(q)
    if dropped_impl:
        logger.warning(json.dumps({
            "event": "question_filtered", "stage": stage,
            "reason": "implementation_detail", "count": dropped_impl,
        }))
    if dropped_dup:
        logger.warning(json.dumps({
            "event": "question_filtered", "stage": stage,
            "reason": "duplicate", "count": dropped_dup,
        }))
    return kept


async def analyze(source: str, provider: Provider) -> Review:
    try:
        draft = Review.model_validate(await _response(provider.generate(source), "analysis"))
        excerpts = [item.source for item in draft.items if item.source]
        if not excerpts or any(excerpt not in source for excerpt in excerpts):
            raise ValueError("Draft lacks valid source evidence")
        questions = _filter_draft_questions(draft.questions, "analysis")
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


async def draft_follow_up(source: str, provider: Provider) -> FollowUpDraft:
    try:
        draft = FollowUpDraft.model_validate(await _response(provider.follow_up(source), "follow_up"))
        if draft.text.strip() and is_implementation_detail_prompt(draft.text):
            logger.warning(json.dumps({
                "event": "question_filtered", "stage": "follow_up",
                "reason": "implementation_detail", "count": 1,
            }))
            return FollowUpDraft(text="")
        return draft
    except ValueError as exc:
        _log_validation_error("follow_up", exc)
        raise AnalysisFailed from None


async def extract_text(content: bytes, mime_type: str, provider: Provider) -> ExtractedText:
    result = await _response(provider.extract(content, mime_type), "extract")
    try:
        return ExtractedText.model_validate(result)
    except ValueError as exc:
        _log_validation_error("extract", exc)
        raise UnreadableAttachment from None

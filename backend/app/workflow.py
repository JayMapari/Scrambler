"""Apply one explicit human action to a copy of the latest stored revision."""
from copy import deepcopy
from datetime import datetime, timezone
from typing import Literal, Self

from pydantic import Field, model_validator

from .schemas import CriterionDraft, Index, NonBlank, StrictModel, is_yes_no_prompt


class Action(StrictModel):
    version: int = Field(ge=1)
    index: Index | None = None
    kind: Literal["answer", "edit", "propose", "confirm", "exclude", "approve", "reject", "undo"]
    text: NonBlank | None = Field(default=None, max_length=16000)

    @model_validator(mode="after")
    def check_text(self) -> Self:
        if self.kind == "undo":
            if "index" in self.model_fields_set or "text" in self.model_fields_set:
                raise ValueError("Unexpected undo fields")
        elif self.index is None:
            raise ValueError("An action index is required")
        if self.kind in ("answer", "edit", "propose"):
            if self.text is None or (self.kind == "answer" and len(self.text) > 1000):
                raise ValueError("Invalid action text")
        elif "text" in self.model_fields_set:
            raise ValueError("Unexpected action text")
        return self


def _pending(questions: list, index: int) -> set[str]:
    return {q["type"] for q in questions
            if not q.get("answer") and index in (q["item"], q.get("related"))}


def _answer(draft: dict, index: int, text: str) -> tuple[str, str, str]:
    questions = draft["questions"]
    if index >= len(questions) or questions[index].get("answer"):
        raise ValueError("Question is not open")
    question = questions[index]
    if question.get("followUp") and is_yes_no_prompt(question["prompt"]):
        if text.lower() not in ("yes", "no"):
            raise ValueError("Expected yes or no")
        if text.lower() == "yes":
            questions.insert(index + 1, {
                "item": question["item"], "type": "Missing", "prompt": question["followUp"],
            })
    question["answer"] = text
    for target in (question["item"], question.get("related")):
        if target is None:
            continue
        item = draft["items"][target]
        item["text"] += "\n" + question["prompt"] + "\n" + text
        item.pop("criterion", None)
        pending = _pending(questions, target)
        item["status"] = ("Conflicting" if "Conflict" in pending else
                          "Ambiguous" if "Ambiguous" in pending else "Needs review")
    return "Answered: " + question["prompt"], "Open", text


def confirmation_target(draft: dict, index: int) -> str:
    if index >= len(draft["items"]) or _pending(draft["questions"], index):
        raise ValueError("Requirement unavailable or blocked")
    item = draft["items"][index]
    if item["status"] not in ("Needs review", "Unmentioned", "Assumed"):
        raise ValueError("Requirement cannot be confirmed")
    return item["text"]


def _label(entry: dict) -> str:
    return entry["status"] + " · " + entry["text"]


def _update(draft: dict, index: int, kind: str, text: str, proposal: CriterionDraft | None) -> tuple[str, str, str]:
    if index >= len(draft["items"]) or _pending(draft["questions"], index):
        raise ValueError("Requirement unavailable or blocked")
    item = draft["items"][index]
    if kind in ("approve", "reject", "propose"):
        criterion = item.get("criterion")
        if item["status"] != "Confirmed" or not criterion:
            raise ValueError("Confirm the requirement first")
        before = _label(criterion)
        if kind == "propose":
            if text == criterion["text"]:
                raise ValueError("Criterion unchanged")
            criterion.update(text=text, status="Proposed")
        else:
            if criterion["status"] != "Proposed":
                raise ValueError("A decision requires a proposal")
            criterion["status"] = "Approved" if kind == "approve" else "Rejected"
        return f"Criterion {index + 1}", before, _label(criterion)

    before = _label(item)
    item.pop("criterion", None)
    if kind == "confirm" and proposal is not None:
        confirmation_target(draft, index)
        item.update(status="Confirmed", criterion={"status": "Proposed", "text": proposal.text.strip()})
    elif kind == "exclude" and item["status"] != "Excluded":
        item["status"] = "Excluded"
    elif kind == "edit" and text != item["text"].strip():
        item["text"] = text
        if item["status"] not in ("Unmentioned", "Assumed"):
            item["status"] = "Needs review"
    else:
        raise ValueError("Invalid requirement change")
    return f"Updated requirement {index + 1}", before, _label(item)


def revise(latest: dict, action: Action, actor: str, proposal: CriterionDraft | None = None,
           previous: dict | None = None) -> dict:
    if not actor.strip():
        raise ValueError("An accountable actor is required")
    if action.kind == "undo":
        if previous is None or latest["actor"] != actor or latest["change"].startswith("Undo: "):
            raise ValueError("The latest action cannot be undone")
        draft = deepcopy(previous)
        draft.update(actor=actor, time=datetime.now(timezone.utc).isoformat(),
                     change="Undo: " + latest["change"], before=latest["after"], after=latest["before"])
        return draft
    draft = deepcopy(latest)
    text = (action.text or "").strip()
    if action.kind == "answer":
        change, before, after = _answer(draft, action.index, text)
    else:
        change, before, after = _update(draft, action.index, action.kind, text, proposal)
    draft.update(actor=actor, time=datetime.now(timezone.utc).isoformat(),
                 change=change, before=before, after=after)
    return draft

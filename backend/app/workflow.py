"""Apply one explicit human action to a copy of the latest stored revision."""
from copy import deepcopy
from datetime import datetime, timezone
from typing import Literal, Self

from pydantic import Field, model_validator

from .schemas import CriterionDraft, Index, NonBlank, StrictModel, is_yes_no_prompt


ReviewMode = Literal["both", "answers", "requirements"]


class Action(StrictModel):
    version: int = Field(ge=1)
    index: Index | None = None
    kind: Literal["answer", "edit", "propose", "confirm", "exclude", "approve", "reject", "undo",
                  "ask", "followUp", "acceptAnswer", "acceptAllAnswers", "confirmAll", "revise"]
    text: NonBlank | None = Field(default=None, max_length=500000)
    mode: ReviewMode | None = None

    @model_validator(mode="after")
    def check_text(self) -> Self:
        if self.kind == "revise":
            if "index" in self.model_fields_set:
                raise ValueError("Unexpected revision index")
            return self
        if "mode" in self.model_fields_set:
            raise ValueError("Unexpected mode field")
        if self.text and len(self.text) > 16000:
            raise ValueError("Action text too long")
        if self.kind in ("undo", "acceptAllAnswers", "confirmAll"):
            if "index" in self.model_fields_set or "text" in self.model_fields_set:
                raise ValueError("Unexpected action fields")
        elif self.index is None:
            raise ValueError("An action index is required")
        if self.kind in ("answer", "edit", "propose", "ask", "followUp"):
            if self.text is None or (self.kind in ("answer", "ask", "followUp") and len(self.text) > 1000):
                raise ValueError("Invalid action text")
        elif "text" in self.model_fields_set:
            raise ValueError("Unexpected action text")
        return self


def _pending(questions: list, index: int) -> set[str]:
    return {q["type"] for q in questions
            if not q.get("answer") and index in (q["item"], q.get("related"))}


def _refresh(draft: dict, question: dict, answer: str | None = None):
    for target in (question["item"], question.get("related")):
        if target is None:
            continue
        item = draft["items"][target]
        if answer:
            item["text"] += "\n" + question["prompt"] + "\n" + answer
        if item["status"] == "Excluded":
            continue
        item.pop("criterion", None)
        pending = _pending(draft["questions"], target)
        item["status"] = ("Conflicting" if "Conflict" in pending else
                          "Ambiguous" if "Ambiguous" in pending else "Needs review")


def _review_answer(draft: dict, action: Action, actor: str) -> tuple[str, str, str]:
    questions = draft["questions"]
    index = action.index
    version = action.version + 1
    text = (action.text or "").strip()
    if action.kind == "ask":
        if index >= len(draft["items"]):
            raise ValueError("Invalid requirement")
        new = {"item": index, "type": "Missing", "prompt": text}
        change = f"Question for requirement {index + 1}"
    else:
        if index >= len(questions) or not questions[index].get("answer"):
            raise ValueError("Answer required")
        parent = questions[index]
        if action.kind == "acceptAnswer":
            if parent.get("acceptedBy") or parent.get("assessment", {}).get("result", "Valid") != "Valid":
                raise ValueError("Answer unavailable for acceptance")
            parent.update(acceptedBy=actor, acceptedVersion=version)
            return "Accepted answer: " + parent["prompt"], parent["answer"], "Accepted"
        new = {"item": parent["item"], "type": parent["type"], "prompt": text, "parent": index}
        if "related" in parent:
            new["related"] = parent["related"]
        change = "Follow-up: " + parent["prompt"]
    for target in (new["item"], new.get("related")):
        if target is not None and draft["items"][target]["status"] in ("Excluded", "Unmentioned", "Assumed"):
            raise ValueError("Requirement outside active scope")
    if any(q["item"] == new["item"] and not q.get("answer")
           and q["prompt"].strip().lower() == text.lower() for q in questions):
        raise ValueError("Duplicate open question")
    new.update(askedBy=actor, askedVersion=version)
    questions.append(new)
    _refresh(draft, new)
    return change, "Open for review", text


def _answer(draft: dict, index: int, text: str, actor: str, version: int) -> tuple[str, str, str]:
    questions = draft["questions"]
    if index >= len(questions) or questions[index].get("answer"):
        raise ValueError("Question is not open")
    question = questions[index]
    if question.get("followUp") and is_yes_no_prompt(question["prompt"]):
        if text.lower() not in ("yes", "no"):
            raise ValueError("Expected yes or no")
        if text.lower() == "yes":
            for other in questions:
                if other.get("parent", -1) > index:
                    other["parent"] += 1
            questions.insert(index + 1, {
                "item": question["item"], "type": "Missing", "prompt": question["followUp"],
                "parent": index, "askedVersion": version,
            })
    question.update(answer=text, answeredBy=actor, answeredVersion=version)
    _refresh(draft, question, text)
    return "Answered: " + question["prompt"], "Open", text


def confirmation_target(draft: dict, index: int) -> str:
    if index >= len(draft["items"]) or _pending(draft["questions"], index):
        raise ValueError("Requirement unavailable or blocked")
    item = draft["items"][index]
    if item["status"] not in ("Needs review", "Unmentioned", "Assumed"):
        raise ValueError("Requirement cannot be confirmed")
    return item["text"]


def confirmation_targets(draft: dict) -> list[tuple[int, str]]:
    targets = [
        (i, item["text"])
        for i, item in enumerate(draft["items"])
        if item["status"] == "Needs review" and not _pending(draft["questions"], i)
    ]
    if not targets:
        raise ValueError("No requirements available to confirm")
    return targets


def _accept_all_answers(draft: dict, actor: str, version: int) -> tuple[str, str, str]:
    pending = [
        q for q in draft["questions"]
        if q.get("answer") and not q.get("acceptedBy")
        and q.get("assessment", {}).get("result", "Valid") == "Valid"
    ]
    if not pending:
        raise ValueError("No pending answers")
    for q in pending:
        q.update(acceptedBy=actor, acceptedVersion=version)
    n = len(pending)
    noun = "answer" if n == 1 else "answers"
    return f"Accepted {n} {noun}", "Awaiting review", f"{n} {noun} accepted"


def _confirm_all(draft: dict, proposals: dict[int, CriterionDraft]) -> tuple[str, str, str]:
    targets = confirmation_targets(draft)
    for index, _ in targets:
        proposal = proposals.get(index)
        if proposal is None:
            raise ValueError("Missing criterion proposal")
        draft["items"][index].update(
            status="Confirmed",
            criterion={"status": "Proposed", "text": proposal.text.strip()},
        )
    n = len(targets)
    noun = "requirement" if n == 1 else "requirements"
    return f"Confirmed {n} {noun}", "Needs review", f"{n} {noun} confirmed"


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
           previous: dict | None = None, proposals: dict[int, CriterionDraft] | None = None) -> dict:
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
    if action.kind == "acceptAllAnswers":
        change, before, after = _accept_all_answers(draft, actor, action.version + 1)
    elif action.kind == "confirmAll":
        change, before, after = _confirm_all(draft, proposals or {})
    elif action.kind == "answer":
        change, before, after = _answer(draft, action.index, text, actor, action.version + 1)
    elif action.kind in ("ask", "followUp", "acceptAnswer"):
        change, before, after = _review_answer(draft, action, actor)
    else:
        change, before, after = _update(draft, action.index, action.kind, text, proposal)
    draft.update(actor=actor, time=datetime.now(timezone.utc).isoformat(),
                 change=change, before=before, after=after)
    return draft

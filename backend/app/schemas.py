import re
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

NonBlank = Annotated[str, StringConstraints(pattern=r"[^\s\uFEFF]")]
Index = Annotated[int, Field(ge=0)]
_NON_YES_NO_START = re.compile(
    r"^(?:what|which|how|who|whom|whose|where|when|why|describe|list|specify|explain|define|name|give|tell|outline|provide)\b",
    re.IGNORECASE,
)
_YES_NO_START = re.compile(
    r"^(?:do|does|did|is|are|was|were|should|will|would|can|could|shall|have|has|need|may|must)\b",
    re.IGNORECASE,
)
_CHOICE_LIST = re.compile(r",\s*or\b", re.IGNORECASE)


def is_yes_no_prompt(prompt: str, *, strict: bool = False) -> bool:
    cleaned = prompt.strip().lstrip("\"'“(")
    if _NON_YES_NO_START.search(cleaned) or _CHOICE_LIST.search(cleaned):
        return False
    return bool(_YES_NO_START.search(cleaned)) if strict else True


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


class AnalysisRequest(StrictModel):
    source: NonBlank = Field(max_length=500000)


class CriterionRequest(StrictModel):
    requirement: NonBlank = Field(max_length=32000)


class CriterionDraft(StrictModel):
    text: NonBlank = Field(max_length=16000)


class ExtractedText(StrictModel):
    text: NonBlank = Field(max_length=500000)


class Item(StrictModel):
    text: NonBlank
    source: str
    category: Literal["Functional", "Non-functional", "Constraint"]
    status: Literal["Needs review", "Ambiguous", "Conflicting", "Excluded", "Unmentioned", "Assumed"]

    @model_validator(mode="after")
    def check_provenance(self) -> Self:
        if self.status in ("Unmentioned", "Assumed"):
            if self.source != "":
                raise ValueError("Suggestions must have an empty source")
        elif self.text != self.source:
            raise ValueError("Draft text must equal its source excerpt")
        return self


class Question(StrictModel):
    item: Index
    prompt: NonBlank


class MissingQuestion(Question):
    type: Literal["Missing"]
    followUp: NonBlank | None = None

    @field_validator("followUp")
    @classmethod
    def reject_explicit_null(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("Omit absent followUp")
        return value


class AmbiguousQuestion(Question):
    type: Literal["Ambiguous"]


class ConflictQuestion(Question):
    type: Literal["Conflict"]
    related: Index


DraftQuestion = Annotated[
    MissingQuestion | AmbiguousQuestion | ConflictQuestion, Field(discriminator="type")
]


class Review(StrictModel):
    items: list[Item] = Field(min_length=1)
    questions: list[DraftQuestion]

    @model_validator(mode="after")
    def check_questions(self) -> Self:
        askable = {
            i for i, item in enumerate(self.items)
            if item.status not in ("Excluded", "Unmentioned", "Assumed")
        }
        conflicts = set()
        ambiguities = set()
        for question in self.questions:
            if question.item not in askable:
                raise ValueError("Invalid question target")
            if isinstance(question, ConflictQuestion):
                if question.related not in askable or question.related == question.item:
                    raise ValueError("Invalid conflict pair")
                conflicts.update((question.item, question.related))
            elif isinstance(question, AmbiguousQuestion):
                ambiguities.add(question.item)

        for i, item in enumerate(self.items):
            if item.status == "Conflicting" and i not in conflicts:
                raise ValueError("Missing conflict question")
            if item.status == "Ambiguous" and i not in ambiguities:
                raise ValueError("Missing ambiguity question")
        return self

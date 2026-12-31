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
_IMPLEMENTATION_DETAIL_PATTERNS = (
    re.compile(
        r"\b(?:hashing\s+algorithm|hash\s+function|password\s+hash(?:ing)?|"
        r"algorithm\s+to\s+hash\s+passwords?|hash(?:ing)?\s+algorithm\s+for\s+(?:storing\s+)?passwords?|"
        r"salt\s+(?:config\w*|length|size|format|storage|generation|value)|"
        r"pepper(?:ing)?|bcrypt|argon2(?:id|i|d)?|scrypt|pbkdf2|work\s+factor|cost\s+factor|"
        r"key\s+derivation|cipher\s+mode|encryption\s+(?:algorithm|cipher|mode|key\s+length|iv|nonce)|"
        r"signing\s+algorithm|hs256|rs256|es256|ed25519)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:jwt\s+(?:signing|secret|format|structure|payload|algorithm|claims?)|"
        r"opaque\s+token|refresh\s+token\s+(?:rotation|format|storage)|"
        r"csrf\s+token\s+(?:transport|header|storage|implementation)|"
        r"cookie\s+(?:flags?|attributes?|samesite|httponly)|"
        r"cors\s+(?:headers?|configuration|policy\s+headers?)|"
        r"tls\s+(?:cipher|version|handshake)|http\s+status\s+codes?|regex\s+pattern)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:column\s+types?|data\s+types?\s+in\s+(?:the\s+)?database|table\s+schema|"
        r"database\s+(?:indexes?|indexing|schema|engine|normalization|sharding)|"
        r"(?:primary|foreign)\s+key\s+(?:type|format|strategy)|uuid\s+vs\s+(?:int|auto[- ]?increment)|"
        r"orm\s+(?:library|framework|choice)|folder\s+structure|directory\s+structure|"
        r"state[- ]management\s+library|css\s+(?:framework|naming|class(?:es)?|methodology)|"
        r"build\s+(?:tool|bundler)|unit[- ]test(?:ing)?\s+(?:framework|library)|"
        r"logging\s+(?:library|framework)|retry\s+backoff|connection\s+pool\s+size|"
        r"cache\s+ttl|endpoint\s+naming|variable\s+naming|code\s+style)\b",
        re.IGNORECASE,
    ),
)


def is_implementation_detail_prompt(prompt: str) -> bool:
    """Return True when a question asks the client to decide low-level engineering internals."""
    cleaned = prompt.strip()
    return any(pattern.search(cleaned) for pattern in _IMPLEMENTATION_DETAIL_PATTERNS)


def normalize_question_prompt(prompt: str) -> str:
    return " ".join(prompt.casefold().split()).rstrip("?!.。？！")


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


class FollowUpDraft(StrictModel):
    text: str = Field(max_length=1000)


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

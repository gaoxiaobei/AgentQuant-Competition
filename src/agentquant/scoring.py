"""Versioned parameters for converting official returns and report scores."""

from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from pydantic import Field, model_validator

from .sdk import Contract
from .trading_rules import BASIS_POINTS

Criterion = Literal["research", "feedback", "effectiveness", "innovation", "reproducibility"]
TieBreaker = Literal["net_return", "report_score", "max_drawdown"]
CRITERIA = ("research", "feedback", "effectiveness", "innovation", "reproducibility")


class ScoringRules(Contract):
    version: Annotated[str, Field(min_length=1, max_length=64)]
    rubric_version: Annotated[str, Field(min_length=1, max_length=64)]
    return_intercept: Annotated[Decimal, Field(ge=0, le=100)]
    return_multiplier: Annotated[Decimal, Field(ge=0)]
    criterion_weights_bps: dict[Criterion, Annotated[int, Field(ge=0, le=BASIS_POINTS)]]
    tie_breakers: tuple[TieBreaker, ...]

    @model_validator(mode="after")
    def check_criteria(self) -> "ScoringRules":
        if set(self.criterion_weights_bps) != set(CRITERIA):
            raise ValueError("every report criterion requires a weight")
        if sum(self.criterion_weights_bps.values()) != BASIS_POINTS:
            raise ValueError("criterion weights must add up to 10,000")
        if len(set(self.tie_breakers)) != len(self.tie_breakers):
            raise ValueError("tie-breakers must be unique")
        return self


DEMO_SCORING = ScoringRules(
    version="demo-score-v1", rubric_version="demo-rubric-v1",
    return_intercept=50, return_multiplier=100,
    criterion_weights_bps=dict.fromkeys(CRITERIA, 2000),
    tie_breakers=("net_return", "report_score"),
)


def points(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

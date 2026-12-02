"""Immutable rule parameters used by the daily evaluator."""

from decimal import Decimal
from typing import Annotated

from pydantic import Field

from .sdk import Contract

BASIS_POINTS = 10_000


class Rules(Contract):
    version: str
    initial_cash: Annotated[Decimal, Field(gt=0, decimal_places=2)]
    fee_bps: Annotated[int, Field(ge=0, lt=BASIS_POINTS)]
    lot_size: Annotated[int, Field(gt=0)]
    sell_fee_bps: Annotated[int, Field(ge=0, lt=BASIS_POINTS)] | None = None
    slippage_bps: Annotated[int, Field(ge=0, lt=BASIS_POINTS)] = 0
    max_weight_bps: Annotated[int, Field(gt=0, le=BASIS_POINTS)] = BASIS_POINTS
    max_order_shares: Annotated[int, Field(gt=0)] | None = None
    max_position_shares: Annotated[int, Field(gt=0)] | None = None
    allow_odd_lot_sale: bool = True

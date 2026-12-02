"""Replay daily market data against an isolated or trusted strategy adapter."""

from collections.abc import Callable
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, TypeAdapter, model_validator

from .contracts import AccountDay, DecisionDay, EquityPoint, EvaluationResult, Metrics, OrderShortfall, ShortfallReason, Trade
from .sdk import Contract, Decision, FactorValue, Position, Snapshot, Strategy, StrategyContext, Target

CENT = Decimal("0.01")
BASIS_POINTS = 10_000
Price = Annotated[Decimal, Field(gt=0)]
decision_adapter = TypeAdapter(Decision)


class MarketDataError(ValueError):
    """Published market data cannot support the requested account replay."""


class StrategyDecisionError(ValueError):
    """A strategy returned a decision that cannot be applied."""


class AccountAction(Contract):
    """Effective per-share cash and share changes from the validated data feed."""

    asset_id: str
    cash_per_share: Annotated[Decimal, Field(ge=0)] = Decimal(0)
    share_multiplier: Annotated[Decimal, Field(ge=0)] = Decimal(1)
    fractional_cash_price: Price | None = None
    adjusted_mark: Price | None = None


class MarketRow(Contract):
    asset_id: str
    open: Price | None
    close: Price | None
    buyable: bool = True
    sellable: bool = True
    in_universe: bool = True
    suspended: bool = False
    upper_limit: Price | None = None
    lower_limit: Price | None = None
    lot_size: Annotated[int, Field(gt=0)] | None = None


class TimedFactors(Contract):
    asset_id: str
    available_at: AwareDatetime
    values: dict[str, FactorValue]


class MarketDay(Contract):
    trading_date: date
    decision_at: AwareDatetime
    market: tuple[MarketRow, ...]
    factors: tuple[TimedFactors, ...]
    actions: tuple[AccountAction, ...] = ()


class Dataset(Contract):
    schema_version: Literal["1"]
    id: str
    days: Annotated[tuple[MarketDay, ...], Field(min_length=2)]
    factor_columns: frozenset[str] | None = None

    @model_validator(mode="after")
    def check_rows(self) -> "Dataset":
        dates = [day.trading_date for day in self.days]
        clocks = [day.decision_at for day in self.days]
        if dates != sorted(set(dates)):
            raise ValueError("trading dates must be unique and in order")
        if clocks != sorted(set(clocks)):
            raise ValueError("decision times must be unique and in order")
        for day in self.days:
            market = {row.asset_id for row in day.market}
            factors = {row.asset_id for row in day.factors}
            actions = {row.asset_id for row in day.actions}
            if len(market) != len(day.market):
                raise ValueError("market rows must have unique assets")
            if len(factors) != len(day.factors) or not factors <= market:
                raise ValueError("factor rows must have unique, known assets")
            if len(actions) != len(day.actions):
                raise ValueError("account actions must have unique assets")
        return self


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


def evaluate(
    dataset: Dataset, strategy: Strategy, rules: Rules, seed: int = 0,
    *, on_progress: Callable[[date], None] | None = None,
) -> EvaluationResult:
    cash = rules.initial_cash
    holdings: dict[str, int] = {}
    marks: dict[str, Decimal] = {}
    orders: dict[str, int] = {}
    equity: list[EquityPoint] = []
    trades: list[Trade] = []
    shortfalls: list[OrderShortfall] = []
    accounts: list[AccountDay] = []
    decisions: list[DecisionDay] = []
    strategy.initialize(StrategyContext(seed=seed))

    for index, day in enumerate(dataset.days):
        market = {row.asset_id: row for row in day.market}
        for action in day.actions:
            asset = action.asset_id
            quantity = orders.get(asset, 0)
            if quantity and (action.share_multiplier != 1 or action.adjusted_mark is not None):
                shortfalls.append(shortfall(day, asset, orders.pop(asset), "CORPORATE_ACTION"))
            shares = holdings.get(asset, 0)
            new_shares = Decimal(shares) * action.share_multiplier
            remainder = new_shares % 1
            if remainder and action.fractional_cash_price is None:
                raise MarketDataError(f"{day.trading_date}: missing fractional settlement price for {asset}")
            cash += money(shares * action.cash_per_share + remainder * (action.fractional_cash_price or 0))
            if int(new_shares):
                holdings[asset] = int(new_shares)
                if action.adjusted_mark is not None:
                    marks[asset] = action.adjusted_mark
                elif action.share_multiplier != 1:
                    marks.pop(asset, None)
            else:
                holdings.pop(asset, None)
                marks.pop(asset, None)

        bought_today: dict[str, int] = {}
        for asset, quantity in sorted(orders.items(), key=lambda item: (item[1] > 0, item[0])):
            row = market.get(asset)
            if row is None:
                shortfalls.append(shortfall(day, asset, quantity, "OPEN_UNAVAILABLE"))
                continue
            trade, missed, reason = execute_order(day.trading_date, row, quantity, cash, holdings.get(asset, 0), rules)
            if missed:
                shortfalls.append(shortfall(day, asset, missed, reason))
            if trade is None:
                continue
            trades.append(trade)
            if trade.side == "BUY":
                bought_today[asset] = trade.shares
            change = trade.shares if trade.side == "BUY" else -trade.shares
            cash -= money(trade.price * change) + trade.fee
            shares = holdings.get(asset, 0) + change
            if shares:
                holdings[asset] = shares
            else:
                holdings.pop(asset, None)

        for asset, row in market.items():
            if row.close is not None and not row.suspended:
                marks[asset] = row.close
        for asset in holdings:
            row = market.get(asset)
            if asset not in marks or row is None or (not row.suspended and row.close is None):
                raise MarketDataError(f"{day.trading_date}: missing valuation price for {asset}")
        nav = money(cash + sum(marks[asset] * shares for asset, shares in holdings.items()))
        equity.append(EquityPoint(trading_date=day.trading_date, equity=nav))
        positions = tuple(
            Position(asset_id=asset, shares=shares, sellable_shares=shares - bought_today.get(asset, 0))
            for asset, shares in sorted(holdings.items())
        )
        accounts.append(AccountDay(trading_date=day.trading_date, cash=cash, positions=positions))
        if index == len(dataset.days) - 1:
            if on_progress is not None:
                on_progress(day.trading_date)
            break

        snapshot = Snapshot(
            trading_date=day.trading_date,
            decision_at=day.decision_at,
            factors=tuple(
                {
                    "asset_id": row.asset_id,
                    "values": {
                        column: value for column, value in row.values.items()
                        if dataset.factor_columns is None or column in dataset.factor_columns
                    },
                }
                for row in sorted(day.factors, key=lambda row: row.asset_id)
                if row.available_at <= day.decision_at
            ),
            eligible_assets=tuple(sorted(
                asset for asset, row in market.items()
                if row.in_universe and row.buyable and not row.suspended and asset in marks
            )),
            cash=cash,
            positions=positions,
        )
        raw_decision = strategy.on_day(snapshot)
        try:
            decision = decision_adapter.validate_python(raw_decision)
            orders = target_orders(decision, holdings, market, marks, nav, rules)
        except ValueError as error:
            raise StrategyDecisionError(str(error)) from error
        decisions.append(DecisionDay(trading_date=day.trading_date, decision=decision))
        if on_progress is not None:
            on_progress(day.trading_date)

    high = rules.initial_cash
    drawdown = Decimal(0)
    for point in equity:
        high = max(high, point.equity)
        drawdown = max(drawdown, (high - point.equity) / high)
    return EvaluationResult(
        metrics=Metrics(
            initial_cash=rules.initial_cash,
            final_equity=equity[-1].equity,
            net_return=equity[-1].equity / rules.initial_cash - 1,
            max_drawdown=drawdown,
            total_fees=money(sum((trade.fee for trade in trades), Decimal(0))),
        ),
        equity=tuple(equity),
        trades=tuple(trades),
        order_shortfalls=tuple(shortfalls),
        accounts=tuple(accounts),
        decisions=tuple(decisions),
    )


def shortfall(day: MarketDay, asset: str, quantity: int, reason: ShortfallReason) -> OrderShortfall:
    return OrderShortfall(
        trading_date=day.trading_date, asset_id=asset, side="BUY" if quantity > 0 else "SELL",
        shares=abs(quantity), reason=reason,
    )


def target_orders(
    decision: Decision, holdings: dict[str, int], market: dict[str, MarketRow],
    marks: dict[str, Decimal], nav: Decimal, rules: Rules,
) -> dict[str, int]:
    if not isinstance(decision, Target):
        return {}
    weights = {weight.asset_id: weight.weight_bps for weight in decision.weights}
    if len(weights) != len(decision.weights) or sum(weights.values()) > BASIS_POINTS:
        raise ValueError("duplicate assets or total weight above 10,000 bps")
    orders = {asset: -shares for asset, shares in holdings.items()}
    for asset, weight in weights.items():
        row = market.get(asset)
        if row is None or asset not in marks or weight > rules.max_weight_bps:
            raise ValueError("target asset or weight is not allowed")
        lot = row.lot_size or rules.lot_size
        current = holdings.get(asset, 0)
        desired = nav * weight / BASIS_POINTS / marks[asset]
        if desired >= current:
            target = current + int((desired - current) // lot) * lot
        elif rules.allow_odd_lot_sale:
            target = int(desired // lot) * lot
        else:
            target = current - int((current - desired) // lot) * lot
        if (not row.in_universe or not row.buyable or row.suspended) and (not current or target > current):
            raise ValueError("target would open or increase a position in an ineligible asset")
        orders[asset] = target - current
    return {asset: quantity for asset, quantity in orders.items() if quantity}


def execute_order(
    trading_date: date, row: MarketRow, quantity: int, cash: Decimal, held: int, rules: Rules,
) -> tuple[Trade | None, int, ShortfallReason]:
    buy = quantity > 0
    requested = abs(quantity)
    if row.suspended:
        return None, quantity, "SUSPENDED"
    if buy and not row.in_universe:
        return None, quantity, "OUTSIDE_UNIVERSE"
    if not (row.buyable if buy else row.sellable):
        return None, quantity, "DIRECTION_BLOCKED"
    if row.open is None:
        return None, quantity, "OPEN_UNAVAILABLE"
    limit = row.upper_limit if buy else row.lower_limit
    if limit is not None and (row.open >= limit if buy else row.open <= limit):
        return None, quantity, "PRICE_LIMIT"

    shares = min(requested, rules.max_order_shares or requested)
    reason: ShortfallReason = "ORDER_LIMIT"
    direction = 1 if buy else -1
    price = row.open * (BASIS_POINTS + direction * rules.slippage_bps) / BASIS_POINTS
    if limit is not None:
        price = min(price, limit) if buy else max(price, limit)
    lot = row.lot_size or rules.lot_size

    if buy:
        if rules.max_position_shares is not None and held + shares > rules.max_position_shares:
            shares = max(0, rules.max_position_shares - held)
            reason = "POSITION_LIMIT"
        if shares % lot:
            shares = shares // lot * lot
            reason = "LOT_SIZE"
        affordable = affordable_shares(shares, price, cash, rules.fee_bps, lot)
        if affordable < shares:
            shares = affordable
            reason = "INSUFFICIENT_CASH"
        fee_bps = rules.fee_bps
    else:
        if shares > held:
            shares = held
            reason = "INSUFFICIENT_SHARES"
        if not rules.allow_odd_lot_sale and shares % lot:
            shares = shares // lot * lot
            reason = "LOT_SIZE"
        fee_bps = rules.fee_bps if rules.sell_fee_bps is None else rules.sell_fee_bps
    missed = (requested - shares) * direction
    if not shares:
        return None, missed, reason
    amount = money(price * shares)
    return Trade(
        trading_date=trading_date, asset_id=row.asset_id, side="BUY" if buy else "SELL",
        shares=shares, price=price, fee=money(amount * fee_bps / BASIS_POINTS),
    ), missed, reason


def affordable_shares(quantity: int, price: Decimal, cash: Decimal, fee_bps: int, lot: int) -> int:
    low, high = 0, quantity // lot
    while low < high:
        mid = (low + high + 1) // 2
        amount = money(price * mid * lot)
        if amount + money(amount * fee_bps / BASIS_POINTS) <= cash:
            low = mid
        else:
            high = mid - 1
    return low * lot


def money(amount: Decimal) -> Decimal:
    return amount.quantize(CENT, rounding=ROUND_HALF_UP)

"""Allocate half the portfolio to the highest visible f001 in the sample data."""

from agentquant.sdk import Decision, Keep, Snapshot, StrategyContext, Target, Weight


def initialize(context: StrategyContext) -> None:
    """This example does not use a model or random state."""


def on_day(snapshot: Snapshot) -> Decision:
    eligible = set(snapshot.eligible_assets)
    candidates = []
    for row in snapshot.factors:
        value = row.values.get("f001")
        if row.asset_id in eligible and value is not None:
            candidates.append((value, row.asset_id))
    if not candidates:
        return Keep()
    _, asset_id = min(candidates, key=lambda candidate: (-candidate[0], candidate[1]))
    return Target(weights=(Weight(asset_id=asset_id, weight_bps=5000),))

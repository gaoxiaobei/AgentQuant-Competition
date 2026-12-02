"""Composition for the synthetic fixture and built-in strategies."""

import argparse
from collections.abc import Callable
from datetime import date
from hashlib import sha256

from pydantic import ValidationError

from .contracts import EvaluationResult, RunSpec
from .datasets import evaluation_bytes
from .demo_catalog import DATASET_ID, RULES_VERSION
from .evaluator import Dataset, MarketDataError, Rules, evaluate
from .sdk import Decision, Keep, Snapshot, StrategyContext, Target, Weight

RULES = Rules(version=RULES_VERSION, initial_cash="100000.00", fee_bps=2, lot_size=100)


class CashStrategy:
    def initialize(self, context: StrategyContext) -> None:
        pass

    def on_day(self, snapshot: Snapshot) -> Decision:
        return Keep()


class BuyAndHoldStrategy(CashStrategy):
    def initialize(self, context: StrategyContext) -> None:
        self.placed_order = False

    def on_day(self, snapshot: Snapshot) -> Decision:
        if self.placed_order or not snapshot.eligible_assets:
            return Keep()
        self.placed_order = True
        return Target(weights=(Weight(asset_id=snapshot.eligible_assets[0], weight_bps=5000),))


class FactorRankStrategy(CashStrategy):
    def on_day(self, snapshot: Snapshot) -> Decision:
        ranked = {
            row.asset_id: row.values["f001"]
            for row in snapshot.factors
            if row.asset_id in snapshot.eligible_assets and row.values.get("f001") is not None
        }
        if not ranked:
            return Keep()
        asset_id = max(ranked, key=ranked.__getitem__)
        return Target(weights=(Weight(asset_id=asset_id, weight_bps=5000),))


BASELINES = {"cash": CashStrategy, "factor-rank": FactorRankStrategy, "buy-and-hold": BuyAndHoldStrategy}


def load_dataset(dataset_id: str, expected_sha256: str | None = None) -> Dataset:
    content = evaluation_bytes(dataset_id, expected_sha256)
    if expected_sha256 is not None and sha256(content).hexdigest() != expected_sha256:
        raise MarketDataError("dataset differs from the locked snapshot")
    try:
        dataset = Dataset.model_validate_json(content)
    except ValidationError as error:
        raise MarketDataError("dataset does not match its published schema") from error
    if dataset.id != dataset_id:
        raise MarketDataError("dataset ID differs from its manifest")
    return dataset


def rules_for(spec: RunSpec) -> Rules:
    if spec.trading_rules is not None:
        return spec.trading_rules
    if spec.rules_version != RULES.version:
        raise ValueError("unknown rules version")
    return RULES


def run(spec: RunSpec, *, on_progress: Callable[[date], None] | None = None) -> EvaluationResult:
    return evaluate(
        load_dataset(spec.dataset_id, spec.dataset_sha256), BASELINES[spec.baseline_id](), rules_for(spec), spec.seed,
        on_progress=on_progress,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run a bundled AgentQuant baseline.")
    parser.add_argument("--baseline", choices=tuple(BASELINES), default="factor-rank")
    args = parser.parse_args()
    print(evaluate(load_dataset(DATASET_ID), BASELINES[args.baseline](), RULES).model_dump_json(indent=2))


if __name__ == "__main__":
    main()

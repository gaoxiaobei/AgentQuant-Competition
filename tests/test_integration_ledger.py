import json
from datetime import UTC, datetime
from decimal import Decimal
from hashlib import sha256
from pathlib import Path

from fastapi.testclient import TestClient

from agentquant.api import create_app
from agentquant.datasets import DatasetManifest, FactorPackage, QualityReport, SourceBatch, register_dataset
from agentquant.demo import BuyAndHoldStrategy, load_dataset
from agentquant.evaluator import Dataset, evaluate
from agentquant.trading_rules import Rules
from agentquant.worker import run_once


FIXTURES = Path(__file__).resolve().parents[1] / "examples"


def test_registered_ledger_reaches_worker_and_authorized_result(tmp_path, monkeypatch, sign_in):
    monkeypatch.setenv("AGENTQUANT_DATA_ROOT", str(tmp_path / "datasets"))
    snapshot = (FIXTURES / "corporate-actions-v3.json").read_bytes()
    dataset = Dataset.model_validate_json(snapshot)
    dates = tuple(day.trading_date for day in dataset.days)
    public = FactorPackage(id=dataset.id, trading_dates=dates, columns={}, rows=()).model_dump_json().encode()
    quality = QualityReport(dataset_id=dataset.id, status="passed", checks={"coverage": True}).model_dump_json().encode()
    checksum = sha256(snapshot).hexdigest()
    register_dataset(DatasetManifest(
        id=dataset.id, name="Hand ledger", partition="validation", schema_version="3", source="fixture",
        availability_policy="after close", trading_dates=dates, column_dictionary={},
        evaluation_sha256=checksum, public_sha256=sha256(public).hexdigest(),
        quality_report_sha256=sha256(quality).hexdigest(),
        source_batches=(SourceBatch(id="fixture", arrived_at=datetime(2026, 1, 15, tzinfo=UTC), sha256=checksum),),
    ), public=public, evaluation=snapshot, quality_report=quality)
    rules = Rules.model_validate_json((FIXTURES / "ledger-rules-v2.json").read_bytes())
    app = create_app(tmp_path / "jobs.sqlite3", allow_demo=False, clock=lambda: datetime(2026, 1, 15, tzinfo=UTC))
    with TestClient(app) as owner, TestClient(app) as admin, TestClient(app) as other:
        sign_in(owner, "owner")
        sign_in(admin, "admin", "organizer")
        sign_in(other, "other")
        owner.post("/api/v1/teams", json={"name": "Owner"}).raise_for_status()
        other.post("/api/v1/teams", json={"name": "Other"}).raise_for_status()
        admin.put("/api/v1/admin/competitions/track-2", json={
            "validation_deadline": "2026-02-01T08:00:00Z", "official_ready_at": "2026-02-02T08:00:00Z",
            "official_dataset_id": "synthetic-official-v1",
            "daily_validation_limit": 10, "quant_weight_bps": 7000, "trading_rules": rules.model_dump(mode="json"),
        }).raise_for_status()
        datasets = owner.get("/api/v1/competitions/track-2/datasets?partition=validation").raise_for_status().json()
        assert dataset.id in {item["id"] for item in datasets}
        sub = owner.post("/api/v1/submissions", json={
            "name": "Buy and hold", "source": {"kind": "baseline", "baseline_id": "buy-and-hold"},
        }).raise_for_status().json()
        run = owner.post("/api/v1/runs", json={
            "submission_id": sub["id"], "dataset_id": dataset.id,
        }, headers={"Idempotency-Key": "hand-ledger"}).raise_for_status().json()
        assert run_once(app.state.jobs)
        path = f"/api/v1/runs/{run['id']}"
        result = owner.get(f"{path}/result").raise_for_status().json()
        assert result["metrics"]["final_equity"] == "99989.50"
        assert result["metrics"]["total_fees"] == "10.50"
        assert Decimal(result["accounts"][2]["receivables"]) == 5000
        assert result["accounts"][4]["positions"][0]["sellable_shares"] == 5000
        assert result["accounts"][5]["positions"][0]["sellable_shares"] == 10000
        assert Decimal(result["accounts"][6]["receivables"]) == 45000
        assert result["accounts"][7]["positions"] == []
        replay = owner.get(f"{path}/replay").raise_for_status().json()
        assert not replay["full_quotes"] and not replay["days"][0]["quotes"]
        assert replay["days"][1]["quotes"][0]["open"] == "10"
        rows = [json.loads(line) for line in owner.get(f"{path}/trace").raise_for_status().text.splitlines()]
        assert [row["kind"] for row in rows if row["type"] == "ADJUSTMENT"] == [
            "DIVIDEND", "PAYMENT", "SHARE_CHANGE", "CASH_SETTLEMENT", "PAYMENT",
        ]
        assert [row["trading_date"] for row in rows[1:]] == sorted(row["trading_date"] for row in rows[1:])
        for suffix in ("result", "replay", "trace"):
            assert other.get(f"{path}/{suffix}").status_code == 404


def test_opening_volume_caps_fills_and_decimal_fees_use_execution_date():
    original = load_dataset("synthetic-v1").model_dump(mode="json")
    original["days"][1]["market"][0]["opening_volume"] = 10_500
    rules = Rules.model_validate({
        "version": "volume-v1", "initial_cash": "100000", "fee_bps": "1", "lot_size": 100,
        "max_participation_bps": 1000, "cost_schedule": [
            {"effective_date": "2026-01-06", "fee_bps": "0.2", "transfer_fee_bps": "0.1"},
        ],
    })
    result = evaluate(Dataset.model_validate(original), BuyAndHoldStrategy(), rules)
    assert result.trades[0].shares == 1000
    assert result.trades[0].commission == Decimal("0.20")
    assert result.trades[0].transfer_fee == Decimal("0.10")
    assert result.order_shortfalls[0].shares == 4000

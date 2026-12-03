import io
import json
import os
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from agentquant.api import create_app
from agentquant.worker import run_once


def strategy_archive(source: str) -> bytes:
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("manifest.json", json.dumps({"sdk_version": "1", "entrypoint": "strategy.py"}))
        archive.writestr("strategy.py", source)
    return buffer.getvalue()


@pytest.mark.skipif(not os.environ.get("AGENTQUANT_TEST_IMAGE"), reason="requires a locally built sandbox image")
def test_archive_runs_in_sandbox_after_smoke_and_freeze(tmp_path, sign_in, monkeypatch) -> None:
    monkeypatch.setenv("AGENTQUANT_SANDBOX_SETTINGS", json.dumps({"image": os.environ["AGENTQUANT_TEST_IMAGE"]}))
    now = datetime(2026, 1, 1, tzinfo=UTC)
    app = create_app(tmp_path / "jobs.sqlite3", allow_demo=False, clock=lambda: now)
    with TestClient(app) as owner, TestClient(app) as organizer:
        sign_in(owner, "entrant")
        owner.post("/api/v1/teams", json={"name": "Sandbox test"}).raise_for_status()
        sign_in(organizer, "organizer", "organizer")
        competition = "/api/v1/competitions/track-2"
        assert organizer.post("/api/v1/admin/official-runs").status_code == 409
        organizer.put("/api/v1/admin/competitions/track-2", json={
            "validation_deadline": (now + timedelta(days=1)).isoformat(),
            "official_ready_at": (now + timedelta(days=2)).isoformat(),
            "official_dataset_id": "synthetic-official-v1",
            "daily_validation_limit": 10, "quant_weight_bps": 7000,
        }).raise_for_status()
        archive = strategy_archive("""
import importlib.util
import os
import pathlib

def initialize(context):
    assert os.getuid() == 65534
    assert not pathlib.Path("/workspace").exists()
    assert importlib.util.find_spec("agentquant.jobs") is None
    assert not os.environ.get("AGENTQUANT_DB")
    assert not os.environ.get("HTTPS_PROXY")
    assert set(os.listdir("/sys/class/net")) <= {"lo"}
    assert not pathlib.Path("/var/run/docker.sock").exists()
    try:
        pathlib.Path("/strategy/marker").touch()
    except OSError:
        pass
    else:
        raise AssertionError("strategy files are writable")
    pathlib.Path("/tmp/marker").write_text("ok")

def on_day(snapshot):
    assert pathlib.Path("/tmp/marker").read_text() == "ok"
    return {"action": "KEEP"}
""")
        upload = owner.post("/api/v1/uploads", json={
            "size_bytes": len(archive), "sha256": sha256(archive).hexdigest(),
        }).raise_for_status().json()
        upload_path = f"/api/v1/uploads/{upload['id']}"
        owner.put(f"{upload_path}/content", content=archive, headers={
            "Content-Type": "application/zip",
        }).raise_for_status()
        owner.post(f"{upload_path}/complete", headers={"Idempotency-Key": "upload"}).raise_for_status()
        submission = owner.post("/api/v1/submissions", json={
            "name": "Sandbox test", "source": {"kind": "archive", "upload_id": upload["id"]},
        }).raise_for_status().json()
        run_request = {"submission_id": submission["id"], "dataset_id": "synthetic-v1"}
        assert owner.post("/api/v1/runs", json=run_request, headers={"Idempotency-Key": "validation"}).status_code == 409
        readiness = f"/api/v1/submissions/{submission['id']}/smoke-tests/latest"
        assert owner.get(readiness).raise_for_status().json() == {"configured": True, "passed": False, "latest": None}
        smoke = owner.post(
            f"/api/v1/submissions/{submission['id']}/smoke-tests", headers={"Idempotency-Key": "smoke"},
        ).raise_for_status().json()
        assert run_once(app.state.jobs)
        status = owner.get(f"/api/v1/smoke-tests/{smoke['id']}").raise_for_status().json()
        assert status["status"] == "SUCCEEDED", status
        assert owner.get(readiness).raise_for_status().json() == {"configured": True, "passed": True, "latest": status}
        validation = owner.post(
            "/api/v1/runs", json=run_request, headers={"Idempotency-Key": "validation"},
        ).raise_for_status().json()
        assert run_once(app.state.jobs)
        result = owner.get(f"/api/v1/runs/{validation['id']}/result").raise_for_status().json()
        assert result["trades"] == []
        owner.put(f"{competition}/final-selection", json={
            "submission_id": submission["id"], "revision": 0,
        }).raise_for_status()
        now += timedelta(days=2)
        organizer.post("/api/v1/admin/competitions/track-2/freeze").raise_for_status()
        receipt = owner.get(f"{competition}/freeze-receipt").raise_for_status().json()
        assert receipt["archive"]["artifact_sha256"] == upload["sha256"]
        batch = organizer.post("/api/v1/admin/official-runs").raise_for_status().json()
        assert run_once(app.state.jobs)
        run_id = batch["runs"][0]["run"]["id"]
        result = organizer.get(f"/api/v1/admin/runs/{run_id}/result").raise_for_status().json()
        assert result["metrics"]["final_equity"] == "100000.00"
        assert owner.get(f"/api/v1/admin/runs/{run_id}/trace").status_code == 403
        trace = organizer.get(f"/api/v1/admin/runs/{run_id}/trace").raise_for_status()
        assert json.loads(trace.text.splitlines()[0])["kind"] == "official"

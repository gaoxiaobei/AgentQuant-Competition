import json
import sqlite3
from contextlib import closing
from uuid import uuid4

from fastapi.testclient import TestClient

from agentquant.api import create_app
from agentquant.worker import run_once

LEGACY_SCHEMA = """
CREATE TABLE submissions (id TEXT PRIMARY KEY, record TEXT NOT NULL);
CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    submission_id TEXT NOT NULL REFERENCES submissions(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    request TEXT NOT NULL,
    spec TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    lease_until REAL,
    lease_token TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    result TEXT,
    error TEXT
);
"""


def test_existing_demo_submissions_and_queue_survive_upgrade(tmp_path) -> None:
    path = tmp_path / "legacy.sqlite3"
    submission_id, run_id = str(uuid4()), str(uuid4())
    created_at = "2026-01-01T00:00:00+00:00"
    body = {"submission_id": submission_id, "dataset_id": "synthetic-v1"}
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript(LEGACY_SCHEMA)
        db.execute("INSERT INTO submissions VALUES (?, ?)", (submission_id, json.dumps({
            "id": submission_id, "name": "原有基线", "created_at": created_at,
            "source": {"kind": "baseline", "baseline_id": "cash"},
        })))
        db.execute(
            """INSERT INTO runs (id, submission_id, idempotency_key, request, spec, status, created_at)
               VALUES (?, ?, 'legacy-key', ?, ?, 'QUEUED', ?)""",
            (run_id, submission_id, json.dumps(body), json.dumps({
                **body, "run_id": run_id, "baseline_id": "cash", "rules_version": "demo-v1",
            }), created_at),
        )

    app = create_app(path)
    with TestClient(app) as client:
        assert client.get("/api/v1/submissions").json()[0]["id"] == submission_id
        reused = client.post("/api/v1/runs", json=body, headers={"Idempotency-Key": "legacy-key"})
        assert reused.json()["id"] == run_id
        assert reused.json()["kind"] == "validation"
        assert run_once(app.state.jobs)
    with TestClient(create_app(path)) as client:
        assert client.get(f"/api/v1/runs/{run_id}/result").status_code == 200


def test_legacy_official_batches_keep_run_references(tmp_path) -> None:
    import sqlite3
    from datetime import UTC, datetime
    from uuid import uuid4

    from agentquant.jobs import JobStore

    database = tmp_path / "legacy.sqlite3"
    jobs = JobStore(database)
    with TestClient(create_app(database)):
        pass
    batch = str(uuid4())
    team = str(uuid4())
    run = str(uuid4())
    submission = str(uuid4())
    now = datetime.now(UTC).isoformat()
    with sqlite3.connect(database) as connection:
        connection.execute("DROP TABLE official_batches")
        connection.execute(
            """CREATE TABLE official_batches (
                id TEXT PRIMARY KEY, competition_id TEXT NOT NULL UNIQUE,
                dataset_sha256 TEXT NOT NULL, created_at TEXT NOT NULL
            )""",
        )
        connection.execute("INSERT INTO official_batches VALUES (?, 'track-2', ?, ?)", (batch, "f" * 64, now))
        connection.execute("INSERT INTO teams VALUES (?, 'Legacy', 'digest')", (team,))
        connection.execute("INSERT INTO submissions (id, record, team_id) VALUES (?, '{}', ?)", (submission, team))
        connection.execute(
            """INSERT INTO runs (id, submission_id, idempotency_key, request, spec, status, created_at, team_id)
               VALUES (?, ?, 'legacy', '{}', '{}', 'SUCCEEDED', ?, ?)""", (run, submission, now, team),
        )
        connection.execute("INSERT INTO official_runs VALUES (?, ?, ?, 1)", (run, batch, team))
    with TestClient(create_app(database)):
        with jobs.connect() as connection:
            assert not connection.execute("PRAGMA foreign_key_check").fetchall()
            assert connection.execute("SELECT id, dataset_id FROM official_batches").fetchone()[:] == (
                batch, "synthetic-official-v1",
            )
            assert connection.execute("SELECT run_id, batch_id FROM official_runs").fetchone()[:] == (run, batch)

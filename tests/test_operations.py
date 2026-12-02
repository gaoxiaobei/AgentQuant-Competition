from uuid import uuid4

from fastapi.testclient import TestClient

from agentquant.api import create_app


def test_operations_health_and_worker_liveness(tmp_path, sign_in) -> None:
    app = create_app(tmp_path / "jobs.sqlite3", allow_demo=False)
    with TestClient(app) as admin, TestClient(app) as other:
        assert other.get("/healthz").json() == {"status": "ok"}
        assert other.get("/api/v1/admin/operations").status_code == 401
        sign_in(admin, "admin", "organizer")
        sign_in(other, "entrant")
        assert other.get("/api/v1/admin/operations").status_code == 403
        worker = uuid4()
        app.state.jobs.worker_heartbeat(worker)
        online = admin.get("/api/v1/admin/operations").raise_for_status().json()
        assert online["workers"][0]["id"] == str(worker)
        assert online["workers"][0]["online"]
        assert online["database_volume"]["available_bytes"] > 0
        app.state.jobs.worker_stopped(worker)
        assert not admin.get("/api/v1/admin/operations").json()["workers"][0]["online"]
        assert admin.get("/api/v1/admin/audit-events").json() == []

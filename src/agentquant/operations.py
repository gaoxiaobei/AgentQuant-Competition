"""Organizer-only operational status and audit queries."""

from datetime import UTC, datetime
from shutil import disk_usage
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Request

from .accounts import Authenticated, require_role
from .datasets import MarketDataError, registered_manifests
from .http import ApiError, Store
from .sdk import Contract

router = APIRouter(prefix="/api/v1/admin", tags=["operations"])
WORKER_STALE_SECONDS = 45


class WorkerStatus(Contract):
    id: UUID
    heartbeat_at: datetime
    online: bool


class StorageUsage(Contract):
    total_bytes: int
    available_bytes: int


class OperationsStatus(Contract):
    queued: int
    running: int
    succeeded: int
    failed: int
    oldest_queued_seconds: float | None
    late_data_batches: int
    workers: tuple[WorkerStatus, ...]
    database_volume: StorageUsage


class AuditEvent(Contract):
    id: int
    actor_id: UUID
    action: str
    resource_id: str
    detail: str
    created_at: datetime


@router.get("/operations", operation_id="getOperationsStatus")
def operations_status(current: Authenticated, request: Request, jobs: Store) -> OperationsStatus:
    require_role(current, "organizer")
    now = request.app.state.clock()
    with jobs.connect() as db:
        counts = {
            row["status"]: row["total"]
            for row in db.execute("SELECT status, count(*) AS total FROM runs GROUP BY status")
        }
        oldest = db.execute("SELECT MIN(created_at) FROM runs WHERE status = 'QUEUED'").fetchone()[0]
        workers = db.execute("SELECT id, heartbeat_at FROM worker_processes ORDER BY heartbeat_at DESC").fetchall()
    try:
        late_batches = {
            (manifest.source, batch.id)
            for manifest in registered_manifests() for batch in manifest.source_batches
            if batch.expected_at is not None and batch.arrived_at > batch.expected_at
        }
    except MarketDataError as error:
        raise ApiError(503, "DATASET_UNAVAILABLE", "数据目录暂不可用") from error
    usage = disk_usage(jobs.path.parent)
    wall_now = datetime.now(UTC).timestamp()
    return OperationsStatus(
        queued=counts.get("QUEUED", 0), running=counts.get("RUNNING", 0),
        succeeded=counts.get("SUCCEEDED", 0), failed=counts.get("FAILED", 0),
        oldest_queued_seconds=max(0.0, (now - datetime.fromisoformat(oldest)).total_seconds()) if oldest else None,
        late_data_batches=len(late_batches),
        workers=tuple(
            WorkerStatus(
                id=row["id"], heartbeat_at=datetime.fromtimestamp(row["heartbeat_at"], UTC),
                online=wall_now - row["heartbeat_at"] <= WORKER_STALE_SECONDS,
            )
            for row in workers
        ),
        database_volume=StorageUsage(total_bytes=usage.total, available_bytes=usage.free),
    )


@router.get("/audit-events", operation_id="listAuditEvents")
def audit_events(
    current: Authenticated, jobs: Store,
    after_id: Annotated[int, Query(ge=0, le=2**63 - 1)] = 0,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[AuditEvent]:
    require_role(current, "organizer")
    with jobs.connect() as db:
        rows = db.execute(
            "SELECT * FROM audit_events WHERE id > ? ORDER BY id LIMIT ?", (after_id, limit),
        ).fetchall()
    return [AuditEvent.model_validate(dict(row)) for row in rows]

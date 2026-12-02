"""Issue short-lived, session-bound links for authorized files."""

import secrets
from datetime import datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Path, Response

from .accounts import Authenticated, digest
from .competition import COMPETITION_ID, authorize_dataset_download, download_dataset
from .datasets import DatasetId
from .http import ApiError, Store
from .jobs import JobStore
from .reviews import authorized_attachment, download_attachment
from .sdk import Contract
from .uploads import download as download_upload
from .uploads import get_upload

router = APIRouter(prefix="/api/v1", tags=["downloads"])
LINK_LIFETIME = timedelta(minutes=5)


class DatasetDownload(Contract):
    kind: Literal["dataset"]
    id: DatasetId


class UploadDownload(Contract):
    kind: Literal["strategy"]
    id: UUID


class AttachmentDownload(Contract):
    kind: Literal["report_attachment"]
    id: UUID


class DownloadLink(Contract):
    path: str
    expires_at: datetime


def initialize(jobs: JobStore) -> None:
    with jobs.connect() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS download_links (
                token_digest TEXT PRIMARY KEY,
                session_digest TEXT NOT NULL REFERENCES sessions(digest) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                resource_id TEXT NOT NULL,
                expires_at REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS download_links_expiry ON download_links(expires_at);
        """)


@router.post("/download-links", status_code=201, operation_id="issueDownloadLink")
def issue_download(
    data: DatasetDownload | UploadDownload | AttachmentDownload, current: Authenticated, jobs: Store,
) -> DownloadLink:
    if isinstance(data, DatasetDownload):
        authorize_dataset_download(data.id, current)
    elif isinstance(data, UploadDownload):
        if get_upload(data.id, current, jobs).status != "READY":
            raise ApiError(409, "UPLOAD_INCOMPLETE", "上传尚未完成校验")
    else:
        with jobs.connect() as db:
            authorized_attachment(db, data.id, current)

    token = secrets.token_urlsafe(32)
    now = jobs.clock()
    expires = now + LINK_LIFETIME
    with jobs.transaction() as db:
        db.execute("DELETE FROM download_links WHERE expires_at <= ?", (now.timestamp(),))
        if not db.execute("SELECT 1 FROM sessions WHERE digest = ?", (current.digest,)).fetchone():
            raise ApiError(401, "SESSION_EXPIRED", "会话已失效，请重新登录")
        db.execute(
            "INSERT INTO download_links VALUES (?, ?, ?, ?, ?)",
            (digest(token), current.digest, data.kind, str(data.id), expires.timestamp()),
        )
    return DownloadLink(path=f"/api/v1/downloads/{token}", expires_at=expires)


@router.get("/downloads/{token}", operation_id="redeemDownloadLink", response_class=Response)
def redeem_download(
    token: Annotated[str, Path(pattern=r"^[A-Za-z0-9_-]{43}$")], current: Authenticated, jobs: Store,
) -> Response:
    with jobs.connect() as db:
        link = db.execute(
            """SELECT kind, resource_id FROM download_links
               WHERE token_digest = ? AND session_digest = ? AND expires_at > ?""",
            (digest(token), current.digest, jobs.clock().timestamp()),
        ).fetchone()
    if link is None:
        raise ApiError(404, "DOWNLOAD_LINK_INVALID", "下载链接不存在或已过期")
    resource = link["resource_id"]
    if link["kind"] == "dataset":
        return download_dataset(COMPETITION_ID, resource, current)
    if link["kind"] == "strategy":
        return download_upload(UUID(resource), current, jobs)
    return download_attachment(UUID(resource), current, jobs)

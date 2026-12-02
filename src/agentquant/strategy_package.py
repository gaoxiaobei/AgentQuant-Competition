"""Versioned submission manifests and immutable execution settings."""

import os
import zipfile
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from .sdk import Contract

SDK_VERSION = "1"
MANIFEST = "manifest.json"


class StrategyManifest(Contract):
    sdk_version: Literal["1"]
    entrypoint: Annotated[str, StringConstraints(pattern=r"^[A-Za-z_][A-Za-z0-9_]*\.py$")]
    model_files: tuple[str, ...] = ()


class SandboxSettings(Contract):
    image: Annotated[str, StringConstraints(pattern=r"^sha256:[0-9a-f]{64}$")]
    step_seconds: Annotated[float, Field(gt=0, le=300)] = 10
    run_seconds: Annotated[float, Field(gt=0, le=86_400)] = 600
    memory_bytes: Annotated[int, Field(ge=16 * 1024**2)] = 256 * 1024**2
    temporary_bytes: Annotated[int, Field(gt=0)] = 16 * 1024**2
    message_bytes: Annotated[int, Field(gt=0, le=16 * 1024**2)] = 1024**2
    pids: Annotated[int, Field(gt=0)] = 16
    cpus: Annotated[float, Field(gt=0)] = 1


class ArchiveRuntime(Contract):
    upload_id: str
    artifact_sha256: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
    sdk_version: Literal["1"] = SDK_VERSION
    sandbox: SandboxSettings


def configured_sandbox() -> SandboxSettings | None:
    raw = os.environ.get("AGENTQUANT_SANDBOX_SETTINGS")
    return SandboxSettings.model_validate_json(raw) if raw else None


def read_manifest(archive: zipfile.ZipFile) -> StrategyManifest:
    names = {entry.filename for entry in archive.infolist() if not entry.is_dir()}
    manifest = StrategyManifest.model_validate_json(archive.read(MANIFEST))
    if manifest.entrypoint not in names or not set(manifest.model_files) <= names - {MANIFEST}:
        raise ValueError("entrypoint or model file missing")
    return manifest



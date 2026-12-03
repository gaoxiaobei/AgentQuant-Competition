"""Docker adapter for offline strategy execution using bounded JSON messages."""

import hashlib
import io
import os
import selectors
import subprocess
import tempfile
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from time import monotonic
from uuid import uuid4

from pydantic import TypeAdapter

from .evaluator import StrategyDecisionError
from .sdk import Decision, Snapshot, StrategyContext
from .strategy_package import ArchiveRuntime, SandboxSettings, read_manifest

decision_adapter = TypeAdapter(Decision)


class SandboxError(RuntimeError):
    """The platform was unable to start or communicate with a sandbox."""


class StrategyTimeout(RuntimeError):
    """A strategy did not respond within its allotted time."""


class StrategyProcessError(RuntimeError):
    """The isolated strategy process exited before returning its response."""


class IsolatedStrategy:
    def __init__(self, process: subprocess.Popen, settings: SandboxSettings) -> None:
        self.process = process
        self.settings = settings
        self.run_deadline = monotonic() + settings.run_seconds
        self.received = bytearray()

    def exchange(self, payload: bytes, *, startup: bool = False) -> bytes:
        maximum = self.settings.message_bytes
        deadline = min(self.run_deadline, monotonic() + self.settings.step_seconds)
        if len(payload) > maximum:
            raise SandboxError("strategy input exceeds the configured message limit")
        data = memoryview(payload + b"\n")
        with selectors.DefaultSelector() as selector:
            selector.register(self.process.stdin, selectors.EVENT_WRITE)
            selector.register(self.process.stdout, selectors.EVENT_READ)
            while True:
                remaining = deadline - monotonic()
                if remaining <= 0:
                    raise StrategyTimeout
                events = selector.select(remaining)
                if not events:
                    raise StrategyTimeout
                for key, event in events:
                    if event == selectors.EVENT_WRITE:
                        try:
                            sent = os.write(key.fd, data)
                        except BrokenPipeError:
                            selector.unregister(key.fileobj)
                            continue
                        data = data[sent:]
                        if not data:
                            selector.unregister(key.fileobj)
                    else:
                        chunk = os.read(key.fd, min(4096, maximum + 1 - len(self.received)))
                        if not chunk:
                            code = self.process.poll()
                            if code in {125, 126, 127} or startup:
                                raise SandboxError("strategy container failed to initialize")
                            raise StrategyProcessError("strategy process exited")
                        self.received.extend(chunk)
                        end = self.received.find(b"\n")
                        if end >= 0:
                            response = bytes(self.received[:end])
                            del self.received[:end + 1]
                            return response
                        if len(self.received) > maximum:
                            raise StrategyDecisionError("strategy output exceeds the message limit")

    def initialize(self, context: StrategyContext) -> None:
        if self.exchange(context.model_dump_json().encode(), startup=True) != b'{"ready":true}':
            raise StrategyProcessError("strategy initialization did not complete")

    def on_day(self, snapshot: Snapshot) -> Decision:
        raw = self.exchange(snapshot.model_dump_json().encode())
        try:
            return decision_adapter.validate_json(raw)
        except ValueError as error:
            raise StrategyDecisionError("strategy output does not match the SDK schema") from error


@contextmanager
def open_strategy(content: bytes, runtime: ArchiveRuntime) -> Iterator[IsolatedStrategy]:
    if hashlib.sha256(content).hexdigest() != runtime.artifact_sha256:
        raise SandboxError("strategy bytes do not match the frozen artifact")
    settings = runtime.sandbox
    with tempfile.TemporaryDirectory(prefix="agentquant-strategy-") as path:
        directory = Path(path)
        directory.chmod(0o755)
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            manifest = read_manifest(archive)
            archive.extractall(directory)
        for item in directory.rglob("*"):
            item.chmod(0o755 if item.is_dir() else 0o644)

        name = f"agentquant-{uuid4().hex}"
        docker = ["docker"]
        args = [
            *docker, "run", "--rm", "--pull=never", "-i", "--name", name,
            "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
            "--user=65534:65534", "--ipc=none", "--log-driver=none",
            *[f"--env={key}=" for key in (
                "HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "ALL_PROXY", "NO_PROXY",
                "http_proxy", "https_proxy", "ftp_proxy", "all_proxy", "no_proxy",
            )],
            f"--memory={settings.memory_bytes}", f"--memory-swap={settings.memory_bytes}",
            f"--pids-limit={settings.pids}", f"--cpus={settings.cpus}",
            f"--tmpfs=/tmp:rw,noexec,nosuid,nodev,size={settings.temporary_bytes}",
            "--mount", f"type=bind,src={directory},dst=/strategy,readonly",
            "--workdir=/strategy", "--entrypoint=python", settings.image,
            "-IBu", "-m", "agentquant.sandbox_runner", manifest.entrypoint, str(settings.message_bytes),
        ]
        try:
            process = subprocess.Popen(
                args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            )
        except OSError as error:
            raise SandboxError("could not start Docker") from error
        try:
            os.set_blocking(process.stdin.fileno(), False)
            os.set_blocking(process.stdout.fileno(), False)
            yield IsolatedStrategy(process, settings)
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
                removed = subprocess.run(
                    [*docker, "rm", "--force", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    timeout=5, check=False,
                )
                if removed.returncode:
                    raise SandboxError("could not confirm strategy container removal")
            finally:
                process.stdout.close()

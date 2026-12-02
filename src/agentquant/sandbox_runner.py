"""Strategy process entry point inside an offline container."""

import importlib.util
import sys
from pathlib import Path

from pydantic import TypeAdapter

from .sdk import Decision, Snapshot, StrategyContext

decision_adapter = TypeAdapter(Decision)


def main() -> None:
    entrypoint, limit = sys.argv[1:]
    maximum = int(limit)
    input_stream = sys.stdin.buffer
    protocol = sys.stdout.buffer
    # Library and strategy logging must not get mixed with protocol messages.
    sys.stdout = sys.stderr
    directory = Path("/strategy")
    sys.path.insert(0, str(directory))
    spec = importlib.util.spec_from_file_location("entrant_strategy", directory / entrypoint)
    if spec is None or spec.loader is None:
        raise RuntimeError("strategy entrypoint unavailable")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    line = input_stream.readline(maximum + 2)
    if not line.endswith(b"\n") or len(line) > maximum + 1:
        raise ValueError("invalid initialization message")
    try:
        spec.loader.exec_module(module)
        module.initialize(StrategyContext.model_validate_json(line))
    except Exception:
        protocol.write(b'{"ready":false}\n')
        protocol.flush()
        raise
    protocol.write(b'{"ready":true}\n')
    protocol.flush()

    while line := input_stream.readline(maximum + 2):
        if not line.endswith(b"\n") or len(line) > maximum + 1:
            raise ValueError("invalid input message")
        snapshot = Snapshot.model_validate_json(line)
        decision = module.on_day(snapshot)
        try:
            payload = decision_adapter.dump_json(decision_adapter.validate_python(decision))
        except ValueError:
            # The host treats a non-decision reply as invalid output.
            payload = b"null"
        protocol.write(payload + b"\n" if len(payload) <= maximum else b"null\n")
        protocol.flush()


if __name__ == "__main__":
    main()

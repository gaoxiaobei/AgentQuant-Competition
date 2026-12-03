"""Build the public entrant downloads from the SDK and public demo data."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo

from agentquant.datasets import demo_factor_package
from agentquant import sdk

destination = Path(__file__).resolve().parents[1] / "public" / "resources"
destination.mkdir(parents=True, exist_ok=True)
sdk_source = Path(sdk.__file__).read_bytes()
with ZipFile(destination / "agentquant-sdk-v1.zip", "w") as archive:
    for name, content in {
        "agentquant/__init__.py": b"",
        "agentquant/sdk.py": sdk_source,
        "requirements.txt": b"pydantic>=2,<3\n",
    }.items():
        archive.writestr(ZipInfo(name), content)

with ZipFile(destination / "keep-strategy-v1.zip", "w") as archive:
    archive.writestr(ZipInfo("manifest.json"), '{"sdk_version":"1","entrypoint":"strategy.py"}\n')
    archive.writestr(ZipInfo("strategy.py"), """from agentquant.sdk import Keep


def initialize(context):
    pass


def on_day(snapshot):
    return Keep()
""")

(destination / "factor-sample.json").write_text(demo_factor_package().model_dump_json(indent=2) + "\n")

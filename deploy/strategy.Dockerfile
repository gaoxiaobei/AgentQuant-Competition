FROM python:3.12-slim AS dependencies
COPY --from=ghcr.io/astral-sh/uv:0.9.13 /uv /usr/local/bin/uv
WORKDIR /opt/agentquant
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

FROM python:3.12-slim
COPY --from=dependencies /opt/agentquant/.venv /opt/agentquant/.venv
COPY --chmod=0644 src/agentquant/__init__.py src/agentquant/sdk.py src/agentquant/sandbox_runner.py /opt/agentquant/lib/agentquant/
RUN chmod 0755 /opt/agentquant/lib /opt/agentquant/lib/agentquant && printf '/opt/agentquant/lib\n' > /opt/agentquant/.venv/lib/python3.12/site-packages/agentquant-sdk.pth
ENV PATH="/opt/agentquant/.venv/bin:$PATH"

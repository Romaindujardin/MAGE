# Sidecar BoursoBank : CLI bourso-cli (fork 0.5.3, commit épinglé) derrière
# une API HTTP privée.
FROM rust:1-bookworm@sha256:2c873f08f668851095c2df73442a1a3097ba696d5a3ad46b05b52b69cf6b2e19 AS build

LABEL org.opencontainers.image.title="MAGE sidecar BoursoBank" \
      org.opencontainers.image.description="Sidecar BoursoBank pour MAGE (bourso-cli et API HTTP privée)" \
      org.opencontainers.image.source="https://github.com/Romaindujardin/MAGE" \
      org.opencontainers.image.licenses="Apache-2.0 WITH Commons-Clause" \
      org.opencontainers.image.base.name="docker.io/library/rust:1-bookworm@sha256:2c873f08f668851095c2df73442a1a3097ba696d5a3ad46b05b52b69cf6b2e19"

ARG BOURSO_CLI_REPOSITORY=https://github.com/Romaindujardin/bourso-api.git
ARG BOURSO_CLI_COMMIT=80c3dfc7a1b1688b32fc526d939fd2413f92072a

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && git clone "$BOURSO_CLI_REPOSITORY" /src \
  && cd /src \
  && git checkout "$BOURSO_CLI_COMMIT" \
  && cargo build --release --locked

FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76

LABEL org.opencontainers.image.title="MAGE sidecar BoursoBank" \
      org.opencontainers.image.description="Sidecar BoursoBank pour MAGE (bourso-cli et API HTTP privée)" \
      org.opencontainers.image.source="https://github.com/Romaindujardin/MAGE" \
      org.opencontainers.image.licenses="Apache-2.0 WITH Commons-Clause" \
      org.opencontainers.image.base.name="docker.io/library/python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SIDECAR_BANK=bourso \
    SIDECAR_PORT=8080 \
    BOURSO_CLI_PATH=/usr/local/bin/bourso-cli

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /src/target/release/bourso-cli /usr/local/bin/bourso-cli
COPY sidecars/bridge/server.py /opt/sidecar/server.py

RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin sidecar \
  && chmod 0755 /usr/local/bin/bourso-cli \
  && chmod 0444 /opt/sidecar/server.py

USER 10001:10001
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python3 -c "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=3).status == 200 else 1)"

ENTRYPOINT ["tini", "--"]
CMD ["python3", "/opt/sidecar/server.py"]

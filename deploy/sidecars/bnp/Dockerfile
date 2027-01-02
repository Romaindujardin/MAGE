# Sidecar BNP Paribas : CLI bnp-cli (bnp-direct) derrière une API HTTP privée.
FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76

LABEL org.opencontainers.image.title="MAGE sidecar BNP" \
      org.opencontainers.image.description="Sidecar BNP Paribas pour MAGE (bnp-direct et API HTTP privée)" \
      org.opencontainers.image.source="https://github.com/Romaindujardin/MAGE" \
      org.opencontainers.image.licenses="Apache-2.0 WITH Commons-Clause" \
      org.opencontainers.image.base.name="docker.io/library/python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIPX_HOME=/opt/pipx \
    PIPX_BIN_DIR=/usr/local/bin \
    SIDECAR_BANK=bnp \
    SIDECAR_PORT=8080 \
    BNP_CLI_PATH=/usr/local/bin/bnp-direct

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git tini \
  && pip install --no-cache-dir pipx \
  && pipx install "git+https://github.com/Romaindujardin/bnp-cli.git@7917206a6ffcb35725fede9f74aafee596cb4d86" \
  && pipx inject bnp-cli curl-cffi \
  && apt-get purge -y git \
  && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/* /root/.cache

COPY sidecars/bridge/server.py /opt/sidecar/server.py

RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin sidecar \
  && chmod 0444 /opt/sidecar/server.py

USER 10001:10001
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python3 -c "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=3).status == 200 else 1)"

ENTRYPOINT ["tini", "--"]
CMD ["python3", "/opt/sidecar/server.py"]

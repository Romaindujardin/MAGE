# Image Caddy dérivée avec le module de limitation de débit, absent de l'image
# officielle caddy:2.10-alpine (vérifié via `caddy list-modules`).
# Les images de construction et d'exécution sont épinglées par digest, et le
# module par version. Reconstruire après changement de version de Caddy ou du
# module, puis mettre à jour le tag publié sur GHCR.
FROM caddy:2.10-builder-alpine@sha256:4cff3ae272ea05842adb4546e35961e4947aeea65f80fa1eb62a35b960e84971 AS builder
RUN xcaddy build v2.10.0 \
    --with github.com/mholt/caddy-ratelimit@v0.1.0

FROM caddy:2.10-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d
COPY --from=builder /usr/bin/caddy /usr/bin/caddy

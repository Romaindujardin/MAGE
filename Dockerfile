# ── Build frontend + dépendances de production ────────────────────────────
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /app

# better-sqlite3 peut nécessiter une compilation native selon la plateforme.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_API_URL=
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build
RUN npm prune --omit=dev

# ── Image d'exécution ─────────────────────────────────────────────────────
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runtime
WORKDIR /app

LABEL org.opencontainers.image.title="MAGE" \
      org.opencontainers.image.description="MAGE — application auto-hébergée de patrimoine, budget et épargne" \
      org.opencontainers.image.source="https://github.com/Romaindujardin/MAGE" \
      org.opencontainers.image.licenses="Apache-2.0 WITH Commons-Clause" \
      org.opencontainers.image.base.name="docker.io/library/node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e"

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV SERVE_STATIC=true
ENV DATABASE_PATH=/app/data/mage.db
ENV BACKUP_DIR=/app/data/backups

# tini comme init (PID 1) pour propager SIGTERM et récolter les processus enfants.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.js ./
COPY --from=build /app/restore-database.js ./
COPY --from=build /app/server ./server
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/src/utils/database ./src/utils/database

RUN mkdir -p /app/data/backups && chown -R node:node /app
USER node

EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["tini", "--"]
CMD ["node", "server.js"]

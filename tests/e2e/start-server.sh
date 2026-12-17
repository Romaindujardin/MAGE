#!/usr/bin/env bash
# Démarre une instance MAGE isolée pour les tests e2e Playwright :
# - build Vite servi par server.js (NODE_ENV=production, SERVE_STATIC implicite)
# - base SQLite et sauvegardes dans .test-tmp/e2e (jamais data/ ni mage.db)
# - répertoire d'exécution temporaire unique hors du dossier caché .test-tmp :
#   Express refuse de servir un index.html situé sous un segment commençant par
#   un point (sendFile `dotfiles: ignore`), et un chemin fixe empêcherait deux
#   exécutions locales simultanées. Le dossier est supprimé à l'arrêt.
# - port, hôte et jeton fournis par playwright.config.ts (avec valeurs par défaut)
# - écoute uniquement sur 127.0.0.1
# - Basic Auth désactivée (REQUIRE_AUTH=false), jeton d'initialisation de test
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E_DIR="$ROOT/.test-tmp/e2e"

HOST="${E2E_HOST:-127.0.0.1}"
PORT="${E2E_PORT:-4317}"
SETUP_TOKEN="${E2E_SETUP_TOKEN:-e2e-setup-token-0123456789abcdef0123456789abcdef}"
ADMIN_USER="${E2E_ADMIN_USER:-Romain}"
ADMIN_PASSWORD="${E2E_DEFAULT_PASSWORD:-E2e-Password-123!}"
BASE_URL="http://${HOST}:${PORT}"

cd "$ROOT"
if [ "${E2E_SKIP_BUILD:-0}" != "1" ]; then
  npm run build > /dev/null
fi

RUNTIME_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mage-e2e-runtime.XXXXXX")"
cleanup() {
  if [ -n "${SERVER_PID:-}" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$RUNTIME_DIR"
}
trap cleanup EXIT INT TERM

rm -rf "$E2E_DIR"
mkdir -p "$E2E_DIR/backups" "$E2E_DIR/logs" "$RUNTIME_DIR"
# server.js résout dist/ et data/ depuis son cwd : on isole le cwd et on pointe
# dist/ vers le build du dépôt, sans jamais toucher au dossier data/ réel.
ln -s "$ROOT/dist" "$RUNTIME_DIR/dist"
cd "$RUNTIME_DIR"

env \
  NODE_ENV=production \
  HOST="$HOST" \
  PORT="$PORT" \
  APP_URL="$BASE_URL" \
  REQUIRE_AUTH=false \
  AUTH_SETUP_TOKEN="$SETUP_TOKEN" \
  DATABASE_PATH="$E2E_DIR/mage-e2e.db" \
  BACKUP_DIR="$E2E_DIR/backups" \
  MAGE_SECRET_KEY=e2e-secret-key-0123456789abcdef0123456789abcdef \
  MAGE_SESSION_SECRET=e2e-session-secret-0123456789abcdef0123456789abcdef \
  MAGE_BACKUP_KEY=e2e-backup-key-0123456789abcdef0123456789abcdef \
  TRUST_PROXY=false \
  node "$ROOT/server.js" &
SERVER_PID=$!

# Attendre le serveur puis effectuer le premier lancement sur la base neuve :
# le compte administrateur de test est créé via le véritable assistant.
for _ in $(seq 1 200); do
  if curl -fsS "$BASE_URL/api/health" >/dev/null 2>&1; then break; fi
  sleep 0.15
done
curl -fsS -X POST "$BASE_URL/api/mage/setup/admin" \
  -H "Content-Type: application/json" \
  -H "X-Setup-Token: $SETUP_TOKEN" \
  -d "{\"username\":\"$ADMIN_USER\",\"displayName\":\"$ADMIN_USER\",\"password\":\"$ADMIN_PASSWORD\"}" >/dev/null

wait "$SERVER_PID"

#!/usr/bin/env bash
# Sauvegarde automatique puis mise à jour d'une pile Docker Compose.
#
# Usage :
#   scripts/compose-update.sh [options docker compose] [options du script]
#
# Exemples :
#   scripts/compose-update.sh --build --env-file .env.production --env-file .env.caddy --profile tls
#   scripts/compose-update.sh -f docker-compose.prod.yml --env-file .env.production --env-file .env.caddy --profile tls
#
# Options du script :
#   --build     reconstruit les images locales (pas de pull)
#   --no-pull   ne lance pas docker compose pull
#
# Les autres options sont transmises à docker compose. Le script exécute
# d'abord la sauvegarde SQLite et un contrôle de fraîcheur (fichier
# mage-backup-*.db non vide de moins d'une heure) dans un conteneur one-shot
# `backup`, puis pull (sauf --build/--no-pull), puis up -d. Si la sauvegarde
# échoue, la mise à jour n'est pas lancée. Si la base est absente (installation
# initiale), la sauvegarde est ignorée.

set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$script_dir/.."

build=false
pull=true
compose_args=()

for arg in "$@"; do
  case "$arg" in
    --build)
      build=true
      pull=false
      ;;
    --no-pull)
      pull=false
      ;;
    *)
      compose_args+=("$arg")
      ;;
  esac
done

compose() {
  docker compose ${compose_args[@]+"${compose_args[@]}"} "$@"
}

# Uniquement des commandes présentes dans toutes les images publiées
# (backup-database.js et outils de base Debian) : la première mise à jour
# fonctionne avec l'image encore en service, avant reconstruction ou pull.
backup_command='set -eu
if [ ! -f "$DATABASE_PATH" ]; then
  echo "Base absente ($DATABASE_PATH) : sauvegarde pré-upgrade ignorée."
  exit 0
fi
node scripts/backup-database.js
if [ -z "$(find "$BACKUP_DIR" -maxdepth 1 -type f -name "mage-backup-*.db" -mmin -60 -size +0c -print -quit)" ]; then
  echo "Aucune sauvegarde récente et non vide dans $BACKUP_DIR" >&2
  exit 1
fi'

echo "Sauvegarde de la base avant mise à jour..."
if ! compose run --rm --no-deps -T backup sh -c "$backup_command"; then
  echo "Échec de la sauvegarde : mise à jour annulée." >&2
  exit 1
fi

if [ "$pull" = true ]; then
  echo "Récupération des images..."
  compose pull
fi

up_args=(up -d)
if [ "$build" = true ]; then
  up_args+=(--build)
fi

echo "Mise à jour de la pile..."
compose "${up_args[@]}"

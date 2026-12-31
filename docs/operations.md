# Exploitation

Ce document décrit les opérations courantes d'une instance MAGE.

## Routine

### Chaque jour

- Vérifier que l'application répond.
- Vérifier la dernière synchronisation bancaire.
- Consulter les erreurs visibles dans `Patrimoine > Connexions`.

### Chaque semaine

- Lancer une sauvegarde.
- Vérifier l'espace disque.
- Contrôler les journaux de synchronisation.
- Mettre à jour les cours si nécessaire.

### Chaque mois

- Copier une sauvegarde hors site.
- Vérifier la restauration sur une copie de test.
- Vérifier les consentements bancaires proches de l'expiration.
- Contrôler les dépendances.

## Santé

### Endpoints

```bash
curl http://127.0.0.1:3001/api/health
curl http://127.0.0.1:3001/healthz
```

La route `/api/mage/health` existe aussi, mais elle exige une session.

Réponse attendue de `/api/health` :

```json
{
  "ok": true,
  "service": "mage",
  "uptime": 3600,
  "static": true
}
```

### Docker

```bash
docker compose ps
docker compose logs --tail=100 app
docker inspect --format='{{json .State.Health}}' mage-app-1
```

Le healthcheck de l'application appelle `/api/health` toutes les 30 secondes. Caddy utilise son API admin (`127.0.0.1:2019/config/`).

### Signes d'alerte

- `uptime` repart de zéro sans redémarrage prévu.
- Les synchronisations échouent en série.
- La base grossit anormalement.
- Le disque est presque plein.
- Les sauvegardes ne sont plus créées.

## Sauvegardes

### Manuelle

```bash
npm run db:backup
```

### Planifiée

Avec Docker Compose, le service `backup` exécute `scripts/backup-scheduler.js` : il crée une sauvegarde au démarrage puis toutes les `BACKUP_INTERVAL_HOURS` heures (24 h par défaut) dans `data/backups/`, applique `BACKUP_RETENTION_DAYS` et réessaie après `BACKUP_RETRY_MINUTES` minutes en cas d'échec. Vérifiez les sauvegardes avec `docker compose logs backup` et surveillez l'âge du dernier fichier `mage-backup-*.db` (alerte si aucune sauvegarde récente). Le service ne démarre qu'une fois `app` saine et n'a aucun accès réseau. Le healthcheck HTTP hérité de l'image applicative est désactivé (`healthcheck.disable: true`) : le service n'expose aucun port. Avant une mise à jour, `scripts/compose-update.sh` crée une sauvegarde one-shot et vérifie sa fraîcheur ; le hook Helm `pre-upgrade` fait de même en Kubernetes (voir [Mise à jour](#mise-à-jour)).

Sans Docker Compose, exemple de cron quotidien à 3 h :

```cron
0 3 * * * cd /opt/mage && /usr/bin/npm run db:backup >> /var/log/mage-backup.log 2>&1
```

Vérifiez que l'utilisateur du cron a accès au dossier et à `node`.

### Hors site

```bash
rsync -av backups/ backup-host:/sauvegardes/mage/
```

Chiffrez la destination. La base contient des secrets chiffrés et des données financières.

### Archive de release chiffrée

Les archives `.magebak` ajoutent un manifeste, une compression et un chiffrement AES-256-GCM avec clé dérivée par scrypt :

```bash
export MAGE_BACKUP_KEY='phrase-secrete-longue'   # ou MAGE_BACKUP_KEY_FILE=/chemin/cle
npm run release:create -- --output backups/mage-release-2026-12-17.magebak
npm run release:verify -- backups/mage-release-2026-12-17.magebak
npm run release:restore -- backups/mage-release-2026-12-17.magebak
```

- `create` utilise `DATABASE_PATH` et écrit par défaut dans `BACKUP_DIR` (en Docker : `/app/data/backups`).
- `verify` contrôle le manifeste, l'en-tête, le tag GCM, la taille et le SHA-256 de la base sans écrire la base.
- `restore` vérifie l'archive, crée une sauvegarde de sécurité de la base actuelle et refuse d'écraser la base sans `--force`.
- Conservez `MAGE_BACKUP_KEY` hors du serveur : sans elle, l'archive est irrécupérable.

### Test de restauration

1. Copiez la base dans un environnement de test.
2. Lancez l'application sur un autre port.
3. Vérifiez la connexion.
4. Vérifiez la synthèse.
5. Supprimez l'environnement de test.

Ne testez jamais une restauration sur la base de production sans sauvegarde préalable.

## Mise à jour

### Locale

```bash
npm run db:backup
git pull
npm install
npm run test
npm run type-check
npm run build
```

Redémarrez ensuite le serveur.

### Docker

La sauvegarde avant mise à jour est automatique avec `scripts/compose-update.sh` : il exécute `scripts/backup-database.js` dans un conteneur `backup` one-shot, contrôle qu'une sauvegarde `mage-backup-*.db` non vide a moins d'une heure, puis `docker compose pull` et `docker compose up -d`. Si la sauvegarde échoue, la mise à jour n'est pas lancée ; si la base est absente (installation initiale), la sauvegarde est ignorée. Un `docker compose up -d` direct ne lance pas de sauvegarde : utilisez ce script pour une mise à jour.

```bash
git pull
scripts/compose-update.sh --build --env-file .env.production --env-file .env.caddy --profile tls
```

Avec l'image préconstruite GHCR :

```bash
git pull
scripts/compose-update.sh -f docker-compose.prod.yml --env-file .env.production --env-file .env.caddy --profile tls
```

`--build` reconstruit les images locales sans `pull` ; `--no-pull` saute le `pull`. Les autres options sont transmises à `docker compose`. Le script exige une base existante : pour une première installation, utilisez `docker compose ... up -d`.

Équivalent manuel :

```bash
docker compose run --rm --no-deps -T backup sh -c \
  "node scripts/backup-database.js && find /app/data/backups -maxdepth 1 -type f -name 'mage-backup-*.db' -mmin -60 -size +0c | grep -q ."
git pull
docker compose --env-file .env.production --env-file .env.caddy --profile tls up -d --build
```

En Kubernetes : `helm upgrade --install mage charts/mage -f values-production.yaml`. Avant chaque upgrade, un hook `pre-upgrade` (`Job <release>-backup-pre-upgrade`) exécute la sauvegarde SQLite et un contrôle de fraîcheur autonome (fichier `mage-backup-*.db` non vide de moins d'une heure) ; s'ils échouent, Helm arrête la mise à jour avant de modifier les ressources. Si la base est absente, le hook ignore la sauvegarde et la mise à jour continue. Le hook est activé par défaut (`backup.preUpgrade.enabled=true`), exige `persistence.enabled=true` et se désactive avec `--set backup.preUpgrade.enabled=false` (déconseillé sans sauvegarde externe récente). La première installation (`helm install`) n'exécute pas de hook `pre-upgrade`. Le chart publié sur GHCR OCI s'utilise avec `helm upgrade --install mage oci://ghcr.io/romaindujardin/charts/mage --version <version> -f values-production.yaml`. Les migrations de schéma sont appliquées au démarrage de l'application.

### Après mise à jour

1. Vérifiez `/api/health`.
2. Ouvrez la synthèse.
3. Vérifiez une connexion bancaire.
4. Vérifiez les paramètres.
5. Consultez les logs pour les migrations.

### Retour arrière

1. Arrêtez l'application.
2. Restaurez la sauvegarde précédente.
3. Revenez au commit précédent.
4. Reconstruisez.
5. Redémarrez.

## Journaux

### Emplacements

| Contexte | Commande |
| :--- | :--- |
| Local | Sortie du terminal `npm start` |
| Docker | `docker compose logs -f app` |
| Caddy | `docker compose logs -f caddy` |
| Cron | Fichier de redirection |

### Niveau

Les logs sont des messages console. Il n'y a pas de rotation intégrée pour le serveur local : utilisez `logrotate` ou un gestionnaire de journaux. En Docker Compose, la rotation est déjà configurée pour tous les services via `x-logging` (`json-file`, `max-size: 10m`, `max-file: 3`) ; adaptez ces valeurs si nécessaire.

### Recherche

```bash
docker compose logs app | grep -i "erreur"
docker compose logs app | grep -i "sync"
docker compose logs app | grep -i "csp"
```

Les logs ne doivent pas contenir de secrets. Si vous en voyez, traitez-le comme un incident.

## Disque

Surveillez :

- `mage.db` ;
- `mage.db-wal` ;
- `backups/` ;
- `data/` ;
- les images Docker ;
- les logs.

Le WAL peut grossir si le checkpoint échoue. Un redémarrage propre effectue un checkpoint. Une sauvegarde force aussi un checkpoint.

## Sidecars

Deux modes coexistent par banque : CLI local sur l'hôte (sans conteneur) ou conteneur sidecar dédié via Compose (profils `sidecar-bnp`, `sidecar-fortuneo`, `sidecar-bourso`). Si `<BANQUE>_SIDECAR_URL` est définie, l'application utilise le conteneur ; sinon elle utilise le CLI local.

### Vérifier la disponibilité en mode CLI local

```bash
which bourso-cli
which bnp-direct
which fortuneo-sidecar
bourso-cli --version
```

### Vérifier la disponibilité en mode conteneurisé

```bash
docker compose --env-file .env.production --profile sidecar-bnp ps
# Remplacer sidecar-bnp par sidecar-fortuneo ou sidecar-bourso.
docker compose --env-file .env.production exec sidecar-bnp \
  python3 -c "import json, urllib.request; print(json.load(urllib.request.urlopen('http://127.0.0.1:8080/health')))"
```

Le healthcheck Docker interroge `/health` (banque et disponibilité du CLI, sans authentification). Les autres routes exigent `Authorization: Bearer <BNP_SIDECAR_API_KEY>`. Les journaux se consultent avec `docker compose logs -f sidecar-bnp` ; ils ne contiennent ni identifiants ni clé API. Un conteneur dont `SIDECAR_API_KEY` fait moins de 32 caractères refuse de démarrer.

### Mettre à jour

```bash
pipx upgrade bourso-cli
```

Pour les autres CLI locaux, suivez la méthode d'installation utilisée. Pour les conteneurs, reconstruisez l'image :

```bash
docker compose --env-file .env.production --profile sidecar-bnp build --pull sidecar-bnp
docker compose --env-file .env.production --profile sidecar-bnp up -d sidecar-bnp
```

Les images publiées sont `ghcr.io/romaindujardin/mage-sidecar-bnp`, `mage-sidecar-fortuneo` et `mage-sidecar-bourso` ; surchargez-les avec `MAGE_SIDECAR_<BANQUE>_IMAGE` si nécessaire.

### Après mise à jour

- testez une synchronisation ;
- vérifiez les positions ;
- vérifiez le solde de trésorerie BoursoBank ;
- consultez les logs.

## Enable Banking

### Vérifier la configuration

`Patrimoine > Connexions` affiche :

- l'Application ID ;
- l'URL de retour ;
- l'état configuré.

### Consentements

Un consentement expiré doit être renouvelé. L'application affiche la date de fin. Un renouvellement crée une nouvelle session.

### Erreurs fréquentes

| Message | Cause |
| :--- | :--- |
| Configuration absente | Application ID ou clé manquante |
| URL de retour invalide | URL différente de celle du portail |
| Consentement expiré | Renouvellement nécessaire |
| Aucun compte | La banque n'a rien renvoyé ou les produits sont exclus |

## Sécurité opérationnelle

### Permissions

```bash
chmod 700 data backups
chmod 600 mage.db data/.mage-secret data/.mage-session-secret
```

### Exposition

- Gardez le port 3001 sur loopback.
- Utilisez HTTPS.
- Gardez HTTP Basic ou un proxy authentifiant.
- Ne partagez pas `.env.production`.
- Ne versionnez pas `data/`, `backups/` ou `secrets/`.

### Clés et accès

- Une clé API compromise doit être révoquée chez le fournisseur.
- Une clé bancaire doit être changée chez la banque.
- Une session suspecte se révoque dans `Paramètres > Sessions connectées` (session unitaire, autres sessions ou toutes). Un vol de jeton Remember Me révoque automatiquement toute la famille.
- En cas de compromission d'un profil : changer le mot de passe (toutes les sessions et jetons Remember Me sont révoqués), révoquer les jetons d'API dans `Paramètres > Jetons d'API et accès MCP`, désactiver puis réactiver la 2FA si nécessaire.
- Le journal d'audit (`Paramètres > Journal d'audit`, `GET /api/mage/auth/audit`) permet de vérifier les connexions, révocations, créations de jetons et événements OIDC/OAuth2.
- Une clé de chiffrement compromise impose de ressaisir tous les secrets.

## Incidents

### Application indisponible

1. Vérifiez le processus.
2. Vérifiez le port.
3. Vérifiez les logs.
4. Vérifiez le disque.
5. Vérifiez la base avec `PRAGMA integrity_check`.
6. Redémarrez.

### Base verrouillée

1. Arrêtez les autres instances.
2. Vérifiez qu'aucune restauration ne tourne.
3. Vérifiez l'espace disque.
4. Redémarrez.
5. Ne supprimez pas les fichiers WAL à chaud.

### Corruption

1. Arrêtez l'application.
2. Copiez la base corrompue pour analyse.
3. Restaurez la dernière sauvegarde valide.
4. Vérifiez l'intégrité.
5. Redémarrez.
6. Identifiez la cause : disque, arrêt brutal, restauration concurrente.

### Perte de la clé AES

Les données structurées restent lisibles. Les secrets ne le sont plus.

1. Définissez une nouvelle clé.
2. Redémarrez.
3. Ressaisissez les clés API.
4. Reconfigurez Enable Banking.
5. Reconnectez les sidecars si nécessaire.

### Fuite de données

1. Déconnectez l'instance.
2. Révoquez les clés API et les jetons d'API/MCP.
3. Changez les mots de passe des profils (révocation de toutes les sessions et jetons Remember Me).
4. Révoquez les sessions restantes dans les paramètres de sécurité.
5. Changez les mots de passe bancaires si nécessaire.
6. Conservez les logs et le journal d'audit.
7. Prévenez les personnes concernées.
8. Analysez la cause avant de remettre en ligne.

## Supervision simple

### Script de contrôle

```bash
#!/usr/bin/env bash
set -e
curl -fsS http://127.0.0.1:3001/api/health > /dev/null
test -s mage.db
find backups -name 'mage-backup-*.db' -mtime -2 | grep -q .
echo "OK"
```

### Métriques utiles

- disponibilité HTTP ;
- âge de la dernière sauvegarde ;
- taille de la base ;
- dernière synchronisation par connexion ;
- nombre d'erreurs de synchronisation ;
- espace disque.

## Rétention

| Donnée | Durée |
| :--- | :--- |
| Sauvegardes locales | 30 jours par défaut |
| Relevés de solde | Permanents |
| Transactions | Permanentes |
| Journaux de synchronisation | Permanents |
| Tâches sidecar | 15 minutes en mémoire |
| Conversation IA | Navigateur, jusqu'à suppression |
| Cache de cours | 15 minutes |

Adaptez la rétention aux obligations qui vous concernent. L'application n'impose pas de durée légale.

## Changement de matériel

1. Sauvegardez la base et les clés.
2. Installez l'application sur la nouvelle machine.
3. Copiez la base et `data/.mage-secret`.
4. Copiez `.env.production` si nécessaire.
5. Testez localement.
6. Basculez le DNS ou le proxy.
7. Vérifiez les callbacks Enable Banking.
8. Conservez l'ancienne machine quelques jours.

## Checklist de mise en production

- [ ] HTTPS actif.
- [ ] `REQUIRE_AUTH=true`.
- [ ] `AUTH_SETUP_TOKEN` défini (16 caractères minimum ; sinon code temporaire journalisé).
- [ ] `APP_URL` correct.
- [ ] URL de callback Enable Banking correcte.
- [ ] Port 3001 non exposé.
- [ ] Conteneurs en lecture seule, non-root, limites CPU/mémoire/PID actives.
- [ ] Caddy ne reçoit que `APP_DOMAIN` et `CADDY_CONFIG` (`.env.caddy`), jamais `.env.production`.
- [ ] `BACKUP_DIR=/app/data/backups` dans le volume persistant.
- [ ] Permissions de `data/` et `secrets/` attribuées à l'UID/GID 1000 (`data-permissions` ou montage adapté).
- [ ] Sauvegarde initiale créée.
- [ ] CronJob Helm de sauvegarde actif (activé par défaut) ou sauvegarde planifiée équivalente.
- [ ] Sauvegarde pré-upgrade opérationnelle (script Compose `scripts/compose-update.sh`, hook Helm `pre-upgrade`).
- [ ] Restauration testée.
- [ ] Archive `.magebak` créée, vérifiée et restaurée sur une copie.
- [ ] `MAGE_BACKUP_KEY` conservée hors du serveur.
- [ ] Clé AES (`data/.mage-secret` ou `MAGE_SECRET_KEY`) sauvegardée séparément.
- [ ] `CSP_MODE` laissé à `enforce` en production (ou report-only justifié).
- [ ] 2FA activée sur les profils exposés ; codes de secours conservés hors ligne.
- [ ] Journal d'audit et logs consultés.
- [ ] Healthcheck actif.
- [ ] Accès distant limité.

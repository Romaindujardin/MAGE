# Déploiement accessible depuis plusieurs appareils

Ce guide décrit une installation accessible depuis un ordinateur ou un téléphone, avec une URL HTTPS fixe et sans tunnel temporaire. Il complète [Installation](installation.md) et [Exploitation](operations.md).

Objectif : une URL HTTPS stable, utilisable depuis plusieurs appareils.

## Pourquoi pas Vercel pour toute l'application ?

Vercel convient au frontend statique, mais pas au backend actuel :

- le backend est un serveur Express permanent ;
- les données sont dans un fichier SQLite (`mage.db`) ;
- les sauvegardes, la clé de chiffrement et les secrets vivent dans `data/` ;
- `better-sqlite3` est un module natif.

Il faudrait donc sortir la base et les fichiers vers un service externe, puis
séparer frontend et backend. Ce n'est pas nécessaire pour une application
personnelle.

**Architecture recommandée : un seul serveur**, avec Express qui sert le
frontend et l'API sur la même origine, derrière Caddy pour HTTPS.

```text
Téléphone / ordinateur
        │
        ▼
https://mage.tondomaine.fr       (Caddy, certificat Let's Encrypt)
        │
        ▼
   app:3001 (Express + dist/ + SQLite)
```

## Prérequis

- un serveur ou une machine toujours allumée, avec Docker ;
- un nom de domaine qui pointe vers ce serveur (`A`/`AAAA`) ;
- les ports `80` et `443` ouverts ;
- un mot de passe pour protéger l'accès.

Si le serveur est derrière une box, il faut rediriger les ports 80 et 443 vers
la machine. Si ce n'est pas possible, un tunnel Cloudflare **nommé** avec un
domaine fixe reste une alternative.

## 1. Configurer le domaine et les secrets

```bash
cp .env.production.example .env.production
chmod 600 .env.production
```

Modifier `.env.production` :

```bash
APP_DOMAIN=mage.tondomaine.fr
APP_URL=https://mage.tondomaine.fr
ENABLE_BANKING_REDIRECT_URI=https://mage.tondomaine.fr/api/mage/connections/enable-banking/callback
BASIC_AUTH_USER=mage
BASIC_AUTH_PASSWORD=un-mot-de-passe-long-et-unique
REQUIRE_AUTH=true
AUTH_SETUP_TOKEN=
# Administrateurs de la configuration Enable Banking (liste CSV).
ADMIN_USERS=Romain
BACKUP_DIR=/app/data/backups
# CSP bloquante par défaut en production ; report-only seulement en dépannage.
# CSP_MODE=report-only
```

Caddy reçoit `APP_DOMAIN` par un fichier séparé `.env.caddy` (copié depuis `.env.caddy.example`), jamais par `.env.production` : les secrets applicatifs ne sont pas exposés au proxy.

Renseigner `AUTH_SETUP_TOKEN` avec un jeton aléatoire (le laisser vide
désactive la création de profil). Pour le mot de passe et le jeton
d'initialisation, on peut générer des valeurs sans caractères spéciaux :

```bash
openssl rand -hex 24
```

`docker-compose.yml` impose `REQUIRE_AUTH=true` : sans
`BASIC_AUTH_USER`/`BASIC_AUTH_PASSWORD`, le conteneur refuse de démarrer. Si un
reverse proxy authentifie déjà les utilisateurs, cette protection ne doit être
désactivée que par un override Compose explicite.

`AUTH_SETUP_TOKEN` protège `/auth/setup`. En production, sans ce jeton, la
création de profil est désactivée (les profils existants peuvent toujours se
connecter). Le code est demandé une fois dans l'interface lors de la création
d'un profil, puis pour chaque nouveau profil du foyer.

`ADMIN_USERS` est une liste de noms séparés par des virgules (par exemple
`Romain,Sophie`). Seuls ces profils peuvent modifier ou supprimer la
configuration globale Enable Banking. Si la variable est absente, le profil
créé en premier devient administrateur ; les autres profils reçoivent
`canManage=false` et l'API refuse leurs mutations avec `403`.

`CSP_MODE` contrôle l'en-tête Content-Security-Policy émis par Express :
en production, `enforce` est la valeur par défaut et bloque les ressources non
autorisées ; `report-only` permet de revenir temporairement à la collecte sur
`/api/csp-report`. En développement et en test, le mode reste `report-only`
pour Vite. Caddy ne duplique pas cet en-tête pour que le mode choisi s'applique
réellement ; il conserve les autres en-têtes de sécurité.

Le nom de domaine doit être le même partout : `APP_DOMAIN`, `APP_URL` et l'URL
de retour Enable Banking.

## 2. Récupérer les données existantes

Arrêter l'application locale, puis préparer la base Docker avec le script
dédié (API backup SQLite, vérification d'intégrité, permissions `0600`) :

```bash
npm run db:prepare-docker
```

Le script lit `mage.db` et écrit `data/mage.db`. Il refuse
d'écraser une base Docker non vide sans `--force`. Vérifier ensuite :

```bash
ls -l data/mage.db
```

Si `data/mage.db` est absent ou fait 0 octet, le conteneur démarrera sur
une base vide : l'historique, les comptes et les secrets déjà enregistrés ne
seront pas visibles.

Copier sur le serveur :

- `data/mage.db` ;
- `data/.mage-secret` (indispensable pour déchiffrer les clés déjà
  enregistrées) ;
- `data/.mage-session-secret` (indispensable pour valider les sessions
  existantes) ;
- éventuellement les autres fichiers de `data/` et `backups/`.

Si `data/.mage-secret` est perdu, les secrets stockés en base ne peuvent
plus être déchiffrés. On peut aussi fournir la même clé via
`MAGE_SECRET_KEY`. De même, `MAGE_SESSION_SECRET` peut remplacer le
fichier de signature des sessions.

En Docker, la base utilisée est `/app/data/mage.db` (variable
`DATABASE_PATH`) et le volume `./data:/app/data` conserve la base, les clés
locales et les miroirs JSON.

## 3. Clé Enable Banking

Deux possibilités :

1. **Via l'interface** : après le déploiement, aller dans
   `Patrimoine > Connexions` et saisir l'Application ID, la clé PEM et l'URL de
   retour.
2. **Via l'environnement** (recommandé en production) :

```bash
mkdir -p secrets
cp /chemin/vers/application.pem secrets/enablebanking.pem
chmod 600 secrets/enablebanking.pem
```

Puis dans `.env.production` :

```bash
ENABLE_BANKING_APP_ID=00000000-0000-0000-0000-000000000000
ENABLE_BANKING_PRIVATE_KEY_PATH=/app/secrets/enablebanking.pem
```

Les variables d'environnement sont prioritaires sur la configuration stockée
en base.

## Sidecars bancaires (optionnel)

Les sidecars BoursoBank, BNP Paribas et Fortuneo sont des CLI Python locaux.
Ils ne sont pas inclus dans l'image Docker : pour les utiliser, installez-les
sur la machine hôte et rendez leurs commandes accessibles au processus Node.

```bash
# BNP Paribas
pipx install "git+https://github.com/Romaindujardin/bnp-cli.git@v0.2.0"
pipx inject bnp-cli curl-cffi

# Fortuneo
pipx install "git+https://github.com/Romaindujardin/fortuneo-cli.git@v0.2.0"
```

Puis dans `.env.production` :

```bash
BOURSO_CLI_PATH=/home/mage/.local/bin/bourso-cli
BOURSO_TIMEOUT_MS=300000
BOURSO_MAX_OUTPUT_BYTES=10485760
BNP_CLI_PATH=/home/mage/.local/bin/bnp-direct
FORTUNEO_CLI_PATH=/home/mage/.local/bin/fortuneo-sidecar
BNP_MFA_TIMEOUT_SECONDS=180
BNP_TIMEOUT_MS=300000
FORTUNEO_OTP_TIMEOUT_SECONDS=180
FORTUNEO_TIMEOUT_MS=300000
```

Le CLI BoursoBank doit exposer la commande `summary` (fork 0.5.3 ou plus) : elle fournit le cash réel et les positions dans le même appel. Avec une version plus ancienne, les comptes-titres restent en statut `partial` ; leur cash est effacé et le solde du compte sert de valeur de repli.

Les trois sidecars détectent aussi leur commande dans `~/.local/bin` et dans le `PATH`. Le CLI BNP ne fournit pas de positions détaillées : un PEA ou un compte-titres BNP est valorisé par son solde global. Une position Fortuneo sans ISIN ni ticker garde le prix du sidecar et ne peut pas être rafraîchie par le service de marché.

La synchronisation BoursoBank est asynchrone : le serveur renvoie un `jobId`, attend la validation mobile (`mfa_required`) et expose l'annulation du job. `BOURSO_TIMEOUT_MS` doit rester supérieur au délai de validation mobile du CLI (300 000 ms par défaut). Le dashboard affiche le QR code quand le CLI le demande.

Avec Docker, montez les binaires et leurs dépendances dans le conteneur, ou
lancez l'application directement avec `npm start` sur l'hôte. Le sidecar est
prioritaire sur Enable Banking dès qu'une connexion sidecar existe pour la
banque. Le code secret BNP et le mot de passe Fortuneo sont demandés à chaque
synchronisation et ne sont jamais enregistrés.

## 4. Lancer

Arrêter d'abord l'éventuel `npm start` local sur le port 3001, sinon Docker ne
pourra pas publier le port.

```bash
mkdir -p data secrets
cp .env.caddy.example .env.caddy
chmod 600 .env.production .env.caddy
# Le conteneur tourne avec l'utilisateur node (UID 1000).
# Sur un serveur Linux, s'assurer qu'il peut écrire dans data/ :
sudo chown -R 1000:1000 data secrets
chmod 600 secrets/enablebanking.pem 2>/dev/null || true

docker compose --env-file .env.production --env-file .env.caddy --profile tls up -d --build
docker compose logs -f app
```

Caddy demande automatiquement un certificat Let's Encrypt. Vérifier :

```bash
curl -I https://mage.tondomaine.fr
curl https://mage.tondomaine.fr/api/health
```

Le navigateur demandera le couple `BASIC_AUTH_USER` /
`BASIC_AUTH_PASSWORD` une fois.

## 5. Déclarer l'URL dans Enable Banking

Dans l'application Enable Banking Production, ajouter exactement :

```text
https://mage.tondomaine.fr/api/mage/connections/enable-banking/callback
```

Puis reconnecter la banque depuis `Patrimoine > Connexions`. L'URL doit être
identique, caractère pour caractère, à `ENABLE_BANKING_REDIRECT_URI`.

## 6. Mise à jour

```bash
git pull
docker compose --env-file .env.production --env-file .env.caddy --profile tls up -d --build
```

### Image préconstruite (GHCR)

Le workflow `ci.yml` teste et construit l'application ; après le succès de `ci-ok`, il appelle le workflow réutilisable `docker-publish.yml` pour publier une image multi-arch (`linux/amd64`, `linux/arm64`) sur GHCR. Pour l'utiliser sans build local :

```bash
docker compose --env-file .env.production --env-file .env.caddy \
  -f docker-compose.prod.yml --profile tls up -d
```

Choisissez une version avec `MAGE_IMAGE_TAG=1.0.0` dans `.env.production` ou l'environnement (pour un tag `v1.0.0`, l'image est publiée sous `1.0.0`, sans le préfixe `v`). Les migrations de schéma sont appliquées automatiquement au démarrage.

### Kubernetes (Helm)

Le chart `charts/mage` déploie l'image GHCR, un PVC `/app/data`, un Service, un Ingress optionnel, une NetworkPolicy, des sondes et un CronJob de sauvegarde optionnel. À chaque tag `v*`, le job `publish` de `ci.yml` (après le succès de `ci-ok`) appelle le workflow réutilisable `docker-publish.yml` qui publie aussi le chart sur GHCR OCI (`oci://ghcr.io/romaindujardin/charts/mage`). Depuis le dépôt :

```bash
helm upgrade --install mage charts/mage \
  --set image.tag=latest \
  --set secret.basicAuthPassword='un-mot-de-passe-long' \
  --set secret.authSetupToken="$(openssl rand -hex 24)" \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=mage.tondomaine.fr \
  --set backup.enabled=true
```

Ou directement depuis GHCR OCI, avec la version publiée. Pour le tag `v1.0.0`, le workflow publie le chart en version `1.0.0` (sans le préfixe `v`) et l'image avec le tag `1.0.0` :

```bash
helm upgrade --install mage oci://ghcr.io/romaindujardin/charts/mage \
  --version 1.0.0 \
  --set image.tag=1.0.0 \
  --set secret.basicAuthPassword='un-mot-de-passe-long' \
  --set secret.authSetupToken="$(openssl rand -hex 24)" \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=mage.tondomaine.fr \
  --set backup.enabled=true
```

Le pod tourne en non-root (UID 1000), système de fichiers en lecture seule, toutes capacités supprimées, avec limites CPU/mémoire. Utilisez `secret.existingSecret` pour fournir les secrets par un Secret Kubernetes existant, et `config.extraEnv` pour OIDC ou d'autres variables non sensibles.

## Sans domaine : Tailscale Funnel

Si vous n'avez pas de nom de domaine, Tailscale Funnel peut fournir une URL HTTPS
fixe du type `https://machine.tailnet.ts.net`, sans ouvrir de ports.

1. Installez Tailscale sur le serveur ou la machine qui héberge l'application.
2. Connectez-vous et activez HTTPS/Funnel dans la console Tailscale.
3. Lancez l'application, puis `tailscale funnel 3001`.
4. Récupérez l'URL affichée par `tailscale funnel status`.
5. Utilisez cette URL pour `APP_URL` et l'URL de retour Enable Banking.

La machine doit rester allumée et connectée à Tailscale. Funnel est accessible
depuis Internet : garder impérativement la protection Basic auth.

## Sans IP publique : tunnel Cloudflare nommé

Un Quick Tunnel (`trycloudflare.com`) change d'URL à chaque redémarrage : il
ne convient pas à une URL de retour Enable Banking stable. Un tunnel nommé
avec un domaine Cloudflare donne une URL fixe, sans ouvrir les ports 80/443.

Principe :

1. créer un tunnel nommé dans Cloudflare Zero Trust ;
2. lui associer un hostname public, par exemple
   `mage.tondomaine.fr` ;
3. faire pointer le tunnel vers `http://127.0.0.1:3001` (l'app Docker sans
   Caddy) ;
4. mettre `APP_URL=https://mage.tondomaine.fr` et la même URL de retour
   Enable Banking ;
5. lancer seulement l'application : `docker compose up -d app`.

Cloudflare termine le HTTPS. Garder la protection Basic auth de l'application,
puisque le tunnel est public.

## Reverse proxy existant

Si Nginx, Traefik ou un autre proxy gère déjà le HTTPS sur le serveur :

```bash
docker compose up -d app
```

Faire pointer le proxy vers `127.0.0.1:3001`. Garder `TRUST_PROXY=1` et
`APP_URL=https://...` dans `.env.production`. Dans ce cas, ne pas démarrer le
profil `tls`.

## Sécurité et comptes

Chaque profil « Romain / Sophie » possède désormais son propre mot de passe
(8 caractères minimum). Le serveur délivre un cookie de session HttpOnly,
SameSite=Lax, `Secure` en production, valable 12 h par défaut et adossé à une
session serveur révocable. Le cookie « Remember Me » dure 30 jours, tourne à
chaque usage et révoque toute la famille en cas de rejeu suspect. Les routes
`/api` protégées refusent toute requête sans session valide ou avec un
`user_id` différent du profil authentifié (les routes de connexion,
`/api/health`, les callbacks OAuth et les points d'entrée OAuth2/MCP/OIDC
publics restent accessibles ; `/api/mage/health` exige une session).
La 2FA TOTP, la révocation de sessions, les jetons d'API à portées, le serveur
MCP, OAuth2 et le SSO OIDC se gèrent dans les paramètres de sécurité. Les clés API et les
identifiant client BoursoBank, le numéro client BNP et l'identifiant Fortuneo
sont chiffrés côté serveur, rattachés au profil, ne sont plus stockés dans le
navigateur et ne sont jamais renvoyés en clair par l'API. Le mot de passe
BoursoBank et les codes secrets BNP/Fortuneo ne sont jamais persistés.

La protection HTTP Basic reste utile en défense en profondeur, mais elle ne
remplace pas les mots de passe des profils. Pour un accès public, utiliser un
mot de passe Basic long, ou placer l'application derrière Cloudflare Access, un
VPN (Tailscale/WireGuard) ou un reverse proxy avec authentification.

Les fichiers `data/.mage-secret` et `data/.mage-session-secret` sont
générés en `0600`. Ne les exposez jamais et sauvegardez-les avec la base.

Le port `3001` est publié uniquement sur `127.0.0.1` par Docker Compose. Ne pas
le changer en `0.0.0.0:3001` : tout passage depuis Internet doit rester derrière
Caddy, Cloudflare ou le reverse proxy TLS.

## Sauvegardes

Sauvegarder régulièrement :

- `data/mage.db` (base SQLite) ;
- `data/.mage-secret` (clé de chiffrement des secrets) ;
- `data/.mage-session-secret` (clé de signature des sessions) ;
- éventuellement `data/*.json` et `backups/` ;
- `.env.production` et `secrets/enablebanking.pem` (à stocker de façon
  sécurisée, jamais dans Git).

Sauvegarde cohérente à chaud (API backup SQLite) :

```bash
npm run db:backup
# ou, en Docker (BACKUP_DIR=/app/data/backups est déjà défini dans Compose) :
docker compose exec app node scripts/backup-database.js

# Purge selon la politique de rétention (30 jours par défaut) :
npm run db:prune-backups
npm run db:prune-backups -- --days 7 --dry-run
```

`BACKUP_RETENTION_DAYS` permet de modifier la rétention. La purge est aussi
exécutée après chaque sauvegarde réussie, et supprime les fichiers annexes
`-wal`/`-shm` des sauvegardes retirées.

Archive de release chiffrée (AES-256-GCM + scrypt, vérifiable et restaurable) :

```bash
export MAGE_BACKUP_KEY='phrase-secrete-longue'   # ou MAGE_BACKUP_KEY_FILE
npm run release:create
npm run release:verify -- backups/mage-release-AAAA-MM-JJ.magebak
# arrêter le serveur puis :
npm run release:restore -- backups/mage-release-AAAA-MM-JJ.magebak
```

En Docker : `docker compose exec -e MAGE_BACKUP_KEY=... app node scripts/release-archive.js create`. Conservez la clé hors du serveur ; sans elle l'archive est irrécupérable.

Lors de la suppression d'un profil, le serveur applique immédiatement la même
suppression logique aux sauvegardes accessibles dans `BACKUP_DIR`, puis
compacte chaque copie et restaure sa date de modification d'origine. Les
copies externes, hors ligne ou déjà sorties de `BACKUP_DIR` ne peuvent pas être
modifiées : elles restent soumises à la rétention et doivent être détruites
manuellement si nécessaire.

Restauration : arrêter le serveur, puis :

```bash
npm run db:restore -- backups/mage-backup-AAAA-MM-JJ.db
# ou, en Docker :
docker compose stop app
docker compose run --rm -e BACKUP_DIR=/app/data/backups app \
  node restore-database.js /app/data/backups/mage-backup-AAAA-MM-JJ.db
```

Si des fichiers `-wal`/`-shm` subsistent après l'arrêt, ajoutez `--force`
uniquement après avoir vérifié qu'aucun processus n'utilise la base.

Le script vérifie l'intégrité de la sauvegarde, crée une sauvegarde de sécurité
de la base actuelle et refuse de restaurer si des fichiers `-wal`/`-shm`
indiquent que le serveur tourne encore (sauf `--force`).

## Alternative : frontend Vercel + backend serveur

C'est possible, mais moins simple et **non recommandé** pour cette application :

1. déployer le backend et SQLite sur le serveur ;
2. builder le frontend avec `VITE_API_URL=https://api.tondomaine.fr` ;
3. autoriser cette origine avec `CORS_ORIGINS=https://mage.tondomaine.fr` ;
4. configurer Enable Banking avec l'URL du backend.

Le cookie de session et la protection HTTP Basic fournis ici sont prévus pour
un déploiement **même origine**. En mode séparé, les appels du frontend vers
l'API doivent inclure `credentials: "include"`, l'origine doit être autorisée
par `CORS_ORIGINS`, et les deux domaines doivent rester *same-site* pour que le
cookie `SameSite=Lax` soit envoyé. Le plus simple reste le déploiement
mono-serveur, qui évite ces contraintes.

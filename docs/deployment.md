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

Renseigner `AUTH_SETUP_TOKEN` avec un jeton aléatoire de 16 caractères minimum.
S'il est absent ou trop court, un code d'installation temporaire est généré au
démarrage et affiché dans les journaux (jamais par l'API) ; définissez un jeton
fixe en production. Pour le mot de passe et le jeton d'initialisation, on peut
générer des valeurs sans caractères spéciaux :

```bash
openssl rand -hex 24
```

`docker-compose.yml` impose `REQUIRE_AUTH=true` : sans
`BASIC_AUTH_USER`/`BASIC_AUTH_PASSWORD`, le conteneur refuse de démarrer. Si un
reverse proxy authentifie déjà les utilisateurs, cette protection ne doit être
désactivée que par un override Compose explicite.

`AUTH_SETUP_TOKEN` protège `/auth/setup`. Un code d'installation est toujours
exigé : le jeton fixe s'il est défini, sinon le code temporaire journalisé au
démarrage (uniquement tant que l'initialisation du premier compte n'est pas
terminée). Les profils existants peuvent toujours se connecter. Le code est
demandé une fois dans l'interface lors de la création d'un profil, puis pour
chaque nouveau profil du foyer.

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
réellement ; il conserve les autres en-têtes de sécurité. Les polices Inter
sont auto-hébergées sous `/fonts` : aucune requête n'est faite vers Google
Fonts.

HSTS : le Caddyfile public (`Caddyfile`, certificat Let's Encrypt) ajoute
`Strict-Transport-Security` un an avec `includeSubDomains`. Le mode CA interne
ne l'envoie jamais. Express n'émet HSTS que si `HSTS_ENABLED=true` et que la
requête est HTTPS : inutile derrière le Caddy public, utile pour un accès HTTPS
public sans Caddy (Funnel, Cloudflare Tunnel, proxy personnel). N'activez pas
`HSTS_ENABLED` avec une CA interne.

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

Les sidecars BoursoBank, BNP Paribas et Fortuneo sont des CLI externes. Deux
modes sont disponibles : conteneurs sidecars dédiés (recommandé avec Docker) ou
CLI locaux sur l'hôte (mode historique, sans conteneur). Dans les deux cas, le
sidecar est prioritaire sur Enable Banking dès qu'une connexion sidecar existe
pour la banque. Le code secret BNP, le code SMS Fortuneo et les mots de passe
sont demandés à chaque synchronisation et ne sont jamais enregistrés.

### Conteneurs sidecars avec Compose

Chaque banque a son propre service Compose, sous un profil optionnel :

| Banque | Profil | Service | Image GHCR |
| :--- | :--- | :--- | :--- |
| BNP Paribas | `sidecar-bnp` | `sidecar-bnp` | `ghcr.io/romaindujardin/mage-sidecar-bnp` |
| Fortuneo | `sidecar-fortuneo` | `sidecar-fortuneo` | `ghcr.io/romaindujardin/mage-sidecar-fortuneo` |
| BoursoBank | `sidecar-bourso` | `sidecar-bourso` | `ghcr.io/romaindujardin/mage-sidecar-bourso` |

Les images embarquent les CLI épinglés (`bnp-cli` au commit `7917206`, `fortuneo-cli`
au commit `60180b7`, fork `bourso-api` 0.5.3 au commit `80c3dfc7`) et une API HTTP privée (port 8080
interne) protégée par une clé API distincte par sidecar. Aucun port n'est publié
sur l'hôte : l'application est la seule autre participante du réseau Docker dédié
à la banque (`sidecar_bnp`, `sidecar_fortuneo`, `sidecar_bourso`). Les sidecars ne
partagent pas `mage_proxy` et ne peuvent pas se joindre entre eux. Leur accès
sortant HTTPS reste nécessaire pour joindre les sites bancaires.

Générez une clé différente par banque (32 caractères minimum) :

```bash
openssl rand -hex 24   # BNP_SIDECAR_API_KEY
openssl rand -hex 24   # FORTUNEO_SIDECAR_API_KEY
openssl rand -hex 24   # BOURSO_SIDECAR_API_KEY
```

Dans `.env.production`, renseignez la clé et l'URL interne du sidecar pour chaque
banque à activer :

```bash
BNP_SIDECAR_URL=http://sidecar-bnp:8080
BNP_SIDECAR_API_KEY=une-cle-distincte-pour-bnp
FORTUNEO_SIDECAR_URL=http://sidecar-fortuneo:8080
FORTUNEO_SIDECAR_API_KEY=une-cle-distincte-pour-fortuneo
BOURSO_SIDECAR_URL=http://sidecar-bourso:8080
BOURSO_SIDECAR_API_KEY=une-cle-distincte-pour-bourso
```

Démarrez ensuite l'application avec les profils des banques voulues (en local
avec build, ou en production avec les images GHCR) :

```bash
docker compose --env-file .env.production --profile tls \
  --profile sidecar-bnp --profile sidecar-fortuneo up -d --build

# Production (images publiées ; surchargez MAGE_SIDECAR_*_IMAGE avec un digest
# ghcr.io/...@sha256:... pour épingler une version précise)
docker compose --env-file .env.production --env-file .env.caddy \
  -f docker-compose.prod.yml --profile tls --profile sidecar-bourso up -d
```

Si le port `3001` est déjà utilisé sur l'hôte, définissez `MAGE_HOST_PORT=3002`
dans `.env.production` : Compose publie alors l'application sur
`127.0.0.1:3002` sans changer le port interne du conteneur.

Si `*_SIDECAR_URL` est vide ou absente pour une banque, l'application conserve le
mode CLI local pour cette banque. Si l'URL est définie sans clé API, la requête
échoue explicitement (`*_SIDECAR_CONFIG`). Le sidecar refuse de démarrer si
`SIDECAR_API_KEY` fait moins de 32 caractères. Une URL définie mais un sidecar
arrêté produit une erreur `*_SIDECAR_UNAVAILABLE` ; l'application ne bascule pas
silencieusement vers le CLI local. Vérifiez la santé et les journaux :

```bash
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs -f sidecar-bnp
```

Chaque sidecar tourne en lecture seule, sans privilèges (`cap_drop: ALL`,
`no-new-privileges`), avec `/tmp` en `tmpfs` et des limites CPU/mémoire/PID. Les
identifiants ne sont jamais journalisés ni persistés : seuls les fichiers de
validation éphémères (0600) et le répertoire privé de la tâche sont utilisés,
puis supprimés. Le `.dockerignore` racine n'affecte pas les images sidecars, qui
utilisent le contexte `./deploy`.

### CLI locaux sur l'hôte (mode historique)

Pour utiliser les CLI installés directement sur la machine (hors Docker) :

```bash
# BNP Paribas
pipx install "git+https://github.com/Romaindujardin/bnp-cli.git@7917206a6ffcb35725fede9f74aafee596cb4d86"
pipx inject bnp-cli curl-cffi

# Fortuneo
pipx install "git+https://github.com/Romaindujardin/fortuneo-cli.git@60180b7f5a6a3f9245228aed1400a3a28d3af086"
```

Puis dans `.env.production` (sans les variables `*_SIDECAR_URL`) :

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

La synchronisation BoursoBank est asynchrone : le serveur renvoie un `jobId`, attend la validation mobile (`mfa_required`) et expose l'annulation du job. `BOURSO_TIMEOUT_MS` doit rester supérieur au délai de validation mobile du CLI (300 000 ms par défaut). Le dashboard affiche le QR code quand le CLI le demande. En mode conteneurisé, les mêmes jobs, délais, validation MFA/OTP, QR code et annulation sont conservés ; l'application garde la base, le chiffrement des identifiants et la rédaction des erreurs.

## 4. Lancer

Arrêter d'abord l'éventuel `npm start` local sur le port 3001, sinon Docker ne
pourra pas publier le port.

```bash
mkdir -p data secrets
cp .env.caddy.example .env.caddy
chmod 600 .env.production .env.caddy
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

La sauvegarde avant mise à jour est automatique avec `scripts/compose-update.sh` : le script crée une sauvegarde SQLite et vérifie sa fraîcheur dans un conteneur `backup` one-shot, puis exécute `docker compose pull` et `docker compose up -d`. Si la sauvegarde échoue, la mise à jour n'est pas lancée ; si la base est absente, la sauvegarde est ignorée. Un `docker compose up -d` direct ne lance pas de sauvegarde : utilisez ce script pour une mise à jour.

```bash
git pull
scripts/compose-update.sh --build --env-file .env.production --env-file .env.caddy --profile tls
```

`--build` reconstruit les images locales sans `pull` ; `--no-pull` saute le `pull` ; les autres options sont transmises à `docker compose`.

### Image préconstruite (GHCR)

Le workflow `ci.yml` teste et construit l'application ; après le succès de `ci-ok`, il appelle le workflow réutilisable `docker-publish.yml` pour publier une image multi-arch (`linux/amd64`, `linux/arm64`) sur GHCR. Pour l'utiliser sans build local :

```bash
git pull
scripts/compose-update.sh -f docker-compose.prod.yml \
  --env-file .env.production --env-file .env.caddy --profile tls
```

L'image applicative GHCR est épinglée par digest par défaut dans `docker-compose.prod.yml` (digest de la dernière image publiée). Pour déployer une version précise, surchargez `MAGE_IMAGE=ghcr.io/romaindujardin/mage:1.0.0` (pour un tag Git `v1.0.0`, l'image est publiée sous `1.0.0`, sans le préfixe `v`) ; ne déployez pas `latest` en production. Après chaque release, mettez à jour le digest dans `docker-compose.prod.yml` et `charts/mage/values.yaml` :

```bash
docker buildx imagetools inspect ghcr.io/romaindujardin/mage:1.0.0 --format '{{json .Manifest.Digest}}'
```

L'image Node et les images de base de l'image Caddy dérivée (`deploy/caddy.Dockerfile`, module `caddy-ratelimit`) sont épinglées par digest ; l'image Caddy locale est construite depuis ce fichier, et sa variante préconstruite est publiée sur GHCR sous `ghcr.io/romaindujardin/mage-caddy:2.10-ratelimit` (surchargez `MAGE_CADDY_IMAGE` pour épingler un digest). Cette image applique dans Caddy 600 requêtes par minute et par IP, et 120 requêtes par minute et par IP sous `/api/*`, avec réponse 429 et `Retry-After`. Le tag GHCR `2.10-ratelimit` est mis à jour par la CI ; après publication, épinglez son digest en production via `MAGE_CADDY_IMAGE=ghcr.io/romaindujardin/mage-caddy@sha256:...`. Les migrations de schéma sont appliquées automatiquement au démarrage.

Au démarrage, le service one-shot `data-permissions` attribue `./data` et `./secrets` à l'UID/GID 1000 (`chown -R 1000:1000`) et applique les modes `0700` aux dossiers et `0600` aux fichiers de `secrets/` avant de lancer l'application. Aucun `sudo chown` manuel n'est nécessaire sur un système de fichiers Linux local ; sur un montage réseau qui refuse `chown` (CIFS/SMB), montez le volume avec `uid=1000,gid=1000`, appliquez les permissions côté serveur et définissez `SKIP_DATA_PERMISSIONS=true` pour neutraliser ce service. Le service `backup` démarre avec la pile, exécute une sauvegarde SQLite immédiatement puis toutes les `BACKUP_INTERVAL_HOURS` heures (24 h par défaut) dans `data/backups`, sans réseau, et applique `BACKUP_RETENTION_DAYS`. Le script `scripts/compose-update.sh` réutilise ce service pour créer la sauvegarde avant mise à jour ; il fonctionne avec l'image encore en service avant reconstruction ou `pull`.

### Kubernetes (Helm)

Le chart `charts/mage` déploie l'image GHCR, un PVC `/app/data`, un Service, un Ingress optionnel, une NetworkPolicy (egress HTTPS limité hors plages privées, boucle locale, CGNAT et métadonnées cloud), des sondes et un CronJob de sauvegarde activé par défaut (`backup.enabled=true`, désactivable). Une seule réplique est autorisée : `replicaCount` supérieur à 1 fait échouer le rendu (SQLite et volume RWO). L'image GHCR est épinglée par digest par défaut (`image.digest`, à mettre à jour à chaque release) ; `image.tag` est prioritaire pour cibler une version publiée. `config.appUrl` alimente `APP_URL` pour le CORS/CSRF et les callbacks OAuth ; s'il est vide, il est dérivé du premier host Ingress en `https://` et doit être défini explicitement sans Ingress. À chaque tag `v*`, le job `publish` de `ci.yml` (après le succès de `ci-ok`) appelle le workflow réutilisable `docker-publish.yml` qui publie aussi le chart sur GHCR OCI (`oci://ghcr.io/romaindujardin/charts/mage`). Depuis le dépôt :

```bash
helm upgrade --install mage charts/mage \
  --set secret.basicAuthPassword='un-mot-de-passe-long' \
  --set secret.authSetupToken="$(openssl rand -hex 24)" \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=mage.tondomaine.fr \
  --set config.appUrl=https://mage.tondomaine.fr \
  --set config.trustProxy=10.0.0.10 \
  --set config.hstsEnabled=true
```

`config.trustProxy` est vide par défaut. Avec `ingress.enabled=true`, le rendu du chart échoue tant que vous ne fournissez pas l'IP exacte ou le CIDR stable des **pods** du contrôleur Ingress : le contrôleur se connecte au pod applicatif avec son IP de pod, jamais avec le ClusterIP de son Service. Le chart refuse les nombres de sauts (`"1"`), `true`, `false`, `loopback` et les CIDR universels (`0.0.0.0/0`, `::/0`) : seules les IP et les CIDR exacts (séparés par des virgules si nécessaire) sont acceptés. Sans Ingress, la valeur vide est rendue en `loopback` : MAGE ne fait confiance qu'à la boucle locale. Pour ingress-nginx :

```bash
kubectl get pods -n ingress-nginx \
  -l app.kubernetes.io/component=controller \
  -o jsonpath='{.items[*].status.podIP}'
```

Reportez cette IP (ou un CIDR qui ne couvre que ces pods) dans `config.trustProxy`, à la place de `10.0.0.10` dans les exemples. Si les pods du contrôleur changent d'IP, utilisez un CIDR dédié à ces pods ; à défaut, conservez la NetworkPolicy stricte. Sans Ingress, laissez `config.trustProxy` vide ; pour un proxy qui précède le Service, indiquez son IP ou son CIDR exact.

Avant chaque `helm upgrade`, un hook `pre-upgrade` (`Job <release>-backup-pre-upgrade`, mêmes sécurité et volume que l'application) crée une sauvegarde SQLite dans `/app/data/backups` et contrôle sa fraîcheur avec un script shell autonome (fichier `mage-backup-*.db` non vide de moins d'une heure), sans dépendre d'un nouveau script embarqué dans l'image. Si la sauvegarde échoue, Helm arrête la mise à jour avant de modifier les ressources. Si la base est absente, le hook ignore la sauvegarde et la mise à jour continue. Le hook est activé par défaut (`backup.preUpgrade.enabled=true`), exige `persistence.enabled=true` et se désactive avec `--set backup.preUpgrade.enabled=false`. La première installation (`helm install`) n'exécute pas de hook `pre-upgrade` : la base n'existe pas encore.

Ou directement depuis GHCR OCI, avec la version publiée. Pour le tag `v1.0.0`, le workflow publie le chart en version `1.0.0` (sans le préfixe `v`) et l'image avec le tag `1.0.0` :

```bash
helm upgrade --install mage oci://ghcr.io/romaindujardin/charts/mage \
  --version 1.0.0 \
  --set image.tag=1.0.0 \
  --set secret.basicAuthPassword='un-mot-de-passe-long' \
  --set secret.authSetupToken="$(openssl rand -hex 24)" \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=mage.tondomaine.fr \
  --set config.appUrl=https://mage.tondomaine.fr \
  --set config.trustProxy=10.0.0.10 \
  --set config.hstsEnabled=true
```

Le pod tourne en non-root (UID 1000), système de fichiers en lecture seule, toutes capacités supprimées, avec limites CPU/mémoire. Utilisez `secret.existingSecret` pour fournir les secrets par un Secret Kubernetes existant, et `config.extraEnv` pour OIDC ou d'autres variables non sensibles. `config.hstsEnabled` est désactivé par défaut : activez-le pour un Ingress TLS avec certificat publiquement approuvé, laissez-le désactivé avec une CA interne.

## Sans domaine public : serveur privé avec Caddy et CA interne

Ce mode publie MAGE uniquement sur votre réseau local, sans domaine public, sans
Let's Encrypt et sans redirection de ports sur la box. Caddy signe le
certificat avec sa propre autorité de certification (CA) interne ; chaque
appareil doit installer cette CA pour accepter l'URL HTTPS.

Si l'accès passe déjà par Tailscale, [Tailscale Serve](#sans-domaine--tailscale-serve-privé)
reste plus simple : aucun certificat à installer sur les appareils.

Prérequis :

- Docker et le profil `tls` (service Caddy) ;
- l'IP LAN de la machine (par exemple `192.168.1.20`) ou un nom DNS privé
  résolu par les appareils (par exemple `mage.lan`) ;
- les ports `80` et `443` accessibles depuis le réseau local, mais **non
  redirigés** depuis la box vers Internet ;
- un mot de passe pour protéger l'accès.

1. Renseignez `.env.caddy` :

   ```bash
   APP_DOMAIN=192.168.1.20
   CADDY_CONFIG=Caddyfile.internal
   ```

   `APP_DOMAIN` ne contient ni `https://` ni slash final. Utilisez exactement la
   même valeur pour `APP_URL` et l'URL de retour Enable Banking dans
   `.env.production` :

   ```bash
   APP_URL=https://192.168.1.20
   ENABLE_BANKING_REDIRECT_URI=https://192.168.1.20/api/mage/connections/enable-banking/callback
   REQUIRE_AUTH=true
   ```

   Gardez `REQUIRE_AUTH=true` : être sur le réseau local ne remplace pas
   l'authentification de MAGE.

2. Lancez l'application avec le profil `tls`, comme en mode public :

   ```bash
   docker compose --env-file .env.production --env-file .env.caddy \
     --profile tls up -d --build
   ```

   Caddy n'utilise ni ACME ni DNS public : il crée sa CA locale dans le volume
   `caddy_data` et signe le certificat du site.

3. Exportez le certificat racine de la CA interne :

   ```bash
   docker compose --env-file .env.production --env-file .env.caddy \
     --profile tls cp caddy:/data/caddy/pki/authorities/local/root.crt \
     ./mage-root-ca.crt
   ```

   Ce fichier est le certificat **public** de la CA : il peut être copié sur vos
   appareils. La clé privée de la CA
   (`/data/caddy/pki/authorities/local/root.key`) reste dans le volume
   `caddy_data` et ne doit jamais être copiée ni partagée. Si le volume
   `caddy_data` est supprimé, une nouvelle CA est créée : il faut réinstaller le
   nouveau certificat racine sur chaque appareil.

4. Installez `mage-root-ca.crt` sur chaque appareil qui doit accéder à MAGE.
   Sans cette CA, le navigateur affiche un avertissement de certificat et
   refuse l'accès.

   - **macOS** : double-cliquez sur `mage-root-ca.crt`, ajoutez-le au trousseau,
     puis passez-le en « Toujours approuver ». En ligne de commande :

     ```bash
     sudo security add-trusted-cert -d -r trustRoot \
       -k /Library/Keychains/System.keychain mage-root-ca.crt
     ```

   - **iOS / iPadOS** : transférez `mage-root-ca.crt` sur l'appareil (AirDrop,
     Fichiers ou téléchargement), ouvrez-le, installez le profil, puis activez
     la confiance complète dans `Réglages > Général > Informations sur
     l'appareil > Réglages de confiance des certificats`.

   - **Android** : copiez `mage-root-ca.crt` sur l'appareil, puis ouvrez
     `Paramètres > Sécurité > Chiffrement et identifiants > Installer un
     certificat > Certificat CA` (les libellés varient selon le constructeur).
     Choisissez le certificat et confirmez.

   - **Windows** : double-cliquez sur `mage-root-ca.crt`, choisissez
     « Installer le certificat », « Ordinateur local », puis « Autorités de
     certification racines de confiance ». En invite de commandes administrateur :

     ```powershell
     certutil -addstore -f Root mage-root-ca.crt
     ```

   - **Linux** : copiez le certificat dans le magasin système, puis mettez-le à
     jour. Debian/Ubuntu :

     ```bash
     sudo cp mage-root-ca.crt /usr/local/share/ca-certificates/mage-root-ca.crt
     sudo update-ca-certificates
     ```

     Fedora/RHEL :

     ```bash
     sudo cp mage-root-ca.crt /etc/pki/ca-trust/source/anchors/mage-root-ca.crt
     sudo update-ca-trust
     ```

     Redémarrez ensuite le navigateur ; Firefox peut demander une importation
     manuelle dans ses paramètres de certificats.

5. Vérifiez l'accès depuis un appareil où la CA est installée :

   ```bash
   curl --cacert ./mage-root-ca.crt https://192.168.1.20/api/health
   ```

   Puis ouvrez `https://192.168.1.20` dans le navigateur. Déclarez la même URL
   de retour dans Enable Banking, identique caractère pour caractère à
   `ENABLE_BANKING_REDIRECT_URI`.

Ce mode n'envoie volontairement aucun en-tête HSTS : si la CA change ou si le
volume `caddy_data` est perdu, le navigateur peut de nouveau proposer
l'avertissement, puis accepter le nouveau certificat racine. N'activez pas
`HSTS_ENABLED` avec une CA interne.

### Installer la PWA avec la CA interne

L'installation d'une application web exige un contexte sécurisé de confiance :
ouvez MAGE en HTTPS **après** avoir installé et approuvé `mage-root-ca.crt` sur
l'appareil. Si le navigateur affiche encore un avertissement de certificat, ne
le contournez pas pour installer : corrigez d'abord la confiance de la CA.

- **Ordinateur (Chrome/Edge)** : menu ⋮ → « Installer MAGE », ou
  `Paramètres > Installer l'application` dans MAGE.
- **Android (Chrome)** : menu ⋮ → « Installer l'application » ou « Ajouter à
  l'écran d'accueil ».
- **iPhone/iPad (Safari)** : Partager → « Sur l'écran d'accueil ».
- **Safari macOS** : Fichier → « Ajouter au Dock ».

Le bouton de MAGE n'apparaît que si le navigateur a proposé l'installation ;
sinon la carte des paramètres affiche les étapes manuelles adaptées au
navigateur. Si elle indique « Installation impossible sans HTTPS approuvé »,
le certificat n'est pas encore reconnu ou la page est ouverte en HTTP.

MAGE n'enregistre aucun service worker : l'application installée n'a pas de
cache hors ligne et a toujours besoin d'accéder au serveur. Après un
déploiement, `index.html` et le manifeste sont revalidés immédiatement
(`Cache-Control: no-cache`), les fichiers hashés de `/assets/` restent en cache
un an (`immutable`) et les icônes sont revalidées après une heure.

Le manifeste, les icônes et les favicons PWA sont servis sans HTTP Basic : iOS
les télécharge sans identifiants quand vous ajoutez la page à l'écran
d'accueil. Sans cette exception, iOS reçoit un 401 et affiche une icône par
defaut. Un raccourci déjà installé conserve son ancienne icône : supprimez-le
puis ajoutez-le de nouveau après la mise à jour.

Sur iPhone et iPad, une application ajoutée à l'écran d'accueil ne peut pas
afficher le dialogue de connexion HTTP Basic de Safari. Si HTTP Basic est
actif, l'application reste bloquée avant la page de connexion MAGE. Avec
Tailscale Serve privé, utilisez l'override fourni qui vide `BASIC_AUTH_USER`
et `BASIC_AUTH_PASSWORD` et met `REQUIRE_AUTH=false` ; MAGE conserve sa propre
connexion :

```bash
docker compose --env-file .env.production \
  -f docker-compose.yml -f docker-compose.override.example.yml \
  up -d --build
```

N'utilisez jamais cet override avec Tailscale Funnel ni sur une exposition
publique. Dans ces autres cas, gardez HTTP Basic et utilisez MAGE dans Safari :
l'écran d'accueil iOS n'affiche pas le dialogue Basic.

Ne redirigez pas les ports `80` et `443` depuis la box : ce mode est prévu pour
le réseau local. Si vous voulez un accès à distance sans ouvrir de port, utilisez
Tailscale Serve ci-dessous.

## Proxy sur l'hôte : mode hôte ou mode conteneur

`TRUST_PROXY` indique à Express quelle adresse de pair peut fixer
`X-Forwarded-For` et `X-Forwarded-Proto`. La bonne valeur dépend de l'endroit où
tourne MAGE, pas seulement du proxy :

| Emplacement de MAGE | Accès du proxy sur l'hôte | Valeur `TRUST_PROXY` |
| :--- | :--- | :--- |
| Sans Docker (`npm run start:prod`) | Tailscale Serve/Funnel, Cloudflare Tunnel, Nginx ou Traefik joint `127.0.0.1:3001` | `127.0.0.1` (ou `loopback`, défaut en production) |
| Docker Compose avec Caddy intégré (profil `tls`) | Caddy joint `app:3001` sur `mage_proxy` | `172.30.252.2` (défaut, IP fixe de Caddy) |
| Docker Compose avec un proxy sur l'hôte | Le proxy joint `127.0.0.1:${MAGE_HOST_PORT:-3001}` publié par Docker | IP exacte de la passerelle du réseau Docker, **pas `127.0.0.1`** |

Dans un conteneur, `127.0.0.1` désigne le conteneur lui-même, jamais la machine
hôte. La connexion d'un proxy sur l'hôte arrive donc avec l'adresse de la
passerelle du réseau Docker : avec le Compose fourni, `172.30.252.4` pour
`mage_proxy` (`172.30.252.0/29`, `ip_range: 172.30.252.4/30`) : Docker prend la
passerelle dans cette plage d'allocation, pas `172.30.252.1`. Si
`TRUST_PROXY=127.0.0.1` est utilisé dans le
conteneur, `X-Forwarded-For` et `X-Forwarded-Proto` sont ignorés : le journal
d'audit et les limiteurs voient la passerelle, `req.secure` reste faux et HSTS
n'est pas émis. En production dans un conteneur, MAGE journalise aussi un
avertissement au démarrage lorsque `TRUST_PROXY` ne contient que des valeurs de
boucle locale.

Pour obtenir l'adresse exacte vue par le conteneur, avec l'application démarrée :

```bash
docker inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{$net.Gateway}}{{"\n"}}{{end}}' "$(docker compose ps -q app)"

# Avec l'image préconstruite, ajoutez le fichier Compose :
docker inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{$net.Gateway}}{{"\n"}}{{end}}' "$(docker compose -f docker-compose.prod.yml ps -q app)"
```

Lisez la ligne dont le nom se termine par `mage_proxy` (par exemple
`mage_mage_proxy`) : sa deuxième colonne est l'adresse à utiliser (normalement
`172.30.252.4`). Reportez la valeur affichée dans `.env.production` :

```bash
TRUST_PROXY=172.30.252.4   # remplacez par l'adresse affichée
```

Recréez le conteneur `app` avec la même commande `docker compose ... up -d app`
que votre déploiement (adaptez `-f` et les `--env-file` à votre commande).
`TRUST_PROXY` doit être transmis à Compose par `--env-file .env.production` (ou
recopié dans `.env`) pour remplacer le défaut `172.30.252.2`. Vérifiez ensuite :

```bash
docker compose exec app printenv TRUST_PROXY
```

La valeur affichée doit être la passerelle, pas `127.0.0.1`. Après connexion,
`Paramètres > Journal d'audit` doit montrer l'IP de votre appareil, pas
l'adresse de la passerelle Docker. Si `HSTS_ENABLED=true` avec un certificat
public, `curl -sI https://votre-adresse/ | grep -i strict-transport-security`
doit renvoyer l'en-tête ; sinon la requête n'est pas vue comme HTTPS
(`X-Forwarded-Proto` ignoré).

Avec Tailscale Serve ou Funnel, le plus simple est de lancer MAGE **sans Docker**
sur la machine qui héberge Tailscale : `TRUST_PROXY=127.0.0.1` est alors correct.
En Docker, utilisez la passerelle comme ci-dessus, ou le Caddy intégré si le
serveur est sur le LAN ou un VPS.

## Sans domaine : Tailscale Serve (privé)

Tailscale Serve publie l'application sur votre réseau Tailscale privé, sans
domaine, sans Caddy et sans ouvrir de port sur la box. Seuls les appareils
connectés à votre Tailscale (votre « tailnet ») y accèdent. Pour un accès
public, voir [Tailscale Funnel](#sans-domaine--tailscale-funnel) plus bas.

Prérequis :

- Tailscale installé sur la machine qui héberge l'application et sur le
téléphone ;
- HTTPS activé dans la console Tailscale (réglage « HTTPS Certificates » de
MagicDNS).

1. Renseignez `.env.production` à la racine du projet avec l'URL Tailscale de
   la machine. `npm run start:prod` lit ce fichier ; sans Docker, les valeurs
   par défaut conviennent (`HOST=127.0.0.1`, port `3001`, base `./mage.db`).

   ```bash
   APP_URL=https://machine.tailnet.ts.net
   ENABLE_BANKING_REDIRECT_URI=https://machine.tailnet.ts.net/api/mage/connections/enable-banking/callback
   BASIC_AUTH_USER=mage
   BASIC_AUTH_PASSWORD=un-mot-de-passe-long-et-unique
   REQUIRE_AUTH=true
   AUTH_SETUP_TOKEN=un-jeton-de-32-caracteres
   TRUST_PROXY=127.0.0.1
   ```

   `machine.tailnet.ts.net` est le nom DNS de la machine : le nom court affiché
   par `tailscale status`, suivi du domaine de votre tailnet. `tailscale serve
   status` affiche l'URL complète. Chaque appareil a un seul nom DNS Tailscale.
   Sans Docker, ne reprenez pas `HOST=0.0.0.0`, `DATABASE_PATH=/app/data/mage.db` ni
   `BACKUP_DIR=/app/data/backups` de `.env.production.example` : gardez les
   valeurs par défaut.

   `TRUST_PROXY=127.0.0.1` est la valeur du mode hôte (sans Docker). Si MAGE
   tourne dans Docker, mettez l'adresse exacte de la passerelle Docker (voir
   [Proxy sur l'hôte : mode hôte ou mode conteneur](#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur)).

2. Construisez l'interface, puis lancez l'application en production :

   ```bash
   npm run build
   npm run start:prod
   ```

   Express sert l'interface (`dist/`) et l'API sur `127.0.0.1:3001`. En Docker,
   `docker compose --env-file .env.production up -d app` publie le port sur
   `127.0.0.1:${MAGE_HOST_PORT:-3001}`, mais le proxy sur l'hôte est vu par le conteneur avec
   l'adresse de la passerelle Docker, pas `127.0.0.1` : remplacez `TRUST_PROXY`
   par cette adresse (voir la section précédente) ou, plus simplement, lancez
   MAGE hors Docker avec Tailscale Serve. `npm start` ne convient pas ici : Vite
   sert l'interface sur `https://localhost:5173`, et le port `3001` n'y expose
   que l'API.

3. Publiez le port avec Tailscale Serve, puis vérifiez :

   ```bash
   tailscale serve --bg 3001
   tailscale serve status
   ```

   L'application est accessible sur `https://machine.tailnet.ts.net`.

Si `tailscale serve status` montre que le port HTTPS `443` sert déjà un autre
service, choisissez un autre port pour MAGE et reportez-le dans `APP_URL` et
dans l'URL de retour Enable Banking :

```bash
tailscale serve --bg --https=8443 3001
```

L'URL devient alors `https://machine.tailnet.ts.net:8443`.

Les règles Serve sont liées au nom DNS de la machine. Si vous renommez la
machine dans Tailscale, recréez-les : `tailscale serve reset` efface toutes les
règles Serve de la machine. Relancez ensuite la commande `tailscale serve` de
MAGE et celles de vos autres services. Mettez aussi à jour `APP_URL` et l'URL
de retour Enable Banking, puis relancez MAGE.

La machine doit rester allumée et connectée à Tailscale. La règle Serve reste
active après un redémarrage, mais pas l'application : relancez MAGE avec
`npm run start:prod` après un redémarrage ou l'arrêt du serveur. Pour retirer
MAGE : `tailscale serve --https=8443 off`
(ou `tailscale serve reset`, qui efface toutes les règles Serve de la machine,
y compris celles des autres services). Déclarez l'URL de retour exacte dans
Enable Banking, comme pour Funnel. Gardez `REQUIRE_AUTH=true` : Tailscale limite
l'accès à vos appareils, il ne remplace pas l'authentification de MAGE.

## Sans domaine : Tailscale Funnel

Si vous n'avez pas de nom de domaine, Tailscale Funnel peut fournir une URL HTTPS
fixe du type `https://machine.tailnet.ts.net`, sans ouvrir de ports.

1. Installez Tailscale sur le serveur ou la machine qui héberge l'application.
2. Connectez-vous et activez HTTPS/Funnel dans la console Tailscale.
3. Lancez l'application, puis `tailscale funnel 3001`.
4. Récupérez l'URL affichée par `tailscale funnel status`.
5. Utilisez cette URL pour `APP_URL` et l'URL de retour Enable Banking.

Sans Docker, `TRUST_PROXY=127.0.0.1` convient (`loopback` est la valeur par
défaut en production). Avec Docker, lancez l'application par
`docker compose --env-file .env.production up -d app` et mettez dans
`.env.production` l'adresse exacte de la passerelle Docker, **pas
`127.0.0.1`** : Funnel joint le port publié sur `127.0.0.1:3001`, mais le
conteneur voit la passerelle (sinon `X-Forwarded-*` est ignoré, `req.secure`
reste faux et HSTS n'est jamais émis). Voir
[Proxy sur l'hôte : mode hôte ou mode conteneur](#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur).

La machine doit rester allumée et connectée à Tailscale. Funnel est accessible
depuis Internet : garder impérativement la protection Basic auth. Ajoutez
`HSTS_ENABLED=true` dans `.env.production` (certificat public Tailscale) pour
que l'application émette HSTS, et validez la check-list d'exposition publique
ci-dessous avant ouverture.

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
5. lancer seulement l'application :
   `docker compose --env-file .env.production up -d app`.

Cloudflare termine le HTTPS. Garder la protection Basic auth de l'application,
puisque le tunnel est public. Dans `.env.production`, mettre
`HSTS_ENABLED=true` (certificat public Cloudflare) et `TRUST_PROXY` :

- sans Docker, `127.0.0.1` ;
- avec Docker, l'adresse exacte de la passerelle Docker, **pas `127.0.0.1`**
  (voir [Proxy sur l'hôte : mode hôte ou mode conteneur](#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur)).

## Reverse proxy existant

Si Nginx, Traefik ou un autre proxy gère déjà le HTTPS sur le serveur :

```bash
docker compose --env-file .env.production up -d app
```

Faire pointer le proxy vers `127.0.0.1:3001`. Dans `.env.production`, mettre
`APP_URL=https://...` et `TRUST_PROXY` :

- sans Docker, `127.0.0.1` (seul le proxy local est cru pour `X-Forwarded-*`) ;
- avec Docker, l'adresse exacte de la passerelle Docker, **pas `127.0.0.1`**
  (voir [Proxy sur l'hôte : mode hôte ou mode conteneur](#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur)).

Ajoutez `HSTS_ENABLED=true` si le certificat du proxy est publiquement approuvé ;
ne l'activez pas avec une CA interne. Dans ce cas, ne pas démarrer le profil
`tls`.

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
Caddy, Cloudflare, Tailscale Serve ou le reverse proxy TLS.

### Check-list avant exposition publique

À valider avant tout accès depuis Internet (Tailscale Funnel, tunnel Cloudflare,
ports 80/443 ouverts, Ingress public) :

- [ ] `REQUIRE_AUTH=true` avec un mot de passe Basic long et unique, et 2FA TOTP
  activée sur tous les profils ; utiliser OIDC en complément si disponible.
- [ ] Accès protégé par Cloudflare Access, un VPN (Tailscale/WireGuard) ou un
  reverse proxy authentifiant, en plus de Basic.
- [ ] `CSP_MODE=enforce`, HSTS émis uniquement avec un certificat publiquement
  approuvé (`HSTS_ENABLED=true` ou Caddyfile public) ; jamais avec la CA interne.
- [ ] `TRUST_PROXY` égal à l'IP exacte du proxy, de la passerelle Docker si MAGE
  tourne en conteneur, ou du contrôleur Ingress ; jamais `127.0.0.1` dans un
  conteneur, jamais `1` sur un réseau partagé.
- [ ] Aucun port applicatif `3001` publié sur Internet ; ports 80/443 filtrés en
  IPv4 et IPv6, et non redirigés en mode CA interne ; CA interne jamais exposée.
- [ ] Limite de débit edge active (Caddy dérivé avec `rate_limit`, ou limiteur
  Cloudflare/Ingress) ; vérifier qu'un excès renvoie 429 et `Retry-After`.
- [ ] Journaux Caddy, Cloudflare et application activés et surveillés ; alertes
  sur les échecs d'authentification, les 5xx, le healthcheck et les sauvegardes
  manquantes.
- [ ] Sauvegarde planifiée active (service Compose `backup` ou CronJob Helm),
  copie hors site chiffrée, et test de restauration périodique documenté.
- [ ] `AUTH_SETUP_TOKEN`, `BASIC_AUTH_PASSWORD` et les secrets de `.env*`
  aléatoires et en mode `0600` ; images mises à jour avec leurs digests.
- [ ] Tailscale Funnel, tunnel Cloudflare ou règle Serve inutilisés désactivés.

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

Contrôle de fraîcheur de la dernière sauvegarde (échoue si elle est absente,
vide ou trop ancienne) :

```bash
npm run db:check-backup
npm run db:check-backup -- --max-age-hours 12
```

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

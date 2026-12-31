# Configuration

L'application fonctionne avec des valeurs par défaut. Le fichier `.env` est optionnel en local. En Docker, les variables sont lues dans `.env.production` par `docker-compose.yml`. En production locale (`npm run start:prod`), le serveur lit `.env.production` s'il existe, puis `.env`.

## Ordre de priorité

Pour les réglages serveur :

1. variable d'environnement du processus ;
2. fichier `.env.production` quand `NODE_ENV=production`, sinon `.env` seul ;
3. fichier `.env` pour les variables encore non définies ;
4. valeur par défaut du code.

Pour Enable Banking, la configuration enregistrée dans l'interface est chiffrée en base. Les variables d'environnement `ENABLE_BANKING_*` sont prioritaires sur la configuration stockée.

Pour les clés API utilisateur, la valeur du coffre du profil est prioritaire. Les secrets ne se configurent pas dans `.env`.

## Fichiers

| Fichier | Usage |
| :--- | :--- |
| `.env.example` | Modèle de développement local |
| `.env` | Configuration locale, ignorée par git |
| `.env.production.example` | Modèle de déploiement Docker |
| `.env.production` | Valeurs réelles de production (Docker ou `npm run start:prod`), ignorée par git |
| `.env.caddy.example` | Modèle de configuration Caddy (domaine et choix du Caddyfile) |
| `.env.caddy` | Valeurs réelles de Caddy, ignorée par git |
| `data/.mage-secret` | Clé AES-256-GCM générée automatiquement |
| `data/.mage-session-secret` | Clé HMAC des sessions, générée automatiquement |

Ne versionnez jamais `.env`, `.env.production`, `data/` ou `secrets/`.

## Serveur

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | non défini | `production` active les cookies `Secure`, le service des fichiers statiques et les contrôles de production. |
| `PORT` | `3001` | Port HTTP du serveur. |
| `HOST` | `127.0.0.1` | Interface d'écoute. Utiliser `0.0.0.0` uniquement dans Docker ou derrière un proxy. |
| `APP_URL` | `https://localhost:5173` | Origine publique de l'application. Sert aux callbacks OAuth, aux redirections et au CORS/CSRF. En production, définissez-la explicitement : les origines locales ne sont pas autorisées. |
| `SERVE_STATIC` | `true` si `NODE_ENV=production` | Sert le build Vite depuis `dist/`. |
| `TRUST_PROXY` | `loopback` en production (mode hôte) | Proxy(s) de confiance pour `X-Forwarded-*` : IP ou sous-réseau exact (recommandé), liste séparée par des virgules, `loopback`, nombre de sauts (`1`, à éviter sur un réseau partagé) ou `false`. En Docker Compose avec Caddy : `172.30.252.2` par défaut (réseau dédié). En Docker avec un proxy sur l'hôte : IP exacte de la passerelle du réseau Docker, jamais `127.0.0.1` (voir Réseau et reverse proxy). |
| `CORS_ORIGINS` | vide | Origines supplémentaires autorisées (CORS et CSRF), séparées par des virgules. Les origines `localhost`/`127.0.0.1` ne sont autorisées qu'hors production. |
| `CSP_MODE` | `enforce` en production, `report-only` sinon | `enforce` bloque les violations CSP ; `report-only` les signale seulement sur `/api/csp-report`. |
| `HSTS_ENABLED` | `false` | Émet `Strict-Transport-Security` uniquement sur les requêtes HTTPS. Réservé aux certificats publiquement approuvés ; le Caddyfile public l'émet déjà. Jamais avec la CA interne. |
| `DATABASE_PATH` | `./mage.db` | Fichier SQLite. En Docker : `/app/data/mage.db`. |
| `BACKUP_DIR` | `./backups` | Dossier des sauvegardes SQLite et des archives `.magebak`. En Docker : `/app/data/backups`. |
| `MAGE_BACKUP_KEY` | vide | Phrase secrète de chiffrement des archives de release `.magebak`. |
| `MAGE_BACKUP_KEY_FILE` | vide | Fichier contenant la clé de sauvegarde (alternative à `MAGE_BACKUP_KEY`). |
| `BACKUP_RETENTION_DAYS` | `30` | Durée de conservation des sauvegardes. `0` purge toutes les sauvegardes. |
| `BACKUP_INTERVAL_HOURS` | `24` | Intervalle du planificateur du service Compose `backup`. |
| `BACKUP_RETRY_MINUTES` | `15` | Délai avant nouvel essai après l'échec d'une sauvegarde planifiée. |
| `BACKUP_MAX_AGE_HOURS` | `24` | Âge maximal de la dernière sauvegarde pour `npm run db:check-backup` et les sauvegardes pré-upgrade (Compose et Helm). |
| `SOURCE_DATABASE_PATH` | `./mage.db` | Source de `npm run db:prepare-docker`. |
| `DOCKER_DATABASE_PATH` | `./data/mage.db` | Destination de `npm run db:prepare-docker`. |

## Authentification

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `AUTH_SETUP_TOKEN` | vide | Jeton de création de profil, 16 caractères minimum. S'il est absent ou trop court, un code temporaire est généré au démarrage et affiché dans les journaux (jamais par l'API). Définir un jeton fixe en production. |
| `BASIC_AUTH_USER` | vide | Utilisateur HTTP Basic. |
| `BASIC_AUTH_PASSWORD` | vide | Mot de passe HTTP Basic. La valeur d'exemple est refusée au démarrage. |
| `BASIC_AUTH_MAX_FAILURES` | `10` | Nombre d'échecs d'identifiants Basic par IP avant blocage temporaire (429 et `Retry-After`). |
| `BASIC_AUTH_FAILURE_WINDOW_MS` | `900000` (15 min) | Fenêtre de comptage des échecs Basic. |
| `REQUIRE_AUTH` | `true` en production | Exige HTTP Basic. Peut être mis à `false` uniquement si un proxy authentifie déjà l'accès. |
| `ADMIN_USERS` | premier profil | Liste de profils autorisés à modifier la configuration Enable Banking globale. |
| `MAGE_SESSION_SECRET` | fichier local | Secret HMAC des cookies de session. Une valeur explicite remplace le fichier. |
| `MAGE_SECRET_KEY` | fichier local | Clé AES-256-GCM du coffre de secrets et des secrets TOTP. Une valeur explicite remplace le fichier. |
| `SESSION_TTL_MS` | `43200000` (12 h) | Durée de vie d'une session serveur. |

Le cookie « Remember Me » a une durée fixe de 30 jours, avec rotation et détection de réutilisation. Le secret des jetons Remember Me est dérivé du secret de session.

## SSO OIDC

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `OIDC_ISSUER` | vide | URL d'émetteur OIDC (découverte `/.well-known/openid-configuration`). Vide = SSO désactivé. |
| `OIDC_CLIENT_ID` | vide | Identifiant du client OIDC. |
| `OIDC_CLIENT_SECRET` | vide | Secret client OIDC (optionnel pour les clients publics avec PKCE). |
| `OIDC_REDIRECT_URI` | `${APP_URL}/api/oidc/callback` | URL de retour à déclarer dans le fournisseur. |
| `OIDC_SCOPES` | `openid profile email` | Portées demandées. |
| `OIDC_USERNAME_CLAIM` | `preferred_username` | Claim contenant le nom du profil MAGE. |

Le profil doit déjà exister dans MAGE : aucun provisionnement automatique n'est fait. Si le profil a activé la 2FA, le SSO seul est refusé (`mfa_required`) ; utilisez mot de passe + code TOTP.

### Générer les secrets

```bash
openssl rand -hex 32   # MAGE_SECRET_KEY ou MAGE_SESSION_SECRET
openssl rand -hex 24   # AUTH_SETUP_TOKEN
```

### Avertissement sur la rotation

Si vous changez `MAGE_SECRET_KEY`, les secrets déjà chiffrés deviennent illisibles. Il faut les saisir de nouveau dans les paramètres. Si vous changez `MAGE_SESSION_SECRET`, toutes les sessions actives sont invalidées.

## Enable Banking

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `ENABLE_BANKING_APP_ID` | vide | Identifiant de l'application PSD2. |
| `ENABLE_BANKING_PRIVATE_KEY_PATH` | vide | Chemin absolu du fichier PEM. |
| `ENABLE_BANKING_PRIVATE_KEY` | vide | Contenu PEM direct, alternative au chemin. |
| `ENABLE_BANKING_REDIRECT_URI` | `${APP_URL}/api/mage/connections/enable-banking/callback` | URL de retour déclarée dans Enable Banking. |
| `ENABLE_BANKING_BASE_URL` | `https://api.enablebanking.com` | Base de l'API. |
| `ENABLEBANKING_APP_ID` | vide | Ancien nom accepté. |
| `ENABLEBANKING_PRIVATE_KEY_PATH` | vide | Ancien nom accepté. |
| `ENABLEBANKING_PRIVATE_KEY` | vide | Ancien nom accepté. |
| `ENABLEBANKING_REDIRECT_URI` | vide | Ancien nom accepté. |
| `ENABLEBANKING_BASE_URL` | vide | Ancien nom accepté. |

L'URL de retour doit être identique dans le portail Enable Banking et dans l'application. Elle doit utiliser HTTPS en production.

## Sidecars bancaires

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `BOURSO_SIDECAR_URL` | vide | URL HTTP interne du sidecar BoursoBank conteneurisé (ex. `http://sidecar-bourso:8080`). Si définie, le CLI local n'est pas utilisé. |
| `BOURSO_SIDECAR_API_KEY` | vide | Clé API du sidecar BoursoBank (32 caractères minimum, envoyée en `Authorization: Bearer`). Obligatoire si l'URL est définie. |
| `BNP_SIDECAR_URL` | vide | URL HTTP interne du sidecar BNP (ex. `http://sidecar-bnp:8080`). |
| `BNP_SIDECAR_API_KEY` | vide | Clé API du sidecar BNP (32 caractères minimum). Obligatoire si l'URL est définie. |
| `FORTUNEO_SIDECAR_URL` | vide | URL HTTP interne du sidecar Fortuneo (ex. `http://sidecar-fortuneo:8080`). |
| `FORTUNEO_SIDECAR_API_KEY` | vide | Clé API du sidecar Fortuneo (32 caractères minimum). Obligatoire si l'URL est définie. |
| `BOURSO_CLI_PATH` | détection automatique | Chemin de `bourso-cli` en mode CLI local. |
| `BOURSO_TIMEOUT_MS` | `300000` | Délai maximal d'une synchronisation BoursoBank. |
| `BOURSO_MAX_OUTPUT_BYTES` | `10485760` | Taille maximale de la sortie du CLI. |
| `BNP_CLI_PATH` | détection automatique | Chemin de `bnp-direct`. |
| `BNP_DIRECT_PATH` | vide | Ancien nom accepté. |
| `BNP_MFA_TIMEOUT_SECONDS` | `180` | Délai de validation forte BNP. |
| `BNP_TIMEOUT_MS` | `300000` | Délai maximal d'une synchronisation BNP. |
| `FORTUNEO_CLI_PATH` | détection automatique | Chemin de `fortuneo-sidecar`. |
| `FORTUNEO_SIDECAR_PATH` | vide | Ancien nom accepté. |
| `FORTUNEO_OTP_TIMEOUT_SECONDS` | `180` | Délai de saisie du code SMS. |
| `FORTUNEO_TIMEOUT_MS` | `300000` | Délai maximal d'une synchronisation Fortuneo. |

Les sidecars sont prioritaires sur Enable Banking lorsqu'ils sont configurés pour la même banque.

Deux transports sont possibles par banque : si `<BANQUE>_SIDECAR_URL` est définie, l'application utilise l'API HTTP du conteneur sidecar avec `<BANQUE>_SIDECAR_API_KEY` ; sinon elle utilise le CLI local (`*_CLI_PATH`). Une URL définie sans clé API échoue explicitement (`*_SIDECAR_CONFIG`) et ne bascule pas vers le CLI local. Dans Compose, la clé API du conteneur sidecar est injectée depuis la même variable (`BNP_SIDECAR_API_KEY`, `FORTUNEO_SIDECAR_API_KEY`, `BOURSO_SIDECAR_API_KEY`) ; aucun défaut n'est fourni.

## Marché et immobilier

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `OPENFIGI_API_KEY` | vide | Augmente les quotas de résolution ISIN. |
| `INSEE_API_KEY` | vide | Clé de l'API INSEE pour la ré-indexation des prix immobiliers. |

## Réseau et reverse proxy

| Variable | Usage |
| :--- | :--- |
| `APP_DOMAIN` | Domaine public utilisé par le Caddyfile, sans `https://`. En mode serveur privé, IP LAN ou nom DNS privé résolu par les appareils. |
| `CADDY_CONFIG` | Caddyfile utilisé par le service Caddy : `Caddyfile` (Let's Encrypt, défaut) ou `Caddyfile.internal` (autorité de certification interne, serveur privé). |
| `CORS_ORIGINS` | Origines frontend supplémentaires autorisées en production (les origines locales y sont refusées par défaut). |
| `TRUST_PROXY` | `172.30.252.2` par défaut avec le Caddy intégré. Sans Docker, `127.0.0.1` (ou `loopback`) pour un proxy sur l'hôte (Nginx, Traefik, Tailscale Serve, Funnel, Cloudflare Tunnel). Dans Docker avec un proxy sur l'hôte : IP exacte de la passerelle du réseau Docker, jamais `127.0.0.1` ; voir ci-dessous. |
| `MAGE_HOST_PORT` | Port publié sur `127.0.0.1` par Compose (défaut `3001`, par exemple `3002` si un serveur local occupe déjà `3001`). |

En production Docker avec Caddy :

```bash
APP_DOMAIN=mage.example.com
CADDY_CONFIG=Caddyfile
APP_URL=https://mage.example.com
```

`docker-compose.yml` et `docker-compose.prod.yml` placent l'application et Caddy
sur un réseau Docker dédié `mage_proxy` (sous-réseau `172.30.252.0/29`). Caddy
y reçoit l'adresse fixe `172.30.252.2` et l'application ne fait confiance qu'à
cette adresse pour `X-Forwarded-For`/`X-Forwarded-Proto` (`TRUST_PROXY`). Un
processus local ou un autre conteneur qui contacte `127.0.0.1:3001` ne peut donc
pas usurper l'IP client.

**Proxy sur l'hôte, avec ou sans Docker :**

- **MAGE lancé sans Docker** (`npm run start:prod`) : il écoute sur
  `127.0.0.1:3001` sur la machine hôte ; Tailscale Serve, Funnel, Cloudflare
  Tunnel, Nginx ou Traefik arrive depuis la boucle locale.
  `TRUST_PROXY=127.0.0.1` (ou `loopback`, défaut en production) est correct.
- **MAGE lancé dans Docker Compose** : le port `127.0.0.1:${MAGE_HOST_PORT:-3001}`
  est publié sur l'hôte, mais le conteneur voit la connexion arriver avec
  l'adresse de la **passerelle du réseau Docker** (`172.30.252.4` pour
  `mage_proxy`, à cause de l'`ip_range: 172.30.252.4/30`), jamais `127.0.0.1`.
  Mettez `TRUST_PROXY` à cette adresse exacte, pas `127.0.0.1`. Sinon
  `X-Forwarded-*` est ignoré : l'IP cliente est la passerelle, `req.secure`
  reste faux et HSTS n'est pas émis.

Pour obtenir l'adresse exacte, avec l'application démarrée :

```bash
docker inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{$net.Gateway}}{{"\n"}}{{end}}' "$(docker compose ps -q app)"

# Avec l'image préconstruite, ajoutez le fichier Compose :
docker inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{$net.Gateway}}{{"\n"}}{{end}}' "$(docker compose -f docker-compose.prod.yml ps -q app)"
```

Lisez la ligne dont le nom se termine par `mage_proxy` (par exemple
`mage_mage_proxy`) : sa deuxième colonne est l'adresse à utiliser (normalement
`172.30.252.4`). Reportez-la dans `.env.production`
(`TRUST_PROXY=172.30.252.4`, à remplacer par la valeur affichée), puis recréez
`app` avec votre commande `docker compose ... up -d app` (adaptez `-f` et les
`--env-file` à votre commande). Le fichier
`.env.production` n'alimente l'interpolation Compose que si vous passez
`--env-file .env.production` (ou copiez la valeur dans `.env` à la racine) ;
sinon l'adresse par défaut de Caddy s'applique.

Vérifiez avec `docker compose exec app printenv TRUST_PROXY`, puis dans
`Paramètres > Journal d'audit` (l'IP doit être celle de l'appareil, pas la
passerelle). Avec `HSTS_ENABLED=true` et un certificat public,
`curl -sI https://votre-adresse/ | grep -i strict-transport-security` doit
renvoyer l'en-tête. Voir le détail dans
[Proxy sur l'hôte](deployment.md#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur).

Le Caddyfile public ajoute HSTS ; le Caddyfile interne (CA interne) retire tout
en-tête HSTS, y compris celui qu'Express pourrait émettre si `HSTS_ENABLED=true`
a été laissé dans `.env.production`. `HSTS_ENABLED=true` est réservé aux accès
HTTPS publics sans Caddy public (Funnel, Cloudflare Tunnel, proxy personnel).

Pour un accès limité au réseau local sans domaine public, utilisez
`CADDY_CONFIG=Caddyfile.internal` et l'IP LAN ou le nom DNS privé dans
`APP_DOMAIN`, `APP_URL` et l'URL de retour Enable Banking. Voir
[Serveur privé avec Caddy et CA interne](deployment.md#sans-domaine-public--serveur-privé-avec-caddy-et-ca-interne).

## Compilation frontend

| Variable | Usage |
| :--- | :--- |
| `VITE_API_URL` | Origine d'API utilisée à la compilation lorsque le frontend est servi séparément du serveur. Valeur vide en déploiement monolithique. |

Cette variable est lue par Vite au moment du build, pas au démarrage du serveur. Modifiez-la, puis relancez `npm run build`.

## Variables Docker

Le fichier `docker-compose.yml` (et `docker-compose.prod.yml` pour l'image GHCR) fixe déjà :

```text
NODE_ENV=production
HOST=0.0.0.0
PORT=3001
SERVE_STATIC=true
DATABASE_PATH=/app/data/mage.db
BACKUP_DIR=/app/data/backups
REQUIRE_AUTH=true
```

Les services sont durcis : lecture seule, `no-new-privileges`, capacités supprimées, limites CPU/mémoire/PID, port publié sur `127.0.0.1` uniquement. Un service one-shot `data-permissions` attribue `data/` et `secrets/` à l'UID/GID 1000 et applique les modes `0700`/`0600` avant le démarrage de l'application (`SKIP_DATA_PERMISSIONS=true` pour un montage CIFS/SMB avec `uid=1000,gid=1000`). L'image Node et Caddy sont épinglées par digest ; l'image GHCR est épinglée par digest par défaut (`MAGE_IMAGE` pour surcharger avec un tag publié). Caddy et l'application partagent le réseau dédié `mage_proxy` ; Caddy a un healthcheck sur son API admin et ne reçoit que `APP_DOMAIN` et `CADDY_CONFIG` (fichier `.env.caddy`), jamais `.env.production`.

Le conteneur refuse de démarrer si :

- `BASIC_AUTH_PASSWORD` vaut la valeur d'exemple ;
- `REQUIRE_AUTH=true` sans `BASIC_AUTH_USER` ou `BASIC_AUTH_PASSWORD`.

Un `AUTH_SETUP_TOKEN` de moins de 16 caractères déclenche un avertissement et un code d'installation temporaire est généré pour le démarrage.

## Secrets gérés dans l'interface

Les clés suivantes se saisissent dans `Paramètres > Clés API` et sont chiffrées dans `user_secrets` :

| Clé | Usage |
| :--- | :--- |
| `geminiApiKey` | Conseiller IA |
| `binanceApiKey` | Solde Binance en lecture seule |
| `binanceSecretKey` | Signature Binance |
| `etherscanApiKey` | Résolution des tokens EVM |
| `coinGeckoApiKey` | Cours crypto |
| `openSeaApiKey` | NFTs (API historique, non exposée dans l'interface actuelle) |

Les identifiants Enable Banking, BoursoBank, BNP et Fortuneo sont traités séparément :

- Enable Banking : configuration globale chiffrée dans `integration_settings` ;
- sidecars : identifiants de session chiffrés côté serveur, jamais renvoyés au client ;
- mots de passe et codes secrets bancaires : jamais stockés, demandés à chaque synchronisation.

## Préférences d'interface

Les préférences sont enregistrées dans le navigateur et, pour certaines, dans `user_settings` :

| Préférence | Stockage | Portée |
| :--- | :--- | :--- |
| Thème clair ou sombre | `localStorage` | Navigateur |
| Couleur d'accent | `localStorage` et profil | Profil |
| Devise d'affichage | `localStorage` et profil | Profil |
| Langue | `user_settings` | Profil |
| Sections de comptes | `user_settings` | Profil |
| Contexte IA sélectionné | `localStorage` | Navigateur et profil |
| Conversation IA | `localStorage` | Navigateur |

Vider les données du navigateur réinitialise les préférences locales sans supprimer les données serveur.

## Vérification de la configuration

```bash
curl http://127.0.0.1:3001/api/health
```

Réponse attendue :

```json
{
  "ok": true,
  "service": "mage",
  "uptime": 42,
  "static": false
}
```

La route `/api/mage/health` existe aussi, mais elle exige une session. Le démarrage affiche un état des contrôles de sécurité. En production, corrigez tout avertissement avant d'ouvrir l'accès réseau.

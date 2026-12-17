# Configuration

L'application fonctionne avec des valeurs par défaut. Le fichier `.env` est optionnel en local. En Docker, les variables sont lues dans `.env.production` par `docker-compose.yml`.

## Ordre de priorité

Pour les réglages serveur :

1. variable d'environnement du processus ;
2. fichier `.env` chargé par le serveur en local ;
3. valeur par défaut du code.

Pour Enable Banking, la configuration enregistrée dans l'interface est chiffrée en base. Les variables d'environnement `ENABLE_BANKING_*` sont prioritaires sur la configuration stockée.

Pour les clés API utilisateur, la valeur du coffre du profil est prioritaire. Les secrets ne se configurent pas dans `.env`.

## Fichiers

| Fichier | Usage |
| :--- | :--- |
| `.env.example` | Modèle de développement local |
| `.env` | Configuration locale, ignorée par git |
| `.env.production.example` | Modèle de déploiement Docker |
| `.env.production` | Valeurs réelles de production, ignorée par git |
| `data/.mage-secret` | Clé AES-256-GCM générée automatiquement |
| `data/.mage-session-secret` | Clé HMAC des sessions, générée automatiquement |

Ne versionnez jamais `.env`, `.env.production`, `data/` ou `secrets/`.

## Serveur

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | non défini | `production` active les cookies `Secure`, le service des fichiers statiques et les contrôles de production. |
| `PORT` | `3001` | Port HTTP du serveur. |
| `HOST` | `127.0.0.1` | Interface d'écoute. Utiliser `0.0.0.0` uniquement dans Docker ou derrière un proxy. |
| `APP_URL` | `https://localhost:5173` | Origine publique de l'application. Sert aux callbacks OAuth et aux redirections. |
| `SERVE_STATIC` | `true` si `NODE_ENV=production` | Sert le build Vite depuis `dist/`. |
| `TRUST_PROXY` | `1` en production | Active la confiance aux en-têtes `X-Forwarded-*` du reverse proxy. |
| `CORS_ORIGINS` | vide | Origines supplémentaires autorisées, séparées par des virgules. |
| `CSP_MODE` | `enforce` en production, `report-only` sinon | `enforce` bloque les violations CSP ; `report-only` les signale seulement sur `/api/csp-report`. |
| `DATABASE_PATH` | `./mage.db` | Fichier SQLite. En Docker : `/app/data/mage.db`. |
| `BACKUP_DIR` | `./backups` | Dossier des sauvegardes SQLite et des archives `.magebak`. En Docker : `/app/data/backups`. |
| `MAGE_BACKUP_KEY` | vide | Phrase secrète de chiffrement des archives de release `.magebak`. |
| `MAGE_BACKUP_KEY_FILE` | vide | Fichier contenant la clé de sauvegarde (alternative à `MAGE_BACKUP_KEY`). |
| `BACKUP_RETENTION_DAYS` | `30` | Durée de conservation des sauvegardes. `0` purge toutes les sauvegardes. |
| `SOURCE_DATABASE_PATH` | `./mage.db` | Source de `npm run db:prepare-docker`. |
| `DOCKER_DATABASE_PATH` | `./data/mage.db` | Destination de `npm run db:prepare-docker`. |

## Authentification

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `AUTH_SETUP_TOKEN` | vide | Jeton de création de profil. 16 caractères minimum. Obligatoire en production pour ouvrir la création. |
| `BASIC_AUTH_USER` | vide | Utilisateur HTTP Basic. |
| `BASIC_AUTH_PASSWORD` | vide | Mot de passe HTTP Basic. La valeur d'exemple est refusée au démarrage. |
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
| `BOURSO_CLI_PATH` | détection automatique | Chemin de `bourso-cli`. |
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

## Marché et immobilier

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `OPENFIGI_API_KEY` | vide | Augmente les quotas de résolution ISIN. |
| `INSEE_API_KEY` | vide | Clé de l'API INSEE pour la ré-indexation des prix immobiliers. |

## Réseau et reverse proxy

| Variable | Usage |
| :--- | :--- |
| `APP_DOMAIN` | Domaine public utilisé par le Caddyfile, sans `https://`. |
| `CORS_ORIGINS` | Origines frontend supplémentaires. |
| `TRUST_PROXY` | À `1` derrière Caddy, Nginx ou Traefik. |

En production Docker avec Caddy :

```bash
APP_DOMAIN=mage.example.com
APP_URL=https://mage.example.com
TRUST_PROXY=1
```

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

Les services sont durcis : lecture seule, `no-new-privileges`, capacités supprimées, limites CPU/mémoire/PID, port publié sur `127.0.0.1` uniquement. Caddy ne reçoit que `APP_DOMAIN` (fichier `.env.caddy`), jamais `.env.production`.

Le conteneur refuse de démarrer si :

- `BASIC_AUTH_PASSWORD` vaut la valeur d'exemple ;
- `REQUIRE_AUTH=true` sans `BASIC_AUTH_USER` ou `BASIC_AUTH_PASSWORD` ;
- `AUTH_SETUP_TOKEN` est défini avec moins de 16 caractères.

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

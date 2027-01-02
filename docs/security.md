# Sécurité

## Modèle de menace

L'application est conçue pour un foyer de deux personnes et un hébergement privé. Le modèle de menace principal est :

- un visiteur non authentifié qui atteint l'interface ;
- un utilisateur authentifié qui tente d'accéder aux données de l'autre profil ;
- un attaquant qui obtient une copie de la base ou d'une sauvegarde ;
- un site malveillant qui tente une requête cross-site ;
- une dépendance ou un service externe compromis.

L'application ne protège pas contre un administrateur système malveillant, un navigateur compromis ou un appareil déverrouillé.

## Authentification

### Profils

- L'interface limite la création à deux profils.
- Nom de 1 à 64 caractères : lettres, chiffres, tiret et souligné.
- Mot de passe de 8 à 128 caractères.
- Un mot de passe distinct par profil.
- La création de profil est protégée par un code d'installation (`AUTH_SETUP_TOKEN` ou code temporaire journalisé au démarrage).

### Hachage des mots de passe

Les mots de passe sont hachés avec scrypt :

```text
N = 16384, r = 8, p = 1, longueur = 64 octets, sel aléatoire de 16 octets
```

Le hachage et la comparaison sont exécutés de manière asynchrone pour ne pas bloquer la boucle Node. Une comparaison de temps constant protège contre les attaques temporelles. Un hash factice est calculé pour les noms inconnus afin de ne pas révéler l'existence d'un profil.

### Sessions

- Cookie `mage_session` : jeton signé HMAC-SHA256 contenant l'identifiant de session (`sid`), le profil, la version de session, l'émission et l'expiration.
- Chaque session est enregistrée dans `auth_sessions`. Une session révoquée, expirée ou supprimée est refusée immédiatement, même si le cookie est encore valide.
- Durée de vie : 12 h par défaut (`SESSION_TTL_MS`).
- `HttpOnly`, `SameSite=Lax`, `Secure` en production.
- La liste des sessions est disponible dans `Paramètres > Sessions connectées` : appareil, IP, dernière activité, révocation unitaire, révocation des autres sessions ou de toutes les sessions.
- Un changement de mot de passe révoque toutes les sessions et tous les jetons Remember Me, puis émet une nouvelle session. La suppression d'un profil supprime ses sessions.
- La déconnexion révoque la session courante et efface les cookies de session et Remember Me.

Le cookie n'est pas lisible par JavaScript. Il n'est pas envoyé lors d'un POST cross-site grâce à `SameSite=Lax`, et l'origine est vérifiée en plus.

### Remember Me rotatif et détection de vol

- Cookie `mage_remember` (`HttpOnly`, `SameSite=Lax`, `Secure` en production), durée 30 jours.
- Chaque jeton appartient à une famille (`remember_tokens`), est stocké haché et n'est utilisable qu'une seule fois : chaque restauration de session le fait tourner et en émet un nouveau.
- Si un jeton déjà consommé est présenté à nouveau (vol ou copie), toute la famille est révoquée et l'événement est inscrit dans le journal d'audit. Les sessions issues de cette famille sont invalidées.
- Le Remember Me ne remplace jamais le second facteur : aucun cookie Remember Me n'est émis lors d'une connexion MFA, et un jeton Remember Me existant est refusé et sa famille révoquée si le profil a activé la 2FA. L'activation de la 2FA révoque aussi les autres sessions et tous les jetons Remember Me.

### Second facteur TOTP

- Provisionnement par `POST /api/mage/auth/2fa/setup` : secret TOTP aléatoire, URI `otpauth://`, chiffré en base (`user_totp`) avec AES-256-GCM.
- Activation par code à 6 chiffres (`POST /api/mage/auth/2fa/enable`), avec fenêtre de tolérance courte, protection contre le rejeu du dernier pas de temps et génération de codes de secours à usage unique stockés hachés. L'activation révoque les autres sessions et tous les jetons Remember Me ; la session courante reste valide.
- Connexion en deux étapes : `POST /api/mage/auth/verify` renvoie `mfaRequired: true` et un jeton de défi signé de courte durée (5 minutes) ; `POST /api/mage/auth/mfa/verify` accepte un code TOTP ou un code de secours et émet la session.
- Désactivation (`POST /api/mage/auth/2fa/disable`) : mot de passe actuel et code TOTP ou code de secours requis.
- Les codes de secours sont consommés à l'usage et affichés une seule fois lors de l'activation.

### SSO OIDC

- Connexion via `GET /api/oidc/login` puis retour sur `GET /api/oidc/callback` (découverte `/.well-known/openid-configuration`, échange de code, vérification de signature JWKS, `iss`, `aud`, `exp`, `nonce`).
- Le fournisseur est configuré par `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` (optionnel), `OIDC_REDIRECT_URI`, `OIDC_SCOPES` et `OIDC_USERNAME_CLAIM`.
- Aucun profil n'est créé automatiquement : le nom issu du claim doit correspondre à un profil MAGE existant. Une identité OIDC est liée à un seul profil.
- L'état OIDC (state/nonce) est conservé en mémoire et lié au navigateur par un cookie `mage_oidc_state` HttpOnly de courte durée, vérifié au callback : un callback valide obtenu par un attaquant ne peut pas être injecté dans le navigateur d'une victime (login CSRF). Ce mécanisme est prévu pour une instance unique ; en cas de redémarrage pendant une connexion, il faut recommencer.
- Un profil qui a activé la 2FA ne peut pas se connecter par SSO seul : le callback refuse la session (`oidc_error=mfa_required`) et l'utilisateur doit se connecter par mot de passe puis code TOTP. Ce comportement « fail-closed » empêche un fournisseur OIDC de contourner le second facteur.

### Création de profil

Un code d'installation est toujours exigé pour créer un profil. Si `AUTH_SETUP_TOKEN` est défini avec au moins 16 caractères, ce jeton est utilisé ; s'il est absent ou trop court, un code temporaire est généré au démarrage et affiché dans les journaux du serveur (jamais par l'API), avec un avertissement si la variable est trop courte. Définissez un jeton fixe en production. Le code est comparé en temps constant après hachage.

### HTTP Basic

En production, `REQUIRE_AUTH=true` est la valeur par défaut. HTTP Basic protège l'interface, l'API et les fichiers statiques. Les exemptions sont limitées aux routes qui ont leur propre contrôle (comparaison insensible à la casse) :

- `/api/health`, `/healthz`, `/api/csp-report` : diagnostic et collecte des violations CSP (rapport limité à 120 par minute et 64 Ko) ;
- `/api/mcp` : jeton Bearer obligatoire (jeton d'API ou jeton OAuth2 avec portées), limité par IP et par jeton ;
- `/api/oauth2/*` : enregistrement dynamique des clients, autorisation (session et consentement requis), échange de code `authorization_code` avec PKCE `S256` et révocation ; les jetons émis ouvrent ensuite MCP en Bearer ;
- `/.well-known/*`, `/api/oidc/*` : métadonnées OAuth2/OIDC et redirections OIDC, liées au cookie `mage_oidc_state` (state/nonce) ; `/api/oidc/link` exige en plus une session ; un profil avec 2FA n'est jamais connecté par OIDC seul ; le préfixe `/api/mage/auth/oidc/*` reste exempté pour compatibilité (aucune route active) ;
- `GET /api/mage/connections/enable-banking/callback` : retour de redirection bancaire protégé par le paramètre `state` ;
- `OPTIONS` : préflight CORS sans accès aux données ; la requête réelle reste soumise à l'authentification.

Ces routes ne sont donc pas anonymes au-delà de ce qui est décrit : elles reposent sur Bearer, PKCE, session, état signé ou limiteur. Toute autre route (par exemple `/api/tokens`, les routes `/api/mage/*` protégées et les fichiers statiques) exige Basic lorsque `REQUIRE_AUTH=true`.

Pour désactiver Basic, il faut explicitement `REQUIRE_AUTH=false` et protéger l'accès par un autre moyen : VPN, SSO, proxy authentifiant ou réseau privé.

## Autorisation

Chaque route protégée exige une session valide. Le profil de la session est la source de vérité. Le contrôle de session s'applique sans tenir compte de la casse du chemin : `/API/...` et `/Api/...` sont protégés comme `/api/...`.

- Un `user_id` fourni par le client doit correspondre à la session, sinon la réponse est `403 USER_MISMATCH`.
- Les ressources sont filtrées par propriétaire en base.
- Une ressource appartenant à un autre profil renvoie `404`, pas `403`, pour ne pas révéler son existence.
- La configuration Enable Banking globale est réservée aux administrateurs définis par `ADMIN_USERS` ou, par défaut, au premier profil créé.

## Secrets

### Coffre applicatif

Les secrets d'intégration sont chiffrés avec AES-256-GCM :

```text
v1:<iv base64>:<tag base64>:<chiffré base64>
```

La clé est dérivée par SHA-256 :

- de `MAGE_SECRET_KEY` si la variable est définie ;
- sinon de `data/.mage-secret`, généré aléatoirement au premier démarrage.

Le fichier de clé est en mode `0600`. Le dossier `data/` est en mode `0700`.

### Secrets concernés

- clé Gemini ;
- clés Binance ;
- clé Etherscan ;
- clé CoinGecko ;
- clé OpenSea ;
- configuration Enable Banking ;
- identifiants de session des sidecars.

Les identifiants client BoursoBank, BNP et Fortuneo peuvent être mémorisés durablement dans le coffre. Les mots de passe bancaires et les codes secrets ne sont jamais enregistrés : ils sont demandés à chaque synchronisation.

## OAuth2, jetons d'API et MCP

- Les jetons d'API personnels (`GET/POST/DELETE /api/tokens`) sont générés avec un préfixe lisible, stockés hachés (`api_tokens`), limités à des portées fines et révocables immédiatement. Le secret n'est affiché qu'à la création. Sans portée explicite, un jeton n'obtient que les portées de lecture (`read:*`).
- Le serveur OAuth2 expose la découverte `/.well-known/oauth-authorization-server`, l'enregistrement dynamique des clients (`POST /api/oauth2/register`), l'autorisation (`GET/POST /api/oauth2/authorize`, session et consentement requis), l'échange de code (`POST /api/oauth2/token`) et la révocation (`POST /api/oauth2/revoke`).
- Seul le flux `authorization_code` avec PKCE `S256` est accepté. Les jetons d'accès durent 1 heure et il n'y a pas de jeton de rafraîchissement : le client redemande une autorisation.
- Les clients OAuth2 et les jetons sont stockés hachés (`oauth_clients`, `oauth_access_tokens`). Les codes sont à usage unique et de courte durée.
- Portées disponibles : lecture `read:profile`, `read:accounts`, `read:holdings`, `read:transactions`, `read:budget`, `read:savings`, `read:properties`, `read:loans`, `read:market`, `read:crypto`, `read:connections`, `read:settings` ; écriture `write:accounts`, `write:holdings`, `write:transactions`, `write:budget`, `write:savings`, `write:properties`, `write:loans`, `write:settings` ; déclenchement `sync:trigger`. Les portées d'écriture et de synchronisation ne sont jamais accordées par défaut.
- Le serveur MCP `/api/mcp` accepte uniquement un jeton Bearer (jeton d'API ou jeton OAuth2), expose `tools/list` et `tools/call` en JSON-RPC 2.0, et filtre les outils selon les portées du jeton. Une portée insuffisante renvoie une erreur JSON-RPC `-32001`.
- Les écritures MCP exigent d'être le propriétaire direct du compte, du bien ou du prêt concerné. Un compte géré par un bien ou un prêt ne peut pas être modifié ou supprimé directement par MCP.
- MCP n'expose jamais les secrets, mots de passe, identifiants bancaires, codes 2FA, sessions, clés API, jetons ni fonctions d'administration. Les sorties sont assainies récursivement (clés sensibles retirées) et les statuts de sidecars ne contiennent que des indicateurs booléens.
- Les déclencheurs de synchronisation (`trigger_bank_sync`, `trigger_market_refresh`, `trigger_crypto_sync`) sont soumis à un délai minimal de 30 secondes par profil et par type. Les sidecars BoursoBank, BNP et Fortuneo, qui exigent un mot de passe et un code MFA, ne sont pas déclenchables par MCP.
- Les routes `/api/tokens`, `/api/mcp`, `/api/oauth2/token`, `/api/oauth2/revoke` et `/api/oauth2/register` n'utilisent pas le cookie de session : le contrôle CSRF par origine ne s'y applique pas, mais l'authentification Bearer ou PKCE reste obligatoire.

### Ce que l'API renvoie

L'API ne renvoie jamais un secret en clair. Elle expose :

- un booléen `configured` ;
- éventuellement une valeur masquée ;
- la date de dernière mise à jour.

### Sauvegardes et clés

Une sauvegarde SQLite contient les secrets chiffrés, mais pas la clé de chiffrement. Pour restaurer sur une autre machine :

1. copiez la base ;
2. copiez `data/.mage-secret` ;
3. définissez éventuellement `MAGE_SECRET_KEY` avec la même valeur ;
4. démarrez l'application.

Sans la clé d'origine, les secrets sont illisibles. Il faut les saisir de nouveau.

## Protection HTTP

### En-têtes

| En-tête | Valeur |
| :--- | :--- |
| `Content-Security-Policy` | Bloquante par défaut en production (`enforce`), `report-only` en développement/test ou avec `CSP_MODE=report-only` |
| `Cache-Control` | `no-store` sur les réponses API et d'authentification ; `no-cache` sur `index.html` et `manifest.webmanifest` ; assets Vite hashés en `public, max-age=31536000, immutable` ; autres fichiers publics (icônes, polices, favicons) en `public, max-age=3600, must-revalidate` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Caméra, micro, géolocalisation, paiement et USB désactivés |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Strict-Transport-Security` | Désactivé par défaut ; émis par le Caddyfile public sur HTTPS, ou par l'application si `HSTS_ENABLED=true` et requête HTTPS. Jamais avec la CA interne. |
| `Origin-Agent-Cluster` | `?1` |

La CSP autorise uniquement les scripts de même origine (`'self'`) : le thème initial est chargé depuis `/theme-init.js`, sans script inline. `style-src` conserve `'unsafe-inline'` pour les styles dynamiques. Les polices Inter sont auto-hébergées sous `/fonts` : aucune origine Google Fonts n'est autorisée. Les images distantes sont limitées à `https://assets.coingecko.com`, `https://coin-images.coingecko.com` (images de marché CoinGecko), `https://enablebanking.com` (logos bancaires) et `https://i.seadn.io` (CDN des images NFT OpenSea), en plus de `'self'`, `data:` et `blob:`. Une image NFT servie par un autre domaine est bloquée et remplacée par le placeholder local. Les logos Enable Banking dynamiques servis par un autre domaine que `enablebanking.com` sont également bloqués. Les connexions sortantes du navigateur sont limitées à `https://api.coingecko.com`, `https://api.binance.com` et `https://api.frankfurter.app` ; les RPC blockchain, OpenSea, Gemini et Enable Banking passent par l'API locale (`'self'`). Les violations sont envoyées à `/api/csp-report`, limité à 120 rapports par minute et 64 Ko par corps. En cas de problème urgent, `CSP_MODE=report-only` permet de revenir temporairement à la collecte.

Le cache statique est défini par `server/lib/staticCache.js` et appliqué par Express en production. `index.html` (y compris le repli SPA) et `manifest.webmanifest` sont revalidés à chaque visite (`no-cache`), les fichiers de `/assets/` générés par Vite portent un nom hashé et sont mis en cache un an (`immutable`), et les icônes, polices et favicons sont revalidées après une heure. En développement et en test, le cache est désactivé (`public, max-age=0`, revalidation immédiate).

### Authentification HTTP Basic

En production, HTTP Basic protège l'application, l'API et les fichiers statiques. Seules les routes publiques documentées (santé, OAuth2/MCP, OIDC, callback bancaire) et les ressources PWA nécessaires à l'écran d'accueil iOS (manifeste, icônes `apple-touch-icon*.png`, `icon-*.png` et favicons) restent accessibles sans identifiants. Ces fichiers ne contiennent aucune donnée applicative.

### CSRF et CORS

- `SameSite=Lax` sur les cookies de session et Remember Me.
- Vérification de `Origin` et `Referer` sur toutes les méthodes mutantes.
- Un en-tête `Sec-Fetch-Site: cross-site` est refusé même sans `Origin`.
- Hors production, les origines locales (`localhost`/`127.0.0.1`, tout port) et `APP_URL` sont autorisées ; en production, seules `APP_URL` (défini explicitement) et les origines de `CORS_ORIGINS` le sont, avec méthodes et en-têtes autorisés explicites.
- Une origine inconnue reçoit `403 Origin not allowed` avant la lecture du corps.
- Les points d'entrée OAuth2/MCP sans cookie (token, revoke, register, MCP) sont exemptés du contrôle CSRF car ils exigent PKCE ou Bearer.

### Journal d'audit

Les événements sensibles (connexion, échec de connexion, 2FA, Remember Me, création/rotation/vol de jeton, révocation de session, changement de mot de passe, jetons d'API, OAuth2, OIDC) sont inscrits dans `audit_log` avec profil, action, statut, IP, user-agent et détails non secrets. Chaque entrée est chaînée par empreinte SHA-256 à la précédente (`previous_hash`/`entry_hash`) pour rendre une altération ou une suppression détectable (`verifyAuditChain`). Le journal est consultable dans `Paramètres > Journal d'audit` et via `GET /api/mage/auth/audit`.

### Limites de débit

| Opération | Limite |
| :--- | :--- |
| Connexion par profil | 12 tentatives par 5 minutes |
| Connexion par IP | 200 tentatives par 15 minutes |
| Échecs HTTP Basic par IP | 10 échecs par 15 minutes (`BASIC_AUTH_MAX_FAILURES`, `BASIC_AUTH_FAILURE_WINDOW_MS`), puis 429 avec `Retry-After` |
| Requêtes Caddy par IP | 600 par minute toutes routes ; 120 par minute sous `/api/*` (image Caddy dérivée avec `caddy-ratelimit`, 429 avec `Retry-After`) |
| Validation MFA de connexion | 12 par 5 minutes |
| Configuration / 2FA | 15 par minute |
| Gestion des sessions | 60 par minute |
| Journal d'audit | 60 par minute |
| Statut d'authentification | 60 par minute |
| Création de jeton d'API | 20 par minute |
| Gestion des jetons d'API | 120 par minute |
| Enregistrement OAuth2 | 30 par 5 minutes |
| OAuth2 (autorisation/token/revoke) | 120 par minute |
| OIDC | 60 par minute |
| MCP par IP | 300 par minute |
| MCP par jeton | 120 par minute |
| Identifiants sidecar | 12 par 5 minutes |
| Validation MFA sidecar | 30 par minute |
| Écriture de secrets | 30 par minute |
| Appel Gemini | 20 par minute |
| API marché | 120 par minute |
| Rapport CSP | 120 par minute |

Les compteurs sont en mémoire. Un redémarrage les réinitialise. Derrière un proxy, `TRUST_PROXY` doit contenir l'adresse IP exacte du pair qui joint MAGE : `127.0.0.1` (ou `loopback`) pour un proxy sur l'hôte lorsque MAGE tourne sans Docker, ou l'adresse exacte de la passerelle du réseau Docker (pas `127.0.0.1`) lorsque MAGE tourne dans un conteneur ; voir [Proxy sur l'hôte](deployment.md#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur). Éviter `1` sur un réseau partagé. La limitation Caddy s'applique au profil `tls`, à l'edge, avant le proxy inverse ; l'image officielle ne contenant pas le module, elle est construite depuis `deploy/caddy.Dockerfile` et publiée sous `ghcr.io/romaindujardin/mage-caddy:2.10-ratelimit`. Les routes publiques hors connexion (santé, OAuth2/MCP/OIDC) restent bornées par ces limiteurs et par leurs propres contrôles.

### Taille des requêtes

- Corps JSON général : 10 Mo.
- Authentification : 64 Ko.
- Rapport CSP : 64 Ko.
- Charge Gemini : 2 Mo.
- Sortie sidecar BoursoBank : 10 Mo par défaut.

## Réseau

### Recommandations

1. Écoutez sur `127.0.0.1` en local.
2. Utilisez HTTPS en production.
3. Ne publiez jamais le port 3001 directement sur Internet.
4. Gardez `REQUIRE_AUTH=true` ou un proxy authentifiant.
5. Limitez l'accès par VPN ou liste d'adresses si possible.
6. Sauvegardez la base et la clé de chiffrement séparément.

### Reverse proxy

Caddy, Nginx ou Traefik doit :

- terminer TLS ;
- transmettre `Host`, `X-Forwarded-For`, `X-Forwarded-Proto` ;
- conserver les cookies ;
- ne pas mettre en cache les réponses API.

Avec Caddy, le profil `tls` du dépôt configure automatiquement Let's Encrypt, ou une autorité de certification interne (`CADDY_CONFIG=Caddyfile.internal`) pour un accès privé sur le réseau local.

### Délais et timeouts

Les connexions sont bornées explicitement des deux côtés :

| Couche | Paramètre | Valeur |
| :--- | :--- | :--- |
| Caddy (Caddyfiles public et interne) | `read_header` | 10 s |
| Caddy | `read_body` | 30 s |
| Caddy | `write` | 120 s |
| Caddy | `idle` | 60 s |
| Node (`server/lib/httpTimeouts.js`) | `headersTimeout` | 15 s |
| Node | `requestTimeout` | 30 s |
| Node | `keepAliveTimeout` | 65 s |

Caddy coupe les en-têtes lents avant Node (`read_header` 10 s < 15 s) et ferme les connexions inactives avant son `keepAliveTimeout` (`idle` 60 s < 65 s), ce qui évite qu'une connexion keep-alive réutilisée par le proxy soit fermée par Node. MAGE n'utilise ni WebSocket ni SSE : ces valeurs n'ont pas à être allongées pour un flux long ; les synchronisations bancaires longues passent par des jobs asynchrones avec interrogation périodique. Le délai de réception du corps (30 s) s'applique aussi aux requêtes JSON jusqu'à 10 Mo : un import volumineux sur une liaison très lente peut être interrompu.

### Sidecars bancaires conteneurisés

Les profils Compose `sidecar-bnp`, `sidecar-fortuneo` et `sidecar-bourso` lancent un conteneur par banque, avec sa propre API HTTP privée sur le port interne 8080 :

- aucun `ports:` n'est publié ; l'application est la seule autre participante du réseau Docker dédié à la banque (`sidecar_bnp`, `sidecar_fortuneo`, `sidecar_bourso`) ; les sidecars ne sont pas attachés à `mage_proxy` et ne peuvent pas se joindre entre eux ;
- chaque sidecar a une clé API distincte (`BNP_SIDECAR_API_KEY`, `FORTUNEO_SIDECAR_API_KEY`, `BOURSO_SIDECAR_API_KEY`), exigée en `Authorization: Bearer` avec comparaison en temps constant ; le conteneur refuse de démarrer si `SIDECAR_API_KEY` fait moins de 32 caractères ; aucune clé par défaut n'est fournie ;
- l'application n'utilise le transport HTTP que si `<BANQUE>_SIDECAR_URL` est définie ; une URL définie sans clé échoue explicitement (`*_SIDECAR_CONFIG`) et une panne du sidecar ne bascule pas silencieusement vers le CLI local ;
- les conteneurs tournent en utilisateur non-root (UID 10001), racine en lecture seule, `tmpfs` sur `/tmp`, `cap_drop: ALL`, `no-new-privileges`, avec limites CPU, mémoire et PID ;
- les requêtes sont limitées à 64 Ko, les tâches concurrentes à 4 par sidecar, les sorties CLI à 10 Mo par défaut et les délais de synchronisation sont bornés ;
- les identifiants ne sont jamais journalisés ni persistés : seuls les fichiers de validation éphémères (0600) et le répertoire privé de la tâche (0700) sont utilisés dans `/tmp`, puis supprimés ; les erreurs sont rédigées ;
- le point de santé `/health` est le seul point non authentifié et n'expose que la banque et la disponibilité du CLI ; les autres routes exigent la clé API (401 sinon).

Les réseaux des sidecars ne sont pas `internal` : chaque CLI a besoin d'un accès sortant HTTPS vers sa banque. Le mode CLI local sur l'hôte reste disponible sans conteneur ; il conserve le même filtrage d'environnement, les mêmes délais et la même rédaction des secrets. Les images sidecars sont construites depuis `deploy/sidecars/` (contexte `./deploy`) avec des bases épinglées par digest et des CLI épinglés (`bnp-cli` au commit `7917206`, `fortuneo-cli` au commit `60180b7`, fork `bourso-api` 0.5.3 au commit `80c3dfc7`). En production, surchargez `MAGE_SIDECAR_<BANQUE>_IMAGE` par une image épinglée par digest ; le défaut Compose pointe sur `:latest`.

## Données au repos

| Fichier | Contenu | Protection |
| :--- | :--- | :--- |
| `mage.db` | Comptes, transactions, budget, secrets chiffrés | `0600` |
| `data/.mage-secret` | Clé AES | `0600` |
| `data/.mage-session-secret` | Clé HMAC | `0600` |
| `data/*.json` | Miroirs de secours budget, épargne, réglages | `0600` |
| `backups/*.db` | Copies de la base | `0600` |

Le serveur durcit les permissions au démarrage. Vérifiez-les si vous copiez les fichiers avec un autre outil.

## Journalisation

Les logs ne doivent pas contenir :

- de mot de passe ;
- de clé API ;
- de jeton de session ;
- de contenu PEM ;
- de numéro de compte complet.

Les erreurs des fournisseurs sont résumées. Les rapports CSP sont tronqués à 2 000 caractères. Les tokens OAuth ne sont pas journalisés.

## Suppression et rétention

La suppression d'un profil :

- supprime ses comptes, transactions, positions, snapshots, connexions et journaux ;
- supprime ses secrets et ses identifiants ;
- supprime ses données de budget, d'épargne et de réglages ;
- supprime ses miroirs JSON ;
- supprime les sauvegardes qui contiennent encore ce profil, lorsque le fichier est accessible ;
- transfère les comptes partagés à un copropriétaire restant.

Les sauvegardes copiées hors de l'instance ne peuvent pas être effacées par l'application. Gérez leur durée de conservation séparément.

## Dépendances

Les dépendances sont vérifiées avec :

```bash
npm audit --omit=dev
```

Au moment de la rédaction, deux vulnérabilités concernent `react-router` et `react-router-dom`. Le correctif disponible impose une montée de version majeure, qui n'est pas appliquée. Vérifiez l'état courant avant chaque déploiement.

## Limites de sécurité connues

- Pas de chiffrement de la base complète : seuls les secrets et secrets TOTP sont chiffrés.
- L'état OIDC est en mémoire (instance unique) ; les jetons OAuth2 n'ont pas de rafraîchissement.
- Les sidecars exécutent des CLI externes avec les droits du serveur.
- Un accès administrateur à la machine permet de lire la base et la clé.
- Les réponses de l'IA peuvent contenir des erreurs et ne sont pas un conseil financier.
- La configuration HTTP Basic ne remplace pas une authentification forte à deux facteurs.

## Signalement

En cas de faille, ne publiez pas de données personnelles dans une issue publique. Décrivez le problème de manière privée au mainteneur et incluez la version, le chemin, les étapes de reproduction et l'impact estimé.

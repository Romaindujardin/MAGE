# API HTTP

## Base

| Préfixe | Usage |
| :--- | :--- |
| `/api/mage` | Patrimoine, banques, marché, immobilier, prêts, IA, secrets |
| `/api/database` | Budget, épargne, réglages, wallets, CSV historiques |
| `/api` | Santé, CSP, proxies Binance et OpenSea |

En développement, l'interface appelle `https://localhost:5173/api` et Vite redirige vers `http://127.0.0.1:3001`. En production, l'API et l'interface partagent la même origine.

## Authentification

- Cookie `mage_session`, HttpOnly, SameSite=Lax, `Secure` en production, 12 h par défaut (`SESSION_TTL_MS`).
- Chaque session est adossée à une ligne `auth_sessions` : elle peut être révoquée côté serveur avant son expiration.
- Cookie `mage_remember` optionnel (30 jours) : jeton rotatif à usage unique, familles dans `remember_tokens`, détection de réutilisation et révocation de famille.
- Les routes protégées renvoient `401 AUTH_REQUIRED` sans session valide.
- HTTP Basic peut s'ajouter en production.
- Le profil de la session est la source de vérité.
- Un `user_id` client différent de la session renvoie `403 USER_MISMATCH`.
- `user_id` est optionnel : sans valeur, la session est utilisée.
- Les réponses API et d'authentification portent `Cache-Control: no-store`.

Routes publiques :

| Méthode | Route | Note |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Santé du serveur |
| `GET` | `/healthz` | Sonde texte |
| `POST` | `/api/csp-report` | Rapport CSP |
| `GET` | `/api/mage/auth/status` | État d'un profil |
| `POST` | `/api/mage/auth/setup` | Création de profil |
| `POST` | `/api/mage/auth/verify` | Connexion (mot de passe, puis défi MFA éventuel) |
| `POST` | `/api/mage/auth/mfa/verify` | Validation du code TOTP ou de secours |
| `GET` | `/api/mage/auth/me` | Session courante |
| `POST` | `/api/mage/auth/logout` | Déconnexion et révocation |
| `GET` | `/api/oidc/status` | SSO OIDC activé ou non |
| `GET` | `/api/oidc/login` | Redirection vers le fournisseur OIDC |
| `GET` | `/api/oidc/callback` | Retour OIDC et création de session |
| `POST` | `/api/oauth2/register` | Enregistrement dynamique d'un client OAuth2 |
| `POST` | `/api/oauth2/token` | Échange code + PKCE contre un jeton |
| `POST` | `/api/oauth2/revoke` | Révocation d'un jeton OAuth2 |
| `*` | `/api/mcp` | Serveur MCP, jeton Bearer obligatoire (`GET` renvoie `405`) |
| `GET` | `/.well-known/oauth-authorization-server` | Métadonnées OAuth2 |
| `GET` | `/.well-known/oauth-protected-resource` | Métadonnées de ressource protégée |
| `GET` | `/api/mage/connections/enable-banking/callback` | Retour OAuth Enable Banking |

`/api/test` n'est pas public : il exige une session comme les autres routes protégées. Le contrôle de session ne tient pas compte de la casse du chemin (`/API/...` et `/Api/...` sont protégés comme `/api/...`).

## Format des erreurs

```json
{
  "error": "Message lisible",
  "code": "CODE_STABLE",
  "details": {}
}
```

`details` est optionnel. Les statuts utilisés sont :

| Statut | Sens |
| :--- | :--- |
| `400` | Requête invalide |
| `401` | Authentification requise ou échouée |
| `403` | Profil ou origine interdit |
| `404` | Ressource introuvable |
| `409` | Conflit, tâche déjà en cours |
| `413` | Corps trop volumineux |
| `422` | Valorisation ou donnée métier refusée |
| `428` | Identifiants sidecar requis |
| `429` | Limite de débit |
| `502` | Fournisseur externe en erreur |
| `504` | Fournisseur externe trop lent |

## Authentification et profil

La route `GET /api/mage/health` renvoie l'état du routeur patrimoine, mais elle exige une session valide.

### `GET /api/mage/auth/status`

Paramètre : `username`.

Réponse :

```json
{
  "hasPassword": true,
  "setup": {
    "enabled": true,
    "tokenRequired": true
  }
}
```

### `POST /api/mage/auth/setup`

Corps :

```json
{
  "username": "Romain",
  "password": "mot-de-passe"
}
```

En production, l'en-tête `X-Setup-Token` est requis. Réponse `201` avec `success` et cookie de session.

Codes : `SETUP_DISABLED`, `SETUP_TOKEN_REQUIRED`, `SETUP_TOKEN_INVALID`.

### `POST /api/mage/auth/verify`

Corps : `username`, `password`, `rememberMe` (booléen optionnel).

- Sans 2FA : `{ "success": true, "username": "Romain" }` et cookie de session (plus cookie Remember Me si demandé).
- Avec 2FA active : `{ "mfaRequired": true, "challenge": "<jeton signé de courte durée>" }`. Aucun cookie de session n'est émis avant le second facteur.

### `POST /api/mage/auth/mfa/verify`

Corps : `challenge`, `code` (TOTP à 6 chiffres ou code de secours), `rememberMe` (optionnel).

Réponse : `{ "success": true, "username": "Romain", "method": "totp" | "recovery" }` et cookie de session.

Codes d'erreur : `MFA_CHALLENGE_INVALID` (défi expiré ou invalide), `MFA_INVALID` (code incorrect ou déjà utilisé).

### `GET /api/mage/auth/me`

Réponse :

```json
{
  "authenticated": true,
  "username": "Romain"
}
```

### `POST /api/mage/auth/logout`

Révoque la session courante, efface les cookies de session et Remember Me. Réponse `{ "success": true }`.

### `POST /api/mage/auth/change-password`

Corps : `username`, `currentPassword`, `newPassword`. Le profil doit correspondre à la session. Toutes les sessions et tous les jetons Remember Me sont révoqués, puis une nouvelle session est émise. Réponse avec la nouvelle version de session.

### Second facteur TOTP

| Méthode | Route | Corps / réponse |
| :--- | :--- | :--- |
| `GET` | `/api/mage/auth/2fa/status` | `{ enabled, recoveryCodesRemaining }` |
| `POST` | `/api/mage/auth/2fa/setup` | `{ secret, otpauthUrl }` ; refusé `409` si déjà activé |
| `POST` | `/api/mage/auth/2fa/enable` | `{ code }` ; réponse `{ success, recoveryCodes }` (affichés une seule fois) |
| `POST` | `/api/mage/auth/2fa/disable` | `{ password, code }` ; réponse `{ success: true }` |

### Sessions connectées et audit

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/auth/sessions` | Liste des sessions avec appareil, IP, activité, session courante |
| `DELETE` | `/api/mage/auth/sessions/:id` | Révoque une session (et sa famille Remember Me) |
| `POST` | `/api/mage/auth/sessions/revoke-others` | Révoque toutes les autres sessions |
| `POST` | `/api/mage/auth/sessions/revoke-all` | Révoque toutes les sessions et efface les cookies |
| `GET` | `/api/mage/auth/audit` | Journal d'audit du profil (`limit` optionnel) |

### `DELETE /api/mage/users/:username`

Supprime le profil et ses données. Réponse :

```json
{
  "success": true,
  "username": "Romain",
  "diskFiles": 4
}
```

## Secrets

### `GET /api/mage/secrets`

Réponse :

```json
{
  "secrets": {
    "geminiApiKey": {
      "configured": true,
      "updatedAt": "2026-12-11T10:00:00.000Z",
      "label": "Google Gemini"
    }
  },
  "keys": {
    "geminiApiKey": "Google Gemini"
  }
}
```

### `PUT /api/mage/secrets/:key`

Corps : `{ "value": "..." }`.

Clés acceptées : `geminiApiKey`, `binanceApiKey`, `binanceSecretKey`, `etherscanApiKey`, `coinGeckoApiKey`, `openSeaApiKey`.

### `DELETE /api/mage/secrets/:key`

Supprime la clé. Réponse `{ "deleted": true }`.

## Synthèse

### `GET /api/mage/overview`

Réponse :

```json
{
  "userId": "Romain",
  "totals": {
    "assets": 250000,
    "debts": 80000,
    "netWorth": 170000
  },
  "byType": {},
  "perOwner": {},
  "fx": {
    "base": "EUR",
    "rates": { "USD": 0.92 },
    "missing": []
  },
  "accounts": [],
  "properties": [],
  "loans": [],
  "counts": {
    "accounts": 12,
    "properties": 1,
    "loans": 1,
    "holdings": 25
  }
}
```

## Comptes

### `GET /api/mage/accounts`

Paramètre : `include_archived=true` pour inclure les comptes archivés.

### `GET /api/mage/accounts/:id`

Renvoie un compte, ses positions et ses parts.

### `POST /api/mage/accounts`

Corps :

```json
{
  "name": "Livret A",
  "type": "SAVINGS",
  "currency": "EUR",
  "balance": 5000,
  "cash_balance": null,
  "color": "#10b981"
}
```

Types acceptés : `CHECKING`, `SAVINGS`, `PEA`, `SECURITIES`, `CRYPTO`, `EMPLOYEE_SAVINGS`, `OTHER`. Les types `REAL_ESTATE` et `LOAN` sont refusés ici.

### `PATCH /api/mage/accounts/:id`

Modifie les champs fournis. Refuse de transformer un compte en `REAL_ESTATE` ou `LOAN`.

### `DELETE /api/mage/accounts/:id`

Supprime le compte et ses dépendances. Un compte géré par un bien immobilier ou un prêt renvoie `409` : supprimez-le depuis l'onglet d'origine.

### `POST /api/mage/accounts/:id/sync`

Synchronise un compte bancaire.

### `POST /api/mage/accounts/import-csv`

Corps :

```json
{
  "mode": "HOLDINGS",
  "accountId": "acc_123",
  "newAccount": null,
  "items": [
    {
      "isin": "FR0010315770",
      "ticker": "CW8.PA",
      "name": "Amundi MSCI World",
      "quantity": 10,
      "cost_basis": 500,
      "price": 550,
      "currency": "EUR"
    }
  ]
}
```

Modes : `HOLDINGS` ou `TRANSACTIONS`. Un compte existant ou un nouveau compte est requis.

## Transactions

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/transactions` | Toutes les transactions, filtres `from`, `to`, `limit` |
| `GET` | `/api/mage/accounts/:id/transactions` | Transactions d'un compte |
| `POST` | `/api/mage/accounts/:id/transactions` | Créer une transaction |
| `POST` | `/api/mage/transactions/cleanup-duplicates` | Nettoyer les doublons |

Corps de création :

```json
{
  "date": "2026-12-11",
  "value_date": "2026-12-11",
  "amount": -42.5,
  "label": "Courses",
  "currency": "EUR",
  "category": "Alimentation"
}
```

## Relevés

### `GET /api/mage/accounts/:id/snapshots`

Renvoie les relevés de solde du compte.

## Positions

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/accounts/:id/holdings` | Positions du compte |
| `POST` | `/api/mage/accounts/:id/holdings` | Créer une position |
| `DELETE` | `/api/mage/accounts/:id/holdings/:holdingId` | Supprimer une position |
| `GET` | `/api/mage/market/holdings` | Toutes les positions |

Corps de création :

```json
{
  "isin": "FR0010315770",
  "ticker": "CW8.PA",
  "name": "Amundi MSCI World",
  "quantity": 10,
  "cost_basis": 500,
  "price": 550,
  "currency": "EUR"
}
```

## Propriété

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/accounts/:id/ownership` | Parts du compte |
| `PUT` | `/api/mage/accounts/:id/ownership` | Remplacer les parts |

Corps :

```json
{
  "shares": [
    { "owner_name": "Romain", "share_percent": 60 },
    { "owner_name": "Sophie", "share_percent": 40 }
  ]
}
```

## Connexions bancaires

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/connections` | Lister les connexions |
| `GET` | `/api/mage/connections/status` | État d'Enable Banking |
| `GET` | `/api/mage/connections/countries` | Pays disponibles |
| `GET` | `/api/mage/connections/institutions` | Rechercher des banques |
| `PUT` | `/api/mage/connections/settings` | Configurer Enable Banking |
| `DELETE` | `/api/mage/connections/settings` | Supprimer la configuration |
| `POST` | `/api/mage/connections/enable-banking/start` | Démarrer une autorisation |
| `GET` | `/api/mage/connections/enable-banking/callback` | Retour OAuth |
| `POST` | `/api/mage/connections/enable-banking/complete` | Finaliser manuellement |
| `POST` | `/api/mage/connections/sync-all` | Tout synchroniser |
| `POST` | `/api/mage/connections/:id/sync` | Synchroniser une connexion |
| `GET` | `/api/mage/connections/:id/runs` | Journal des synchronisations |
| `DELETE` | `/api/mage/connections/:id` | Supprimer une connexion |

### Démarrer une connexion

Corps : `{ "institution_id": "...", "label": "BoursoBank" }`. Réponse `201` avec une URL d'autorisation.

### Finaliser par URL

Corps : `{ "callback_url": "https://...?code=...&state=..." }`.

### Supprimer une connexion

Paramètre : `archive_accounts=true` pour archiver les comptes liés.

## Sidecar BoursoBank

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/sidecar/bourso/status` | État et identifiant mémorisé |
| `POST` | `/api/mage/sidecar/bourso/connect` | Démarrer |
| `POST` | `/api/mage/sidecar/bourso/sync` | Resynchroniser |
| `GET` | `/api/mage/sidecar/bourso/jobs/:jobId` | Suivre |
| `DELETE` | `/api/mage/sidecar/bourso/jobs/:jobId` | Annuler |
| `DELETE` | `/api/mage/sidecar/bourso/credentials` | Oublier l'identifiant |

Corps de démarrage :

```json
{
  "customerId": "12345678",
  "password": "secret",
  "saveCustomerId": true,
  "pages": 10,
  "connectionId": "conn_123"
}
```

Réponse `202` : `{ "jobId": "...", "status": "running" }`.

La route de suivi renvoie `status`, `message` et `qrCode`. Quand BoursoBank demande un scan, `status` vaut `mfa_required` et `qrCode` contient le QR code Unicode imprimé par le CLI. `qrCode` vaut `null` dans les autres cas.

## Sidecar BNP

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/sidecar/bnp/status` | État |
| `POST` | `/api/mage/sidecar/bnp/connect` | Démarrer |
| `GET` | `/api/mage/sidecar/bnp/jobs/:jobId` | Suivre |
| `POST` | `/api/mage/sidecar/bnp/jobs/:jobId/mfa` | Valider la MFA |
| `DELETE` | `/api/mage/sidecar/bnp/jobs/:jobId` | Annuler |
| `DELETE` | `/api/mage/sidecar/bnp/credentials` | Oublier le numéro client |

Corps de démarrage :

```json
{
  "customerId": "1234567",
  "password": "123456",
  "saveCustomerId": true,
  "since": "2026-01-01",
  "connectionId": "conn_123"
}
```

Validation :

```json
{
  "code": "123456",
  "action": 1
}
```

## Sidecar Fortuneo

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/sidecar/fortuneo/status` | État |
| `POST` | `/api/mage/sidecar/fortuneo/connect` | Démarrer |
| `POST` | `/api/mage/sidecar/fortuneo/sync` | Resynchroniser |
| `GET` | `/api/mage/sidecar/fortuneo/jobs/:jobId` | Suivre |
| `POST` | `/api/mage/sidecar/fortuneo/jobs/:jobId/otp` | Valider le SMS |
| `DELETE` | `/api/mage/sidecar/fortuneo/jobs/:jobId` | Annuler |
| `DELETE` | `/api/mage/sidecar/fortuneo/credentials` | Oublier l'identifiant |

Corps de démarrage : `login`, `password`, `saveLogin`, `since`, `connectionId`. Validation OTP : `{ "code": "123456" }`.

## Immobilier

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/properties` | Lister |
| `GET` | `/api/mage/properties/:id` | Détail |
| `POST` | `/api/mage/properties` | Créer |
| `PATCH` | `/api/mage/properties/:id` | Modifier |
| `DELETE` | `/api/mage/properties/:id` | Supprimer |
| `POST` | `/api/mage/properties/:id/geocode` | Géocoder |
| `POST` | `/api/mage/properties/:id/valuate` | Estimer |
| `GET` | `/api/mage/properties/:id/valuations` | Historique |

Corps de création :

```json
{
  "name": "Appartement Lyon",
  "address": "10 rue de la République",
  "postal_code": "69002",
  "city": "Lyon",
  "property_type": "APARTMENT",
  "surface_m2": 65,
  "rooms": 3,
  "bedrooms": 2,
  "floor_number": 3,
  "has_elevator": true,
  "energy_class": "C",
  "purchase_price": 320000,
  "valuation_mode": "ESTIMATED"
}
```

### Estimer

Corps optionnel : `current_value` pour une valeur manuelle. Sans valeur, la chaîne IGN/DVF/INSEE est utilisée.

## Prêts

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/loans` | Lister |
| `POST` | `/api/mage/loans` | Créer |
| `PATCH` | `/api/mage/loans/:id` | Modifier |
| `DELETE` | `/api/mage/loans/:id` | Supprimer |
| `GET` | `/api/mage/loans/:id/schedule` | Tableau d'amortissement |

Corps de création :

```json
{
  "name": "Prêt principal",
  "lender": "Banque",
  "principal": 250000,
  "annual_rate": 3.5,
  "start_date": "2024-01-01",
  "term_months": 240,
  "insurance_monthly": 30,
  "file_fees": 900,
  "property_id": "prop_123"
}
```

Réponse du tableau :

```json
{
  "summary": {
    "monthlyPayment": 1480,
    "basePayment": 1450,
    "totalInterest": 98000,
    "totalInsurance": 7200,
    "remainingBalance": 210000
  },
  "installments": []
}
```

## Marché

| Méthode | Route | Paramètres |
| :--- | :--- | :--- |
| `GET` | `/api/mage/market/indices` | `force` |
| `GET` | `/api/mage/market/quote` | `ticker`, `force` |
| `GET` | `/api/mage/market/search` | `q` |
| `GET` | `/api/mage/market/resolve-isin` | `isin` |
| `GET` | `/api/mage/market/holdings` | Aucun |
| `GET` | `/api/mage/market/etf-breakdown` | Aucun |
| `GET` | `/api/mage/market/etf-catalog` | Aucun |
| `GET` | `/api/mage/market/etf-profile` | `query` |
| `POST` | `/api/mage/market/refresh` | `force`, `accountId` |

### Devis

```json
{
  "ticker": "CW8.PA",
  "price": 550.2,
  "nativePrice": 550.2,
  "currency": "EUR",
  "change": 3.1,
  "changePercent": 0.57,
  "exchange": "Paris",
  "fetchedAt": "2026-12-11T10:00:00.000Z"
}
```

### Rafraîchir

Corps : `{ "force": true }`. Le paramètre optionnel `accountId` limite le rafraîchissement à un compte. Réponse :

```json
{
  "updated": 25,
  "failed": [
    { "ticker": "XX.PA", "error": "Cours absent" }
  ],
  "accounts": 4
}
```

`failed` est un tableau d'objets, pas un compteur. `accounts` indique le nombre de comptes recalculés.

## Crypto

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/mage/crypto/accounts` | Lister |
| `POST` | `/api/mage/crypto/accounts` | Créer |
| `POST` | `/api/mage/crypto/sync/:id` | Synchroniser |
| `POST` | `/api/mage/crypto/sync-all` | Tout synchroniser |
| `GET` | `/api/mage/crypto/etherscan` | Proxy Etherscan |
| `GET` | `/api/mage/market/coingecko` | Proxy CoinGecko |

Corps de création :

```json
{
  "name": "Binance",
  "provider": "binance"
}
```

ou :

```json
{
  "name": "Wallet Ethereum",
  "provider": "evm",
  "address": "0x..."
}
```

Providers : `binance`, `evm`, `hyperliquid`, `aptos`, `bitcoin`, `solana`, `manual`.

## Change

### `GET /api/mage/fx/rates`

Réponse :

```json
{
  "base": "EUR",
  "rates": {
    "USD": 0.92,
    "GBP": 1.17
  },
  "missing": []
}
```

`GET /api/fx/rates` redirige avec `307` vers cette route.

## IA

### `POST /api/mage/ai/gemini`

Corps :

```json
{
  "model": "gemini-2.5-flash",
  "payload": {
    "systemInstruction": {},
    "contents": [],
    "tools": []
  }
}
```

La réponse est transmise telle quelle depuis Gemini avec son statut HTTP. Limite : 2 Mo et 20 appels par minute.

Codes : `400` modèle ou charge invalide, `413` charge trop volumineuse, `504` délai Gemini dépassé.

## Jetons d'API, OAuth2, MCP et OIDC

### Jetons d'API personnels

- `GET /api/tokens` : liste `{ tokens, scopes }` sans jamais renvoyer le secret.
- `POST /api/tokens` : corps `{ name, scopes }` ; réponse avec le jeton en clair une seule fois. Limité à 20 créations par minute.
- `DELETE /api/tokens/:id` : révocation immédiate.

Portées disponibles :

- lecture : `read:profile`, `read:accounts`, `read:holdings`, `read:transactions`, `read:budget`, `read:savings`, `read:properties`, `read:loans`, `read:market`, `read:crypto`, `read:connections`, `read:settings` ;
- écriture : `write:accounts`, `write:holdings`, `write:transactions`, `write:budget`, `write:savings`, `write:properties`, `write:loans`, `write:settings` ;
- déclenchement : `sync:trigger`.

Sans portée explicite, un jeton reçoit uniquement les portées de lecture. Pour un client OAuth2, les portées par défaut à l'enregistrement sont aussi les portées de lecture.

### OAuth2 (pour clients MCP)

Endpoints standard : `POST /api/oauth2/register` (enregistrement dynamique), `GET/POST /api/oauth2/authorize` (session et consentement requis), `POST /api/oauth2/token` (`grant_type=authorization_code` + `code_verifier`), `POST /api/oauth2/revoke`.

Seul le flux Authorization Code avec PKCE `S256` est accepté. Les jetons d'accès durent 1 heure et ne sont pas rafraîchissables. La découverte est exposée sur `/.well-known/oauth-authorization-server` et `/.well-known/oauth-protected-resource`.

### Serveur MCP

`POST /api/mcp` attend un corps JSON-RPC 2.0 et un en-tête `Authorization: Bearer <jeton d'API ou jeton OAuth2>`. Méthodes : `initialize`, `ping`, `tools/list`, `tools/call`. `tools/list` est filtré par les portées du jeton.

Le catalogue comprend 82 outils : profil (`get_profile`), comptes (`get_net_worth`, `list_accounts`, `get_account`, `create_account`, `update_account`, `delete_account`, `set_account_ownership`, `add_balance_snapshot`…), partage de comptes et vue foyer (`get_household_overview`, `get_account_shares`, `set_account_shares`), positions (`list_holdings`, `upsert_holding`, `delete_holding`…), transactions (`list_transactions`, `add_transaction`, `delete_transaction`…), budget et Tricount (`get_budget_month`, `add_budget_expense`, `update_budget_expense`, `delete_budget_expense`, `add_budget_income`, `set_budget_config`, `settle_budget_month`…), sauvegardes Budget & Stratégie (`list_budget_backups`, `create_budget_backup`, `restore_budget_backup`, `delete_budget_backup`), foyer Budget & Stratégie (`get_budget_household`, `create_budget_household`, `invite_budget_household_member`, `respond_budget_household_invitation`, `leave_budget_household`…), épargne (`get_savings_strategy`, `create_savings_pocket`, `update_savings_pocket`, `delete_savings_pocket`, `simulate_savings_projection`…), immobilier, prêts, marché/crypto (`get_market_quote`, `search_market`, `list_crypto_accounts`…), connexions (`get_sync_status`, `trigger_bank_sync`, `trigger_market_refresh`, `trigger_crypto_sync`) et paramètres (`get_user_settings`, `update_user_settings`).

Erreurs JSON-RPC : `-32001` portée insuffisante, `-32002` opération refusée ou impossible, `-32602` paramètres invalides, `-32603` erreur interne. Le catalogue détaillé, les portées et les workflows d'agent sont décrits dans [MCP et gestion par agent](features/mcp.md).

### SSO OIDC

- `GET /api/oidc/status` → `{ enabled: boolean }`.
- `GET /api/oidc/login` → redirection 302 vers le fournisseur (découverte, state, nonce, PKCE).
- `GET /api/oidc/callback` → vérifie la réponse, lie l'identité au profil existant et crée une session, puis redirige vers `APP_URL`. En cas d'erreur, redirige vers `APP_URL?oidc_error=<code>` (ou renvoie du JSON si `Accept: application/json`).

Codes OIDC : `oidc_not_configured`, `oidc_unreachable`, `oidc_bad_response`, `oidc_discovery_invalid`, `oidc_jwks_invalid`, `invalid_state`, `invalid_nonce`, `invalid_id_token`, `invalid_username_claim`, `identity_mismatch`, `profile_not_found`, `mfa_required`.

## Stockage historique

Ces routes restent utilisées par les pages Budget, Épargne et Paramètres. Elles sont conservées pour compatibilité.

### Budget

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/database/tricount/data` | Lire dépenses, revenus et configs |
| `POST` | `/api/database/tricount/sync` | Synchroniser un lot |
| `POST` | `/api/database/tricount/expenses` | Enregistrer une dépense |
| `DELETE` | `/api/database/tricount/expenses/:id` | Supprimer une dépense |
| `POST` | `/api/database/tricount/incomes` | Enregistrer un revenu |
| `DELETE` | `/api/database/tricount/incomes/:id` | Supprimer un revenu |
| `POST` | `/api/database/tricount/configs` | Enregistrer une configuration |

### Épargne

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/database/savings/strategy` | Lire la stratégie |
| `POST` | `/api/database/savings/strategy` | Enregistrer la stratégie |
| `GET` | `/api/database/savings/monthly` | Lire les mois |
| `POST` | `/api/database/savings/monthly` | Enregistrer un mois |
| `POST` | `/api/database/savings/monthly/batch` | Enregistrer plusieurs mois |

### Réglages

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/database/user-settings` | Lire les réglages |
| `POST` | `/api/database/user-settings` | Enregistrer les réglages |

### CSV

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/database/bank-csv` | Lister les imports |
| `POST` | `/api/database/bank-csv` | Créer un import |
| `GET` | `/api/database/bank-csv/:id` | Lire un import |
| `PUT` | `/api/database/bank-csv/:id` | Mettre à jour |
| `DELETE` | `/api/database/bank-csv/:id` | Supprimer |

### Wallets historiques

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/database/wallets` | Lister |
| `POST` | `/api/database/wallets` | Créer |
| `PUT` | `/api/database/wallets/:id` | Mettre à jour |
| `DELETE` | `/api/database/wallets/:id` | Supprimer |
| `PUT` | `/api/database/wallets/:id/assets/:index/visibility` | Masquer un actif |
| `PUT` | `/api/database/wallets/:id/nfts/:index/visibility` | Masquer un NFT |

### Divers

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/database/stats` | Statistiques de la base |
| `POST` | `/api/binance/account` | Solde Binance historique |
| `GET` | `/api/opensea/nfts/:address` | NFTs historiques |
| `GET` | `/api/opensea/nft/:contract/:tokenId` | NFT historique |
| `GET` | `/api/opensea/collection/:collection/floor` | Floor price historique |

## Codes métier courants

| Code | Sens |
| :--- | :--- |
| `AUTH_REQUIRED` | Session absente |
| `USER_MISMATCH` | Profil différent de la session |
| `SETUP_DISABLED` | Création de profil fermée |
| `SETUP_TOKEN_REQUIRED` | Jeton manquant |
| `SETUP_TOKEN_INVALID` | Jeton incorrect |
| `INVALID_TICKER` | Ticker mal formé |
| `QUOTE_NOT_FOUND` | Cours introuvable |
| `FX_UNAVAILABLE` | Taux de change indisponible |
| `MARKET_DATA_ERROR` | Erreur de source de marché |
| `SIDECAR_PRIORITY` | Sidecar prioritaire |
| `SIDECAR_CREDENTIALS_REQUIRED` | Identifiants sidecar requis |
| `JOB_ALREADY_RUNNING` | Tâche déjà en cours |
| `JOB_NOT_FOUND` | Tâche inconnue ou expirée |
| `CRYPTO_FETCH_FAILED` | Synchronisation crypto annulée |
| `CRYPTO_QUOTES_UNAVAILABLE` | Cours crypto manquants |
| `VALUATION_ERROR` | Estimation immobilière impossible |
| `UNSUPPORTED_AREA` | Département non couvert |
| `ADDRESS_NOT_FOUND` | Adresse non géocodée |
| `LOAN_ERROR` | Prêt invalide |
| `OWNERSHIP_ERROR` | Parts invalides |
| `INVALID_STATE` | Retour OAuth incohérent |
| `PENDING_CONNECTION_NOT_FOUND` | Connexion en attente introuvable |

## Limites de débit

| Route | Limite |
| :--- | :--- |
| Authentification par profil | 12 / 5 min |
| Authentification par IP | 200 / 15 min |
| Validation MFA de connexion | 12 / 5 min |
| 2FA (setup/enable/disable) | 15 / min |
| Sessions | 60 / min |
| Journal d'audit | 60 / min |
| Statut d'authentification | 60 / min |
| Secrets | 30 / min |
| Jetons d'API (création) | 20 / min |
| Jetons d'API (gestion) | 120 / min |
| OAuth2 (register) | 30 / 5 min |
| OAuth2 (authorize/token/revoke) | 120 / min |
| OIDC | 60 / min |
| MCP par IP | 300 / min |
| MCP par jeton | 120 / min |
| Sidecar identifiants | 12 / 5 min |
| Sidecar MFA/OTP | 30 / min |
| Marché | 120 / min |
| IA | 20 / min |
| Rapport CSP | 120 / min |

## Bonnes pratiques

- Utilisez toujours HTTPS en production.
- N'exposez jamais `/api` sans authentification.
- Traitez les erreurs `502` comme des erreurs de fournisseur, pas comme une corruption de données.
- Ne réessayez pas une synchronisation sidecar déjà en cours : attendez la fin de la tâche.
- Pour les écritures, envoyez un `Content-Type: application/json`.
- Ne vous fiez pas au `user_id` client : la session décide.

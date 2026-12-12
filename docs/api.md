# API HTTP

## Base

| Préfixe | Usage |
| :--- | :--- |
| `/api/portfolio` | Patrimoine, banques, marché, immobilier, prêts, IA, secrets |
| `/api/database` | Budget, épargne, réglages, wallets, CSV historiques |
| `/api` | Santé, CSP, proxies Binance et OpenSea |

En développement, l'interface appelle `https://localhost:5173/api` et Vite redirige vers `http://127.0.0.1:3001`. En production, l'API et l'interface partagent la même origine.

## Authentification

- Cookie `portfolio_session`, HttpOnly, SameSite=Lax, 7 jours.
- Les routes protégées renvoient `401 AUTH_REQUIRED` sans session valide.
- HTTP Basic peut s'ajouter en production.
- Le profil de la session est la source de vérité.
- Un `user_id` client différent de la session renvoie `403 USER_MISMATCH`.
- `user_id` est optionnel : sans valeur, la session est utilisée.

Routes publiques :

| Méthode | Route | Note |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Santé du serveur |
| `GET` | `/healthz` | Sonde texte |
| `GET` | `/api/test` | Test de disponibilité |
| `POST` | `/api/csp-report` | Rapport CSP |
| `GET` | `/api/portfolio/auth/status` | État d'un profil |
| `POST` | `/api/portfolio/auth/setup` | Création de profil |
| `POST` | `/api/portfolio/auth/verify` | Connexion |
| `GET` | `/api/portfolio/auth/me` | Session courante |
| `POST` | `/api/portfolio/auth/logout` | Déconnexion |
| `GET` | `/api/portfolio/connections/enable-banking/callback` | Retour OAuth |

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

La route `GET /api/portfolio/health` renvoie l'état du routeur patrimoine, mais elle exige une session valide.

### `GET /api/portfolio/auth/status`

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

### `POST /api/portfolio/auth/setup`

Corps :

```json
{
  "username": "Romain",
  "password": "mot-de-passe"
}
```

En production, l'en-tête `X-Setup-Token` est requis. Réponse `201` avec `success` et cookie de session.

Codes : `SETUP_DISABLED`, `SETUP_TOKEN_REQUIRED`, `SETUP_TOKEN_INVALID`.

### `POST /api/portfolio/auth/verify`

Corps : `username`, `password`. Réponse `{ "success": true, "username": "Romain" }` et cookie.

### `GET /api/portfolio/auth/me`

Réponse :

```json
{
  "authenticated": true,
  "username": "Romain"
}
```

### `POST /api/portfolio/auth/logout`

Efface le cookie. Réponse `{ "success": true }`.

### `POST /api/portfolio/auth/change-password`

Corps : `username`, `currentPassword`, `newPassword`. Le profil doit correspondre à la session. Réponse avec la nouvelle version de session.

### `DELETE /api/portfolio/users/:username`

Supprime le profil et ses données. Réponse :

```json
{
  "success": true,
  "username": "Romain",
  "diskFiles": 4
}
```

## Secrets

### `GET /api/portfolio/secrets`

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

### `PUT /api/portfolio/secrets/:key`

Corps : `{ "value": "..." }`.

Clés acceptées : `geminiApiKey`, `binanceApiKey`, `binanceSecretKey`, `etherscanApiKey`, `coinGeckoApiKey`, `openSeaApiKey`.

### `DELETE /api/portfolio/secrets/:key`

Supprime la clé. Réponse `{ "deleted": true }`.

## Synthèse

### `GET /api/portfolio/overview`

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

### `GET /api/portfolio/accounts`

Paramètre : `include_archived=true` pour inclure les comptes archivés.

### `GET /api/portfolio/accounts/:id`

Renvoie un compte, ses positions et ses parts.

### `POST /api/portfolio/accounts`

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

### `PATCH /api/portfolio/accounts/:id`

Modifie les champs fournis. Refuse de transformer un compte en `REAL_ESTATE` ou `LOAN`.

### `DELETE /api/portfolio/accounts/:id`

Supprime le compte et ses dépendances. Un compte géré par un bien immobilier ou un prêt renvoie `409` : supprimez-le depuis l'onglet d'origine.

### `POST /api/portfolio/accounts/:id/sync`

Synchronise un compte bancaire.

### `POST /api/portfolio/accounts/import-csv`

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
| `GET` | `/api/portfolio/transactions` | Toutes les transactions, filtres `from`, `to`, `limit` |
| `GET` | `/api/portfolio/accounts/:id/transactions` | Transactions d'un compte |
| `POST` | `/api/portfolio/accounts/:id/transactions` | Créer une transaction |
| `POST` | `/api/portfolio/transactions/cleanup-duplicates` | Nettoyer les doublons |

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

### `GET /api/portfolio/accounts/:id/snapshots`

Renvoie les relevés de solde du compte.

## Positions

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/portfolio/accounts/:id/holdings` | Positions du compte |
| `POST` | `/api/portfolio/accounts/:id/holdings` | Créer une position |
| `DELETE` | `/api/portfolio/accounts/:id/holdings/:holdingId` | Supprimer une position |
| `GET` | `/api/portfolio/market/holdings` | Toutes les positions |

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
| `GET` | `/api/portfolio/accounts/:id/ownership` | Parts du compte |
| `PUT` | `/api/portfolio/accounts/:id/ownership` | Remplacer les parts |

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
| `GET` | `/api/portfolio/connections` | Lister les connexions |
| `GET` | `/api/portfolio/connections/status` | État d'Enable Banking |
| `GET` | `/api/portfolio/connections/countries` | Pays disponibles |
| `GET` | `/api/portfolio/connections/institutions` | Rechercher des banques |
| `PUT` | `/api/portfolio/connections/settings` | Configurer Enable Banking |
| `DELETE` | `/api/portfolio/connections/settings` | Supprimer la configuration |
| `POST` | `/api/portfolio/connections/enable-banking/start` | Démarrer une autorisation |
| `GET` | `/api/portfolio/connections/enable-banking/callback` | Retour OAuth |
| `POST` | `/api/portfolio/connections/enable-banking/complete` | Finaliser manuellement |
| `POST` | `/api/portfolio/connections/sync-all` | Tout synchroniser |
| `POST` | `/api/portfolio/connections/:id/sync` | Synchroniser une connexion |
| `GET` | `/api/portfolio/connections/:id/runs` | Journal des synchronisations |
| `DELETE` | `/api/portfolio/connections/:id` | Supprimer une connexion |

### Démarrer une connexion

Corps : `{ "institution_id": "...", "label": "BoursoBank" }`. Réponse `201` avec une URL d'autorisation.

### Finaliser par URL

Corps : `{ "callback_url": "https://...?code=...&state=..." }`.

### Supprimer une connexion

Paramètre : `archive_accounts=true` pour archiver les comptes liés.

## Sidecar BoursoBank

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/portfolio/sidecar/bourso/status` | État et identifiant mémorisé |
| `POST` | `/api/portfolio/sidecar/bourso/connect` | Démarrer |
| `POST` | `/api/portfolio/sidecar/bourso/sync` | Resynchroniser |
| `GET` | `/api/portfolio/sidecar/bourso/jobs/:jobId` | Suivre |
| `DELETE` | `/api/portfolio/sidecar/bourso/jobs/:jobId` | Annuler |
| `DELETE` | `/api/portfolio/sidecar/bourso/credentials` | Oublier l'identifiant |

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
| `GET` | `/api/portfolio/sidecar/bnp/status` | État |
| `POST` | `/api/portfolio/sidecar/bnp/connect` | Démarrer |
| `GET` | `/api/portfolio/sidecar/bnp/jobs/:jobId` | Suivre |
| `POST` | `/api/portfolio/sidecar/bnp/jobs/:jobId/mfa` | Valider la MFA |
| `DELETE` | `/api/portfolio/sidecar/bnp/jobs/:jobId` | Annuler |
| `DELETE` | `/api/portfolio/sidecar/bnp/credentials` | Oublier le numéro client |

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
| `GET` | `/api/portfolio/sidecar/fortuneo/status` | État |
| `POST` | `/api/portfolio/sidecar/fortuneo/connect` | Démarrer |
| `POST` | `/api/portfolio/sidecar/fortuneo/sync` | Resynchroniser |
| `GET` | `/api/portfolio/sidecar/fortuneo/jobs/:jobId` | Suivre |
| `POST` | `/api/portfolio/sidecar/fortuneo/jobs/:jobId/otp` | Valider le SMS |
| `DELETE` | `/api/portfolio/sidecar/fortuneo/jobs/:jobId` | Annuler |
| `DELETE` | `/api/portfolio/sidecar/fortuneo/credentials` | Oublier l'identifiant |

Corps de démarrage : `login`, `password`, `saveLogin`, `since`, `connectionId`. Validation OTP : `{ "code": "123456" }`.

## Immobilier

| Méthode | Route | Rôle |
| :--- | :--- | :--- |
| `GET` | `/api/portfolio/properties` | Lister |
| `GET` | `/api/portfolio/properties/:id` | Détail |
| `POST` | `/api/portfolio/properties` | Créer |
| `PATCH` | `/api/portfolio/properties/:id` | Modifier |
| `DELETE` | `/api/portfolio/properties/:id` | Supprimer |
| `POST` | `/api/portfolio/properties/:id/geocode` | Géocoder |
| `POST` | `/api/portfolio/properties/:id/valuate` | Estimer |
| `GET` | `/api/portfolio/properties/:id/valuations` | Historique |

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
| `GET` | `/api/portfolio/loans` | Lister |
| `POST` | `/api/portfolio/loans` | Créer |
| `PATCH` | `/api/portfolio/loans/:id` | Modifier |
| `DELETE` | `/api/portfolio/loans/:id` | Supprimer |
| `GET` | `/api/portfolio/loans/:id/schedule` | Tableau d'amortissement |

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
| `GET` | `/api/portfolio/market/indices` | `force` |
| `GET` | `/api/portfolio/market/quote` | `ticker`, `force` |
| `GET` | `/api/portfolio/market/search` | `q` |
| `GET` | `/api/portfolio/market/resolve-isin` | `isin` |
| `GET` | `/api/portfolio/market/holdings` | Aucun |
| `GET` | `/api/portfolio/market/etf-breakdown` | Aucun |
| `GET` | `/api/portfolio/market/etf-catalog` | Aucun |
| `GET` | `/api/portfolio/market/etf-profile` | `query` |
| `POST` | `/api/portfolio/market/refresh` | `force`, `accountId` |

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
| `GET` | `/api/portfolio/crypto/accounts` | Lister |
| `POST` | `/api/portfolio/crypto/accounts` | Créer |
| `POST` | `/api/portfolio/crypto/sync/:id` | Synchroniser |
| `POST` | `/api/portfolio/crypto/sync-all` | Tout synchroniser |
| `GET` | `/api/portfolio/crypto/etherscan` | Proxy Etherscan |
| `GET` | `/api/portfolio/market/coingecko` | Proxy CoinGecko |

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

### `GET /api/portfolio/fx/rates`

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

### `POST /api/portfolio/ai/gemini`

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
| Statut d'authentification | 60 / min |
| Secrets | 30 / min |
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

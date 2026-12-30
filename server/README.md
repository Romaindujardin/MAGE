# Serveur

Le serveur est une application Express 5 en ESM. Il sert l'API, la base SQLite et, en production, le build de l'interface.

Point d'entrée : `../server.js`.

## Démarrage

```bash
npm run server
```

ou, avec l'interface :

```bash
npm start
```

Le serveur écoute par défaut sur `127.0.0.1:3001`.

## Ordre des middlewares

1. Chargement de `.env` si `process.loadEnvFile` est disponible.
2. `trust proxy` selon `TRUST_PROXY` (IP exacte ou liste ; `loopback` par défaut en production). Dans Docker, un proxy sur l'hôte arrive depuis la passerelle du réseau Docker : utiliser son IP exacte, pas `127.0.0.1` (voir [Déploiement](../docs/deployment.md#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur)).
3. En-têtes de sécurité et CSP.
4. CORS avec origines locales et `APP_URL`.
5. HTTP Basic si configuré.
6. Contrôle d'origine sur les méthodes mutantes.
7. Initialisation SQLite et du schéma patrimoine.
8. Lecture de la session sur toutes les requêtes.
9. Session obligatoire sur `/api/*` sauf routes publiques.
10. Parseur JSON.
11. Contrôle de cohérence du `user_id`.
12. Routes.
13. Gestionnaire d'erreurs JSON.
14. Fichiers statiques et fallback SPA en production.

## Routes

### Dans `server.js`

| Préfixe | Rôle |
| :--- | :--- |
| `/api/health` | Santé |
| `/healthz` | Sonde texte |
| `/api/csp-report` | Rapports CSP |
| `/api/test` | Test (session requise) |
| `/api/binance/account` | Solde Binance historique |
| `/api/opensea/*` | NFTs historiques |
| `/api/database/*` | Budget, épargne, réglages, CSV, wallets |
| `/api/fx/rates` | Redirection vers `/api/mage/fx/rates` |
| `/api/mage/*` | Routeur patrimoine |

### Dans `routes/mage.js`

Le routeur couvre :

- authentification et sessions ;
- secrets ;
- suppression de profil ;
- IA ;
- synthèse ;
- comptes, transactions, positions, relevés ;
- propriété ;
- connexions Enable Banking ;
- sidecars Bourso, BNP et Fortuneo ;
- immobilier ;
- prêts ;
- marché et ETF ;
- crypto ;
- change.

Le contrat complet est dans [API](../docs/api.md).

## Services

| Service | Responsabilité |
| :--- | :--- |
| `mageRepository.js` | Accès SQLite, agrégation du patrimoine, CRUD |
| `syncService.js` | Connexion Enable Banking, synchronisation, réconciliation |
| `transactions.js` | Normalisation, empreinte et fenêtre de reprise |
| `boursoSidecarService.js` | CLI BoursoBank, jobs, MFA mobile, positions |
| `bnpSidecarService.js` | CLI BNP, jobs, validation forte |
| `fortuneoSidecarService.js` | CLI Fortuneo, jobs, OTP |
| `sidecarProcess.js` | Exécution des CLI, environnement, permissions |
| `sidecarPriority.js` | Priorité des sidecars sur Enable Banking |
| `sidecarReconciliation.js` | Archivage des comptes absents |
| `sidecarFormat.js` | Normalisation des sorties CLI |
| `marketData.js` | Yahoo Finance, FX, OpenFIGI, cache |
| `cryptoService.js` | Binance, EVM, BTC, SOL, Hyperliquid, Aptos, manuel |
| `realEstate.js` | IGN, DVF, INSEE, corrections |
| `loans.js` | Mensualité, amortissement, compte de dette |
| `csvImportService.js` | Import positions et transactions |
| `etfService.js` | Catalogue, profils, look-through |
| `authService.js` | scrypt, vérification, changement de mot de passe |
| `userSecretsService.js` | Coffre AES-256-GCM |
| `userDataService.js` | Suppression complète d'un profil |
| `ownership.js` | Validation des parts de propriété |

## Librairies

| Fichier | Rôle |
| :--- | :--- |
| `lib/session.js` | Cookie HMAC, 12 h par défaut, sessions serveur et Remember Me rotatif |
| `lib/secrets.js` | AES-256-GCM, clé fichier ou env |
| `lib/validate.js` | `HttpError`, validateurs, arrondis, dates |
| `lib/rateLimit.js` | Limiteur mémoire par clé |
| `lib/securityHeaders.js` | CSP, HSTS conditionnel (`HSTS_ENABLED` + HTTPS), Permissions-Policy |
| `lib/trustProxy.js` | Résolution de `TRUST_PROXY` (IP exacte, liste, loopback, désactivation) |
| `lib/setupAuth.js` | Jeton de création de profil |
| `lib/admin.js` | Résolution des administrateurs |

## Connecteurs

`connectors/types.js` définit :

- `ACCOUNT_TYPES` ;
- `INVESTMENT_TYPES` ;
- `PROVIDERS` ;
- `ConnectorError`.

`connectors/enableBanking.js` :

- construit le JWT ;
- signe avec la clé privée ;
- gère les sessions et consentements ;
- normalise comptes et transactions.

## Base de données

Le schéma est initialisé par :

- `src/utils/database/database.js` pour les tables historiques ;
- `server/db/mageSchema.js` pour les tables patrimoine.

Le repository reçoit l'instance `better-sqlite3`. Les requêtes sont préparées. Les suppressions de compte s'appuient sur les cascades SQLite.

## Sécurité

Invariants :

- ne jamais renvoyer un secret ;
- valider le profil de la session ;
- vérifier les entrées ;
- limiter les débits ;
- ne pas journaliser de données sensibles ;
- ne pas exécuter de commande shell avec une entrée non validée ;
- utiliser un dossier temporaire privé pour les CLI ;
- supprimer les fichiers temporaires ;
- garder les permissions `0600` sur les fichiers sensibles.

## Erreurs

- `HttpError` porte le statut, le message et éventuellement un code.
- `asyncHandler` capture les rejets.
- Le gestionnaire final renvoie du JSON.
- Une route `/api` inconnue renvoie `404` JSON, jamais `index.html`.

## Tests

Les tests serveur, CLI, contrat et sidecars démarrent un serveur isolé avec une base temporaire. Les tests frontend et e2e sont décrits dans [Développement](../docs/development.md).

```bash
npm run test:unit
npx vitest run tests/mage-api.test.ts
```

## Ajouter du code

1. Une route dans `routes/mage.js`.
2. Un service dans `services/`.
3. Une validation dans `lib/validate.js` si nécessaire.
4. Un test dans `tests/`.
5. Une entrée dans [API](../docs/api.md).

Ne modifiez pas une table existante sans migration additive. Ne dupliquez pas la logique de valorisation : utilisez `mageRepository.getOverview`.

# Architecture

## Vue d'ensemble

MAGE (Make Assets Grow Efficiently) est une application web à trois couches : une interface React, une API Express et une base SQLite. Le navigateur ne contacte jamais directement les fournisseurs bancaires. Il passe par le serveur, qui détient les secrets et applique les contrôles d'accès.

```text
+-----------------------------+
| Navigateur                  |
| React 18, TypeScript, Vite  |
| Tailwind, Recharts          |
+--------------+--------------+
               | HTTPS
               | Cookie mage_session
               v
+-----------------------------+
| Serveur Express 5           |
| Port 3001                   |
|                             |
| /api/mage  patrimoine  |
| /api/database   stockage    |
| /api/*          divers      |
+----+--------+--------+------+
     |        |        |
     |        |        +--> Services externes (banque, marché, IA)
     |        +----------> Coffre AES-256-GCM
     +-------------------> SQLite mage.db
```

En développement, Vite sert l'interface sur `https://localhost:5173` et redirige les appels API vers `http://127.0.0.1:3001`. En production, Express sert le dossier `dist/` et l'API sur la même origine.

## Pile technique

### Interface

| Élément | Choix |
| :--- | :--- |
| Framework | React 18 |
| Langage | TypeScript 5 |
| Build | Vite 4 |
| Style | Tailwind CSS |
| Graphiques | Recharts |
| Icônes | lucide-react |
| Routage | react-router-dom 7 |
| Tests | Vitest, Testing Library, Playwright (e2e) |

### Serveur

| Élément | Choix |
| :--- | :--- |
| Runtime | Node.js 20 ou supérieur (22 recommandé), ESM |
| Framework | Express 5 |
| Base | better-sqlite3 |
| Authentification | cookie signé HMAC, scrypt |
| Chiffrement | AES-256-GCM |
| Tests | Vitest |
| Journalisation | logs console structurés par préfixe |

### Services externes

| Usage | Fournisseur | Obligatoire |
| :--- | :--- | :--- |
| Agrégation bancaire PSD2 | Enable Banking | Non |
| BoursoBank complet | bourso-cli | Non |
| BNP Paribas | bnp-direct | Non |
| Fortuneo | fortuneo-sidecar | Non |
| Cours actions et ETF | Yahoo Finance | Non |
| Résolution ISIN | OpenFIGI | Non |
| Crypto | CoinGecko, Binance, Blockstream, RPC EVM et Solana | Non |
| NFT | OpenSea | Non |
| Immobilier | IGN, DVF/Cerema, INSEE | Non |
| IA | Google Gemini | Non |

L'application reste utilisable sans aucun service externe, avec des comptes et des positions saisis manuellement.

## Organisation du dépôt

```text
.
├── .github/                Workflows CI/CD, CodeQL, publication et Dependabot
├── branding/               Logos originaux et documentation de l'identité visuelle
├── charts/mage/            Chart Helm
├── deploy/                 Configuration Caddy et TLS
├── docs/                   Documentation
├── public/                 Icônes de production servies par Vite et Express
├── scripts/                Sauvegarde, purge, préparation Docker et archives de release
├── server/
│   ├── connectors/         Enable Banking et types de fournisseurs
│   ├── db/                 Schéma, migrations et accès SQLite
│   ├── lib/                Session, validateurs, rate limit
│   ├── routes/             Routeur API principal
│   └── services/           Métier : sync, banques, marché, IA, CSV
├── src/                    Interface React
│   ├── components/         Composants réutilisables et composants patrimoine
│   ├── contexts/           Profil, devise, thème
│   ├── pages/              Pages routées
│   ├── services/           Appels API
│   ├── types/              Types TypeScript
│   └── utils/              Calculs, contexte IA, stockage local
├── tests/                  Tests unitaires, API, frontend, e2e, CLI, contrat et sidecars
├── Dockerfile
├── docker-compose.yml
└── server.js               Point d'entrée Express
```

## Flux de données

### 1. Authentification

1. Le client envoie le nom du profil et le mot de passe à `POST /api/mage/auth/login`.
2. Le serveur vérifie le hash scrypt et crée un jeton signé.
3. Le jeton est placé dans le cookie `mage_session`, HttpOnly, SameSite=Lax, `Secure` en production.
4. Chaque requête protégée lit le cookie, vérifie la signature, l'expiration et la version de session du profil.
5. Le profil demandé dans l'URL ou le corps doit correspondre au profil de la session.

### 2. Synchronisation bancaire

```text
Sidecar ou Enable Banking
        |
        v
Normalisation des comptes et transactions
        |
        v
Dédoublonnage (identifiant fournisseur ou empreinte)
        |
        v
Écriture SQLite + journal sync_runs
        |
        v
Relevé de solde + recalcul de la synthèse
```

Les transactions sont demandées sur 90 jours au premier import, puis sur une fenêtre de 7 jours avant la dernière écriture connue. Le dédoublonnage empêche les doublons lors des relectures.

### 3. Valorisation du patrimoine

```text
Comptes
  + liquidités
  + positions x cours
  + immobilier estimé
  - prêts restants
  = patrimoine net
```

Les parts de propriété répartissent chaque compte entre les profils. Le complément non attribué revient au propriétaire du compte. Les devises sont converties en euros avec le taux disponible ; si un taux manque, la valeur est conservée dans sa devise et un avertissement est affiché.

### 4. Données locales du navigateur

Certaines données sont immédiatement disponibles dans le navigateur puis synchronisées avec le serveur :

- préférences d'affichage : thème, couleur, devise ;
- sélection du contexte IA et conversation courante ;
- brouillons de budget et de stratégie ;
- historique de patrimoine utilisé par les graphiques de performance.

Le serveur reste la référence pour les comptes, transactions, positions, secrets, immobilier et prêts.

## Modèle de données

Le schéma principal est décrit dans [Base de données](database.md). Les tables se répartissent en quatre familles :

| Famille | Tables |
| :--- | :--- |
| Identité et sécurité | `user_credentials`, `user_secrets`, `integration_settings` |
| Patrimoine | `accounts`, `account_ownerships`, `holdings`, `transactions`, `balance_snapshots` |
| Connexions | `connectors`, `integration_settings`, `sync_runs` |
| Modules | `properties`, `property_valuations`, `loans`, `tricount_*`, `savings_*`, `wallets`, `user_settings` |

Les tables historiques restent compatibles avec les données existantes. Les migrations sont additives : elles ajoutent des colonnes ou des tables sans supprimer les données.

## Calculs financiers

Les calculs sont centralisés dans `src/utils/` et dans les services serveur.

| Calcul | Emplacement | Principe |
| :--- | :--- | :--- |
| Patrimoine net | `server/services/mageRepository.js`, `src/pages/Dashboard.tsx` | Somme des actifs moins les dettes, par profil et par foyer. |
| Performance | `src/pages/Dashboard.tsx`, `src/utils/wealthHistory.ts` | Comparaison du patrimoine à deux dates, en pourcentage et en montant. |
| Répartition de compte | `account_ownerships` | Part en pourcentage, complément au propriétaire. |
| Mensualité de prêt | `server/services/loans.js` | Amortissement à taux fixe, assurance et frais. |
| Budget du foyer | `src/utils/tricount*` | Payé, dû, solde et virement de règlement. |
| Projection d'épargne | `src/utils/savings*` | Intérêts composés mensuels, versements et rendement par poche. |
| Look-through ETF | `server/services/etfService.js` | Catalogue interne, pondérations et exposition agrégée. |

## Sécurité de l'architecture

- Le serveur écoute sur `127.0.0.1` par défaut. Une exposition publique passe par un reverse proxy.
- Les secrets ne sont jamais renvoyés au client. L'API ne retourne qu'un statut configuré ou absent.
- Les sidecars sont appelés par le serveur, pas par le navigateur.
- Les clés API Gemini et bancaires sont déchiffrées uniquement au moment de l'appel sortant.
- Les erreurs des fournisseurs sont normalisées avant d'être renvoyées.
- Les routes d'écriture vérifient l'origine et le profil.

Voir [Sécurité](security.md) pour le modèle de menace complet.

## Déploiement

```text
Internet
   |
   v
Caddy (HTTPS, profil tls)
   |
   v
MAGE (Express + fichiers statiques)
   |
   v
Volume /app/data
   ├── mage.db
   ├── .mage-secret
   ├── .mage-session-secret
   └── backups/
```

Le guide opérationnel est dans [Déploiement](deployment.md).

## Choix structurants

- **SQLite plutôt qu'un SGBD serveur** : un seul fichier, sauvegarde simple, aucun service à administrer.
- **Un routeur principal** : la majorité des fonctionnalités patrimoniales passent par `/api/mage`, ce qui simplifie l'authentification et les contrôles.
- **Sidecars optionnels** : les contraintes des banques françaises sont isolées dans des CLI Python, hors du serveur Node.
- **Calculs côté client pour l'affichage** : les agrégations de présentation sont faites dans React à partir de données déjà autorisées, ce qui limite les allers-retours.
- **Sources de vérité distinctes** : le serveur conserve les données durables ; le navigateur conserve les préférences et les brouillons.

<p align="center">
  <img src="public/mage-entier.svg" alt="MAGE — Make Assets Grow Efficiently" width="140" />
</p>

<h1 align="center">MAGE — Make Assets Grow Efficiently</h1>

Application personnelle et auto-hébergée de gestion de patrimoine, de budget de foyer et de stratégie d'épargne.

MAGE (Make Assets Grow Efficiently) réunit dans une seule interface vos comptes bancaires, vos placements, vos biens immobiliers, vos prêts, vos portefeuilles crypto, votre budget partagé et vos objectifs d'épargne. L'application fonctionne avec une base SQLite locale et ne dépend d'aucun service cloud pour stocker vos données.

Le code est publié sous licence Apache 2.0 + Commons Clause. Le texte complet et les droits d'usage figurent dans [LICENSE](LICENSE).

## Sommaire

- [Ce que fait l'application](#ce-que-fait-lapplication)
- [Principes de conception](#principes-de-conception)
- [Modules et pages](#modules-et-pages)
- [Fonctionnalités détaillées](#fonctionnalités-détaillées)
- [Architecture](#architecture)
- [Démarrage rapide](#démarrage-rapide)
- [Première configuration](#première-configuration)
- [Données, sauvegardes et sécurité](#données-sauvegardes-et-sécurité)
- [Documentation](#documentation)
- [Tests et qualité](#tests-et-qualité)
- [Limites connues](#limites-connues)
- [Licence](#licence)

## Ce que fait l'application

MAGE répond à cinq besoins :

1. **Consolider le patrimoine** : comptes courants, livrets, PEA, compte-titres, assurance-vie, épargne salariale, crypto, immobilier et prêts dans une synthèse unique en euros.
2. **Suivre le budget du foyer** : dépenses, revenus, répartition entre deux personnes, équilibre des contributions et règlement des dettes.
3. **Planifier l'épargne** : poches d'épargne, objectifs, rendement attendu, projection à plusieurs années et calcul de l'effort mensuel.
4. **Suivre les marchés** : cours d'actions, ETF, indices, devises et crypto, avec analyse de la composition réelle des ETF.
5. **Obtenir une analyse assistée par IA** : un conseiller Gemini reçoit uniquement les volets financiers que vous sélectionnez et peut interroger les cours et simuler des opérations.

L'application est conçue pour un usage personnel ou un foyer de deux personnes. Elle n'est ni un service de paiement, ni un service de conseil financier réglementé.

## Principes de conception

- **Local-first** : la base de données est un fichier SQLite. Les secrets sont chiffrés sur le serveur. Aucune base distante n'est nécessaire.
- **Auto-hébergement** : l'application s'exécute sur votre machine, un NAS, un mini-PC ou un serveur privé.
- **Deux profils maximum** : un profil par personne, avec mot de passe, session serveur et données séparées.
- **Lecture seule côté banque** : les connecteurs bancaires consultent les comptes. Aucun virement, paiement ou ordre de bourse n'est exposé.
- **Traçabilité** : chaque synchronisation bancaire produit un journal, chaque compte produit un relevé de solde quotidien, chaque estimation immobilière conserve sa méthode et son niveau de confiance.
- **Pas de dépendance obligatoire à un fournisseur** : Enable Banking est optionnel, les sidecars bancaires sont optionnels, les clés API de marché et d'IA sont optionnelles.

## Modules et pages

| Page | Route | Rôle |
| :--- | :--- | :--- |
| Synthèse | `/` | Patrimoine net, performance, allocation, répartition par compte, positions, flux de trésorerie et dépenses principales. |
| Patrimoine | `/patrimoine` | Comptes, positions, transactions, connexions bancaires, immobilier et prêts. |
| Marché | `/market` | Indices, recherche de titres, cours, analyse ETF et exposition réelle du portefeuille. |
| Budget | `/budget` | Dépenses et revenus du mois, poches budgétaires, équilibre du couple et règlement. |
| Stratégie | `/strategy` | Revenus, charges, poches d'épargne, objectifs et projection par mois. |
| Épargne | `/savings` | Suivi des versements réels, capital placé, graphiques et projection. |
| Conseiller IA | `/ai-analysis` | Question financière avec contexte sélectionnable, outils de marché et historique de conversation. |
| Paramètres | `/settings/:username` | Couleur du profil, clés API, mot de passe, 2FA, sessions, jetons MCP, audit et verrouillage de session. |

Les anciennes routes `/investments`, `/banking` et `/marche` redirigent vers les pages actuelles.

## Fonctionnalités détaillées

### Patrimoine

- Comptes manuels, comptes bancaires synchronisés, comptes d'investissement et comptes crypto.
- Types de comptes : compte courant, épargne, PEA, compte-titres, crypto, immobilier, prêt, épargne salariale et autre.
- Positions avec ISIN ou ticker, quantité, prix de revient, prix actuel, devise et classe d'actif.
- Transactions normalisées avec dédoublonnage, catégorie, date de valeur et statut d'autorisation.
- Relevés de solde quotidiens par compte.
- Parts de propriété par compte, avec report du solde non attribué sur le profil propriétaire.
- Import CSV de transactions ou de positions, avec détection du séparateur, du format de date et du style décimal.
- Immobilier : géocodage IGN, estimation DVF/Cerema, corrections déclaratives et ré-indexation INSEE.
- Prêts : mensualité, assurance, frais, tableau d'amortissement, capital restant dû et compte de dette rattaché.

Voir [Patrimoine et comptes](docs/features/patrimoine.md).

### Banques et synchronisation

- **Enable Banking** pour les banques européennes compatibles PSD2.
- **Sidecars locaux ou conteneurisés** pour BoursoBank, BNP Paribas et Fortuneo, avec historique complet et positions lorsque le CLI les expose.
- Priorité automatique du sidecar sur Enable Banking pour la même banque.
- Validation mobile BoursoBank (notification ou QR code), validation forte BNP et code SMS Fortuneo.
- Tâches asynchrones, annulation, délais, verrou par profil et limitation de débit.
- Journal des synchronisations et réconciliation des comptes absents.

Voir [Connexions bancaires](docs/features/banques.md).

### Budget et Tricount

- Dépenses et revenus par mois.
- Répartition 50/50, au prorata des revenus, ou à 100 % pour une personne.
- Calcul de qui a payé, de ce que chacun doit, du solde et du virement de règlement.
- Poches et sous-poches : charges fixes, dépenses courantes, loisirs, épargne et investissement.
- Dépense de règlement dédiée qui remet le solde du mois à zéro.
- Liaison d'une transaction bancaire vers une dépense ou un revenu du budget.

Voir [Budget et Tricount](docs/features/budget-tricount.md).

### Épargne et stratégie

- Stratégie mensuelle avec reconduction automatique du mois précédent.
- Mode solo ou mode couple, avec vue foyer et vue par personne.
- Poches avec montant fixe ou pourcentage des revenus.
- Sous-postes, capital initial, objectif et rendement annuel propre.
- Calcul du taux d'épargne, du reste à vivre et de l'effort mensuel.
- Projection avec intérêts composés et estimation de la date d'atteinte des objectifs.
- Suivi des versements réels et comparaison avec le plan.

Voir [Épargne et stratégie](docs/features/epargne-strategie.md).

### Marché, ETF et crypto

- Cours d'actions, ETF, indices et matières premières via Yahoo Finance.
- Conversion en euros avec cache et signalement des devises indisponibles.
- Résolution d'ISIN via OpenFIGI et conversion des symboles BoursoBank vers Yahoo.
- Analyse look-through des ETF : secteurs, pays et principales sociétés.
- Wallets EVM sur Ethereum, BNB Chain, Polygon, Arbitrum, Base, Optimism, Avalanche et Mantle.
- Bitcoin via Blockstream, Solana via RPC public, Binance en lecture seule, Hyperliquid, Aptos et portefeuilles manuels.
- Rafraîchissement des cours et recalcul de la valeur des comptes d'investissement.

Voir [Marché, ETF et crypto](docs/features/marche-crypto.md).

### Conseiller IA

- Modèle principal Gemini 2.5 Flash, avec modèles de repli.
- Huit volets de contexte sélectionnables : comptes, immobilier et prêts, crypto, budget, épargne réelle, stratégie, ETF et historique du patrimoine.
- Aperçu du texte exact transmis avant l'envoi.
- Outils de recherche de titres, cotation, analyse ETF, indices, simulation d'intérêts composés et rééquilibrage.
- Clé API conservée dans le coffre serveur, jamais dans le navigateur.

Voir [Assistant IA](docs/features/assistant-ia.md).

### Sécurité et accès

- **Second facteur TOTP** : configuration par application d'authentification, codes à 6 chiffres, protection contre le rejeu et codes de secours à usage unique hachés.
- **Remember Me rotatif** : jeton de 30 jours avec famille de jetons, rotation à chaque usage et détection de vol qui révoque toute la famille.
- **Sessions serveur révocables** : cookie signé adossé à une session en base, liste des appareils, révocation d'une session, des autres ou de toutes, expiration au bout de 12 h par défaut, révocation automatique au changement de mot de passe et à la déconnexion.
- **SSO OIDC** : connexion via un fournisseur OpenID Connect (découverte, PKCE, nonce, vérification des signatures) pour un profil MAGE déjà existant.
- **OAuth2 et jetons d'API** : serveur d'autorisation avec code + PKCE S256 pour les clients MCP, jetons personnels hachés en base, portées fines de lecture (`read:*`), d'écriture (`write:*`) et de synchronisation (`sync:trigger`). Un jeton créé sans portée est limité à la lecture.
- **Serveur MCP** : point d'accès JSON-RPC `/api/mcp` exposant 82 outils couvrant comptes, partage de comptes et vue foyer, positions, transactions, budget/Tricount, foyer, sauvegardes du budget et de la stratégie, épargne, immobilier, prêts, marché, crypto, connexions, synchronisation et paramètres, filtrés par portées. Tous les outils d'écriture exigent une portée `write:*` explicite.
- **Journal d'audit** : événements de connexion, 2FA, sessions, jetons, OAuth2, OIDC et actions sensibles, chaînés par empreinte pour détecter une altération.
- **Durcissement HTTP** : CSP bloquante par défaut en production, `Cache-Control: no-store` sur l'API et l'authentification, contrôle CSRF `Origin`/`Referer`/`Sec-Fetch-Site`, CORS explicite, limiteurs de débit par route et par IP, en-têtes de sécurité.

### Synthèse

- Patrimoine net et performance sur 1 jour, 7 jours, 1 mois, 1 an, depuis le début de l'année ou depuis le début du suivi.
- Allocation entre liquidités, investissements et crypto.
- Répartition par compte et par enveloppe.
- Positions détaillées et plus-values ; rendement net d'impôt des livrets et comptes d'épargne.
- Flux de trésorerie, graphique des dépenses et principales dépenses.
- Horloge des marchés et avertissement sur les devises non converties.

Voir [Synthèse et tableau de bord](docs/features/dashboard.md).

## Architecture

```text
Navigateur
  React 18 + TypeScript + Vite + Tailwind
        |
        | HTTPS, cookie de session HttpOnly
        v
Serveur Express (port 3001)
  Routes /api/mage  -> patrimoine, banques, marché, immobilier, prêts, 2FA, sessions, audit
  Routes /api/database   -> historique, transactions, budget, épargne, CSV, réglages
  Routes /api/tokens, /api/mcp, /api/oauth2, /api/oidc -> accès MCP, OAuth2 et SSO
        |
        +--> SQLite (mage.db) + migrations versionnées (schema_migrations)
        +--> Sessions, Remember Me rotatif, TOTP et audit chaîné
        +--> Coffre AES-256-GCM (user_secrets, secrets TOTP)
        +--> Fichiers locaux (data/, backups/, archives .magebak chiffrées)
        +--> Services externes optionnels
```

Services externes utilisés selon vos choix :

| Domaine | Service |
| :--- | :--- |
| Banque PSD2 | Enable Banking et la banque choisie |
| Sidecars | bourso-cli, bnp-direct, fortuneo-sidecar (CLI local ou images `mage-sidecar-*`) |
| Marché | Yahoo Finance, OpenFIGI |
| Immobilier | IGN Géoplateforme, DVF/Cerema, INSEE |
| Crypto | CoinGecko, Binance, Blockstream, RPC EVM et Solana |
| API NFT historique | OpenSea |
| IA | Google Gemini |

La technologie, les dossiers et les flux sont décrits dans [Architecture](docs/architecture.md).

## Démarrage rapide

### Prérequis

- Node.js 20 ou version supérieure. Node.js 22 est recommandé et utilisé par l'image Docker et la CI.
- npm.
- Python 3.11 ou version supérieure uniquement pour les sidecars bancaires en mode CLI local.
- Docker pour le déploiement conteneurisé et les sidecars en mode conteneur (profils Compose `sidecar-*`).

### Installation locale

```bash
git clone https://github.com/Romaindujardin/MAGE.git
cd MAGE
npm install
npm start
```

`npm start` lance deux processus :

- le serveur Express sur `http://127.0.0.1:3001` ;
- l'interface Vite sur `https://localhost:5173`.

Ouvrez `https://localhost:5173`. Le certificat local est auto-signé : le navigateur affiche un avertissement au premier lancement. Acceptez le certificat pour continuer.

### Démarrage séparé

```bash
npm run server
npm run dev
```

### Production locale

```bash
npm run build
npm run start:prod
```

En production, Express sert le dossier `dist/` et l'API sur la même origine. Le serveur lit `.env.production` s'il existe.

### Docker

```bash
cp .env.production.example .env.production
cp .env.caddy.example .env.caddy
# Renseignez APP_DOMAIN, BASIC_AUTH_USER, BASIC_AUTH_PASSWORD et AUTH_SETUP_TOKEN.
npm run db:prepare-docker
docker compose --env-file .env.production --env-file .env.caddy --profile tls up -d --build
```

Pour utiliser l'image préconstruite publiée sur GHCR, sans build local :

```bash
docker compose --env-file .env.production --env-file .env.caddy \
  -f docker-compose.prod.yml --profile tls up -d
```

L'image applicative GHCR est épinglée par digest par défaut (surchargez `MAGE_IMAGE` pour un tag publié, par exemple `ghcr.io/romaindujardin/mage:1.0.0`) ; l'image Node et les images de base de l'image Caddy dérivée (`deploy/caddy.Dockerfile`, module `rate_limit`) sont épinglées par digest. Un service one-shot `data-permissions` attribue `data/` et `secrets/` à l'UID/GID 1000 et applique les modes `0700`/`0600` avant le démarrage. Un service `backup` sans réseau crée une sauvegarde SQLite quotidienne dans `data/backups` et applique `BACKUP_RETENTION_DAYS`.

Caddy ne reçoit que `APP_DOMAIN` et `CADDY_CONFIG`, jamais `.env.production` ni les secrets applicatifs. Il applique aussi une limite de débit par IP (600 requêtes/min, 120/min sous `/api/*`). Le service applicatif tourne en lecture seule, sans privilèges, avec des limites CPU/mémoire/PID et un volume de sauvegardes `/app/data/backups`. Pour un accès limité au réseau local sans domaine public, définissez `CADDY_CONFIG=Caddyfile.internal` dans `.env.caddy`, puis installez le certificat racine de la CA interne sur chaque appareil (voir [Déploiement](docs/deployment.md#sans-domaine-public--serveur-privé-avec-caddy-et-ca-interne)). Un chart Helm (`charts/mage`) est fourni pour Kubernetes ; il est publié sur GHCR OCI (`oci://ghcr.io/romaindujardin/charts/mage`) à chaque tag de version `v*`.

Le guide complet se trouve dans [Déploiement](docs/deployment.md).

## Première configuration

1. **Créer un profil.** Au premier lancement, l'application demande un nom, un mot de passe de 8 caractères minimum et un code d'installation : `AUTH_SETUP_TOKEN` (16 caractères minimum) s'il est défini, sinon le code temporaire affiché dans les journaux au démarrage.
2. **Choisir les préférences.** La couleur d'accent, la devise d'affichage et le thème se règlent dans les paramètres du profil.
3. **Configurer les clés API utiles.** Les clés Gemini, Binance, Etherscan, CoinGecko et OpenSea se saisissent dans les paramètres. Elles sont chiffrées côté serveur.
4. **Connecter une banque.** Utilisez Enable Banking ou un sidecar local depuis `Patrimoine > Connexions`.
5. **Importer ou saisir les comptes.** Un compte manuel, un import CSV ou une synchronisation bancaire alimente la synthèse.
6. **Définir la stratégie d'épargne.** Renseignez les revenus, les charges et les poches pour obtenir une projection.

Les variables d'environnement et les réglages sont détaillés dans [Configuration](docs/configuration.md).

## Données, sauvegardes et sécurité

- La base de développement est `mage.db`. La base Docker est `data/mage.db`.
- Les secrets sont chiffrés avec AES-256-GCM dans la table `user_secrets`.
- La clé de chiffrement est `data/.mage-secret` et la clé de session est `data/.mage-session-secret`, toutes deux en mode `0600`.
- Les mots de passe des profils sont hachés avec scrypt et un sel unique.
- Les sessions utilisent un cookie `mage_session` HttpOnly, SameSite=Lax, `Secure` en production, valable 12 h par défaut et révocable côté serveur. Le cookie « Remember Me » dure 30 jours, tourne à chaque usage et révoque toute la famille en cas de rejeu suspect.
- Le second facteur TOTP est disponible par profil, avec codes de secours hachés ; les secrets TOTP sont chiffrés avec AES-256-GCM.
- Le schéma SQLite est versionné par migrations (`server/db/migrations`, table `schema_migrations`, commande `npm run db:migrate`).
- Les calculs Tricount utilisent une arithmétique décimale exacte en centimes entiers (`BigInt`) sans flottants.
- Les sauvegardes SQLite se créent avec `npm run db:backup` dans `BACKUP_DIR` (y compris `/app/data/backups` en Docker) et se purgent selon `BACKUP_RETENTION_DAYS`, 30 jours par défaut. En Docker Compose, le service `backup` planifie cette sauvegarde toutes les 24 h par défaut. Avant une mise à jour, `scripts/compose-update.sh` sauvegarde la base automatiquement en Compose et le hook Helm `pre-upgrade` fait de même en Kubernetes ; `npm run db:check-backup` contrôle la fraîcheur de la dernière sauvegarde.
- Les archives de release `.magebak` sont chiffrées (AES-256-GCM + scrypt), vérifiables et restaurables avec `npm run release:create`, `release:verify` et `release:restore`.
- La suppression d'un profil efface ses données, ses secrets et ses sauvegardes accessibles.

Les détails sont dans [Sécurité](docs/security.md) et [Base de données](docs/database.md).

## Documentation

| Document | Contenu |
| :--- | :--- |
| [Index de la documentation](docs/README.md) | Parcours de lecture selon votre profil. |
| [Installation](docs/installation.md) | Installation locale, Docker, sidecars et première connexion. |
| [Configuration](docs/configuration.md) | Toutes les variables d'environnement et les réglages. |
| [Architecture](docs/architecture.md) | Composants, dossiers, flux de données et choix techniques. |
| [Sécurité](docs/security.md) | Authentification, secrets, sessions, CSP et modèle de menace. |
| [API HTTP](docs/api.md) | Routes, méthodes, formats de requête et codes d'erreur. |
| [Base de données](docs/database.md) | Schéma SQLite, migrations, sauvegardes et restauration. |
| [Exploitation](docs/operations.md) | Sauvegardes, supervision, mises à jour et incidents. |
| [Développement](docs/development.md) | Scripts, tests, conventions et organisation du code. |
| [Dépannage](docs/troubleshooting.md) | Causes et solutions des erreurs courantes. |
| [Fonctionnalités](docs/features/README.md) | Un guide par domaine fonctionnel. |
| [Déploiement](docs/deployment.md) | VPS, Docker, Caddy, Tailscale et Cloudflare. |
| [Confidentialité](docs/privacy.md) | Données traitées et services tiers. |
| [Conditions d'utilisation](docs/terms.md) | Cadre d'usage et absence de conseil financier. |

Cartes techniques :

- [Serveur](server/README.md) : routes, services, connecteurs et modèle de données.
- [Interface](src/README.md) : pages, composants, contextes et utilitaires.
- [Identité visuelle](branding/README.md) : logos originaux du petit mage et icônes de production.

## Tests et qualité

```bash
npm test                       # suite Vitest complète : unitaires, API, CLI, contrat, sidecars et frontend
npm run test:unit              # tests serveur, CLI, contrat HTTP et sidecars
npm run test:frontend          # tests React/Testing Library dans jsdom
npm run test:e2e               # tests Playwright dans Chromium
npm run test:all               # Vitest + Playwright
npm run test:watch             # mode surveillance
npm run test:coverage          # couverture backend et utilitaires
npm run test:coverage:frontend # couverture composants, contextes, pages, services et utilitaires
npm run type-check             # vérification TypeScript de src/
npm run type-check:tests       # vérification TypeScript stricte des tests
npm run lint                   # analyse ESLint
npm run build                  # build de production
```

La suite couvre les fonctions métier, les routes HTTP avec goldens de contrat, les scripts CLI d'exploitation, les sidecars bancaires (CLI locaux, pont HTTP, client distant, configuration Compose), les composants et pages React — y compris les quatre onglets patrimoine Connexions, Crypto, Prêts et Immobilier — et les parcours complets dans un vrai navigateur (authentification, 2FA, patrimoine, budget, épargne, paramètres et sécurité). Les tests e2e démarrent un serveur isolé sur `127.0.0.1:4317` avec une base temporaire ; installez Chromium une fois avec `npx playwright install chromium`. La couverture frontend est mesurée sur l'ensemble des composants, contextes, pages, services et utilitaires avec des seuils bloquants en CI (80 % lignes/instructions, 75 % branches, 70 % fonctions).

Les tests utilisent une base SQLite temporaire et des faux CLI bancaires. Ils ne modifient pas votre base réelle et n'appellent aucun service bancaire réel.

La CI GitHub Actions (`ci.yml`) enchaîne qualité (type-check de `src/` et des tests, lint, tests, couverture frontend avec seuils, build, audit des dépendances de production), tests e2e Playwright, lint/template/package Helm et smoke test de l'image Docker. CodeQL analyse le code JavaScript/TypeScript avec les requêtes de sécurité étendues et Dependabot surveille npm, GitHub Actions, Docker et Docker Compose. La publication (`docker-publish.yml`, workflow réutilisable) n'est lancée qu'après le succès de `ci-ok` : image multi-arch sur GHCR pour `main` et les tags, chart Helm sur GHCR OCI pour les tags `v*`.

## Limites connues

- L'application ne remplace pas votre banque. Les soldes et transactions dépendent de la disponibilité des fournisseurs.
- Enable Banking ne fournit en général que 90 jours d'historique initial et exclut certains produits comme le PEA ou le compte-titres.
- Le CLI BNP ne fournit pas les positions détaillées. Un PEA ou un compte-titres BNP est valorisé par son solde global.
- Une position Fortuneo sans ISIN ni ticker conserve le prix fourni par le sidecar et ne peut pas être rafraîchie automatiquement.
- Les sidecars sont disponibles en CLI local ou en conteneurs dédiés (`deploy/sidecars/`, profils Compose `sidecar-bnp`, `sidecar-fortuneo`, `sidecar-bourso`). Ils ne tournent pas dans l'image Docker applicative.
- Les estimations immobilières sont indicatives. Les départements 57, 67, 68 et 976 ne sont pas couverts par DVF.
- Les cours de marché, les taux de change et les réponses de l'IA peuvent être indisponibles ou inexacts.
- Le SSO OIDC conserve son état de connexion en mémoire : il est prévu pour une instance unique, pas pour un cluster multi-réplicas sans session collante. Il ne crée pas de profil automatiquement : le profil MAGE doit exister. Pour un profil avec 2FA active, le SSO seul est refusé (`mfa_required`) afin de ne pas contourner le second facteur.
- Les jetons OAuth2 MCP sont des jetons d'accès d'une heure sans jeton de rafraîchissement ; les jetons d'API personnels sont révocables à tout moment.
- Les montants historiques restent stockés dans des colonnes SQLite `REAL` et convertis au centime aux frontières. Les calculs Tricount utilisent désormais des centimes entiers exacts ; les autres modules patrimoine n'ont pas encore été convertis en colonnes entières.
- Aucun client desktop natif n'est fourni : l'application s'utilise dans le navigateur, via Docker Compose ou le chart Helm.

## Licence

Le code est distribué sous **Apache License 2.0 + Commons Clause**. Le texte complet figure dans [LICENSE](LICENSE).

Vous pouvez consulter, modifier et partager le code pour un usage personnel, non commercial, éducatif ou de recherche. L'usage interne au sein d'une entreprise pour les besoins personnels de ses salariés est aussi autorisé, tant que l'application n'est pas proposée à des clients externes. Vous ne pouvez pas vendre l'application, l'intégrer dans un produit commercial, ni l'exploiter comme service, y compris sous forme de SaaS, d'hébergement payant ou de prestation, sans autorisation écrite du titulaire des droits.

Cette licence est dite « source-available » : le code est public, mais la Commons Clause ajoute une restriction commerciale. Elle n'est pas approuvée par l'Open Source Initiative.

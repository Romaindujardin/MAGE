# Audit comparatif — MAGE et Picsou

**MAGE face à Picsou · état des lieux au 17 décembre 2026**

| | |
|---|---|
| **Date de l'audit** | 17 décembre 2026 |
| **Objet** | Audit comparatif détaillé : architecture, sécurité, réseau, autorisation multi-membre, données, migrations, sidecars et connecteurs, fonctionnalités, frontend, API, tests, CI/CD, exploitation, documentation et licence |
| **Projet audité** | MAGE — commit `193c67f` (`chore: retirer les dernières mentions de l'ancien nom`), 16/12/2026, 118 commits, 31 modules serveur + `server.js`, 60 fichiers frontend |
| **Projet de référence** | Picsou — dépôt `Cloeille/picsou-finance`, `main` mise à jour de `214e4ce0` à `9c1def5a` (17/12/2026 13:37, `1.3.13-26-g9c1def5a`, 26 commits après le tag `1.3.13`), arbre propre |
| **Nature** | Audit documentaire et statique croisé, comptages vérifiés dans les deux dépôts ; résultats MAGE issus de l'audit complet du 17/12 et de la reproduction contrôlée de `SEC-21` ; aucun test Picsou exécuté (pas de `node_modules` ni de PostgreSQL de test), seul `cargo fmt --all -- --check` vérifié |
| **Modifications de code** | **Aucune.** Seul ce rapport a été créé dans MAGE. Picsou a été avancé en fast-forward pour être à jour, sans modification locale. |

> **Note de lecture.** Les constats MAGE conservent les identifiants de l'audit complet (`SEC-`, `DATA-`, `SID-`, `FE-`, `API-`, `OPS-`) pour permettre le suivi dans `audit/audit-2026-12-17-audit-complet-general.md`. Les constats propres à Picsou sont numérotés `PIC-01` à `PIC-10`. Les notes `/10` sont des appréciations d'audit destinées à comparer les deux projets, pas des mesures absolues. Aucun secret, identifiant bancaire, IBAN ou montant personnel n'est reproduit.

---

## 1. Synthèse exécutive

**Picsou est nettement en avance sur MAGE en sécurité, en ingénierie, en couverture fonctionnelle et en exploitation. MAGE garde néanmoins des avantages réels : une base plus simple et plus légère, un Tricount de couple avec règlement que Picsou n'a pas, un assistant IA intégré avec aperçu du contexte, et une stratégie d'épargne mensuelle de foyer plus unifiée.**

Le projet Picsou a changé de dimension entre l'ancien checkout local (Java, octobre 2026) et la `main` du 17 décembre : **2 015 commits** ont été récupérés, dont le remplacement complet du backend Java par un backend **Rust (Axum, sqlx)**, un mode **SQLite embarqué** en plus de PostgreSQL, une application **desktop Tauri**, un **chart Helm**, un **MCP serveur**, l'**OAuth2**, le **SSO OIDC**, la **2FA TOTP**, 19 sidecars bancaires et 6 connecteurs natifs. Le dépôt de référence est désormais `1.3.13-26-g9c1def5a`, avec un arbre propre après mise à jour.

À l'inverse, MAGE reste un projet **Node/Express + React 18 + SQLite**, lisible et compact, mais il porte encore un défaut **critique** (`SEC-21`) qui permet de lire et modifier n'importe quel profil sans session en changeant la casse du préfixe d'URL (`/API/...`). Tant que ce défaut n'est pas corrigé, l'instance MAGE ne doit pas être exposée sur Internet, même derrière HTTP Basic.

### 1.1 Les huit écarts qui comptent

1. **Sécurité applicative et sessions.** Picsou : bcrypt 12, JWT d'accès 15 min et refresh 7 jours en cookies `HttpOnly; Secure; SameSite=Lax`, 2FA TOTP avec codes de secours, « Remember Me » rotatif avec détection de vol, `token_version`, révocation par session, SSO OIDC, OAuth2 avec PKCE, clés MCP à portées, CSP stricte, `no-store`, CSRF et limiteurs nombreux. MAGE : scrypt et cookie HMAC solides, mais contournement `SEC-21`, résolution de profil fail-open, logout sans révocation, pas de 2FA/SSO/OAuth/MCP, CSP en `Report-Only` par défaut.
2. **Autorisation multi-membre.** Picsou sépare les rôles admin/membre, les profils gérés et activés, le partage `NONE`/`ALL`/`MANUAL` et la lecture/écriture sur les comptes (le co-owner lit, seul le propriétaire modifie). MAGE reste limité à deux profils historiques, avec un co-owner qui peut modifier le compte et réécrire les parts (`SEC-01`), et aucune part de propriété en base.
3. **Données et migrations.** Picsou : double moteur PostgreSQL/SQLite, 167 migrations Flyway-compatibles, types décimaux sans flottants, sauvegarde et vérification avant migration, archive portable chiffrée. MAGE : `PRAGMA user_version = 0`, aucun système de migration ordonné, montants en `number` JavaScript, plusieurs bugs d'intégrité ouverts (`DATA-05`, `DATA-06`, `DATA-16` à `DATA-21`) et migration de marque cassante (`OPS-14` à `OPS-16`).
4. **Tests et CI.** MAGE : 339 tests dans 27 fichiers, pas de CI, serveur non typé. Picsou : 2 779 tests Rust, 320 fichiers de tests frontend (environ 2 504 cas), 92 tests e2e, 108 fichiers de tests Python sidecars, harnais de contrat HTTP avec goldens, CI multi-jobs, CodeQL, Dependabot, publication GHCR et Helm.
5. **Largeur fonctionnelle.** Picsou couvre 19 sidecars, 6 connecteurs natifs, SimpleFIN, Wise, IBKR, Finary, Trade Republic, Bourse Direct, assurance-vie, SCPI, métaux précieux, prêts entre particuliers, objectifs, simulations, dividendes, 4 langues, PWA et application desktop. MAGE couvre moins de banques et de produits, mais avec un parcours plus simple et des fonctions foyer spécifiques.
6. **Frontend.** Picsou : React 19, Vite 8, routes paresseuses, TanStack Query, client API unique avec file de refresh, 4 langues, PWA, tests composants et e2e. MAGE : React 18, Vite 4, import eager de toutes les pages, bundle unique de 1 258,59 kB, pas d'i18n, pas de PWA, état local `localStorage` non isolé pour Tricount/Épargne (`SEC-02`, `UI-09`).
7. **Exploitation.** Picsou : images GHCR multi-arch, Compose PostgreSQL/SQLite/TLS, Helm, desktop Tauri, `deploy.sh` avec sauvegarde, restauration sur clone, migration et vérification. MAGE : Compose + Caddy, mais `.env.production` entier transmis à Caddy, pas de `BACKUP_DIR` Docker par défaut, pas de limites ni de rotation de logs, sauvegardes non planifiées.
8. **Limites de Picsou.** Picsou n'est pas parfait : révocation incomplète des JWT au logout, reset MFA admin non audité, mot de passe PostgreSQL par défaut, limiteurs en mémoire, fenêtre de setup ouverte avant le premier compte, TLS optionnel et HTTP `:8080` publié par défaut, isolation réseau partielle des sidecars, pas de sauvegarde planifiée livrée, installateurs desktop non signés, incohérence de licence desktop (`MIT` contre Apache 2.0 + Commons Clause) et dérives documentaires/i18n.

### 1.2 Ce que MAGE possède et que Picsou n'a pas

- **Tricount de foyer avec règlement.** Dépenses partagées avec payeur, répartition 50/50, prorata des revenus ou 100 % pour une personne, calcul du solde, bouton de règlement qui remet le solde à zéro, dépenses de placement distinguées des dépenses de vie, liaison d'une transaction bancaire vers une dépense. Picsou a un budget par membre (`member_id`), des enveloppes et des virements internes limités au même membre, mais **aucun partage de dépense entre membres avec dette et règlement**.
- **Assistant IA conversationnel intégré.** MAGE envoie au serveur les volets cochés (8 catégories), affiche l'aperçu exact du contexte, propose 6 outils (recherche, cours, ETF, indices, intérêts composés, rééquilibrage) et garde la conversation dans le navigateur. Picsou propose une **catégorisation IA optionnelle** et un serveur **MCP** pour des clients externes (dont OAuth pour `claude.ai`), mais pas de chat intégré avec aperçu du contexte.
- **Stratégie mensuelle unifiée du foyer.** MAGE combine dans un même plan mensuel les revenus par personne, les poches et sous-poches, le mode solo/couple, le reste à vivre, le taux d'épargne, la projection et le suivi des versements. Picsou couvre ces besoins via plusieurs modules (Budget, enveloppes, Objectifs, plans d'investissement récurrents, simulations, livrets) mais sans ce plan mensuel de couple unifié.
- **Simplicité et faible empreinte.** Un seul petit processus Node, SQLite, un client et 3 sidecars CLI externes (non conteneurisés par défaut) contre 185 k lignes Rust, 78 k lignes frontend, 19 sidecars, 3 images de base navigateur (Python/Chromium/Camoufox) et un desktop Tauri.
- **Documentation et interface en français d'abord.** MAGE est rédigé en français, avec conditions d'utilisation, confidentialité et audits successifs ; Picsou est majoritairement documenté en anglais et ses chaînes DE/ES sont partiellement non traduites.

### 1.3 Ce que Picsou possède et que MAGE n'a pas

- 2FA TOTP, codes de secours, sessions « Remember Me » rotatives, révocation de sessions, SSO OIDC, OAuth2, MCP et clés d'accès à portées.
- 19 sidecars bancaires (dont BoursoBank, BNP, Fortuneo, La Banque Postale, Caisse d'Épargne, Banque Populaire, CIC, Bourse Direct, Amundi, CMES, Natixis, CORUM, Sofidy, DEGIRO, Revolut, Trade Republic, AMEX, Bricks, Première Brique) et 6 connecteurs natifs en Rust.
- SimpleFIN, Wise, IBKR, Finary, import Actual Budget/HomeBank/CSV transactions, export XLSX et export RGPD ZIP.
- SCPI, assurance-vie, métaux précieux, prêts entre particuliers, dividendes prévisionnels, pyramide de patrimoine, cibles d'allocation, simulations patrimoniales, analyse des frais/diversification.
- Gestion familiale complète : admin, membres gérés, liens d'activation, partage `NONE`/`ALL`/`MANUAL`, tableau de bord famille, impersonation admin auditée.
- PostgreSQL 16 ou SQLite, 167 migrations, décimaux sans flottants, archive chiffrée, guide de déploiement avec sauvegarde/rollback.
- Application desktop Tauri (macOS Apple Silicon, Windows, Linux), PWA installable, 4 langues, mode démo, mode privacité, télémétrie opt-in avec grattage strict.
- CI complète, CodeQL, Dependabot, images multi-arch, chart Helm, 228 fichiers de documentation (dont 214 Markdown : 95 ADR et 105 notes fonctionnelles).

### 1.4 Verdict comparatif par domaine

| Domaine | MAGE | Picsou | Avantage | Commentaire |
|---|---:|---:|---|---|
| Sécurité et authentification | 3/10 | 8/10 | **Picsou** | `SEC-21` critique côté MAGE ; Picsou a MFA, SSO, OAuth, MCP, sessions rotatives, CSP et limiteurs ; quelques écarts résiduels côté Picsou |
| Autorisation et multi-membre | 3/10 | 8/10 | **Picsou** | Co-owner trop permissif et fail-open côté MAGE ; séparation lecture/écriture et partage validé côté Picsou |
| Réseau et surface HTTP | 5/10 | 9/10 | **Picsou** | En-têtes, CORS, CSRF et corps bornés côté Picsou ; CSP Report-Only, erreurs 5xx bavardes et CORS localhost côté MAGE |
| Architecture et maintenabilité | 5/10 | 9/10 | **Picsou** | Rust modulaire, typé et testé contre monolithe JS ; Picsou paie sa complexité par un volume et une supply chain beaucoup plus grands |
| Données, intégrité et migrations | 4/10 | 9/10 | **Picsou** | Décimaux, migrations vérifiées, archive chiffrée et release sûre contre `user_version = 0`, flottants JS et bugs d'intégrité |
| Sidecars et intégrations | 6/10 | 9/10 | **Picsou** | Couverture et outillage très supérieurs ; MAGE garde des sidecars plus légers, mais moins nombreux et avec plusieurs défauts de données |
| Fonctionnalités produit | 6/10 | 9/10 | **Picsou** | Très large avance ; MAGE garde le Tricount, l'assistant IA intégré et une stratégie mensuelle unifiée |
| Frontend et UX | 5/10 | 8/10 | **Picsou** | Stack moderne, i18n, PWA, tests et client API unifié ; migration Astryx encore en cours et bundle en hausse |
| Tests et CI/CD | 4/10 | 10/10 | **Picsou** | 339 tests sans CI contre des milliers de tests, contrat HTTP, CodeQL et publication automatisée |
| Exploitation et déploiement | 4/10 | 9/10 | **Picsou** | Docker/Helm/desktop/images et release sûre ; quelques défauts de valeurs par défaut et de sauvegarde |
| Documentation et licence | 6/10 | 9/10 | **Picsou** | Volume et qualité documentaires incomparables ; licence desktop incohérente et dérive limitée côté Picsou, dérive plus large côté MAGE |

> Les notes `/10` de ce tableau agrègent la couverture, les contrôles en place, les tests et la dette ouverte. Elles servent à situer les deux projets ; elles ne constituent pas une mesure normalisée.

---

## 2. Méthodologie et état des dépôts

### 2.1 Mise à jour de Picsou

Le dépôt de référence était initialement sur `214e4ce0` (17 octobre 2026, encore l'ancien backend Java). La mise à jour demandée a été effectuée ainsi :

| Étape | Résultat |
|---|---|
| `git fetch --prune origin` | `main` locale en retard de **2 015 commits** sur `origin/main` |
| `git pull --ff-only origin main` | Fast-forward `214e4ce0` → **`9c1def5a`** (17/12/2026 13:37:30 +0100) |
| Version résultante | **`1.3.13-26-g9c1def5a`**, soit 26 commits après le tag `1.3.13` |
| État de l'arbre | Propre (`## main...origin/main`), aucun fichier modifié localement |
| Tags récupérés | `1.0.0` à `1.3.13` (dont `1.3.12` et `1.3.13`) |

Le checkout contient toujours un dossier `backend/` vestigial (uniquement `.DS_Store` non suivi) : le backend vivant est `backend-rs/`. Les chiffres de ce rapport portent sur `backend-rs/` et `frontend/` après mise à jour.

### 2.2 Périmètre et méthodes

- **MAGE** : rapport `audit/audit-2026-12-17-audit-complet-general.md`, complété par les lectures de code et les comptages réalisés pour ce comparatif. Les vérifications MAGE du 17/12 incluent `npm test` (339/339), `npm run type-check`, `npm run lint`, `npm audit --omit=dev`, `npm run build`, inspection de la copie SQLite en lecture seule de la base de développement `mage.db` (racine), et reproduction contrôlée de `SEC-21` sur instance temporaire.
- **Picsou** : lecture statique de `backend-rs/src`, `frontend/src`, `services/`, `docker/`, `charts/`, `desktop/`, `.github/workflows/`, `docs/`, `README.md`, `SECURITY.md`, `CHANGELOG.md`, `LICENSE` et configurations de build ; comptages de fichiers, routes, migrations, tests et dépendances.
- **Limites** : les tests Picsou **n'ont pas été exécutés** (pas de `node_modules` frontend, pas de PostgreSQL 16 de test sur `127.0.0.1:55432`, pas de compilation lourde du crate). `cargo fmt --all -- --check` dans `backend-rs/` est passé sans erreur. Aucune base de données Picsou n'était présente dans le dépôt : la comparaison des données est donc structurelle et documentaire pour Picsou, et empirique pour MAGE.
- **Pas d'audit de sécurité professionnel** : Picsou le déclare lui-même dans son `README.md` ; ce comparatif est un audit documentaire et statique, pas une certification.

### 2.3 Commandes clés exécutées

```bash
# Picsou
git fetch --prune origin && git pull --ff-only origin main
git describe --tags --always            # 1.3.13-26-g9c1def5a
git rev-list --count 1.3.13..HEAD       # 26
cargo fmt --all -- --check              # OK
find backend-rs/src -name '*.rs' | wc -l
grep -rE '#\[(tokio::)?test' backend-rs/src backend-rs/tests | wc -l
find frontend/src -name '*.test.ts*' | wc -l
find services -name 'test_*.py' | wc -l
find backend-rs/migrations -type f | wc -l

# MAGE (rappel de l'audit du 17/12, non relancé ici)
npm test && npm run type-check && npm run lint
npm audit --omit=dev && npm run build
```

---

## 3. Vue d'ensemble comparative

### 3.1 Chiffres clés

| Indicateur | MAGE | Picsou |
|---|---:|---:|
| Dernier commit | `193c67f` (16/12/2026) | `9c1def5a` (17/12/2026) |
| Version | `1.0.0` (package), 1 tag ancien, 118 commits | `1.3.13` + 26 commits, tags `1.0.0` à `1.3.13` |
| Backend | Node.js/Express 5, JavaScript | Rust (Axum 0.8, Tokio, sqlx 0.9) |
| Code serveur | 16 534 lignes JS (31 modules + `server.js`) | 184 891 lignes Rust dans 436 fichiers |
| Frontend | React 18.2, Vite 4, TS 5.4, Tailwind 3 | React 19.3, Vite 8, TS 5.9, Tailwind 4, Bun, Astryx |
| Code frontend | 38 853 lignes TS/TSX dans 60 fichiers | 78 430 lignes TS/TSX hors tests dans 831 fichiers TS/TSX (511 hors tests + 320 tests ; 844 fichiers au total dans `frontend/src`) |
| Pages / routes | 9 pages, 11 routes déclarées | 47 entrées de route, pages par domaine |
| Base de données | SQLite uniquement, 27 tables (base dev `mage.db`), `user_version = 0` | PostgreSQL 16 ou SQLite embarqué, double moteur |
| Migrations | Aucune migration versionnée ; schéma additif | 167 migrations PostgreSQL (jusqu'à V171) + 18 versions SQLite |
| Sidecars | 3 sidecars CLI externes (BNP, Bourso, Fortuneo) | 19 sidecars + 6 connecteurs natifs Rust |
| Tests | 339/339 dans 27 fichiers (≈12 s) | 2 779 tests Rust, 320 fichiers frontend (~2 504 cas), 92 e2e, 108 fichiers tests Python sidecars |
| CI/CD | Aucune CI | 7 workflows GitHub Actions, CodeQL, Dependabot, publication GHCR/Helm |
| Documentation | 12 docs + 8 notes fonctionnelles + 4 audits antérieurs | 228 fichiers (214 Markdown), 95 ADR, 105 notes fonctionnelles |
| Déploiement | Local, Docker Compose, Caddy optionnel | Docker Compose PG/SQLite/TLS, Helm, desktop Tauri, images GHCR multi-arch |
| Langues | Français | FR/EN/DE/ES (DE/ES partiels) |
| Bundle frontend | 1 258,59 kB JS + 75,64 kB CSS, un chunk | Budget CI 640 kB JS / 90 kB CSS gzip ; mesuré 622 kB JS / 81 kB CSS gzip après migration Astryx |
| Licence | Apache 2.0 + Commons Clause | Apache 2.0 + Commons Clause + exception d'hébergement managé |

### 3.2 Points de force et faiblesses comparés

| Axe | MAGE | Picsou |
|---|---|---|
| **Sécurité par défaut** | Faible : `SEC-21` critique, co-owner permissif, fail-open, CSP `Report-Only`, erreurs 5xx détaillées | Forte : défaut fermé, MFA, OAuth/SSO/MCP, CSRF/CORS, en-têtes, limiteurs, audit setup ; quelques angles morts (logout, reset MFA, setup initial) |
| **Modèle de données** | Simple mais fragile : un seul SQLite, flottants JS, pas de migrations, bugs d'intégrité | Rigoureux mais complexe : double moteur, 167 migrations, décimaux, tests de non-flottants, archive chiffrée |
| **Banques et actifs** | 3 banques en sidecar + Enable Banking ; crypto riche (EVM/BTC/SOL/Binance/Hyperliquid/Aptos) | 19 sidecars + 6 natifs + PSD2/SimpleFIN/Wise/IBKR/Finary + brokers, SCPI, assurance-vie, métaux |
| **Budget et foyer** | Tricount de couple avec règlement, stratégie mensuelle unifiée | Budget par membre, enveloppes, règles, abonnements, Sankey, objectifs, simulations ; pas de Tricount |
| **IA** | Conseiller Gemini intégré, contexte choisi et prévisualisé | Catégorisation IA optionnelle + MCP pour IA externes ; pas de chat intégré |
| **Tests/CI** | Suite correcte mais sans CI ni contrat | Très large couverture, CI par path, shards PG/SQLite, e2e, sidecars, Helm, desktop, CodeQL |
| **Exploitation** | Déploiement simple mais défauts de configuration Docker/Caddy | Multi-mode, release outillée, images préconstruites ; sauvegardes planifiées à la charge de l'opérateur |
| **Points de friction** | 60 fichiers frontend, monolites de 2 000 à 4 600 lignes, `localStorage` global, dette de migration | Volume (185 k Rust + 78 k frontend + 19 sidecars), 3 bases navigateur, migration Astryx, 52 dépendances frontend, 437 crates |

---

## 4. Architecture et qualité du code

### 4.1 MAGE — une architecture simple mais monolithique

MAGE s'articule autour de `server.js` (1 440 lignes), de `server/routes/mage.js` (2 603 lignes, 91 déclarations de routes) et de `server/services/mageRepository.js` (1 723 lignes). Le reste est réparti en 28 modules serveur : connecteurs, sidecars, auth, secrets, session, marché, crypto, immobilier, prêts, CSV, propriété. Le frontend est une SPA React 18 avec import eager de toutes les pages dans `src/App.tsx` et des pages très volumineuses (`SavingsStrategy.tsx` 4 647 lignes, `Dashboard.tsx` 3 717, `BudgetTricount.tsx` 3 114).

**Points forts :**

- périmètre lisible et faible nombre de composants ;
- démarrage rapide et déploiement local trivial ;
- logique métier souvent isolée dans des services testables (`ownership.js`, `sidecarProcess.js`, `transactions.js`) ;
- aucune dépendance à un service cloud pour stocker les données ;
- documentation française complète et audits successifs.

**Faiblesses structurelles :**

- serveur entièrement en JavaScript non typé (`npm run type-check` ne couvre que `src/`) ;
- routes, validation, accès base et agrégations mélangés dans de gros fichiers ;
- montants manipulés en `number` JavaScript (pas de type décimal) ;
- `PRAGMA user_version = 0`, schéma créé et étendu de façon additive sans historique de migrations ;
- couplage fort entre le serveur Express, les fichiers `data/*.json` et le `localStorage` du navigateur pour Tricount/Épargne ;
- sidecars CLI externes non conteneurisés par défaut, donc dépendants de l'environnement hôte et absents de l'image Docker par défaut.

### 4.2 Picsou — une architecture de produit, au prix de la complexité

Picsou est un crate Rust unique (`backend-rs/`) avec un backend Axum qui sert l'API, le SPA, `/actuator`, `/oauth2` et `/mcp`. Les domaines sont séparés : `auth/`, `crypto/`, `setup_auth/`, `identity/`, `admin/`, `family/`, `ledger/`, `accounts/`, `budget/`, `wealth/`, `market/`, `sync/`, `connectors/`, `native_sidecars/`, `transfer/`, `ai/`, `mcp/`, `jobs/`. Le registre de routes déclare chaque route avec son type d'accès : par défaut authentifié, avec des règles `permit_all` explicites et une règle admin pour `/api/admin/**`. La couche base abstrait PostgreSQL 16 et SQLite (migrations PostgreSQL et SQLite séparées, mode tricoté par `DbHandle`), ce qui permet le même code sur Docker et desktop.

Le frontend (831 fichiers TS/TSX, dont 320 fichiers de tests ; 844 fichiers au total dans `frontend/src`) utilise des routes paresseuses, TanStack Query pour l'état serveur, Zustand pour l'état client, un client Axios unique avec file d'attente de refresh et redirections globales, et une migration en cours vers le design system Astryx (en plus de shadcn/Radix).

**Points forts :**

- typage fort, erreurs RFC 7807, validation centralisée, beaucoup d'invariants tenus par des tests (interdiction des flottants, inventaire des routes, `GET` sans écriture) ;
- séparation nette des domaines et des responsabilités ;
- couche base et migrations outillées, testées sur les deux moteurs ;
- routes par défaut protégées et inventoriées ;
- documentation d'architecture, ADR et notes fonctionnelles très fournies.

**Coûts et risques de cette architecture :**

- **volume** : 436 fichiers Rust et 184 891 lignes pour le backend, 831 fichiers TS/TSX (511 hors tests) et 78 430 lignes hors tests pour le frontend ;
- **supply chain** : 437 paquets dans `Cargo.lock`, 683 dans celui du desktop, 52 dépendances frontend directes, Astryx épinglé en `0.7.25` (pré-1.0) et coexistence temporaire de deux systèmes UI/CSS ;
- **surface d'attaque** : 19 sidecars, 3 images de base navigateur, MCP, OAuth2, SSO, desktop, Helm ;
- **dette de migration** : de nombreux flux et docs nomment encore les classes Java de l'ancien backend, et le dossier `backend/` vide peut induire en erreur ;
- **exploitation** : un seul processus et une seule base, pas de haute disponibilité, PostgreSQL par défaut en mot de passe `picsou`.

### 4.3 Correspondance des modules

| Responsabilité | MAGE | Picsou |
|---|---|---|
| Bootstrap et HTTP | `server.js` | `backend-rs/src/main.rs`, `http/mod.rs`, `routes.rs` |
| Routeur métier | `server/routes/mage.js` + routes `/api/database/*` dans `server.js` | registre `routes.rs` + modules par domaine |
| Authentification/session | `server/lib/session.js`, `services/authService.js` | `auth/`, `setup_auth/`, `identity/` |
| Secrets et chiffrement | `server/lib/secrets.js`, `userSecretsService.js` | `crypto/encryption.rs`, `crypto/secrets.rs` |
| Persistance | `services/mageRepository.js`, `src/utils/database/database.js` | `db/`, `ledger/`, modules métier |
| Sidecars | `services/*SidecarService.js`, `sidecarProcess.js` | `connectors/`, `native_sidecars/`, `services/base/` |
| Frontend | 60 fichiers, 9 pages, import eager | 831 fichiers TS/TSX (511 hors tests), routes lazy, 47 entrées de route |
| Tests | 27 fichiers Vitest | 18 dossiers/fichiers d'intégration Rust, 320 fichiers frontend, harnais de contrat |

---

## 5. Sécurité, authentification et réseau

### 5.1 Matrice des contrôles

| Contrôle | MAGE | Picsou | Écart |
|---|---|---|---|
| Hachage mot de passe | scrypt + sel unique | bcrypt coût 12 + égalisation de temps (utilisateur inconnu/désactivé) | Picsou |
| Mot de passe minimal | 8 caractères | 8 caractères | Égalité (faiblesse commune) |
| Session | Cookie HMAC `mage_session`, 7 jours, `HttpOnly`, `SameSite=Lax` | JWT accès 15 min + refresh 7 jours en cookies `HttpOnly; Secure; SameSite=Lax`, challenge MFA 5 min | Picsou |
| Révocation | Logout efface le cookie mais ne révoque pas le jeton (`SEC-05`) | `token_version` sur changement mot de passe/SSO, révocation des sessions persistantes ; logout ne bump pas `token_version` (`PIC-01`) | Picsou, avec réserve |
| 2FA | Absente | TOTP + 10 codes de secours + anti-rejeu + appareils de confiance | Picsou |
| « Remember Me » | Non | Jeton opaque 64 octets haché SHA-256, rotation atomique, grâce 30 s, détection de vol, révocation de série | Picsou |
| SSO / OAuth2 / MCP | Absents | SSO OIDC (PKCE, state, nonce), serveur d'autorisation OAuth2 (PKCE S256), clés `psk_` hachées, MCP avec portées | Picsou |
| Rôles et profils | Deux profils historiques, admin implicite | Admin/membre, profils gérés, activation, impersonation auditée | Picsou |
| Isolation des comptes | Faillible par `SEC-21` ; co-owner peut modifier (`SEC-01`) | `Auth` extractor, `require_owner`/`require_readable`, partage validé | Picsou |
| CORS | Origines localhost autorisées, `trust proxy` perfectible | Liste explicite, jokers rejetés, fail-closed, préflight filtré | Picsou |
| CSRF | Contrôle `Origin` sur toute méthode mutante : origine inconnue refusée en 403, absence d'`Origin` tolérée (`server.js:200-211`), en plus de `SameSite=Lax` | Garde `Sec-Fetch-Site`/`Origin`/`Referer` sur mutations avec cookie ; pas de jeton CSRF dédié ; absence d'en-tête tolérée (`http/mod.rs:500-535`, `PIC-03`) | Les deux reposent sur des en-têtes, sans jeton |
| En-têtes | HSTS en production, X-Frame-Options, nosniff, etc. | HSTS si HTTPS et activé, X-Frame-Options `DENY`, nosniff, Referrer-Policy, Permissions-Policy, COOP/CORP | Picsou |
| CSP | `Report-Only` par défaut ; `unsafe-inline` scripts/styles ; `connect-src https:` | CSP appliquée par défaut (`default-src 'self'`, `frame-ancestors 'none'`) ; `style-src 'unsafe-inline'`, `img-src https:` | Picsou |
| Cache API | `no-store` seulement sur `/auth` (`SEC-14`) | `no-store` par défaut sur `/api`, `/oauth2`, `/mcp`, `/actuator` | Picsou |
| Limiteurs | Partiels, verrou sync incomplet (`SEC-10`) | ~50 politiques nommées (login 5/15 min, MFA, sync, export 5/h, etc.) ; en mémoire, désactivation possible du limiteur login (`PIC-03`) | Picsou |
| Corps de requête | Limite JSON générale, 2 Mo pour l'IA | 1 Mio sur endpoints anonymes, 192 Mio pour archive d'import, streaming borné | Picsou |
| Erreurs 5xx | Message interne renvoyé (`SEC-09`) | Erreur générique, problème RFC 7807, panique non exposée | Picsou |
| Journalisation | Pas de journal d'audit structuré | Audit setup/SSO/réauth/récupération admin, neutralisation des caractères de contrôle ; reset MFA admin non audité (`PIC-01`) | Picsou |
| Setup initial | Jeton `AUTH_SETUP_TOKEN` en production ; ouvert en dev (`SEC-07`) | Assistant avec état, audit, limiteur 10/min ; course au premier admin possible avant la fin de l'assistant (`PIC-04`) | Picsou, avec réserve |
| Secrets | Coffre AES-256-GCM par profil, clés `0600`, aucun mot de passe bancaire | AES-256-GCM, clés JWT/chiffrement auto-générées en `0600` dans dossier `0700` ; clé unique sans rotation | Picsou |
| Chiffrement base | Base claire | Base claire (secrets et archives chiffrés) | Égalité de limite |
| Archives/export | Sauvegardes SQLite non chiffrées, export JSON par profil | Archive `.picsou-archive` AES-256-GCM + PBKDF2 600 000 itérations, liste blanche ZIP, limites anti-bombe | Picsou |
| Sidecars | Processus CLI avec env filtré, timeout, limite de sortie, rédaction ; pas de conteneur par défaut | Clé partagée `APP_SIDECAR_API_KEY` en comparaison constante, URL validée, réponse plafonnée 16 Mio, conteneurs non-root `cap_drop ALL`, `no-new-privileges` | Picsou |
| Validation/entrées | Validation partielle (`API-05`, côté crypto/prêts) | Requêtes paramétrées, SQL dynamique limité à des constantes/whitelists, validation de types | Picsou |
| Passkeys / WebAuthn | Absents | Absents | Égalité |
| Télémétrie | Aucune télémétrie intégrée ; IA Gemini opt-in mais contexte par défaut | Opt-in admin, Sentry inerte sans DSN et consentement, scrub strict, tunnel serveur | Picsou |

### 5.2 MAGE — le point critique `SEC-21` et les risques associés

Le contrôle de session ne s'applique qu'aux chemins commençant par `/api/` (`server.js:262-267`), alors qu'Express route sans tenir compte de la casse. Avec `/API/mage/accounts?user_id=<profil>` ou `/Api/...`, le middleware est sauté, puis `resolveRequestUserId()` (`server/lib/session.js:230-241`) accepte le `user_id` fourni par le client en l'absence de session. `resolveUserId()` dans `server.js:349-358` fait de même.

La reproduction contrôlée sur instance temporaire a confirmé :

- `GET /api/mage/accounts?user_id=<profil>` sans cookie → **401** ;
- `GET /API/mage/accounts?user_id=<profil>` sans cookie → **200** ;
- `POST /API/mage/accounts` sans cookie → **201** ;
- `GET /API/mage/overview?user_id=<profil>` et `GET /api/database/tricount/data?user_id=<profil>` par variante de casse → **200** ;
- avec `REQUIRE_AUTH=true`, les identifiants HTTP Basic partagés suffisent pour declencher l'attaque ; sans Basic (VPN, SSO, développement), aucune authentification n'est nécessaire.

Les autres points de sécurité MAGE sont détaillés dans l'audit du 17/12 : `SEC-01` (co-owner), `SEC-02`/`UI-09` (Tricount/Épargne), `SEC-03` (données en clair et purge incomplète), `SEC-05` (logout sans révocation), `SEC-06` (callback OAuth derrière Basic), `SEC-07` (sécurité dépendante de `NODE_ENV`/`HOST`), `SEC-08` (CSP permissive), `SEC-09` (fuite 5xx), `SEC-10` (limiteurs/verrous), `SEC-11` à `SEC-27`, et `OPS-17`/`OPS-18` pour la configuration. `/api/test` est public (`server.js:232-233`, `:450-456`) et ne doit pas rester une exception de session.

**Correction minimale attendue :** activer `case sensitive routing`, normaliser le chemin ou appliquer le middleware de session à tout `/api` insensible à la casse, rendre `resolveRequestUserId()`/`resolveUserId()` fail-closed, retirer `/api/test` des routes publiques, ajouter des tests `/API`, `/Api` et `/api` sur toutes les méthodes.

### 5.3 Picsou — des contrôles solides, avec ses propres angles morts

**Ce qui est vérifié dans le code :**

- chaîne par défaut fermée : route inconnue ou non `permit_all` → 401 ; `/api/admin/**` exige le rôle admin ; le chemin décodé est utilisé pour l'autorisation (`backend-rs/src/auth/layer.rs:307-365`, `http/mod.rs:56-60`) ; pas de contournement par casse ou pourcentage trouvé ;
- en-têtes de sécurité sur les réponses précoces (rejets CORS, corps trop grand, mode desktop) et `Cache-Control: no-store` sur les API (`http/mod.rs:439-489`) ;
- CORS fail-closed avec jokers retirés, préflight filtré, CSRF par `Sec-Fetch-Site`/`Origin` (`http/mod.rs:286-555`) ;
- corps anonymes bornés à 1 Mio, archives limitées séparément, timeouts ;
- bcrypt 12 avec égalisation de temps pour utilisateurs inconnus/désactivés (`auth/password.rs:1-50`) ;
- sessions persistantes robustes : jeton 64 octets, SHA-256 en base, rotation atomique sous verrou, détection de vol, grâce 30 s, temps constant (`auth/persistent.rs:1-239`) ;
- MFA TOTP avec anti-rejeu et codes de récupération bcrypt, challenge séparé de l'access token ;
- révocation par `token_version` au changement de mot de passe, à l'activation et à la suppression d'identités SSO ;
- partage familial validé : IDs de ressources limités au propriétaire, lecture élargie au co-owner, écriture réservée au propriétaire (`family/sharing.rs`, `ledger/access.rs:150-215`) ;
- MCP et OAuth2 : clés `psk_` hachées, limitées à `/mcp/**`, sans rôle admin ni impersonation ; PKCE S256, redirections filtrées, consentement, portées whitelistées, vérification de la ligne d'autorisation à chaque appel (`auth/layer.rs:76-118`, `identity/oauth/`) ;
- SSO OIDC : vérification JWKS RS256, issuer, audience, nonce, état de handshake ;
- chiffrement AES-GCM avec IV aléatoire et clés obligatoires ; archive chiffrée PBKDF2/AES-GCM avec défense contre les bombes ZIP (`db/archive.rs`) ;
- sidecars : URL validée (HTTPS ou loopback/Compose), clé partagée requise au démarrage, comparaison en temps constant, en-tête non journalisé, réponse limitée à 16 Mio (`services/base/picsou_sidecar/app.py`, `connectors/sidecar/`).

**Constats propres à Picsou :**

| ID | Sévérité | Constat | Preuve / recommandation |
|---|---|---|---|
| **PIC-01** | Moyenne | Le logout efface les cookies et révoque la série persistante mais **n'incrémente pas `token_version`** : un access token volé reste valable jusqu'à 15 min, et un refresh token sans `sid` volé reste valable jusqu'à 7 jours et peut régénérer des access tokens. Le reset MFA admin (`force_disable_mfa`) ne bump pas non plus `token_version` et **n'est pas audité** (contrairement à `unlink_identities`). | `setup_auth/auth.rs:515-548`, `admin/members.rs:17-40`. Incrémenter `token_version` au logout et au reset MFA, révoquer les sessions par série, ajouter une ligne d'audit. |
| **PIC-02** | Faible | Politique de mot de passe minimale à 8 caractères, sans complexité ni vérification de fuite ; pas de WebAuthn/passkeys ni de verrouillage de compte après N échecs (seulement limiteur). | `setup_auth/setup.rs:274-278`, `setup_auth/auth.rs:675`. Acceptable pour un usage domestique, à renforcer si exposition réseau. |
| **PIC-03** | Faible | Limiteurs en mémoire par processus et par IP ; `APP_AUTH_LOGIN_RATE_LIMIT_ENABLED` peut désactiver le limiteur de connexion ; CSRF sans jeton dédié (une requête sans `Sec-Fetch-Site` ni `Origin`/`Referer` passe). | `http/rate_limit.rs`, `config.rs:997`, `http/mod.rs:500-535`. Helm impose un seul replica ; prévoir un limiteur partagé en multi-instance et un jeton CSRF si le modèle de menace s'élargit. |
| **PIC-04** | Faible | Avant la fin du setup, `/api/setup/**` est joignable sans compte : si l'instance est exposée pendant l'assistant, un premier arrivant peut créer le premier administrateur (course au premier admin). `/oauth2/register` est bien bloqué par le `SetupFilter` en 503 tant que le setup n'est pas terminé. Atténué par le limiteur 10/min et la mise à jour conditionnelle de l'état de setup. | `http/mod.rs:569-600` (`allowed_during_setup` n'inclut pas `/oauth2/register`), `setup_auth/setup.rs:320-370`. Ne pas exposer l'instance avant la fin de l'assistant ; idéalement exiger un jeton d'installation. |
| **PIC-05** | Faible | Mot de passe PostgreSQL par défaut `picsou` si `POSTGRES_PASSWORD` n'est pas défini ; clé sidecar vide par défaut (les sidecars refusent de démarrer, l'app démarre) ; chiffrement au repos limité aux secrets, base en clair, clé AES unique sans rotation. | `docker/docker-compose.yml`, `crypto/secrets.rs:15,84-90`, `docs/features/encryption-at-rest.md`. Définir un mot de passe PG fort avant le premier démarrage ; documenter la rotation. |
| **PIC-06** | Moyenne (ops) | Aucune sauvegarde planifiée livrée (Compose/Helm laissent l'opérateur responsable) ; le hook Helm ne sauvegarde ni ne répète la migration ; l'import PostgreSQL `--replace` tronque toutes les tables sans copie automatique ; HTTP `:8080` est publié par défaut, TLS est opt-in et HSTS est désactivé par défaut. | `docs/features/release-deployment.md`, `helm-chart.md`, `docker/docker-compose.yml:29`. Ajouter sauvegarde/cron et restauration testée ; documenter le risque de `--replace` ; recommander TLS par défaut. |
| **PIC-07** | Faible (ops) | Isolation réseau partielle des sidecars : seuls Fortuneo et AMEX ont un réseau interne et un egress dédiés ; les autres restent sur le bridge par défaut (sans accès à `db`, qui est sur `db-net`). Pas de rootfs read-only ni tmpfs, pas de limites CPU, `db`/`proxy`/`data-permissions` tournent en root. | `docker/docker-compose.yml`. Étendre le modèle `*-auth-net`/`*-egress` aux sidecars navigateur, ajouter read-only/tmpfs et limites CPU. |
| **PIC-08** | Faible (desktop) | Installateurs desktop initiaux non signés (macOS ad hoc non notarié, Windows SmartScreen) ; runtime navigateur tiers (~150 Mo) téléchargé après installation ; mises à jour signées par la clé updater Tauri. | `docs/features/desktop-app.md`, README. Signer/notariser les installeurs ; conserver la vérification de signature des mises à jour. |
| **PIC-09** | Information | Incohérence de licence : la racine est Apache 2.0 + Commons Clause mais `desktop/src-tauri/Cargo.toml:5` déclare `license = "MIT"`. Dérive documentaire : README annonce l'i18n « English and French » alors que 4 langues existent ; résidus de classes Java dans `docs/ARCHITECTURE.md` et `docs/features/telemetry.md` ; 221 clés DE/ES non traduites ; dossier `backend/` vide ; Astryx 0.7.25 pré-1.0 épinglé. | Corriger la licence desktop, actualiser README/docs, supprimer ou documenter `backend/`, suivre la dette de traduction et la migration Astryx. |
| **PIC-10** | Information (produit) | Pas de Tricount ni de partage de dépenses avec règlement ; pas d'assistant IA conversationnel intégré (catégorisation IA + MCP uniquement) ; PWA sans service worker (installation mais dépendance au serveur) ; e2e limités au mode démo ; pas de test automatisé axe-core/WCAG. | Opportunités produit et qualité ; à arbitrer selon la roadmap. |

### 5.4 Ce que Picsou apporte concrètement à la sécurité

- **Défense en profondeur** : authentification par défaut sur toutes les routes, rôles, portées, CSRF, CORS, en-têtes, cache, limiteurs, audit, chiffrement, validation et journalisation sont tous présents et testés.
- **Sessions et identités modernes** : 2FA, remember-me rotatif, révocation de sessions, SSO OIDC, OAuth2 et MCP. MAGE n'a aucun de ces mécanismes.
- **Culture de test de sécurité** : les tests Rust couvrent les en-têtes, CORS, CSRF, corps bornés, proxy de confiance, MFA anti-rejeu, révocation après changement de mot de passe, rôles admin, clés limitées à `/mcp`, co-owner lecture seule, IDs étrangers rejetés, bombes d'archive.
- **Mais Picsou n'est pas un modèle sans faille** : la révocation incomplète au logout/reset MFA, le setup initial ouvert, le mot de passe PostgreSQL par défaut et la fenêtre TLS optionnelle doivent être corrigés ou documentés avant une exposition Internet.

---

## 6. Données, intégrité, migrations et sauvegardes

### 6.1 Modèle et exploitation

| Critère | MAGE | Picsou |
|---|---|---|
| Moteur | SQLite uniquement (`better-sqlite3`) | PostgreSQL 16 ou SQLite embarqué (`rusqlite`) |
| Tables / schéma | 27 tables constatées (base dev `mage.db`), 2 170 880 octets | Schéma PostgreSQL + schéma SQLite dédié |
| Versionnement | `user_version = 0` | 167 migrations PostgreSQL jusqu'à V171 + 18 versions SQLite |
| Vérification d'intégrité | `integrity_check=ok`, 0 violation FK, 0 orphelin | Migrateur avec checksums, snapshot de schéma, labels d'enums, tests de compatibilité PG/SQLite |
| Montants | `number` JavaScript | `rust_decimal::Decimal`, test `no_floats` qui interdit `f32`/`f64` |
| Suppression de compte | Suppression du profil + purge des sauvegardes accessibles, mais clés `localStorage` incomplètes (`SEC-03`) | Suppression de compte, audit, révocation ; partage et ownership validés |
| Export | Pas d'export RGPD intégré ; copies JSON Tricount/Épargne dans `data/` | Export RGPD ZIP (JSON + CSV par entité) avec ré-authentification et limite 5/h ; export XLSX ; archive chiffrée |
| Sauvegarde | Scripts `backup-database.js`/`restore-database.js` et rétention 30 jours : revue de code uniquement, scripts non réexécutés | `deploy.sh` : dump PostgreSQL, restauration sur clone, migration/vérification, contrôle 401 ; archive chiffrée ; pas de sauvegarde planifiée livrée |
| Restauration | Script de restauration et sauvegarde pré-restauration | Archive `.picsou-archive` importable sur instance vierge (SQLite) ou PostgreSQL `--replace` ; import SQLite avec verrou et backup préalable |
| Rétention/purge | Rétention des `mage-backup-*` ; les anciens `portfolio-backup-*` échappent à la purge (`OPS-16`) | Dumps `deploy.sh` jamais purgés automatiquement ; import PostgreSQL `--replace` destructif |

### 6.2 MAGE — une base saine structurellement, des anomalies de cycle de vie

L'inspection en lecture seule de la base MAGE donne :

- 27 tables, `integrity_check=ok`, 0 violation FK, 0 transaction orpheline ;
- 24 comptes (BNP 6, Bourso 4, Fortuneo 4, Enable Banking 3 archivés, EVM 6, CSV 1) ;
- 2 214 transactions (BNP 519, Bourso 1 353, Enable Banking 326 sur comptes archivés, Fortuneo 16) ;
- 20 positions, dont 3 positions Fortuneo sans ISIN ni ticker ;
- 30 snapshots (14 sidecar du 12/12 : BNP 6, Bourso 4, Fortuneo 4 ; 9 Enable Banking, 6 crypto, 1 CSV) ;
- 51 runs de synchronisation (33 succès, 10 erreurs, 1 partiel, 7 `pending` Enable Banking depuis le 30 octobre) ;
- 4 secrets dans le coffre (3 identifiants bancaires, 1 clé Gemini), aucun mot de passe bancaire ;
- 0 part de propriété ; 1 compte `LOAN` sans ligne `loans` ; 2 comptes d'investissement à `cash_balance = NULL` (1 Bourso `EMPLOYEE_SAVINGS`, 1 Fortuneo `SECURITIES`) ; 2 comptes Enable Banking archivés en devise `XXX` ; 326 transactions de comptes archivés encore renvoyées par `GET /transactions` ;
- Tricount : 128 dépenses, 26 revenus, 8 configurations ; épargne : 2 stratégies générales, 6 mensuelles.

Ces chiffres portent sur la **base de développement `mage.db` à la racine** (copie ouverte en lecture seule). La base Docker `data/mage.db` contient un autre jeu (14 comptes, 1 628 transactions, 17 positions, 32 runs, 3 secrets) ; elle n'est pas celle détaillée ici.

Les défauts d'intégrité ouverts sont documentés dans l'audit MAGE : `DATA-05` (solde absent → 0), `DATA-06` (reliquat de propriété attribué au lecteur), `DATA-16` (cash Fortuneo non recalculé si positions vides), `DATA-17` (comptes Enable Banking absents non archivés), `DATA-18` (transactions archivées exposées), `DATA-19` (QR Bourso : premier bloc de taille égale et coût quadratique), `DATA-21` (`payload.status` partiel et warnings non propagés). Ces défauts sont plus graves que de simples finitions : ils peuvent fausser la valeur du patrimoine ou exposer des données de comptes fermés.

### 6.3 Picsou — une gestion de données de niveau production

Picsou a fait de la donnée un sujet de premier plan :

- **double moteur** PostgreSQL/SQLite avec abstraction `DbHandle` et tests `db_dual_engine.rs` ;
- **167 migrations** PostgreSQL nommées `V1..V171` (checksums CRC32, validation stricte, out-of-order contrôlé, baseline, snapshot `schema.tsv`, labels d'enums) et **18 versions SQLite** (`schema.sql` gelé + `V2..V18`), avec reconstructions de tables et `foreign_key_check` ;
- **release outillée** : `picsou migrate`/`picsou verify`, `docker/deploy.sh` qui verrouille, prend un dump custom-format dans un dossier `0700`, restaure dans une base temporaire, migre et vérifie avec l'image candidate, épingle l'image, recrée l'app et exige un 401 sur `/api/auth/me` ;
- **archive portable** `.picsou-archive` : format `PICSOUA1`, en-tête + sel 32 octets + nonce 12 octets + AES-256-GCM d'un ZIP, dérivation PBKDF2-HMAC-SHA256 600 000 itérations, phrase de passe ≥ 12 caractères, liste blanche d'entrées, refus des symlinks, bornes 1 Gio par entrée, buffers `Zeroizing` ;
- **export RGPD** ZIP JSON + CSV par entité, transactionnel en lecture seule, ré-authentification et limite 5/h.
- **sûreté SQL** : requêtes paramétrées, SQL dynamique limité à des constantes ou identifiants whitelistés, test `no_floats` et test `writer_free` qui vérifie que les GET n'écrivent pas.

**Limites restantes :**

- aucune sauvegarde planifiée ni CronJob livrés ; Compose/Helm laissent la sauvegarde à l'opérateur, et le hook Helm ne sauvegarde ni ne répète la migration (PIC-06) ;
- import PostgreSQL `--replace` destructif sans sauvegarde automatique ;
- base en clair (seuls secrets et archives sont chiffrés), clé AES unique sans rotation ;
- SQLite en mode WAL : le README avertit explicitement de ne pas copier `picsou.db` à chaud, et propose `.backup` ou un arrêt court ;
- `deploy.sh` ne purge jamais les dumps ; le test de 401 ne remplace pas une vérification fonctionnelle complète.

**Verdict données :** Picsou est très nettement au-dessus de MAGE sur la modélisation, la précision, les migrations, les sauvegardes outillées et l'export. MAGE a une base lisible et saine sur le plan SQLite, mais sa gestion de l'évolution du schéma et de l'intégrité patrimoniale n'est pas au niveau.

---

## 7. Banques, sidecars et intégrations

### 7.1 Couverture des connecteurs

| Catégorie | MAGE | Picsou |
|---|---|---|
| Agrégation PSD2 | Enable Banking | Enable Banking |
| Autres agrégateurs / API | — | SimpleFIN, Wise (jars), Finary (XLSX + API), IBKR Flex Web Service, Louve Invest (MCP/OAuth) |
| Sidecars bancaires français | BNP Paribas, BoursoBank, Fortuneo (3) | BoursoBank, BNP/Hello bank!, Fortuneo, La Banque Postale, Caisse d'Épargne, Banque Populaire, CIC, Bourse Direct, Amundi, CMES, Natixis, CORUM, Sofidy, DEGIRO, Revolut, Trade Republic, AMEX, Bricks, Première Brique (19) |
| Connecteurs natifs Rust | — | 6 : BoursoBank, CIC, CMES, DEGIRO, Natixis, Sofidy |
| Courtiers | BNP/Bourso/Fortuneo via sidecars | Trade Republic (WebSocket/CSV), Bourse Direct, DEGIRO, IBKR, Amundi/CMES/Natixis, CORUM Life, Yomoni |
| Crypto | Binance, Hyperliquid, Aptos, EVM (8 chaînes), Bitcoin Blockstream, Solana, portefeuilles manuels | Binance, Meria, OKX, Kraken, portefeuilles BTC/ETH/SOL, EVM |
| Marché et ETF | Yahoo Finance, CoinGecko, OpenFIGI, analyse look-through ETF | Yahoo Finance, CoinGecko, OpenFIGI, justETF/Boursorama/Nasdaq, logos, ETF, FX |
| Immobilier | IGN, DVF/Cerema, INSEE, corrections et niveau de confiance | IGN, DVF/Cerema, INSEE, equity brute/nette, prêts liés, SCPI |
| Autres actifs | Immobilier, prêts, épargne salariale, crypto | SCPI, assurance-vie, métaux précieux, prêts entre particuliers, crowdfunding, cartes |
| Import | CSV positions/transactions | CSV transactions, Actual Budget, HomeBank, Finary, export XLSX, archive chiffrée |
| IA | Conseiller Gemini intégré, 8 volets, 6 outils, aperçu du contexte | Catégorisation IA optionnelle, serveur MCP, OAuth pour clients distants, hook transactionnel |

### 7.2 Sidecars : philosophie opposée

**MAGE** privilégie des **CLI externes légers** installés sur l'hôte (`bourso-cli`, `bnp-direct`, `fortuneo-sidecar`). `sidecarProcess.js` filtre l'environnement, borne le temps (120 s par défaut), limite la sortie et rédige les secrets. 78 tests couvrent les sidecars (BNP 9 + job 2, Bourso 29 + job 3, Fortuneo 10 + job 4, priorité 7, process 2, routes 12). C'est simple et léger, mais :

- pas de conteneur par défaut, donc absent de l'image Docker et dépendant de l'hôte ;
- pas d'authentification réseau entre l'app et un sidecar (processus local uniquement) ;
- parité incomplète : BNP ≈ 95 %, Bourso ≈ 80–82 %, Fortuneo ≈ 95 % selon l'audit du 17/12 ;
- défauts ouverts : parsing Bourso fragile (`SID-21`), classification divergente (`SID-22`), job `success` avec import partiel (`SID-23`), erreurs Bourso peu structurées (`SID-24`), runner Bourso différent (`SID-25`), bannière CLI absente (`SID-26`), cash nul hérité (`SID-27`), warnings ignorés (`SID-28`), QR Bourso (`DATA-19`), cash Fortuneo (`DATA-16`).

**Picsou** a industrialisé les sidecars :

- 19 services `*-auth` activables par profils Compose, avec images de base partagées `sidecar-python`, `sidecar-chromium`, `sidecar-camoufox` ;
- conteneurs non-root, `cap_drop: ALL`, `no-new-privileges`, limites mémoire (256 Mo à 1 Go), healthcheck ;
- clé partagée `APP_SIDECAR_API_KEY` obligatoire au démarrage, comparaison en temps constant, en-tête dédié non journalisé ;
- URL de sidecar validée (HTTPS ou loopback/Compose, sans identifiants/query/fragment), réponse plafonnée à 16 Mio ;
- 6 connecteurs HTTP purs exécutés nativement en Rust (`APP_NATIVE_SIDECARS=true`) ;
- 108 fichiers de tests Python pour les sidecars, base commune `services/base/picsou_sidecar` (auth, contrats, jobs, sessions, navigation).

**Limites Picsou :**

- complexité et poids : images navigateur (Chromium/Camoufox), sidecars Trade Republic, AMEX (Firefox/VNC), BNP, etc. ; téléchargement desktop d'environ 150 Mo ;
- isolation réseau partielle : seuls Fortuneo et AMEX ont un réseau interne et un egress dédiés ; les autres sidecars partagent le bridge par défaut (sans accès à `db`) ;
- clé sidecar unique non générée automatiquement et sans rotation ; rotation manuelle = recréer app et sidecars ;
- quelques connecteurs sont encore marqués proposés ou non vérifiés dans les ADR/notes (BNP, Louve Invest, Yomoni, Bricks) ;
- `PIC-05`/`PIC-07` s'appliquent aussi aux sidecars.

**Verdict :** Picsou gagne très largement sur la couverture, la standardisation, la conteneurisation, l'authentification inter-services et les tests. MAGE garde l'avantage de la simplicité et d'une surface plus faible, mais ses 3 sidecars ont encore des bugs de données et une intégration Docker absente par défaut.

### 7.3 Intégrations externes et IA

- **MAGE** appelle Yahoo Finance, CoinGecko, OpenFIGI, IGN, DVF/Cerema, INSEE, OpenSea, Binance, Blockstream, RPC EVM/Solana et Google Gemini. Le coffre est par profil, la clé Gemini ne quitte pas le serveur, le contexte est prévisualisé. Risques : catégories IA activées par défaut (`SEC-15`, `aiContext.ts:76-85`), conversations en clair dans `localStorage`, placement/stratégie mensuelle oubliés dans le contexte (`FE-03`), paramètres OpenSea non encodés (`SEC-16`), validation des adresses crypto incomplète (`INT-13`), endpoint Cerema de préproduction (`INT-08`), seuils de poussière et retries RPC (`INT-04`, `INT-05`).
- **Picsou** appelle Enable Banking, SimpleFIN, Wise, Finary, IBKR, Louve, Yahoo, CoinGecko, justETF/Boursorama/Nasdaq, IGN/Cerema/INSEE, etc. Il ajoute une couche de sécurité et d'observabilité : clés d'accès et OAuth pour l'IA externe, hook transactionnel sous `/mcp`, télémétrie opt-in avec scrub (IBAN, cartes, e-mails, tokens, montants, IP, URLs), tunnel serveur qui réécrit le DSN et ne suit pas les redirections. La catégorisation IA est optionnelle et ne remplace pas un conseiller conversationnel.

**Verdict :** Picsou est plus large et mieux outillé pour les intégrations ; MAGE a une meilleure proposition d'IA intégrée et de contrôle utilisateur du contexte, mais doit corriger ses valeurs par défaut et la validation/qualité de ses connecteurs.

---

## 8. Comparatif fonctionnel détaillé

Légende : **Oui** = présent et exploitable ; **Partiel** = présent avec limites ; **Non** = absent ; **Spécifique** = différence de conception.

### 8.1 Patrimoine et comptes

| Fonction | MAGE | Picsou | Commentaire |
|---|---|---|---|
| Comptes manuels, types multiples | Oui (9 types : courant, épargne, PEA, titres, crypto, immobilier, prêt, épargne salariale, autre) | Oui (types enrichis : cartes, courtage, SCPI, assurance-vie, crowdfunding, métaux, prêts, etc.) | Picsou plus large |
| Positions, ISIN/ticker, prix, plus-values | Oui | Oui | Picsou : plus-values réalisées, prix par ISIN, alias de prix, historique reconstruit |
| Transactions, dédoublonnage, catégories | Oui | Oui | Picsou : catégorisation par marque, règles, transferts internes, PayPal, paiement différé |
| Snapshots et historique de patrimoine | Oui (30 snapshots, 14 sidecar) | Oui (snapshots, courbes, 24 h, historique par compte) | Picsou plus riche ; MAGE a des snapshots sidecar récents |
| Parts de propriété | Partiel (bug `DATA-06`, `FE-01`, 0 part en base) | Oui (ownership shares, lecture/écriture séparées) | Picsou nettement supérieur |
| Masquage/restauration de comptes | Non / partiel | Oui (comptes masqués, soft-delete/restore) | Picsou |
| Logos comptes et positions | Partiel | Oui (catalogue, logos Yahoo/CoinGecko, proxy/stockage) | Picsou |
| Export XLSX des comptes | Non | Oui | Picsou |
| Import CSV positions/transactions | Oui | Oui (import transactions enrichi) | Les deux |
| Import Actual/HomeBank/Finary | Non | Oui | Picsou |
| Archives/export portable | Sauvegardes SQLite, miroirs JSON | Oui (archive chiffrée, export RGPD) | Picsou |

### 8.2 Budget, épargne et foyer

| Fonction | MAGE | Picsou | Commentaire |
|---|---|---|---|
| Budget mensuel dépenses/revenus | Oui | Oui (par membre, cycle de paie) | Les deux |
| Dépenses partagées de couple | Oui (payeur, 50/50, prorata, 100 %, solde) | **Non** | **Avantage produit majeur MAGE** |
| Règlement du solde | Oui (dépense de règlement dédiée, remise à zéro) | **Non** | **Avantage produit majeur MAGE** |
| Liaison transaction bancaire → budget | Oui (formulaire prérempli) | Oui (catégorisation/affectation) | Les deux |
| Poches/sous-poches budgétaires | Oui | Oui (enveloppes, catégories/sous-catégories) | Les deux |
| Règles de catégorisation | Non (catégorisation manuelle/IA) | Oui (règles par mots-clés, base marchands hors ligne) | Picsou |
| Dépenses récurrentes / abonnements | Partiel | Oui (séries récurrentes, édition, prochaines échéances) | Picsou |
| Flux de trésorerie / Sankey | Graphiques de dépenses | Oui (Sankey, flux, reste à vivre) | Picsou |
| Objectifs d'épargne | Oui (poches/objectifs de la stratégie) | Oui (objectifs datés, comptes liés, suivi mensuel, calendrier/donuts) | Picsou plus structuré |
| Stratégie mensuelle unifiée du foyer | Oui (revenus, poches, solo/couple, reste à vivre, projection, versements) | Partiel (Budget + Objectifs + simulations séparés) | **Avantage MAGE** |
| Projection intérêts composés | Oui | Oui (objectifs, simulations, patrimoine) | Les deux |
| Simulations patrimoniales | Non | Oui (scénarios personnalisés, cibles d'allocation, trajectoire) | Picsou |
| Suivi des versements réels | Oui | Oui (contributions, plans récurrents) | Les deux |
| Analyse de dividendes | Non | Oui (prévision hebdomadaire Yahoo, distributions SCPI) | Picsou |

### 8.3 Analyse, marché, immobilier et actifs

| Fonction | MAGE | Picsou | Commentaire |
|---|---|---|---|
| Tableau de bord patrimoine | Oui | Oui (accueil réorganisé, favoris, dettes, objectifs) | Les deux |
| Allocation et performance | Oui | Oui (cibles, trajectoire, séparation passif/performance) | Picsou plus poussé |
| Pyramide de patrimoine | Non | Oui | Picsou |
| Diversification sectorielle/géographique | ETF look-through | Oui (ETF + domicile vs exposition, trésors) | Picsou |
| Analyse des frais / P&L réalisé | Non | Oui (P&L moyen pondéré, frais) | Picsou |
| Cours et recherche de titres | Oui (Yahoo, CoinGecko, OpenFIGI, indices) | Oui (Yahoo, CoinGecko, marchés, logos) | Les deux |
| Crypto | Très riche (EVM 8 chaînes, BTC, SOL, Binance, Hyperliquid, Aptos) | Riche (Binance, Meria, OKX, Kraken, BTC/ETH/SOL, EVM) | MAGE a Aptos/Hyperliquid ; Picsou avec exchanges Meria/OKX/Kraken |
| Immobilier | Oui (géocodage IGN, DVF/Cerema, corrections, confiance) | Oui (IGN, Cerema, INSEE, equity brute/nette, prêts liés) | Les deux, modèles différents |
| SCPI | Non | Oui (parts, prix de retrait, CORUM/Sofidy/Louve) | Picsou |
| Assurance-vie | Compte manuel possible | Oui (CORUM Life, Yomoni) | Picsou |
| Métaux précieux | Non | Oui (or, pièces) | Picsou |
| Prêts immobiliers / amortissement | Oui (tableau, CRD) | Oui (amortissement à la volée, prêts liés aux biens) | Les deux |
| Prêts entre particuliers | Non | Oui (créance + échéancier) | Picsou |
| Multi-devises / FX | Oui avec avertissements, fallback 1:1 | Oui (Yahoo FX, cache, signalement) | Picsou plus rigoureux (`DATA-10` côté MAGE) |

### 8.4 Sécurité, famille, plateforme et UI

| Fonction | MAGE | Picsou | Commentaire |
|---|---|---|---|
| Profils multiples | 2 profils (Romain/Sophie + personnalisés) | Admin + membres gérés/activés | Picsou |
| Rôles admin/membre | Admin implicite | Oui (rôle, garde admin, admin recovery) | Picsou |
| Partage de ressources | Parts de propriété (partiel) | NONE/ALL/MANUAL, tableau de bord famille, activation | Picsou |
| 2FA / Remember Me / révocation sessions | Non / non / non | Oui / oui / oui (réserve logout) | Picsou |
| SSO OIDC | Non | Oui | Picsou |
| OAuth2 / MCP / clés d'accès | Non | Oui | Picsou |
| Conseiller IA intégré | Oui (Gemini, 8 volets, 6 outils, aperçu) | Non | **Avantage MAGE** |
| Catégorisation IA | Oui (contexte et outils) | Oui (optionnelle, fournisseur configurable) | Les deux |
| Télémétrie | Non | Opt-in, Sentry/GlitchTip, scrub strict | Picsou (meilleure observabilité) |
| i18n | Français uniquement | FR/EN/DE/ES (DE/ES partiels) | Picsou |
| PWA installable | Non | Oui (manifeste + bouton, pas de service worker) | Picsou |
| Application desktop | Non | Oui (Tauri, SQLite local, mises à jour) | Picsou |
| Mode démo / mode privacité | Non | Oui / oui | Picsou |
| Accessibilité | Partielle | Objectifs WCAG AA/AAA, hook reduced-motion, zones 44 px ; pas de test axe | Picsou |
| Mobile/tablette | Responsive | Tests e2e mobile/tablette, pages dédiées | Picsou |

### 8.5 Synthèse fonctionnelle

- **MAGE excelle sur** : le budget partagé de couple et son règlement, la stratégie mensuelle de foyer, l'assistant IA intégré avec contrôle du contexte, et la simplicité du parcours pour un foyer de deux personnes.
- **Picsou excelle sur** : la largeur du patrimoine (SCPI, assurance-vie, métaux, prêts, crowdfunding), les connecteurs bancaires, la famille multi-membres, l'analyse financière, l'internationalisation, le desktop/PWA et l'outillage de production.
- **Recouvrement** : comptes, positions, transactions, snapshots, immobilier, prêts, objectifs, budget mensuel, cours, ETF, crypto, import CSV. Sur ce socle, Picsou est plus profond et plus fiable, mais MAGE n'est pas dépourvu.

---

## 9. Frontend, UX et accessibilité

| Aspect | MAGE | Picsou |
|---|---|---|
| Stack | React 18.2, TS 5.4, Vite 4, Tailwind 3, React Router 6 | React 19.3, TS 5.9, Vite 8, Tailwind 4, React Router 8, TanStack Query 5, Zustand 5, Zod 4, Axios, i18next, Astryx/shadcn |
| Volume | 60 fichiers, 38 853 lignes, 9 pages | 831 fichiers TS/TSX (511 hors tests), 78 430 lignes hors tests, 47 entrées de route |
| Chargement | Import eager, un seul chunk de 1 258,59 kB JS + 75,64 kB CSS | Routes lazy, préchargement, budget CI 640/90 kB gzip ; mesuré 622/81 kB après migration Astryx |
| État serveur | Fetchs dispersés, pas de client unique | TanStack Query + cache, reset au changement d'authentification |
| Client API | Couche fragmentée, 401 non global, pas de timeout uniforme (`UI-02`, `UI-03`) | Axios unique avec file de refresh, un seul rejeu, garde d'impersonation, redirections 403/5xx/setup |
| État local | `localStorage` global pour Tricount/Épargne, données du profil précédent conservées (`SEC-02`, `FE-02`) | Préférences UI seulement, identité en `sessionStorage`, tokens en cookies `HttpOnly`, reset du cache à chaque frontière d'auth |
| i18n | Aucune | 4 locales (fr, en, de, es), chargement paresseux, 221 clés DE/ES encore en anglais |
| PWA | Aucune | Manifeste et installation ; pas de service worker |
| Desktop | Aucun | Tauri 2, SQLite local, mises à jour, sidecars téléchargés à la demande |
| Sécurité frontend | `dangerouslySetInnerHTML` limité, CSP report-only, erreurs 5xx visibles | Pas de HTML utilisateur dangereux, filtrage `javascript:`/`data:`, messages d'erreur expurgés, CSP serveur, photo de profil en clair dans `localStorage` |
| Tests | 27 fichiers, 339 tests, pas d'e2e | 320 fichiers, ~2 504 cas, 15 specs Playwright / 92 tests (mode démo uniquement), Chromium seul, pas d'axe-core |
| Accessibilité | Partielle, pas d'objectif formalisé | Objectifs WCAG 2.1 AA/AAA, tests de garde UI, mobile/tablette ; pas d'audit automatisé axe |
| Performance | Bundle lourd, pages de 2 000 à 4 600 lignes | Découpage par route/langue, budget CI ; migration Astryx a fait passer le premier chargement de 344 à 622 kB JS et 24 à 81 kB CSS gzip |

**Verdict frontend :** Picsou est techniquement et fonctionnellement en avance (architecture, i18n, tests, PWA, desktop, accessibilité), mais la migration Astryx en cours a un coût temporaire de bundle et de double système UI. MAGE est plus simple et suffisant pour un foyer francophone, mais son bundle monolithique, l'absence d'i18n et les défauts d'isolation `localStorage` sont des handicaps importants. Les deux doivent progresser : MAGE sur l'architecture et la sécurité des données locales, Picsou sur le poids du premier chargement, le service worker et les tests e2e avec vrai backend.

---

## 10. API et backend

| Aspect | MAGE | Picsou |
|---|---|---|
| Framework | Express 5, JavaScript | Axum 0.8, Rust, sqlx |
| Déclaration des routes | 91 routes dans `routes/mage.js` + routes `/api/database/*` dans `server.js` | Registre de routes par module, inventaire testé contre la liste d'endpoints Java |
| Contrat HTTP | Documentation `docs/api.md` incomplète/dérivée (`OPS-19`) | Harnais `backend-rs/contract/` avec goldens JSON, tests de routes |
| Erreurs | Handler Express renvoie parfois le message interne (`SEC-09`), validation inégale (`API-05`) | RFC 7807, erreurs génériques 5xx, validation centralisée, 400/401/403/404/409 |
| Auth par défaut | Middleware par préfixe `/api/` sensible à la casse (`SEC-21`) | Toutes routes protégées sauf `permit_all` ; `/api/admin/**` exige admin |
| Santé | `/api/health` + `/api/test` public | `/actuator/health`, liveness/readiness, `/actuator/info` |
| Typage | Serveur non typé | Rust typé, types monétaires décimaux |
| Documentation API | Partielle, en français | Contrat et goldens, notes par fonctionnalité, mais noms Java résiduels |

**Verdict API/backend :** Picsou est beaucoup plus robuste et testé. MAGE reste lisible et rapide à modifier, mais doit traiter `SEC-21`, la validation, les erreurs 5xx, la pagination et les limites de taille par route (`API-02`, `API-03`, `API-05`).

---

## 11. Tests, CI/CD et qualité

### 11.1 Résultats observés

| Élément | MAGE | Picsou |
|---|---|---|
| Tests unitaires/intégration | **339/339** (27 fichiers, 12,01 s) | 2 779 attributs de test Rust (dont 2 119 dans `tests/`), non exécutés ici |
| Tests frontend | Inclus dans les 339 | 320 fichiers, ~2 504 cas (`vitest` + Testing Library) |
| Tests e2e | Aucun | 15 specs Playwright, 92 tests, mode démo uniquement |
| Tests sidecars | 78 tests côté JS | 108 fichiers de tests Python répartis sur 19 sidecars |
| Tests contrat/Helm/Docker | Aucun | Harnais de contrat HTTP + goldens, tests Python Helm/Docker/workflows |
| Type-check | OK sur `src/` uniquement ; serveur non typé | `tsc -b` côté frontend ; Rust typé |
| Lint | 0 erreur, 27 avertissements | ESLint + Prettier + rustfmt/clippy dans la CI (non exécutés ici) |
| Audit dépendances | `npm audit --omit=dev` : **3 vulnérabilités** (react-router high, react-router-dom moderate, semver moderate) | Non exécuté ici ; CodeQL et Dependabot activés ; 437 crates backend + 683 crates desktop + 52 dépendances frontend directes |
| Build | OK, 1 258,59 kB JS + 75,64 kB CSS | Build non exécuté ici ; budget de bundle en CI |
| Format Picsou | — | `cargo fmt --all -- --check` OK |

### 11.2 CI/CD

- **MAGE** : aucune CI, aucun pipeline de release, aucune publication d'image, pas de garde de contrat. Les tests tournent en local ; la suite est stable mais ne couvre pas `SEC-21`, le co-owner, le cash Fortuneo, les cas multi-profils Tricount/Épargne, ni le rendu QR.
- **Picsou** : `.github/workflows/ci.yml` (888 lignes) sélectionne les jobs selon les chemins modifiés, avec shards PostgreSQL et SQLite, shards Vitest, Playwright, matrice sidecars, build des images Compose, Helm lint/template/tests, smoke test de déploiement release, inventaire workflows/sidecars, et `ci-ok` avant publication. S'y ajoutent `codeql.yml` (`security-extended`, PR/push/cron), `docker.yml` (images GHCR multi-arch et chart Helm), `desktop-release.yml` (installeurs et `latest.json`), `pr-rules.yml`, `pr-size.yml`, `stale.yml`, Dependabot et 14 fichiers de tests des workflows. Les jobs desktop sont hors `ci-ok` pour ne pas bloquer les images en cas de panne externe.
- **Limites Picsou** : la CI vérifie que chaque fichier de test a bien été exécuté (`vitest_coverage.py`) mais n'impose pas de seuil de couverture de lignes ; les e2e sont en mode démo ; Chromium seul ; les tests backend n'ont pas tourné dans cet audit.

**Verdict :** écart considérable en faveur de Picsou. La priorité MAGE n'est pas d'atteindre 2 779 tests immédiatement, mais d'installer une CI minimale (lint, type-check, tests, build, `npm audit`, contrat des routes) et des tests de régression pour chaque faille corrigée.

---

## 12. Exploitation, déploiement et réseau

### 12.1 Modes de déploiement

| Mode | MAGE | Picsou |
|---|---|---|
| Local | `npm start` (Express + Vite), `start:prod` | Binaire Rust + SPA, ou desktop Tauri |
| Docker Compose | App Node + Caddy optionnel (`profile tls`) | App + PostgreSQL 16, ou SQLite single-container, Caddy `profile tls`, 19 sidecars par profils |
| Images publiées | Non (build local) | GHCR multi-arch (`latest`, versions, `nightly`, `sha-*`) |
| TLS | Caddy Let's Encrypt, HTTP app sur `127.0.0.1` | Caddy opt-in (ACME ou CA interne), HTTP `:8080` publié par défaut, overlay `no-http` pour le fermer |
| Kubernetes | Non | Chart Helm : Deployment 0/1 replica, PVC, PostgreSQL embarqué ou externe, Ingress/Gateway, NetworkPolicy, hook de migration, Secret généré |
| Desktop | Non | Tauri 2 (macOS Apple Silicon, Windows x64, Linux x86_64), backend embarqué + SQLite |
| Sidecars | CLI hôtes externes, absents de l'image Docker par défaut | Conteneurs profils Compose, images de base mutualisées, 6 natifs en Rust |

### 12.2 Isolation et durcissement Docker

**MAGE :**

- `app` tourne `USER node`, publie `127.0.0.1:3001:3001` (bon point) et a un healthcheck ;
- Caddy n'a pas de healthcheck dans Compose et utilise `caddy:2.10-alpine` non épinglée par digest ;
- **`env_file: .env.production` est transmis en entier à Caddy** (`docker-compose.yml:49-50`), ce qui expose à Caddy tous les secrets applicatifs alors qu'il n'utilise que `APP_DOMAIN` ;
- pas de `BACKUP_DIR` défini pour le conteneur : les sauvegardes partent dans `/app/backups` éphémère ou hors volume monté ;
- pas de `logging`, pas de limites CPU/mémoire, pas de `cap_drop`/`no-new-privileges` explicites, pas de `read_only`/tmpfs ;
- Caddy et l'app partagent le réseau par défaut ; l'app n'a aucune règle egress ;
- montage `./secrets:ro` des clés PEM Enable Banking (bon point) ;
- sauvegardes et rétention documentées mais non planifiées.

**Picsou :**

- `app` : `mem_limit: 512m`, `cap_drop: ALL`, `no-new-privileges`, healthcheck, volume `picsou_data`, uid 1000 ;
- `db` PostgreSQL 16 sur réseau interne `db-net` partagé uniquement avec l'app, healthcheck ;
- `proxy` Caddy épinglé par digest, réseau dédié `tls-proxy` avec IP fixe, healthcheck ; HSTS conditionnel ; HTTP `:8080` ouvert par défaut, fermeture manuelle par overlay ;
- `data-permissions` : service one-shot root qui fait `chown -R 1000:1000 /data` (assumé pour la migration des volumes historiques) ;
- sidecars : non-root, caps drop, no-new-privileges, limites mémoire, healthchecks ; seuls Fortuneo et AMEX ont réseaux interne + egress dédiés ; pas de rootfs read-only ni tmpfs ni limites CPU ;
- Helm : `runAsNonRoot`, UID 1000, `seccompProfile: RuntimeDefault`, `capabilities.drop: ALL`, `automountServiceAccountToken: false`, NetworkPolicy par défaut, PVC RWO 1 Gi, un seul replica imposé, hook pre-upgrade `migrate`+`verify` (sans sauvegarde ni clone), Secret généré avec `lookup` et conservé ;
- `deploy.sh` : verrou, dump PostgreSQL, restauration sur clone, migration/vérification, image épinglée, contrôle 401 ; les dumps ne sont jamais purgés ;
- desktop : garde Host loopback, gate des mutations setup, sauvegarde SQLite avant mise à jour et rollback testé ; installateurs initiaux non signés.

### 12.3 Comparatif exploitation

| Critère | MAGE | Picsou |
|---|---|---|
| Empreinte | Faible (Node + SQLite) | Élevée (Rust + PostgreSQL ou SQLite + sidecars + navigateurs) |
| Isolation conteneurs | Faible : pas de caps/limits, secrets partagés avec Caddy | Bonne sur l'app/DB/proxy ; partielle sur les sidecars et les limites CPU/rootfs |
| Reverse proxy/TLS | Caddy TLS standard, app loopback | Caddy opt-in, ACME ou CA interne, sous-réseau dédié, HTTP à fermer manuellement |
| Sauvegardes | Scripts + rétention, non planifiés ; `BACKUP_DIR` Docker absent | `deploy.sh` et documentation ; pas de planification livrée ; import `--replace` risqué |
| Mises à jour/migrations | Aucune migration ; renommage MAGE cassant (`OPS-14` à `OPS-16`) | Migrateur + release CLI + `deploy.sh` + hook Helm ; `PIC-06` |
| Supervision | `/api/health` ; pas de métriques | `/actuator/health` liveness/readiness, logs structurés, télémétrie opt-in, statut d'instance |
| Multi-arch/Helm/desktop | Non | Oui |
| Défauts par défaut | `.env.production` exposé à Caddy, pas de limites, sauvegardes hors volume | Mot de passe PG `picsou`, HTTP public par défaut, HSTS off, TLS opt-in, installateurs non signés |

**Verdict exploitation :** Picsou est plus mature et plus outillé, mais demande plus d'attention (PostgreSQL, sidecars, réseau, sauvegardes, Kubernetes). MAGE est plus simple à héberger, mais sa configuration Compose actuelle doit être corrigée avant toute exposition : ne pas passer tout `.env.production` à Caddy, définir `BACKUP_DIR` sur le volume, ajouter limites/logging/healthcheck Caddy, épingler l'image Caddy et limiter les capacités.

---

## 13. Documentation, licence et gouvernance

| Aspect | MAGE | Picsou |
|---|---|---|
| Volume | 12 documents racine + 8 notes fonctionnelles + 4 audits antérieurs | 228 fichiers (214 Markdown) : 95 ADR, 105 notes fonctionnelles, conventions, leçons, templates |
| Public | Français, orienté utilisateur et exploitation | Anglais majoritaire, très technique + guide utilisateur, politique de sécurité |
| Politique de sécurité | `docs/security.md` | `SECURITY.md` avec threat model, versions supportées, checklist de déploiement, délais de réponse |
| Changelog / contribution | Absents (`CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md` inexistants) | `CHANGELOG.md` détaillé jusqu'à 1.3.13 + fragments `changelog.d/`, `CONTRIBUTING.md`, `AGENTS.md`, `PRODUCT.md`, `DESIGN.md`, modèles GitHub |
| Dérive | Importante : README annonce 333 tests alors que la suite en compte 339, docs installation/configuration/API/sécurité/déploiement/architecture (`OPS-19`) ; renommage MAGE non répercuté partout | Limitée mais réelle : `docs/ARCHITECTURE.md` et `docs/features/telemetry.md` nomment encore Tomcat/Java, README annonce FR/EN alors que 4 langues, 221 clés DE/ES manquantes, dossier `backend/` vide, version du chart `0.0.0-main` |
| Versionnement | `1.0.0` package, un seul tag ancien `pre-sidecar-integration`, 118 commits | SemVer, tags `1.0.0` à `1.3.13`, 26 commits post-tag, releases GitHub et images GHCR |
| Licence | Apache 2.0 + Commons Clause sans exception d'hébergement | Apache 2.0 + Commons Clause + **Hosting Exception** pour l'hébergement managé non modifié ; incohérence `desktop/src-tauri/Cargo.toml` en `MIT` |
| Tests de garde documentaire | Aucun | Tests de conventions, inventaire workflows/sidecars, parité chart/Compose |

**Verdict :** Picsou est très au-dessus sur la documentation, la gouvernance, le versionnement et la licence (plus permissive pour l'hébergement managé non modifié). MAGE a une documentation française utile mais qui dérive vite ; elle doit être traitée comme du code (tests/CI de cohérence) ou réduite aux documents réellement maintenus.

---

## 14. Ce que MAGE doit reprendre à Picsou

### 14.1 Priorité 0 — avant toute exposition

1. **Corriger `SEC-21` immédiatement** : routage sensible à la casse ou contrôle de session sur tout `/api` normalisé, résolution fail-closed, suppression de l'exception `/api/test`, tests `/API`, `/Api`, `/api` sur toutes les méthodes. C'est le prérequis absolu.
2. **Restreindre les mutations au propriétaire** : appliquer la séparation lecture/écriture de Picsou (`require_readable`/`require_owner`) à `updateAccount`, `replaceOwnerships`, `upsertHolding` et aux suppressions ; corriger `DATA-06` (reliquat au propriétaire).
3. **Révoquer réellement les sessions** : sur logout, changement de mot de passe, suppression de profil, invalider le jeton (version de session ou révocation par identifiant), et refuser par défaut toute résolution de `user_id` sans session.
4. **Corriger les défauts de configuration réseau** : ne plus transmettre tout `.env.production` à Caddy, ne passer que `APP_DOMAIN` ; définir `BACKUP_DIR=/app/data/backups` dans Compose ; ajouter healthcheck Caddy, limites mémoire/CPU, `cap_drop`, `no-new-privileges` et journalisation ; épingler Caddy par digest.
5. **Rendre la CSP bloquante par défaut** (`CSP_MODE=enforce`), supprimer `unsafe-inline` pour les scripts si possible, restreindre `connect-src`, et généraliser `Cache-Control: no-store` sur les réponses authentifiées.

### 14.2 Priorité 1 — sécurité et intégrité

6. **Isoler les données locales** : clés Tricount/Épargne par profil, purge réelle des clés utilisées (`SEC-03`), suppression de la migration localStorage supprimée (`OPS-15`), verrouillage des routes et démontage des pages au changement de profil (`FE-02`).
7. **Fiabiliser les données** : jamais de 0 pour un solde absent (`DATA-05`), recalcul du cash Fortuneo même sans positions (`DATA-16`), archivage des comptes Enable Banking absents (`DATA-17`), filtrage des transactions archivées (`DATA-18`), QR Bourso (`DATA-19`), propagation de `payload.status`/warnings/`truncated` (`DATA-21`, `SID-23`, `SID-28`).
8. **Introduire des limites et de l'audit** : limiteur Basic et login, verrou de synchronisation complet, journal d'audit des actions sensibles (setup, suppression de profil, changement de mot de passe, reset de connexion), erreurs 5xx génériques (`SEC-09`), suppression des fichiers de test avec secrets (`SEC-17`), réponses uniformes sur `/auth/status` (`SEC-18`).
9. **Migrer MAGE sans casser les installations existantes** (`OPS-14` à `OPS-16`) : script de migration base `portfolio.db` → `mage.db`, clés `.portfolio-*` → `.mage-*`, cookie/route/backup, ou fallback documenté ; purger aussi les anciens préfixes `portfolio-backup-*`.
10. **Adopter une politique de sauvegarde** : planification, rétention, test de restauration, sauvegarde des clés `data/.mage-secret` et `data/.mage-session-secret`, inversion de dépendance claire entre sauvegarde et purge de profil.

### 14.3 Priorité 2 — ingénierie et produit

11. **Mettre en place une CI minimale** : lint, type-check, tests Vitest, build, `npm audit --omit=dev`, vérification du bundle, et contrat des routes. Ajouter des tests de non-régression pour `SEC-21`, le co-owner, les imports partiels, le cash Fortuneo et les clés locales.
12. **Typer le backend ou au minimum le contrat API** : JSDoc/TypeScript côté serveur, validation systématique des corps/query (Zod ou schéma maison), erreurs normalisées ; adopter un type décimal ou des entiers en centimes pour les montants.
13. **Migrations de schéma** : `PRAGMA user_version`, migrations ordonnées et testées, sauvegarde automatique avant migration ; s'inspirer de la vérification de schéma et du `migrate`/`verify` de Picsou sans reprendre 167 migrations d'un coup.
14. **Améliorer le frontend** : découpage des routes (`React.lazy`), réduction des pages monolithiques, client API unique avec timeout/file de refresh, 401 global, accessibilité clavier, i18n si le public s'élargit.
15. **Compléter la sécurité** : 2FA TOTP, révocation de sessions, liste des appareils, politique de mot de passe plus forte, en-têtes/CSRF, audit de configuration ; envisager OAuth/SSO seulement si un besoin réel d'accès externe ou multi-appareils existe.
16. **Compléter les sidecars** : un contrat de sortie versionné, validation de plausibilité des montants/parsing, conteneurisation optionnelle, authentification locale, tests de parité et suppression des divergences BNP/Bourso/Fortuneo ; ne pas ajouter 19 sidecars sans besoin.
17. **Compléter la documentation** : `SECURITY.md`, `CHANGELOG.md`, ADR courts pour les décisions structurantes, mise à jour du README (339 tests, pas 333), test de cohérence documentaire simple.

### 14.4 Ce que MAGE ne doit pas copier

- La **taille et la complexité** de Picsou : 185 k lignes Rust, 19 sidecars, 3 bases navigateur, 167 migrations et un desktop Tauri ne sont pas nécessaires pour le foyer de deux personnes visé par MAGE. Chaque ajout augmente la surface d'attaque et le coût de maintenance.
- Le **choix d'un seul processus + une seule base** n'est pas un problème en soi pour un usage domestique, mais Picsou montre qu'il faut des migrations, des décimaux, des sauvegardes et une CI avant d'ajouter des fonctionnalités.
- **Reproduire les défauts Picsou** : logout non révocable, reset MFA non audité, mot de passe PostgreSQL par défaut, setup ouvert avant initialisation, HTTP public par défaut, TLS optionnel, isolation partielle des sidecars, installateurs desktop non signés.
- **La migration UI Big Bang** : l'ajout d'Astryx a fait passer le premier chargement de 344 à 622 kB JS et 24 à 81 kB CSS gzip. MAGE n'a pas besoin de changer de design system pour corriger ses problèmes fondamentaux.

---

## 15. Ce que Picsou devrait reprendre à MAGE

1. **Tricount / dépenses partagées de foyer** : payeur, répartition 50/50/prorata/100 %, solde et règlement. Picsou gère le partage de **comptes** entre membres, mais pas les dépenses partagées entre membres. C'est un manque produit notable pour un outil familial.
2. **Assistant IA intégré avec aperçu du contexte** : Picsou a la catégorisation IA et le MCP, mais pas de chat « conseiller » avec sélection des volets et prévisualisation exacte des données envoyées. Le modèle de consentement et de transparence de MAGE est pédagogique et rassurant.
3. **Stratégie mensuelle unifiée** : un plan mensuel unique combinant revenus, poches, mode couple, reste à vivre, taux d'épargne et versements réels serait un bon complément aux Objectifs, simulations et enveloppes de Picsou.
4. **Simplicité de déploiement** : un mode « un seul fichier SQLite, un seul processus, pas de sidecar » est déjà proposé par Picsou (`compose.sqlite.yml`), mais son image par défaut reste PostgreSQL + HTTP public. MAGE rappelle l'intérêt d'un mode par défaut vraiment local et minimal.
5. **Corrections Picsou** : révoquer les jetons au logout et au reset MFA, auditer le reset MFA, exiger un mot de passe PostgreSQL non trivial, limiter l'accès au setup initial, activer TLS/fermer HTTP par défaut dans le guide, ajouter des sauvegardes planifiées, corriger la licence MIT du desktop et les dérives documentaires/i18n.

---

## 16. Checklist « MAGE est-il au niveau de Picsou ? »

| Question | Réponse | Commentaire |
|---|---|---|
| MAGE peut-il être exposé sur Internet ? | **Non** | `SEC-21` permet de lire/modifier n'importe quel profil sans session ; corriger d'abord, puis `SEC-01`, `SEC-05`, `SEC-06`, `SEC-08` à `SEC-10`, `OPS-18`. |
| La sécurité d'authentification est-elle au niveau ? | **Non** | Picsou a 2FA, SSO, OAuth, MCP, sessions rotatives, révocation et CSP bloquante ; MAGE n'a que mot de passe + cookie HMAC et un contournement critique. |
| Les données sont-elles aussi fiables ? | **Non** | Picsou a décimaux, migrations, archive chiffrée et release vérifiée ; MAGE a `user_version=0`, flottants JS et bugs d'intégrité ouverts. |
| Les sauvegardes sont-elles au niveau ? | **Non, partiellement** | Scripts MAGE corrects en lecture, mais non planifiés, `BACKUP_DIR` Docker absent, anciens préfixes non purgés, restauration non testée ; Picsou outille mieux le déploiement mais n'a pas non plus de sauvegarde planifiée livrée. |
| Les sidecars sont-ils au niveau ? | **Non** | 3 sidecars contre 19 + 6 natifs, parité incomplète et plusieurs bugs de données ; MAGE garde l'avantage de la légèreté. |
| Les fonctionnalités sont-elles au niveau ? | **Partiellement** | Large retard sur le patrimoine, les banques, l'analyse et la famille ; MAGE garde Tricount, l'IA intégrée et la stratégie mensuelle unifiée. |
| Le frontend est-il au niveau ? | **Non** | Bundle unique 1,26 Mo, pas d'i18n/PWA/desktop, `localStorage` non isolé ; Picsou a toutefois une migration UI en cours et des e2e limités au mode démo. |
| Les tests et la CI sont-ils au niveau ? | **Non** | 339 tests sans CI contre des milliers de tests, contrat HTTP, CodeQL et pipelines de release. |
| L'exploitation est-elle au niveau ? | **Non** | Pas de Helm/desktop/images publiées, pas de limites/logging, secrets transmis à Caddy ; Picsou a ses propres défauts par défaut mais une boîte à outils bien plus complète. |
| La documentation est-elle au niveau ? | **Non** | MAGE a une bonne base française mais dérive (333 vs 339 tests, `OPS-19`) ; Picsou a 228 fichiers et des ADR, avec une dérive plus limitée. |
| MAGE a-t-il des avantages décisifs à conserver ? | **Oui** | Tricount de couple, assistant IA intégré avec aperçu, stratégie mensuelle unifiée, simplicité et faible empreinte. |

---

## 17. Plan d'action comparatif

### Phase 0 — Bloquer les risques critiques (MAGE, avant toute exposition)

1. Corriger `SEC-21` et ajouter les tests `/API`, `/Api`, `/api`.
2. Restreindre les mutations de compte au propriétaire (`SEC-01`) et corriger le reliquat de propriété (`DATA-06`).
3. Invalider réellement les sessions au logout/changement de mot de passe et refuser `user_id` sans session.
4. Corriger Compose/Caddy : ne passer que `APP_DOMAIN` à Caddy, `BACKUP_DIR` sur volume, healthcheck Caddy, limites, `cap_drop`, `no-new-privileges`, image épinglée par digest.

### Phase 1 — Fiabiliser les données et l'isolation

5. Corriger `DATA-05`, `DATA-16`, `DATA-17`, `DATA-18`, `DATA-19`, `DATA-21`, `SID-23`, `SID-28`.
6. Isoler Tricount/Épargne par profil (`SEC-02`/`UI-09`) et purger les clés réellement utilisées (`SEC-03`).
7. Fournir la migration MAGE (base, clés, route, cookie, sauvegardes) et purger les anciens préfixes (`OPS-14` à `OPS-16`).
8. Passer CSP en `enforce`, généraliser `no-store`, erreurs 5xx génériques, limiteurs Basic/sync, retirer `/api/test` public.

### Phase 2 — Combler la dette d'ingénierie

9. CI minimale : lint, type-check, tests, build, `npm audit`, budget de bundle, contrat des routes.
10. Migrations de schéma avec `PRAGMA user_version` et sauvegarde automatique ; montants en entiers de centimes ou décimaux.
11. Découpage frontend, client API unique avec refresh/401, réduction des pages monolithiques, i18n éventuelle.
12. 2FA, révocation de sessions, audit des actions sensibles ; OAuth/SSO/MCP seulement si le produit l'exige.

### Phase 3 — Côté Picsou

13. Corriger `PIC-01` (révocation logout/reset MFA + audit), `PIC-04` (setup initial), `PIC-05`/`PIC-06`/`PIC-07` (valeurs par défaut, sauvegardes, isolation sidecars), `PIC-09` (licence desktop, docs/i18n).
14. Ajouter éventuellement Tricount/partage de dépenses, assistant IA avec aperçu du contexte et stratégie mensuelle unifiée, en capitalisant sur l'architecture existante.
15. Poursuivre la réduction du bundle Astryx et ajouter des e2e avec backend réel/axe-core.

---

## 18. Annexes

### 18.1 Fichiers et zones inspectés

**MAGE** :

- `server.js`, `server/routes/mage.js`, `server/services/*` (dont `mageRepository.js`, `syncService.js`, `sidecarProcess.js`, `bnpSidecarService.js`, `boursoSidecarService.js`, `fortuneoSidecarService.js`, `userDataService.js`), `server/connectors/enableBanking.js`, `server/lib/*`, `server/db/mageSchema.js` ;
- `src/App.tsx`, `src/pages/*`, `src/utils/tricountStorage.ts`, `savingsStorage.ts`, `storage.ts`, `aiContext.ts`, `src/components/patrimoine/AccountsTab.tsx`, `src/pages/Dashboard.tsx` ;
- `package.json`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `.env.production.example`, `index.html`, `scripts/backup-*.js`, `restore-database.js`, `docs/**`, `audit/audit-2026-12-17-audit-complet-general.md`.

**Picsou** :

- `README.md`, `SECURITY.md`, `CHANGELOG.md`, `LICENSE`, `CONTRIBUTING.md`, `AGENTS.md`, `PRODUCT.md`, `DESIGN.md`, `Makefile` ;
- `backend-rs/Cargo.toml`, `backend-rs/README.md`, `backend-rs/src/**` (436 fichiers Rust), `backend-rs/migrations/**` (167 fichiers), `backend-rs/src/db/sqlite/migrations/**`, `backend-rs/tests/**`, `backend-rs/contract/**` ;
- `frontend/package.json`, `frontend/src/**` (844 fichiers, dont 831 TS/TSX), `frontend/e2e/**`, `frontend/scripts/bundle-budget.mjs`, `frontend/vite.config.ts`, `frontend/vitest.config.ts`, `frontend/playwright.config.ts` ;
- `services/base/**`, `services/*-auth/**` (19 sidecars), `docker/**`, `charts/picsou/**`, `desktop/**`, `.github/workflows/**`, `.github/scripts/**`, `.github/tests/**` ;
- `docs/**` (228 fichiers : ADR, notes fonctionnelles, conventions), `docs/ARCHITECTURE.md`, `docs/INDEX.md`, `docs/features/budget.md`, `docs/features/security-cors-cookies.md`, `docs/features/docker-desktop-archive.md`, `docs/features/mfa-and-remember-me.md`, `docs/features/telemetry.md`.

### 18.2 Limites de l'étude

- Aucun test Picsou exécuté : le crate Rust n'a pas été compilé, le frontend n'avait pas de `node_modules`, et la suite Rust d'intégration exige PostgreSQL 16 sur `127.0.0.1:55432`. Les chiffres de tests Picsou sont des comptages statiques.
- Aucune base Picsou réelle n'était disponible : les volumes de données et anomalies concrètes ne portent que sur MAGE.
- Les constats Picsou `PIC-01` à `PIC-10` sont issus de la lecture de code et de configurations à la date du 17/12/2026 ; certains choix (absence de Tricount, pas de chat IA intégré, PWA sans service worker) sont des choix produit, pas des vulnérabilités.
- La mise à jour Picsou a été faite en fast-forward uniquement, sans toucher au code ni aux données ; le dépôt Picsou est resté propre.

### 18.3 Glossaire comparatif

| Terme | Définition |
|---|---|
| **Sidecar** | Service ou CLI séparé qui se connecte au site de la banque et exporte des données vers l'application |
| **MFA / TOTP** | Authentification à deux facteurs par mot de passe à usage unique basé sur le temps |
| **Remember Me** | Cookie persistant de longue durée permettant de restaurer une session ; chez Picsou, jeton rotatif avec détection de vol |
| **OAuth2 / OIDC / MCP** | Protocoles d'autorisation, d'identité fédérée et d'accès outillé à l'IA ; absents de MAGE, présents chez Picsou |
| **CSP** | Content Security Policy : liste blanche des sources autorisées par le navigateur ; MAGE la sert en `Report-Only` par défaut, Picsou l'applique |
| **Flyway** | Outil de migration de schéma SQL versionné ; Picsou utilise un migrateur compatible et 167 migrations |
| **RBAC / partage** | Contrôle par rôles et partage de ressources entre membres ; Picsou sépare lecture et écriture, MAGE reste à deux profils |
| **Fail-open / Fail-closed** | En cas d'absence d'authentification, accepter une valeur cliente (fail-open, MAGE `SEC-21`) ou refuser la requête (fail-closed, Picsou) |
| **Trésorerie / Tricount** | Suivi des dépenses partagées et du règlement entre deux personnes ; fonction propre à MAGE |

---

## 19. Conclusion

**Picsou est un projet beaucoup plus mature et plus complet que MAGE.** Sur la sécurité, l'autorisation, les données, les migrations, les tests, la CI, les connecteurs, le frontend, le déploiement et la documentation, Picsou a pris une avance difficile à rattraper à court terme. Sa mise à jour du 17 décembre montre un produit de niveau « production auto-hébergée » : backend Rust typé, double base PostgreSQL/SQLite, 2FA/SSO/OAuth/MCP, 19 sidecars, Helm, desktop, 2 779 tests Rust et des milliers de tests frontend, 228 fichiers de documentation.

**MAGE n'est pas à jeter : c'est un bon outil de foyer, plus simple et plus léger, avec des fonctions que Picsou n'a pas.** Le Tricount de couple avec règlement, l'assistant IA intégré avec aperçu du contexte et la stratégie mensuelle unifiée sont de vrais atouts produit. Mais l'écart de sécurité est trop grand pour être ignoré : `SEC-21` est critique, `SEC-01` et les bugs d'intégrité `DATA-*` sont sérieux, la migration MAGE casse les installations existantes et l'absence de CI/migrations laisse la dette s'accumuler.

**Trajectoire recommandée :** corriger d'abord les quatre chantiers bloquants de la phase 0 (SEC-21, co-owner, sessions, Compose/Caddy), puis la CSP et les erreurs 5xx, puis fiabiliser les données et l'isolation locale, puis introduire progressivement les pratiques qui font la force de Picsou (CI, migrations, décimaux, tests de contrat, audit, documentation vérifiée) sans copier sa complexité. MAGE n'a pas besoin de 19 sidecars ni de 185 000 lignes de Rust pour être sûr et fiable ; il a besoin de fermer ses portes, de garantir ses chiffres et de prouver chaque correction par des tests.

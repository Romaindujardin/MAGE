# Audit complet — sécurité, réseau, données, API, frontend et exploitation

**MAGE · état des lieux au 17 décembre 2026**

| | |
|---|---|
| **Date de l'audit** | 17 décembre 2026 |
| **Objet** | Audit complet : authentification, sécurité réseau, isolation des profils, intégrité et cycle de vie des données, sidecars bancaires, intégrations externes, frontend, API, tests, exploitation, migration de marque et documentation |
| **Périmètre** | `server.js`, 31 modules serveur, 60 fichiers frontend TS/TSX, 27 fichiers de tests, scripts de sauvegarde/restauration, Docker/Caddy, documentation et base SQLite |
| **Version auditée** | Commit `193c67f` (`chore: retirer les dernières mentions de l'ancien nom`), 10 commits après l'audit du 11 décembre |
| **Nature** | Audit documentaire, vérification empirique sur une copie ouverte en lecture seule de la base et reproduction contrôlée sur une instance temporaire isolée |
| **Modifications de code** | **Aucune.** Seul ce rapport a été créé. |

> **Note de lecture.** Les identifiants d'audit précédents (`SEC-`, `DATA-`, `INT-`, `UI-`, `API-`, `OPS-`, `SID-`) sont conservés pour permettre le suivi. Les nouveaux constats utilisent les identifiants suivants : `SEC-21` et suivants, `DATA-16` et suivants, `INT-13`, `FE-01` et suivants, `API-05`, `OPS-14` et suivants. Chaque ancien constat est reclassé en **Corrigé**, **Partiel** ou **Ouvert** au chapitre 11. Aucun libellé de compte, solde, IBAN, position, identifiant ou secret n'est reproduit dans ce rapport.

---

## 1. Synthèse exécutive

**Un défaut critique d'authentification a été découvert et reproduit : il est possible de lire et modifier les données de n'importe quel profil sans session, en changeant seulement la casse du préfixe d'URL (`/API/...` ou `/Api/...`). Ce défaut doit être corrigé avant toute exposition de l'instance, y compris derrière HTTP Basic.**

Le projet a par ailleurs progressé depuis l'audit du 11 décembre. Les snapshots sidecar sont désormais réellement présents en base, le QR code BoursoBank est affiché dans l'interface, l'extraction de ticker Fortuneo a été améliorée et la synthèse applique partiellement les parts de propriété. Le renommage MAGE est terminé dans le code, mais sans chemin de migration pour les installations existantes.

Dix commits ont suivi l'audit du 11 décembre :

| Commit | Date | Effet |
|---|---|---|
| `7bdd51f` | 12/12 18:22 | Correction du taux d'investissement et de la répartition dans la synthèse |
| `b58a0ce` | 12/12 18:22 | Affichage du QR code BoursoBank et groupement des poches |
| `88ef4a4` | 12/12 18:29 | Calcul des répartitions sur les actifs bruts |
| `9782f9f` | 16/12 15:35 | Renommage de l'application en MAGE |
| `3a47f4d` | 16/12 15:36 | Ajout du logo MAGE au README |
| `cf7a091` | 16/12 15:40 | Renommage de l'entrée « Conseiller IA » en « Mage » |
| `cbcd562` | 16/12 15:44 | Contour du chapeau dans la barre latérale |
| `08270b0` | 16/12 15:53 | Migration technique `portfolio` → `mage` (base, clés, routes, cookie, sauvegardes) |
| `9cca42e` | 16/12 15:55 | URL du dépôt GitHub mise à jour |
| `193c67f` | 16/12 15:58 | Suppression des dernières mentions de l'ancien nom, dont la migration `localStorage` |

**Les acquis vérifiés :**

- **Snapshots sidecar observés** : 14 snapshots datés du 12/12 (6 BNP, 4 Bourso, 4 Fortuneo), contre 0 dans l'audit précédent. `DATA-04` est corrigé et confirmé en base.
- **Cash BoursoBank fiabilisé** : le PEA Bourso est cohérent et son cash est renseigné. Deux comptes d'investissement restent cependant à `cash_balance = NULL` : 1 Bourso `EMPLOYEE_SAVINGS` et 1 Fortuneo `SECURITIES` (`SID-27`).
- **QR code BoursoBank** : détection Unicode côté serveur et rendu SVG React côté interface, sans `innerHTML`. Le fonctionnement reste entaché d'un défaut de sélection du dernier QR (`DATA-19`).
- **Répartition de propriété côté frontend** : `ownerShareRatio()` est utilisé dans une partie de la synthèse (liquidités, investissements, crypto, classes d'actifs). L'application reste partielle (`FE-01`).
- **Renommage MAGE** : plus aucune référence `portfolio` dans le code serveur, le frontend ou les scripts. En contrepartie, aucune migration automatique n'est fournie (`OPS-14`, `OPS-15`, `OPS-16`).
- **Suite de tests stable** : **339/339**, 27 fichiers, 12,01 s, exécution séquentielle.

**Les risques principaux qui restent ouverts :**

1. **SEC-21 (critique) — contournement complet de l'authentification de session par la casse de l'URL.** Le contrôle de session ne s'applique qu'aux chemins commençant par `/api/` (`server.js:264`), alors qu'Express route sans tenir compte de la casse. `/API/mage/accounts?user_id=<profil>` ou `/Api/...` saute le contrôle de session, puis `resolveRequestUserId()` accepte le `user_id` fourni par le client en l'absence de session (`session.js:230-239`). Reproduit sur instance temporaire : `GET /API/mage/accounts?user_id=<profil>` → **200**, `POST /API/mage/accounts` → **201**, sans cookie de session. Avec `REQUIRE_AUTH=true`, les identifiants Basic partagés suffisent ; sans Basic (VPN, SSO, développement), aucune authentification n'est nécessaire.
2. **SEC-01 (élevée) — un co-owner peut modifier le compte, ses positions et réécrire les parts.** `getAccount()` autorise un simple détenteur de part (`mageRepository.js:231-240`) et sert de garde à `updateAccount()`, `replaceOwnerships()`, `upsertHolding()` et aux suppressions. La table `account_ownerships` est vide aujourd'hui : le risque est latent, pas actif.
3. **SEC-02 / UI-09 (élevée) — Tricount et épargne toujours non multi-profil.** Les clés `localStorage` sont globales, les écritures retombent sur `"Romain"` (`tricountStorage.ts:98-542`, `savingsStorage.ts:549-711`) et la synchronisation d'épargne part au chargement du module sans profil. Pour le second profil, les écritures Tricount sont rejetées en `403 USER_MISMATCH` et les échecs sont ignorés ; la stratégie d'épargne n'est pas récupérée correctement.
4. **DATA-05 / DATA-16 (élevée) — soldes et liquidités peuvent être faussés.** Un solde absent est encore converti en `0` chez Enable Banking, BNP et Fortuneo ; le cash Fortuneo n'est pas recalculé quand la liste de positions devient vide, ce qui peut valoriser un compte à 0 € après vente totale.
5. **DATA-06 (moyenne) — le reliquat de propriété revient au lecteur.** Dans `getOverview()`, le complément non attribué est ajouté à `perOwner[userId]` au lieu du propriétaire du compte (`mageRepository.js:1676-1677`).
6. **SEC-03 / OPS-15 (élevée) — données financières en clair et purge incomplète.** La suppression de profil supprime des clés qui n'existent pas et laisse les clés réellement utilisées (`storage.ts:156-165`). La migration `localStorage` `portfolio_*` → `mage_*` a été supprimée au commit `193c67f`, laissant d'anciennes copies en clair.
7. **SEC-05, SEC-06, SEC-09, SEC-10 — session non révocable, callback OAuth derrière Basic, erreurs 5xx bavardes, limiteurs et verrous incomplets.**
8. **OPS-14 à OPS-18 — migration de marque cassante.** Une installation existante qui met à jour sans `DATABASE_PATH` recrée une base vide `mage.db`, ne retrouve plus ses clés `.portfolio-secret`/`.portfolio-session-secret`, ses anciennes routes, son ancien cookie, ni ses sauvegardes `portfolio-backup-*` (qui échappent aussi à la rétention et à la purge de profil).
9. **Frontend — couche API fragmentée, 401 non global, données du profil précédent conservées pendant une bascule, bundle de 1,26 Mo en un seul chunk.**

### Chiffres clés

| Indicateur | Valeur |
|---|---:|
| Fichiers serveur | 31 modules + `server.js` |
| Fichiers frontend TS/TSX | 60 |
| Fichiers de tests | 27 (31 fichiers avec helpers) |
| Lignes de code analysées | ≈ 55 400 (16 534 serveur, 38 853 frontend) |
| Tests | **339/339**, 27 fichiers, 12,01 s |
| `npm run type-check` | OK (mais `src/` seulement) |
| `npm run lint` | 0 erreur, **27 avertissements** |
| `npm audit --omit=dev` | **3 vulnérabilités** (1 high, 2 moderate) |
| Bundle de production | **1 258,59 kB** JS + 75,64 kB CSS, un seul chunk |
| Base SQLite | 27 tables, 2 170 880 octets, `integrity_check=ok`, 0 violation FK, `user_version=0` |
| Comptes | 24 (6 BNP, 4 Bourso, 4 Fortuneo, 3 Enable Banking archivés, 6 EVM, 1 CSV) |
| Transactions | 2 214 (BNP 519, Bourso 1 353, Enable Banking 326 sur comptes archivés, Fortuneo 16) |
| Positions | 20 (3 Fortuneo sans ISIN ni ticker) |
| Snapshots | 30 (14 sidecar du 12/12 : 6 BNP, 4 Bourso, 4 Fortuneo ; 9 Enable Banking, 6 crypto, 1 CSV) |
| Sync runs | 51 (33 succès, 10 erreurs, 1 partiel, **7 pending Enable Banking**) |
| Secrets en coffre | 4 (3 identifiants bancaires, 1 clé Gemini) — **aucun mot de passe** |
| Profils avec identifiants | 2 |
| Parts de propriété | **0** |
| Tricount | 128 dépenses, 26 revenus, 8 configurations |
| Épargne | 2 stratégies générales, 6 stratégies mensuelles |

### Verdict par domaine

| Domaine | Verdict | Commentaire |
|---|---|---|
| Authentification applicative | **Critique** | scrypt, HMAC et sessions solides, mais contournement total par la casse de l'URL (`SEC-21`) |
| Autorisation multi-profil | **Faible** | contournement de session, co-owner trop permissif, résolution fail-open |
| Secrets et chiffrement | **Bon** | AES-256-GCM, aucun mot de passe bancaire stocké, permis `0600` |
| Surface HTTP et réseau | **Faible à moyen** | Basic, CSRF, CORS, CSP ; session non révocable, callback OAuth, erreurs 5xx, rate limiting partiel |
| Sidecar BNP | **Bon** | job, MFA, réconciliation, snapshots, priorité ; solde absent = 0 et erreurs partielles masquées |
| Sidecar Fortuneo | **Moyen à bon** | job, OTP, snapshots, réconciliation ; cash obsolète si positions vides, 3 positions sans identifiant |
| Sidecar BoursoBank | **Moyen à bon** | QR code, job, snapshots, priorité ; parsing Debug Rust, QR sélectionné à l'envers, runner et erreurs divergents |
| Intégrité patrimoniale | **Moyen à faible** | snapshots corrigés et PEA Bourso cohérent ; 2 comptes à cash nul, soldes zéro, cash Fortuneo, reliquat de propriété, comptes archivés exposés |
| Budget et épargne | **Faible** | isolation locale toujours cassée, synchronisation sans profil, conflits non résolus |
| Immobilier, prêts, marché, crypto | **Moyen** | fonctionnel ; validation crypto/ prêts incomplète, dépendances externes fragiles |
| Frontend | **Moyen** | riche et lisible, mais monolithique, API fragmentée, partage de propriété partiel, session non surveillée |
| Sauvegardes et restauration | **Bon (revue de code)** | script et restauration solides sur lecture ; non réexécutés pendant l'audit ; Docker sans `BACKUP_DIR` par défaut, anciens préfixes non purgés |
| Migration MAGE | **Faible** | renommage complet sans migration de base, clés, routes, cookie, sauvegardes ni `localStorage` |
| Tests et CI | **Moyen** | suite stable et étoffée ; pas de CI, serveur non typé, plusieurs régressions non couvertes |
| Documentation | **Moyen** | refonte riche, mais dérive importante après le renommage et les ajouts récents |

---

## 2. Méthodologie

L'audit a combiné six sources :

1. **Lecture intégrale des couches structurantes** : `server.js`, `server/routes/mage.js`, `server/lib/*`, `server/db/mageSchema.js`, les 31 modules serveur, les scripts de sauvegarde/restauration et les configurations.
2. **Audit dédié des trois sidecars** : lecture de `bnpSidecarService.js`, `boursoSidecarService.js`, `fortuneoSidecarService.js`, `sidecarProcess.js`, `sidecarFormat.js`, `sidecarPriority.js`, `sidecarReconciliation.js`, des routes `/sidecar/*` et de `ConnectionsTab.tsx`.
3. **Revue frontend par domaine** : stockages locaux, contexte utilisateur, client API, contexte IA, pages critiques, composants patrimoine, répartition de propriété.
4. **Vérification empirique** : copie de `mage.db` + `-wal` + `-shm` dans `/tmp`, ouverture en lecture seule, `integrity_check`, `foreign_key_check`, agrégats par fournisseur, contrôles d'orphelins, de doublons, de cohérence et de cycle de vie.
5. **Reproduction contrôlée** : instance temporaire sur port éphémère, base SQLite temporaire, secrets de test, aucun appel bancaire et aucune donnée réelle. Le contournement `SEC-21` a été exécuté en GET et POST ; le reste des constats nouveaux a été établi par lecture et, pour certains, par reproduction ciblée en mémoire.
6. **Exécution des vérifications** : `npm test`, `npm run type-check`, `npm run lint`, `npm audit --omit=dev`, `npm run build`.

**Limites :**

- Aucun appel bancaire réel, aucune session sidecar live, aucun parcours OAuth Enable Banking réel.
- Aucun build Docker ni test navigateur de bout en bout.
- `.env` et `.env.production` réels non lus ; seuls les modèles `.env.example` et `.env.production.example` ont été analysés.
- Les tests écrivent uniquement dans `.test-tmp` ; la base personnelle n'a été ouverte qu'en lecture seule sur copie.
- La base représente l'état observé au 17 décembre 2026 ; les snapshots et runs peuvent évoluer après une prochaine synchronisation réelle.

---

## 3. Architecture et flux

### 3.1 Vue d'ensemble

```text
Navigateur (React 18 + Vite, TypeScript)
        │ HTTPS, cookie HttpOnly mage_session
        ▼
Express 5 (server.js + /api/mage + /api/database)
        │
        ├── SQLite WAL (better-sqlite3)
        │     mage.db ou /app/data/mage.db
        │
        ├── Enable Banking (PSD2, JWT RS256)
        ├── Sidecars locaux : bourso-cli, bnp-direct, fortuneo-sidecar
        ├── Marché : Yahoo Finance, OpenFIGI, CoinGecko, Binance
        ├── Crypto : RPC EVM publics, Blockstream, Solana, Hyperliquid, Aptos
        ├── Immobilier : IGN, Cerema/DVF, INSEE
        └── IA : Google Gemini via proxy serveur
```

Déploiement recommandé : un seul serveur, Express servant `dist/` et l'API sur la même origine, Caddy assurant TLS Let's Encrypt. Docker publie uniquement `127.0.0.1:3001`.

### 3.2 Modules serveur

| Fichier | Rôle |
|---|---|
| `server.js` | Bootstrap Express, sécurité HTTP, Basic, CORS, sessions, routes `/api/database/*`, proxys Binance/OpenSea, `/api/fx/rates` |
| `server/routes/mage.js` | Routeur principal `/api/mage/*` (91 déclarations de routes) : auth, secrets, comptes, transactions, positions, connexions, sidecars, immobilier, prêts, marché, crypto, IA |
| `server/db/mageSchema.js` | Schéma additif : comptes, connecteurs, transactions, positions, snapshots, runs, immobilier, prêts, parts, cache prix, secrets |
| `server/services/mageRepository.js` | Persistance et agrégation du patrimoine |
| `server/services/syncService.js` | Orchestration Enable Banking et `syncAll` |
| `server/connectors/enableBanking.js` | JWT RS256, sessions, comptes, transactions |
| `server/connectors/types.js` | Types de comptes, fournisseurs, erreurs de connecteur |
| `server/services/bnpSidecarService.js` | Job BNP, MFA par fichiers privés |
| `server/services/boursoSidecarService.js` | Job Bourso, comptes/positions/transactions, QR code, credentials |
| `server/services/fortuneoSidecarService.js` | Job Fortuneo, OTP SMS, positions |
| `server/services/sidecarProcess.js` | Exécution contrôlée des CLI, timeout, limite de sortie, redaction |
| `server/services/sidecarReconciliation.js` | Archivage des comptes absents d'un export complet |
| `server/services/sidecarPriority.js` | Priorité sidecar sur Enable Banking |
| `server/services/sidecarFormat.js` | Conversions partagées, détection épargne salariale |
| `server/services/userSecretsService.js` | Coffre AES-256-GCM par profil, migration des secrets |
| `server/services/authService.js` | scrypt, sel, comparaison timing-safe, version de session |
| `server/services/userDataService.js` | Suppression atomique du profil, purge des sauvegardes accessibles |
| `server/services/marketData.js` | Yahoo Finance, OpenFIGI, FX, rafraîchissement des positions |
| `server/services/cryptoService.js` | Binance, EVM, Bitcoin, Solana, Hyperliquid, Aptos |
| `server/services/realEstate.js` | Géocodage IGN, DVF/Cerema, ré-indexation INSEE |
| `server/services/loans.js` | Amortissement et capital restant dû |
| `server/services/csvImportService.js` | Import positions/transactions |
| `server/services/etfService.js` | Catalogue ETF interne et look-through |
| `server/services/transactions.js` | Normalisation et dédoublonnage |
| `server/services/ownership.js` | Validation et répartition des parts |
| `server/lib/session.js` | Jeton HMAC, cookie, contrôle du profil |
| `server/lib/secrets.js` | Chiffrement AES-256-GCM |
| `server/lib/securityHeaders.js` | CSP, HSTS, COOP/CORP, Permissions-Policy |
| `server/lib/rateLimit.js` | Limiteur mémoire |
| `server/lib/setupAuth.js` | Jeton de création de profil |
| `server/lib/admin.js` | Administrateurs Enable Banking |
| `server/lib/validate.js` | Validation et conversions |
| `src/utils/database/database.js` | Persistance historique (wallets, budget, épargne, réglages) |

### 3.3 Modèle de données

| Table | Clé / contrainte | Rôle |
|---|---|---|
| `accounts` | PK `id`, index unique `(user_id, provider, external_id)` | Comptes normalisés |
| `connectors` | PK `id`, index `(user_id, provider)` | Connexions bancaires |
| `transactions` | PK `id`, unique `(account_id, dedup_key)`, FK `account_id` cascade | Opérations |
| `holdings` | PK `id`, unique partiel `(account_id, ticker)` | Positions |
| `balance_snapshots` | unique `(account_id, date)`, FK cascade | Historique de solde |
| `sync_runs` | PK `id` | Journal des synchronisations |
| `properties` | FK `account_id` `SET NULL` | Biens immobiliers |
| `property_valuations` | unique `(property_id, valued_at)` | Valorisations |
| `loans` | FK `account_id`, `property_id` `SET NULL` | Prêts |
| `account_ownerships` | unique `(account_id, owner_name)` | Parts de propriété (sans `user_id`) |
| `user_credentials` | PK `username` | scrypt + `session_version` |
| `user_secrets` | PK `(user_id, key_name)` | Coffre chiffré |
| `tricount_*`, `savings_*`, `user_settings`, `wallets` | clés historiques | Budget, épargne, réglages, wallets |
| `price_cache`, `security_master`, `integration_settings` | globales | Cache et configuration |

### 3.4 Flux fonctionnels

- **Authentification** : profil + mot de passe scrypt → cookie `mage_session` signé HMAC, 7 jours, `HttpOnly`, `SameSite=Lax`. Basic Auth optionnel ou obligatoire en production. Création de profil protégée par `AUTH_SETUP_TOKEN` (fermée en production sans jeton). **Le contrôle de session ne couvre que les chemins `/api/` sensibles à la casse et la résolution du profil est fail-open : voir SEC-21.**
- **Enable Banking** : `/start` crée un connecteur avec `state = userId.nonce` ; callback public au niveau session mais état vérifié ; échange du code ; import comptes + transactions ; snapshot par compte. Les comptes absents d'une session ne sont pas archivés.
- **Sidecars** : les trois passent par un job asynchrone. BNP et Fortuneo utilisent le runner partagé et un broker de fichiers MFA/OTP ; Bourso utilise son runner, détecte la validation mobile dans la sortie, capte le QR code Unicode et attend jusqu'à 300 s.
- **CSV** : import positions ou transactions, création de compte, recalcul de valorisation, snapshot.
- **Budget** : dépenses/revenus/configs en SQLite + miroirs JSON, calcul de soldes de couple, synchronisation front. Clés locales globales, écritures par défaut sur `"Romain"`.
- **Épargne** : stratégies mensuelles et globales, stockage local + serveur, calculs de foyer. Synchronisation locale automatique sans profil actif.
- **Immobilier** : géocodage, estimation DVF/Cerema, corrections déclaratives, compte `REAL_ESTATE` miroir.
- **Prêts** : échéancier, intérêts, assurance, capital restant dû, compte `LOAN` miroir.
- **Marché** : Yahoo Finance, conversion FX, résolution ISIN OpenFIGI, rafraîchissement des positions.
- **Crypto** : comptes on-chain, Binance, Hyperliquid, valorisation, snapshots.
- **IA** : contexte financier sélectionné → proxy serveur → Gemini → outils de marché/calcul.

---

## 4. Sécurité, authentification et réseau

### 4.1 Contrôles en place

| Contrôle | État | Preuve |
|---|---|---|
| Hachage des mots de passe | **Bon** : scrypt `N=16384`, sel 16 octets | `authService.js:12-30` |
| Égalisation de timing | **Bon** : hash factice pour utilisateur inconnu | `authService.js:86-90`, `:227-250` |
| Comparaison temps constant | **Bon** | `authService.js:72-80`, `session.js:88-98` |
| Session signée | **Bon** : HMAC-SHA256, `exp`, `sv` | `session.js:57-127` |
| Vérification en base | **Bon** : `session_version` contrôlé à chaque requête | `server.js:246-260` |
| Contrôle de session sur l'API | **Critique** : dépend de `req.path.startsWith("/api/")`, sensible à la casse | `server.js:262-267` |
| Résolution du profil | **Faible** : accepte le `user_id` client si `req.sessionUser` est absent | `session.js:230-241`, `server.js:349-358`, `routes/mage.js:134-148` |
| Cookie | **Bon** : HttpOnly, SameSite=Lax, Secure en production | `session.js:149-171` |
| Basic Auth | **Bon sur le fond** : timing safe, placeholder refusé ; **pas de limiteur** | `server.js:103-110`, `:170-198` |
| Jeton de setup | **Bon** : temps constant, longueur minimale, fermé en production | `setupAuth.js:20-51` |
| CSRF | **Correct** : `Origin` + SameSite, sans jeton dédié | `server.js:202-212` |
| IDOR | **Défaillant** : contourné par SEC-21 ; co-owner sur les mutations (SEC-01) | `mageRepository.js:231-240` |
| Secrets | **Bon** : AES-256-GCM, statuts uniquement | `secrets.js`, `userSecretsService.js` |
| Redaction API | **Bon** : `publicAccount`, `publicConnection`, `publicSyncResult` | `routes/mage.js:180-250` |
| Traversée de chemin | **Bon** : regex + confinement `DATA_DIR` | `server.js:330-345` |
| Injection SQL | **Bon** : requêtes préparées, colonnes whitelistées | `database.js`, `mageRepository.js` |
| Injection de commande | **Bon** : `spawn` sans shell | `sidecarProcess.js`, `boursoSidecarService.js` |
| Environnement CLI | **Partiel** : allowlist BNP/Fortuneo ; `BOURSO_*` entier hérité pour Bourso | `sidecarProcess.js:11-56`, `boursoSidecarService.js:114-127` |
| Limite de sortie CLI | **Bon** : 10 Mo | `sidecarProcess.js:120-160` |
| Sauvegardes | **Bon (revue de code)** : cohérentes, vérifiées, permissions ; script non réexécuté ; défaut Docker à corriger | `scripts/backup-database.js`, `restore-database.js` |
| Suppression de profil | **Bon sur le fond** : transactionnelle, `secure_delete`, `VACUUM`, purge des backups accessibles | `userDataService.js` |

---

### SEC-21 — Contournement complet de l'authentification de session par la casse de l'URL

**Sévérité : critique — statut : nouveau, corrigé par aucun commit actuel**

**Constat**

Express utilise par défaut un routage insensible à la casse : `app.set("case sensitive routing", true)` n'est jamais appelé dans `server.js`. Or le middleware de session ne s'exécute que si `req.path.startsWith("/api/")` (`server.js:262-267`). Le chemin `/API/...`, `/Api/...` ou toute variante de casse ne satisfait pas ce test : le contrôle de session est sauté. Express route ensuite normalement vers `/api/mage` et `/api/database/*`.

En aval, les routes résolvent le profil avec `queryUserId()` / `bodyUserId()` (`routes/mage.js:134-148`) et `resolveRequestUserId()` (`session.js:230-241`). Sans session, ces fonctions retournent la valeur `user_id` fournie par le client. `rejectUserMismatch()` ne fait rien sans session (`session.js:207-208`), et `resolveUserId()` dans `server.js:349-358` a le même repli. Le helper `requireSessionUserId()` n'est jamais atteint dès que le `user_id` client est présent.

**Preuve empirique (instance temporaire isolée, base et secrets de test, aucune donnée réelle)**

- `/api/mage/accounts?user_id=<profil>` sans cookie → **401**.
- `/API/mage/accounts?user_id=<profil>` sans cookie → **200**, avec le compte du profil.
- `/Api/mage/accounts?user_id=<profil>` sans cookie → **200**.
- `POST /API/mage/accounts` avec `user_id=<profil>` sans cookie → **201**, compte écrit dans le profil.
- `GET /API/mage/overview?user_id=<profil>` sans cookie → **200**, synthèse complète.
- `GET /API/database/tricount/data?user_id=<profil>` sans cookie → **200**.
- Avec `REQUIRE_AUTH=true`, les mêmes requêtes passent avec les seuls identifiants HTTP Basic, sans mot de passe du profil.
- `/api/test` est par ailleurs explicitement public au niveau session (`server.js:233`, `:450`) et ne renvoie que des informations génériques.

**Périmètre du contournement**

Sont concernées toutes les routes qui s'appuient sur `bodyUserId()` / `queryUserId()` ou sur `resolveUserId()` : comptes (lecture, création, modification, archivage, suppression), transactions, positions, synthèse, immobilier, prêts, parts, marché, crypto, sidecars, ainsi que la majorité de `/api/database/*` (Tricount, épargne, réglages, wallets, CSV). Les routes qui appellent directement `requireSessionUserId()` (secrets, changement de mot de passe, suppression de profil, configuration Enable Banking) restent protégées, mais les données patrimoniales et budgétaires ne le sont pas.

**Impact**

- Toute personne qui atteint l'instance avec les identifiants HTTP Basic — souvent un mot de passe partagé pour tout le foyer — peut lire et modifier les données de **n'importe quel profil** sans connaître son mot de passe.
- Si `REQUIRE_AUTH=false` (VPN, SSO, reverse proxy, développement local), aucune authentification n'est nécessaire.
- Un client HTTP direct (curl, script) n'est pas arrêté par le contrôle `Origin`, qui ne concerne que les navigateurs.
- Le défaut invalide la promesse centrale du multi-profil et rend les autres correctifs d'autorisation secondaires tant qu'il n'est pas corrigé.

**Recommandation prioritaire**

1. Activer `app.set("case sensitive routing", true)` avant tout montage de route, et ajouter un test de non-régression sur `/API`, `/Api`, `/aPi` en GET et POST.
2. Appliquer le contrôle de session par un middleware monté sur `/api` ou normaliser le chemin (`req.path.toLowerCase()`) au lieu d'un test de préfixe sensible à la casse.
3. Rendre la résolution d'utilisateur **fail-closed** : `resolveRequestUserId()`, `resolveUserId()`, `bodyUserId()` et `queryUserId()` doivent renvoyer `null`/401 si `req.sessionUser` est absent. Aucune route protégée ne doit accepter un `user_id` client comme source de vérité.
4. Retirer `/api/test` de la liste des routes publiques au niveau session, ou le limiter à un healthcheck minimal.
5. Ajouter des tests d'intégration : session absente, session d'un autre profil, casse variée du préfixe, sur GET et mutations.

---

### SEC-01 — Un co-owner peut réécrire les parts et modifier le compte

**Sévérité : élevée (autorisation) — statut : ouvert, latent**

**Constat**

`getAccount()` autorise un simple détenteur de part (`mageRepository.js:231-240`). `updateAccount()` (`:286-322`) et `replaceOwnerships()` (`:1480-1504`) s'appuient dessus. La route `PUT /accounts/:id/ownership` (`routes/mage.js:1383-1392`) permet donc à un co-owner de supprimer toutes les parts et d'en recréer d'autres. `normalizeShares()` accepte n'importe quel `ownerName` jusqu'à 120 caractères (`ownership.js:15-49`), sans vérifier qu'il correspond à un profil existant.

`PATCH /accounts/:id` (`routes/mage.js:1055-1108`) permet aussi au co-owner de modifier le nom, le solde, la devise, l'IBAN, la couleur, l'état archivé et les métadonnées. Les mutations de positions (`upsertHolding`, `updateHolding`, `deleteHolding`) passent également par `getAccount()` (`mageRepository.js:820-825`).

**Preuve observée**

La table `account_ownerships` contient **0 ligne** dans la base auditée. Aucun compte n'est partagé aujourd'hui : le risque est latent, mais le code l'autorise dès qu'une part est créée.

**Impact**

- Escalade de privilèges fonctionnelle entre profils.
- Partage involontaire de données patrimoniales avec un nom arbitraire.
- Un co-owner peut archiver le compte, modifier son solde, supprimer des positions ou fausser sa valorisation.
- Le propriétaire peut perdre le contrôle de la répartition.

**Recommandation**

1. Réserver `PUT /ownership`, `PATCH /accounts/:id`, `DELETE /accounts/:id` et les mutations de positions au propriétaire (`account.userId`), pas aux co-owners.
2. Valider `ownerName` contre la liste des profils existants et/ou le foyer autorisé.
3. Ajouter des tests d'autorisation : co-owner → `403` sur toutes les mutations.
4. Journaliser les changements de parts.
5. Masquer ou désactiver les boutons « Modifier » et « Parts » dans l'interface pour un simple co-owner.

---

### SEC-02 — Le Tricount n'est pas réellement multi-profil

**Sévérité : élevée (intégrité et confidentialité) — statut : ouvert, aggravé par la fusion locale**

**Constat**

Les clés `localStorage` restent globales, sans suffixe de profil : `mage_tricount_expenses`, `mage_tricount_incomes`, `mage_tricount_monthly_configs` (`tricountStorage.ts:93-95`).

Plusieurs chemins d'écriture ne reçoivent pas le profil actif et retombent sur `"Romain"` :

- `fetchTricountFromDatabase()` et `pushTricountToDatabase()` ont `userId = "Romain"` par défaut (`tricountStorage.ts:98`, `:117`) ;
- `syncTricountWithDatabase()` a le même défaut (`:135`) et est appelée sans argument au chargement du module (`:255-259`) ;
- `saveStoredExpenses()` appelle `pushTricountToDatabase()` sans utilisateur (`:299-304`) ;
- `deleteExpense()` a `userId = "Romain"` par défaut (`:388`) ;
- `saveStoredIncomes()` fait de même (`:417-422`) ;
- `deleteIncome()` a `userId = "Romain"` par défaut (`:446`) ;
- `saveMonthlyConfig()` fait de même (`:535-542`).

Les pages `BudgetTricount.tsx` et `AccountsTab.tsx` passent parfois `currentUser` au montage, mais les appels de suppression et de configuration restent sans profil (`BudgetTricount.tsx:513`, `:594`, `:612` ; `AccountsTab.tsx:509`, `:535`, `:573-575`).

**Impact**

- Le durcissement serveur (`rejectUserMismatch`) rend ce défaut bloquant : les écritures du second profil partent avec `user_id=Romain`, reçoivent `403 USER_MISMATCH`, et l'échec est silencieux.
- La fusion locale (`syncTricountWithDatabase`) lit les clés globales, éventuellement remplies par l'autre profil, puis pousse le tout sous l'identité du profil courant : contamination croisée possible des budgets serveur.
- `deleteExpense()` et `deleteIncome()` lancent un POST de synchronisation puis un DELETE asynchrone dans l'ordre non garanti : la suppression peut être annulée côté serveur.
- Aucune tombstone : une suppression faite sur un autre appareil peut réapparaître à la prochaine fusion.
- Sur un navigateur partagé, les données d'un profil restent visibles pour l'autre.

**Recommandation**

1. Supprimer tous les `userId = "Romain"` par défaut ; rendre le profil obligatoire.
2. Passer `currentUser` à toutes les fonctions de stockage, de synchronisation et de suppression.
3. Namespacer les clés `localStorage` par profil (`mage_tricount_*_${userId}`) ou stocker un objet par profil.
4. Sérialiser les écritures : attendre le POST ou le DELETE, ne jamais lancer les deux en parallèle.
5. Ajouter des tombstones et un `updated_at` côté serveur.
6. Ajouter un test « second profil ajoute, modifie et supprime une dépense » avec vérification serveur et isolation de l'autre profil.

---

### SEC-03 — Données financières en clair dans `localStorage`, purge incomplète

**Sévérité : élevée (confidentialité) — statut : partiel**

**Constat**

Sont stockés en clair dans `localStorage` :

- le budget complet : dépenses, revenus, configurations mensuelles (`tricountStorage.ts:93-95`) ;
- les stratégies d'épargne : revenus, patrimoine, poches, capitaux (`savingsStorage.ts:523`, `:549`) ;
- les stratégies mensuelles sous une clé **globale** `mage_monthly_savings_strategies` (`savingsStorage.ts:549`) ;
- l'historique du patrimoine net (`wealthHistory.ts:35`) ;
- les conversations avec le conseiller IA (`AIAnalysis.tsx:47`, `:120-125`) ;
- les paramètres utilisateur, après retrait des secrets (`userSettings.ts:64-140`).

La suppression de profil ne purge pas les bonnes clés (`storage.ts:155-165`) : elle supprime `tricount_${userId}`, `savings_monthly_${userId}`, `savings_goals_${userId}`, alors que les clés réellement utilisées sont `mage_tricount_*` et `mage_monthly_savings_strategies`. Manquent aussi `mage_users`, `mage_current_user`, `mage_currency`, `mage_eur_usd_rate` et `dashboardAnonymous`. La copie de stratégie propagée chez le partenaire (`savingsStorage.ts:524-534`) n'est pas distinguable et n'est pas purgée.

**Impact**

- Fuite de l'intégralité du patrimoine et du budget en cas de XSS future, d'extension malveillante, de poste partagé ou de profil navigateur non chiffré.
- La suppression de profil donne une fausse impression d'effacement.
- Le verrou de profil protège l'interface, pas les données au repos.
- Le DOM continue d'afficher les montants derrière la modale de verrouillage (`FE-02`).

**Recommandation**

1. Corriger immédiatement la liste des clés purgées et ajouter les clés globales.
2. Namespacer les données financières par profil et supprimer la propagation automatique vers les clés d'autres profils.
3. Documenter le modèle de menace : verrou d'interface ≠ chiffrement local.
4. Envisager IndexedDB avec chiffrement applicatif, ou au minimum une purge au logout et une option « ne pas conserver les conversations IA ».
5. Ajouter un test de suppression de profil vérifiant qu'aucune clé métier ne subsiste.

---

### SEC-04 — Le foyer Romain/Sophie est implicite et contourne le consentement

**Sévérité : moyenne (autorisation, conditionnée au mode de déploiement) — statut : partiel**

**Constat**

`getHouseholdMembers()` retourne immédiatement `["Romain", "Sophie"]` pour ces deux noms (`database.js:605-612`), sans vérifier que les deux profils ont déclaré le même foyer. Le consentement mutuel ne s'applique qu'aux profils personnalisés (`database.js:616-651`).

En développement, `/auth/setup` est ouvert sans jeton (`setupAuth.js:20-34`), et `HOST=0.0.0.0` sans `NODE_ENV=production` n'est pas refusé (`server.js:90-118`). Un attaquant sur le réseau local peut créer le profil manquant et lire le budget du foyer. Avec SEC-21, la création de profil n'est même pas nécessaire.

**Impact**

- Tout profil nommé `Romain` ou `Sophie` accède aux données Tricount/Savings de l'autre.
- En production avec `AUTH_SETUP_TOKEN`, le risque est réduit, mais le modèle reste implicite.

**Recommandation**

1. Appliquer la même vérification de consentement mutuel aux noms historiques.
2. Ou pré-créer les deux profils au déploiement et fermer `/auth/setup`.
3. Refuser `HOST=0.0.0.0` sans Basic Auth ni jeton de setup et sans `NODE_ENV=production`.
4. Ajouter un test : un profil « Sophie » créé sans stratégie du propriétaire ne voit pas les données de « Romain ».

---

### SEC-05 — Le logout ne révoque pas le jeton de session

**Sévérité : moyenne — statut : ouvert**

**Constat**

Les sessions sont stateless : `createSessionToken()` signe `{u, sv, iat, exp}` (`session.js:60-77`). `POST /auth/logout` se contente de `clearSessionCookie()` (`routes/mage.js:525-531`). Aucune liste de révocation, aucun `jti`, aucun compteur n'est modifié. Seuls un changement de mot de passe (`session_version + 1`) ou la suppression du profil invalident les jetons.

Une vérification en instance de test a confirmé qu'après `POST /auth/logout`, l'ancien cookie reste accepté par `/auth/me` (`authenticated: true`).

**Impact**

Un cookie volé reste valide jusqu'à 7 jours après un logout. Il n'y a pas d'expiration d'inactivité.

**Recommandation**

1. Ajouter un identifiant de session révocable ou incrémenter un compteur au logout.
2. Réduire la durée de vie et ajouter une rotation glissante.
3. Tester qu'un jeton utilisé après logout reçoit `401`.

---

### SEC-06 — Le callback OAuth est derrière HTTP Basic Auth

**Sévérité : moyenne (fonctionnelle, déploiement) — statut : ouvert**

**Constat**

Le middleware Basic (`server.js:170-198`) n'exonère que `/api/health`, `/healthz` et `/api/csp-report`. Le callback `/api/mage/connections/enable-banking/callback` est public au niveau session (`server.js:232-242`, `routes/mage.js:1574`), mais pas au niveau Basic. En mode Docker, `REQUIRE_AUTH=true` est imposé (`docker-compose.yml:17`).

**Impact**

Le retour de la banque peut renvoyer `401` sur un appareil qui ne rejoue pas les identifiants Basic (navigation privée, navigateur externe ouvert par la banque). Le flux dépend du cache d'identifiants du navigateur. La documentation affirme pourtant que le callback reste public (`docs/deployment.md:300`).

**Recommandation**

1. Exonérer explicitement le callback du Basic, en conservant la validation du `state` et une limitation de débit.
2. Ou documenter que le callback exige un navigateur déjà authentifié Basic.
3. Ajouter un test d'intégration avec `REQUIRE_AUTH=true`.

---

### SEC-07 — La sécurité par défaut dépend de `NODE_ENV` et de `HOST`

**Sévérité : moyenne (déploiement) — statut : partiel**

**Constat**

- `resolveSetupAuth()` ferme `/auth/setup` en production sans jeton (`setupAuth.js:20-34`) : corrigé.
- `requireAuth` n'est vrai par défaut qu'en production (`server.js:96-100`).
- `npm start` et `npm run server` ne définissent pas `NODE_ENV` (`package.json:12-13`) ; le README recommande pourtant `NODE_ENV=production npm start` (`README.md:215`), ce qui lance toujours Vite dev et `node --watch`.
- `HOST` par défaut est `127.0.0.1`, ce qui protège le cas local, mais `HOST=0.0.0.0` sans Docker expose une instance sans Basic Auth et avec création de profil ouverte.

**Impact**

Un attaquant sur le réseau peut créer un profil et revendiquer les noms historiques, ou utiliser SEC-21 pour lire directement les profils existants.

**Recommandation**

1. Refuser le démarrage si `HOST` n'est pas loopback et que ni Basic ni `AUTH_SETUP_TOKEN` ne sont configurés.
2. Rendre la sécurité indépendante de `NODE_ENV` ou exiger un drapeau explicite.
3. Corriger le README pour utiliser `npm run start:prod`.
4. Ajouter un test de configuration.

---

### SEC-08 — CSP permissive et en Report-Only par défaut

**Sévérité : moyenne (défense en profondeur) — statut : ouvert**

**Constat**

`script-src 'self' 'unsafe-inline'`, `style-src 'unsafe-inline'`, `connect-src https:` et `img-src https:` (`securityHeaders.js:19-23`). La CSP est servie en `Report-Only` sauf `CSP_MODE=enforce` (`:33-36`, `:55-58`). Le front n'a pas de sink HTML direct, ce qui limite le risque, mais une XSS future pourrait exécuter du script inline et exfiltrer vers n'importe quel HTTPS.

**Recommandation**

1. Remplacer le script inline de thème (`index.html:17-27`) par un hash ou un nonce, puis retirer `'unsafe-inline'`.
2. Restreindre `connect-src` et `img-src` aux domaines réellement utilisés.
3. Passer en `enforce` après analyse des rapports.
4. Ajouter un test de non-régression sur les en-têtes.

---

### SEC-09 — Les erreurs 500 renvoient le message interne

**Sévérité : moyenne (fuite d'information) — statut : ouvert**

**Constat**

Le gestionnaire du routeur patrimoine renvoie systématiquement `error.message`, `error.code` et éventuellement `error.details`, quel que soit le statut (`routes/mage.js:2579-2597`). Le gestionnaire global de `server.js:1406-1418` est, lui, générique pour les erreurs non gérées, mais plusieurs routes de `server.js` renvoient directement `err.message` (proxys OpenSea `:547`, `:588`, Binance `:493`).

**Impact**

Des erreurs SQLite (`UNIQUE constraint failed`, noms de tables/colonnes), des chemins de fichiers ou des messages de bibliothèques peuvent atteindre le navigateur. Des corps de réponse fournisseur peuvent aussi être réfléchis.

**Recommandation**

1. Pour `status >= 500`, renvoyer un message générique et un code stable.
2. Journaliser le détail côté serveur uniquement.
3. Conserver les messages métier pour les 4xx contrôlées.
4. Ajouter un test de non-fuite.

---

### SEC-10 — Rate limiting et verrou de synchronisation incomplets

**Sévérité : moyenne (abus/DoS) — statut : partiel**

**Constat**

Sont dépourvus de limiteur :

- `POST /api/binance/account` (`server.js:459`) et les trois routes OpenSea (`:514`, `:552`, `:593`) ;
- les routes `/api/database/*` (`server.js:640-1353`) ;
- la majorité des écritures patrimoine (`POST/PATCH/DELETE /accounts`, `/properties`, `/loans`, `/crypto/*`) et les routes `/market/*` hors `etherscan`/`coingecko` ;
- `GET /connections/institutions`, `POST /connections/enable-banking/start`, `POST /connections/sync-all`, `/connections/:id/sync`, `/accounts/:id/sync`, `/market/refresh`, `/crypto/sync-all`, `/fx/rates`.

Les sidecars disposent d'un limiteur d'identifiants et d'un verrou par profil. Enable Banking n'a **aucun verrou** : deux synchronisations simultanées restent possibles, et `force=true` contourne le cooldown. Les limiteurs existants ne couvrent pas les écritures compte/transaction.

**Impact**

Un profil authentifié, ou un cookie volé, peut déclencher des appels bancaires ou de marché en boucle, saturer SQLite, remplir les journaux ou faire blacklister les clés API. Les écritures concurrentes peuvent entrelacer les imports.

**Recommandation**

1. Appliquer un limiteur générique aux écritures (`120/min/IP+profil`) et un limiteur spécifique aux synchronisations (`2-4/min/profil`).
2. Ajouter un mutex par `userId`/`connectionId` et renvoyer `409 SYNC_IN_PROGRESS`.
3. Conserver un cooldown même avec `force`.
4. Ajouter des timeouts (`AbortSignal.timeout`) aux proxys Binance/OpenSea.

---

### SEC-11 à SEC-20 — Autres constats de sécurité

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| SEC-11 | CORS autorise tout localhost avec credentials en production | Faible à moyenne | **Ouvert** | `server.js:68-85` : `LOCAL_ORIGIN` accepté quel que soit `NODE_ENV`, `credentials: true` |
| SEC-12 | HTTP Basic sans limitation des tentatives | Faible | **Ouvert** | `server.js:170-198` : comparaison temps constant, aucun limiteur ; `safeEqual` sort tôt si la longueur diffère (`:164-168`) |
| SEC-13 | `trust proxy` par défaut en production | Faible à moyenne | **Ouvert** | `server.js:52-59` : `trust proxy=1` si `NODE_ENV=production` sans `TRUST_PROXY` explicite ; `X-Forwarded-For` forgeable si l'app est joignable directement |
| SEC-14 | Absence de `Cache-Control: no-store` sur les réponses financières | Faible | **Ouvert** | Seul le préfixe `/auth` pose `no-store` (`routes/mage.js:343-346`) |
| SEC-15 | Le conseiller IA envoie toutes les catégories par défaut | Moyenne | **Ouvert** | `aiContext.ts:76-85` : les 8 catégories valent `true` ; conversations en `localStorage` (`AIAnalysis.tsx:47`) |
| SEC-16 | Paramètres OpenSea non encodés dans l'URL | Faible | **Ouvert** | `server.js:523`, `:563`, `:604` : interpolation directe de `address`, `contract`, `tokenId`, `collection` ; pas de validation de format |
| SEC-17 | Fichiers de test à la racine contenant des valeurs de test | Faible | **Ouvert (hors dépôt)** | `test_settings.json`, `test_user_settings.json` en `0644`, ignorés par `.gitignore:70-71` ; valeurs factices, fichiers non suivis |
| SEC-18 | Énumération de profils via `/auth/status` | Faible | **Ouvert** | `routes/mage.js:402-428` : `hasPassword` public, limiteur 60/min/IP ; réponse minimale mais binaire |
| SEC-19 | Routes Bourso legacy : credentials brutes, pas de limiteur, argument injection | Moyenne | **Corrigé** | `/api/bourso/*` supprimé de `server.js` |
| SEC-20 | `resolveRequestUserId` accepte un `user_id` client sans session | Information → **Critique via SEC-21** | **Ouvert** | `session.js:230-241` : sans session, la valeur cliente est retournée telle quelle ; maillon direct de SEC-21 |

**Recommandations groupées (SEC-11 à SEC-20)** : n'autoriser les origines localhost qu'en développement ; ajouter un limiteur sur les échecs Basic (20/15 min) ; rendre `trust proxy` explicite et documenter que l'app ne doit jamais être exposée directement ; poser `Cache-Control: no-store` sur toutes les réponses `/api/mage` et `/api/database` authentifiées ; désactiver par défaut les catégories IA sensibles et permettre leur purge ; encoder chaque segment OpenSea et valider les formats ; supprimer les fichiers de test ou les déplacer hors du projet ; renvoyer une réponse uniforme pour `/auth/status` ; faire échouer `resolveRequestUserId` si `req.sessionUser` est absent (inclus dans SEC-21).

---

### SEC-22 à SEC-27 — Nouveaux constats de sécurité secondaires

| ID | Sujet | Sévérité | Preuve / commentaire |
|---|---|---|---|
| SEC-22 | `/api/database/stats` expose les compteurs globaux de tous les profils | Faible | `server.js:640-647` appelle `dbManager.getDatabaseStats()` sans filtre ; `database.js:1071-1098` compte wallets, assets, CSV, dépenses et revenus globaux |
| SEC-23 | Suppression complète du profil sans ré-authentification | Faible à moyenne | `DELETE /api/mage/users/:username` (`routes/mage.js:622-634`) exige seulement la session et l'égalité du nom ; action irréversible sans mot de passe ni limiteur |
| SEC-24 | Journalisation de données non assainies (injection de journaux) | Faible | Callback OAuth (`routes/mage.js:1511-1516`), rapports CSP (`server.js:311-314`), paramètres OpenSea (`server.js:520-560`) journalistes bruts ; caractères de contrôle possibles |
| SEC-25 | Limiteur en mémoire sans plafond de taille | Faible | `rateLimit.js:5-12` : purge seulement si `size >= 5000`, aucune borne supérieure ; combiné à SEC-13, un `X-Forwarded-For` forgé crée des clés uniques |
| SEC-26 | Champs de réglages libres non couverts par l'assainissement des secrets | Faible | `POST /api/database/user-settings` accepte un objet libre (`server.js:1102-1116`) ; `sanitizeUserSettings()` ne retire que les clés connues (`userSecretsService.js:164-180`) ; d'anciennes clés (`polygonScanApiKey`, `bscScanApiKey`) ou une clé mal nommée resteraient en clair |
| SEC-27 | `/api/test` public et erreur brute de `/auth/setup` en cas de conflit | Faible | `/api/test` est exempté de session (`server.js:233`, `:450`) ; `/auth/setup` transforme toute erreur SQLite en `HttpError(400, err.message)` (`routes/mage.js:470-480`) |

**Recommandations groupées (SEC-22 à SEC-27)** : filtrer les statistiques par profil ou réserver la route aux administrateurs ; exiger le mot de passe actuel ou un jeton de confirmation avant suppression et appliquer un limiteur ; journaliser de manière structurée avec suppression des caractères de contrôle et troncature ; plafonner le `Map` des limiteurs et rendre `TRUST_PROXY` explicite ; limiter les clés de réglages à une allowlist de préférences ; retirer `/api/test` des routes publiques et renvoyer un message générique pour les erreurs de setup.

---

## 5. Données, intégrité et cohérence patrimoniale

### 5.1 Vérifications empiriques

| Provider | Comptes | Transactions | Positions | Snapshots | Runs (succès / erreur / partiel / pending) |
|---|---:|---:|---:|---:|---|
| `bnp-sidecar` | 6 | 519 (6 comptes) | 0 | 6 (12/12) | 2 / 1 / 0 / 0 |
| `bourso-sidecar` | 4 | 1 353 (1 compte) | 2 | 4 (12/12) | 16 / 4 / 1 / 0 |
| `fortuneo-sidecar` | 4 | 16 (2 comptes) | 3 (**0 ISIN/ticker**) | 4 (12/12) | 3 / 5 / 0 / 0 |
| `enable-banking` | 3 (tous archivés) | 326 (tous sur comptes archivés) | 0 | 9 | 12 / 0 / 0 / **7** |
| `csv` | 1 | 0 | 7 | 1 | — |
| `evm` | 6 | 0 | 8 | 6 | — |
| **Total** | **24** | **2 214** | **20** | **30** | **51 runs** |

Autres constats :

- `integrity_check = ok`, `foreign_key_check = 0`, 0 transaction orpheline, 0 incohérence `transactions.user_id` / `accounts.user_id`.
- 4 secrets présents : identifiant BNP, identifiant Bourso, identifiant Fortuneo, clé Gemini. **Aucun mot de passe bancaire.**
- 1 compte `LOAN` sans ligne `loans` correspondante (table `loans` vide).
- 7 runs Enable Banking restent en `pending` depuis le 30 octobre, sans réconciliation au démarrage.
- Les 3 positions Fortuneo n'ont ni ISIN ni ticker ; l'extraction de ticker ajoutée le 12/12 n'est pas rétroactive.
- Les 1 353 transactions Bourso sont rattachées à un seul compte courant.
- 326 transactions Enable Banking appartiennent à des comptes archivés mais restent renvoyées par `GET /transactions`.
- 2 comptes d'investissement ont encore `cash_balance = NULL` : 1 Bourso `EMPLOYEE_SAVINGS` et 1 Fortuneo `SECURITIES` ; le PEA Bourso est renseigné et cohérent.
- 2 comptes Enable Banking archivés sont en devise `XXX`.
- Aucune part de propriété, aucun doublon `(user_id, provider, external_id)`, aucun doublon d'ISIN par compte.
- `PRAGMA user_version = 0`, aucune table de version de schéma.
- Tricount : 128 dépenses, 26 revenus, 8 configurations ; épargne : 2 stratégies, 6 stratégies mensuelles.

### 5.2 Anciens constats DATA-01 à DATA-15

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| DATA-01 | Cash BoursoBank non fiable | Élevée | **Corrigé et observé (avec réserve SID-27)** | `boursoSidecarService.js:779-842` ; cash du résumé, `null` si échec ; base : PEA Bourso renseigné, invariant `balance ≈ cash + Σ(quantity × price)` respecté ; 1 autre compte Bourso `EMPLOYEE_SAVINGS` reste à cash nul |
| DATA-02 | Positions vendues jamais supprimées | Élevée | **Corrigé** | Bourso `:907-922`, Fortuneo `:432-439` ; suppression conditionnée à un export réussi |
| DATA-03 | Comptes disparus jamais archivés | Élevée | **Partiel** | Corrigé pour les sidecars (`sidecarReconciliation.js:6-29`, appels BNP `:390`, Fortuneo `:485`, Bourso `:1063`) ; **toujours ouvert pour Enable Banking** (`DATA-17`) |
| DATA-04 | Aucun snapshot de solde sidecar | Élevée | **Corrigé et observé** | 14 snapshots datés du 12/12 (6 BNP, 4 Bourso, 4 Fortuneo) ; `saveSnapshot` idempotent (`mageRepository.js:718-733`) |
| DATA-05 | Un solde absent enregistré comme zéro | Élevée | **Ouvert** | Enable Banking `enableBanking.js:555` (`balance?.amount ?? 0`) et snapshot écrit avec ce zéro (`syncService.js:302-309`) ; BNP `bnpSidecarService.js:305` ; Fortuneo `fortuneoSidecarService.js:365` ; les snapshots BNP/Fortuneo sont protégés par `nullableNumber`, pas le compte |
| DATA-06 | Reliquat de propriété attribué au lecteur | Moyenne | **Ouvert (latent)** | `mageRepository.js:1675-1677` utilise `perOwner[userId]` au lieu de `account.userId` ; `distributeValue()` (`ownership.js:53-70`) existe mais n'est pas utilisé ; 0 part en base |
| DATA-07 | Unicité des positions limitée au ticker | Moyenne | **Ouvert** | Index unique partiel `(account_id, ticker) WHERE ticker IS NOT NULL` (`mageSchema.js:124-126`) ; 3 positions Fortuneo sans ticker sur le même compte ; `upsertHolding()` recherche aussi par ISIN/nom mais la base ne l'impose pas |
| DATA-08 | Supprimer un bien ou un prêt supprime le compte lié | Moyenne | **Ouvert** | `deleteProperty()` (`mageRepository.js:1280-1292`) et `deleteLoan()` (`:1439-1450`) suppriment le compte, cascade sur transactions/positions/snapshots, hors transaction SQL |
| DATA-09 | Intégrité relationnelle incomplète | Faible | **Ouvert** | `accounts.connection_id` sans FK (`mageSchema.js:23-44`), `transactions.user_id` non contraint, `account_ownerships` sans `user_id`, `sync_runs.connection_id` sans FK |
| DATA-10 | Une devise sans taux est convertie silencieusement en 1:1 | Moyenne | **Ouvert** | `mageRepository.js:1608-1616` : `missingFx` signalé, taux de repli 1 ; 2 comptes archivés en `XXX` |
| DATA-11 | `GET /overview` écrit en base | Moyenne | **Ouvert** | `routes/mage.js:815-823` appelle `syncLoanAccount()` avant l'agrégation |
| DATA-12 | Historique de patrimoine client-only et incomplet | Faible à moyenne | **Ouvert** | `wealthHistory.ts:35`, `:66` ; `recordWealthSnapshot()` ignore `value <= 0` ; snapshots serveur non agrégés |
| DATA-13 | Nettoyage heuristique des doublons potentiellement destructeur | Moyenne | **Ouvert** | `cleanAuthorizationDuplicates()` (`mageRepository.js:500-660`) supprime des transactions après chaque sync, sans journal ni dry-run ; `specialMatch` associe une transaction temporaire base64 à tout débit/crédit de même montant à ±48 h sans contrôle de libellé, et une même transaction « settled » peut servir à plusieurs candidates |
| DATA-14 | Cycle de vie des runs et comptes miroirs | Faible à moyenne | **Partiel** | 7 runs `pending` depuis le 30/10, 1 compte `LOAN` orphelin, jobs sidecar en mémoire (TTL 15 min), aucune réconciliation au démarrage |
| DATA-15 | La synchronisation d'épargne écrase le local sans comparaison | Moyenne | **Ouvert** | `savingsStorage.ts:661-700` remplace le local par le serveur sans `updated_at` ; écritures optimistes sans file de rejeu ; clé mensuelle globale ; appel initial sans profil |

### 5.3 Constats détaillés

#### DATA-05 — Un solde absent est enregistré comme zéro

**Sévérité : élevée — statut : ouvert**

**Constat**

- Enable Banking : `balance: balance?.amount ?? 0` (`enableBanking.js:555`), et le snapshot est écrit avec `data.balance` (`syncService.js:302-309`).
- BNP : `finiteNumber(rawAccount.balance, 0)` (`bnpSidecarService.js:305`).
- Fortuneo : `finiteNumber(rawAccount.balance, 0)` (`fortuneoSidecarService.js:365`).

Pour BNP et Fortuneo, le snapshot est protégé par `nullableNumber()` : un solde absent ne crée pas de snapshot nul. Mais le compte lui-même est écrasé à zéro et la synthèse l'utilise. Pour Enable Banking, le snapshot zéro est aussi écrit.

**Impact**

Un incident de source peut remettre un compte à zéro et fausser la synthèse. Aucun statut `partial` n'est produit pour ce cas précis.

**Recommandation**

1. Distinguer « solde absent » de « solde nul » dans les trois mappers.
2. Conserver le solde précédent, marquer le compte `stale` et terminer le run en `partial`.
3. Ne jamais écrire de snapshot non fiable, y compris pour Enable Banking.
4. Ajouter un test de non-régression avec `balance` absent.

---

#### DATA-06 — Le reliquat de propriété est attribué au lecteur, pas au propriétaire

**Sévérité : moyenne — statut : ouvert, latent**

**Constat**

Dans `getOverview()` (`mageRepository.js:1666-1678`), si la somme des parts est inférieure à 100 %, le reliquat est ajouté à `perOwner[userId]` — le profil qui consulte — et non à `account.userId`. Le helper `distributeValue()` (`ownership.js:53-70`) fait correctement ce calcul avec `defaultOwner`, mais n'est pas utilisé ici. Le test frontend `ownershipShare.ts:11-29` applique déjà la bonne règle, ce qui crée une divergence entre le frontend et le serveur.

**Exemple**

Un compte détenu par le propriétaire A avec une part de 20 % pour B : quand B consulte, le serveur lui attribue 20 % + 80 % de reliquat = 100 %. Quand A consulte, il reçoit 80 %. Le badge « patrimoine net » du Dashboard utilise `overview.perOwner[currentUser]` (`Dashboard.tsx:719-723`) et affiche donc une valeur fausse pour B. Aucune part n'existe aujourd'hui : risque latent.

**Recommandation**

Utiliser `distributeValue(value, shares, account.userId)` ou remplacer `perOwner[userId]` par `perOwner[account.userId]` dans `getOverview()`, puis ajouter un test avec des parts totalisant moins de 100 % et un lecteur différent du propriétaire.

---

#### DATA-16 — Le cash Fortuneo reste obsolète quand la liste de positions devient vide

**Sévérité : élevée (intégrité des données) — statut : nouveau**

**Constat**

Dans `applyFortuneoExport()`, les positions absentes sont supprimées dès que `hasPositions` est vrai, y compris quand `positions` vaut `[]` (`fortuneoSidecarService.js:412-439`). Or le cash n'est recalculé que si `positions.length > 0` (`:442-450`). Si un compte d'investissement passe d'un portefeuille à une liste vide (tout vendu), `cash_balance` conserve l'ancienne valeur. Comme `getOverview()` valorise un compte d'investissement par `cash_balance + positions` dès que `cash_balance` est non nul (`mageRepository.js:1646-1651`), le compte est sous-évalué.

**Reproduction en mémoire (par l'audit)**

Compte avec 1 000 € de titres et 0 € de cash, puis nouvel export à 5 000 € avec `positions: []` : positions supprimées, solde du compte à 5 000 €, `cash_balance` resté à 0, valeur overview = **0 €**. De plus, `Math.max(0, balance - totalHoldingsValue)` masque un écart négatif au lieu de signaler une incohérence.

**Impact**

Un compte entièrement liquidé peut disparaître de la synthèse ou être sous-évalué. L'utilisateur croit avoir perdu son épargne.

**Recommandation**

1. Dès que `hasPositions` est vrai, recalculer le cash même si la liste est vide (`max(0, balance - total)`), ou distinguer explicitement « cash inconnu » de « zéro ».
2. Signaler un écart négatif en statut `partial`.
3. Ajouter un test « toutes positions vendues ».

---

#### DATA-17 — Les comptes Enable Banking absents d'une session ne sont jamais archivés

**Sévérité : moyenne (intégrité) — statut : nouveau**

**Constat**

`syncService.js:279-335` ne parcourt que `session.accounts` et met à jour les comptes vus. Aucun appel à `archiveMissingSidecarAccounts` ni équivalent n'existe pour Enable Banking. Un compte fermé ou retiré du consentement reste actif dans la synthèse. La base contient déjà 3 comptes Enable Banking archivés et 326 transactions rattachées, ce qui montre que l'archivage manuel a été nécessaire.

**Recommandation**

Après une synchronisation complète sans erreur de compte, archiver les comptes `enable-banking` du connecteur absents de la session. Ne le faire que si la session est complète et sans erreur, afin d'éviter un archivage abusif sur session partielle.

---

#### DATA-18 — Les transactions des comptes archivés restent exposées par `GET /transactions`

**Sévérité : moyenne à faible (cohérence) — statut : nouveau**

**Constat**

`listAllTransactions()` (`mageRepository.js:383-404`) ne joint pas `accounts` et ne filtre pas `is_archived = 0`, contrairement à `listAccounts()`. La base contient **326 transactions Enable Banking sur 3 comptes archivés** ; elles restent renvoyées par `/api/mage/transactions`, alors que ces comptes sont exclus de la synthèse et remplacés par les sidecars. `listAllHoldings()` (`:778-790`) n'a pas non plus de filtre d'archivage.

**Impact**

Double lecture et confusion dans l'historique, flux bancaires gonflés, risque de réutilisation de transactions obsolètes.

**Recommandation**

Filtrer les comptes archivés par défaut, ou ajouter un paramètre explicite `include_archived`. Appliquer la même règle aux autres listings globaux.

---

#### DATA-19 — Le QR code BoursoBank ne se rafraîchit pas et coûte quadratiquement cher

**Sévérité : faible à moyenne (fonctionnel et performance) — statut : nouveau, introduit par `b58a0ce`**

**Constat**

1. `extractBoursoQrCode()` (`boursoSidecarService.js:1124-1141`) prétend retourner le dernier bloc, mais compare `current.length > best.length` (`:1133`, `:1137`) : à hauteur égale, il garde le **premier** bloc. Reproduction avec deux QR de même hauteur séparés par un log : la fonction retourne le premier. Lors d'un renouvellement de QR de même taille, `job.qrCode` n'est jamais remplacé (`:1184-1197`) : l'utilisateur voit un QR expiré.
2. `runBoursoCli()` transmet à `onOutput` le stdout **cumulé** (`:169-205`). À chaque chunk, `executeBoursoJob` relance `extractBoursoQrCode(text)` sur tout le texte déjà reçu (`:1184-1197`). Sur un gros export de transactions (plusieurs Mo), le coût devient quadratique.

**Recommandation**

1. Prendre le dernier bloc (`>=` ou parcours inversé) et mettre à jour `job.qrCode` dès qu'un nouveau bloc apparaît.
2. Limiter la détection à la phase d'authentification et analyser uniquement le nouveau chunk avec un petit buffer de lignes.
3. Ajouter un test avec deux QR successifs de même taille.

---

#### DATA-20 — Un co-owner ne voit ni snapshots ni valorisations immobilières

**Sévérité : faible (fonctionnel) — statut : nouveau**

**Constat**

`getAccount()` autorise un co-owner, et `listHoldings()`/`listOwnerships()` acceptent sa part, mais `listSnapshots()` (`mageRepository.js:736-761`) filtre strictement `user_id = ?`, et `listValuations()` (`:1333-1340`) filtre `p.user_id = ?`. La route `GET /accounts/:id` (`routes/mage.js:952-969`) passe le profil courant : un co-owner reçoit un historique de solde vide alors qu'il voit les positions et les parts.

**Recommandation**

Appliquer la même règle de visibilité (propriétaire ou part > 0) à `listSnapshots` et `listValuations`.

---

#### DATA-21 — Le statut `payload.status` partiel et les avertissements ne sont pas propagés

**Sévérité : moyenne (observabilité) — statut : nouveau, prolonge SID-23 et INT-02**

**Constat**

BNP (`bnpSidecarService.js:374-377`) et Fortuneo (`fortuneoSidecarService.js:465-472`) utilisent `payload.status` uniquement pour autoriser la réconciliation des comptes. Le statut du run et du résultat est ensuite calculé uniquement sur `errors.length` (`BNP :399-433`, `Fortuneo :494-528`). Un export avec `status: "partial"` et `errors: []` est donc enregistré et renvoyé en **succès**, et le job passe en `success`. Les tableaux `payload.warnings` ne sont lus nulle part, ni `truncated` Enable Banking (`enableBanking.js:589`, ignoré dans `syncService.js:313-326`).

**Recommandation**

1. Traiter `payload.status` non complet comme `partial`.
2. Agréger `warnings` et `truncated` dans les erreurs/avertissements du run.
3. Renvoyer `status: "partial"` et adapter les jobs et l'interface.

---

### 5.4 Recommandations groupées (DATA-07 à DATA-15, DATA-18, DATA-20)

- Ajouter une clé de réconciliation stable (ISIN prioritaire, puis ticker, puis nom normalisé) et un index unique adapté.
- Archiver le compte lié à un bien ou un prêt au lieu de le supprimer, et encadrer les suppressions dans une transaction SQL.
- Ajouter les FK/contrôles d'intégrité manquants au démarrage ou dans une migration.
- Utiliser le dernier taux connu avec date, ou exclure le compte du total et le signaler clairement ; ne jamais convertir silencieusement en 1:1.
- Déplacer le recalcul des prêts hors du `GET /overview`.
- Agréger les snapshots serveur en une courbe unique et autoriser les valeurs négatives.
- Passer le nettoyage des doublons en dry-run par défaut avec journal ; suivre les lignes consommées et vérifier le libellé.
- Réconcilier les runs `pending`/`running` au démarrage, contrôler les comptes `LOAN` orphelins.
- Filtrer les comptes archivés dans les listings de transactions et positions.
- Ajouter `updated_at`/`revision` et une file de rejeu pour l'épargne, et une résolution de conflit explicite.

---

## 6. Audit des trois sidecars bancaires

### 6.1 Flux nominal actuel

**BNP Paribas**

1. L'utilisateur saisit le numéro client (mémorisable) et le code secret à 6 chiffres (jamais stocké).
2. Le serveur crée un job, un répertoire privé `0700` et un `HOME` temporaire.
3. `bnp-direct` reçoit le code par `stdin`, écrit une demande MFA `0600`, attend la réponse.
4. L'interface soumet le code ou l'action ; le CLI produit un export JSON versionné `bnp-sidecar/export/v1`.
5. Le service importe comptes, transactions et snapshots, réconcilie les comptes, marque et archive les comptes Enable Banking BNP.

**BoursoBank**

1. L'utilisateur saisit l'identifiant client (mémorisable) et le mot de passe (jamais stocké).
2. Le serveur crée un job et un `HOME` temporaire ; `settings.json` est écrit en `0600`.
3. `bourso-cli` se connecte, peut demander une validation dans l'application mobile et afficher un QR code Unicode, puis écrit des comptes en Debug Rust, un résumé de trading JSON et des CSV.
4. Le service importe comptes, cash, positions et transactions, snapshots, réconcilie, marque et archive les comptes Enable Banking Bourso.
5. La réponse HTTP est immédiate (`202` + `jobId`) ; l'interface interroge le job et affiche le QR code quand il est détecté.

**Fortuneo**

1. L'utilisateur saisit l'identifiant (mémorisable) et le mot de passe (jamais stocké).
2. Le serveur crée un job, un répertoire privé `0700`.
3. `fortuneo-sidecar` reçoit le mot de passe par `stdin`, écrit une demande OTP `0600`, attend la réponse.
4. L'interface soumet le code SMS ; le CLI produit un export JSON versionné `fortuneo-sidecar/export/v1`.
5. Le service importe comptes, transactions, positions, cash, snapshots, réconcilie, marque et archive les comptes Enable Banking Fortuneo.

### 6.2 Contrôles de sécurité par sidecar

| Contrôle | BNP | BoursoBank | Fortuneo | Commentaire |
|---|---|---|---|---|
| Mot de passe hors `argv` | Oui (`stdin`) | Oui (fichier `0600`) | Oui (`stdin`) | Bourso transite par un fichier temporaire, supprimé en `finally` |
| Mot de passe hors environnement | Oui | Oui | Oui | |
| Mot de passe jamais stocké | Oui | Oui | Oui | Purge des anciennes valeurs au démarrage |
| Identifiant mémorisable | Oui | Oui | Oui | Coffre AES-256-GCM |
| Répertoire privé `0700` | Oui | Oui | Oui | |
| Fichiers MFA/OTP `0600` | Oui | Sans objet | Oui | |
| Protection contre les symlinks | Oui | Partielle (`settings.json`) | Oui | BNP/Fortuneo vérifient les fichiers de réponse |
| Nettoyage des secrets temporaires | Oui (`finally`) | Oui (`finally`) | Oui (`finally`) | Un crash brutal peut laisser des restes |
| Redaction des erreurs | Oui | Oui (mot de passe + identifiant) | Oui | Bourso renvoie parfois le `stderr` brut redacté |
| Allowlist d'environnement | Oui | **Partielle** : tout `BOURSO_*` hérité | Oui | Voir SID-25 |
| Limite de sortie | 10 Mo | 10 Mo | 10 Mo | |
| Timeout | 300 s (MFA 180 + 120) | 300 s | 300 s (OTP 180 + 120) | Aligné |
| Rate limiting credentials | Oui | Oui | Oui | 12 / 5 min / IP + profil |
| Garde de concurrence | Oui | Oui | Oui | Un job actif par profil et par banque |
| Validation du `connectionId` | Oui | Oui | Oui | Provider vérifié |
| CLI strictement lecture seule | Oui | **Non** (le CLI expose `trade`/`transfer`) | Oui | Le dashboard n'appelle que la lecture |
| QR code MFA | Sans objet | Oui, affiché en SVG React | Sans objet | Rendu sans `innerHTML`, mais sélection du dernier QR à corriger |

**Conclusion sécurité** : aucune exécution de commande arbitraire, aucun secret en `argv`, bon usage de `spawn` avec tableau d'arguments. Les écarts résiduels portent sur le runner Bourso, l'héritage `BOURSO_*` et la verbosité des erreurs Bourso.

### 6.3 Matrice de parité actuelle

| Critère | BNP Paribas | BoursoBank | Fortuneo | Alignement |
|---|---|---|---|---|
| **Contrat CLI** | JSON versionné `bnp-sidecar/export/v1` | Sortie Debug Rust + CSV + résumé JSON `bourso-sidecar/trading-summary/v1` | JSON versionné `fortuneo-sidecar/export/v1` | **Écart Bourso** |
| **Lecture seule** | Oui, par conception | Non : le CLI expose `trade` et `transfer` | Oui, par conception | Écart assumé |
| **Découverte du CLI** | `BNP_CLI_PATH`, workspace, `~/.local/bin`, `PATH` | `BOURSO_CLI_PATH`, workspace, `~/.local/bin`, `PATH` | `FORTUNEO_CLI_PATH`, workspace, `~/.local/bin`, `PATH` | Aligné |
| **Mode d'exécution** | Job asynchrone | Job asynchrone | Job asynchrone | Aligné |
| **Réponse API de démarrage** | `202` + `jobId` | `202` + `jobId` | `202` + `jobId` | Aligné |
| **Validation forte** | Broker de fichiers MFA (code ou action) | QR code / validation mobile détectés dans la sortie ; pas de broker de fichiers | Broker de fichiers OTP (SMS) | **Écart Bourso** |
| **Timeout par défaut** | 300 s | 300 s | 300 s | Aligné |
| **Annulation** | Oui (`DELETE` job + kill) | Oui (`DELETE` job + `AbortController`) | Oui (`DELETE` job + kill) | Aligné |
| **Identifiant mémorisé** | Numéro client | Identifiant client | Identifiant | Aligné |
| **Mot de passe mémorisé** | Non | Non | Non | Aligné |
| **Comptes importés** | Tous | Tous | Tous | Aligné |
| **Transactions importées** | Tous les comptes | Comptes `banking` uniquement, 50 pages max | Tous les comptes | **Écart Bourso** |
| **Positions importées** | Aucune (non exposées par le CLI) | Comptes de trading Bourso | Comptes `trading` et `insurance` | Écart structurel |
| **Liquidités** | Pas de `cash_balance` ; le solde porte la valeur | `cash_balance` réel du résumé ; `null` si échec | `cash_balance = solde − positions` | Divergence assumée ; bug Fortuneo si positions vides |
| **Priorité Enable Banking** | Oui | Oui | Oui | Aligné |
| **Suppression des positions obsolètes** | Sans objet | Oui, après résumé réussi | Oui, si la liste est présente | Aligné |
| **Archivage des comptes absents** | Oui, si export complet | Oui, si aucune erreur | Oui, si export complet | Aligné |
| **Snapshots de solde** | Oui, observés | Oui, observés | Oui, observés | **Aligné et vérifié en base** |
| **Erreurs par compte** | Oui, structurées | Oui, structurées (`step`) | Oui, structurées | Aligné |
| **Statut `partial` du run** | Oui | Oui | Oui | Aligné |
| **Sémantique de succès du job** | `success` même si partiel | `success` même si partiel | `success` même si partiel | **Écart commun** (SID-23) |
| **Propagation `payload.status`** | Partielle (réconciliation seulement) | Sans objet | Partielle (réconciliation seulement) | **Écart** (DATA-21) |
| **Rate limiting des credentials** | Oui | Oui | Oui | Aligné |
| **Garde de concurrence par profil** | Oui | Oui | Oui | Aligné |
| **Validation du `connectionId`** | Oui | Oui | Oui | Aligné |
| **UI de suivi** | Polling job + MFA | Polling job + QR / validation mobile | Polling job + OTP | **Aligné** (QR ajouté) |
| **Bannière CLI indisponible** | Oui | **Non** | Oui | **Écart Bourso** |
| **Affichage des erreurs partielles** | **Non** | Oui | **Non** | **Écart BNP/Fortuneo** |
| **Avertissements d'export** | `transactionsTruncated` seulement | Sans objet | Aucun `warnings` | **Écart** |
| **Tests d'intégration complets** | Oui | Oui | Oui | Aligné |

**Score d'alignement estimé** : BNP ↔ Fortuneo ≈ **95 %**. Bourso ↔ BNP/Fortuneo ≈ **80–82 %** (QR code et snapshots ajoutés ; restent le contrat de sortie, le MFA passif, la couverture transactions, l'UI partielle et le runner).

### 6.4 État des constats du 25 novembre et du 11 décembre

| ID | Sujet | Statut | Preuve |
|---|---|---|---|
| SID-01 | Cash Bourso non fiable | **Corrigé et observé** | `boursoSidecarService.js:779-842` ; cash du résumé, invariant vérifié sur le PEA ; 1 compte Bourso `EMPLOYEE_SAVINGS` reste à cash nul (`SID-27`) |
| SID-02 | Positions obsolètes non supprimées | **Corrigé** | Bourso `:907-922`, Fortuneo `:432-439` |
| SID-03 | Comptes obsolètes non archivés | **Corrigé (sidecars) / ouvert (EB)** | `sidecarReconciliation.js` appelé par les trois (`bnp:390`, `fortuneo:485`, `bourso:1063`) ; voir DATA-17 |
| SID-04 | Aucun snapshot sidecar | **Corrigé et observé** | 14 snapshots du 12/12 en base |
| SID-05 | Bourso synchrone/MFA incompatible | **Partiel** | Job, 300 s, annulation, QR code ; pas de broker de fichiers, MFA encore détecté par texte |
| SID-06 | Bourso sans priorité Enable Banking | **Corrigé** | `boursoSidecarService.js:1055` |
| SID-07 | Erreurs partielles Bourso silencieuses | **Corrigé** | `errors.push` par compte et par étape |
| SID-08 | Bourso sans rate limit/concurrence/validation | **Corrigé** | Routes dédiées ; `resolveBoursoConnection` ; limiteur credentials |
| SID-09 | Couverture transactions Bourso | **Ouvert** | `kind === "banking"` (`:930`), 50 pages max |
| SID-10 | Détection CLI Bourso restrictive | **Corrigé** | `resolveBoursoCliPath()` utilise `~/.local/bin` et `PATH` |
| SID-11 | Avertissements d'export ignorés | **Ouvert / partiel** | `payload.status` honoré pour la réconciliation ; `warnings` jamais lu ; `transactionsTruncated` seulement pour BNP |
| SID-12 | `EMPLOYEE_SAVINGS` non mappé | **Corrigé** | `sidecarFormat.js:37-43`, utilisé par les trois |
| SID-13 | Incohérences UI | **Partiel** | Bourso affiche les erreurs partielles ; BNP/Fortuneo annoncent un succès ; bannière Bourso absente |
| SID-14 | Couverture de tests déséquilibrée | **Amélioré** | 78 tests sidecar (BNP 9, BNP job 2, Bourso 29, Bourso job 3, Fortuneo 10, Fortuneo job 4, priorité 7, process 2, routes 12) ; trous ciblés (concurrence, UI partielle, QR) |
| SID-15 | Dérive documentaire | **Ouvert** | Voir OPS-19 |
| SID-16 | Mot de passe Bourso stocké par défaut | **Corrigé** | `PURGED_SECRET_KEYS`, purge au démarrage, formulaire sans mémorisation |
| SID-17 | Positions Fortuneo sans identifiant | **Partiel** | Extraction de ticker ajoutée (`fortuneoSidecarService.js:275-285`) ; 3 positions existantes toujours sans ISIN/ticker |
| SID-18 | Jobs en mémoire, runs non réconciliés | **Ouvert** | `Map` + TTL 15 min ; 7 runs `pending` |
| SID-19 | Synchronisation non incrémentale | **Ouvert** | `since` optionnel et vide par défaut |
| SID-20 | BNP sans positions | **Information** | Écart assumé, documenté |
| SID-21 | Parsing BoursoBank fragile | **Ouvert** | Comptes extraits d'une sortie Debug Rust par regex (`boursoSidecarService.js:261-294`) ; division par 100 si pas de point ; changement de format silencieux |
| SID-22 | Classification des comptes Bourso divergente | **Ouvert** | Repli `CHECKING` (`:703`), `kind === savings` avant libellés (`:679-701`), `assetClass: "EQUITY"` forcé (`:897`) |
| SID-23 | Un job « success » peut contenir un import partiel | **Ouvert** | `bnpSidecarService.js:679`, `fortuneoSidecarService.js:776`, `boursoSidecarService.js:1219` ; BNP/Fortuneo UI sans avertissement |
| SID-24 | Erreurs BoursoBank peu structurées | **Ouvert** | `runBoursoCli()` rejette `stderr || stdout || exit code` (`boursoSidecarService.js:226-229`) ; code générique `BOURSO_SYNC_ERROR` |
| SID-25 | Runner Bourso diverge du runner partagé | **Ouvert** | Runner propre (`:129-230`), pas de `windowsHide`, `BOURSO_*` entier transmis (`:114-127`) |
| SID-26 | UI Bourso sans bannière CLI indisponible | **Ouvert** | `boursoStatus.available` non testé (`ConnectionsTab.tsx:1726`, `:1910`) |
| SID-27 | Cash nul hérité non rattrapé | **Partiel** | 2 comptes `cash_balance = NULL` restants : 1 Bourso `EMPLOYEE_SAVINGS` et 1 Fortuneo `SECURITIES` ; PEA Bourso cohérent ; Fortuneo ne met pas le cash à jour si positions vides (`DATA-16`) |
| SID-28 | Avertissements d'export ignorés | **Ouvert** | `warnings` ignoré par les trois ; `truncated` Enable Banking ignoré ; statut `payload.status` non propagé (`DATA-21`) |

### 6.5 Constats détaillés

#### SID-21 — Le parsing BoursoBank est fragile

**Sévérité : moyenne à élevée (intégrité des données)**

Les comptes sont extraits d'une sortie Debug Rust par expression régulière (`boursoSidecarService.js:261-294`). Le solde est supposé être un entier de centimes : si la chaîne ne contient pas de point, elle est divisée par 100 (`:279-282`). Un changement de format du CLI, ou un solde entier exprimé en euros, produit des montants faux sans erreur. Les positions et le cash viennent d'un résumé JSON versionné (`bourso-sidecar/trading-summary/v1`), ce qui est plus sûr, mais les comptes et les transactions reposent sur du texte non contractuel.

**Recommandation** : faire exposer un export JSON versionné par `bourso-cli` comme BNP/Fortuneo ; à défaut, valider la plausibilité du solde (écart > 50 % par rapport au solde précédent) et ajouter un test de contrat versionné.

#### SID-23 — Un job « success » peut contenir un import partiel

**Sévérité : moyenne (observabilité et API)**

Les trois services terminent le job en `success` même lorsque `apply*Export()` a renvoyé des erreurs. Le run en base est bien `partial`, et `result.errors` contient les anomalies, mais `job.status` vaut `success` et `result.status` vaut `"OK"`. L'interface BNP et Fortuneo affiche une notification de succès sans regarder `result.errors` (`ConnectionsTab.tsx:291-305`, `:342-356`) ; seule Bourso vérifie `result.errors` (`:407-413`).

**Recommandation** : renvoyer `status: "partial"` dans le résultat et le job dès qu'une erreur est collectée ; afficher un avertissement dans les trois modales ; ajouter un test de contrat.

#### SID-25 — Le runner BoursoBank diverge du runner partagé

**Sévérité : faible (sécurité opérationnelle)**

Bourso conserve son propre runner (`boursoSidecarService.js:129-230`) : pas de `windowsHide`, pas de codes d'erreur structurés, `stderr` brut renvoyé. `buildBoursoEnv()` transmet toutes les variables `BOURSO_*` (`:114-127`) ; si l'exploitant définit `BOURSO_PASSWORD` dans l'environnement, il est hérité par le CLI. Les erreurs sont redactées du mot de passe et de l'identifiant, mais restent peu structurées.

**Recommandation** : faire utiliser `sidecarProcess.js` à Bourso, avec un callback de sortie pour la détection MFA/QR ; limiter `BOURSO_*` à une allowlist (`BOURSO_CLI_PATH`, `BOURSO_TIMEOUT_MS`, `BOURSO_MAX_OUTPUT_BYTES`) ; homogénéiser les codes d'erreur et la troncature.

#### SID-28 — Les avertissements d'export restent ignorés

**Sévérité : moyenne (observabilité)**

- BNP ne lit que `transactionsTruncated` (`bnpSidecarService.js:348-355`) ; le tableau `warnings` du schéma n'est pas exploité.
- Fortuneo ne lit jamais `payload.warnings` ni un éventuel `transactionsTruncated`.
- Enable Banking ignore `truncated` renvoyé par `fetchAllTransactions()` (`enableBanking.js:589`, `syncService.js:313-326`).
- Le statut `payload.status = "partial"` n'est pas propagé.

**Impact** : des données partielles sont présentées comme complètes ; les avertissements de pagination, de session ou de compte sont perdus.

**Recommandation** : agréger `warnings` dans le résultat et le run ; traiter `truncated` comme un statut `partial` ; afficher un indicateur « données partielles » dans l'interface.

### 6.6 Verdict de parité

| Question | Réponse |
|---|---|
| Même mode d'exécution ? | **Oui** : les trois en job asynchrone |
| Même validation forte ? | **Non** : brokers de fichiers BNP/Fortuneo, QR/validation mobile passive pour Bourso |
| Même politique de credentials ? | **Oui** : identifiant mémorisable, mot de passe jamais stocké |
| Même priorité sur Enable Banking ? | **Oui** |
| Même couverture des comptes ? | **Oui** |
| Même couverture des transactions ? | **Non** : Bourso limité aux comptes bancaires et à 50 pages |
| Même couverture des positions ? | **Non** : BNP aucune, Bourso trading Bourso, Fortuneo trading/assurance |
| Même gestion du cash ? | **Non** : trois modèles différents, assumés et documentés ; bug Fortuneo si positions vides |
| Même réconciliation des obsolètes ? | **Oui** pour les comptes et les positions |
| Même gestion des erreurs ? | **Oui côté serveur**, **non côté interface** (BNP/Fortuneo annoncent un succès) |
| Mêmes snapshots ? | **Oui et observés** : 14 snapshots le 12/12 |
| Même sécurité opérationnelle ? | **Presque** : runner Bourso et héritage `BOURSO_*` à aligner |
| Même expérience UI ? | **Non** : bannière CLI et affichage partiel différents ; QR Bourso désormais présent |

**Conclusion** : BNP et Fortuneo sont alignés. BoursoBank a comblé l'essentiel de son retard. Les écarts restants sont surtout des contrats de sortie, des détails d'interface et de robustesse du parsing, pas des défauts d'exécution arbitraire.

---

## 7. Intégrations externes

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| INT-01 | BoursoBank structurellement en retrait | Élevée | **Quasi corrigé** | QR code et snapshots ajoutés ; restent SID-21 à SID-26 |
| INT-02 | Erreurs partielles et avertissements ignorés | Moyenne à élevée | **Partiel** | `payload.status` honoré pour la réconciliation ; `warnings` et `truncated` ignorés (`DATA-21`) |
| INT-03 | Classification incomplète | Faible à moyenne | **Partiel** | `EMPLOYEE_SAVINGS` corrigé ; repli Bourso `CHECKING`, `assetClass` forcé |
| INT-04 | Une poussière Binance bloque toute la synchronisation | Moyenne à élevée | **Ouvert** | `cryptoService.js:389-402` exige une cotation pour tout actif > `0.00000001` avant le filtre à 5 centimes (`:415`) |
| INT-05 | EVM, Hyperliquid et Aptos sont « tout ou rien » | Moyenne | **Ouvert** | `cryptoService.js:508-519`, `:1030-1043` ; échec d'une chaîne = annulation de toute la synchro ; pas de retry/backoff |
| INT-06 | Stablecoins valorisés avec un plancher à 0,92 € | Moyenne | **Ouvert** | `cryptoService.js:35-41`, `:644-645` ; `eurUsdt = 1` si l'appel EUR/USDT échoue (`:277`) |
| INT-07 | Résolution ISIN non vérifiée et non cachée négativement | Moyenne | **Partiel** | Vérification par cours Yahoo (`marketData.js:489-499`) et cache positif (`:541-543`) ; pas de cache négatif, `currency: "EUR"` codé en dur (`:529`) |
| INT-08 | Valorisation immobilière sur une API Cerema de préproduction | Moyenne à élevée | **Ouvert** | `realEstate.js:13` : `apidf-preprod.cerema.fr`, non configurable |
| INT-09 | Sources de marché non contractuelles | Moyenne | **Ouvert (information)** | Yahoo Finance, OpenFIGI, CoinGecko, RPC publics, catalogue ETF statique |
| INT-10 | Jobs en mémoire et synchronisation non incrémentale | Faible | **Partiel** | Jobs `Map` + TTL ; `since` vide par défaut |
| INT-11 | Positions Fortuneo sans identifiant, BNP sans positions | Information à moyenne | **Ouvert** | 3 positions Fortuneo sans ISIN/ticker en base ; extraction de ticker non rétroactive ; BNP valorisé par solde |
| INT-12 | Le runner Bourso diverge du runner partagé | Faible | **Ouvert** | Voir SID-25 |
| INT-13 | Validation des adresses crypto incomplète | Faible | **Ouvert** | Seule l'adresse EVM est validée (`cryptoService.js:422-428`) ; Aptos (`:691`), Bitcoin (`:780`) et Hyperliquid (`:546-563`) insèrent la chaîne sans validation ni encodage. Hôtes fixes : pas de SSRF identifié, mais chemins inattendus possibles |

**Recommandations groupées (INT-02 à INT-13)** : propager `warnings` et `truncated` jusqu'au run et à l'interface ; ne conserver que les actifs Binance dont la valeur dépasse un seuil et mettre en quarantaine les actifs non cotés ; ajouter des retries avec backoff et un statut partiel par chaîne ; utiliser un taux stablecoin réel ou le dernier taux connu ; mettre en cache les échecs ISIN et vérifier nom/devise ; rendre l'URL Cerema configurable et ajouter un cache ; documenter les sources et leur date ; calculer une date de départ par défaut ; vérifier si les CLI peuvent fournir un ISIN/ticker ; valider les formats d'adresse crypto et encoder les segments d'URL.

---

## 8. Frontend et isolation des profils

### 8.1 Anciens constats UI-01 à UI-09

| ID | Sujet | Statut | Preuve / commentaire |
|---|---|---|---|
| **UI-01** | Identités et banques codées en dur | **Ouvert** | `AccountsTab.tsx:150` classe tout compte de Sophie en BNP (`account.userId === "Sophie"`, `delporte`) ; foyer implicite et poches nominatives dans `savingsStorage.ts:28-29`, `:140-198` ; défauts `"Romain"` dans `UserContext.tsx:120-125` et de nombreux utilitaires |
| **UI-02** | Couche API fragmentée et erreurs avalées | **Ouvert** | `mageApi.ts` couvre `/api/mage` sans timeout/abort ; 11 autres modules appellent `fetch` directement ; `Dashboard.tsx:279-283` et de nombreux services transforment une panne en `[]`, `null`, `false` |
| **UI-03** | Session expirée non gérée globalement | **Ouvert** | Vérification serveur au démarrage et au changement de `currentUser` seulement (`UserContext.tsx:142-177`) ; aucun intercepteur 401/403 ni contrôle au retour de visibilité |
| **UI-04** | Bundle monolithique et pages très volumineuses | **Ouvert** | Build : 1 chunk JS de 1 258,59 kB ; `SavingsStrategy.tsx` 4 647 lignes, `Dashboard.tsx` 3 717, `BudgetTricount.tsx` 3 114, `AccountsTab.tsx` et `ConnectionsTab.tsx` 2 076 chacun ; 97 occurrences de `any` |
| **UI-05** | Accessibilité des modales et des contrôles | **Partiel** | La modale partagée gère `Échap` et un bouton `Fermer` avec `aria-label` (`shared.tsx:274-310`) mais sans `role="dialog"` ni piège de focus ; `AuthModal` a `role="dialog"` mais sans `aria-labelledby`, piège de focus ni `Échap` ; boutons œil sans `aria-label` et `tabIndex={-1}` |
| **UI-06** | Mode discret cosmétique et global | **Ouvert** | `formatMoney` masque les chiffres au rendu (`CurrencyContext.tsx:105-113`) ; montants toujours dans l'état React, le DOM, les réponses et `localStorage` ; préférences globales |
| **UI-07** | Code mort et legacy | **Partiel** | Références `portfolio*` supprimées du code ; fausses clés de purge (`tricount_`, `savings_monthly_`, `savings_goals_`) toujours présentes (`storage.ts:156-165`) ; titres « Conseiller IA » persistants (`AIAnalysis.tsx:576`, `:799`, `:853` ; `Settings.tsx:745`) |
| **UI-08** | URL tierces dans `href` et `src` | **Partiel** | `rel="noopener noreferrer"` ajouté sur le lien OpenSea (`NFTCard.tsx:103-107`) ; `permalink` toujours non validé ; logos `account.logo`, `nft.logo`, `connection.logo` rendus sans validation de schéma (`AccountsTab.tsx:852`, `:1897`, `ConnectionsTab.tsx:119`) |
| **UI-09** | Synchronisation d'épargne sur le mauvais profil et écrasement local | **Ouvert** | Voir détail ci-dessous |

#### UI-09 / DATA-15 — Épargne : synchronisation non multi-profil

**Sévérité : élevée — statut : ouvert**

- `syncSavingsWithDatabase(userId = "Romain")` est appelée sans argument au chargement du module (`savingsStorage.ts:707-711`). Aucune page ne la rappelle avec `currentUser` : pour le second profil, la synchronisation serveur ne se déclenche pas correctement, et pour le premier elle part avant l'authentification.
- La stratégie est écrasée par le serveur sans comparaison de date (`:661-700`) ; les stratégies mensuelles sont stockées sous une clé globale `mage_monthly_savings_strategies` (`:549`).
- `saveSavingsStrategy()` propage la stratégie dans les clés locales des deux personnes du foyer dès que le mode couple est actif (`:519-534`).
- `getSavingsStrategy()` va chercher la stratégie d'un autre profil local si la clé du profil courant est absente (`:324-339`).
- `saveSavingsStrategyForMonth()` écrit dans la carte mensuelle globale puis pousse avec `userId` (`:755-766`).

**Impact** : stratégies mensuelles et configuration du foyer partagées entre profils sur un même navigateur ; stratégie serveur du second profil non récupérée ; modifications locales écrasées sans comparaison.

**Recommandation** : namespacer les stratégies mensuelles par profil ; supprimer la propagation automatique vers les clés d'autres noms ; supprimer l'appel automatique global et déclencher la synchronisation depuis `UserContext` après déverrouillage avec `currentUser` ; ajouter `updated_at`/`revision` et une résolution de conflit explicite ; ajouter une file de rejeu. Faire de même pour `userSettings.ts`, dont la synchronisation automatique ne tourne qu'une fois au démarrage (`:212-217`) et où le local écrase toujours le serveur (`:194-196`).

---

### 8.2 Nouveaux constats frontend

#### FE-01 — La répartition par propriétaire n'est appliquée qu'à une partie de la synthèse

**Sévérité : moyenne — statut : nouveau**

**Constat**

Le commit `88ef4a4` a ajouté `ownerShareRatio()` et l'applique dans `Dashboard.tsx:645-715` (cash d'investissement, comptes courants, épargne, crypto par propriétaire), `:807-808` (positions) et `:841-847` (classes d'actifs). En revanche, les agrégats historiques restent sur les soldes entiers :

- liquidités et investissements : `cashSummary` et `investmentSummary` sont calculés sur le solde complet (`Dashboard.tsx:333-401`), utilisés par `bankCash`, `investmentValue`, `totalInvestmentsAll` et `totalGainLoss` (`:631-632`, `:724-732`) ;
- crypto : `cryptoTotalValue` est la somme des soldes complets (`:623-628`) et les enveloppes crypto utilisent le solde complet (`:1055-1080`) ;
- enveloppes et total brut : `envelopes` et `grossAssetsTotal` ne pondèrent pas par la part (`:901-1119`) ;
- total de la liste des comptes : `AccountsTab.tsx:662-671` ;
- patrimoine net : `Dashboard.tsx:719-723` prend `overview.perOwner[currentUser]`, encore faussé par le reliquat serveur (`DATA-06`).

Enfin, l'interface n'encadre pas les mutations de parts : `isManaged` ne couvre que les prêts et l'immobilier (`AccountsTab.tsx:832`), les boutons « Modifier » et « Parts » sont affichés pour tout compte (`:984-989`), et la modale accepte n'importe quel nom de propriétaire (`:1698-1707`, `:1730-1739`).

**Impact** : un co-owner peut voir 100 % d'un compte partagé dans certaines cartes alors que le patrimoine net affiche sa part ; les pourcentages de répartition et le total brut ne reposent pas sur la même base ; un co-owner peut ouvrir la modale de parts et tenter de réécrire la répartition.

**Recommandation** : appliquer `ownerShareRatio()` à tous les agrégats ; corriger le reliquat côté serveur ; restreindre les boutons « Modifier »/« Parts » au propriétaire ; valider `ownerName` contre les profils/foyer côté serveur.

---

#### FE-02 — Données du profil précédent conservées pendant ou après une bascule

**Sévérité : moyenne à élevée — statut : nouveau**

**Constat**

- `App.tsx:70-77` rend `<AuthModal />` en surcouche mais continue de monter toutes les routes. Quand `isLocked` passe à `true` (`UserContext.tsx:230-237`), les pages restent montées avec leur état et leur DOM : les montants restent présents derrière la modale.
- `Dashboard.tsx:275-290` charge les données en parallèle et n'affecte `overview` que si la réponse est truthy ; aucun `setOverview(null)` au début, aucun `AbortController`, aucune vérification que `currentUser` n'a pas changé pendant la requête. Les callbacks dépendent de `currentUser` (`:422`) mais les réponses en vol ne sont pas annulées.

**Impact** : données du profil précédent visibles brièvement ou durablement après une bascule, notamment si la requête échoue ou revient en retard ; en cas de verrouillage, les montants restent dans le DOM et accessibles par lecteur d'écran ou outils du navigateur.

**Recommandation** : ne monter les routes que si `isUnlocked` est vrai, ou démonter l'arbre avec une `key={currentUser}` ; vider les états au changement de profil ; ajouter `AbortController` et un jeton de requête ; tester une bascule avec réponse retardée.

---

#### FE-03 — Contexte IA : placements oubliés et stratégie mensuelle ignorée

**Sévérité : faible à moyenne — statut : nouveau**

**Constat**

- `aiContext.ts:822-828` : `buildSavingsRealContext(_userId)` ignore le profil et filtre les placements par `isPlacementPocket(undefined)`. Or `isPlacementPocket()` retourne `false` quand la poche est `undefined`. Seules les dépenses avec `nature === "placement"` sont comptées ; celles classées « placement » uniquement par leur poche sont ignorées. Même défaut dans l'aperçu (`:1131-1134`).
- `buildStrategyContext(userId, monthKey)` charge `getSavingsStrategy(userId)` (`:618`) au lieu de `getSavingsStrategyForMonth(monthKey, userId)`, alors que le contexte budget du même mois utilise la stratégie mensuelle.

**Impact** : montants de placements transmis à Gemini et affichés dans l'aperçu sous-évalués ; stratégie analysée pas forcément celle du mois sélectionné.

**Recommandation** : résoudre la poche via `strategy.pockets.find(...)` avant `isPlacementPocket`, utiliser `isPlacementPocket(pocket) || expense.nature === "placement"`, passer la stratégie mensuelle et isoler les données par profil.

---

#### FE-04 — QR code BoursoBank : rendu sûr mais parseur strict et non testé côté UI

**Sévérité : information/faible — statut : nouveau**

`ConnectionsTab.tsx:139-183` convertit la chaîne Unicode en `<path>` SVG via React, sans `innerHTML` ni HTML injecté : pas de risque XSS direct. En revanche, le parseur ne gère que `█`, `▀`, `▄` ; toute autre représentation (ANSI, espaces supplémentaires, caractères alternatifs) produit un QR vide ou déformé sans message. Le tableau `modules` n'a pas de borne de taille. Aucun test frontend ne couvre `BoursoQrCode` (les tests QR sont côté backend).

**Recommandation** : valider format et longueur, borner la taille, ajouter un test de rendu et un message d'erreur si le QR n'est pas exploitable.

---

#### FE-05 — Résidus de renommage MAGE

**Sévérité : information — statut : nouveau**

Le nom « Portfolio » n'apparaît plus dans `src` ni `index.html`. En revanche, la navigation affiche « Mage » (`Sidebar.tsx:62`) alors que la page garde « Conseiller IA » (`AIAnalysis.tsx:576`, `:799`, `:853`) et les paramètres « IA & Conseiller Financier » (`Settings.tsx:745`). C'est cosmétique mais visible.

---

## 9. API et backend

### 9.1 Anciens constats API-01 à API-04

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| API-01 | Sémantique de succès ambiguë | Moyenne | **Ouvert** | `POST /connections/:id/sync` (`syncService.js:351-364`) et les jobs sidecar renvoient `status: "OK"`/`success` alors que le run est `partial` et que `errors` n'est pas vide |
| API-02 | Troncature silencieuse des listes | Faible à moyenne | **Ouvert** | `GET /transactions` limite par défaut 2 000, max 10 000 (`routes/mage.js:1165-1185`), sans total ni curseur |
| API-03 | Corps JSON de 10 Mo sans limite par route | Faible | **Ouvert** | `express.json({ limit: "10mb" })` global (`server.js:285-289`) ; seules auth et CSP ont 64 Ko ; Gemini vérifie 2 Mo applicativement |
| API-04 | Inventaire des routes et contrats inégaux | Moyenne | **Ouvert** | 91 déclarations de routes ; pas d'OpenAPI ni de versionnement ; validation, limiteurs et formats d'erreur hétérogènes |

### 9.2 API-04 — Inventaire simplifié

| Groupe de routes | Auth | Validation | Limiteur | Erreur |
|---|---|---|---|---|
| `/auth/*` | Public (session pour change-password) | `validateUsername`, longueur mot de passe | `authLimiter`, `authIpLimiter`, `statusLimiter` | 400/401/403 |
| `/secrets/*` | Session | Allowlist `SECRET_KEYS` | `secretLimiter` 30/min | 400 |
| `/accounts*` | Session **contournable (SEC-21)** | Types, montants, `oneOf` | **Aucun** | 400/404/409 |
| `/accounts/:id/ownership` | Session **contournable** | `normalizeShares` | **Aucun** | 400/404 |
| `/transactions*` | Session **contournable** | Dates, montants, limite | **Aucun** | 400/404 |
| `/connections/*` | Session (+ admin pour settings) | Chaînes, URL, PEM | **Aucun** | 400/403/404/409 |
| `/sidecar/*` | Session **contournable** | Formats stricts | `sidecarCredentialLimiter`, `sidecarMfaLimiter` | 400/404/409/428 |
| `/properties*`, `/loans*` | Session **contournable** | Champ par champ | **Aucun** | 400/404/409 |
| `/market/*` | Session **contournable** | Tickers, ISIN | `marketLimiter` sur `etherscan`/`coingecko` seulement | 400/422/502 |
| `/crypto/*` | Session **contournable** | Adresses partielles | **Aucun** | 400/502 |
| `/ai/gemini` | Session | Modèle, payload 2 Mo | `aiLimiter` 20/min | 400/413/502/504 |
| `/api/database/*` | Session **contournable** | Partielle | **Aucun** | 400/404/500 |
| `/api/binance/account`, `/api/opensea/*` | Session **contournable** | Faible | **Aucun** | 400/500 |

### 9.3 API-05 — Validation incomplète de `PATCH /loans/:id`

**Sévérité : faible à moyenne — statut : nouveau**

**Constat**

À la création, `annual_rate` est borné à 30 % (`routes/mage.js:2164`) et le capital doit être strictement positif (`:2146-2148`). En modification, la boucle des champs numériques accepte n'importe quelle valeur ≥ 0 (`:2218-2232`) ; `principal: 0` et un `monthly_payment` inférieur aux intérêts sont acceptés. Ensuite `syncLoanAccount()` est appelé dans un `try/catch` silencieux (`:2244-2253`), donc une mensualité inférieure aux intérêts peut créer un amortissement négatif (`loans.js:90-105`) ou laisser le compte lié incohérent. `file_fees` est stocké mais absent du calcul de coût total.

**Recommandation** : réutiliser la validation de création sur `PATCH` (max 30 %, cohérence mensualité/intérêts), signaler un amortissement négatif, ne pas masquer les erreurs de recalcul, et documenter `file_fees`.

### 9.4 Recommandations API

1. Publier un `docs/api.md` aligné ou un schéma OpenAPI, unifier `{ error, code, details? }`, ajouter les limiteurs sur les écritures et les appels externes.
2. Renvoyer `status: "partial"` et un tableau `errors` toujours présent.
3. Ajouter `total`, `hasMore` et un curseur aux listes tronquées.
4. Réduire la limite JSON globale à 1 Mo et réserver 10 Mo à l'import CSV.
5. Corriger SEC-21 : aucune route `/api` ne doit dépendre d'un test de préfixe sensible à la casse.

---

## 10. Tests, exploitation et documentation

### 10.1 Vérifications exécutées

| Vérification | Résultat exact |
|---|---|
| `npm test` | **339/339 passés**, 27 fichiers, 12,01 s, exit 0 |
| `npm run type-check` | **OK**, exit 0 |
| `npm run lint` | **0 erreur**, 27 avertissements, exit 0 |
| `npm audit --omit=dev` | **3 vulnérabilités** : `react-router` high, `react-router-dom` moderate, `semver` moderate |
| `npm run build` | **OK**, exit 0 ; JS 1 258,59 kB (1 261 062 octets), CSS 75,64 kB, un seul chunk ; avertissement Vite > 500 kB |
| Base | `integrity_check=ok`, `foreign_key_check=0`, 27 tables, 2 170 880 octets, `user_version=0` |
| Git | Arbre avec deux éléments non suivis préexistants (`audit/audit-2026-12-11-...md`, `branding/`) ; aucun fichier de code modifié par l'audit |

### 10.2 Anciens constats OPS-01 à OPS-13

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| OPS-01 | La suite de tests n'est pas déterministe | Moyenne à élevée | **Corrigé en apparence** | 339/339, 27 fichiers, 12,01 s ; `threads: false` (`vitest.config.ts:11`) ; masque les problèmes de concurrence, aucun test de double synchronisation |
| OPS-02 | Le type-check ne couvre pas le backend | Moyenne | **Ouvert** | `tsconfig.json` n'inclut que `src` ; les 31 modules serveur JS ne sont pas typés |
| OPS-03 | Aucune CI et pas de seuil de couverture | Moyenne | **Ouvert** | Pas de `.github/` ; couverture limitée à `src/utils` et `database.js` ; aucun seuil |
| OPS-04 | Vulnérabilités de dépendances | Moyenne | **Ouvert** | Voir détail ci-dessous : 3 vulnérabilités, dont `react-router` high |
| OPS-05 | Exploitation : pas de rotation des logs, limites ni sauvegarde planifiée | Faible à moyenne | **Ouvert** | Compose sans `logging`, sans limites CPU/mémoire, sans healthcheck Caddy ; `BACKUP_DIR` non défini ; pas de cron livré |
| OPS-06 | Dérive documentaire | Moyenne | **Ouvert** | Voir OPS-19 |
| OPS-07 | Documentation de déploiement de qualité | Information | **Positif** | Guide Caddy/Tailscale/Cloudflare, secrets, permissions, sauvegardes/restauration détaillés |
| OPS-08 | `npm start` n'est pas un démarrage de production | Moyenne | **Ouvert** | `package.json:12-13` : `npm start` lance Vite dev + `node --watch` ; `README.md:215` recommande `NODE_ENV=production npm start` ; `start:prod` existe mais n'est pas cité |
| OPS-09 | Node 18 annoncé, `.env` silencieusement ignoré | Faible | **Ouvert** | README, `docs/installation.md:7`, `docs/architecture.md:51` annoncent Node 18+ ; `process.loadEnvFile` exige Node 20.12+ et est ignoré avec garde (`server.js:36-39`) ; pas de champ `engines` |
| OPS-10 | La sauvegarde ne contient pas la clé de chiffrement | Information | **Ouvert (documenté)** | `data/.mage-secret` et `data/.mage-session-secret` non inclus ; documenté dans `docs/deployment.md:319-325` ; pas de script `--with-keys` |
| OPS-11 | `.env.example` incomplet | Faible | **Partiel** | `MAGE_SECRET_KEY` présent dans `.env.example` ; manquent `MAGE_SESSION_SECRET`, `INSEE_API_KEY`, `TRUST_PROXY`, `CORS_ORIGINS` (0 occurrence dans `.env.example`) |
| OPS-12 | Couverture de tests sidecar | Faible | **Partiel** | 339 tests ; trous : `warnings`, interface partielle BNP/Fortuneo, limiteur BNP/Fortuneo, double synchro, QR rafraîchi |
| OPS-13 | Aucune gestion de version du schéma | Moyenne | **Ouvert** | `PRAGMA user_version=0` ; `initializeMageSchema()` crée et ajoute des colonnes de façon additive sans migrations ordonnées ni sauvegarde automatique |

#### OPS-04 — Détail des vulnérabilités de dépendances

| Paquet | Sévérité | Problème | Correctif |
|---|---|---|---|
| `react-router` | **high** | Open redirect via `<Link>`/`useNavigate`, injection de constructeur SSR, ReDoS | `react-router-dom@7.18.8`, changement majeur |
| `react-router-dom` | moderate | Dépend de la version vulnérable de `react-router` | idem |
| `semver` | moderate | ReDoS dans l'analyse de plages | `npm audit fix` sans casse attendue |

L'application est une SPA, donc l'exposition de `react-router` est limitée, mais non nulle. L'outillage reste ancien : Vite 4.5.14, Vitest 0.34.6, ESLint 8.57.0.

---

### 10.3 Nouveaux constats d'exploitation et de migration

#### OPS-14 — La migration vers MAGE casse une installation existante

**Sévérité : moyenne à élevée (migration/données) — statut : nouveau**

**Constat**

Le commit `08270b0` renomme sans compatibilité ni migration :

- base par défaut `portfolio.db` → `mage.db` (`src/utils/database/database.js:13-14`) ;
- clé AES `data/.portfolio-secret` / `PORTFOLIO_SECRET_KEY` → `data/.mage-secret` / `MAGE_SECRET_KEY` (`server/lib/secrets.js:14`, `:25`) ;
- clé session `data/.portfolio-session-secret` / `PORTFOLIO_SESSION_SECRET` → `data/.mage-session-secret` / `MAGE_SESSION_SECRET` (`server/lib/session.js:16`, `:24`) ;
- cookie `portfolio_session` → `mage_session` (`server/lib/session.js:13`) ;
- routes `/api/portfolio/*` → `/api/mage/*` (`server.js:228-242`, `:1356`) ;
- sauvegardes `portfolio-backup-*` → `mage-backup-*` (`scripts/backup-database.js:36`).

Aucun fallback, alias ou script de migration n'existe. Le workspace actuel a déjà migré manuellement ses fichiers (`mage.db`, `data/.mage-*`), mais rien ne couvre ce chemin pour une autre instance ou une copie de sauvegarde.

**Impact**

1. Sans `DATABASE_PATH`, l'application crée une base **vide** `mage.db`.
2. Avec l'ancienne clé AES ou l'ancienne variable d'environnement, les secrets chiffrés deviennent **illisibles**.
3. Les anciennes routes, l'ancien cookie, les anciennes sauvegardes et les anciens miroirs ne sont plus reconnus.

**Recommandation**

1. Écrire et documenter un script de migration `Portfolio-Dashboard → MAGE` : détecter `portfolio.db` si `mage.db` est absent, copier la base avec sauvegarde préalable, reprendre les clés `.portfolio-*`, convertir les noms de sauvegardes.
2. Ajouter une section « Mise à jour depuis Portfolio-Dashboard » dans `docs/deployment.md` et `docs/operations.md`.
3. Tester la migration sur une copie de base et une copie de `data/`.

---

#### OPS-15 — La migration `localStorage` a été supprimée

**Sévérité : moyenne à élevée (données locales/confidentialité) — statut : nouveau**

**Constat**

Le commit `08270b0` avait ajouté dans `index.html` une migration `portfolio_*` → `mage_*` (localStorage + sessionStorage). Le commit `193c67f` l'a supprimée ; `index.html:17-27` ne lit plus que `mage_theme`. Tous les modules utilisent désormais `mage_*`.

**Impact**

Les anciennes clés `portfolio_theme`, `portfolio_current_user`, `portfolio_users`, `portfolio_tricount_*`, `portfolio_savings_*`, conversations IA et préférences sont orphelines : l'utilisateur perd son thème, son profil courant et ses données locales après mise à jour. Les anciennes copies restent en clair dans le navigateur et ne sont pas couvertes par `deleteUserData()` (`storage.ts:156-165`).

**Recommandation**

Remettre une migration ponctuelle et versionnée (module JS plutôt qu'inline), ou un bouton/script de migration, puis purger les anciennes clés. Corriger en même temps la liste de purge de SEC-03.

---

#### OPS-16 — Les anciennes sauvegardes échappent à la rétention et à la purge de profil

**Sévérité : moyenne (confidentialité) — statut : nouveau**

**Constat**

Les expressions régulières ne reconnaissent que le préfixe `mage-` :

- `scripts/backup-retention.js:12` : `/^mage-(?:backup|before-restore)-.+\.db$/` ;
- `server/services/userDataService.js:33` : même regex.

Toute sauvegarde `portfolio-backup-*.db` / `portfolio-before-restore-*.db` antérieure à la migration n'est donc jamais supprimée par la rétention, ni purgée lors de la suppression d'un profil. De plus, `hardenDataPermissions()` ne durcit que les fichiers `.json` et `.mage*` (`server.js:417-424`), pas d'éventuels `.portfolio*`.

**Recommandation**

Accepter temporairement les deux préfixes dans les regex, ajouter un script de conversion des noms, durcir les permissions des anciens fichiers, et documenter la purge des copies externes.

---

#### OPS-17 — Configuration Enable Banking : variable documentée non lue et URL non HTTPS acceptée

**Sévérité : faible à moyenne (configuration) — statut : nouveau**

**Constat**

- `docs/configuration.md:80` annonce `ENABLEBANKING_APP_ID` comme « ancien nom accepté ». Le code lit `ENABLEBANKING_APPLICATION_ID` (non documenté) puis `ENABLE_BANKING_APP_ID`, jamais `ENABLEBANKING_APP_ID` (`enableBanking.js:275-277`). Un utilisateur qui suit la doc avec l'ancien nom obtient « Enable Banking non configuré ».
- La route `PUT /connections/settings` ne vérifie que `new URL(redirectUri)` (`routes/mage.js:1440-1472`), sans imposer HTTPS en production, alors que la doc l'exige.
- `docs/installation.md:121` affirme que la configuration enregistrée dans l'interface prévaut sur l'environnement, contrairement au code (`enableBanking.js:260-295`) et à `docs/configuration.md:13`.

**Recommandation** : accepter `ENABLEBANKING_APP_ID` ou corriger la doc ; imposer HTTPS sur `redirectUri` en production ; harmoniser l'ordre de priorité documentaire.

---

#### OPS-18 — Docker et Caddy : secrets surexposés, sauvegardes hors volume

**Sévérité : faible à moyenne (exploitation) — statut : nouveau**

**Constat**

- `docker-compose.yml:49-50` passe **tout** `.env.production` au conteneur Caddy. Caddy n'a besoin que de `APP_DOMAIN` ; en l'état il reçoit aussi `BASIC_AUTH_*`, `AUTH_SETUP_TOKEN`, voire `MAGE_SECRET_KEY`/`MAGE_SESSION_SECRET`.
- `BACKUP_DIR` n'est pas défini pour le service `app` : `npm run db:backup` dans le conteneur écrit dans `/app/backups`, **hors volume** (`scripts/backup-database.js:19-21`). La documentation donne la parade (`-e BACKUP_DIR=/app/data/backups`) mais le défaut reste piégeux.
- Pas de `logging` (rotation), pas de limites CPU/mémoire, pas de healthcheck Caddy, pas de `read_only`/`no-new-privileges`.
- `server.js:417` durcit `process.cwd()/backups` en dur, pas un `BACKUP_DIR` personnalisé.

**Recommandation** : ne passer à Caddy qu'une variable `APP_DOMAIN` ; définir `BACKUP_DIR=/app/data/backups` dans Compose ; ajouter rotation des logs et limites de ressources ; durcir les permissions sur `BACKUP_DIR` ; ajouter un healthcheck Caddy.

#### OPS-19 — Dérive documentaire multiple

**Sévérité : moyenne — statut : ouvert**

| Document | Écart vérifié |
|---|---|
| `docs/installation.md:68` | `APP_URL` par défaut annoncé `http://localhost:3001` ; code et `.env.example:48` : `https://localhost:5173` |
| `docs/installation.md:108` | URL de callback `/api/mage/banking/eb/callback` ; réelle : `/api/mage/connections/enable-banking/callback` |
| `docs/installation.md:134` | « L'application refuse les versions antérieures » de `bourso-cli` ; le code marque seulement le run `partial` |
| `docs/installation.md:150-151` | Anciens noms `BNP_DIRECT_PATH`/`FORTUNEO_SIDECAR_PATH` au lieu des noms canoniques `BNP_CLI_PATH`/`FORTUNEO_CLI_PATH` |
| `docs/installation.md:162` | « Les identifiants bancaires ne sont pas stockés » : les identifiants clients sont mémorisés chiffrés |
| `docs/architecture.md:107` | `POST /api/mage/auth/login` ; route réelle : `POST /api/mage/auth/verify` |
| `docs/architecture.md:190` | « Les erreurs des fournisseurs sont normalisées » ; le gestionnaire renvoie `error.message` + `error.details` en 5xx (`routes/mage.js:2593-2596`) |
| `docs/api.md:594-603` | Forme de `/fx/rates` (`base/rates/missing`) fausse ; le code renvoie `base/target/eur_usd/usd_eur/source/timestamp` (`routes/mage.js:2566-2573`) et un repli `1.08` si les deux sources échouent |
| `docs/api.md:729` et `docs/security.md:156` | « Marché 120/min » : seuls `etherscan` et `coingecko` ont `marketLimiter` ; `/market/quote`, `/market/search`, `/market/resolve-isin`, `/market/refresh`, `/crypto/*`, `/fx/rates` n'en ont pas |
| `docs/features/marche-crypto.md:169` et `docs/troubleshooting.md:252` | Synchro EVM « partielle » avec résultats conservés ; le code annule toute la synchro si une chaîne échoue (`cryptoService.js:508-519`) |
| `docs/security.md:236` | Annonce 2 vulnérabilités ; `npm audit --omit=dev` en montre 3 (ajout `semver`) |
| `README.md:183`, `:215`, `:281` | Node 18+ alors que `.env` est ignoré sur Node 18 ; `NODE_ENV=production npm start` lance Vite/`--watch` ; « 333 tests » au lieu de 339 |
| `docs/development.md:52`, `:66`, `:193`, `:245` | Dossiers `src/hooks/` et `server/providers/` inexistants ; « 333 tests / 26 fichiers » au lieu de 339/27 |
| `docs/features/banques.md:232` | Liste `partial` comme statut de job possible ; les jobs ne prennent jamais ce statut |
| `docs/deployment.md:300` | Annonce le callback OAuth public ; Basic le bloque (SEC-06) |

**Recommandation** : corriger ces passages, ajouter une vérification doc/contrat en CI (au moins sur les routes et variables citées), et remplacer les chiffres figés par un renvoi à `npm test` / `npm audit`.

---

## 11. Ré-vérification des constats précédents

### 11.1 Audit du 11 décembre 2026

#### Sécurité

| ID | Sujet | Statut | Preuve / commentaire |
|---|---|---|---|
| SEC-01 | Co-owner peut réécrire les parts et le compte | **Ouvert** | `mageRepository.js:231-240`, `:286-322`, `:1480-1504` ; aucune part en base |
| SEC-02 | Tricount non multi-profil | **Ouvert** | `tricountStorage.ts:93-135`, `:299-304`, `:388-455`, `:535-542` |
| SEC-03 | Données en clair et purge incomplète | **Partiel** | `storage.ts:156-165` |
| SEC-04 | Foyer Romain/Sophie implicite | **Partiel** | `database.js:605-612` ; consentement des profils personnalisés conservé |
| SEC-05 | Logout sans révocation | **Ouvert** | `session.js:60-77`, `routes/mage.js:525-531` ; vérifié |
| SEC-06 | Callback OAuth derrière Basic | **Ouvert** | `server.js:170-198` |
| SEC-07 | Sécurité dépendante de `NODE_ENV`/`HOST` | **Partiel** | setup fermé en production ; `npm start` et `HOST=0.0.0.0` restent |
| SEC-08 | CSP permissive et Report-Only | **Ouvert** | `securityHeaders.js:19-23`, `:33-36` |
| SEC-09 | Erreurs 500 avec message interne | **Ouvert** | `routes/mage.js:2579-2597` |
| SEC-10 | Rate limiting et verrou de sync incomplets | **Partiel** | sidecars couverts ; écritures et Enable Banking non |
| SEC-11 | CORS localhost avec credentials | **Ouvert** | `server.js:68-85` |
| SEC-12 | Basic sans limiteur | **Ouvert** | `server.js:170-198` |
| SEC-13 | `trust proxy` par défaut | **Ouvert** | `server.js:52-59` |
| SEC-14 | Pas de `no-store` sur les réponses financières | **Ouvert** | seul `/auth` pose `no-store` |
| SEC-15 | IA tout activé par défaut | **Ouvert** | `aiContext.ts:76-85` |
| SEC-16 | Paramètres OpenSea non encodés | **Ouvert** | `server.js:523`, `:563`, `:604` |
| SEC-17 | Fichiers de test avec valeurs en clair | **Ouvert (hors dépôt)** | fichiers toujours présents en `0644`, non suivis |
| SEC-18 | Énumération via `/auth/status` | **Ouvert** | `routes/mage.js:402-428` |
| SEC-19 | Routes Bourso legacy | **Corrigé** | supprimées |
| SEC-20 | Fallback `resolveRequestUserId` | **Ouvert, critique via SEC-21** | `session.js:230-241` |
| SEC-21 | Contournement auth par casse d'URL | **Nouveau, critique** | voir chapitre 4 |
| SEC-22 à SEC-27 | Stats globales, suppression sans réauth, logs, limiteur, réglages, `/api/test` | **Nouveaux** | voir chapitre 4 |

#### Données, intégrations et sidecars

| ID | Sujet | Statut | Preuve / commentaire |
|---|---|---|---|
| DATA-01 | Cash Bourso non fiable | **Corrigé et observé (réserve SID-27)** | invariant vérifié sur le PEA ; 1 compte Bourso `EMPLOYEE_SAVINGS` reste à cash nul |
| DATA-02 | Positions obsolètes non supprimées | **Corrigé** | Bourso/Fortuneo |
| DATA-03 | Comptes obsolètes non archivés | **Partiel** | sidecars OK ; Enable Banking non (`DATA-17`) |
| DATA-04 | Aucun snapshot sidecar | **Corrigé et observé** | 14 snapshots du 12/12 |
| DATA-05 | Solde absent = zéro | **Ouvert** | Enable Banking `:555`, BNP `:305`, Fortuneo `:365` |
| DATA-06 | Reliquat au lecteur | **Ouvert** | `mageRepository.js:1676-1677` |
| DATA-07 | Unicité des positions par ticker | **Ouvert** | `mageSchema.js:124-126` |
| DATA-08 | Suppression du compte lié | **Ouvert** | `mageRepository.js:1280-1292`, `:1439-1450` |
| DATA-09 | Intégrité relationnelle incomplète | **Ouvert** | pas de FK `connection_id`, pas de `user_id` sur les parts |
| DATA-10 | Devise sans taux en 1:1 | **Ouvert** | `mageRepository.js:1608-1616` ; 2 comptes `XXX` |
| DATA-11 | `GET /overview` écrit | **Ouvert** | `routes/mage.js:815-823` |
| DATA-12 | Historique client-only | **Ouvert** | `wealthHistory.ts:35`, `:66` |
| DATA-13 | Nettoyage des doublons destructeur | **Ouvert** | `mageRepository.js:500-660` |
| DATA-14 | Runs et comptes miroirs | **Partiel** | 7 `pending`, 1 `LOAN` orphelin |
| DATA-15 | Épargne écrasée sans comparaison | **Ouvert** | `savingsStorage.ts:661-700` |
| DATA-16 à DATA-21 | Cash Fortuneo, archivage EB, transactions archivées, QR, co-owner snapshots, `payload.status` | **Nouveaux** | voir chapitre 5 |
| INT-01 | Bourso en retrait | **Quasi corrigé** | QR code ajouté |
| INT-02 | Avertissements ignorés | **Partiel** | `warnings`/`truncated` non lus |
| INT-03 | Classification incomplète | **Partiel** | repli Bourso `CHECKING` |
| INT-04 | Poussière Binance | **Ouvert** | `cryptoService.js:389-402` |
| INT-05 | Crypto tout-ou-rien | **Ouvert** | `cryptoService.js:508-519` |
| INT-06 | Stablecoin à 0,92 € / 1:1 | **Ouvert** | `cryptoService.js:35-41`, `:277`, `:644-645` |
| INT-07 | Résolution ISIN | **Partiel** | vérification cours ajoutée, pas de cache négatif |
| INT-08 | Cerema préproduction | **Ouvert** | `realEstate.js:13` |
| INT-09 | Sources non contractuelles | **Ouvert (info)** | Yahoo, OpenFIGI, RPC publics |
| INT-10 | Jobs mémoire, sync non incrémentale | **Partiel** | `since` vide par défaut |
| INT-11 | Positions sans identifiant | **Ouvert** | 3 positions Fortuneo ; ticker non rétroactif |
| INT-12 | Runner Bourso divergent | **Ouvert** | SID-25 |
| INT-13 | Validation adresses crypto | **Nouveau** | Aptos/Bitcoin/Hyperliquid non validés/encodés |

#### Frontend, API et exploitation

| ID | Sujet | Statut | Preuve / commentaire |
|---|---|---|---|
| UI-01 | Identités et banques codées en dur | **Ouvert** | `AccountsTab.tsx:150` ; foyer/poches nominatives |
| UI-02 | Client API fragmenté | **Ouvert** | 11 modules `fetch` hors `mageApi.ts` |
| UI-03 | 401 non global | **Ouvert** | `UserContext.tsx:142-177` |
| UI-04 | Bundle et pages géantes | **Ouvert** | 1 258,59 kB, 4 647 lignes |
| UI-05 | Accessibilité | **Partiel** | `Échap` ajouté à la modale partagée ; autres manques |
| UI-06 | Mode discret cosmétique | **Ouvert** | `CurrencyContext.tsx:105-113` |
| UI-07 | Code mort | **Partiel** | `portfolio*` supprimé ; fausses clés de purge et titres IA |
| UI-08 | URL tierces non validées | **Partiel** | `rel` ajouté ; schémas non validés |
| UI-09 | Épargne mauvais profil / écrasement | **Ouvert** | `savingsStorage.ts:549-711` |
| FE-01 à FE-05 | Partage propriétaire partiel, fuite d'état, IA, QR UI, renommage | **Nouveaux** | voir chapitre 8 |
| API-01 | Sémantique de succès ambiguë | **Ouvert** | `status: "OK"` + erreurs |
| API-02 | Troncature silencieuse | **Ouvert** | `GET /transactions` |
| API-03 | JSON 10 Mo | **Ouvert** | `server.js:285-289` |
| API-04 | Contrats inégaux | **Ouvert** | 91 routes, pas d'OpenAPI |
| API-05 | Validation `PATCH /loans` | **Nouveau** | voir chapitre 9 |
| OPS-01 | Suite non déterministe | **Corrigé en apparence** | 339/339, `threads: false` |
| OPS-02 | Serveur non typé | **Ouvert** | `tsconfig.json` |
| OPS-03 | Pas de CI ni seuil | **Ouvert** | pas de `.github/` |
| OPS-04 | Vulnérabilités dépendances | **Ouvert** | 3 vulnérabilités |
| OPS-05 | Exploitation | **Ouvert** | logs, limites, cron, `BACKUP_DIR` |
| OPS-06 | Dérive documentaire | **Ouvert** | OPS-19 |
| OPS-07 | Doc de déploiement | **Positif** | toujours valable |
| OPS-08 | `npm start` pas prod | **Ouvert** | `README.md:215` |
| OPS-09 | Node 18 / `.env` ignoré | **Ouvert** | `process.loadEnvFile` |
| OPS-10 | Clé absente des sauvegardes | **Ouvert (documenté)** | `data/.mage-secret` |
| OPS-11 | `.env.example` incomplet | **Partiel** | 4 variables manquantes |
| OPS-12 | Couverture sidecar | **Partiel** | trous ciblés |
| OPS-13 | Pas de version de schéma | **Ouvert** | `user_version=0` |
| OPS-14 à OPS-19 | Migration MAGE, localStorage, anciennes sauvegardes, Enable Banking, Docker/Caddy, doc | **Nouveaux** | voir chapitre 10 |

### 11.2 Audit du 25 novembre 2026 (sidecars)

Voir la table du chapitre 6.4 : 10 constats corrigés (dont 2 observés en base), 4 partiels, 6 ouverts, 1 information, et 8 constats du 11 décembre reclassés.

---

## 12. Plan de remédiation recommandé

### Phase 0 — Critique et isolation (à faire avant toute exposition)

1. **SEC-21** : activer le routage sensible à la casse, rendre `resolveUserId`/`resolveRequestUserId`/`bodyUserId`/`queryUserId` fail-closed, retirer `/api/test` des routes publiques, ajouter les tests `/API`, `/Api` en GET et POST.
2. **SEC-01** : réserver les mutations de compte, parts et positions au propriétaire ; valider `ownerName` contre les profils/foyer.
3. **SEC-02 / UI-09** : rendre le profil obligatoire dans Tricount et Épargne, namespacer les clés, sérialiser POST/DELETE, déclencher la synchro après déverrouillage, ajouter `updated_at` et tombstones.
4. **SEC-03 / OPS-15** : corriger la purge de profil, rétablir une migration `localStorage` versionnée, purger les anciennes clés.
5. **DATA-06** : utiliser `distributeValue(..., account.userId)` dans `getOverview`.
6. **DATA-05 / DATA-16** : ne jamais écrire 0 pour un solde absent ; recalculer le cash Fortuneo même avec `positions: []`.
7. **DATA-19** : corriger la sélection du dernier QR Bourso et le parsing incrémental.
8. **SEC-23** : exiger une confirmation (mot de passe ou jeton) avant suppression de profil.

### Phase 1 — Durcissement réseau et déploiement

9. **SEC-05** : révocation réelle au logout et expiration d'inactivité.
10. **SEC-06** : callback OAuth hors Basic, ou documenter et tester le parcours.
11. **SEC-07 / SEC-11 / SEC-12 / SEC-13** : sécurité indépendante de `NODE_ENV`, CORS localhost en développement uniquement, limiteur Basic, `TRUST_PROXY` explicite.
12. **SEC-08 / SEC-09 / SEC-14** : CSP hash/nonce puis `enforce`, erreurs 5xx génériques, `Cache-Control: no-store` sur les API financières.
13. **SEC-10 / SEC-16 / SEC-22 / SEC-25** : limiteurs et verrous de synchronisation, timeouts, encodage OpenSea, stats par profil, plafond du limiteur mémoire.
14. **OPS-14 / OPS-16** : script de migration MAGE et prise en charge temporaire des anciens préfixes de sauvegarde.
15. **OPS-18** : `BACKUP_DIR` dans Compose, Caddy limité à `APP_DOMAIN`, rotation des logs, limites de ressources.

### Phase 2 — Intégrité et parité des sidecars

16. **DATA-17 / DATA-18** : archiver les comptes Enable Banking absents ; filtrer les comptes archivés dans les listings.
17. **DATA-21 / SID-23 / SID-28 / INT-02** : propager `partial`, `warnings` et `truncated` ; afficher les erreurs partielles BNP/Fortuneo.
18. **SID-21 / SID-24 / SID-25** : export JSON versionné Bourso ou validation de plausibilité, codes d'erreur stables, runner partagé et allowlist `BOURSO_*`.
19. **SID-22 / SID-26 / SID-27** : repli `OTHER`, ordre de classification, bannière CLI Bourso, backfill cash nul.
20. **SID-09 / SID-19** : couverture transactions Bourso, pagination documentée, synchronisation incrémentale.
21. **DATA-07 à DATA-15** : clé de réconciliation stable, archivage plutôt que suppression, FX réel, GET sans écriture, historique serveur, dry-run des doublons, réconciliation des runs.

### Phase 3 — Frontend, intégrations et qualité

22. **FE-01 / FE-02** : appliquer la part de propriété à tous les agrégats, démonter les routes au verrouillage, `AbortController`, reset au changement de profil.
23. **FE-03 / FE-04 / UI-01 / UI-08** : corriger le contexte IA, valider les URL, dériver la banque du provider, tester le QR.
24. **UI-02 / UI-03 / UI-04 / UI-05 / UI-06** : client API unique avec timeout et intercepteur 401, découpage du bundle, accessibilité des modales, préférences par profil.
25. **INT-04 à INT-08 / INT-13** : seuils de poussière, retries RPC, taux stablecoin réel, cache ISIN, endpoint Cerema de production, validation des adresses crypto.
26. **API-02 / API-03 / API-05** : pagination, limite JSON par route, validation `PATCH /loans`.
27. **OPS-02 à OPS-13, OPS-17, OPS-19** : typage du serveur, CI, dépendances, exploitation, `.env.example`, doc.
28. **OPS-13** : introduire `PRAGMA user_version` et des migrations ordonnées avec sauvegarde automatique.

---

## 13. Checklist « le projet est-il prêt ? »

| Question | Réponse |
|---|---|
| Peut-on l'exposer sur Internet ? | **Non en l'état.** SEC-21 permet à toute personne détenant les identifiants Basic partagés de lire et modifier les données de n'importe quel profil sans son mot de passe. Corriger SEC-21 d'abord, puis SEC-01/05/06/09/10. |
| Les données bancaires sont-elles bien protégées ? | **Oui pour les secrets** : coffre AES-256-GCM, aucun mot de passe bancaire stocké, sidecars sandboxés. La base et les sauvegardes restent en clair sur disque. |
| Les chiffres du patrimoine sont-ils fiables ? | **Partiellement** : snapshots corrigés et PEA Bourso cohérent ; 2 comptes à cash nul, soldes absents à zéro, cash Fortuneo obsolète, reliquat de propriété et FX 1:1 restent. |
| Les profils sont-ils isolés ? | **Non** : SEC-21 casse l'isolation côté serveur ; Tricount/Épargne ne sont pas isolés côté frontend. |
| Les parts de propriété sont-elles sûres ? | **Non** : un co-owner peut réécrire les parts et modifier le compte. Aucune part n'existe aujourd'hui. |
| Les trois sidecars sont-ils équivalents ? | **Presque** : BNP/Fortuneo ≈ 95 %, Bourso ≈ 80–82 %. QR code et snapshots ajoutés ; restent le contrat de sortie, le MFA passif, les transactions limitées et l'UI. |
| Les sauvegardes sont-elles sûres ? | **Oui sur le fond (revue de code ; script non réexécuté pendant cet audit)**, à condition de sauvegarder aussi `data/.mage-secret` et `data/.mage-session-secret`, et de définir `BACKUP_DIR=/app/data/backups` en Docker. Les anciens préfixes `portfolio-` ne sont pas purgés. |
| L'IA respecte-t-elle la vie privée ? | **Le mécanisme existe**, mais les 8 catégories sont activées par défaut et les conversations restent en clair dans `localStorage`. |
| Les tests sont-ils verts ? | **Oui (339/339)**, suite séquentielle stable. Pas de CI ; les cas SEC-21, co-owner et cash Fortuneo ne sont pas couverts. |
| Les dépendances sont-elles à jour ? | **Non** : 3 vulnérabilités, dont `react-router` high. |
| La migration MAGE est-elle sûre ? | **Non** : aucune migration de base, clés, cookie, sauvegardes ou `localStorage`. |
| La base est-elle intègre ? | **Oui structurellement** (`integrity_check=ok`, 0 FK, 0 orphelin de transaction), avec des anomalies de cycle de vie (1 compte `LOAN` orphelin, 7 runs `pending`, 326 transactions archivées exposées). |

---

## 14. Points à confirmer avec le produit

1. **Correction SEC-21** : confirmer la priorité immédiate et la stratégie (routage sensible à la casse + résolution fail-closed).
2. **Parts de propriété** : un co-owner doit-il pouvoir modifier les parts et le compte, ou seulement consulter ?
3. **Tricount** : le budget est-il volontairement partagé au niveau du navigateur, ou chaque profil doit-il avoir ses propres clés ?
4. **Foyer Romain/Sophie** : le couple historique doit-il rester implicite, ou faut-il un consentement explicite comme pour les profils personnalisés ?
5. **Migration MAGE** : faut-il conserver une compatibilité ascendante (fallback `portfolio.*`, routes alias, cookie, sauvegardes) ou fournir un script unique de migration ?
6. **Comptes/positions absents** : archivage automatique ou conservation historique avec statut `stale` ?
7. **Snapshots sidecar** : fréquence souhaitée (par run, par jour, par compte) ? Les 14 snapshots du 12/12 confirment le bon fonctionnement.
8. **IA** : les catégories doivent-elles être désactivées par défaut ? Les conversations doivent-elles être conservées ?
9. **Historique de patrimoine** : doit-il devenir serveur pour être multi-appareils ?
10. **Cerema** : l'endpoint de préproduction est-il intentionnel ? Existe-t-il un endpoint de production accessible ?
11. **Stablecoins** : le plancher à 0,92 € et le repli 1:1 sont-ils une politique produit ou une approximation temporaire ?
12. **React Router** : migration v7 planifiée ou mitigation des redirections ouvertes ?
13. **Bourso** : QR code désormais affiché ; faut-il aussi un broker de fichiers, un export JSON versionné, ou accepter le parsing Debug Rust avec validation de plausibilité ?
14. **Fortuneo** : confirmer que `cash_balance = solde − positions` doit être recalculé même quand toutes les positions sont vendues.

---

## 15. Annexes

### 15.1 Fichiers inspectés

**Serveur** : `server.js`, `server/connectors/enableBanking.js`, `server/connectors/types.js`, `server/db/mageSchema.js`, `server/lib/admin.js`, `rateLimit.js`, `secrets.js`, `securityHeaders.js`, `session.js`, `setupAuth.js`, `validate.js`, `server/routes/mage.js`, `server/services/authService.js`, `bnpSidecarService.js`, `boursoSidecarService.js`, `cryptoService.js`, `csvImportService.js`, `etfService.js`, `fortuneoSidecarService.js`, `loans.js`, `marketData.js`, `ownership.js`, `mageRepository.js`, `realEstate.js`, `sidecarFormat.js`, `sidecarPriority.js`, `sidecarProcess.js`, `sidecarReconciliation.js`, `syncService.js`, `transactions.js`, `userDataService.js`, `userSecretsService.js`, `src/utils/database/database.js`, `init.js`.

**Frontend** : `src/App.tsx`, `main.tsx`, `index.html`, contextes (`UserContext`, `CurrencyContext`), pages (`Dashboard`, `Patrimoine`, `BudgetTricount`, `Savings`, `SavingsStrategy`, `Market`, `AIAnalysis`, `Settings`, `Strategy`), composants (`AuthModal`, `Sidebar`, `TopHeader`, `RichText`, `WalletCard`, `WalletForm`, `SavingsProjectionPanel`, `MarketClock`, `NFTCard`, `ErrorBoundary`, `CashflowSpaghetti`, `MageBrand`, composants `patrimoine/*`), services (`mageApi`), utils (`aiContext`, `aiTools`, `apiBase`, `bankCategorizerAI`, `binanceService`, `blockchainService`, `cryptoDatabase`, `csv`, `csvAnalytics`, `csvParserOptimized`, `databaseService`, `geminiAI`, `openSeaService`, `passwordStrength`, `richText`, `savingsStorage`, `storage`, `theme`, `themeToggle`, `tricountStorage`, `userSettings`, `walletTypes`, `wealthHistory`, `ownershipShare`), types.

**Tests** : `ai-advisor`, `auth-security`, `bnp-sidecar`, `bnp-sidecar-job`, `bourso-sidecar`, `bourso-sidecar-job`, `csv-import`, `currency-context`, `database-layer`, `etf-lookthrough`, `fortuneo-sidecar`, `fortuneo-sidecar-job`, `mage-api`, `mage-enable-banking`, `mage-unit`, `ownership-share`, `p0-regressions`, `security-hardening`, `server-api`, `sidecar-priority`, `sidecar-process`, `sidecar-routes`, `storage-flows`, `transaction-cleanup`, `tricount-settlement`, `utils-unit`, `wealth-history`, `global-setup`, `helpers`, `setup`, `shims`.

**Configuration/documentation** : `package.json`, `package-lock.json`, `vitest.config.ts`, `vite.config.ts`, `tsconfig.json`, `.eslintrc.cjs`, `.gitignore`, `.dockerignore`, `.env.example`, `.env.production.example`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `start.sh`, `docs/*`, `secrets/README.md`, `scripts/backup-database.js`, `backup-retention.js`, `prune-backups.js`, `prepare-docker-data.js`, `restore-database.js`, `README.md`, audits du 25/11, 07/12 et 11/12.

### 15.2 Commandes exécutées

```bash
npm test
npm run type-check
npm run lint
npm audit --omit=dev
npm run build
node --input-type=module   # agrégats readonly sur copie /tmp de mage.db (+ WAL/SHM)
curl ...                   # instance temporaire /tmp sur port 3199, base et secrets de test
git log --since='2026-12-11' --date=iso --pretty=format:'%h %ad %s'
git diff --stat 06fde3b..HEAD
git status --short
```

### 15.3 Glossaire

| Terme | Définition |
|---|---|
| **Sidecar** | CLI local qui se connecte directement à la banque et exporte les données |
| **Enable Banking** | Agrégation bancaire DSP2 utilisée comme source alternative |
| **MFA/OTP** | Validation forte par SMS, application ou code à usage unique |
| **Holding** | Position d'investissement |
| **Snapshot** | Relevé de solde daté utilisé pour l'historique de patrimoine |
| **Priorité sidecar** | Remplacement des comptes Enable Banking d'une banque par ceux du sidecar |
| **Réconciliation** | Suppression ou archivage des entités absentes du dernier export |
| **Fail-open** | En cas d'absence de session, accepter une valeur fournie par le client |
| **Fail-closed** | En cas d'absence de session, refuser la requête |

---

## 16. Conclusion

MAGE reste un projet **sérieux, riche et globalement bien conçu**, avec une vraie culture de sécurité sur ses fondations : scrypt, sessions signées, coffre AES-256-GCM, sidecars sandboxés, sauvegardes contrôlées par revue de code (script non réexécuté pendant cet audit), suppression de profil complète, documentation de déploiement de qualité. Les correctifs du 12 décembre sont réels : les snapshots sidecar existent enfin, le cash du PEA Bourso est cohérent (2 comptes restent toutefois à cash nul), le QR code Bourso est affiché et la synthèse commence à tenir compte des parts de propriété.

Mais **l'audit du 17 décembre change de niveau de risque** : le contournement d'authentification `SEC-21` permet de lire et modifier n'importe quel profil sans session, y compris avec les seuls identifiants HTTP Basic partagés. Tant que ce point n'est pas corrigé, l'isolation multi-profil n'est pas assurée et l'instance ne doit pas être exposée sur Internet.

Les priorités immédiates sont claires :

1. **Corriger SEC-21** (routage sensible à la casse + résolution fail-closed + tests `/API`, `/Api`).
2. **Restreindre les mutations au propriétaire** (SEC-01) et **réparer l'isolation Tricount/Épargne** (SEC-02/UI-09).
3. **Fiabiliser les soldes** : jamais de 0 pour un solde absent, recalcul du cash Fortuneo même sans positions, reliquat de propriété au bon propriétaire (DATA-05/06/16).
4. **Corriger la purge locale et la migration MAGE** : clés réellement utilisées, migration `localStorage`, script de migration base/clés/sauvegardes (SEC-03, OPS-14/15/16).
5. **Durcir le déploiement** : session révocable, callback OAuth, erreurs 5xx génériques, CORS localhost, CSP, limiteurs et verrous, `BACKUP_DIR` Docker (SEC-05 à SEC-14, OPS-18).
6. **Rendre les imports partiels visibles** dans les trois sidecars et l'API (SID-23/SID-28, DATA-21).
7. **Corriger les régressions QR et documentation**, puis ajouter une CI et typer le serveur.

Une fois ces points traités, MAGE pourra passer d'un bon outil personnel à un outil fiable pour un foyer, avec une isolation nette entre les profils et une comptabilité patrimoniale défendable.

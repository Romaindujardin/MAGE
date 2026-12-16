# Audit complet — sécurité, données, fonctions et réseau

**MAGE · état des lieux général**

| | |
|---|---|
| **Date de l'audit** | 7 décembre 2026 |
| **Objet** | État des lieux complet : sécurité, isolation des profils, intégrité des données, intégrations bancaires, réseau, frontend, tests et exploitation |
| **Périmètre** | `server.js`, 30 fichiers serveur, 59 fichiers frontend, 28 fichiers de tests, scripts de sauvegarde/restauration, Docker/Caddy, documentation et base SQLite |
| **Version auditée** | Commit `fad532b` — dernier commit de code `d0686f8` |
| **Nature** | Audit documentaire et vérification empirique sur une copie ouverte en lecture seule de la base |
| **Modifications de code** | **Aucune.** Seul ce rapport a été créé. |

---

## 1. Synthèse exécutive

**Le projet est mature, riche et sérieusement pensé pour un usage self-hosted. Sa sécurité d'intrusion est nettement au-dessus de la moyenne des projets personnels, mais son isolation multi-profil et son intégrité patrimoniale ne sont pas encore au niveau de ses ambitions.**

Les fondations sont solides : mots de passe hachés en scrypt avec sel et égalisation de timing, sessions signées HMAC en cookie `HttpOnly`/`SameSite=Lax`, secrets chiffrés en AES-256-GCM, jeton de création de profil, rate limiting sur les routes sensibles, protection CSRF par contrôle d'`Origin`, requêtes SQL paramétrées, CLI lancés sans shell et sans secret en `argv`, sauvegardes SQLite vérifiées, suppression de profil transactionnelle avec `secure_delete` et `VACUUM`. **Aucune exécution de commande arbitraire, aucune injection SQL exploitable, aucune traversée de chemin et aucun sink XSS direct n'ont été identifiés.**

Les risques principaux ne sont donc pas des vulnérabilités critiques de type prise de contrôle à distance. Ce sont des **risques d'isolation entre profils, d'intégrité financière et de configuration de déploiement** :

1. **Le Tricount n'est pas réellement multi-profil.** Plusieurs écritures utilisent `"Romain"` par défaut au lieu du profil actif (`tricountStorage.ts:256-262`, `:285`, `:319`, `:343`, `:439`). Pour Sophie, les sauvegardes partent avec `userId=Romain` et sont rejetées par le serveur en `403 USER_MISMATCH` ; les suppressions peuvent réapparaître au prochain sync. Les clés `localStorage` sont globales, sans suffixe de profil.
2. **Un co-owner peut réécrire les parts et modifier le compte.** `PUT /accounts/:id/ownership` et `PATCH /accounts/:id` s'appuient sur `getAccount()`, qui autorise un simple détenteur de part, puis `normalizeShares()` accepte n'importe quel nom de propriétaire (`routes/mage.js:1387-1393`, `mageRepository.js:1479-1505`, `ownership.js:12-53`). Un co-owner peut donc s'attribuer 100 %, partager le compte avec un tiers ou archiver le compte.
3. **Les défauts d'intégrité des sidecars sont toujours ouverts.** Cash BoursoBank non fiable, positions vendues jamais supprimées, comptes clôturés jamais archivés, aucun snapshot de solde sidecar. La base le confirme : 0 snapshot BNP/Bourso/Fortuneo, 1 325 transactions Bourso sur un seul compte, 3 positions sans ISIN ni ticker. L'audit du 25 novembre reste applicable dans son intégralité.
4. **Le reliquat de propriété est attribué au lecteur, pas au propriétaire.** Dans `getOverview()`, si les parts totalisent moins de 100 %, le complément va à `userId` — le profil qui consulte — au lieu de `account.userId` (`mageRepository.js:1663-1675`). Sophie voit donc 100 % d'un compte que Romain détient à 50 %.
5. **La sécurité par défaut dépend de `NODE_ENV`.** `npm start` ne définit pas `NODE_ENV=production` : sans jeton, `/auth/setup` est ouvert et Basic Auth n'est pas obligatoire. `HOST` vaut `127.0.0.1` par défaut, ce qui protège le cas local, mais `HOST=0.0.0.0` sans Docker expose une instance où un visiteur peut créer le profil manquant du foyer.
6. **Le callback OAuth Enable Banking reste derrière HTTP Basic Auth** quand `REQUIRE_AUTH=true` (`server.js:171-199`, `:239`). Un retour bancaire sur un appareil qui ne rejoue pas les identifiants Basic peut recevoir `401`.
7. **La suite de tests est non déterministe.** Lors de cet audit, deux exécutions ont donné 279/281 (échecs `storage-flows`), la dernière 281/281. La cause est la même que le point 1 : une poussée concurrente étiquetée `Romain` entre en conflit avec le profil du test. `npm test` n'est donc pas utilisable tel quel comme gate CI.
8. **Le conseiller IA envoie tout par défaut.** Les huit catégories de contexte sont activées (`aiContext.ts:75-84`) et les conversations sont conservées en `localStorage` (`AIAnalysis.tsx:90-125`), alors que la documentation met en avant un choix explicite de l'utilisateur.

### Chiffres clés

| Indicateur | Valeur |
|---|---:|
| Fichiers serveur | 30 |
| Fichiers frontend TS/TSX | 59 |
| Fichiers de tests | 28 |
| Lignes de code analysées | ≈ 46 900 |
| Tests | 281, 24 fichiers |
| Dernière exécution `npm test` | **281/281**, 32,7 s |
| Exécutions observées en échec | **279/281** (`storage-flows`) |
| `npm run type-check` | OK (mais `src/` seulement) |
| `npm run lint` | 0 erreur, 27 avertissements |
| `npm audit --omit=dev` | 2 vulnérabilités (1 high, 1 moderate) |
| Base SQLite | 27 tables, 1,68 Mo, `integrity_check=ok`, 0 violation FK |
| Comptes | 24 (6 BNP, 4 Bourso, 4 Fortuneo, 3 Enable Banking archivés, 6 EVM, 1 CSV) |
| Transactions | 2 163 |
| Positions | 20 |
| Snapshots | 16 (9 Enable Banking, 6 crypto, 1 CSV, **0 sidecar**) |
| Sync runs | 45 (29 succès, 9 erreurs, **7 pending**) |

### Verdict par domaine

| Domaine | Verdict |
|---|---|
| Authentification | **Bon** |
| Autorisation multi-profil | **Moyen à faible** (parts de propriété, Tricount) |
| Secrets et chiffrement | **Bon** (Bourso password par défaut excepté) |
| Surface HTTP et réseau | **Bon**, avec des angles morts de rate limiting |
| Sidecars BNP/Fortuneo | **Bon** |
| Sidecar BoursoBank | **Faible à moyen** |
| Intégrité patrimoniale | **Moyen** |
| Budget et épargne | **Moyen** (isolation locale à corriger) |
| Immobilier, prêts, marché, crypto | **Moyen à bon** |
| Sauvegardes et restauration | **Très bon** |
| Tests et CI | **Moyen** (suite instable, pas de CI, serveur non typé) |
| Documentation | **Moyen** (déploiement excellent, parité sidecar et vie privée à corriger) |

---

## 2. Méthodologie

L'audit a combiné cinq sources :

1. **Lecture intégrale des couches structurantes** : `server.js`, `server/routes/mage.js`, `server/lib/*`, `server/db/mageSchema.js`, `server/services/*`, les scripts de sauvegarde/restauration et les configurations.
2. **Revue par domaine des 59 fichiers frontend** : pages, composants patrimoine, contextes, client API, stockages locaux, contexte IA, services crypto et marché. Les pages très volumineuses (`SavingsStrategy.tsx` 4 647 lignes, `Dashboard.tsx` 3 529, `BudgetTricount.tsx` 2 831) ont fait l'objet d'une revue ciblée sur les flux critiques.
3. **Recherche systématique de motifs à risque** : `localStorage`, `dangerouslySetInnerHTML`, `innerHTML`, `eval`, concaténation SQL, `spawn`, `exec`, `fetch`, `console.*`, secrets, `userId`, autorisations.
4. **Vérification empirique** : copie de `mage.db` + `-wal` + `-shm` dans `/tmp`, ouverture en `readonly`, `integrity_check`, `foreign_key_check`, agrégats par provider et contrôles d'orphelins. Aucun libellé de compte, solde, IBAN, position, identifiant ou secret n'est reproduit dans ce rapport.
5. **Exécution des vérifications** : `npm test`, `npm run type-check`, `npm run lint`, `npm audit --omit=dev`.

**Limites :**

- Aucun appel bancaire réel, aucune session sidecar live, aucun parcours OAuth Enable Banking réel.
- Aucun build Docker ni test navigateur de bout en bout.
- `.env.production.example` a été bloqué par l'outil de lecture (famille `.env`) : son contenu exact n'a pas été vérifié ; les variables sont analysées via `docker-compose.yml`, `server.js` et `docs/deployment.md`.
- Les tests écrivent uniquement dans `.test-tmp` ; la base personnelle n'a été ouverte qu'en lecture seule sur copie.
- La base représente l'état observé au 7 décembre 2026 ; les runs `pending` et l'absence de snapshots sidecar peuvent évoluer.

---

## 3. Architecture et flux

### 3.1 Vue d'ensemble

```text
Navigateur (React 18 + Vite, TypeScript)
        │ HTTPS, cookie HttpOnly
        ▼
Express 5 (server.js + /api/mage)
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

Déploiement recommandé : un seul serveur, Express sert `dist/` et l'API sur la même origine, Caddy assure TLS Let's Encrypt. Docker publie uniquement `127.0.0.1:3001`.

### 3.2 Modules serveur

| Fichier | Rôle |
|---|---|
| `server.js` | Bootstrap Express, sécurité HTTP, Basic Auth, CORS, sessions, routes legacy, proxys Binance/OpenSea, CLI Bourso historique |
| `server/routes/mage.js` | Toutes les routes `/api/mage/*` : auth, secrets, comptes, transactions, positions, connexions, sidecars, immobilier, prêts, marché, crypto, IA |
| `server/db/mageSchema.js` | Schéma additif : comptes, connecteurs, transactions, positions, snapshots, runs, immobilier, prêts, parts, cache prix, credentials, secrets |
| `server/services/mageRepository.js` | Persistance et agrégation du patrimoine |
| `server/services/syncService.js` | Orchestration Enable Banking et `syncAll` |
| `server/connectors/enableBanking.js` | JWT RS256, sessions, comptes, transactions |
| `server/services/bnpSidecarService.js` | Job BNP, MFA par fichiers privés |
| `server/services/boursoSidecarService.js` | Synchronisation Bourso synchrone, comptes/positions/transactions |
| `server/services/fortuneoSidecarService.js` | Job Fortuneo, OTP SMS, positions |
| `server/services/sidecarProcess.js` | Exécution contrôlée des CLI, timeout, limite de sortie, redaction |
| `server/services/sidecarPriority.js` | Priorité sidecar sur Enable Banking |
| `server/services/userSecretsService.js` | Coffre AES-256-GCM par profil |
| `server/services/authService.js` | scrypt, sel, comparaison timing-safe, version de session |
| `server/services/userDataService.js` | Suppression atomique du profil, transfert des comptes partagés, purge des backups |
| `server/services/marketData.js` | Yahoo Finance, OpenFIGI, FX, rafraîchissement des positions |
| `server/services/cryptoService.js` | Binance, EVM, Bitcoin, Solana, Hyperliquid, Aptos |
| `server/services/realEstate.js` | Géocodage IGN, DVF/Cerema, ré-indexation INSEE |
| `server/services/loans.js` | Amortissement et capital restant dû |
| `server/services/csvImportService.js` | Import positions/transactions |
| `server/services/transactions.js` | Normalisation et dédoublonnage |
| `server/services/ownership.js` | Validation et répartition des parts |
| `server/lib/session.js` | Jeton HMAC, cookie, contrôle du profil |
| `server/lib/secrets.js` | Chiffrement AES-256-GCM |
| `server/lib/securityHeaders.js` | CSP, HSTS, COOP/CORP, Permissions-Policy |
| `server/lib/rateLimit.js` | Limiteur mémoire |
| `server/lib/setupAuth.js` | Jeton de création de profil |
| `server/lib/admin.js` | Administrateurs Enable Banking |
| `server/lib/validate.js` | Validation et conversions |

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
| `account_ownerships` | unique `(account_id, owner_name)` | Parts de propriété |
| `user_credentials` | PK `username` | scrypt + `session_version` |
| `user_secrets` | PK `(user_id, key_name)` | Coffre chiffré |
| `price_cache`, `security_master`, `integration_settings` | globales | Cache et configuration |

### 3.5 Flux fonctionnels

- **Authentification** : profil + mot de passe scrypt → cookie `mage_session` signé HMAC, 7 jours, `HttpOnly`, `SameSite=Lax`. Basic Auth optionnel ou obligatoire en production. Création de profil protégée par `AUTH_SETUP_TOKEN`.
- **Enable Banking** : `/start` crée un connecteur avec `state = userId.nonce` ; callback public au niveau session mais état vérifié ; échange du code ; import comptes + transactions ; snapshot par compte.
- **Sidecars** : BNP/Fortuneo en job asynchrone avec MFA/OTP par fichiers privés ; Bourso en requête synchrone. Priorité sidecar sur Enable Banking pour BNP/Fortuneo.
- **CSV** : import positions ou transactions, création de compte, recalcul de valorisation, snapshot.
- **Budget** : dépenses/revenus/configs en SQLite + miroirs JSON, calcul de soldes de couple, synchronisation front.
- **Épargne** : stratégies mensuelles et globales, stockage local + serveur, calculs de foyer.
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
| Égalisation de timing | **Bon** : hash factice pour utilisateur inconnu | `authService.js:84-92`, `:150-170` |
| Comparaison temps constant | **Bon** | `authService.js:74-82`, `session.js:82-92` |
| Session signée | **Bon** : HMAC-SHA256, `exp`, `sv` | `session.js:32-104` |
| Vérification en base | **Bon** : `session_version` contrôlé à chaque requête | `server.js:246-261` |
| Cookie | **Bon** : HttpOnly, SameSite=Lax, Secure en production | `session.js:154-166` |
| Basic Auth | **Bon** : timing safe, placeholder refusé | `server.js:103-110`, `:188-196` |
| Jeton de setup | **Bon** : temps constant, longueur minimale | `setupAuth.js:36-51` |
| CSRF | **Correct** : `Origin` + SameSite, sans jeton dédié | `server.js:203-212` |
| IDOR | **Bon dans l'ensemble** : session + `rejectUserMismatch` + repository scoped | `server.js:287`, `session.js:176-203` |
| Secrets | **Bon** : AES-256-GCM, statuts uniquement | `secrets.js`, `userSecretsService.js` |
| Redaction API | **Bon** : `publicAccount`, `publicConnection`, `publicSyncResult` | `routes/mage.js:129-224` |
| Traversée de chemin | **Bon** : regex + confinement `DATA_DIR` | `server.js:325-345` |
| Injection SQL | **Bon** : requêtes préparées, colonnes whitelistées | `database.js:280-315` |
| Injection de commande | **Bon** : `spawn` sans shell | `server.js:548-650` |
| Environnement CLI | **Bon** : allowlist + HOME temporaire `0600` | `server.js:493-546` |
| Limite de sortie CLI | **Bon** : 10 Mo | `server.js:484-490` |
| Sauvegardes | **Très bon** | `scripts/backup-database.js`, `restore-database.js` |
| Suppression de profil | **Très bon** | `userDataService.js` |

### SEC-01 — Un co-owner peut réécrire les parts et modifier le compte

**Sévérité : élevée (autorisation)**

**Constat**

`replaceOwnerships()` vérifie l'accès via `getAccount()`, qui autorise aussi un simple co-owner (`mageRepository.js:190-200`, `:1479-1505`). La route `PUT /accounts/:id/ownership` (`routes/mage.js:1387-1393`) permet donc à un co-owner de supprimer toutes les parts et d'en recréer d'autres. `normalizeShares()` accepte n'importe quel `ownerName` jusqu'à 120 caractères (`ownership.js:12-53`), sans vérifier qu'il correspond à un profil existant.

De plus, `updateAccount()` autorise la mise à jour si l'utilisateur est co-owner (`mageRepository.js:314-322`), et la route `PATCH /accounts/:id` s'appuie dessus (`routes/mage.js:1057-1110`). Un co-owner peut modifier le nom, le solde, la devise, la couleur, l'état archivé et les métadonnées d'un compte dont il n'est pas propriétaire.

**Impact**

- Escalade de privilèges fonctionnelle entre profils.
- Partage involontaire de données patrimoniales avec un nom arbitraire.
- Un co-owner peut archiver le compte ou fausser sa valorisation.
- Le propriétaire peut perdre le contrôle de la répartition.

**Recommandation**

1. Réserver `PUT /ownership` et `PATCH /accounts/:id` au propriétaire (`account.userId`), pas aux co-owners.
2. Valider `ownerName` contre la liste des profils existants et/ou le foyer autorisé.
3. Ajouter des tests d'autorisation : co-owner → `403` sur les mutations.
4. Journaliser les changements de parts.

---

### SEC-02 — Le Tricount n'est pas réellement multi-profil

**Sévérité : élevée (intégrité et confidentialité)**

**Constat**

Le stockage utilise des clés `localStorage` globales, sans suffixe de profil : `mage_tricount_expenses`, `mage_tricount_incomes`, `mage_tricount_monthly_configs` (`tricountStorage.ts:50-52`).

Plusieurs chemins d'écriture ne reçoivent pas le profil actif et retombent sur `"Romain"` :

- `fetchTricountFromDatabase()` et `pushTricountToDatabase()` ont `userId = "Romain"` par défaut (`:55`, `:74`) ;
- `syncTricountWithDatabase()` a le même défaut et est appelée sans argument au chargement du module (`:92`, `:215`) ;
- `saveStoredExpenses()` appelle `pushTricountToDatabase()` sans utilisateur (`:256-262`) ;
- `deleteExpense()` a `userId = "Romain"` par défaut (`:285`) ;
- `saveStoredIncomes()` appelle `pushTricountToDatabase()` sans utilisateur (`:319`) ;
- `deleteIncome()` a `userId = "Romain"` par défaut (`:343`) ;
- `saveMonthlyConfig()` fait de même (`:439`).

**Preuve observée**

Lors de deux exécutions de la suite, `tests/storage-flows.test.ts` a échoué (279/281). Le test crée une dépense pour un profil de test, une poussée concurrente l'écrit pour `Romain`, puis la poussée explicite est refusée par la protection anti-écrasement inter-profils (`database.js:700`).

**Impact**

- Quand Sophie ajoute une dépense, le `POST /sync` part avec `userId=Romain` et reçoit `403 USER_MISMATCH` ; la dépense n'est pas persistée côté serveur.
- Une suppression locale peut être annulée par la fusion serveur au prochain chargement.
- Sur un navigateur partagé, les données d'un profil restent visibles pour l'autre.
- La protection serveur empêche l'écriture cross-profil, mais l'interface donne une fausse impression de succès.

**Recommandation**

1. Supprimer tous les `userId = "Romain"` par défaut ; rendre le profil obligatoire.
2. Passer `currentUser` à toutes les fonctions de stockage et de synchronisation.
3. Namespacer les clés `localStorage` par profil ou les vider au changement de profil.
4. Ajouter un test « Sophie ajoute, modifie et supprime une dépense » avec vérification serveur.
5. Ajouter une tombstone de suppression côté serveur.

---

### SEC-03 — Données financières en clair dans `localStorage`, purge incomplète

**Sévérité : élevée (confidentialité)**

**Constat**

Sont stockés en clair dans `localStorage` :

- le budget complet : dépenses, revenus, configurations mensuelles (`tricountStorage.ts:50-52`) ;
- les stratégies d'épargne : revenus, patrimoine, poches, capitaux (`savingsStorage.ts:324`, `:523`) ;
- l'historique du patrimoine net (`wealthHistory.ts:35`, `:81`) ;
- les conversations avec le conseiller IA (`AIAnalysis.tsx:90-125`) ;
- les paramètres utilisateur, après retrait des secrets (`userSettings.ts:64-140`).

La suppression de profil ne purge pas les bonnes clés (`storage.ts:156-165`) : elle supprime `tricount_${userId}`, `savings_monthly_${userId}`, `savings_goals_${userId}`, alors que les clés réellement utilisées sont `mage_tricount_*` et `mage_monthly_savings_strategies`.

**Impact**

- Fuite de l'intégralité du patrimoine et du budget en cas de XSS futur, d'extension malveillante, de poste partagé ou de profil navigateur non chiffré.
- La suppression de profil donne une fausse impression d'effacement.
- Le verrou de profil protège l'interface, pas les données au repos.

**Recommandation**

1. Corriger immédiatement la liste des clés purgées et ajouter les clés globales.
2. Documenter le modèle de menace : verrou d'interface ≠ chiffrement local.
3. Envisager IndexedDB avec chiffrement applicatif, ou au minimum une purge au logout et une option « ne pas conserver les conversations IA ».
4. Ajouter un test de suppression de profil vérifiant qu'aucune clé métier ne subsiste.

---

### SEC-04 — Le foyer Romain/Sophie est implicite et contourne le consentement

**Sévérité : moyenne (autorisation, conditionnée au mode de déploiement)**

**Constat**

`getHouseholdMembers()` retourne immédiatement `["Romain", "Sophie"]` pour ces deux noms, sans vérifier que les deux profils ont déclaré le même foyer (`database.js:605-612`). Le consentement mutuel ne s'applique qu'aux profils personnalisés (`:613-650`).

En développement, `/auth/setup` est ouvert sans jeton (`setupAuth.js:20-34`). Un attaquant sur le réseau local peut créer le profil manquant et lire le budget du foyer.

**Impact**

- Tout profil nommé `Romain` ou `Sophie` accède aux données Tricount/Savings de l'autre.
- En production avec `AUTH_SETUP_TOKEN`, le risque est fortement réduit, mais le modèle reste implicite.

**Recommandation**

1. Appliquer la même vérification de consentement mutuel aux noms historiques.
2. Ou pré-créer les deux profils au déploiement et fermer `/auth/setup`.
3. Ajouter un test : un profil `Sophie` créé sans stratégie du propriétaire ne voit pas les données de `Romain`.

---

### SEC-05 — Le logout ne révoque pas le jeton de session

**Sévérité : moyenne**

**Constat**

Les sessions sont stateless : `createSessionToken()` signe `{u, sv, iat, exp}` (`session.js:32-60`). `POST /auth/logout` se contente de `clearSessionCookie()` (`routes/mage.js:515-521`). Aucune liste de révocation, aucun `jti`, aucun compteur n'est modifié. Seuls un changement de mot de passe (`session_version + 1`) ou la suppression du profil invalident les jetons.

**Impact**

Un cookie volé reste valide jusqu'à 7 jours après un logout. Il n'y a pas d'expiration d'inactivité.

**Recommandation**

1. Ajouter un identifiant de session révocable ou incrémenter un compteur au logout.
2. Réduire la durée de vie et ajouter une rotation glissante.
3. Tester qu'un jeton utilisé après logout reçoit `401`.

---

### SEC-06 — Le callback OAuth est derrière HTTP Basic Auth

**Sévérité : moyenne (fonctionnelle, déploiement)**

**Constat**

Le middleware Basic (`server.js:171-199`) n'exonère que `/api/health`, `/healthz` et `/api/csp-report`. Le callback `/api/mage/connections/enable-banking/callback` est public au niveau session (`server.js:233-243`, `routes/mage.js:1577`), mais pas au niveau Basic. En mode Docker, `REQUIRE_AUTH=true` est imposé (`docker-compose.yml`).

**Impact**

Le retour de la banque peut renvoyer `401` sur un appareil qui ne rejoue pas les identifiants Basic (navigation privée, navigateur externe ouvert par la banque). Le flux dépend du cache d'identifiants du navigateur.

**Recommandation**

1. Exonérer explicitement le callback du Basic, en conservant le `state` à nonce et une limitation de débit.
2. Ou documenter que le callback exige un navigateur déjà authentifié Basic.
3. Ajouter un test d'intégration avec `REQUIRE_AUTH=true`.

---

### SEC-07 — La sécurité par défaut dépend de `NODE_ENV` et de `HOST`

**Sévérité : moyenne (déploiement)**

**Constat**

- `resolveSetupAuth()` ouvre `/auth/setup` sans jeton dès que `NODE_ENV !== "production"` (`setupAuth.js:20-34`).
- `requireAuth` n'est vrai par défaut qu'en production (`server.js:95-100`).
- `npm start` et `npm run server` ne définissent pas `NODE_ENV` (`package.json`).
- `HOST` par défaut est `127.0.0.1`, ce qui protège le cas local, mais `HOST=0.0.0.0` sans Docker expose une instance sans Basic Auth et avec création de profil ouverte.

**Impact**

Un attaquant sur le réseau peut créer un profil, revendiquer `Romain`/`Sophie` et accéder au foyer (voir SEC-04). C'est le scénario le plus préoccupant de cet audit.

**Recommandation**

1. Faire dépendre les valeurs par défaut d'un indicateur explicite, ou exiger `AUTH_SETUP_TOKEN` dès que `HOST !== 127.0.0.1`.
2. Refuser le démarrage si `HOST=0.0.0.0` sans Basic Auth ni jeton de setup.
3. Documenter que `npm start` est réservé au loopback.
4. Ajouter un test de configuration.

---

### SEC-08 — CSP permissive et en Report-Only par défaut

**Sévérité : moyenne (défense en profondeur)**

**Constat**

`script-src 'self' 'unsafe-inline'`, `style-src 'unsafe-inline'`, `connect-src https:` (`securityHeaders.js:17-33`). La CSP est servie en `Report-Only` sauf `CSP_MODE=enforce` (`:58`). Le front n'a pas de sink HTML direct, ce qui limite le risque, mais une XSS future pourrait exécuter du script inline et exfiltrer vers n'importe quel HTTPS.

**Recommandation**

1. Remplacer le script inline de thème par un hash ou un nonce, puis retirer `'unsafe-inline'`.
2. Restreindre `connect-src` aux domaines réellement utilisés.
3. Passer en `enforce` après analyse des rapports.
4. Ajouter un test de non-régression sur les en-têtes.

---

### SEC-09 — Les erreurs 500 renvoient le message interne

**Sévérité : moyenne (fuite d'information)**

**Constat**

Le gestionnaire du routeur patrimoine renvoie systématiquement `error.message` et `error.code`, quel que soit le statut (`routes/mage.js:2564-2581`). Le gestionnaire global de `server.js:2202-2214` est, lui, générique.

**Impact**

Des erreurs SQLite (`UNIQUE constraint failed`, noms de tables/colonnes), des chemins de fichiers ou des messages de bibliothèques peuvent atteindre le navigateur.

**Recommandation**

1. Pour `status >= 500`, renvoyer un message générique et un code stable.
2. Journaliser le détail côté serveur uniquement.
3. Conserver les messages métier pour les 4xx contrôlées.
4. Ajouter un test de non-fuite.

---

### SEC-10 — Rate limiting absent sur plusieurs proxys et écritures, pas de verrou de synchronisation

**Sévérité : moyenne (abus/DoS)**

**Constat**

Sont dépourvus de limiteur :

- `POST /api/binance/account` (`server.js:759`) ;
- les trois routes OpenSea (`server.js:814`, `:852`, `:893`) ;
- les routes `/api/database/*` (`server.js:1436-2144`) ;
- les routes legacy `/api/bourso/accounts` et `/api/bourso/sync` (`server.js:1029`, `:1056`) ;
- la majorité des écritures patrimoine (`POST/PATCH/DELETE /accounts`, `/properties`, `/loans`, `/crypto/*`) ;
- `POST /connections/sync-all`, `/connections/:id/sync`, `/accounts/:id/sync`, `/market/refresh`.

Aucun verrou par profil ou par connexion n'empêche deux synchronisations simultanées (`routes/mage.js:1120-1166`, `:1617-1636`).

**Impact**

Un profil authentifié, ou un cookie volé, peut déclencher des appels bancaires ou de marché en boucle, saturer SQLite, remplir les journaux ou faire blacklister les clés API. Les écritures concurrentes peuvent entrelacer les imports.

**Recommandation**

1. Appliquer un limiteur générique aux écritures (`120/min/IP+profil`) et un limiteur spécifique aux synchronisations (`2-4/min/profil`).
2. Ajouter un mutex par `userId`/`connectionId` et renvoyer `409 SYNC_IN_PROGRESS`.
3. Conserver un cooldown même avec `force`.

---

### SEC-11 — CORS autorise tout localhost avec credentials en production

**Sévérité : faible à moyenne**

**Constat**

`LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/` est accepté quel que soit `NODE_ENV`, avec `credentials: true` (`server.js:69-91`).

**Impact**

Une page servie par un autre service local (autre port) est same-site pour le navigateur et peut envoyer le cookie `SameSite=Lax`. Un service local malveillant ou compromis pourrait appeler l'API avec la session de l'utilisateur.

**Recommandation**

1. N'autoriser les origines localhost qu'en développement.
2. En production, n'accepter que `APP_URL` et les origines explicitement configurées.
3. Envisager un jeton CSRF explicite pour les mutations.

---

### SEC-12 — HTTP Basic Auth sans limitation des tentatives

**Sévérité : faible (brute force)**

**Constat**

Le middleware Basic (`server.js:171-199`) compare les identifiants en temps constant, mais n'applique aucun limiteur.

**Recommandation**

1. Ajouter un limiteur par IP sur les échecs Basic (par exemple 20/15 min).
2. Refuser les mots de passe Basic trop courts au démarrage (seul le placeholder est refusé aujourd'hui).

---

### SEC-13 — `trust proxy` par défaut en production

**Sévérité : faible à moyenne (contournement de limite)**

**Constat**

En production, `app.set("trust proxy", 1)` est activé par défaut (`server.js:56-59`). Les limiteurs utilisent `req.ip` (`rateLimit.js:15-18`). Si l'application est joignable directement, un client peut fournir `X-Forwarded-For` et changer d'identité à chaque requête.

**Recommandation**

1. Ne faire confiance qu'au proxy connu (adresse Caddy, ou `loopback`).
2. Documenter que l'application ne doit jamais être exposée directement.
3. Ajouter un test avec `X-Forwarded-For` forgé.

---

### SEC-14 — Absence de `Cache-Control: no-store` sur les réponses financières

**Sévérité : faible (confidentialité)**

**Constat**

Seul le préfixe `/auth` pose `Cache-Control: no-store` (`routes/mage.js:334-339`). Les réponses `/overview`, `/accounts`, `/transactions`, `/connections`, `/secrets` et `/api/database/*` n'ont pas d'en-tête de non-cache.

**Recommandation**

1. Poser `Cache-Control: no-store` sur toutes les réponses `/api/mage` et `/api/database` authentifiées.
2. Ajouter `Vary: Cookie` si un cache intermédiaire est possible.

---

### SEC-15 — Le conseiller IA envoie toutes les catégories par défaut

**Sévérité : moyenne (vie privée)**

**Constat**

`DEFAULT_AI_CONTEXT_SELECTION` active les huit catégories : comptes, immobilier/prêts, crypto, budget, épargne, stratégie, look-through ETF, historique (`aiContext.ts:75-84`). Le contexte est envoyé à Gemini via le proxy serveur. Les conversations sont conservées en `localStorage` (`AIAnalysis.tsx:90-125`), sans expiration.

**Impact**

Envoi de soldes, dépenses, patrimoine, prêts et noms de lignes à Google dès la première question. Écart entre la promesse de minimisation et le comportement réel.

**Recommandation**

1. Désactiver par défaut les catégories les plus sensibles, ou demander un consentement explicite par session.
2. Afficher le texte exact qui sera envoyé.
3. Proposer une purge automatique des conversations et un bouton « tout supprimer ».
4. Caviarder les identifiants de comptes/IBAN/libellés si présents.

---

### SEC-16 — Paramètres OpenSea non encodés dans l'URL

**Sévérité : faible**

**Constat**

`address`, `contract`, `tokenId` et `collection` sont interpolés directement dans les URLs OpenSea (`server.js:823`, `:863`, `:904`). L'hôte est fixe, donc pas de SSRF, mais un paramètre contenant `/`, `?` ou `#` peut modifier le chemin ou la query.

**Recommandation**

1. Utiliser `encodeURIComponent` sur chaque segment.
2. Valider les formats d'adresse/contrat/tokenId.

---

### SEC-17 — Fichiers de test à la racine contenant des clés en clair

**Sévérité : faible (hygiène)**

**Constat**

`test_settings.json` et `test_user_settings.json` sont présents à la racine, ignorés par Git (`.gitignore:70-71`) mais lisibles en `0644`. Ils contiennent des valeurs non vides pour `binanceApiKey`, `binanceSecretKey`, `geminiApiKey`, `etherscanApiKey`, etc. Les longueurs et le motif observés suggèrent des placeholders de test, mais ils sont en clair.

**Recommandation**

1. Supprimer ces fichiers ou les déplacer hors du projet.
2. Vérifier qu'aucune clé réelle n'a été utilisée ; le cas échéant, la révoquer.
3. Ajouter un contrôle de permissions.

---

### SEC-18 — Énumération de profils via `/auth/status`

**Sévérité : faible (confidentialité)**

**Constat**

`GET /api/mage/auth/status?username=...` est public et renvoie `hasPassword` (`routes/mage.js:400-426`). Le limiteur est de 60 requêtes/minute par IP, sans limite par nom ciblé.

**Impact**

Un attaquant peut déterminer quels profils existent, puis cibler `/auth/verify` (12 tentatives/5 min par IP+profil). L'égalisation de timing empêche l'énumération par le temps de réponse, mais pas par ce statut explicite.

**Recommandation**

1. Renvoyer une réponse uniforme, ou exiger une session pour révéler `hasPassword`.
2. Renforcer la limite par IP et par nom.

---

### SEC-19 — Routes Bourso legacy : credentials brutes, pas de limiteur, argument injection

**Sévérité : moyenne**

**Constat**

`server.js` conserve `/api/bourso/accounts` (`:1029`) et `/api/bourso/sync` (`:1056`), qui acceptent `customerId`/`password` dans le corps, lancent directement `bourso-cli` et écrivent des CSV. Ces routes n'ont pas de rate limiting dédié, dupliquent la logique du service et passent `mapping.accountId` et `pages` comme arguments CLI sans validation stricte (`:1085-1095`, `:1291-1297`). Il n'y a pas de shell, donc pas d'exécution arbitraire, mais un `accountId` commençant par `--` peut injecter des options CLI.

**Recommandation**

1. Supprimer ces routes ou les faire déléguer à `syncBoursoSidecar`.
2. Valider `accountId` (`^[A-Za-z0-9_-]{1,64}$`) et borner `pages`.
3. Appliquer `sidecarCredentialLimiter`.

---

### SEC-20 — Le fallback `resolveRequestUserId` accepte un `user_id` client sans session

**Sévérité : information (risque latent)**

**Constat**

`resolveRequestUserId()` retourne `req.sessionUser || candidate` (`session.js:215-225`). Si une route était un jour montée sans le middleware de session, un `user_id` client deviendrait la source de vérité. Aujourd'hui, toutes les routes concernées sont protégées par `server.js:263-273`.

**Recommandation**

1. Faire échouer `resolveRequestUserId` si `req.sessionUser` est absent.
2. Ajouter un test qui monte une route factice sans session et vérifie le `401`.

---

## 5. Données, intégrité et cohérence patrimoniale

### 5.1 Vérifications empiriques

| Provider | Comptes | Transactions | Positions | Snapshots | Runs erreur / succès |
|---|---:|---:|---:|---:|---:|
| `bnp-sidecar` | 6 | 496 (6 comptes) | 0 | **0** | 1 / 1 |
| `bourso-sidecar` | 4 | 1 325 (**1 compte**) | 2 | **0** | 3 / 14 |
| `fortuneo-sidecar` | 4 | 16 (2 comptes) | 3 (**0 ISIN/ticker**) | **0** | 5 / 2 |
| `enable-banking` | 3 (tous archivés) | 326 | 0 | 9 | 0 / 12 + 7 pending |
| `csv` | 1 | 0 | 7 | 1 | — |
| `evm` | 6 | 0 | 8 | 6 | — |
| **Total** | **24** | **2 163** | **20** | **16** | **45 runs** |

Autres constats :

- `integrity_check = ok`, `foreign_key_check = 0`.
- 5 secrets présents : identifiant BNP, identifiant Bourso, **mot de passe Bourso**, identifiant Fortuneo, clé Gemini.
- 1 compte `LOAN` sans ligne `loans` correspondante.
- 7 runs restent en `pending`, sans réconciliation au démarrage.
- Les 3 positions Fortuneo n'ont ni ISIN ni ticker.
- Les 1 325 transactions Bourso sont rattachées à un seul compte courant.
- Aucun snapshot pour BNP, Bourso ou Fortuneo.

### DATA-01 — Le cash BoursoBank n'est pas mis à jour de façon fiable

**Sévérité : élevée**

**Constat**

`upsertSyncedAccount()` met à jour le nom, le type, la devise, le solde, le solde disponible, l'IBAN, la connexion et les métadonnées, mais **pas `cashBalance`** (`mageRepository.js:325-346`). Bourso compense partiellement après l'import des positions (`boursoSidecarService.js:703-712`), mais la condition `holdingsSynced > 0` est globale : un compte-titres sans position ne rafraîchit jamais son cash, et si l'extraction échoue, le cash reste celui du dernier run réussi. Le calcul `solde - Σ positions` peut produire un cash supérieur au solde si les positions sont partielles.

**Impact** : valorisation erronée d'un PEA/CTO, double comptage cash + positions.

**Recommandation** : calculer le cash par compte à partir des positions réellement importées, ne mettre à jour que si l'étape positions a réussi, et ajouter un test d'invariant `balance ≈ cash + Σ(quantity × price)`.

---

### DATA-02 — Les positions disparues ne sont jamais supprimées

**Sévérité : élevée**

Bourso ne supprime jamais les holdings absents d'un export (`boursoSidecarService.js:682-712`). Fortuneo ne supprime que l'ancienne ligne `XX-liquidity` (`fortuneoSidecarService.js:400-407`). BNP n'a pas de positions.

**Impact** : une position vendue reste indéfiniment dans le patrimoine et peut être comptée deux fois, puisque le cash inclut déjà le produit de la vente.

**Recommandation** : réconcilier par compte après un import réussi (ISIN, puis ticker, puis nom), supprimer ou marquer « clôturée », ne jamais supprimer si l'étape positions a échoué, et ajouter un test run N/N+1.

---

### DATA-03 — Les comptes disparus ne sont jamais archivés, y compris pour Enable Banking

**Sévérité : élevée**

Aucune des quatre sources ne compare l'ensemble des comptes d'une connexion à l'ensemble vu lors d'une synchronisation réussie (`syncService.js:261-355`). `archiveAccountsByConnection()` n'est utilisé que pour les comptes Enable Banking remplacés par un sidecar (`mageRepository.js:419-426`) ou lors d'une déconnexion explicite. Les 3 comptes Enable Banking observés sont archivés uniquement à cause de la priorité BNP.

**Impact** : un compte clôturé continue à peser dans la synthèse ; les doublons peuvent persister.

**Recommandation** : après un run entièrement réussi, archiver ou marquer `stale` les comptes absents, avec date de dernière présence et option de rétention.

---

### DATA-04 — Aucun snapshot de solde n'est créé pour les sidecars

**Sévérité : élevée**

`saveSnapshot()` est appelé par Enable Banking (`syncService.js:306-313`), le CSV (`csvImportService.js:134`, `:186`), la crypto et quelques routes manuelles. **Aucun service sidecar ne l'appelle.** La base le confirme : 0 snapshot BNP/Bourso/Fortuneo.

**Impact** : la courbe de patrimoine ignore les comptes sidecar, alors qu'ils remplacent Enable Banking.

**Recommandation** : centraliser `recordAccountSnapshot()` et l'appeler dans les quatre chemins d'import, une fois par compte et par jour, de façon idempotente.

---

### DATA-05 — Un solde absent est enregistré comme zéro

**Sévérité : élevée**

**Constat**

- Enable Banking : `balance: balance?.amount ?? 0` (`enableBanking.js:555`).
- BNP : `finiteNumber(rawAccount.balance, 0)` (`bnpSidecarService.js:296`).
- Fortuneo : `finiteNumber(rawAccount.balance, 0)` (`fortuneoSidecarService.js:351`).

**Impact** : un incident de source peut remettre un compte à zéro, enregistrer un snapshot nul et polluer l'historique. Aucun statut `partial` n'est produit.

**Recommandation** : distinguer « solde absent » de « solde nul », conserver le solde précédent, marquer le compte `stale` et terminer le run en `partial`. Ne jamais enregistrer de snapshot non fiable.

---

### DATA-06 — Le reliquat de propriété est attribué au lecteur, pas au propriétaire

**Sévérité : moyenne**

Dans `getOverview()` (`mageRepository.js:1663-1675`), si la somme des parts est inférieure à 100 %, le reliquat est ajouté à `perOwner[userId]` — le profil qui consulte — et non à `account.userId`. Le helper `distributeValue()` (`ownership.js:56-80`) fait pourtant correctement ce calcul avec `defaultOwner`, mais n'est pas utilisé ici.

**Exemple** : un compte appartenant à Romain avec une part Sophie de 50 %. Quand Sophie consulte, elle reçoit 50 % au titre de sa part + 50 % au titre du reliquat, soit 100 %. Quand Romain consulte, il reçoit 50 %.

**Impact** : répartition par propriétaire fausse, synthèse du foyer trompeuse.

**Recommandation** : utiliser `distributeValue(value, shares, account.userId)` et ajouter un test avec un viewer différent du propriétaire.

---

### DATA-07 — Unicité des positions limitée au ticker

**Sévérité : moyenne**

L'index unique est `(account_id, ticker)` lorsque `ticker IS NOT NULL` (`mageSchema.js:124-126`). `upsertHolding()` cherche successivement par ticker, ISIN, puis nom (`mageRepository.js:790-870`). Deux lignes sans ticker mais avec le même ISIN ou des noms différents peuvent donc coexister.

**Impact** : doublons de positions, valorisation gonflée, rapprochement difficile. Les 3 positions Fortuneo observées n'ont ni ISIN ni ticker.

**Recommandation** : ajouter une clé de réconciliation stable (ISIN prioritaire, puis ticker, puis nom normalisé) et un index unique partiel adapté.

---

### DATA-08 — Supprimer un bien ou un prêt supprime le compte lié et ses données

**Sévérité : moyenne**

`deleteProperty()` (`mageRepository.js:1279-1305`) et `deleteLoan()` (`:1438-1465`) suppriment le compte `REAL_ESTATE`/`LOAN` associé. La table `transactions` a une FK `ON DELETE CASCADE` (`mageSchema.js:103-115`), donc toutes les transactions et snapshots du compte disparaissent aussi.

**Impact** : perte de données si un compte lié contient des opérations ou un historique utiles. L'anomalie observée d'un compte `LOAN` sans prêt suggère déjà un cycle de vie imparfait.

**Recommandation** : archiver le compte plutôt que le supprimer, ou demander une confirmation explicite ; empêcher qu'un compte bancaire réel soit lié à un prêt/bien.

---

### DATA-09 — Intégrité relationnelle incomplète

**Sévérité : faible**

- `accounts.connection_id` n'a pas de FK vers `connectors`.
- `transactions.user_id` n'est pas contraint par rapport à `accounts.user_id`.
- `account_ownerships` n'a pas de `user_id` et repose sur un nom libre.

Les vérifications empiriques sont propres (0 orphelin, 0 mismatch), mais le schéma ne garantit pas ces invariants en cas d'import manuel, de migration ou de bug applicatif.

**Recommandation** : ajouter des FK/triggers/CHECK ou des contrôles d'intégrité au démarrage, et un test d'invariant.

---

### DATA-10 — Une devise sans taux est convertie silencieusement en 1:1

**Sévérité : moyenne**

`getOverview()` utilise `getRate()` (`mageRepository.js:1600-1630`) : une devise sans taux est convertie à 1:1 et ajoutée à `fx.missing`. La réponse signale le problème, mais la synthèse reste silencieusement faussée si l'interface n'affiche pas cet avertissement.

**Recommandation** : utiliser le dernier taux connu avec date, ou afficher un badge explicite « conversion indisponible » et exclure le compte du total plutôt que de le convertir à 1:1.

---

### DATA-11 — `GET /overview` écrit en base

**Sévérité : moyenne**

La route `/overview` (`routes/mage.js:812-820`) appelle `syncLoanAccount()` pour chaque prêt avant de calculer la synthèse. Cette fonction met à jour le solde du compte `LOAN` et `lastSyncAt` (`loans.js:160-171`).

**Impact** : un GET produit des écritures, des verrous SQLite et des transitions d'état ; cela contredit le principe « GET sans effet de bord » mis en avant dans le README.

**Recommandation** : déplacer le recalcul dans une route explicite ou une tâche planifiée, et rendre `/overview` strictement lecteur.

---

### DATA-12 — Historique de patrimoine client-only et incomplet

**Sévérité : faible à moyenne**

`wealthHistory.ts` stocke l'historique dans `localStorage` (`:35`), avec un maximum de 730 points. `recordWealthSnapshot()` ignore les valeurs `<= 0` (`:64`), donc un patrimoine net négatif n'est pas enregistré. Les snapshots serveur existent mais ne sont pas agrégés en une courbe unique.

**Impact** : historique perdu sur un autre navigateur/appareil, courbe incomplète, périodes de patrimoine négatif absentes.

**Recommandation** : agréger les `balance_snapshots` côté serveur et/ou synchroniser l'historique ; autoriser les valeurs négatives.

---

### DATA-13 — Nettoyage heuristique des doublons potentiellement destructeur

**Sévérité : moyenne**

`cleanAuthorizationDuplicates()` (`mageRepository.js:499-660`) supprime des transactions en attente lorsqu'elles ressemblent à une opération définitive : même montant, date proche, libellé proche. Le mécanisme est exécuté automatiquement après chaque synchronisation Bourso/BNP/Fortuneo. Une opération légitime peut donc disparaître temporairement, puis être réinsérée, ou être définitivement perdue si les critères ne correspondent plus.

**Recommandation** : passer en mode proposition/dry-run par défaut, renforcer les critères, conserver un journal des suppressions et permettre l'annulation.

---

### DATA-14 — Cycle de vie des runs et comptes miroirs

**Sévérité : faible à moyenne**

- 7 runs sont bloqués en `pending` dans la base observée, sans réconciliation au démarrage.
- 1 compte `LOAN` existe sans ligne `loans` correspondante.
- Les jobs BNP/Fortuneo sont stockés en mémoire avec un TTL de 15 minutes : un redémarrage perd les jobs en cours.

**Impact** : historique de synchronisation trompeur, entités orphelines, diagnostic difficile.

**Recommandation** : au démarrage, marquer les runs `running`/`pending` comme `interrupted` ; ajouter un contrôle d'orphelins ; documenter la limite des jobs en mémoire.

---

### DATA-15 — La synchronisation d'épargne écrase le local sans comparaison

**Sévérité : moyenne**

`syncSavingsWithDatabase()` remplace systématiquement la version locale par la version serveur si elle existe, sans comparer `updated_at` (`savingsStorage.ts:661-700`). Une modification hors ligne est perdue. Les écritures sont optimistes : `localStorage` est modifié puis un `POST` est lancé sans file d'attente, sans retry et sans confirmation.

**Impact** : divergence silencieuse entre le navigateur et SQLite, écrasement de saisies récentes.

**Recommandation** : ajouter `updated_at`/`revision`, une stratégie last-write-wins explicite, une file de rejeu et des tombstones.

---

## 6. Intégrations bancaires et services externes

### 6.1 État des constats de l'audit du 25 novembre

Le commit `fad532b` est le rapport d'audit lui-même ; aucun commit de code n'a suivi. Les constats SID restent donc applicables. Vérifications effectuées le 7 décembre :

| ID | Sujet | Statut | Preuve |
|---|---|---|---|
| SID-01 | Cash Bourso non fiable | **Ouvert** | `mageRepository.js:325-346`, `boursoSidecarService.js:703-712` |
| SID-02 | Positions obsolètes non supprimées | **Ouvert** | Bourso aucun delete ; Fortuneo uniquement `XX-liquidity` |
| SID-03 | Comptes obsolètes non archivés | **Ouvert** | Aucune réconciliation de fin de run |
| SID-04 | Aucun snapshot sidecar | **Ouvert** | Aucun `saveSnapshot` ; base à 0 |
| SID-05 | Bourso synchrone/MFA incompatible | **Ouvert** | Timeout 120 s, pas de job, pas de QR |
| SID-06 | Bourso sans priorité Enable Banking | **Ouvert** | Aucun `markSidecarPriority` |
| SID-07 | Erreurs partielles Bourso silencieuses | **Ouvert** | `console.warn` :713, :820 ; `finishSyncRun` :829 |
| SID-08 | Bourso sans rate limit/concurrence/validation | **Ouvert** | Routes :1671, :1695 ; service :550-553 |
| SID-09 | Couverture transactions Bourso | **Ouvert** | Comptes `banking` uniquement ; pages 1–50 |
| SID-10 | Détection CLI Bourso restrictive | **Ouvert** | `resolveBoursoCliPath()` :24-47 |
| SID-11 | Avertissements d'export ignorés | **Ouvert** | BNP ne lit que `transactionsTruncated` ; Fortuneo aucun `warnings` |
| SID-12 | `EMPLOYEE_SAVINGS` non mappé | **Ouvert** | Aucune occurrence dans les trois services |
| SID-13 | Incohérences UI | **Partiel** | Les notifications génériques lisent `errors`, mais la modale Bourso ignore `result.errors` |
| SID-14 | Couverture de tests déséquilibrée | **Partiel** | Pas de test d'intégration Bourso complet ; suite instable |
| SID-15 | Dérive documentaire | **Ouvert** | README « lecture seule », « toutes les transactions », priorité |
| SID-16 | Mot de passe Bourso stocké par défaut | **Ouvert** | Route `:1676`, UI `:173`, secret présent en base |
| SID-17 | Positions Fortuneo sans identifiant | **Ouvert** | 3 positions sans ISIN/ticker |
| SID-18 | Jobs en mémoire, runs non réconciliés | **Ouvert** | `Map` + TTL 15 min ; 7 pending observés |
| SID-19 | Synchronisation non incrémentale | **Ouvert** | `since` optionnel, vide par défaut |
| SID-20 | BNP sans positions | **Information** | Écart assumé |

### INT-01 — BoursoBank reste structurellement en retrait

**Sévérité : élevée (parité et sécurité opérationnelle)**

**Constat**

Bourso diffère toujours des deux autres sidecars sur sept points structurants :

- **Exécution synchrone** : la requête HTTP attend la fin du CLI (`boursoSidecarService.js:518-857`), sans job, sans polling, sans annulation.
- **Timeout de 120 s** (`:78-81`) alors que le CLI peut attendre 300 s pour une validation mobile.
- **Pas de challenge MFA/QR** dans l'interface.
- **Mot de passe mémorisé par défaut via l'API** : `saveCredentials` vaut `true` dans la route (`routes/mage.js:1676`) et dans l'UI (`ConnectionsTab.tsx:173`), même si le service a un défaut sûr.
- **Pas de priorité Enable Banking** : `markSidecarPriority()` n'est jamais appelé.
- **Pas de rate limiting, ni de verrou, ni de validation du `connectionId`** (`routes/mage.js:1671-1710` vs `:1733`, `:1836` ; `boursoSidecarService.js:550-553`).
- **Erreurs positions/transactions silencieuses** : `console.warn` (`:713`, `:820`), `errors: []` retourné.

**Impact** : timeout avant validation, QR code impossible, brute force, synchronisations concurrentes, comptes Bourso rattachés à une mauvaise connexion, import partiel annoncé comme succès.

**Recommandation** : aligner Bourso sur le modèle BNP/Fortuneo (job, MFA, timeout, annulation, verrou, priorité, erreurs structurées), puis passer `saveCredentials` à `false` par défaut.

---

### INT-02 — Les erreurs partielles et les avertissements d'export sont ignorés

**Sévérité : moyenne à élevée (observabilité)**

**Constat**

- Enable Banking : `fetchAllTransactions()` est limité à 20 pages et renvoie `truncated` (`enableBanking.js:574-589`). `syncService` ignore ce drapeau (`syncService.js:317-322`).
- BNP ne lit que `transactionsTruncated` (`bnpSidecarService.js:330-338`) ; `payload.warnings` n'est jamais exploité.
- Fortuneo ne lit jamais `payload.warnings`.
- Bourso n'a pas de notion d'avertissement.

**Impact** : des données partielles sont présentées comme complètes ; les avertissements de pagination, de session ou de compte sont perdus.

**Recommandation** : propager `warnings`, `truncated` et `payload.status` dans le résultat et le run ; terminer en `partial` ; afficher un indicateur « données partielles ».

---

### INT-03 — Classification incomplète des comptes et des actifs

**Sévérité : faible à moyenne**

Aucun des trois sidecars ne produit `EMPLOYEE_SAVINGS` : un PEE/PERCO est classé `SAVINGS` ou `SECURITIES`. Bourso force `assetClass: "EQUITY"` pour toutes les positions (`boursoSidecarService.js:700`), y compris ETF, obligations et fonds monétaires. `mapAssetClass()` retombe sur `EQUITY` pour toute valeur inconnue (`sidecarFormat.js:70-75`).

**Impact** : mauvaise catégorie dans la synthèse, exposition actions surévaluée.

**Recommandation** : détecter PEE/PERCO/PERCOL, utiliser le type d'instrument du CLI, faire de `OTHER` le repli et ajouter des tests de classification.

---

### INT-04 — Une poussière Binance sans cotation bloque toute la synchronisation

**Sévérité : moyenne à élevée (disponibilité)**

`fetchBinanceHoldings()` conserve tous les actifs dont la quantité dépasse `0.00000001`, puis exige une cotation pour **chaque** symbole via `requireQuotes()` (`cryptoService.js:383-401`, `:47-64`). Si un actif reçu (airdrop, token obsolète) n'a ni paire EUR ni paire USDT, toute la synchronisation échoue.

**Impact** : un portefeuille Binance peut ne plus jamais se synchroniser à cause d'un actif sans valeur.

**Recommandation** : ne conserver que les actifs dont la valeur estimée dépasse un seuil (par exemple 0,05 €), quarantiner les actifs non cotés avec un statut explicite, et ajouter un test.

---

### INT-05 — EVM, Hyperliquid et Aptos sont « tout ou rien »

**Sévérité : moyenne (disponibilité)**

`fetchEvmHoldings()` interroge 8 réseaux via des RPC publics et annule toute la synchronisation si **un seul** réseau échoue (`cryptoService.js:480-520`). Hyperliquid exige que les trois appels réussissent (`:590-620`). Aptos annule sur toute erreur de nœud. Aucun retry/backoff.

**Impact** : l'indisponibilité ponctuelle d'un RPC public bloque la mise à jour de tout le portefeuille.

**Recommandation** : ajouter des retries avec backoff, distinguer « partiel » et « échec total », conserver les positions des réseaux en échec, prévoir des RPC de repli configurables.

---

### INT-06 — Les stablecoins sont valorisés avec un plancher codé en dur à 0,92 €

**Sévérité : moyenne (qualité de données)**

`STABLECOIN_EUR_FALLBACK` fixe USDT, USDC, DAI et sUSD à **0,92 €** (`cryptoService.js:35-41`), utilisé pour Binance, EVM, Aptos et Solana. Hyperliquid utilise aussi 0,92 comme taux USDC→EUR de secours (`:643-646`).

**Impact** : sous-évaluation systématique d'environ 8 % en cas d'absence de cotation, sans indication claire.

**Recommandation** : utiliser un taux USDC/EUR réel ou le dernier taux connu avec horodatage ; afficher « valorisation estimée » ; rendre le plancher configurable.

---

### INT-07 — La résolution ISIN peut choisir un ticker incorrect et n'est pas négativement cachée

**Sévérité : moyenne (qualité de données et performance)**

`resolveIsin()` vérifie qu'un ticker candidat existe chez Yahoo, mais pas que le nom, la devise ou l'instrument correspondent réellement à l'ISIN (`marketData.js:491-543`). Les résolutions non vérifiées ne sont pas mémorisées, donc chaque rafraîchissement retente OpenFIGI/Yahoo. Le repli par recherche Yahoo peut retourner un instrument homonyme.

**Impact** : valorisation possiblement basée sur le mauvais instrument ; appels répétés.

**Recommandation** : comparer nom et devise du candidat, mettre en cache négativement les échecs avec un TTL, tester un ISIN ambigu.

---

### INT-08 — La valorisation immobilière dépend d'une API Cerema de préproduction

**Sévérité : moyenne à élevée (exploitation)**

`CEREMA_BASE = "https://apidf-preprod.cerema.fr"` (`realEstate.js:13`). L'URL n'est ni configurable par variable d'environnement, ni documentée, et les réponses DVF ne sont pas mises en cache (`fetchDvfRows`, `:184-190`).

**Impact** : dépendance de production à un endpoint de préproduction, sans SLA ; contrat susceptible de changer ; appels réseau répétés.

**Recommandation** : passer à l'endpoint de production ou rendre l'URL configurable (`CEREMA_BASE_URL`), ajouter un cache court, documenter la source.

---

### INT-09 — Les sources de marché et crypto ne sont pas contractuelles

**Sévérité : moyenne**

Yahoo Finance est utilisé sans contrat officiel (`marketData.js:7`), OpenFIGI et CoinGecko ont des limites, les RPC EVM sont publics, et le catalogue ETF (`etfService.js:37+`) est statique avec des pondérations figées. Les performances et le look-through peuvent vieillir.

**Recommandation** : documenter les sources et leur date, ajouter un fallback et un cache de secours, dater le catalogue ETF, et prévoir une dégradation gracieuse.

---

### INT-10 — Jobs en mémoire et synchronisation non incrémentale

**Sévérité : faible**

- Les jobs BNP et Fortuneo sont stockés en mémoire (`Map`), avec un TTL de 15 minutes : un redémarrage perd les jobs en cours.
- `since` est optionnel et vide par défaut : chaque synchronisation peut redemander tout l'historique.
- Bourso pagine par défaut sur 10 pages et ne mémorise pas de curseur.

**Impact** : job perdu, run bloqué, charge bancaire et temps de synchronisation plus élevés.

**Recommandation** : réconcilier les runs au démarrage, calculer une date de départ à partir de la dernière transaction, persister un curseur ou avertir quand la limite de pages est atteinte.

---

### INT-11 — Positions Fortuneo sans identifiant et BNP sans positions

**Sévérité : information à moyenne**

Les 3 positions Fortuneo observées n'ont ni ticker ni ISIN. Le mapper utilise `stockSymbol` puis `code` ; si le CLI ne fournit ni l'un ni l'autre, le holding est créé avec un nom et un prix, mais sans identifiant exploitable. BNP n'expose aucune position ; son PEA/CTO est valorisé par le solde global.

**Impact** : impossible de rafraîchir le prix via Yahoo Finance ou le service de marché ; la valorisation dépend du prix fourni par le sidecar à chaque synchronisation.

**Recommandation** : vérifier si les CLI peuvent fournir un ISIN/ticker, à défaut conserver le prix du sidecar et documenter la limite, ajouter un indicateur « prix non rafraîchissable ».

---

### INT-12 — Le runner Bourso diverge du runner partagé

**Sévérité : faible (sécurité opérationnelle)**

Bourso possède son propre runner (`boursoSidecarService.js:120-210`) au lieu d'utiliser `sidecarProcess.js` : pas de `windowsHide`, pas de codes d'erreur structurés, `stderr` brut potentiellement renvoyé dans `lastError`. `buildBoursoEnv()` transmet toutes les variables `BOURSO_*` (`:100-115`) ; si l'exploitant définit un `BOURSO_PASSWORD` dans l'environnement, il est hérité par le CLI.

**Recommandation** : faire utiliser `sidecarProcess.js` à Bourso, limiter les variables `BOURSO_*` transmises, et homogénéiser la redaction.

---

## 7. Frontend et isolation des profils

### UI-01 — Des identités et des banques sont codées en dur

**Sévérité : moyenne (classification et confidentialité)**

`resolveBankName()` classe **tout compte du profil Sophie** comme BNP Paribas :

```ts
if (lower.includes("bnp") || lower.includes("delporte") || account.userId === "Sophie") {
  return "BNP Paribas";
}
```

(`AccountsTab.tsx:149`)

`getHouseholdMembers()` impose `["Romain", "Sophie"]` (`database.js:605-612`). La stratégie par défaut contient des poches nominatives « PEA Romain », « PEA Sophie », « Livret A Romain », « Livret A Sophie » (`savingsStorage.ts:140-200`). De nombreux défauts `"Romain"` parsèment le stockage et les utilitaires.

**Impact** : tout compte de Sophie est affiché comme BNP, y compris Bourso, Fortuneo ou un compte manuel ; les nouveaux profils héritent de poches nominatives ; le produit est difficilement réutilisable au-delà du foyer d'origine.

**Recommandation** : dériver la banque de `provider`/`metadata.aspspName`, supprimer `account.userId === "Sophie"` et `"delporte"`, rendre le foyer explicite en base, remplacer les libellés nominatifs par des libellés génériques.

---

### UI-02 — La couche API est fragmentée et les erreurs sont souvent avalées

**Sévérité : moyenne**

Le client central `mageApi.ts` est propre et typé, mais une dizaine de modules appellent `fetch` directement : `databaseService.ts`, `tricountStorage.ts`, `savingsStorage.ts`, `userSettings.ts`, `binanceService.ts`, `boursoService.ts`, `blockchainService.ts`, `openSeaService.ts`, `cryptoDatabase.ts`, `geminiAI.ts`, `bankCategorizerAI.ts`, `CurrencyContext.tsx`.

Plusieurs fonctions transforment une panne en résultat vide :

- `getStoredWallets()` retourne `[]` (`databaseService.ts:23-90`) ;
- `getBankCsvUploads()` retourne `[]` (`:227-245`) ;
- `fetchTricountFromDatabase()` retourne `null` (`tricountStorage.ts:55-70`) ;
- `fetchSavingsStrategyFromDatabase()` retourne `null` (`savingsStorage.ts:589-604`) ;
- `fetchUserSettingsFromDatabase()` retourne `null` (`userSettings.ts:148-158`).

**Impact** : une panne serveur ressemble à « aucune donnée » ; l'utilisateur peut recréer des comptes ou des dépenses en croyant avoir perdu les existantes. L'ajout d'un traitement global (401, CSRF, retry) impose de modifier chaque module.

**Recommandation** : unifier tous les appels dans un client unique avec timeout, `AbortController`, typage et erreurs explicites ; ne jamais retourner `[]`/`null` pour masquer une erreur ; distinguer « vide » de « indisponible ».

---

### UI-03 — La session expirée n'est pas gérée globalement

**Sévérité : moyenne**

`mageApi` lève une `MageApiError` avec `status: 401`, mais aucun intercepteur global ne verrouille l'interface. `UserContext` ne vérifie la session qu'au démarrage et au changement de profil (`UserContext.tsx:145-175`). Si le cookie de 7 jours expire ou si le mot de passe est changé ailleurs (`session_version` incrémenté), l'interface reste déverrouillée et affiche des erreurs ou des données en cache.

**Recommandation** : intercepter `401` et `403 USER_MISMATCH` pour déclencher `lockUser()` ; vérifier `/auth/me` périodiquement ou au retour de visibilité ; afficher « session expirée ».

---

### UI-04 — Bundle monolithique et pages très volumineuses

**Sévérité : faible à moyenne (performance et maintenabilité)**

- `SavingsStrategy.tsx` : 4 647 lignes ; `Dashboard.tsx` : 3 529 ; `BudgetTricount.tsx` : 2 831.
- Bundle de production : **1,2 Mo de JavaScript** dans un seul fichier (`dist/assets/index-d06a07a3.js`), sans découpage par route.
- `@typescript-eslint/no-explicit-any` est désactivé, et les réponses API sont souvent typées `any`.
- Helpers dupliqués : `fxRateToEur` dans `Dashboard.tsx` et `AccountsTab.tsx` ; `formatEur` dans `aiContext.ts` et `CurrencyContext.tsx`.

**Impact** : temps de chargement et de rendu élevés sur mobile, risque de régressions, typage peu protecteur sur les données financières.

**Recommandation** : découper les pages en sous-composants et hooks métier, mettre en place `React.lazy` + `Suspense`, créer un module monétaire unique, réactiver progressivement `no-explicit-any`, virtualiser les longues listes.

---

### UI-05 — Accessibilité des modales et des contrôles

**Sévérité : faible**

`AuthModal` a `role="dialog"` et `aria-modal="true"`, mais pas de piège de focus, pas de fermeture par `Échap`, pas de `aria-labelledby` (`AuthModal.tsx:172-180`). Les autres modales suivent probablement le même modèle. Plusieurs boutons icône-only n'ont pas d'`aria-label`.

**Recommandation** : composant `Modal` commun avec focus trap, `Échap`, `aria-labelledby` ; `aria-label` sur les boutons icône-only ; vérifier les contrastes.

---

### UI-06 — Le mode discret est cosmétique et global

**Sévérité : faible**

`formatMoney` remplace les chiffres par `*` au rendu (`CurrencyContext.tsx:90-115`), mais les montants restent dans l'état React, les réponses réseau et le `localStorage`. Le mode est stocké dans `dashboardAnonymous` et piloté par des variables globales de module, partagées entre profils et onglets. La devise est également globale (`mage_currency`).

**Recommandation** : documenter que le mode discret est visuel ; rendre les préférences par profil ; si une vraie confidentialité est attendue, ne pas charger les montants avant déverrouillage.

---

### UI-07 — Code mort et legacy

**Sévérité : information**

- `boursoService.ts` expose `fetchBoursoAccounts`/`syncBoursoAccounts` vers l'ancienne API `/api/bourso/*`, mais n'est importé nulle part.
- `databaseService.getDatabaseStats()` n'est pas utilisé côté frontend.
- Les clés de purge `tricount_${userId}`, `savings_monthly_${userId}`, `savings_goals_${userId}` ne correspondent à aucune clé réellement écrite.

**Recommandation** : supprimer `boursoService.ts` et les routes legacy, aligner les clés de purge, ajouter un test de non-régression sur la suppression de profil.

---

## 8. Tests, qualité, exploitation et documentation

### 8.1 Vérifications exécutées

| Vérification | Résultat exact |
|---|---|
| `npm test` (dernière exécution) | **281/281 passés**, 24 fichiers, 32,7 s, exit 0 |
| Exécutions précédentes pendant l'audit | **279/281**, échecs `tests/storage-flows.test.ts` |
| `npm run type-check` | **OK**, exit 0 |
| `npm run lint` | **0 erreur**, 27 avertissements, exit 0 |
| `npm audit --omit=dev` | **2 vulnérabilités** : `react-router` high, `react-router-dom` moderate |
| Base | `integrity_check=ok`, `foreign_key_check=0`, 27 tables, 1,68 Mo |
| Git | Arbre propre avant l'audit |

### OPS-01 — La suite de tests n'est pas déterministe

**Sévérité : moyenne à élevée (qualité/CI)**

**Constat**

Deux exécutions ont échoué sur `tests/storage-flows.test.ts` (279/281), la dernière a passé (281/281). L'échec est reproductible par intermittence et sa cause est identifiée : `saveStoredExpenses()` pousse automatiquement vers `"Romain"` quel que soit l'utilisateur courant (`tricountStorage.ts:256-262`), ce qui entre en conflit avec le profil du test et la protection anti-écrasement (`database.js:700`).

**Impact**

- `npm test` n'est pas utilisable comme gate CI fiable.
- Les échecs peuvent masquer une vraie régression.
- La confiance dans la suite est réduite.

**Recommandation**

1. Corriger SEC-02, puis vérifier que la suite est stable sur 10 exécutions.
2. Isoler réellement les tests (base/port par worker ou exécution séquentielle vérifiée).
3. Vérifier la configuration Vitest 0.34 (`threads` vs `poolOptions`, `fileParallelism`).
4. Ajouter une CI qui exécute `npm test`, `type-check`, `lint` et `npm audit --omit=dev`.

---

### OPS-02 — Le type-check ne couvre pas le backend

**Sévérité : moyenne**

`tsconfig.json` n'inclut que `src/`. Les 30 fichiers serveur — environ 9 000 lignes de JavaScript — et les tests ne sont pas typés. `npm run type-check` peut donc être vert alors qu'une erreur de forme existe côté serveur.

**Recommandation** : activer `checkJs` sur `server/` avec des JSDoc, ou migrer progressivement les modules critiques en TypeScript ; ajouter les tests au typage.

---

### OPS-03 — Aucune CI et pas de seuil de couverture

**Sévérité : moyenne**

Il n'y a pas de dossier `.github/` ni de configuration CI. La couverture déclarée ne mesure que `src/utils` et `database.js` ; le serveur est couvert par intégration mais non mesuré. Aucun seuil n'est défini.

**Recommandation** : ajouter une CI (tests, type-check, lint, audit), mesurer le serveur, et fixer un seuil progressif.

---

### OPS-04 — Vulnérabilités de dépendances

**Sévérité : moyenne**

`npm audit --omit=dev` remonte 2 vulnérabilités :

| Paquet | Sévérité | Problème | Correctif |
|---|---|---|---|
| `react-router` | **high** | Open redirect via `Link`/`useNavigate`, injection de constructeur SSR, ReDoS | `react-router-dom@7.18.7`, changement majeur |
| `react-router-dom` | moderate | Dépend de la version vulnérable | idem |

L'application est une SPA, donc l'exposition réelle est limitée, mais non nulle. L'outillage est ancien : Vite 4.1, Vitest 0.34, ESLint 8.57.

**Recommandation** : planifier la migration React Router 7 et tester les routes ; mettre à jour Vite/Vitest/ESLint par paliers ; ajouter Dependabot ou Renovate.

---

### OPS-05 — Exploitation : pas de rotation des logs, de limites de ressources ni de sauvegarde planifiée

**Sévérité : faible à moyenne**

Docker est bien construit (utilisateur `node`, healthcheck, port publié sur `127.0.0.1`, Caddy TLS), mais il manque :

- une rotation des logs applicatifs (`console.*` non bornés) ;
- des limites CPU/mémoire dans Compose ;
- une sauvegarde planifiée (le script existe, mais rien ne l'exécute périodiquement) ;
- une supervision des runs `pending`/`error`.

**Recommandation** : ajouter `logging` avec rotation, `deploy.resources.limits`, un cron `npm run db:backup`, et une alerte sur les runs en erreur.

---

### OPS-06 — Dérive documentaire

**Sévérité : moyenne**

- `README.md:140` promet « l'intégralité des comptes et opérations » ; Bourso n'importe que les comptes `banking` et plafonne à 50 pages.
- `README.md:179` affirme que « toutes les commandes sont strictement en lecture seule » ; le CLI Bourso expose des commandes d'écriture (`trade`, `transfer`), même si le dashboard ne les appelle pas.
- `README.md:166` indique que la commande peut être dans le `PATH` ; `resolveBoursoCliPath()` ne cherche que `BOURSO_CLI_PATH` et le workspace (`boursoSidecarService.js:24-47`).
- `.env.example` documente les timeouts BNP/Fortuneo mais pas `BOURSO_TIMEOUT_MS`, `BOURSO_MAX_OUTPUT_BYTES` ni `INSEE_API_KEY`.
- `docs/privacy.md` mentionne les clés API et « certaines préférences », mais pas les dépenses/revenus Tricount, les stratégies d'épargne, l'historique de patrimoine ni les conversations IA en `localStorage`, ni le fait que le contexte IA est tout activé par défaut.

**Recommandation** : nuancer « lecture seule », documenter la couverture réelle et les limites de pages, ajouter les variables Bourso/INSEE, compléter la politique de confidentialité, ajouter une matrice de parité dans le README.

---

### OPS-07 — Documentation de déploiement de bonne qualité

**Sévérité : information (positif)**

`docs/deployment.md` couvre correctement l'architecture mono-serveur, les secrets et permissions, les deux clés locales, les sauvegardes/restauration, les sidecars hors Docker, Caddy, Tailscale, Cloudflare Tunnel et les avertissements `REQUIRE_AUTH`/`AUTH_SETUP_TOKEN`. C'est l'une des parties les plus solides du projet.

---

## 9. Matrice de synthèse par domaine

| Domaine | Verdict | Commentaire |
|---|---|---|
| Authentification | **Bon** | scrypt, timing-safe, sessions signées, setup token |
| Autorisation multi-profil | **Moyen à faible** | serveur globalement bon ; parts de propriété et Tricount à corriger |
| Secrets | **Bon** | AES-GCM, 0600, pas de retour en clair ; Bourso password par défaut |
| Réseau/HTTP | **Bon** | Basic Auth, CSRF, CORS, CSP ; CSP perfectible, CORS localhost large |
| Sidecars BNP/Fortuneo | **Bon** | jobs, MFA/OTP, validation, priorité |
| Sidecar Bourso | **Faible à moyen** | synchrone, 120 s, pas de priorité, erreurs silencieuses, pas de limiteur |
| Intégrité patrimoine | **Moyen** | cash, positions, comptes, snapshots, répartition |
| Budget/Tricount | **Moyen à faible** | logique riche, mais défaut multi-profil et localStorage |
| Épargne/stratégie | **Moyen** | calculs complets, conflit local/serveur |
| Immobilier | **Moyen** | fonctionnel, dépendance préproduction |
| Prêts | **Bon** | amortissement correct, cas mensualité trop basse à valider |
| Marché/ETF | **Moyen** | fonctionnel, sources non contractuelles, catalogue statique |
| Crypto | **Moyen à bon** | multi-chaînes, erreurs 502, RPC publics tout-ou-rien |
| IA | **Moyen** | proxy serveur et outils, mais opt-in par défaut trop large |
| Sauvegardes/restauration | **Très bon** | cohérence, intégrité, permissions, rétention |
| Suppression de profil | **Très bon** | transaction, VACUUM, miroirs, backups |
| Tests | **Moyen** | 281 tests, mais suite non déterministe |
| Dépendances | **Moyen** | React Router high en production |
| Documentation | **Moyen** | déploiement excellent, parité sidecars/IA à corriger |

---

## 10. Plan de remédiation recommandé

### Phase 0 — Isolation et intégrité (priorité maximale)

1. **SEC-02** : supprimer les `"Romain"` par défaut de `tricountStorage.ts`, passer `currentUser` partout, namespacer le `localStorage`, tester Sophie.
2. **SEC-01** : réserver les mutations de parts et de compte au propriétaire, valider les noms de propriétaires contre les profils/foyer.
3. **DATA-06** : utiliser `distributeValue(..., account.userId)` dans `getOverview`.
4. **DATA-01 à DATA-05** : corriger le cash Bourso, réconcilier positions/comptes, créer les snapshots sidecar, ne jamais écrire 0 pour un solde absent.
5. **SEC-03** : corriger la purge de profil et documenter le stockage local.
6. **OPS-01** : rendre `npm test` déterministe, puis ajouter une CI.

### Phase 1 — Sécurité de déploiement

7. **SEC-07** : sécurité indépendante de `NODE_ENV` ; refuser `HOST=0.0.0.0` sans Basic Auth/jeton.
8. **SEC-06** : exonérer le callback OAuth du Basic Auth, ou documenter et tester le parcours.
9. **SEC-05** : révocation réelle au logout et timeout d'inactivité.
10. **SEC-09** : message générique pour les 500.
11. **SEC-10** : limiteurs et verrous sur les synchronisations et écritures.
12. **SEC-12 / SEC-13** : limiteur Basic et `trust proxy` explicite.
13. **SEC-15** : opt-in IA réel et purge des conversations.

### Phase 2 — Parité et fiabilité des intégrations

14. **INT-01** : job asynchrone Bourso, timeout aligné, MFA/QR, annulation, priorité, rate limiting, validation du `connectionId`, `saveCredentials` opt-in.
15. **INT-02** : propager `warnings`, `truncated` et `payload.status` ; statut `partial`.
16. **DATA-13** : nettoyage des doublons en dry-run par défaut.
17. **INT-04 / INT-05** : seuils de poussière, quarantaine, retries RPC, statut partiel.
18. **INT-08** : endpoint Cerema de production et cache.
19. **INT-07** : validation des ISIN et cache négatif.
20. **DATA-10** : dernier taux connu ou blocage explicite.

### Phase 3 — Robustesse, qualité et documentation

21. **DATA-07 / DATA-08 / DATA-09** : clé de réconciliation stable, archivage plutôt que suppression, contraintes relationnelles.
22. **DATA-11 / DATA-12 / DATA-15** : GET sans écriture, historique serveur, résolution de conflit local/serveur.
23. **INT-03 / INT-11** : classification `EMPLOYEE_SAVINGS`, classes d'actifs, positions sans identifiant.
24. **UI-01 à UI-07** : banque dérivée du provider, client API unique, gestion globale du 401, découpage des pages, accessibilité, nettoyage du legacy.
25. **OPS-02 à OPS-06** : typage du serveur, CI, dépendances, exploitation, documentation.

---

## 11. Checklist « le projet est-il prêt ? »

| Question | Réponse |
|---|---|
| Peut-on l'exposer sur Internet ? | **Oui, avec précautions** : HTTPS, Basic Auth long, `AUTH_SETUP_TOKEN`, `REQUIRE_AUTH=true`, sauvegarde des deux clés. Risques résiduels : sessions non révocables, CORS localhost, callback Basic. |
| Les données bancaires sont-elles bien protégées ? | **Oui dans l'ensemble** : secrets chiffrés, sidecars sandboxés, permissions 0600. Le mot de passe Bourso stocké par défaut reste le point le plus sensible. |
| Les chiffres du patrimoine sont-ils fiables ? | **Partiellement** : Enable Banking/CSV/crypto sont cohérents ; les sidecars peuvent dériver (cash, positions, comptes, snapshots). |
| Le couple est-il correctement isolé ? | **Serveur : oui** ; **frontend Tricount : non** à cause des défauts `"Romain"` et du localStorage partagé. |
| Les parts de propriété sont-elles sûres ? | **Non** : un co-owner peut réécrire les parts et modifier le compte. |
| Les trois sidecars sont-ils équivalents ? | **Non** : BNP/Fortuneo sont proches ; Bourso reste structurellement en retrait. |
| Les sauvegardes sont-elles sûres ? | **Oui**, à condition de sauvegarder aussi `data/.mage-secret` et `data/.mage-session-secret`. |
| L'IA respecte-t-elle la vie privée ? | **Le mécanisme existe**, mais le défaut « tout envoyer » contredit la promesse de choix explicite. |
| Les tests sont-ils verts ? | **Oui en apparence (281/281)**, mais non déterministes : des exécutions échouent sur `storage-flows`. |
| Les dépendances sont-elles à jour ? | **Non** : React Router high en production. |
| La base est-elle intègre ? | **Oui structurellement** (`integrity_check=ok`, 0 FK), avec des anomalies de cycle de vie (1 compte LOAN orphelin, 7 runs pending). |

---

## 12. Points à confirmer avec le produit

1. **Parts de propriété** : un co-owner doit-il pouvoir modifier les parts et le compte, ou seulement consulter ?
2. **Tricount** : le budget est-il volontairement partagé au niveau du navigateur, ou chaque profil doit-il avoir ses propres clés ?
3. **Foyer Romain/Sophie** : le couple historique doit-il rester implicite, ou faut-il un consentement explicite comme pour les profils personnalisés ?
4. **Comptes/positions absents** : archivage automatique ou conservation historique avec statut `stale` ?
5. **Mot de passe Bourso** : la conservation par défaut est-elle un choix assumé ?
6. **Snapshots sidecar** : fréquence souhaitée (par run, par jour, par compte) ?
7. **IA** : les catégories doivent-elles être désactivées par défaut ? Les conversations doivent-elles être conservées ?
8. **Historique de patrimoine** : doit-il devenir serveur pour être multi-appareils ?
9. **Cerema** : l'endpoint de préproduction est-il intentionnel ? Existe-t-il un endpoint de production accessible ?
10. **Stablecoins** : le plancher à 0,92 € est-il une politique produit ou une approximation temporaire ?
11. **React Router** : migration v7 planifiée ou mitigation des open redirects ?
12. **Bourso** : supporter le QR code dans l'UI ou documenter son absence ?

---

## 13. Annexes

### 13.1 Fichiers inspectés

**Serveur** : `server.js`, `server/connectors/enableBanking.js`, `server/connectors/types.js`, `server/db/mageSchema.js`, `server/lib/admin.js`, `rateLimit.js`, `secrets.js`, `securityHeaders.js`, `session.js`, `setupAuth.js`, `validate.js`, `server/routes/mage.js`, `server/services/authService.js`, `bnpSidecarService.js`, `boursoSidecarService.js`, `cryptoService.js`, `csvImportService.js`, `etfService.js`, `fortuneoSidecarService.js`, `loans.js`, `marketData.js`, `ownership.js`, `mageRepository.js`, `realEstate.js`, `sidecarFormat.js`, `sidecarPriority.js`, `sidecarProcess.js`, `syncService.js`, `transactions.js`, `userDataService.js`, `userSecretsService.js`, `src/utils/database/database.js`, `init.js`.

**Frontend** : `src/App.tsx`, `main.tsx`, contextes (`UserContext`, `CurrencyContext`), pages (`Dashboard`, `Patrimoine`, `BudgetTricount`, `Savings`, `SavingsStrategy`, `Market`, `AIAnalysis`, `Settings`, `Strategy`), composants (`AuthModal`, `Sidebar`, `TopHeader`, `RichText`, `WalletCard`, `WalletForm`, `SavingsProjectionPanel`, `MarketClock`, `NFTCard`, `ErrorBoundary`, `CashflowSpaghetti`, composants `patrimoine/*`), services (`mageApi`), utils (`aiContext`, `aiTools`, `apiBase`, `bankCategorizerAI`, `binanceService`, `blockchainService`, `boursoService`, `cryptoDatabase`, `csv`, `csvAnalytics`, `csvParserOptimized`, `databaseService`, `geminiAI`, `openSeaService`, `passwordStrength`, `richText`, `savingsStorage`, `storage`, `theme`, `themeToggle`, `tricountStorage`, `userSettings`, `walletTypes`, `wealthHistory`), types.

**Tests** : `ai-advisor`, `auth-security`, `bnp-sidecar`, `bnp-sidecar-job`, `bourso-sidecar`, `csv-import`, `currency-context`, `database-layer`, `etf-lookthrough`, `fortuneo-sidecar`, `fortuneo-sidecar-job`, `p0-regressions`, `mage-api`, `mage-enable-banking`, `mage-unit`, `security-hardening`, `server-api`, `sidecar-priority`, `sidecar-process`, `sidecar-routes`, `storage-flows`, `transaction-cleanup`, `utils-unit`, `wealth-history`, `global-setup`, `helpers`, `setup`, `shims`.

**Configuration/documentation** : `package.json`, `vitest.config.ts`, `vite.config.ts`, `tsconfig.json`, `.eslintrc.cjs`, `.env.example`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `docs/deployment.md`, `docs/privacy.md`, `docs/terms.md`, `secrets/README.md`, `scripts/backup-database.js`, `backup-retention.js`, `prune-backups.js`, `prepare-docker-data.js`, `restore-database.js`, `README.md`, audit du 25/11.

### 13.2 Commandes exécutées

```bash
npm test
npm run type-check
npm run lint
npm audit --omit=dev
node -e "…"   # agrégats readonly sur copie /tmp de mage.db
git status --porcelain
```

### 13.3 Glossaire

| Terme | Définition |
|---|---|
| **Sidecar** | CLI local qui se connecte directement à la banque et exporte les données |
| **Enable Banking** | Agrégation bancaire DSP2 utilisée comme source alternative |
| **MFA/OTP** | Validation forte par SMS, application ou code à usage unique |
| **Holding** | Position d'investissement |
| **Snapshot** | Relevé de solde daté utilisé pour l'historique de patrimoine |
| **Priorité sidecar** | Remplacement des comptes Enable Banking d'une banque par ceux du sidecar |
| **Réconciliation** | Suppression ou archivage des entités absentes du dernier export |
| **Fail-closed** | En cas d'erreur, conserver l'état précédent plutôt que d'écrire un résultat partiel |

---

## 14. Conclusion

MAGE est un projet **sérieux, riche et globalement bien conçu**, avec une vraie culture de sécurité et une architecture local-first cohérente. Les fondations sont bonnes : authentification solide, secrets chiffrés, sidecars sandboxés, sauvegardes vérifiées, suppression de profil complète, documentation de déploiement de qualité.

Les priorités ne sont pas de réécrire l'application, mais de **verrouiller les frontières entre profils** et de **fiabiliser les données** :

1. **Corriger le multi-profil Tricount** (`"Romain"` codé en dur, `localStorage` partagé) — c'est le défaut le plus concret, il casse les écritures de Sophie et rend la suite de tests instable.
2. **Restreindre les mutations de parts de propriété** au propriétaire et valider les noms de profils.
3. **Corriger la répartition du reliquat** dans `getOverview`.
4. **Terminer l'intégrité sidecar** : cash Bourso, positions/comptes obsolètes, snapshots, erreurs partielles, soldes absents.
5. **Durcir le déploiement** : sécurité indépendante de `NODE_ENV`, callback OAuth, révocation de session, rate limiting des synchronisations.
6. **Rendre `npm test` déterministe**, typer le serveur et ajouter une CI.
7. **Traiter React Router** et aligner la documentation sur le comportement réel.

Une fois ces points traités, le projet passera d'un excellent outil personnel à un outil **fiable pour un foyer**, avec une isolation nette entre les profils et une comptabilité patrimoniale défendable.

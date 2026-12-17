# Audit complet — sécurité, données, API, frontend et parité des sidecars

**MAGE · état des lieux au 11 décembre 2026**

| | |
|---|---|
| **Date de l'audit** | 11 décembre 2026 |
| **Objet** | Audit complet : sécurité, isolation des profils, intégrité des données, API, frontend, exploitation, et alignement fonctionnel des sidecars BNP Paribas, BoursoBank et Fortuneo |
| **Périmètre** | `server.js`, 31 modules serveur, 58 fichiers frontend, 30 fichiers de tests, scripts de sauvegarde/restauration, Docker/Caddy, documentation et base SQLite |
| **Version auditée** | Commit `06fde3b` (`chore(license): passer à Apache 2.0 avec Commons Clause`), dernier commit de code `bfdbd6b` |
| **Nature** | Audit documentaire et vérification empirique sur une copie ouverte en lecture seule de la base |
| **Modifications de code** | **Aucune.** Seul ce rapport a été créé. |

> **Note de lecture.** Les identifiants d'audit précédents (`SEC-`, `DATA-`, `INT-`, `UI-`, `OPS-`, `SID-`) sont conservés pour permettre le suivi. Chaque ancien constat est reclassé en **Corrigé**, **Partiel** ou **Ouvert** au chapitre 11. Aucun libellé de compte, solde, IBAN, position, identifiant ou secret n'est reproduit dans ce rapport.

---

## 1. Synthèse exécutive

**Le projet a nettement progressé depuis l'audit du 7 décembre. Les trois défauts majeurs des sidecars sont corrigés dans le code. Les risques résiduels sont désormais concentrés sur l'isolation multi-profil, la sécurité de session et la fiabilité de quelques chemins de données.**

Cinq commits ont suivi l'audit du 7 décembre :

| Commit | Date | Effet |
|---|---|---|
| `a7a1ca5` | 11/12 11:44 | Cash réel du compte-titres BoursoBank |
| `c8adc5c` | 11/12 12:35 | Mot de passe BoursoBank plus jamais stocké, purge des anciens secrets, cash fiabilisé |
| `bfdbd6b` | 11/12 15:04 | BoursoBank passe en tâche asynchrone, runner sandboxé, réconciliation des comptes, snapshots, priorité Enable Banking, limiteur |
| `dff4cec` | 11/12 15:08 | Refonte complète de la documentation |
| `06fde3b` | 11/12 15:12 | Licence Apache 2.0 avec Commons Clause |

**Les acquis vérifiés :**

- BoursoBank n'est plus synchrone : job asynchrone, timeout porté à 300 s, annulation, verrou par profil, validation du `connectionId`, limiteur d'identifiants.
- Le mot de passe BoursoBank n'est plus stocké : le coffre ne contient plus que l'identifiant client, et une purge au démarrage supprime les anciennes valeurs.
- Les trois sidecars réconcilient désormais les comptes absents d'un export complet (`sidecarReconciliation.js`).
- Les trois sidecars enregistrent des snapshots de solde (BNP `:323`, Fortuneo `:377`, Bourso `:842`).
- Les trois sidecars appliquent la priorité sur Enable Banking, y compris BoursoBank (`boursoSidecarService.js:1055`).
- `EMPLOYEE_SAVINGS` est mappé pour les trois banques (`sidecarFormat.js:37-43`).
- Les routes legacy `/api/bourso/*` ont disparu de `server.js`.
- La suite de tests est stable : **333/333**, 26 fichiers, 13,1 s, exécution séquentielle (`threads: false`).
- La création de profil est fermée par défaut en production sans `AUTH_SETUP_TOKEN`.

**Les risques principaux qui restent ouverts :**

1. **Le Tricount n'est toujours pas multi-profil.** Les écritures retombent sur `"Romain"` (`tricountStorage.ts:98`, `:117`, `:135`, `:304`, `:388`, `:446`, `:542`). Depuis le durcissement serveur, les requêtes de Sophie sont refusées en `403 USER_MISMATCH` : ses dépenses ne sont plus persistées du tout, et l'échec est silencieux.
2. **Un co-owner peut réécrire les parts et modifier le compte.** `getAccount()` autorise un simple détenteur de part (`mageRepository.js:231-240`), et `updateAccount()` comme `replaceOwnerships()` s'appuient dessus (`:286-322`, `:1480-1512`). La table `account_ownerships` est vide aujourd'hui : le risque est latent, pas actif.
3. **Les données financières restent en clair dans `localStorage`.** La purge de profil ne supprime toujours pas les clés réellement utilisées pour le budget et les stratégies mensuelles (`storage.ts:155-165`).
4. **Un solde absent peut encore être écrit à zéro.** BNP et Fortuneo utilisent `finiteNumber(balance, 0)` (`bnpSidecarService.js:305`, `fortuneoSidecarService.js:358`) et Enable Banking `balance?.amount ?? 0` (`enableBanking.js:555`). Les snapshots sont désormais protégés, mais le compte lui-même peut être remis à zéro.
5. **La session n'est pas révocable.** Le logout efface le cookie sans invalider le jeton (`session.js:60-78`, `routes/mage.js:526-531`). Un cookie volé reste valide 7 jours.
6. **Le callback OAuth reste derrière HTTP Basic.** Le middleware Basic n'exonère que `/api/health`, `/healthz` et `/api/csp-report` (`server.js:171-199`). Avec `REQUIRE_AUTH=true`, un retour bancaire peut recevoir `401`.
7. **Les snapshots sidecar sont implémentés mais pas encore observés.** La base contient toujours **0 snapshot** BNP/Bourso/Fortuneo : le dernier run Bourso date du 11 décembre à 12:23 (heure locale), avant les correctifs de 12:35 et 15:04. Deux comptes d'investissement ont encore un `cash_balance` nul.
8. **Le frontend n'a ni gestion globale du 401, ni client API unifié, ni découpage du bundle.** 1,2 Mo de JavaScript en un seul fichier, 12 modules qui appellent `fetch` directement, erreurs transformées en `[]` ou `null`.

### Chiffres clés

| Indicateur | Valeur |
|---|---:|
| Fichiers serveur | 31 modules + `server.js` |
| Fichiers frontend TS/TSX | 58 |
| Fichiers de tests | 30 (26 fichiers exécutés) |
| Lignes de code analysées | ≈ 54 500 (≈ 16 000 serveur, 38 487 frontend) |
| Tests | **333/333**, 26 fichiers, 13,1 s |
| `npm run type-check` | OK (mais `src/` seulement) |
| `npm run lint` | 0 erreur, **27 avertissements** |
| `npm audit --omit=dev` | **2 vulnérabilités** (1 high, 1 moderate) |
| Bundle de production | **1 256 538 octets** JS + 75 834 octets CSS, un seul chunk |
| Base SQLite | 27 tables, 2,13 Mo, `integrity_check=ok`, 0 violation FK |
| Comptes | 24 (6 BNP, 4 Bourso, 4 Fortuneo, 3 Enable Banking archivés, 6 EVM, 1 CSV) |
| Transactions | 2 191 |
| Positions | 20 (3 sans ISIN ni ticker) |
| Snapshots | 16 (9 Enable Banking, 6 crypto, 1 CSV, **0 sidecar**) |
| Sync runs | 47 (30 succès, 9 erreurs, 1 partiel, **7 pending**) |
| Secrets en coffre | 4 (3 identifiants bancaires, 1 clé Gemini) — **aucun mot de passe** |
| Parts de propriété | **0** |

### Verdict par domaine

| Domaine | Verdict | Commentaire |
|---|---|---|
| Authentification | **Bon** | scrypt, timing-safe, sessions signées, jeton de setup |
| Autorisation multi-profil | **Moyen à faible** | serveur bon ; parts de propriété et Tricount à corriger |
| Secrets et chiffrement | **Bon** | AES-256-GCM, aucun mot de passe bancaire stocké |
| Surface HTTP et réseau | **Moyen** | Basic, CSRF, CORS, CSP ; session non révocable, callback Basic, rate limiting incomplet |
| Sidecar BNP | **Bon** | job, MFA, réconciliation, snapshots, priorité |
| Sidecar Fortuneo | **Bon** | job, OTP, réconciliation, snapshots, priorité |
| Sidecar BoursoBank | **Moyen à bon** | aligné sur l'essentiel ; parsing fragile, MFA passif, transactions limitées |
| Intégrité patrimoniale | **Moyen** | cash et réconciliation corrigés ; soldes zéro, reliquat, FX, orphelins |
| Budget et épargne | **Moyen à faible** | isolation locale toujours cassée |
| Immobilier, prêts, marché, crypto | **Moyen à bon** | fonctionnel ; dépendances externes fragiles |
| Frontend | **Moyen** | riche mais monolithique, erreurs avalées, session non surveillée |
| Sauvegardes et restauration | **Très bon** | cohérence, intégrité, permissions, rétention, purge des backups (revue de code ; script non réexécuté) |
| Tests et CI | **Moyen** | suite stable et étoffée ; pas de CI, serveur non typé |
| Documentation | **Bon** | refonte récente ; quelques écarts ciblés |

---

## 2. Méthodologie

L'audit a combiné cinq sources :

1. **Lecture intégrale des couches structurantes** : `server.js`, `server/routes/mage.js`, `server/lib/*`, `server/db/mageSchema.js`, les 31 services, les scripts de sauvegarde/restauration et les configurations.
2. **Audit dédié des trois sidecars** : lecture complète de `bnpSidecarService.js`, `boursoSidecarService.js`, `fortuneoSidecarService.js`, de `sidecarProcess.js`, `sidecarFormat.js`, `sidecarPriority.js`, `sidecarReconciliation.js`, des routes `/sidecar/*` et de `ConnectionsTab.tsx`.
3. **Revue frontend par domaine** : stockages locaux, contexte utilisateur, client API, contexte IA, pages critiques, composants patrimoine.
4. **Vérification empirique** : copie de `mage.db` + `-wal` + `-shm` dans `/tmp`, ouverture en `readonly`, `integrity_check`, `foreign_key_check`, agrégats par provider, contrôles d'orphelins, de doublons et de cohérence.
5. **Exécution des vérifications** : `npm test`, `npm run type-check`, `npm run lint`, `npm audit --omit=dev`.

**Limites :**

- Aucun appel bancaire réel, aucune session sidecar live, aucun parcours OAuth Enable Banking réel.
- Aucun build Docker ni test navigateur de bout en bout.
- `.env.production.example` n'a pas été lu intégralement (famille `.env`) ; les variables sont analysées via `docker-compose.yml`, `server.js` et `docs/`.
- Les tests écrivent uniquement dans `.test-tmp` ; la base personnelle n'a été ouverte qu'en lecture seule sur copie.
- La base représente l'état observé au 11 décembre 2026. Les snapshots sidecar et les runs `pending` peuvent évoluer après la prochaine synchronisation réelle.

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
| `server.js` | Bootstrap Express, sécurité HTTP, Basic Auth, CORS, sessions, routes legacy, proxys Binance/OpenSea, routes `/api/database/*` |
| `server/routes/mage.js` | Toutes les routes `/api/mage/*` : auth, secrets, comptes, transactions, positions, connexions, sidecars, immobilier, prêts, marché, crypto, IA |
| `server/db/mageSchema.js` | Schéma additif : comptes, connecteurs, transactions, positions, snapshots, runs, immobilier, prêts, parts, cache prix, credentials, secrets |
| `server/services/mageRepository.js` | Persistance et agrégation du patrimoine |
| `server/services/syncService.js` | Orchestration Enable Banking et `syncAll` |
| `server/connectors/enableBanking.js` | JWT RS256, sessions, comptes, transactions |
| `server/services/bnpSidecarService.js` | Job BNP, MFA par fichiers privés |
| `server/services/boursoSidecarService.js` | Job Bourso, comptes/positions/transactions, credentials |
| `server/services/fortuneoSidecarService.js` | Job Fortuneo, OTP SMS, positions |
| `server/services/sidecarProcess.js` | Exécution contrôlée des CLI, timeout, limite de sortie, redaction |
| `server/services/sidecarReconciliation.js` | Archivage des comptes absents d'un export complet |
| `server/services/sidecarPriority.js` | Priorité sidecar sur Enable Banking |
| `server/services/sidecarFormat.js` | Conversions partagées, détection épargne salariale |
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

### 3.4 Flux fonctionnels

- **Authentification** : profil + mot de passe scrypt → cookie `mage_session` signé HMAC, 7 jours, `HttpOnly`, `SameSite=Lax`. Basic Auth optionnel ou obligatoire en production. Création de profil protégée par `AUTH_SETUP_TOKEN` (fermée en production sans jeton).
- **Enable Banking** : `/start` crée un connecteur avec `state = userId.nonce` ; callback public au niveau session mais état vérifié ; échange du code ; import comptes + transactions ; snapshot par compte.
- **Sidecars** : les trois passent désormais par un job asynchrone. BNP et Fortuneo utilisent le runner partagé et un broker de fichiers MFA/OTP ; Bourso utilise son runner, détecte la validation mobile dans la sortie et attend jusqu'à 300 s.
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
| Égalisation de timing | **Bon** : hash factice pour utilisateur inconnu | `authService.js:88-89`, `:147-170` |
| Comparaison temps constant | **Bon** | `authService.js:74-82`, `session.js:90-100` |
| Session signée | **Bon** : HMAC-SHA256, `exp`, `sv` | `session.js:32-104` |
| Vérification en base | **Bon** : `session_version` contrôlé à chaque requête | `server.js:246-261` |
| Cookie | **Bon** : HttpOnly, SameSite=Lax, Secure en production | `session.js:154-166` |
| Basic Auth | **Bon** : timing safe, placeholder refusé | `server.js:103-110`, `:188-196` |
| Jeton de setup | **Bon** : temps constant, longueur minimale, fermé en production | `setupAuth.js:20-51` |
| CSRF | **Correct** : `Origin` + SameSite, sans jeton dédié | `server.js:203-212` |
| IDOR | **Bon dans l'ensemble** : session + `rejectUserMismatch` + repository scoped | `server.js:286`, `session.js:207-228` |
| Secrets | **Bon** : AES-256-GCM, statuts uniquement | `secrets.js`, `userSecretsService.js` |
| Redaction API | **Bon** : `publicAccount`, `publicConnection`, `publicSyncResult` | `routes/mage.js:180-250` |
| Traversée de chemin | **Bon** : regex + confinement `DATA_DIR` | `server.js:325-345` |
| Injection SQL | **Bon** : requêtes préparées, colonnes whitelistées | `database.js:280-315` |
| Injection de commande | **Bon** : `spawn` sans shell | `server.js`, `sidecarProcess.js` |
| Environnement CLI | **Bon** : allowlist + HOME temporaire `0600` | `sidecarProcess.js:11-56` |
| Limite de sortie CLI | **Bon** : 10 Mo | `sidecarProcess.js:120-160` |
| Sauvegardes | **Très bon** | `scripts/backup-database.js`, `restore-database.js` |
| Suppression de profil | **Très bon** | `userDataService.js` |

### SEC-01 — Un co-owner peut réécrire les parts et modifier le compte

**Sévérité : élevée (autorisation) — statut : ouvert, latent**

**Constat**

`getAccount()` autorise un simple détenteur de part (`mageRepository.js:231-240`). `updateAccount()` (`:286-322`) et `replaceOwnerships()` (`:1480-1512`) s'appuient sur cette même règle. La route `PUT /accounts/:id/ownership` (`routes/mage.js:1383-1393`) permet donc à un co-owner de supprimer toutes les parts et d'en recréer d'autres. `normalizeShares()` accepte n'importe quel `ownerName` jusqu'à 120 caractères (`ownership.js:12-53`), sans vérifier qu'il correspond à un profil existant.

`PATCH /accounts/:id` (`routes/mage.js:1055-1110`) permet aussi au co-owner de modifier le nom, le solde, la devise, la couleur, l'état archivé et les métadonnées.

**Preuve observée**

La table `account_ownerships` contient **0 ligne** dans la base auditée. Aucun compte n'est partagé aujourd'hui : le risque est donc latent, mais le code l'autorise dès qu'une part est créée.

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

**Sévérité : élevée (intégrité et confidentialité) — statut : ouvert (déjà documenté le 7 décembre)**

**Constat**

Les clés `localStorage` restent globales, sans suffixe de profil : `mage_tricount_expenses`, `mage_tricount_incomes`, `mage_tricount_monthly_configs` (`tricountStorage.ts:89-91`).

Plusieurs chemins d'écriture ne reçoivent pas le profil actif et retombent sur `"Romain"` :

- `fetchTricountFromDatabase()` et `pushTricountToDatabase()` ont `userId = "Romain"` par défaut (`:98`, `:117`) ;
- `syncTricountWithDatabase()` a le même défaut (`:135`) et est appelée sans argument au chargement du module (`:258`) ;
- `saveStoredExpenses()` appelle `pushTricountToDatabase()` sans utilisateur (`:304`) ;
- `deleteExpense()` a `userId = "Romain"` par défaut (`:388`) ;
- `saveStoredIncomes()` fait de même (`:422`) ;
- `deleteIncome()` a `userId = "Romain"` par défaut (`:446`) ;
- `saveMonthlyConfig()` fait de même (`:542`).

Les pages `BudgetTricount.tsx` et `AccountsTab.tsx` appellent ces fonctions sans jamais passer `currentUser`.

**Impact**

- Le durcissement serveur (`rejectUserMismatch`) rend ce défaut bloquant : les requêtes de Sophie partent avec `user_id=Romain` et reçoivent `403 USER_MISMATCH`. Ses dépenses ne sont **plus persistées du tout**, et l'échec est silencieux.
- Une suppression locale peut être annulée par la fusion serveur au prochain chargement.
- Sur un navigateur partagé, les données d'un profil restent visibles pour l'autre.
- La synchronisation initiale au chargement du module peut réinjecter des données avant tout déverrouillage.

**Recommandation**

1. Supprimer tous les `userId = "Romain"` par défaut ; rendre le profil obligatoire.
2. Passer `currentUser` à toutes les fonctions de stockage et de synchronisation.
3. Namespacer les clés `localStorage` par profil ou les vider au changement de profil.
4. Ajouter un test « Sophie ajoute, modifie et supprime une dépense » avec vérification serveur.
5. Ajouter une tombstone de suppression côté serveur.

---

### SEC-03 — Données financières en clair dans `localStorage`, purge incomplète

**Sévérité : élevée (confidentialité) — statut : partiel**

**Constat**

Sont stockés en clair dans `localStorage` :

- le budget complet : dépenses, revenus, configurations mensuelles (`tricountStorage.ts:89-91`) ;
- les stratégies d'épargne : revenus, patrimoine, poches, capitaux (`savingsStorage.ts:523`) ;
- les stratégies mensuelles sous une clé **globale** `mage_monthly_savings_strategies` (`savingsStorage.ts:549`) ;
- l'historique du patrimoine net (`wealthHistory.ts:35`) ;
- les conversations avec le conseiller IA (`AIAnalysis.tsx:47`, `:120-125`) ;
- les paramètres utilisateur, après retrait des secrets (`userSettings.ts:64-140`).

La suppression de profil ne purge pas les bonnes clés (`storage.ts:155-165`) : elle supprime `tricount_${userId}`, `savings_monthly_${userId}`, `savings_goals_${userId}`, alors que les clés réellement utilisées sont `mage_tricount_*` et `mage_monthly_savings_strategies`. Manquent aussi `mage_users`, `mage_current_user`, `mage_currency`, `mage_eur_usd_rate` et `dashboardAnonymous`.

**Impact**

- Fuite de l'intégralité du patrimoine et du budget en cas de XSS future, d'extension malveillante, de poste partagé ou de profil navigateur non chiffré.
- La suppression de profil donne une fausse impression d'effacement.
- Le verrou de profil protège l'interface, pas les données au repos.

**Recommandation**

1. Corriger immédiatement la liste des clés purgées et ajouter les clés globales.
2. Documenter le modèle de menace : verrou d'interface ≠ chiffrement local.
3. Envisager IndexedDB avec chiffrement applicatif, ou au minimum une purge au logout et une option « ne pas conserver les conversations IA ».
4. Ajouter un test de suppression de profil vérifiant qu'aucune clé métier ne subsiste.

---

### SEC-04 — Le foyer Romain/Sophie est implicite et contourne le consentement

**Sévérité : moyenne (autorisation, conditionnée au mode de déploiement) — statut : ouvert**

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

**Sévérité : moyenne — statut : ouvert**

**Constat**

Les sessions sont stateless : `createSessionToken()` signe `{u, sv, iat, exp}` (`session.js:60-78`). `POST /auth/logout` se contente de `clearSessionCookie()` (`routes/mage.js:526-531`). Aucune liste de révocation, aucun `jti`, aucun compteur n'est modifié. Seuls un changement de mot de passe (`session_version + 1`) ou la suppression du profil invalident les jetons.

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

Le middleware Basic (`server.js:170-198`) n'exonère que `/api/health`, `/healthz` et `/api/csp-report`. Le callback `/api/mage/connections/enable-banking/callback` est public au niveau session (`server.js:232-243`, `routes/mage.js:1574`), mais pas au niveau Basic. En mode Docker, `REQUIRE_AUTH=true` est imposé (`docker-compose.yml`).

**Impact**

Le retour de la banque peut renvoyer `401` sur un appareil qui ne rejoue pas les identifiants Basic (navigation privée, navigateur externe ouvert par la banque). Le flux dépend du cache d'identifiants du navigateur.

**Recommandation**

1. Exonérer explicitement le callback du Basic, en conservant le `state` à nonce et une limitation de débit.
2. Ou documenter que le callback exige un navigateur déjà authentifié Basic.
3. Ajouter un test d'intégration avec `REQUIRE_AUTH=true`.

---

### SEC-07 — La sécurité par défaut dépend de `NODE_ENV` et de `HOST`

**Sévérité : moyenne (déploiement) — statut : partiel**

**Constat**

- `resolveSetupAuth()` ferme `/auth/setup` en production sans jeton (`setupAuth.js:20-34`) : **corrigé**.
- `requireAuth` n'est vrai par défaut qu'en production (`server.js:96-100`).
- `npm start` et `npm run server` ne définissent pas `NODE_ENV` (`package.json`) : `npm start` lance Vite dev + `node --watch`.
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

**Sévérité : moyenne (défense en profondeur) — statut : ouvert**

**Constat**

`script-src 'self' 'unsafe-inline'`, `style-src 'unsafe-inline'`, `connect-src https:` (`securityHeaders.js:17-33`). La CSP est servie en `Report-Only` sauf `CSP_MODE=enforce` (`:58`). Le front n'a pas de sink HTML direct, ce qui limite le risque, mais une XSS future pourrait exécuter du script inline et exfiltrer vers n'importe quel HTTPS.

**Recommandation**

1. Remplacer le script inline de thème par un hash ou un nonce, puis retirer `'unsafe-inline'`.
2. Restreindre `connect-src` aux domaines réellement utilisés.
3. Passer en `enforce` après analyse des rapports.
4. Ajouter un test de non-régression sur les en-têtes.

---

### SEC-09 — Les erreurs 500 renvoient le message interne

**Sévérité : moyenne (fuite d'information) — statut : ouvert**

**Constat**

Le gestionnaire du routeur patrimoine renvoie systématiquement `error.message` et `error.code`, quel que soit le statut (`routes/mage.js:2579-2597`). Le gestionnaire global de `server.js:1406-1418` est, lui, générique.

**Impact**

Des erreurs SQLite (`UNIQUE constraint failed`, noms de tables/colonnes), des chemins de fichiers ou des messages de bibliothèques peuvent atteindre le navigateur.

**Recommandation**

1. Pour `status >= 500`, renvoyer un message générique et un code stable.
2. Journaliser le détail côté serveur uniquement.
3. Conserver les messages métier pour les 4xx contrôlées.
4. Ajouter un test de non-fuite.

---

### SEC-10 — Rate limiting absent sur plusieurs proxys et écritures, pas de verrou de synchronisation

**Sévérité : moyenne (abus/DoS) — statut : partiel**

**Constat**

Sont dépourvus de limiteur :

- `POST /api/binance/account` (`server.js:459`) ;
- les trois routes OpenSea (`server.js:514`, `:552`, `:593`) ;
- les routes `/api/database/*` (`server.js:640-1350`) ;
- la majorité des écritures patrimoine (`POST/PATCH/DELETE /accounts`, `/properties`, `/loans`, `/crypto/*`) ;
- `POST /connections/sync-all` (`routes/mage.js:1614`), `/connections/:id/sync`, `/accounts/:id/sync`, `/market/refresh` (`:2397`), `/crypto/sync-all` (`:2526`).

Les sidecars disposent désormais d'un limiteur d'identifiants et d'un verrou par profil. Enable Banking n'a **aucun verrou** : deux synchronisations simultanées restent possibles (routes `/accounts/:id/sync`, `/connections/:id/sync` et `/connections/sync-all`).

**Impact**

Un profil authentifié, ou un cookie volé, peut déclencher des appels bancaires ou de marché en boucle, saturer SQLite, remplir les journaux ou faire blacklister les clés API. Les écritures concurrentes peuvent entrelacer les imports.

**Recommandation**

1. Appliquer un limiteur générique aux écritures (`120/min/IP+profil`) et un limiteur spécifique aux synchronisations (`2-4/min/profil`).
2. Ajouter un mutex par `userId`/`connectionId` et renvoyer `409 SYNC_IN_PROGRESS`.
3. Conserver un cooldown même avec `force`.

---

### SEC-11 à SEC-20 — Autres constats de sécurité

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| SEC-11 | CORS autorise tout localhost avec credentials en production | Faible à moyenne | **Ouvert** | `server.js:68-90` : `LOCAL_ORIGIN` accepté quel que soit `NODE_ENV`, `credentials: true` |
| SEC-12 | HTTP Basic sans limitation des tentatives | Faible | **Ouvert** | `server.js:170-198` : comparaison temps constant, aucun limiteur |
| SEC-13 | `trust proxy` par défaut en production | Faible à moyenne | **Ouvert** | `server.js:55-59` : `trust proxy=1` si `NODE_ENV=production` ; `X-Forwarded-For` forgeable si l'app est joignable directement |
| SEC-14 | Absence de `Cache-Control: no-store` sur les réponses financières | Faible | **Ouvert** | Seul le préfixe `/auth` pose `no-store` (`routes/mage.js:344-346`) |
| SEC-15 | Le conseiller IA envoie toutes les catégories par défaut | Moyenne | **Ouvert** | `aiContext.ts:76-85` : les 8 catégories valent `true` ; conversations en `localStorage` (`AIAnalysis.tsx:47`) |
| SEC-16 | Paramètres OpenSea non encodés dans l'URL | Faible | **Ouvert** | `server.js:523`, `:563`, `:604` : interpolation directe de `address`, `contract`, `tokenId`, `collection` |
| SEC-17 | Fichiers de test à la racine contenant des clés en clair | Faible | **Ouvert** | `test_settings.json` et `test_user_settings.json` en `0644`, valeurs de 12 à 19 caractères (placeholders probables, non vérifiés) |
| SEC-18 | Énumération de profils via `/auth/status` | Faible | **Ouvert** | `routes/mage.js:403-425` : `hasPassword` public, limiteur 60/min/IP |
| SEC-19 | Routes Bourso legacy : credentials brutes, pas de limiteur, argument injection | Moyenne | **Corrigé** | `/api/bourso/*` supprimé de `server.js` |
| SEC-20 | `resolveRequestUserId` accepte un `user_id` client sans session | Information | **Ouvert (latent)** | `session.js:230-241` : `req.sessionUser \|\| candidate` ; toutes les routes sont protégées aujourd'hui |

**Recommandations groupées (SEC-11 à SEC-20)** : n'autoriser les origines localhost qu'en développement ; ajouter un limiteur sur les échecs Basic (20/15 min) ; rendre `trust proxy` explicite et documenter que l'app ne doit jamais être exposée directement ; poser `Cache-Control: no-store` sur toutes les réponses `/api/mage` et `/api/database` authentifiées ; désactiver par défaut les catégories IA sensibles et permettre leur purge ; encoder chaque segment OpenSea et valider les formats ; supprimer les fichiers de test ou les déplacer hors du projet ; renvoyer une réponse uniforme pour `/auth/status` ; faire échouer `resolveRequestUserId` si `req.sessionUser` est absent.

---

## 5. Données, intégrité et cohérence patrimoniale

### 5.1 Vérifications empiriques

| Provider | Comptes | Transactions | Positions | Snapshots | Runs (succès / erreur / partiel / pending) |
|---|---:|---:|---:|---:|---|
| `bnp-sidecar` | 6 | 496 (6 comptes) | 0 | **0** | 1 / 1 / 0 / 0 |
| `bourso-sidecar` | 4 | 1 353 (**1 compte**) | 2 | **0** | 15 / 3 / 1 / 0 |
| `fortuneo-sidecar` | 4 | 16 (2 comptes) | 3 (**0 ISIN/ticker**) | **0** | 2 / 5 / 0 / 0 |
| `enable-banking` | 3 (tous archivés) | 326 | 0 | 9 | 12 / 0 / 0 / **7** |
| `csv` | 1 | 0 | 7 | 1 | — |
| `evm` | 6 | 0 | 8 | 6 | — |
| **Total** | **24** | **2 191** | **20** | **16** | **47 runs** |

Autres constats :

- `integrity_check = ok`, `foreign_key_check = 0`, 0 transaction orpheline, 0 incohérence `transactions.user_id` / `accounts.user_id`.
- 4 secrets présents : identifiant BNP, identifiant Bourso, identifiant Fortuneo, clé Gemini. **Aucun mot de passe bancaire.**
- 1 compte `LOAN` sans ligne `loans` correspondante.
- 7 runs Enable Banking restent en `pending` depuis le 30 octobre, sans réconciliation au démarrage.
- Les 3 positions Fortuneo n'ont ni ISIN ni ticker.
- Les 1 353 transactions Bourso sont rattachées à un seul compte courant.
- Aucun snapshot pour BNP, Bourso ou Fortuneo, alors que le code en crée désormais.
- 2 comptes d'investissement ont un `cash_balance` nul (1 Bourso, 1 Fortuneo) : données héritées d'avant le correctif.
- Aucune part de propriété, aucun doublon `(user_id, provider, external_id)`, aucun doublon d'ISIN par compte.

### DATA-01 — Le cash BoursoBank n'est pas mis à jour de façon fiable

**Sévérité : élevée — statut : corrigé (non encore observé en production)**

**Constat**

`upsertSyncedAccount()` accepte désormais `cashBalance` (`mageRepository.js:325-346`). Bourso lit le cash réel dans `summary` et l'écrit avec le solde du même appel (`boursoSidecarService.js:831`). Si le résumé échoue, le cash est mis à `null` et le solde global sert de repli (`:779-830`). La condition globale `holdingsSynced > 0` a disparu.

**Réserve**

Le dernier run Bourso réel date du 11 décembre à 12:23 (heure locale), avant le correctif de cash de 12:35. La base contient encore un compte d'investissement Bourso avec `cash_balance` nul. Il faut une synchronisation réelle pour confirmer le comportement.

**Recommandation**

1. Lancer une synchronisation Bourso réelle et vérifier l'invariant `balance ≈ cash + Σ(quantity × price)`.
2. Ajouter un test d'intégration de cet invariant.

---

### DATA-02 — Les positions disparues ne sont jamais supprimées

**Sévérité : élevée — statut : corrigé**

**Constat**

Bourso réconcilie les positions après un résumé réussi : toute position absente est supprimée (`boursoSidecarService.js:904-920`). Fortuneo fait de même lorsque l'export contient une liste de positions (`fortuneoSidecarService.js:424-432`). BNP n'a pas de positions.

**Réserve**

La réconciliation Bourso s'exécute dans le bloc `try` des positions : si le résumé échoue, aucune suppression n'a lieu, ce qui est le comportement sûr attendu.

---

### DATA-03 — Les comptes disparus ne sont jamais archivés

**Sévérité : élevée — statut : corrigé**

**Constat**

`archiveMissingSidecarAccounts()` (`sidecarReconciliation.js:6-29`) est appelé par les trois services après un export complet et sans erreur (`bnpSidecarService.js:389-397`, `fortuneoSidecarService.js:477-485`, `boursoSidecarService.js:1061-1069`). Un compte absent est archivé, jamais supprimé.

**Réserve**

Le filtrage par `connectionId` signifie qu'un compte rattaché à une ancienne connexion du même provider ne sera pas archivé. Cas rare.

---

### DATA-04 — Aucun snapshot de solde n'est créé pour les sidecars

**Sévérité : élevée — statut : corrigé dans le code, non observé**

**Constat**

Les trois services appellent `repository.saveSnapshot()` (`bnpSidecarService.js:323`, `fortuneoSidecarService.js:377`, `boursoSidecarService.js:842`), avec la date du jour et le provider comme source. L'écriture est idempotente par `(account_id, date)`.

**Preuve observée**

La base contient **0 snapshot** sidecar. Les derniers runs réels sont antérieurs au correctif : Bourso 11/12 12:23 (heure locale), BNP 24/11, Fortuneo 25/11.

**Recommandation**

1. Vérifier après la prochaine synchronisation réelle que 4 snapshots Bourso, 6 BNP et 4 Fortuneo apparaissent.
2. Ajouter un test d'intégration « une synchronisation sidecar crée un snapshot par compte ».

---

### DATA-05 — Un solde absent est enregistré comme zéro

**Sévérité : élevée — statut : partiel**

**Constat**

- Enable Banking : `balance: balance?.amount ?? 0` (`enableBanking.js:555`), et le snapshot est écrit avec ce zéro.
- BNP : `finiteNumber(rawAccount.balance, 0)` (`bnpSidecarService.js:305`).
- Fortuneo : `finiteNumber(rawAccount.balance, 0)` (`fortuneoSidecarService.js:358`).

Les snapshots BNP/Fortuneo sont désormais protégés par `nullableNumber()` : un solde absent ne crée pas de snapshot nul. Mais le compte lui-même est toujours mis à zéro, et la synthèse l'utilise.

**Impact**

Un incident de source peut remettre un compte à zéro et fausser la synthèse. Aucun statut `partial` n'est produit pour ce cas précis.

**Recommandation**

1. Distinguer « solde absent » de « solde nul » dans les trois mappers.
2. Conserver le solde précédent, marquer le compte `stale` et terminer le run en `partial`.
3. Ne jamais écrire de snapshot non fiable (déjà fait pour BNP/Fortuneo, à faire pour Enable Banking).

---

### DATA-06 — Le reliquat de propriété est attribué au lecteur, pas au propriétaire

**Sévérité : moyenne — statut : ouvert**

**Constat**

Dans `getOverview()` (`mageRepository.js:1668`, `:1676-1677`), si la somme des parts est inférieure à 100 %, le reliquat est ajouté à `perOwner[userId]` — le profil qui consulte — et non à `account.userId`. Le helper `distributeValue()` (`ownership.js:56-80`) fait pourtant correctement ce calcul avec `defaultOwner`, mais n'est pas utilisé ici.

**Exemple**

Un compte appartenant à Romain avec une part Sophie de 50 %. Quand Sophie consulte, elle reçoit 50 % au titre de sa part + 50 % au titre du reliquat, soit 100 %. Quand Romain consulte, il reçoit 50 %.

**Impact**

Répartition par propriétaire fausse, synthèse du foyer trompeuse.

**Recommandation**

Utiliser `distributeValue(value, shares, account.userId)` et ajouter un test avec un viewer différent du propriétaire.

---

### DATA-07 à DATA-15 — Autres constats de données

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| DATA-07 | Unicité des positions limitée au ticker | Moyenne | **Ouvert** | Index `(account_id, ticker)` (`mageSchema.js:124-126`) ; SQLite autorise plusieurs `NULL`, donc deux lignes sans ticker mais avec le même ISIN peuvent coexister |
| DATA-08 | Supprimer un bien ou un prêt supprime le compte lié et ses données | Moyenne | **Ouvert** | `deleteProperty()` (`mageRepository.js:1280-1292`) et `deleteLoan()` (`:1439-1451`) suppriment le compte ; FK `ON DELETE CASCADE` sur transactions/snapshots |
| DATA-09 | Intégrité relationnelle incomplète | Faible | **Ouvert** | `accounts.connection_id` sans FK ; `transactions.user_id` non contraint ; `account_ownerships` sans `user_id` |
| DATA-10 | Une devise sans taux est convertie silencieusement en 1:1 | Moyenne | **Ouvert** | `getOverview()` `getRate()` (`:1600-1630`) ; `fx.missing` renvoyé mais pas bloquant |
| DATA-11 | `GET /overview` écrit en base | Moyenne | **Ouvert** | `routes/mage.js:814-830` appelle `syncLoanAccount()` avant l'agrégation |
| DATA-12 | Historique de patrimoine client-only et incomplet | Faible à moyenne | **Ouvert** | `wealthHistory.ts:35` ; `recordWealthSnapshot()` ignore `value <= 0` (`:66`) ; snapshots serveur non agrégés |
| DATA-13 | Nettoyage heuristique des doublons potentiellement destructeur | Moyenne | **Ouvert** | `cleanAuthorizationDuplicates()` (`mageRepository.js:499-660`) supprime des transactions en attente après chaque sync, sans journal ni dry-run |
| DATA-14 | Cycle de vie des runs et comptes miroirs | Faible à moyenne | **Partiel** | 7 runs `pending` depuis le 30/10, 1 compte `LOAN` orphelin ; jobs sidecar toujours en mémoire (TTL 15 min) ; aucune réconciliation au démarrage |
| DATA-15 | La synchronisation d'épargne écrase le local sans comparaison | Moyenne | **Ouvert** | `savingsStorage.ts:661-700` remplace le local par le serveur sans comparer `updated_at` ; écritures optimistes sans file de rejeu |

**Recommandations groupées (DATA-07 à DATA-15)** : ajouter une clé de réconciliation stable (ISIN prioritaire, puis ticker, puis nom normalisé) et un index unique adapté ; archiver le compte lié au lieu de le supprimer ; ajouter des FK/contrôles d'intégrité au démarrage ; utiliser le dernier taux connu avec date ou exclure le compte du total ; déplacer le recalcul des prêts hors du GET ; agréger les snapshots serveur en une courbe unique et autoriser les valeurs négatives ; passer le nettoyage des doublons en dry-run par défaut avec journal ; réconcilier les runs au démarrage et contrôler les orphelins ; ajouter `updated_at`/`revision` et une file de rejeu pour l'épargne.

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
3. `bourso-cli` se connecte, peut demander une validation dans l'application mobile, puis écrit des comptes en Debug Rust, un résumé de trading JSON et des CSV.
4. Le service importe comptes, cash, positions et transactions, snapshots, réconcilie, marque et archive les comptes Enable Banking Bourso.
5. La réponse HTTP est immédiate (`202` + `jobId`) ; l'interface interroge le job.

**Fortuneo**

1. L'utilisateur saisit l'identifiant (mémorisable) et le mot de passe (jamais stocké).
2. Le serveur crée un job et un répertoire privé `0700`.
3. `fortuneo-sidecar` reçoit le mot de passe par `stdin`, écrit une demande OTP `0600`, attend la réponse.
4. L'interface soumet le code SMS ; le CLI produit un export JSON versionné `fortuneo-sidecar/export/v1`.
5. Le service importe comptes, transactions, positions, cash, snapshots, réconcilie, marque et archive les comptes Enable Banking Fortuneo.

### 6.2 Contrôles de sécurité par sidecar

| Contrôle | BNP | BoursoBank | Fortuneo | Commentaire |
|---|---|---|---|---|
| Mot de passe hors `argv` | Oui (`stdin`) | Oui (fichier `0600`) | Oui (`stdin`) | Bourso transite par un fichier temporaire, supprimé en `finally` |
| Mot de passe hors environnement | Oui | Oui | Oui | |
| Mot de passe jamais stocké | Oui | **Oui** (corrigé) | Oui | Purge des anciennes valeurs au démarrage |
| Identifiant mémorisable | Oui | Oui | Oui | Coffre AES-256-GCM |
| Répertoire privé `0700` | Oui | Oui | Oui | |
| Fichiers MFA/OTP `0600` | Oui | Sans objet | Oui | |
| Protection contre les symlinks | Oui | Partielle (`settings.json`) | Oui | BNP/Fortuneo vérifient les fichiers de réponse |
| Nettoyage des secrets temporaires | Oui (`finally`) | Oui (`finally`) | Oui (`finally`) | Un crash brutal peut laisser des restes |
| Redaction des erreurs | Oui | Oui (mot de passe + identifiant) | Oui | Bourso renvoie parfois le `stderr` brut redacté |
| Allowlist d'environnement | Oui | Oui, avec `BOURSO_*` | Oui | Voir SID-25 |
| Limite de sortie | 10 Mo | 10 Mo | 10 Mo | |
| Timeout | 300 s (MFA 180 + 120) | 300 s | 300 s (OTP 180 + 120) | **Aligné** |
| Rate limiting credentials | Oui | Oui | Oui | 12 / 5 min / IP + profil |
| Garde de concurrence | Oui | Oui | Oui | Un job actif par profil et par banque |
| Validation du `connectionId` | Oui | Oui | Oui | Provider vérifié |
| CLI strictement lecture seule | Oui | **Non** (le CLI expose `trade`/`transfer`) | Oui | Le dashboard n'appelle que la lecture |

**Conclusion sécurité** : aucune exécution de commande arbitraire, aucun secret en `argv`, bon usage de `spawn` avec tableau d'arguments. Les écarts résiduels portent sur le runner Bourso, l'héritage `BOURSO_*` et la verbosité des erreurs Bourso.

### 6.3 Matrice de parité actuelle

| Critère | BNP Paribas | BoursoBank | Fortuneo | Alignement |
|---|---|---|---|---|
| **Contrat CLI** | JSON versionné `bnp-sidecar/export/v1` | Sortie Debug Rust + CSV + résumé JSON `bourso-sidecar/trading-summary/v1` | JSON versionné `fortuneo-sidecar/export/v1` | **Écart Bourso** |
| **Lecture seule** | Oui, par conception | Non : le CLI expose `trade` et `transfer` ; le dashboard n'appelle que la lecture | Oui, par conception | Écart assumé |
| **Découverte du CLI** | `BNP_CLI_PATH`, workspace, `~/.local/bin`, `PATH` | `BOURSO_CLI_PATH`, workspace, `~/.local/bin`, `PATH` | `FORTUNEO_CLI_PATH`, workspace, `~/.local/bin`, `PATH` | **Aligné** |
| **Mode d'exécution** | Job asynchrone | Job asynchrone | Job asynchrone | **Aligné** |
| **Réponse API de démarrage** | `202` + `jobId` | `202` + `jobId` | `202` + `jobId` | **Aligné** |
| **Validation forte** | Broker de fichiers MFA (code ou action) | Validation dans l'application mobile, détectée dans la sortie ; pas de QR | Broker de fichiers OTP (SMS) | **Écart Bourso** |
| **Timeout par défaut** | 300 s | 300 s | 300 s | **Aligné** |
| **Annulation** | Oui (`DELETE` job + kill) | Oui (`DELETE` job + `AbortController`) | Oui (`DELETE` job + kill) | **Aligné** |
| **Identifiant mémorisé** | Numéro client | Identifiant client | Identifiant | **Aligné** |
| **Mot de passe mémorisé** | Non | **Non** (corrigé) | Non | **Aligné** |
| **Comptes importés** | Tous | Tous | Tous | **Aligné** |
| **Transactions importées** | Tous les comptes | Comptes `banking` uniquement, 50 pages max | Tous les comptes | **Écart Bourso** |
| **Positions importées** | Aucune (non exposées par le CLI) | Comptes de trading Bourso | Comptes `trading` et `insurance` | Écart structurel |
| **Liquidités** | Pas de `cash_balance` ; le solde porte la valeur | `cash_balance` réel du résumé ; `null` si échec | `cash_balance = solde − positions` | Divergence assumée |
| **Priorité Enable Banking** | Oui | **Oui** (corrigé) | Oui | **Aligné** |
| **Suppression des positions obsolètes** | Sans objet | Oui, après résumé réussi | Oui, si la liste est présente | **Aligné** |
| **Archivage des comptes absents** | Oui, si export complet | Oui, si aucune erreur | Oui, si export complet | **Aligné** |
| **Snapshots de solde** | Oui | Oui | Oui | **Aligné** |
| **Erreurs par compte** | Oui, structurées | Oui, structurées (`step`) | Oui, structurées | **Aligné** |
| **Statut `partial` du run** | Oui | Oui | Oui | **Aligné** |
| **Sémantique de succès du job** | `success` même si partiel | `success` même si partiel | `success` même si partiel | **Écart commun** (SID-23) |
| **Rate limiting des credentials** | Oui | Oui | Oui | **Aligné** |
| **Garde de concurrence par profil** | Oui | Oui | Oui | **Aligné** |
| **Validation du `connectionId`** | Oui | Oui | Oui | **Aligné** |
| **UI de suivi** | Polling job + MFA | Polling job + message de validation mobile | Polling job + OTP | **Aligné** |
| **Bannière CLI indisponible** | Oui | **Non** | Oui | **Écart Bourso** |
| **Affichage des erreurs partielles** | **Non** | Oui | **Non** | **Écart BNP/Fortuneo** |
| **Avertissements d'export** | `transactionsTruncated` seulement | Sans objet | Aucun `warnings` | **Écart** |
| **Tests d'intégration complets** | Oui | Oui (nouveau) | Oui | **Aligné** |

**Score d'alignement estimé** : BNP ↔ Fortuneo ≈ **95 %** (les écarts restants sont des capacités bancaires, pas des défauts d'implémentation). Bourso ↔ BNP/Fortuneo ≈ **80 %** (contre 50–60 % le 25 novembre).

### 6.4 État des 20 constats du 25 novembre

| ID | Sujet | Statut | Preuve |
|---|---|---|---|
| SID-01 | Cash Bourso non fiable | **Corrigé** | `boursoSidecarService.js:779-842` ; cash du résumé, `null` si échec |
| SID-02 | Positions obsolètes non supprimées | **Corrigé** | Bourso `:904-920`, Fortuneo `:424-432` |
| SID-03 | Comptes obsolètes non archivés | **Corrigé** | `sidecarReconciliation.js` appelé par les trois (`bnp:389`, `fortuneo:477`, `bourso:1061`) |
| SID-04 | Aucun snapshot sidecar | **Corrigé (code)** | `bnp:323`, `fortuneo:377`, `bourso:842` ; 0 observé en base |
| SID-05 | Bourso synchrone/MFA incompatible | **Partiel** | Job, 300 s, annulation ; pas de QR, MFA détecté par texte |
| SID-06 | Bourso sans priorité Enable Banking | **Corrigé** | `boursoSidecarService.js:1055` |
| SID-07 | Erreurs partielles Bourso silencieuses | **Corrigé** | `errors.push` par compte et par étape |
| SID-08 | Bourso sans rate limit/concurrence/validation | **Corrigé** | Routes `:1689-1710` ; `resolveBoursoConnection` |
| SID-09 | Couverture transactions Bourso | **Ouvert** | `kind === "banking"` (`:930`), 50 pages max (`:938`) |
| SID-10 | Détection CLI Bourso restrictive | **Corrigé** | `resolveBoursoCliPath()` utilise `~/.local/bin` et `PATH` |
| SID-11 | Avertissements d'export ignorés | **Ouvert / partiel** | `payload.status` honoré ; `warnings` jamais lu ; `transactionsTruncated` seulement pour BNP (`:348-356`) |
| SID-12 | `EMPLOYEE_SAVINGS` non mappé | **Corrigé** | `sidecarFormat.js:37-43`, utilisé par les trois |
| SID-13 | Incohérences UI | **Partiel** | Bourso affiche les erreurs partielles ; BNP/Fortuneo annoncent un succès ; bannière Bourso absente |
| SID-14 | Couverture de tests déséquilibrée | **Amélioré** | 76 tests sidecar ; trous ciblés (concurrence, UI partielle) |
| SID-15 | Dérive documentaire | **Quasi corrigé** | Docs refondues ; reste la couverture transactions Bourso |
| SID-16 | Mot de passe Bourso stocké par défaut | **Corrigé** | `PURGED_SECRET_KEYS`, purge au démarrage, formulaire sans mémorisation |
| SID-17 | Positions Fortuneo sans identifiant | **Ouvert** | 3 positions sans ISIN/ticker en base |
| SID-18 | Jobs en mémoire, runs non réconciliés | **Ouvert** | `Map` + TTL 15 min ; 7 runs `pending` |
| SID-19 | Synchronisation non incrémentale | **Ouvert** | `since` optionnel et vide par défaut |
| SID-20 | BNP sans positions | **Information** | Écart assumé, documenté |

### 6.5 Constats résiduels et nouveaux

#### SID-21 — Le parsing BoursoBank est fragile

**Sévérité : moyenne à élevée (intégrité des données)**

**Constat**

Les comptes sont extraits d'une sortie Debug Rust par expression régulière (`boursoSidecarService.js:261-300`). Le solde est supposé être un entier de centimes : si la chaîne ne contient pas de point, elle est divisée par 100 (`:279-282`). Un changement de format du CLI, ou un solde entier exprimé en euros, produit des montants faux sans erreur.

Les positions et le cash viennent d'un résumé JSON versionné (`bourso-sidecar/trading-summary/v1`), ce qui est plus sûr, mais les comptes et les transactions reposent sur du texte non contractuel.

**Impact**

- Un changement de version du CLI peut casser l'import ou diviser les soldes par 100.
- Aucun avertissement : le run peut être marqué `success` avec des montants faux.
- Les tests couvrent le format actuel, pas une évolution.

**Recommandation**

1. Faire exposer un export JSON versionné par `bourso-cli` (comme BNP/Fortuneo) et supprimer le parsing Debug.
2. À défaut, valider la plausibilité du solde (comparer au solde précédent, alerter sur un écart > 50 %).
3. Ajouter un test de contrat avec un échantillon de sortie versionné.

---

#### SID-22 — Classification des comptes BoursoBank divergente

**Sévérité : faible à moyenne (classification)**

**Constat**

`mapBoursoAccountType()` retombe sur `CHECKING` pour tout type inconnu (`boursoSidecarService.js:703`), alors que BNP et Fortuneo retombent sur `OTHER`. Un compte Bourso non reconnu est donc compté comme un compte courant.

De plus, l'ordre des tests fait passer `kind === "savings"` avant les libellés : une assurance-vie exposée en `savings` est classée `SAVINGS`, alors que BNP la classerait `SECURITIES`.

Enfin, Bourso force `assetClass: "EQUITY"` pour toutes les positions (`:897`). Le champ n'est pas persisté par `upsertHolding()`, donc l'effet est nul aujourd'hui, mais le code est trompeur.

**Impact**

Mauvaise catégorie dans la synthèse, exposition actions surévaluée si le champ devient persisté.

**Recommandation**

1. Faire de `OTHER` le repli, comme les deux autres.
2. Tester les libellés « assurance vie » et « PEE » avant les `kind` génériques.
3. Supprimer `assetClass` ou le persister réellement.

---

#### SID-23 — Un job « success » peut contenir un import partiel

**Sévérité : moyenne (observabilité et API)**

**Constat**

Les trois services terminent le job en `success` même lorsque `apply*Export()` a renvoyé des erreurs (`bnpSidecarService.js`, `executeBnpJob` ; idem Fortuneo et Bourso). Le run en base est bien `partial`, et `result.errors` contient les anomalies, mais :

- `job.status` vaut `success` ;
- `result.status` vaut `"OK"` ;
- l'interface BNP et Fortuneo affiche une notification de succès sans regarder `result.errors` (`ConnectionsTab.tsx:250-258`, `:300-308`).

Seule l'interface Bourso vérifie `result.errors` (`:362-375`).

**Impact**

L'utilisateur croit que ses positions ou son historique sont complets alors qu'une étape a échoué. C'est exactement le défaut SID-07, déplacé du serveur vers l'interface pour BNP/Fortuneo.

**Recommandation**

1. Renvoyer `status: "partial"` dans le résultat et dans le job dès qu'une erreur est collectée.
2. Afficher un avertissement dans les trois modales, avec le nombre d'erreurs.
3. Ajouter un test d'interface ou au moins un test de contrat sur `result.status`.

---

#### SID-24 — Les erreurs BoursoBank sont peu structurées

**Sévérité : faible (diagnostic)**

**Constat**

`runBoursoCli()` rejette avec `new Error(stderr || stdout || exit code)` (`boursoSidecarService.js:212-220`). Le job expose ce texte redacté comme `error`, avec le code générique `BOURSO_SYNC_ERROR`. Il n'y a pas d'équivalent de `AUTH_FAILED`, `ACCOUNT_LOCKED` ou `OTP_REQUIRED` utilisé par Fortuneo.

**Impact**

Un mot de passe invalide, un compte verrouillé et une panne réseau produisent le même code. Le diagnostic utilisateur est plus pauvre que pour les deux autres banques.

**Recommandation**

1. Mapper les motifs connus du CLI vers des codes stables (`AUTH_FAILED`, `MFA_TIMEOUT`, `ACCOUNT_LOCKED`).
2. Tronquer le message à 500 caractères.
3. Afficher un message d'action par code dans l'interface.

---

#### SID-25 — Le runner BoursoBank diverge du runner partagé

**Sévérité : faible (sécurité opérationnelle)**

**Constat**

Bourso conserve son propre runner (`boursoSidecarService.js:129-225`) au lieu d'utiliser `sidecarProcess.js` : pas de `windowsHide`, pas de codes d'erreur structurés, `stderr` brut renvoyé. `buildBoursoEnv()` transmet toutes les variables `BOURSO_*` (`:114-127`) ; si l'exploitant définit `BOURSO_PASSWORD` dans l'environnement, il est hérité par le CLI.

**Recommandation**

1. Faire utiliser `sidecarProcess.js` à Bourso, avec un callback de sortie pour la détection MFA.
2. Limiter les variables `BOURSO_*` transmises à une allowlist (`BOURSO_CLI_PATH`, `BOURSO_TIMEOUT_MS`, `BOURSO_MAX_OUTPUT_BYTES`).
3. Homogénéiser la redaction.

---

#### SID-26 — L'interface Bourso n'affiche pas la disponibilité du CLI

**Sévérité : faible (UX)**

**Constat**

`getBoursoStatus()` renvoie `available` (`boursoSidecarService.js`), mais la modale Bourso ne teste jamais `boursoStatus.available`. BNP et Fortuneo affichent une bannière « CLI introuvable » (`ConnectionsTab.tsx:1674`, `:1858`).

**Impact**

Un utilisateur sans `bourso-cli` installe ne comprend pas pourquoi la synchronisation échoue.

**Recommandation**

Ajouter la même bannière, avec le chemin attendu et la variable `BOURSO_CLI_PATH`.

---

#### SID-27 — Le cash nul hérité n'est pas rattrapé

**Sévérité : faible à moyenne (données)**

**Constat**

Deux comptes d'investissement ont encore `cash_balance = NULL` (1 Bourso, 1 Fortuneo). La synthèse les valorise correctement par le solde (`mageRepository.js:1657-1659`), mais :

- le détail du compte n'affiche pas de poche de liquidités ;
- une position ajoutée manuellement sur ce compte ferait basculer la valorisation sur `cash + positions`, avec un cash nul ;
- Fortuneo ne met pas le cash à jour quand la liste de positions est vide (`fortuneoSidecarService.js:436-443`).

**Recommandation**

1. Backfill au prochain import : si `cash_balance` est nul et que le compte est un compte d'investissement, écrire `solde − positions` (ou le cash du résumé).
2. Pour Fortuneo, traiter explicitement la liste vide comme « cash = solde ».

---

#### SID-28 — Les avertissements d'export restent ignorés

**Sévérité : moyenne (observabilité)**

**Constat**

- BNP ne lit que `transactionsTruncated` (`bnpSidecarService.js:348-356`) ; le tableau `warnings` du schéma n'est pas exploité.
- Fortuneo ne lit jamais `payload.warnings` ni un éventuel `transactionsTruncated`.
- Enable Banking ignore `truncated` renvoyé par `fetchAllTransactions()` (`enableBanking.js:589`, `syncService.js:313-322`).

**Impact**

Des données partielles peuvent être présentées comme complètes. Les avertissements de pagination, de session ou de compte sont perdus.

**Recommandation**

1. Agréger `warnings` dans le résultat et dans le run.
2. Traiter `truncated` comme un statut `partial`.
3. Afficher un indicateur « données partielles » dans l'interface.

---

### 6.6 Verdict de parité

| Question | Réponse |
|---|---|
| Même mode d'exécution ? | **Oui** : les trois en job asynchrone |
| Même validation forte ? | **Non** : brokers de fichiers BNP/Fortuneo, validation mobile passive pour Bourso |
| Même politique de credentials ? | **Oui** : identifiant mémorisable, mot de passe jamais stocké |
| Même priorité sur Enable Banking ? | **Oui** |
| Même couverture des comptes ? | **Oui** |
| Même couverture des transactions ? | **Non** : Bourso limité aux comptes bancaires et à 50 pages |
| Même couverture des positions ? | **Non** : BNP aucune, Bourso trading Bourso, Fortuneo trading/assurance |
| Même gestion du cash ? | **Non** : trois modèles différents, assumés et documentés |
| Même réconciliation des obsolètes ? | **Oui** pour les comptes et les positions |
| Même gestion des erreurs ? | **Oui côté serveur**, **non côté interface** (BNP/Fortuneo annoncent un succès) |
| Mêmes snapshots ? | **Oui** dans le code, non encore observé |
| Même sécurité opérationnelle ? | **Presque** : runner Bourso et héritage `BOURSO_*` à aligner |
| Même expérience UI ? | **Non** : bannière CLI et affichage partiel différents |

**Conclusion** : BNP et Fortuneo sont alignés. BoursoBank a comblé l'essentiel de son retard en une journée. Les écarts restants sont surtout des **contrats de sortie** (JSON versionné vs Debug Rust) et des **détails d'interface**, pas des défauts de sécurité.

---

## 7. Intégrations externes

| ID | Sujet | Sévérité | Statut | Preuve / commentaire |
|---|---|---|---|---|
| INT-01 | BoursoBank structurellement en retrait | Élevée | **Quasi corrigé** | Voir chapitre 6 ; restent SID-21 à SID-26 |
| INT-02 | Erreurs partielles et avertissements ignorés | Moyenne à élevée | **Partiel** | `payload.status` honoré ; `warnings` et `truncated` ignorés |
| INT-03 | Classification incomplète | Faible à moyenne | **Partiel** | `EMPLOYEE_SAVINGS` corrigé ; repli Bourso `CHECKING`, `assetClass` forcé |
| INT-04 | Une poussière Binance bloque toute la synchronisation | Moyenne à élevée | **Ouvert** | `cryptoService.js:389-401` : tout actif > `0.00000001` exige une cotation |
| INT-05 | EVM, Hyperliquid et Aptos sont « tout ou rien » | Moyenne | **Ouvert** | `cryptoService.js:480-520`, `:590-620` ; aucun retry/backoff |
| INT-06 | Stablecoins valorisés avec un plancher à 0,92 € | Moyenne | **Ouvert** | `cryptoService.js:35-41`, `:643-646` |
| INT-07 | Résolution ISIN non vérifiée et non cachée négativement | Moyenne | **Ouvert** | `marketData.js:467-543` |
| INT-08 | Valorisation immobilière sur une API Cerema de préproduction | Moyenne à élevée | **Ouvert** | `realEstate.js:13` : `apidf-preprod.cerema.fr`, non configurable |
| INT-09 | Sources de marché non contractuelles | Moyenne | **Ouvert (information)** | Yahoo Finance, OpenFIGI, CoinGecko, RPC publics, catalogue ETF statique |
| INT-10 | Jobs en mémoire et synchronisation non incrémentale | Faible | **Partiel** | Jobs `Map` + TTL ; `since` vide par défaut |
| INT-11 | Positions Fortuneo sans identifiant, BNP sans positions | Information à moyenne | **Ouvert** | 3 positions sans ISIN/ticker ; BNP valorisé par solde |
| INT-12 | Le runner Bourso diverge du runner partagé | Faible | **Partiel** | Voir SID-25 |

**Recommandations groupées (INT-02 à INT-12)** : propager `warnings` et `truncated` jusqu'au run et à l'interface ; ne conserver que les actifs Binance dont la valeur dépasse un seuil et mettre en quarantaine les actifs non cotés ; ajouter des retries avec backoff et un statut partiel pour EVM/Hyperliquid/Aptos ; utiliser un taux stablecoin réel ou le dernier taux connu ; valider nom et devise d'un ISIN candidat et mettre en cache les échecs ; rendre l'URL Cerema configurable et ajouter un cache ; documenter les sources et leur date ; calculer une date de départ par défaut ; vérifier si les CLI peuvent fournir un ISIN/ticker.

---

## 8. Frontend et isolation des profils

### UI-01 — Des identités et des banques sont codées en dur

**Sévérité : moyenne (classification et confidentialité) — statut : ouvert**

**Constat**

`resolveBankName()` classe **tout compte du profil Sophie** comme BNP Paribas :

```ts
if (lower.includes("bnp") || lower.includes("delporte") || account.userId === "Sophie") {
  return "BNP Paribas";
}
```

(`AccountsTab.tsx:149`)

`getHouseholdMembers()` impose `["Romain", "Sophie"]` (`database.js:605-612`). La stratégie par défaut contient des poches nominatives « PEA Romain », « PEA Sophie », « Livret A Romain », « Livret A Sophie » (`savingsStorage.ts:140-200`). De nombreux défauts `"Romain"` parsèment le stockage et les utilitaires.

**Impact**

Tout compte de Sophie est affiché comme BNP, y compris Bourso, Fortuneo ou un compte manuel ; les nouveaux profils héritent de poches nominatives ; le produit est difficilement réutilisable au-delà du foyer d'origine.

**Recommandation**

Dériver la banque de `provider`/`metadata.aspspName`, supprimer `account.userId === "Sophie"` et `"delporte"`, rendre le foyer explicite en base, remplacer les libellés nominatifs par des libellés génériques.

---

### UI-02 — La couche API est fragmentée et les erreurs sont souvent avalées

**Sévérité : moyenne — statut : ouvert**

**Constat**

Le client central `mageApi.ts` est propre et typé, mais une dizaine de modules appellent `fetch` directement : `databaseService.ts`, `tricountStorage.ts`, `savingsStorage.ts`, `userSettings.ts`, `binanceService.ts`, `blockchainService.ts`, `openSeaService.ts`, `cryptoDatabase.ts`, `geminiAI.ts`, `bankCategorizerAI.ts`, `CurrencyContext.tsx`.

Plusieurs fonctions transforment une panne en résultat vide :

- `getStoredWallets()` retourne `[]` (`databaseService.ts:88-91`) ;
- `getBankCsvUploads()` retourne `[]` (`:227-245`) ;
- `fetchTricountFromDatabase()` retourne `null` (`tricountStorage.ts:102-104`) ;
- `fetchSavingsStrategyFromDatabase()` retourne `null` ;
- `fetchUserSettingsFromDatabase()` retourne `null`.

**Impact**

Une panne serveur ressemble à « aucune donnée » ; l'utilisateur peut recréer des comptes ou des dépenses en croyant avoir perdu les existantes. L'ajout d'un traitement global (401, CSRF, retry) impose de modifier chaque module.

**Recommandation**

Unifier tous les appels dans un client unique avec timeout, `AbortController`, typage et erreurs explicites ; ne jamais retourner `[]`/`null` pour masquer une erreur ; distinguer « vide » de « indisponible ».

---

### UI-03 — La session expirée n'est pas gérée globalement

**Sévérité : moyenne — statut : ouvert**

**Constat**

`mageApi` lève une `MageApiError` avec `status: 401`, mais aucun intercepteur global ne verrouille l'interface. `UserContext` ne vérifie la session qu'au démarrage et au changement de profil (`UserContext.tsx:142-175`). Si le cookie de 7 jours expire ou si le mot de passe est changé ailleurs (`session_version` incrémenté), l'interface reste déverrouillée et affiche des erreurs ou des données en cache.

**Recommandation**

Intercepter `401` et `403 USER_MISMATCH` pour déclencher `lockUser()` ; vérifier `/auth/me` périodiquement ou au retour de visibilité ; afficher « session expirée ».

---

### UI-04 — Bundle monolithique et pages très volumineuses

**Sévérité : faible à moyenne (performance et maintenabilité) — statut : ouvert**

**Constat**

- `SavingsStrategy.tsx` : 4 647 lignes ; `Dashboard.tsx` : 3 530 ; `BudgetTricount.tsx` : 3 114 ; `AccountsTab.tsx` : 2 054 ; `ConnectionsTab.tsx` : 2 024.
- Bundle de production : **1 256 538 octets** de JavaScript dans un seul fichier (`dist/assets/index-664b4e88.js`), sans découpage par route.
- `@typescript-eslint/no-explicit-any` est désactivé, et les réponses API sont souvent typées `any` (81 occurrences).
- Helpers dupliqués : `fxRateToEur` dans `Dashboard.tsx` et `AccountsTab.tsx` ; `formatEur` dans `aiContext.ts` et `CurrencyContext.tsx`.

**Recommandation**

Découper les pages en sous-composants et hooks métier, mettre en place `React.lazy` + `Suspense`, créer un module monétaire unique, réactiver progressivement `no-explicit-any`, virtualiser les longues listes.

---

### UI-05 — Accessibilité des modales et des contrôles

**Sévérité : faible — statut : ouvert**

**Constat**

`AuthModal` a `role="dialog"` et `aria-modal="true"`, mais pas de piège de focus, pas de fermeture par `Échap`, pas de `aria-labelledby` (`AuthModal.tsx:128`). Les autres modales suivent le même modèle. Plusieurs boutons icône-only n'ont pas d'`aria-label`.

**Recommandation**

Composant `Modal` commun avec focus trap, `Échap`, `aria-labelledby` ; `aria-label` sur les boutons icône-only ; vérifier les contrastes.

---

### UI-06 — Le mode discret est cosmétique et global

**Sévérité : faible — statut : ouvert**

**Constat**

`formatMoney` remplace les chiffres par `*` au rendu (`CurrencyContext.tsx:108`), mais les montants restent dans l'état React, les réponses réseau et le `localStorage`. Le mode est stocké dans `dashboardAnonymous` et piloté par des variables globales de module, partagées entre profils et onglets. La devise est également globale (`mage_currency`).

**Recommandation**

Documenter que le mode discret est visuel ; rendre les préférences par profil ; si une vraie confidentialité est attendue, ne pas charger les montants avant déverrouillage.

---

### UI-07 — Code mort et legacy

**Sévérité : information — statut : corrigé**

`boursoService.ts` a été supprimé. Les routes legacy `/api/bourso/*` ont disparu. Les clés de purge `tricount_${userId}`, `savings_monthly_${userId}`, `savings_goals_${userId}` restent fausses (voir SEC-03).

---

### UI-08 — Des URL tierces sont injectées dans `href` et `src`

**Sévérité : faible — statut : ouvert**

**Constat**

- `NFTCard.tsx:105` : `href={nft.nftData.permalink}` sans validation de schéma. La valeur vient de l'API OpenSea via le proxy serveur ou de la base.
- `AccountsTab.tsx:851`, `:1188`, `:1875` et `ConnectionsTab.tsx:119`, `:1263` : `src={account.logo}` / `logoUrl`. Le serveur accepte un champ `logo` libre (500 caractères) à la création d'un compte (`routes/mage.js:991`).

**Impact**

Pixel de suivi ou fuite d'IP via une URL tierce ; un `javascript:` dans `href` serait exécuté au clic. Aucun `dangerouslySetInnerHTML`, `innerHTML`, `eval` ni `new Function` n'a été trouvé dans `src` : pas de sink XSS direct.

**Recommandation**

Valider les schémas (`https:` uniquement) avant rendu ; restreindre `logo` à `https:` côté serveur ; ajouter `rel="noopener noreferrer"` sur les liens externes.

---

### UI-09 — La synchronisation d'épargne utilise le mauvais profil et écrase le local

**Sévérité : moyenne — statut : ouvert**

**Constat**

- `savingsStorage.ts:708-711` : `setTimeout(() => { syncSavingsWithDatabase(); }, 100)` — sans utilisateur, donc `"Romain"`.
- `:661-700` : si le serveur répond, le local est remplacé sans comparer `updated_at` ; sinon le local est poussé.
- `:549` : les stratégies mensuelles sont écrites sous une clé globale, quel que soit `userId`.

**Impact**

Pour Sophie, la synchronisation est refusée (`403`) et sa stratégie n'est jamais restaurée sur un autre appareil ; une modification hors ligne peut être écrasée ; les deux profils partagent la carte des stratégies mensuelles.

**Recommandation**

Passer le profil actif, ajouter `updated_at`/`revision`, une stratégie last-write-wins explicite, une file de rejeu et des tombstones ; namespacer la clé mensuelle.

---

## 9. API et backend

### API-01 — Sémantique de succès ambiguë

**Sévérité : moyenne — statut : ouvert**

**Constat**

`POST /connections/:id/sync` et les jobs sidecar renvoient `status: "OK"` alors que le run est `partial` et que `errors` n'est pas vide. Les clients doivent connaître la convention « OK + errors » pour ne pas se tromper. C'est la cause directe de SID-23.

**Recommandation**

Renvoyer `status: "partial"` et un champ `errors` toujours présent (tableau vide si aucun). Documenter le contrat dans `docs/api.md`.

---

### API-02 — Troncature silencieuse des listes

**Sévérité : faible à moyenne — statut : ouvert**

**Constat**

`GET /transactions` applique `limit` par défaut 2 000 et maximum 10 000 (`routes/mage.js:1166-1185`), sans renvoyer de total ni de curseur. Une réponse tronquée est indiscernable d'une liste complète.

**Recommandation**

Ajouter `total`, `hasMore` et un curseur (`before`/`after`), ou documenter explicitement la limite.

---

### API-03 — Corps JSON de 10 Mo sans limite par route

**Sévérité : faible — statut : ouvert**

**Constat**

`express.json({ limit: "10mb" })` s'applique à toutes les routes protégées (`server.js:285`). Les routes d'authentification et CSP ont un parseur séparé à 64 Ko, mais un import CSV ou une écriture patrimoine peut envoyer 10 Mo.

**Recommandation**

Réduire la limite globale à 1 Mo et réserver 10 Mo à `/accounts/import-csv` et aux routes qui en ont besoin.

---

### API-04 — Inventaire des routes et contrats inégaux

**Sévérité : moyenne (qualité et sécurité) — statut : ouvert**

**Constat**

Le routeur expose une soixantaine de routes sans versionnement, sans schéma OpenAPI et avec des contrats d'erreur différents entre `server.js` et `routes/mage.js`. L'authentification est homogène (session), mais la validation, le rate limiting et le format d'erreur ne le sont pas.

| Groupe de routes | Auth | Validation | Limiteur | Erreur |
|---|---|---|---|---|
| `/auth/*` | Public (session pour change-password) | `validateUsername`, longueur du mot de passe | `authLimiter`, `authIpLimiter`, `statusLimiter` | 400/401/403 |
| `/secrets/*` | Session | Allowlist `SECRET_KEYS` | `secretLimiter` 30/min | 400 |
| `/accounts*` | Session | Types, montants, `oneOf` | **Aucun** | 400/404/409 |
| `/accounts/:id/ownership` | Session | `normalizeShares` | **Aucun** | 400/404 |
| `/transactions*` | Session | Dates, montants, limite | **Aucun** | 400/404 |
| `/connections/*` | Session (+ admin pour settings) | Chaînes, URL, PEM | **Aucun** | 400/403/404/409 |
| `/sidecar/*` | Session | Formats stricts (BNP 6 chiffres, etc.) | `sidecarCredentialLimiter`, `sidecarMfaLimiter` | 400/404/409/428 |
| `/properties*`, `/loans*` | Session | Champ par champ | **Aucun** | 400/404/409 |
| `/market/*` | Session | Tickers, ISIN | `marketLimiter` sur les proxys seulement | 400/422/502 |
| `/crypto/*` | Session | Adresses, providers | **Aucun** | 400/502 |
| `/ai/gemini` | Session | Modèle, payload 2 Mo | `aiLimiter` 20/min | 400/413/502/504 |
| `/api/database/*` | Session | Partielle (`user_id`, structures) | **Aucun** | 400/404/500 |
| `/api/binance/account`, `/api/opensea/*` | Session | Faible | **Aucun** | 400/500 |

**Recommandation**

Publier un `docs/api.md` ou un schéma OpenAPI, unifier le format `{ error, code, details? }`, ajouter un limiteur générique sur les écritures et versionner l'API (`/api/v1`).

---

## 10. Tests, exploitation et documentation

### 10.1 Vérifications exécutées

| Vérification | Résultat exact |
|---|---|
| `npm test` | **333/333 passés**, 26 fichiers, 13,1 s, exit 0 |
| `npm run type-check` | **OK**, exit 0 |
| `npm run lint` | **0 erreur**, 27 avertissements, exit 0 |
| `npm audit --omit=dev` | **2 vulnérabilités** : `react-router` high, `react-router-dom` moderate |
| Base | `integrity_check=ok`, `foreign_key_check=0`, 27 tables, 2,13 Mo |
| Git | Arbre propre avant l'audit |

### OPS-01 — La suite de tests n'est pas déterministe

**Sévérité : moyenne à élevée — statut : corrigé**

La suite est désormais séquentielle (`vitest.config.ts:11`, `threads: false`) et passe **333/333** en 13,1 s. L'ancien échec `storage-flows` n'a pas été reproduit sur cette exécution. La cause de fond (SEC-02) reste ouverte : la stabilité doit être confirmée sur plusieurs exécutions avant de considérer le point clos.

**Réserve** : `threads: false` masque les problèmes de concurrence au lieu de les tester. Aucun test ne vérifie deux synchronisations simultanées.

### OPS-02 — Le type-check ne couvre pas le backend

**Sévérité : moyenne — statut : ouvert**

`tsconfig.json` n'inclut que `src/`. Les 31 fichiers serveur — environ 16 000 lignes de JavaScript — et les tests ne sont pas typés. `npm run type-check` peut donc être vert alors qu'une erreur de forme existe côté serveur.

**Recommandation** : activer `checkJs` sur `server/` avec des JSDoc, ou migrer progressivement les modules critiques en TypeScript ; ajouter les tests au typage.

### OPS-03 — Aucune CI et pas de seuil de couverture

**Sévérité : moyenne — statut : ouvert**

Il n'y a pas de dossier `.github/`. La couverture déclarée ne mesure que `src/utils` et `database.js` ; le serveur est couvert par intégration mais non mesuré. Aucun seuil n'est défini.

**Recommandation** : ajouter une CI (tests, type-check, lint, audit), mesurer le serveur, fixer un seuil progressif.

### OPS-04 — Vulnérabilités de dépendances

**Sévérité : moyenne — statut : ouvert**

`npm audit --omit=dev` remonte 2 vulnérabilités :

| Paquet | Sévérité | Problème | Correctif |
|---|---|---|---|
| `react-router` | **high** | Open redirect via `Link`/`useNavigate`, injection de constructeur SSR, ReDoS | `react-router-dom@7.18.7`, changement majeur |
| `react-router-dom` | moderate | Dépend de la version vulnérable | idem |

L'application est une SPA, donc l'exposition réelle est limitée, mais non nulle. L'outillage est ancien : Vite 4.1, Vitest 0.34, ESLint 8.57.

**Recommandation** : planifier la migration React Router 7 et tester les routes ; mettre à jour Vite/Vitest/ESLint par paliers ; ajouter Dependabot ou Renovate.

### OPS-05 — Exploitation : pas de rotation des logs, de limites de ressources ni de sauvegarde planifiée

**Sévérité : faible à moyenne — statut : ouvert**

Docker est bien construit (utilisateur `node`, healthcheck, port publié sur `127.0.0.1`, Caddy TLS), mais il manque :

- une rotation des logs applicatifs (`console.*` non bornés) ;
- des limites CPU/mémoire dans Compose ;
- une sauvegarde planifiée (le script existe, mais rien ne l'exécute périodiquement) ;
- une supervision des runs `pending`/`error`.

De plus, le volume `./backups` n'est pas monté : `BACKUP_DIR` vaut `./backups` dans le conteneur, donc les sauvegardes vivent hors volume et disparaissent à la recréation. `docs/operations.md` donne la parade (`BACKUP_DIR=/app/data/backups`), mais ce n'est pas le défaut.

**Recommandation** : ajouter `logging` avec rotation, `deploy.resources.limits`, un cron `npm run db:backup`, monter `./backups`, et une alerte sur les runs en erreur.

### OPS-06 — Dérive documentaire

**Sévérité : moyenne — statut : quasi corrigé**

La refonte du 11 décembre couvre correctement la réconciliation, les snapshots, le job Bourso, le timeout 300 s, l'absence de stockage du mot de passe, la priorité sidecar, les 333 tests et les deux clés locales. Restent :

- `docs/features/banques.md` (section « Ce qui est récupéré ») liste « transactions » sans dire que Bourso ne les importe que pour les comptes bancaires et 50 pages ;
- `README.md:41` « Lecture seule côté banque » est défendable, mais le CLI Bourso expose `trade`/`transfer` ;
- `docs/installation.md:151` cite `FORTUNEO_SIDECAR_PATH` au lieu de `FORTUNEO_CLI_PATH` ;
- `docs/installation.md:162` « Les identifiants bancaires ne sont pas stockés » contredit la mémorisation chiffrée de l'identifiant client ;
- `.env.example` n'a pas `MAGE_SESSION_SECRET`, `INSEE_API_KEY`, `TRUST_PROXY` ni `CORS_ORIGINS`.

### OPS-07 — Documentation de déploiement de bonne qualité

**Sévérité : information (positif)**

`docs/deployment.md` couvre correctement l'architecture mono-serveur, les secrets et permissions, les deux clés locales, les sauvegardes/restauration, les sidecars hors Docker, Caddy, Tailscale, Cloudflare Tunnel et les avertissements `REQUIRE_AUTH`/`AUTH_SETUP_TOKEN`. C'est l'une des parties les plus solides du projet.

### OPS-08 — `npm start` n'est pas un démarrage de production

**Sévérité : moyenne — statut : ouvert**

`package.json:13` : `"start": "concurrently \"npm run server\" \"npm run dev\""` et `:12` `"server": "node --watch server.js"`. Le README indique pourtant `NODE_ENV=production npm start`. Résultat : Vite dev et `--watch` tournent en production, deux serveurs servent le front, et le process redémarre à chaque modification de fichier. `start:prod` existe mais n'est pas utilisé par la doc.

**Recommandation** : utiliser `npm run start:prod` (ou Docker) et corriger le README.

### OPS-09 — Node 18 annoncé, `.env` silencieusement ignoré

**Sévérité : faible — statut : ouvert**

Le README annonce « Node.js 18 ou version supérieure ». `server.js:38-39` charge `.env` via `process.loadEnvFile`, disponible seulement à partir de Node 20.12/21.7, avec un garde `typeof … === "function"`. Sur Node 18, aucun avertissement : `PORT`, `BASIC_AUTH_*`, `AUTH_SETUP_TOKEN`, `DATABASE_PATH` sont ignorés.

**Recommandation** : aligner le prérequis sur Node 20.12+ ou charger `.env` autrement.

### OPS-10 — La sauvegarde ne contient pas la clé de chiffrement

**Sévérité : information — statut : ouvert (documenté)**

`scripts/backup-database.js` produit une copie SQLite cohérente et vérifiée (revue de code ; script non réexécuté pendant cet audit), mais `data/.mage-secret` n'est pas inclus. Une restauration sur une autre machine rend tous les secrets illisibles. C'est documenté (`docs/deployment.md:319-325`, `docs/database.md:183`), mais dépend de l'opérateur.

**Recommandation** : ajouter une option `--with-keys` ou un script `db:backup:full` qui archive la base et les deux clés.

### OPS-11 — `.env.example` incomplet

**Sévérité : faible — statut : ouvert**

34 variables documentées, mais `MAGE_SESSION_SECRET`, `INSEE_API_KEY`, `TRUST_PROXY` et `CORS_ORIGINS` manquent. Le fichier reste utilisable, mais n'est pas un modèle fidèle.

### OPS-12 — Couverture de tests sidecar : bonne, trous ciblés

**Sévérité : faible — statut : ouvert**

76 tests sidecar : BNP 9, BNP job 2, Bourso 28, Bourso job 2, Fortuneo 10, Fortuneo job 4, priorité 7, process 2, routes 12. Sont couverts : snapshots idempotents, statut `partial`, réconciliation des comptes, `EMPLOYEE_SAVINGS`, résolution du CLI, absence de stockage du mot de passe Bourso, rate limiting Bourso, 404 jobs.

Non couverts : autorisation d'un co-owner sur `PUT /ownership` et `PATCH /accounts/:id` ; double synchronisation simultanée ; parcours Tricount pour un second profil ; suppression en cascade `deleteProperty`/`deleteLoan` ; `payload.warnings` ; devise sans taux FX ; rate limiting BNP/Fortuneo (seul Bourso est testé).

### OPS-13 — Aucune gestion de version du schéma

**Sévérité : moyenne (exploitation) — statut : ouvert**

**Constat**

`initializeMageSchema()` crée les tables et index en `CREATE … IF NOT EXISTS` et ajoute des colonnes par `ALTER TABLE` tolérant. Il n'existe ni table `schema_version`, ni `PRAGMA user_version`, ni migration descendante. Une évolution destructive (renommage, changement de type, contrainte) ne peut pas être appliquée ni annulée automatiquement. Le script `migrate-database-schema.js` est un one-shot, pas un moteur ordonné.

**Recommandation**

Introduire `PRAGMA user_version` et une liste ordonnée de migrations idempotentes, avec sauvegarde automatique avant migration et test de montée depuis une base vide et depuis la version précédente.

---

## 11. Ré-verification des constats précédents

### 11.1 Audit du 7 décembre 2026

| ID | Sujet | Statut | Preuve / commentaire |
|---|---|---|---|
| SEC-01 | Co-owner peut réécrire les parts et le compte | **Ouvert** | `mageRepository.js:231-240`, `:286-322`, `:1480-1512` |
| SEC-02 | Tricount non multi-profil | **Ouvert** | `tricountStorage.ts:98-542` ; 403 silencieux pour Sophie (déjà documenté le 7/12) |
| SEC-03 | Données en clair et purge incomplète | **Partiel** | `storage.ts:155-165` ; clés budget toujours absentes |
| SEC-04 | Foyer Romain/Sophie implicite | **Ouvert** | `database.js:605-612` |
| SEC-05 | Logout sans révocation | **Ouvert** | `session.js:60-78`, `routes/mage.js:526-531` |
| SEC-06 | Callback OAuth derrière Basic | **Ouvert** | `server.js:170-198` |
| SEC-07 | Sécurité dépendante de `NODE_ENV`/`HOST` | **Partiel** | Setup fermé en production ; `npm start` et `HOST=0.0.0.0` restent |
| SEC-08 | CSP permissive et Report-Only | **Ouvert** | `securityHeaders.js:17-33`, `:33-37` |
| SEC-09 | Erreurs 500 avec message interne | **Ouvert** | `routes/mage.js:2579-2597` |
| SEC-10 | Rate limiting et verrou de sync incomplets | **Partiel** | Sidecars couverts ; écritures et Enable Banking non |
| SEC-11 | CORS localhost avec credentials | **Ouvert** | `server.js:68-90` |
| SEC-12 | Basic sans limiteur | **Ouvert** | `server.js:170-198` |
| SEC-13 | `trust proxy` par défaut | **Ouvert** | `server.js:55-59` |
| SEC-14 | Pas de `no-store` sur les réponses financières | **Ouvert** | `routes/mage.js:344-346` |
| SEC-15 | IA tout activé par défaut | **Ouvert** | `aiContext.ts:76-85` |
| SEC-16 | Paramètres OpenSea non encodés | **Ouvert** | `server.js:523`, `:563`, `:604` |
| SEC-17 | Fichiers de test avec clés en clair | **Ouvert** | `test_settings.json`, `test_user_settings.json` en `0644` |
| SEC-18 | Énumération via `/auth/status` | **Ouvert** | `routes/mage.js:403-425` |
| SEC-19 | Routes Bourso legacy | **Corrigé** | Supprimées de `server.js` |
| SEC-20 | Fallback `resolveRequestUserId` | **Ouvert (latent)** | `session.js:230-241` |
| DATA-01 | Cash Bourso non fiable | **Corrigé (code)** | `boursoSidecarService.js:779-842` |
| DATA-02 | Positions obsolètes | **Corrigé** | `bourso:904-920`, `fortuneo:424-432` |
| DATA-03 | Comptes obsolètes | **Corrigé** | `sidecarReconciliation.js` |
| DATA-04 | Aucun snapshot sidecar | **Corrigé (code), non observé** | 0 snapshot en base ; dernier run Bourso 11/12 12:23 |
| DATA-05 | Solde absent = zéro | **Partiel** | `enableBanking.js:555`, `bnp:305`, `fortuneo:358` |
| DATA-06 | Reliquat au lecteur | **Ouvert** | `mageRepository.js:1676-1677` |
| DATA-07 | Unicité des positions par ticker | **Ouvert** | `mageSchema.js:124-126` |
| DATA-08 | Suppression du compte lié | **Ouvert** | `mageRepository.js:1280-1292`, `:1439-1451` |
| DATA-09 | Intégrité relationnelle incomplète | **Ouvert** | Pas de FK `connection_id` |
| DATA-10 | Devise sans taux convertie en 1:1 | **Ouvert** | `mageRepository.js:1600-1630` |
| DATA-11 | `GET /overview` écrit | **Ouvert** | `routes/mage.js:814-830` |
| DATA-12 | Historique client-only | **Ouvert** | `wealthHistory.ts:35`, `:66` |
| DATA-13 | Nettoyage des doublons destructeur | **Ouvert** | `mageRepository.js:499-660` |
| DATA-14 | Runs et comptes miroirs | **Partiel** | 7 `pending`, 1 `LOAN` orphelin |
| DATA-15 | Épargne écrasée sans comparaison | **Ouvert** | `savingsStorage.ts:661-700` |
| INT-01 | Bourso en retrait | **Quasi corrigé** | Voir chapitre 6 |
| INT-02 | Avertissements ignorés | **Partiel** | `warnings` et `truncated` non lus |
| INT-03 | Classification incomplète | **Partiel** | `EMPLOYEE_SAVINGS` corrigé ; repli Bourso |
| INT-04 | Poussière Binance | **Ouvert** | `cryptoService.js:389-401` |
| INT-05 | Crypto tout-ou-rien | **Ouvert** | `cryptoService.js:480-520` |
| INT-06 | Stablecoin à 0,92 € | **Ouvert** | `cryptoService.js:35-41` |
| INT-07 | Résolution ISIN | **Ouvert** | `marketData.js:467-543` |
| INT-08 | Cerema préproduction | **Ouvert** | `realEstate.js:13` |
| INT-09 | Sources non contractuelles | **Ouvert (info)** | Yahoo, OpenFIGI, RPC publics |
| INT-10 | Jobs mémoire, sync non incrémentale | **Partiel** | `since` vide par défaut |
| INT-11 | Positions sans identifiant | **Ouvert** | 3 positions Fortuneo |
| INT-12 | Runner Bourso divergent | **Partiel** | Voir SID-25 |
| UI-01 | Identités et banques codées en dur | **Ouvert** | `AccountsTab.tsx:149`, `UserContext.tsx:120` |
| UI-02 | Client API fragmenté | **Ouvert** | 12 modules `fetch` |
| UI-03 | 401 non global | **Ouvert** | `UserContext.tsx:142-175` |
| UI-04 | Bundle et pages géantes | **Ouvert** | 1,2 Mo, 4 647 lignes |
| UI-05 | Accessibilité | **Ouvert** | `AuthModal.tsx:128` |
| UI-06 | Mode discret cosmétique | **Ouvert** | `CurrencyContext.tsx:108` |
| UI-07 | Code mort | **Corrigé** | `boursoService.ts` supprimé |
| OPS-01 | Suite non déterministe | **Corrigé en apparence** | 333/333 sur une exécution, `threads: false` ; à confirmer |
| OPS-02 | Serveur non typé | **Ouvert** | `tsconfig.json` inclut `src` |
| OPS-03 | Pas de CI ni seuil | **Ouvert** | Pas de `.github/` |
| OPS-04 | Vulnérabilités de dépendances | **Ouvert** | `react-router` high |
| OPS-05 | Exploitation | **Ouvert** | Pas de limites, logs, cron, volume backups |
| OPS-06 | Dérive documentaire | **Quasi corrigé** | 4 écarts ciblés |
| OPS-07 | Doc de déploiement | **Positif** | Toujours valable |

### 11.2 Audit du 25 novembre 2026 (sidecars)

Voir la table du chapitre 6.4 : 10 constats corrigés (dont 1 dans le code seulement), 5 partiels, 4 ouverts, 1 information.

---

## 12. Plan de remédiation recommandé

### Phase 0 — Isolation et intégrité (priorité maximale)

1. **SEC-02 / UI-09** : supprimer les `"Romain"` par défaut de `tricountStorage.ts` et `savingsStorage.ts`, passer `currentUser` partout, namespacer les clés `localStorage`, tester Sophie.
2. **SEC-01** : réserver les mutations de parts et de compte au propriétaire, valider les noms de propriétaires contre les profils/foyer.
3. **DATA-06** : utiliser `distributeValue(..., account.userId)` dans `getOverview`.
4. **DATA-05** : ne jamais écrire 0 pour un solde absent ; conserver le solde précédent et marquer `stale`.
5. **SEC-03** : corriger la purge de profil et documenter le stockage local.
6. **SID-23** : renvoyer `partial` et afficher les erreurs dans les trois modales.

### Phase 1 — Sécurité de déploiement

7. **SEC-07** : sécurité indépendante de `NODE_ENV` ; refuser `HOST=0.0.0.0` sans Basic Auth/jeton.
8. **SEC-06** : exonérer le callback OAuth du Basic Auth, ou documenter et tester le parcours.
9. **SEC-05** : révocation réelle au logout et timeout d'inactivité.
10. **SEC-09** : message générique pour les 500.
11. **SEC-10** : limiteurs et verrous sur les synchronisations et écritures.
12. **SEC-12 / SEC-13** : limiteur Basic et `trust proxy` explicite.
13. **SEC-15** : opt-in IA réel et purge des conversations.

### Phase 2 — Parité et fiabilité des sidecars

14. **SID-21** : export JSON versionné pour Bourso, ou validation de plausibilité des soldes.
15. **SID-24 / SID-25** : codes d'erreur stables, runner partagé, allowlist `BOURSO_*`.
16. **SID-26** : bannière « CLI introuvable » pour Bourso.
17. **SID-22** : repli `OTHER`, ordre de classification, `assetClass` cohérent.
18. **SID-27** : backfill du cash nul.
19. **SID-28 / INT-02** : propager `warnings` et `truncated` ; statut `partial`.
20. **SID-09** : couverture transactions Bourso et pagination documentée.

### Phase 3 — Robustesse, qualité et documentation

21. **DATA-07 / DATA-08 / DATA-09** : clé de réconciliation stable, archivage plutôt que suppression, contraintes relationnelles.
22. **DATA-11 / DATA-12 / DATA-13 / DATA-15** : GET sans écriture, historique serveur, dry-run des doublons, résolution de conflit local/serveur.
23. **INT-04 à INT-08** : seuils de poussière, retries RPC, taux stablecoin réel, cache ISIN, endpoint Cerema de production.
24. **UI-01 à UI-08** : banque dérivée du provider, client API unique, gestion globale du 401, découpage des pages, accessibilité, URL validées.
25. **OPS-02 à OPS-11** : typage du serveur, CI, dépendances, exploitation, documentation.

---

## 13. Checklist « le projet est-il prêt ? »

| Question | Réponse |
|---|---|
| Peut-on l'exposer sur Internet ? | **Oui, avec précautions** : HTTPS, Basic Auth long, `AUTH_SETUP_TOKEN`, `REQUIRE_AUTH=true`, sauvegarde des deux clés. Risques résiduels : session non révocable, CORS localhost, callback Basic. |
| Les données bancaires sont-elles bien protégées ? | **Oui** : secrets chiffrés, aucun mot de passe bancaire stocké, sidecars sandboxés, permissions `0600`. |
| Les chiffres du patrimoine sont-ils fiables ? | **Partiellement** : Enable Banking/CSV/crypto sont cohérents ; les sidecars peuvent encore dériver (solde zéro, cash nul hérité, FX 1:1). |
| Le couple est-il correctement isolé ? | **Serveur : oui** ; **frontend Tricount : non** à cause des défauts `"Romain"` et du `localStorage` partagé. |
| Les parts de propriété sont-elles sûres ? | **Non** : un co-owner peut réécrire les parts et modifier le compte. Aucune part n'existe aujourd'hui. |
| Les trois sidecars sont-ils équivalents ? | **Presque** : BNP/Fortuneo ≈ 95 %, Bourso ≈ 80 %. Les écarts restants sont le contrat de sortie Bourso, le MFA passif, les transactions limitées et l'interface. |
| Les sauvegardes sont-elles sûres ? | **Oui**, à condition de sauvegarder aussi `data/.mage-secret` et `data/.mage-session-secret`. |
| L'IA respecte-t-elle la vie privée ? | **Le mécanisme existe**, mais le défaut « tout envoyer » contredit la promesse de choix explicite. |
| Les tests sont-ils verts ? | **Oui (333/333)**, et la suite est stable. Pas de CI. |
| Les dépendances sont-elles à jour ? | **Non** : React Router high en production. |
| La base est-elle intègre ? | **Oui structurellement** (`integrity_check=ok`, 0 FK), avec des anomalies de cycle de vie (1 compte LOAN orphelin, 7 runs pending). |

---

## 14. Points à confirmer avec le produit

1. **Parts de propriété** : un co-owner doit-il pouvoir modifier les parts et le compte, ou seulement consulter ?
2. **Tricount** : le budget est-il volontairement partagé au niveau du navigateur, ou chaque profil doit-il avoir ses propres clés ?
3. **Foyer Romain/Sophie** : le couple historique doit-il rester implicite, ou faut-il un consentement explicite comme pour les profils personnalisés ?
4. **Comptes/positions absents** : archivage automatique ou conservation historique avec statut `stale` ?
5. **Snapshots sidecar** : fréquence souhaitée (par run, par jour, par compte) ?
6. **IA** : les catégories doivent-elles être désactivées par défaut ? Les conversations doivent-elles être conservées ?
7. **Historique de patrimoine** : doit-il devenir serveur pour être multi-appareils ?
8. **Cerema** : l'endpoint de préproduction est-il intentionnel ? Existe-t-il un endpoint de production accessible ?
9. **Stablecoins** : le plancher à 0,92 € est-il une politique produit ou une approximation temporaire ?
10. **React Router** : migration v7 planifiée ou mitigation des open redirects ?
11. **Bourso** : supporter le QR code dans l'UI ou documenter son absence ?
12. **Bourso** : faut-il un export JSON versionné côté CLI, ou accepter le parsing Debug Rust avec validation de plausibilité ?

---

## 15. Annexes

### 15.1 Fichiers inspectés

**Serveur** : `server.js`, `server/connectors/enableBanking.js`, `server/connectors/types.js`, `server/db/mageSchema.js`, `server/lib/admin.js`, `rateLimit.js`, `secrets.js`, `securityHeaders.js`, `session.js`, `setupAuth.js`, `validate.js`, `server/routes/mage.js`, `server/services/authService.js`, `bnpSidecarService.js`, `boursoSidecarService.js`, `cryptoService.js`, `csvImportService.js`, `etfService.js`, `fortuneoSidecarService.js`, `loans.js`, `marketData.js`, `ownership.js`, `mageRepository.js`, `realEstate.js`, `sidecarFormat.js`, `sidecarPriority.js`, `sidecarProcess.js`, `sidecarReconciliation.js`, `syncService.js`, `transactions.js`, `userDataService.js`, `userSecretsService.js`, `src/utils/database/database.js`, `init.js`.

**Frontend** : `src/App.tsx`, `main.tsx`, contextes (`UserContext`, `CurrencyContext`), pages (`Dashboard`, `Patrimoine`, `BudgetTricount`, `Savings`, `SavingsStrategy`, `Market`, `AIAnalysis`, `Settings`, `Strategy`), composants (`AuthModal`, `Sidebar`, `TopHeader`, `RichText`, `WalletCard`, `WalletForm`, `SavingsProjectionPanel`, `MarketClock`, `NFTCard`, `ErrorBoundary`, `CashflowSpaghetti`, composants `patrimoine/*`), services (`mageApi`), utils (`aiContext`, `aiTools`, `apiBase`, `bankCategorizerAI`, `binanceService`, `blockchainService`, `cryptoDatabase`, `csv`, `csvAnalytics`, `csvParserOptimized`, `databaseService`, `geminiAI`, `openSeaService`, `passwordStrength`, `richText`, `savingsStorage`, `storage`, `theme`, `themeToggle`, `tricountStorage`, `userSettings`, `walletTypes`, `wealthHistory`), types.

**Tests** : `ai-advisor`, `auth-security`, `bnp-sidecar`, `bnp-sidecar-job`, `bourso-sidecar`, `bourso-sidecar-job`, `csv-import`, `currency-context`, `database-layer`, `etf-lookthrough`, `fortuneo-sidecar`, `fortuneo-sidecar-job`, `p0-regressions`, `mage-api`, `mage-enable-banking`, `mage-unit`, `security-hardening`, `server-api`, `sidecar-priority`, `sidecar-process`, `sidecar-routes`, `storage-flows`, `transaction-cleanup`, `tricount-settlement`, `utils-unit`, `wealth-history`, `global-setup`, `helpers`, `setup`, `shims`.

**Configuration/documentation** : `package.json`, `vitest.config.ts`, `vite.config.ts`, `tsconfig.json`, `.eslintrc.cjs`, `.env.example`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `docs/*`, `secrets/README.md`, `scripts/backup-database.js`, `backup-retention.js`, `prune-backups.js`, `prepare-docker-data.js`, `restore-database.js`, `README.md`, audits du 25/11 et du 07/12.

### 15.2 Commandes exécutées

```bash
npm test
npm run type-check
npm run lint
npm audit --omit=dev
node -e "…"   # agrégats readonly sur copie /tmp de mage.db
git log --oneline -25
git status --porcelain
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
| **Fail-closed** | En cas d'erreur, conserver l'état précédent plutôt que d'écrire un résultat partiel |

---

## 16. Conclusion

MAGE est un projet **sérieux, riche et globalement bien conçu**, avec une vraie culture de sécurité et une architecture local-first cohérente. Les fondations sont bonnes : authentification solide, secrets chiffrés, sidecars sandboxés, sauvegardes vérifiées, suppression de profil complète, documentation de déploiement de qualité.

Le 11 décembre a marqué un tournant pour les sidecars : BoursoBank est passé en tâche asynchrone, le mot de passe n'est plus stocké, les comptes absents sont archivés, les snapshots sont écrits et la priorité Enable Banking est appliquée. **Les trois sidecars sont désormais alignés sur l'essentiel.** Il reste à prouver ces correctifs sur une synchronisation réelle, puis à traiter les écarts de contrat et d'interface.

Les priorités ne sont pas de réécrire l'application, mais de **verrouiller les frontières entre profils** et de **fiabiliser les données** :

1. **Corriger le multi-profil Tricount** (`"Romain"` codé en dur, `localStorage` partagé) — c'est le défaut le plus concret, il casse les écritures de Sophie.
2. **Restreindre les mutations de parts de propriété** au propriétaire et valider les noms de profils.
3. **Corriger la répartition du reliquat** dans `getOverview`.
4. **Ne jamais écrire un solde absent à zéro** et rattraper les cash nuls hérités.
5. **Durcir le déploiement** : sécurité indépendante de `NODE_ENV`, callback OAuth, révocation de session, rate limiting des synchronisations.
6. **Afficher les imports partiels** dans les trois interfaces et renvoyer `partial` dans l'API.
7. **Rendre BoursoBank aussi prévisible que les deux autres** : export versionné ou validation de plausibilité, codes d'erreur stables, bannière CLI.
8. **Ajouter une CI** et typer le serveur.

Une fois ces points traités, le projet passera d'un excellent outil personnel à un outil **fiable pour un foyer**, avec une isolation nette entre les profils et une comptabilité patrimoniale défendable.

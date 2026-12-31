# Base de données

## Fichier

| Contexte | Chemin |
| :--- | :--- |
| Développement | `./mage.db` |
| Docker | `/app/data/mage.db` |
| Sauvegardes | `./backups/mage-backup-*.db` |
| Clé AES | `data/.mage-secret` |
| Clé de session | `data/.mage-session-secret` |

SQLite est ouvert en mode WAL avec les clés étrangères activées. Les fichiers `-wal` et `-shm` accompagnent la base pendant l'exécution. Une sauvegarde correcte les intègre ou les supprime après checkpoint.

## Principes

- Les identifiants sont des UUID ou des chaînes préfixées (`property:`, `loan:`).
- Les montants historiques sont stockés en `REAL` et convertis au centime aux frontières ; les calculs Tricount utilisent une arithmétique décimale exacte en centimes entiers `BigInt` (`src/utils/decimal.ts`, `server/lib/decimal.js`).
- Les dates métier sont des chaînes ISO `AAAA-MM-JJ`.
- Les horodatages techniques sont des chaînes ISO 8601.
- Les booléens sont des entiers `0` ou `1`.
- Les structures variables sont stockées en JSON texte : `metadata_json`, `raw_json`, `method_detail`.
- Les migrations sont versionnées, additives et idempotentes via `server/db/migrator.js` et la table `schema_migrations` (voir plus bas).

## Migrations versionnées

- Dossier : `server/db/migrations/*.cjs`, triés par numéro de version.
- Chaque migration exporte `{ version, name, up(db) }` et s'exécute dans une transaction.
- La table `schema_migrations` enregistre `namespace`, `version`, `name`, `checksum` SHA-256 du fichier et `applied_at`.
- Un second démarrage n'applique rien ; une migration déjà appliquée dont le contenu a changé est refusée (dérive de schéma) ; les versions en double ou non séquentielles sont refusées.
- Une migration appliquée ne doit jamais être modifiée, même pour corriger un commentaire : le checksum SHA-256 porte sur le fichier entier et les bases existantes refuseraient de démarrer. Ajoutez une nouvelle migration à la place.
- Exception contrôlée : une empreinte historique explicitement déclarée dans `server/db/migrator.js` peut être réparée par rejeu idempotent de la migration, après sauvegarde automatique, puis le checksum enregistré est aligné. Toute autre empreinte reste refusée.
- Avant toute migration en attente sur une base existante, le migrateur copie le fichier SQLite (`mage-pre-migration-*.db`) et crée aussi une sauvegarde Budget interne par espace non vide (solo ou foyer). Sur une base antérieure à la migration 009, la table `budget_backups` est créée avant l'enregistrement de ces sauvegardes.
- Les migrations sont lancées automatiquement par `initializeMageSchema(db)` au démarrage et par le test setup. En CLI :

```bash
npm run db:migrate
DATABASE_PATH=/app/data/mage.db npm run db:migrate
```

Le script `scripts/migrate-database.js` refuse une base absente, applique les migrations en attente et renvoie un code non nul en cas d'erreur. Migrations actuelles : `001_auth_security` (tables de sécurité), `002_query_indexes` (index de lecture par profil), `003_auth_lookup_indexes` (index de purge et de recherche de sécurité), `004_accounts_setup` (rôles, statuts et première initialisation), `005_sharing_tricount_groups` (partage en lecture et anciens groupes Tricount), `006_drop_tricount_groups` (suppression des tables et données Tricount multi-membres, le partage de comptes restant intact), `007_budget_households` (foyers Budget & Stratégie, membres et invitations entre comptes réels), `008_legacy_couple_household` (reprise de l'ancien couple implicite Romain/Sophie dans un foyer Couple avec fusion des données, sans suppression des espaces solo), `009_budget_backups` (sauvegardes internes restaurables des budgets et stratégies d'épargne), `010_budget_scope_revisions` (jeton de révision par espace Budget après restauration).

## Tables

### Identité et sécurité

| Table | Rôle | Clé |
| :--- | :--- | :--- |
| `user_credentials` | Mot de passe scrypt et version de session | `username` |
| `user_secrets` | Secrets chiffrés par profil | `(user_id, key_name)` |
| `integration_settings` | Configuration globale Enable Banking | `provider` |
| `auth_sessions` | Sessions serveur révocables | `id` |
| `remember_tokens` | Familles de jetons Remember Me rotatifs | `id`, `family_id` |
| `user_totp` | Secrets TOTP chiffrés | `username` |
| `user_recovery_codes` | Codes de secours TOTP hachés | `id` |
| `audit_log` | Journal d'audit chaîné | `id` |
| `api_tokens` | Jetons d'API personnels hachés | `id` |
| `oauth_clients` | Clients OAuth2 enregistrés | `client_id` |
| `oauth_authorization_codes` | Codes OAuth2 à usage unique | `code_hash` |
| `oauth_access_tokens` | Jetons d'accès OAuth2 hachés | `token_hash` |
| `oidc_identities` | Liaisons identité OIDC / profil | `(issuer, subject)` |
| `schema_migrations` | Versions de schéma appliquées | `(namespace, version)` |

Il n'existe pas de table dédiée aux profils. La liste des profils affichés vient du navigateur ; l'existence d'un mot de passe vient de `user_credentials`.

### Patrimoine

| Table | Rôle | Relation |
| :--- | :--- | :--- |
| `accounts` | Comptes | `user_id`, `connection_id` |
| `account_ownerships` | Parts de propriété | `account_id` vers `accounts` |
| `holdings` | Positions | `account_id` vers `accounts` |
| `transactions` | Opérations | `account_id` vers `accounts` |
| `balance_snapshots` | Soldes quotidiens | `account_id` vers `accounts` |
| `price_cache` | Cache de cours | `ticker` |
| `security_master` | Correspondance ISIN vers ticker | `isin` |

### Connexions

| Table | Rôle | Relation |
| :--- | :--- | :--- |
| `connectors` | Connexions bancaires | `user_id` |
| `sync_runs` | Journal de synchronisation | `connection_id`, `user_id` |

### Immobilier et prêts

| Table | Rôle | Relation |
| :--- | :--- | :--- |
| `properties` | Biens | `account_id` |
| `property_valuations` | Historique d'estimation | `property_id` vers `properties` |
| `loans` | Prêts | `account_id`, `property_id` |

### Foyers Budget & Stratégie

| Table | Rôle | Clé |
| :--- | :--- | :--- |
| `budget_households` | Foyer partagé (mode `couple` ou `family`) | `id` |
| `budget_household_members` | Membres du foyer, un seul foyer par compte | `username` (unique) |
| `budget_household_invitations` | Invitations entre comptes réels | `id` |
| `budget_backups` | Sauvegardes internes du Budget et de la Stratégie (instantanés JSON par espace `scope_id`) | `id` |
| `budget_scope_revisions` | Révision de l'espace Budget, changée à chaque restauration | `scope_id` |

Les données Budget et Stratégie d'un foyer sont stockées dans les tables existantes sous un identifiant d'espace dédié `hh_<householdId>`. Les données personnelles de chaque compte restent sous son propre identifiant et sont restaurées quand le compte quitte le foyer. Quand le dernier membre quitte, le foyer et son espace `hh_` sont supprimés.

La migration 008 crée automatiquement le foyer Couple des comptes actifs `Romain` et `Sophie` (ou complète leur foyer existant), puis fusionne leurs données dans l'espace `hh_` sans supprimer leurs données solo. Les lignes déjà présentes dans le foyer ne sont pas dupliquées.

Les sauvegardes internes (`budget_backups`) capturent les dépenses, revenus, configurations mensuelles et stratégies d'un espace Budget actif : l'espace personnel du compte hors foyer ou l'espace partagé `hh_<householdId>` de son foyer. Une restauration remplace uniquement les données de l'espace actif et crée d'abord une sauvegarde de sécurité `pre_restore`. Des sauvegardes automatiques sont aussi créées avant les opérations à risque : création de foyer (`pre_household_create`), changement de foyer — mode, arrivée, départ ou retrait d'un membre (`pre_household_change`) — et migration de schéma (`pre_migration`), y compris pour les bases antérieures à la migration 009. Quand le dernier membre quitte un foyer, l'état du foyer est sauvegardé dans l'espace solo du membre avant la suppression du foyer. Les autres sauvegardes d'un foyer sont supprimées quand le foyer disparaît.

### Modules historiques

| Table | Rôle |
| :--- | :--- |
| `tricount_expenses` | Dépenses du budget |
| `tricount_incomes` | Revenus du budget |
| `tricount_configs` | Configuration mensuelle |
| `savings_strategies` | Stratégie d'épargne |
| `savings_monthly_strategies` | Stratégies mensuelles |
| `user_settings` | Préférences et mappings |
| `bank_csv_uploads` | Imports CSV |
| `wallets` | Portefeuilles historiques |
| `wallet_assets` | Actifs des wallets historiques |
| `wallet_nfts` | NFTs des wallets historiques |

## Relations

```text
connectors 1 --- n accounts
accounts 1 --- n transactions
accounts 1 --- n holdings
accounts 1 --- n balance_snapshots
accounts 1 --- n account_ownerships
accounts 1 --- 0..1 properties
properties 1 --- n property_valuations
properties 1 --- n loans
accounts 1 --- 0..n loans
user_credentials 1 --- n user_secrets (logique, sans clé étrangère)
```

Les suppressions en cascade effacent les transactions, positions et relevés d'un compte supprimé. Les biens et prêts référencent leur compte avec `ON DELETE SET NULL` : supprimer le compte ne supprime pas le bien ni le prêt.

## Index importants

| Index | Usage |
| :--- | :--- |
| `idx_accounts_user_provider_external` | Un compte externe unique par fournisseur |
| `idx_transactions_account_dedup` | Dédoublonnage des transactions |
| `idx_transactions_account_date` | Historique par compte |
| `idx_snapshots_account_date` | Un relevé par jour et par compte |
| `idx_holdings_account_ticker` | Une position par ticker et par compte |
| `idx_sync_runs_connection` | Journal récent d'une connexion |
| `idx_ownership_account_owner` | Une part par profil et par compte |

## Relevés et dédoublonnage

### Relevés

Un relevé de solde est enregistré par compte et par jour. La contrainte d'unicité empêche les doublons. Les relevés servent à la courbe de patrimoine et à la performance.

### Transactions

Une transaction est dédoublonnée par :

1. l'identifiant fournisseur ;
2. sinon une empreinte `date + montant + libellé`.

La fenêtre de relecture est de 7 jours avant la dernière transaction connue. Le premier import demande 90 jours.

### Positions

Le ticker est unique par compte. Deux positions sans ticker peuvent coexister. Une position Fortuneo sans identifiant peut conserver un prix manuel.

## Chiffrement

Les valeurs de `user_secrets` et `integration_settings` sont des chaînes :

```text
v1:<iv>:<tag>:<chiffré>
```

La clé provient de `MAGE_SECRET_KEY` ou de `data/.mage-secret`. La base seule ne suffit pas à lire les secrets.

## Sauvegarde

### Commande

```bash
npm run db:backup
```

Le script :

1. ouvre la base ;
2. effectue un checkpoint WAL ;
3. utilise l'API `backup` de SQLite ;
4. vérifie l'intégrité ;
5. supprime les fichiers WAL/SHM de la copie ;
6. applique les permissions `0600` ;
7. applique la rétention.

Exemple de fichier :

```text
backups/mage-backup-2026-12-11T10-00-00-000Z.db
```

### Rétention

```bash
BACKUP_RETENTION_DAYS=30
```

La purge s'applique après chaque sauvegarde et manuellement :

```bash
npm run db:prune-backups
npm run db:prune-backups -- --days 7
npm run db:prune-backups -- --days 7 --dry-run
```

`BACKUP_RETENTION_DAYS=0` purge toutes les sauvegardes. Utilisez cette valeur avec prudence.

### Contrôle de fraîcheur

```bash
npm run db:check-backup
npm run db:check-backup -- --max-age-hours 12
```

Le contrôle échoue si `BACKUP_DIR` ne contient aucune sauvegarde `mage-backup-*.db`, si la plus récente est vide, ou si elle dépasse `BACKUP_MAX_AGE_HOURS` (24 h par défaut ; `--max-age-hours` est prioritaire). `scripts/compose-update.sh` et le hook Helm `pre-upgrade` appliquent le même critère (fichier `mage-backup-*.db` non vide de moins d'une heure) dans leur conteneur ou Job, sans dépendre d'un script de l'image cible.

### Sauvegarde à froid

Pour une copie manuelle :

1. arrêtez le serveur ;
2. copiez `mage.db` ;
3. copiez éventuellement `data/.mage-secret` et `data/.mage-session-secret` ;
4. redémarrez.

Ne copiez jamais `mage.db` pendant une écriture sans passer par l'API backup : vous risquez une copie incohérente.

### Sauvegarde hors site

Une sauvegarde locale ne protège pas d'une panne de disque ou d'un vol. Copiez régulièrement :

- la base ;
- la clé de chiffrement ;
- éventuellement les miroirs JSON de `data/`.

Chiffrez la copie hors site. Elle contient des données financières et des secrets chiffrés.

## Restauration

### Commande

```bash
npm run db:restore
npm run db:restore -- backups/mage-backup-2026-12-11T10-00-00-000Z.db
```

Le script :

1. refuse de restaurer si `-wal` ou `-shm` indique un serveur actif ;
2. vérifie l'intégrité et la présence de `user_settings` ;
3. crée une sauvegarde de sécurité `mage-before-restore-*.db` ;
4. copie la sauvegarde vers un fichier temporaire ;
5. vérifie à nouveau ;
6. remplace la base ;
7. supprime les anciens WAL/SHM ;
8. applique les permissions.

Options :

```bash
npm run db:restore -- --force
```

`--force` ignore le contrôle WAL/SHM. À utiliser seulement si vous êtes certain qu'aucun processus n'écrit.

### Après restauration

1. Redémarrez le serveur.
2. Vérifiez `/api/health`.
3. Ouvrez la synthèse.
4. Vérifiez une connexion bancaire.
5. Vérifiez qu'une clé API est toujours « configurée ».

Si les secrets sont illisibles, la clé de chiffrement ne correspond pas.

## Restauration sur une autre machine

1. Installez l'application.
2. Arrêtez-la.
3. Copiez `mage.db` dans le dossier attendu.
4. Copiez `data/.mage-secret`.
5. Copiez éventuellement `data/.mage-session-secret`.
6. Démarrez.

Sans la clé AES, les comptes, transactions et positions restent lisibles, mais les clés API et la configuration Enable Banking ne le sont plus.

## Docker

### Préparer la base

```bash
npm run db:prepare-docker
```

Le script copie `mage.db` vers `data/mage.db` avec vérification d'intégrité. Il refuse d'écraser une base non vide sans `--force`.

### Sauvegarder dans Docker

```bash
docker compose exec app node scripts/backup-database.js
```

`BACKUP_DIR=/app/data/backups` est défini par Compose : la sauvegarde est écrite dans le volume persistant `./data` (et non dans `/app/backups`, hors volume). Avant une mise à jour, `scripts/compose-update.sh` crée cette sauvegarde automatiquement et refuse de continuer si elle échoue.

### Restaurer dans Docker

1. Arrêtez le conteneur.
2. Remplacez `data/mage.db` par la sauvegarde.
3. Vérifiez les permissions.
4. Redémarrez.

Le script `db:restore` fonctionne aussi sur l'hôte si `DATABASE_PATH` pointe vers `data/mage.db`.

## Données du navigateur

Certaines données ne sont pas dans SQLite :

| Clé | Contenu |
| :--- | :--- |
| `mage_users` | Liste locale des profils |
| `mage_current_user` | Profil actif |
| `mage_theme` | Thème |
| `user_settings_<profil>` | Préférences locales |
| `savings_strategy_<profil>` | Stratégie |
| `mage_monthly_savings_strategies` | Stratégies mensuelles |
| `mage_tricount_expenses` | Dépenses |
| `mage_tricount_incomes` | Revenus |
| `mage_tricount_monthly_configs` | Configs mensuelles |
| `wealth_history_<profil>` | Historique de patrimoine |
| `ai_context_selection_<profil>` | Contexte IA |
| `ai_advisor_conversation_<profil>` | Conversation IA |

Le budget, l'épargne et les réglages sont synchronisés vers SQLite. La conversation IA et l'historique de patrimoine restent locaux.

## Diagnostic

### Taille

```bash
ls -lh mage.db
sqlite3 mage.db "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

### Intégrité

```bash
sqlite3 mage.db "PRAGMA integrity_check;"
```

### Compter les lignes

```bash
sqlite3 mage.db "SELECT COUNT(*) FROM accounts;"
sqlite3 mage.db "SELECT COUNT(*) FROM transactions;"
```

### Verrous

Une erreur `database is locked` indique généralement :

- un second processus qui écrit ;
- une restauration lancée pendant que le serveur tourne ;
- un disque lent ou plein.

Arrêtez les autres processus et réessayez. Ne supprimez pas `-wal` ou `-shm` à chaud.

## Archive de release chiffrée

En complément des sauvegardes SQLite brutes, `scripts/release-archive.js` produit une archive `.magebak` :

- manifeste JSON (version, date, informations base) authentifié avec l'en-tête (AAD) ;
- base SQLite cohérente (backup SQLite) compressée en gzip ;
- archive complète chiffrée en AES-256-GCM, clé dérivée par scrypt (sel aléatoire, N=16384, r=8, p=1) ;
- vérification d'intégrité par tag GCM, taille et empreinte SHA-256 de la base inscrite dans le manifeste.

```bash
MAGE_BACKUP_KEY='phrase-secrete-longue' npm run release:create
MAGE_BACKUP_KEY='phrase-secrete-longue' npm run release:verify -- backups/mage-release-AAAA-MM-JJ.magebak
MAGE_BACKUP_KEY='phrase-secrete-longue' npm run release:restore -- backups/mage-release-AAAA-MM-JJ.magebak
```

Une mauvaise clé, une archive altérée ou un manifeste incohérent est refusé. La clé peut aussi être lue dans `MAGE_BACKUP_KEY_FILE`. Conservez-la hors du serveur.

## Limites

- SQLite convient à un usage personnel, pas à des centaines d'écritures concurrentes.
- Les sauvegardes ne contiennent pas la clé de chiffrement.
- Les copies faites hors application ne bénéficient pas de la purge de profil.
- Les colonnes historiques de montants restent en `REAL` ; seuls les calculs Tricount sont passés en arithmétique entière exacte.
- Un fichier corrompu ne se répare pas toujours automatiquement.

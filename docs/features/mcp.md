# MCP et gestion par agent

Le serveur MCP de MAGE expose l'ensemble des données et actions du profil à un
agent compatible MCP (agent local, client de bureau, application distante).
Chaque outil est filtré par les portées du jeton utilisé. L'agent ne voit que
les données du profil authentifié et ne peut agir que dans la limite des
portées accordées. Le catalogue compte 82 outils.

## Accès

- Point d'accès : `POST /api/mcp` (JSON-RPC 2.0, transport Streamable HTTP).
- Authentification : en-tête `Authorization: Bearer <jeton>`.
- Deux types de jetons :
  - **jeton d'API personnel** (`mage_pat_…`), créé dans
    `Paramètres > Jetons d'API et accès MCP`, avec les portées choisies ;
  - **jeton OAuth2** (`mage_oa_…`), obtenu par un client MCP via le flux
    `authorization_code` + PKCE `S256` (voir [API](../api.md)).
- Un jeton créé sans portée explicite reçoit **uniquement les portées de
  lecture**. Les portées d'écriture et de synchronisation doivent être
  demandées volontairement.
- Méthodes JSON-RPC : `initialize`, `ping`, `tools/list`, `tools/call`.
  `tools/list` ne renvoie que les outils autorisés par les portées du jeton.
- Limites : corps de requête 64 Ko, 120 appels par minute et par jeton,
  300 appels par minute et par IP.
- Les jetons OAuth2 durent 1 heure et ne sont pas rafraîchissables.

## Portées

| Portée | Accès |
| :--- | :--- |
| `read:profile` | Nom du profil |
| `read:accounts` | Comptes, relevés, parts, partages et vue foyer |
| `read:holdings` | Positions d'investissement |
| `read:transactions` | Transactions bancaires |
| `read:budget` | Budget, Tricount, foyer, équilibre et sauvegardes |
| `read:savings` | Stratégie d'épargne, poches et projections |
| `read:properties` | Biens immobiliers et valorisations |
| `read:loans` | Prêts et tableaux d'amortissement |
| `read:market` | Cours de marché et analyse ETF |
| `read:crypto` | Comptes crypto et positions |
| `read:connections` | Connexions bancaires et journaux de synchronisation |
| `read:settings` | Paramètres d'affichage du profil |
| `write:accounts` | Créer, modifier, supprimer un compte ; parts, partages et relevés |
| `write:holdings` | Créer, modifier, supprimer une position |
| `write:transactions` | Ajouter, supprimer une transaction, nettoyer les doublons |
| `write:budget` | Dépenses, revenus, configuration, règlement et sauvegardes |
| `write:savings` | Stratégie d'épargne et poches (globale ou mensuelle) |
| `write:properties` | Créer, modifier, valoriser ou supprimer un bien |
| `write:loans` | Créer, modifier ou supprimer un prêt |
| `write:settings` | Modifier les paramètres d'affichage |
| `sync:trigger` | Déclencher banque, marché et crypto |

## Catalogue des outils

### Profil

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `get_profile` | `read:profile` | Nom du profil authentifié |

### Comptes et synthèse

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `get_net_worth` | `read:accounts` | Valeur nette en EUR : actifs, dettes, par type et par propriétaire |
| `list_accounts` | `read:accounts` | Comptes avec parts de propriété (`includeArchived` en option) |
| `get_account` | `read:accounts` | Détail d'un compte : soldes, positions, parts, relevés |
| `get_account_balance_history` | `read:accounts` | Relevés de solde quotidiens (`from`, `to`) |
| `get_account_ownership` | `read:accounts` | Parts de propriété d'un compte |
| `get_household_overview` | `read:accounts` | Vue foyer : comptes possédés et comptes partagés en lecture, totaux par devise |
| `get_account_shares` | `read:accounts` | Partages en lecture d'un compte possédé et membres actifs disponibles |
| `create_account` | `write:accounts` | Crée un compte manuel (hors immobilier et prêt) et son relevé |
| `update_account` | `write:accounts` | Modifie nom, type, devise, solde, liquidités, couleur, archivage |
| `delete_account` | `write:accounts` | Supprime un compte non géré par un bien ou un prêt |
| `set_account_ownership` | `write:accounts` | Remplace les parts de propriété (profils avec mot de passe) |
| `set_account_shares` | `write:accounts` | Remplace les membres autorisés à lire un compte possédé (liste vide pour tout retirer) |
| `add_balance_snapshot` | `write:accounts` | Enregistre un relevé de solde manuel daté |

Un compte lié à un bien immobilier ou à un prêt ne se modifie pas par
`update_account` : il faut passer par `update_property` ou `update_loan`.

Le partage explicite est un accès en lecture seule, géré uniquement par le
propriétaire du compte. Un compte partagé apparaît dans `list_accounts`,
`get_account` et `get_household_overview` du membre, sans jamais ouvrir les
écritures ni exposer les comptes privés des autres membres. `set_account_shares`
remplace la liste complète des membres ; une liste vide retire tous les
partages. Les parts de propriété (`set_account_ownership`) et le foyer Budget
(`get_budget_household`) sont deux notions distinctes.

### Positions

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `list_holdings` | `read:holdings` | Positions du profil (filtre `accountId` en option) |
| `list_account_holdings` | `read:holdings` | Positions d'un compte |
| `upsert_holding` | `write:holdings` | Crée ou met à jour une position dans un compte d'investissement |
| `delete_holding` | `write:holdings` | Supprime une position et recalcule le compte |

`upsert_holding` accepte un prix manuel. Sans prix, il interroge le cours du
marché à partir du ticker ou de l'ISIN. Un ISIN non résolu renvoie une erreur
explicite : fournissez alors le ticker et le prix.

### Transactions

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `list_transactions` | `read:transactions` | Transactions du profil (`limit` 1000 max, `accountId`, `from`, `to`) |
| `list_account_transactions` | `read:transactions` | Transactions d'un compte |
| `add_transaction` | `write:transactions` | Ajoute une transaction manuelle (montant signé) |
| `delete_transaction` | `write:transactions` | Supprime une transaction d'un compte possédé |
| `cleanup_duplicate_transactions` | `write:transactions` | Nettoie les doublons d'autorisations bancaires |

`add_transaction` est idempotent par `externalId` ou par empreinte
date/montant/libellé : rejouer le même appel ne crée pas de doublon.

### Budget et Tricount

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `get_budget_summary` | `read:budget` | Totaux dépenses, revenus et solde d'un mois |
| `get_budget_month` | `read:budget` | Mois complet : configuration, opérations, équilibre, poches, règlement |
| `list_budget_expenses` | `read:budget` | Dépenses (`month`, `pocketId`, `payerPersonId`, `limit`) |
| `list_budget_incomes` | `read:budget` | Revenus (`month`, `limit`) |
| `get_budget_config` | `read:budget` | Configuration mensuelle du budget |
| `get_budget_household` | `read:budget` | État du foyer Budget & Stratégie (membres, invitations) |
| `list_budget_backups` | `read:budget` | Liste les sauvegardes de l'espace Budget actif (métadonnées et résumé) |
| `create_budget_household` | `write:budget` | Crée le foyer : `couple` (1 invité) ou `family` (2 invités ou plus) |
| `update_budget_household_mode` | `write:budget` | Change le mode du foyer (hôte uniquement) |
| `invite_budget_household_member` | `write:budget` | Invite un profil à rejoindre le foyer (hôte uniquement) |
| `respond_budget_household_invitation` | `write:budget` | Accepte ou refuse une invitation reçue |
| `cancel_budget_household_invitation` | `write:budget` | Annule une invitation en attente (hôte) |
| `remove_budget_household_member` | `write:budget` | Retire un profil du foyer (hôte) |
| `leave_budget_household` | `write:budget` | Quitte le foyer du profil |
| `add_budget_expense` | `write:budget` | Ajoute une dépense ou un placement, idempotent par référence bancaire |
| `update_budget_expense` | `write:budget` | Modifie une dépense ou un placement |
| `delete_budget_expense` | `write:budget` | Supprime une dépense ou un placement |
| `add_budget_income` | `write:budget` | Ajoute un revenu, idempotent par référence bancaire |
| `update_budget_income` | `write:budget` | Modifie un revenu |
| `delete_budget_income` | `write:budget` | Supprime un revenu |
| `set_budget_config` | `write:budget` | Met à jour la configuration du mois |
| `settle_budget_month` | `write:budget` | Enregistre les dépenses de règlement (une par virement) qui remettent l'équilibre à zéro |
| `create_budget_backup` | `write:budget` | Crée une sauvegarde de l'espace Budget actif (budget et stratégies d'épargne) |
| `restore_budget_backup` | `write:budget` | Restaure une sauvegarde après avoir créé automatiquement une sauvegarde `pre_restore` |
| `delete_budget_backup` | `write:budget` | Supprime définitivement une sauvegarde de l'espace Budget actif |

Les sauvegardes couvrent l'espace Budget actif du profil : espace personnel ou
foyer explicite. Elles capturent les dépenses, revenus, configurations
mensuelles et stratégies d'épargne globales et mensuelles. `list_budget_backups`
ne renvoie que les métadonnées et un résumé, sans le contenu complet. Une
restauration remplace l'espace courant et crée d'abord une sauvegarde de
sécurité `pre_restore`. Les sauvegardes sont isolées entre espaces Budget.

Points importants :

- **Foyer explicite** : le mode couple ou famille n'est actif que si le profil
  appartient à un foyer Budget & Stratégie créé en base (`create_budget_household`
  puis acceptation de l'invitation par chaque invité). Hors foyer explicite, le
  profil reste en solo : aucune stratégie d'épargne ne peut créer un foyer
  fictif. La création du foyer copie les données budget et épargne du profil
  dans l'espace partagé (`hh_<id>`).
- `get_budget_month` expose, en plus de l'équilibre : `realSavingsAmount`
  (revenus - dépenses de vie), `realSavingsRate`, `unplacedSavings` (épargne
  non encore placée), `totalPlacements`, `pocketComparisons` (alias `pockets`),
  `expenseComparisons`, `placementComparisons` et les totaux détaillés
  (`expensesTotal`, `placementsTotal`, `settlementsTotal`, `balance`).
- **Règlements neutres** : les opérations `source: "settlement"` sont exclues
  des dépenses de vie et du solde du budget, dans `get_budget_month` comme
  dans `get_budget_summary` (qui renvoie un bloc `settlements` distinct).
- `amount` est toujours **positif** ; `payerPersonId` porte le payeur
  (`person1` par défaut).
- `splitMethod` : `50_50`, `proportional`, `custom`, `fixed` ou
  `100_<personne>` pour attribuer 100 % au bénéficiaire indiqué.
- `pocketId` référence une poche de la stratégie d'épargne du mois (ou de la
  stratégie globale). `pocketId` absent ou `unallocated` classe la dépense
  dans « Autre / Non classé ». Si la poche existe, son nom est repris
  automatiquement.
- `nature` : `expense` (dépense de vie) ou `placement` (versement vers une
  poche de placement).
- **Idempotence bancaire** : si `bankRowId` ou `bankReference` correspond à
  une opération déjà présente dans le mois, `add_budget_expense` (et
  `add_budget_income`) renvoie `{ created: false, expense }` (ou `income`) sans
  créer de doublon. C'est le mécanisme à utiliser pour « mettre les dépenses
  du foyer sur le Tricount après actualisation ».
- **Anti-résurrection** : une dépense ou un revenu importé puis supprimé
  volontairement laisse une référence bloquée. Un nouvel appel avec le même
  `bankRowId` ou `bankReference` renvoie `{ created: false, skipped: true,
  expense: null, reason }` (ou `income: null`) et ne recrée rien.
- `settle_budget_month` refuse de ranger le règlement dans une poche de
  placement et renvoie `settled: false` si aucun virement n'est nécessaire.
  Il crée une dépense `source: "settlement"`, `splitMethod: "100_<créancier>"`
  par virement proposé (un seul en couple, plusieurs en famille) et renvoie
  `expenses`, `settlements` et `expense` (premier règlement). Une fois
  l'équilibre à zéro, l'appeler de nouveau renvoie `settled: false` et ne crée
  aucun doublon.

### Épargne et stratégie

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `get_savings_summary` | `read:savings` | Stratégie enregistrée et nombre de mois suivis |
| `get_savings_strategy` | `read:savings` | Stratégie globale (foyer, revenus, poches, horizon) |
| `get_savings_month` | `read:savings` | Stratégie applicable à un mois (personnalisée ou globale) |
| `list_savings_months` | `read:savings` | Stratégies mensuelles personnalisées |
| `create_savings_pocket` | `write:savings` | Crée une poche, dans la stratégie globale ou dans un mois |
| `update_savings_pocket` | `write:savings` | Modifie une poche |
| `delete_savings_pocket` | `write:savings` | Supprime une poche (les dépenses du budget restent) |
| `set_savings_strategy` | `write:savings` | Remplace la stratégie globale complète |
| `set_savings_month_strategy` | `write:savings` | Enregistre une stratégie propre à un mois |
| `delete_savings_month_strategy` | `write:savings` | Retire la stratégie d'un mois (retour à la globale) |
| `simulate_savings_projection` | `read:savings` | Projection à intérêts composés mensuels et durée jusqu'aux objectifs |

Une poche comporte : `name`, `category` (`fixed_expense`, `savings_goal`,
`investment`, `emergency`, `leisure`), `allocationType` (`fixed` ou
`percent`), `allocationValue`, `currentAmount`, `targetAmount`,
`expectedReturnRate`, `pocketType` (`expense` ou `placement`), `color`,
`notes`, `ownership`, `splitMethod` et éventuellement `subItems` (sous-postes,
avec `personId` pour les dossiers). Sans `pocketType`, une poche
`fixed_expense` est une poche de dépenses, les autres sont des poches de
placement.

Règles de lecture :

- **Cascade mensuelle** : un mois sans stratégie explicite hérite de la
  stratégie du mois personnalisé le plus récent qui le précède, sinon de la
  stratégie globale. `get_savings_month` indique `isCustom` et
  `inheritedFrom` (mois source ou `null`).
- **Projection** : seules les poches de capital sont projetées (catégorie
  `investment`, `pocketType: "placement"`, ou poches `savings_goal`,
  `emergency`, `leisure` avec capital, objectif ou rendement). Les poches de
  dépenses de vie (`fixed_expense` sans `pocketType: "placement"`) sont
  exclues des totaux de projection.
- **Dossiers** : quand `ownership` vaut `dossier`, les montants par membre sont
  lus dans `memberAmounts` (ou `memberCurrent`, `memberTarget`), à défaut
  dérivés des `subItems` par `personId`, puis de `person1Amount` /
  `person2Amount`.

La stratégie appartient à l'espace budgétaire du profil : un foyer explicite
(`hh_<id>`) est partagé entre ses membres, sinon l'espace est propre au
profil.

### Immobilier

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `list_properties` | `read:properties` | Biens du profil |
| `get_property` | `read:properties` | Détail d'un bien et historique des valorisations |
| `create_property` | `write:properties` | Crée le bien et son compte `REAL_ESTATE` |
| `update_property` | `write:properties` | Modifie le bien ; une nouvelle valeur met à jour le compte |
| `delete_property` | `write:properties` | Supprime le bien et son compte |
| `set_property_value` | `write:properties` | Valorisation manuelle datée (bien, historique et compte) |
| `estimate_property_value` | `write:properties` | Estimation automatique (IGN, DVF/Cerema) selon réseau et commune |

### Prêts

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `list_loans` | `read:loans` | Prêts du profil |
| `get_loan_schedule` | `read:loans` | Tableau d'amortissement et capital restant dû (`asOf` en option) |
| `create_loan` | `write:loans` | Crée le prêt, son échéancier et son compte `LOAN` |
| `update_loan` | `write:loans` | Modifie le prêt et resynchronise le compte de dette |
| `delete_loan` | `write:loans` | Supprime le prêt et son compte |

### Marché et crypto

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `get_market_quote` | `read:market` | Cours d'un actif (ticker Yahoo), variation, bornes 52 semaines |
| `get_market_indices` | `read:market` | Grands indices, pétrole, or et bitcoin (ou `tickers` fournis) |
| `search_market` | `read:market` | Recherche d'actifs par nom ou ticker |
| `get_etf_breakdown` | `read:market` | Composition réelle des ETF détenus (pays, secteurs, sociétés) |
| `list_crypto_accounts` | `read:crypto` | Comptes crypto, positions et parts de propriété |

### Connexions et synchronisation

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `get_sync_status` | `read:connections` | Connexions, sidecars, état Enable Banking, 20 derniers journaux |
| `trigger_bank_sync` | `sync:trigger` | Synchronise Enable Banking (une connexion ou toutes) |
| `trigger_market_refresh` | `sync:trigger` | Rafraîchit les cours des positions hors crypto |
| `trigger_crypto_sync` | `sync:trigger` | Synchronise les comptes crypto (un compte ou tous) |

- Chaque déclencheur est limité à **un appel par 30 secondes et par type et
  par profil**. Un appel trop rapproché renvoie une erreur `-32002` avec le
  délai restant.
- Les sidecars BoursoBank, BNP et Fortuneo demandent un mot de passe et
  parfois un code MFA à chaque exécution : ils ne sont pas déclenchables par
  MCP. `trigger_bank_sync` renvoie leurs statuts et `syncAll` signale
  `CREDENTIALS_REQUIRED` pour ces connexions. La saisie du code secret reste
  dans l'interface MAGE.
- `trigger_crypto_sync` sans compte crypto ne fait aucun appel réseau et
  renvoie `{ total: 0, synced: 0, results: [] }`.
- `get_sync_status` expose `recentRuns` en camelCase (`connectionId`,
  `provider`, `status`, `startedAt`, `finishedAt`, `accountsSynced`,
  `transactionsImported`, `error`).

### Paramètres

| Outil | Portée | Rôle |
| :--- | :--- | :--- |
| `get_user_settings` | `read:settings` | Paramètres d'affichage assainis (thème, devise, langue, sections) |
| `update_user_settings` | `write:settings` | Fusionne thème, devise, langue, couleur et sections du tableau de bord |

Les clés API et secrets sont refusés par `update_user_settings` et ne
figurent jamais dans `get_user_settings`.

## Sécurité

- **Périmètre du profil** : toutes les lectures et écritures sont limitées
  aux données visibles par le profil du jeton. Les écritures sur un compte,
  un bien ou un prêt exigent d'en être le propriétaire direct.
- **Aucun secret** : mots de passe, identifiants bancaires, 2FA, sessions,
  clés API, jetons et configuration d'administration ne sont ni lisibles ni
  modifiables par MCP. Les sorties sont assainies récursivement (clés
  sensibles retirées, IBAN non exposé, statuts de sidecars réduits à des
  booléens).
- **Effets contrôlés** : une portée `write:*` n'autorise que les outils de son
  domaine ; `sync:trigger` est une portée distincte car elle provoque des
  appels sortants vers les fournisseurs. Un outil hors portée renvoie
  l'erreur JSON-RPC `-32001`.
- **Traçabilité** : la création et la révocation des jetons, les autorisations OAuth2 et les émissions de jetons sont journalisées dans l'audit. Les créations, restaurations et suppressions de sauvegardes Budget & Stratégie ainsi que les modifications de partage de comptes effectuées par MCP sont aussi journalisées, comme leurs équivalents HTTP.
- **Révocation** : supprimer le jeton dans les paramètres coupe l'accès
  immédiatement, pour les jetons d'API comme pour OAuth2 (`/api/oauth2/revoke`).
- **Hors périmètre volontaire** : la configuration et la déconnexion des
  connexions bancaires, les codes secrets et MFA des sidecars, les clés des
  exchanges et wallets crypto, l'import CSV, les secrets d'intégration et
  l'administration des comptes restent dans l'interface MAGE. Les comptes
  crypto manuels et les portefeuilles sans secret se gèrent avec
  `create_account` (type `CRYPTO`) et `upsert_holding`.

### Codes d'erreur JSON-RPC

| Code | Signification |
| :--- | :--- |
| `-32001` | Portée insuffisante pour l'outil demandé |
| `-32002` | Opération refusée ou impossible (introuvable, non propriétaire, compte géré, cooldown, fournisseur externe) |
| `-32602` | Paramètres invalides ou outils inconnu |
| `-32603` | Erreur interne de l'outil |

## Workflow d'agent : actualiser puis classer les dépenses dans Tricount

Exemple de séquence pour un agent disposant des portées `sync:trigger`,
`read:accounts`, `read:transactions`, `read:budget`, `read:savings` et
`write:budget` :

1. `trigger_bank_sync` pour actualiser les comptes Enable Banking (les sidecars
   restent à valider dans l'interface).
2. `list_accounts` pour choisir le compte courant, puis
   `get_savings_strategy` (ou `get_budget_month`) pour connaître les poches et
   les membres du foyer.
3. `list_transactions` avec `accountId`, `from` = date du dernier import et
   `limit` élevé. Écarter les virements internes (`isTransfer`), les lignes
   `pending` et les crédits.
4. Pour chaque dépense (montant converti en positif) :
   `add_budget_expense` avec `label`, `amount`, `date`, `payerPersonId`,
   `pocketId`, `splitMethod`, `source: "bank_import"`, et
   `bankRowId: transaction.id` (ou `bankReference`). L'appel est idempotent :
   le relancer ne crée pas de doublon. Si l'utilisateur a supprimé la dépense
   dans l'interface, la référence est bloquée (`skipped: true`) et l'agent ne
   la recrée pas.
5. `get_budget_month` pour vérifier les totaux, les poches et l'équilibre du
   foyer.
6. Si un règlement est proposé, `settle_budget_month` enregistre les dépenses
   de règlement (une par virement en foyer famille) et remet l'équilibre à
   zéro sans modifier les dépenses de vie ni le solde du budget.

L'agent peut ensuite créer ou ajuster une poche avec
`create_savings_pocket` / `update_savings_pocket`, puis évaluer un objectif
avec `simulate_savings_projection`.

## Configuration d'un client MCP

Client avec jeton d'API Bearer :

```json
{
  "mcpServers": {
    "mage": {
      "type": "http",
      "url": "https://votre-instance-mage/api/mcp",
      "headers": {
        "Authorization": "Bearer mage_pat_votre_jeton"
      }
    }
  }
}
```

Client compatible OAuth2 distant : indiquez uniquement l'URL
`https://votre-instance-mage/api/mcp`. Le client découvre
`/.well-known/oauth-protected-resource` et
`/.well-known/oauth-authorization-server`, s'enregistre, puis ouvre la page de
consentement MAGE où vous validez les portées demandées.

Vérification manuelle avec `curl` :

```bash
curl -s https://votre-instance-mage/api/mcp \
  -H "Authorization: Bearer mage_pat_votre_jeton" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Bonnes pratiques

- Accordez un jeton par usage et le minimum de portées nécessaires.
- Préférez un jeton de lecture seule pour les questions et analyses.
- Ajoutez `write:budget` et `sync:trigger` uniquement pour un agent de gestion.
- Limitez la durée de vie des jetons d'API lors de leur création.
- Révoyez un jeton dès qu'un client ne l'utilise plus.

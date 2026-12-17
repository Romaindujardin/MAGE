# Développement

## Installation

```bash
npm install
npm run server   # API sur 127.0.0.1:3001
npm run dev      # Vite sur https://localhost:5173
```

Ou les deux :

```bash
npm start
```

Le projet est en ESM (`"type": "module"`). Utilisez `import`, pas `require`, dans le code serveur.

## Scripts

| Script | Action |
| :--- | :--- |
| `npm run dev` | Interface Vite |
| `npm run server` | Serveur Node en mode watch |
| `npm start` | Serveur et interface |
| `npm run build` | Build de production |
| `npm run preview` | Prévisualisation du build |
| `npm run type-check` | TypeScript sans émission |
| `npm run lint` | ESLint |
| `npm test` | Tests Vitest |
| `npm run test:watch` | Tests en surveillance |
| `npm run test:coverage` | Couverture |
| `npm run db:init` | Initialisation SQLite |
| `npm run db:migrate` | Applique les migrations versionnées |
| `npm run db:backup` | Sauvegarde SQLite |
| `npm run db:prune-backups` | Purge |
| `npm run db:restore` | Restauration SQLite |
| `npm run db:prepare-docker` | Copie vers `data/` |
| `npm run release:create` | Archive de release `.magebak` chiffrée |
| `npm run release:verify -- <fichier>` | Vérification d'une archive |
| `npm run release:restore -- <fichier>` | Restauration vérifiée d'une archive |

## Organisation

### Interface

```text
src/
├── components/
│   ├── patrimoine/       Comptes, connexions, crypto, immobilier, prêts, CSV
│   ├── AuthModal.tsx
│   ├── Sidebar.tsx
│   ├── SavingsProjectionPanel.tsx
│   └── ...
├── contexts/             Profil, devise, thème
├── hooks/                Hooks partagés
├── pages/                Dashboard, Patrimoine, Market, Budget, Strategy, Savings, AI, Settings
├── services/             mageApi, accès réseau
├── types/                Types TypeScript
└── utils/                Calculs, stockage, IA, marché
```

### Serveur

```text
server/
├── connectors/           Enable Banking, types de fournisseurs
├── db/                   Schéma SQLite, migrateur et migrations versionnées
├── lib/                  Session, TOTP, décimal, secrets, validateurs, rate limit, CSP
├── providers/            Fournisseurs de cours
├── routes/               Routeur /api/mage + routeur MCP/OAuth2/OIDC
├── services/             Métier : repository, sessions, 2FA, audit, OAuth2, MCP, IA…
└── ...
server.js                 Application Express et routes historiques
scripts/                  Migrations, sauvegardes, archives de release, Docker
```

### Tests

```text
tests/
├── global-setup.ts       Serveur isolé + base temporaire
├── setup.ts              Nettoyage entre tests
├── *-unit.test.ts        Fonctions pures
├── *-api.test.ts         Routes HTTP
├── *-sidecar.test.ts     Sidecars et parsing
└── *-regressions.test.ts Régressions
```

## Tests

### Fonctionnement

Vitest démarre un serveur Express isolé :

- port libre ;
- base dans `.test-tmp/` ;
- `NODE_ENV=test` ;
- `AUTH_SETUP_TOKEN` de test ;
- `ADMIN_USERS=Romain`.

Les tests s'exécutent en séquence (`threads: false`) car ils partagent le serveur et la base. Les fichiers de test ne doivent pas supposer un ordre précis entre eux.

### Lancer un fichier

```bash
npx vitest run tests/tricount-settlement.test.ts
```

### Écrire un test

- Utilisez les helpers de `tests/helpers` lorsqu'ils existent.
- Créez un profil unique par test si nécessaire.
- Nettoyez vos données ou utilisez un identifiant unique.
- Ne dépendez pas de l'ordre des tests.
- Ne touchez jamais `mage.db`.
- Préférez les assertions sur les valeurs métier aux snapshots fragiles.

### Couverture

La couverture inclut `src/utils/**/*.ts` et `src/utils/database/database.js`. Le serveur tourne dans un processus séparé : il est couvert par les tests d'intégration mais pas mesuré par le rapport V8.

## Conventions

### Langue

- Code, commentaires et documentation en français.
- Identifiants techniques en anglais.
- Messages d'erreur utilisateur en français.
- Codes d'erreur stables en anglais majuscule.

### TypeScript

- Pas de `any` non justifié.
- Les types partagés vivent dans `src/types/`.
- Les types d'API vivent dans `src/types/mage.ts`.
- Les props des composants sont typées.
- Les retours d'API sont validés avant usage.

### React

- Composants fonctionnels.
- Hooks en haut du composant.
- Calculs dérivés dans `useMemo` lorsque coûteux.
- Pas de stockage de secrets dans `localStorage`.
- Les appels réseau passent par `src/services/mageApi.ts`.

### Serveur

- Validez chaque entrée avec `server/lib/validate.js`.
- Utilisez `HttpError` et `asyncHandler`.
- Ne renvoyez jamais un secret.
- Vérifiez le profil de la session.
- Pour les nouveaux calculs monétaires, utilisez l'arithmétique décimale exacte (`server/lib/decimal.js` ou `src/utils/decimal.ts`, centimes entiers/BigInt) plutôt que des flottants ; `round2` reste accepté aux frontières d'affichage.
- Journalisez sans données sensibles.
- Une route d'écriture doit être idempotente ou contrôler les doublons.

### SQLite

- Utilisez des requêtes préparées.
- Ajoutez un index pour les colonnes filtrées.
- Toute évolution de schéma passe par un fichier `server/db/migrations/NNN_nom.cjs` exportant `{ version, name, up(db) }` ; ne modifiez jamais une migration déjà appliquée (checksum contrôlé).
- Les migrations doivent être additives et idempotentes.
- Ne supprimez pas une colonne existante.
- Vérifiez les contraintes d'unicité avant d'insérer.
- Testez avec `tests/migrations.test.ts` et `npm run db:migrate`.

### Erreurs

Un code d'erreur doit être :

- stable ;
- en majuscules ;
- documenté ;
- différent d'un message utilisateur.

## Ajouter une fonctionnalité

### Nouvelle route

1. Ajoutez la route dans `server/routes/mage.js`.
2. Validez les entrées.
3. Vérifiez la session.
4. Ajoutez le service métier dans `server/services/`.
5. Documentez la route dans [API](api.md).
6. Ajoutez un test d'intégration.
7. Vérifiez le typecheck.

### Nouvelle page

1. Créez `src/pages/MaPage.tsx`.
2. Ajoutez la route dans `src/App.tsx`.
3. Ajoutez l'entrée de navigation dans `src/components/Sidebar.tsx`.
4. Utilisez les composants de `src/components/patrimoine/shared.tsx`.
5. Gérez les états chargement, erreur et vide.
6. Vérifiez le rendu mobile.

### Nouveau fournisseur de marché

1. Ajoutez le fournisseur dans `server/providers/` ou `marketData.js`.
2. Normalisez le ticker et la devise.
3. Mettez en cache avec une durée explicite.
4. Gérez les erreurs réseau et les quotas.
5. Ajoutez un test avec une réponse simulée.
6. Documentez la source.

### Nouveau type de compte

1. Ajoutez le code dans `server/connectors/types.js`.
2. Ajoutez le type dans `src/types/mage.ts`.
3. Mettez à jour les libellés dans `shared.tsx`.
4. Vérifiez la valorisation dans `getOverview`.
5. Vérifiez les formulaires, filtres et exports.
6. Ajoutez un test de synthèse.

### Nouveau sidecar

1. Créez un service dans `server/services/`.
2. Isolez les secrets.
3. Utilisez un job asynchrone et un TTL.
4. Ajoutez la priorité sidecar.
5. Ajoutez les routes de statut, connexion, suivi, annulation et oubli.
6. Ajoutez les tests de parsing et de job.
7. Documentez le parcours.

## Sécurité en développement

- N'exposez pas le serveur sur `0.0.0.0`.
- N'utilisez pas de données bancaires réelles dans les tests.
- Ne commitez pas `.env`.
- Ne loguez pas les mots de passe.
- Vérifiez les permissions de `data/`.
- Utilisez un profil de test pour les essais.

## Qualité

Avant une livraison :

```bash
npm run type-check
npm run lint
npm test
npm run build
```

Le projet peut contenir des avertissements ESLint existants. Une nouvelle erreur doit être corrigée. Un nouvel avertissement doit être justifié.

### État de référence

Au moment de la rédaction :

- 376 tests répartis dans 35 fichiers ;
- typecheck sans erreur ;
- build de production sans erreur ;
- ESLint sans erreur, avec des avertissements existants.

Ces chiffres évoluent avec le code.

## Débogage

### Serveur

```bash
NODE_ENV=development node server.js
```

Ajoutez des logs temporaires, puis retirez-les. Ne laissez pas de `console.log` de données sensibles.

### Interface

- Utilisez les outils du navigateur.
- Vérifiez l'onglet réseau pour les erreurs API.
- Vérifiez `localStorage` pour les données locales.
- Vérifiez la console pour les erreurs React.

### Base

```bash
sqlite3 .test-tmp/mage-test.db ".tables"
sqlite3 mage.db "PRAGMA integrity_check;"
```

## Style de commit

Le dépôt n'impose pas de format automatique. Un message clair décrit le pourquoi, pas seulement le fichier modifié. Ne poussez pas sans demande explicite.

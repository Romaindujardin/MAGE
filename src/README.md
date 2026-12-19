# Interface

L'interface est une application React 18 en TypeScript, construite par Vite et stylée avec Tailwind.

Point d'entrée : `main.tsx`.

## Démarrage

```bash
npm run dev
```

Vite sert l'interface sur `https://localhost:5173` et redirige `/api` vers `http://127.0.0.1:3001`.

## Routage

| Route | Page |
| :--- | :--- |
| `/` | `pages/Dashboard.tsx` |
| `/patrimoine` | `pages/Patrimoine.tsx` |
| `/market` | `pages/Market.tsx` |
| `/budget` | `pages/BudgetTricount.tsx` |
| `/strategy` | `pages/Strategy.tsx` puis `pages/SavingsStrategy.tsx` |
| `/savings` | `pages/Savings.tsx` |
| `/ai-analysis` | `pages/AIAnalysis.tsx` |
| `/settings/:username` | `pages/Settings.tsx` |

Redirections :

- `/investments` vers `/patrimoine` ;
- `/banking` vers `/patrimoine?tab=connections` ;
- `/marche` vers `/market`.

## Contextes

| Contexte | Rôle |
| :--- | :--- |
| `UserContext` | Profil courant, liste, verrouillage, session |
| `CurrencyContext` | Devise d'affichage, taux, formatage |
| `Theme` | Couleur d'accent et thème |

`UserContext` vérifie la session serveur. Un drapeau local ne suffit pas à déverrouiller l'interface.

## Pages

### Dashboard

- synthèse du patrimoine ;
- historique et performance ;
- allocation ;
- positions ;
- flux et dépenses ;
- horloge de marché.

### Patrimoine

Cinq onglets :

- Comptes ;
- Crypto ;
- Connexions ;
- Immobilier ;
- Prêts.

### Market

Trois onglets :

- look-through ETF ;
- indices ;
- recherche et fiche.

### Budget

- dépenses et revenus ;
- poches ;
- répartition ;
- règlement ;
- comparaison avec la stratégie.

### Strategy

Enveloppe de `SavingsStrategy` avec le mois dans l'URL.

### Savings

- suivi des versements réels ;
- graphiques ;
- projection ;
- objectifs.

### AIAnalysis

- sélection du contexte ;
- aperçu ;
- conversation ;
- outils ;
- historique local.

### Settings

- couleur ;
- devise ;
- clés API ;
- mot de passe ;
- verrouillage.

## Composants

```text
components/
├── patrimoine/
│   ├── AccountsTab.tsx
│   ├── CryptoTab.tsx
│   ├── ConnectionsTab.tsx
│   ├── RealEstateTab.tsx
│   ├── LoansTab.tsx
│   ├── CsvImportModal.tsx
│   └── shared.tsx
├── Modal.tsx            Modale commune (titre sans logo, forme adaptée, Échap, focus piégé)
├── AuthModal.tsx
├── Sidebar.tsx
├── TopHeader.tsx
├── MarketClock.tsx
├── CashflowSpaghetti.tsx
├── SavingsProjectionPanel.tsx
├── RichText.tsx
├── ErrorBoundary.tsx
└── WalletCard.tsx, WalletForm.tsx, NFTCard.tsx (historique)
```

`shared.tsx` fournit :

- `Button`, `Card`, `Input`, `Select`, `Field`, `Modal` ;
- `Badge`, `EmptyState`, `Spinner`, `ErrorBanner`, `SuccessBanner` ;
- `formatEur`, `formatPercent`, `formatDate` ;
- `accountTypeLabel`, `connectionStatusLabel` ;
- `FxWarning`.

## Services

`services/mageApi.ts` centralise les appels à `/api/mage`. Les erreurs sont converties en `Error` avec un statut et un code.

Les pages ne doivent pas appeler `fetch` directement, sauf pour les flux historiques clairement identifiés.

## Utilitaires

| Fichier | Rôle |
| :--- | :--- |
| `wealthHistory.ts` | Relevés de patrimoine, périodes et performance |
| `tricountStorage.ts` | Budget, poches, répartition, stockage |
| `savingsStorage.ts` | Stratégies, poches, projection |
| `aiContext.ts` | Construction du contexte IA |
| `aiTools.ts` | Déclaration et exécution des outils |
| `geminiAI.ts` | Client Gemini et repli de modèle |
| `storage.ts` | Profils, wallets historiques et suppression locale |
| `csvAnalytics.ts` | Flux de trésorerie |
| `userSettings.ts` | Préférences |
| `theme.ts`, `themeToggle.ts` | Couleurs et thème |
| `apiBase.ts` | Base API et callback |
| `passwordStrength.ts` | Score de mot de passe |

## État et stockage

| Donnée | Stockage |
| :--- | :--- |
| Profil courant | `localStorage` |
| Liste des profils | `localStorage` |
| Thème | `localStorage` |
| Préférences | `localStorage` et SQLite |
| Budget | `localStorage` et SQLite |
| Épargne | `localStorage` et SQLite |
| Historique de patrimoine | `localStorage` |
| Contexte IA | `localStorage` |
| Conversation IA | `localStorage` |

Les secrets ne sont jamais stockés dans le navigateur.

## Conventions

- TypeScript strict.
- Composants fonctionnels.
- Props typées.
- Pas de logique métier lourde dans le JSX.
- Utilisez `useMemo` pour les agrégations.
- Gérez les états chargement, erreur et vide.
- Utilisez `formatMoney` ou `formatEur` pour les montants.
- Utilisez les couleurs sémantiques pour les gains et pertes.
- Vérifiez le rendu mobile.

## Tests

Les tests frontend (composants, pages, contextes, services et utilitaires) sont dans `tests/frontend/` et tournent dans jsdom avec Vitest et Testing Library. Les parcours complets sont dans `tests/e2e/` avec Playwright et Chromium. Les tests serveur, CLI, contrat et sidecars restent sous `tests/`.

```bash
npm test                       # tests serveur, CLI, contrat, sidecars et frontend
npm run test:unit              # serveur, CLI, contrat et sidecars
npm run test:frontend          # React/Testing Library dans jsdom
npm run test:e2e               # Playwright (installer Chromium une fois)
npm run test:coverage:frontend # couverture frontend avec seuils
npm run type-check
npm run type-check:tests
npm run build
```

## Ajouter une page

1. Créez le composant dans `pages/`.
2. Ajoutez la route dans `App.tsx`.
3. Ajoutez le lien dans `Sidebar.tsx`.
4. Utilisez les composants partagés.
5. Gérez les erreurs API.
6. Vérifiez le typecheck et le build.
7. Documentez la page dans `docs/features/`.

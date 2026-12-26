# Fonctionnalités

Chaque document décrit une page ou un domaine : objectif, données affichées, actions possibles, calculs, sources et limites.

| Document | Page ou domaine | Questions couvertes |
| :--- | :--- | :--- |
| [Synthèse](dashboard.md) | `/` | Comment est calculé le patrimoine net ? D'où vient la performance ? Que montre chaque graphique ? |
| [Patrimoine](patrimoine.md) | `/patrimoine` | Comment créer un compte, une position, un bien ou un prêt ? Comment fonctionne l'import CSV ? |
| [Banques](banques.md) | Onglet Connexions | Comment connecter BoursoBank, BNP, Fortuneo ou une banque PSD2 ? |
| [Budget](budget-tricount.md) | `/budget` | Comment répartir les dépenses et calculer le règlement entre deux personnes ? |
| [Épargne et stratégie](epargne-strategie.md) | `/strategy`, `/savings` | Comment planifier les poches, projeter les intérêts et suivre les versements réels ? |
| [Marché et crypto](marche-crypto.md) | `/market`, onglet Crypto | D'où viennent les cours ? Comment fonctionne l'analyse ETF et le suivi crypto ? |
| [Assistant IA](assistant-ia.md) | `/ai-analysis` | Quelles données sont envoyées ? Quels outils l'IA peut-elle utiliser ? |
| [Paramètres](parametres.md) | `/settings/:username` | Comment gérer le profil, les clés API et le mot de passe ? |
| [MCP et gestion par agent](mcp.md) | `/api/mcp` | Quels outils un agent peut-il appeler ? Quelles portées accorder ? Comment actualiser les comptes et classer les dépenses dans Tricount ? |

## Parcours d'utilisation conseillé

1. **Créer le profil** et choisir la devise.
2. **Ajouter les comptes** manuellement ou par synchronisation.
3. **Renseigner les positions** des comptes d'investissement.
4. **Ajouter l'immobilier et les prêts** pour obtenir un patrimoine net complet.
5. **Configurer le budget** du mois en cours.
6. **Définir la stratégie d'épargne** et suivre les versements.
7. **Sélectionner le contexte IA** avant de poser une question.

## Notions communes

### Profil et foyer

Un profil représente une personne. Deux profils peuvent partager des comptes, un budget et une stratégie. Le profil connecté voit ses comptes et les comptes partagés auxquels il possède une part.

### Compte

Un compte est une enveloppe : compte courant, livret, PEA, compte-titres, épargne salariale, crypto, bien immobilier ou prêt. Un compte peut être manuel, importé par CSV, synchronisé par Enable Banking ou synchronisé par un sidecar.

### Position

Une position est un instrument détenu dans un compte d'investissement : action, ETF, fonds, obligation. Elle porte une quantité, un prix de revient, un prix actuel et une devise.

### Poche

Une poche est une enveloppe de budget ou d'épargne : charges fixes, objectif, investissement, urgence, loisirs. Elle peut avoir des sous-postes.

### Devise

Les montants sont convertis en euros pour les agrégats. La devise d'affichage peut être changée, mais la conversion de référence reste l'euro. Si un taux manque, l'application affiche un avertissement.

### Données historiques

Les comptes synchronisés produisent des relevés de solde quotidiens. La courbe de patrimoine s'appuie sur ces relevés et sur l'historique local du navigateur. Une nouvelle installation n'a donc pas d'historique antérieur au premier relevé.

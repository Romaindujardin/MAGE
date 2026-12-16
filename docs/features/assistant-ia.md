# Assistant IA

Route : `/ai-analysis`

Le conseiller IA répond à des questions patrimoniales à partir des données que vous choisissez de lui transmettre. Il utilise Google Gemini et peut appeler des outils pour consulter les marchés ou simuler un calcul.

L'assistant ne remplace pas un conseiller financier réglementé et ne connaît pas votre situation fiscale complète.

## Modèle

| Élément | Valeur |
| :--- | :--- |
| Modèle principal | `gemini-2.5-flash` |
| Premier repli | `gemini-2.5-flash-lite` |
| Second repli | `gemini-2.0-flash` |
| Nouvelle tentative | Une fois par modèle après 900 ms |
| Statuts retentés | 429, 500, 502, 503, 504 |

Le modèle de repli est utilisé si le modèle principal est surchargé ou limité. Le nom du modèle qui a répondu est affiché dans la conversation.

La clé Gemini est lue dans le coffre du profil. Elle ne quitte jamais le serveur et n'est pas incluse dans la requête du navigateur.

## Contexte

### Huit volets

| Volet | Contenu transmis |
| :--- | :--- |
| Comptes et lignes | Comptes, soldes, positions, plus-values |
| Immobilier et emprunts | Biens, estimations, prêts, capital restant |
| Portefeuille crypto | Comptes crypto, actifs, valeurs |
| Budget réel | Dépenses, revenus, catégories, équilibre du foyer |
| Épargne et versements | Versements réels, poches, objectifs |
| Stratégie d'épargne | Revenus prévus, charges, poches, horizon |
| ETF et marché | Composition des ETF, exposition, indices |
| Historique et performance | Patrimoine net, records, point bas, plus-values |

Les huit volets sont activés par défaut. Vous pouvez en désactiver avant d'envoyer une question.

### Aperçu

Le bouton d'aperçu affiche le texte exact qui sera transmis. Utilisez-le avant de poser une question sur des données sensibles.

### Taille

Le contexte et la question sont envoyés au serveur, qui limite la charge à 2 Mo. Un contexte trop volumineux reçoit `413`.

### Sélection et conversation

La sélection est enregistrée dans le navigateur sous `ai_context_selection_<profil>`. La conversation est enregistrée sous `ai_advisor_conversation_<profil>`.

Une nouvelle conversation efface l'historique local. Le serveur ne conserve pas les messages.

## Déroulement d'une question

1. Le client construit le contexte à partir des volets actifs.
2. Il envoie la question et l'historique à `POST /api/mage/ai/gemini`.
3. Le serveur vérifie la session, la taille et le nom du modèle.
4. Le serveur déchiffre la clé Gemini et appelle l'API Google.
5. Gemini peut demander un outil.
6. Le client exécute l'outil et renvoie le résultat au serveur.
7. Gemini produit la réponse finale.
8. La réponse et l'historique sont enregistrés dans le navigateur.

Le serveur agit comme proxy : il ne stocke ni la question, ni la réponse, ni les résultats d'outils.

## Outils

| Outil | Rôle |
| :--- | :--- |
| `search_market_asset` | Rechercher un action, ETF, indice ou crypto |
| `get_asset_price_quote` | Obtenir le cours, la devise et la variation |
| `get_etf_lookthrough` | Analyser la composition d'un ETF |
| `get_market_indices` | Lire les grands indices |
| `simulate_compound_interest` | Simuler des intérêts composés |
| `calculate_rebalancing` | Calculer un rééquilibrage |

### Recherche d'actif

L'outil interroge la recherche de marché. Il renvoie des tickers, des noms et des places.

### Cours

L'outil renvoie le prix en euros, le prix natif, la variation, la devise et les bornes 52 semaines lorsque la source les fournit.

### Look-through ETF

L'outil renvoie :

- les pays ;
- les secteurs ;
- les principales sociétés ;
- la part analysée.

### Indices

L'outil renvoie les indices et matières premières disponibles dans l'application.

### Intérêts composés

L'outil simule :

```text
capital final = capital initial x (1 + taux mensuel)^n
              + versements mensuels x facteur de capitalisation
```

La durée est limitée à 50 ans.

### Rééquilibrage

L'outil calcule les montants à acheter ou vendre pour atteindre une allocation cible. Il peut tenir compte d'un apport de cash.

## Utilisation

1. Vérifiez que la clé Gemini est enregistrée dans les paramètres.
2. Sélectionnez les volets de contexte.
3. Consultez l'aperçu.
4. Posez une question précise.
5. Lisez la réponse et vérifiez les chiffres.
6. Utilisez le bouton de nouvelle conversation pour repartir de zéro.

### Exemples de questions

- « Vers quoi devrais-je investir mon épargne résiduelle mensuelle ? »
- « Quelle est mon exposition réelle à la Tech US et à l'Europe à travers mes ETF ? »
- « Combien de mois me faut-il pour atteindre mon objectif d'apport ? »
- « Mon budget du mois est-il cohérent avec ma stratégie ? »
- « Comment rééquilibrer mon portefeuille vers 70 % actions et 30 % obligations ? »

## Sécurité et confidentialité

- La clé Gemini est chiffrée côté serveur.
- Le contexte est construit dans le navigateur et n'est pas stocké côté serveur.
- Google reçoit le contexte et la question.
- Les outils interrogent les mêmes sources que les pages Marché.
- Les conversations restent dans le navigateur.
- Un autre profil du même navigateur ne lit pas la conversation, mais un utilisateur du même compte système peut accéder au profil navigateur.

Ne transmettez pas de données que vous ne souhaitez pas envoyer à Google. Désactivez les volets inutiles.

## Limites

- Gemini peut se tromper, inventer un chiffre ou mal interpréter une fiscalité.
- Le contexte peut être incomplet si une source est indisponible.
- Les réponses ne sont pas un conseil en investissement.
- L'historique de conversation est limité au navigateur courant.
- Le modèle peut refuser une question ou demander des précisions.
- Les outils n'ont pas accès à votre banque en direct : ils utilisent les données déjà synchronisées.

## Dépannage

| Problème | Cause probable | Solution |
| :--- | :--- | :--- |
| « Clé Gemini non configurée » | Aucune clé dans le coffre | Enregistrer la clé dans les paramètres |
| Erreur 429 | Limite Gemini ou limite locale | Attendre puis réessayer |
| Erreur 503 | Modèle surchargé | Le repli doit prendre le relais |
| Contexte vide | Tous les volets désactivés | Activer au moins un volet |
| Réponse incomplète | Source de marché indisponible | Vérifier la page Marché |
| 413 | Contexte trop volumineux | Réduire les volets |

# Synthèse et tableau de bord

Route : `/`

La synthèse donne une vue consolidée du patrimoine et des flux du foyer. Elle est en lecture principale : les modifications se font dans Patrimoine, Budget ou Stratégie.

## Bloc patrimoine

### Patrimoine net

```text
Patrimoine net = actifs - dettes
```

Un compte est classé en dette si son type est `LOAN` ou si sa valeur est négative. Les autres comptes sont des actifs.

La valeur d'un compte dépend de son type :

| Type de compte | Valeur retenue |
| :--- | :--- |
| Compte courant, épargne, autre | Solde du compte |
| PEA, compte-titres, épargne salariale, crypto | Liquidités du compte + quantité x prix de chaque position |
| Immobilier | Valeur estimée ou valeur manuelle du bien |
| Prêt | Capital restant dû, compté en dette |

Pour un compte d'investissement, les liquidités non investies sont lues dans le champ « liquidités ». Si ce champ est vide, l'application utilise le solde global du compte. Cela évite de compter deux fois les positions lorsque la banque inclut déjà leur valeur dans le solde.

### Performance globale

L'indicateur affiché à côté du patrimoine est composite : il compare la valeur actuelle des enveloppes d'investissement et des comptes crypto au prix de revient des positions d'investissement.

```text
performance = (valeur actuelle des investissements + valeur crypto)
            - prix de revient des positions d'investissement
```

Les comptes crypto n'ont pas de prix de revient dans ce calcul : l'indicateur peut donc surestimer la performance. Il ne représente pas la performance historique du patrimoine net. Celle-ci est visible sur la courbe.

### Courbe du patrimoine

Les périodes disponibles sont :

- `1J` : un jour ;
- `7J` : sept jours ;
- `1M` : un mois ;
- `1A` : un an ;
- `YTD` : depuis le 1er janvier ;
- `ALL` : depuis le premier relevé.

La courbe utilise les relevés de patrimoine enregistrés par le navigateur et les relevés de solde produits par les synchronisations. Une ligne indique depuis quand le suivi existe. Avec moins de dix relevés, l'application affiche un message pour expliquer que la courbe est encore jeune.

Un relevé est enregistré lors du chargement de la synthèse, au maximum une fois par jour et par profil. Les valeurs sont stockées dans le navigateur.

### Parts de propriété

Si un compte a des parts de propriété :

- chaque part reçoit sa fraction de la valeur ;
- le complément jusqu'à 100 % revient au propriétaire du compte ;
- la synthèse peut afficher le total du foyer ou la part du profil connecté.

Exemple : un compte de 100 000 EUR détenu à 60 % par le profil A et 30 % par le profil B. A reçoit 60 000 EUR, B reçoit 30 000 EUR et les 10 000 EUR restants reviennent au propriétaire du compte.

## Allocation

La répartition peut être affichée par :

- catégorie : liquidités, épargne, placements, crypto ;
- type de compte ;
- enveloppe ;
- compte.

Le camembert et les barres utilisent les valeurs converties en euros. Les pourcentages portent sur la somme des actifs bruts : les dettes sont affichées à part et ne font jamais dépasser 100 %. Les comptes sans valeur sont ignorés.

## Positions

Le tableau des positions regroupe les lignes de tous les comptes d'investissement. Il permet de :

- rechercher une position ;
- filtrer par compte ou par type ;
- trier par valeur, performance ou nom ;
- voir la quantité, le prix de revient, le prix actuel, la valeur et la plus-value ;
- voir la part de chaque position dans le portefeuille.

Les positions sont mises à jour par le rafraîchissement des cours ou par la synchronisation bancaire. Une position sans prix actuel vaut zéro dans les agrégats. Vérifiez les lignes signalées comme non rafraîchissables.

## Épargne réglementée

Pour certains livrets, la synthèse affiche une fiche indicative : taux de référence, plafond et fiscalité simplifiée. Les taux sont des valeurs de référence intégrées à l'application et peuvent ne plus correspondre au taux officiel en vigueur. Les produits exonérés sont présentés comme nets d'impôt et de prélèvements sociaux. Les produits imposables sont présentés avec le prélèvement forfaitaire unique de 30 %. Cette fiche est informative et ne remplace pas un calcul fiscal.

## Flux et dépenses

Le graphique de trésorerie agrège les transactions sur la période choisie. Les dépenses principales sont classées par montant et par catégorie. Les virements internes entre comptes ne sont pas des dépenses.

Les transactions proviennent :

- des synchronisations bancaires ;
- des imports CSV ;
- des saisies manuelles.

Une transaction sans catégorie apparaît dans « Non classé ». Les montants positifs sont des entrées, les montants négatifs des sorties.

## Personnalisation

Dans les paramètres du profil, la section « Personnalisation de la page d'accueil » permet d'afficher ou de masquer chaque bloc de la synthèse :

- l'horloge des bourses ;
- le patrimoine net, sa note de suivi et l'allocation ;
- la répartition par compte et les indicateurs de performance ;
- la vue globale des actifs, les graphiques et classements ;
- le conseil de diversification sous le podium ;
- le tableau comparatif, les positions détaillées et les détails par enveloppe ;
- les fiches d'information Épargne.

Tous les blocs sont affichés par défaut. Les choix sont enregistrés avec les paramètres du profil après un clic sur « Sauvegarder ». Le bouton « Tout afficher » réactive tous les blocs. Si tous les blocs sont masqués, la page affiche un message avec un lien vers les paramètres.

## Horloge des marchés

L'horloge indique si les principales places sont ouvertes ou fermées. Elle est indicative et ne tient pas compte de tous les jours fériés. Elle peut être masquée dans les paramètres du profil.

## Devises

Les agrégats sont calculés en euros. Lorsqu'un taux de change manque, l'application :

- utilise un taux de 1 pour ne pas masquer le montant ;
- affiche un avertissement avec la devise concernée ;
- conserve le montant natif dans les détails.

Un taux manquant peut surestimer ou sous-estimer le patrimoine. Rafraîchissez les taux ou vérifiez la connexion réseau.

## Rafraîchissement

La synthèse se recharge :

- à l'ouverture de la page ;
- après une modification dans Patrimoine ;
- après une synchronisation bancaire ;
- après un rafraîchissement manuel des cours.

Les données de marché ont un cache de 15 minutes. Un rafraîchissement forcé peut contourner ce cache.

## Limites

- L'historique commence au premier relevé. Il n'est pas reconstitué rétroactivement.
- La performance historique dépend de la qualité des relevés et des cours.
- Les taux de livrets affichés sont indicatifs.
- Un compte sans devise valide est traité comme un compte en euros.
- Les dividendes et coupons ne sont pas modélisés séparément : ils apparaissent comme transactions.

# Budget et Tricount

Route : `/budget`

Le budget suit les dépenses et les revenus du foyer mois par mois. Il calcule la contribution de chaque personne, le solde et le virement nécessaire pour équilibrer les comptes.

## Structure d'un mois

Un mois est identifié par `AAAA-MM`. Il contient :

- des dépenses ;
- des revenus ;
- une configuration mensuelle ;
- éventuellement une stratégie d'épargne appliquée.

Les données sont enregistrées dans le navigateur et synchronisées dans SQLite via `/api/database/tricount/*`. Un miroir JSON est écrit dans `data/` pour les membres du foyer.

## Dépenses

Chaque dépense contient :

| Champ | Rôle |
| :--- | :--- |
| Date | Date de l'opération |
| Libellé | Description |
| Montant | Montant positif en euros |
| Payeur | Personne 1 ou personne 2 |
| Poche | Enveloppe de la stratégie, ou « Autres / Non classé » |
| Sous-poche | Sous-poste éventuel |
| Répartition | 50/50, prorata, 100 % personne 1, 100 % personne 2 |
| Nature | Dépense de vie ou placement |
| Source | Manuelle, import bancaire ou règlement |
| Notes | Commentaire libre |

Une dépense de placement représente un versement d'épargne ou un investissement. Elle est distinguée des dépenses de vie dans les analyses, mais reste une sortie de trésorerie du mois.

## Revenus

Chaque revenu contient :

- la date ;
- le libellé ;
- le montant ;
- le bénéficiaire : personne 1, personne 2 ou commun ;
- une source manuelle ou bancaire ;
- des notes.

Les revenus servent à calculer :

- le total du mois ;
- la répartition au prorata ;
- le taux d'épargne ;
- le reste à vivre.

## Répartition

### 50/50

Chaque dépense partagée est divisée en deux parts égales. Peu importe qui a payé, chacun doit la moitié.

### Prorata

Chaque dépense partagée est répartie selon les revenus du mois :

```text
part personne 1 = revenu 1 / (revenu 1 + revenu 2)
part personne 2 = 1 - part personne 1
```

Si les revenus sont inconnus ou nuls, l'application utilise 50/50.

### 100 % personne 1 ou 100 % personne 2

La dépense est entièrement imputée à une personne. Elle peut avoir été payée par l'autre : dans ce cas, elle crée une dette.

### Mode solo

Si un seul profil est disponible ou si le foyer est désactivé :

- toutes les dépenses sont imputées à la personne 1 ;
- aucun règlement n'est proposé ;
- le budget reste un suivi de dépenses personnel.

## Calcul du solde

Pour chaque dépense, l'application cumule :

```text
total payé par personne 1
total payé par personne 2
part due par personne 1
part due par personne 2
```

Puis :

```text
solde personne 1 = payé par personne 1 - dû par personne 1
```

- Si le solde est positif, la personne 1 a trop payé : la personne 2 lui doit la différence.
- Si le solde est négatif, la personne 1 doit la différence à la personne 2.
- Si le solde est proche de zéro, aucun règlement n'est proposé.

Le seuil de tolérance est de 0,005 EUR. Les montants sont arrondis au centime.

### Exemple

| Élément | Personne 1 | Personne 2 |
| :--- | ---: | ---: |
| Loyer payé par P1 | 1 000 | 0 |
| Courses payées par P2 | 0 | 200 |
| Répartition | 50/50 | 50/50 |

P1 a payé 1 000 et doit 600. P2 a payé 200 et doit 600. P1 a donc trop payé 400 : P2 doit 400 à P1.

## Règlement

Le bouton de règlement crée une dépense spéciale :

- payeur : la personne qui doit ;
- imputation : 100 % au créancier ;
- source : `settlement` ;
- montant : le solde calculé.

Cette dépense remet le solde à zéro. Elle reste visible dans l'historique et peut être supprimée. Un règlement ne modifie pas les revenus.

## Poches

Les poches viennent de la stratégie d'épargne du mois. Chaque poche a :

- un nom ;
- une catégorie ;
- une couleur ;
- un montant prévu ;
- un type : dépense de vie ou placement ;
- éventuellement des sous-postes.

Le budget compare :

```text
prévu = montant de la poche dans la stratégie
réel = somme des dépenses de la poche
écart = prévu - réel
```

Un écart négatif signale un dépassement. Un écart positif signale un montant non dépensé.

Les dépenses sans poche sont regroupées dans « Autres / Non classé ».

## Sous-poches

Une sous-poche appartient à une poche. Elle permet de suivre un poste précis : loyer, assurance, vacances, ETF, etc.

Le budget affiche :

- le prévu ;
- le réel ;
- l'écart ;
- la liste des opérations.

Une sous-poche sans opération reste visible.

## Revenus prévus et revenus réels

L'application distingue :

- les revenus déclarés dans la stratégie ;
- les revenus saisis dans le budget ;
- les revenus issus d'une transaction bancaire.

L'ordre de priorité pour le prévisionnel est :

1. revenus de la stratégie du mois ;
2. revenus globaux saisis dans la configuration mensuelle ;
3. total réel du mois.

L'interface indique si l'objectif de revenus est atteint.

## Liaison bancaire

Depuis l'onglet Comptes, une transaction peut être envoyée vers le budget. L'application ouvre un formulaire prérempli avec :

- la date ;
- le libellé ;
- le montant ;
- le compte ;
- une référence bancaire.

Vous choisissez la poche, la nature et la répartition avant validation. La liste des poches est groupée comme dans le budget : dépenses de vie courante et charges d'un côté, épargne, loisirs et placements de l'autre. La transaction n'est pas importée automatiquement pour éviter les doublons.

## Stratégie et budget

La stratégie du mois fournit :

- les revenus prévus ;
- les poches ;
- les montants cibles ;
- le mode foyer.

Le budget ne modifie pas la stratégie. Il compare le plan aux opérations réelles. Si la stratégie d'un mois change, le budget se recharge et les comparaisons sont recalculées.

## Persistance

| Donnée | Stockage principal | Copie |
| :--- | :--- | :--- |
| Dépenses | `localStorage` | SQLite et miroir JSON |
| Revenus | `localStorage` | SQLite et miroir JSON |
| Configuration mensuelle | `localStorage` | SQLite et miroir JSON |
| Stratégie | `localStorage` | SQLite et miroir JSON |

La synchronisation est immédiate après une modification. Si le serveur est indisponible, les données restent dans le navigateur et sont repoussées à la prochaine synchronisation.

## Bonnes pratiques

- Saisissez les revenus réels dès que possible : le prorata en dépend.
- Utilisez une poche par grande catégorie.
- Ne mélangez pas placement et dépense de vie.
- Réglez le solde en fin de mois, puis vérifiez que le solde revient à zéro.
- Contrôlez les doublons après un import bancaire.

## Limites

- La répartition au prorata dépend des revenus saisis.
- Un règlement crée une dépense : il influence les totaux du mois.
- Les données sont liées à la devise d'affichage ; le budget est conçu pour l'euro.
- Le budget ne gère pas les avances remboursables sur plusieurs mois.
- Les dépenses récurrentes ne sont pas créées automatiquement.

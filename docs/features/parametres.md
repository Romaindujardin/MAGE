# Paramètres et profils

Route : `/settings/:username`

La page Paramètres gère l'apparence, les préférences, les clés API et le mot de passe du profil.

## Accès

L'URL contient le nom du profil :

```text
/settings/Romain
```

Un profil ne peut ouvrir que ses propres paramètres. Une tentative sur un autre profil est refusée par le serveur.

## Apparence

### Couleur d'accent

Chaque profil peut choisir une couleur d'accent. Elle s'applique :

- aux boutons principaux ;
- aux liens ;
- aux graphiques ;
- aux badges ;
- aux barres de progression.

La couleur est enregistrée dans le profil et dans le navigateur. Elle ne modifie pas les couleurs sémantiques : vert pour positif, rouge pour négatif.

### Thème

Le thème peut être clair, sombre ou automatique selon le système. Le choix est mémorisé dans le navigateur.

### Devise d'affichage

La devise d'affichage peut être changée. Les agrégats restent calculés en euros et convertis avec les taux disponibles.

Un changement de devise ne modifie pas les montants stockés.

### Langue

La langue de l'interface est le français. Le réglage est conservé dans `user_settings` pour compatibilité, mais l'application n'embarque pas d'autre traduction complète.

## Clés API

Les clés se saisissent dans la section dédiée. Elles sont envoyées au serveur, chiffrées avec AES-256-GCM et stockées dans `user_secrets`.

### Clés disponibles

| Clé | Service | Usage |
| :--- | :--- | :--- |
| Gemini | Google | Conseiller IA |
| Binance API Key | Binance | Soldes en lecture seule |
| Binance Secret Key | Binance | Signature des requêtes |
| Etherscan | Etherscan | Résolution des tokens EVM |
| CoinGecko | CoinGecko | Cours crypto |
| OpenSea | OpenSea | API NFT historique |

### État des clés

L'interface affiche :

- « Configurée » avec la date de mise à jour ;
- « Non configurée » ;
- jamais la valeur complète.

Une clé enregistrée peut être remplacée. Une clé peut être supprimée. La suppression est immédiate et ne peut pas être annulée.

### Bonnes pratiques

- Utilisez une clé Binance en lecture seule.
- Créez une clé Gemini dédiée à l'application.
- Ne partagez pas vos clés dans une capture d'écran.
- Supprimez une clé si vous ne l'utilisez plus.
- Vérifiez les droits et les quotas chez le fournisseur.

### Stockage

Les clés sont chiffrées avant écriture. Elles ne sont jamais renvoyées en clair par l'API. Le déchiffrement se fait uniquement au moment de l'appel sortant.

Si la clé de chiffrement change ou si `data/.mage-secret` est perdu, les clés doivent être saisies de nouveau.

## Identifiants bancaires

Les identifiants des sidecars ne se gèrent pas dans cette page. Utilisez `Patrimoine > Connexions`.

- BoursoBank : identifiant client mémorisable, mot de passe demandé à chaque synchronisation.
- BNP : numéro client mémorisable, code secret jamais stocké.
- Fortuneo : identifiant mémorisable, mot de passe jamais stocké.

## Mot de passe

### Changer le mot de passe

1. Saisissez le mot de passe actuel.
2. Saisissez le nouveau mot de passe.
3. Confirmez.
4. Validez.

Le nouveau mot de passe doit contenir entre 8 et 128 caractères. Un indicateur de force est affiché.

Le changement incrémente la version de session : les autres sessions du profil sont invalidées. La session courante reste active.

### Mot de passe oublié

Il n'existe pas de récupération par e-mail. Pour réinitialiser :

1. arrêtez le serveur ;
2. sauvegardez la base ;
3. supprimez la ligne du profil dans `user_credentials` avec un outil SQLite ;
4. redémarrez et créez un nouveau mot de passe.

Cette opération doit être faite par l'administrateur de la machine. Elle ne supprime pas les comptes ni les transactions.

## Profils

### Créer un profil

La création se fait depuis le sélecteur de profil de la barre latérale. Elle nécessite :

- un nom unique ;
- un mot de passe ;
- le code d'installation : `AUTH_SETUP_TOKEN` (16 caractères minimum) s'il est défini, sinon le code temporaire affiché dans les journaux au démarrage.

La limite est de deux profils.

### Supprimer un profil

La suppression se fait depuis le sélecteur de profil, jamais depuis la page Paramètres. Elle est définitive.

Elle supprime :

- les comptes possédés par le profil ;
- les transactions, positions et relevés ;
- les connexions bancaires ;
- les secrets et identifiants ;
- le budget, l'épargne et les réglages ;
- les miroirs JSON.

Les comptes partagés sont transférés à un copropriétaire. Une connexion bancaire du profil supprimé est détachée : le compte reste consultable en manuel.

### Changer de profil

Le changement de profil verrouille la session courante et demande le mot de passe du profil cible. Un profil ne peut pas accéder aux données d'un autre.

## Verrouillage

Le bouton de verrouillage ferme la session côté navigateur et demande le mot de passe au prochain accès. Le cookie serveur peut rester valide jusqu'à son expiration : le verrouillage local n'est pas une déconnexion serveur.

Pour une déconnexion complète, utilisez « Déconnexion ». Le cookie est effacé.

## Réglages avancés

Certains réglages historiques restent dans `user_settings` :

- sections de comptes ;
- mappings de colonnes CSV ;
- correspondances BoursoBank ;
- endpoint API personnalisé.

Ces réglages sont principalement utilisés par les écrans historiques. L'endpoint personnalisé ne doit être utilisé que si vous savez qu'il respecte le contrat de l'API.

## Dépannage

| Problème | Cause | Solution |
| :--- | :--- | :--- |
| Clé non enregistrée | Champ vide ou erreur réseau | Ressaisir et vérifier le message |
| Mot de passe actuel refusé | Erreur de saisie | Vérifier la casse et les caractères |
| Changement de profil bloqué | Mot de passe du profil cible requis | Saisir le bon mot de passe |
| Paramètres non chargés | Session expirée | Se reconnecter |
| Couleur non appliquée | Cache du navigateur | Recharger la page |

## Limites

- Pas de récupération de mot de passe par e-mail.
- Pas de second facteur applicatif.
- Pas de photo de profil ni d'avatar personnalisé.
- Une seule langue complète.
- Les clés API ne sont jamais affichées en clair après enregistrement.

# Sécurité

## Modèle de menace

L'application est conçue pour un foyer de deux personnes et un hébergement privé. Le modèle de menace principal est :

- un visiteur non authentifié qui atteint l'interface ;
- un utilisateur authentifié qui tente d'accéder aux données de l'autre profil ;
- un attaquant qui obtient une copie de la base ou d'une sauvegarde ;
- un site malveillant qui tente une requête cross-site ;
- une dépendance ou un service externe compromis.

L'application ne protège pas contre un administrateur système malveillant, un navigateur compromis ou un appareil déverrouillé.

## Authentification

### Profils

- L'interface limite la création à deux profils.
- Nom de 1 à 64 caractères : lettres, chiffres, tiret et souligné.
- Mot de passe de 8 à 128 caractères.
- Un mot de passe distinct par profil.
- La création de profil est protégée par `AUTH_SETUP_TOKEN`.

### Hachage des mots de passe

Les mots de passe sont hachés avec scrypt :

```text
N = 16384, r = 8, p = 1, longueur = 64 octets, sel aléatoire de 16 octets
```

Le hachage et la comparaison sont exécutés de manière asynchrone pour ne pas bloquer la boucle Node. Une comparaison de temps constant protège contre les attaques temporelles. Un hash factice est calculé pour les noms inconnus afin de ne pas révéler l'existence d'un profil.

### Sessions

- Cookie `mage_session`.
- Jeton signé HMAC-SHA256, sans table de sessions.
- Contenu : version, nom du profil, version de session, date d'émission, expiration.
- Durée de vie : 7 jours.
- `HttpOnly`, `SameSite=Lax`, `Secure` en production.
- La version de session change lors d'une réinitialisation de mot de passe ou d'une suppression de profil : les anciens jetons sont rejetés.

Le cookie n'est pas lisible par JavaScript. Il n'est pas envoyé lors d'un POST cross-site grâce à `SameSite=Lax`, et l'origine est vérifiée en plus.

### Création de profil

`AUTH_SETUP_TOKEN` doit comporter au moins 16 caractères. En production, sans jeton, l'endpoint de création est fermé. Le jeton est comparé en temps constant après hachage.

En développement local, sans jeton, la création reste ouverte pour faciliter le premier lancement.

### HTTP Basic

En production, `REQUIRE_AUTH=true` est la valeur par défaut. HTTP Basic protège l'interface, l'API et les fichiers statiques. Les routes suivantes restent accessibles sans Basic pour permettre le diagnostic et la collecte CSP :

- `/api/health`
- `/healthz`
- `/api/csp-report`

Pour désactiver Basic, il faut explicitement `REQUIRE_AUTH=false` et protéger l'accès par un autre moyen : VPN, SSO, proxy authentifiant ou réseau privé.

## Autorisation

Chaque route protégée exige une session valide. Le profil de la session est la source de vérité. Le contrôle de session s'applique sans tenir compte de la casse du chemin : `/API/...` et `/Api/...` sont protégés comme `/api/...`.

- Un `user_id` fourni par le client doit correspondre à la session, sinon la réponse est `403 USER_MISMATCH`.
- Les ressources sont filtrées par propriétaire en base.
- Une ressource appartenant à un autre profil renvoie `404`, pas `403`, pour ne pas révéler son existence.
- La configuration Enable Banking globale est réservée aux administrateurs définis par `ADMIN_USERS` ou, par défaut, au premier profil créé.

## Secrets

### Coffre applicatif

Les secrets d'intégration sont chiffrés avec AES-256-GCM :

```text
v1:<iv base64>:<tag base64>:<chiffré base64>
```

La clé est dérivée par SHA-256 :

- de `MAGE_SECRET_KEY` si la variable est définie ;
- sinon de `data/.mage-secret`, généré aléatoirement au premier démarrage.

Le fichier de clé est en mode `0600`. Le dossier `data/` est en mode `0700`.

### Secrets concernés

- clé Gemini ;
- clés Binance ;
- clé Etherscan ;
- clé CoinGecko ;
- clé OpenSea ;
- configuration Enable Banking ;
- identifiants de session des sidecars.

Les identifiants client BoursoBank, BNP et Fortuneo peuvent être mémorisés durablement dans le coffre. Les mots de passe bancaires et les codes secrets ne sont jamais enregistrés : ils sont demandés à chaque synchronisation.

### Ce que l'API renvoie

L'API ne renvoie jamais un secret en clair. Elle expose :

- un booléen `configured` ;
- éventuellement une valeur masquée ;
- la date de dernière mise à jour.

### Sauvegardes et clés

Une sauvegarde SQLite contient les secrets chiffrés, mais pas la clé de chiffrement. Pour restaurer sur une autre machine :

1. copiez la base ;
2. copiez `data/.mage-secret` ;
3. définissez éventuellement `MAGE_SECRET_KEY` avec la même valeur ;
4. démarrez l'application.

Sans la clé d'origine, les secrets sont illisibles. Il faut les saisir de nouveau.

## Protection HTTP

### En-têtes

| En-tête | Valeur |
| :--- | :--- |
| `Content-Security-Policy` | Report-Only par défaut, enforce avec `CSP_MODE=enforce` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Caméra, micro, géolocalisation, paiement et USB désactivés |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Strict-Transport-Security` | Activé en production |
| `Origin-Agent-Cluster` | `?1` |

La CSP autorise les scripts inline nécessaires au thème initial et les connexions HTTPS sortantes. Les violations sont envoyées à `/api/csp-report`, limité à 120 rapports par minute et 64 Ko par corps.

### CSRF

- `SameSite=Lax` sur le cookie.
- Vérification de `Origin` sur toutes les méthodes mutantes.
- Les origines locales et `APP_URL` sont autorisées.
- `CORS_ORIGINS` ajoute des origines explicites.
- Une origine inconnue reçoit `403 Origin not allowed` avant la lecture du corps.

### Limites de débit

| Opération | Limite |
| :--- | :--- |
| Connexion par profil | 12 tentatives par 5 minutes |
| Connexion par IP | 200 tentatives par 15 minutes |
| Statut d'authentification | 60 par minute |
| Identifiants sidecar | 12 par 5 minutes |
| Validation MFA sidecar | 30 par minute |
| Écriture de secrets | 30 par minute |
| Appel Gemini | 20 par minute |
| API marché | 120 par minute |
| Rapport CSP | 120 par minute |

Les compteurs sont en mémoire. Un redémarrage les réinitialise. Derrière un proxy, `TRUST_PROXY=1` permet d'utiliser l'adresse réelle du client.

### Taille des requêtes

- Corps JSON général : 10 Mo.
- Authentification : 64 Ko.
- Rapport CSP : 64 Ko.
- Charge Gemini : 2 Mo.
- Sortie sidecar BoursoBank : 10 Mo par défaut.

## Réseau

### Recommandations

1. Écoutez sur `127.0.0.1` en local.
2. Utilisez HTTPS en production.
3. Ne publiez jamais le port 3001 directement sur Internet.
4. Gardez `REQUIRE_AUTH=true` ou un proxy authentifiant.
5. Limitez l'accès par VPN ou liste d'adresses si possible.
6. Sauvegardez la base et la clé de chiffrement séparément.

### Reverse proxy

Caddy, Nginx ou Traefik doit :

- terminer TLS ;
- transmettre `Host`, `X-Forwarded-For`, `X-Forwarded-Proto` ;
- conserver les cookies ;
- ne pas mettre en cache les réponses API.

Avec Caddy, le profil `tls` du dépôt configure automatiquement Let's Encrypt.

## Données au repos

| Fichier | Contenu | Protection |
| :--- | :--- | :--- |
| `mage.db` | Comptes, transactions, budget, secrets chiffrés | `0600` |
| `data/.mage-secret` | Clé AES | `0600` |
| `data/.mage-session-secret` | Clé HMAC | `0600` |
| `data/*.json` | Miroirs de secours budget, épargne, réglages | `0600` |
| `backups/*.db` | Copies de la base | `0600` |

Le serveur durcit les permissions au démarrage. Vérifiez-les si vous copiez les fichiers avec un autre outil.

## Journalisation

Les logs ne doivent pas contenir :

- de mot de passe ;
- de clé API ;
- de jeton de session ;
- de contenu PEM ;
- de numéro de compte complet.

Les erreurs des fournisseurs sont résumées. Les rapports CSP sont tronqués à 2 000 caractères. Les tokens OAuth ne sont pas journalisés.

## Suppression et rétention

La suppression d'un profil :

- supprime ses comptes, transactions, positions, snapshots, connexions et journaux ;
- supprime ses secrets et ses identifiants ;
- supprime ses données de budget, d'épargne et de réglages ;
- supprime ses miroirs JSON ;
- supprime les sauvegardes qui contiennent encore ce profil, lorsque le fichier est accessible ;
- transfère les comptes partagés à un copropriétaire restant.

Les sauvegardes copiées hors de l'instance ne peuvent pas être effacées par l'application. Gérez leur durée de conservation séparément.

## Dépendances

Les dépendances sont vérifiées avec :

```bash
npm audit --omit=dev
```

Au moment de la rédaction, deux vulnérabilités concernent `react-router` et `react-router-dom`. Le correctif disponible impose une montée de version majeure, qui n'est pas appliquée. Vérifiez l'état courant avant chaque déploiement.

## Limites de sécurité connues

- Pas de second facteur applicatif.
- Pas de chiffrement de la base complète : seuls les secrets sont chiffrés.
- Les sidecars exécutent des CLI externes avec les droits du serveur.
- Un accès administrateur à la machine permet de lire la base et la clé.
- Les réponses de l'IA peuvent contenir des erreurs et ne sont pas un conseil financier.
- La configuration HTTP Basic ne remplace pas une authentification forte à deux facteurs.

## Signalement

En cas de faille, ne publiez pas de données personnelles dans une issue publique. Décrivez le problème de manière privée au mainteneur et incluez la version, le chemin, les étapes de reproduction et l'impact estimé.

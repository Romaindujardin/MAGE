# Dépannage

## Installation et démarrage

### `npm install` échoue sur better-sqlite3

Cause : compilation native impossible.

Solutions :

- utilisez Node.js 20 ou 22 (Node.js 22 est recommandé) ;
- installez les outils de compilation ;
- sur macOS : `xcode-select --install` ;
- sur Debian/Ubuntu : `sudo apt install build-essential python3` ;
- supprimez `node_modules` et `package-lock.json`, puis réinstallez.

### Le port 3001 est déjà utilisé

```bash
lsof -i :3001
```

Arrêtez le processus ou changez `PORT`.

### Le port 5173 est déjà utilisé

Vite choisit automatiquement le port suivant. Vérifiez l'URL affichée dans le terminal.

### Avertissement de certificat

Vite utilise un certificat auto-signé. Acceptez l'exception ou installez le certificat local. Ne désactivez pas la vérification TLS de façon permanente.

### L'interface affiche une page blanche

1. Ouvrez la console du navigateur.
2. Vérifiez les erreurs JavaScript.
3. Vérifiez que `/api/health` répond.
4. Rechargez sans cache.
5. Vérifiez que le build existe en production (`dist/`).

### `npm start` ne lance qu'un processus

`concurrently` lance les deux. Si l'un échoue, l'autre peut rester. Lancez séparément :

```bash
npm run server
npm run dev
```

## Authentification

### La création de profil demande un code d'installation

Un code est toujours exigé. Si `AUTH_SETUP_TOKEN` est défini (16 caractères minimum), utilisez-le. Sinon, un code temporaire a été généré au démarrage et affiché dans les journaux du serveur (`docker compose logs app` ou sortie de `npm run server`) tant que le premier compte n'est pas créé. Pour un jeton stable, définissez `AUTH_SETUP_TOKEN` et redémarrez.

### `SETUP_TOKEN_INVALID`

Le jeton saisi ne correspond pas à `AUTH_SETUP_TOKEN`, ni au code temporaire affiché au démarrage. Vérifiez les espaces et la casse.

### `AUTH_REQUIRED` sur toutes les routes

- Le cookie n'est pas envoyé.
- Le domaine ou le protocole diffère entre l'interface et l'API.
- `APP_URL` ne correspond pas à l'origine réelle.
- Le cookie a expiré.
- La version de session a changé après un changement de mot de passe.

Reconnectez-vous. En développement, vérifiez que l'interface passe par le proxy Vite.

### `USER_MISMATCH`

Un `user_id` différent du profil connecté a été envoyé. Utilisez le profil de la session ou retirez `user_id`.

### Mot de passe refusé

- Vérifiez la casse.
- Vérifiez la longueur : 8 à 128 caractères.
- Le profil n'a peut-être pas encore de mot de passe.
- Après cinq erreurs, attendez la fin de la fenêtre de limitation.

### Trop de tentatives (429)

La connexion est limitée à 12 tentatives par 5 minutes et par profil. Attendez ou redémarrez le serveur en développement.

## Base de données

### `database is locked`

- Un autre processus utilise la base.
- Une sauvegarde ou restauration tourne.
- Le disque est plein.
- Le WAL est bloqué.

Arrêtez les autres instances, vérifiez l'espace disque, redémarrez. Ne supprimez pas `-wal` à chaud.

### La base est vide après Docker

`data/mage.db` est absent ou vide. Lancez :

```bash
npm run db:prepare-docker
```

Vérifiez ensuite la taille du fichier.

### Les secrets sont illisibles

La clé AES a changé ou `data/.mage-secret` manque. Restaurez la bonne clé ou ressaisissez les clés API.

### La restauration refuse de démarrer

Le script détecte `-wal` ou `-shm`. Arrêtez le serveur. Utilisez `--force` uniquement si vous êtes certain qu'aucun processus n'écrit.

### `SQLITE_CORRUPT`

1. Arrêtez le serveur.
2. Copiez la base pour analyse.
3. Restaurez la dernière sauvegarde.
4. Vérifiez `PRAGMA integrity_check`.
5. Cherchez une cause matérielle.

## Connexions bancaires

### Enable Banking non configuré

Renseignez l'Application ID et la clé PEM dans `Patrimoine > Connexions`. Vérifiez que vous êtes administrateur.

### URL de retour invalide

L'URL doit être identique :

- dans le portail Enable Banking ;
- dans l'application ;
- avec le domaine et le protocole réels.

### Aucune banque trouvée

- Vérifiez le pays.
- Essayez un autre nom.
- Vérifiez la connexion réseau.
- Vérifiez que la configuration Enable Banking est valide.

### Consentement expiré

Renouvelez la connexion. Le statut passe à `expired`.

### Aucun compte importé

- La banque n'a peut-être pas de comptes accessibles.
- Le PEA ou le compte-titres peut être exclu par PSD2.
- Le consentement peut être incomplet.
- Consultez les erreurs de la connexion.

### Les transactions sont en double

Utilisez « Nettoyer les doublons » sur le compte. Vérifiez les identifiants fournisseur et les dates.

## Sidecars

### Sidecar non détecté

```bash
which bourso-cli
which bnp-direct
which fortuneo-sidecar
```

Le `PATH` du serveur peut différer de celui du terminal. Définissez le chemin complet dans `.env`.

### `SIDECAR_CREDENTIALS_REQUIRED`

Le mot de passe ou l'identifiant doit être saisi pour cette synchronisation. Ouvrez la fenêtre du sidecar.

### `JOB_ALREADY_RUNNING`

Une synchronisation est déjà en cours. Attendez ou annulez-la.

### `JOB_NOT_FOUND`

La tâche a expiré après 15 minutes ou le serveur a redémarré. Relancez.

### BoursoBank : validation mobile absente

- Vérifiez le téléphone.
- Relancez la synchronisation.
- Vérifiez que le compte n'est pas bloqué.
- Augmentez `BOURSO_TIMEOUT_MS` si nécessaire.

### BoursoBank : solde incomplet

Mettez à jour `bourso-cli` pour disposer de la commande `summary`. Sans elle, le cash réel peut manquer et le compte est marqué partiel.

### BNP : pas de positions

Le CLI BNP ne fournit pas les positions. Le compte est valorisé par son solde global. Ajoutez les positions manuellement si vous voulez un détail.

### Fortuneo : code SMS refusé

- Vérifiez le code.
- Soumettez-le dans la même session.
- Attendez un nouveau code.
- Vérifiez `FORTUNEO_OTP_TIMEOUT_SECONDS`.

### Fortuneo : prix non rafraîchissable

La position n'a ni ISIN ni ticker. Le prix du sidecar est conservé. Ajoutez un identifiant si vous voulez un rafraîchissement automatique.

### Le sidecar fonctionne en local mais pas en Docker

Les sidecars ne sont pas installés dans l'image. Faites tourner le serveur hors Docker ou ajoutez les CLI et leurs dépendances dans une image personnalisée.

## Marché

### `FX_UNAVAILABLE`

Le taux de change n'est pas disponible. Les montants sont conservés avec un taux de 1. Un avertissement s'affiche. Réessayez plus tard.

### `QUOTE_NOT_FOUND`

- Vérifiez le ticker.
- Vérifiez le suffixe de place (`.PA`, `.L`, `.DE`).
- L'instrument peut être radié ou non couvert.

### Cours ancien

Le cache est de 15 minutes. Forcez un rafraîchissement.

### Position à zéro

La position n'a pas de prix. Ajoutez un prix manuel ou rafraîchissez les cours.

### ETF non reconnu

Le look-through utilise un catalogue interne. Un ETF absent est traité comme non identifié. Vérifiez l'ISIN ou le ticker.

## Crypto

### `CRYPTO_BINANCE_KEYS_MISSING`

Enregistrez la clé et le secret Binance dans les paramètres.

### `CRYPTO_BINANCE_API_ERROR`

- Vérifiez les droits de la clé.
- Vérifiez les restrictions IP.
- Vérifiez les quotas Binance.

### EVM partiel

Une ou plusieurs chaînes sont indisponibles. Les autres résultats sont conservés. Relancez plus tard.

### Adresse invalide

- EVM : `0x` suivi de 40 caractères hexadécimaux.
- Bitcoin : `bc1`, `1` ou `3`.
- Solana : adresse Base58.
- Aptos : adresse Aptos valide.

### Cours crypto indisponibles

La synchronisation est annulée pour ne pas écraser les positions. Réessayez ou vérifiez CoinGecko.

## Immobilier

### Adresse introuvable

- Vérifiez la voie, le code postal et la ville.
- Évitez les compléments inutiles.
- Vérifiez le score de géocodage.

### Département non couvert

Les départements 57, 67, 68 et 976 ne sont pas couverts par DVF. Saisissez une valeur manuelle.

### Estimation incohérente

- Vérifiez la surface.
- Vérifiez le type de bien.
- Vérifiez l'étage, l'ascenseur et l'extérieur.
- Consultez la confiance et l'intervalle.
- Utilisez une valeur manuelle si nécessaire.

### La valeur du bien ne change pas

Vérifiez que le mode n'est pas `MANUAL`. Une valeur manuelle est prioritaire.

## Prêts

### Mensualité surprenante

- Vérifiez le taux annuel.
- Vérifiez la durée.
- Vérifiez l'assurance.
- Le tableau inclut l'assurance dans le total, pas dans le capital.

### Capital restant incohérent

Vérifiez la date de début et la durée. Le capital est recalculé à la date du jour.

### Prêt refusé

La durée maximale est de 600 mois. Le taux est limité à 30 %. Vérifiez les champs obligatoires.

## Budget

### Le solde ne revient pas à zéro

- Vérifiez qu'un règlement existe.
- Vérifiez que le règlement est bien imputé à 100 % au créancier.
- Vérifiez les dépenses ajoutées après le règlement.

### Prorata incorrect

Vérifiez les revenus du mois. Sans revenus, le calcul utilise 50/50.

### Données absentes après changement d'appareil

Le budget est synchronisé avec le serveur, mais certaines données locales peuvent manquer si la synchronisation n'a pas eu lieu. Vérifiez `/api/database/tricount/data`.

## Épargne

### La projection semble trop élevée

Le rendement est constant et net, sans inflation ni frais. Utilisez un taux plus prudent.

### Objectif non atteignable

Le versement mensuel est nul ou le rendement est nul. Augmentez l'un des deux.

### Les versements réels sont à zéro

Les versements doivent être saisis comme dépenses de nature `placement` dans le budget.

### Stratégie non reprise

Vérifiez le mois sélectionné et l'état « personnalisée » ou « reconduite ». Un mois personnalisé ne reprend pas le précédent.

## IA

### Clé Gemini non configurée

Enregistrez la clé dans `Paramètres > Clés API`.

### Erreur 429

Limite Gemini ou limite locale de 20 appels par minute. Attendez.

### Erreur 503

Modèle surchargé. Le repli doit être tenté. Réessayez.

### Réponse vide

- Vérifiez le contexte sélectionné.
- Vérifiez la taille de la requête.
- Vérifiez les logs serveur.
- Réessayez avec un contexte plus petit.

### Données personnelles dans la question

Utilisez l'aperçu du contexte. Désactivez les volets inutiles. N'envoyez pas de données que vous ne voulez pas transmettre à Google.

## Docker

### Le conteneur refuse de démarrer

Vérifiez :

- `BASIC_AUTH_USER` et `BASIC_AUTH_PASSWORD` ;
- `AUTH_SETUP_TOKEN` d'au moins 16 caractères s'il est défini (sinon un code temporaire est journalisé) ;
- `REQUIRE_AUTH` ;
- la présence de `.env.production`.

### Le conteneur est unhealthy

```bash
docker compose logs app
docker compose exec app wget -qO- http://127.0.0.1:3001/api/health
```

Vérifiez que le port interne est 3001 et que l'application a démarré.

### Le journal d'audit montre la passerelle Docker ou HSTS manque

MAGE tourne dans Docker et `TRUST_PROXY` vaut `127.0.0.1` : le conteneur voit la
connexion d'un proxy sur l'hôte arriver depuis la passerelle du réseau Docker,
pas depuis la boucle locale. Relevez l'adresse de la passerelle (paragraphe
« Proxy sur l'hôte : mode hôte ou mode conteneur » de
[Déploiement](deployment.md#proxy-sur-lhôte--mode-hôte-ou-mode-conteneur)),
mettez-la dans `TRUST_PROXY`, puis recréez `app`. Sinon `X-Forwarded-For` et
`X-Forwarded-Proto` sont ignorés : l'IP auditée est la passerelle et HSTS n'est
pas émis. Sans Docker, `TRUST_PROXY=127.0.0.1` reste correct.

### Caddy ne délivre pas de certificat

- Le DNS doit pointer vers le serveur.
- Les ports 80 et 443 doivent être ouverts.
- `APP_DOMAIN` doit être correct.
- Consultez `docker compose logs caddy`.

### Les données ont disparu

Le volume `./data` n'est pas monté ou `data/mage.db` est vide. Arrêtez le conteneur et vérifiez le volume avant toute manipulation.

### La sauvegarde avant mise à jour échoue

`scripts/compose-update.sh` s'arrête avant `pull`/`up` et `helm upgrade` échoue sur le hook `pre-upgrade` quand la sauvegarde SQLite ou son contrôle de fraîcheur échoue. Vérifiez que la base existe (`data/mage.db` en Compose, `config.databasePath` dans le PVC en Helm), que le volume est inscriptible et que le disque n'est pas plein. Consultez `docker compose run --rm --no-deps -T backup node scripts/backup-database.js` ou `kubectl logs job/<release>-backup-pre-upgrade`. Le hook Helm se désactive avec `--set backup.preUpgrade.enabled=false`, uniquement si une sauvegarde récente existe ailleurs.

## Performance

### L'application est lente

- La base est volumineuse.
- Les cours mettent du temps.
- Le serveur est derrière un proxy lent.
- Le navigateur a un cache volumineux.

Vérifiez le nombre de transactions, les index SQLite et les appels réseau.

### La synthèse met longtemps

La synthèse recharge les comptes, les positions, les taux et les prêts. Réduisez le nombre de positions sans prix ou vérifiez la connexion aux sources.

## Obtenir de l'aide

Fournissez :

- la version de l'application ;
- le système et la version de Node ;
- la commande exécutée ;
- le message d'erreur complet ;
- les étapes de reproduction ;
- les logs pertinents, sans secret ni donnée personnelle.

Ne joignez jamais `mage.db`, `.env.production`, `data/.mage-secret` ou une clé API.

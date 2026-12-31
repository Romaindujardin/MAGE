# Installation

## Prérequis

| Logiciel | Version | Usage |
| :--- | :--- | :--- |
| Node.js | 20 ou supérieure, 22 recommandée | Serveur, build et tests |
| npm | Fourni avec Node.js | Dépendances et scripts |
| Python | 3.11 ou supérieure | Sidecars bancaires uniquement |
| Docker | Version récente | Déploiement conteneurisé uniquement |
| Navigateur | Chrome, Firefox, Safari ou Edge récent | Interface |

Aucun compte cloud n'est nécessaire. Les clés API sont optionnelles.

Pour les tests e2e uniquement, installez Chromium une fois avec `npx playwright install chromium`.

## Installation locale

```bash
git clone https://github.com/Romaindujardin/MAGE.git
cd MAGE
npm install
npm start
```

`npm install` installe les dépendances du serveur et de l'interface. Les modules Python des sidecars ne sont pas installés par npm.

### Ce que fait npm start

Le script lance deux processus en parallèle :

| Processus | Adresse | Rôle |
| :--- | :--- | :--- |
| Serveur Express | `http://127.0.0.1:3001` | API, SQLite, intégrations |
| Vite | `https://localhost:5173` | Interface et rechargement à chaud |

Vite utilise un certificat local auto-signé. Le navigateur affiche un avertissement de sécurité au premier accès. Acceptez le certificat ou installez le certificat local dans votre magasin de confiance.

### Démarrage séparé

Pour voir les logs de chaque processus dans deux terminaux :

```bash
npm run server
npm run dev
```

### Vérification

```bash
curl http://127.0.0.1:3001/api/health
```

La route doit répondre avec un état `ok`. La route `/api/mage/health` existe aussi, mais elle exige une session authentifiée.

## Configuration minimale

Créez un fichier `.env` à la racine si vous devez modifier les valeurs par défaut :

```bash
cp .env.example .env
```

Variables les plus utiles :

| Variable | Défaut | Rôle |
| :--- | :--- | :--- |
| `PORT` | `3001` | Port du serveur |
| `HOST` | `127.0.0.1` | Interface d'écoute |
| `APP_URL` | `http://localhost:3001` | URL publique, utilisée pour les callbacks |
| `AUTH_SETUP_TOKEN` | vide | Jeton de création de profil (16 caractères minimum) ; sinon un code temporaire est affiché dans les journaux au démarrage |
| `DATABASE_PATH` | `./mage.db` | Fichier SQLite |
| `BACKUP_DIR` | `./backups` | Dossier des sauvegardes |
| `MAGE_SECRET_KEY` | fichier local | Clé de chiffrement des secrets |

La liste complète est dans [Configuration](configuration.md).

## Premier lancement

1. Ouvrez `https://localhost:5173`.
2. L'écran de connexion propose de créer un profil si aucun profil n'existe.
3. Saisissez un nom de 1 à 64 caractères, lettres, chiffres, tiret ou souligné.
4. Choisissez un mot de passe de 8 à 128 caractères.
5. Saisissez le code d'installation : `AUTH_SETUP_TOKEN` s'il est défini (16 caractères minimum), sinon le code temporaire affiché au démarrage dans les journaux du serveur.

Le profil créé est le propriétaire des premiers comptes. Un second profil peut être ajouté depuis le sélecteur de profil de la barre latérale. La limite est de deux profils.

### Profils par défaut

Si la base contient déjà les profils historiques, les noms `Romain` et `Sophie` peuvent être proposés. Ils n'ont pas de mot de passe tant que celui-ci n'a pas été défini. Définissez un mot de passe avant toute exposition réseau.

## Enable Banking

Enable Banking est l'agrégateur PSD2 utilisé pour les banques européennes.

### 1. Créer l'application

1. Créez un compte sur le portail Enable Banking.
2. Créez une application de type personnel.
3. Générez une clé privée et téléchargez le fichier PEM.
4. Notez l'identifiant d'application.

### 2. Configurer le serveur

Ajoutez dans `.env` :

```bash
ENABLE_BANKING_APP_ID=votre-app-id
ENABLE_BANKING_PRIVATE_KEY_PATH=/chemin/absolu/vers/cle.pem
ENABLE_BANKING_REDIRECT_URI=https://votre-domaine/api/mage/connections/enable-banking/callback
```

L'URL de redirection doit être déclarée à l'identique dans Enable Banking. En local, elle peut pointer vers `http://localhost:3001`.

### 3. Connecter une banque

1. Ouvrez `Patrimoine > Connexions`.
2. Choisissez Enable Banking.
3. Recherchez votre banque.
4. Lancez l'autorisation et suivez le parcours de votre banque.
5. Au retour, l'application finalise la session et importe les comptes.

La configuration peut aussi se faire dans l'interface. Les valeurs enregistrées dans l'interface sont chiffrées et prévalent sur l'environnement.

## Sidecars bancaires

Les sidecars sont des outils Python qui reproduisent le parcours web de la banque. Ils sont facultatifs et fonctionnent soit en CLI local sur l'hôte, soit dans un conteneur Compose dédié par banque (profils `sidecar-bnp`, `sidecar-fortuneo`, `sidecar-bourso`, variables `<BANQUE>_SIDECAR_URL` et `<BANQUE>_SIDECAR_API_KEY`, aucun port publié). Ils ne tournent pas dans l'image Docker applicative. Voir [Déploiement](deployment.md#sidecars-bancaires-optionnel) pour le mode conteneurisé et ses clés API.

### BoursoBank

```bash
pipx install bourso-cli
bourso-cli --version
```

La version 0.5.3 ou supérieure est requise pour obtenir le solde de trésorerie réel. L'application refuse les versions antérieures pour ce calcul.

### BNP Paribas

Installez `bnp-direct` dans un environnement Python dédié, puis vérifiez que la commande est accessible dans le `PATH`.

### Fortuneo

Installez `fortuneo-sidecar` dans un environnement Python dédié. Le binaire doit être accessible dans le `PATH`.

### Détection

Le serveur cherche les binaires dans le `PATH`, puis dans les emplacements connus. Vous pouvez forcer un chemin :

```bash
BOURSO_CLI_PATH=/usr/local/bin/bourso-cli
BNP_DIRECT_PATH=/usr/local/bin/bnp-direct
FORTUNEO_SIDECAR_PATH=/usr/local/bin/fortuneo-sidecar
```

### Utilisation

1. Ouvrez `Patrimoine > Connexions`.
2. Sélectionnez la banque.
3. Saisissez les identifiants demandés.
4. Validez le second facteur : notification mobile BoursoBank, validation BNP, code SMS Fortuneo.
5. Lancez la synchronisation.

Les identifiants bancaires ne sont pas stockés. Les identifiants du sidecar sont chiffrés lorsque l'outil en a besoin. Voir [Banques](features/banques.md).

## Import CSV

Aucun script n'est nécessaire. Utilisez `Patrimoine > Comptes > Importer un CSV`.

Deux modes existent :

- **Positions** : lignes d'un compte d'investissement.
- **Transactions** : opérations d'un compte courant ou d'épargne.

Le format est détecté automatiquement : séparateur, décimales, format de date, encodage UTF-8 ou ISO-8859-1. Vous pouvez corriger le mapping avant validation.

## Docker

### Préparation

```bash
cp .env.production.example .env.production
cp .env.caddy.example .env.caddy
chmod 600 .env.production .env.caddy
```

Renseignez au minimum `.env.production` :

```bash
BASIC_AUTH_USER=admin
BASIC_AUTH_PASSWORD=mot-de-passe-long
AUTH_SETUP_TOKEN=jeton-de-32-caracteres-minimum
APP_URL=https://votre-domaine
REQUIRE_AUTH=true
```

Dans `.env.caddy`, définissez `APP_DOMAIN=votre-domaine` (sans `https://` ni slash final) et `CADDY_CONFIG=Caddyfile`. Pour un accès local sans domaine public avec l'autorité de certification interne, utilisez `CADDY_CONFIG=Caddyfile.internal` et une IP ou un nom DNS privé comme `APP_DOMAIN` (voir [Déploiement](deployment.md#sans-domaine-public--serveur-privé-avec-caddy-et-ca-interne)). Sans les deux `--env-file`, Compose ignorerait `.env.caddy` et Caddy prendrait les valeurs par défaut `mage.localhost` et `Caddyfile`.

### Démarrage HTTPS

```bash
npm run db:prepare-docker
docker compose --env-file .env.production --env-file .env.caddy --profile tls up -d --build
```

### Démarrage HTTP local

```bash
docker compose --env-file .env.production up -d --build
```

L'application est alors accessible sur `http://localhost:3001`.

### Données

Au démarrage, le service one-shot `data-permissions` attribue `data/` et `secrets/` à l'UID/GID 1000 utilisé par l'application et applique les modes `0700`/`0600`. Sur un montage réseau qui refuse `chown` (CIFS/SMB), montez-le avec `uid=1000,gid=1000`, corrigez les permissions côté serveur et définissez `SKIP_DATA_PERMISSIONS=true`. Le service `backup` crée une sauvegarde SQLite quotidienne dans `data/backups/` (intervalle `BACKUP_INTERVAL_HOURS`, 24 h par défaut) et applique `BACKUP_RETENTION_DAYS`.

Le volume Docker conserve :

```text
data/
├── mage.db
├── .mage-secret
├── .mage-session-secret
└── backups/
```

Ne supprimez pas ce volume : il contient vos données et les clés de déchiffrement.

Le guide complet est dans [Déploiement](deployment.md).

## Mise à jour

```bash
git pull
npm install
npm run build
```

Redémarrez ensuite le serveur. En Docker, la sauvegarde avant mise à jour est automatique :

```bash
git pull
scripts/compose-update.sh --build --env-file .env.production --env-file .env.caddy --profile tls
```

Le script sauvegarde la base, contrôle sa fraîcheur, puis récupère et relance la pile ; il s'arrête si la sauvegarde échoue. En local (hors Docker), créez une sauvegarde avant la mise à jour :

```bash
npm run db:backup
```

## Désinstallation

1. Arrêtez le serveur ou `docker compose down`.
2. Sauvegardez `mage.db` et le dossier `data/` si vous souhaitez conserver vos données.
3. Supprimez le dossier du projet.

La suppression du volume Docker efface définitivement la base et les clés. Les sauvegardes copiées ailleurs restent lisibles avec la base correspondante.

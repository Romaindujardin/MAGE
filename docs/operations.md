# Exploitation

Ce document décrit les opérations courantes d'une instance MAGE.

## Routine

### Chaque jour

- Vérifier que l'application répond.
- Vérifier la dernière synchronisation bancaire.
- Consulter les erreurs visibles dans `Patrimoine > Connexions`.

### Chaque semaine

- Lancer une sauvegarde.
- Vérifier l'espace disque.
- Contrôler les journaux de synchronisation.
- Mettre à jour les cours si nécessaire.

### Chaque mois

- Copier une sauvegarde hors site.
- Vérifier la restauration sur une copie de test.
- Vérifier les consentements bancaires proches de l'expiration.
- Contrôler les dépendances.

## Santé

### Endpoints

```bash
curl http://127.0.0.1:3001/api/health
curl http://127.0.0.1:3001/healthz
```

La route `/api/portfolio/health` existe aussi, mais elle exige une session.

Réponse attendue de `/api/health` :

```json
{
  "ok": true,
  "service": "portfolio-dashboard",
  "uptime": 3600,
  "static": true
}
```

### Docker

```bash
docker compose ps
docker compose logs --tail=100 app
docker inspect --format='{{json .State.Health}}' portfolio-dashboard-app-1
```

Le healthcheck appelle `/api/health` toutes les 30 secondes.

### Signes d'alerte

- `uptime` repart de zéro sans redémarrage prévu.
- Les synchronisations échouent en série.
- La base grossit anormalement.
- Le disque est presque plein.
- Les sauvegardes ne sont plus créées.

## Sauvegardes

### Manuelle

```bash
npm run db:backup
```

### Planifiée

Exemple de cron quotidien à 3 h :

```cron
0 3 * * * cd /opt/portfolio && /usr/bin/npm run db:backup >> /var/log/portfolio-backup.log 2>&1
```

Vérifiez que l'utilisateur du cron a accès au dossier et à `node`.

### Hors site

```bash
rsync -av backups/ backup-host:/sauvegardes/portfolio/
```

Chiffrez la destination. La base contient des secrets chiffrés et des données financières.

### Test de restauration

1. Copiez la base dans un environnement de test.
2. Lancez l'application sur un autre port.
3. Vérifiez la connexion.
4. Vérifiez la synthèse.
5. Supprimez l'environnement de test.

Ne testez jamais une restauration sur la base de production sans sauvegarde préalable.

## Mise à jour

### Locale

```bash
npm run db:backup
git pull
npm install
npm run test
npm run type-check
npm run build
```

Redémarrez ensuite le serveur.

### Docker

```bash
docker compose exec -e BACKUP_DIR=/app/data/backups app node scripts/backup-database.js
git pull
docker compose --profile tls up -d --build
```

### Après mise à jour

1. Vérifiez `/api/health`.
2. Ouvrez la synthèse.
3. Vérifiez une connexion bancaire.
4. Vérifiez les paramètres.
5. Consultez les logs pour les migrations.

### Retour arrière

1. Arrêtez l'application.
2. Restaurez la sauvegarde précédente.
3. Revenez au commit précédent.
4. Reconstruisez.
5. Redémarrez.

## Journaux

### Emplacements

| Contexte | Commande |
| :--- | :--- |
| Local | Sortie du terminal `npm start` |
| Docker | `docker compose logs -f app` |
| Caddy | `docker compose logs -f caddy` |
| Cron | Fichier de redirection |

### Niveau

Les logs sont des messages console. Il n'y a pas de rotation intégrée pour le serveur local. En Docker, configurez la rotation Docker si nécessaire.

### Recherche

```bash
docker compose logs app | grep -i "erreur"
docker compose logs app | grep -i "sync"
docker compose logs app | grep -i "csp"
```

Les logs ne doivent pas contenir de secrets. Si vous en voyez, traitez-le comme un incident.

## Disque

Surveillez :

- `portfolio.db` ;
- `portfolio.db-wal` ;
- `backups/` ;
- `data/` ;
- les images Docker ;
- les logs.

Le WAL peut grossir si le checkpoint échoue. Un redémarrage propre effectue un checkpoint. Une sauvegarde force aussi un checkpoint.

## Sidecars

### Vérifier la disponibilité

```bash
which bourso-cli
which bnp-direct
which fortuneo-sidecar
bourso-cli --version
```

### Mettre à jour

```bash
pipx upgrade bourso-cli
```

Pour les autres, suivez la méthode d'installation utilisée.

### Après mise à jour

- testez une synchronisation ;
- vérifiez les positions ;
- vérifiez le solde de trésorerie BoursoBank ;
- consultez les logs.

## Enable Banking

### Vérifier la configuration

`Patrimoine > Connexions` affiche :

- l'Application ID ;
- l'URL de retour ;
- l'état configuré.

### Consentements

Un consentement expiré doit être renouvelé. L'application affiche la date de fin. Un renouvellement crée une nouvelle session.

### Erreurs fréquentes

| Message | Cause |
| :--- | :--- |
| Configuration absente | Application ID ou clé manquante |
| URL de retour invalide | URL différente de celle du portail |
| Consentement expiré | Renouvellement nécessaire |
| Aucun compte | La banque n'a rien renvoyé ou les produits sont exclus |

## Sécurité opérationnelle

### Permissions

```bash
chmod 700 data backups
chmod 600 portfolio.db data/.portfolio-secret data/.portfolio-session-secret
```

### Exposition

- Gardez le port 3001 sur loopback.
- Utilisez HTTPS.
- Gardez HTTP Basic ou un proxy authentifiant.
- Ne partagez pas `.env.production`.
- Ne versionnez pas `data/`, `backups/` ou `secrets/`.

### Clés

- Une clé API compromise doit être révoquée chez le fournisseur.
- Une clé bancaire doit être changée chez la banque.
- Une session suspecte doit être invalidée en changeant le mot de passe.
- Une clé de chiffrement compromise impose de ressaisir tous les secrets.

## Incidents

### Application indisponible

1. Vérifiez le processus.
2. Vérifiez le port.
3. Vérifiez les logs.
4. Vérifiez le disque.
5. Vérifiez la base avec `PRAGMA integrity_check`.
6. Redémarrez.

### Base verrouillée

1. Arrêtez les autres instances.
2. Vérifiez qu'aucune restauration ne tourne.
3. Vérifiez l'espace disque.
4. Redémarrez.
5. Ne supprimez pas les fichiers WAL à chaud.

### Corruption

1. Arrêtez l'application.
2. Copiez la base corrompue pour analyse.
3. Restaurez la dernière sauvegarde valide.
4. Vérifiez l'intégrité.
5. Redémarrez.
6. Identifiez la cause : disque, arrêt brutal, restauration concurrente.

### Perte de la clé AES

Les données structurées restent lisibles. Les secrets ne le sont plus.

1. Définissez une nouvelle clé.
2. Redémarrez.
3. Ressaisissez les clés API.
4. Reconfigurez Enable Banking.
5. Reconnectez les sidecars si nécessaire.

### Fuite de données

1. Déconnectez l'instance.
2. Révoquez les clés API.
3. Changez les mots de passe des profils.
4. Changez les mots de passe bancaires si nécessaire.
5. Conservez les logs.
6. Prévenez les personnes concernées.
7. Analysez la cause avant de remettre en ligne.

## Supervision simple

### Script de contrôle

```bash
#!/usr/bin/env bash
set -e
curl -fsS http://127.0.0.1:3001/api/health > /dev/null
test -s portfolio.db
find backups -name 'portfolio-backup-*.db' -mtime -2 | grep -q .
echo "OK"
```

### Métriques utiles

- disponibilité HTTP ;
- âge de la dernière sauvegarde ;
- taille de la base ;
- dernière synchronisation par connexion ;
- nombre d'erreurs de synchronisation ;
- espace disque.

## Rétention

| Donnée | Durée |
| :--- | :--- |
| Sauvegardes locales | 30 jours par défaut |
| Relevés de solde | Permanents |
| Transactions | Permanentes |
| Journaux de synchronisation | Permanents |
| Tâches sidecar | 15 minutes en mémoire |
| Conversation IA | Navigateur, jusqu'à suppression |
| Cache de cours | 15 minutes |

Adaptez la rétention aux obligations qui vous concernent. L'application n'impose pas de durée légale.

## Changement de matériel

1. Sauvegardez la base et les clés.
2. Installez l'application sur la nouvelle machine.
3. Copiez la base et `data/.portfolio-secret`.
4. Copiez `.env.production` si nécessaire.
5. Testez localement.
6. Basculez le DNS ou le proxy.
7. Vérifiez les callbacks Enable Banking.
8. Conservez l'ancienne machine quelques jours.

## Checklist de mise en production

- [ ] HTTPS actif.
- [ ] `REQUIRE_AUTH=true`.
- [ ] `AUTH_SETUP_TOKEN` défini.
- [ ] `APP_URL` correct.
- [ ] URL de callback Enable Banking correcte.
- [ ] Port 3001 non exposé.
- [ ] Sauvegarde initiale créée.
- [ ] Restauration testée.
- [ ] Clé AES sauvegardée séparément.
- [ ] `CSP_MODE` choisi.
- [ ] Logs consultés.
- [ ] Healthcheck actif.
- [ ] Accès distant limité.

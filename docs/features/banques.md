# Connexions bancaires

Route : `/patrimoine?tab=connections`

Deux familles de connexion coexistent :

1. **Enable Banking** : agrégation PSD2 officielle, multi-banques, consentement renouvelable.
2. **Sidecars** : CLI Python locaux ou conteneurs dédiés par banque (profils Compose `sidecar-bnp`, `sidecar-fortuneo`, `sidecar-bourso`, API HTTP privée), avec un historique souvent plus complet.

Pour BoursoBank, BNP Paribas et Fortuneo, le sidecar est prioritaire lorsqu'il est disponible.

## Comparaison

| Critère | Enable Banking | Sidecar local ou conteneurisé |
| :--- | :--- | :--- |
| Type | API PSD2 | Automatisation du site bancaire |
| Banques | Nombreuses banques européennes | BoursoBank, BNP, Fortuneo |
| Historique initial | Environ 90 jours | Selon la banque et le CLI |
| PEA et compte-titres | Souvent exclus | Souvent couverts |
| Positions détaillées | Dépend de la banque | Bourso et Fortuneo oui, BNP non |
| Second facteur | Parcours de la banque | Mobile, validation forte ou SMS |
| Hébergement | Serveur distant | Machine locale ou conteneur Docker |
| Docker | Oui | Oui, conteneurs dédiés optionnels (`sidecar-*`) |

## Enable Banking

### Configuration

1. Créez une application dans le portail Enable Banking.
2. Téléchargez la clé privée PEM.
3. Dans `Patrimoine > Connexions`, saisissez :
   - l'Application ID ;
   - la clé privée PEM ;
   - l'URL de retour.
4. Enregistrez.

La configuration est globale à l'application. Seul un administrateur peut la modifier. Les administrateurs sont définis par `ADMIN_USERS` ou, par défaut, par le premier profil créé.

La clé PEM est chiffrée en AES-256-GCM dans `integration_settings`. Elle n'est jamais renvoyée au navigateur.

### URL de retour

L'URL doit être identique dans Enable Banking et dans l'application :

```text
${APP_URL}/api/mage/connections/enable-banking/callback
```

En local :

```text
https://localhost:5173/api/mage/connections/enable-banking/callback
```

En production :

```text
https://mage.example.com/api/mage/connections/enable-banking/callback
```

### Connecter une banque

1. Recherchez la banque par nom et pays.
2. Cliquez sur « Lier ».
3. Vous êtes redirigé vers la banque.
4. Authentifiez-vous et validez le consentement.
5. Au retour, l'application finalise la session et importe les comptes.

Si le retour ne se fait pas automatiquement, l'écran permet de coller l'URL de retour complète.

### Synchronisation

Une connexion active peut être synchronisée :

- manuellement, depuis sa ligne ;
- globalement, avec « Tout synchroniser » ;
- automatiquement à l'ouverture de certaines pages, selon le cache.

Le résultat contient :

- le nombre de comptes synchronisés ;
- le nombre de transactions importées ;
- les erreurs par compte ;
- un statut global.

### Statuts

| Statut | Signification |
| :--- | :--- |
| `pending` | Autorisation commencée, pas encore finalisée |
| `active` | Consentement valide, synchronisation possible |
| `expired` | Consentement expiré, reconnexion nécessaire |
| `error` | Dernière synchronisation en erreur |

### Consentement

Le consentement PSD2 a une durée limitée, souvent 90 jours. L'application affiche la date de fin. Après expiration, la connexion doit être renouvelée.

### Limites

- Certaines banques excluent le PEA, le compte-titres ou l'épargne salariale.
- L'historique initial est souvent limité à 90 jours.
- Les intitulés et catégories varient selon la banque.
- Une autorisation carte peut arriver avant la comptabilisation définitive.

## Sidecar BoursoBank

### Prérequis

```bash
pipx install bourso-cli
bourso-cli --version
```

Le CLI doit exposer la commande `summary`. Les versions récentes, à partir de 0.5.3, fournissent le cash réel et les positions dans le même appel. Avec une version plus ancienne, les comptes-titres restent en statut partiel : le cash est effacé et le solde global sert de repli.

### Connexion

1. Cliquez sur « Sidecar BoursoBank ».
2. Saisissez l'identifiant client et le mot de passe.
3. Indiquez le nombre de pages à parcourir.
4. Validez sur l'application mobile BoursoBank.
5. Attendez la fin de la tâche.

Le mot de passe est demandé à chaque synchronisation et n'est jamais stocké. L'identifiant client peut être mémorisé dans le coffre chiffré.

### Ce qui est récupéré

- comptes courants ;
- livrets ;
- PEA ;
- positions ;
- transactions ;
- soldes.

### Second facteur

La validation se fait sur le téléphone. Quand BoursoBank demande un scan, le QR code s'affiche dans la fenêtre de synchronisation : scannez-le avec l'application BoursoBank, puis validez. Un code MFA n'est pas demandé dans l'interface. La tâche attend la validation pendant 300 secondes par défaut.

### Annulation

Le bouton d'annulation arrête la tâche côté serveur. Si la banque a déjà répondu, le résultat peut encore être appliqué. L'interface vérifie l'état final avant de conclure.

### Statut partiel

Un résultat `partial` signifie que certains éléments ont échoué, souvent les positions. Les comptes et transactions déjà importés sont conservés. Un message indique la cause.

## Sidecar BNP Paribas

### Prérequis

Le binaire `bnp-direct` doit être disponible dans le `PATH` ou dans un emplacement connu. Vous pouvez forcer le chemin avec `BNP_CLI_PATH`.

### Connexion

1. Cliquez sur « Sidecar BNP ».
2. Saisissez le numéro client, 7 à 10 chiffres.
3. Saisissez le code secret, exactement 6 chiffres.
4. Validez la demande de validation forte.
5. Attendez la fin de la tâche.

Le code secret n'est jamais stocké. Le numéro client peut être mémorisé.

### Validation forte

Le CLI peut demander :

- un code de validation ;
- une action sur l'application BNP ;
- une confirmation supplémentaire.

L'interface relaie la demande et attend la réponse. Le délai par défaut est de 180 secondes.

### Positions

Le CLI BNP ne fournit pas de positions détaillées. Un PEA ou un compte-titres BNP est valorisé par son solde global. L'application l'indique dans les comptes concernés.

### Comptes exclus

Les comptes que le CLI ne renvoie pas ne sont pas créés. Vous pouvez les ajouter manuellement.

## Sidecar Fortuneo

### Prérequis

Le binaire `fortuneo-sidecar` doit être disponible. Vous pouvez forcer le chemin avec `FORTUNEO_CLI_PATH`.

### Connexion

1. Cliquez sur « Sidecar Fortuneo ».
2. Saisissez l'identifiant et le mot de passe.
3. Validez avec le code reçu par SMS.
4. Attendez la fin de la tâche.

Le mot de passe n'est jamais stocké. L'identifiant peut être mémorisé.

### Positions

Fortuneo peut fournir des positions. Une position sans ISIN ni ticker :

- conserve le prix fourni par le sidecar ;
- n'est pas rafraîchissable par Yahoo Finance ;
- est signalée dans l'interface.

### Code SMS

Le code est demandé dans la même session que la synchronisation. Le délai par défaut est de 180 secondes. Un code erroné peut être soumis à nouveau dans la limite du limiteur MFA.

## Priorité des sidecars

Lorsqu'une connexion Bourso, BNP ou Fortuneo existe :

- l'application propose le sidecar avant Enable Banking ;
- une synchronisation Enable Banking de la même banque est refusée avec le code `SIDECAR_PRIORITY` ;
- le sidecar devient la source de vérité pour les comptes de cette banque.

Cette priorité évite de mélanger deux sources pour un même compte.

## Tâches asynchrones

Les sidecars renvoient immédiatement un identifiant de tâche, avec le statut HTTP `202`.

Statuts possibles :

| Statut | Signification |
| :--- | :--- |
| `queued` | Tâche en attente |
| `running` | Tâche en cours |
| `mfa_required` | Validation BNP attendue |
| `otp_required` | Code SMS Fortuneo attendu |
| `success` | Synchronisation terminée |
| `partial` | Synchronisation partielle |
| `error` | Échec |
| `cancelled` | Tâche annulée |

Une seule tâche peut tourner par profil et par banque. Une seconde demande renvoie `409 JOB_ALREADY_RUNNING`.

Les tâches terminées sont conservées en mémoire pendant 15 minutes.

## Codes d'erreur utiles

| Code | Cause probable |
| :--- | :--- |
| `SIDECAR_PRIORITY` | Un sidecar gère déjà cette banque |
| `SIDECAR_CREDENTIALS_REQUIRED` | Mot de passe ou identifiant à saisir |
| `JOB_ALREADY_RUNNING` | Une synchronisation est déjà en cours |
| `JOB_NOT_FOUND` | Tâche expirée ou inconnue |
| `CUSTOMER_ID_REQUIRED` | Identifiant client manquant |
| `PASSWORD_REQUIRED` | Mot de passe manquant |
| `INVALID_CUSTOMER_ID` | Format de l'identifiant invalide |
| `BOURSO_ERROR` | Erreur du CLI BoursoBank |
| `BNP_SIDECAR_ERROR` | Erreur du CLI BNP |
| `FORTUNEO_SIDECAR_ERROR` | Erreur du CLI Fortuneo |
| `CREDENTIALS_REQUIRED` | Identifiants à fournir pour la synchronisation globale |

## Sécurité des identifiants

- Aucun mot de passe bancaire n'est enregistré.
- Les identifiants clients mémorisés sont chiffrés AES-256-GCM.
- Les codes MFA et OTP sont transmis par des fichiers privés éphémères ou stdin, jamais par argv.
- Les sorties des CLI sont nettoyées des secrets avant journalisation.
- Le dossier temporaire de chaque tâche est supprimé à la fin.

## Dépannage

### Le sidecar n'est pas détecté

```bash
which bourso-cli
which bnp-direct
which fortuneo-sidecar
```

Vérifiez le `PATH` du processus qui lance Node, pas seulement celui de votre terminal interactif.

### La validation mobile n'arrive pas

- Vérifiez que le téléphone est connecté.
- Relancez la synchronisation.
- Vérifiez que le compte n'est pas bloqué côté banque.
- Consultez les logs du serveur.

### Le solde Bourso est incomplet

- Mettez à jour `bourso-cli`.
- Vérifiez que la commande `summary` est disponible.
- Relancez une synchronisation complète.

### La connexion Enable Banking expire

Renouvelez le consentement depuis la ligne de connexion. L'ancienne session peut rester visible avec le statut `expired`.

### Les comptes disparaissent

Une synchronisation peut archiver les comptes absents si l'option est utilisée. Vérifiez les comptes archivés ou recréez-les manuellement. La déconnexion propose aussi d'archiver ou de conserver les comptes.

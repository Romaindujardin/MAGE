# Documentation MAGE

Cette documentation décrit l'application telle qu'elle fonctionne réellement. Elle ne suppose pas que le lecteur connaisse le code.

## Par où commencer

### Vous voulez utiliser l'application

1. [Installation](installation.md) : installer, démarrer et créer le premier profil.
2. [Configuration](configuration.md) : variables et réglages.
3. [Fonctionnalités](features/README.md) : comprendre chaque page.
4. [Dépannage](troubleshooting.md) : résoudre une erreur.

### Vous administrez une instance

1. [Déploiement](deployment.md) : VPS, Docker, HTTPS et accès distant.
2. [Sécurité](security.md) : comptes, secrets, sessions et exposition réseau.
3. [Exploitation](operations.md) : sauvegardes, supervision et mises à jour.
4. [Base de données](database.md) : schéma, sauvegarde et restauration.

### Vous développez ou reprenez le projet

1. [Architecture](architecture.md) : composants et flux.
2. [Développement](development.md) : scripts, tests et conventions.
3. [API HTTP](api.md) : contrat des routes.
4. [Serveur](../server/README.md) et [Interface](../src/README.md) : cartes du code.

### Vous cherchez une réponse précise

| Sujet | Document |
| :--- | :--- |
| Comptes, positions, transactions, immobilier, prêts | [Patrimoine](features/patrimoine.md) |
| Enable Banking, BoursoBank, BNP, Fortuneo | [Banques](features/banques.md) |
| Dépenses, revenus, répartition, règlement | [Budget](features/budget-tricount.md) |
| Plan d'épargne, poches, projection | [Épargne et stratégie](features/epargne-strategie.md) |
| Cours, ETF et crypto | [Marché et crypto](features/marche-crypto.md) |
| Conseiller Gemini, contexte, outils | [Assistant IA](features/assistant-ia.md) |
| Serveur MCP, portées, agent de gestion | [MCP et gestion par agent](features/mcp.md) |
| Profil, couleur, clés API, mot de passe | [Paramètres](features/parametres.md) |
| Synthèse et performance | [Tableau de bord](features/dashboard.md) |
| Routes HTTP | [API](api.md) |
| Tables SQLite et sauvegardes | [Base de données](database.md) |
| Erreurs courantes | [Dépannage](troubleshooting.md) |
| Données personnelles | [Confidentialité](privacy.md) |
| Cadre d'utilisation | [Conditions](terms.md) |
| Licence et droits d'usage | [LICENSE](../LICENSE) |

## Organisation des documents

```text
README.md                     Présentation générale et démarrage
LICENSE                       Apache 2.0 + Commons Clause
docs/
  README.md                   Cet index
  installation.md             Installation locale, Docker, sidecars
  configuration.md            Variables d'environnement et préférences
  architecture.md             Composants, flux et organisation
  security.md                 Authentification, secrets, menaces
  api.md                      Contrat HTTP
  database.md                 Schéma, sauvegardes, restauration
  operations.md               Runbook d'exploitation
  development.md              Développement et tests
  troubleshooting.md          Diagnostic
  deployment.md               Mise en production
  privacy.md                  Données personnelles
  terms.md                    Conditions d'utilisation
  features/
    README.md                 Index fonctionnel
    dashboard.md              Synthèse
    patrimoine.md             Comptes et actifs
    banques.md                Synchronisation bancaire
    budget-tricount.md        Budget du foyer
    epargne-strategie.md      Plan et suivi d'épargne
    marche-crypto.md          Marché et crypto
    assistant-ia.md           Conseiller Gemini
    parametres.md             Profil et sécurité
    mcp.md                    Serveur MCP et gestion par agent
server/README.md              Carte du backend
src/README.md                 Carte du frontend
branding/README.md            Identité visuelle et logos originaux
```

## Conventions de lecture

- Les montants sont affichés en euros par défaut. La devise de référence est configurable.
- « Profil » désigne un utilisateur de l'application. Deux profils au maximum sont autorisés.
- « Foyer » désigne l'ensemble des profils qui partagent des comptes ou un budget.
- « Sidecar » désigne un outil Python local qui interroge une banque à la place d'Enable Banking.
- « Position » désigne une ligne d'instrument financier dans un compte : action, ETF, fonds, obligation.
- « Poche » désigne une enveloppe de budget ou d'épargne.
- Les chemins de fichiers sont relatifs à la racine du dépôt.
- Les commandes sont exécutées depuis la racine du dépôt, sauf indication contraire.

## Exactitude et maintenance

Les documents décrivent le comportement observé dans le code de la branche `main`. Les chiffres de tests et de version peuvent évoluer. En cas de doute, la source de vérité reste le code et les tests, puis ce document est corrigé.

Les documents légaux sont [privacy.md](privacy.md) et [terms.md](terms.md). Ils ne constituent pas un avis juridique.

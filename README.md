# zero-mail — Assistant de gestion des mails AI-native

Prototype local d'une application personnelle de gestion des mails « AI-native » :
tableau de bord de priorisation, résumés IA, préparation de réponses et proposition
de créneaux de rendez-vous. Développé dans Mistral Vibe Desktop, avec une cible
d'hébergement sur VPS Docker à plus long terme (non implémentée à ce stade).

Les décisions d'architecture sont dans `docs/architecture.md` (D1 à D8) et le
découpage en lots dans `docs/plan-lots.md`. Les spécifications fonctionnelles
co-construites, avec leur statut de validation et leurs critères vérifiables, sont
dans `docs/specs-fonctionnelles.md` (lot 2).

## Stack choisie (prototype)

| Couche | Choix | Justification |
|---|---|---|
| App web locale | HTML/CSS/JS vanilla, **sans build ni dépendances npm** | Prototype : sans build, surface de sécurité minimale |
| Serveur local | Petit serveur Node.js **sans dépendances** (`scripts/serve.mjs`) | Une commande `node scripts/serve.mjs` |
| Stockage local | **SQLite** via `node:sqlite` natif (`%APPDATA%\zero-mail\zero-mail.db` sous Windows), mode WAL | Décision D1 : deux writers (skill + app), transactions, registre traçable, zéro dépendance npm |
| Accès aux données réelles | **Via l'agent/le skill Vibe** (connecteurs Gmail et Google Calendar), qui ingère en base | Décision D1/D6 : l'app ne se connecte à aucun service externe |
| IA (résumés, tri, brouillons) | Réalisée par l'agent Vibe (plan Pro), pas par l'app | Aucune clé API Mistral à gérer dans le prototype |
| Validation des actions | Action dashboard tracée dans le registre `decisions` (outbox), par niveau de risque | Décision D2 : validation explicite et auditable |
| Commandes D4 | « Actualiser les mails », « Réanalyser » et « Appliquer les décisions » après revue, sur demande explicite ; demandes ciblées surveillées par loop planifiée | Décision D4 : aucune exécution automatique sans demande |
| Cible long terme | Worker background, OAuth propres, Docker VPS, Postgres | Vision documentée, **non codée** |

## Traitement rapide des conversations

- Chaque ligne de la liste expose les actions contextuelles du type de conversation :
  traitement direct lorsque l’action est réversible, ou ouverture du formulaire adapté
  lorsqu’une saisie est indispensable (tâche, brouillon, ventilation manuelle).
- Le détail affiche d’abord l’objet, l’expéditeur, le résumé, le type, le thème,
  l’importance et les échéances utiles. Sa barre d’actions reste collante pendant la
  lecture et passe en bas de l’écran sur mobile.
- Les justifications, versions, métadonnées, pièces jointes, liens, corrections, REX,
  Calendar, brouillons et suivis sont repliés par défaut et se referment lors du
  changement de conversation.

Ces choix concernent uniquement la présentation : les boutons de liste et du détail
utilisent le même catalogue d’actions et créent les mêmes décisions D2, toujours
soumises à la revue D4. Aucun envoi ni aucune exécution distante automatique n’est ajouté.

## Décision d'architecture n°1 — comment l'app web accède aux données

**Choix retenu (D1/D6) : l'app web locale ne se connecte à rien. Elle lit une base
SQLite locale (`%APPDATA%\zero-mail\zero-mail.db` sous Windows, dossier XDG sinon,
`app/data/` en repli développement). Le skill Vibe ingère les données réelles
(Gmail/Calendar, résumés, priorités, créneaux) dans cette base ; l'app y écrit les
décisions de l'utilisateur, tracées dans `decisions` et exécutées côté Gmail par le
skill sur demande explicite. Calendar reste en lecture seule dans le MVP.**

Justification :
- Les connecteurs Gmail/Calendar appartiennent à l'agent Vibe : une app web lancée
  localement n'en hérite pas. Lui donner ses propres identifiants OAuth signifie
  gérer des secrets et des tokens — exclu par la contrainte « aucun secret dans
  le projet ».
- SQLite plutôt que des fichiers JSON bruts : deux processus écrivent (skill et
  app) ; SQLite apporte verrous, transactions et registre fiable, avec le module
  natif `node:sqlite` (zéro dépendance).
- L'agent ne tournant pas en continu, la synchro des décisions est **toujours
  déclenchée explicitement** (chat ou bouton + loop de surveillance), jamais
  automatique. La vision asynchrone pure arrivera avec la cible VPS.

Détail complet : `docs/architecture.md`.

## Arborescence

```
zero-mail/
├── README.md                  # ce fichier
├── LICENSE                    # licence Apache 2.0
├── VERSION                    # version SemVer courante (0.1.1-alpha)
├── package.json               # script de test, privé et sans dépendances
├── AGENTS.md                  # règles du projet pour les agents
├── .github/
│   └── workflows/
│       ├── ci.yml             # jobs test Ubuntu et Windows : node --test
│       └── release.yml        # artefacts vérifiés depuis un tag sur main
├── .vibe/
│   └── skills/
│       └── mail-assistant/    # skill Vibe : mails/calendar (lots 5 à 7)
│           ├── SKILL.md
│           └── export-format.md
├── app/                       # mini app web locale
│   ├── public/                # fichiers statiques servis
│   │   ├── assets/            # logo SVG, PNG et ICO générés
│   │   ├── proto/             # prototypes 00→08 validés (v7 + compléments)
│   │   ├── index.html         # application locale (lots 4 à 7)
│   │   └── app.css            # styles de l’application (lot 4)
│   ├── src/                   # code source de l'app (modules JS)
│   └── data/                  # repli développement, jamais commité
├── launcher/                  # source C# du launcher Windows x64
├── docs/
│   ├── architecture.md        # décisions D1–D8 (référence)
│   ├── plan-lots.md           # lots de développement et critères d'acceptation
│   ├── requetes-controle.md   # requêtes SQL de contrôle du socle (lot 1)
│   ├── specs-fonctionnelles.md # specs co-construites à cocher (lot 2)
│   ├── design.md              # style et prototypes d'écrans (lot 3)
│   ├── preuves-lot-4.md       # preuves et limites du lot 4
│   ├── preuves-lot-5.md       # preuves et limites du lot 5
│   ├── preuves-lot-6.md       # preuves et limites du lot 6
│   ├── preuves-lot-7.md       # preuves, 102/104 critères et limites du lot 7
│   ├── preuves-lot-8.md       # installation, launcher et assets
│   ├── test-plan.md           # matrice de tests et validations externes
│   └── versioning.md          # règles SemVer et processus de release
├── tests/                     # tests node:test et fixture jouet générée
├── logs/                      # repli développement des logs techniques (D3)
└── scripts/
    ├── install.mjs            # installation, migration et rollback
    ├── install.ps1            # bootstrap Windows avec contrôle SHA-256
    ├── generate-assets.mjs    # génération SVG, PNG et ICO sans dépendance
    ├── version.mjs            # lecture, contrôle et bump SemVer
    ├── serve.mjs              # serveur local sans dépendances, port 4319 (lot 4)
    ├── db.mjs                 # init/schéma/seed/migration SQLite (lots 1 et 4)
    ├── migration.mjs          # schéma cible D6 et migration v1 → v2 (lot 4)
    ├── migration-v3.mjs       # préparation des lots 5 et 6
    ├── migration-v4.mjs       # REX et résultats de demandes (lot 5)
    ├── migration-v5.mjs       # rétention, thèmes et écarts de synchro (lot 7)
    ├── ingest.mjs             # ingestion skill → SQLite (lots 5 et 7)
    ├── apply.mjs              # exécution D5 injectée par le skill (lot 6)
    ├── retention.mjs          # évaluation et purges confirmées (lot 7)
    └── security-log.mjs       # logs JSONL et rotation D3 (lot 7)
```

**État au 2026-12-24, après le lot 7 :** les lots 4 à 7 sont implémentés sur la branche
de la PR #14. Le socle couvre la migration v5, le serveur loopback, l'ingestion et le
cache versionné, les règles locales explicables, le REX, les décisions D2/D5 avec
adaptateurs injectés, les thèmes validés, les écarts de synchronisation, les purges et
la rotation des logs. **170 tests sont verts** et **102/104 critères SF sont cochés avec
preuve**. SF-055 et SF-056 restent explicitement ouvertes pour validation avec le
connecteur Gmail réel ; la revue visuelle et le presse-papiers réel restent manuels.
Les détails sont dans `docs/preuves-lot-7.md` et `docs/test-plan.md`. **Le lot 7 clôt
le socle fonctionnel.** Le lot 8 ajoute l'installation versionnée, le launcher Windows
et le logo ; ses preuves sont dans `docs/preuves-lot-8.md`. Les cases ne sont cochées
qu’avec une preuve : **un prototype ne coche aucun critère fonctionnel** (annexe B des specs).

**Portabilité Windows :** la CI exécute la suite sur Ubuntu (`test`) et Windows
(`test-windows`). Les tests fonctionnels restent actifs sous Windows ; cinq sous-tests
de modes POSIX sont explicitement ignorés et le test de symlink l'est seulement si
Windows refuse sa création. `chmodSync` ne configure pas des ACL Windows équivalentes :
la confidentialité contre les autres comptes Windows n'est pas garantie. Utiliser un
dossier du profil utilisateur déjà restreint ; ce renforcement reste à implémenter.
Ces limites sont détaillées dans `docs/test-plan.md` et ne cochent aucun critère SF.

**SF-104/D7 et l'amendement SF-066 sont validés utilisateur le 2026-12-24.** Le serveur
local restreint (loopback, `Host`/`Origin`, JSON, racines statiques et CSP) et la
migration avec timestamps UTC normalisés sont implémentés et testés. Leur validation
porte le référentiel à 104 cases, dont 102 sont cochées avec preuve à la fin du lot 7.

**Voir les prototypes :** ouvrir directement `app/public/proto/*.html` dans un
navigateur (fonctionne hors ligne). À partir du lot 4, `node scripts/serve.mjs`
les servira sur `http://localhost:4319/proto/`. **Aucun déploiement**, règle du
projet : « en ligne » signifie ici **localhost** uniquement.

## Installation Windows depuis une release

### 1. Vérifier les prérequis

- Windows x64, une connexion Internet et le .NET Framework 4.8 pour compiler le launcher.
- Node.js >= 22.23.3. Si Node est absent ou trop ancien, le bootstrap propose son
  installation ou sa mise à jour avec `winget` ; `-SkipNodeInstall` désactive cette étape.
- Pour une mise à jour, fermer zero-mail et sauvegarder le dossier `%APPDATA%\zero-mail`.

### 2. Télécharger et exécuter le bootstrap

Ouvrir PowerShell. Pour installer l’alpha corrective publiée, exécuter :

```powershell
$tag = 'v0.1.1-alpha'
$installer = "$env:TEMP\zero-mail-install.ps1"
Invoke-WebRequest -Uri "https://github.com/reboulip/zero-mail/releases/download/$tag/install.ps1" -OutFile $installer
& $installer -Version $tag
```

Pour une autre release, remplacer uniquement `$tag` par son nom, par exemple
`v0.1.2-alpha` ou `v1.0.0`. Le bootstrap télécharge `zero-mail-win-x64.zip` et son
empreinte SHA-256, refuse toute archive dont le hash diffère, puis lance
`scripts/install.mjs`.

Si la politique d'exécution bloque le bootstrap, le relire puis débloquer uniquement
ce fichier avant de le relancer :

```powershell
Unblock-File $installer
& $installer -Version $tag
```

### 3. Contrôler le résultat

L'installation et les mises à jour :

- copient l'application dans `%APPDATA%\zero-mail`, sans clone ni dépendance au dépôt ;
- créent ou migrent `%APPDATA%\zero-mail\zero-mail.db` avec sauvegarde, jamais de
  `reset`, et conservent trois sauvegardes des fichiers remplacés ;
- installent le skill dans `%USERPROFILE%\.vibe\skills\mail-assistant`, ou dans
  `$VIBE_HOME/skills/mail-assistant`, sans modifier la configuration Vibe ni les
  autres skills ;
- compilent `launcher\ZeroMailLauncher.exe` avec le logo intégré et créent le
  raccourci `zero-mail` dans le menu Démarrer ;
- arrêtent d'abord une instance lancée par le launcher et refusent de migrer une
  instance hors launcher encore active.

#### Emplacement et récupération des logs

Sous Windows, le launcher et le serveur écrivent `launcher.log`, `security.jsonl` et
les archives de rotation dans `%LOCALAPPDATA%\zero-mail\logs`, hors du profil
itinérant. Si `LOCALAPPDATA` est absent, le repli est
`%USERPROFILE%\AppData\Local\zero-mail\logs` ; si `USERPROFILE` est absent aussi,
le dossier `logs` de l'installation est utilisé. Hors Windows, le défaut reste
`logs/` à la racine du projet. Les surcharges `securityLogDir` et `--dir` restent
prioritaires. La base, les sauvegardes et les exports restent dans
`%APPDATA%\zero-mail`.

Les anciens logs de `%APPDATA%\zero-mail\logs` ne sont ni déplacés ni supprimés
automatiquement. Après avoir arrêté zero-mail, les copier manuellement vers le
nouvel emplacement pour les récupérer, ou les supprimer manuellement après
sauvegarde. La rotation sans `--dir` ne touche pas à cet ancien dossier.

### 4. Lancer et arrêter zero-mail

Pour épingler l'application, faire un clic droit sur **zero-mail** dans le menu
Démarrer puis **Épingler à la barre des tâches**. Le launcher démarre le serveur
loopback si nécessaire et ouvre `http://127.0.0.1:4319`. Le serveur reste disponible
après l'ouverture du navigateur ; pour arrêter uniquement celui qui a été lancé par
le launcher :

```powershell
& "$env:APPDATA\zero-mail\launcher\ZeroMailLauncher.exe" --stop
```

### Si le port 4319 est déjà occupé

Si `127.0.0.1:4319` est déjà occupé, le launcher rouvre une instance zero-mail saine
au lieu de lancer un second Node. Si le port appartient à un service qui ne répond pas
correctement, il affiche un conflit sans arrêter ce processus. Pour identifier son PID :

```powershell
$pidPort = Get-NetTCPConnection -LocalPort 4319 -State Listen |
  Select-Object -First 1 -ExpandProperty OwningProcess
Get-Process -Id $pidPort
```

Vérifier l’identité du processus avant de l’arrêter. Le CLI affiche également une erreur
courte en cas de collision survenant pendant le démarrage.

### Si l'agent du skill ne peut pas exécuter l'ingestion

L'erreur `bash: node: command not found` ne suffit pas à distinguer un `PATH`
réduit d'une interdiction de politique d'exécution ; `Permission denied` (code 126)
et l'impossibilité de lancer `cmd.exe` peuvent révéler ce blocage. Le shell de
**Vibe Work Desktop est limité aux opérations fichiers** : il ne peut pas exécuter
Node, PowerShell ou `cmd.exe`, et le parcours D4 y est donc incompatible tant qu'un
runtime autorisé n'est pas disponible.

Les lanceurs `scripts\run-ingest.ps1` et `scripts\run-ingest.cmd` compensent
uniquement un `PATH` réduit dans un shell qui autorise leur exécution. Ils ne sont
pas un contournement de Vibe Work Desktop. L'architecture cible retenue est un
connecteur local d'ingestion exécuté sur le PC dans un runtime autorisé, avec les
mêmes garde-fous D4/D5. En attendant, le skill doit s'arrêter explicitement sans
demander de commande manuelle, de base, d'archive ou de mails à joindre. Ne pas
arrêter `node.exe` : la coexistence avec l'app est gérée par WAL et `busy_timeout`.

## Commandes de lancement

Prérequis : Node.js >= 22.23.3 avec `node:sqlite` natif (CI Ubuntu et Windows sur v26).
Aucune dépendance à installer. Les bases neuves sont en v5 ; une base v1 à v4 existante se
migre avec `node scripts/db.mjs migrate` avant de lancer le serveur.

```bash
# Initialiser le schéma courant sans données de démo
node scripts/db.mjs init

# Ajouter le jeu de démo sur une base vide
node scripts/db.mjs init --demo

# Migrer une base v1 à v4 existante, avec sauvegarde et rapport (lots 4 à 7)
node scripts/db.mjs migrate

# Vérifier la base en lecture seule (détail : docs/requetes-controle.md)
node scripts/db.mjs check

# Réinitialiser après sauvegarde horodatée ; ajouter --demo pour recréer la démo
node scripts/db.mjs reset --yes

# Vérifier la version SemVer
node scripts/version.mjs check

# Lancer tous les tests, au choix
node --test
npm test

# Lister les demandes D4 sans les exécuter ni afficher leur charge
node scripts/ingest.mjs --list-requests

# Traiter une demande confirmée puis supprimer le staging avec un rapport de nettoyage
node scripts/ingest.mjs --request ID --input /chemin/vers/export-ID.json

# Évaluer les rétentions ou purger une catégorie avec confirmation explicite
node scripts/retention.mjs evaluate
node scripts/retention.mjs purge --category cache --confirm

# Tourner les logs techniques sans journaliser les charges ou secrets
node scripts/security-log.mjs rotate
node scripts/security-log.mjs rotate --dir /chemin/vers/logs

# Lancer le serveur local sur http://localhost:4319 (loopback uniquement)
node scripts/serve.mjs
```

`--list-requests` limite la sortie aux identifiants, type, scope, statut, dates et
rapport, sans `payload` ni `payload_json`. Après `--request ... --input ...`, le
staging est supprimé même si le traitement échoue ; `staging.deleted` est conservé
dans le rapport et toute erreur `Suppression du staging impossible` est affichée.

Sans option `--db`, les scripts utilisent `%APPDATA%\zero-mail\zero-mail.db` sous
Windows, `$XDG_DATA_HOME/zero-mail/zero-mail.db` si cette variable est définie, puis
`app/data/zero-mail.db` en repli. Les tests passent toujours des chemins temporaires
explicites. La seule fixture jouet est générée par `tests/fixtures/toy-db.mjs` ; aucune
base SQLite n'est versionnée.

La démo n’est ajoutée que sur demande explicite avec `--demo`. Les bases neuves sont
créées directement en version 5. Une base v1 à v4 existante doit être migrée avec `migrate`,
qui crée une sauvegarde horodatée et un rapport JSON dans le dossier de la base, sans
`reset` ni appel distant. L’initialisation et la migration sont atomiques.
`check` ouvre la base en lecture seule et ne crée aucun fichier si le chemin n’existe pas.

Sans `--yes`, `reset` affiche les volumes présents, ne modifie rien et sort en erreur.
Avec `--yes`, une sauvegarde horodatée est créée par `VACUUM INTO` dans le dossier de
la base avant suppression. Les bases, sauvegardes et exports sont exclus du commit par
`.gitignore`, tout comme le contenu du repli `app/data/` sauf `.gitkeep` ;
sur POSIX, les bases et sauvegardes sont créées avec des permissions restreintes
(`600`, dossier `700`). Sous Windows, ces modes ne constituent pas une ACL privée :
voir la limite documentée dans `docs/test-plan.md`.

L’application est disponible sur http://localhost:4319 et les prototypes sur
http://localhost:4319/proto/. Le serveur écoute uniquement sur `127.0.0.1` ; rien
n’est déployé.

## Conventions du dépôt

- Visibilité cible : dépôt **public**, sous licence **Apache License 2.0**
  (`LICENSE`). Tant que la visibilité effective n'est pas confirmée, ne pas publier
  le dépôt. Les données personnelles, les secrets et les fichiers locaux exclus par
  `.gitignore` ne doivent jamais être publiés.
- `main` est la branche stable ; `develop` est la branche d'intégration.
- Les branches de travail utilisent `feat/`, `fix/`, `hotfix/` ou `maint/` et partent
  de `develop`. Les changements passent par une PR vers `develop`, puis par une PR de
  `develop` vers `main` après validation.
- La CI (`.github/workflows/ci.yml`) exécute `node scripts/version.mjs check` puis
  `node --test` sur Ubuntu (`test`) et Windows (`test-windows`). La règle cible pour
  `main` est une PR avec ces deux checks stricts ; force-pushs et suppressions seront
  interdits une fois la protection appliquée.
- La release (`.github/workflows/release.yml`) ne part que d'un tag `vX.Y.Z` ou
  `vX.Y.Z-alpha` dont le commit est ancêtre de `main`. Elle rejoue les tests et publie
  l'archive Windows, son SHA-256 et le bootstrap ; une alpha est marquée **pré-release**
  et aucun service n'est déployé.
- Versionnement **SemVer** stable `X.Y.Z` ou alpha `X.Y.Z-alpha` : `VERSION` est la
  source unique, les tags correspondent sur `main`, et les bumps stables sont manuels
  sur `develop`. Détails : `docs/versioning.md`.
- Le détail des règles pour les agents Vibe est dans `AGENTS.md`.

## Cas d'usage prioritaires (prototype)

1. Résumer et trier toutes les conversations de l'inbox, lues et non lues
   (priorisation, classification et étiquetage selon les règles validées).
2. Préparer des brouillons ou réponses — **aucun envoi de mail n'est possible depuis
   le prototype, même avec une double validation**.
3. Proposer des créneaux à partir de Google Calendar en lecture seule, sans créer
   d'événement ni envoyer d'invitation dans le MVP.
4. Plus tard : documents OneDrive (aucun connecteur disponible ; piste : dossier
   local synchronisé ou évolution vers Microsoft Graph).

## Vision long terme (documentée, non implémentée)

- Worker en arrière-plan dans un conteneur Docker sur VPS, app accessible depuis
  un téléphone : la synchro devient réellement asynchrone.
- Consommation de l'API Mistral (compte avec facturation pay-as-you-go).
- Identifiants OAuth propres : Google (Gmail/Calendar), Microsoft Graph (OneDrive).
- Postgres remplace SQLite dans le conteneur.

## Contraintes du projet

- Travail dans Vibe Desktop ; pas de CLI Mistral intégré.
- Aucune clé ni secret stocké dans le projet.
- Plan Mistral personnel « Pro » ; pas de déploiement hosté Mistral Apps.
- Rien n'est déployé ; aucun réglage de Vibe n'est modifié.
- Développement par lots validés un à un : `docs/plan-lots.md`.

# zero-mail — Assistant de gestion des mails AI-native

Prototype local d'une application personnelle de gestion des mails « AI-native » :
tableau de bord de priorisation, résumés IA, préparation de réponses et proposition
de créneaux de rendez-vous. Développé dans Mistral Vibe Desktop, avec une cible
d'hébergement sur VPS Docker à plus long terme (non implémentée à ce stade).

Les décisions d'architecture sont dans `docs/architecture.md` (D1 à D6) et le
découpage en lots dans `docs/plan-lots.md`.

## Stack choisie (prototype)

| Couche | Choix | Justification |
|---|---|---|
| App web locale | HTML/CSS/JS vanilla, **sans build ni dépendances npm** | Prototype : zéro installation, zéro surface de sécurité |
| Serveur local | Petit serveur Node.js **sans dépendances** (`scripts/serve.mjs`) | Une commande `node scripts/serve.mjs` |
| Stockage local | **SQLite** via `node:sqlite` natif (`app/data/zero-mail.db`), mode WAL | Décision D1 : deux writers (skill + app), transactions, registre traçable, zéro dépendance |
| Accès aux données réelles | **Via l'agent/le skill Vibe** (connecteurs Gmail et Google Calendar), qui ingère en base | Décision D1/D6 : l'app ne se connecte à aucun service externe |
| IA (résumés, tri, brouillons) | Réalisée par l'agent Vibe (plan Pro), pas par l'app | Aucune clé API Mistral à gérer dans le prototype |
| Validation des actions | Action dashboard tracée dans le registre `decisions` (outbox), par niveau de risque | Décision D2 : validation explicite et auditable |
| Synchro des décisions | Sur demande dans le chat ou bouton « Synchroniser » surveillé par loop planifiée | Décision D4 : aucune exécution automatique |
| Cible long terme | Worker background, OAuth propres, Docker VPS, Postgres | Vision documentée, **non codée** |

## Décision d'architecture n°1 — comment l'app web accède aux données

**Choix retenu (D1/D6) : l'app web locale ne se connecte à rien. Elle lit une base
SQLite locale (`app/data/zero-mail.db`). Le skill Vibe ingère les données réelles
(Gmail/Calendar, résumés, priorités, créneaux) dans cette base ; l'app y écrit les
décisions de l'utilisateur, qui sont tracées dans le registre `decisions` et
exécutées côté Gmail/Calendar par le skill sur demande explicite.**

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
├── AGENTS.md                  # règles du projet pour les agents
├── .vibe/
│   └── skills/
│       └── mail-assistant/    # skill Vibe : mails/calendar (aligné au lot 5)
│           ├── SKILL.md
│           └── export-format.md
├── app/                       # mini app web locale
│   ├── public/                # fichiers statiques servis
│   ├── src/                   # code source de l'app (modules JS)
│   └── data/                  # zero-mail.db (SQLite) + staging JSON jetable
├── docs/
│   ├── architecture.md        # décisions D1–D6 (référence)
│   ├── plan-lots.md           # lots de développement et critères d'acceptation
│   ├── requetes-controle.md   # requêtes SQL de contrôle du socle (lot 1)
│   ├── specs-fonctionnelles.md # specs co-construites à cocher (lot 2)
│   └── design.md              # style et prototypes d'écrans (lot 3)
├── tests/                     # tests automatisés node:test (lot 1 : db.test.mjs)
├── logs/                      # logs techniques avec purge/rotation (D3)
└── scripts/
    ├── serve.mjs              # serveur local sans dépendances, port 4319 (lot 4)
    ├── db.mjs                 # init/schéma/seed SQLite (lot 1)
    └── ingest.mjs             # ingestion skill → SQLite (lot 5)
```

## Commandes de lancement

Prérequis : Node.js récent avec `node:sqlite` natif (validé sur v26). Aucune
dépendance à installer.

```bash
# Initialiser la base et les données de démo (lot 1)
node scripts/db.mjs init

# Vérifier la base : requêtes de contrôle (détail : docs/requetes-controle.md)
node scripts/db.mjs check

# Réinitialiser la base (schéma + démo, efface l'existant)
node scripts/db.mjs reset

# Lancer les tests du socle SQLite (lot 1)
node --test tests/

# Lancer l'app locale sur http://localhost:4319
node scripts/serve.mjs
```

Ouvrir ensuite http://localhost:4319 dans le navigateur (ou un onglet Browser
de Vibe Desktop).

## Cas d'usage prioritaires (prototype)

1. Résumer et trier les mails non lus (priorisation, étiquetage proposé).
2. Préparer des brouillons ou réponses — **aucun envoi sans validation explicite
   double, et l'envoi reste hors scope du prototype**.
3. Proposer des créneaux de rendez-vous à partir de Google Calendar.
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

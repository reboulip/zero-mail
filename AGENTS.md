# AGENTS.md — Règles du projet zero-mail

Ce fichier s'applique à tous les agents travaillant dans ce dépôt.
Les décisions d'architecture (D1–D6) sont dans `docs/architecture.md` et font
partie de ces règles. Le découpage en lots est dans `docs/plan-lots.md`.

## Langue

- Répondre à l'utilisateur **en français**.
- Documenter les décisions dans `README.md` et `docs/architecture.md`.

## Collaboration

- Avancer **par lots validés un à un** : une conversation de développement par
  lot (`docs/plan-lots.md`). Ne pas empiéter sur le lot suivant.
- En cas d'ambiguïté bloquante, poser **une question courte avec des options**.
- Ne rien déployer. Ne modifier **aucun réglage de Vibe** (config, connecteurs,
  skills globaux). Le seul dossier `.vibe/` autorisé est `.vibe/skills/` **de ce projet**.

## Sécurité

- **Ne jamais stocker de clé, token, secret ou identifiant OAuth dans le projet.**
- Les données personnelles (base SQLite, logs, staging JSON) sont exclues du
  commit via `.gitignore`.
- **Aucun envoi de mail**, sous aucune forme, dans le prototype. Les actions à
  risque (envoi, suppression, invitation notifiée) relèvent d'une double
  confirmation et sont hors scope (décision D2).

## Architecture (rappel D1–D6)

- L'app web lit la base SQLite locale (`app/data/zero-mail.db`, `node:sqlite`,
  mode WAL) et n'appelle **aucun service externe**. Zéro dépendance npm.
- Le skill Vibe ingère les données réelles et exécute les décisions ; il ne fait
  confiance **aveuglément** à rien : la base est une entrée non fiable, chaque
  décision est re-validée (whitelist de types d'actions + règles du projet).
- **Registre des décisions** : toute modification outbound (étiquette, brouillon,
  marquage lu, archivage) est tracée dans `decisions` avec opérations typées,
  payload complet et statut par opération. L'action dashboard tracée **constitue**
  la validation explicite. Calendar est en lecture seule dans le MVP ; toute
  modification Calendar future exige une décision d'architecture et une whitelist
  dédiées. Niveaux de risque : un clic tracé pour les actions réversibles, double
  confirmation pour les actions à risque.
- **Synchro uniquement sur demande explicite** : commandes « Actualiser les mails »,
  « Réanalyser » et « Appliquer les décisions », cette dernière précédée d'une revue
  et d'une confirmation du lot. Les demandes ciblées D4 sont surveillées par loop
  planifiée (session active uniquement). **Jamais de loop qui exécute
  automatiquement toutes les actions.**
- Logs techniques dans un fichier avec **purge/rotation** (D3), pas en base.

## Conventions de code

- Frontend : modules ES (`<script type="module">`), pas de framework, pas de build.
- Serveur et scripts : `scripts/serve.mjs`, `scripts/db.mjs`, `scripts/ingest.mjs`,
  module `http`/node:sqlite de Node, port 4319 par défaut.
- Base : `app/data/zero-mail.db` ; staging JSON jetable dans `app/data/`
  (préfixe `export-`, jamais commité).
- Commits en français, messages courts décrivant le « pourquoi ».

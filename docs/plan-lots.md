# Plan des lots — zero-mail

Découpage en lots de développement. **Un lot = une conversation de développement
dédiée**, validée avant de passer au suivant. La phase 0 (architecture et
cadrage) est traitée dans la session de cadrage, pas dans un lot de dev.

Le lot « data » est séparé de l'app. L'app est découpée en trois lots :
spécifications fonctionnelles (co-construites, à cocher), design graphique,
puis développement en TDD.

## Phase 0 — Architecture & cadrage (session de cadrage, terminée)

- Arborescence, README, AGENTS.md.
- Décisions d'architecture D1 à D6 enregistrées dans `docs/architecture.md`.
- Présent plan des lots validé.

## Lot 1 — Data & socle SQLite (sans l'app)

- **Objectif** : la base locale est prête, peuplée de données de démo, vérifiable
  en SQL pur. Aucun serveur web à ce stade.
- Livrables : `scripts/db.mjs` (init, schéma D6, seed de démo, reset), base
  `app/data/zero-mail.db` générée, requêtes SQL de contrôle documentées.
- Dépendances : phase 0.
- Critère d'acceptation : `node scripts/db.mjs init` crée la base avec le schéma
  D6 et le jeu de démo ; les requêtes de contrôle retournent les résultats
  attendus.

## Lot 2 — Spécifications fonctionnelles de l'app

- **Objectif** : transformer les intentions détaillées de l'utilisateur en
  spécifications fonctionnelles **co-construites**, avec des critères
  **cochables et vérifiables** qui serviront de référentiel aux lots 3 et 4.
- Déroulement : l'utilisateur écrit ses intentions détaillées ; nous rédigeons
  ensemble `docs/specs-fonctionnelles.md` ; chaque spécification porte un
  critère de vérification à cocher ; chaque section est validée explicitement
  avant de passer à la suivante.
- Livrables : `docs/specs-fonctionnelles.md` (écrans, parcours utilisateurs,
  règles de validation D2 intégrées, critères cochables).
- Dépendances : phase 0 (indépendant du lot 1, peut être mené en parallèle).
- Critère d'acceptation : toutes les spécifications sont validées par
  l'utilisateur ; chaque critère est formulé de façon testable.

## Lot 3 — Design graphique général

- **Objectif** : fixer le style visuel et prototyper les écrans **avant** le
  développement.
- Livrables : `docs/design.md` (palette, typographie, composants, principes
  d'ergonomie), prototypes statiques jetables des écrans (HTML/CSS), validés
  écran par écran avec l'utilisateur.
- Dépendances : lot 2.
- Critère d'acceptation : chaque écran des spécifications a un prototype validé ;
  le style est documenté et directement réutilisable par le lot 4.

## Lot 4 — Développement de l'app (TDD)

- **Objectif** : implémenter l'app selon les spécifications (lot 2) et le design
  (lot 3), **en TDD** : les tests sont écrits avant le code.
- Livrables : `scripts/serve.mjs`, frontend (`app/public/`, `app/src/`), tests
  automatisés, lecture des données depuis la base du lot 1.
- Dépendances : lots 1, 2 et 3.
- Critère d'acceptation : chaque critère cochable des spécifications est coché,
  adossé à un test automatisé ou à une vérification manuelle documentée ; tous
  les tests sont verts.

## Lot 5 — Ingestion par le skill

- **Objectif** : le skill Vibe alimente la base avec les données réelles.
- Livrables : SKILL.md aligné sur D1–D6 (ingestion SQLite au lieu des exports
  JSON finaux), `scripts/ingest.mjs`, assainissement des données avant écriture.
- Dépendances : lots 1 et 4.
- Critère d'acceptation : sur demande « rafraîchis le dashboard », le skill met
  à jour `mails` / `calendar_events` / `proposed_slots` et l'app les affiche.

## Lot 6 — Registre des décisions & boucle de validation

- **Objectif** : les actions du dashboard sont tracées et exécutées côté
  Gmail/Calendar sur demande explicite.
- Livrables : boutons d'action dans l'app avec niveaux de validation (D2),
  écriture dans `decisions`, bouton « Synchroniser » + drapeau `sync_requested`,
  loop planifiée de surveillance (D4), consommation des décisions `pending` par
  le skill avec whitelist de sécurité (D5), statuts visibles dans l'app.
- Dépendances : lots 4 et 5.
- Critère d'acceptation : une décision prise dans le dashboard est tracée,
  exécutée uniquement sur trigger explicite, et son résultat (id distant Gmail)
  est visible dans l'app. **Aucun envoi de mail possible.**

## Lot 7 — Durcissement

- **Objectif** : robustesse, sécurité et documentation finale.
- Livrables : `docs/test-plan.md`, tests d'idempotence et de reprise après crash,
  purge/rotation des logs (D3), assainissement vérifié, README finalisé,
  toutes les cases des spécifications cochées.
- Dépendances : lot 6.
- Critère d'acceptation : tous les tests du plan passent ; les logs sont purgés
  automatiquement ; aucune donnée personnelle n'est commitable.

## Vision long terme (hors prototype, non codée)

Worker background + OAuth propres + Docker sur VPS + Postgres + API Mistral.
See `docs/architecture.md`, section « Vision long terme ».

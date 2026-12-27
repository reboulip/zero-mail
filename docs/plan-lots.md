# Plan des lots — zero-mail

Découpage en lots de développement. **Un lot = une conversation de développement
dédiée**, validée avant de passer au suivant. La phase 0 (architecture et
cadrage) est traitée dans la session de cadrage, pas dans un lot de dev.

Le lot « data » est séparé de l'app. L'app est découpée en trois lots :
spécifications fonctionnelles (co-construites, à cocher), design graphique,
puis développement en TDD.

## Phase 0 — Architecture & cadrage (session de cadrage, terminée)

- Arborescence, README, AGENTS.md.
- Décisions d'architecture D1 à D7 enregistrées dans `docs/architecture.md`.
- Présent plan des lots validé.

## Lot 1 — Data & socle SQLite (sans l'app)

- **Objectif** : la base locale est prête et vérifiable en SQL pur, avec un jeu de
  démo explicitement demandé. Aucun serveur web à ce stade.
- Livrables : `scripts/db.mjs` (init atomique, schéma physique initial versionné du
  lot 1, seed de démo sur `--demo`, reset confirmé avec sauvegarde), base
  `app/data/zero-mail.db` générée, requêtes SQL de contrôle documentées en lecture seule.
- Dépendances : phase 0.
- Critère d'acceptation : `node scripts/db.mjs init` crée le schéma sans démo et
  `node scripts/db.mjs init --demo` ajoute le jeu sur une base vide ; les requêtes de
  contrôle retournent les résultats attendus sans créer de base manquante. `reset`
  sans `--yes` ne modifie rien ; avec `--yes`, il sauvegarde avant de recréer.

## Lot 2 — Spécifications fonctionnelles de l'app

**Statut : terminé — acceptation globale de l'utilisateur obtenue après revues de cohérence.**

- **Objectif** : transformer les intentions détaillées de l'utilisateur en
  spécifications fonctionnelles **co-construites**, avec des critères
  **cochables et vérifiables** qui serviront de référentiel aux lots 3 à 7.
- Déroulement : l'utilisateur écrit ses intentions détaillées ; nous rédigeons
  ensemble `docs/specs-fonctionnelles.md` ; chaque spécification porte un
  critère de vérification à cocher ; chaque section est validée explicitement
  avant de passer à la suivante.
- Livrables : `docs/specs-fonctionnelles.md` (écrans, parcours utilisateurs,
  règles de validation D2 intégrées, critères cochables, mapping de migration en
  annexe A et répartition des preuves en annexe B).
- Dépendances : phase 0 (indépendant du lot 1, peut être mené en parallèle).
- Critère d'acceptation : toutes les spécifications sont validées par
  l'utilisateur ; chaque critère est formulé de façon testable.

## Lot 3 — Design graphique général

**Statut : terminé — D-01→D-13 validées le 2026-12-23, D-14 et D-15 validées le
2026-12-24.** Prototypes 00→08 validés, `docs/design.md` finalisé (D-01→D-15), specs
SF-098→101 amendées (agenda personnel : durées larges, lieu, chevauchements signalés).
La v7 et les neuf compléments du ticket #9 sont validés ; le libellé « Marquer comme
phishing manqué — retour local » lève l'ambiguïté avec un signalement Gmail.

- **Objectif** : fixer le style visuel et prototyper les écrans **avant** le
  développement.
- Livrables : `docs/design.md` (palette, typographie, composants, principes
  d'ergonomie), prototypes statiques jetables des écrans (HTML/CSS), validés
  écran par écran avec l'utilisateur.
- Dépendances : lot 2.
- Critère d'acceptation : chaque écran des spécifications a un prototype validé ;
  le style est documenté et directement réutilisable par le lot 4.

## Lot 4 — Développement de l'app et migration D6 (TDD)

**Statut : implémentation terminée — migration, serveur sécurisé et frontend local documentés dans `docs/preuves-lot-4.md` ; 95 tests verts. Revue visuelle utilisateur à planifier.**

- **Objectif** : implémenter l'app selon les spécifications (lot 2) et le design
  (lot 3), **en TDD**, et migrer le socle initial vers le contrat logique D6 sans
  réinitialisation.
- Livrables : `scripts/serve.mjs`, frontend (`app/public/`, `app/src/`), tests
  automatisés, migration versionnée de `scripts/db.mjs` avec sauvegarde locale,
  rapport et mapping de l'annexe A des spécifications, lecture de la base migrée.
- Dépendances : lots 1, 2 et 3, SF-104/D7 et l'amendement SF-066, validés le
  2026-12-24.
- Critère d'acceptation : les critères côté app sont cochés avec test automatisé ou
  vérification manuelle documentée ; SF-066 et les tests de migration, y compris
  conflits, sauvegarde et absence de rejeu distant, sont verts. Les tests HTTP de
  SF-104 refusent `Host`/`Origin` étrangers, contenu non JSON et traversal vers
  `app/data/`, et vérifient l'écoute loopback et la CSP. `sync_requested` est préservé
  sans activer de demande d'application sortante. Les critères qui dépendent du skill
  ou d'actions distantes restent ouverts pour les lots 5 et 6.

## Lot 5 — Ingestion, traitements IA et lectures Calendar par le skill

**Statut : implémentation locale terminée — 116 tests verts et preuves dans `docs/preuves-lot-5.md`. Les validations avec de vrais connecteurs, la revue visuelle et quelques critères explicitement listés restent ouverts.**

- **Objectif** : le skill Vibe alimente la base migrée avec les données réelles et
  exécute les traitements locaux et lectures ciblées spécifiés.
- Livrables : SKILL.md aligné sur D1–D7 et les spécifications (SQLite au lieu des
  exports JSON finaux), `scripts/ingest.mjs` avec normalisation UTC via `toUtcIso()`,
  cache versionné, classification et thèmes, collecte REX avec rapport et propositions appliquées uniquement après
  validation explicite et avec annulation possible, assainissement, aperçu ciblé de
  pièces jointes, calcul déterministe de disponibilités Calendar et demandes D4 de
  lecture ou traitements locaux. Le trigger sortant legacy reste inchangé à ce lot.
- Dépendances : lots 1 et 4.
- Critère d'acceptation : sur « Actualiser les mails », « Réanalyser », aperçu
  autorisé ou « Proposer des créneaux », le skill met à jour les entités logiques et
  l'app les affiche ; un cache inchangé ne déclenche aucun LLM ; les critères du lot
  5 sont cochés avec preuve. Aucune ingestion ou lecture ne pose de label, n'archive,
  ne crée de brouillon ou d'événement, et aucune proposition REX n'est appliquée
  sans validation explicite.

## Lot 6 — Registre des décisions & boucle de validation

**Statut : implémentation locale terminée — 138 tests verts avec adaptateurs factices et preuves dans `docs/preuves-lot-6.md`. Aucun appel Gmail/Calendar réel ; la validation connecteur et la revue visuelle restent à planifier.**

- **Objectif** : les actions du dashboard sont tracées puis exécutées côté Gmail
  sur demande explicite, après revue ; Calendar reste en lecture seule.
- Livrables : boutons d'action avec niveaux de validation (D2), opérations typées
  dans `decisions`, « Appliquer les décisions » avec revue SF-082, demandes D4 et
  loop planifiée, bascule explicite de `sync_requested` vers les `requests`
  d'application avec revue du legacy et test d'absence de double mécanisme,
  consommation des décisions `pending` avec whitelist D5, reprise idempotente,
  actions inverses, `projection_gaps`, historique et statuts visibles.
- Dépendances : lots 4 et 5.
- Critère d'acceptation : une décision est tracée, revue et confirmée avant
  exécution sur trigger explicite ; les résultats et ids distants sont visibles par
  opération et une reprise ne duplique rien. La bascule ne laisse aucun double
  trigger actif et un gap de label reste distinct d'un échec et d'un rejeu
  automatique ; l'unicité décision + mapping est testée, y compris après nouvel
  essai. Les critères du lot 6 sont cochés avec preuve. **Aucun envoi de mail
  ni modification Calendar n'est possible.**

## Lot 7 — Durcissement

**Statut : implémentation locale terminée — 170 tests verts, schéma v5 et preuves dans
`docs/preuves-lot-7.md`. 102/104 critères sont cochés ; SF-055 et SF-056 restent
ouvertes pour validation avec le connecteur Gmail réel. Le lot 7 clôt le socle
fonctionnel ; le lot 8, validé séparément, couvre l'installation et le launcher.**

- **Objectif** : robustesse, sécurité et documentation finale.
- Livrables : `docs/test-plan.md`, tests d'idempotence, reprise après crash et
  migration, tests d'injection/XSS/pièces jointes, purges du cache et du REX,
  purge/rotation des logs (D3), tests d'annulation des changements de skill,
  assainissement vérifié, README finalisé et vérifications de toutes les cases des
  spécifications.
- Dépendances : lot 6.
- Critère d'acceptation : tous les tests du plan passent ; les rotations et purges
  produisent les rapports attendus ; aucune donnée personnelle n'est commitable ;
  les 104 cases sont cochées avec une preuve automatisée ou manuelle documentée.

## Lot 8 — Installation Windows, launcher et identité

**Statut : périmètre validé utilisateur ; implémentation terminée avec 193 tests locaux, 192 réussites et 1 test Windows ignoré sous Linux. Preuves dans `docs/preuves-lot-8.md` ; validation Windows CI et sur la machine réelle restantes.**

- **Objectif** : installer ou mettre à jour zero-mail depuis un tag sur `main`, sans
  dépender d'un clone, en séparant strictement code, données réelles et tests.
- Livrables : chemin SQLite utilisateur, bootstrap PowerShell avec contrôle SHA-256,
  installateur Node idempotent avec migrations et rollback, workflow de release,
  installation du skill dans `VIBE_HOME`, launcher natif x64 avec raccourci du menu
  Démarrer, fixture jouet minimale et logo décliné en SVG/PNG/ICO.
- Dépendances : lots 1 à 7 et charte D-01 à D-15 ; choix utilisateur du launcher
  Windows et du logo D-16.
- Critères d'acceptation : installation neuve et réinstallation sans perte ; migration
  avec sauvegarde ; skill mis à jour sans toucher aux autres ; aucune base SQLite
  versionnée ; archive vérifiée avant extraction ; launcher loopback capable de
  démarrer et d'arrêter uniquement son propre Node ; assets reproductibles. La
  compilation et le raccourci sont testés sous Windows CI, puis validés manuellement
  sur la machine cible avant la première release.

La répartition détaillée des preuves est donnée en annexe B des spécifications. Un
prototype du lot 3 ne coche à lui seul aucun critère fonctionnel.

## Vision long terme (hors prototype, non codée)

Worker background + OAuth propres + Docker sur VPS + Postgres + API Mistral.
See `docs/architecture.md`, section « Vision long terme ».

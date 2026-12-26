# Preuves du lot 6 — décisions, revue et exécution D5

**État au 2026-12-24 :** implémentation locale terminée, **138 tests verts** avec
`node --test`, et `node scripts/version.mjs check` valide (`0.1.0`). Les exécutions
utilisent des adaptateurs factices en mémoire et des bases SQLite jetables. **Aucun
appel Gmail ou Calendar réel n'a été effectué et aucun mail n'a été envoyé.**

## Décisions typées et actions fonctionnelles

- **SF-005, SF-007, SF-008, SF-009, SF-011, SF-012, SF-028, SF-029, SF-036,
  SF-038, SF-039, SF-040, SF-041 — cochés sur fixtures.**
  `tests/decisions.test.mjs`, `tests/apply.test.mjs`, `tests/ingest.test.mjs` et
  `tests/server.test.mjs` couvrent :
  - les composites lecture + labels + archivage, action faite, ignoré avec motif et
    réponse externe avec label dédié ;
  - la tâche locale terminée/annulée indépendamment de l'archivage distant ;
  - la création et la mise à jour du même brouillon distant, contenu exact approuvé,
    sans opération d'envoi ;
  - le brouillon distant représenté localement comme « à revalider » après nouveau
    message, sans modification distante ni décision implicite ;
  - les mappings de type/thème/réponse, la double approbation des nouveaux labels et
    l’indépendance des actualisations entrantes vis-à-vis de l'outbox.
- **Limite :** SF-010 et le volet « envoi constaté » de SF-042 restent ouverts : la
  détection d'un message réellement envoyé dans Gmail n'est pas implémentée.

## Revue, confirmation et absence de double lot

- **SF-061, SF-081, SF-082, SF-084 — cochés.** Les tests prouvent la création
  `pending` sans effet distant, la revue figée avec payloads et opérations, les
  annulations avant exécution, l'exclusion de `done`/`failed`/`cancelled` et le refus
  d'un lot modifié. Une nouvelle décision impose une nouvelle revue.
- `confirmApplicationRequest` lie chaque décision par `request_id` et `confirmed_at`.
  `tests/decisions.test.mjs`, test « deux revues ne peuvent pas confirmer la même
  décision », vérifie qu'une seconde confirmation est refusée.
- Les routes HTTP s'arrêtent à `confirmed`. `POST /api/application-requests/:id/execute`
  retourne 404 et la demande reste `confirmed` : le serveur web ne possède ni
  adaptateur ni validateur d'exécution.

## Whitelist D5, reprise et réconciliation

- **SF-068, SF-080, SF-083, SF-086, SF-087 — cochés.** `tests/apply.test.mjs` couvre :
  - le refus d'un validateur `null`, d'un adaptateur absent et d'un payload forgé,
    sans aucun appel ;
  - les statuts par opération et l'échec d'archivage qui laisse la conversation dans
    l'inbox ;
  - un retry qui ignore les opérations déjà `done` ;
  - un crash après création distante d'un brouillon, réconcilié avec un seul id
    distant et un seul brouillon ;
  - un timeout suivi de `unknown`, qui bloque tout second appel, puis `done`, qui
    finalise sans rejeu ;
  - les clés stables `zero-mail:decision:<id>:operation:<id>` et la projection locale
    seulement après résultat distant vérifié.
- La whitelist est limitée à `mark_read`, `archive_thread`, `restore_inbox`,
  `apply_label`, `create_label`, `remove_label`, `create_draft` et `update_draft`.
  Envoi, suppressions, spam et écritures Calendar sont hors catalogue.

## Gaps, actions inverses et trigger legacy

- **SF-035, SF-085 — cochés.** Les tests vérifient les labels absents annoncés dans
  la revue, l'absence de gap après annulation ou refus D5, les gaps distincts, leur
  non-duplication au retry et leur résolution seulement après une décision
  `reconcile_gap` explicitement approuvée et distante vérifiée.
- Une action inverse `restore_inbox` crée une nouvelle décision liée par
  `inverseOf`, sans modifier l'historique de l'originale. Le retrait de label suit le
  même mécanisme avec double confirmation.
- La création d'une revue avec `sync_requested = 1` conserve le contexte legacy dans
  le scope, met le drapeau à `0` et enregistre `sync_requested_review_request` dans
  la même transaction. Le test vérifie une seule exécution et l'absence de restauration
  du drapeau.
- `consumeNextApplicationRequest` ne consomme au plus qu'un `request` déjà
  `confirmed`, seulement avec `sessionActive: true` et `explicitTrigger: true`. Le
  test inactive ne fait aucun appel et laisse les deux demandes confirmées en attente.

## Historique et rapport

- **SF-079, SF-088, SF-089 — cochés.** `listDecisions` filtre par statut, type,
  thread et dates. Le détail expose payload complet, statuts, résultats, ids distants,
  tentatives et erreurs assainies. Chaque gap expose sa décision de réconciliation et
  son statut.
- Les rapports distinguent décisions `done`/`failed`/`pending`, opérations réussies,
  échouées, en attente et gaps. Le test d'échec partiel compte deux opérations
  réussies et une échouée ; les gaps ouverts/résolus sont comptés séparément.
- `tests/frontend.test.mjs` vérifie la vue historique, les filtres, la revue et le
  rapport, sans bouton `/execute`, sans adaptateur connecteur et avec rendu texte.

## Commandes de référence

```bash
node --test tests/decisions.test.mjs
node --test tests/apply.test.mjs
node --test tests/server.test.mjs tests/frontend.test.mjs
node --test tests/ingest.test.mjs tests/rex.test.mjs
node --test
node scripts/version.mjs check
```

## Limites et arrêt après le lot 6

- Les preuves d'exécution utilisent **des adaptateurs factices**, pas les connecteurs
  réels. La validation Gmail/Calendar avec l'utilisateur reste à planifier sur des
  données jetables.
- Aucun navigateur n'est installé : revue visuelle et presse-papiers réel restent
  manuels. Aucun listener public, tunnel ou déploiement n'a été créé.
- Restent notamment ouverts : SF-002, SF-010, SF-030, SF-031, SF-042, SF-047,
  SF-055, SF-056, SF-062, SF-069, SF-073, SF-098 et SF-101, ainsi que le lot 7
  (purges, logs et durcissement transverse).
- Conformément à la demande utilisateur, **le travail s'arrête ici après le lot 6**
  pour une revue commune. Le lot 7 n'a pas été implémenté.

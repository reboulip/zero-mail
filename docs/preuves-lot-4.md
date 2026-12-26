# Preuves du lot 4 — app et migration D6

**État au 2026-12-24 :** implémentation terminée, **95 tests verts** avec
`node --test`, et `node scripts/version.mjs check` valide. Les cases cochées dans
`docs/specs-fonctionnelles.md` renvoient aux preuves ci-dessous. Les cases non
cochées ne sont pas présumées validées.

## Migration et contrat de données

- **SF-065, SF-066 — cochées.** `tests/migration.test.mjs` : sauvegarde v1 préalable
  en `600`, rapport JSON sans contenu personnel, volumes et identifiants preservés,
  conflits d’analyses/brouillons/décisions sans gagnant silencieux, UTC et contraintes
  `Z`, unicité des tâches et des gaps, preservation de `sync_requested`, absence de
  `requests` et seconde migration sans rejeu.

## Inbox, conversations et tâches locales

- **SF-001, SF-003, SF-004 — cochées.** `tests/conversations.test.mjs` : inbox lue et
  non lue conservée, archive exclue, consultation sans écriture, distinction entre
  type, tâche et décision en échec.
- **SF-006, SF-037 — cochées.** `tests/server.test.mjs`, `tests/app-smoke.test.mjs` et
  `tests/frontend.test.mjs` : formulaire local, tâche unique par thread, modification
  sans doublon, inbox et registre des décisions inchangés.
- **SF-046 — cochée.** `tests/conversations.test.mjs` et `app/src/app.js` : origine,
  texte source, date UTC et fuseau de l’échéance conservés et affichés.

## Liste, filtres, tris et signaux

- **SF-013, SF-014, SF-015, SF-016, SF-017, SF-018, SF-019, SF-021, SF-026 — cochées.**
  `tests/model.test.mjs`, `tests/server.test.mjs` et `tests/frontend.test.mjs` :
  partition des quatre types, compteurs filtrés/non filtrés, lignes et détail,
  filtres combinés, recherche SQLite, tris et groupements sans doublon, états vides.
- **SF-045, SF-048, SF-049, SF-052, SF-053, SF-054 — cochées.**
  `tests/model.test.mjs` : indépendance des signaux, seuils exacts à 0 h/48 h/7 j,
  estimations distinctes, ancienneté à 15/30 j et repli estimé, ordre des huit
  niveaux et départage importance/date.
- **SF-090, SF-092 — cochées.** `tests/settings.test.mjs`, `tests/server.test.mjs`,
  `tests/model.test.mjs` et `tests/app-smoke.test.mjs` : vue de réglages, persistence
  après réouverture, recalcul des seuils sans LLM et absence de décision sortante.

## Sécurité du rendu et limites du MVP

- **SF-070, SF-071, SF-072 — cochées côté app.** `tests/conversations.test.mjs`,
  `tests/frontend.test.mjs` et `tests/links.test.mjs` : charge XSS conservée comme
  texte, HTML non exposé par l’API, rendu par `textContent`, aucune image distante,
  URL réelle et domaine affichés, liens Markdown trompeurs signalés, aucune ouverture
  automatique. Seule une copie explicite par l’utilisateur est proposée.
- **SF-022, SF-044, SF-097, SF-102 — cochées.** `tests/frontend.test.mjs` et revue des
  routes de `scripts/serve.mjs` : aucune action groupée, aucun snooze, aucune
  modification Calendar, aucun envoi/suppression/spam et aucun réglage de skill.
- **SF-091, SF-093 — cochées.** `tests/settings.test.mjs` et `tests/server.test.mjs` :
  valeurs invalides refusées sans écraser la configuration, whitelist et taille des
  pièces jointes non extensibles, images distantes globales interdites.
- **SF-104 — cochée.** `tests/server.test.mjs` : vraies requêtes HTTP en loopback,
  refus de `Host`/`Origin`, JSON obligatoire, traversal dont
  `GET /../data/zero-mail.db`, fichiers cachés, symlinks sortants et CSP.

## Commandes de référence

```bash
node --test tests/migration.test.mjs
node --test tests/conversations.test.mjs
node --test tests/model.test.mjs
node --test tests/settings.test.mjs
node --test tests/server.test.mjs
node --test tests/frontend.test.mjs
node --test tests/app-smoke.test.mjs
node --test
node scripts/version.mjs check
```

## Limites et reports explicites

- **Revue visuelle :** aucun navigateur n’est installé dans l’environnement de
  développement. Les tests statiques, HTTP et le test fumée réel passent, mais la
  revue visuelle de l’application réelle reste à effectuer avec l’utilisateur.
- **Lot 5 :** ingestion, réconciliation, cache et invalidation, classification et
  corrections IA/REX, contenu des pièces jointes, lectures Calendar et créneaux.
- **Lot 6 :** création et exécution des décisions sortantes, revue/confirmation,
  whitelist D5, reprise idempotente, actions inverses et bascule du trigger legacy.
- **Lot 7 :** purges, rotation des logs et durcissement transverse final.

Conformément à la demande utilisateur, les lots 5 et 6 sont enchaînés après ce lot ;
l’arrêt est prévu après le lot 6, avant le lot 7.

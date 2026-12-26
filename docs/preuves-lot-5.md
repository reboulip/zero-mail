# Preuves du lot 5 — ingestion, REX et lectures locales

**État au 2026-12-24 :** implémentation locale terminée, **116 tests verts** avec
`node --test`, et `node scripts/version.mjs check` valide (`0.1.0`). Les tests
utilisent exclusivement des bases SQLite jetables dans le dossier temporaire du
système. Aucun vrai Gmail, Google Calendar ou LLM n'a été appelé.

## Migration et charges confirmées

- Le schéma courant est **v4**. `tests/migration.test.mjs` et
  `tests/migration-v3.test.mjs` prouvent la chaîne v1 → v2 → v3 → v4, la sauvegarde
  préalable, l'arrêt possible en v2/v3, l'absence de rejeu et la conservation de
  `sync_requested` sans consommation legacy.
- v4 ajoute `rex_events`, son index unique de consultation et
  `requests.result_json`. `tests/ingest.test.mjs`, test « une demande confirmée
  conserve sa charge et sa version lors des reprises », compare `scope_json` et
  `payload_json` avant/après : une charge différente est refusée et une reprise
  utilise la charge scellée. Le résultat est stocké séparément.

## Ingestion, cache et contrat logique

- **SF-057, SF-058, SF-059, SF-060, SF-063, SF-064 — cochés.**
  `tests/ingest.test.mjs` et `tests/rex.test.mjs` couvrent les upserts par ids
  stables, UTC, erreurs partielles, dernière réussite conditionnée au succès
  complet, double version source/analyse, empreinte normalisée anti-conflit,
  reprise idempotente, corrections manuelles préservées, invalidation des
  analyses/brouillons/créneaux, changement lu seul sans réanalyse et brouillon
  uniquement avec `generateDraft: true`.
- Le script ne contient aucun appel LLM ou connecteur. Le skill doit vérifier le
  couple de versions dans SQLite avant tout appel LLM ; cette revue statique est
  dans `.vibe/skills/mail-assistant/SKILL.md` et `export-format.md`.
- **Preuves partielles sans cochage :** SF-002 (la suggestion de tâche IA et tous
  les paramètres Calendar ne sont pas couverts), SF-055 et SF-056 (la récupération
  réseau complète et l'absence de retéléchargement réel restent à valider avec le
  connecteur).

## REX et correction humaine

- **SF-032, SF-033, SF-034, SF-043, SF-050, SF-051, SF-067, SF-074 — cochés.**
  `tests/rex.test.mjs` et `tests/server.test.mjs` prouvent les valeurs avant/après,
  les versions et dates, la consultation dédupliquée y compris entre connexions,
  l'absence de signal sur simple liste, les rapports avec changements proposés,
  leur application confirmée ou annulation, le seuil de confiance, la ventilation,
  les corrections d'importance/échéance et le nouveau séjour inbox.
- Les commentaires et contenus malicieux de test ne modifient ni les réglages, ni
  `SKILL.md`, ni les décisions. Les retours `phishing_suspect`, `phishing_manque`
  et `conteste_phishing` sont locaux et ne créent aucun signalement Gmail.
- L'acceptation d'un rapport trace la décision et active seulement les mappings
  explicitement listés. Les changements de règles/prompts restent des propositions :
  aucun fichier de skill n'est modifié automatiquement.

## Sécurité et pièces jointes

- **SF-075, SF-076, SF-077, SF-078 — cochés sur le traitement local.**
  `tests/ingest.test.mjs` vérifie les métadonnées seules par défaut, l'option
  désactivée par défaut, la demande confirmée, la limite de 5 Mo, les formats TXT,
  PNG, JPEG, GIF, WebP et PDF, le refus des exécutables/HTML/SVG/XML/archives/macros,
  l'UTF-8 et les signatures de fichiers, ainsi que les PDF actifs, chiffrés ou à
  contenus embarqués.
- Le contenu base64 n'est ni scellé dans `payload_json`, ni conservé dans
  `result_json`, ni écrit dans un fichier par le script. Aucun contenu de pièce
  jointe n'est transmis à un LLM par ce code.
- **SF-069 reste ouvert :** rotation et inspection des logs techniques sont du lot 7.

## Calendar déterministe

- **SF-099 et SF-100 — cochés sur fixtures.** `tests/ingest.test.mjs` vérifie les
  durées exactes, y compris 1 440 minutes, les chevauchements signalés sans
  exclusion, un événement multi-jours, le lieu dans le libellé, la mise à jour des
  overlaps sans duplication, la conservation de l'expiration initiale, le statut
  `expired` et le masquage « Occupé » des événements privés.
- L'algorithme local propose 09:00/14:00 dans le fuseau confirmé, ou 00:00 pour les
  durées d'au moins 1 440 minutes. Il ne décide aucun créneau par LLM et n'écrit
  jamais dans Calendar.
- **SF-098 reste ouvert :** la suggestion IA justifiée de durée/fenêtre/lieu n'est
  pas prouvée avec un vrai connecteur. Les champs sont modifiables, le fuseau
  général est repris et aucune lecture n'a lieu avant la demande confirmée.
- **SF-101 reste ouvert :** le bouton de copie est présent et statique testé, mais
  aucun navigateur n'est installé pour vérifier le presse-papiers réel.

## API et frontend

- `tests/server.test.mjs` couvre les vraies requêtes HTTP loopback : création et
  lecture des demandes, refus des scopes sensibles et des charges via HTTP, REX,
  correction, rapports et créneaux. La création d'une demande ne traite aucune
  donnée et ne crée aucune décision.
- `tests/frontend.test.mjs` et `tests/app-smoke.test.mjs` vérifient les formulaires,
  le rendu par `textContent`, l'absence de ressources externes et l'absence
  d'exécution de demande dans le frontend. L'app enregistre les demandes ; seul le
  skill local peut les traiter.

## Commandes de référence

```bash
node --test tests/ingest.test.mjs
node --test tests/rex.test.mjs
node --test tests/migration.test.mjs tests/migration-v3.test.mjs
node --test tests/server.test.mjs tests/frontend.test.mjs tests/app-smoke.test.mjs
node --test
node scripts/version.mjs check
node scripts/ingest.mjs --db app/data/zero-mail.db --list-requests
```

## Limites et reports explicites

- Aucun appel réel Gmail/Calendar/LLM, aucune donnée personnelle réelle et aucun
  listener public n'ont été utilisés. Les validations connecteur restent à faire
  avec l'utilisateur sur des données jetables.
- Aucun navigateur n'est installé : la revue visuelle et le presse-papiers réel
  restent manuels, comme pour le lot 4.
- Restent ouverts : SF-002, SF-047, SF-055, SF-056, SF-061, SF-062, SF-068, SF-069,
  SF-073, SF-098 et SF-101, ainsi que les critères des lots 6 et 7 non traités ici.
- Conformément à la demande utilisateur, le lot 6 est enchaîné sans arrêt
  intermédiaire ; l'arrêt de revue est prévu après le lot 6, avant le lot 7.

# Preuves du lot 7 — durcissement et fin du prototype

**État au 2026-12-24 :** implémentation locale terminée, schéma **v5**, SemVer
**`0.1.0`**, **170 tests réussis sur 170** avec `node --test`.
**Référentiel :** **102/104 critères cochés**. SF-055 et SF-056 restent ouvertes pour
une validation avec le vrai connecteur Gmail.

Toutes les exécutions utilisent des bases SQLite jetables, des fixtures et des
adaptateurs factices. **Aucun appel Gmail, Calendar ou LLM réel n'a été effectué, aucun
mail n'a été envoyé et aucun événement Calendar n'a été modifié.** Aucun listener
public, tunnel ou déploiement n'a été créé.

## 1. Migration et schéma v5

`scripts/migration-v5.mjs` ajoute, avec sauvegarde et chaîne de migration versionnée :

- `conversations.archived_at`, `remote_labels_json`, `calendar_suggestion_json` ;
- `messages.from_me`, `analyses.deadline_relative`, `tasks.needs_revalidation` ;
- `theme_proposals`, `sync_gaps` et leurs index.

`archived_at` n'est rétro-rempli qu'à partir d'un archivage distant réussi ; aucune date
inconnue n'est inventée. Les tests couvrent la migration v1→v5, une base neuve v5, les
contraintes UTC, les conflits, la sauvegarde et l'absence de second rejeu.

Preuves : `tests/migration.test.mjs`, `tests/migration-v3.test.mjs`,
`tests/db-init.test.mjs`, `tests/db.test.mjs`.

## 2. Critères fonctionnels cochés au lot 7

| Critères | Preuve locale |
|---|---|
| **SF-002** | Nouveau message : analyses, brouillons, tâches, suggestion et créneaux à revalider ; correction manuelle et payload D4 confirmé préservés. `lot7-workflows.test.mjs`, `ingest.test.mjs`. |
| **SF-010, SF-042, SF-103** | `fromMe` propose seulement « Envoyé et archiver » ; sans constat le refus est fermé, sans clic aucune décision, après revue factice seul l'archivage autorisé est exécuté. `lot7-workflows.test.mjs`, `apply.test.mjs`. |
| **SF-020** | Dernière réussite globale distincte de `last_synced_at`, erreur visible, anciennes données consultables et gaps distants comptés séparément. `lot7-workflows.test.mjs`, `frontend.test.mjs`. |
| **SF-023, SF-024, SF-025** | Règles locales explicites, type/thème/confiance/justification/versions, ambiguïté `inclassable`, correction manuelle prioritaire et cache sans LLM. `local-analysis.test.mjs`, `lot7-workflows.test.mjs`, `rex.test.mjs`. |
| **SF-027, SF-030** | Proposition, aperçu des conversations/opérations, acceptation ou annulation ; réaffectation sans perte du total, historique conservé, anciens labels locaux obsolètes mais non supprimés, aucune opération distante implicite. `themes.test.mjs`, `server.test.mjs`. |
| **SF-031** | Label distant absent simulé : `sync_gaps` ouvert sans correction ; choix « appliquer local » créant seulement une décision relue ou « adopter distant » local sans appel. `lot7-workflows.test.mjs`, `server.test.mjs`. |
| **SF-047** | « avant vendredi », « dans trois jours », « demain » résolus depuis le message et le fuseau, y compris changement d'heure ; origine estimée et indicateur « à confirmer ». `local-analysis.test.mjs`, `timezone.test.mjs`. |
| **SF-062, SF-094** | Cache purgé sept jours après archivage confirmé, durée modifiable, contenus analysés/brouillons/créneaux/suggestions concernés et décisions/REX préservés. `retention.test.mjs`, `server.test.mjs`. |
| **SF-095** | REX présent à 89 jours et purgé à 90 ; décisions conservées jusqu'à purge manuelle confirmée. `retention.test.mjs`. |
| **SF-096** | Purge cache, purge REX, purge décisions, reset settings et reset base avec sauvegarde sont des routes et contrôles distincts. `retention.test.mjs`, `server.test.mjs`. |
| **SF-069** | JSONL en allowlist, identifiants distants hachés, secrets/corps exclus, fichiers `600` et dossiers `700` sur POSIX, rotation bornée par taille et âge. `security-log.test.mjs`, `server.test.mjs`, `data-protection.test.mjs`. La limite des ACL Windows est documentée dans `docs/test-plan.md`. |
| **SF-073** | Divergences expéditeur/Reply-To, SPF/DKIM/DMARC, credentials/paiement urgent, lien trompeur et pièce jointe risquée ; état `indeterminate` sans garantie « sûr ». `local-analysis.test.mjs`. |
| **SF-098** | Suggestion de durée/fenêtre/lieu/fuseau/justification modifiable ; scope HTTP exact enregistré et aucun événement lu avant traitement de la demande confirmée. `local-analysis.test.mjs`, `lot7-workflows.test.mjs`, `server.test.mjs`. |
| **SF-101** | Insertion idempotente dans un brouillon local du texte avec date, horaire, lieu et chevauchements, sans décision ni événement. `drafts.test.mjs`, `server.test.mjs`, `frontend.test.mjs`. La copie dans un presse-papiers réel reste une revue manuelle facultative. |

## 3. Durcissement transverse

- **Idempotence et crash :** upserts stables, double cache, reprise après création
  distante, timeout `unknown` bloquant et réconciliation avant toute nouvelle tentative.
- **Injection/XSS :** champs inconnus refusés, métadonnées d'authentification strictes,
  HTML assaini, contenu rendu par `textContent`, CSP et absence de ressource distante.
- **Pièces jointes :** métadonnées seules par défaut, option explicite, formats et
  signature binaires contrôlés, taille maximale 5 Mo et PDF actif refusé.
- **Rétention :** rapports de volumes sans identifiants de thread ni contenu, permissions
  restrictives et absence de double comptage lors d'une seconde purge.
- **Logs D3 :** rotation par taille et âge, nombre de fichiers borné et rapports de
  volumes seuls.
- **Skill :** rapport REX applicable ou annulable explicitement, sans modification
  automatique de `SKILL.md`, de ses prompts ou de ses réglages.
- **HTTP D7 :** loopback, Host/Origin allowlistés, JSON obligatoire, racines statiques
  limitées et `app/data/` jamais servi.

## 4. Critères volontairement laissés ouverts

### SF-055 — Périmètre d'ingestion réel

Le skill documente `in:inbox` complet, les fixtures prouvent la lecture SQLite des mails
lus/non lus et l'exclusion des archives, et `skill.test.mjs` vérifie ce contrat. Cela ne
prouve pas la pagination du connecteur Gmail réel. **La case reste décochée.**

### SF-056 — Réconciliation incrémentale réelle

Le cache local, la détection des sorties et le contrat « FULL CONTENT seulement pour les
conversations nouvelles ou modifiées » sont prouvés ou documentés. L’absence de
re-téléchargement effectif par Gmail reste à observer avec un espion de connecteur. **La case reste décochée.**

La procédure de validation sur compte jetable est dans `docs/test-plan.md`, section 4.

## 5. Commandes et résultat

```bash
node scripts/version.mjs check
# Version SemVer valide : 0.1.0

node --test
# tests 170
# pass 170
# fail 0

git diff --check
# aucune sortie
```

Le lot 7 est le **dernier lot de développement planifié**. Il reste la revue utilisateur,
la validation visuelle dans un navigateur réel et les deux validations Gmail ci-dessus ;
ce ne sont pas les lots 8 ou 9.

# Plan de tests — zero-mail

**Version du référentiel :** lot 8, schéma SQLite v5, SemVer `0.1.1-alpha`.
**Dernière exécution alpha :** **194 tests, 193 réussites, 0 échec, 1 test Windows
ignoré sur Ubuntu**, avec `0.1.0-alpha` et le tag `v0.1.0-alpha` validés.
**Dernière exécution correctif port 4319 :** **196 tests, 195 réussites, 0 échec,
1 test Windows ignoré sur Ubuntu**, procédure d’installation du README incluse.
**Préparation release `0.1.1-alpha` :** **196 tests, 195 réussites, 0 échec**, avec
`node scripts/version.mjs tag` produisant `v0.1.1-alpha`.
**Dernière exécution locale du lot 8 :** **193 tests, 192 réussites, 0 échec, 1 test
Windows ignoré sur Ubuntu**. **CI #52077577112 verte sur Ubuntu et Windows** ; le job
Windows compte 188 réussites et 5 ignorés POSIX. Le résultat du hotfix de portabilité
(**176 tests réussis**) et l'historique du lot 7 restent consignés en section 5.

## 1. Environnement et limites

- Node.js `>=22.23.3`, module natif `node:sqlite`, aucune dépendance npm.
- Bases SQLite jetables dans des répertoires temporaires, supprimés après chaque test.
- Adaptateurs Gmail/Calendar factices en mémoire ; aucun connecteur réel n'est appelé
  par la suite automatisée.
- Serveur HTTP réel limité à `127.0.0.1`, avec port éphémère pendant les tests.
- Aucun envoi de mail, signalement spam, suppression ou écriture Calendar.
- Aucun listener public, tunnel, déploiement ou donnée personnelle réelle.

Une case fonctionnelle n'est cochée que si un test automatisé ou une vérification
manuelle documentée couvre son critère. Un prototype graphique ne constitue pas une
preuve fonctionnelle.

### Portabilité Ubuntu et Windows

- La CI exécute le job `test` sur Ubuntu et `test-windows` sur Windows avec Node.js 26.
- Sous Windows, cinq sous-tests vérifiant les modes POSIX `600`/`700` sont explicitement
  `skipped` : Windows ne représente pas ces bits dans `statSync`.
- Le test de symlink sortant est isolé des autres tests HTTP. Il est `skipped` uniquement
  si Windows refuse sa création avec `EPERM` ; traversal, fichiers cachés, `data`,
  Host/Origin, JSON, CSP et routes restent testés.
- `chmodSync` ne configure pas des ACL Windows équivalentes à POSIX. La confidentialité
  contre les autres comptes Windows n'est donc pas garantie : utiliser un dossier du
  profil utilisateur déjà restreint. Cette limite ne coche aucun critère supplémentaire.

## 2. Commandes

```bash
node scripts/version.mjs check
node --test
```

Exécutions ciblées utiles pendant le développement :

```bash
node --test tests/db.test.mjs tests/db-init.test.mjs tests/migration.test.mjs tests/migration-v3.test.mjs
node --test tests/ingest.test.mjs tests/local-analysis.test.mjs tests/lot7-workflows.test.mjs
node --test tests/decisions.test.mjs tests/apply.test.mjs
node --test tests/conversations.test.mjs tests/links.test.mjs tests/security-log.test.mjs tests/security-spec.test.mjs tests/server.test.mjs
node --test tests/retention.test.mjs tests/rex.test.mjs tests/skill.test.mjs
node --test tests/themes.test.mjs tests/drafts.test.mjs tests/frontend.test.mjs tests/app-smoke.test.mjs
node --test tests/install.test.mjs tests/installation-assets.test.mjs tests/assets.test.mjs tests/data-protection.test.mjs
```

## 3. Matrice de couverture

| Risque ou exigence | Preuve automatisée |
|---|---|
| Initialisation, contraintes, WAL et permissions | `db.test.mjs`, `db-init.test.mjs`, `data-protection.test.mjs` |
| Migration v1→v5, sauvegarde, UTC, conflits et absence de rejeu | `migration.test.mjs`, `migration-v3.test.mjs` |
| Idempotence des upserts et double cache source/analyse | `ingest.test.mjs`, `lot7-workflows.test.mjs` |
| Reprise après crash, timeout et réconciliation distante | `apply.test.mjs` |
| Revue D2, confirmation D4, whitelist D5 et loop bornée | `decisions.test.mjs`, `apply.test.mjs`, `server.test.mjs` |
| Classification locale, correction prioritaire et confiance | `local-analysis.test.mjs`, `lot7-workflows.test.mjs`, `rex.test.mjs` |
| Dates relatives, fuseaux IANA et heure d'été | `local-analysis.test.mjs`, `timezone.test.mjs`, `dates.test.mjs` |
| Phishing, Reply-To, authentification et incertitude | `local-analysis.test.mjs`, `lot7-workflows.test.mjs` |
| Injection, prototype pollution, XSS et contenus actifs | `ingest.test.mjs`, `conversations.test.mjs`, `links.test.mjs`, `frontend.test.mjs`, `lot7-workflows.test.mjs` |
| Pièces jointes : option, MIME, magie, taille et PDF sûr | `ingest.test.mjs` |
| HTTP loopback, Host/Origin, JSON, CSP et traversal | `server.test.mjs`, `security-spec.test.mjs`, `app-smoke.test.mjs` |
| Collision du port 4319 sans second Node ni stack trace non gérée | `server.test.mjs`, `installation-assets.test.mjs` |
| Logs sans secrets, rotation par taille/âge et rapports | `security-log.test.mjs`, `server.test.mjs` |
| Purge cache/REX, décisions manuelles et reset sauvegardé | `retention.test.mjs`, `server.test.mjs` |
| Annulation des rapports et absence de modification du skill | `rex.test.mjs`, `skill.test.mjs` |
| Thèmes : aperçu, validation, annulation et conservation du total | `themes.test.mjs`, `server.test.mjs` |
| Écarts de labels et choix local/distant explicite | `lot7-workflows.test.mjs`, `server.test.mjs` |
| Calendar déterministe, chevauchements et confidentialité | `ingest.test.mjs` |
| Insertion d'un créneau dans un brouillon local idempotent | `drafts.test.mjs`, `server.test.mjs` |
| Contrats skill et absence d'appels connecteur dans l'app | `skill.test.mjs`, `frontend.test.mjs` |
| Listing D4 sans charge et suppression tracée du staging, y compris sur erreur | `ingest.test.mjs` |
| Exécution réelle des lanceurs PowerShell et cmd | `run-ingest.test.mjs` sur `test-windows` |
| SemVer stable/alpha, tag correspondant et refus de bump depuis une pré-release | `version.test.mjs`, `scripts/version.mjs check` |
| Chemins utilisateur, installation neuve, update, migration et rollback | `db-init.test.mjs`, `install.test.mjs` |
| Bootstrap Windows, compilation C# et raccourci jetable | `install.test.mjs` sur `test-windows` |
| SHA-256, tag ancêtre de `main` et absence de données dans la release | `installation-assets.test.mjs`, `data-protection.test.mjs`, `release.yml` |
| Launcher loopback et arrêt limité à son propre Node | `installation-assets.test.mjs`, revue Windows réelle |
| Logo reproductible, palette v7 et formats SVG/PNG/ICO | `assets.test.mjs`, `frontend.test.mjs`, `app-smoke.test.mjs` |

## 4. Validations externes restant à faire

### SF-055 et SF-056 — connecteur Gmail réel

Ces deux cases restent **ouvertes**. Sur un compte jetable, avec des messages de test
sans donnée personnelle :

1. Créer un mail lu et un mail non lu dans `in:inbox`, plus un mail archivé sans lien
   avec un thread actif. Après une demande D4 confirmée, vérifier que les deux mails
   inbox sont ingérés et que l'archivé isolé n'apparaît pas.
2. Actualiser une seconde fois sans changement. Avec un espion ou les journaux du
   connecteur de test, vérifier que seuls les identifiants/métadonnées sont lus, sans
   FULL CONTENT ni LLM pour le thread inchangé.
3. Archiver manuellement un thread entre deux actualisations et vérifier qu'il sort de
   la vue active sans suppression de son historique local.

Tant que ces étapes ne sont pas exécutées et consignées, SF-055 et SF-056 ne sont pas
cochées. Les tests `skill.test.mjs` prouvent le contrat écrit, pas le comportement du
connecteur réel.

### Acceptation Vibe Work Desktop — runtime actuel incompatible

Le shell de Vibe Work Desktop est limité aux opérations fichiers et refuse
l'exécution des programmes installés. Les tests `run-ingest.test.mjs` exécutent
réellement les deux lanceurs dans PowerShell et cmd sous Windows, mais ne prouvent
pas la chaîne **Vibe Work → shell → lanceur → Node → SQLite** et ne doivent pas être
présentés comme cette preuve.

L'architecture cible retenue est un connecteur local d'ingestion exécuté sur le PC
dans un runtime autorisé, avec les mêmes demandes D4 et validations D5. Tant que ce
runtime n'est pas disponible, l'acceptation Vibe Work reste explicitement ouverte et
le skill doit signaler l'incompatibilité sans contournement manuel. Sa validation
future utilisera uniquement des données fictives : liste sans charge, ingestion
d'une demande confirmée, suppression du staging et erreur de nettoyage visible.

### Installation Windows réelle

Avant la première release, sur le profil cible et avec une copie jetable de la base :

1. Exécuter le bootstrap depuis le tag, vérifier le hash, l'installation hors dépôt,
   la migration et le skill dans `VIBE_HOME`.
2. Relancer le même bootstrap puis un tag supérieur ; vérifier l'idempotence, les
   sauvegardes et la conservation des conversations.
3. Épingler le raccourci du menu Démarrer, lancer le serveur puis l'arrêter avec
   `--stop`. Vérifier qu'aucun listener n'est accessible hors de `127.0.0.1`.
4. Contrôler le logo dans la navigation, le favicon, le raccourci et la barre des
   tâches aux tailles 16 et 32 pixels.

Ces étapes manuelles restent ouvertes tant qu'elles ne sont pas consignées dans
`docs/preuves-lot-8.md`. La CI Windows prouve la compilation et le raccourci dans un
dossier jetable, pas le comportement sur le profil réel.

### Revue utilisateur

- Revue visuelle dans un navigateur réel, y compris responsive et navigation clavier.
- Copie dans le presse-papiers réel si ce parcours doit être démontré en plus de
  l'insertion locale, déjà prouvée pour SF-101.
- Validation des adaptateurs réels avec des données jetables. Aucun envoi de mail et
  aucune écriture Calendar ne font partie de cette validation.

## 5. Résultat au terme du lot 7

- **170/170 tests automatisés réussis.**
- **102/104 critères SF cochés avec preuve.**
- **SF-055 et SF-056 ouverts**, uniquement pour la validation du connecteur Gmail réel.
- Aucun lot de développement supplémentaire n'est planifié après le lot 7 ; les points
  ci-dessus sont une revue de validation, pas un lot 8.

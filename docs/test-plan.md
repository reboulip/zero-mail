# Plan de tests — zero-mail

**Version du référentiel :** lot 7, schéma SQLite v5, SemVer `0.1.0`.
**Dernière exécution locale du hotfix de portabilité :** **176 tests réussis, 0 échec,
0 test ignoré sur Ubuntu**. Le résultat historique du lot 7 reste consigné en section 5.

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
| Logs sans secrets, rotation par taille/âge et rapports | `security-log.test.mjs`, `server.test.mjs` |
| Purge cache/REX, décisions manuelles et reset sauvegardé | `retention.test.mjs`, `server.test.mjs` |
| Annulation des rapports et absence de modification du skill | `rex.test.mjs`, `skill.test.mjs` |
| Thèmes : aperçu, validation, annulation et conservation du total | `themes.test.mjs`, `server.test.mjs` |
| Écarts de labels et choix local/distant explicite | `lot7-workflows.test.mjs`, `server.test.mjs` |
| Calendar déterministe, chevauchements et confidentialité | `ingest.test.mjs` |
| Insertion d'un créneau dans un brouillon local idempotent | `drafts.test.mjs`, `server.test.mjs` |
| Contrats skill et absence d'appels connecteur dans l'app | `skill.test.mjs`, `frontend.test.mjs` |
| SemVer strict et absence de bump implicite | `version.test.mjs`, `scripts/version.mjs check` |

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

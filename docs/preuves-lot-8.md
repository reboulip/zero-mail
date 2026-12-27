# Preuves — lot 8 installation, launcher et identité

## Résultat local

Environnement : Ubuntu du sandbox, Node.js `v22.24.0`, aucune dépendance npm ajoutée.

```bash
node scripts/version.mjs check
node --check scripts/install.mjs
node --check scripts/generate-assets.mjs
node --check scripts/db.mjs
node --test

git diff --check
```

Résultats :

- SemVer `0.1.0` valide ;
- vérification syntaxique des scripts modifiés réussie ;
- **193 tests, 192 réussites, 0 échec, 1 ignoré** ;
- le test ignoré est le bootstrap Windows complet, explicitement réservé à Windows ;
- `git diff --check` ne signale aucune erreur de whitespace.

Un smoke test a également construit l'archive avec les exclusions du workflow, vérifié
son SHA-256, contrôlé l'absence de bases et d'exports, puis installé depuis les fichiers
extraits. Archive obtenue : environ **264 Ko**. Ce test a détecté puis validé la correction
des arguments CLI `--source` et `--target`, désormais couverte par `install.test.mjs`.

## Couverture du périmètre

| Exigence | Preuve |
|---|---|
| Base réelle hors dépôt | `db-init.test.mjs` vérifie `APPDATA`, XDG, le repli et la valeur de `DEFAULT_DB_PATH` au chargement du module. |
| Installation autonome | `install.test.mjs` installe dans un profil temporaire puis importe `scripts/serve.mjs` depuis cette copie et obtient `200` sur `/api/health`, sans modules du dépôt source. |
| Installation neuve minimale | La base créée est au schéma v5 avec zéro mail ; `app/data` n'est pas copié. |
| Réinstallation idempotente | La base jouet conserve son unique mail, le skill obsolète est remplacé et un skill tiers reste intact. |
| Migration | Une base v1 avec un mail legacy est migrée en v5 avec sauvegarde et rapport, sans perte. |
| Rollback | Un échec de compilation factice restaure les fichiers et le manifeste sans toucher à la base. |
| Skill Vibe | `resolveVibeHome` respecte `VIBE_HOME` puis `~/.vibe` ; seule la cible `skills/mail-assistant` est remplacée. |
| Données du dépôt | `data-protection.test.mjs` vérifie qu'aucun fichier `.db`, `.sqlite` ou `.sqlite3` n'est suivi par Git. |
| Fixture jouet | `tests/fixtures/toy-db.mjs` génère une base temporaire avec un seul mail fictif `example.com`. |
| Logo | `assets.test.mjs` régénère et compare les quatre assets, contrôle la palette et les six tailles de l'ICO. |
| Intégration web | `frontend.test.mjs` et `app-smoke.test.mjs` couvrent le favicon, la navigation et le service SVG/ICO. |
| Launcher | Les contrats statiques vérifient le loopback, l'icône, l'identité persistante et l'arrêt limité au Node enregistré. |
| Release | Les contrats statiques vérifient le tag, la qualité d'ancêtre de `main`, les tests, le SHA-256 et les exclusions de données. |

Revue visuelle effectuée sur les PNG générés : à 256 pixels, l'enveloppe ouverte vide
et l'étincelle sont distinctes ; à 32 pixels, l'enveloppe et sa marque restent lisibles.

## Résultat CI

Le [run CI #52077577112](https://github.com/reboulip/zero-mail/actions/runs/52077577112)
est vert sur Ubuntu et Windows. Le job Windows compte **193 tests, 188 réussites,
0 échec et 5 ignorés** correspondant aux modes POSIX. Le test de bootstrap a compilé
le launcher C# et créé le raccourci dans un dossier jetable. Le premier échec Windows,
causé par les CRLF du SVG, a été corrigé dans `59ebfb4` en normalisant uniquement la
comparaison du fichier texte.

## Limites et validations restantes

- Aucune installation sur le profil Windows réel n'a été faite depuis ce sprint.
  Les étapes de `docs/test-plan.md` restent à exécuter avec une copie jetable des
  données avant la première release.
- Le téléchargement `winget` de Node.js et le téléchargement GitHub réel du bootstrap
  n'ont pas été exécutés localement. Le mode `-PackageDir` permet de tester tout le
  reste sans réseau sous Windows.
- Le workflow `release.yml` n'a pas été exécuté : aucun tag, aucune release et aucun
  artefact n'ont été publiés pendant ce sprint.
- L'épinglage à la barre des tâches reste manuel. Seul le raccourci du menu Démarrer
  est créé automatiquement.
- Aucun appel Gmail ou Calendar, aucune ingestion et aucune modification des réglages
  Vibe de la session n'ont été effectués.

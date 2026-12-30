# Versionnement — zero-mail

## Principe

- Le prototype suit **SemVer** au format stable `X.Y.Z` (`MAJOR.MINOR.PATCH`) ou
  alpha `X.Y.Z-alpha`.
- Le fichier racine `VERSION` est la **source unique de vérité**. Il ne contient
  que la version, par exemple `0.1.0` ou `0.1.0-alpha`.
- Le tag Git correspondant est `vX.Y.Z` ou `vX.Y.Z-alpha`, par exemple `v0.1.0-alpha`.
- La version initiale est **0.1.0** : socle SQLite, spécifications et design sont
  présents, mais l'application reste un prototype en développement.
- `SCHEMA_VERSION` dans `scripts/db.mjs` versionne le **schéma SQLite** ; il est
  indépendant de la version de l'application. Une migration ne impose donc pas,
  à elle seule, un bump de `VERSION`.

Seule la pré-release `-alpha` est acceptée. Les suffixes `-beta`, `-rc`, les autres
identifiants de pré-release et les métadonnées de build restent refusés par le
parseur et ses tests.

## Commandes

```bash
# Afficher la version courante
node scripts/version.mjs current

# Valider le fichier VERSION (également exécuté par la CI)
node scripts/version.mjs check

# Afficher le nom du tag correspondant
node scripts/version.mjs tag

# Incrémenter une version stable sur develop, après choix explicite du niveau
node scripts/version.mjs bump patch
node scripts/version.mjs bump minor
node scripts/version.mjs bump major
```

L'option `--file chemin` permet de tester une commande sur une copie jetable ;
elle ne doit pas servir à contourner la source unique en production.

## Règles de bump

- **patch** : correctif rétrocompatible, sans nouvelle fonctionnalité.
- **minor** : nouvelle fonctionnalité ou lot rétrocompatible ; réinitialise patch
  à zéro.
- **major** : changement incompatible ; réinitialise minor et patch à zéro.
- Tant que la version est en `0.x`, le prototype peut encore évoluer rapidement ;
  tout changement incompatible doit malgré tout être documenté et accompagné d'un
  bump major.
- `bump` refuse une version alpha. Pour une alpha corrective, incrémenter manuellement
  la partie appropriée dans `VERSION`, par exemple `0.1.0-alpha` vers `0.1.1-alpha`
  pour un correctif patch, et relire ce changement dans un commit dédié.
- Pour stabiliser `0.1.0-alpha`, écrire manuellement `0.1.0` dans `VERSION` et relire
  ce changement dans un commit dédié ; ne pas utiliser `bump patch`, qui viserait `0.1.1`.

Le bump est un acte manuel, relu dans le diff. La CI des branches ne modifie jamais
`VERSION`, ne crée aucun tag et ne publie aucune release. Seul le workflow `release.yml`,
déclenché par la pousse explicite d'un tag validé, publie les artefacts.

## Processus de release

1. Travailler sur une branche préfixée depuis `develop`, puis ouvrir une PR vers
   `develop` avec la CI verte.
2. Sur `develop`, choisir le niveau de bump et exécuter la commande appropriée sur
   une version stable. Relire `VERSION`, puis committer ce changement seul avec un
   message court du type `Version X.Y.Z — préparer la release`.
3. Ouvrir la PR `develop` → `main` et attendre les validations requises.
4. Après fusion dans `main`, vérifier que `VERSION` correspond exactement à la
   version souhaitée, poser le tag `vX.Y.Z` ou `vX.Y.Z-alpha` **sur un commit de
   `main`**, uniquement lors d'une demande de release explicite, puis pousser ce tag.
5. `release.yml` vérifie que le tag correspond à `VERSION` et que son commit est
   ancêtre de `main`, exécute `node --test`, puis publie `zero-mail-win-x64.zip`,
   son SHA-256 et `install.ps1`. Un tag `-alpha` crée une GitHub Release marquée
   **pré-release** avec `--prerelease`. Les notes auto-générées servent de changelog.
6. Installer ou mettre à jour avec le bootstrap documenté dans `README.md`. La
   publication d'artefacts ne déploie aucun service et ne modifie aucune machine
   sans exécution explicite du bootstrap par l'utilisateur.

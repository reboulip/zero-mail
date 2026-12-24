# Preuves du lot 4 — app et migration D6

Les cases sont cochées uniquement avec le test ou la vérification manuelle indiqué.
Les critères dépendant du skill, de Gmail, de Calendar ou de l'exécution sortante
restent assignés aux lots 5 et 6.

## Migration et contrat de données

- **SF-065 — cochée.** `node --test tests/migration.test.mjs` : unicité de la tâche par
  thread, unicité décision + mapping, gaps distincts autorisés et statuts/timestamps
  portés par le schéma.
- **SF-066 — cochée.** `node --test tests/migration.test.mjs` : sauvegarde v1 préalable,
  rapport JSON sans contenu personnel, volumes et identifiants preservés, conflits
  d'analyses/brouillons/décisions sans gagnant silencieux, UTC, contraintes `Z`,
  preservation de `sync_requested`, absence de `requests` et seconde migration sans rejeu.

Commandes de référence :

```bash
node --test tests/migration.test.mjs
node --test
node scripts/version.mjs check
```

## Serveur HTTP et réglages

- **SF-091 — cochée.** `node --test tests/settings.test.mjs tests/server.test.mjs` :
  valeurs invalides refusées avec message et configuration précédente preservée.
- **SF-093 — cochée.** Mêmes commandes : whitelist, taille maximale et images
  distantes globales non modifiables ; aucune route de récupération par défaut.
- **SF-104 — cochée.** `node --test tests/server.test.mjs` : vraies requêtes HTTP sur
  une adresse loopback, refus de `Host` et `Origin` étrangers, Origin absente, contenu
  non JSON, traversal dont `GET /../data/zero-mail.db`, fichiers cachés, symlinks
  sortants et CSP sur les réponses.

## Application locale

En cours. Les critères qui exigent l’interface ou le recalcul fonctionnel resteront
ouverts jusqu’à leurs preuves frontend et métier.

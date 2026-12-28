---
name: test-pruning
description: "Revoit régulièrement les tests pour supprimer les doublons et préserver les comportements utiles. À charger à chaque fin de lot, avant une PR qui ajoute ou modifie des tests, ou quand leur nombre et leurs recouvrements augmentent. Déclencheurs : /test-pruning, revue de tests, pruning, dette de tests."
user-invocable: true
---

# /test-pruning — revue régulière des tests

## Cadence

- À chaque fin de lot et avant toute PR qui ajoute ou modifie des tests.
- Dès que plusieurs tests vérifient le même comportement, qu'un test devient
  obsolète ou que la suite grossit sans couverture nouvelle identifiable.

## 1. Inventorier par comportement

- Lister les fichiers et noms de tests, puis associer chacun au comportement ou au
  risque qu'il protège, jamais seulement au fichier ou à la fonction qu'il appelle.
- Relever le nombre initial et la commande complète documentée dans `AGENTS.md`.
- Regrouper les recouvrements exacts et les cas qui pourraient être paramétrés.

## 2. Challenger chaque test

- **Conserver** les régressions de bugs corrigés et les protections des comportements
  critiques, même si leur intitulé ressemble à un autre test.
- **Regrouper** les doublons stricts et les variantes qui partagent les mêmes assertions.
- **Proposer la suppression** d'un test obsolète ou d'un test qui vérifie seulement la
  formulation d'un document sans comportement observable.
- Ne jamais supprimer un test pour réduire artificiellement le compte ou faire passer
  une suite rouge. Un échec révèle d'abord un problème à corriger.

## 3. Faire approuver le changement

- Présenter un tableau court : test, décision conserver/regrouper/supprimer, raison et
  comportement préservé.
- Toute modification ou suppression d'un test existant exige l'approbation explicite de
  l'utilisateur. Les nouveaux tests d'un comportement non couvert peuvent être ajoutés.
- Ne pas mélanger le pruning à une autre évolution fonctionnelle dans le même commit.

## 4. Vérifier et rapporter

- Exécuter d'abord les tests ciblés, puis `npm test` pour la suite complète.
- Rapporter les comptes avant/après, les comportements préservés et les suppressions
  approuvées. Si un test échoue, corriger la cause plutôt que de le retirer.

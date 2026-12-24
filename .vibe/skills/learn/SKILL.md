---
name: learn
description: "Capitalise une leçon réutilisable après un heurt de workflow ou sur /learn. À charger quand une correction utilisateur révèle une règle manquante, un doute sur le dépôt ou les branches, un artefact inutile ou une dette de tests. Déclencheurs : /learn, « retiens cette leçon », correction répétée ou friction de développement."
user-invocable: true
---

# /learn — capitaliser sans accumuler de configuration inutile

## Déclenchement

- Sur invocation explicite `/learn` ou « retiens cette leçon ».
- Dès qu'un heurt est détecté : mauvais dépôt, correction répétée, demande ambiguë,
  branche ou artefact inutile, tests dupliqués. Annoncer le heurt en une phrase et
  charger ce skill sans attendre la fin de session.
- Ne créer aucun hook et ne pas déclencher une réflexion automatique à chaque arrêt.

## 1. Établir les faits

- Lire le `AGENTS.md` du projet, `git status`, la branche et les remotes. Identifier le
  dépôt avec certitude ; demander à l'utilisateur s'il reste un doute.
- Distinguer les faits observés, la préférence utilisateur et les hypothèses. Ne pas
  déduire une règle d'une activité GitHub approchante.
- Utiliser le fil de la session et les outils déjà exécutés. Si plusieurs transcripts
  sont possibles, demander le bon export plutôt que de choisir au timestamp.
- Pour une demande vague, reformuler l'intention et poser une question courte avec
  options si la cible, le périmètre ou le livrable reste incertain.

## 2. Formuler une leçon unique

- Écrire une leçon par heurt : fait observable, raison du changement et exemple
  d'application. Ne pas transformer une préférence ponctuelle en règle générale.
- Préférer un commentaire contextualisé au fichier ou à l'étape concernée. Ne créer
  ni journal, ni branche, ni artefact séparé sans demande explicite et utilité claire.
- Si plusieurs leçons sont nécessaires, les présenter groupées en une seule décision.

## 3. Choisir la cible

- Règle spécifique au dépôt : `AGENTS.md`.
- Processus réutilisable : `.vibe/skills/<nom>/SKILL.md`, avec un déclencheur explicite.
- Cas ne relevant ni de l'un ni de l'autre : proposer une mémoire versionnée dans le
  dépôt et demander où la ranger. Ne créer aucune mémoire externe silencieusement.
- Dans zero-mail, ne modifier ni la config Vibe globale ni `claude-config` sans une
  nouvelle demande explicite de l'utilisateur.

## 4. Proposer puis appliquer

- En détection automatique, présenter la leçon, la cible et le diff envisagé avant
  d'écrire. Sur `/learn` explicite, annoncer la cible et appliquer dans le dépôt si la
  demande couvre déjà ce changement.
- Toujours demander une approbation séparée pour supprimer un test existant, modifier
  une config globale, pousser vers un autre dépôt ou créer une branche/artefact.
- Respecter les branches standard du projet : un sujet court, une seule PR, aucun
  suffixe de session ou artefact jetable.

## 5. Vérifier et rapporter

- Exécuter les tests concernés puis la suite complète si le changement le justifie.
- Valider le frontmatter YAML des skills avec le parseur Vibe lorsqu'il est disponible.
- Rapporter le fichier modifié, la règle ajoutée, les vérifications et les arbitrages
  restant à l'utilisateur. Ne rien déployer.

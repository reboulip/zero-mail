---
name: mail-assistant
description: "Load this skill for any task in the zero-mail project involving Gmail or Google Calendar: trier et résumer les mails non lus, proposer des étiquettes, préparer des brouillons de réponse, proposer des créneaux de rendez-vous, ou générer les exports JSON (app/data/export-*.json) consommés par l'app web locale. Ne pas charger pour du code frontend pur."
---

# Mail Assistant (zero-mail)

Skill projet qui pilote les connecteurs Gmail et Google Calendar de l'agent Vibe
pour les cas d'usage du projet zero-mail. Lire aussi `AGENTS.md` à la racine du
projet : les règles y sont contraignantes (français, validation par étape,
aucun secret, aucun envoi de mail et Calendar en lecture seule).

## Règles absolues

1. **Aucun envoi de mail** (`send_draft` ou équivalent), sous aucune forme et
   même après validation explicite de l'utilisateur.
2. **Aucune modification Gmail** (étiquette posée ou brouillon créé) sans
   validation explicite préalable. **Calendar est en lecture seule** : aucune
   création, modification, suppression d'événement ou invitation, même après
   validation. Proposer d'abord, agir ensuite pour les seules actions autorisées.
3. **Aucun secret** dans les fichiers du projet : jamais de token, d'en-tête
   d'authentification ou de pièce jointe dans un export.
4. Répondre en français.

## Cas d'usage 1 — Résumer et trier les mails non lus

1. Lister les non lus : `tools.connector_gmail.search_threads` avec la requête
   Gmail `is:unread in:inbox` (pageSize 20 par défaut, 50 max).
2. Pour les threads prioritaires, récupérer le corps avec
   `tools.connector_gmail.get_thread` (défaut FULL_CONTENT). Ne pas fetcher tous
   les corps si le snippet suffit.
3. Produire pour chaque thread : un résumé en 1-3 phrases, une priorité
   proposée (`haute` / `moyenne` / `basse`, justifiée en une phrase), et des
   étiquettes proposées parmi les labels existants
   (`tools.connector_gmail.list_labels`).
4. Présenter le tri à l'utilisateur. N'appliquer les étiquettes
   (`tools.connector_gmail.label_thread`, avec les **ids** de labels) qu'après
   validation explicite. Proposer la création de label
   (`create_label`) si aucune étiquette existante ne convient, là encore après
   validation.

Critères de priorité suggérés (adapter au contexte de l'utilisateur) :
expéditeur connu et direct, demande avec échéance, relance, vs newsletter /
notification / publicité (plutôt basses).

## Cas d'usage 2 — Préparer des brouillons ou réponses

1. Rédiger la proposition de réponse et la **montrer intégralement** à
   l'utilisateur (destinataires, objet, corps).
2. Ne créer le brouillon Gmail (`tools.connector_gmail.create_draft`, avec
   `replyToMessageId` pour une réponse) qu'après validation explicite.
3. Rappeler à l'utilisateur que le prototype ne comporte aucune fonction d'envoi ;
   l'envoi manuel dans Gmail reste une action externe à l'application.

## Cas d'usage 3 — Proposer des créneaux de rendez-vous

1. Lire les événements existants avec
   `tools.connector_google_calendar.list_events` sur la fenêtre demandée
   (startTime/endTime ISO 8601, timeZone IANA explicite, ex. `Europe/Paris`).
2. Déduire des créneaux libres compatibles avec la durée souhaitée et les
   préférences de l'utilisateur (horaires travaillés, marge entre réunions).
3. Présenter les créneaux proposés sans créer ni modifier d'événement et sans
   inviter de participant. Toute écriture Calendar reste hors scope, même après
   validation explicite du créneau choisi.

## Cas d'usage 4 — Exporter des données pour l'app web locale

Quand l'utilisateur demande de « rafraîchir le dashboard » ou équivalent :

1. Collecter les données via les cas d'usage 1 et 3 (non lus + créneaux).
2. Écrire les fichiers `app/data/export-mails.json` et
   `app/data/export-calendar.json` en respectant **strictement** le format
   décrit dans `export-format.md` (même dossier que ce SKILL.md).
3. Assainir : pas de token, pas de pièce jointe, corps tronqués à 500 caractères,
   adresses email masquées si l'utilisateur le demande (`j***@example.com`).
4. Confirmer à l'utilisateur quels fichiers ont été écrits et la date de
   génération. Lui rappeler que ces fichiers sont listés dans `.gitignore`
   (préfixe `export-`) et ne doivent pas être commités.

L'app web locale lit ces exports ; elle ne se connecte à aucun service externe.

## Hors scope pour l'instant

- OneDrive / documents : aucun connecteur disponible. Piste documentée : dossier
  local synchronisé, ou évolution future vers Microsoft Graph. Ne pas improviser
  un accès.
- Envoi automatique, règles de tri automatiques, connexion de l'app web directe
  aux API Google : interdits par les règles du projet à ce stade.
- Tout envoi de mail et toute création, modification, suppression Calendar ou
  invitation : interdits dans le prototype, y compris après double confirmation.

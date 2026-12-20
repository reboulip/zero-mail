# Architecture — zero-mail

Document de référence des décisions d'architecture. Les décisions sont numérotées
(D1, D2…) et validées avec l'utilisateur. Toute modification passe par une nouvelle
décision documentée ici.

## Principes

- **L'app web est une vue légère** : elle lit la base locale, affiche le dashboard
  et capture les décisions de l'utilisateur. Aucun appel externe depuis l'app.
- **L'agent Vibe porte l'intelligence** : pré-traitement avant affichage (résumés,
  priorités, créneaux) et post-traitement des décisions (actions Gmail/Calendar).
- **La base locale est le point de rendez-vous** entre l'app et l'agent.
- **Aucune action sans trace** : toute action outbound est une décision tracée,
  qui constitue la validation explicite de l'utilisateur.

## D1 — Stockage local : SQLite

- Source de vérité de l'app : base SQLite `app/data/zero-mail.db`.
- Driver : module natif `node:sqlite` (Node.js récent, validé sur v26). **Zéro
  dépendance npm**, la règle « pas de build, pas d'install » est conservée.
- Réglage : mode **WAL** + `busy_timeout`, car deux processus écrivent (le skill
  via l'agent, le serveur de l'app).
- Les fichiers JSON ne sont plus la source de vérité. Des exports JSON peuvent
  encore servir de **staging temporaire** pour l'ingestion (lot 5), mais sont
  jetables.

## D2 — Registre des décisions (outbox) et validation

- Table `decisions` : registre de **toutes les actions outbound/egress**
  (étiquettes, brouillons, événements Calendar, marquage lu réel).
- Chaque décision porte : type d'action, **payload JSON complet** (contenu édité
  dans le dashboard, pas un simple « oui »), statut
  `pending → in_progress → done / failed / cancelled`, résultat (ids distants
  Gmail/Calendar), timestamps.
- **L'action dans le dashboard constitue la validation explicite** : elle est
  tracée dans le registre, ce qui la rend auditable.
- **Niveaux de validation par risque** :
  - Niveau 1 (réversible : brouillon, étiquette) : un clic clair, tracée.
  - Niveau 2 (à risque : envoi, suppression, invitation notifiée) : double
    confirmation. **Hors scope du prototype** : l'envoi de mail reste interdit.
- Les interactions purement locales (navigation, filtres, sélection) ne sont
  **pas** des décisions : elles ne sont pas tracées dans le registre.

## D3 — Logs techniques

- Les événements qui ne sont pas des actions outbound (erreurs, informations
  d'exécution) vont dans un **fichier de log simple**, pas en base.
- **Purge/rotation obligatoire** pour éviter l'excès de volume à terme
  (rotation par taille ou par âge, script local).

## D4 — Boucle de synchronisation (deux triggers explicites)

Aucune exécution automatique sans demande explicite. Deux triggers :

1. **Demande dans le chat** : « applique mes décisions » → le skill lit les
   décisions `pending` et exécute.
2. **Bouton « Synchroniser » dans l'app** : pose un drapeau `sync_requested`
   en base (table `meta`). Une **loop planifiée** surveille ce drapeau pendant
   que la session Vibe est active et déclenche le skill.

Limites documentées :
- La loop planifiée ne tourne que **session active** ; les déclenchements manqués
  ne sont pas rattrapés. Sinon, la synchro a lieu au prochain message dans le chat.
- **Pas de loop qui prend toutes les actions automatiquement** : chaque synchro
  est précédée d'une demande explicite (message ou bouton).

## D5 — Confiance et sécurité

- La base est une **entrée non fiable** pour l'agent : le skill re-valide chaque
  décision contre une whitelist de types d'actions et les règles du projet
  (**jamais d'envoi de mail**) avant d'agir.
- Idempotence : statuts de décision + ids distants tracés ; en cas de crash
  pendant l'exécution, la reprise ne duplique pas les actions.
- Aucun secret dans le projet ; les données personnelles en base et les logs
  sont exclus du commit (`.gitignore`).

## D6 — Schéma de base (cible)

- `mails` : id, thread, expéditeur, objet, date, non lu, snippet, résumé,
  priorité + justification, labels proposés, brouillon suggéré, last_synced_at.
- `calendar_events` : id, titre, début, fin, lieu.
- `proposed_slots` : début, fin, label.
- `labels` : cache des étiquettes Gmail (id, nom).
- `decisions` : registre des actions outbound (voir D2).
- `meta` : clé/valeur, dont `sync_requested` (voir D4).

## Flux

Pré-traitement (agent) : Gmail/Calendar → skill → ingest → SQLite → dashboard.

Décision (utilisateur) : dashboard → clic tracée → `decisions` (`pending`).

Post-traitement (agent, sur trigger D4) : `decisions` pending → validation
politique → actions Gmail/Calendar → statut `done` + ids distants → dashboard.

## Vision long terme (documentée, non implémentée)

- Worker en arrière-plan dans un conteneur Docker sur VPS : la synchro devient
  réellement asynchrone, sans dépendre d'une session Vibe active.
- Identifiants OAuth propres (Google, Microsoft Graph pour OneDrive).
- Postgres remplace SQLite à ce stade.
- Consommation de l'API Mistral (facturation pay-as-you-go).

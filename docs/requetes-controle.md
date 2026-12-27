# Requêtes de contrôle — lot 1 (socle SQLite initial)

**Périmètre historique :** ce document décrit le schéma physique initial du lot 1,
sous-ensemble de l'ancienne D6, et non la cible logique D6 précisée au lot 2. Les
requêtes ci-dessous s'appliquent à `schema_version = 1` avant migration. La cible et
le mapping de migration sont dans `docs/architecture.md` et l'annexe A de
`docs/specs-fonctionnelles.md`.

Vérification de la base après `node scripts/db.mjs init --demo`. Sans `--db`, son
chemin est `%APPDATA%\zero-mail\zero-mail.db` sous Windows,
`$XDG_DATA_HOME/zero-mail/zero-mail.db` sinon, avec repli `app/data/zero-mail.db`.
Deux façons de les exécuter :

- **Sans client SQL** : `node scripts/db.mjs check` (exécute exactement les
  requêtes ci-dessous via `node:sqlite`, zéro dépendance) ;
- **En SQL pur** : avec n'importe quel client SQLite (CLI `sqlite3`, DB Browser…)
  en ouvrant le chemin de base affiché par la commande ou passé via `--db`.

Les résultats attendus ci-dessous correspondent à une base **neuve avec démo**
(`init --demo` ou `reset --yes --demo`, qui crée une sauvegarde horodatée préalable). Les dates de démo sont relatives à l'horloge du seed : elles diffèrent à
chaque réinitialisation, mais les volumes et distributions sont stables.

## Schéma physique initial du lot 1 (sous-ensemble de l'ancienne D6)

- `mails` : `id` (PK), `thread_id`, `sender`, `subject`, `date`, `unread`
  (0/1, CHECK), `snippet`, `summary`, `priority` (CHECK `haute`/`moyenne`/`basse`
  ou NULL), `priority_reason`, `proposed_labels` (tableau JSON de noms de labels),
  `suggested_draft`, `last_synced_at`.
- `calendar_events` : `id` (PK), `title`, `start`, `end`, `location`.
- `proposed_slots` : `id` (PK auto), `start`, `end`, `label`.
- `labels` : `id` (PK, identifiant Gmail), `name` (UNIQUE).
- `decisions` : `id` (PK auto), `action_type`, `payload` (JSON complet, D2),
  `status` (CHECK `pending`/`in_progress`/`done`/`failed`/`cancelled`, défaut
  `pending`), `result` (JSON : ids distants), `created_at`, `updated_at`.
- `meta` : `key` (PK), `value` — dont `sync_requested` (D4) et `schema_version`.

Choix physiques : dates en TEXT ISO 8601 UTC normalisées par `toUtcIso()`
(tri lexical = tri chronologique), avec le fuseau IANA conservé séparément pour
l'affichage ; JSON stocké en TEXT ; la whitelist des `action_type` est
appliquée par le skill (D5), pas par une contrainte SQL. Index sur
`mails(unread)`, `mails(priority)`, `decisions(status)`.

## Requêtes et résultats attendus (base neuve)

### 1. Volumes par table

```sql
SELECT 'mails' AS table_name, COUNT(*) AS n FROM mails
UNION ALL SELECT 'calendar_events', COUNT(*) FROM calendar_events
UNION ALL SELECT 'proposed_slots', COUNT(*) FROM proposed_slots
UNION ALL SELECT 'labels', COUNT(*) FROM labels
UNION ALL SELECT 'decisions', COUNT(*) FROM decisions;
```

Attendu : `mails` 7, `calendar_events` 3, `proposed_slots` 2, `labels` 3,
`decisions` 0 (le registre est vide tant que l'utilisateur n'a rien validé).

### 2. Mails non lus

```sql
SELECT COUNT(*) AS non_lus FROM mails WHERE unread = 1;
```

Attendu : 6 (7 mails de démo dont 1 déjà lu).

### 3. Répartition par priorité

```sql
SELECT COALESCE(priority, '(non traité)') AS priorite, COUNT(*) AS n
FROM mails GROUP BY priority ORDER BY priorite;
```

Attendu : `haute` 2, `moyenne` 2, `basse` 2, `(non traité)` 1 (mail dont
l'agent n'a pas encore produit résumé/priorité).

### 4. Événements calendar

```sql
SELECT id, title, start, end, location FROM calendar_events ORDER BY start;
```

Attendu : 3 lignes (`evt-001` à `evt-003`), dates dans le futur relatives au seed.

### 5. Créneaux proposés

```sql
SELECT start, end, label FROM proposed_slots ORDER BY start;
```

Attendu : 2 lignes, aucun chevauchement avec les événements (vérifié par test).

### 6. Registre des décisions par statut

```sql
SELECT status, COUNT(*) AS n FROM decisions GROUP BY status;
```

Attendu : aucune ligne sur une base neuve.

### 7. Méta (dont drapeau de synchro D4)

```sql
SELECT key, value FROM meta ORDER BY key;
```

Attendu : `schema_version` = 1, `sync_requested` = 0, `seeded_at` = date du seed.

## Tests automatisés

`node --test` couvre le schéma physique initial du lot 1, le seed (volumes, priorités, threads,
JSON des labels, cohérence des dates), l'idempotence de `init`, le `reset`, les
contraintes CHECK et la CLI bout en bout. Les tests utilisent des bases
jetables dans le dossier temporaire : ils ne touchent jamais la base utilisateur.


---

## Contrôle du schéma courant v2 après migration (lot 4)

`node scripts/db.mjs check` ajoute les requêtes suivantes lorsque `schema_version = 2`.
Les tables legacy sont conservées pour la traçabilité de la migration ; l'application
lit le contrat logique ci-dessous.

```sql
SELECT 'conversations' AS table_name, COUNT(*) AS n FROM conversations
UNION ALL SELECT 'messages', COUNT(*) FROM messages
UNION ALL SELECT 'analyses', COUNT(*) FROM analyses
UNION ALL SELECT 'drafts', COUNT(*) FROM drafts
UNION ALL SELECT 'tasks', COUNT(*) FROM tasks
UNION ALL SELECT 'requests', COUNT(*) FROM requests;

SELECT needs_revalidation, COUNT(*) AS n FROM analyses GROUP BY needs_revalidation;
SELECT status, COUNT(*) AS n FROM projection_gaps GROUP BY status;
SELECT key, value, version, updated_at FROM settings ORDER BY key;
```

Sur une base de démo migrée, les volumes attendus sont `conversations` 6, `messages` 7,
`analyses` 6, `drafts` 1, `tasks` 0 et `requests` 0. Les six analyses legacy sont
marquées à revalider, les anciens créneaux sont marqués `revalidate`, et les réglages
par défaut SF-090 sont présents. `sync_requested` est preservé dans `meta` sans créer
de demande d'application.

La commande `node scripts/db.mjs migrate` produit une sauvegarde
`zero-mail-backup-<horodatage>.sqlite` et un rapport `zero-mail-migration-<horodatage>.json`
dans le dossier de la base. Ces fichiers sont exclus du commit par `.gitignore` et créés
avec des permissions `600`. Le rapport contient uniquement des volumes, compteurs de
conflits et champs à revalider, sans contenu de mail ni identifiant de thread.

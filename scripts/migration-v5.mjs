import {
  createCurrentSchema as createV2CurrentSchema,
  getSchemaVersion,
  toUtcIso,
} from './migration.mjs';
import { ensureV3Schema, migrateV2ToV3 } from './migration-v3.mjs';
import { ensureV4Schema, migrateV3ToV4 } from './migration-v4.mjs';

export const SCHEMA_VERSION = '5';

function count(db, table) {
  return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

function addColumn(db, table, column, definition) {
  const exists = db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().some(row => row.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function ensureV5Schema(db) {
  addColumn(db, 'conversations', 'archived_at', "TEXT CHECK (archived_at IS NULL OR archived_at LIKE '%Z')");
  addColumn(db, 'conversations', 'remote_labels_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, 'conversations', 'calendar_suggestion_json', 'TEXT');
  addColumn(db, 'messages', 'from_me', 'INTEGER NOT NULL DEFAULT 0 CHECK (from_me IN (0, 1))');
  addColumn(db, 'analyses', 'deadline_relative', 'INTEGER NOT NULL DEFAULT 0 CHECK (deadline_relative IN (0, 1))');
  addColumn(db, 'tasks', 'needs_revalidation', 'INTEGER NOT NULL DEFAULT 0 CHECK (needs_revalidation IN (0, 1))');
  db.exec(`
    CREATE TABLE IF NOT EXISTS theme_proposals (
      id INTEGER PRIMARY KEY,
      action TEXT NOT NULL CHECK (action IN ('create', 'rename', 'merge', 'delete')),
      theme_name TEXT NOT NULL,
      destination_name TEXT,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'cancelled')),
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z'),
      updated_at TEXT NOT NULL CHECK (updated_at LIKE '%Z'),
      decided_at TEXT CHECK (decided_at IS NULL OR decided_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS sync_gaps (
      id INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES conversations(thread_id) ON DELETE CASCADE,
      mapping_id INTEGER NOT NULL REFERENCES label_mappings(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'missing_remote' CHECK (kind IN ('missing_remote', 'different_remote')),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
      detected_at TEXT NOT NULL CHECK (detected_at LIKE '%Z'),
      resolved_at TEXT CHECK (resolved_at IS NULL OR resolved_at LIKE '%Z'),
      UNIQUE (thread_id, mapping_id, kind)
    );

    CREATE INDEX IF NOT EXISTS idx_theme_proposals_status ON theme_proposals (status);
    CREATE INDEX IF NOT EXISTS idx_sync_gaps_status ON sync_gaps (status);
    CREATE INDEX IF NOT EXISTS idx_conversations_archived ON conversations (archived_at);
    CREATE INDEX IF NOT EXISTS idx_rex_events_created ON rex_events (created_at);
  `);
}

export function migrateV4ToV5(db, { now: nowValue = Date.now() } = {}) {
  const previousVersion = getSchemaVersion(db);
  if (previousVersion !== '4') {
    throw new Error(`Migration v4 → v5 impossible depuis la version ${previousVersion ?? 'absente'}`);
  }
  const now = toUtcIso(new Date(nowValue));
  ensureV5Schema(db);
  db.prepare(`UPDATE conversations SET archived_at = (
      SELECT MAX(o.updated_at) FROM decision_operations o
      JOIN decisions d ON d.id = o.decision_id
      WHERE o.target = conversations.thread_id AND o.operation_type = 'archive_thread'
        AND o.status = 'done'
    ) WHERE inbox = 0 AND archived_at IS NULL`).run();
  db.prepare("UPDATE meta SET value = ? WHERE key = 'migration_version'").run(SCHEMA_VERSION);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'migrated_at'").run(now);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(SCHEMA_VERSION);
  return {
    fromVersion: '4',
    toVersion: SCHEMA_VERSION,
    migratedAt: now,
    changes: [
      'conversations.archived_at', 'conversations.remote_labels_json',
      'conversations.calendar_suggestion_json', 'messages.from_me',
      'analyses.deadline_relative', 'tasks.needs_revalidation',
      'theme_proposals', 'sync_gaps',
    ],
    volumes: {
      read: {
        conversations: count(db, 'conversations'),
        decisions: count(db, 'decisions'),
        rex_events: count(db, 'rex_events'),
      },
      written: {
        conversations: count(db, 'conversations'),
        decisions: count(db, 'decisions'),
        rex_events: count(db, 'rex_events'),
        theme_proposals: count(db, 'theme_proposals'),
        sync_gaps: count(db, 'sync_gaps'),
      },
    },
  };
}

export function createCurrentSchema(db, options = {}) {
  const version = getSchemaVersion(db);
  if (['1', '2', '3', '4'].includes(version)) {
    throw new Error(`Migration requise depuis la version ${version} : utiliser migrateDb ou la CLI migrate`);
  }
  if (version && version !== SCHEMA_VERSION) {
    throw new Error(`Version de schéma ${version} non supportée (version attendue : ${SCHEMA_VERSION})`);
  }
  if (version === SCHEMA_VERSION) {
    createV2CurrentSchema(db, options);
    ensureV3Schema(db);
    ensureV4Schema(db);
    ensureV5Schema(db);
    return null;
  }
  createV2CurrentSchema(db, options);
  migrateV2ToV3(db, options);
  migrateV3ToV4(db, options);
  return migrateV4ToV5(db, options);
}

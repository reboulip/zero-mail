import {
  createCurrentSchema as createV2CurrentSchema,
  getSchemaVersion,
  toUtcIso,
} from './migration.mjs';
import { ensureV3Schema, migrateV2ToV3 } from './migration-v3.mjs';

export const SCHEMA_VERSION = '4';

function count(db, table) {
  return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

function addColumn(db, table, column, definition) {
  const exists = db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().some(row => row.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function ensureV4Schema(db) {
  addColumn(db, 'requests', 'result_json', 'TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS rex_events (
      id INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES conversations(thread_id) ON DELETE CASCADE,
      analysis_id INTEGER REFERENCES analyses(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL CHECK (event_type IN ('consultation', 'feedback', 'correction')),
      payload_json TEXT NOT NULL DEFAULT '{}',
      manual INTEGER NOT NULL DEFAULT 0 CHECK (manual IN (0, 1)),
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z')
    );

    CREATE INDEX IF NOT EXISTS idx_rex_events_thread ON rex_events (thread_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_rex_events_analysis ON rex_events (analysis_id, event_type);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_rex_consultation_analysis
      ON rex_events (thread_id, analysis_id) WHERE event_type = 'consultation';
  `);
}

export function migrateV3ToV4(db, { now: nowValue = Date.now() } = {}) {
  const previousVersion = getSchemaVersion(db);
  if (previousVersion !== '3') {
    throw new Error(`Migration v3 → v4 impossible depuis la version ${previousVersion ?? 'absente'}`);
  }
  const now = toUtcIso(new Date(nowValue));
  ensureV4Schema(db);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'migration_version'").run(SCHEMA_VERSION);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'migrated_at'").run(now);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(SCHEMA_VERSION);
  return {
    fromVersion: '3',
    toVersion: SCHEMA_VERSION,
    migratedAt: now,
    changes: ['requests.result_json', 'rex_events', 'idx_rex_events_thread', 'idx_rex_events_analysis'],
    volumes: {
      read: { rex_events: count(db, 'rex_events') },
      written: { rex_events: count(db, 'rex_events'), rex_reports: count(db, 'rex_reports') },
    },
  };
}

export function createCurrentSchema(db, options = {}) {
  const version = getSchemaVersion(db);
  if (version === '1' || version === '2' || version === '3') {
    throw new Error(`Migration requise depuis la version ${version} : utiliser migrateDb ou la CLI migrate`);
  }
  if (version && version !== SCHEMA_VERSION) {
    throw new Error(`Version de schéma ${version} non supportée (version attendue : ${SCHEMA_VERSION})`);
  }
  if (version === SCHEMA_VERSION) {
    createV2CurrentSchema(db, options);
    ensureV3Schema(db);
    ensureV4Schema(db);
    return null;
  }
  createV2CurrentSchema(db, options);
  migrateV2ToV3(db, options);
  return migrateV3ToV4(db, options);
}

import {
  createCurrentSchema as createV2CurrentSchema,
  getSchemaVersion,
  toUtcIso,
} from './migration.mjs';

export const SCHEMA_VERSION = '3';

function columnExists(db, table, column) {
  return db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().some(row => row.name === column);
}

function addColumn(db, table, column, definition) {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function count(db, table) {
  return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

export function ensureV3Schema(db) {
  addColumn(db, 'analyses', 'phishing_json', 'TEXT');
  addColumn(db, 'conversations', 'last_error_json', 'TEXT');
  addColumn(db, 'decisions', 'request_id', 'INTEGER');
  addColumn(db, 'decisions', 'reviewed_at', "TEXT CHECK (reviewed_at IS NULL OR reviewed_at LIKE '%Z')");
  addColumn(db, 'decisions', 'confirmed_at', "TEXT CHECK (confirmed_at IS NULL OR confirmed_at LIKE '%Z')");
  addColumn(db, 'decisions', 'cancelled_at', "TEXT CHECK (cancelled_at IS NULL OR cancelled_at LIKE '%Z')");
  addColumn(db, 'proposed_slots', 'thread_id', 'TEXT');
  addColumn(db, 'proposed_slots', 'overlap_json', "TEXT NOT NULL DEFAULT '[]'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS rex_reports (
      id INTEGER PRIMARY KEY,
      thread_id TEXT REFERENCES conversations(thread_id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'cancelled')),
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z'),
      updated_at TEXT NOT NULL CHECK (updated_at LIKE '%Z'),
      decided_at TEXT CHECK (decided_at IS NULL OR decided_at LIKE '%Z')
    );

    CREATE INDEX IF NOT EXISTS idx_decisions_request ON decisions (request_id);
    CREATE INDEX IF NOT EXISTS idx_rex_reports_status ON rex_reports (status);
  `);
}

export function migrateV2ToV3(db, { now: nowValue = Date.now() } = {}) {
  const previousVersion = getSchemaVersion(db);
  if (previousVersion !== '2') {
    throw new Error(`Migration v2 → v3 impossible depuis la version ${previousVersion ?? 'absente'}`);
  }
  const now = toUtcIso(new Date(nowValue));
  ensureV3Schema(db);
  const insertMeta = db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)');
  insertMeta.run('migration_version', SCHEMA_VERSION);
  insertMeta.run('migrated_at', now);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'migration_version'").run(SCHEMA_VERSION);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'migrated_at'").run(now);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(SCHEMA_VERSION);
  return {
    fromVersion: '2',
    toVersion: SCHEMA_VERSION,
    migratedAt: now,
    changes: [
      'analyses.phishing_json',
      'conversations.last_error_json',
      'decisions.request_id',
      'decisions.reviewed_at',
      'decisions.confirmed_at',
      'decisions.cancelled_at',
      'proposed_slots.thread_id',
      'proposed_slots.overlap_json',
      'rex_reports',
    ],
    volumes: {
      read: {
        conversations: count(db, 'conversations'),
        messages: count(db, 'messages'),
        decisions: count(db, 'decisions'),
        requests: count(db, 'requests'),
      },
      written: {
        conversations: count(db, 'conversations'),
        messages: count(db, 'messages'),
        decisions: count(db, 'decisions'),
        requests: count(db, 'requests'),
        rex_reports: count(db, 'rex_reports'),
      },
    },
  };
}

export function createCurrentSchema(db, options = {}) {
  const version = getSchemaVersion(db);
  if (version === '1' || version === '2') {
    throw new Error(`Migration requise depuis la version ${version} : utiliser migrateDb ou la CLI migrate`);
  }
  if (version && version !== SCHEMA_VERSION) {
    throw new Error(`Version de schéma ${version} non supportée (version attendue : ${SCHEMA_VERSION})`);
  }
  if (version === SCHEMA_VERSION) {
    createV2CurrentSchema(db, options);
    ensureV3Schema(db);
    return null;
  }
  createV2CurrentSchema(db, options);
  return migrateV2ToV3(db, options);
}

export const INITIAL_SCHEMA_VERSION = '1';
export const SCHEMA_VERSION = '2';

export function toUtcIso(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('Date ISO 8601 invalide');
    return value.toISOString();
  }
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new Error('Date ISO 8601 avec fuseau explicite requise');
  }
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) throw new Error(`Date ISO 8601 invalide : ${value}`);
  return new Date(timestamp).toISOString();
}

export function getSchemaVersion(db) {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  if (!table) return null;
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  return row?.value ?? null;
}

function tableExists(db, table) {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function columnExists(db, table, column) {
  return db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().some(row => row.name === column);
}

function addColumn(db, table, column, definition) {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function createLegacyTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mails (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      sender TEXT NOT NULL,
      subject TEXT NOT NULL,
      date TEXT NOT NULL,
      unread INTEGER NOT NULL DEFAULT 1 CHECK (unread IN (0, 1)),
      snippet TEXT,
      summary TEXT,
      priority TEXT CHECK (priority IS NULL OR priority IN ('haute', 'moyenne', 'basse')),
      priority_reason TEXT,
      proposed_labels TEXT,
      suggested_draft TEXT,
      last_synced_at TEXT
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      start TEXT NOT NULL,
      end TEXT NOT NULL,
      location TEXT
    );

    CREATE TABLE IF NOT EXISTS proposed_slots (
      id INTEGER PRIMARY KEY,
      start TEXT NOT NULL,
      end TEXT NOT NULL,
      label TEXT
    );

    CREATE TABLE IF NOT EXISTS labels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS decisions (
      id INTEGER PRIMARY KEY,
      action_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'in_progress', 'done', 'failed', 'cancelled')),
      result TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_mails_unread ON mails (unread);
    CREATE INDEX IF NOT EXISTS idx_mails_priority ON mails (priority);
    CREATE INDEX IF NOT EXISTS idx_decisions_status ON decisions (status);
  `);
}

export function createInitialSchema(db) {
  const version = getSchemaVersion(db);
  if (version && version !== INITIAL_SCHEMA_VERSION) {
    throw new Error(`Version de schéma ${version} non supportée pour le schéma initial`);
  }
  createLegacyTables(db);
  const insertMeta = db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)');
  insertMeta.run('schema_version', INITIAL_SCHEMA_VERSION);
  insertMeta.run('sync_requested', '0');
}

function alterLegacyTables(db) {
  addColumn(db, 'labels', 'status', "TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'obsolete'))");
  addColumn(db, 'labels', 'updated_at', 'TEXT CHECK (updated_at IS NULL OR updated_at LIKE \'%Z\')');
  addColumn(db, 'calendar_events', 'source_version', 'TEXT');
  addColumn(db, 'calendar_events', 'privacy', "TEXT NOT NULL DEFAULT 'unknown' CHECK (privacy IN ('unknown', 'private', 'public'))");
  addColumn(db, 'calendar_events', 'updated_at', 'TEXT CHECK (updated_at IS NULL OR updated_at LIKE \'%Z\')');
  addColumn(db, 'proposed_slots', 'request_id', 'INTEGER');
  addColumn(db, 'proposed_slots', 'events_version', 'TEXT');
  addColumn(db, 'proposed_slots', 'expires_at', 'TEXT CHECK (expires_at IS NULL OR expires_at LIKE \'%Z\')');
  addColumn(db, 'proposed_slots', 'status', "TEXT NOT NULL DEFAULT 'revalidate' CHECK (status IN ('revalidate', 'valid', 'expired', 'used'))");
  addColumn(db, 'proposed_slots', 'needs_revalidation', 'INTEGER NOT NULL DEFAULT 1 CHECK (needs_revalidation IN (0, 1))');
  addColumn(db, 'proposed_slots', 'created_at', 'TEXT CHECK (created_at IS NULL OR created_at LIKE \'%Z\')');
  addColumn(db, 'decisions', 'migration_review', 'INTEGER NOT NULL DEFAULT 0 CHECK (migration_review IN (0, 1))');
}

function createTargetTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      thread_id TEXT PRIMARY KEY,
      inbox INTEGER CHECK (inbox IS NULL OR inbox IN (0, 1)),
      inbox_since TEXT CHECK (inbox_since IS NULL OR inbox_since LIKE '%Z'),
      inbox_since_estimated INTEGER NOT NULL DEFAULT 1 CHECK (inbox_since_estimated IN (0, 1)),
      source_version TEXT,
      last_message_at TEXT CHECK (last_message_at IS NULL OR last_message_at LIKE '%Z'),
      last_synced_at TEXT CHECK (last_synced_at IS NULL OR last_synced_at LIKE '%Z'),
      needs_revalidation INTEGER NOT NULL DEFAULT 1 CHECK (needs_revalidation IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES conversations(thread_id) ON DELETE CASCADE,
      sender TEXT NOT NULL,
      subject TEXT NOT NULL,
      date TEXT CHECK (date IS NULL OR date LIKE '%Z'),
      unread INTEGER NOT NULL DEFAULT 1 CHECK (unread IN (0, 1)),
      snippet TEXT,
      content_text TEXT,
      content_html_sanitized TEXT,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      source_fingerprint TEXT,
      source_version TEXT
    );

    CREATE TABLE IF NOT EXISTS analyses (
      id INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES conversations(thread_id) ON DELETE CASCADE,
      message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      legacy_key TEXT UNIQUE,
      one_liner TEXT,
      type TEXT CHECK (type IS NULL OR type IN ('alire', 'action', 'reponse', 'inclassable')),
      confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
      justification TEXT,
      theme TEXT,
      importance TEXT CHECK (importance IS NULL OR importance IN ('haute', 'moyenne', 'basse')),
      proposed_labels_json TEXT,
      deadline_at TEXT CHECK (deadline_at IS NULL OR deadline_at LIKE '%Z'),
      deadline_source TEXT,
      deadline_origin TEXT CHECK (deadline_origin IS NULL OR deadline_origin IN ('declared', 'estimated', 'confirmed')),
      deadline_timezone TEXT,
      urgency_estimated_at TEXT CHECK (urgency_estimated_at IS NULL OR urgency_estimated_at LIKE '%Z'),
      source_version TEXT,
      analysis_version TEXT,
      needs_revalidation INTEGER NOT NULL DEFAULT 1 CHECK (needs_revalidation IN (0, 1)),
      manual INTEGER NOT NULL DEFAULT 0 CHECK (manual IN (0, 1)),
      selected INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0, 1)),
      created_at TEXT CHECK (created_at IS NULL OR created_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS drafts (
      id INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES conversations(thread_id) ON DELETE CASCADE,
      message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      legacy_key TEXT UNIQUE,
      content_text TEXT NOT NULL,
      remote_id TEXT,
      source_version TEXT,
      status TEXT NOT NULL DEFAULT 'candidate'
        CHECK (status IN ('candidate', 'pending', 'done', 'failed', 'cancelled', 'revalidate')),
      needs_revalidation INTEGER NOT NULL DEFAULT 1 CHECK (needs_revalidation IN (0, 1)),
      created_at TEXT CHECK (created_at IS NULL OR created_at LIKE '%Z'),
      updated_at TEXT CHECK (updated_at IS NULL OR updated_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS themes (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'obsolete', 'proposed')),
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z'),
      updated_at TEXT NOT NULL CHECK (updated_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS label_mappings (
      id INTEGER PRIMARY KEY,
      legacy_key TEXT UNIQUE,
      label_id TEXT REFERENCES labels(id) ON DELETE SET NULL,
      label_name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'unknown' CHECK (kind IN ('unknown', 'type', 'theme', 'reply')),
      value TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'obsolete')),
      needs_validation INTEGER NOT NULL DEFAULT 1 CHECK (needs_validation IN (0, 1)),
      created_at TEXT CHECK (created_at IS NULL OR created_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL UNIQUE REFERENCES conversations(thread_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      due_at TEXT CHECK (due_at IS NULL OR due_at LIKE '%Z'),
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done', 'cancelled')),
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z'),
      updated_at TEXT NOT NULL CHECK (updated_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES conversations(thread_id) ON DELETE CASCADE,
      analysis_id INTEGER REFERENCES analyses(id) ON DELETE SET NULL,
      proposed_value TEXT,
      corrected_value TEXT,
      comment TEXT,
      source_version TEXT,
      analysis_version TEXT,
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS decision_operations (
      id INTEGER PRIMARY KEY,
      legacy_key TEXT UNIQUE,
      decision_id INTEGER NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
      operation_type TEXT NOT NULL,
      target TEXT,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'in_progress', 'done', 'failed', 'cancelled')),
      result TEXT,
      remote_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      created_at TEXT CHECK (created_at IS NULL OR created_at LIKE '%Z'),
      updated_at TEXT CHECK (updated_at IS NULL OR updated_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS projection_gaps (
      id INTEGER PRIMARY KEY,
      decision_id INTEGER NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL REFERENCES conversations(thread_id) ON DELETE CASCADE,
      mapping_id INTEGER NOT NULL REFERENCES label_mappings(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z'),
      resolved_at TEXT CHECK (resolved_at IS NULL OR resolved_at LIKE '%Z'),
      UNIQUE (decision_id, mapping_id)
    );

    CREATE TABLE IF NOT EXISTS requests (
      id INTEGER PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('ingestion', 'reanalysis', 'application', 'attachment', 'calendar')),
      scope_json TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'review', 'confirmed', 'in_progress', 'done', 'failed', 'cancelled')),
      created_at TEXT NOT NULL CHECK (created_at LIKE '%Z'),
      updated_at TEXT NOT NULL CHECK (updated_at LIKE '%Z'),
      confirmed_at TEXT CHECK (confirmed_at IS NULL OR confirmed_at LIKE '%Z')
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
      updated_at TEXT NOT NULL CHECK (updated_at LIKE '%Z')
    );

    CREATE INDEX IF NOT EXISTS idx_messages_thread_date ON messages (thread_id, date);
    CREATE INDEX IF NOT EXISTS idx_analyses_thread_selected ON analyses (thread_id, selected);
    CREATE INDEX IF NOT EXISTS idx_drafts_thread ON drafts (thread_id);
    CREATE INDEX IF NOT EXISTS idx_operations_decision ON decision_operations (decision_id);
    CREATE INDEX IF NOT EXISTS idx_gaps_status ON projection_gaps (status);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON requests (status);
  `);
}

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function count(db, table) {
  return tableExists(db, table) ? db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n : 0;
}

function normalizeMigratedDate(value, invalid) {
  if (value === null || value === undefined || value === '') return null;
  try {
    return toUtcIso(value);
  } catch {
    invalid.count += 1;
    return null;
  }
}

function normalizeLegacyDates(db, invalid) {
  const definitions = [
    ['mails', 'id', ['date', 'last_synced_at']],
    ['calendar_events', 'id', ['start', 'end', 'updated_at']],
    ['proposed_slots', 'id', ['start', 'end', 'expires_at', 'created_at']],
    ['decisions', 'id', ['created_at', 'updated_at']],
    ['labels', 'id', ['updated_at']],
  ];
  for (const [table, primaryKey, columns] of definitions) {
    if (!tableExists(db, table)) continue;
    const available = columns.filter(column => columnExists(db, table, column));
    if (available.length === 0) continue;
    const rows = db.prepare(`SELECT ${primaryKey}, ${available.join(', ')} FROM ${table}`).all();
    const update = db.prepare(`UPDATE ${table} SET ${available.map(column => `${column} = ?`).join(', ')} WHERE ${primaryKey} = ?`);
    for (const row of rows) {
      const values = available.map(column => {
        const normalized = normalizeMigratedDate(row[column], invalid);
        return normalized ?? row[column];
      });
      update.run(...values, row[primaryKey]);
    }
  }
}

function migrateConversationsAndMessages(db, invalid) {
  const mails = db.prepare('SELECT * FROM mails ORDER BY thread_id, date, id').all();
  const threads = new Map();
  for (const mail of mails) {
    if (!threads.has(mail.thread_id)) threads.set(mail.thread_id, []);
    threads.get(mail.thread_id).push(mail);
  }

  const insertConversation = db.prepare(`INSERT OR IGNORE INTO conversations
    (thread_id, inbox, inbox_since, inbox_since_estimated, source_version,
     last_message_at, last_synced_at, needs_revalidation)
    VALUES (?, NULL, NULL, 1, NULL, ?, ?, 1)`);
  const insertMessage = db.prepare(`INSERT OR IGNORE INTO messages
    (id, thread_id, sender, subject, date, unread, snippet, content_text,
     content_html_sanitized, attachments_json, source_fingerprint, source_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, '[]', NULL, NULL)`);

  for (const [threadId, rows] of threads) {
    const dates = rows.map(row => normalizeMigratedDate(row.date, invalid)).filter(Boolean).sort();
    const synced = rows.map(row => normalizeMigratedDate(row.last_synced_at, invalid)).filter(Boolean).sort();
    insertConversation.run(threadId, dates.at(-1) ?? null, synced.at(-1) ?? null);
    for (const mail of rows) {
      insertMessage.run(
        mail.id,
        mail.thread_id,
        mail.sender,
        mail.subject,
        normalizeMigratedDate(mail.date, invalid),
        mail.unread,
        mail.snippet,
      );
    }
  }
  return { mails, threads };
}

function analysisSignature(mail) {
  return JSON.stringify([mail.summary, mail.priority, mail.priority_reason, mail.proposed_labels]);
}

function migrateAnalyses(db, mails, threads, now, invalid) {
  const insert = db.prepare(`INSERT OR IGNORE INTO analyses
    (thread_id, message_id, legacy_key, one_liner, type, confidence, justification,
     theme, importance, proposed_labels_json, deadline_at, deadline_source,
     deadline_origin, deadline_timezone, urgency_estimated_at, source_version,
     analysis_version, needs_revalidation, manual, selected, created_at)
    VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL, ?, ?, NULL, NULL, NULL, NULL, NULL,
            NULL, 'legacy-1', 1, 0, ?, ?)`);
  const conflicts = { analyses: 0, drafts: 0, decisions: 0 };
  const updateSelection = db.prepare('UPDATE analyses SET selected = ?, needs_revalidation = 1 WHERE legacy_key = ?');

  for (const [threadId, rows] of threads) {
    const candidates = rows.filter(mail => mail.summary !== null || mail.priority !== null
      || mail.priority_reason !== null || mail.proposed_labels !== null);
    const signatures = new Set(candidates.map(analysisSignature));
    const conflict = signatures.size > 1;
    if (conflict) conflicts.analyses += 1;
    const ordered = [...candidates].sort((a, b) => {
      const delta = (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0);
      return delta || a.id.localeCompare(b.id);
    });
    const selectedId = conflict ? null : ordered.at(-1)?.id;
    for (const mail of candidates) {
      const key = `legacy:${mail.id}`;
      insert.run(
        threadId,
        mail.id,
        key,
        mail.summary,
        mail.priority_reason,
        mail.priority,
        mail.proposed_labels,
        mail.id === selectedId ? 1 : 0,
        normalizeMigratedDate(mail.date, invalid) ?? now,
      );
      updateSelection.run(mail.id === selectedId ? 1 : 0, key);
    }
  }
  return conflicts;
}

function migrateDrafts(db, threads, now, invalid, conflicts) {
  const insert = db.prepare(`INSERT OR IGNORE INTO drafts
    (thread_id, message_id, legacy_key, content_text, remote_id, source_version,
     status, needs_revalidation, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, NULL, 'candidate', 1, ?, ?)`);
  for (const [threadId, rows] of threads) {
    const candidates = rows.filter(mail => mail.suggested_draft !== null);
    const signatures = new Set(candidates.map(mail => mail.suggested_draft));
    if (signatures.size > 1) conflicts.drafts += 1;
    for (const mail of candidates) {
      const timestamp = normalizeMigratedDate(mail.date, invalid) ?? now;
      insert.run(threadId, mail.id, `legacy:${mail.id}`, mail.suggested_draft, timestamp, timestamp);
    }
  }
}

function migrateLabelMappings(db, mails, now, invalid) {
  const labels = new Map(db.prepare('SELECT id, name FROM labels').all().map(row => [row.name, row.id]));
  const insert = db.prepare(`INSERT OR IGNORE INTO label_mappings
    (legacy_key, label_id, label_name, kind, value, status, needs_validation, created_at)
    VALUES (?, ?, ?, 'unknown', ?, 'pending', 1, ?)`);
  for (const mail of mails) {
    const proposed = parseJson(mail.proposed_labels, []);
    if (!Array.isArray(proposed)) continue;
    for (const name of proposed) {
      if (typeof name !== 'string' || name.length === 0) continue;
      insert.run(
        `legacy:${mail.id}:${name}`,
        labels.get(name) ?? null,
        name,
        name,
        normalizeMigratedDate(mail.date, invalid) ?? now,
      );
    }
  }
}

const OPERATION_TYPES = new Set(['mark_read', 'archive_thread', 'restore_inbox', 'apply_label', 'remove_label', 'create_draft', 'update_draft']);

function migrateDecisions(db, now, invalid, conflicts) {
  const decisions = db.prepare('SELECT * FROM decisions ORDER BY id').all();
  const insert = db.prepare(`INSERT OR IGNORE INTO decision_operations
    (legacy_key, decision_id, operation_type, target, payload, status, result,
     remote_id, attempts, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`);
  const markReview = db.prepare('UPDATE decisions SET migration_review = 1 WHERE id = ?');
  for (const decision of decisions) {
    const payload = parseJson(decision.payload, {});
    const target = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload.thread_id ?? payload.threadId ?? payload.mailId ?? null
      : null;
    const createdAt = normalizeMigratedDate(decision.created_at, invalid);
    const updatedAt = normalizeMigratedDate(decision.updated_at, invalid);
    if (!OPERATION_TYPES.has(decision.action_type)) {
      conflicts.decisions += 1;
      markReview.run(decision.id);
      continue;
    }
    insert.run(
      `legacy:${decision.id}`,
      decision.id,
      decision.action_type,
      target,
      decision.payload,
      decision.status,
      decision.result,
      createdAt,
      updatedAt,
    );
  }
}

function migrateSettings(db, now) {
  const defaults = {
    time_zone: 'Europe/Paris',
    urgency_hours: '48',
    soon_days: '7',
    aging_watch_days: '15',
    aging_strong_days: '30',
    initial_sort: 'priority',
    attachment_preview: '0',
    cache_retention_days: '7',
    rex_retention_days: '90',
  };
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value, version, updated_at) VALUES (?, ?, 1, ?)');
  for (const [key, value] of Object.entries(defaults)) insert.run(key, value, now);
}

export function migrateInPlace(db, { now: nowValue = Date.now() } = {}) {
  const previousVersion = getSchemaVersion(db);
  if (previousVersion && ![INITIAL_SCHEMA_VERSION, SCHEMA_VERSION, '3', '4', '5'].includes(previousVersion)) {
    throw new Error(`Version de schéma ${previousVersion} non supportée`);
  }
  const targetVersion = ['3', '4', '5'].includes(previousVersion) ? previousVersion : SCHEMA_VERSION;
  const now = toUtcIso(new Date(nowValue));
  const invalid = { count: 0 };
  alterLegacyTables(db);
  normalizeLegacyDates(db, invalid);
  createTargetTables(db);
  const { mails, threads } = migrateConversationsAndMessages(db, invalid);
  const conflicts = migrateAnalyses(db, mails, threads, now, invalid);
  migrateDrafts(db, threads, now, invalid, conflicts);
  migrateLabelMappings(db, mails, now, invalid);
  migrateDecisions(db, now, invalid, conflicts);
  migrateSettings(db, now);

  db.prepare("UPDATE proposed_slots SET status = 'revalidate', needs_revalidation = 1 WHERE request_id IS NULL").run();
  const insertMeta = db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)');
  insertMeta.run('sync_requested', '0');
  insertMeta.run('migration_version', targetVersion);
  if (previousVersion !== targetVersion) insertMeta.run('migrated_at', now);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(targetVersion);
  if (!db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()) {
    insertMeta.run('schema_version', targetVersion);
  }

  return {
    fromVersion: previousVersion ?? INITIAL_SCHEMA_VERSION,
    toVersion: targetVersion,
    migratedAt: now,
    volumes: {
      read: {
        mails: count(db, 'mails'),
        calendar_events: count(db, 'calendar_events'),
        proposed_slots: count(db, 'proposed_slots'),
        labels: count(db, 'labels'),
        decisions: count(db, 'decisions'),
      },
      written: {
        conversations: count(db, 'conversations'),
        messages: count(db, 'messages'),
        analyses: count(db, 'analyses'),
        drafts: count(db, 'drafts'),
        label_mappings: count(db, 'label_mappings'),
        decision_operations: count(db, 'decision_operations'),
        calendar_events: count(db, 'calendar_events'),
        proposed_slots: count(db, 'proposed_slots'),
        requests: count(db, 'requests'),
      },
    },
    conflicts,
    invalidDates: invalid.count,
    revalidate: {
      conversations: db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE needs_revalidation = 1').get().n,
      drafts: db.prepare('SELECT COUNT(*) AS n FROM drafts WHERE needs_revalidation = 1').get().n,
      slots: db.prepare('SELECT COUNT(*) AS n FROM proposed_slots WHERE needs_revalidation = 1').get().n,
      mappings: db.prepare('SELECT COUNT(*) AS n FROM label_mappings WHERE needs_validation = 1').get().n,
    },
  };
}

export function createCurrentSchema(db, options = {}) {
  const version = getSchemaVersion(db);
  if (version === INITIAL_SCHEMA_VERSION) {
    throw new Error('Migration requise depuis la version 1 : utiliser migrateDb ou la CLI migrate');
  }
  if (version && ![SCHEMA_VERSION, '3', '4', '5'].includes(version)) {
    throw new Error(`Version de schéma ${version} non supportée (version attendue : ${SCHEMA_VERSION})`);
  }
  if (version === SCHEMA_VERSION || version === '3' || version === '4' || version === '5') {
    const now = toUtcIso(new Date(options.now ?? Date.now()));
    alterLegacyTables(db);
    createTargetTables(db);
    migrateSettings(db, now);
    return null;
  }
  createLegacyTables(db);
  return migrateInPlace(db, options);
}

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { readSettings } from '../app/src/settings.mjs';
import { DEFAULT_DB_PATH, openDb } from './db.mjs';
import { toUtcIso } from './migration.mjs';

const DAY = 86_400_000;

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function timestamp(value) {
  return toUtcIso(new Date(value));
}

function count(db, table, where = '', params = []) {
  return db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get(...params).n;
}

function cutoffFor(now, days) {
  if (!Number.isFinite(days) || days < 0) throw fail('Durée de rétention invalide');
  return new Date(Date.parse(timestamp(now)) - days * DAY).toISOString();
}

export function maintenanceVolumes(db) {
  const tables = [
    'conversations', 'messages', 'analyses', 'drafts', 'tasks', 'decisions',
    'decision_operations', 'projection_gaps', 'rex_events', 'rex_reports', 'requests',
    'theme_proposals', 'sync_gaps',
  ];
  return Object.fromEntries(tables.map(table => [table, count(db, table)]));
}

export function purgeCache(db, {
  now: nowValue = Date.now(),
  retentionDays,
  manual = false,
  confirm = false,
} = {}) {
  if (manual && confirm !== true) throw fail('Confirmation explicite requise pour la purge manuelle du cache', 409);
  const settings = readSettings(db);
  const days = retentionDays ?? settings.cache_retention_days;
  if (!manual && days <= 0) throw fail('La rétention automatique doit être strictement positive');
  const now = timestamp(nowValue);
  const cutoff = cutoffFor(now, days);
  const report = {
    category: 'cache',
    manual,
    retentionDays: days,
    evaluatedAt: now,
    cutoff,
    conversations: 0,
    messageBodies: 0,
    analyses: 0,
    drafts: 0,
    proposedSlots: 0,
    decisionsPreserved: count(db, 'decisions'),
    rexEventsPreserved: count(db, 'rex_events'),
  };
  db.exec('BEGIN IMMEDIATE;');
  try {
    const candidates = db.prepare(`SELECT thread_id FROM conversations
      WHERE archived_at IS NOT NULL AND archived_at <= ? ORDER BY thread_id`).all(cutoff);
    for (const candidate of candidates) {
      const threadId = candidate.thread_id;
      const messageBodies = count(db, 'messages', `WHERE thread_id = ? AND (
        content_text IS NOT NULL OR content_html_sanitized IS NOT NULL OR snippet IS NOT NULL)`, [threadId]);
      const analyses = count(db, 'analyses', 'WHERE thread_id = ?', [threadId]);
      const drafts = count(db, 'drafts', 'WHERE thread_id = ?', [threadId]);
      const proposedSlots = count(db, 'proposed_slots', 'WHERE thread_id = ?', [threadId]);
      const calendarSuggestions = count(db, 'conversations', 'WHERE thread_id = ? AND calendar_suggestion_json IS NOT NULL', [threadId]);
      if (messageBodies + analyses + drafts + proposedSlots + calendarSuggestions === 0) continue;
      report.messageBodies += messageBodies;
      report.analyses += analyses;
      report.drafts += drafts;
      report.proposedSlots += proposedSlots;
      db.prepare(`UPDATE messages SET content_text = NULL, content_html_sanitized = NULL, snippet = NULL
        WHERE thread_id = ?`).run(threadId);
      db.prepare('DELETE FROM analyses WHERE thread_id = ?').run(threadId);
      db.prepare('DELETE FROM drafts WHERE thread_id = ?').run(threadId);
      db.prepare('DELETE FROM proposed_slots WHERE thread_id = ?').run(threadId);
      db.prepare('UPDATE conversations SET calendar_suggestion_json = NULL WHERE thread_id = ?').run(threadId);
      report.conversations += 1;
    }
    db.exec('COMMIT;');
    return report;
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function purgeRex(db, {
  now: nowValue = Date.now(),
  retentionDays,
  manual = false,
  confirm = false,
} = {}) {
  if (manual && confirm !== true) throw fail('Confirmation explicite requise pour la purge manuelle du REX', 409);
  const settings = readSettings(db);
  const days = retentionDays ?? settings.rex_retention_days;
  if (!manual && days <= 0) throw fail('La rétention automatique doit être strictement positive');
  const now = timestamp(nowValue);
  const cutoff = cutoffFor(now, days);
  const report = {
    category: 'rex',
    manual,
    retentionDays: days,
    evaluatedAt: now,
    cutoff,
    events: count(db, 'rex_events', 'WHERE created_at <= ?', [cutoff]),
    reports: count(db, 'rex_reports', 'WHERE created_at <= ?', [cutoff]),
    decisionsPreserved: count(db, 'decisions'),
  };
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM rex_events WHERE created_at <= ?').run(cutoff);
    db.prepare('DELETE FROM rex_reports WHERE created_at <= ?').run(cutoff);
    db.exec('COMMIT;');
    return report;
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function purgeDecisions(db, {
  now: nowValue = Date.now(),
  confirm = false,
  before = null,
} = {}) {
  if (confirm !== true) throw fail('Confirmation explicite requise pour purger les décisions', 409);
  const now = timestamp(nowValue);
  const cutoff = before ? timestamp(before) : null;
  const where = cutoff ? 'WHERE created_at <= ?' : '';
  const params = cutoff ? [cutoff] : [];
  const report = {
    category: 'decisions',
    manual: true,
    evaluatedAt: now,
    cutoff,
    projectionGaps: count(db, 'projection_gaps', where, params),
    operations: count(db, 'decision_operations', where, params),
    decisions: count(db, 'decisions', where, params),
    cachePreserved: count(db, 'messages'),
    rexEventsPreserved: count(db, 'rex_events'),
  };
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`DELETE FROM projection_gaps ${where}`).run(...params);
    db.prepare(`DELETE FROM decision_operations ${where}`).run(...params);
    db.prepare(`DELETE FROM decisions ${where}`).run(...params);
    db.exec('COMMIT;');
    return report;
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function evaluateRetention(db, { now: nowValue = Date.now() } = {}) {
  const now = timestamp(nowValue);
  return {
    evaluatedAt: now,
    cache: purgeCache(db, { now: nowValue }),
    rex: purgeRex(db, { now: nowValue }),
  };
}

export function writeRetentionReport(report, directory, now = Date.now()) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stamp = timestamp(now).replace(/[:.]/g, '-');
  const base = join(directory, `retention-${stamp}`);
  let path = `${base}.json`;
  let suffix = 1;
  while (existsSync(path)) path = `${base}-${suffix++}.json`;
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  return path;
}

async function main(argv) {
  const args = { db: DEFAULT_DB_PATH, command: 'evaluate', category: null, confirm: false, before: null, reportDir: null };
  for (let index = 2; index < argv.length; index++) {
    const key = argv[index];
    if (key === '--confirm') args.confirm = true;
    else if (['--db', '--category', '--before', '--report-dir'].includes(key) && argv[index + 1]) {
      const target = { '--db': 'db', '--category': 'category', '--before': 'before', '--report-dir': 'reportDir' }[key];
      args[target] = argv[++index];
    } else if (['evaluate', 'purge', 'volumes'].includes(key) && args.command === 'evaluate') {
      args.command = key;
    } else {
      throw fail(`Argument inconnu : ${key}`);
    }
  }
  const db = openDb(args.db);
  try {
    let report;
    if (args.command === 'volumes') {
      report = { volumes: maintenanceVolumes(db), settings: readSettings(db) };
    } else if (args.command === 'evaluate') {
      report = evaluateRetention(db);
    } else {
      if (args.category === 'cache') report = purgeCache(db, { manual: true, confirm: args.confirm });
      else if (args.category === 'rex') report = purgeRex(db, { manual: true, confirm: args.confirm });
      else if (args.category === 'decisions') report = purgeDecisions(db, { confirm: args.confirm, before: args.before });
      else throw fail('Catégorie invalide : cache, rex ou decisions');
    }
    const reportDir = args.reportDir ?? join(resolve(args.db, '..'), 'reports');
    const path = writeRetentionReport(report, reportDir);
    console.log(JSON.stringify({ ...report, reportPath: path }, null, 2));
  } finally {
    db.close();
  }
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) {
  main(process.argv).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

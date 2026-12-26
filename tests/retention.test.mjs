import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resetSettings } from '../app/src/settings.mjs';
import { createThreadDecision } from '../app/src/decisions.mjs';
import { initDb, openDb } from '../scripts/db.mjs';
import {
  evaluateRetention,
  maintenanceVolumes,
  purgeCache,
  purgeDecisions,
  purgeRex,
} from '../scripts/retention.mjs';
import { POSIX_PERMISSIONS, assertPosixMode } from './platform-helpers.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');
const DAY = 86_400_000;
const iso = value => new Date(value).toISOString();

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-retention-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'retention.db');
  initDb(dbPath, { now: NOW, demo: true });
  const db = openDb(dbPath);
  db.prepare('UPDATE conversations SET archived_at = ? WHERE thread_id = \'thread-001\'').run(iso(NOW - 8 * DAY));
  db.prepare('UPDATE conversations SET archived_at = ? WHERE thread_id = \'thread-002\'').run(iso(NOW - 6 * DAY));
  return { db, dbPath, dir };
}

function addRex(db, id, createdAt) {
  db.prepare(`INSERT INTO rex_events
    (id, thread_id, analysis_id, event_type, payload_json, manual, created_at)
    VALUES (?, 'thread-001', NULL, 'feedback', '{}', 0, ?)`).run(id, createdAt);
}

test('la purge du cache respecte le seuil, la nouvelle durée et préserve décisions et REX', (t) => {
  const { db } = fixture(t);
  addRex(db, 1, iso(NOW - DAY));
  const decision = createThreadDecision(db, 'thread-002', 'restore_inbox', {}, { now: NOW });
  const first = purgeCache(db, { now: NOW });
  assert.equal(first.conversations, 1);
  assert.equal(first.retentionDays, 7);
  assert.ok(first.messageBodies > 0);
  assert.ok(first.analyses > 0);
  assert.equal(first.drafts, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses WHERE thread_id = \'thread-001\'').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drafts WHERE thread_id = \'thread-001\'').get().n, 0);
  assert.equal(db.prepare('SELECT content_text FROM messages WHERE thread_id = \'thread-001\' LIMIT 1').get().content_text, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses WHERE thread_id = \'thread-002\'').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions WHERE id = ?').get(decision.id).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rex_events').get().n, 1);
  assert.doesNotMatch(JSON.stringify(first), /thread-001|Alice|Bonjour/);

  const second = purgeCache(db, { now: NOW, retentionDays: 2 });
  assert.equal(second.retentionDays, 2);
  assert.equal(second.conversations, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses WHERE thread_id = \'thread-002\'').get().n, 0);
  assert.throws(() => purgeCache(db, { now: NOW, manual: true, retentionDays: 0, confirm: false }), /Confirmation/);
  const manual = purgeCache(db, { now: NOW, manual: true, retentionDays: 0, confirm: true });
  assert.equal(manual.manual, true);
  db.close();
});

test('le REX existe à 89 jours, est purgé à 90 et les décisions restent', (t) => {
  const { db } = fixture(t);
  addRex(db, 1, iso(NOW - 90 * DAY));
  addRex(db, 2, iso(NOW - 89 * DAY));
  const decision = createThreadDecision(db, 'thread-002', 'restore_inbox', {}, { now: NOW });
  const before = purgeRex(db, { now: NOW - DAY });
  assert.equal(before.events, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rex_events').get().n, 2);
  const at90 = purgeRex(db, { now: NOW });
  assert.equal(at90.events, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rex_events').get().n, 1);
  assert.equal(db.prepare('SELECT id FROM rex_events').get().id, 2);
  const changed = purgeRex(db, { now: NOW, retentionDays: 30 });
  assert.equal(changed.events, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rex_events').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions WHERE id = ?').get(decision.id).n, 1);
  assert.throws(() => purgeRex(db, { now: NOW, manual: true, confirm: false }), /Confirmation/);
  db.close();
});

test('les décisions sont purgées seulement manuellement et les réinitialisations restent distinctes', (t) => {
  const { db } = fixture(t);
  addRex(db, 1, iso(NOW));
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  const before = maintenanceVolumes(db);
  assert.throws(() => purgeDecisions(db, { now: NOW, confirm: false }), /Confirmation/);
  const report = purgeDecisions(db, { now: NOW, confirm: true });
  assert.equal(report.decisions, 1);
  assert.equal(report.operations, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions WHERE id = ?').get(decision.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decision_operations WHERE decision_id = ?').get(decision.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, before.messages);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rex_events').get().n, 1);

  const volumes = maintenanceVolumes(db);
  resetSettings(db, { now: NOW, confirm: true });
  assert.deepEqual(maintenanceVolumes(db), volumes);
  db.close();
});

test('évaluation automatique et CLI produit un rapport privé sans contenu sensible', async (t) => {
  const { db, dbPath, dir } = fixture(t);
  addRex(db, 1, iso(NOW - 100 * DAY));
  const evaluated = evaluateRetention(db, { now: NOW });
  assert.equal(evaluated.cache.conversations, 1);
  assert.equal(evaluated.rex.events, 1);
  db.close();
  const script = fileURLToPath(new URL('../scripts/retention.mjs', import.meta.url));
  const reportDir = join(dir, 'reports');
  const result = spawnSync(process.execPath, [script, 'evaluate', '--db', dbPath, '--report-dir', reportDir], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const files = readdirSync(reportDir);
  assert.equal(files.length, 1);
  const path = join(reportDir, files[0]);
  await t.test('permission POSIX 600 du rapport', POSIX_PERMISSIONS, () => {
    assertPosixMode(path, 0o600);
  });
  const report = readFileSync(path, 'utf8');
  assert.doesNotMatch(report, /thread-001|Alice|Bonjour/);
  assert.match(report, /"cache"/);
  assert.match(report, /"rex"/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  SCHEMA_VERSION,
  createInitialSchema,
  initDb,
  migrateDb,
  openDb,
  seedDemo,
} from '../scripts/db.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');

function legacyDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-v3-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'legacy.db');
  const db = openDb(dbPath);
  createInitialSchema(db);
  seedDemo(db, NOW);
  db.prepare("UPDATE meta SET value = '1' WHERE key = 'sync_requested'").run();
  db.close();
  return dbPath;
}

function version(db) {
  return db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value;
}

test('les migrations v2 à v5 ajoutent les objets des lots 5 à 7 avec sauvegarde', (t) => {
  const dbPath = legacyDb(t);
  const v2 = migrateDb(dbPath, { now: NOW, targetVersion: '2' });
  assert.equal(v2.changed, true);
  let db = openDb(dbPath, { readOnly: true });
  assert.equal(version(db), '2');
  db.close();

  const v3 = migrateDb(dbPath, { now: NOW + 1000, targetVersion: '3' });
  assert.equal(v3.changed, true);
  assert.equal(SCHEMA_VERSION, '5');
  assert.ok(v3.backupPath);
  assert.ok(v3.reportPath);
  db = openDb(dbPath, { readOnly: true });
  assert.equal(version(db), '3');
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'sync_requested'").get().value, '1');
  const analysisColumns = db.prepare("SELECT name FROM pragma_table_info('analyses')").all().map(row => row.name);
  const conversationColumns = db.prepare("SELECT name FROM pragma_table_info('conversations')").all().map(row => row.name);
  const decisionColumns = db.prepare("SELECT name FROM pragma_table_info('decisions')").all().map(row => row.name);
  assert.ok(analysisColumns.includes('phishing_json'));
  assert.ok(conversationColumns.includes('last_error_json'));
  for (const column of ['request_id', 'reviewed_at', 'confirmed_at', 'cancelled_at']) {
    assert.ok(decisionColumns.includes(column), column);
  }
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rex_reports'").get());
  const slotColumns = db.prepare("SELECT name FROM pragma_table_info('proposed_slots')").all().map(row => row.name);
  assert.ok(slotColumns.includes('thread_id'));
  assert.ok(slotColumns.includes('overlap_json'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 0);
  db.close();

  const second = migrateDb(dbPath, { now: NOW + 2000, targetVersion: '3' });
  assert.equal(second.changed, false);
  const v5 = migrateDb(dbPath, { now: NOW + 3000 });
  assert.equal(v5.changed, true);
  assert.deepEqual(v5.report.steps, ['3->4', '4->5']);
  db = openDb(dbPath, { readOnly: true });
  assert.equal(version(db), '5');
  assert.ok(db.prepare("SELECT name FROM pragma_table_info('requests')").all().some(row => row.name === 'result_json'));
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rex_events'").get());
  assert.ok(db.prepare("SELECT name FROM pragma_table_info('conversations')").all().some(row => row.name === 'archived_at'));
  assert.ok(db.prepare("SELECT name FROM pragma_table_info('messages')").all().some(row => row.name === 'from_me'));
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'theme_proposals'").get());
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_gaps'").get());
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'sync_requested'").get().value, '1');
  db.close();
  assert.equal(migrateDb(dbPath, { now: NOW + 4000 }).changed, false);
});

test('une base neuve init le schéma v5 complet', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-v3-new-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'new.db');
  initDb(dbPath, { now: NOW, demo: true });
  const db = openDb(dbPath, { readOnly: true });
  assert.equal(version(db), '5');
  assert.ok(db.prepare("SELECT name FROM pragma_table_info('analyses')").all().some(row => row.name === 'phishing_json'))
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rex_reports'").get());
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rex_events'").get());
  db.close();
});

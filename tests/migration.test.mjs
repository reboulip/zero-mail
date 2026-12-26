import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  SCHEMA_VERSION,
  createInitialSchema,
  initDb,
  migrateDb,
  openDb,
  seedDemo,
} from '../scripts/db.mjs';
import { POSIX_PERMISSIONS, assertPosixMode } from './platform-helpers.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/db.mjs', import.meta.url));
const NOW = Date.parse('2026-03-17T12:00:00.000Z');

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function legacyDb(t, { demo = true } = {}) {
  const dir = tempDir(t);
  const dbPath = join(dir, 'legacy.db');
  const db = openDb(dbPath);
  createInitialSchema(db);
  if (demo) seedDemo(db, NOW);
  db.close();
  return { dir, dbPath };
}

function meta(db) {
  return Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(row => [row.key, row.value]));
}

test('la migration sauvegarde la v1 et préserve les données sans exécution sortante', async (t) => {
  const { dir, dbPath } = legacyDb(t);
  const legacy = openDb(dbPath);
  legacy.prepare("UPDATE meta SET value = '1' WHERE key = 'sync_requested'").run();
  legacy.prepare(`INSERT INTO decisions
    (action_type, payload, status, created_at, updated_at)
    VALUES ('apply_label', '{"thread_id":"thread-001","label":"Clients"}', 'pending',
            '2026-03-17T09:30:00+01:00', '2026-03-17T09:30:00+01:00')`).run();
  legacy.close();

  const result = migrateDb(dbPath, { now: NOW });
  assert.equal(result.changed, true);
  assert.equal(SCHEMA_VERSION, '5');
  assert.ok(existsSync(result.backupPath));
  assert.ok(existsSync(result.reportPath));
  await t.test('permission POSIX 600 du rapport de migration', POSIX_PERMISSIONS, () => {
    assertPosixMode(result.reportPath, 0o600);
  });

  const backup = openDb(result.backupPath, { readOnly: true });
  assert.equal(meta(backup).schema_version, '1');
  assert.equal(backup.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 7);
  backup.close();

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(meta(db).schema_version, SCHEMA_VERSION);
  assert.equal(meta(db).sync_requested, '1');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, 6);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decision_operations').get().n, 1);
  assert.equal(db.prepare('SELECT status FROM decision_operations').get().status, 'pending');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 0);
  assert.equal(db.prepare('SELECT created_at FROM decisions').get().created_at, '2026-03-17T08:30:00.000Z');
  db.close();

  const report = JSON.parse(readFileSync(result.reportPath, 'utf8'));
  assert.equal(report.fromVersion, '1');
  assert.equal(report.toVersion, SCHEMA_VERSION);
  assert.equal(report.volumes.read.mails, 7);
  assert.equal(report.volumes.written.messages, 7);
  assert.doesNotMatch(JSON.stringify(report), /thread-001|Alice Martin|Relance devis/);
  assert.ok(readdirSync(dir).some(name => name.endsWith('.json')));
});

test('les analyses et brouillons conflictuels sont conservés sans gagnant silencieux', (t) => {
  const { dbPath } = legacyDb(t);
  const legacy = openDb(dbPath);
  legacy.prepare("UPDATE mails SET suggested_draft = 'Autre proposition' WHERE id = 'mail-006'").run();
  legacy.prepare(`INSERT INTO decisions
    (action_type, payload, status, created_at, updated_at)
    VALUES ('action_composite_inconnue', '{}', 'pending', '2026-03-17T12:00:00Z', '2026-03-17T12:00:00Z')`).run();
  legacy.close();

  const result = migrateDb(dbPath, { now: NOW });
  const db = openDb(dbPath, { readOnly: true });
  const analyses = db.prepare("SELECT * FROM analyses WHERE thread_id = 'thread-001' ORDER BY id").all();
  assert.equal(analyses.length, 2);
  assert.ok(analyses.every(row => row.needs_revalidation === 1 && row.selected === 0));
  assert.equal(db.prepare("SELECT needs_revalidation FROM conversations WHERE thread_id = 'thread-001'").get().needs_revalidation, 1);

  const drafts = db.prepare("SELECT * FROM drafts WHERE thread_id = 'thread-001' ORDER BY id").all();
  assert.equal(drafts.length, 2);
  assert.ok(drafts.every(row => row.needs_revalidation === 1));
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM proposed_slots WHERE status = \'revalidate\' AND needs_revalidation = 1 AND request_id IS NULL').get().n >= 2);
  assert.equal(db.prepare('SELECT migration_review FROM decisions').get().migration_review, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decision_operations').get().n, 0);
  db.close();

  const report = JSON.parse(readFileSync(result.reportPath, 'utf8'));
  assert.ok(report.conflicts.analyses >= 1);
  assert.ok(report.conflicts.drafts >= 1);
  assert.equal(report.conflicts.decisions, 1);
});

test('les timestamps migrés sont UTC et les nouvelles colonnes refusent les offsets', (t) => {
  const { dbPath } = legacyDb(t);
  const legacy = openDb(dbPath);
  legacy.prepare("UPDATE mails SET date = '2026-03-17T09:30:00+01:00' WHERE id = 'mail-001'").run();
  legacy.close();

  migrateDb(dbPath, { now: NOW });
  const db = openDb(dbPath);
  assert.equal(db.prepare("SELECT date FROM messages WHERE id = 'mail-001'").get().date, '2026-03-17T08:30:00.000Z');
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'time_zone'").get().value, 'Europe/Paris');
  assert.throws(() => db.prepare(`INSERT INTO messages
    (id, thread_id, sender, subject, date)
    VALUES ('bad-date', 'thread-bad', 'Sender', 'Subject', '2026-03-17T09:30:00+01:00')`).run(), /CHECK|constraint/i);
  assert.throws(() => db.prepare(`INSERT INTO tasks
    (thread_id, title, due_at) VALUES ('thread-bad', 'Tâche', '2026-03-17T09:30:00+01:00')`).run(), /CHECK|constraint/i);
  db.close();
});

test('une seconde migration ne rejoue ni données ni décisions', (t) => {
  const { dir, dbPath } = legacyDb(t);
  const first = migrateDb(dbPath, { now: NOW });
  const artifacts = () => readdirSync(dir).filter(name => name.startsWith('zero-mail-')).sort();
  const before = artifacts();
  const second = migrateDb(dbPath, { now: NOW + 1000 });
  assert.equal(second.changed, false);
  assert.equal(second.backupPath, null);
  assert.deepEqual(artifacts(), before);

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 6);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 0);
  assert.ok(first.reportPath);
  db.close();
});


test('les contraintes métier empêchent les doublons sans fusionner les gaps distincts', (t) => {
  const dir = tempDir(t);
  const dbPath = join(dir, 'constraints.db');
  initDb(dbPath, { now: NOW, demo: true });
  const db = openDb(dbPath);
  const timestamp = '2026-03-17T12:00:00.000Z';
  const task = db.prepare("INSERT INTO tasks (thread_id, title, created_at, updated_at) VALUES ('thread-001', 'Première', ?, ?)");
  task.run(timestamp, timestamp);
  assert.throws(() => task.run(timestamp, timestamp), /UNIQUE|constraint/i);

  const decision = db.prepare("INSERT INTO decisions (action_type, payload, created_at, updated_at) VALUES ('apply_label', '{}', ?, ?)");
  const decisionId = Number(decision.run(timestamp, timestamp).lastInsertRowid);
  const mapping = db.prepare('SELECT id FROM label_mappings ORDER BY id LIMIT 1').get();
  const gap = db.prepare(`INSERT INTO projection_gaps
    (decision_id, thread_id, mapping_id, created_at) VALUES (?, 'thread-001', ?, ?)`);
  gap.run(decisionId, mapping.id, timestamp);
  assert.throws(() => gap.run(decisionId, mapping.id, timestamp), /UNIQUE|constraint/i);

  const otherMapping = db.prepare(`INSERT INTO label_mappings
    (label_name, kind, value, status, needs_validation, created_at)
    VALUES ('Autre', 'theme', 'Autre', 'pending', 1, ?)`).run(timestamp);
  gap.run(decisionId, Number(otherMapping.lastInsertRowid), timestamp);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projection_gaps WHERE decision_id = ?').get(decisionId).n, 2);
  assert.throws(() => db.prepare(`INSERT INTO projection_gaps
    (decision_id, thread_id, mapping_id, created_at) VALUES (?, 'thread-missing', ?, ?)`)
    .run(decisionId, mapping.id, timestamp), /FOREIGN KEY|constraint/i);
  db.close();
});

test('une base neuve est créée directement au schéma courant avec sa démo migrée', (t) => {
  const dir = tempDir(t);
  const dbPath = join(dir, 'new.db');
  const result = initDb(dbPath, { now: NOW, demo: true });
  assert.equal(result.seeded, true);
  const db = openDb(dbPath, { readOnly: true });
  assert.equal(meta(db).schema_version, SCHEMA_VERSION);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, 6);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 0);
  db.close();
});

test('la CLI migrate sauvegarde puis migre une base v1', (t) => {
  const { dbPath } = legacyDb(t, { demo: false });
  const result = spawnSync(process.execPath, [SCRIPT, 'migrate', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Sauvegarde créée/);
  assert.match(result.stdout, /Rapport/);
  const db = openDb(dbPath, { readOnly: true });
  assert.equal(meta(db).schema_version, SCHEMA_VERSION);
  db.close();
});

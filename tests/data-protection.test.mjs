import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { initDb, openDb, resetDb } from '../scripts/db.mjs';
import { POSIX_PERMISSIONS, assertPosixMode } from './platform-helpers.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../scripts/db.mjs', import.meta.url));
const NOW = Date.parse('2025-01-15T09:30:00.000Z');

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-protection-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function addPrivateData(dbPath) {
  const db = openDb(dbPath);
  db.prepare("INSERT INTO mails (id, thread_id, sender, subject, date) VALUES ('mail-private', 'thread-private', 'Private <private@example.com>', 'Privé', '2025-01-15T09:00:00Z')").run();
  db.prepare("INSERT INTO decisions (action_type, payload, status, created_at, updated_at) VALUES ('archive_thread', '{}', 'done', '2025-01-15T09:00:00Z', '2025-01-15T09:00:00Z')").run();
  db.close();
}

test('tous les fichiers dérivés de la base sont ignorés sauf .gitkeep', () => {
  for (const file of [
    'app/data/zero-mail.db',
    'app/data/zero-mail.db-wal',
    'app/data/zero-mail.db-shm',
    'app/data/zero-mail.db-journal',
    'app/data/zero-mail.db.bak',
    'app/data/zero-mail.db.2026-12-24.bak',
    'app/data/zero-mail-backup-20261224.sqlite',
    'app/data/export-mails.json',
    'app/data/other-local-file.txt',
  ]) {
    const result = spawnSync('git', ['check-ignore', '-q', file], { cwd: ROOT });
    assert.equal(result.status, 0, `${file} doit être ignoré`);
  }
  const keep = spawnSync('git', ['check-ignore', '-q', 'app/data/.gitkeep'], { cwd: ROOT });
  assert.equal(keep.status, 1, '.gitkeep doit rester commitable');
});

test('aucune base SQLite n’est versionnée et la fixture jouet reste du code jetable', () => {
  const result = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const databases = result.stdout.trim().split('\n').filter(file => /\.(?:db|sqlite|sqlite3)(?:-[a-z]+)?$/i.test(file));
  assert.deepEqual(databases, []);
  assert.ok(existsSync(join(ROOT, 'tests', 'fixtures', 'toy-db.mjs')));
});

test('reset sans --yes refuse la suppression et affiche les volumes', (t) => {
  const dbPath = join(tempDir(t), 'test.db');
  initDb(dbPath, { now: NOW, demo: true });
  addPrivateData(dbPath);

  assert.throws(
    () => resetDb(dbPath, { now: NOW }),
    error => {
      assert.match(error.message, /--yes/);
      assert.match(error.message, /mails=8/);
      assert.match(error.message, /decisions=1/);
      assert.match(error.message, /Aucune modification/);
      return true;
    },
  );

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mails WHERE id = 'mail-private'").get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 1);
  db.close();
});

test('reset avec --yes sauvegarde les données avant de recréer la base', async (t) => {
  const dbPath = join(tempDir(t), 'test.db');
  initDb(dbPath, { now: NOW, demo: true });
  addPrivateData(dbPath);

  const result = resetDb(dbPath, { now: NOW, yes: true, demo: true });
  assert.ok(result.backupPath);
  assert.ok(existsSync(result.backupPath));
  await t.test('permission POSIX 600 de la sauvegarde', POSIX_PERMISSIONS, () => {
    assertPosixMode(result.backupPath, 0o600);
  });

  const backup = openDb(result.backupPath, { readOnly: true });
  assert.equal(backup.prepare("SELECT COUNT(*) AS n FROM mails WHERE id = 'mail-private'").get().n, 1);
  assert.equal(backup.prepare("SELECT COUNT(*) AS n FROM decisions WHERE status = 'done'").get().n, 1);
  backup.close();

  const current = openDb(dbPath, { readOnly: true });
  assert.equal(current.prepare("SELECT COUNT(*) AS n FROM mails WHERE id = 'mail-private'").get().n, 0);
  assert.equal(current.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  current.close();
});

test('openDb crée les répertoires et fichiers de base', async (t) => {
  const dbPath = join(tempDir(t), 'private', 'zero-mail.db');
  const db = openDb(dbPath);
  db.close();

  await t.test('permissions POSIX 700 et 600', POSIX_PERMISSIONS, () => {
    assertPosixMode(dirname(dbPath), 0o700);
    assertPosixMode(dbPath, 0o600);
  });
});

test('la CLI reset sans --yes sort en erreur sans toucher à la base', (t) => {
  const dbPath = join(tempDir(t), 'test.db');
  initDb(dbPath, { now: NOW, demo: true });
  addPrivateData(dbPath);

  const result = spawnSync(process.execPath, [SCRIPT, 'reset', '--db', dbPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--yes/);
  assert.match(result.stderr, /mails=8/);
  assert.match(result.stderr, /decisions=1/);

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mails WHERE id = 'mail-private'").get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 1);
  db.close();
});

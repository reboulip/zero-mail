import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createSchema, initDb, openDb, resolveDataDir, SCHEMA_VERSION } from '../scripts/db.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/db.mjs', import.meta.url));
const NOW = Date.parse('2025-01-15T09:30:00.000Z');

function tempPath(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-init-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'test.db');
}

test('la base par défaut suit le dossier de données utilisateur hors du dépôt', () => {
  assert.equal(resolveDataDir({ APPDATA: 'C:\\Users\\test\\AppData\\Roaming' }), join('C:\\Users\\test\\AppData\\Roaming', 'zero-mail'));
  assert.equal(resolveDataDir({ XDG_DATA_HOME: '/tmp/data' }), join('/tmp/data', 'zero-mail'));
  assert.match(resolveDataDir({}), /app[\\/]data$/);
});

test('DEFAULT_DB_PATH est résolu avec APPDATA au chargement du module', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-default-path-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const moduleUrl = new URL('../scripts/db.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '--eval',
    `import { DEFAULT_DB_PATH } from ${JSON.stringify(moduleUrl)}; console.log(DEFAULT_DB_PATH);`,
  ], {
    encoding: 'utf8',
    env: { ...process.env, APPDATA: dir, XDG_DATA_HOME: '' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), join(dir, 'zero-mail', 'zero-mail.db'));
});

test('createSchema écrit la version même sans démo', (t) => {
  const dbPath = tempPath(t);
  const db = openDb(dbPath);
  createSchema(db);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, SCHEMA_VERSION);
  db.close();
});

test('init sans --demo crée le schéma sans inventer de mails', (t) => {
  const dbPath = tempPath(t);
  const result = initDb(dbPath, { now: NOW });
  assert.equal(result.seeded, false);

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 0);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, SCHEMA_VERSION);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'sync_requested'").get().value, '0');
  db.close();

  const demo = spawnSync(process.execPath, [SCRIPT, 'init', '--demo', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(demo.status, 0, demo.stderr);
  const seeded = openDb(dbPath, { readOnly: true });
  assert.equal(seeded.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 7);
  seeded.close();
});

test('init refuse une version de schéma inconnue sans la rétrograder ni seed', (t) => {
  const dbPath = tempPath(t);
  const db = openDb(dbPath);
  createSchema(db);
  db.prepare("UPDATE meta SET value = '99' WHERE key = 'schema_version'").run();
  db.close();

  assert.throws(() => initDb(dbPath, { now: NOW, demo: true }), /99.*non supportée|non supportée.*99/);

  const current = openDb(dbPath, { readOnly: true });
  assert.equal(current.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, '99');
  assert.equal(current.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 0);
  current.close();
});

test('une démo interrompue est rollbackée et le init suivant la répare', (t) => {
  const dbPath = tempPath(t);
  assert.throws(() => initDb(dbPath, { now: Number.NaN, demo: true }), /Invalid time value|Date ISO 8601 invalide/);

  const partial = openDb(dbPath, { readOnly: true });
  assert.equal(partial.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get().n, 0);
  partial.close();

  const result = initDb(dbPath, { now: NOW, demo: true });
  assert.equal(result.seeded, true);
  const repaired = openDb(dbPath, { readOnly: true });
  assert.equal(repaired.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 7);
  assert.equal(repaired.prepare('SELECT COUNT(*) AS n FROM labels').get().n, 3);
  repaired.close();
});

test('check sur un chemin inexistant échoue sans créer de fichier', (t) => {
  const dbPath = tempPath(t);
  const result = spawnSync(process.execPath, [SCRIPT, 'check', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Base introuvable/);
  assert.equal(existsSync(dbPath), false);
});

test('la CLI init sans --demo ne seed pas, puis --demo ajoute le jeu une fois', (t) => {
  const dbPath = tempPath(t);
  let result = spawnSync(process.execPath, [SCRIPT, 'init', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);

  let db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 0);
  db.close();

  result = spawnSync(process.execPath, [SCRIPT, 'init', '--demo', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  result = spawnSync(process.execPath, [SCRIPT, 'init', '--demo', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);

  db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 7);
  db.close();
});

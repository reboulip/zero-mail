import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  SCHEMA_VERSION,
  createInitialSchema,
  openDb,
} from '../scripts/db.mjs';
import { installZeroMail, resolveVibeHome } from '../scripts/install.mjs';
import { createToyDb, TOY_NOW } from './fixtures/toy-db.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const NOW = Date.parse('2026-02-01T10:00:00.000Z');

function tempDir(t, prefix = 'zero-mail-install-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function countMails(dbPath) {
  const db = openDb(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT COUNT(*) AS n FROM mails').get().n;
  } finally {
    db.close();
  }
}

test('les chemins Vibe respectent VIBE_HOME puis le profil utilisateur', () => {
  assert.equal(resolveVibeHome({ VIBE_HOME: '/tmp/vibe-custom' }, '/home/ignored'), resolve('/tmp/vibe-custom'));
  assert.equal(resolveVibeHome({}, '/home/test'), join('/home/test', '.vibe'));
  assert.equal(resolveVibeHome({}, homedir()), join(homedir(), '.vibe'));
});

test('une installation neuve est autonome, sans démo ni données du dépôt', (t) => {
  const dir = tempDir(t);
  const target = join(dir, 'profile', 'zero-mail');
  const vibeHome = join(dir, 'vibe');
  const result = installZeroMail({ sourceDir: ROOT, targetDir: target, vibeHome, now: NOW, platform: 'linux' });

  assert.equal(result.version, readFileSync(join(ROOT, 'VERSION'), 'utf8').trim());
  assert.equal(result.previousVersion, null);
  assert.equal(result.launcherPath, null);
  assert.ok(existsSync(join(target, 'scripts', 'serve.mjs')));
  assert.ok(existsSync(join(target, 'app', 'public', 'index.html')));
  assert.ok(existsSync(join(target, 'app', 'public', 'assets', 'zero-mail.ico')));
  assert.ok(existsSync(join(target, 'skill', 'SKILL.md')));
  assert.ok(existsSync(join(vibeHome, 'skills', 'mail-assistant', 'SKILL.md')));
  assert.equal(existsSync(join(target, 'app', 'data')), false);
  assert.equal(countMails(result.dbPath), 0);

  const db = openDb(result.dbPath, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, SCHEMA_VERSION);
  } finally {
    db.close();
  }
  const manifest = JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, result.version);
  assert.equal(manifest.schemaVersion, SCHEMA_VERSION);
  assert.equal(manifest.skillPath, result.skillPath);
});

test('la CLI accepte les arguments utilisés par le bootstrap', (t) => {
  const dir = tempDir(t, 'zero-mail-install-cli-');
  const target = join(dir, 'profile', 'zero-mail');
  const vibeHome = join(dir, 'vibe');
  const result = spawnSync(process.execPath, [
    join(ROOT, 'scripts', 'install.mjs'),
    '--source', ROOT,
    '--target', target,
    '--vibe-home', vibeHome,
    '--skip-launcher',
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.ok(existsSync(join(target, 'zero-mail.db')));
  assert.ok(existsSync(join(vibeHome, 'skills', 'mail-assistant', 'SKILL.md')));
  const version = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim();
  assert.ok(result.stdout.includes(`zero-mail ${version} installé`));
});

test('l’application installée démarre sans les modules du dépôt source', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-installed-app-'));
  const target = join(dir, 'profile', 'zero-mail');
  const previousAppData = process.env.APPDATA;
  let server = null;
  t.after(async () => {
    if (server) await new Promise(resolveClose => server.close(resolveClose));
    if (previousAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = previousAppData;
    rmSync(dir, { recursive: true, force: true });
  });
  installZeroMail({ sourceDir: ROOT, targetDir: target, vibeHome: join(dir, 'vibe'), now: NOW, platform: 'linux' });
  process.env.APPDATA = dirname(target);
  const installedServe = pathToFileURL(join(target, 'scripts', 'serve.mjs')).href;
  const { HOST, createAppServer } = await import(installedServe);
  server = createAppServer({ securityLogDir: null });
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, resolveListen);
  });
  const { port } = server.address();
  const response = await new Promise((resolveRequest, reject) => {
    http.get({ host: HOST, port, path: '/api/health', headers: { Host: 'localhost:4319' } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolveRequest({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).status, 'ok');
});

test('une réinstallation met le skill à jour et préserve la base jouet et les autres skills', (t) => {
  const dir = tempDir(t);
  const target = join(dir, 'zero-mail');
  const vibeHome = join(dir, 'vibe');
  const otherSkill = join(vibeHome, 'skills', 'other', 'SKILL.md');
  mkdirSync(join(vibeHome, 'skills', 'other'), { recursive: true });
  writeFileSync(otherSkill, 'other\n');
  const first = installZeroMail({ sourceDir: ROOT, targetDir: target, vibeHome, now: NOW, platform: 'linux' });
  createToyDb(first.dbPath);
  const stale = join(first.skillPath, 'stale.txt');
  writeFileSync(stale, 'stale\n');

  const second = installZeroMail({ sourceDir: ROOT, targetDir: target, vibeHome, now: NOW + 1000, platform: 'linux' });
  assert.equal(second.previousVersion, first.version);
  assert.equal(second.migration.changed, false);
  assert.equal(countMails(second.dbPath), 1);
  assert.equal(existsSync(stale), false);
  assert.equal(readFileSync(otherSkill, 'utf8'), 'other\n');
  assert.equal(
    readFileSync(join(second.skillPath, 'SKILL.md'), 'utf8'),
    readFileSync(join(ROOT, '.vibe', 'skills', 'mail-assistant', 'SKILL.md'), 'utf8'),
  );
});

test('une ancienne base est migrée avec sauvegarde sans perte de données', (t) => {
  const dir = tempDir(t);
  const target = join(dir, 'zero-mail');
  const vibeHome = join(dir, 'vibe');
  mkdirSync(target, { recursive: true });
  const dbPath = join(target, 'zero-mail.db');
  const legacy = openDb(dbPath);
  createInitialSchema(legacy);
  legacy.prepare("INSERT INTO mails (id, thread_id, sender, subject, date) VALUES ('legacy-1', 'legacy-thread', 'Legacy <legacy@example.com>', 'Conservé', '2025-01-01T00:00:00.000Z')").run();
  legacy.close();

  const result = installZeroMail({ sourceDir: ROOT, targetDir: target, vibeHome, now: NOW, platform: 'linux' });
  assert.equal(result.migration.changed, true);
  assert.ok(existsSync(result.migration.backupPath));
  assert.ok(existsSync(result.migration.reportPath));
  assert.equal(countMails(dbPath), 1);
  const db = openDb(dbPath, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, SCHEMA_VERSION);
    assert.equal(db.prepare("SELECT subject FROM mails WHERE id = 'legacy-1'").get().subject, 'Conservé');
  } finally {
    db.close();
  }
});

test('un échec avant migration restaure les fichiers et ne touche pas à la base', (t) => {
  const dir = tempDir(t);
  const target = join(dir, 'zero-mail');
  const vibeHome = join(dir, 'vibe');
  const first = installZeroMail({ sourceDir: ROOT, targetDir: target, vibeHome, now: NOW, platform: 'linux' });
  createToyDb(first.dbPath);
  const manifestBefore = readFileSync(join(target, 'manifest.json'), 'utf8');

  assert.throws(() => installZeroMail({
    sourceDir: ROOT,
    targetDir: target,
    vibeHome,
    now: NOW + 1000,
    platform: 'win32',
    compileLauncher: () => { throw new Error('compilation factice en échec'); },
  }), /compilation factice en échec/);
  assert.equal(countMails(first.dbPath), 1);
  assert.equal(readFileSync(join(target, 'manifest.json'), 'utf8'), manifestBefore);
  assert.ok(existsSync(join(target, 'scripts', 'serve.mjs')));
  assert.ok(existsSync(join(first.skillPath, 'SKILL.md')));
});

test('le bootstrap Windows compile le launcher et crée son raccourci dans un dossier jetable', {
  skip: platform() === 'win32' ? false : 'Bootstrap Windows uniquement',
}, (t) => {
  const dir = tempDir(t, 'zero-mail-bootstrap-');
  const target = join(dir, 'zero-mail');
  const vibeHome = join(dir, 'vibe');
  const startMenu = join(dir, 'start-menu');
  const script = join(ROOT, 'scripts', 'install.ps1');
  const tag = `v${readFileSync(join(ROOT, 'VERSION'), 'utf8').trim()}`;
  const result = spawnSync('powershell.exe', [
    '-NoProfile',
    '-File', script,
    '-Version', tag,
    '-PackageDir', ROOT,
    '-InstallDir', target,
    '-VibeHome', vibeHome,
    '-StartMenuDir', startMenu,
    '-SkipNodeInstall',
  ], { encoding: 'utf8', timeout: 120_000 });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const executable = join(target, 'launcher', 'ZeroMailLauncher.exe');
  assert.ok(existsSync(executable));
  assert.equal(readFileSync(executable).subarray(0, 2).toString('ascii'), 'MZ');
  assert.ok(existsSync(join(startMenu, 'zero-mail.lnk')));
  assert.equal(countMails(join(target, 'zero-mail.db')), 0);
});

test('la fixture jouet reste minimale et fictive', (t) => {
  const dir = tempDir(t, 'zero-mail-toy-');
  const dbPath = join(dir, 'toy.db');
  createToyDb(dbPath);
  assert.equal(countMails(dbPath), 1);
  const db = openDb(dbPath, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT sender FROM mails').get().sender, 'Toy <toy@example.com>');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, 0);
  } finally {
    db.close();
  }
  assert.ok(TOY_NOW > 0);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb, openDb } from '../scripts/db.mjs';
import { createRequest } from '../scripts/ingest.mjs';
import { installZeroMail } from '../scripts/install.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const INGEST = fileURLToPath(new URL('../scripts/ingest.mjs', import.meta.url));
const NOW = Date.parse('2026-02-01T10:00:00.000Z');
const ps1 = readFileSync(join(ROOT, 'scripts', 'run-ingest.ps1'), 'utf8');
const cmd = readFileSync(join(ROOT, 'scripts', 'run-ingest.cmd'), 'utf8');

function tempDir(t, prefix = 'zero-mail-run-ingest-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function dbWithRequest(t) {
  const dir = tempDir(t);
  const dbPath = join(dir, 'cible.db');
  initDb(dbPath, { now: NOW });
  const db = openDb(dbPath);
  const request = createRequest(db, 'ingestion', { full: true }, { now: NOW, confirm: false });
  db.close();
  return { dbPath, request };
}

test('run-ingest.ps1 localise Node sans supposer le PATH et vérifie la version', () => {
  for (const pattern of [
    /Get-Command node\.exe/,
    /ProgramFiles "nodejs\\node\.exe"/,
    /LOCALAPPDATA "Programs\\nodejs\\node\.exe"/,
    /WinGet\\Links\\node\.exe/,
    /22\.23\.3/,
    /ingest\.mjs/,
    /zero-mail\.db/,
    /@args/,
  ]) {
    assert.match(ps1, pattern);
  }
  assert.doesNotMatch(ps1, /Invoke-Expression|ExecutionPolicy\s+Bypass/i);
});

test('run-ingest.cmd localise Node par emplacements connus et transmet les arguments', () => {
  for (const pattern of [
    /where node/,
    /%ProgramFiles%\\nodejs\\node\.exe/,
    /%ProgramFiles\(x86\)%\\nodejs\\node\.exe/,
    /%LOCALAPPDATA%\\Programs\\nodejs\\node\.exe/,
    /%LOCALAPPDATA%\\Microsoft\\WinGet\\Links\\node\.exe/,
    /process\.versions\.node/,
    /22\.23\.3/,
    /ingest\.mjs/,
    /zero-mail\.db/,
    /--db "%DEFAULT_DB%" %\*/,
  ]) {
    assert.match(cmd, pattern);
  }
  assert.doesNotMatch(cmd, /Invoke-Expression|ExecutionPolicy\s+Bypass/i);
});

test('les lanceurs préfixent --db par défaut : la dernière occurrence reste prioritaire', (t) => {
  const dir = tempDir(t);
  const ignoredDb = join(dir, 'ignoree', 'zero-mail.db');
  const targetDb = join(dir, 'cible.db');
  initDb(targetDb, { now: Date.parse('2026-02-01T10:00:00.000Z') });

  const result = spawnSync(process.execPath, [
    INGEST, '--db', ignoredDb, '--db', targetDb, '--list-requests',
  ], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).requests, []);
  assert.equal(existsSync(ignoredDb), false, 'la première base ne doit jamais être ouverte');
});

test('l’installation copie les lanceurs run-ingest dans le paquet installé', (t) => {
  const dir = tempDir(t);
  const target = join(dir, 'profile', 'zero-mail');
  installZeroMail({
    sourceDir: ROOT,
    targetDir: target,
    vibeHome: join(dir, 'vibe'),
    now: NOW,
    platform: 'linux',
  });
  assert.ok(existsSync(join(target, 'scripts', 'run-ingest.ps1')));
  assert.ok(existsSync(join(target, 'scripts', 'run-ingest.cmd')));
  assert.ok(existsSync(join(target, 'scripts', 'ingest.mjs')));
});

test('run-ingest.ps1 exécute réellement ingest.mjs sous Windows', {
  skip: platform() === 'win32' ? false : 'Exécution PowerShell Windows uniquement',
}, (t) => {
  const { dbPath, request } = dbWithRequest(t);
  const result = spawnSync('powershell.exe', [
    '-NoProfile', '-File', join(ROOT, 'scripts', 'run-ingest.ps1'),
    '--db', dbPath, '--list-requests',
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const output = JSON.parse(result.stdout);
  assert.equal(output.requests.length, 1);
  assert.equal(output.requests[0].id, request.id);
  assert.equal(output.requests[0].payload, undefined);
});

test('run-ingest.cmd exécute réellement ingest.mjs sous Windows', {
  skip: platform() === 'win32' ? false : 'Exécution cmd Windows uniquement',
}, (t) => {
  const { dbPath, request } = dbWithRequest(t);
  const result = spawnSync(process.env.ComSpec || 'cmd.exe', [
    '/d', '/s', '/c', join(ROOT, 'scripts', 'run-ingest.cmd'),
    '--db', dbPath, '--list-requests',
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const output = JSON.parse(result.stdout);
  assert.equal(output.requests.length, 1);
  assert.equal(output.requests[0].id, request.id);
  assert.equal(output.requests[0].payload, undefined);
});

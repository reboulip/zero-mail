// Tests du versionnement SemVer — zéro dépendance, fichiers jetables uniquement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_VERSION_PATH,
  bumpVersion,
  parseVersion,
  readVersion,
  writeVersion,
} from '../scripts/version.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/version.mjs', import.meta.url));

function tempVersion(t, content = '0.1.0\n') {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-version-'));
  const filePath = join(dir, 'VERSION');
  writeFileSync(filePath, content, 'utf8');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return filePath;
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

test('parseVersion accepte les formats stables X.Y.Z et alpha X.Y.Z-alpha', () => {
  assert.deepEqual(parseVersion('0.1.0'), { major: 0, minor: 1, patch: 0 });
  assert.deepEqual(parseVersion(' 12.34.56\n'), { major: 12, minor: 34, patch: 56 });
  assert.deepEqual(parseVersion('0.1.0-alpha'), { major: 0, minor: 1, patch: 0, prerelease: 'alpha' });
});

test('parseVersion refuse les formats ambigus ou non SemVer', () => {
  for (const value of ['', '1.0', 'v1.0.0', '01.0.0', '1.01.0', '1.0.00', '1.0.0-beta', '1.0.0-alpha.1', '1.0.0+build', '1.0.0.0']) {
    assert.throws(() => parseVersion(value), /SemVer invalide/, value);
  }
});

test('bumpVersion applique les règles major, minor et patch', () => {
  assert.equal(bumpVersion('0.1.0', 'patch'), '0.1.1');
  assert.equal(bumpVersion('0.1.0', 'minor'), '0.2.0');
  assert.equal(bumpVersion('0.1.0', 'major'), '1.0.0');
  assert.equal(bumpVersion('1.2.3', 'minor'), '1.3.0');
  assert.throws(() => bumpVersion('1.2.3-alpha', 'patch'), /pré-release/);
  assert.throws(() => bumpVersion('1.2.3', 'build'), /Type de bump inconnu/);
});

test('readVersion et writeVersion utilisent un fichier texte à une ligne', (t) => {
  const filePath = tempVersion(t);
  assert.equal(readVersion(filePath), '0.1.0');
  assert.equal(writeVersion('1.2.3', filePath), '1.2.3');
  assert.equal(readFileSync(filePath, 'utf8'), '1.2.3\n');
  assert.equal(readVersion(filePath), '1.2.3');
  assert.equal(writeVersion('1.2.3-alpha', filePath), '1.2.3-alpha');
  assert.equal(readFileSync(filePath, 'utf8'), '1.2.3-alpha\n');
  assert.equal(readVersion(filePath), '1.2.3-alpha');
});

test('CLI : current, check, tag et bump fonctionnent sur une copie jetable', (t) => {
  const filePath = tempVersion(t);

  let result = runCli(['current', '--file', filePath]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '0.1.0\n');

  result = runCli(['check', '--file', filePath]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Version SemVer valide : 0\.1\.0/);

  result = runCli(['tag', '--file', filePath]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'v0.1.0\n');

  result = runCli(['bump', 'minor', '--file', filePath]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '0.2.0\n');
  assert.equal(readVersion(filePath), '0.2.0');
});

test('CLI : une version alpha conserve son suffixe et refuse le bump automatique', (t) => {
  const filePath = tempVersion(t, '0.1.0-alpha\n');
  let result = runCli(['current', '--file', filePath]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '0.1.0-alpha\n');

  result = runCli(['check', '--file', filePath]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Version SemVer valide : 0\.1\.0-alpha/);

  result = runCli(['tag', '--file', filePath]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'v0.1.0-alpha\n');

  result = runCli(['bump', 'patch', '--file', filePath]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /pré-release/);
  assert.equal(readVersion(filePath), '0.1.0-alpha');
});

test('CLI : version invalide et commande inconnue sont refusées', (t) => {
  const filePath = tempVersion(t, '01.0.0\n');
  let result = runCli(['check', '--file', filePath]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SemVer invalide/);

  result = runCli(['bogus']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Commande inconnue/);
});

test('le fichier VERSION racine est valide', () => {
  assert.doesNotThrow(() => readVersion(DEFAULT_VERSION_PATH));
});

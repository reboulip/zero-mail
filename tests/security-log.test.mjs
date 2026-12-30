import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
} from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  resolveLogDir,
  rotateSecurityLogs,
  sanitizeSecurityMetadata,
  writeSecurityLog,
} from '../scripts/security-log.mjs';
import { POSIX_PERMISSIONS, assertPosixMode } from './platform-helpers.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-security-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function contents(dir) {
  return readdirSync(dir).map(name => readFileSync(join(dir, name), 'utf8')).join('\n');
}

test('les métadonnées de sécurité sont en allowlist et les identifiants hachés', () => {
  const metadata = sanitizeSecurityMetadata({
    threadId: 'thread-secret',
    status: 403,
    errorCode: 'host_rejected',
    count: 2,
    token: 'ne-jamais-logguer',
    payload: 'charge intégrale interdite',
    nested: { authorization: 'Bearer secret' },
  });
  assert.equal(metadata.status, 403);
  assert.equal(metadata.errorCode, 'host_rejected');
  assert.equal(metadata.count, 2);
  assert.match(metadata.threadId, /^[a-f0-9]{16}$/);
  assert.notEqual(metadata.threadId, 'thread-secret');
  assert.equal(Object.hasOwn(metadata, 'token'), false);
  assert.equal(Object.hasOwn(metadata, 'payload'), false);
  assert.equal(Object.hasOwn(metadata, 'nested'), false);
});

test('les logs excluent secrets et charges, puis tournent avec un nombre de fichiers borné', async (t) => {
  const dir = tempDir(t);
  for (let index = 0; index < 30; index++) {
    writeSecurityLog(dir, 'sync_error', {
      threadId: `thread-secret-${index}`,
      status: 'failed',
      errorCode: 'sync_error',
      count: index,
      token: `secret-${index}`,
      payload: `charge-malveillante-${index}`,
    }, { now: NOW + index * 1000, maxBytes: 240, maxFiles: 3 });
  }
  const files = readdirSync(dir);
  assert.ok(files.length <= 3, files.join(', '));
  const output = contents(dir);
  assert.doesNotMatch(output, /thread-secret|secret-|charge-malveillante|token|payload/);
  assert.match(output, /sync_error/);
  await t.test('permissions POSIX des logs', POSIX_PERMISSIONS, () => {
    assertPosixMode(dir, 0o700);
    for (const name of files) assertPosixMode(join(dir, name), 0o600);
  });
  const report = rotateSecurityLogs(dir, { now: NOW + 60_000, maxBytes: 240, maxFiles: 3 });
  assert.equal(report.files, readdirSync(dir).length);
  assert.ok(report.files <= 3);
  assert.ok(report.bytes > 0);
  assert.doesNotMatch(JSON.stringify(report), /thread-secret|security-.*jsonl/);
});

test('la rotation par âge supprime les anciens fichiers et produit un rapport de volumes', (t) => {
  const dir = tempDir(t);
  writeSecurityLog(dir, 'http_error', { status: 500 }, { now: NOW });
  const path = join(dir, 'security.jsonl');
  const old = new Date(NOW - 40 * 86_400_000);
  utimesSync(path, old, old);
  const report = rotateSecurityLogs(dir, { now: NOW, olderThanDays: 30, maxFiles: 5 });
  assert.equal(report.removed, 1);
  assert.equal(report.files, 0);
  assert.equal(readdirSync(dir).length, 0);
});

test('la résolution Windows sépare les logs du profil itinérant et définit ses replis', () => {
  const options = { platform: 'win32', rootDir: 'C:\\Roaming\\zero-mail' };
  assert.equal(resolveLogDir({
    APPDATA: 'C:\\Roaming',
    LOCALAPPDATA: 'C:\\Local',
    USERPROFILE: 'C:\\Users\\Alice',
  }, options), 'C:\\Local\\zero-mail\\logs');
  assert.equal(resolveLogDir({
    APPDATA: 'C:\\Roaming',
    USERPROFILE: 'C:\\Users\\Alice',
  }, options), 'C:\\Users\\Alice\\AppData\\Local\\zero-mail\\logs');
  assert.equal(resolveLogDir({ APPDATA: 'C:\\Roaming' }, options), 'C:\\Roaming\\zero-mail\\logs');
});

test('la résolution hors Windows conserve le dossier logs du projet', () => {
  assert.equal(resolveLogDir({
    APPDATA: '/roaming',
    LOCALAPPDATA: '/local',
  }, { platform: 'linux', rootDir: '/srv/zero-mail' }), '/srv/zero-mail/logs');
});

test('sous Windows, les nouveaux logs de sécurité ne sont pas créés dans Roaming', {
  skip: platform() === 'win32' ? false : 'Validation fonctionnelle Windows uniquement',
}, (t) => {
  const dir = tempDir(t);
  const roaming = join(dir, 'roaming');
  const rootDir = join(roaming, 'zero-mail');
  const local = join(dir, 'local');
  mkdirSync(rootDir, { recursive: true });
  const logDir = resolveLogDir({
    APPDATA: roaming,
    LOCALAPPDATA: local,
    USERPROFILE: join(dir, 'profile'),
  }, { platform: 'win32', rootDir });
  writeSecurityLog(logDir, 'http_error', { status: 500 }, { now: NOW });
  assert.equal(existsSync(join(logDir, 'security.jsonl')), true);
  assert.equal(existsSync(join(rootDir, 'logs')), false);
});

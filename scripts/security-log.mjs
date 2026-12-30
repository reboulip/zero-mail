import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { toUtcIso } from './migration.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function resolveLogDir(env = process.env, {
  platform = process.platform,
  rootDir = ROOT_DIR,
} = {}) {
  const pathApi = platform === 'win32' ? win32 : posix;
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA
      || (env.USERPROFILE ? pathApi.join(env.USERPROFILE, 'AppData', 'Local') : null);
    if (localAppData) return pathApi.join(localAppData, 'zero-mail', 'logs');
  }
  return pathApi.join(rootDir, 'logs');
}

function timestamp(value) {
  return toUtcIso(new Date(value));
}

function hashIdentifier(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
}

export function sanitizeSecurityMetadata(metadata = {}) {
  const result = {};
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) return result;
  for (const key of ['status', 'errorCode']) {
    if (typeof metadata[key] === 'string' && /^[a-z][a-z0-9_]{0,49}$/.test(metadata[key])) {
      result[key] = metadata[key];
    }
  }
  if (Number.isSafeInteger(metadata.status) && metadata.status >= 100 && metadata.status <= 599) {
    result.status = metadata.status;
  }
  for (const key of ['decisionId', 'operationId', 'requestId', 'gapId', 'count']) {
    if (Number.isSafeInteger(metadata[key]) && metadata[key] >= 0) result[key] = metadata[key];
  }
  for (const key of ['threadId', 'remoteId']) {
    if (typeof metadata[key] === 'string' && metadata[key].length > 0 && metadata[key].length <= 200) {
      result[key] = hashIdentifier(metadata[key]);
    }
  }
  if (typeof metadata.retentionDays === 'number' && Number.isFinite(metadata.retentionDays) && metadata.retentionDays >= 0) {
    result.retentionDays = metadata.retentionDays;
  }
  return result;
}

function logFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter(name => /^security(?:-|\.).*\.jsonl$/.test(name) || name === 'security.jsonl');
}

export function rotateSecurityLogs(directory, {
  now: nowValue = Date.now(),
  maxBytes = 64 * 1024,
  maxFiles = 5,
  olderThanDays = null,
} = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || !Number.isSafeInteger(maxFiles) || maxFiles < 1) {
    throw new Error('Paramètres de rotation invalides');
  }
  const now = timestamp(nowValue);
  const report = { evaluatedAt: now, rotated: 0, removed: 0, files: 0, bytes: 0, maxFiles, olderThanDays };
  if (!existsSync(directory)) return report;
  const current = join(directory, 'security.jsonl');
  if (existsSync(current) && statSync(current).size > maxBytes) {
    const stamp = now.replace(/[:.]/g, '-');
    const base = join(directory, `security-${stamp}`);
    let target = `${base}.jsonl`;
    let suffix = 1;
    while (existsSync(target)) target = `${base}-${suffix++}.jsonl`;
    renameSync(current, target);
    report.rotated += 1;
  }
  const cutoff = olderThanDays === null ? null : Date.parse(now) - olderThanDays * 86_400_000;
  for (const name of logFiles(directory)) {
    const path = join(directory, name);
    if (cutoff !== null && statSync(path).mtimeMs < cutoff) {
      rmSync(path, { force: true });
      report.removed += 1;
    }
  }
  const archived = logFiles(directory)
    .filter(name => name !== 'security.jsonl')
    .map(name => ({ name, path: join(directory, name), mtime: statSync(join(directory, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  for (const file of archived.slice(Math.max(0, maxFiles - 1))) {
    rmSync(file.path, { force: true });
    report.removed += 1;
  }
  for (const name of logFiles(directory)) {
    const path = join(directory, name);
    report.files += 1;
    report.bytes += statSync(path).size;
  }
  return report;
}

export function writeSecurityLog(directory, event, metadata = {}, {
  now: nowValue = Date.now(),
  maxBytes = 64 * 1024,
  maxFiles = 5,
} = {}) {
  if (typeof event !== 'string' || !/^[a-z][a-z0-9_]{1,50}$/.test(event)) {
    throw new Error('Type d’événement de sécurité invalide');
  }
  const now = timestamp(nowValue);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const path = join(directory, 'security.jsonl');
  const line = `${JSON.stringify({ at: now, event, ...sanitizeSecurityMetadata(metadata) })}\n`;
  let rotation = { rotated: 0, removed: 0 };
  if (existsSync(path) && statSync(path).size + Buffer.byteLength(line) > maxBytes) {
    rotation = rotateSecurityLogs(directory, { now: nowValue, maxBytes, maxFiles });
  }
  appendFileSync(path, line, { mode: 0o600 });
  chmodSync(path, 0o600);
  return { bytes: Buffer.byteLength(line), rotated: rotation.rotated, removed: rotation.removed };
}

function main(argv) {
  const args = { directory: resolveLogDir(), maxBytes: 64 * 1024, maxFiles: 5, olderThanDays: null };
  for (let index = 2; index < argv.length; index++) {
    const key = argv[index];
    if (key === 'rotate' && index === 2) continue;
    if (['--dir', '--max-bytes', '--max-files', '--older-than-days'].includes(key) && argv[index + 1]) {
      const value = argv[++index];
      if (key === '--dir') args.directory = resolve(value);
      if (key === '--max-bytes') args.maxBytes = Number(value);
      if (key === '--max-files') args.maxFiles = Number(value);
      if (key === '--older-than-days') args.olderThanDays = Number(value);
    } else {
      throw new Error(`Argument inconnu : ${key}`);
    }
  }
  const report = rotateSecurityLogs(args.directory, args);
  console.log(JSON.stringify(report, null, 2));
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) {
  try {
    main(process.argv);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

// scripts/version.mjs — version SemVer du prototype zero-mail.
// Source unique : fichier VERSION à la racine, au format X.Y.Z ou X.Y.Z-alpha.
// Zéro dépendance : modules Node.js natifs uniquement.
//
// Usage :
//   node scripts/version.mjs current
//   node scripts/version.mjs check
//   node scripts/version.mjs tag
//   node scripts/version.mjs bump major|minor|patch
//
// L'option --file chemin permet de travailler sur une copie jetable (tests).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_VERSION_PATH = join(SCRIPT_DIR, '..', 'VERSION');

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-alpha)?$/;
const BUMP_PARTS = new Set(['major', 'minor', 'patch']);

export function parseVersion(value) {
  const text = String(value).trim();
  const match = SEMVER_RE.exec(text);
  if (!match) {
    throw new Error(`Version SemVer invalide : ${JSON.stringify(text)} (attendu X.Y.Z ou X.Y.Z-alpha).`);
  }
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) {
    throw new Error('Version SemVer invalide : composant numérique trop grand.');
  }
  const version = { major, minor, patch };
  if (match[4]) version.prerelease = match[4].slice(1);
  return version;
}

export function formatVersion(version) {
  const suffix = version.prerelease ? `-${version.prerelease}` : '';
  const normalized = `${version.major}.${version.minor}.${version.patch}${suffix}`;
  parseVersion(normalized);
  return normalized;
}

export function readVersion(filePath = DEFAULT_VERSION_PATH) {
  const version = readFileSync(filePath, 'utf8').trim();
  parseVersion(version);
  return version;
}

export function bumpVersion(value, part) {
  const version = parseVersion(value);
  if (version.prerelease) {
    throw new Error('Bump automatique refusé pour une pré-release : stabilisez ou modifiez VERSION manuellement.');
  }
  const { major, minor, patch } = version;
  switch (part) {
    case 'major':
      return `${major + 1}.0.0`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    default:
      throw new Error(`Type de bump inconnu : ${part} (attendu major, minor ou patch).`);
  }
}

export function writeVersion(value, filePath = DEFAULT_VERSION_PATH) {
  const normalized = formatVersion(parseVersion(value));
  writeFileSync(filePath, `${normalized}\n`, 'utf8');
  return normalized;
}

function usage() {
  return [
    'Usage :',
    '  node scripts/version.mjs current [--file chemin]',
    '  node scripts/version.mjs check [--file chemin]',
    '  node scripts/version.mjs tag [--file chemin]',
    '  node scripts/version.mjs bump major|minor|patch [--file chemin]',
  ].join('\n');
}

export function main(argv = process.argv.slice(2)) {
  const args = [...argv];
  let filePath = DEFAULT_VERSION_PATH;
  const fileFlag = args.indexOf('--file');
  if (fileFlag !== -1) {
    if (fileFlag + 1 >= args.length) {
      throw new Error('--file attend un chemin.');
    }
    filePath = resolve(args[fileFlag + 1]);
    args.splice(fileFlag, 2);
  }

  const [command = 'current', part, ...rest] = args;
  if (rest.length > 0) {
    throw new Error(`Trop d'arguments.\n${usage()}`);
  }

  if (command === 'current' || command === 'check' || command === 'tag') {
    if (part !== undefined) {
      throw new Error(`La commande ${command} n'accepte pas de second argument.\n${usage()}`);
    }
    const version = readVersion(filePath);
    if (command === 'current') {
      console.log(version);
    } else if (command === 'check') {
      console.log(`Version SemVer valide : ${version}`);
    } else {
      console.log(`v${version}`);
    }
    return;
  }

  if (command === 'bump') {
    if (!BUMP_PARTS.has(part)) {
      throw new Error(`bump attend major, minor ou patch.\n${usage()}`);
    }
    const next = bumpVersion(readVersion(filePath), part);
    writeVersion(next, filePath);
    console.log(next);
    return;
  }

  throw new Error(`Commande inconnue : ${command}\n${usage()}`);
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : '';

if (import.meta.url === invokedPath) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

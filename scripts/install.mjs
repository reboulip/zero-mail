import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, platform as currentPlatform } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  DEFAULT_DATA_DIR,
  SCHEMA_VERSION,
  backupDb,
  initDb,
  migrateDb,
} from './db.mjs';
import { readVersion } from './version.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const SOURCE_ENTRIES = [
  ['app/public', 'app/public'],
  ['app/src', 'app/src'],
  ['scripts', 'scripts'],
  ['docs', 'docs'],
  ['.vibe/skills/mail-assistant', 'skill'],
  ['launcher', 'launcher'],
  ['AGENTS.md', 'AGENTS.md'],
  ['README.md', 'README.md'],
  ['LICENSE', 'LICENSE'],
  ['VERSION', 'VERSION'],
  ['package.json', 'package.json'],
];
const REQUIRED_SOURCE_FILES = [
  'app/public/index.html',
  'app/public/assets/zero-mail.ico',
  'app/src/app.js',
  'scripts/db.mjs',
  'scripts/serve.mjs',
  '.vibe/skills/mail-assistant/SKILL.md',
  'launcher/ZeroMailLauncher.cs',
  'VERSION',
  'package.json',
];

export function resolveVibeHome(env = process.env, home = homedir()) {
  return env.VIBE_HOME ? resolve(env.VIBE_HOME) : join(home, '.vibe');
}

function assertSource(sourceDir) {
  for (const path of REQUIRED_SOURCE_FILES) {
    if (!existsSync(join(sourceDir, path))) {
      throw new Error(`Archive d’installation incomplète : ${path} est absent.`);
    }
  }
}

function readManifest(targetDir) {
  const path = join(targetDir, 'manifest.json');
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`Manifeste d’installation illisible : ${path}`);
  }
}

function copyPath(source, target) {
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true, force: true });
}

function removePath(path) {
  rmSync(path, { recursive: true, force: true });
}

function findCsc(env) {
  const candidates = [
    env.CSC_PATH,
    env.WINDIR && join(env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    env.WINDIR && join(env.WINDIR, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ].filter(Boolean);
  return candidates.find(candidate => existsSync(candidate)) ?? null;
}

export function compileWindowsLauncher(targetDir, env = process.env) {
  const csc = findCsc(env);
  if (!csc) {
    throw new Error('Compilateur C# .NET Framework introuvable. Installez .NET Framework 4.8 ou définissez CSC_PATH.');
  }
  const output = join(targetDir, 'launcher', 'ZeroMailLauncher.exe');
  const icon = join(targetDir, 'app', 'public', 'assets', 'zero-mail.ico');
  const source = join(targetDir, 'launcher', 'ZeroMailLauncher.cs');
  const result = spawnSync(csc, [
    '-nologo',
    '-target:winexe',
    '-platform:x64',
    `-out:${output}`,
    `-win32icon:${icon}`,
    '-reference:System.dll',
    '-reference:System.Windows.Forms.dll',
    source,
  ], { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Compilation du launcher impossible : ${(result.stderr || result.stdout).trim()}`);
  }
  return output;
}

function pruneInstallBackups(backupsRoot) {
  if (!existsSync(backupsRoot)) return;
  const backups = readdirSync(backupsRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('install-'))
    .map(entry => entry.name)
    .sort();
  for (const name of backups.slice(0, Math.max(0, backups.length - 3))) {
    removePath(join(backupsRoot, name));
  }
}

function restoreDatabase(dbPath, existed, backupPath) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    removePath(dbPath + suffix);
  }
  if (existed && backupPath && existsSync(backupPath)) {
    copyPath(backupPath, dbPath);
    chmodSync(dbPath, 0o600);
  }
}

export function installZeroMail({
  sourceDir = ROOT_DIR,
  targetDir = DEFAULT_DATA_DIR,
  vibeHome = resolveVibeHome(),
  now = Date.now(),
  platform = currentPlatform(),
  env = process.env,
  compileLauncher = null,
  skipLauncher = false,
} = {}) {
  const source = resolve(sourceDir);
  const target = resolve(targetDir);
  const vibe = resolve(vibeHome);
  if (target === source || target.startsWith(`${source}${sep}`)) {
    throw new Error('Le dossier cible doit être extérieur au dossier source.');
  }
  assertSource(source);
  const version = readVersion(join(source, 'VERSION'));
  const previousManifest = readManifest(target);
  const dbPath = join(target, 'zero-mail.db');
  const skillTarget = join(vibe, 'skills', 'mail-assistant');
  const manifestPath = join(target, 'manifest.json');
  const backupsRoot = join(target, 'backups');
  mkdirSync(backupsRoot, { recursive: true, mode: 0o700 });
  chmodSync(target, 0o700);
  const backupStamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const backupDir = mkdtempSync(join(backupsRoot, `install-${backupStamp}-`));
  const operations = SOURCE_ENTRIES.map(([sourcePath, targetPath], index) => ({
    source: join(source, sourcePath),
    target: join(target, targetPath),
    backup: join(backupDir, 'entries', String(index)),
  }));
  operations.push({
    source: join(source, '.vibe', 'skills', 'mail-assistant'),
    target: skillTarget,
    backup: join(backupDir, 'vibe-skill'),
  });
  operations.push({ source: null, target: manifestPath, backup: join(backupDir, 'manifest.json') });

  const databaseExisted = existsSync(dbPath) && statSync(dbPath).size > 0;
  let databaseBackup = null;
  let databaseTouched = false;
  let migration = null;
  let launcherPath = null;
  let completed = false;
  try {
    for (const operation of operations) {
      if (!existsSync(operation.target)) continue;
      copyPath(operation.target, operation.backup);
    }
    for (const operation of operations) {
      if (!operation.source) continue;
      removePath(operation.target);
      copyPath(operation.source, operation.target);
    }
    if (!skipLauncher && platform === 'win32') {
      launcherPath = compileLauncher
        ? compileLauncher(target)
        : compileWindowsLauncher(target, env);
    }
    if (databaseExisted) {
      databaseBackup = backupDb(dbPath, now);
      databaseTouched = true;
      migration = migrateDb(dbPath, { now });
    } else {
      databaseTouched = true;
      initDb(dbPath, { now });
      migration = { changed: true, backupPath: null, reportPath: null };
    }
    const manifest = {
      version,
      previousVersion: previousManifest?.version ?? null,
      schemaVersion: SCHEMA_VERSION,
      installedAt: new Date(now).toISOString(),
      skillPath: skillTarget,
      launcherPath: launcherPath ? relative(target, launcherPath) : null,
    };
    const stagedManifest = join(target, `manifest-${process.pid}.json`);
    writeFileSync(stagedManifest, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    renameSync(stagedManifest, manifestPath);
    completed = true;
    pruneInstallBackups(backupsRoot);
    return {
      version,
      previousVersion: previousManifest?.version ?? null,
      targetDir: target,
      dbPath,
      skillPath: skillTarget,
      launcherPath,
      migration,
      backupDir,
    };
  } catch (error) {
    if (databaseTouched) restoreDatabase(dbPath, databaseExisted, databaseBackup);
    for (const operation of [...operations].reverse()) {
      removePath(operation.target);
      if (existsSync(operation.backup)) copyPath(operation.backup, operation.target);
    }
    error.installBackupDir = backupDir;
    throw error;
  } finally {
    if (!completed) chmodSync(backupDir, 0o700);
  }
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--skip-launcher') {
      options.skipLauncher = true;
    } else if (['--source', '--target', '--vibe-home'].includes(argument) && argv[index + 1]) {
      const keys = { '--source': 'sourceDir', '--target': 'targetDir', '--vibe-home': 'vibeHome' };
      options[keys[argument]] = resolve(argv[++index]);
    } else {
      throw new Error(`Argument inconnu ou incomplet : ${argument}`);
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  const result = installZeroMail(options);
  console.log(`zero-mail ${result.version} installé dans ${result.targetDir}`);
  console.log(`Base prête : ${result.dbPath}`);
  console.log(`Skill Vibe : ${result.skillPath}`);
  if (result.launcherPath) console.log(`Launcher : ${result.launcherPath}`);
  if (result.migration?.backupPath) console.log(`Sauvegarde de migration : ${result.migration.backupPath}`);
}

const invokedAsScript = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    if (error.installBackupDir) console.error(`Sauvegarde de rollback : ${error.installBackupDir}`);
    process.exitCode = 1;
  }
}

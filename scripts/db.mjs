// scripts/db.mjs — Socle SQLite zero-mail (lots 1 et 4, schéma D6 et migration).
// Zéro dépendance : module natif node:sqlite (D1), Node.js récent requis.
//
// Usage :
//   node scripts/db.mjs init   [--demo] [--db chemin]  schéma, démo sur demande
//   node scripts/db.mjs migrate [--db chemin]  sauvegarde puis migre une base v1
//   node scripts/db.mjs reset  --yes [--demo] [--db chemin]  sauvegarde puis recrée
//   node scripts/db.mjs check  [--db chemin]   requêtes en lecture seule
//
// Le fichier est aussi un module : les tests importent openDb/initDb/resetDb…
// et travaillent sur des bases jetables dans le dossier temporaire.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  INITIAL_SCHEMA_VERSION,
  createInitialSchema,
  getSchemaVersion,
  migrateInPlace,
  toUtcIso,
} from './migration.mjs';
import { migrateV2ToV3 } from './migration-v3.mjs';
import { migrateV3ToV4 } from './migration-v4.mjs';
import { SCHEMA_VERSION, createCurrentSchema, migrateV4ToV5 } from './migration-v5.mjs';

export { INITIAL_SCHEMA_VERSION, createInitialSchema, toUtcIso } from './migration.mjs';
export { SCHEMA_VERSION } from './migration-v5.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

export function resolveDataDir(env = process.env) {
  if (env.APPDATA) return join(env.APPDATA, 'zero-mail');
  if (env.XDG_DATA_HOME) return join(env.XDG_DATA_HOME, 'zero-mail');
  return join(SCRIPT_DIR, '..', 'app', 'data');
}

export const DEFAULT_DATA_DIR = resolveDataDir();
export const DEFAULT_DB_PATH = join(DEFAULT_DATA_DIR, 'zero-mail.db');

const H = 3600 * 1000;
const J = 24 * H;
const MIN = 60 * 1000;

// ---------------------------------------------------------------------------
// Connexion (D1 : WAL + busy_timeout, deux writers : skill + serveur de l'app)
// ---------------------------------------------------------------------------

export function openDb(dbPath = DEFAULT_DB_PATH, { readOnly = false } = {}) {
  const directory = dirname(dbPath);
  if (readOnly) {
    if (!existsSync(dbPath)) throw new Error(`Base introuvable : ${dbPath}`);
  } else {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (resolve(dbPath) === resolve(DEFAULT_DB_PATH)) chmodSync(directory, 0o700);
  }
  const db = new DatabaseSync(dbPath, { readOnly });
  db.exec('PRAGMA busy_timeout = 5000;');
  if (!readOnly) {
    db.exec('PRAGMA journal_mode = WAL;');
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) chmodSync(dbPath + suffix, 0o600);
    }
  }
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

// ---------------------------------------------------------------------------
// Schéma D6 (docs/architecture.md). Choix physiques :
// - dates en TEXT ISO 8601 UTC produites par toUtcIso (tri lexical chronologique) ;
// - unread en INTEGER 0/1 (node:sqlite n'accepte pas les booléens) ;
// - proposed_labels, payload et result en TEXT contenant du JSON ;
// - la whitelist des action_type est appliquée par le skill (D5), pas en base.
// ---------------------------------------------------------------------------

export function createSchema(db, options = {}) {
  return createCurrentSchema(db, options);
}

// ---------------------------------------------------------------------------
// Seed de démo — jeu entièrement fictif (domaines example.com), dates
// relatives à l'horloge fournie pour que la démo reste fraîche.
// `now` est injectable (ms epoch) pour des tests déterministes.
// ---------------------------------------------------------------------------

export function seedDemo(db, now = Date.now()) {
  const iso = (offsetMs) => toUtcIso(new Date(now + offsetMs));

  const insLabel = db.prepare('INSERT OR REPLACE INTO labels (id, name) VALUES (?, ?)');
  for (const [id, name] of [
    ['Label_1', 'Clients'],
    ['Label_2', 'À répondre'],
    ['Label_3', 'Newsletters'],
  ]) {
    insLabel.run(id, name);
  }

  const insMail = db.prepare(`
    INSERT OR REPLACE INTO mails
      (id, thread_id, sender, subject, date, unread, snippet, summary,
       priority, priority_reason, proposed_labels, suggested_draft, last_synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const mails = [
    [
      'mail-001', 'thread-001', 'Alice Martin <alice.martin@example.com>',
      'Relance devis — réponse avant vendredi', iso(-2 * H), 1,
      'Bonjour, je me permets de relancer le devis envoyé mardi…',
      'Alice relance le devis envoyé mardi et attend une réponse avant vendredi.',
      'haute', 'Relance avec échéance explicite.',
      JSON.stringify(['Clients', 'À répondre']),
      'Bonjour Alice,\n\nMerci pour votre relance. Je vous renvoie le devis signé demain matin au plus tard.\n\nBien cordialement,',
      iso(0),
    ],
    [
      'mail-002', 'thread-002', 'Bob Durand <bob.durand@example.com>',
      'Point projet semaine prochaine', iso(-5 * H), 1,
      'Salut, tu es dispo mardi pour un point projet ?…',
      'Bob propose un point projet mardi et attend une confirmation de créneau.',
      'moyenne', 'Demande simple sans échéance urgente.',
      JSON.stringify(['À répondre']), null, iso(0),
    ],
    [
      'mail-003', 'thread-003', 'Tech Digest <news@tech-digest.example.com>',
      'Tech Digest #42 : les nouveautés de la semaine', iso(-8 * H), 1,
      'Cette semaine : IA, frameworks web et sécurité…',
      'Newsletter hebdomadaire sans action attendue.',
      'basse', 'Newsletter, aucune action attendue.',
      JSON.stringify(['Newsletters']), null, iso(0),
    ],
    [
      'mail-004', 'thread-004', 'Claire Dubois <claire.dubois@example.com>',
      'Compte-rendu réunion client', iso(-26 * H), 1,
      'Voici le compte-rendu de la réunion de ce matin…',
      'Claire partage le compte-rendu ; relecture souhaitée mais non urgente.',
      'moyenne', 'Partage de document, relecture différable.',
      JSON.stringify(['Clients']), null, iso(0),
    ],
    [
      'mail-005', 'thread-005', 'Box Support <no-reply@box.example.com>',
      'Votre facture de janvier est disponible', iso(-30 * H), 0,
      'Votre facture du mois est disponible dans votre espace…',
      'Facture mensuelle automatique, déjà lue et classée sans action.',
      'basse', 'Notification automatique sans action.',
      null, null, iso(0),
    ],
    [
      'mail-006', 'thread-001', 'Alice Martin <alice.martin@example.com>',
      'RE: Relance devis — réponse avant vendredi', iso(-1 * H), 1,
      'Petite précision : le devis concerne bien les deux volets…',
      "Précision d'Alice sur le périmètre du devis (même thread que mail-001).",
      'haute', "Complément à une relance avec échéance.",
      JSON.stringify(['Clients', 'À répondre']), null, iso(0),
    ],
    [
      'mail-007', 'thread-006', 'Karim Haddad <karim.haddad@example.com>',
      'Invitation : afterwork jeudi', iso(-3 * H), 1,
      "On organise un afterwork jeudi soir, tu es dispo ?…",
      null, null, null, null, null, iso(0),
    ],
  ];
  for (const m of mails) insMail.run(...m);

  const insEvent = db.prepare(
    'INSERT OR REPLACE INTO calendar_events (id, title, start, end, location) VALUES (?, ?, ?, ?, ?)',
  );
  for (const e of [
    ['evt-001', 'Point hebdo équipe', iso(1 * J), iso(1 * J + 1 * H), 'Visio'],
    ['evt-002', 'Déjeuner client', iso(2 * J + 2 * H), iso(2 * J + 3 * H), 'Restaurant (adresse fictive)'],
    ['evt-003', 'Revue de code', iso(3 * J), iso(3 * J + 30 * MIN), null],
  ]) {
    insEvent.run(...e);
  }

  const insSlot = db.prepare('INSERT INTO proposed_slots (start, end, label) VALUES (?, ?, ?)');
  insSlot.run(iso(1 * J + 4 * H), iso(1 * J + 4 * H + 30 * MIN), 'Créneau libre — 30 min');
  insSlot.run(iso(2 * J + 5 * H), iso(2 * J + 6 * H), 'Créneau libre — 1 h');

  const insMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  insMeta.run('sync_requested', '0'); // D4 : drapeau de synchro, posé par le bouton de l'app
  insMeta.run('seeded_at', iso(0));
}

// ---------------------------------------------------------------------------
// Cycle de vie de la base
// ---------------------------------------------------------------------------

const DATA_TABLES = ['mails', 'calendar_events', 'proposed_slots', 'labels', 'decisions'];
const EMPTY_TABLES = [
  ...DATA_TABLES,
  'conversations',
  'messages',
  'analyses',
  'drafts',
  'label_mappings',
  'themes',
  'tasks',
  'feedback',
  'decision_operations',
  'projection_gaps',
  'requests',
  'rex_events',
  'rex_reports',
  'theme_proposals',
  'sync_gaps',
];

export function isEmptyDb(db) {
  for (const table of EMPTY_TABLES) {
    const exists = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!exists) continue; // table pas encore créée : rien à compter
    if (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n > 0) return false;
  }
  return true;
}

export function initDb(dbPath = DEFAULT_DB_PATH, { now, demo = false } = {}) {
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const version = getSchemaVersion(db);
      if (['1', '2', '3', '4'].includes(version)) {
        throw new Error(`Migration requise pour cette base v${version} : node scripts/db.mjs migrate`);
      }
      if (version && version !== SCHEMA_VERSION) {
        throw new Error(`Version de schéma ${version} non supportée (version attendue : ${SCHEMA_VERSION})`);
      }
      createSchema(db, { now: now ?? Date.now() });
      let seeded = false;
      if (demo && isEmptyDb(db)) {
        seedDemo(db, now);
        migrateInPlace(db, { now: now ?? Date.now() });
        seeded = true;
      }
      db.exec('COMMIT;');
      return { seeded };
    } catch (error) {
      try { db.exec('ROLLBACK;'); } catch {}
      throw error;
    }
  } finally {
    db.close();
  }
}

function readVolumes(dbPath) {
  const db = openDb(dbPath, { readOnly: true });
  try {
    return Object.fromEntries(DATA_TABLES.map(table => {
      const exists = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      const count = exists ? db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n : 0;
      return [table, count];
    }));
  } finally {
    db.close();
  }
}

export function backupDb(dbPath = DEFAULT_DB_PATH, now = Date.now()) {
  if (!existsSync(dbPath)) return null;
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const base = join(dirname(dbPath), `zero-mail-backup-${stamp}`);
  let backupPath = `${base}.sqlite`;
  let suffix = 1;
  while (existsSync(backupPath)) {
    backupPath = `${base}-${suffix}.sqlite`;
    suffix++;
  }
  const db = openDb(dbPath, { readOnly: true });
  try {
    db.prepare('VACUUM INTO ?').run(backupPath);
  } finally {
    db.close();
  }
  chmodSync(backupPath, 0o600);
  return backupPath;
}

function migrationReportPath(dbPath, now) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const base = join(dirname(dbPath), `zero-mail-migration-${stamp}`);
  let reportPath = `${base}.json`;
  let suffix = 1;
  while (existsSync(reportPath)) {
    reportPath = `${base}-${suffix}.json`;
    suffix++;
  }
  return reportPath;
}

export function migrateDb(dbPath = DEFAULT_DB_PATH, { now = Date.now(), targetVersion = SCHEMA_VERSION } = {}) {
  const current = openDb(dbPath, { readOnly: true });
  let version;
  try {
    version = getSchemaVersion(current);
  } finally {
    current.close();
  }
  if (!['2', '3', '4', '5'].includes(targetVersion)) throw new Error(`Version cible non supportée : ${targetVersion}`);
  if (version === targetVersion) {
    return { changed: false, backupPath: null, reportPath: null, report: null };
  }
  if (!['1', '2', '3', '4'].includes(version) || Number(targetVersion) < Number(version)) {
    throw new Error(`Migration impossible : version ${version ?? 'absente'} vers ${targetVersion}`);
  }

  const backupPath = backupDb(dbPath, now);
  const db = openDb(dbPath);
  let report;
  try {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const fromVersion = version;
      const steps = [];
      const appendStep = (latest, step) => {
        steps.push(step);
        report = {
          ...latest,
          fromVersion,
          volumes: report?.volumes ?? latest.volumes,
          conflicts: report?.conflicts ?? { analyses: 0, drafts: 0, decisions: 0 },
          invalidDates: report?.invalidDates ?? 0,
          revalidate: report?.revalidate ?? latest.revalidate,
          steps: [...steps],
        };
      };
      if (version === INITIAL_SCHEMA_VERSION) {
        report = migrateInPlace(db, { now });
        steps.push('1->2');
        version = '2';
      }
      if (Number(targetVersion) >= 3 && version === '2') {
        appendStep(migrateV2ToV3(db, { now }), '2->3');
        version = '3';
      }
      if (Number(targetVersion) >= 4 && version === '3') {
        appendStep(migrateV3ToV4(db, { now }), '3->4');
        version = '4';
      }
      if (Number(targetVersion) >= 5 && version === '4') {
        appendStep(migrateV4ToV5(db, { now }), '4->5');
      }
      if (targetVersion === '2') report = { ...report, steps };
      db.exec('COMMIT;');
    } catch (error) {
      try { db.exec('ROLLBACK;'); } catch {}
      throw error;
    }
  } finally {
    db.close();
  }
  const reportPath = migrationReportPath(dbPath, now);
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  return { changed: true, backupPath, reportPath, report };
}

export function resetDb(dbPath = DEFAULT_DB_PATH, { now, yes = false, demo = false } = {}) {
  if (!yes) {
    const volumes = existsSync(dbPath) ? readVolumes(dbPath) : null;
    const detail = volumes
      ? Object.entries(volumes).map(([table, count]) => `${table}=${count}`).join(', ')
      : 'base inexistante';
    throw new Error(`Réinitialisation refusée : ajouter --yes. Volumes actuels : ${detail}. Aucune modification effectuée.`);
  }
  const backupPath = backupDb(dbPath, now ?? Date.now());
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    rmSync(dbPath + suffix, { force: true });
  }
  return { ...initDb(dbPath, { now, demo }), backupPath };
}

// ---------------------------------------------------------------------------
// Requêtes de contrôle (documentées dans docs/requetes-controle.md)
// ---------------------------------------------------------------------------

export const CONTROL_QUERIES = [
  {
    name: 'Volumes par table',
    sql: `SELECT 'mails' AS table_name, COUNT(*) AS n FROM mails
          UNION ALL SELECT 'calendar_events', COUNT(*) FROM calendar_events
          UNION ALL SELECT 'proposed_slots', COUNT(*) FROM proposed_slots
          UNION ALL SELECT 'labels', COUNT(*) FROM labels
          UNION ALL SELECT 'decisions', COUNT(*) FROM decisions`,
  },
  {
    name: 'Mails non lus',
    sql: 'SELECT COUNT(*) AS non_lus FROM mails WHERE unread = 1',
  },
  {
    name: 'Répartition par priorité',
    sql: `SELECT COALESCE(priority, '(non traité)') AS priorite, COUNT(*) AS n
          FROM mails GROUP BY priority ORDER BY priorite`,
  },
  {
    name: 'Événements calendar',
    sql: 'SELECT id, title, start, end, location FROM calendar_events ORDER BY start',
  },
  {
    name: 'Créneaux proposés',
    sql: 'SELECT start, end, label FROM proposed_slots ORDER BY start',
  },
  {
    name: 'Registre des décisions par statut',
    sql: 'SELECT status, COUNT(*) AS n FROM decisions GROUP BY status',
  },
  {
    name: 'Méta (dont drapeau sync_requested, D4)',
    sql: 'SELECT key, value FROM meta ORDER BY key',
  },
];

export const TARGET_CONTROL_QUERIES = [
  {
    name: 'Volumes du contrat logique D6',
    sql: `SELECT 'conversations' AS table_name, COUNT(*) AS n FROM conversations
          UNION ALL SELECT 'messages', COUNT(*) FROM messages
          UNION ALL SELECT 'analyses', COUNT(*) FROM analyses
          UNION ALL SELECT 'drafts', COUNT(*) FROM drafts
          UNION ALL SELECT 'tasks', COUNT(*) FROM tasks
          UNION ALL SELECT 'requests', COUNT(*) FROM requests`,
  },
  {
    name: 'Analyses à revalider',
    sql: 'SELECT needs_revalidation, COUNT(*) AS n FROM analyses GROUP BY needs_revalidation',
  },
  {
    name: 'Écarts de projection par statut',
    sql: 'SELECT status, COUNT(*) AS n FROM projection_gaps GROUP BY status',
  },
  {
    name: 'Réglages locaux',
    sql: 'SELECT key, value, version, updated_at FROM settings ORDER BY key',
  },
];

export function runControlQueries(db) {
  const queries = getSchemaVersion(db) === SCHEMA_VERSION
    ? [...CONTROL_QUERIES, ...TARGET_CONTROL_QUERIES]
    : CONTROL_QUERIES;
  return queries.map((q) => ({ name: q.name, rows: db.prepare(q.sql).all() }));
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function usage() {
  console.error(`Usage :
  node scripts/db.mjs init   [--demo] [--db chemin]  crée le schéma, démo uniquement avec --demo
  node scripts/db.mjs reset  --yes [--demo] [--db chemin]  sauvegarde puis recrée la base
  node scripts/db.mjs migrate [--db chemin]         sauvegarde puis migre une base v1
  node scripts/db.mjs check  [--db chemin]           exécute les requêtes en lecture seule`);
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  let dbPath = DEFAULT_DB_PATH;
  let yes = false;
  let demo = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--db' && rest[i + 1]) {
      dbPath = resolve(rest[i + 1]);
      i++;
    } else if (rest[i] === '--yes') {
      yes = true;
    } else if (rest[i] === '--demo') {
      demo = true;
    } else {
      return null;
    }
  }
  return { command, dbPath, yes, demo };
}

function main(argv) {
  const args = parseArgs(argv);
  if (!args || !['init', 'migrate', 'reset', 'check'].includes(args.command)
    || (args.yes && args.command !== 'reset')
    || (args.demo && !['init', 'reset'].includes(args.command))) {
    usage();
    process.exitCode = 1;
    return;
  }
  const { command, dbPath, yes, demo } = args;

  if (command === 'init') {
    try {
      const { seeded } = initDb(dbPath, { demo });
      if (!demo) {
        console.log(`Base prête (schéma D6, sans démo) : ${dbPath}`);
      } else {
        console.log(seeded
          ? `Base initialisée (schéma D6 + jeu de démo) : ${dbPath}`
          : `Base déjà initialisée, aucun seed appliqué : ${dbPath}`);
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else if (command === 'reset') {
    try {
      const { backupPath } = resetDb(dbPath, { yes, demo });
      console.log(`Base réinitialisée (schéma D6${demo ? ' + jeu de démo' : ', sans démo'}) : ${dbPath}`);
      if (backupPath) console.log(`Sauvegarde créée : ${backupPath}`);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else if (command === 'migrate') {
    try {
      const result = migrateDb(dbPath);
      if (!result.changed) {
        console.log(`Base déjà au schéma ${SCHEMA_VERSION}, aucune migration rejouée : ${dbPath}`);
      } else {
        console.log(`Base migrée vers le schéma ${SCHEMA_VERSION} : ${dbPath}`);
        console.log(`Sauvegarde créée : ${result.backupPath}`);
        console.log(`Rapport : ${result.reportPath}`);
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else {
    let db;
    try {
      db = openDb(dbPath, { readOnly: true });
      for (const { name, rows } of runControlQueries(db)) {
        console.log(`\n== ${name} ==`);
        if (rows.length === 0) {
          console.log('  (aucune ligne)');
        }
        for (const row of rows) {
          console.log('  ' + Object.entries(row).map(([k, v]) => `${k}=${v}`).join(' | '));
        }
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    } finally {
      if (db) db.close();
    }
  }
}

const invokedAsScript = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) {
  main(process.argv.slice(2));
}

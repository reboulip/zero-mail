// Tests du lot 1 — socle SQLite (schéma D6, seed de démo, init/reset/check).
// Exécution : node --test tests/
// Zéro dépendance : node:test + node:assert natifs. Bases de test jetables
// dans le dossier temporaire de l'OS, jamais dans app/data/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  openDb,
  initDb,
  resetDb,
  isEmptyDb,
  SCHEMA_VERSION,
} from '../scripts/db.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/db.mjs', import.meta.url));
// Horloge figée : le seed doit être déterministe pour des tests reproductibles.
const NOW = Date.parse('2025-01-15T09:30:00.000Z');

// Base jetable par test. Un SEUL hook de cleanup : ferme toutes les connexions
// PUIS supprime le dossier (sous Windows, impossible de supprimer une base
// encore ouverte). Les connexions ouvertes via tmp.open() sont suivies.
function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-test-'));
  const dbPath = join(dir, 'test.db');
  const dbs = [];
  t.after(() => {
    for (const db of dbs) {
      try { db.close(); } catch { /* déjà fermée */ }
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dbPath,
    open() {
      const db = openDb(dbPath);
      dbs.push(db);
      return db;
    },
  };
}

function counts(db) {
  const c = {};
  for (const table of ['mails', 'calendar_events', 'proposed_slots', 'labels', 'decisions']) {
    c[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  }
  return c;
}

const DEMO_COUNTS = { mails: 7, calendar_events: 3, proposed_slots: 2, labels: 3, decisions: 0 };

test('init crée toutes les tables du schéma D6', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r) => r.name);
  for (const expected of ['mails', 'calendar_events', 'proposed_slots', 'labels', 'decisions', 'meta']) {
    assert.ok(tables.includes(expected), `table manquante : ${expected}`);
  }
});

test('la table mails expose les colonnes prévues par D6', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  const cols = db.prepare("SELECT name FROM pragma_table_info('mails')").all().map((r) => r.name);
  assert.deepEqual(
    [...cols].sort(),
    [
      'id', 'thread_id', 'sender', 'subject', 'date', 'unread', 'snippet',
      'summary', 'priority', 'priority_reason', 'proposed_labels',
      'suggested_draft', 'last_synced_at',
    ].sort(),
  );
});

test('la connexion active le mode WAL et busy_timeout (D1)', (t) => {
  const tmp = tempDb(t);
  const db = tmp.open();
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 5000);
});

test('le seed de démo peuple les tables avec le jeu attendu', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  assert.deepEqual(counts(db), DEMO_COUNTS);
  const meta = Object.fromEntries(
    db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]),
  );
  assert.equal(meta.sync_requested, '0', 'drapeau D4 présent et à 0');
  assert.equal(meta.schema_version, SCHEMA_VERSION);
});

test('le jeu de démo couvre priorités, états de lecture et threads', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();

  const dist = Object.fromEntries(
    db.prepare('SELECT priority, COUNT(*) AS n FROM mails GROUP BY priority')
      .all()
      .map((r) => [r.priority === null ? 'null' : r.priority, r.n]),
  );
  assert.deepEqual(dist, { haute: 2, moyenne: 2, basse: 2, null: 1 });

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mails WHERE unread = 1').get().n, 6);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mails WHERE thread_id = 'thread-001'").get().n, 2,
    'un thread de démo doit contenir deux mails');
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM mails WHERE suggested_draft IS NOT NULL').get().n >= 1,
    'au moins un brouillon suggéré en démo');
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM mails WHERE summary IS NULL').get().n >= 1,
    'au moins un mail pas encore traité par l’agent (champs null)');
});

test('init est idempotent : un second init ne duplique pas le seed', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const second = initDb(tmp.dbPath, { now: NOW, demo: true });
  assert.equal(second.seeded, false);
  const db = tmp.open();
  assert.deepEqual(counts(db), DEMO_COUNTS);
});

test('init ne touche pas à une base déjà remplie', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  db.prepare(
    "INSERT INTO mails (id, thread_id, sender, subject, date, unread) VALUES ('mail-x', 'thread-x', 'X <x@example.com>', 'Sujet', '2025-01-15T00:00:00Z', 1)",
  ).run();

  const second = initDb(tmp.dbPath, { now: NOW, demo: true });
  assert.equal(second.seeded, false);
  const db2 = tmp.open();
  assert.equal(db2.prepare('SELECT COUNT(*) AS n FROM mails').get().n, 8);
  assert.ok(db2.prepare("SELECT id FROM mails WHERE id = 'mail-x'").get(), 'donnée utilisateur préservée');
});

test('reset supprime la base et la recrée avec le jeu de démo', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  db.prepare(
    "INSERT INTO mails (id, thread_id, sender, subject, date, unread) VALUES ('mail-x', 'thread-x', 'X <x@example.com>', 'Sujet', '2025-01-15T00:00:00Z', 1)",
  ).run();
  db.close();

  resetDb(tmp.dbPath, { now: NOW, yes: true, demo: true });
  const db2 = tmp.open();
  assert.deepEqual(counts(db2), DEMO_COUNTS);
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM mails WHERE id = 'mail-x'").get().n, 0);
});

test('une priorité hors whitelist est refusée par la contrainte CHECK', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  assert.throws(
    () => db.prepare(
      "INSERT INTO mails (id, thread_id, sender, subject, date, priority) VALUES ('m-bad', 't', 's', 's', '2025-01-15T00:00:00Z', 'urgente')",
    ).run(),
    /CHECK|constraint/i,
  );
});

test('unread hors {0, 1} est refusé par la contrainte CHECK', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  assert.throws(
    () => db.prepare(
      "INSERT INTO mails (id, thread_id, sender, subject, date, unread) VALUES ('m-bad', 't', 's', 's', '2025-01-15T00:00:00Z', 2)",
    ).run(),
    /CHECK|constraint/i,
  );
});

test('decisions : statut pending par défaut, cycle de vie valide, statut invalide refusé (D2)', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();

  const ins = db.prepare(
    "INSERT INTO decisions (action_type, payload, created_at, updated_at) VALUES ('apply_label', '{\"mailId\":\"mail-001\"}', '2025-01-15T09:00:00Z', '2025-01-15T09:00:00Z')",
  );
  const { lastInsertRowid } = ins.run();
  const id = Number(lastInsertRowid);
  assert.equal(db.prepare('SELECT status FROM decisions WHERE id = ?').get(id).status, 'pending');

  for (const status of ['in_progress', 'done']) {
    db.prepare('UPDATE decisions SET status = ? WHERE id = ?').run(status, id);
    assert.equal(db.prepare('SELECT status FROM decisions WHERE id = ?').get(id).status, status);
  }

  assert.throws(
    () => db.prepare(
      "INSERT INTO decisions (action_type, payload, status, created_at, updated_at) VALUES ('x', '{}', 'bogus', '2025-01-15T09:00:00Z', '2025-01-15T09:00:00Z')",
    ).run(),
    /CHECK|constraint/i,
  );
});

test('les dates du seed sont ISO 8601 valides et cohérentes', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();

  for (const r of db.prepare('SELECT date FROM mails').all()) {
    assert.ok(!Number.isNaN(Date.parse(r.date)), `date de mail invalide : ${r.date}`);
  }
  for (const r of db.prepare('SELECT start, end FROM calendar_events').all()) {
    assert.ok(!Number.isNaN(Date.parse(r.start)) && !Number.isNaN(Date.parse(r.end)));
    assert.ok(Date.parse(r.end) > Date.parse(r.start), 'fin après début (event)');
    assert.ok(Date.parse(r.start) > NOW, 'événement de démo dans le futur');
  }
  for (const r of db.prepare('SELECT start, end FROM proposed_slots').all()) {
    assert.ok(Date.parse(r.end) > Date.parse(r.start), 'fin après début (créneau)');
  }
});

test('le seed est déterministe pour une même horloge', (t) => {
  const tmpA = tempDb(t);
  const tmpB = tempDb(t);
  initDb(tmpA.dbPath, { now: NOW, demo: true });
  initDb(tmpB.dbPath, { now: NOW, demo: true });
  const dbA = tmpA.open();
  const dbB = tmpB.open();
  assert.deepEqual(
    dbA.prepare('SELECT * FROM mails ORDER BY id').all(),
    dbB.prepare('SELECT * FROM mails ORDER BY id').all(),
  );
});

test('proposed_labels est du JSON valide référençant des labels existants', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  const labelNames = new Set(db.prepare('SELECT name FROM labels').all().map((r) => r.name));
  const rows = db.prepare('SELECT proposed_labels FROM mails WHERE proposed_labels IS NOT NULL').all();
  assert.ok(rows.length > 0, 'au moins un mail avec des labels proposés');
  for (const r of rows) {
    const parsed = JSON.parse(r.proposed_labels); // ne doit pas lever
    assert.ok(Array.isArray(parsed), 'proposed_labels = tableau JSON');
    for (const name of parsed) {
      assert.ok(labelNames.has(name), `label proposé inconnu de la table labels : ${name}`);
    }
  }
});

test('les créneaux proposés ne chevauchent aucun événement', (t) => {
  const tmp = tempDb(t);
  initDb(tmp.dbPath, { now: NOW, demo: true });
  const db = tmp.open();
  const events = db.prepare('SELECT start, end FROM calendar_events').all()
    .map((r) => [Date.parse(r.start), Date.parse(r.end)]);
  for (const s of db.prepare('SELECT start, end FROM proposed_slots').all()) {
    const ss = Date.parse(s.start);
    const se = Date.parse(s.end);
    for (const [es, ee] of events) {
      assert.ok(se <= es || ss >= ee, `créneau ${s.start} chevauche un événement`);
    }
  }
});

test('isEmptyDb distingue base neuve et base remplie', (t) => {
  const tmp = tempDb(t);
  const db = tmp.open();
  assert.equal(isEmptyDb(db), true, 'base sans schéma considérée vide');
  initDb(tmp.dbPath, { now: NOW, demo: true });
  assert.equal(isEmptyDb(db), false);
});

test('CLI : init, check et reset bout en bout sur une base neuve', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-cli-'));
  const dbPath = join(dir, 'cli.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let r = spawnSync(process.execPath, [SCRIPT, 'init', '--demo', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(dbPath), 'fichier base créé');

  r = spawnSync(process.execPath, [SCRIPT, 'check', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /mails/);
  assert.match(r.stdout, /7/, 'le contrôle affiche le volume de mails de démo');

  r = spawnSync(process.execPath, [SCRIPT, 'reset', '--yes', '--demo', '--db', dbPath], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('CLI : commande inconnue refusée avec code de sortie 1', () => {
  const r = spawnSync(process.execPath, [SCRIPT, 'bogus'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
});

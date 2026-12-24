import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { acceptThemeProposal, cancelThemeProposal, listThemeProposals, proposeTheme } from '../app/src/themes.mjs';
import { initDb, openDb } from '../scripts/db.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');
const ISO = value => new Date(value).toISOString();

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-themes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'themes.db');
  initDb(path, { now: NOW, demo: true });
  const db = openDb(path);
  db.prepare("INSERT INTO themes (name, status, created_at, updated_at) VALUES ('Client', 'active', ?, ?)").run(ISO(NOW), ISO(NOW));
  db.prepare("INSERT INTO themes (name, status, created_at, updated_at) VALUES ('Projet', 'active', ?, ?)").run(ISO(NOW), ISO(NOW));
  db.prepare("UPDATE analyses SET theme = 'Client' WHERE selected = 1 AND thread_id IN ('thread-002', 'thread-003')").run();
  db.prepare("INSERT INTO labels (id, name, status, updated_at) VALUES ('Label_Client', 'ZeroMail/Client', 'active', ?)").run(ISO(NOW));
  db.prepare("INSERT INTO labels (id, name, status, updated_at) VALUES ('Label_Projet', 'ZeroMail/Projet', 'active', ?)").run(ISO(NOW));
  db.prepare(`INSERT INTO label_mappings
    (legacy_key, label_id, label_name, kind, value, status, needs_validation, created_at)
    VALUES (NULL, 'Label_Client', 'ZeroMail/Client', 'theme', 'Client', 'active', 0, ?)`).run(ISO(NOW));
  db.prepare(`INSERT INTO label_mappings
    (legacy_key, label_id, label_name, kind, value, status, needs_validation, created_at)
    VALUES (NULL, 'Label_Projet', 'ZeroMail/Projet', 'theme', 'Projet', 'active', 0, ?)`).run(ISO(NOW));
  return db;
}

test('une proposition de thème et son annulation n’ont aucun effet avant validation', (t) => {
  const db = tempDb(t);
  const before = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
  const proposal = proposeTheme(db, {
    action: 'rename', themeName: 'Client', destinationName: 'Clients', reason: 'Nom plus clair',
  }, { now: NOW });
  assert.equal(proposal.status, 'proposed');
  assert.equal(proposal.payload.threadIds.length, 2);
  assert.ok(proposal.payload.remoteOperationsPreview.length > 0);
  assert.equal(proposal.payload.remoteExecuted, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM analyses WHERE selected = 1 AND theme = 'Client'").get().n, 2);
  assert.equal(listThemeProposals(db)[0].conversations.length, 2);
  cancelThemeProposal(db, proposal.id, { now: NOW + 1000 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM analyses WHERE selected = 1 AND theme = 'Client'").get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('un renommage validé réaffecte sans perte, conserve l’historique et n’exécute aucun label', (t) => {
  const db = tempDb(t);
  const before = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
  const proposal = proposeTheme(db, {
    action: 'rename', themeName: 'Client', destinationName: 'Clients', reason: 'Nom plus clair',
  }, { now: NOW });
  const result = acceptThemeProposal(db, proposal.id, { now: NOW + 1000, confirm: true });
  assert.equal(result.before, before);
  assert.equal(result.after, before);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM analyses WHERE selected = 1 AND theme = 'Clients'").get().n, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM analyses WHERE selected = 0 AND theme = 'Client'").get().n >= 2, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM analyses WHERE selected = 1 AND theme = 'Clients' AND manual = 1").get().n, 2);
  assert.equal(db.prepare("SELECT status FROM label_mappings WHERE value = 'Client'").get().status, 'obsolete');
  assert.equal(db.prepare("SELECT status FROM labels WHERE id = 'Label_Client'").get().status, 'obsolete');
  assert.equal(db.prepare("SELECT name FROM labels WHERE id = 'Label_Client'").get().name, 'ZeroMail/Client');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  assert.equal(JSON.parse(db.prepare('SELECT payload_json FROM theme_proposals WHERE id = ?').get(proposal.id).payload_json).remoteExecuted, false);
  db.close();
});

test('une suppression validée vers Sans thème préserve le total et une création reste distincte', (t) => {
  const db = tempDb(t);
  const before = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
  const deletion = proposeTheme(db, {
    action: 'delete', themeName: 'Client', destinationName: 'Sans thème', reason: 'Thème inutilisé',
  }, { now: NOW });
  acceptThemeProposal(db, deletion.id, { now: NOW + 1000, confirm: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses WHERE selected = 1 AND theme IS NULL').get().n >= 2, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, before);
  const creation = proposeTheme(db, {
    action: 'create', themeName: 'Personnel', destinationName: null, reason: 'Nouveau classement demandé',
  }, { now: NOW + 2000 });
  assert.equal(creation.payload.threadIds.length, 0);
  acceptThemeProposal(db, creation.id, { now: NOW + 3000, confirm: true });
  assert.equal(db.prepare("SELECT status FROM themes WHERE name = 'Personnel'").get().status, 'active');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n, before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

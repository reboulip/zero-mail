import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initDb, openDb } from '../scripts/db.mjs';
import {
  DEFAULT_SETTINGS,
  readSettings,
  resetSettings,
  validateSettings,
  writeSettings,
} from '../app/src/settings.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'settings.db');
  initDb(dbPath, { now: NOW, demo: true });
  return dbPath;
}

test('les réglages par défaut sont lus dans SQLite', (t) => {
  const db = openDb(tempDb(t), { readOnly: true });
  const settings = readSettings(db);
  assert.equal(settings.time_zone, 'Europe/Paris');
  assert.equal(settings.urgency_hours, 48);
  assert.equal(settings.soon_days, 7);
  assert.equal(settings.aging_watch_days, 15);
  assert.equal(settings.aging_strong_days, 30);
  assert.equal(settings.initial_sort, 'priority');
  assert.equal(settings.attachment_preview, false);
  assert.equal(settings.cache_retention_days, 7);
  assert.equal(settings.rex_retention_days, 90);
  assert.equal(settings.version, 1);
  db.close();
});

test('validateSettings accepte les valeurs cohérentes et normalise leur type', () => {
  const result = validateSettings({ ...DEFAULT_SETTINGS, urgency_hours: 24, attachment_preview: true });
  assert.equal(result.urgency_hours, 24);
  assert.equal(result.attachment_preview, true);
});

test('validateSettings refuse les valeurs invalides et les verrous de sécurité', () => {
  for (const patch of [
    { time_zone: 'Mars/Olympus' },
    { urgency_hours: 0 },
    { soon_days: -1 },
    { urgency_hours: 49, soon_days: 2 },
    { aging_watch_days: 31, aging_strong_days: 30 },
    { cache_retention_days: 0 },
    { rex_retention_days: -90 },
    { initial_sort: 'instruction_dans_un_mail' },
    { attachment_preview: 'oui' },
    { attachment_max_bytes: 10 },
    { attachment_formats: ['exe'] },
    { remote_images: true },
  ]) {
    assert.throws(() => validateSettings({ ...DEFAULT_SETTINGS, ...patch }), /réglage|Validation|valeur|fuseau|seuil|retention|rétention|tri|aperçu|image|interdit/i);
  }
});

test('writeSettings persiste après réouverture et préserve la configuration après une erreur', (t) => {
  const dbPath = tempDb(t);
  let db = openDb(dbPath);
  const updated = writeSettings(db, { urgency_hours: 24, attachment_preview: true }, { now: NOW + 1000 });
  assert.equal(updated.urgency_hours, 24);
  assert.equal(updated.attachment_preview, true);
  assert.equal(updated.version, 2);
  assert.equal(updated.updated_at, '2026-03-17T12:00:01.000Z');
  assert.throws(() => writeSettings(db, { urgency_hours: 0 }, { now: NOW + 2000 }), /positif/i);
  db.close();

  db = openDb(dbPath, { readOnly: true });
  const settings = readSettings(db);
  assert.equal(settings.urgency_hours, 24);
  assert.equal(settings.version, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('resetSettings exige une confirmation et ne supprime aucune donnée métier', (t) => {
  const db = openDb(tempDb(t));
  writeSettings(db, { urgency_hours: 12 }, { now: NOW + 1000 });
  db.prepare("INSERT INTO decisions (action_type, payload, created_at, updated_at) VALUES ('archive_thread', '{}', '2026-03-17T12:00:00.000Z', '2026-03-17T12:00:00.000Z')").run();
  assert.throws(() => resetSettings(db, { now: NOW + 2000, confirm: false }), /confirmation/i);
  assert.equal(readSettings(db).urgency_hours, 12);

  const reset = resetSettings(db, { now: NOW + 2000, confirm: true });
  assert.equal(reset.urgency_hours, DEFAULT_SETTINGS.urgency_hours);
  assert.equal(reset.version, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 1);
  db.close();
});

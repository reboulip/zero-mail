import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initDb, openDb, toUtcIso } from '../scripts/db.mjs';

const NOW = Date.parse('2025-01-15T09:30:00.000Z');

function tempPath(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-dates-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'test.db');
}

test('toUtcIso convertit les offsets en UTC et refuse une date sans fuseau', () => {
  assert.equal(toUtcIso('2026-03-17T09:00:00Z'), '2026-03-17T09:00:00.000Z');
  assert.equal(toUtcIso('2026-03-17T09:30:00+01:00'), '2026-03-17T08:30:00.000Z');
  assert.equal(toUtcIso('2026-07-17T09:30:00+02:00'), '2026-07-17T07:30:00.000Z');
  assert.throws(() => toUtcIso('2026-03-17T09:30:00'), /fuseau explicite/);
  assert.throws(() => toUtcIso('not-a-date'), /ISO 8601/);
});

test('deux dates avec des offsets différents sont triées chronologiquement après normalisation', (t) => {
  const dbPath = tempPath(t);
  initDb(dbPath, { now: NOW });
  const db = openDb(dbPath);
  const insert = db.prepare("INSERT INTO mails (id, thread_id, sender, subject, date) VALUES (?, ?, 'Sender <sender@example.com>', 'Sujet', ?)");
  insert.run('recent', 'thread-recent', toUtcIso('2026-03-17T09:00:00Z'));
  insert.run('ancien', 'thread-ancien', toUtcIso('2026-03-17T09:30:00+01:00'));

  const rows = db.prepare('SELECT id, date FROM mails ORDER BY date DESC').all();
  assert.deepEqual(rows.map(row => row.id), ['recent', 'ancien']);
  assert.deepEqual(rows.map(row => row.date), [
    '2026-03-17T09:00:00.000Z',
    '2026-03-17T08:30:00.000Z',
  ]);
  db.close();
});

test('les dates du seed sont en UTC et leur tri lexical est chronologique', (t) => {
  const dbPath = tempPath(t);
  initDb(dbPath, { now: NOW, demo: true });
  const db = openDb(dbPath, { readOnly: true });
  const dates = db.prepare('SELECT date FROM mails').all().map(row => row.date);
  for (const date of dates) assert.match(date, /Z$/);
  assert.deepEqual(
    [...dates].sort(),
    [...dates].sort((a, b) => Date.parse(a) - Date.parse(b)),
  );
  db.close();
});

test('le contrat export impose UTC et conserve le fuseau d’affichage séparément', () => {
  const contract = readFileSync(new URL('../.vibe/skills/mail-assistant/export-format.md', import.meta.url), 'utf8');
  assert.match(contract, /UTC/);
  assert.match(contract, /"timeZone": "Europe\/Paris"/);
  assert.doesNotMatch(contract, /"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}"/);
});

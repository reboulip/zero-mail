import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { insertSlotIntoLocalDraft } from '../app/src/drafts.mjs';
import { initDb, openDb } from '../scripts/db.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');
const ISO = value => new Date(value).toISOString();

test('un créneau est inséré avec lieu et chevauchement dans un brouillon local idempotent', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-drafts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'drafts.db');
  initDb(path, { now: NOW, demo: true });
  const db = openDb(path);
  const calendarEventsBefore = db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n;
  const label = '2026-03-18T08:00:00.000Z → 2026-03-18T09:00:00.000Z · Visio · Chevauchement signalé';
  const result = db.prepare(`INSERT INTO proposed_slots
    (start, end, label, thread_id, status, needs_revalidation, expires_at, overlap_json, created_at)
    VALUES (?, ?, ?, 'thread-001', 'valid', 0, ?, ?, ?)`).run(
    '2026-03-18T08:00:00.000Z', '2026-03-18T09:00:00.000Z', label,
    ISO(NOW + 86_400_000), JSON.stringify([{ id: 'event-1', title: 'Occupé' }]), ISO(NOW),
  );
  const slotId = Number(result.lastInsertRowid);
  const first = insertSlotIntoLocalDraft(db, 'thread-001', slotId, { now: NOW + 1000 });
  assert.equal(first.inserted, true);
  assert.equal(first.draft.remote_id, null);
  assert.equal(first.draft.status, 'candidate');
  assert.match(first.draft.content_text, /Visio/);
  assert.match(first.draft.content_text, /Chevauchement signalé/);
  const second = insertSlotIntoLocalDraft(db, 'thread-001', slotId, { now: NOW + 2000 });
  assert.equal(second.inserted, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drafts WHERE thread_id = \'thread-001\'').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, calendarEventsBefore);
  db.close();
});

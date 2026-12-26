import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getConversation, listConversations } from '../app/src/conversations.mjs';
import { attentionFor } from '../app/src/model.mjs';
import { DEFAULT_SETTINGS } from '../app/src/settings.mjs';
import { initDb, openDb } from '../scripts/db.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-conversations-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'conversations.db');
  initDb(dbPath, { now: NOW, demo: true });
  return dbPath;
}

test('la liste garde inbox lu et non lu, exclut les archives et la consultation ne change rien', (t) => {
  const db = openDb(tempDb(t));
  db.prepare("UPDATE conversations SET inbox = 1 WHERE thread_id IN ('thread-001', 'thread-003')").run();
  db.prepare("UPDATE conversations SET inbox = 0 WHERE thread_id = 'thread-002'").run();
  db.prepare("UPDATE messages SET unread = 0 WHERE thread_id = 'thread-003'").run();
  const before = db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
  const list = listConversations(db);
  const ids = list.conversations.map(row => row.thread_id);
  assert.ok(ids.includes('thread-001'));
  assert.ok(ids.includes('thread-003'));
  assert.ok(!ids.includes('thread-002'));
  assert.equal(list.conversations.find(row => row.thread_id === 'thread-001').unread, 1);
  assert.equal(list.conversations.find(row => row.thread_id === 'thread-003').unread, 0);

  const detail = getConversation(db, 'thread-001');
  assert.equal(detail.messages.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, before);
  assert.equal(db.prepare("SELECT unread FROM messages WHERE id = 'mail-001'").get().unread, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('le type, la tâche locale et la décision en échec restent distincts', (t) => {
  const db = openDb(tempDb(t));
  db.prepare("UPDATE analyses SET selected = 0 WHERE thread_id = 'thread-001'").run();
  db.prepare("UPDATE analyses SET type = 'reponse', selected = 1, needs_revalidation = 0 WHERE thread_id = 'thread-001' AND message_id = 'mail-006'").run();
  db.prepare("INSERT INTO tasks (thread_id, title, status, created_at, updated_at) VALUES ('thread-001', 'Tâche terminée', 'done', '2026-03-17T12:00:00.000Z', '2026-03-17T12:00:00.000Z')").run();
  const decision = db.prepare("INSERT INTO decisions (action_type, payload, status, created_at, updated_at) VALUES ('archive_thread', '{}', 'failed', '2026-03-17T12:00:00.000Z', '2026-03-17T12:00:00.000Z')").run();
  db.prepare("INSERT INTO decision_operations (decision_id, operation_type, target, payload, status, created_at, updated_at) VALUES (?, 'archive_thread', 'thread-001', '{}', 'failed', '2026-03-17T12:00:00.000Z', '2026-03-17T12:00:00.000Z')").run(Number(decision.lastInsertRowid));

  const row = listConversations(db).conversations.find(item => item.thread_id === 'thread-001');
  assert.equal(row.type, 'reponse');
  assert.equal(row.task.status, 'done');
  assert.equal(row.decision_status, 'failed');
  assert.equal(attentionFor(row, DEFAULT_SETTINGS, NOW).code, 'failed');
  assert.equal(row.inbox === 0, false);
  db.close();
});

test('le détail conserve origine, source et fuseau des échéances', (t) => {
  const db = openDb(tempDb(t));
  db.prepare("UPDATE analyses SET selected = 0 WHERE thread_id = 'thread-001'").run();
  db.prepare(`UPDATE analyses SET selected = 1, deadline_at = '2026-03-20T18:00:00.000Z',
    deadline_origin = 'declared', deadline_source = 'avant vendredi 18 h', deadline_timezone = 'Europe/Paris'
    WHERE thread_id = 'thread-001' AND message_id = 'mail-001'`).run();
  const detail = getConversation(db, 'thread-001');
  const analysis = detail.analyses.find(row => row.selected === 1);
  assert.equal(analysis.deadline_origin, 'declared');
  assert.equal(analysis.deadline_source, 'avant vendredi 18 h');
  assert.equal(analysis.deadline_timezone, 'Europe/Paris');
  assert.equal(analysis.deadline_at, '2026-03-20T18:00:00.000Z');
  db.close();
});

test('les charges XSS restent du texte et le HTML stocké n’est pas exposé à l’API', (t) => {
  const db = openDb(tempDb(t));
  const payload = '<img src="https://tracker.example/pixel" onerror="globalThis.pwned=true">';
  db.prepare('UPDATE messages SET content_text = ?, content_html_sanitized = ? WHERE id = \'mail-001\'').run(payload, payload);
  const detail = getConversation(db, 'thread-001');
  const message = detail.messages.find(row => row.id === 'mail-001');
  assert.equal(message.content_text, payload);
  assert.equal(Object.hasOwn(message, 'content_html_sanitized'), false);
  assert.equal(Object.hasOwn(message, 'attachments'), true);
  db.close();
});

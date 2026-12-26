import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  cancelDecision,
  confirmApplicationRequest,
  createApplicationRequest,
  createDecision,
  createThreadDecision,
  listDecisions,
} from '../app/src/decisions.mjs';
import { initDb, openDb } from '../scripts/db.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');

function demoDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-decisions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'decisions.db');
  initDb(dbPath, { now: NOW, demo: true });
  return openDb(dbPath);
}

test('la revue exacte refuse un nouveau pending puis confirme les restes après annulation', (t) => {
  const db = demoDb(t);
  const first = createThreadDecision(db, 'thread-002', 'restore_inbox', {}, { now: NOW });
  const review = createApplicationRequest(db, { now: NOW + 1000 });
  const second = createThreadDecision(db, 'thread-003', 'restore_inbox', {}, { now: NOW + 2000 });
  assert.throws(() => confirmApplicationRequest(db, review.id, {
    now: NOW + 3000, confirmed: true,
  }), /nouvelle revue/);
  cancelDecision(db, second.id, { now: NOW + 4000 });
  const confirmed = confirmApplicationRequest(db, review.id, { now: NOW + 5000, confirmed: true });
  assert.deepEqual(confirmed.scope.decisionIds, [first.id]);
  assert.equal(confirmed.payload.decisions.length, 1);
  cancelDecision(db, first.id, { now: NOW + 6000 });
  const emptyReview = createApplicationRequest(db, { now: NOW + 7000 });
  assert.equal(emptyReview.payload.decisions.length, 0);
  assert.throws(() => confirmApplicationRequest(db, emptyReview.id, {
    now: NOW + 8000, confirmed: true,
  }), /Aucune décision/);
  db.close();
});

test('deux revues ne peuvent pas confirmer la même décision', (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'restore_inbox', {}, { now: NOW });
  const first = createApplicationRequest(db, { now: NOW + 1000 });
  const second = createApplicationRequest(db, { now: NOW + 2000 });
  confirmApplicationRequest(db, first.id, { now: NOW + 3000, confirmed: true });
  assert.throws(() => confirmApplicationRequest(db, second.id, {
    now: NOW + 4000, confirmed: true,
  }), /déjà confirmée/);
  assert.equal(db.prepare('SELECT request_id FROM decisions WHERE id = ?').get(decision.id).request_id, first.id);
  db.close();
});

test('action faite et ignorer modifient seulement la tâche locale avant exécution', (t) => {
  const db = demoDb(t);
  const timestamp = '2026-03-17T12:00:00.000Z';
  db.prepare("INSERT INTO tasks (thread_id, title, status, created_at, updated_at) VALUES ('thread-002', 'Répondre', 'todo', ?, ?)").run(timestamp, timestamp);
  db.prepare("INSERT INTO tasks (thread_id, title, status, created_at, updated_at) VALUES ('thread-003', 'Classer', 'todo', ?, ?)").run(timestamp, timestamp);
  const done = createThreadDecision(db, 'thread-002', 'action_done', {}, { now: NOW });
  assert.equal(done.status, 'pending');
  assert.equal(db.prepare('SELECT status FROM tasks WHERE thread_id = \'thread-002\'').get().status, 'done');
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, null);
  const ignored = createThreadDecision(db, 'thread-003', 'ignore_archive', {
    reason: 'Newsletter sans intérêt',
  }, { now: NOW + 1000 });
  assert.equal(ignored.payload.reason, 'Newsletter sans intérêt');
  assert.equal(db.prepare('SELECT status FROM tasks WHERE thread_id = \'thread-003\'').get().status, 'cancelled');
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-003\'').get().inbox, null);
  db.close();
});

test('un label absent est annoncé dans la revue et annulé sans gap', (t) => {
  const db = demoDb(t);
  db.prepare(`INSERT INTO label_mappings
    (label_id, label_name, kind, value, status, needs_validation, created_at)
    VALUES (NULL, 'ZeroMail/Missing', 'theme', 'Client', 'pending', 1, ?)`).run('2026-03-17T12:00:00.000Z');
  db.prepare('UPDATE analyses SET proposed_labels_json = ? WHERE thread_id = \'thread-002\' AND selected = 1').run(
    JSON.stringify([{ name: 'ZeroMail/Missing', kind: 'theme', value: 'Client' }]),
  );
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  assert.deepEqual(decision.operations.map(operation => operation.operation_type), ['mark_read', 'archive_thread']);
  assert.equal(decision.payload.missingMappings.length, 1);
  assert.equal(decision.payload.missingMappings[0].labelName, 'ZeroMail/Missing');
  const review = createApplicationRequest(db, { now: NOW + 1000 });
  assert.equal(review.payload.decisions[0].payload.missingMappings.length, 1);
  cancelDecision(db, decision.id, { now: NOW + 2000 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projection_gaps').get().n, 0);
  db.close();
});

test('historique filtrable et payload complet par opération', (t) => {
  const db = demoDb(t);
  const first = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  const second = createThreadDecision(db, 'thread-003', 'restore_inbox', {}, { now: NOW + 1000 });
  assert.equal(listDecisions(db, { status: 'pending' }).length, 2);
  assert.equal(listDecisions(db, { actionType: 'restore_inbox' })[0].id, second.id);
  assert.equal(listDecisions(db, { threadId: 'thread-002' })[0].id, first.id);
  assert.equal(listDecisions(db, {
    dateFrom: '2026-03-17T12:00:00.000Z', dateTo: '2026-03-17T12:00:00.000Z',
  })[0].id, first.id);
  const detailed = listDecisions(db, { threadId: 'thread-002' })[0];
  assert.equal(detailed.operations.length, 3);
  assert.ok(detailed.operations.every(operation => operation.payload.idempotencyKey && operation.attempts === 0));
  assert.equal(detailed.payload.threadId, 'thread-002');
  db.close();
});

test('les brouillons exigent le contenu exact et update ne crée aucun envoi', (t) => {
  const db = demoDb(t);
  assert.throws(() => createDecision(db, {
    actionType: 'create_draft',
    threadId: 'thread-002',
    operations: [{
      operationType: 'create_draft', target: 'thread-002',
      payload: {
        threadId: 'thread-002', messageId: 'mail-002', draftId: null,
        contentText: 'Contenu validé', approvedContent: 'Autre contenu',
      },
    }],
  }), /contenu exact/);
  assert.throws(() => createThreadDecision(db, 'thread-001', 'update_draft', {
    draftId: 1, contentText: 'Nouvelle version', doubleConfirm: true,
  }), /identifiant distant/);
  db.prepare("UPDATE drafts SET remote_id = 'draft-remote-1' WHERE id = 1").run();
  const updated = createThreadDecision(db, 'thread-001', 'update_draft', {
    draftId: 1, contentText: 'Nouvelle version', doubleConfirm: true,
  }, { now: NOW });
  assert.equal(updated.status, 'pending');
  assert.equal(updated.operations[0].operation_type, 'update_draft');
  assert.equal(updated.operations[0].payload.remoteId, 'draft-remote-1');
  assert.equal(updated.payload.riskLevel, 2);
  assert.throws(() => createThreadDecision(db, 'thread-002', 'send_mail', {}), /whitelist/);
  assert.throws(() => createThreadDecision(db, 'thread-002', 'create_event', {}), /whitelist/);
  db.close();
});

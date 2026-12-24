import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  cancelDecision,
  confirmApplicationRequest,
  createApplicationRequest,
  createGapReconciliationDecision,
  createInverseDecision,
  createThreadDecision,
  getApplicationRequest,
  getDecision,
} from '../app/src/decisions.mjs';
import { consumeNextApplicationRequest, executeApplicationRequest } from '../scripts/apply.mjs';
import { initDb, openDb } from '../scripts/db.mjs';
import { createRequest, processRequest } from '../scripts/ingest.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');

function demoDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-apply-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'apply.db');
  initDb(dbPath, { now: NOW, demo: true });
  const db = openDb(dbPath);
  db.prepare('UPDATE conversations SET inbox = 1').run();
  return db;
}

function adapterFake() {
  const calls = [];
  const record = type => async payload => {
    calls.push({ type, payload });
    if (type === 'create_label') return { remoteId: 'Label_new' };
    if (type === 'create_draft' || type === 'update_draft') return { remoteId: 'draft-remote-1' };
    if (type === 'apply_label') return { remoteId: payload.labelId };
    return { remoteId: null };
  };
  return {
    calls,
    mark_read: record('mark_read'),
    archive_thread: record('archive_thread'),
    restore_inbox: record('restore_inbox'),
    apply_label: record('apply_label'),
    remove_label: record('remove_label'),
    create_label: record('create_label'),
    create_draft: record('create_draft'),
    update_draft: record('update_draft'),
    async reconcileOperation(payload) {
      calls.push({ type: 'reconcile', payload });
      return { state: 'missing' };
    },
  };
}

function confirmLot(db, options = {}) {
  const review = createApplicationRequest(db, { now: NOW + 1000, ...options });
  return confirmApplicationRequest(db, review.id, { now: NOW + 2000, confirmed: true });
}

function callTypes(adapter) {
  return adapter.calls.map(call => call.type);
}

test('une décision composite est relue puis exécutée une seule fois avec statuts par opération', async (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  assert.equal(decision.status, 'pending');
  assert.deepEqual(decision.operations.map(operation => operation.operation_type), [
    'mark_read', 'apply_label', 'archive_thread',
  ]);
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 1);
  assert.equal(db.prepare('SELECT unread FROM messages WHERE thread_id = \'thread-002\'').get().unread, 1);

  const request = confirmLot(db);
  assert.equal(request.status, 'confirmed');
  assert.equal(request.payload.decisions.length, 1);
  const adapter = adapterFake();
  const { report } = await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.deepEqual(callTypes(adapter), ['mark_read', 'apply_label', 'archive_thread']);
  const done = getDecision(db, decision.id);
  assert.equal(done.status, 'done');
  assert.ok(done.operations.every(operation => operation.status === 'done' && operation.attempts === 1));
  assert.ok(done.operations.every(operation => operation.result.verified === true));
  assert.equal(db.prepare('SELECT unread FROM messages WHERE thread_id = \'thread-002\'').get().unread, 0);
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 0);
  assert.equal(report.decisions.done, 1);
  assert.equal(report.operations.done, 3);
  assert.equal(getApplicationRequest(db, request.id).status, 'done');
  await assert.rejects(() => executeApplicationRequest(db, request.id, { adapter, now: NOW + 4000 }), /non exécutable/);
  assert.equal(adapter.calls.length, 3);
  db.close();
});

test('un échec archive reste visible et le retry ne rejoue que les opérations non réussies', async (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  const request = confirmLot(db);
  const adapter = adapterFake();
  let archiveCalls = 0;
  adapter.archive_thread = async payload => {
    adapter.calls.push({ type: 'archive_thread', payload });
    archiveCalls += 1;
    if (archiveCalls === 1) throw new Error('Archive indisponible');
    return { remoteId: null };
  };
  const first = await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.equal(first.report.decisions.failed, 1);
  assert.equal(first.report.operations.done, 2);
  assert.equal(first.report.operations.failed, 1);
  const failed = getDecision(db, decision.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.operations.find(operation => operation.operation_type === 'archive_thread').status, 'failed');
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 1);
  assert.equal(db.prepare('SELECT unread FROM messages WHERE thread_id = \'thread-002\'').get().unread, 0);

  const retry = confirmLot(db, { retryDecisionId: decision.id });
  await executeApplicationRequest(db, retry.id, { adapter, now: NOW + 4000 });
  assert.equal(getDecision(db, decision.id).status, 'done');
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 0);
  assert.equal(callTypes(adapter).filter(type => type === 'mark_read').length, 1);
  assert.equal(callTypes(adapter).filter(type => type === 'apply_label').length, 1);
  assert.equal(callTypes(adapter).filter(type => type === 'archive_thread').length, 2);
  assert.equal(callTypes(adapter).filter(type => type === 'reconcile').length, 1);
  db.close();
});

test('le validateur indisponible ou un payload forgé ne provoque aucun appel', async (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  const request = confirmLot(db);
  const adapter = adapterFake();
  const refused = await executeApplicationRequest(db, request.id, { adapter, validator: null, now: NOW + 3000 });
  assert.equal(refused.request.status, 'failed');
  assert.match(refused.report.error, /refus fermé/);
  assert.equal(adapter.calls.length, 0);
  assert.equal(getDecision(db, decision.id).status, 'pending');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projection_gaps').get().n, 0);
  cancelDecision(db, decision.id, { now: NOW + 3500 });

  const other = createThreadDecision(db, 'thread-003', 'restore_inbox', {}, { now: NOW + 4000 });
  const otherRequest = confirmLot(db);
  db.prepare("UPDATE decision_operations SET operation_type = 'send_mail' WHERE decision_id = ?").run(other.id);
  const forged = await executeApplicationRequest(db, otherRequest.id, { adapter, now: NOW + 5000 });
  assert.equal(forged.request.status, 'failed');
  assert.equal(getDecision(db, other.id).status, 'failed');
  assert.equal(adapter.calls.length, 0);
  assert.throws(() => createThreadDecision(db, 'thread-002', 'send_mail', {}), /whitelist/);
  db.close();
});

test('un crash après création distant est réconcilié sans second brouillon', async (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'create_draft', {
    contentText: 'Bonjour Bob, voici ma réponse.',
  }, { now: NOW });
  const request = confirmLot(db);
  const adapter = adapterFake();
  const remoteDrafts = new Map();
  let createCalls = 0;
  adapter.create_draft = async payload => {
    adapter.calls.push({ type: 'create_draft', payload });
    createCalls += 1;
    remoteDrafts.set(payload.idempotencyKey, 'draft-remote-1');
    throw new Error('Crash après succès distant');
  };
  adapter.reconcileOperation = async payload => {
    adapter.calls.push({ type: 'reconcile', payload });
    const remoteId = remoteDrafts.get(payload.payload.idempotencyKey);
    return remoteId ? { state: 'done', remoteId } : { state: 'missing' };
  };
  await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.equal(remoteDrafts.size, 1);
  assert.equal(getDecision(db, decision.id).status, 'failed');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drafts WHERE thread_id = \'thread-002\'').get().n, 0);

  const retry = confirmLot(db, { retryDecisionId: decision.id });
  await executeApplicationRequest(db, retry.id, { adapter, now: NOW + 4000 });
  assert.equal(createCalls, 1);
  assert.equal(remoteDrafts.size, 1);
  assert.equal(getDecision(db, decision.id).status, 'done');
  const draft = db.prepare('SELECT * FROM drafts WHERE thread_id = \'thread-002\'').get();
  assert.equal(draft.remote_id, 'draft-remote-1');
  assert.equal(draft.content_text, 'Bonjour Bob, voici ma réponse.');
  assert.equal(callTypes(adapter).filter(type => type === 'reconcile').length, 1);
  db.close();
});

function missingLabelFixture(db) {
  db.prepare("INSERT INTO labels (id, name, status) VALUES ('Label_Z', 'ZeroMail/Client', 'active')").run();
  db.prepare(`INSERT INTO label_mappings
    (label_id, label_name, kind, value, status, needs_validation, created_at)
    VALUES ('Label_Z', 'ZeroMail/Client', 'theme', 'Client', 'pending', 1, ?)`).run('2026-03-17T12:00:00.000Z');
  const mapping = db.prepare("SELECT id FROM label_mappings WHERE label_name = 'ZeroMail/Client'").get();
  db.prepare('UPDATE analyses SET proposed_labels_json = ? WHERE thread_id = \'thread-002\' AND selected = 1').run(
    JSON.stringify([{ name: 'ZeroMail/Client', kind: 'theme', value: 'Client' }]),
  );
  return mapping.id;
}

test('un gap reste distinct, non dupliqué au retry puis résolu par une décision explicite', async (t) => {
  const db = demoDb(t);
  const mappingId = missingLabelFixture(db);
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  const request = confirmLot(db);
  db.prepare("DELETE FROM labels WHERE id = 'Label_Z'").run();
  const adapter = adapterFake();
  let archiveCalls = 0;
  adapter.archive_thread = async payload => {
    adapter.calls.push({ type: 'archive_thread', payload });
    archiveCalls += 1;
    if (archiveCalls === 1) throw new Error('Archive en échec');
    return { remoteId: null };
  };
  const first = await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.equal(getDecision(db, decision.id).status, 'failed');
  assert.equal(first.report.operations.projectionGaps, 1);
  assert.equal(first.report.gaps.open, 1);
  const gap = db.prepare('SELECT * FROM projection_gaps WHERE decision_id = ?').get(decision.id);
  assert.equal(gap.status, 'open');
  assert.equal(db.prepare('SELECT status FROM decision_operations WHERE decision_id = ? AND operation_type = \'apply_label\'').get(decision.id).status, 'cancelled');

  const retry = confirmLot(db, { retryDecisionId: decision.id });
  await executeApplicationRequest(db, retry.id, { adapter, now: NOW + 4000 });
  assert.equal(getDecision(db, decision.id).status, 'done');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projection_gaps WHERE decision_id = ?').get(decision.id).n, 1);
  assert.equal(db.prepare('SELECT status FROM projection_gaps WHERE id = ?').get(gap.id).status, 'open');

  const reconciliation = createGapReconciliationDecision(db, gap.id, {
    labelName: 'ZeroMail/Client', approvedName: 'ZeroMail/Client', doubleConfirm: true,
  }, { now: NOW + 5000 });
  assert.equal(reconciliation.payload.gapId, gap.id);
  const reconciliationRequest = confirmLot(db);
  const applied = await executeApplicationRequest(db, reconciliationRequest.id, { adapter, now: NOW + 6000 });
  assert.equal(getDecision(db, reconciliation.id).status, 'done');
  assert.equal(getDecision(db, decision.id).gaps[0].reconciliationDecisionId, reconciliation.id);
  assert.equal(db.prepare('SELECT status FROM projection_gaps WHERE id = ?').get(gap.id).status, 'resolved');
  assert.equal(applied.report.gaps.resolved, 1);
  const mapping = db.prepare('SELECT * FROM label_mappings WHERE id = ?').get(mappingId);
  assert.equal(mapping.label_id, 'Label_new');
  assert.equal(mapping.status, 'active');
  const applyCall = adapter.calls.find(call => call.type === 'apply_label' && call.payload.mappingId === mappingId);
  assert.equal(applyCall.payload.labelId, 'Label_new');
  db.close();
});

test('une action inverse est séparée et le trigger legacy ne double pas le lot', async (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  db.prepare("UPDATE meta SET value = '1' WHERE key = 'sync_requested'").run();
  const review = createApplicationRequest(db, { now: NOW + 1000 });
  assert.equal(review.scope.legacySyncRequested, true);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'sync_requested'").get().value, '0');
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'sync_requested_review_request'").get().value, String(review.id));
  const request = confirmApplicationRequest(db, review.id, { now: NOW + 2000, confirmed: true });
  const adapter = adapterFake();
  await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.equal(callTypes(adapter).filter(type => type === 'archive_thread').length, 1);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'sync_requested'").get().value, '0');

  const original = getDecision(db, decision.id);
  const inverse = createInverseDecision(db, decision.id, 'restore_inbox', {}, { now: NOW + 4000 });
  assert.equal(inverse.status, 'pending');
  assert.equal(inverse.payload.inverseOf, decision.id);
  assert.equal(getDecision(db, decision.id).result.completedAt, original.result.completedAt);
  const inverseRequest = confirmLot(db);
  await executeApplicationRequest(db, inverseRequest.id, { adapter, now: NOW + 5000 });
  assert.equal(getDecision(db, inverse.id).status, 'done');
  assert.equal(getDecision(db, decision.id).status, 'done');
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 1);
  assert.equal(callTypes(adapter).filter(type => type === 'restore_inbox').length, 1);
  db.close();
});

test('un timeout impose la réconciliation et ne répète jamais à l’aveugle', async (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  const request = confirmLot(db);
  const adapter = adapterFake();
  let archiveCalls = 0;
  let remoteState = 'unknown';
  adapter.archive_thread = async payload => {
    adapter.calls.push({ type: 'archive_thread', payload });
    archiveCalls += 1;
    throw new Error('Timeout distant');
  };
  adapter.reconcileOperation = async payload => {
    adapter.calls.push({ type: 'reconcile', payload });
    return remoteState === 'done'
      ? { state: 'done', remoteId: null }
      : { state: 'unknown' };
  };
  await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.equal(archiveCalls, 1);
  const firstRetry = confirmLot(db, { retryDecisionId: decision.id });
  const uncertain = await executeApplicationRequest(db, firstRetry.id, { adapter, now: NOW + 4000 });
  assert.equal(uncertain.request.status, 'failed');
  assert.equal(archiveCalls, 1);
  assert.equal(getDecision(db, decision.id).status, 'failed');

  remoteState = 'done';
  const secondRetry = confirmLot(db, { retryDecisionId: decision.id });
  await executeApplicationRequest(db, secondRetry.id, { adapter, now: NOW + 5000 });
  assert.equal(archiveCalls, 1);
  assert.equal(getDecision(db, decision.id).status, 'done');
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 0);
  db.close();
});

test('la loop bornée consomme un seul request confirmé et seulement en session active', async (t) => {
  const db = demoDb(t);
  createThreadDecision(db, 'thread-002', 'restore_inbox', {}, { now: NOW });
  const first = confirmLot(db);
  createThreadDecision(db, 'thread-003', 'restore_inbox', {}, { now: NOW + 3000 });
  const second = confirmLot(db);
  const adapter = adapterFake();
  const inactive = await consumeNextApplicationRequest(db, {
    adapter, sessionActive: false, explicitTrigger: true, now: NOW + 4000,
  });
  assert.equal(inactive.executed, false);
  assert.equal(adapter.calls.length, 0);
  assert.equal(getApplicationRequest(db, first.id).status, 'confirmed');
  assert.equal(getApplicationRequest(db, second.id).status, 'confirmed');

  const active = await consumeNextApplicationRequest(db, {
    adapter, sessionActive: true, explicitTrigger: true, now: NOW + 5000,
  });
  assert.equal(active.executed, true);
  assert.equal(adapter.calls.length, 1);
  const statuses = [getApplicationRequest(db, first.id).status, getApplicationRequest(db, second.id).status];
  assert.deepEqual(statuses.sort(), ['confirmed', 'done']);
  db.close();
});

test('update_draft réutilise le même identifiant distant sans envoi', async (t) => {
  const db = demoDb(t);
  db.prepare("UPDATE drafts SET remote_id = 'draft-remote-1' WHERE id = 1").run();
  const decision = createThreadDecision(db, 'thread-001', 'update_draft', {
    draftId: 1, contentText: 'Version relue et corrigée', doubleConfirm: true,
  }, { now: NOW });
  const request = confirmLot(db);
  const adapter = adapterFake();
  await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.equal(getDecision(db, decision.id).status, 'done');
  assert.deepEqual(callTypes(adapter), ['update_draft']);
  const draft = db.prepare('SELECT * FROM drafts WHERE id = 1').get();
  assert.equal(draft.remote_id, 'draft-remote-1');
  assert.equal(draft.content_text, 'Version relue et corrigée');
  assert.equal(draft.status, 'done');
  db.close();
});

test('une actualisation entrante ne consomme jamais les décisions pending', async (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'mark_read_archive', {}, { now: NOW });
  const ingestion = createRequest(db, 'ingestion', { full: true }, { now: NOW + 1000, confirm: true });
  await processRequest(db, ingestion.id, {
    payload: { analysisVersion: 'rules-1', inboxThreadIds: [], conversations: [] },
    now: NOW + 2000,
  });
  assert.equal(getDecision(db, decision.id).status, 'pending');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM requests WHERE type = 'application'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decision_operations WHERE status = \'done\'').get().n, 0);
  db.close();
});

test('réponse externe applique seulement le label dédié et laisse la conversation dans inbox', async (t) => {
  const db = demoDb(t);
  db.prepare("INSERT INTO labels (id, name, status) VALUES ('Label_R', 'ZeroMail/Réponse dans Gmail', 'active')").run();
  db.prepare(`INSERT INTO label_mappings
    (label_id, label_name, kind, value, status, needs_validation, created_at)
    VALUES ('Label_R', 'ZeroMail/Réponse dans Gmail', 'reply', 'reply', 'active', 0, ?)`).run('2026-03-17T12:00:00.000Z');
  const decision = createThreadDecision(db, 'thread-002', 'reply_external', {}, { now: NOW });
  assert.deepEqual(decision.operations.map(operation => operation.operation_type), ['apply_label']);
  const request = confirmLot(db);
  const adapter = adapterFake();
  await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.deepEqual(callTypes(adapter), ['apply_label']);
  assert.equal(getDecision(db, decision.id).status, 'done');
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 1);
  db.close();
});

test('une décision pending est annulable sans appel et plus pendant in_progress', (t) => {
  const db = demoDb(t);
  const decision = createThreadDecision(db, 'thread-002', 'restore_inbox', {}, { now: NOW });
  const adapter = adapterFake();
  const cancelled = cancelDecision(db, decision.id, { now: NOW + 1000 });
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.operations.every(operation => operation.status === 'cancelled'));
  assert.equal(adapter.calls.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM projection_gaps').get().n, 0);
  db.prepare("UPDATE decisions SET status = 'in_progress' WHERE id = ?").run(decision.id);
  assert.throws(() => cancelDecision(db, decision.id), /non annulable/);
  db.close();
});

test('envoyé et archiver exige un envoi constaté puis archive seulement après revue factice', async (t) => {
  const db = demoDb(t);
  assert.throws(() => createThreadDecision(db, 'thread-002', 'sent_archive', {}, { now: NOW }), /Envoi manuel non constaté/);
  const latest = db.prepare(`SELECT id FROM messages WHERE thread_id = 'thread-002'
    ORDER BY date DESC, id DESC LIMIT 1`).get();
  db.prepare('UPDATE messages SET from_me = 1 WHERE id = ?').run(latest.id);
  const decision = createThreadDecision(db, 'thread-002', 'sent_archive', {}, { now: NOW + 500 });
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 1);
  const request = confirmLot(db);
  const adapter = adapterFake();
  await executeApplicationRequest(db, request.id, { adapter, now: NOW + 3000 });
  assert.equal(getDecision(db, decision.id).status, 'done');
  assert.equal(callTypes(adapter).includes('archive_thread'), true);
  assert.equal(callTypes(adapter).some(type => /send|delete|spam/.test(type)), false);
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-002\'').get().inbox, 0);
  db.close();
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listConversations } from '../app/src/conversations.mjs';
import { createThreadDecision } from '../app/src/decisions.mjs';
import { resolveSyncGap } from '../app/src/sync-gaps.mjs';
import { initDb, openDb } from '../scripts/db.mjs';
import { createRequest, ingestMailData, processCalendarRequest, processRequest } from '../scripts/ingest.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');
const ISO = value => new Date(value).toISOString();

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-lot7-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'lot7.db');
  initDb(path, { now: NOW });
  return path;
}

function payload(overrides = {}) {
  return {
    generatedAt: ISO(NOW),
    timeZone: 'Europe/Paris',
    source: 'fixture',
    analysisVersion: 'local-rules-1',
    inboxThreadIds: ['thread-1'],
    conversations: [{
      threadId: 'thread-1',
      sourceVersion: 'source-1',
      inbox: true,
      inboxSince: '2026-03-01T08:00:00.000Z',
      remoteLabels: [],
      messages: [{
        id: 'message-1',
        sender: 'Alice <alice@example.com>',
        subject: 'Réunion et réponse',
        date: '2026-03-17T08:30:00.000Z',
        unread: true,
        fromMe: false,
        snippet: 'Pouvez-vous faire une réunion en visio avant vendredi 18 h ?',
        contentText: 'Pouvez-vous faire une réunion en visio avant vendredi 18 h ?',
        attachments: [],
      }],
      analysis: null,
      ...overrides,
    }],
  };
}

test('l’analyse locale explicite est versionnée, mise en cache et sans appel distant', async (t) => {
  const db = openDb(tempDb(t));
  const request = createRequest(db, 'reanalysis', { threadId: 'thread-1', localAnalysis: true }, { now: NOW, confirm: true });
  const first = await processRequest(db, request.id, { payload: payload(), now: NOW });
  assert.equal(first.errors.length, 0);
  const analysis = db.prepare('SELECT * FROM analyses').get();
  assert.equal(analysis.type, 'reponse');
  assert.equal(analysis.analysis_version, 'local-rules-1');
  assert.equal(analysis.source_version, 'source-1');
  assert.equal(analysis.deadline_relative, 1);
  assert.equal(analysis.deadline_origin, 'estimated');
  assert.ok(db.prepare('SELECT calendar_suggestion_json FROM conversations').get().calendar_suggestion_json);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, 0);

  const secondRequest = createRequest(db, 'reanalysis', { threadId: 'thread-1', localAnalysis: true }, { now: NOW + 1000, confirm: true });
  const second = await processRequest(db, secondRequest.id, { payload: payload(), now: NOW + 1000 });
  assert.equal(second.unchanged, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 1);
  db.close();
});

test('un nouveau message invalide tâche et suggestion sans modifier la demande confirmée', async (t) => {
  const db = openDb(tempDb(t));
  const request = createRequest(db, 'reanalysis', { threadId: 'thread-1', localAnalysis: true }, { now: NOW, confirm: true });
  await processRequest(db, request.id, { payload: payload(), now: NOW });
  const sealed = db.prepare('SELECT payload_json FROM requests WHERE id = ?').get(request.id).payload_json;
  db.prepare(`INSERT INTO tasks (thread_id, title, status, created_at, updated_at)
    VALUES ('thread-1', 'Préparer la réunion', 'todo', ?, ?)`).run(ISO(NOW), ISO(NOW));

  const changed = payload({ sourceVersion: 'source-2' });
  changed.conversations[0].messages.push({
    id: 'message-2', sender: 'Bob <bob@example.com>', subject: 'RE: Réunion',
    date: ISO(NOW + 2000), unread: true, fromMe: false, contentText: 'Nouveau message', attachments: [],
  });
  const report = ingestMailData(db, changed, { now: NOW + 2000 });
  assert.equal(report.errors.length, 0);
  assert.equal(db.prepare('SELECT needs_revalidation FROM tasks').get().needs_revalidation, 1);
  const suggestion = JSON.parse(db.prepare('SELECT calendar_suggestion_json FROM conversations').get().calendar_suggestion_json);
  assert.equal(suggestion.needsRevalidation, 1);
  assert.equal(suggestion.status, 'revalidate');
  assert.equal(db.prepare('SELECT payload_json FROM requests WHERE id = ?').get(request.id).payload_json, sealed);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('un envoi constaté propose seulement une action et garde inbox avant le clic', (t) => {
  const db = openDb(tempDb(t));
  ingestMailData(db, payload(), { now: NOW, localAnalysis: true });
  assert.throws(() => createThreadDecision(db, 'thread-1', 'sent_archive', {}, { now: NOW }), /Envoi manuel non constaté/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);

  const sent = payload({ sourceVersion: 'source-2' });
  sent.conversations[0].messages.push({
    id: 'message-2', sender: 'Moi <moi@example.com>', subject: 'RE: Réunion',
    date: ISO(NOW + 1000), unread: false, fromMe: true, contentText: 'Réponse envoyée manuellement', attachments: [],
  });
  ingestMailData(db, sent, { now: NOW + 1000 });
  const row = listConversations(db).conversations[0];
  assert.equal(row.sent_archive_suggested, true);
  assert.equal(row.inbox, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  const decision = createThreadDecision(db, 'thread-1', 'sent_archive', {}, { now: NOW + 2000 });
  assert.equal(decision.status, 'pending');
  assert.ok(decision.operations.some(operation => operation.operation_type === 'archive_thread'));
  assert.equal(db.prepare('SELECT inbox FROM conversations').get().inbox, 1);
  db.close();
});

function labelledPayload(remoteLabels) {
  const value = payload({ sourceVersion: 'source-labels' });
  value.conversations[0].remoteLabels = remoteLabels;
  value.conversations[0].analysis = {
    oneLiner: 'Client à traiter', type: 'action', confidence: 0.9,
    justification: 'Fixture', theme: 'Client', importance: 'moyenne',
    proposedLabels: [{ name: 'ZeroMail/Client', kind: 'theme', value: 'Client', labelId: 'Label_1' }],
  };
  return value;
}

test('un label distant retiré ouvre un écart sans correction et le choix local crée seulement une décision', (t) => {
  const db = openDb(tempDb(t));
  ingestMailData(db, labelledPayload([{ id: 'Label_1', name: 'ZeroMail/Client' }]), { now: NOW });
  const changed = labelledPayload([]);
  changed.conversations[0].sourceVersion = 'source-labels-2';
  const report = ingestMailData(db, changed, { now: NOW + 1000 });
  assert.equal(report.syncGaps, 1);
  const gap = db.prepare('SELECT * FROM sync_gaps').get();
  assert.equal(gap.status, 'open');
  assert.equal(gap.kind, 'missing_remote');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  const result = resolveSyncGap(db, gap.id, 'apply_local', {
    now: NOW + 2000, confirm: true, doubleConfirm: true,
  });
  assert.equal(result.decision.status, 'pending');
  assert.equal(result.decision.payload.syncGapId, gap.id);
  assert.equal(result.remoteExecuted, false);
  assert.equal(db.prepare('SELECT status FROM sync_gaps WHERE id = ?').get(gap.id).status, 'open');
  db.close();
});

test('adopter le distant est un choix local tracé sans décision ni appel', (t) => {
  const db = openDb(tempDb(t));
  ingestMailData(db, labelledPayload([{ id: 'Label_1', name: 'ZeroMail/Client' }]), { now: NOW });
  const changed = labelledPayload([]);
  changed.conversations[0].sourceVersion = 'source-labels-2';
  ingestMailData(db, changed, { now: NOW + 1000 });
  const gap = db.prepare('SELECT * FROM sync_gaps').get();
  const result = resolveSyncGap(db, gap.id, 'adopt_remote', { now: NOW + 2000, confirm: true });
  assert.equal(result.remoteExecuted, false);
  assert.equal(result.decision, null);
  assert.equal(db.prepare('SELECT status FROM sync_gaps WHERE id = ?').get(gap.id).status, 'resolved');
  assert.equal(db.prepare('SELECT status FROM label_mappings WHERE id = ?').get(gap.mapping_id).status, 'obsolete');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('une erreur de synchronisation conserve les données et ne fait pas avancer la dernière réussite', (t) => {
  const db = openDb(tempDb(t));
  ingestMailData(db, payload(), { now: NOW, localAnalysis: true });
  const before = listConversations(db);
  const invalid = payload({ sourceVersion: 'source-invalid' });
  invalid.conversations[0].messages[0].sender = null;
  const report = ingestMailData(db, invalid, { now: NOW + 1000, localAnalysis: true });
  assert.equal(report.errors.length, 1);
  const after = listConversations(db);
  assert.equal(after.conversations.length, before.conversations.length);
  assert.equal(after.counts.lastSuccessfulSync, ISO(NOW));
  assert.equal(after.counts.lastSyncError.conversations, 1);
  assert.equal(after.counts.openGaps, 0);
  assert.equal(after.counts.openSyncGaps, 0);
  db.close();
});

test('les métadonnées d’authentification refusent les champs inconnus sans fuiter leur valeur', (t) => {
  const db = openDb(tempDb(t));
  const invalid = payload();
  invalid.conversations[0].messages[0].authentication = {
    dmarc: 'fail', token: 'valeur-secrete-de-test',
  };
  const report = ingestMailData(db, invalid, { now: NOW, localAnalysis: true });
  assert.equal(report.errors.length, 1);
  assert.doesNotMatch(JSON.stringify(report), /valeur-secrete-de-test/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('une réanalyse ciblée ne fait pas avancer la dernière synchronisation globale', async (t) => {
  const db = openDb(tempDb(t));
  ingestMailData(db, payload(), { now: NOW, localAnalysis: true });
  const request = createRequest(db, 'reanalysis', {
    threadId: 'thread-1', localAnalysis: true,
  }, { now: NOW + 1000, confirm: true });
  const changed = payload({ sourceVersion: 'source-2' });
  const report = await processRequest(db, request.id, { payload: changed, now: NOW + 5000 });
  assert.equal(report.errors.length, 0);
  const counts = listConversations(db).counts;
  assert.equal(counts.lastSuccessfulSync, ISO(NOW));
  assert.equal(counts.lastSyncError, null);
  db.close();
});

test('les confiance non finie et durée Calendar inférieure à 30 minutes sont refusées', (t) => {
  const db = openDb(tempDb(t));
  const invalid = labelledPayload([]);
  invalid.conversations[0].analysis.confidence = Number.NaN;
  const report = ingestMailData(db, invalid, { now: NOW });
  assert.equal(report.errors.length, 1);
  const request = createRequest(db, 'calendar', {
    threadId: 'thread-1',
    windowStart: '2026-03-18T08:00:00.000Z',
    windowEnd: '2026-03-19T18:00:00.000Z',
    durationMinutes: 15,
    location: 'Visio',
    timeZone: 'Europe/Paris',
  }, { now: NOW, confirm: true });
  assert.throws(() => processCalendarRequest(db, request.id, { now: NOW, request }), /Durée de créneau invalide/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, 0);
  db.close();
});

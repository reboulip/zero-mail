import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { correctAnalysis } from '../app/src/rex.mjs';
import { writeSettings } from '../app/src/settings.mjs';
import { initDb, openDb } from '../scripts/db.mjs';
import {
  createRequest,
  getRequest,
  ingestCalendarEvents,
  listRequests,
  processRequest,
  processRequestWithStaging,
} from '../scripts/ingest.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');
const ISO = value => new Date(value).toISOString();

function tempDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-ingest-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'ingest.db');
  initDb(dbPath, { now: NOW });
  return dbPath;
}

function mailPayload(overrides = {}) {
  return {
    generatedAt: ISO(NOW),
    timeZone: 'Europe/Paris',
    source: 'demo',
    analysisVersion: 'rules-1',
    inboxThreadIds: ['thread-1'],
    conversations: [{
      threadId: 'thread-1',
      sourceVersion: 'source-1',
      inbox: true,
      inboxSince: '2026-03-01T09:00:00+01:00',
      messages: [{
        id: 'message-1',
        sender: 'Alice <alice@example.com>',
        subject: 'Relance devis',
        date: '2026-03-17T09:30:00+01:00',
        unread: true,
        snippet: 'Merci de répondre avant vendredi.',
        contentText: 'Bonjour, merci de répondre avant vendredi.',
        contentHtml: '<p>Bonjour <strong>Alice</strong><script>alert(1)</script><img src="https://tracker.example/pixel"></p>',
        attachments: [{ name: 'devis.txt', mime: 'text/plain', size: 120, risk: 'faible' }],
        sourceFingerprint: 'fingerprint-1',
      }],
      analysis: {
        oneLiner: 'Alice attend une réponse avant vendredi.',
        type: 'reponse',
        confidence: 0.9,
        justification: 'Question directe avec échéance.',
        theme: 'Client',
        importance: 'haute',
        deadlineAt: '2026-03-20T18:00:00+01:00',
        deadlineSource: 'avant vendredi 18 h',
        deadlineOrigin: 'declared',
        deadlineTimezone: 'Europe/Paris',
        proposedLabels: [{ name: 'ZeroMail/Client', kind: 'theme', value: 'Client', labelId: 'Label_1' }],
        suggestedDraft: 'Bonjour Alice, je vous réponds demain.',
        phishing: { status: 'indeterminate', motifs: ['Authentification indisponible'] },
      },
    }],
    ...overrides,
  };
}

async function confirmedRequest(db, type, scope, now = NOW) {
  return createRequest(db, type, scope, { now, confirm: true });
}

test('ingestion explicite upsert SQLite, UTC, assainissement et métadonnées seules', async (t) => {
  const db = openDb(tempDb(t));
  const request = await confirmedRequest(db, 'ingestion', { full: true });
  const report = await processRequest(db, request.id, { payload: mailPayload(), now: NOW });
  assert.equal(report.received, 1);
  assert.equal(report.errors.length, 0);
  const conversation = db.prepare('SELECT * FROM conversations WHERE thread_id = \'thread-1\'').get();
  assert.equal(conversation.inbox, 1);
  assert.equal(conversation.inbox_since, '2026-03-01T08:00:00.000Z');
  assert.equal(conversation.source_version, 'source-1');
  const message = db.prepare('SELECT * FROM messages WHERE id = \'message-1\'').get();
  assert.equal(message.date, '2026-03-17T08:30:00.000Z');
  assert.doesNotMatch(message.content_html_sanitized, /script|img|tracker/i);
  assert.match(message.content_html_sanitized, /<strong>Alice<\/strong>/);
  assert.deepEqual(JSON.parse(message.attachments_json), [{ name: 'devis.txt', mime: 'text/plain', size: 120, risk: 'faible' }]);
  const analysis = db.prepare('SELECT * FROM analyses WHERE thread_id = \'thread-1\'').get();
  assert.equal(analysis.type, 'reponse');
  assert.equal(analysis.deadline_at, '2026-03-20T17:00:00.000Z');
  assert.equal(analysis.selected, 1);
  assert.equal(JSON.parse(analysis.phishing_json).status, 'indeterminate');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  assert.equal(db.prepare('SELECT status FROM requests WHERE id = ?').get(request.id).status, 'done');
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'last_successful_sync'").get().value, ISO(NOW));
  db.close();
});

test('le cache à double version évite les réanalyses et conserve les candidats', async (t) => {
  const db = openDb(tempDb(t));
  let request = await confirmedRequest(db, 'ingestion', { full: true });
  await processRequest(db, request.id, { payload: mailPayload(), now: NOW });
  request = await confirmedRequest(db, 'ingestion', { full: true }, NOW + 1000);
  const cached = await processRequest(db, request.id, { payload: mailPayload(), now: NOW + 1000 });
  assert.equal(cached.unchanged, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 1);

  const changed = mailPayload({ analysisVersion: 'rules-2' });
  changed.conversations[0].analysis.oneLiner = 'Nouvelle analyse.';
  request = await confirmedRequest(db, 'reanalysis', { threadId: 'thread-1' }, NOW + 2000);
  await processRequest(db, request.id, { payload: changed, now: NOW + 2000 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses WHERE selected = 1').get().n, 1);
  assert.equal(db.prepare('SELECT one_liner FROM analyses WHERE selected = 1').get().one_liner, 'Nouvelle analyse.');
  db.close();
});

test('un nouveau message invalide sans écraser la correction manuelle', async (t) => {
  const db = openDb(tempDb(t));
  let request = await confirmedRequest(db, 'reanalysis', { threadId: 'thread-1', generateDraft: true });
  await processRequest(db, request.id, { payload: mailPayload(), now: NOW });
  db.prepare("UPDATE drafts SET remote_id = 'draft-remote-1', status = 'done'").run();
  correctAnalysis(db, 'thread-1', {
    type: 'action', theme: 'Client', importance: 'haute',
    deadlineAt: '2026-03-21T18:00:00+01:00', deadlineOrigin: 'confirmed', deadlineTimezone: 'Europe/Paris',
    comment: 'Correction humaine',
  }, { now: NOW + 1000 });

  const changed = mailPayload({ analysisVersion: 'rules-2' });
  changed.conversations[0].sourceVersion = 'source-2';
  changed.conversations[0].analysis.type = 'reponse';
  changed.conversations[0].messages.push({
    id: 'message-2', sender: 'Bob <bob@example.com>', subject: 'RE: Relance devis',
    date: ISO(NOW + 2000), unread: true, snippet: 'Nouveau message', contentText: 'Nouveau message',
    attachments: [], sourceFingerprint: 'fingerprint-2',
  });
  request = await confirmedRequest(db, 'reanalysis', { threadId: 'thread-1' }, NOW + 2000);
  await processRequest(db, request.id, { payload: changed, now: NOW + 2000 });
  const manual = db.prepare('SELECT * FROM analyses WHERE manual = 1').get();
  assert.equal(manual.type, 'action');
  assert.equal(manual.importance, 'haute');
  assert.equal(manual.deadline_at, '2026-03-21T17:00:00.000Z');
  assert.equal(manual.deadline_origin, 'confirmed');
  assert.equal(manual.selected, 1);
  assert.equal(manual.needs_revalidation, 1);
  assert.equal(db.prepare('SELECT selected FROM analyses WHERE manual = 0 AND analysis_version = \'rules-2\'').get().selected, 0);
  assert.equal(db.prepare('SELECT needs_revalidation FROM conversations WHERE thread_id = \'thread-1\'').get().needs_revalidation, 1);
  assert.equal(db.prepare('SELECT needs_revalidation FROM drafts').get().needs_revalidation, 1);
  assert.equal(db.prepare('SELECT remote_id FROM drafts').get().remote_id, 'draft-remote-1');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('la réconciliation archive sans réanalyser et avance seulement après succès complet', async (t) => {
  const db = openDb(tempDb(t));
  let request = await confirmedRequest(db, 'ingestion', { full: true });
  await processRequest(db, request.id, { payload: mailPayload(), now: NOW });
  const empty = mailPayload({ inboxThreadIds: [], conversations: [] });
  request = await confirmedRequest(db, 'ingestion', { full: true }, NOW + 1000);
  const report = await processRequest(db, request.id, { payload: empty, now: NOW + 1000 });
  assert.equal(report.archived, 1);
  assert.equal(db.prepare('SELECT inbox FROM conversations WHERE thread_id = \'thread-1\'').get().inbox, 0);
  assert.equal(db.prepare('SELECT needs_revalidation FROM analyses').get().needs_revalidation, 0);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'last_successful_sync'").get().value, ISO(NOW + 1000));
  db.close();
});

test('le lu seul et le retour inbox mettent à jour les métadonnées sans réanalyse', async (t) => {
  const db = openDb(tempDb(t));
  let request = await confirmedRequest(db, 'ingestion', { full: true });
  await processRequest(db, request.id, { payload: mailPayload(), now: NOW });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drafts').get().n, 0);

  const readOnly = mailPayload();
  readOnly.conversations[0].messages[0].unread = false;
  readOnly.conversations[0].analysis = null;
  request = await confirmedRequest(db, 'ingestion', { full: true }, NOW + 1000);
  const readReport = await processRequest(db, request.id, { payload: readOnly, now: NOW + 1000 });
  assert.equal(readReport.unchanged, 1);
  assert.equal(db.prepare('SELECT unread FROM messages').get().unread, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 1);

  const empty = mailPayload({ inboxThreadIds: [], conversations: [] });
  request = await confirmedRequest(db, 'ingestion', { full: true }, NOW + 2000);
  await processRequest(db, request.id, { payload: empty, now: NOW + 2000 });
  const returned = mailPayload();
  returned.conversations[0].inboxSince = null;
  returned.conversations[0].analysis = null;
  request = await confirmedRequest(db, 'ingestion', { full: true }, NOW + 3000);
  await processRequest(db, request.id, { payload: returned, now: NOW + 3000 });
  const conversation = db.prepare('SELECT * FROM conversations').get();
  assert.equal(conversation.inbox, 1);
  assert.equal(conversation.inbox_since, ISO(NOW + 3000));
  assert.equal(conversation.inbox_since_estimated, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM analyses').get().n, 1);
  db.close();
});

test('un brouillon local exige une instruction explicite distincte', async (t) => {
  const db = openDb(tempDb(t));
  let request = await confirmedRequest(db, 'ingestion', { full: true });
  await processRequest(db, request.id, { payload: mailPayload(), now: NOW });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drafts').get().n, 0);

  const withDraft = mailPayload({ analysisVersion: 'rules-2' });
  request = await confirmedRequest(db, 'reanalysis', { threadId: 'thread-1' }, NOW + 1000);
  await processRequest(db, request.id, { payload: withDraft, now: NOW + 1000 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drafts').get().n, 0);

  const allowed = mailPayload({ analysisVersion: 'rules-3' });
  request = await confirmedRequest(db, 'reanalysis', { threadId: 'thread-1', generateDraft: true }, NOW + 2000);
  await processRequest(db, request.id, { payload: allowed, now: NOW + 2000 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drafts').get().n, 1);
  db.close();
});

test('une demande confirmée conserve sa charge et sa version lors des reprises', async (t) => {
  const db = openDb(tempDb(t));
  const request = await confirmedRequest(db, 'ingestion', { full: true });
  await processRequest(db, request.id, { payload: mailPayload(), now: NOW });
  const before = db.prepare('SELECT scope_json, payload_json FROM requests WHERE id = ?').get(request.id);
  assert.equal(JSON.parse(before.payload_json).analysisVersion, 'rules-1');

  const changed = mailPayload({ analysisVersion: 'rules-2' });
  changed.conversations[0].sourceVersion = 'source-2';
  await assert.rejects(() => processRequest(db, request.id, { payload: changed, now: NOW + 1000 }), /nouvelle demande/i);
  const replayed = await processRequest(db, request.id, { payload: {}, now: NOW + 2000 });
  assert.equal(replayed.unchanged, 1);
  const after = db.prepare('SELECT scope_json, payload_json FROM requests WHERE id = ?').get(request.id);
  assert.deepEqual(after, before);
  db.close();
});

test('une erreur partielle reste visible sans bloquer les autres conversations', async (t) => {
  const db = openDb(tempDb(t));
  const payload = mailPayload();
  payload.inboxThreadIds = ['thread-1', 'thread-2'];
  payload.conversations.push({
    ...payload.conversations[0],
    threadId: 'thread-2',
    messages: [{ ...payload.conversations[0].messages[0], id: 'message-2', date: 'date-invalide' }],
  });
  const request = await confirmedRequest(db, 'ingestion', { full: true });
  const report = await processRequest(db, request.id, { payload, now: NOW });
  assert.equal(report.errors.length, 1);
  assert.equal(report.errors[0].threadId, 'thread-2');
  assert.ok(db.prepare('SELECT * FROM conversations WHERE thread_id = \'thread-1\'').get());
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'last_successful_sync'").get(), undefined);
  assert.equal(getRequest(db, request.id).status, 'failed');
  assert.match(getRequest(db, request.id).result.errors[0].message, /date|ISO/i);
  db.close();
});

test('les pièces jointes exigent option, format, taille et PDF sûr sans persister le contenu', async (t) => {
  const db = openDb(tempDb(t));
  writeSettings(db, { attachment_preview: true }, { now: NOW });
  const request = await confirmedRequest(db, 'attachment', { threadId: 'thread-1', attachmentId: 'a-1' });
  const allowed = await processRequest(db, request.id, {
    payload: { attachment: { id: 'a-1', name: 'note.txt', mime: 'text/plain', size: 4, contentBase64: 'bm90ZQ==' } },
    now: NOW,
  });
  assert.equal(allowed.content.toString(), 'note');
  assert.equal(getRequest(db, request.id).result.content, undefined);
  assert.equal(getRequest(db, request.id).result.contentBase64, undefined);

  for (const attachment of [
    { id: 'exe', name: 'bad.exe', mime: 'application/x-msdownload', size: 10, contentBase64: 'AA==' },
    { id: 'big', name: 'big.txt', mime: 'text/plain', size: 5 * 1024 * 1024 + 1, contentBase64: 'AA==' },
    { id: 'pdf', name: 'bad.pdf', mime: 'application/pdf', size: 10, contentBase64: 'AA==', pdfSafe: false },
    { id: 'html', name: 'bad.html', mime: 'text/html', size: 4, contentBase64: 'bm90ZQ==' },
    { id: 'svg', name: 'bad.svg', mime: 'image/svg+xml', size: 4, contentBase64: 'bm90ZQ==' },
    { id: 'xml', name: 'bad.xml', mime: 'application/xml', size: 4, contentBase64: 'bm90ZQ==' },
    { id: 'zip', name: 'bad.zip', mime: 'application/zip', size: 4, contentBase64: 'bm90ZQ==' },
    { id: 'macro', name: 'bad.docm', mime: 'application/vnd.ms-word.document.macroEnabled.12', size: 4, contentBase64: 'bm90ZQ==' },
  ]) {
    const other = await confirmedRequest(db, 'attachment', { threadId: 'thread-1', attachmentId: attachment.id }, NOW + 1000);
    await assert.rejects(() => processRequest(db, other.id, { payload: { attachment }, now: NOW + 1000 }), /format|taille|PDF|autorisé/i);
  }
  const activePdf = '%PDF-1.4\n1 0 obj\n<< /JavaScript (app.alert) >>\nendobj\n%%EOF';
  for (const attachment of [
    { id: 'png', name: 'bad.png', mime: 'image/png', size: 4, contentBase64: 'bm90ZQ==' },
    { id: 'utf', name: 'bad.txt', mime: 'text/plain', size: 1, contentBase64: '/w==' },
    {
      id: 'pdf-js', name: 'active.pdf', mime: 'application/pdf', size: Buffer.byteLength(activePdf),
      contentBase64: Buffer.from(activePdf).toString('base64'), pdfSafe: true,
    },
  ]) {
    const other = await confirmedRequest(db, 'attachment', { threadId: 'thread-1', attachmentId: attachment.id }, NOW + 2000);
    await assert.rejects(() => processRequest(db, other.id, { payload: { attachment }, now: NOW + 2000 }), /malform|UTF-8|PDF|binaire/i);
  }
  db.close();
});

test('Calendar calcule des créneaux datés, signale les chevauchements et masque le privé', async (t) => {
  const db = openDb(tempDb(t));
  ingestCalendarEvents(db, [
    { id: 'evt-1', title: 'Réunion privée', start: '2026-03-18T08:30:00.000Z', end: '2026-03-18T09:30:00.000Z', privacy: 'private' },
  ], { now: NOW, sourceVersion: 'calendar-1' });
  const request = await confirmedRequest(db, 'calendar', {
    threadId: 'thread-1', windowStart: '2026-03-18T00:00:00.000Z', windowEnd: '2026-03-19T00:00:00.000Z',
    durationMinutes: 60, location: 'Visio', timeZone: 'Europe/Paris',
  });
  const result = await processRequest(db, request.id, { payload: {}, now: NOW });
  assert.ok(result.slots.length > 0);
  const overlap = result.slots.find(slot => slot.overlaps.length > 0);
  assert.ok(overlap);
  assert.equal(overlap.overlaps[0].title, 'Occupé');
  assert.match(overlap.label, /Visio/);
  assert.match(overlap.label, /chevauchement/i);
  assert.equal(Date.parse(overlap.end) - Date.parse(overlap.start), 3600_000);
  const count = db.prepare('SELECT COUNT(*) AS n FROM proposed_slots WHERE request_id = ?').get(request.id).n;

  ingestCalendarEvents(db, [
    { id: 'evt-1', title: 'Réunion privée', start: '2026-03-18T08:30:00.000Z', end: '2026-03-18T09:30:00.000Z', privacy: 'private' },
    { id: 'evt-2', title: 'Autre', start: '2026-03-18T13:30:00.000Z', end: '2026-03-18T14:30:00.000Z', privacy: 'public' },
  ], { now: NOW + 1000, sourceVersion: 'calendar-2' });
  const updated = await processRequest(db, request.id, { payload: {}, now: NOW + 1000 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM proposed_slots WHERE request_id = ?').get(request.id).n, count);
  assert.equal(updated.expiresAt, result.expiresAt);
  assert.ok(updated.slots.some(slot => slot.overlaps.some(event => event.id === 'evt-2')));
  const expired = await processRequest(db, request.id, { payload: {}, now: NOW + 25 * 3600_000 });
  assert.ok(expired.slots.length > 0);
  assert.ok(expired.slots.every(slot => slot.status === 'expired'));
  assert.doesNotMatch(JSON.stringify(expired), /Réunion privée/);
  db.close();
});

test('Calendar signale un événement multi-jours sur une proposition de journée entière', async (t) => {
  const db = openDb(tempDb(t));
  ingestCalendarEvents(db, [{
    id: 'evt-long', title: 'Déplacement', start: '2026-03-18T00:00:00.000Z',
    end: '2026-03-20T00:00:00.000Z', privacy: 'public',
  }], { now: NOW, sourceVersion: 'calendar-long-1' });
  const request = await confirmedRequest(db, 'calendar', {
    threadId: 'thread-1', windowStart: '2026-03-18T00:00:00.000Z', windowEnd: '2026-03-20T00:00:00.000Z',
    durationMinutes: 1440, location: 'Maison', timeZone: 'Europe/Paris',
  });
  const result = await processRequest(db, request.id, { payload: {}, now: NOW });
  assert.equal(result.slots.length, 1);
  assert.equal(Date.parse(result.slots[0].end) - Date.parse(result.slots[0].start), 86_400_000);
  assert.ok(result.slots[0].overlaps.some(event => event.id === 'evt-long'));
  assert.match(result.slots[0].label, /Maison/);
  assert.match(result.slots[0].label, /Chevauchement signalé/);
  db.close();
});

test('la CLI liste les demandes sans les exécuter ni exposer leur charge', (t) => {
  const dbPath = tempDb(t);
  const db = openDb(dbPath);
  const request = createRequest(db, 'ingestion', { full: true }, { now: NOW, confirm: false });
  const privateContent = 'CONTENU_PRIVE_NE_JAMAIS_AFFICHER';
  db.prepare('UPDATE requests SET payload_json = ?, result_json = ? WHERE id = ?').run(
    JSON.stringify({ conversations: [{ messages: [{ contentText: privateContent }] }] }),
    JSON.stringify({ received: 1 }),
    request.id,
  );
  const summary = listRequests(db)[0];
  const expectedKeys = ['id', 'type', 'scope', 'status', 'created_at', 'updated_at', 'confirmed_at', 'result'];
  assert.deepEqual(Object.keys(summary).sort(), [...expectedKeys].sort());
  assert.deepEqual(summary.result, { received: 1 });
  assert.equal(listRequests(db, { includePayload: true })[0].payload.conversations[0].messages[0].contentText, privateContent);
  db.close();

  const script = fileURLToPath(new URL('../scripts/ingest.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--db', dbPath, '--list-requests'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /CONTENU_PRIVE|payload_json|contentText/);
  const output = JSON.parse(result.stdout);
  assert.equal(output.requests.length, 1);
  assert.equal(output.requests[0].status, 'pending');
  assert.deepEqual(Object.keys(output.requests[0]).sort(), [...expectedKeys].sort());
  const check = openDb(dbPath, { readOnly: true });
  assert.equal(check.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 0);
  assert.equal(check.prepare('SELECT status FROM requests').get().status, 'pending');
  check.close();
});

test('la CLI supprime le staging après traitement et trace le nettoyage', (t) => {
  const dbPath = tempDb(t);
  const input = join(dirname(dbPath), 'export-1.json');
  const db = openDb(dbPath);
  const request = createRequest(db, 'ingestion', { full: true }, { now: NOW, confirm: true });
  db.close();
  writeFileSync(input, JSON.stringify(mailPayload()));

  const script = fileURLToPath(new URL('../scripts/ingest.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [
    script, '--db', dbPath, '--request', String(request.id), '--input', input,
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).staging.deleted, true);
  assert.equal(existsSync(input), false);
  const check = openDb(dbPath, { readOnly: true });
  assert.equal(getRequest(check, request.id).result.staging.deleted, true);
  check.close();
});

test('le staging est supprimé même lorsque le traitement échoue', async (t) => {
  const dbPath = tempDb(t);
  const input = join(dirname(dbPath), 'export-2.json');
  const payload = mailPayload({ conversations: 'invalide' });
  writeFileSync(input, JSON.stringify(payload));
  const db = openDb(dbPath);
  const request = await confirmedRequest(db, 'ingestion', { full: true });
  await assert.rejects(
    processRequestWithStaging(db, request.id, input, { now: NOW }),
    /conversations|liste/i,
  );
  assert.equal(existsSync(input), false);
  const stored = getRequest(db, request.id);
  assert.equal(stored.status, 'failed');
  assert.equal(stored.result.staging.deleted, true);
  db.close();
});

test('un échec de suppression du staging est explicite et conservé dans le rapport', async (t) => {
  const dbPath = tempDb(t);
  const input = join(dirname(dbPath), 'export-3.json');
  writeFileSync(input, JSON.stringify(mailPayload()));
  const db = openDb(dbPath);
  const request = await confirmedRequest(db, 'ingestion', { full: true });
  await assert.rejects(
    processRequestWithStaging(db, request.id, input, {
      now: NOW,
      removeStaging: () => { throw new Error('verrou de test'); },
    }),
    /Suppression du staging impossible.*verrou de test/,
  );
  const stored = getRequest(db, request.id);
  assert.equal(stored.status, 'done');
  assert.equal(stored.result.staging.deleted, false);
  assert.match(stored.result.staging.error, /verrou de test/);
  assert.equal(listRequests(db)[0].result.staging.deleted, false);
  db.close();
});

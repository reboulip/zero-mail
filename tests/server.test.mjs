import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { SCHEMA_VERSION, createInitialSchema, initDb, openDb } from '../scripts/db.mjs';
import { HOST, PORT, createAppServer } from '../scripts/serve.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');
const WRITE_HEADERS = {
  Origin: 'http://localhost:4319',
  'Content-Type': 'application/json',
};

async function fixture(t, { legacy = false, symlink = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-server-'));
  const publicDir = join(dir, 'public');
  const srcDir = join(dir, 'src');
  const dataDir = join(dir, 'data');
  mkdirSync(publicDir, { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(publicDir, 'index.html'), '<!doctype html><title>Fixture</title><script src="/src/app.js"></script>');
  writeFileSync(join(srcDir, 'app.js'), 'export const fixture = true;\n');
  writeFileSync(join(srcDir, '.hidden'), 'hidden');
  writeFileSync(join(dir, 'secret.txt'), 'NE PAS SERVIR');
  writeFileSync(join(dataDir, 'secret.txt'), 'NE PAS SERVIR');
  let symlinkError = null;
  if (symlink) {
    try {
      symlinkSync(join(dir, 'secret.txt'), join(publicDir, 'leak.txt'));
    } catch (error) {
      if (error.code !== 'EPERM' || platform() !== 'win32') throw error;
      symlinkError = error;
    }
  }

  const dbPath = join(dataDir, 'zero-mail.db');
  if (legacy) {
    const db = openDb(dbPath);
    createInitialSchema(db);
    db.close();
  } else {
    initDb(dbPath, { now: NOW, demo: true });
  }

  const server = createAppServer({
    dbPath, publicDir, srcDir, now: () => NOW, securityLogDir: join(dir, 'logs'),
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, resolve);
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const { port } = server.address();

  function request(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined
        ? null
        : typeof body === 'string' || Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body);
      const req = http.request({
        agent: false,
        host: HOST,
        port,
        path,
        method,
        headers: {
          Host: 'localhost:4319',
          ...headers,
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if ((res.headers['content-type'] || '').includes('application/json') && text) {
            try { json = JSON.parse(text); } catch {}
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  return { dir, dbPath, server, port, request, symlinkError };
}

test('le serveur écoute en loopback et sert les racines autorisées avec une CSP', async (t) => {
  const { server, request } = await fixture(t);
  assert.equal(HOST, '127.0.0.1');
  assert.equal(PORT, 4319);
  assert.equal(server.address().address, '127.0.0.1');

  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(page.text, /\/src\/app\.js/);
  const csp = page.headers['content-security-policy'];
  for (const directive of [
    "default-src 'self'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "script-src 'self'",
  ]) assert.match(csp, new RegExp(directive.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');

  const script = await request('/src/app.js');
  assert.equal(script.status, 200);
  assert.match(script.text, /fixture/);

  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.schemaVersion, SCHEMA_VERSION);
});

test('le CLI signale un port occupé sans stack trace non gérée', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-port-'));
  initDb(join(dir, 'zero-mail', 'zero-mail.db'), { now: NOW, demo: false });
  const blocker = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"status":"ok"}');
  });
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(PORT, HOST, resolve);
  });
  t.after(async () => {
    await new Promise(resolve => blocker.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  const script = fileURLToPath(new URL('../scripts/serve.mjs', import.meta.url));
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, APPDATA: dir },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
    setTimeout(() => {
      child.kill();
      reject(new Error('Le CLI ne s’est pas arrêté après le conflit de port.'));
    }, 10_000).unref();
  });
  assert.equal(code, 1, stderr);
  assert.match(stderr, /Le port 4319 est déjà utilisé sur 127\.0\.0\.1/);
  assert.doesNotMatch(stderr, /Unhandled 'error' event|node:events/);
});

test('tout Host étranger est refusé avant le service des fichiers', async (t) => {
  const { request } = await fixture(t);
  for (const host of ['evil.example', 'localhost:4319.evil.example', '127.0.0.1:9999']) {
    const response = await request('/', { headers: { Host: host } });
    assert.equal(response.status, 403);
    assert.doesNotMatch(response.text, /Fixture/);
    assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  }
});

test('les écritures exigent Origin et JSON, puis valident le corps', async (t) => {
  const { request, dbPath } = await fixture(t);
  let response = await request('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: { urgency_hours: 24 },
  });
  assert.equal(response.status, 403);

  response = await request('/api/settings', {
    method: 'PUT',
    headers: { ...WRITE_HEADERS, Origin: 'https://evil.example' },
    body: { urgency_hours: 24 },
  });
  assert.equal(response.status, 403);

  response = await request('/api/settings', {
    method: 'PUT',
    headers: { Origin: 'http://localhost:4319', 'Content-Type': 'text/plain' },
    body: '{"urgency_hours":24}',
  });
  assert.equal(response.status, 415);

  response = await request('/api/settings', {
    method: 'PUT',
    headers: WRITE_HEADERS,
    body: '{invalid',
  });
  assert.equal(response.status, 400);

  response = await request('/api/settings', {
    method: 'PUT',
    headers: WRITE_HEADERS,
    body: { urgency_hours: 24 },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.urgency_hours, 24);

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('la traversal, les fichiers cachés et data ne sont jamais servis', async (t) => {
  const { request } = await fixture(t);
  for (const path of [
    '/../data/secret.txt',
    '/../data/zero-mail.db',
    '/%2e%2e/data/secret.txt',
    '/..%2fdata%2fsecret.txt',
    '/src/../data/secret.txt',
    '/src/%2e%2e/%2e%2e/data/secret.txt',
    '/src/.hidden',
    '/src/%00',
    '/data/zero-mail.db',
  ]) {
    const response = await request(path);
    assert.notEqual(response.status, 200, path);
    assert.doesNotMatch(response.text, /NE PAS SERVIR|hidden/, path);
  }
});

test('les symlinks sortants ne sont jamais servis', async (t) => {
  const { request, symlinkError } = await fixture(t, { symlink: true });
  if (symlinkError) {
    t.skip(`Création de symlink refusée par Windows : ${symlinkError.code}`);
    return;
  }
  const response = await request('/leak.txt');
  assert.notEqual(response.status, 200);
  assert.doesNotMatch(response.text, /NE PAS SERVIR/);
});

test('les réglages HTTP sont persistants, validés et réinitialisables sans effet métier', async (t) => {
  const { request, dbPath } = await fixture(t);
  let response = await request('/api/settings');
  assert.equal(response.status, 200);
  assert.equal(response.json.urgency_hours, 48);

  response = await request('/api/settings', {
    method: 'PUT', headers: WRITE_HEADERS, body: { urgency_hours: 24, attachment_preview: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.version, 2);

  response = await request('/api/settings', {
    method: 'PUT', headers: WRITE_HEADERS, body: { urgency_hours: 0 },
  });
  assert.equal(response.status, 400);
  response = await request('/api/settings');
  assert.equal(response.json.urgency_hours, 24);
  assert.equal(response.json.version, 2);

  response = await request('/api/settings', {
    method: 'PUT', headers: WRITE_HEADERS, body: { attachment_max_bytes: 10 },
  });
  assert.equal(response.status, 400);

  response = await request('/api/settings/reset', {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: false },
  });
  assert.equal(response.status, 400);
  response = await request('/api/settings/reset', {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.urgency_hours, 48);
  assert.equal(response.json.version, 3);

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('une tâche locale est unique par thread et ne crée aucune décision', async (t) => {
  const { request, dbPath } = await fixture(t);
  const setup = openDb(dbPath);
  setup.prepare("UPDATE conversations SET inbox = 1 WHERE thread_id = 'thread-001'").run();
  setup.close();
  let response = await request('/api/tasks/thread-001', {
    method: 'PUT',
    headers: WRITE_HEADERS,
    body: { title: 'Relancer Alice', due_at: '2026-03-20T18:00:00.000Z' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.task.thread_id, 'thread-001');

  response = await request('/api/tasks/thread-001', {
    method: 'PUT',
    headers: WRITE_HEADERS,
    body: { title: 'Relancer Alice demain', due_at: null },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.task.title, 'Relancer Alice demain');

  response = await request('/api/tasks/thread-001', {
    method: 'PUT',
    headers: WRITE_HEADERS,
    body: { title: 'Date invalide', due_at: '2026-03-20T18:00:00+01:00' },
  });
  assert.equal(response.status, 400);

  response = await request('/api/tasks/thread-inconnu', {
    method: 'PUT', headers: WRITE_HEADERS, body: { title: 'Inconnu' },
  });
  assert.equal(response.status, 404);

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 1);
  assert.equal(db.prepare('SELECT title FROM tasks').get().title, 'Relancer Alice demain');
  assert.equal(db.prepare("SELECT inbox FROM conversations WHERE thread_id = 'thread-001'").get().inbox, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('les conversations et leur détail sont lus dans le contrat migré', async (t) => {
  const { request } = await fixture(t);
  const list = await request('/api/conversations');
  assert.equal(list.status, 200);
  assert.equal(list.json.conversations.length, 6);
  assert.equal(list.json.counts.total, 6);
  assert.ok(list.json.conversations.every(row => row.thread_id && row.subject && row.sender));
  assert.ok(list.json.conversations.every(row => Object.hasOwn(row, 'analysis_state')));

  const detail = await request('/api/conversations/thread-001');
  assert.equal(detail.status, 200);
  assert.equal(detail.json.conversation.thread_id, 'thread-001');
  assert.equal(detail.json.messages.length, 2);
  assert.ok(Date.parse(detail.json.messages[0].date) <= Date.parse(detail.json.messages[1].date));
  assert.equal(detail.json.analyses.length, 2);
  assert.equal(detail.json.drafts.length, 1);
  assert.ok(detail.json.messages.every(message => !Object.hasOwn(message, 'content_html_sanitized')));

  const missing = await request('/api/conversations/thread-inconnu');
  assert.equal(missing.status, 404);
});

test('les méthodes statiques interdites et les corps trop grands sont refusés', async (t) => {
  const { request } = await fixture(t);
  const post = await request('/', { method: 'POST', headers: WRITE_HEADERS, body: {} });
  assert.equal(post.status, 405);

  const large = await request('/api/settings', {
    method: 'PUT',
    headers: WRITE_HEADERS,
    body: `{"time_zone":"${'x'.repeat(70000)}"}`,
  });
  assert.equal(large.status, 413);

  const get = await request('/api/settings', { headers: { Origin: 'https://evil.example' } });
  assert.equal(get.status, 200);
});

test('une base v1 est refusée par l’API sans migration explicite', async (t) => {
  const { request } = await fixture(t, { legacy: true });
  const response = await request('/api/health');
  assert.equal(response.status, 409);
  assert.match(response.json.error, /migration/i);
  const page = await request('/');
  assert.equal(page.status, 200);
});

test('les demandes D4 sont explicites, listées et ne traitent aucune charge via HTTP', async (t) => {
  const { request, dbPath } = await fixture(t);
  let response = await request('/api/requests', {
    method: 'POST', headers: WRITE_HEADERS, body: { type: 'ingestion', scope: { full: true } },
  });
  assert.equal(response.status, 201);
  assert.equal(response.json.request.status, 'pending');
  const pendingId = response.json.request.id;

  response = await request('/api/requests', {
    method: 'POST', headers: WRITE_HEADERS,
    body: { type: 'reanalysis', scope: { threadId: 'thread-001' }, confirm: true },
  });
  assert.equal(response.status, 201);
  assert.equal(response.json.request.status, 'confirmed');
  const confirmedId = response.json.request.id;

  response = await request('/api/requests', {
    method: 'POST', headers: WRITE_HEADERS,
    body: { type: 'ingestion', scope: { token: 'ne-pas-stocker' }, confirm: true },
  });
  assert.equal(response.status, 400);
  response = await request('/api/requests', {
    method: 'POST', headers: WRITE_HEADERS,
    body: { type: 'ingestion', scope: {}, confirm: true, payload: { conversations: [] } },
  });
  assert.equal(response.status, 400);

  response = await request('/api/requests');
  assert.equal(response.status, 200);
  assert.equal(response.json.requests.length, 2);
  response = await request(`/api/requests/${confirmedId}`);
  assert.equal(response.status, 200);
  assert.equal(response.json.request.scope.threadId, 'thread-001');
  response = await request(`/api/requests/${pendingId}`);
  assert.equal(response.json.request.status, 'pending');

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  db.close();
});

test('le REX HTTP déduplique la consultation et exige une décision pour les rapports', async (t) => {
  const { request, dbPath } = await fixture(t);
  const setup = openDb(dbPath, { readOnly: true });
  const threadId = setup.prepare('SELECT thread_id FROM analyses WHERE selected = 1 ORDER BY id LIMIT 1').get().thread_id;
  setup.close();
  const base = `/api/conversations/${encodeURIComponent(threadId)}`;

  let response = await request('/api/conversations');
  assert.equal(response.status, 200);
  let db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rex_events').get().n, 0);
  db.close();

  response = await request(`${base}/rex/consultation`, { method: 'POST', headers: WRITE_HEADERS, body: {} });
  assert.equal(response.status, 200);
  assert.equal(response.json.recorded, true);
  response = await request(`${base}/rex/consultation`, { method: 'POST', headers: WRITE_HEADERS, body: {} });
  assert.equal(response.json.recorded, false);
  response = await request(`${base}/rex/feedback`, {
    method: 'POST', headers: WRITE_HEADERS, body: { feedback: 'utile', comment: 'Résumé clair' },
  });
  assert.equal(response.status, 200);
  response = await request(`${base}/analysis`, {
    method: 'PUT', headers: WRITE_HEADERS,
    body: { type: 'action', theme: 'Client', comment: 'Correction humaine' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.analysis.manual, 1);
  assert.equal(response.json.analysis.selected, 1);

  response = await request(`${base}/rex`);
  assert.equal(response.status, 200);
  assert.equal(response.json.events.length, 3);
  assert.equal(response.json.events.filter(event => event.event_type === 'consultation').length, 1);
  assert.ok(Array.isArray(response.json.slots));

  response = await request(`${base}/rex/reports`, {
    method: 'POST', headers: WRITE_HEADERS, body: { reason: 'Revue Hebdo', actions: [] },
  });
  assert.equal(response.status, 201);
  const reportId = response.json.report.id;
  assert.equal(response.json.report.status, 'proposed');
  response = await request(`/api/rex-reports/${reportId}/apply`, {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: false },
  });
  assert.equal(response.status, 409);
  response = await request(`/api/rex-reports/${reportId}/cancel`, {
    method: 'POST', headers: WRITE_HEADERS, body: {},
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.report.status, 'cancelled');

  response = await request(`${base}/slots`);
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.json.slots));
  db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rex_events').get().n, 3);
  db.close();
});

test('les décisions HTTP restent pending et la revue exclut les annulations', async (t) => {
  const { request, dbPath } = await fixture(t);
  let response = await request('/api/decisions', {
    method: 'POST', headers: WRITE_HEADERS,
    body: { threadId: 'thread-002', actionType: 'mark_read_archive' },
  });
  assert.equal(response.status, 201);
  const decisionId = response.json.decision.id;
  assert.equal(response.json.decision.status, 'pending');
  assert.equal(response.json.decision.operations.length, 3);

  response = await request('/api/decisions?status=pending&actionType=mark_read_archive&threadId=thread-002');
  assert.equal(response.status, 200);
  assert.equal(response.json.decisions.length, 1);
  assert.equal(response.json.decisions[0].operations[0].payload.idempotencyKey.startsWith('zero-mail:decision:'), true);

  response = await request('/api/application-requests', { method: 'POST', headers: WRITE_HEADERS, body: {} });
  assert.equal(response.status, 201);
  const requestId = response.json.request.id;
  assert.equal(response.json.request.status, 'review');
  assert.equal(response.json.request.payload.decisions.length, 1);
  response = await request(`/api/application-requests/${requestId}/confirm`, {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: false },
  });
  assert.equal(response.status, 409);
  response = await request(`/api/decisions/${decisionId}/cancel`, {
    method: 'POST', headers: WRITE_HEADERS, body: {},
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.decision.status, 'cancelled');
  response = await request(`/api/application-requests/${requestId}/confirm`, {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: true },
  });
  assert.equal(response.status, 409);
  response = await request(`/api/application-requests/${requestId}/cancel`, {
    method: 'POST', headers: WRITE_HEADERS, body: {},
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.request.status, 'cancelled');

  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT unread FROM messages WHERE thread_id = \'thread-002\'').get().unread, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM decision_operations WHERE status = \'done\'').get().n, 0);
  db.close();
});

test('la confirmation HTTP n’expose aucune exécution et les labels sensibles exigent une double validation', async (t) => {
  const { request, dbPath } = await fixture(t);
  let response = await request('/api/decisions', {
    method: 'POST', headers: WRITE_HEADERS,
    body: {
      threadId: 'thread-002', actionType: 'create_label', labelName: 'ZeroMail/Test',
      approvedName: 'ZeroMail/Test', doubleConfirm: false,
    },
  });
  assert.equal(response.status, 409);
  response = await request('/api/decisions', {
    method: 'POST', headers: WRITE_HEADERS,
    body: {
      threadId: 'thread-002', actionType: 'create_label', labelName: 'ZeroMail/Test',
      approvedName: 'ZeroMail/Test', doubleConfirm: true,
    },
  });
  assert.equal(response.status, 201);
  const decisionId = response.json.decision.id;
  assert.equal(response.json.decision.payload.riskLevel, 2);

  response = await request('/api/application-requests', { method: 'POST', headers: WRITE_HEADERS, body: {} });
  const requestId = response.json.request.id;
  response = await request(`/api/application-requests/${requestId}/confirm`, {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.request.status, 'confirmed');
  response = await request(`/api/application-requests/${requestId}/execute`, {
    method: 'POST', headers: WRITE_HEADERS, body: {},
  });
  assert.equal(response.status, 404);
  response = await request(`/api/application-requests/${requestId}`);
  assert.equal(response.json.request.status, 'confirmed');

  const setup = openDb(dbPath);
  setup.prepare("UPDATE decisions SET status = 'done' WHERE id = ?").run(decisionId);
  setup.close();
  response = await request(`/api/decisions/${decisionId}/inverse`, {
    method: 'POST', headers: WRITE_HEADERS,
    body: { actionType: 'restore_inbox', doubleConfirm: false },
  });
  assert.equal(response.status, 201);
  assert.equal(response.json.decision.payload.inverseOf, decisionId);
  assert.equal(response.json.decision.status, 'pending');
  const db = openDb(dbPath, { readOnly: true });
  assert.equal(db.prepare('SELECT status FROM decisions WHERE id = ?').get(decisionId).status, 'done');
  db.close();
});

test('les refus HTTP sont loggés sans Host, Origine ou corps sensible', async (t) => {
  const { request, dir } = await fixture(t);
  let response = await request('/', { headers: { Host: 'evil.example' } });
  assert.equal(response.status, 403);
  response = await request('/api/settings', {
    method: 'PUT',
    headers: { ...WRITE_HEADERS, Origin: 'https://evil.example' },
    body: { urgency_hours: 24, note: 'super-secret-a-ne-pas-logguer' },
  });
  assert.equal(response.status, 403);
  const logDir = join(dir, 'logs');
  const output = readdirSync(logDir).map(name => readFileSync(join(logDir, name), 'utf8')).join('\n');
  assert.match(output, /host_rejected/);
  assert.match(output, /origin_rejected/);
  assert.doesNotMatch(output, /evil\.example|super-secret|urgency_hours|note/);
});

test('la maintenance distingue purge confirmée et reset avec sauvegarde', async (t) => {
  const { request, dbPath, dir } = await fixture(t);
  let response = await request('/api/maintenance');
  assert.equal(response.status, 200);
  assert.equal(response.json.volumes.messages, 7);
  response = await request('/api/maintenance/purge', {
    method: 'POST', headers: WRITE_HEADERS, body: { category: 'cache', confirm: false },
  });
  assert.equal(response.status, 409);

  const setup = openDb(dbPath);
  setup.prepare("UPDATE conversations SET archived_at = '2026-03-01T00:00:00.000Z' WHERE thread_id = 'thread-001'").run();
  setup.close();
  response = await request('/api/maintenance/purge', {
    method: 'POST', headers: WRITE_HEADERS, body: { category: 'cache', confirm: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.category, 'cache');
  assert.ok(response.json.conversations >= 1);
  assert.ok(existsSync(join(dir, 'data', 'reports', response.json.reportFile)));

  response = await request('/api/decisions', {
    method: 'POST', headers: WRITE_HEADERS,
    body: { threadId: 'thread-002', actionType: 'restore_inbox' },
  });
  assert.equal(response.status, 201);
  response = await request('/api/maintenance/purge', {
    method: 'POST', headers: WRITE_HEADERS, body: { category: 'decisions', confirm: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.decisions, 1);
  const afterPurge = openDb(dbPath, { readOnly: true });
  assert.equal(afterPurge.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  assert.ok(afterPurge.prepare('SELECT COUNT(*) AS n FROM messages').get().n > 0);
  afterPurge.close();

  response = await request('/api/maintenance/reset', {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.reset, true);
  assert.equal(response.json.backupCreated, true);
  assert.equal(response.json.after.messages, 0);
  const afterReset = openDb(dbPath, { readOnly: true });
  assert.equal(afterReset.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, '5');
  afterReset.close();
});

test('les routes lot 7 relisent thèmes et créneaux sans exécution distante', async (t) => {
  const { request, dbPath } = await fixture(t);
  let response = await request('/api/theme-proposals', {
    method: 'POST', headers: WRITE_HEADERS,
    body: { action: 'create', themeName: 'HTTP', destinationName: null, reason: 'Fixture HTTP' },
  });
  assert.equal(response.status, 201);
  const proposalId = response.json.proposal.id;
  assert.equal(response.json.proposal.status, 'proposed');
  response = await request(`/api/theme-proposals/${proposalId}/accept`, {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: false },
  });
  assert.equal(response.status, 409);
  response = await request(`/api/theme-proposals/${proposalId}/accept`, {
    method: 'POST', headers: WRITE_HEADERS, body: { confirm: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.proposal.proposal.status, 'accepted');

  const setup = openDb(dbPath);
  const calendarBefore = setup.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n;
  const slot = setup.prepare(`INSERT INTO proposed_slots
    (start, end, label, thread_id, status, needs_revalidation, expires_at, created_at)
    VALUES ('2026-03-18T08:00:00.000Z', '2026-03-18T09:00:00.000Z',
      '2026-03-18T08:00:00.000Z → 2026-03-18T09:00:00.000Z · Visio · Sans chevauchement',
      'thread-001', 'valid', 0, '2026-03-19T08:00:00.000Z', '2026-03-17T12:00:00.000Z')`).run();
  setup.close();
  response = await request(`/api/conversations/thread-001/slots/${Number(slot.lastInsertRowid)}/insert`, {
    method: 'POST', headers: WRITE_HEADERS, body: {},
  });
  assert.equal(response.status, 200);
  assert.match(response.json.draft.content_text, /Visio/);
  assert.equal(response.json.draft.remote_id, null);
  const after = openDb(dbPath, { readOnly: true });
  assert.equal(after.prepare("SELECT status FROM themes WHERE name = 'HTTP'").get().status, 'active');
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, calendarBefore);
  after.close();
});

test('les routes de gap et Calendar enregistrent les choix sans lecture avant traitement', async (t) => {
  const { request, dbPath } = await fixture(t);
  const setup = openDb(dbPath);
  const calendarBefore = setup.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n;
  const mapping = setup.prepare('SELECT id FROM label_mappings ORDER BY id LIMIT 1').get();
  const gap = setup.prepare(`INSERT INTO sync_gaps (thread_id, mapping_id, kind, status, detected_at)
    VALUES ('thread-001', ?, 'missing_remote', 'open', '2026-03-17T12:00:00.000Z')`).run(mapping.id);
  setup.close();
  let response = await request(`/api/sync-gaps/${Number(gap.lastInsertRowid)}/resolve`, {
    method: 'POST', headers: WRITE_HEADERS,
    body: { choice: 'adopt_remote', confirm: true, doubleConfirm: false },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.remoteExecuted, false);
  assert.equal(response.json.gap.status, 'resolved');

  const scope = {
    threadId: 'thread-001',
    windowStart: '2026-03-18T08:00:00.000Z',
    windowEnd: '2026-03-19T18:00:00.000Z',
    durationMinutes: 45,
    location: 'Téléphone',
    timeZone: 'Europe/Paris',
  };
  response = await request('/api/requests', {
    method: 'POST', headers: WRITE_HEADERS,
    body: { type: 'calendar', scope, confirm: false },
  });
  assert.equal(response.status, 201);
  assert.equal(response.json.request.status, 'pending');
  assert.deepEqual(response.json.request.scope, scope);
  const after = openDb(dbPath, { readOnly: true });
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, calendarBefore);
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM decisions').get().n, 0);
  after.close();
});

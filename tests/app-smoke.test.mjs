import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initDb } from '../scripts/db.mjs';
import { HOST, createAppServer } from '../scripts/serve.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');

test('l’application réelle et son API sont servies en loopback sur une base jetable', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-app-smoke-'));
  const dbPath = join(dir, 'app.db');
  initDb(dbPath, { now: NOW, demo: true });
  const server = createAppServer({ dbPath, now: () => NOW });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, resolve);
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const { port } = server.address();

  function request(path, { method = 'GET', body, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? null : JSON.stringify(body);
      const req = http.request({
        agent: false,
        host: HOST,
        port,
        path,
        method,
        headers: {
          Host: 'localhost:4319',
          ...headers,
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if ((res.headers['content-type'] || '').includes('application/json')) json = JSON.parse(text);
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(page.text, /id="conversation-list"/);
  assert.match(page.headers['content-security-policy'], /script-src 'self'/);

  const module = await request('/src/app.js');
  assert.equal(module.status, 200);
  assert.match(module.text, /initialize\(\)/);

  const actions = await request('/src/actions.mjs');
  assert.equal(actions.status, 200);
  assert.match(actions.text, /export function actionsForConversation/);

  const styles = await request('/app.css');
  assert.equal(styles.status, 200);
  assert.match(styles.text, /@media \(max-width: 900px\)/);

  const logo = await request('/assets/zero-mail.svg');
  assert.equal(logo.status, 200);
  assert.match(logo.headers['content-type'], /image\/svg\+xml/);
  const icon = await request('/assets/zero-mail.ico');
  assert.equal(icon.status, 200);
  assert.match(icon.headers['content-type'], /image\/x-icon/);

  const prototype = await request('/proto/00-palette.html');
  assert.equal(prototype.status, 200);

  const list = await request('/api/conversations');
  assert.equal(list.status, 200);
  assert.equal(list.json.conversations.length, 6);
  assert.ok(list.json.conversations.every(row => Object.hasOwn(row, 'oldest_message_at')));
  assert.ok(list.json.conversations.every(row => Object.hasOwn(row, 'decision_status')));

  const writeHeaders = { Origin: 'http://localhost:4319' };
  const task = await request('/api/tasks/thread-001', {
    method: 'PUT',
    headers: writeHeaders,
    body: { title: 'Revue locale', due_at: null },
  });
  assert.equal(task.status, 200);
  assert.equal(task.json.task.title, 'Revue locale');

  const detail = await request('/api/conversations/thread-001');
  assert.equal(detail.status, 200);
  assert.equal(detail.json.task.title, 'Revue locale');
});

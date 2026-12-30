import http from 'node:http';
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { DEFAULT_DB_PATH, SCHEMA_VERSION, openDb, resetDb } from './db.mjs';
import { getSchemaVersion } from './migration.mjs';
import { readSettings, resetSettings, writeSettings } from '../app/src/settings.mjs';
import { getConversation, healthStats, listConversations, upsertTask } from '../app/src/conversations.mjs';
import { insertSlotIntoLocalDraft } from '../app/src/drafts.mjs';
import { acceptThemeProposal, cancelThemeProposal, listThemeProposals, proposeTheme } from '../app/src/themes.mjs';
import { resolveSyncGap } from '../app/src/sync-gaps.mjs';
import {
  applyRexReport,
  cancelRexReport,
  correctAnalysis,
  createRexReport,
  listRexEvents,
  listRexReports,
  recordConsultation,
  recordFeedback,
} from '../app/src/rex.mjs';
import { createRequest, getRequest, listProposedSlots, listRequests } from './ingest.mjs';
import { resolveLogDir, writeSecurityLog } from './security-log.mjs';
import {
  maintenanceVolumes,
  purgeCache,
  purgeDecisions,
  purgeRex,
  writeRetentionReport,
} from './retention.mjs';
import {
  cancelApplicationRequest,
  cancelDecision,
  confirmApplicationRequest,
  createApplicationRequest,
  createGapReconciliationDecision,
  createInverseDecision,
  createThreadDecision,
  getApplicationRequest,
  getDecision,
  listApplicationRequests,
  listDecisions,
} from '../app/src/decisions.mjs';

export const HOST = '127.0.0.1';
export const PORT = 4319;

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const DEFAULT_PUBLIC_DIR = join(ROOT_DIR, 'app', 'public');
const DEFAULT_SRC_DIR = join(ROOT_DIR, 'app', 'src');
const ALLOWED_HOSTS = new Set(['localhost:4319', '127.0.0.1:4319']);
const ALLOWED_ORIGINS = new Set(['http://localhost:4319', 'http://127.0.0.1:4319']);
const MAX_BODY_BYTES = 64 * 1024;
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');
const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
]);
const BLOCKED_EXTENSIONS = new Set(['.db', '.sqlite', '.sqlite3', '.env', '.pem', '.key', '.bak']);

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function setSecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
}

function send(res, status, payload, headers = {}) {
  if (res.writableEnded) return;
  setSecurityHeaders(res);
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  if (payload === undefined) {
    res.writeHead(status);
    res.end();
    return;
  }
  const json = typeof payload === 'object' && !Buffer.isBuffer(payload);
  const body = json ? JSON.stringify(payload) : String(payload);
  res.writeHead(status, {
    'Content-Type': json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, error, fallbackStatus = 500) {
  const status = error.statusCode ?? fallbackStatus;
  const message = status < 500 ? error.message : 'Erreur interne';
  send(res, status, { error: message });
}

function assertCurrentSchema(db) {
  const version = getSchemaVersion(db);
  if (version !== SCHEMA_VERSION) {
    throw httpError(409, `Migration requise : schéma ${version ?? 'absent'} au lieu de ${SCHEMA_VERSION}`);
  }
}

function withDb(dbPath, readOnly, callback, checkSchema = true) {
  const db = openDb(dbPath, { readOnly });
  try {
    if (checkSchema) assertCurrentSchema(db);
    return callback(db);
  } finally {
    db.close();
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
    } else if (!tooLarge) {
      chunks.push(chunk);
    }
  }
  if (tooLarge) throw httpError(413, 'Corps JSON trop volumineux');
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) throw httpError(400, 'Corps JSON requis');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw httpError(400, 'JSON invalide');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw httpError(400, 'Objet JSON requis');
  }
  return value;
}

function assertBodyKeys(body, allowed) {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) throw httpError(400, `Champ de requête interdit : ${key}`);
  }
}

function decodeSegment(value) {
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    throw httpError(400, 'Encodage URL invalide');
  }
  if (!decoded || decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0') || decoded.startsWith('.')) {
    throw httpError(400, 'Identifiant invalide');
  }
  return decoded;
}

function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function staticFile(rawPath, publicRoot, srcRoot) {
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
    throw httpError(403, 'Chemin statique refusé');
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    throw httpError(400, 'Encodage URL invalide');
  }
  if (decoded.includes('\0') || decoded.includes('\\')) throw httpError(403, 'Chemin statique refusé');
  const segments = decoded.split('/');
  if (segments.some(segment => segment === '.' || segment === '..' || segment.startsWith('.'))) {
    throw httpError(403, 'Chemin statique refusé');
  }
  if (decoded !== '/' && segments.slice(1).some(segment => segment === '')) {
    throw httpError(400, 'Chemin statique invalide');
  }

  let root;
  let relativePath;
  if (decoded === '/') {
    root = publicRoot;
    relativePath = 'index.html';
  } else if (decoded.startsWith('/src/')) {
    root = srcRoot;
    relativePath = decoded.slice('/src/'.length);
  } else {
    root = publicRoot;
    relativePath = decoded.slice(1);
  }
  const candidate = resolve(root, relativePath);
  if (!inside(root, candidate)) throw httpError(403, 'Chemin statique refusé');
  if (BLOCKED_EXTENSIONS.has(extname(candidate).toLowerCase())) {
    throw httpError(403, 'Type de fichier refusé');
  }

  let realRoot;
  let realPath;
  try {
    realRoot = realpathSync(root);
    realPath = realpathSync(candidate);
  } catch {
    throw httpError(404, 'Fichier introuvable');
  }
  if (!inside(realRoot, realPath)) throw httpError(403, 'Chemin statique refusé');
  if (BLOCKED_EXTENSIONS.has(extname(realPath).toLowerCase())) {
    throw httpError(403, 'Type de fichier refusé');
  }
  let stat;
  try {
    stat = statSync(realPath);
  } catch {
    throw httpError(404, 'Fichier introuvable');
  }
  if (!stat.isFile()) throw httpError(404, 'Fichier introuvable');
  return { realPath, stat };
}

function serveStatic(req, res, rawPath, publicRoot, srcRoot) {
  if (!['GET', 'HEAD'].includes(req.method)) {
    send(res, 405, { error: 'Méthode non autorisée' }, { Allow: 'GET, HEAD' });
    return;
  }
  try {
    const { realPath, stat } = staticFile(rawPath, publicRoot, srcRoot);
    setSecurityHeaders(res);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES.get(extname(realPath).toLowerCase()) ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(realPath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch (error) {
    sendError(res, error, 500);
  }
}

async function routeApi(req, res, rawPath, dbPath, now, query) {
  if (rawPath === '/api/health' && req.method === 'GET') {
    const stats = withDb(dbPath, true, db => healthStats(db));
    send(res, 200, { status: 'ok', schemaVersion: SCHEMA_VERSION, ...stats });
    return true;
  }
  if (rawPath === '/api/settings' && req.method === 'GET') {
    send(res, 200, withDb(dbPath, true, db => readSettings(db)));
    return true;
  }
  if (rawPath === '/api/settings' && req.method === 'PUT') {
    const body = await readJson(req);
    const settings = withDb(dbPath, false, db => writeSettings(db, body, { now: now() }));
    send(res, 200, settings);
    return true;
  }
  if (rawPath === '/api/settings/reset' && req.method === 'POST') {
    const body = await readJson(req);
    const settings = withDb(dbPath, false, db => resetSettings(db, { now: now(), confirm: body.confirm }));
    send(res, 200, settings);
    return true;
  }
  if (rawPath === '/api/maintenance' && req.method === 'GET') {
    const maintenance = withDb(dbPath, true, db => ({
      volumes: maintenanceVolumes(db),
      settings: readSettings(db),
    }));
    send(res, 200, maintenance);
    return true;
  }
  if (rawPath === '/api/maintenance/purge' && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set(['category', 'confirm', 'before']));
    if (body.confirm !== true) throw httpError(409, 'Confirmation explicite requise pour la purge');
    const report = withDb(dbPath, false, db => {
      if (body.category === 'cache') return purgeCache(db, { now: now(), manual: true, confirm: true, retentionDays: 0 });
      if (body.category === 'rex') return purgeRex(db, { now: now(), manual: true, confirm: true, retentionDays: 0 });
      if (body.category === 'decisions') return purgeDecisions(db, { now: now(), confirm: true, before: body.before });
      throw httpError(400, 'Catégorie de purge invalide');
    });
    const reportPath = writeRetentionReport(report, join(dirname(dbPath), 'reports'), now());
    send(res, 200, { ...report, reportFile: basename(reportPath) });
    return true;
  }
  if (rawPath === '/api/maintenance/reset' && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set(['confirm']));
    if (body.confirm !== true) throw httpError(409, 'Confirmation explicite requise pour réinitialiser la base');
    const before = withDb(dbPath, true, db => maintenanceVolumes(db));
    const result = resetDb(dbPath, { yes: true, now: now(), demo: false });
    const after = withDb(dbPath, true, db => maintenanceVolumes(db));
    const report = { category: 'base', manual: true, evaluatedAt: new Date(now()).toISOString(), before, after };
    const reportPath = writeRetentionReport(report, join(dirname(dbPath), 'reports'), now());
    send(res, 200, {
      reset: true,
      backupCreated: Boolean(result.backupPath),
      before,
      after,
      reportFile: basename(reportPath),
    });
    return true;
  }
  if (rawPath === '/api/theme-proposals' && req.method === 'GET') {
    send(res, 200, { proposals: withDb(dbPath, true, db => listThemeProposals(db)) });
    return true;
  }
  if (rawPath === '/api/theme-proposals' && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set(['action', 'themeName', 'destinationName', 'reason']));
    const proposal = withDb(dbPath, false, db => proposeTheme(db, body, { now: now() }));
    send(res, 201, { proposal });
    return true;
  }
  const themeProposalMatch = rawPath.match(/^\/api\/theme-proposals\/(\d+)\/(accept|cancel)$/);
  if (themeProposalMatch && req.method === 'POST') {
    const body = await readJson(req);
    const action = themeProposalMatch[2];
    const proposal = withDb(dbPath, false, db => action === 'accept'
      ? (assertBodyKeys(body, new Set(['confirm'])), acceptThemeProposal(db, Number(themeProposalMatch[1]), {
        now: now(), confirm: body.confirm,
      }))
      : (assertBodyKeys(body, new Set()), cancelThemeProposal(db, Number(themeProposalMatch[1]), { now: now() })));
    send(res, 200, { proposal });
    return true;
  }
  const syncGapMatch = rawPath.match(/^\/api\/sync-gaps\/(\d+)\/resolve$/);
  if (syncGapMatch && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set(['choice', 'confirm', 'doubleConfirm']));
    const result = withDb(dbPath, false, db => resolveSyncGap(db, Number(syncGapMatch[1]), body.choice, {
      now: now(), confirm: body.confirm, doubleConfirm: body.doubleConfirm,
    }));
    send(res, 200, result);
    return true;
  }
  if (rawPath === '/api/decisions' && req.method === 'GET') {
    const decisions = withDb(dbPath, true, db => listDecisions(db, {
      status: query.get('status') || undefined,
      actionType: query.get('actionType') || undefined,
      threadId: query.get('threadId') || undefined,
      dateFrom: query.get('dateFrom') || undefined,
      dateTo: query.get('dateTo') || undefined,
    }));
    send(res, 200, { decisions });
    return true;
  }
  if (rawPath === '/api/decisions' && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set([
      'threadId', 'actionType', 'reason', 'doubleConfirm', 'mappingId', 'draftId',
      'contentText', 'labelName', 'approvedName',
    ]));
    const { threadId, actionType, ...options } = body;
    const decision = withDb(dbPath, false, db => createThreadDecision(db, threadId, actionType, options, {
      now: now(),
    }));
    send(res, 201, { decision });
    return true;
  }
  const decisionMatch = rawPath.match(/^\/api\/decisions\/(\d+)$/);
  if (decisionMatch && req.method === 'GET') {
    const decision = withDb(dbPath, true, db => getDecision(db, Number(decisionMatch[1])));
    send(res, 200, { decision });
    return true;
  }
  const decisionActionMatch = rawPath.match(/^\/api\/decisions\/(\d+)\/(cancel|inverse)$/);
  if (decisionActionMatch && req.method === 'POST') {
    const body = await readJson(req);
    const action = decisionActionMatch[2];
    const decision = withDb(dbPath, false, db => {
      if (action === 'cancel') {
        assertBodyKeys(body, new Set());
        return cancelDecision(db, Number(decisionActionMatch[1]), { now: now() });
      }
      assertBodyKeys(body, new Set(['actionType', 'mappingId', 'reason', 'doubleConfirm']));
      const { actionType, ...options } = body;
      return createInverseDecision(db, Number(decisionActionMatch[1]), actionType, options, { now: now() });
    });
    send(res, action === 'inverse' ? 201 : 200, { decision });
    return true;
  }
  if (rawPath === '/api/application-requests' && req.method === 'GET') {
    send(res, 200, { requests: withDb(dbPath, true, db => listApplicationRequests(db)) });
    return true;
  }
  if (rawPath === '/api/application-requests' && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set(['retryDecisionId']));
    const request = withDb(dbPath, false, db => createApplicationRequest(db, {
      now: now(), retryDecisionId: body.retryDecisionId ?? null,
    }));
    send(res, 201, { request });
    return true;
  }
  const applicationMatch = rawPath.match(/^\/api\/application-requests\/(\d+)$/);
  if (applicationMatch && req.method === 'GET') {
    const request = withDb(dbPath, true, db => getApplicationRequest(db, Number(applicationMatch[1])));
    send(res, 200, { request });
    return true;
  }
  const applicationActionMatch = rawPath.match(/^\/api\/application-requests\/(\d+)\/(confirm|cancel)$/);
  if (applicationActionMatch && req.method === 'POST') {
    const body = await readJson(req);
    const action = applicationActionMatch[2];
    const request = withDb(dbPath, false, db => action === 'confirm'
      ? (assertBodyKeys(body, new Set(['confirm'])), confirmApplicationRequest(db, Number(applicationActionMatch[1]), {
        now: now(), confirmed: body.confirm,
      }))
      : (assertBodyKeys(body, new Set()), cancelApplicationRequest(db, Number(applicationActionMatch[1]), { now: now() })));
    send(res, 200, { request });
    return true;
  }
  const gapMatch = rawPath.match(/^\/api\/gaps\/(\d+)\/reconcile$/);
  if (gapMatch && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set(['labelName', 'approvedName', 'doubleConfirm', 'reason']));
    const decision = withDb(dbPath, false, db => createGapReconciliationDecision(db, Number(gapMatch[1]), body, {
      now: now(),
    }));
    send(res, 201, { decision });
    return true;
  }
  if (rawPath === '/api/requests' && req.method === 'GET') {
    send(res, 200, { requests: withDb(dbPath, true, db => listRequests(db, { includePayload: true })) });
    return true;
  }
  if (rawPath === '/api/requests' && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set(['type', 'scope', 'confirm']));
    if (body.confirm !== undefined && typeof body.confirm !== 'boolean') {
      throw httpError(400, 'Confirmation de demande booléenne requise');
    }
    const request = withDb(dbPath, false, db => createRequest(db, body.type, body.scope, {
      now: now(), confirm: body.confirm === true,
    }));
    send(res, 201, { request });
    return true;
  }
  const requestMatch = rawPath.match(/^\/api\/requests\/(\d+)$/);
  if (requestMatch && req.method === 'GET') {
    const request = withDb(dbPath, true, db => getRequest(db, Number(requestMatch[1])));
    send(res, 200, { request });
    return true;
  }
  if (rawPath === '/api/conversations' && req.method === 'GET') {
    send(res, 200, withDb(dbPath, true, db => listConversations(db)));
    return true;
  }
  const conversationMatch = rawPath.match(/^\/api\/conversations\/([^/]+)$/);
  if (conversationMatch && req.method === 'GET') {
    const threadId = decodeSegment(conversationMatch[1]);
    const detail = withDb(dbPath, true, db => getConversation(db, threadId));
    if (!detail) throw httpError(404, 'Conversation introuvable');
    send(res, 200, detail);
    return true;
  }
  const rexMatch = rawPath.match(/^\/api\/conversations\/([^/]+)\/rex$/);
  if (rexMatch && req.method === 'GET') {
    const threadId = decodeSegment(rexMatch[1]);
    const rex = withDb(dbPath, true, db => ({
      events: listRexEvents(db, threadId),
      reports: listRexReports(db, threadId),
      slots: listProposedSlots(db, threadId, { now: now() }),
    }));
    send(res, 200, rex);
    return true;
  }
  const rexActionMatch = rawPath.match(/^\/api\/conversations\/([^/]+)\/rex\/(consultation|feedback|reports)$/);
  if (rexActionMatch && req.method === 'POST') {
    const threadId = decodeSegment(rexActionMatch[1]);
    const action = rexActionMatch[2];
    const body = await readJson(req);
    const result = withDb(dbPath, false, db => {
      if (action === 'consultation') {
        assertBodyKeys(body, new Set());
        return recordConsultation(db, threadId, { now: now() });
      }
      if (action === 'feedback') {
        assertBodyKeys(body, new Set(['feedback', 'comment']));
        return recordFeedback(db, threadId, body.feedback, { now: now(), comment: body.comment });
      }
      assertBodyKeys(body, new Set(['reason', 'periodStart', 'periodEnd', 'actions', 'changes']));
      return createRexReport(db, threadId, {
        now: now(), reason: body.reason ?? '', periodStart: body.periodStart, periodEnd: body.periodEnd,
        actions: body.actions ?? [], changes: body.changes ?? [],
      });
    });
    send(res, action === 'reports' ? 201 : 200, action === 'reports' ? { report: result } : result);
    return true;
  }
  const analysisMatch = rawPath.match(/^\/api\/conversations\/([^/]+)\/analysis$/);
  if (analysisMatch && req.method === 'PUT') {
    const threadId = decodeSegment(analysisMatch[1]);
    const body = await readJson(req);
    const analysis = withDb(dbPath, false, db => correctAnalysis(db, threadId, body, { now: now() }));
    send(res, 200, { analysis });
    return true;
  }
  const slotsMatch = rawPath.match(/^\/api\/conversations\/([^/]+)\/slots$/);
  if (slotsMatch && req.method === 'GET') {
    const threadId = decodeSegment(slotsMatch[1]);
    const slots = withDb(dbPath, true, db => listProposedSlots(db, threadId, { now: now() }));
    send(res, 200, { slots });
    return true;
  }
  const slotInsertMatch = rawPath.match(/^\/api\/conversations\/([^/]+)\/slots\/(\d+)\/insert$/);
  if (slotInsertMatch && req.method === 'POST') {
    const body = await readJson(req);
    assertBodyKeys(body, new Set());
    const result = withDb(dbPath, false, db => insertSlotIntoLocalDraft(
      db, decodeSegment(slotInsertMatch[1]), Number(slotInsertMatch[2]), { now: now() },
    ));
    send(res, 200, result);
    return true;
  }
  const rexReportMatch = rawPath.match(/^\/api\/rex-reports\/(\d+)\/(apply|cancel)$/);
  if (rexReportMatch && req.method === 'POST') {
    const body = await readJson(req);
    const action = rexReportMatch[2];
    const report = withDb(dbPath, false, db => action === 'apply'
      ? (assertBodyKeys(body, new Set(['confirm'])), applyRexReport(db, Number(rexReportMatch[1]), {
        now: now(), confirm: body.confirm,
      }))
      : (assertBodyKeys(body, new Set()), cancelRexReport(db, Number(rexReportMatch[1]), { now: now() })));
    send(res, 200, { report });
    return true;
  }
  const taskMatch = rawPath.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && req.method === 'PUT') {
    const threadId = decodeSegment(taskMatch[1]);
    const body = await readJson(req);
    const task = withDb(dbPath, false, db => upsertTask(db, threadId, body, { now: now() }));
    send(res, 200, { task });
    return true;
  }
  if (rawPath.startsWith('/api/')) {
    throw httpError(404, 'Route API introuvable');
  }
  return false;
}

export function createAppServer({
  dbPath = DEFAULT_DB_PATH,
  publicDir = DEFAULT_PUBLIC_DIR,
  srcDir = DEFAULT_SRC_DIR,
  now = () => Date.now(),
  securityLogDir = null,
  securityLogMaxBytes = 64 * 1024,
} = {}) {
  if (!existsSync(dbPath)) throw new Error(`Base introuvable : ${dbPath}`);
  const publicRoot = resolve(publicDir);
  const srcRoot = resolve(srcDir);
  realpathSync(publicRoot);
  realpathSync(srcRoot);
  const currentTime = typeof now === 'function' ? now : () => now;
  const recordSecurity = (event, metadata) => {
    if (!securityLogDir) return;
    try {
      writeSecurityLog(securityLogDir, event, metadata, {
        now: currentTime(), maxBytes: securityLogMaxBytes,
      });
    } catch {}
  };

  const server = http.createServer(async (req, res) => {
    const isWrite = !['GET', 'HEAD'].includes(req.method);
    try {
      if (!ALLOWED_HOSTS.has(req.headers.host)) {
        recordSecurity('host_rejected', { status: 403 });
        throw httpError(403, 'Host refusé');
      }
      if (isWrite) {
        if (!ALLOWED_ORIGINS.has(req.headers.origin)) {
          recordSecurity('origin_rejected', { status: 403 });
          throw httpError(403, 'Origin refusée');
        }
        const contentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (contentType !== 'application/json') {
          recordSecurity('content_type_rejected', { status: 415 });
          throw httpError(415, 'Content-Type application/json requis');
        }
      }
      const rawPath = (req.url || '/').split('?')[0] || '/';
      const query = new URLSearchParams((req.url || '').split('?')[1] ?? '');
      if (await routeApi(req, res, rawPath, dbPath, currentTime, query)) return;
      serveStatic(req, res, rawPath, publicRoot, srcRoot);
    } catch (error) {
      recordSecurity('http_error', { status: error.statusCode ?? (isWrite ? 400 : 500), errorCode: 'http_error' });
      sendError(res, error, isWrite ? 400 : 500);
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.on('clientError', (error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  return server;
}

export function startServer(options = {}) {
  const server = createAppServer({ securityLogDir: resolveLogDir(), ...options });
  server.listen(PORT, HOST, () => {
    console.log(`zero-mail disponible sur http://localhost:${PORT} (loopback uniquement)`);
  });
  return server;
}

const invokedAsScript = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) {
  const server = startServer();
  server.on('error', error => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Le port ${PORT} est déjà utilisé sur ${HOST}. Arrêtez l’instance existante ou l’application qui utilise ce port, puis relancez zero-mail.`);
    } else {
      console.error(`Le serveur local n’a pas pu démarrer : ${error.message}`);
    }
    process.exitCode = 1;
  });
}

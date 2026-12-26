import { toUtcIso } from '../../scripts/migration.mjs';

const TYPES = new Set(['alire', 'action', 'reponse', 'inclassable']);
const IMPORTANCE = new Set(['haute', 'moyenne', 'basse']);
const FEEDBACK = new Set([
  'utile', 'inutile', 'a_corriger', 'pas_pertinent',
  'phishing_suspect', 'phishing_manque', 'conteste_phishing',
]);
const PATCH_KEYS = new Set([
  'type', 'theme', 'importance', 'oneLiner', 'justification', 'deadlineAt', 'deadlineSource',
  'deadlineOrigin', 'deadlineTimezone', 'urgencyEstimatedAt', 'comment',
]);

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function nowIso(value) {
  return toUtcIso(new Date(value));
}

function parseJson(value, fallback = null) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function cleanText(value, name, max = 2000) {
  if (typeof value !== 'string' || value.length > max) throw fail(`${name} invalide`);
  return value;
}

function selectedAnalysis(db, threadId) {
  const row = db.prepare('SELECT * FROM analyses WHERE thread_id = ? AND selected = 1').get(threadId);
  if (!row) throw fail('Analyse sélectionnée introuvable', 404);
  return row;
}

function insertEvent(db, threadId, analysisId, type, payload, now) {
  const result = db.prepare(`INSERT INTO rex_events
    (thread_id, analysis_id, event_type, payload_json, manual, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(
    threadId, analysisId, type, JSON.stringify(payload), type === 'correction' ? 1 : 0, now,
  );
  return Number(result.lastInsertRowid);
}

export function recordConsultation(db, threadId, { now: nowValue = Date.now() } = {}) {
  const analysis = selectedAnalysis(db, threadId);
  const now = nowIso(nowValue);
  const existing = db.prepare(`SELECT e.id FROM rex_events e
    JOIN analyses a ON a.id = e.analysis_id
    WHERE e.thread_id = ? AND e.event_type = 'consultation'
      AND a.source_version IS ? AND a.analysis_version IS ?
    LIMIT 1`).get(threadId, analysis.source_version, analysis.analysis_version);
  if (existing) return { recorded: false, eventId: existing.id };
  const result = db.prepare(`INSERT OR IGNORE INTO rex_events
    (thread_id, analysis_id, event_type, payload_json, manual, created_at)
    VALUES (?, ?, 'consultation', ?, 0, ?)`).run(
    threadId, analysis.id, JSON.stringify({
      sourceVersion: analysis.source_version,
      analysisVersion: analysis.analysis_version,
    }), now,
  );
  if (Number(result.changes) === 0) {
    const concurrent = db.prepare("SELECT id FROM rex_events WHERE thread_id = ? AND analysis_id = ? AND event_type = 'consultation'").get(threadId, analysis.id);
    return { recorded: false, eventId: concurrent.id };
  }
  return { recorded: true, eventId: Number(result.lastInsertRowid) };
}

export function recordFeedback(db, threadId, feedback, { now: nowValue = Date.now(), comment = null } = {}) {
  if (!FEEDBACK.has(feedback)) throw fail('Retour REX invalide');
  if (comment !== null && comment !== undefined) cleanText(comment, 'Commentaire REX');
  const analysis = selectedAnalysis(db, threadId);
  const now = nowIso(nowValue);
  const eventId = insertEvent(db, threadId, analysis.id, 'feedback', {
    feedback,
    comment: comment ?? null,
    sourceVersion: analysis.source_version,
    analysisVersion: analysis.analysis_version,
  }, now);
  return { eventId, feedback };
}

function normalizedPatch(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw fail('Correction invalide');
  for (const key of Object.keys(patch)) {
    if (!PATCH_KEYS.has(key)) throw fail(`Champ de correction interdit : ${key}`);
  }
  const result = {};
  if (patch.type !== undefined) {
    if (!TYPES.has(patch.type)) throw fail('Type corrigé invalide');
    result.type = patch.type;
  }
  if (patch.theme !== undefined) result.theme = cleanText(patch.theme, 'Thème corrigé', 255);
  if (patch.importance !== undefined) {
    if (!IMPORTANCE.has(patch.importance)) throw fail('Importance corrigée invalide');
    result.importance = patch.importance;
  }
  if (patch.oneLiner !== undefined) result.oneLiner = cleanText(patch.oneLiner, 'One-liner corrigé');
  if (patch.justification !== undefined) result.justification = cleanText(patch.justification, 'Justification corrigée', 5000);
  if (patch.deadlineSource !== undefined) result.deadlineSource = cleanText(patch.deadlineSource, 'Source corrigée', 1000);
  if (patch.comment !== undefined) result.comment = cleanText(patch.comment, 'Commentaire de correction');
  for (const [key, column] of [['deadlineAt', 'deadlineAt'], ['urgencyEstimatedAt', 'urgencyEstimatedAt']]) {
    if (patch[key] !== undefined) {
      try {
        result[column] = patch[key] === null ? null : toUtcIso(patch[key]);
      } catch {
        throw fail(`${key} : date ISO 8601 invalide`);
      }
    }
  }
  if (patch.deadlineOrigin !== undefined) {
    if (!['declared', 'estimated', 'confirmed'].includes(patch.deadlineOrigin)) throw fail('Origine corrigée invalide');
    result.deadlineOrigin = patch.deadlineOrigin;
  }
  if (patch.deadlineTimezone !== undefined) {
    const zone = cleanText(patch.deadlineTimezone, 'Fuseau corrigé', 100);
    try {
      new Intl.DateTimeFormat('fr-FR', { timeZone: zone }).format(new Date(0));
    } catch {
      throw fail('Fuseau IANA corrigé invalide');
    }
    result.deadlineTimezone = zone;
  }
  if (!Object.keys(result).some(key => key !== 'comment')) throw fail('Correction vide');
  return result;
}

export function correctAnalysis(db, threadId, patch, { now: nowValue = Date.now() } = {}) {
  const correction = normalizedPatch(patch);
  const base = selectedAnalysis(db, threadId);
  const now = nowIso(nowValue);
  db.exec('BEGIN IMMEDIATE;');
  try {
    let analysisId = base.id;
    if (base.manual === 1) {
      db.prepare(`UPDATE analyses SET one_liner = ?, type = ?, justification = ?, theme = ?,
        importance = ?, deadline_at = ?, deadline_source = ?, deadline_origin = ?,
        deadline_timezone = ?, urgency_estimated_at = ?, needs_revalidation = 0, selected = 1
        WHERE id = ?`).run(
        correction.oneLiner ?? base.one_liner,
        correction.type ?? base.type,
        correction.justification ?? base.justification,
        correction.theme ?? base.theme,
        correction.importance ?? base.importance,
        correction.deadlineAt !== undefined ? correction.deadlineAt : base.deadline_at,
        correction.deadlineSource !== undefined ? correction.deadlineSource : base.deadline_source,
        correction.deadlineOrigin !== undefined ? correction.deadlineOrigin : base.deadline_origin,
        correction.deadlineTimezone !== undefined ? correction.deadlineTimezone : base.deadline_timezone,
        correction.urgencyEstimatedAt !== undefined ? correction.urgencyEstimatedAt : base.urgency_estimated_at,
        base.id,
      );
    } else {
      db.prepare('UPDATE analyses SET selected = 0 WHERE thread_id = ?').run(threadId);
      const result = db.prepare(`INSERT INTO analyses
        (thread_id, message_id, legacy_key, one_liner, type, confidence, justification, theme,
         importance, proposed_labels_json, deadline_at, deadline_source, deadline_origin,
         deadline_timezone, urgency_estimated_at, source_version, analysis_version,
         needs_revalidation, manual, selected, created_at, phishing_json)
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, ?, ?)`).run(
        threadId,
        base.message_id,
        correction.oneLiner ?? base.one_liner,
        correction.type ?? base.type,
        null,
        correction.justification ?? base.justification,
        correction.theme ?? base.theme,
        correction.importance ?? base.importance,
        base.proposed_labels_json,
        correction.deadlineAt !== undefined ? correction.deadlineAt : base.deadline_at,
        correction.deadlineSource !== undefined ? correction.deadlineSource : base.deadline_source,
        correction.deadlineOrigin !== undefined ? correction.deadlineOrigin : base.deadline_origin,
        correction.deadlineTimezone !== undefined ? correction.deadlineTimezone : base.deadline_timezone,
        correction.urgencyEstimatedAt !== undefined ? correction.urgencyEstimatedAt : base.urgency_estimated_at,
        base.source_version,
        base.analysis_version,
        now,
        base.phishing_json,
      );
      analysisId = Number(result.lastInsertRowid);
    }
    db.prepare('UPDATE conversations SET needs_revalidation = 0 WHERE thread_id = ?').run(threadId);
    insertEvent(db, threadId, analysisId, 'correction', {
      before: {
        oneLiner: base.one_liner,
        type: base.type,
        theme: base.theme,
        importance: base.importance,
        deadlineAt: base.deadline_at,
      },
      patch: correction,
      sourceVersion: base.source_version,
      analysisVersion: base.analysis_version,
    }, now);
    db.exec('COMMIT;');
    return db.prepare('SELECT * FROM analyses WHERE id = ?').get(analysisId);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function listRexEvents(db, threadId) {
  return db.prepare('SELECT * FROM rex_events WHERE thread_id = ? ORDER BY created_at, id').all(threadId).map(row => ({
    ...row,
    payload: parseJson(row.payload_json, {}),
  }));
}

export function createRexReport(db, threadId, {
  now: nowValue = Date.now(), periodStart = null, periodEnd = null, reason = '', actions = [], changes = [],
} = {}) {
  const now = nowIso(nowValue);
  const start = periodStart ? toUtcIso(periodStart) : null;
  const end = periodEnd ? toUtcIso(periodEnd) : now;
  if (start && Date.parse(end) <= Date.parse(start)) throw fail('Période REX invalide');
  cleanText(reason, 'Motif du rapport REX', 2000);
  if (!Array.isArray(actions) || actions.length > 50) throw fail('Actions REX invalides');
  const normalizedActions = actions.map(action => {
    if (action?.action !== 'validate_label_mapping' || !Number.isSafeInteger(action.mappingId)) {
      throw fail('Action REX non autorisée');
    }
    const mapping = db.prepare('SELECT id FROM label_mappings WHERE id = ?').get(action.mappingId);
    if (!mapping) throw fail('Mapping REX introuvable', 404);
    return { action: action.action, mappingId: action.mappingId };
  });
  if (!Array.isArray(changes) || changes.length > 50) throw fail('Changements REX invalides');
  const normalizedChanges = changes.map(change => {
    if (!change || typeof change !== 'object' || Array.isArray(change)) throw fail('Changement REX invalide');
    for (const key of Object.keys(change)) {
      if (!['target', 'key', 'currentValue', 'proposedValue', 'justification'].includes(key)) {
        throw fail(`Champ de changement REX interdit : ${key}`);
      }
    }
    if (!['skill_rule', 'skill_prompt', 'local_setting'].includes(change.target)) throw fail('Cible REX invalide');
    if (typeof change.key === 'string' && change.key.trim() === '') throw fail('Clé du changement REX requise');
    if (typeof change.proposedValue === 'string' && change.proposedValue.length === 0) throw fail('Valeur proposée REX requise');
    return {
      target: change.target,
      key: cleanText(change.key, 'Clé du changement REX', 200),
      currentValue: change.currentValue == null ? null : cleanText(change.currentValue, 'Valeur actuelle REX', 5000),
      proposedValue: cleanText(change.proposedValue, 'Valeur proposée REX', 5000),
      justification: cleanText(change.justification, 'Justification REX', 2000),
    };
  });
  const events = db.prepare(`SELECT event_type, COUNT(*) AS count FROM rex_events
    WHERE thread_id = ? AND (? IS NULL OR created_at >= ?) AND created_at <= ?
    GROUP BY event_type ORDER BY event_type`).all(threadId, start, start, end);
  const payload = {
    threadId,
    periodStart: start,
    periodEnd: end,
    reason,
    events,
    actions: normalizedActions,
    changes: normalizedChanges,
    skillModified: false,
  };
  const result = db.prepare(`INSERT INTO rex_reports
    (thread_id, payload_json, status, created_at, updated_at)
    VALUES (?, ?, 'proposed', ?, ?)`).run(threadId, JSON.stringify(payload), now, now);
  return getRexReport(db, Number(result.lastInsertRowid));
}

export function getRexReport(db, id) {
  const row = db.prepare('SELECT * FROM rex_reports WHERE id = ?').get(id);
  if (!row) throw fail('Rapport REX introuvable', 404);
  return { ...row, payload: parseJson(row.payload_json, {}) };
}

export function listRexReports(db, threadId) {
  return db.prepare('SELECT * FROM rex_reports WHERE thread_id = ? ORDER BY id DESC').all(threadId).map(row => ({
    ...row,
    payload: parseJson(row.payload_json, {}),
  }));
}

export function applyRexReport(db, id, { now: nowValue = Date.now(), confirmed = false } = {}) {
  if (confirmed !== true) throw fail('Application REX non confirmée', 409);
  const report = getRexReport(db, id);
  if (report.status !== 'proposed') throw fail(`Rapport REX non applicable : ${report.status}`, 409);
  const now = nowIso(nowValue);
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const action of report.payload.actions ?? []) {
      if (action.action !== 'validate_label_mapping') throw fail('Action REX non autorisée');
      db.prepare(`UPDATE label_mappings SET status = 'active', needs_validation = 0
        WHERE id = ?`).run(action.mappingId);
    }
    db.prepare("UPDATE rex_reports SET status = 'accepted', updated_at = ?, decided_at = ? WHERE id = ?").run(now, now, id);
    db.exec('COMMIT;');
    return getRexReport(db, id);
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

export function cancelRexReport(db, id, { now: nowValue = Date.now() } = {}) {
  const report = getRexReport(db, id);
  if (report.status !== 'proposed') throw fail(`Rapport REX non annulable : ${report.status}`, 409);
  const now = nowIso(nowValue);
  db.prepare("UPDATE rex_reports SET status = 'cancelled', updated_at = ?, decided_at = ? WHERE id = ?").run(now, now, id);
  return getRexReport(db, id);
}

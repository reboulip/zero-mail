import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { htmlToText, sanitizeHtml } from '../app/src/sanitize.mjs';
import { deriveLocalAnalysis } from '../app/src/local-analysis.mjs';
import { readSettings } from '../app/src/settings.mjs';
import { utcToZonedDateTime, zonedDateTimeToUtc } from '../app/src/timezone.mjs';
import { openDb, DEFAULT_DB_PATH } from './db.mjs';
import { toUtcIso } from './migration.mjs';
import { evaluateRetention } from './retention.mjs';

const DAY = 86_400_000;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const REQUEST_TYPES = new Set(['ingestion', 'reanalysis', 'attachment', 'calendar']);
const TYPES = new Set(['alire', 'action', 'reponse', 'inclassable']);
const IMPORTANCE = new Set(['haute', 'moyenne', 'basse']);
const ORIGINS = new Set(['declared', 'estimated', 'confirmed']);
const MIME_TYPES = new Set(['text/plain', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseJson(value, fallback = null) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function text(value, name, { required = false, max = 1000 } = {}) {
  if (value === null || value === undefined) {
    if (required) throw fail(`${name} requis`);
    return null;
  }
  if (typeof value !== 'string' || (required && value.trim() === '') || value.length > max) {
    throw fail(`${name} invalide`);
  }
  return value;
}

function date(value, name, { required = false } = {}) {
  if (value === null || value === undefined || value === '') {
    if (required) throw fail(`${name} requise`);
    return null;
  }
  try {
    return toUtcIso(value);
  } catch {
    throw fail(`${name} : date ISO 8601 avec fuseau invalide`);
  }
}

function boolean(value, name, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'boolean' && value !== 0 && value !== 1) throw fail(`${name} booléen invalide`);
  return Boolean(value);
}

function assertKeys(value, allowed, label) {
  if (!isObject(value)) throw fail(`${label} : objet requis`);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw fail(`${label} : champ interdit ${key}`);
  }
}

function utcNow(now) {
  return toUtcIso(new Date(now));
}

function cleanError(error) {
  return String(error?.message ?? error)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+/gi, '[email masqué]')
    .slice(0, 300);
}

function validateTimeZone(value) {
  const zone = text(value, 'timeZone', { required: true, max: 100 });
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: zone }).format(new Date(0));
  } catch {
    throw fail(`Fuseau IANA invalide : ${zone}`);
  }
  return zone;
}

function normalizeAttachment(value) {
  assertKeys(value, new Set(['id', 'name', 'mime', 'size', 'risk']), 'Pièce jointe');
  const name = text(value.name, 'Nom de pièce jointe', { required: true, max: 255 });
  const mime = text(value.mime, 'Type MIME', { required: true, max: 100 });
  if (!Number.isSafeInteger(value.size) || value.size < 0) throw fail('Taille de pièce jointe invalide');
  return {
    ...(value.id !== undefined ? { id: text(value.id, 'Identifiant de pièce jointe', { required: true, max: 200 }) } : {}),
    name,
    mime,
    size: value.size,
    risk: text(value.risk, 'Risque de pièce jointe', { max: 100 }) ?? 'non évalué',
  };
}

function normalizeAuthentication(value) {
  if (value === null || value === undefined) return null;
  assertKeys(value, new Set(['spf', 'dkim', 'dmarc']), 'Authentification du message');
  const result = {};
  for (const key of ['spf', 'dkim', 'dmarc']) {
    if (value[key] === null || value[key] === undefined) continue;
    if (!['pass', 'fail', 'unknown'].includes(value[key])) throw fail(`Résultat ${key} invalide`);
    result[key] = value[key];
  }
  return result;
}

function normalizeMessage(value) {
  assertKeys(value, new Set([
    'id', 'sender', 'subject', 'date', 'unread', 'fromMe', 'snippet', 'contentText', 'contentHtml',
    'attachments', 'sourceFingerprint', 'replyTo', 'authentication',
  ]), 'Message');
  const attachments = value.attachments ?? [];
  if (!Array.isArray(attachments) || attachments.length > 50) throw fail('Liste de pièces jointes invalide');
  return {
    id: text(value.id, 'Identifiant de message', { required: true, max: 200 }),
    sender: text(value.sender, 'Expéditeur', { required: true, max: 1000 }),
    subject: text(value.subject, 'Objet', { required: true, max: 1000 }),
    date: date(value.date, 'Date du message', { required: true }),
    unread: boolean(value.unread, 'Statut lu', true) ? 1 : 0,
    fromMe: boolean(value.fromMe, 'Message envoyé par l’utilisateur', false) ? 1 : 0,
    snippet: text(value.snippet, 'Extrait', { max: 10_000 }),
    contentText: text(value.contentText, 'Contenu texte', { max: 200_000 }),
    contentHtml: text(value.contentHtml, 'Contenu HTML', { max: 500_000 }),
    attachments: attachments.map(normalizeAttachment),
    sourceFingerprint: text(value.sourceFingerprint, 'Empreinte source', { max: 200 }),
    replyTo: text(value.replyTo, 'Reply-To', { max: 1000 }),
    authentication: normalizeAuthentication(value.authentication),
  };
}

function normalizeCalendarSuggestion(value) {
  if (value === null || value === undefined) return null;
  assertKeys(value, new Set([
    'durationMinutes', 'windowStart', 'windowEnd', 'location', 'timeZone', 'justification',
  ]), 'Suggestion Calendar');
  const durationMinutes = value.durationMinutes;
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 30 || durationMinutes > 10_080) {
    throw fail('Durée de suggestion Calendar invalide');
  }
  const windowStart = date(value.windowStart, 'Début de suggestion Calendar', { required: true });
  const windowEnd = date(value.windowEnd, 'Fin de suggestion Calendar', { required: true });
  if (Date.parse(windowEnd) <= Date.parse(windowStart)) throw fail('Fenêtre de suggestion Calendar invalide');
  return {
    durationMinutes,
    windowStart,
    windowEnd,
    location: text(value.location, 'Lieu de suggestion Calendar', { required: true, max: 200 }),
    timeZone: validateTimeZone(value.timeZone),
    justification: text(value.justification, 'Justification Calendar', { required: true, max: 2000 }),
  };
}

function normalizeAnalysis(value) {
  if (value === null || value === undefined) return null;
  assertKeys(value, new Set([
    'oneLiner', 'type', 'confidence', 'justification', 'theme', 'importance', 'deadlineAt',
    'deadlineSource', 'deadlineOrigin', 'deadlineTimezone', 'deadlineRelative', 'urgencyEstimatedAt',
    'proposedLabels', 'suggestedDraft', 'phishing', 'calendarSuggestion',
  ]), 'Analyse');
  if (value.type !== null && value.type !== undefined && !TYPES.has(value.type)) throw fail('Type de conversation invalide');
  if (value.importance !== null && value.importance !== undefined && !IMPORTANCE.has(value.importance)) {
    throw fail('Importance invalide');
  }
  if (value.confidence !== null && value.confidence !== undefined
    && (typeof value.confidence !== 'number' || !Number.isFinite(value.confidence)
      || value.confidence < 0 || value.confidence > 1)) {
    throw fail('Confiance invalide');
  }
  if (value.deadlineOrigin !== null && value.deadlineOrigin !== undefined && !ORIGINS.has(value.deadlineOrigin)) {
    throw fail('Origine d’échéance invalide');
  }
  const proposedLabels = value.proposedLabels ?? [];
  if (!Array.isArray(proposedLabels)) throw fail('Labels proposés invalides');
  const labels = proposedLabels.map(label => {
    assertKeys(label, new Set(['name', 'kind', 'value', 'labelId']), 'Label proposé');
    const kind = label.kind ?? 'unknown';
    if (!['unknown', 'type', 'theme', 'reply'].includes(kind)) throw fail('Type de mapping invalide');
    return {
      name: text(label.name, 'Nom de label', { required: true, max: 255 }),
      kind,
      value: text(label.value, 'Valeur de mapping', { required: true, max: 255 }),
      labelId: text(label.labelId, 'Identifiant de label', { max: 200 }),
    };
  });
  let phishing = null;
  if (value.phishing !== null && value.phishing !== undefined) {
    assertKeys(value.phishing, new Set(['status', 'motifs', 'authentication']), 'Analyse de phishing');
    if (!['suspect', 'indeterminate'].includes(value.phishing.status)) throw fail('Statut de phishing invalide');
    if (!Array.isArray(value.phishing.motifs) || value.phishing.motifs.some(motif => typeof motif !== 'string')) {
      throw fail('Motifs de phishing invalides');
    }
    phishing = {
      status: value.phishing.status,
      motifs: value.phishing.motifs.map(motif => text(motif, 'Motif de phishing', { max: 500 })),
      authentication: normalizeAuthentication(value.phishing.authentication),
    };
  }
  return {
    oneLiner: text(value.oneLiner, 'One-liner', { max: 2000 }),
    type: value.type ?? null,
    confidence: value.confidence ?? null,
    justification: text(value.justification, 'Justification', { max: 5000 }),
    theme: text(value.theme, 'Thème', { max: 255 }),
    importance: value.importance ?? null,
    deadlineAt: date(value.deadlineAt, 'Échéance'),
    deadlineSource: text(value.deadlineSource, 'Source de l’échéance', { max: 1000 }),
    deadlineOrigin: value.deadlineOrigin ?? null,
    deadlineTimezone: value.deadlineTimezone ? validateTimeZone(value.deadlineTimezone) : null,
    deadlineRelative: boolean(value.deadlineRelative, 'Échéance relative', false) ? 1 : 0,
    urgencyEstimatedAt: date(value.urgencyEstimatedAt, 'Urgence estimée'),
    proposedLabels: labels,
    suggestedDraft: text(value.suggestedDraft, 'Brouillon suggéré', { max: 100_000 }),
    phishing,
    calendarSuggestion: normalizeCalendarSuggestion(value.calendarSuggestion),
  };
}

function normalizeRemoteLabels(value) {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length > 500) throw fail('Labels distants invalides');
  return value.map(label => {
    assertKeys(label, new Set(['id', 'name']), 'Label distant');
    return {
      id: text(label.id, 'Identifiant de label distant', { required: true, max: 200 }),
      name: text(label.name, 'Nom de label distant', { required: true, max: 255 }),
    };
  });
}

function normalizeConversation(value, envelope, { localAnalysis = false } = {}) {
  assertKeys(value, new Set([
    'threadId', 'sourceVersion', 'inbox', 'inboxSince', 'lastSyncedAt', 'messages', 'analysis', 'remoteLabels',
  ]), 'Conversation');
  const messages = value.messages ?? [];
  if (!Array.isArray(messages) || messages.length > 500) throw fail('Liste de messages invalide');
  const normalizedMessages = messages.map(normalizeMessage);
  const analysis = normalizeAnalysis(value.analysis)
    ?? (localAnalysis ? deriveLocalAnalysis(normalizedMessages, { timeZone: envelope.timeZone }) : null);
  return {
    threadId: text(value.threadId, 'Identifiant de thread', { required: true, max: 200 }),
    sourceVersion: text(value.sourceVersion, 'Version source', { required: true, max: 200 }),
    inbox: boolean(value.inbox, 'Présence inbox'),
    inboxSince: date(value.inboxSince, 'Début du séjour inbox'),
    lastSyncedAt: date(value.lastSyncedAt, 'Dernière synchronisation'),
    messages: normalizedMessages,
    analysis,
    remoteLabels: normalizeRemoteLabels(value.remoteLabels),
    analysisVersion: envelope.analysisVersion,
  };
}

function validateEnvelope(payload) {
  if (!isObject(payload)) throw fail('Export d’ingestion : objet requis');
  assertKeys(payload, new Set([
    'generatedAt', 'timeZone', 'source', 'analysisVersion', 'inboxThreadIds', 'conversations',
  ]), 'Export');
  const analysisVersion = text(payload.analysisVersion, 'Version d’analyse', { required: true, max: 200 });
  if (!Array.isArray(payload.conversations) || payload.conversations.length > 1000) {
    throw fail('Liste de conversations invalide');
  }
  const inboxThreadIds = payload.inboxThreadIds ?? null;
  if (inboxThreadIds !== null && (!Array.isArray(inboxThreadIds)
    || inboxThreadIds.some(id => typeof id !== 'string' || id.length === 0 || id.length > 200))) {
    throw fail('Liste inbox invalide');
  }
  return {
    generatedAt: date(payload.generatedAt, 'Date de génération'),
    timeZone: payload.timeZone ? validateTimeZone(payload.timeZone) : 'Europe/Paris',
    source: text(payload.source, 'Source', { max: 100 }) ?? 'unknown',
    analysisVersion,
    inboxThreadIds: inboxThreadIds ? [...new Set(inboxThreadIds)] : null,
    conversations: payload.conversations,
  };
}

function metaValue(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

function setMeta(db, key, value) {
  db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

function analysisForStorage(db, analysis) {
  const threshold = Number(metaValue(db, 'classification_min_confidence') ?? 0.5);
  const belowThreshold = analysis.confidence !== null && analysis.confidence < threshold;
  return {
    ...analysis,
    type: belowThreshold ? 'inclassable' : analysis.type,
    justification: belowThreshold
      ? `${analysis.justification ?? ''} Confiance inférieure au seuil : ventilation humaine requise.`.trim()
      : analysis.justification,
  };
}

function calendarSignature(value) {
  if (value === null || value === undefined) return null;
  const suggestion = typeof value === 'string' ? parseJson(value, null) : value;
  if (!suggestion) return null;
  return JSON.stringify([
    suggestion.durationMinutes, suggestion.windowStart, suggestion.windowEnd,
    suggestion.location, suggestion.timeZone, suggestion.justification,
  ]);
}

function analysisSignature(analysis) {
  const labels = typeof analysis.proposedLabels === 'string'
    ? analysis.proposedLabels
    : JSON.stringify(analysis.proposedLabels ?? []);
  const phishing = typeof analysis.phishing === 'string'
    ? analysis.phishing
    : analysis.phishing == null ? null : JSON.stringify(analysis.phishing);
  const calendarSuggestion = calendarSignature(analysis.calendarSuggestion);
  return JSON.stringify([
    analysis.oneLiner, analysis.type, analysis.confidence ?? null, analysis.justification,
    analysis.theme, analysis.importance, labels, analysis.deadlineAt, analysis.deadlineSource,
    analysis.deadlineOrigin, analysis.deadlineTimezone, analysis.deadlineRelative ? 1 : 0,
    analysis.urgencyEstimatedAt, phishing, calendarSuggestion,
  ]);
}

function storedAnalysisSignature(row) {
  return analysisSignature({
    oneLiner: row.one_liner,
    type: row.type,
    confidence: row.confidence,
    justification: row.justification,
    theme: row.theme,
    importance: row.importance,
    proposedLabels: row.proposed_labels_json,
    deadlineAt: row.deadline_at,
    deadlineSource: row.deadline_source,
    deadlineOrigin: row.deadline_origin,
    deadlineTimezone: row.deadline_timezone,
    deadlineRelative: row.deadline_relative,
    urgencyEstimatedAt: row.urgency_estimated_at,
    phishing: row.phishing_json,
    calendarSuggestion: row.calendar_suggestion_json,
  });
}

function currentAnalysisCache(db, conversation) {
  if (!conversation.analysis) {
    return db.prepare(`SELECT 1 AS present FROM analyses
      WHERE thread_id = ? AND source_version = ? AND analysis_version = ? AND needs_revalidation = 0
      LIMIT 1`).get(conversation.threadId, conversation.sourceVersion, conversation.analysisVersion);
  }
  const signature = analysisSignature(analysisForStorage(db, conversation.analysis));
  const rows = db.prepare(`SELECT a.*, c.calendar_suggestion_json FROM analyses a
    JOIN conversations c ON c.thread_id = a.thread_id
    WHERE a.thread_id = ? AND a.source_version = ? AND a.analysis_version = ?`).all(
    conversation.threadId, conversation.sourceVersion, conversation.analysisVersion,
  );
  return rows.find(row => storedAnalysisSignature(row) === signature) ?? null;
}

function ingestAnalysis(db, conversation, now) {
  const analysis = conversation.analysis;
  if (!analysis) return { added: 0, conflict: false };
  const normalized = analysisForStorage(db, analysis);
  const signature = analysisSignature(normalized);
  const duplicates = db.prepare(`SELECT a.*, c.calendar_suggestion_json FROM analyses a
    JOIN conversations c ON c.thread_id = a.thread_id
    WHERE a.thread_id = ? AND a.source_version = ? AND a.analysis_version = ?`).all(
    conversation.threadId, conversation.sourceVersion, conversation.analysisVersion,
  );
  const conflict = duplicates.some(row => storedAnalysisSignature(row) !== signature);
  if (conflict) {
    db.prepare(`UPDATE analyses SET selected = 0, needs_revalidation = 1
      WHERE thread_id = ? AND source_version = ? AND analysis_version = ?`).run(
      conversation.threadId, conversation.sourceVersion, conversation.analysisVersion,
    );
  }
  const manual = db.prepare('SELECT id FROM analyses WHERE thread_id = ? AND manual = 1 AND selected = 1').get(conversation.threadId);
  const selected = !conflict && !manual ? 1 : 0;
  if (selected) {
    db.prepare('UPDATE analyses SET selected = 0 WHERE thread_id = ? AND manual = 0').run(conversation.threadId);
  }
  const insert = db.prepare(`INSERT INTO analyses
    (thread_id, message_id, legacy_key, one_liner, type, confidence, justification, theme,
     importance, proposed_labels_json, deadline_at, deadline_source, deadline_origin,
     deadline_timezone, deadline_relative, urgency_estimated_at, source_version, analysis_version,
     needs_revalidation, manual, selected, created_at, phishing_json)
    VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`);
  const latestMessage = [...conversation.messages].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  insert.run(
    conversation.threadId,
    latestMessage?.id ?? null,
    analysis.oneLiner,
    normalized.type,
    analysis.confidence,
    normalized.justification,
    analysis.theme,
    analysis.importance,
    JSON.stringify(analysis.proposedLabels),
    analysis.deadlineAt,
    analysis.deadlineSource,
    analysis.deadlineOrigin,
    analysis.deadlineTimezone,
    analysis.deadlineRelative ? 1 : 0,
    analysis.urgencyEstimatedAt,
    conversation.sourceVersion,
    conversation.analysisVersion,
    conflict ? 1 : 0,
    selected,
    now,
    analysis.phishing ? JSON.stringify(analysis.phishing) : null,
  );
  for (const label of analysis.proposedLabels) {
    if (label.labelId) {
      db.prepare('INSERT OR IGNORE INTO labels (id, name) VALUES (?, ?)').run(label.labelId, label.name);
    }
    const existing = db.prepare(`SELECT id FROM label_mappings
      WHERE label_name = ? AND kind = ? AND value = ? LIMIT 1`).get(label.name, label.kind, label.value);
    if (!existing) {
      db.prepare(`INSERT INTO label_mappings
        (legacy_key, label_id, label_name, kind, value, status, needs_validation, created_at)
        VALUES (NULL, ?, ?, ?, ?, 'pending', 1, ?)`).run(
        label.labelId, label.name, label.kind, label.value, now,
      );
    }
  }
  return { added: 1, conflict };
}

function reconcileObservedLabels(db, conversation, now) {
  if (conversation.remoteLabels === null) return 0;
  const selected = db.prepare(`SELECT proposed_labels_json FROM analyses
    WHERE thread_id = ? AND selected = 1 ORDER BY id DESC LIMIT 1`).get(conversation.threadId);
  if (!selected) return 0;
  const proposed = parseJson(selected.proposed_labels_json, []);
  let opened = 0;
  for (const label of proposed) {
    if (!label.labelId) continue;
    const mapping = db.prepare(`SELECT * FROM label_mappings
      WHERE label_id = ? AND label_name = ? ORDER BY id LIMIT 1`).get(label.labelId, label.name);
    if (!mapping) continue;
    const remote = conversation.remoteLabels.find(candidate => candidate.id === mapping.label_id);
    const kind = !remote ? 'missing_remote' : remote.name !== mapping.label_name ? 'different_remote' : null;
    if (kind) {
      const existing = db.prepare(`SELECT id FROM sync_gaps
        WHERE thread_id = ? AND mapping_id = ? AND kind = ?`).get(conversation.threadId, mapping.id, kind);
      if (existing) {
        db.prepare(`UPDATE sync_gaps SET status = 'open', detected_at = ?, resolved_at = NULL
          WHERE id = ?`).run(now, existing.id);
      } else {
        db.prepare(`INSERT INTO sync_gaps
          (thread_id, mapping_id, kind, status, detected_at)
          VALUES (?, ?, ?, 'open', ?)`).run(conversation.threadId, mapping.id, kind, now);
      }
      opened += 1;
    } else {
      db.prepare(`UPDATE sync_gaps SET status = 'resolved', resolved_at = ?
        WHERE thread_id = ? AND mapping_id = ? AND status = 'open'`).run(now, conversation.threadId, mapping.id);
    }
  }
  return opened;
}

function ingestConversation(db, conversation, now, { allowDraft = false } = {}) {
  const existing = db.prepare('SELECT * FROM conversations WHERE thread_id = ?').get(conversation.threadId);
  const cacheHit = Boolean(
    existing && existing.source_version === conversation.sourceVersion && currentAnalysisCache(db, conversation),
  );
  const sourceChanged = !existing || existing.source_version !== conversation.sourceVersion;
  const previousSuggestion = parseJson(existing?.calendar_suggestion_json, null);
  const suggestedCalendar = conversation.analysis?.calendarSuggestion;
  const calendarSuggestion = suggestedCalendar ? {
    ...suggestedCalendar,
    sourceVersion: conversation.sourceVersion,
    analysisVersion: conversation.analysisVersion,
    needsRevalidation: 0,
    status: 'proposed',
  } : previousSuggestion ? {
    ...previousSuggestion,
    needsRevalidation: sourceChanged ? 1 : previousSuggestion.needsRevalidation ?? 0,
    status: sourceChanged ? 'revalidate' : previousSuggestion.status ?? 'proposed',
  } : null;
  const remoteLabels = conversation.remoteLabels === null
    ? existing?.remote_labels_json ?? '[]'
    : JSON.stringify(conversation.remoteLabels);
  const messageDates = conversation.messages.map(message => message.date).filter(Boolean).sort();
  const inbox = conversation.inbox === null
    ? existing?.inbox ?? null
    : conversation.inbox ? 1 : 0;
  const returnedToInbox = existing?.inbox === 0 && inbox === 1 && !conversation.inboxSince;
  const inboxSince = conversation.inboxSince
    ?? (returnedToInbox ? now : existing?.inbox_since ?? null);
  const inboxSinceEstimated = conversation.inboxSince
    ? 0
    : returnedToInbox ? 1 : existing?.inbox_since_estimated ?? 1;
  const archivedAt = inbox === 0
    ? existing?.inbox === 0 ? existing.archived_at ?? now : now
    : inbox === 1 ? null : existing?.archived_at ?? null;
  db.prepare(`INSERT INTO conversations
    (thread_id, inbox, inbox_since, inbox_since_estimated, source_version, last_message_at,
     last_synced_at, needs_revalidation, last_error_json, archived_at, remote_labels_json,
     calendar_suggestion_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
    ON CONFLICT(thread_id) DO UPDATE SET inbox = excluded.inbox,
      inbox_since = excluded.inbox_since, inbox_since_estimated = excluded.inbox_since_estimated,
      source_version = excluded.source_version, last_message_at = excluded.last_message_at,
      last_synced_at = excluded.last_synced_at, needs_revalidation = excluded.needs_revalidation,
      last_error_json = NULL, archived_at = excluded.archived_at,
      remote_labels_json = excluded.remote_labels_json,
      calendar_suggestion_json = excluded.calendar_suggestion_json`).run(
    conversation.threadId,
    inbox,
    inboxSince,
    inboxSinceEstimated,
    conversation.sourceVersion,
    messageDates.at(-1) ?? existing?.last_message_at ?? null,
    now,
    sourceChanged ? 1 : existing?.needs_revalidation ?? 1,
    archivedAt,
    remoteLabels,
    calendarSuggestion ? JSON.stringify(calendarSuggestion) : null,
  );

  const upsertMessage = db.prepare(`INSERT INTO messages
    (id, thread_id, sender, subject, date, unread, from_me, snippet, content_text,
     content_html_sanitized, attachments_json, source_fingerprint, source_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET thread_id = excluded.thread_id, sender = excluded.sender,
      subject = excluded.subject, date = excluded.date, unread = excluded.unread,
      from_me = excluded.from_me, snippet = excluded.snippet, content_text = excluded.content_text,
      content_html_sanitized = excluded.content_html_sanitized,
      attachments_json = excluded.attachments_json, source_fingerprint = excluded.source_fingerprint,
      source_version = excluded.source_version`);
  for (const message of conversation.messages) {
    upsertMessage.run(
      message.id,
      conversation.threadId,
      message.sender,
      message.subject,
      message.date,
      message.unread,
      message.fromMe,
      message.snippet,
      message.contentText ?? (message.contentHtml ? htmlToText(message.contentHtml) : null),
      message.contentHtml ? sanitizeHtml(message.contentHtml) : null,
      JSON.stringify(message.attachments),
      message.sourceFingerprint,
      conversation.sourceVersion,
    );
  }

  if (cacheHit) return { unchanged: true, added: 0, conflict: false };

  if (sourceChanged) {
    db.prepare('UPDATE analyses SET needs_revalidation = 1 WHERE thread_id = ?').run(conversation.threadId);
    db.prepare('UPDATE drafts SET needs_revalidation = 1 WHERE thread_id = ?').run(conversation.threadId);
    db.prepare('UPDATE tasks SET needs_revalidation = 1 WHERE thread_id = ?').run(conversation.threadId);
    db.prepare("UPDATE proposed_slots SET needs_revalidation = 1, status = 'revalidate' WHERE thread_id = ?").run(conversation.threadId);
  } else {
    db.prepare(`UPDATE analyses SET needs_revalidation = 1
      WHERE thread_id = ? AND analysis_version <> ? AND manual = 0`).run(
      conversation.threadId, conversation.analysisVersion,
    );
  }

  const analysisResult = ingestAnalysis(db, conversation, now);
  const syncGaps = reconcileObservedLabels(db, conversation, now);
  if (allowDraft && conversation.analysis?.suggestedDraft) {
    const latestMessage = [...conversation.messages].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
    db.prepare(`INSERT INTO drafts
      (thread_id, message_id, legacy_key, content_text, remote_id, source_version, status,
       needs_revalidation, created_at, updated_at)
      VALUES (?, ?, NULL, ?, NULL, ?, 'candidate', 0, ?, ?)`).run(
      conversation.threadId,
      latestMessage?.id ?? null,
      conversation.analysis.suggestedDraft,
      conversation.sourceVersion,
      now,
      now,
    );
  }
  if (analysisResult.conflict || (sourceChanged && !conversation.analysis)) {
    db.prepare('UPDATE conversations SET needs_revalidation = 1 WHERE thread_id = ?').run(conversation.threadId);
  } else if (!sourceChanged) {
    db.prepare('UPDATE conversations SET needs_revalidation = 0 WHERE thread_id = ?').run(conversation.threadId);
  }
  return { unchanged: false, ...analysisResult, syncGaps };
}

export function ingestMailData(db, payload, {
  now: nowValue = Date.now(), allowDraft = false, localAnalysis = false, updateGlobalSync = true,
} = {}) {
  const envelope = validateEnvelope(payload);
  const now = utcNow(nowValue);
  const report = {
    received: envelope.conversations.length, unchanged: 0, updated: 0, archived: 0,
    analysesAdded: 0, syncGaps: 0, errors: [],
  };
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const raw of envelope.conversations) {
      const threadId = isObject(raw) && typeof raw.threadId === 'string' ? raw.threadId : 'inconnu';
      try {
        const conversation = normalizeConversation(raw, envelope, { localAnalysis });
        const result = ingestConversation(db, conversation, now, { allowDraft });
        if (result.unchanged) report.unchanged += 1;
        else report.updated += 1;
        report.analysesAdded += result.added;
        report.syncGaps += result.syncGaps ?? 0;
      } catch (error) {
        report.errors.push({ threadId, message: cleanError(error) });
        db.prepare('UPDATE conversations SET last_error_json = ? WHERE thread_id = ?').run(
          JSON.stringify({ message: cleanError(error), at: now }), threadId,
        );
      }
    }

    if (envelope.inboxThreadIds) {
      const active = new Set(envelope.inboxThreadIds);
      const locals = db.prepare('SELECT thread_id FROM conversations WHERE inbox = 1 OR inbox IS NULL').all();
      for (const row of locals) {
        if (active.has(row.thread_id)) continue;
        db.prepare(`UPDATE conversations SET inbox = 0, last_error_json = NULL,
          archived_at = CASE WHEN inbox = 0 THEN archived_at ELSE ? END WHERE thread_id = ?`).run(now, row.thread_id);
        report.archived += 1;
      }
    }
    if (report.errors.length === 0) {
      if (updateGlobalSync && envelope.inboxThreadIds !== null) {
        setMeta(db, 'last_successful_sync', now);
        db.prepare("DELETE FROM meta WHERE key = 'last_sync_error'").run();
      }
      setMeta(db, 'analysis_version', envelope.analysisVersion);
    } else {
      setMeta(db, 'last_sync_error', JSON.stringify({ at: now, conversations: report.errors.length }));
    }
    db.exec('COMMIT;');
    return report;
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

function assertSafeScope(value, depth = 0) {
  if (depth > 8) throw fail('Périmètre de demande trop imbriqué');
  if (Array.isArray(value)) {
    if (value.length > 100) throw fail('Périmètre de demande trop volumineux');
    for (const item of value) assertSafeScope(item, depth + 1);
    return;
  }
  if (!isObject(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (/token|secret|password|authorization|cookie|contentBase64/i.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) {
      throw fail(`Champ sensible interdit dans la demande : ${key}`);
    }
    assertSafeScope(item, depth + 1);
  }
}

export function createRequest(db, type, scope, { now: nowValue = Date.now(), confirm = false } = {}) {
  if (!REQUEST_TYPES.has(type)) throw fail(`Type de demande non activé : ${type}`);
  if (!isObject(scope)) throw fail('Périmètre de demande invalide');
  assertSafeScope(scope);
  const now = utcNow(nowValue);
  const status = confirm === true ? 'confirmed' : 'pending';
  const result = db.prepare(`INSERT INTO requests
    (type, scope_json, payload_json, status, created_at, updated_at, confirmed_at)
    VALUES (?, ?, '{}', ?, ?, ?, ?)`).run(
    type, JSON.stringify(scope), status, now, now, status === 'confirmed' ? now : null,
  );
  return getRequest(db, Number(result.lastInsertRowid));
}

export function getRequest(db, id) {
  const row = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  if (!row) throw fail('Demande introuvable', 404);
  return {
    ...row,
    scope: parseJson(row.scope_json, {}),
    payload: parseJson(row.payload_json, {}),
    result: parseJson(row.result_json, {}),
  };
}

export function listRequests(db, { limit = 100, includePayload = false } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw fail('Limite de demandes invalide');
  return db.prepare('SELECT * FROM requests ORDER BY id DESC LIMIT ?').all(limit).map(row => {
    const summary = {
      id: row.id,
      type: row.type,
      scope: parseJson(row.scope_json, {}),
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
      confirmed_at: row.confirmed_at,
      result: parseJson(row.result_json, {}),
    };
    if (!includePayload) return summary;
    return { ...row, ...summary, payload: parseJson(row.payload_json, {}) };
  });
}

function assertProcessable(request) {
  if (!REQUEST_TYPES.has(request.type)) throw fail(`Type de demande non activé : ${request.type}`, 409);
  if (!['confirmed', 'done', 'failed'].includes(request.status)) {
    throw fail(`Demande non confirmée : statut ${request.status}`, 409);
  }
}

function updateRequest(db, id, status, result, now) {
  db.prepare('UPDATE requests SET status = ?, result_json = ?, updated_at = ? WHERE id = ?').run(
    status, JSON.stringify(result), now, id,
  );
}

export async function processRequest(db, id, { payload = {}, now: nowValue = Date.now() } = {}) {
  const request = getRequest(db, id);
  assertProcessable(request);
  const now = utcNow(nowValue);
  let executionPayload = payload;
  if (request.type === 'ingestion' || request.type === 'reanalysis') {
    const sealed = JSON.stringify(request.payload) !== '{}';
    if (sealed) {
      if (Object.keys(payload).length > 0 && JSON.stringify(payload) !== JSON.stringify(request.payload)) {
        throw fail('Charge différente : créer une nouvelle demande confirmée', 409);
      }
      executionPayload = request.payload;
    } else {
      db.prepare('UPDATE requests SET payload_json = ? WHERE id = ?').run(JSON.stringify(payload), id);
      executionPayload = payload;
    }
  }
  updateRequest(db, id, 'in_progress', request.result, now);
  try {
    let result;
    if (request.type === 'ingestion' || request.type === 'reanalysis') {
      result = ingestMailData(db, executionPayload, {
        now: nowValue,
        allowDraft: request.scope.generateDraft === true,
        localAnalysis: request.scope.localAnalysis === true,
        updateGlobalSync: request.type === 'ingestion' && request.scope.full === true,
      });
    } else if (request.type === 'attachment') {
      result = previewAttachment(db, executionPayload.attachment, { request, now: nowValue });
    } else if (request.type === 'calendar') {
      if (Array.isArray(executionPayload.events)) {
        ingestCalendarEvents(db, executionPayload.events, {
          now: nowValue, sourceVersion: executionPayload.sourceVersion ?? 'calendar-input',
        });
      }
      result = processCalendarRequest(db, id, { now: nowValue, request });
    } else {
      throw fail(`Type de demande non activé : ${request.type}`, 409);
    }
    const failed = Array.isArray(result.errors) && result.errors.length > 0;
    if (!failed) result.retention = evaluateRetention(db, { now: nowValue });
    const stored = { ...result };
    delete stored.content;
    delete stored.contentBase64;
    updateRequest(db, id, failed ? 'failed' : 'done', stored, now);
    return result;
  } catch (error) {
    updateRequest(db, id, 'failed', { error: cleanError(error) }, now);
    throw error;
  }
}

export async function processRequestWithStaging(db, id, inputPath, {
  now: nowValue = Date.now(),
  readStaging = path => JSON.parse(readFileSync(path, 'utf8')),
  removeStaging = path => rmSync(path, { force: true }),
} = {}) {
  let result;
  let processingError = null;
  try {
    const payload = inputPath ? readStaging(inputPath) : {};
    result = await processRequest(db, id, { payload, now: nowValue });
  } catch (error) {
    processingError = error;
  }

  const staging = inputPath ? { deleted: false } : null;
  if (staging) {
    try {
      removeStaging(inputPath);
      staging.deleted = true;
    } catch (error) {
      staging.error = cleanError(error);
    }
    try {
      const request = getRequest(db, id);
      updateRequest(db, id, request.status, { ...request.result, staging }, utcNow(nowValue));
    } catch (error) {
      if (!processingError && !staging.error) throw error;
    }
  }

  if (processingError || staging?.error) {
    const messages = [];
    if (processingError) messages.push(cleanError(processingError));
    if (staging?.error) messages.push(`Suppression du staging impossible : ${staging.error}`);
    throw fail(messages.join(' ; '), processingError?.statusCode ?? 500);
  }
  const output = { ...result, ...(staging ? { staging } : {}) };
  delete output.content;
  delete output.contentBase64;
  return output;
}

function decodeBase64(value) {
  const content = text(value, 'Contenu de pièce jointe', { required: true, max: 7_000_000 });
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(content) || content.length % 4 !== 0) {
    throw fail('Encodage base64 invalide');
  }
  return Buffer.from(content, 'base64');
}

function validateAttachmentContent(content, mime) {
  if (content.length === 0) throw fail('Pièce jointe vide ou malformée');
  if (mime === 'text/plain' && (!isUtf8(content) || content.includes(0))) {
    throw fail('Texte UTF-8 malformé ou contenu binaire refuse');
  }
  if (mime === 'image/png' && (content.length < 24
    || content.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
    || content.subarray(12, 16).toString('ascii') !== 'IHDR')) {
    throw fail('PNG malformé');
  }
  if (mime === 'image/jpeg' && (content.length < 4
    || content[0] !== 0xff || content[1] !== 0xd8 || content.at(-2) !== 0xff || content.at(-1) !== 0xd9)) {
    throw fail('JPEG malformé');
  }
  if (mime === 'image/gif' && (content.length < 14
    || !['GIF87a', 'GIF89a'].includes(content.subarray(0, 6).toString('ascii')))) {
    throw fail('GIF malformé');
  }
  if (mime === 'image/webp' && (content.length < 12
    || content.subarray(0, 4).toString('ascii') !== 'RIFF'
    || content.subarray(8, 12).toString('ascii') !== 'WEBP')) {
    throw fail('WebP malformé');
  }
  if (mime === 'application/pdf') {
    const source = content.toString('latin1');
    if (!source.startsWith('%PDF-') || !source.includes('%%EOF')) throw fail('PDF malformé');
    if (/\/(?:JavaScript|JS|OpenAction|EmbeddedFile|Launch|RichMedia|Encrypt)\b/i.test(source)) {
      throw fail('PDF actif, chiffré ou à contenus embarqués refusé');
    }
  }
}

export function previewAttachment(db, attachment, { request, now: nowValue = Date.now() } = {}) {
  if (!request || request.type !== 'attachment') throw fail('Demande d’aperçu invalide', 409);
  assertProcessable(request);
  const settings = readSettings(db);
  if (!settings.attachment_preview) throw fail('Aperçu des pièces jointes désactivé', 403);
  assertKeys(attachment, new Set(['id', 'name', 'mime', 'size', 'contentBase64', 'pdfSafe']), 'Aperçu de pièce jointe');
  const mime = text(attachment.mime, 'Type MIME', { required: true, max: 100 });
  if (!MIME_TYPES.has(mime)) throw fail(`Format de pièce jointe non autorisé : ${mime}`);
  if (!Number.isSafeInteger(attachment.size) || attachment.size <= 0 || attachment.size > MAX_ATTACHMENT_BYTES) {
    throw fail('Taille de pièce jointe supérieure à 5 Mo ou invalide');
  }
  if (mime === 'application/pdf' && attachment.pdfSafe !== true) {
    throw fail('PDF non sûr : rendu avec JavaScript ou contenus embarqués refusé');
  }
  const content = decodeBase64(attachment.contentBase64);
  if (content.length > MAX_ATTACHMENT_BYTES || content.length !== attachment.size) {
    throw fail('Taille réelle de la pièce jointe incohérente');
  }
  validateAttachmentContent(content, mime);
  return {
    id: text(attachment.id, 'Identifiant de pièce jointe', { required: true, max: 200 }),
    name: text(attachment.name, 'Nom de pièce jointe', { required: true, max: 255 }),
    mime,
    size: content.length,
    content,
    temporary: true,
    processedAt: utcNow(nowValue),
  };
}

function normalizeEvent(value) {
  assertKeys(value, new Set(['id', 'title', 'start', 'end', 'location', 'privacy']), 'Événement Calendar');
  const start = date(value.start, 'Début Calendar', { required: true });
  const end = date(value.end, 'Fin Calendar', { required: true });
  if (Date.parse(end) <= Date.parse(start)) throw fail('Fin Calendar antérieure au début');
  const privacy = value.privacy ?? 'unknown';
  if (!['unknown', 'private', 'public'].includes(privacy)) throw fail('Confidentialité Calendar invalide');
  return {
    id: text(value.id, 'Identifiant Calendar', { required: true, max: 200 }),
    title: text(value.title, 'Titre Calendar', { max: 500 }) ?? 'Occupé',
    start,
    end,
    location: text(value.location, 'Lieu Calendar', { max: 500 }),
    privacy,
  };
}

function eventsVersion(db) {
  const events = db.prepare('SELECT id, start, end, privacy FROM calendar_events ORDER BY id').all();
  return createHash('sha256').update(JSON.stringify(events)).digest('hex');
}

export function ingestCalendarEvents(db, events, { now: nowValue = Date.now(), sourceVersion = 'calendar-input' } = {}) {
  if (!Array.isArray(events) || events.length > 5000) throw fail('Liste Calendar invalide');
  const now = utcNow(nowValue);
  const normalized = events.map(normalizeEvent);
  db.exec('BEGIN IMMEDIATE;');
  try {
    const upsert = db.prepare(`INSERT INTO calendar_events
      (id, title, start, end, location, source_version, privacy, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, start = excluded.start,
        end = excluded.end, location = excluded.location, source_version = excluded.source_version,
        privacy = excluded.privacy, updated_at = excluded.updated_at`);
    for (const event of normalized) {
      upsert.run(event.id, event.title, event.start, event.end, event.location, sourceVersion, event.privacy, now);
    }
    const version = eventsVersion(db);
    setMeta(db, 'calendar_events_version', version);
    db.exec('COMMIT;');
    return { received: normalized.length, eventsVersion: version };
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

function calendarScope(request) {
  const scope = request.scope;
  const windowStart = date(scope.windowStart, 'Début de fenêtre', { required: true });
  const windowEnd = date(scope.windowEnd, 'Fin de fenêtre', { required: true });
  if (Date.parse(windowEnd) <= Date.parse(windowStart)) throw fail('Fenêtre Calendar invalide');
  if (Date.parse(windowEnd) - Date.parse(windowStart) > 366 * DAY) throw fail('Fenêtre Calendar trop large');
  const durationMinutes = scope.durationMinutes;
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 30 || durationMinutes > 10_080) {
    throw fail('Durée de créneau invalide');
  }
  return {
    threadId: text(scope.threadId, 'Thread Calendar', { required: true, max: 200 }),
    windowStart,
    windowEnd,
    durationMinutes,
    location: text(scope.location, 'Lieu du créneau', { required: true, max: 200 }),
    timeZone: validateTimeZone(scope.timeZone),
    expiresAt: scope.expiresAt ? date(scope.expiresAt, 'Expiration du créneau') : null,
  };
}

function candidateStarts(scope) {
  const starts = new Map();
  const first = Date.parse(scope.windowStart);
  const last = Date.parse(scope.windowEnd);
  for (let offset = -DAY; offset <= last - first + DAY; offset += DAY) {
    const localDay = utcToZonedDateTime(new Date(first + offset).toISOString(), scope.timeZone).slice(0, 10);
    const hours = scope.durationMinutes >= 1440 ? [0] : [9, 14];
    for (const hour of hours) {
      try {
        const start = zonedDateTimeToUtc(`${localDay}T${String(hour).padStart(2, '0')}:00`, scope.timeZone);
        const end = Date.parse(start) + scope.durationMinutes * 60_000;
        if (Date.parse(start) >= first && end <= last) starts.set(start, new Date(end).toISOString());
      } catch {}
    }
  }
  return [...starts.entries()].sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
}

export function processCalendarRequest(db, id, { now: nowValue = Date.now(), request: providedRequest = null } = {}) {
  const request = providedRequest ?? getRequest(db, id);
  if (request.type !== 'calendar') throw fail('Demande Calendar invalide', 409);
  assertProcessable(request);
  const scope = calendarScope(request);
  const now = utcNow(nowValue);
  const initialExpiration = db.prepare('SELECT expires_at FROM proposed_slots WHERE request_id = ? ORDER BY id LIMIT 1').get(id)?.expires_at;
  const expiresAt = scope.expiresAt ?? initialExpiration ?? new Date(Date.parse(now) + DAY).toISOString();
  const version = metaValue(db, 'calendar_events_version') ?? eventsVersion(db);
  const events = db.prepare('SELECT * FROM calendar_events').all();
  const candidates = candidateStarts(scope);
  const findStatement = db.prepare('SELECT * FROM proposed_slots WHERE request_id = ? AND start = ?');
  const find = (requestId, start) => findStatement.get(requestId, start);
  const insert = db.prepare(`INSERT INTO proposed_slots
    (start, end, label, request_id, events_version, expires_at, status, needs_revalidation,
     created_at, thread_id, overlap_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`);
  const update = db.prepare(`UPDATE proposed_slots SET end = ?, label = ?, events_version = ?,
    expires_at = ?, status = ?, needs_revalidation = 0, thread_id = ?, overlap_json = ?
    WHERE id = ?`);
  const slots = [];
  for (const [start, end] of candidates) {
    const overlaps = events.filter(event => Date.parse(event.start) < Date.parse(end) && Date.parse(event.end) > Date.parse(start))
      .map(event => ({
        id: event.id,
        title: event.privacy === 'private' ? 'Occupé' : event.title,
        start: event.start,
        end: event.end,
      }));
    const status = Date.parse(expiresAt) <= Date.parse(now) ? 'expired' : 'valid';
    const label = `${start} → ${end} · ${scope.location} · ${overlaps.length > 0 ? 'Chevauchement signalé' : 'Sans chevauchement'}`;
    const overlapJson = JSON.stringify(overlaps);
    const existing = find(id, start);
    if (existing) {
      update.run(end, label, version, expiresAt, status, scope.threadId, overlapJson, existing.id);
    } else {
      insert.run(start, end, label, id, version, expiresAt, status, now, scope.threadId, overlapJson);
    }
    slots.push({ start, end, label, status, expiresAt, eventsVersion: version, overlaps });
  }
  return { slots, eventsVersion: version, expiresAt };
}

export function listProposedSlots(db, threadId, { now: nowValue = Date.now() } = {}) {
  const now = utcNow(nowValue);
  return db.prepare('SELECT * FROM proposed_slots WHERE thread_id = ? ORDER BY start').all(threadId).map(row => ({
    id: row.id,
    request_id: row.request_id,
    start: row.start,
    end: row.end,
    label: row.label,
    status: Date.parse(row.expires_at) <= Date.parse(now) ? 'expired' : row.status,
    expires_at: row.expires_at,
    events_version: row.events_version,
    needs_revalidation: row.needs_revalidation,
    overlaps: parseJson(row.overlap_json, []),
  }));
}

async function main(argv) {
  const args = { db: DEFAULT_DB_PATH, input: null, request: null, type: null, scope: '{}', confirm: false, listRequests: false };
  for (let index = 2; index < argv.length; index++) {
    const key = argv[index];
    if (key === '--confirm') args.confirm = true;
    else if (key === '--list-requests') args.listRequests = true;
    else if (['--db', '--input', '--request', '--type', '--scope'].includes(key) && argv[index + 1]) {
      args[key.slice(2)] = argv[++index];
    } else {
      throw fail(`Argument inconnu : ${key}`);
    }
  }
  const db = openDb(args.db);
  try {
    if (args.listRequests) {
      console.log(JSON.stringify({ requests: listRequests(db) }, null, 2));
    } else if (args.type) {
      const request = createRequest(db, args.type, JSON.parse(args.scope), { confirm: args.confirm });
      console.log(JSON.stringify(request, null, 2));
    } else if (args.request) {
      const inputPath = args.input ? resolve(args.input) : null;
      const result = await processRequestWithStaging(db, Number(args.request), inputPath);
      console.log(JSON.stringify(result, null, 2));
    } else {
      throw fail('Indiquer --list-requests, --type pour créer une demande ou --request pour la traiter');
    }
  } finally {
    db.close();
  }
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) {
  main(process.argv).catch(error => {
    console.error(cleanError(error));
    process.exitCode = 1;
  });
}

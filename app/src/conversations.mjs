import { toUtcIso } from '../../scripts/migration.mjs';

function metaValue(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

function syncStats(db) {
  const decisionRows = db.prepare(`SELECT status, COUNT(*) AS n FROM decisions
    WHERE status IN ('pending', 'failed') GROUP BY status`).all();
  const decisions = Object.fromEntries(decisionRows.map(row => [row.status, row.n]));
  return {
    pendingDecisions: decisions.pending ?? 0,
    failedDecisions: decisions.failed ?? 0,
    openGaps: db.prepare("SELECT COUNT(*) AS n FROM projection_gaps WHERE status = 'open'").get().n,
    openSyncGaps: db.prepare("SELECT COUNT(*) AS n FROM sync_gaps WHERE status = 'open'").get().n,
    lastSuccessfulSync: metaValue(db, 'last_successful_sync'),
    lastSyncError: parseJson(metaValue(db, 'last_sync_error'), null),
  };
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function mapConversation(row) {
  const hasAnalysis = row.selected === 1 || row.one_liner !== null || row.type !== null;
  const analysis = hasAnalysis ? {
    one_liner: row.one_liner,
    type: row.type,
    confidence: row.confidence,
    justification: row.justification,
    theme: row.theme,
    importance: row.importance,
    deadline_at: row.deadline_at,
    deadline_source: row.deadline_source,
    deadline_origin: row.deadline_origin,
    deadline_timezone: row.deadline_timezone,
    deadline_relative: row.deadline_relative,
    urgency_estimated_at: row.urgency_estimated_at,
    proposed_labels: parseJson(row.proposed_labels_json, []),
    phishing: parseJson(row.phishing_json, null),
    source_version: row.analysis_source_version,
    analysis_version: row.analysis_version,
    needs_revalidation: row.analysis_needs_revalidation,
  } : null;
  return {
    thread_id: row.thread_id,
    inbox: row.inbox,
    inbox_since: row.inbox_since,
    inbox_since_estimated: row.inbox_since_estimated,
    source_version: row.source_version,
    last_message_at: row.last_message_at,
    last_synced_at: row.last_synced_at,
    oldest_message_at: row.oldest_message_at,
    needs_revalidation: row.needs_revalidation,
    subject: row.subject,
    sender: row.sender,
    unread: row.unread,
    message_count: row.message_count,
    has_attachments: row.messages_with_attachments > 0,
    sent_archive_suggested: row.latest_from_me === 1 && row.inbox === 1,
    calendar_suggestion: parseJson(row.calendar_suggestion_json, null),
    one_liner: row.one_liner,
    type: row.type,
    theme: row.theme,
    importance: row.importance,
    analysis_state: row.analysis_needs_revalidation === 1
      ? 'revalidate'
      : hasAnalysis ? 'ready' : 'unavailable',
    analysis,
    task: row.task_status ? {
      title: row.task_title,
      due_at: row.task_due_at,
      status: row.task_status,
      needs_revalidation: row.task_needs_revalidation,
    } : null,
    decision_status: row.decision_status ?? null,
    draft_status: row.draft_count > 0 ? 'ready' : null,
    has_drafts: row.draft_count > 0,
    open_gaps: row.open_gaps,
  };
}

const LIST_QUERY = `
  SELECT c.*,
    m.subject, m.sender, m.unread,
    (SELECT MIN(m0.date) FROM messages m0 WHERE m0.thread_id = c.thread_id) AS oldest_message_at,
    (SELECT d.status FROM decisions d JOIN decision_operations o ON o.decision_id = d.id
      WHERE o.target = c.thread_id ORDER BY d.updated_at DESC, d.id DESC LIMIT 1) AS decision_status,
    (SELECT COUNT(*) FROM drafts dr WHERE dr.thread_id = c.thread_id) AS draft_count,
    (SELECT COUNT(*) FROM messages mc WHERE mc.thread_id = c.thread_id) AS message_count,
    (SELECT mf.from_me FROM messages mf WHERE mf.thread_id = c.thread_id
      ORDER BY mf.date DESC, mf.id DESC LIMIT 1) AS latest_from_me,
    (SELECT COUNT(*) FROM messages ma WHERE ma.thread_id = c.thread_id
      AND ma.attachments_json IS NOT NULL AND ma.attachments_json <> '[]') AS messages_with_attachments,
    a.one_liner, a.type, a.confidence, a.justification, a.theme, a.importance,
    a.deadline_at, a.deadline_source, a.deadline_origin, a.deadline_timezone,
    a.deadline_relative, a.urgency_estimated_at, a.proposed_labels_json, a.phishing_json,
    a.source_version AS analysis_source_version, a.analysis_version,
    a.needs_revalidation AS analysis_needs_revalidation, a.selected,
    t.status AS task_status, t.title AS task_title, t.due_at AS task_due_at,
    t.needs_revalidation AS task_needs_revalidation,
    (SELECT COUNT(*) FROM projection_gaps g
      WHERE g.thread_id = c.thread_id AND g.status = 'open') AS open_gaps
  FROM conversations c
  JOIN messages m ON m.id = (
    SELECT m2.id FROM messages m2 WHERE m2.thread_id = c.thread_id
    ORDER BY m2.date DESC, m2.id DESC LIMIT 1
  )
  LEFT JOIN analyses a ON a.id = (
    SELECT a2.id FROM analyses a2 WHERE a2.thread_id = c.thread_id AND a2.selected = 1
    ORDER BY a2.id DESC LIMIT 1
  )
  LEFT JOIN tasks t ON t.thread_id = c.thread_id
  WHERE c.inbox = 1 OR c.inbox IS NULL
  ORDER BY c.last_message_at DESC, c.thread_id
`;

export function listConversations(db) {
  const conversations = db.prepare(LIST_QUERY).all().map(mapConversation);
  const byType = { alire: 0, action: 0, reponse: 0, inclassable: 0 };
  for (const conversation of conversations) {
    if (Object.hasOwn(byType, conversation.type)) byType[conversation.type] += 1;
  }
  return {
    conversations,
    counts: {
      total: conversations.length,
      byType,
      unanalyzed: conversations.filter(row => row.type === null).length,
      ...syncStats(db),
    },
  };
}

export function getConversation(db, threadId) {
  const conversation = listConversations(db).conversations.find(row => row.thread_id === threadId);
  if (!conversation) return null;
  const messages = db.prepare(`SELECT id, thread_id, sender, subject, date, unread, from_me, snippet,
      content_text, attachments_json, source_fingerprint, source_version
    FROM messages WHERE thread_id = ? ORDER BY date ASC, id ASC`).all(threadId).map(row => ({
    id: row.id,
    thread_id: row.thread_id,
    sender: row.sender,
    subject: row.subject,
    date: row.date,
    unread: row.unread,
    from_me: row.from_me,
    snippet: row.snippet,
    content_text: row.content_text,
    attachments: parseJson(row.attachments_json, []),
    source_fingerprint: row.source_fingerprint,
    source_version: row.source_version,
  }));
  const analyses = db.prepare(`SELECT id, thread_id, message_id, one_liner, type, confidence,
      justification, theme, importance, proposed_labels_json, deadline_at, deadline_source,
      deadline_origin, deadline_timezone, deadline_relative, urgency_estimated_at, source_version, analysis_version,
      needs_revalidation, manual, selected, created_at, phishing_json
    FROM analyses WHERE thread_id = ? ORDER BY created_at ASC, id ASC`).all(threadId);
  const drafts = db.prepare(`SELECT id, thread_id, message_id, content_text, remote_id,
      source_version, status, needs_revalidation, created_at, updated_at
    FROM drafts WHERE thread_id = ? ORDER BY created_at ASC, id ASC`).all(threadId);
  const task = db.prepare(`SELECT thread_id, title, due_at, status, needs_revalidation, created_at, updated_at
    FROM tasks WHERE thread_id = ?`).get(threadId) ?? null;
  const gaps = db.prepare(`SELECT id, decision_id, thread_id, mapping_id, status, created_at, resolved_at
    FROM projection_gaps WHERE thread_id = ? ORDER BY created_at ASC, id ASC`).all(threadId);
  const decisions = db.prepare(`SELECT DISTINCT d.id, d.action_type, d.payload, d.status, d.result,
      d.created_at, d.updated_at, d.migration_review
    FROM decisions d JOIN decision_operations o ON o.decision_id = d.id
    WHERE o.target = ? ORDER BY d.updated_at DESC`).all(threadId);
  const syncGaps = db.prepare(`SELECT g.*, m.label_name, m.label_id
    FROM sync_gaps g JOIN label_mappings m ON m.id = g.mapping_id
    WHERE g.thread_id = ? ORDER BY g.detected_at, g.id`).all(threadId);
  return { conversation, messages, analyses, drafts, task, gaps, syncGaps, decisions };
}

export function healthStats(db) {
  return syncStats(db);
}

function taskError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeDueAt(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !value.endsWith('Z')) {
    throw taskError('L’échéance doit être un timestamp UTC avec suffixe Z');
  }
  try {
    return toUtcIso(value);
  } catch {
    throw taskError('L’échéance doit être une date ISO 8601 valide');
  }
}

export function upsertTask(db, threadId, patch, { now = Date.now() } = {}) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw taskError('Une tâche attend un objet JSON');
  }
  for (const key of Object.keys(patch)) {
    if (!['title', 'due_at', 'status'].includes(key)) throw taskError(`Champ de tâche interdit : ${key}`);
  }
  const timestamp = toUtcIso(new Date(now));
  db.exec('BEGIN IMMEDIATE;');
  try {
    const conversation = db.prepare('SELECT thread_id FROM conversations WHERE thread_id = ?').get(threadId);
    if (!conversation) throw taskError('Conversation introuvable', 404);
    const current = db.prepare('SELECT * FROM tasks WHERE thread_id = ?').get(threadId);
    const title = patch.title ?? current?.title;
    if (typeof title !== 'string' || title.trim().length === 0 || title.length > 200) {
      throw taskError('Le titre de la tâche doit contenir entre 1 et 200 caractères');
    }
    const dueAt = Object.hasOwn(patch, 'due_at') ? normalizeDueAt(patch.due_at) : current?.due_at ?? null;
    const status = patch.status ?? current?.status ?? 'todo';
    if (!['todo', 'done', 'cancelled'].includes(status)) throw taskError('Statut de tâche invalide');
    if (current) {
      db.prepare(`UPDATE tasks SET title = ?, due_at = ?, status = ?, updated_at = ?
        WHERE thread_id = ?`).run(title.trim(), dueAt, status, timestamp, threadId);
    } else {
      db.prepare(`INSERT INTO tasks (thread_id, title, due_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(threadId, title.trim(), dueAt, status, timestamp, timestamp);
    }
    db.exec('COMMIT;');
    return db.prepare(`SELECT thread_id, title, due_at, status, created_at, updated_at
      FROM tasks WHERE thread_id = ?`).get(threadId);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

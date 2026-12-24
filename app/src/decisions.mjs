import { toUtcIso } from '../../scripts/migration.mjs';

export const ACTION_OPERATIONS = Object.freeze({
  mark_read_archive: ['mark_read', 'apply_label', 'archive_thread'],
  action_done: ['apply_label', 'archive_thread'],
  ignore_archive: ['apply_label', 'archive_thread'],
  reply_external: ['apply_label'],
  sent_archive: ['apply_label', 'archive_thread'],
  restore_inbox: ['restore_inbox'],
  remove_label: ['remove_label'],
  create_label: ['create_label'],
  create_draft: ['create_draft'],
  update_draft: ['update_draft'],
  reconcile_gap: ['create_label', 'apply_label'],
});

const OPERATION_KEYS = {
  mark_read: ['threadId', 'idempotencyKey'],
  archive_thread: ['threadId', 'idempotencyKey'],
  restore_inbox: ['threadId', 'idempotencyKey'],
  apply_label: ['threadId', 'labelId', 'labelName', 'mappingId', 'allowMissingLabel', 'idempotencyKey'],
  remove_label: ['threadId', 'labelId', 'labelName', 'mappingId', 'idempotencyKey'],
  create_label: ['threadId', 'name', 'approvedName', 'idempotencyKey'],
  create_draft: ['threadId', 'messageId', 'draftId', 'contentText', 'approvedContent', 'idempotencyKey'],
  update_draft: ['threadId', 'draftId', 'remoteId', 'contentText', 'approvedContent', 'idempotencyKey'],
};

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

function timestamp(value) {
  return toUtcIso(new Date(value));
}

function requiredText(value, name, max = 1000) {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) throw fail(`${name} invalide`);
  return value;
}

function optionalText(value, name, max = 1000) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > max) throw fail(`${name} invalide`);
  return value;
}

function assertSafeJson(value, depth = 0) {
  if (depth > 8) throw fail('Payload trop imbriqué');
  if (Array.isArray(value)) {
    for (const item of value) assertSafeJson(item, depth + 1);
    return;
  }
  if (!isObject(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (/token|secret|password|authorization|cookie/i.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) {
      throw fail(`Champ sensible interdit : ${key}`);
    }
    assertSafeJson(item, depth + 1);
  }
}

function assertKeys(value, allowed, label) {
  if (!isObject(value)) throw fail(`${label} : objet requis`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw fail(`${label} : champ interdit ${key}`);
  }
}

function mappingById(db, id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw fail('Mapping de label invalide');
  const mapping = db.prepare('SELECT * FROM label_mappings WHERE id = ?').get(id);
  if (!mapping) throw fail('Mapping de label introuvable', 404);
  return mapping;
}

export function validateOperationShape(db, operation, { references = true } = {}) {
  const type = operation.operationType ?? operation.operation_type;
  const allowed = OPERATION_KEYS[type];
  if (!allowed) throw fail(`Opération hors whitelist : ${type}`, 409);
  const payload = typeof operation.payload === 'string' ? parseJson(operation.payload, null) : operation.payload;
  assertKeys(payload, allowed, `Payload ${type}`);
  assertSafeJson(payload);
  const threadId = requiredText(payload.threadId, 'Thread cible', 200);
  if (requiredText(operation.target ?? threadId, 'Cible opération', 200) !== threadId) {
    throw fail('Cible et thread du payload incohérents', 409);
  }
  if (references && !db.prepare('SELECT thread_id FROM conversations WHERE thread_id = ?').get(threadId)) {
    throw fail('Conversation cible introuvable', 404);
  }
  if (payload.idempotencyKey !== undefined) {
    requiredText(payload.idempotencyKey, 'Clé idempotente', 200);
    if (operation.id && operation.decision_id
      && payload.idempotencyKey !== `zero-mail:decision:${operation.decision_id}:operation:${operation.id}`) {
      throw fail('Clé idempotente incohérente', 409);
    }
  }
  if (type === 'apply_label' || type === 'remove_label') {
    requiredText(payload.labelName, 'Nom de label', 255);
    if (payload.labelId !== null && payload.labelId !== undefined) requiredText(payload.labelId, 'Identifiant de label', 200);
    const mapping = mappingById(db, payload.mappingId);
    if (payload.labelName !== mapping.label_name) throw fail('Label différent du mapping approuvé', 409);
    if (type === 'remove_label' && (!mapping.label_id || payload.labelId !== mapping.label_id)) {
      throw fail('Label absent ou différent du mapping approuvé', 409);
    }
    if (type === 'apply_label' && payload.allowMissingLabel !== true
      && mapping.label_id !== null && payload.labelId !== mapping.label_id) {
      throw fail('Identifiant de label différent du mapping approuvé', 409);
    }
    if (payload.allowMissingLabel !== undefined && payload.allowMissingLabel !== true) throw fail('Missing label flag invalide');
  }
  if (type === 'create_label') {
    const name = requiredText(payload.name, 'Nom exact du label', 255);
    if (!name.startsWith('ZeroMail/') || name.length <= 'ZeroMail/'.length) throw fail('Le label doit être préfixé ZeroMail/');
    if (payload.approvedName !== name) throw fail('Approbation du nom exact requise');
  }
  if (type === 'create_draft' || type === 'update_draft') {
    const content = requiredText(payload.contentText, 'Contenu du brouillon', 100_000);
    if (payload.approvedContent !== content) throw fail('Approbation du contenu exact requise');
    if (payload.messageId !== undefined && payload.messageId !== null) {
      requiredText(payload.messageId, 'Message source', 200);
      if (references && !db.prepare('SELECT id FROM messages WHERE id = ? AND thread_id = ?').get(payload.messageId, threadId)) {
        throw fail('Message source introuvable', 404);
      }
    }
    if (payload.draftId !== undefined && payload.draftId !== null && !Number.isSafeInteger(payload.draftId)) throw fail('Brouillon local invalide');
    if (type === 'create_draft' && references && payload.draftId !== null && payload.draftId !== undefined
      && !db.prepare('SELECT id FROM drafts WHERE id = ? AND thread_id = ?').get(payload.draftId, threadId)) {
      throw fail('Brouillon local introuvable', 404);
    }
  }
  if (type === 'update_draft') {
    if (!Number.isSafeInteger(payload.draftId)) throw fail('Brouillon local invalide');
    requiredText(payload.remoteId, 'Identifiant distant du brouillon', 200);
    if (references) {
      const draft = db.prepare('SELECT id, remote_id FROM drafts WHERE id = ? AND thread_id = ?').get(payload.draftId, threadId);
      if (!draft) throw fail('Brouillon local introuvable', 404);
      if (draft.remote_id !== payload.remoteId) throw fail('Identifiant distant différent du brouillon approuvé', 409);
    }
  }
  return { operationType: type, target: operation.target ?? threadId, payload };
}

function proposedLabelOperations(db, threadId) {
  const analysis = db.prepare('SELECT proposed_labels_json FROM analyses WHERE thread_id = ? AND selected = 1').get(threadId);
  const labels = parseJson(analysis?.proposed_labels_json, []) ?? [];
  const operations = [];
  const unmappedLabels = [];
  for (const label of labels) {
    const name = typeof label === 'string' ? label : label.name;
    const kind = typeof label === 'string' ? 'unknown' : label.kind ?? 'unknown';
    const value = typeof label === 'string' ? label : label.value;
    const mapping = db.prepare(`SELECT * FROM label_mappings
      WHERE label_name = ? AND kind = ? AND value = ? ORDER BY id LIMIT 1`).get(name, kind, value);
    if (!mapping) {
      unmappedLabels.push({ name, kind, value });
      continue;
    }
    operations.push({
      operationType: 'apply_label',
      target: threadId,
      payload: {
        threadId,
        labelId: mapping.label_id,
        labelName: mapping.label_name,
        mappingId: mapping.id,
      },
    });
  }
  return { operations, unmappedLabels };
}

function threadOperations(db, threadId, actionType, options) {
  if (!db.prepare('SELECT thread_id FROM conversations WHERE thread_id = ?').get(threadId)) {
    throw fail('Conversation introuvable', 404);
  }
  if (actionType === 'restore_inbox') {
    return { operations: [{ operationType: 'restore_inbox', target: threadId, payload: { threadId } }], unmappedLabels: [] };
  }
  if (actionType === 'create_label') {
    const name = requiredText(options.labelName, 'Nom exact du label', 255);
    return {
      operations: [{
        operationType: 'create_label', target: threadId,
        payload: { threadId, name, approvedName: options.approvedName },
      }],
      unmappedLabels: [],
    };
  }
  if (actionType === 'remove_label') {
    const mapping = mappingById(db, options.mappingId);
    return {
      operations: [{
        operationType: 'remove_label', target: threadId,
        payload: { threadId, labelId: mapping.label_id, labelName: mapping.label_name, mappingId: mapping.id },
      }],
      unmappedLabels: [],
    };
  }
  if (actionType === 'create_draft' || actionType === 'update_draft') {
    const contentText = requiredText(options.contentText, 'Contenu du brouillon', 100_000);
    const latest = db.prepare('SELECT id FROM messages WHERE thread_id = ? ORDER BY date DESC, id DESC LIMIT 1').get(threadId);
    if (actionType === 'create_draft') {
      return {
        operations: [{
          operationType: 'create_draft', target: threadId,
          payload: {
            threadId, messageId: latest?.id ?? null, draftId: options.draftId ?? null,
            contentText, approvedContent: contentText,
          },
        }],
        unmappedLabels: [],
      };
    }
    const draft = db.prepare('SELECT * FROM drafts WHERE id = ? AND thread_id = ?').get(options.draftId, threadId);
    if (!draft) throw fail('Brouillon local introuvable', 404);
    if (!draft.remote_id) throw fail('Le brouillon local n’a pas encore d’identifiant distant');
    return {
      operations: [{
        operationType: 'update_draft', target: threadId,
        payload: {
          threadId, draftId: draft.id, remoteId: draft.remote_id,
          contentText, approvedContent: contentText,
        },
      }],
      unmappedLabels: [],
    };
  }
  if (actionType === 'reply_external') {
    const mapping = db.prepare(`SELECT * FROM label_mappings
      WHERE kind = 'reply' OR label_name = 'ZeroMail/Réponse dans Gmail' ORDER BY id LIMIT 1`).get();
    if (!mapping) throw fail('Mapping « ZeroMail/Réponse dans Gmail » absent');
    return {
      operations: [{
        operationType: 'apply_label', target: threadId,
        payload: { threadId, labelId: mapping.label_id, labelName: mapping.label_name, mappingId: mapping.id },
      }],
      unmappedLabels: [],
    };
  }
  const labels = proposedLabelOperations(db, threadId);
  const operations = [];
  if (actionType === 'mark_read_archive') {
    operations.push({ operationType: 'mark_read', target: threadId, payload: { threadId } });
  }
    operations.push(...labels.operations);
  if (['mark_read_archive', 'action_done', 'ignore_archive', 'sent_archive'].includes(actionType)) {
    operations.push({ operationType: 'archive_thread', target: threadId, payload: { threadId } });
  }
  return { operations, unmappedLabels: labels.unmappedLabels };
}

export function decisionFingerprint(decision) {
  return JSON.stringify({
    actionType: decision.action_type,
    payload: decision.payload,
    operations: (decision.operations ?? []).map(operation => ({
      id: operation.id,
      type: operation.operation_type,
      target: operation.target,
      payload: operation.payload,
    })),
  });
}

function mapDecision(row, operations, gaps) {
  return {
    ...row,
    payload: parseJson(row.payload, {}),
    result: parseJson(row.result, null),
    operations: operations.map(operation => ({
      ...operation,
      payload: parseJson(operation.payload, {}),
      result: parseJson(operation.result, null),
    })),
    gaps,
  };
}

export function getDecision(db, id) {
  const row = db.prepare('SELECT * FROM decisions WHERE id = ?').get(id);
  if (!row) throw fail('Décision introuvable', 404);
  const operations = db.prepare('SELECT * FROM decision_operations WHERE decision_id = ? ORDER BY id').all(id);
  const gaps = db.prepare('SELECT * FROM projection_gaps WHERE decision_id = ? ORDER BY id').all(id).map(gap => {
    const reconciliation = db.prepare('SELECT id, payload, status FROM decisions ORDER BY id DESC').all()
      .find(decision => parseJson(decision.payload, {})?.gapId === gap.id);
    return {
      ...gap,
      reconciliationDecisionId: reconciliation?.id ?? null,
      reconciliationStatus: reconciliation?.status ?? null,
    };
  });
  return mapDecision(row, operations, gaps);
}

export function listDecisions(db, filters = {}) {
  const where = [];
  const params = [];
  if (filters.status) {
    if (!['pending', 'in_progress', 'done', 'failed', 'cancelled'].includes(filters.status)) throw fail('Statut de décision invalide');
    where.push('d.status = ?');
    params.push(filters.status);
  }
  if (filters.actionType) {
    requiredText(filters.actionType, 'Type de décision', 100);
    where.push('d.action_type = ?');
    params.push(filters.actionType);
  }
  if (filters.threadId) {
    requiredText(filters.threadId, 'Thread', 200);
    where.push('EXISTS (SELECT 1 FROM decision_operations of WHERE of.decision_id = d.id AND of.target = ?)');
    params.push(filters.threadId);
  }
  if (filters.dateFrom) {
    where.push('d.created_at >= ?');
    params.push(timestamp(filters.dateFrom));
  }
  if (filters.dateTo) {
    where.push('d.created_at <= ?');
    params.push(timestamp(filters.dateTo));
  }
  const rows = db.prepare(`SELECT d.* FROM decisions d ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY d.created_at DESC, d.id DESC LIMIT 200`).all(...params);
  return rows.map(row => getDecision(db, row.id));
}

export function createDecision(db, input, { now: nowValue = Date.now() } = {}) {
  assertKeys(input, [
    'actionType', 'threadId', 'operations', 'reason', 'inverseOf', 'riskLevel',
    'doubleConfirm', 'gapId', 'syncGapId', 'unmappedLabels',
  ], 'Décision');
  const actionType = requiredText(input.actionType, 'Type de décision', 100);
  const allowedOperations = ACTION_OPERATIONS[actionType];
  if (!allowedOperations) throw fail(`Type de décision hors whitelist : ${actionType}`, 409);
  const threadId = requiredText(input.threadId, 'Thread cible', 200);
  if (!Array.isArray(input.operations) || input.operations.length === 0 || input.operations.length > 20) {
    throw fail('Une décision attend entre 1 et 20 opérations');
  }
  const sensitive = ['create_label', 'remove_label', 'update_draft', 'reconcile_gap'].includes(actionType)
    || input.operations.some(operation => ['create_label', 'remove_label', 'update_draft'].includes(operation.operationType));
  const riskLevel = sensitive ? 2 : 1;
  if (input.riskLevel !== undefined && input.riskLevel !== riskLevel) throw fail('Niveau de risque incohérent');
  if (riskLevel === 2 && input.doubleConfirm !== true) throw fail('Double confirmation requise', 409);
  const reason = optionalText(input.reason, 'Motif', 2000);
  const now = timestamp(nowValue);
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (!db.prepare('SELECT thread_id FROM conversations WHERE thread_id = ?').get(threadId)) {
      throw fail('Conversation introuvable', 404);
    }
    if (input.inverseOf !== undefined) {
      const original = db.prepare('SELECT status FROM decisions WHERE id = ?').get(input.inverseOf);
      if (!original || original.status !== 'done') throw fail('La décision originale doit être done', 409);
    }
    if (input.gapId !== undefined) {
      const gap = db.prepare("SELECT id FROM projection_gaps WHERE id = ? AND status = 'open'").get(input.gapId);
      if (!gap) throw fail('Gap ouvert introuvable', 404);
    }
    if (input.syncGapId !== undefined) {
      const gap = db.prepare("SELECT id FROM sync_gaps WHERE id = ? AND status = 'open'").get(input.syncGapId);
      if (!gap) throw fail('Écart de synchronisation ouvert introuvable', 404);
    }
    const operations = [];
    const missingMappings = [];
    for (const raw of input.operations) {
      assertKeys(raw, ['operationType', 'target', 'payload'], 'Opération');
      if (!allowedOperations.includes(raw.operationType)) {
        throw fail(`Opération ${raw.operationType} interdite pour ${actionType}`, 409);
      }
      const operation = validateOperationShape(db, {
        operationType: raw.operationType,
        target: raw.target ?? threadId,
        payload: raw.payload,
      });
      if (operation.payload.threadId !== threadId) throw fail('Thread du payload incohérent');
      if (operation.operationType === 'apply_label' && operation.payload.allowMissingLabel !== true) {
        const mapping = mappingById(db, operation.payload.mappingId);
        const label = mapping.label_id
          ? db.prepare('SELECT id FROM labels WHERE id = ?').get(mapping.label_id)
          : null;
        if (!label) {
          missingMappings.push({
            mappingId: mapping.id,
            labelId: mapping.label_id,
            labelName: mapping.label_name,
          });
          continue;
        }
      }
      operations.push(operation);
    }
    if (operations.length === 0) throw fail('Aucune opération exécutable : label absent signalé', 409);
    const uniqueMissing = [...new Map(missingMappings.map(mapping => [mapping.mappingId, mapping])).values()];
    const payload = {
      version: 1,
      actionType,
      threadId,
      reason,
      riskLevel,
      inverseOf: input.inverseOf ?? null,
      gapId: input.gapId ?? null,
      syncGapId: input.syncGapId ?? null,
      missingMappings: uniqueMissing,
      unmappedLabels: input.unmappedLabels ?? [],
    };
    const decisionResult = db.prepare(`INSERT INTO decisions
      (action_type, payload, status, result, created_at, updated_at, migration_review,
       request_id, reviewed_at, confirmed_at, cancelled_at)
      VALUES (?, ?, 'pending', NULL, ?, ?, 0, NULL, NULL, NULL, NULL)`).run(
      actionType, JSON.stringify(payload), now, now,
    );
    const decisionId = Number(decisionResult.lastInsertRowid);
    const insertOperation = db.prepare(`INSERT INTO decision_operations
      (decision_id, operation_type, target, payload, status, result, remote_id, attempts, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', NULL, NULL, 0, ?, ?)`);
    for (const operation of operations) {
      const result = insertOperation.run(
        decisionId, operation.operationType, operation.target, JSON.stringify(operation.payload), now, now,
      );
      const operationId = Number(result.lastInsertRowid);
      const idempotencyKey = `zero-mail:decision:${decisionId}:operation:${operationId}`;
      db.prepare('UPDATE decision_operations SET payload = ? WHERE id = ?').run(
        JSON.stringify({ ...operation.payload, idempotencyKey }), operationId,
      );
    }
    if (actionType === 'action_done' || actionType === 'ignore_archive') {
      db.prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE thread_id = ?').run(
        actionType === 'action_done' ? 'done' : 'cancelled', now, threadId,
      );
    }
    db.exec('COMMIT;');
    return getDecision(db, decisionId);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function createThreadDecision(db, threadId, actionType, options = {}, { now: nowValue = Date.now() } = {}) {
  assertKeys(options, [
    'reason', 'doubleConfirm', 'mappingId', 'draftId', 'contentText', 'inverseOf', 'gapId',
    'labelName', 'approvedName',
  ], 'Action de conversation');
  if (actionType === 'sent_archive') {
    const latest = db.prepare(`SELECT from_me FROM messages WHERE thread_id = ?
      ORDER BY date DESC, id DESC LIMIT 1`).get(threadId);
    if (!latest || latest.from_me !== 1) {
      throw fail('Envoi manuel non constaté sur le dernier message : archivage refusé', 409);
    }
  }
  const built = threadOperations(db, threadId, actionType, options);
  return createDecision(db, {
    actionType,
    threadId,
    operations: built.operations,
    unmappedLabels: built.unmappedLabels,
    reason: options.reason,
    doubleConfirm: options.doubleConfirm,
    inverseOf: options.inverseOf,
    gapId: options.gapId,
  }, { now: nowValue });
}

export function cancelDecision(db, id, { now: nowValue = Date.now() } = {}) {
  const decision = getDecision(db, id);
  if (decision.status !== 'pending') throw fail(`Décision non annulable : ${decision.status}`, 409);
  const now = timestamp(nowValue);
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare("UPDATE decisions SET status = 'cancelled', cancelled_at = ?, updated_at = ?, result = ? WHERE id = ?").run(
      now, now, JSON.stringify({ cancelledAt: now }), id,
    );
    db.prepare("UPDATE decision_operations SET status = 'cancelled', updated_at = ? WHERE decision_id = ? AND status = 'pending'").run(now, id);
    db.exec('COMMIT;');
    return getDecision(db, id);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function createInverseDecision(db, originalId, actionType, options = {}, { now: nowValue = Date.now() } = {}) {
  const original = getDecision(db, originalId);
  if (original.status !== 'done') throw fail('Action inverse disponible seulement après done', 409);
  if (!['restore_inbox', 'remove_label'].includes(actionType)) throw fail('Action inverse non autorisée', 409);
  return createThreadDecision(db, original.payload.threadId, actionType, {
    ...options,
    inverseOf: originalId,
    reason: options.reason ?? `Action inverse de la décision #${originalId}`,
  }, { now: nowValue });
}

function mapRequest(row) {
  if (!row) throw fail('Demande d’application introuvable', 404);
  return {
    ...row,
    scope: parseJson(row.scope_json, {}),
    payload: parseJson(row.payload_json, {}),
    result: parseJson(row.result_json, {}),
  };
}

export function getApplicationRequest(db, id) {
  return mapRequest(db.prepare("SELECT * FROM requests WHERE id = ? AND type = 'application'").get(id));
}

export function listApplicationRequests(db) {
  return db.prepare("SELECT * FROM requests WHERE type = 'application' ORDER BY id DESC LIMIT 100").all().map(mapRequest);
}

export function createApplicationRequest(db, { now: nowValue = Date.now(), retryDecisionId = null } = {}) {
  const now = timestamp(nowValue);
  db.exec('BEGIN IMMEDIATE;');
  try {
    const legacy = db.prepare("SELECT value FROM meta WHERE key = 'sync_requested'").get()?.value ?? '0';
    if (!['0', '1'].includes(legacy)) throw fail('Drapeau legacy inconnu : revue manuelle requise', 409);
    if (retryDecisionId !== null && legacy === '1') throw fail('Revoir le trigger legacy avant tout retry', 409);
    let decisions;
    if (retryDecisionId !== null) {
      const decision = getDecision(db, retryDecisionId);
      if (decision.status !== 'failed') throw fail('Seule une décision failed peut être réessayée', 409);
      decisions = [decision];
    } else {
      decisions = db.prepare("SELECT id FROM decisions WHERE status = 'pending' AND confirmed_at IS NULL ORDER BY id").all()
        .map(row => getDecision(db, row.id))
        .filter(decision => decision.result?.waitingGap !== true);
    }
    const scope = {
      decisionIds: decisions.map(decision => decision.id),
      retryDecisionId,
      legacySyncRequested: legacy === '1',
    };
    const payload = { version: 1, decisions };
    const review = {
      generatedAt: now,
      decisionCount: decisions.length,
      operationCount: decisions.reduce((total, decision) => total + decision.operations.length, 0),
      legacySyncRequested: legacy === '1',
    };
    const result = db.prepare(`INSERT INTO requests
      (type, scope_json, payload_json, status, created_at, updated_at, confirmed_at, result_json)
      VALUES ('application', ?, ?, 'review', ?, ?, NULL, ?)`).run(
      JSON.stringify(scope), JSON.stringify(payload), now, now, JSON.stringify(review),
    );
    const requestId = Number(result.lastInsertRowid);
    if (legacy === '1') {
      db.prepare("UPDATE meta SET value = '0' WHERE key = 'sync_requested'").run();
      db.prepare(`INSERT INTO meta (key, value) VALUES ('sync_requested_review_request', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(requestId));
      db.prepare(`INSERT INTO meta (key, value) VALUES ('sync_requested_reviewed_at', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(now);
    }
    db.exec('COMMIT;');
    return getApplicationRequest(db, requestId);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function confirmApplicationRequest(db, id, { now: nowValue = Date.now(), confirmed = false } = {}) {
  if (confirmed !== true) throw fail('Confirmation du lot requise', 409);
  const request = getApplicationRequest(db, id);
  if (request.status !== 'review') throw fail(`Demande non relue : ${request.status}`, 409);
  const now = timestamp(nowValue);
  const snapshot = request.payload.decisions ?? [];
  const snapshotIds = new Set(snapshot.map(decision => decision.id));
  const retry = request.scope.retryDecisionId !== null;
  if (!retry) {
    const newPending = db.prepare("SELECT id FROM decisions WHERE status = 'pending' AND confirmed_at IS NULL").all()
      .filter(row => !snapshotIds.has(row.id));
    if (newPending.length > 0) throw fail('Le registre a changé : produire une nouvelle revue', 409);
  }
  const remaining = [];
  for (const expected of snapshot) {
    const current = getDecision(db, expected.id);
    if (current.status === 'cancelled' || current.status === 'done') continue;
    if (current.status === 'in_progress') throw fail('Une décision est déjà en cours', 409);
    if (!retry && current.confirmed_at && current.request_id !== id) {
      throw fail(`Décision #${current.id} déjà confirmée dans une autre demande`, 409);
    }
    if (retry ? current.status !== 'failed' : current.status !== 'pending') continue;
    if (decisionFingerprint(current) !== decisionFingerprint(expected)) {
      throw fail(`Payload modifié depuis la revue : décision #${current.id}`, 409);
    }
    remaining.push(expected);
  }
  if (remaining.length === 0) throw fail('Aucune décision à confirmer dans ce lot', 409);
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const decision of remaining) {
      db.prepare('UPDATE decisions SET reviewed_at = ?, confirmed_at = ?, request_id = ?, updated_at = ? WHERE id = ?').run(
        now, now, id, now, decision.id,
      );
    }
    const scope = { ...request.scope, decisionIds: remaining.map(decision => decision.id) };
    const result = { ...request.result, confirmedAt: now, confirmedDecisionCount: remaining.length };
    db.prepare(`UPDATE requests SET scope_json = ?, payload_json = ?, status = 'confirmed',
      confirmed_at = ?, updated_at = ?, result_json = ? WHERE id = ?`).run(
      JSON.stringify(scope), JSON.stringify({ version: 1, decisions: remaining }), now, now,
      JSON.stringify(result), id,
    );
    db.exec('COMMIT;');
    return getApplicationRequest(db, id);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function cancelApplicationRequest(db, id, { now: nowValue = Date.now() } = {}) {
  const request = getApplicationRequest(db, id);
  if (request.status !== 'review') throw fail(`Demande non annulable : ${request.status}`, 409);
  const now = timestamp(nowValue);
  db.prepare("UPDATE requests SET status = 'cancelled', updated_at = ?, result_json = ? WHERE id = ?").run(
    now, JSON.stringify({ ...request.result, cancelledAt: now }), id,
  );
  return getApplicationRequest(db, id);
}

export function createGapReconciliationDecision(db, gapId, options, { now: nowValue = Date.now() } = {}) {
  assertKeys(options, ['labelName', 'approvedName', 'doubleConfirm', 'reason'], 'Réconciliation de gap');
  const gap = db.prepare("SELECT * FROM projection_gaps WHERE id = ? AND status = 'open'").get(gapId);
  if (!gap) throw fail('Gap ouvert introuvable', 404);
  const mapping = mappingById(db, gap.mapping_id);
  const labelName = requiredText(options.labelName, 'Nom exact du label', 255);
  if (options.approvedName !== labelName || options.doubleConfirm !== true) {
    throw fail('Approbation dédiée du nom exact requise', 409);
  }
  if (labelName !== mapping.label_name) throw fail('Le nom approuvé ne correspond pas au mapping du gap');
  const label = mapping.label_id ? db.prepare('SELECT * FROM labels WHERE id = ?').get(mapping.label_id) : null;
  const operations = [];
  if (!label) {
    operations.push({
      operationType: 'create_label', target: gap.thread_id,
      payload: { threadId: gap.thread_id, name: labelName, approvedName: labelName },
    });
  }
  operations.push({
    operationType: 'apply_label', target: gap.thread_id,
    payload: {
      threadId: gap.thread_id,
      labelId: label?.id ?? `new:${mapping.id}`,
      labelName,
      mappingId: mapping.id,
      allowMissingLabel: true,
    },
  });
  return createDecision(db, {
    actionType: 'reconcile_gap',
    threadId: gap.thread_id,
    operations,
    gapId,
    reason: options.reason ?? `Réconciliation explicite du gap #${gapId}`,
    doubleConfirm: true,
  }, { now: nowValue });
}

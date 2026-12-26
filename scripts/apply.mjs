import {
  decisionFingerprint,
  getApplicationRequest,
  getDecision,
  listApplicationRequests,
  validateOperationShape,
} from '../app/src/decisions.mjs';
import { toUtcIso } from './migration.mjs';

function fail(message, statusCode = 409) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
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

function cleanError(error) {
  return String(error?.message ?? error)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+/gi, '[email masqué]')
    .slice(0, 300);
}

function operationPayload(operation) {
  return typeof operation.payload === 'string' ? parseJson(operation.payload, {}) : operation.payload;
}

function operationResult(operation) {
  return typeof operation.result === 'string' ? parseJson(operation.result, null) : operation.result;
}

function gapCancelled(operation) {
  return operation.status === 'cancelled' && operationResult(operation)?.projectionGap === true;
}

export function createD5Validator(db) {
  return (decision, operation) => {
    validateOperationShape(db, {
      operationType: operation.operation_type,
      target: operation.target,
      payload: operationPayload(operation),
    });
    return true;
  };
}

function updateDecisionStatus(db, decisionId, status, result, now) {
  db.prepare('UPDATE decisions SET status = ?, result = ?, updated_at = ? WHERE id = ?').run(
    status, JSON.stringify(result), now, decisionId,
  );
}

function updateOperationStatus(db, operationId, status, result, now, remoteId = null) {
  db.prepare(`UPDATE decision_operations SET status = ?, result = ?, remote_id = ?, updated_at = ?
    WHERE id = ?`).run(status, JSON.stringify(result), remoteId, now, operationId);
}

function insertGap(db, decision, mapping, now) {
  db.prepare(`INSERT OR IGNORE INTO projection_gaps
    (decision_id, thread_id, mapping_id, status, created_at, resolved_at)
    VALUES (?, ?, ?, 'open', ?, NULL)`).run(decision.id, decision.payload.threadId, mapping.mappingId, now);
}

function prepareProjectionGaps(db, decision, now) {
  for (const mapping of decision.payload.missingMappings ?? []) insertGap(db, decision, mapping, now);
  for (const operation of decision.operations) {
    if (operation.operation_type !== 'apply_label' || !['pending', 'failed'].includes(operation.status)) continue;
    const payload = operationPayload(operation);
    if (payload.allowMissingLabel === true) continue;
    const mapping = db.prepare('SELECT * FROM label_mappings WHERE id = ?').get(payload.mappingId);
    const label = mapping?.label_id ? db.prepare('SELECT id FROM labels WHERE id = ?').get(mapping.label_id) : null;
    if (label) continue;
    insertGap(db, decision, {
      mappingId: payload.mappingId,
      labelId: mapping?.label_id,
      labelName: payload.labelName,
    }, now);
    if (operation.status === 'pending' && operation.attempts === 0) {
      updateOperationStatus(db, operation.id, 'cancelled', {
        projectionGap: true,
        message: 'Label absent : gap ouvert, opération non exécutée',
      }, now);
    }
  }
}

function applyProjection(db, decision, operation, remoteId, context, now) {
  const payload = operationPayload(operation);
  const type = operation.operation_type;
  if (type === 'mark_read') {
    db.prepare('UPDATE messages SET unread = 0 WHERE thread_id = ?').run(payload.threadId);
  } else if (type === 'archive_thread') {
    db.prepare('UPDATE conversations SET inbox = 0, archived_at = ? WHERE thread_id = ?').run(now, payload.threadId);
  } else if (type === 'restore_inbox') {
    db.prepare(`UPDATE conversations SET inbox = 1, archived_at = NULL,
      inbox_since = CASE WHEN inbox = 0 THEN ? ELSE inbox_since END,
      inbox_since_estimated = CASE WHEN inbox = 0 THEN 1 ELSE inbox_since_estimated END
      WHERE thread_id = ?`).run(now, payload.threadId);
  } else if (type === 'create_label') {
    if (!remoteId) throw fail('Identifiant distant du label manquant');
    db.prepare(`INSERT INTO labels (id, name, status, updated_at) VALUES (?, ?, 'active', ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = 'active', updated_at = excluded.updated_at`).run(
      remoteId, payload.name, now,
    );
    context.createdLabels.set(payload.name, remoteId);
  } else if (type === 'apply_label') {
    const labelId = context.createdLabels.get(payload.labelName) ?? payload.labelId;
    if (!labelId || labelId.startsWith('new:')) throw fail('Identifiant de label non réconcilié');
    db.prepare(`INSERT INTO labels (id, name, status, updated_at) VALUES (?, ?, 'active', ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = 'active', updated_at = excluded.updated_at`).run(
      labelId, payload.labelName, now,
    );
    db.prepare(`UPDATE label_mappings SET label_id = ?, status = 'active', needs_validation = 0
      WHERE id = ?`).run(labelId, payload.mappingId);
    db.prepare(`UPDATE sync_gaps SET status = 'resolved', resolved_at = ?
      WHERE thread_id = ? AND mapping_id = ? AND status = 'open'`).run(now, payload.threadId, payload.mappingId);
  } else if (type === 'remove_label') {
    db.prepare("UPDATE label_mappings SET status = 'obsolete', needs_validation = 0 WHERE id = ?").run(payload.mappingId);
    db.prepare(`UPDATE labels SET status = 'obsolete', updated_at = ?
      WHERE id = ? AND NOT EXISTS (
        SELECT 1 FROM label_mappings WHERE label_id = ? AND status = 'active'
      )`).run(now, payload.labelId, payload.labelId);
  } else if (type === 'create_draft') {
    if (!remoteId) throw fail('Identifiant distant du brouillon manquant');
    const source = db.prepare('SELECT source_version FROM conversations WHERE thread_id = ?').get(payload.threadId);
    if (payload.draftId) {
      db.prepare(`UPDATE drafts SET content_text = ?, remote_id = ?, source_version = ?, status = 'done',
        needs_revalidation = 0, updated_at = ? WHERE id = ?`).run(
        payload.contentText, remoteId, source?.source_version ?? null, now, payload.draftId,
      );
    } else {
      db.prepare(`INSERT INTO drafts
        (thread_id, message_id, content_text, remote_id, source_version, status, needs_revalidation, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'done', 0, ?, ?)`).run(
        payload.threadId, payload.messageId, payload.contentText, remoteId,
        source?.source_version ?? null, now, now,
      );
    }
  } else if (type === 'update_draft') {
    if (!remoteId) throw fail('Identifiant distant du brouillon manquant');
    db.prepare(`UPDATE drafts SET content_text = ?, remote_id = ?, status = 'done',
      needs_revalidation = 0, updated_at = ? WHERE id = ?`).run(
      payload.contentText, remoteId, now, payload.draftId,
    );
  } else {
    throw fail(`Projection interdite : ${type}`);
  }
}

function resolvedPayload(operation, context) {
  const payload = { ...operationPayload(operation) };
  if (operation.operation_type === 'apply_label' && payload.labelId?.startsWith('new:')) {
    const labelId = context.createdLabels.get(payload.labelName);
    if (!labelId) throw fail('Label nouvellement créé non réconcilié');
    payload.labelId = labelId;
  }
  return payload;
}

async function reconcileOperation(db, decision, operation, context, now) {
  if (typeof context.adapter.reconcileOperation !== 'function') {
    throw fail('Réconciliation distante indisponible : aucun rejeu');
  }
  const payload = resolvedPayload(operation, context);
  const state = await context.adapter.reconcileOperation({
    operationType: operation.operation_type,
    target: operation.target,
    payload,
    decisionId: decision.id,
    operationId: operation.id,
  });
  if (state?.state === 'unknown') throw fail('État distant incertain : aucun rejeu');
  if (!['done', 'missing'].includes(state?.state)) throw fail('Réconciliation distante invalide');
  return state;
}

async function executeOperation(db, decision, operation, context, now) {
  const current = db.prepare('SELECT * FROM decision_operations WHERE id = ?').get(operation.id);
  if (current.status === 'done' || gapCancelled(current)) return current;
  if (!['pending', 'failed', 'in_progress'].includes(current.status)) return current;
  let reconciled = null;
  if (current.attempts > 0) {
    db.prepare("UPDATE decision_operations SET status = 'in_progress', updated_at = ? WHERE id = ?").run(now, current.id);
    reconciled = await reconcileOperation(db, decision, current, context, now);
    if (reconciled.state === 'done') {
      const remoteId = reconciled.remoteId ?? current.remote_id;
      applyProjection(db, decision, current, remoteId, context, now);
      updateOperationStatus(db, current.id, 'done', {
        verified: true, remoteId: remoteId ?? null, reconciledAt: now,
      }, now, remoteId);
      return db.prepare('SELECT * FROM decision_operations WHERE id = ?').get(current.id);
    }
  }
  const payload = resolvedPayload(current, context);
  const method = context.adapter[current.operation_type];
  if (typeof method !== 'function') throw fail(`Adaptateur absent pour ${current.operation_type}`);
  db.prepare(`UPDATE decision_operations SET status = 'in_progress', attempts = attempts + 1, updated_at = ?
    WHERE id = ?`).run(now, current.id);
  const remote = await method.call(context.adapter, {
    ...payload,
    decisionId: decision.id,
    operationId: current.id,
    idempotencyKey: payload.idempotencyKey,
  });
  const remoteId = typeof remote === 'string' ? remote : remote?.remoteId ?? null;
  if (['create_label', 'create_draft', 'update_draft'].includes(current.operation_type) && !remoteId) {
    throw fail('Succès distant sans identifiant : réconciliation requise');
  }
  applyProjection(db, decision, current, remoteId, context, now);
  updateOperationStatus(db, current.id, 'done', {
    verified: true,
    remoteId,
    completedAt: now,
  }, now, remoteId);
  return db.prepare('SELECT * FROM decision_operations WHERE id = ?').get(current.id);
}

async function prevalidateDecision(db, decision, context) {
  const validator = context.validator;
  if (typeof validator !== 'function') throw fail('Validateur D5 indisponible : refus fermé');
  for (const operation of decision.operations) {
    if (operation.status === 'done' || operation.status === 'cancelled') continue;
    validateOperationShape(db, {
      operationType: operation.operation_type,
      target: operation.target,
      payload: operationPayload(operation),
    });
    const valid = await validator(decision, operation, { requestId: context.requestId });
    if (valid !== true) throw fail(`Refus D5 pour ${operation.operation_type}`);
    if (typeof context.adapter[operation.operation_type] !== 'function') {
      throw fail(`Adaptateur absent pour ${operation.operation_type}`);
    }
  }
}

async function executeDecision(db, expected, context, now) {
  const decision = getDecision(db, expected.id);
  if (decision.status === 'cancelled' || decision.status === 'done') return decision;
  if (decision.request_id && decision.request_id !== context.requestId) {
    throw fail(`Décision #${decision.id} liée à une autre demande`);
  }
  if (decisionFingerprint(decision) !== decisionFingerprint(expected)) {
    throw fail(`Payload différent de la demande confirmée : décision #${decision.id}`);
  }
  await prevalidateDecision(db, decision, context);
  updateDecisionStatus(db, decision.id, 'in_progress', { requestId: context.requestId, startedAt: now }, now);
  prepareProjectionGaps(db, decision, now);
  let operations = db.prepare('SELECT * FROM decision_operations WHERE decision_id = ? ORDER BY id').all(decision.id);
  for (const operation of operations) {
    if (operation.status === 'done' || gapCancelled(operation)) {
      if (operation.operation_type === 'create_label') {
        const result = operationResult(operation);
        const payload = operationPayload(operation);
        if (result?.remoteId) context.createdLabels.set(payload.name, result.remoteId);
      }
      continue;
    }
    if (!['pending', 'failed', 'in_progress'].includes(operation.status)) continue;
    try {
      await executeOperation(db, decision, operation, context, now);
    } catch (error) {
      const current = db.prepare('SELECT * FROM decision_operations WHERE id = ?').get(operation.id);
      updateOperationStatus(db, operation.id, 'failed', {
        error: cleanError(error),
        uncertain: current.attempts > 0,
      }, now, current.remote_id);
      break;
    }
  }
  operations = db.prepare('SELECT * FROM decision_operations WHERE decision_id = ? ORDER BY id').all(decision.id);
  const effective = operations.filter(operation => !gapCancelled(operation));
  const failed = effective.some(operation => operation.status === 'failed')
    || effective.some(operation => ['pending', 'in_progress'].includes(operation.status));
  const done = effective.length > 0 && effective.every(operation => operation.status === 'done');
  const status = done ? 'done' : failed ? 'failed' : 'pending';
  const result = {
    requestId: context.requestId,
    completedAt: now,
    waitingGap: status === 'pending',
    operations: {
      done: operations.filter(operation => operation.status === 'done').length,
      failed: operations.filter(operation => operation.status === 'failed').length,
      pending: operations.filter(operation => ['pending', 'in_progress'].includes(operation.status)).length,
      projectionGaps: operations.filter(gapCancelled).length,
    },
  };
  updateDecisionStatus(db, decision.id, status, result, now);
  if (status === 'done' && decision.payload.gapId) {
    db.prepare("UPDATE projection_gaps SET status = 'resolved', resolved_at = ? WHERE id = ? AND status = 'open'").run(
      now, decision.payload.gapId,
    );
  }
  return getDecision(db, decision.id);
}

function emptyReport(requestId) {
  return {
    requestId,
    decisions: { done: 0, failed: 0, cancelled: 0, pending: 0 },
    operations: { done: 0, failed: 0, pending: 0, projectionGaps: 0 },
    gaps: { open: 0, resolved: 0 },
    results: [],
  };
}

function accumulate(db, report, decision) {
  const status = decision.status;
  if (Object.hasOwn(report.decisions, status)) report.decisions[status] += 1;
  for (const operation of decision.operations) {
    if (operation.status === 'done') report.operations.done += 1;
    else if (operation.status === 'failed') report.operations.failed += 1;
    else if (gapCancelled(operation)) report.operations.projectionGaps += 1;
    else report.operations.pending += 1;
  }
  for (const gap of decision.gaps) {
    if (gap.status === 'open') report.gaps.open += 1;
    else if (gap.status === 'resolved') report.gaps.resolved += 1;
  }
  if (decision.payload.gapId) {
    const gap = db.prepare('SELECT status FROM projection_gaps WHERE id = ?').get(decision.payload.gapId);
    if (gap?.status === 'open') report.gaps.open += 1;
    else if (gap?.status === 'resolved') report.gaps.resolved += 1;
  }
  report.results.push({ decisionId: decision.id, status: decision.status, result: decision.result });
}

export async function executeApplicationRequest(db, id, {
  adapter,
  validator,
  now: nowValue = Date.now(),
} = {}) {
  const request = getApplicationRequest(db, id);
  if (!['confirmed', 'failed'].includes(request.status)) {
    throw fail(`Demande non exécutable : ${request.status}`);
  }
  const now = timestamp(nowValue);
  const report = emptyReport(id);
  if (!adapter || (validator === null)) {
    const result = { ...report, error: 'Adaptateur ou validateur D5 indisponible : refus fermé' };
    db.prepare("UPDATE requests SET status = 'failed', result_json = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(result), now, id,
    );
    return { request: getApplicationRequest(db, id), report: result };
  }
  const context = {
    adapter,
    validator: validator === undefined ? createD5Validator(db) : validator,
    requestId: id,
    createdLabels: new Map(),
  };
  db.prepare("UPDATE requests SET status = 'in_progress', updated_at = ? WHERE id = ?").run(now, id);
  for (const expected of request.payload.decisions ?? []) {
    try {
      const decision = await executeDecision(db, expected, context, now);
      accumulate(db, report, decision);
    } catch (error) {
      const decision = getDecision(db, expected.id);
      if (!['done', 'cancelled'].includes(decision.status)) {
        updateDecisionStatus(db, decision.id, 'failed', {
          requestId: id,
          error: cleanError(error),
          completedAt: now,
        }, now);
      }
      accumulate(db, report, getDecision(db, decision.id));
    }
  }
  const failed = report.decisions.failed > 0 || report.operations.failed > 0;
  db.prepare('UPDATE requests SET status = ?, result_json = ?, updated_at = ? WHERE id = ?').run(
    failed ? 'failed' : 'done', JSON.stringify(report), now, id,
  );
  return { request: getApplicationRequest(db, id), report };
}

export async function consumeNextApplicationRequest(db, {
  adapter,
  validator,
  sessionActive = false,
  explicitTrigger = false,
  now: nowValue = Date.now(),
} = {}) {
  if (!sessionActive || !explicitTrigger) {
    return { executed: false, reason: 'Session inactive ou trigger non explicite', report: null };
  }
  const request = listApplicationRequests(db).find(candidate => candidate.status === 'confirmed');
  if (!request) return { executed: false, reason: 'Aucune demande confirmée', report: null };
  const result = await executeApplicationRequest(db, request.id, { adapter, validator, now: nowValue });
  return { executed: true, requestId: request.id, report: result.report };
}

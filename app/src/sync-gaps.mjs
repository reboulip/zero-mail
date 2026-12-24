import { createDecision, getDecision } from './decisions.mjs';

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function timestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw fail('Horodatage de synchronisation invalide');
  return date.toISOString();
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function gapRow(db, id) {
  return db.prepare(`SELECT g.*, m.label_id, m.label_name, m.kind AS mapping_kind,
    m.value AS mapping_value, c.remote_labels_json
    FROM sync_gaps g
    JOIN label_mappings m ON m.id = g.mapping_id
    JOIN conversations c ON c.thread_id = g.thread_id
    WHERE g.id = ?`).get(id) ?? null;
}

export function resolveSyncGap(db, id, choice, {
  now: nowValue = Date.now(), confirm = false, doubleConfirm = false,
} = {}) {
  if (confirm !== true) throw fail('Confirmation explicite requise pour résoudre l’écart', 409);
  if (!['apply_local', 'adopt_remote'].includes(choice)) throw fail('Choix de résolution invalide');
  const gap = gapRow(db, id);
  if (!gap) throw fail('Écart de synchronisation introuvable', 404);
  if (gap.status !== 'open') throw fail('Écart déjà résolu', 409);
  const now = timestamp(nowValue);

  if (choice === 'apply_local') {
    const operation = gap.kind === 'different_remote' || !gap.label_id ? {
      operationType: 'create_label',
      target: gap.thread_id,
      payload: { threadId: gap.thread_id, name: gap.label_name, approvedName: gap.label_name },
    } : {
      operationType: 'apply_label',
      target: gap.thread_id,
      payload: {
        threadId: gap.thread_id,
        labelId: gap.label_id,
        labelName: gap.label_name,
        mappingId: gap.mapping_id,
        allowMissingLabel: true,
      },
    };
    const decision = createDecision(db, {
      actionType: 'reconcile_gap',
      threadId: gap.thread_id,
      operations: [operation],
      syncGapId: id,
      doubleConfirm,
      reason: 'Choix explicite : appliquer l’état local après revue D2/D5',
    }, { now: nowValue });
    return { choice, gap, decision: getDecision(db, decision.id), remoteExecuted: false };
  }

  const remoteLabels = parseJson(gap.remote_labels_json, []);
  const remote = remoteLabels.find(label => label.id === gap.label_id) ?? null;
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (gap.kind === 'different_remote') {
      if (!remote) throw fail('Label distant de référence introuvable', 409);
      db.prepare(`UPDATE label_mappings SET label_name = ?, status = 'active', needs_validation = 0
        WHERE id = ?`).run(remote.name, gap.mapping_id);
      db.prepare('UPDATE labels SET name = ?, status = \'active\', updated_at = ? WHERE id = ?')
        .run(remote.name, now, gap.label_id);
      const analyses = db.prepare(`SELECT id, proposed_labels_json FROM analyses
        WHERE thread_id = ? AND selected = 1`).all(gap.thread_id);
      for (const analysis of analyses) {
        const labels = parseJson(analysis.proposed_labels_json, []).map(label => (
          label.labelId === gap.label_id ? { ...label, name: remote.name } : label
        ));
        db.prepare('UPDATE analyses SET proposed_labels_json = ? WHERE id = ?')
          .run(JSON.stringify(labels), analysis.id);
      }
    } else {
      db.prepare(`UPDATE label_mappings SET status = 'obsolete', needs_validation = 0
        WHERE id = ?`).run(gap.mapping_id);
    }
    db.prepare(`UPDATE sync_gaps SET status = 'resolved', resolved_at = ? WHERE id = ?`).run(now, id);
    db.exec('COMMIT;');
    return { choice, gap: gapRow(db, id), decision: null, remoteExecuted: false };
  } catch (error) {
    try { db.exec('ROLLBACK;') } catch {}
    throw error;
  }
}

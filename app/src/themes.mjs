const ACTIONS = new Set(['create', 'rename', 'merge', 'delete']);

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function timestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw fail('Horodatage de thème invalide');
  return date.toISOString();
}

function cleanText(value, label, max, { required = false } = {}) {
  if (value === null || value === undefined || value === '') {
    if (required) throw fail(`${label} requis`);
    return null;
  }
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max) {
    throw fail(`${label} invalide`);
  }
  return value.trim();
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function assertKeys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('Proposition de thème invalide');
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw fail(`Champ de thème interdit : ${key}`);
  }
}

function themeRow(db, name) {
  return db.prepare('SELECT * FROM themes WHERE name = ?').get(name) ?? null;
}

function affectedThreads(db, themeName) {
  return db.prepare(`SELECT thread_id FROM analyses WHERE selected = 1 AND theme = ?
    ORDER BY thread_id`).all(themeName).map(row => row.thread_id);
}

function remotePreview(db, threadIds, sourceName, destinationName) {
  const mappings = db.prepare(`SELECT * FROM label_mappings
    WHERE kind = 'theme' AND value IN (?, ?) ORDER BY id`).all(sourceName, destinationName ?? '');
  const source = mappings.find(mapping => mapping.value === sourceName) ?? null;
  const destination = mappings.find(mapping => mapping.value === destinationName) ?? null;
  return threadIds.map(threadId => ({
    threadId,
    operations: [
      ...(source && sourceName !== destinationName ? [{
        operationType: 'remove_label', labelId: source.label_id, labelName: source.label_name,
        mappingId: source.id, reviewRequired: true,
      }] : []),
      ...(destinationName && destinationName !== sourceName ? [destination ? {
        operationType: 'apply_label', labelId: destination.label_id, labelName: destination.label_name,
        mappingId: destination.id, reviewRequired: true,
      } : {
        operationType: 'create_label', labelName: `ZeroMail/${destinationName}`,
        approvedName: null, reviewRequired: true,
      }] : []),
    ],
  }));
}

function mapProposal(row) {
  if (!row) return null;
  const parsed = parseJson(row.payload_json, {});
  const payload = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  return { ...row, payload };
}

export function listThemeProposals(db) {
  return db.prepare('SELECT * FROM theme_proposals ORDER BY id DESC').all().map(row => {
    const proposal = mapProposal(row);
    const rawThreadIds = proposal.payload.threadIds;
    const threadIds = Array.isArray(rawThreadIds)
      ? rawThreadIds.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 200).slice(0, 1000)
      : [];
    return {
      ...proposal,
      conversations: threadIds.length === 0 ? [] : db.prepare(`SELECT c.thread_id,
        (SELECT subject FROM messages m WHERE m.thread_id = c.thread_id
          ORDER BY m.date DESC, m.id DESC LIMIT 1) AS subject
        FROM conversations c WHERE c.thread_id IN (${threadIds.map(() => '?').join(',')})
        ORDER BY c.thread_id`).all(...threadIds),
    };
  });
}

export function proposeTheme(db, input, { now: nowValue = Date.now() } = {}) {
  assertKeys(input, new Set(['action', 'themeName', 'destinationName', 'reason']));
  const action = input.action;
  if (!ACTIONS.has(action)) throw fail('Action de thème invalide');
  const themeName = cleanText(input.themeName, 'Thème source', 255, { required: true });
  let destinationName = cleanText(input.destinationName, 'Thème destination', 255);
  if (destinationName === 'Sans thème') destinationName = null;
  const reason = cleanText(input.reason, 'Justification', 2000, { required: true });
  const now = timestamp(nowValue);
  const source = themeRow(db, themeName);
  if (action !== 'create' && !source) throw fail('Thème source introuvable', 404);
  if (action === 'create' && source) throw fail('Ce thème existe déjà', 409);
  if (action === 'create' && destinationName) throw fail('Une création ne prend pas de destination');
  if (['rename', 'merge'].includes(action) && !destinationName) throw fail('Destination requise');
  if (action === 'rename' && themeRow(db, destinationName)) throw fail('Le nom de destination existe déjà', 409);
  if (action === 'merge' && (!themeRow(db, destinationName) || destinationName === themeName)) {
    throw fail('Destination de fusion active et distincte requise');
  }
  if (action === 'delete' && destinationName === themeName) {
    throw fail('La destination de suppression doit être distincte');
  }
  if (action === 'delete' && destinationName && !themeRow(db, destinationName)) {
    throw fail('Destination de suppression introuvable', 404);
  }
  const threadIds = action === 'create' ? [] : affectedThreads(db, themeName);
  const payload = {
    version: 1,
    reason,
    threadIds,
    remoteOperationsPreview: remotePreview(db, threadIds, themeName, destinationName),
    remoteExecuted: false,
  };
  const result = db.prepare(`INSERT INTO theme_proposals
    (action, theme_name, destination_name, payload_json, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'proposed', ?, ?)`).run(
    action, themeName, destinationName, JSON.stringify(payload), now, now,
  );
  return mapProposal(db.prepare('SELECT * FROM theme_proposals WHERE id = ?').get(Number(result.lastInsertRowid)));
}

function copyAnalysisWithTheme(db, analysis, themeName, proposalId, now) {
  const storedLabels = parseJson(analysis.proposed_labels_json, []);
  const proposedLabels = (Array.isArray(storedLabels) ? storedLabels : []).filter(Boolean).map(label => {
    if (typeof label === 'string' || label.kind !== 'theme') return label;
    return themeName ? { ...label, name: `ZeroMail/${themeName}`, value: themeName, labelId: null } : null;
  }).filter(Boolean);
  db.prepare('UPDATE analyses SET selected = 0 WHERE id = ?').run(analysis.id);
  const result = db.prepare(`INSERT INTO analyses
    (thread_id, message_id, legacy_key, one_liner, type, confidence, justification, theme,
     importance, proposed_labels_json, deadline_at, deadline_source, deadline_origin,
     deadline_timezone, deadline_relative, urgency_estimated_at, source_version, analysis_version,
     needs_revalidation, manual, selected, created_at, phishing_json)
    VALUES (?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`).run(
    analysis.thread_id,
    analysis.message_id,
    analysis.one_liner,
    analysis.type,
    `${analysis.justification ?? ''} Thème réaffecté par la proposition #${proposalId} validée manuellement.`.trim(),
    themeName,
    analysis.importance,
    JSON.stringify(proposedLabels),
    analysis.deadline_at,
    analysis.deadline_source,
    analysis.deadline_origin,
    analysis.deadline_timezone,
    analysis.deadline_relative,
    analysis.urgency_estimated_at,
    analysis.source_version,
    analysis.analysis_version,
    analysis.needs_revalidation,
    now,
    analysis.phishing_json,
  );
  return Number(result.lastInsertRowid);
}

export function acceptThemeProposal(db, id, { now: nowValue = Date.now(), confirm = false } = {}) {
  if (confirm !== true) throw fail('Confirmation explicite requise pour le thème', 409);
  const proposal = mapProposal(db.prepare('SELECT * FROM theme_proposals WHERE id = ?').get(id));
  if (!proposal) throw fail('Proposition de thème introuvable', 404);
  if (proposal.status !== 'proposed') throw fail('Proposition déjà décidée', 409);
  const now = timestamp(nowValue);
  const before = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
  db.exec('BEGIN IMMEDIATE;');
  try {
    const current = db.prepare('SELECT status FROM theme_proposals WHERE id = ?').get(id);
    if (current.status !== 'proposed') throw fail('Proposition déjà décidée', 409);
    if (proposal.action === 'create') {
      if (themeRow(db, proposal.theme_name)) throw fail('Le thème existe déjà', 409);
      db.prepare("INSERT INTO themes (name, status, created_at, updated_at) VALUES (?, 'active', ?, ?)")
        .run(proposal.theme_name, now, now);
    } else {
      const source = themeRow(db, proposal.theme_name);
      if (!source) throw fail('Thème source introuvable', 404);
      const destination = proposal.destination_name;
      if (proposal.action === 'delete' && destination === proposal.theme_name) {
        throw fail('La destination de suppression doit être distincte');
      }
      if (proposal.action === 'rename' && themeRow(db, destination)) throw fail('Destination déjà existante', 409);
      if (['merge', 'delete'].includes(proposal.action) && destination && !themeRow(db, destination)) {
        throw fail('Destination introuvable', 404);
      }
      const analyses = db.prepare('SELECT * FROM analyses WHERE selected = 1 AND theme = ?').all(proposal.theme_name);
      for (const analysis of analyses) {
        copyAnalysisWithTheme(db, analysis, destination, id, now);
      }
      if (proposal.action === 'rename') {
        db.prepare("UPDATE themes SET name = ?, status = 'active', updated_at = ? WHERE id = ?")
          .run(destination, now, source.id);
      } else {
        db.prepare("UPDATE themes SET status = 'obsolete', updated_at = ? WHERE id = ?").run(now, source.id);
      }
      db.prepare(`UPDATE label_mappings SET status = 'obsolete', needs_validation = 0
        WHERE kind = 'theme' AND value = ?`).run(proposal.theme_name);
      db.prepare(`UPDATE labels SET status = 'obsolete', updated_at = ? WHERE id IN (
        SELECT label_id FROM label_mappings WHERE kind = 'theme' AND value = ? AND label_id IS NOT NULL
      )`).run(now, proposal.theme_name);
      if (destination) {
        const existing = db.prepare(`SELECT id FROM label_mappings
          WHERE kind = 'theme' AND value = ? LIMIT 1`).get(destination);
        if (!existing) {
          db.prepare(`INSERT INTO label_mappings
            (legacy_key, label_id, label_name, kind, value, status, needs_validation, created_at)
            VALUES (NULL, NULL, ?, 'theme', ?, 'pending', 1, ?)`).run(
            `ZeroMail/${destination}`, destination, now,
          );
        }
      }
    }
    db.prepare(`UPDATE theme_proposals SET status = 'accepted', decided_at = ?, updated_at = ?,
      payload_json = ? WHERE id = ?`).run(now, now, JSON.stringify({
      ...proposal.payload,
      acceptedAt: now,
      remoteExecuted: false,
    }), id);
    const after = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
    if (after !== before) throw fail('Le nombre de conversations a changé : annulation');
    db.exec('COMMIT;');
    return { proposal: mapProposal(db.prepare('SELECT * FROM theme_proposals WHERE id = ?').get(id)), before, after };
  } catch (error) {
    try { db.exec('ROLLBACK;') } catch {}
    throw error;
  }
}

export function cancelThemeProposal(db, id, { now: nowValue = Date.now() } = {}) {
  const proposal = db.prepare('SELECT * FROM theme_proposals WHERE id = ?').get(id);
  if (!proposal) throw fail('Proposition de thème introuvable', 404);
  if (proposal.status !== 'proposed') throw fail('Proposition déjà décidée', 409);
  const now = timestamp(nowValue);
  db.prepare(`UPDATE theme_proposals SET status = 'cancelled', decided_at = ?, updated_at = ? WHERE id = ?`)
    .run(now, now, id);
  return mapProposal(db.prepare('SELECT * FROM theme_proposals WHERE id = ?').get(id));
}

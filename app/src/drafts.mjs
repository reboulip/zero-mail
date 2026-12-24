function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function timestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw fail('Horodatage de brouillon invalide');
  return date.toISOString();
}

export function insertSlotIntoLocalDraft(db, threadId, slotId, { now: nowValue = Date.now() } = {}) {
  if (!Number.isSafeInteger(slotId) || slotId <= 0) throw fail('Créneau invalide');
  const slot = db.prepare('SELECT * FROM proposed_slots WHERE id = ? AND thread_id = ?').get(slotId, threadId);
  if (!slot) throw fail('Créneau introuvable pour cette conversation', 404);
  const conversation = db.prepare('SELECT source_version FROM conversations WHERE thread_id = ?').get(threadId);
  if (!conversation) throw fail('Conversation introuvable', 404);
  const now = timestamp(nowValue);
  db.exec('BEGIN IMMEDIATE;');
  try {
    const existing = db.prepare(`SELECT * FROM drafts
      WHERE thread_id = ? AND remote_id IS NULL ORDER BY id DESC LIMIT 1`).get(threadId);
    if (existing?.content_text.includes(slot.label)) {
      db.exec('COMMIT;');
      return { draft: existing, slot, inserted: false };
    }
    const content = existing?.content_text ? `${existing.content_text}\n\n${slot.label}` : slot.label;
    let draft;
    if (existing) {
      db.prepare(`UPDATE drafts SET content_text = ?, source_version = ?, updated_at = ?,
        needs_revalidation = 0 WHERE id = ?`).run(content, conversation.source_version, now, existing.id);
      draft = db.prepare('SELECT * FROM drafts WHERE id = ?').get(existing.id);
    } else {
      const message = db.prepare(`SELECT id FROM messages WHERE thread_id = ?
        ORDER BY date DESC, id DESC LIMIT 1`).get(threadId);
      const result = db.prepare(`INSERT INTO drafts
        (thread_id, message_id, legacy_key, content_text, remote_id, source_version, status,
         needs_revalidation, created_at, updated_at)
        VALUES (?, ?, NULL, ?, NULL, ?, 'candidate', 0, ?, ?)`).run(
        threadId, message?.id ?? null, content, conversation.source_version, now, now,
      );
      draft = db.prepare('SELECT * FROM drafts WHERE id = ?').get(Number(result.lastInsertRowid));
    }
    db.exec('COMMIT;');
    return { draft, slot, inserted: true };
  } catch (error) {
    try { db.exec('ROLLBACK;') } catch {}
    throw error;
  }
}

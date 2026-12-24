import { DEFAULT_SETTINGS } from './settings.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const IMPORTANCE = { haute: 0, moyenne: 1, basse: 2 };

function time(value) {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function analysisOf(conversation) {
  return conversation.analysis ?? conversation;
}

function ageOf(conversation, now) {
  const explicit = time(conversation.inbox_since);
  const fallback = time(conversation.oldest_message_at);
  const start = explicit ?? fallback;
  return {
    ageDays: start === null ? null : Math.max(0, (now - start) / DAY),
    ageEstimated: explicit === null,
  };
}

export function attentionFor(conversation, settings = DEFAULT_SETTINGS, now = Date.now()) {
  const analysis = analysisOf(conversation);
  const signals = [];
  if (conversation.decision_status === 'failed') {
    signals.push({ level: 1, code: 'failed', label: 'Décision en échec' });
  }

  const deadline = time(analysis.deadline_at);
  const origin = analysis.deadline_origin;
  if (deadline !== null && (origin === 'declared' || origin === 'confirmed')) {
    const delta = deadline - now;
    if (delta < 0) {
      signals.push({ level: 2, code: 'late', label: 'En retard' });
    } else if (delta <= settings.urgency_hours * HOUR) {
      signals.push({ level: 3, code: 'urgent', label: `Urgent · ≤ ${settings.urgency_hours} h` });
    } else if (delta <= settings.soon_days * DAY) {
      signals.push({ level: 4, code: 'soon', label: `Échéance proche · ≤ ${settings.soon_days} j` });
    }
  }

  if (origin === 'estimated' || analysis.urgency_estimated_at) {
    signals.push({ level: 6, code: 'estimated', label: 'Urgence estimée à vérifier' });
  }

  const { ageDays, ageEstimated } = ageOf(conversation, now);
  if (ageDays !== null && ageDays >= settings.aging_strong_days) {
    signals.push({
      level: 5,
      code: 'aging_strong',
      label: `${ageEstimated ? 'Âge estimé' : 'Ancienneté'} · ${Math.floor(ageDays)} j · marquage fort`,
    });
  } else if (ageDays !== null && ageDays >= settings.aging_watch_days) {
    signals.push({
      level: 7,
      code: 'aging_watch',
      label: `${ageEstimated ? 'Âge estimé' : 'Ancienneté'} · ${Math.floor(ageDays)} j · à surveiller`,
    });
  }

  const primary = [...signals].sort((a, b) => a.level - b.level)[0] ?? {
    level: 8,
    code: 'none',
    label: ageDays === null ? 'Ancienneté indisponible' : 'Aucun signal prioritaire',
  };
  return { ...primary, signals, ageDays, ageEstimated };
}

function compareText(a, b) {
  return normalizeText(a).localeCompare(normalizeText(b), 'fr', { sensitivity: 'base' });
}

function compareDateDesc(a, b) {
  const left = time(a.last_message_at);
  const right = time(b.last_message_at);
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return right - left;
}

export function compareConversations(a, b, settings = DEFAULT_SETTINGS, now = Date.now(), sort = 'priority') {
  if (sort === 'date') return compareDateDesc(a, b) || a.thread_id.localeCompare(b.thread_id);
  if (sort === 'sender') return compareText(a.sender, b.sender) || a.thread_id.localeCompare(b.thread_id);
  if (sort === 'subject') return compareText(a.subject, b.subject) || a.thread_id.localeCompare(b.thread_id);
  if (sort === 'urgency') {
    return attentionFor(a, settings, now).level - attentionFor(b, settings, now).level
      || (time(analysisOf(a).deadline_at) ?? Number.POSITIVE_INFINITY)
        - (time(analysisOf(b).deadline_at) ?? Number.POSITIVE_INFINITY)
      || a.thread_id.localeCompare(b.thread_id);
  }
  if (sort === 'aging') {
    const left = attentionFor(a, settings, now).ageDays;
    const right = attentionFor(b, settings, now).ageDays;
    return (right ?? -1) - (left ?? -1) || a.thread_id.localeCompare(b.thread_id);
  }
  return attentionFor(a, settings, now).level - attentionFor(b, settings, now).level
    || (IMPORTANCE[a.importance] ?? 3) - (IMPORTANCE[b.importance] ?? 3)
    || compareDateDesc(a, b)
    || a.thread_id.localeCompare(b.thread_id);
}

export function sortConversations(conversations, settings = DEFAULT_SETTINGS, now = Date.now(), sort = 'priority') {
  return [...conversations].sort((a, b) => compareConversations(a, b, settings, now, sort));
}

export function countConversations(conversations, filtered = conversations) {
  const byType = { alire: 0, action: 0, reponse: 0, inclassable: 0 };
  for (const conversation of conversations) {
    if (Object.hasOwn(byType, conversation.type)) byType[conversation.type] += 1;
  }
  return {
    total: conversations.length,
    filtered: filtered.length,
    byType,
    unanalyzed: conversations.filter(conversation => conversation.type === null).length,
  };
}

function matchesAttention(conversation, expected, settings, now) {
  if (!expected || expected === 'all') return true;
  const attention = attentionFor(conversation, settings, now);
  if (expected === 'critique') return attention.level <= 3;
  if (expected === 'intermediaire') return attention.level >= 4 && attention.level <= 6;
  if (expected === 'info') return attention.level >= 7;
  return attention.code === expected;
}

export function filterConversations(conversations, filters = {}, settings = DEFAULT_SETTINGS, now = Date.now()) {
  const search = normalizeText(filters.search);
  return conversations.filter(conversation => {
    if (filters.type && filters.type !== 'all' && conversation.type !== filters.type) return false;
    if (filters.read === 'unread' && Number(conversation.unread) !== 1) return false;
    if (filters.read === 'read' && Number(conversation.unread) !== 0) return false;
    if (filters.theme && filters.theme !== 'all') {
      const theme = conversation.theme || 'Sans thème';
      if (theme !== filters.theme) return false;
    }
    if (filters.sender && !normalizeText(conversation.sender).includes(normalizeText(filters.sender))) return false;
    if (!matchesAttention(conversation, filters.attention, settings, now)) return false;
    if (filters.decision && filters.decision !== 'all') {
      if (filters.decision === 'none' ? conversation.decision_status !== null : conversation.decision_status !== filters.decision) return false;
    }
    if (filters.gapOpen === true && Number(conversation.open_gaps) === 0) return false;
    if (filters.treatment && filters.treatment !== 'all') {
      const analysis = analysisOf(conversation);
      const states = {
        task: Boolean(conversation.task),
        draft: Boolean(conversation.draft_status || conversation.has_drafts),
        decision: ['pending', 'failed', 'in_progress'].includes(conversation.decision_status),
        revalider: conversation.analysis_state === 'revalidate' || analysis.needs_revalidation === 1 || conversation.needs_revalidation === 1,
        none: !conversation.task && !conversation.draft_status && !conversation.has_drafts && !conversation.decision_status,
      };
      if (!states[filters.treatment]) return false;
    }
    if (search) {
      const analysis = analysisOf(conversation);
      const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
      const haystack = normalizeText([
        conversation.sender,
        conversation.subject,
        conversation.one_liner,
        conversation.theme,
        conversation.content_text,
        conversation.search_text,
        analysis.justification,
        ...messages.flatMap(message => [message.sender, message.subject, message.snippet, message.content_text]),
      ].filter(Boolean).join(' '));
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

export function normalizeSubject(value) {
  let subject = String(value ?? '').trim();
  while (/^(re|fw|fwd)\s*:/i.test(subject)) subject = subject.replace(/^(re|fw|fwd)\s*:\s*/i, '');
  return normalizeText(subject);
}

function dateGroup(conversation, settings) {
  const value = time(conversation.last_message_at);
  if (value === null) return 'Date indisponible';
  try {
    return new Intl.DateTimeFormat('fr-CA', {
      timeZone: settings.time_zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(value));
  } catch {
    return new Date(value).toISOString().slice(0, 10);
  }
}

export function groupConversations(conversations, groupBy = 'none', settings = DEFAULT_SETTINGS) {
  if (groupBy === 'none') return [{ key: 'all', label: 'Toutes', conversations: [...conversations] }];
  const groups = new Map();
  for (const conversation of conversations) {
    let label;
    if (groupBy === 'theme') label = conversation.theme || 'Sans thème';
    else if (groupBy === 'sender') label = conversation.sender || 'Expéditeur indisponible';
    else if (groupBy === 'subject') label = normalizeSubject(conversation.subject) || 'Objet indisponible';
    else if (groupBy === 'date') label = dateGroup(conversation, settings);
    else throw new Error(`Groupement inconnu : ${groupBy}`);
    if (!groups.has(label)) groups.set(label, { key: label, label, conversations: [] });
    groups.get(label).conversations.push(conversation);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr', { numeric: true }));
}

export function emptyState({ total, filtered, type, typeCount, analysisState }) {
  if (total === 0) return 'inbox_empty';
  if (type === 'inclassable' && typeCount === 0) return 'no_inclassable';
  if (filtered === 0) return 'no_results';
  if (analysisState === 'pending') return 'analysis_pending';
  if (analysisState === 'unavailable') return 'analysis_unavailable';
  return null;
}

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SETTINGS } from '../app/src/settings.mjs';
import {
  attentionFor,
  compareConversations,
  countConversations,
  emptyState,
  filterConversations,
  groupConversations,
  sortConversations,
} from '../app/src/model.mjs';

const NOW = Date.parse('2026-03-17T12:00:00.000Z');
const ISO = value => new Date(value).toISOString();

function conversation(overrides = {}) {
  return {
    thread_id: 'thread-1',
    subject: 'Sujet',
    sender: 'Alice <alice@example.com>',
    last_message_at: ISO(NOW),
    oldest_message_at: ISO(NOW),
    inbox_since: ISO(NOW),
    inbox_since_estimated: 0,
    type: 'action',
    theme: 'Client',
    importance: 'haute',
    unread: 1,
    analysis: {
      deadline_at: null,
      deadline_origin: null,
      urgency_estimated_at: null,
      needs_revalidation: 0,
    },
    decision_status: null,
    open_gaps: 0,
    task: null,
    draft_status: null,
    content_text: '',
    ...overrides,
  };
}

function withDeadline(value, origin = 'declared') {
  return conversation({
    analysis: { deadline_at: ISO(value), deadline_origin: origin, urgency_estimated_at: null, needs_revalidation: 0 },
  });
}

test('les seuils de retard, urgence et échéance proche sont exacts', () => {
  assert.equal(attentionFor(withDeadline(NOW - 1), DEFAULT_SETTINGS, NOW).code, 'late');
  assert.equal(attentionFor(withDeadline(NOW), DEFAULT_SETTINGS, NOW).code, 'urgent');
  assert.equal(attentionFor(withDeadline(NOW + 48 * 3600_000), DEFAULT_SETTINGS, NOW).code, 'urgent');
  assert.equal(attentionFor(withDeadline(NOW + 48 * 3600_000 + 1), DEFAULT_SETTINGS, NOW).code, 'soon');
  assert.equal(attentionFor(withDeadline(NOW + 7 * 24 * 3600_000), DEFAULT_SETTINGS, NOW).code, 'soon');
  assert.equal(attentionFor(withDeadline(NOW + 7 * 24 * 3600_000 + 1), DEFAULT_SETTINGS, NOW).level, 8);
});

test('une estimation ne devient jamais un retard et reste à vérifier', () => {
  const estimated = attentionFor(withDeadline(NOW - 3600_000, 'estimated'), DEFAULT_SETTINGS, NOW);
  assert.equal(estimated.level, 6);
  assert.equal(estimated.code, 'estimated');
  assert.notEqual(estimated.code, 'late');
  const urgency = conversation({
    analysis: { deadline_at: null, deadline_origin: null, urgency_estimated_at: ISO(NOW + 3600_000), needs_revalidation: 0 },
  });
  assert.equal(attentionFor(urgency, DEFAULT_SETTINGS, NOW).code, 'estimated');
});

test('les seuils d ancienneté et le repli estimé sont explicite', () => {
  const base = { analysis: { deadline_at: null, deadline_origin: null, urgency_estimated_at: null } };
  assert.equal(attentionFor(conversation({ ...base, inbox_since: ISO(NOW - 14 * 24 * 3600_000 - 23 * 3600_000) }), DEFAULT_SETTINGS, NOW).level, 8);
  assert.equal(attentionFor(conversation({ ...base, inbox_since: ISO(NOW - 15 * 24 * 3600_000) }), DEFAULT_SETTINGS, NOW).code, 'aging_watch');
  assert.equal(attentionFor(conversation({ ...base, inbox_since: ISO(NOW - 30 * 24 * 3600_000) }), DEFAULT_SETTINGS, NOW).code, 'aging_strong');
  const fallback = attentionFor(conversation({
    ...base,
    inbox_since: null,
    inbox_since_estimated: 1,
    oldest_message_at: ISO(NOW - 30 * 24 * 3600_000),
    last_message_at: ISO(NOW),
  }), DEFAULT_SETTINGS, NOW);
  assert.equal(fallback.code, 'aging_strong');
  assert.equal(fallback.ageEstimated, true);
  assert.match(fallback.label, /estimé/i);
});

test('le tri initial ordonne les huit niveaux et ne confond pas gap et échec', () => {
  const rows = [
    conversation({ thread_id: 'other' }),
    conversation({ thread_id: 'watch', inbox_since: ISO(NOW - 15 * 24 * 3600_000) }),
    conversation({ thread_id: 'estimated', analysis: { deadline_at: ISO(NOW - 1000), deadline_origin: 'estimated', urgency_estimated_at: null } }),
    conversation({ thread_id: 'strong', inbox_since: ISO(NOW - 30 * 24 * 3600_000) }),
    conversation({ thread_id: 'soon', analysis: { deadline_at: ISO(NOW + 72 * 3600_000), deadline_origin: 'confirmed', urgency_estimated_at: null } }),
    conversation({ thread_id: 'urgent', analysis: { deadline_at: ISO(NOW + 3600_000), deadline_origin: 'declared', urgency_estimated_at: null } }),
    conversation({ thread_id: 'late', analysis: { deadline_at: ISO(NOW - 1000), deadline_origin: 'declared', urgency_estimated_at: null } }),
    conversation({ thread_id: 'failed', decision_status: 'failed' }),
    conversation({ thread_id: 'gap', open_gaps: 1 }),
  ];
  const sorted = sortConversations(rows, DEFAULT_SETTINGS, NOW);
  assert.deepEqual(sorted.map(row => row.thread_id), [
    'failed', 'late', 'urgent', 'soon', 'strong', 'estimated', 'watch', 'gap', 'other',
  ]);
  assert.equal(attentionFor(rows.at(-1), DEFAULT_SETTINGS, NOW).level, 8);
});

test('le départage utilise importance puis date décroissante', () => {
  const lowRecent = conversation({ thread_id: 'low', importance: 'basse', last_message_at: ISO(NOW) });
  const highOld = conversation({ thread_id: 'high', importance: 'haute', last_message_at: ISO(NOW - 1000) });
  const highRecent = conversation({ thread_id: 'recent', importance: 'haute', last_message_at: ISO(NOW + 1000) });
  assert.deepEqual(
    sortConversations([lowRecent, highOld, highRecent], DEFAULT_SETTINGS, NOW).map(row => row.thread_id),
    ['recent', 'high', 'low'],
  );
  assert.ok(compareConversations(highOld, lowRecent, DEFAULT_SETTINGS, NOW) < 0);
});

test('les filtres et la recherche locale sont combinables et réinitialisables', () => {
  const rows = [
    conversation({ thread_id: 'a', type: 'action', unread: 1, theme: 'Client', sender: 'Alice', decision_status: 'pending', task: { status: 'todo' }, content_text: 'contenu secret' }),
    conversation({ thread_id: 'b', type: 'reponse', unread: 0, theme: 'Facturation', sender: 'Bob', decision_status: 'failed', open_gaps: 1 }),
    conversation({ thread_id: 'c', type: 'action', unread: 0, theme: 'Client', sender: 'Alice' }),
  ];
  assert.deepEqual(filterConversations(rows, { type: 'action', read: 'unread', theme: 'Client' }, DEFAULT_SETTINGS, NOW).map(row => row.thread_id), ['a']);
  assert.deepEqual(filterConversations(rows, { sender: 'Alice' }, DEFAULT_SETTINGS, NOW).map(row => row.thread_id), ['a', 'c']);
  assert.deepEqual(filterConversations(rows, { decision: 'failed' }, DEFAULT_SETTINGS, NOW).map(row => row.thread_id), ['b']);
  assert.deepEqual(filterConversations(rows, { gapOpen: true }, DEFAULT_SETTINGS, NOW).map(row => row.thread_id), ['b']);
  assert.deepEqual(filterConversations(rows, { treatment: 'task' }, DEFAULT_SETTINGS, NOW).map(row => row.thread_id), ['a']);
  assert.deepEqual(filterConversations(rows, { search: 'secret' }, DEFAULT_SETTINGS, NOW).map(row => row.thread_id), ['a']);
  assert.equal(filterConversations(rows, {}, DEFAULT_SETTINGS, NOW).length, 3);
});

test('les compteurs distinguent total non filtré et résultat filtré', () => {
  const rows = [
    conversation({ thread_id: 'a', type: 'action' }),
    conversation({ thread_id: 'b', type: 'action' }),
    conversation({ thread_id: 'c', type: 'reponse' }),
    conversation({ thread_id: 'd', type: null }),
  ];
  const counts = countConversations(rows, [rows[0]]);
  assert.equal(counts.total, 4);
  assert.equal(counts.filtered, 1);
  assert.deepEqual(counts.byType, { alire: 0, action: 2, reponse: 1, inclassable: 0 });
  assert.equal(counts.unanalyzed, 1);
});

test('les tris et groupements sont déterministes et sans doublon', () => {
  const rows = [
    conversation({ thread_id: 'a', subject: 'Re: Contrat', sender: 'Bob', theme: null, last_message_at: ISO(NOW - 1000) }),
    conversation({ thread_id: 'b', subject: 'Contrat', sender: 'Alice', theme: 'Client', last_message_at: ISO(NOW) }),
    conversation({ thread_id: 'c', subject: 'Autre', sender: 'Alice', theme: 'Client', last_message_at: ISO(NOW + 1000) }),
  ];
  assert.deepEqual(sortConversations(rows, DEFAULT_SETTINGS, NOW, 'date').map(row => row.thread_id), ['c', 'b', 'a']);
  assert.deepEqual(sortConversations(rows, DEFAULT_SETTINGS, NOW, 'sender').map(row => row.thread_id), ['b', 'c', 'a']);
  const themes = groupConversations(rows, 'theme', DEFAULT_SETTINGS);
  assert.deepEqual(themes.map(group => group.label), ['Client', 'Sans thème']);
  assert.equal(themes.flatMap(group => group.conversations).length, rows.length);
  const subjects = groupConversations(rows, 'subject', DEFAULT_SETTINGS);
  const contract = subjects.find(group => group.label === 'contrat');
  assert.deepEqual(contract.conversations.map(row => row.thread_id).sort(), ['a', 'b']);
  assert.equal(subjects.flatMap(group => group.conversations).length, rows.length);
});

test('les états vides sont distingués', () => {
  assert.equal(emptyState({ total: 0, filtered: 0 }), 'inbox_empty');
  assert.equal(emptyState({ total: 3, filtered: 0 }), 'no_results');
  assert.equal(emptyState({ total: 3, filtered: 0, type: 'inclassable', typeCount: 0 }), 'no_inclassable');
  assert.equal(emptyState({ total: 1, filtered: 1, analysisState: 'unavailable' }), 'analysis_unavailable');
  assert.equal(emptyState({ total: 1, filtered: 1, analysisState: 'ready' }), null);
});

test('les quatre vues partitionnent les conversations classifiées sans doublon', () => {
  const rows = ['alire', 'action', 'reponse', 'inclassable'].map((type, index) => conversation({ thread_id: type, type }));
  const counts = countConversations(rows);
  assert.equal(counts.total, 4);
  assert.equal(Object.values(counts.byType).reduce((sum, value) => sum + value, 0), counts.total);
  for (const type of Object.keys(counts.byType)) {
    assert.deepEqual(filterConversations(rows, { type }, DEFAULT_SETTINGS, NOW).map(row => row.thread_id), [type]);
  }
});

test('les tris urgence et ancienneté et les groupements expéditeur et date sont couvrants', () => {
  const rows = [
    conversation({ thread_id: 'later', sender: 'Bob', analysis: { deadline_at: ISO(NOW + 72 * 3600_000), deadline_origin: 'declared' } }),
    conversation({ thread_id: 'soon', sender: 'Alice', analysis: { deadline_at: ISO(NOW + 3600_000), deadline_origin: 'declared' } }),
    conversation({ thread_id: 'old', sender: 'Alice', inbox_since: ISO(NOW - 40 * 24 * 3600_000), last_message_at: ISO(NOW - 40 * 24 * 3600_000) }),
  ];
  assert.deepEqual(sortConversations(rows, DEFAULT_SETTINGS, NOW, 'urgency').map(row => row.thread_id), ['soon', 'later', 'old']);
  assert.deepEqual(sortConversations(rows, DEFAULT_SETTINGS, NOW, 'aging').map(row => row.thread_id), ['old', 'later', 'soon']);
  for (const groupBy of ['sender', 'date']) {
    const groups = groupConversations(rows, groupBy, DEFAULT_SETTINGS);
    assert.equal(groups.flatMap(group => group.conversations).length, rows.length);
    assert.equal(new Set(groups.flatMap(group => group.conversations.map(row => row.thread_id))).size, rows.length);
  }
});

test('importance, échéance et ancienneté restent trois signaux indépendants', () => {
  const row = conversation({
    importance: 'haute',
    inbox_since: ISO(NOW - 30 * 24 * 3600_000),
    analysis: { deadline_at: null, deadline_origin: null, urgency_estimated_at: null },
  });
  const attention = attentionFor(row, DEFAULT_SETTINGS, NOW);
  assert.equal(row.importance, 'haute');
  assert.equal(row.analysis.deadline_at, null);
  assert.equal(attention.code, 'aging_strong');
});

test('une modification de seuil recalcule les signaux sans analysis IA', () => {
  const row = withDeadline(NOW + 2 * 3600_000);
  assert.equal(attentionFor(row, DEFAULT_SETTINGS, NOW).code, 'urgent');
  const changed = { ...DEFAULT_SETTINGS, urgency_hours: 1 };
  assert.equal(attentionFor(row, changed, NOW).code, 'soon');
});

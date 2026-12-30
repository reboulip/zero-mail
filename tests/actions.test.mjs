import { test } from 'node:test';
import assert from 'node:assert/strict';

import { actionsForConversation } from '../app/src/actions.mjs';

const base = { thread_id: 'thread-1', type: 'alire' };

test('À lire propose une action directe qui annonce aussi l’archivage', () => {
  const actions = actionsForConversation(base);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].actionType, 'mark_read_archive');
  assert.equal(actions[0].primary, true);
  assert.match(actions[0].description, /archive/i);
});

test('Action à faire expose les actions directes et la tâche dans le détail', () => {
  const conversation = { ...base, type: 'action' };
  const list = actionsForConversation(conversation, 'list');
  assert.deepEqual(list.map(action => action.actionType), ['action_done', 'ignore_archive']);
  assert.equal(list.filter(action => action.primary).length, 1);

  const detail = actionsForConversation(conversation, 'detail');
  assert.ok(detail.some(action => action.focusTarget === 'task-panel'));
  assert.equal(detail.filter(action => action.primary).length, 1);
});

test('Réponse attendue adapte l’action primaire au contexte et à l’envoi constaté', () => {
  const conversation = { ...base, type: 'reponse' };
  const list = actionsForConversation(conversation, 'list');
  assert.equal(list[0].actionType, 'reply_external');
  assert.equal(list[0].primary, true);
  assert.ok(list.some(action => action.focusTarget === 'draft-panel'));

  const detail = actionsForConversation(conversation, 'detail');
  assert.equal(detail[0].focusTarget, 'draft-panel');
  assert.equal(detail[0].primary, true);
  assert.equal(detail.filter(action => action.primary).length, 1);

  const sent = actionsForConversation({ ...conversation, sent_archive_suggested: true }, 'detail');
  assert.equal(sent[0].actionType, 'sent_archive');
  assert.equal(sent[0].primary, true);
  assert.equal(sent.filter(action => action.primary).length, 1);
});

test('Inclassable impose la ventilation au lieu d’un archivage direct', () => {
  for (const type of ['inclassable', null, 'unknown']) {
    const actions = actionsForConversation({ ...base, type });
    assert.equal(actions.length, 1);
    assert.equal(actions[0].focusTarget, 'correction-panel');
    assert.equal(actions[0].actionType, undefined);
    assert.equal(actions[0].primary, true);
  }
});

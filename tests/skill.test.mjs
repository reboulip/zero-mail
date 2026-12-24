import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const skill = readFileSync(new URL('../.vibe/skills/mail-assistant/SKILL.md', import.meta.url), 'utf8');

test('la description du skill est un scalaire YAML entre guillemets', () => {
  assert.match(skill, /^description: "[^"]+"$/m);
});

test('le skill interdit tout envoi de mail, même après validation', () => {
  assert.match(skill, /Aucun envoi de mail[^\n]*sous aucune forme/);
  assert.doesNotMatch(skill, /envoi[^\n]*sans validation explicite/i);
  assert.doesNotMatch(skill, /validation explicite supplémentaire pour tout envoi/);
});

test('le skill ne propose aucun appel de modification Calendar', () => {
  assert.match(skill, /Calendar est en lecture seule/);
  assert.doesNotMatch(skill, /tools\.connector_google_calendar\.(?:create_event|update_event|delete_event|invite_participants)/);
});

test('le skill D5 borne la whitelist, la reprise et la loop explicite', () => {
  assert.match(skill, /createD5Validator/);
  assert.match(skill, /reconcileOperation/);
  assert.match(skill, /au plus un/);
  assert.match(skill, /sessionActive: true/);
  assert.match(skill, /explicitTrigger: true/);
  assert.match(skill, /sync_requested_review_request/);
  assert.doesNotMatch(skill, /tools\.connector_gmail\.(?:send|delete|report_spam)/);
  assert.doesNotMatch(skill, /executeApplicationRequest\(db, requestId, \{\s*adapter,\s*validator: null/);
});

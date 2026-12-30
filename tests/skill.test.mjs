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

test('le skill documente inbox complète et réconciliation incrémentale sans prétendre un test connecteur', () => {
  assert.match(skill, /toute l'inbox[\s\S]*in:inbox/);
  assert.match(skill, /conversations nouvelles ou modifiées/);
  assert.match(skill, /une conversation inchangée n'est ni retéléchargée ni réanalysée/);
  assert.match(skill, /inboxThreadIds[\s\S]*complet/);
});

test('le contrat documente envoi constaté, labels observés et suggestions sans action implicite', () => {
  const format = readFileSync(new URL('../.vibe/skills/mail-assistant/export-format.md', import.meta.url), 'utf8');
  for (const field of ['fromMe', 'remoteLabels', 'replyTo', 'authentication', 'deadlineRelative', 'calendarSuggestion']) {
    assert.match(format, new RegExp(field));
  }
  assert.match(format, /ne déclenche aucun archivage automatique/);
  assert.match(format, /aucune[\s\S]*lecture Calendar avant confirmation/);
  assert.match(skill, /N'effectuer aucun appel Calendar avant la[\s\S]*confirmation/);
});

test('le skill D4 distingue PATH et politique sans prétendre à une compatibilité Vibe Work', () => {
  assert.match(skill, /run-ingest\.ps1/);
  assert.match(skill, /run-ingest\.cmd/);
  assert.match(skill, /bash: node: command not found/);
  assert.match(skill, /ne suffit pas à distinguer/);
  assert.match(skill, /Vibe Work Desktop/);
  assert.match(skill, /opérations fichiers/);
  assert.match(skill, /connecteur\s+local/);
  assert.match(skill, /busy_timeout/);
  assert.match(skill, /ne jamais\s+demander à l'utilisateur d'arrêter `node\.exe`/i);
  assert.match(skill, /ne pas demander de commande manuelle, de base, d'archive/);
  assert.doesNotMatch(skill, /indique un shell bash au PATH réduit/);
  assert.doesNotMatch(skill, /cmd\.exe \/c[^\n]*fonctionne/);
});

test('le skill et le README documentent le listing sobre et le nettoyage du staging', () => {
  assert.match(skill, /sans `payload`, `payload_json`/);
  assert.match(skill, /staging\.deleted/);
  assert.match(skill, /Suppression du staging impossible/);
  const format = readFileSync(new URL('../.vibe/skills/mail-assistant/export-format.md', import.meta.url), 'utf8');
  assert.match(format, /même en cas d'erreur/);
  assert.match(format, /Suppression du staging impossible/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /Vibe Work Desktop/);
  assert.match(readme, /ne sont\s+pas un contournement de Vibe Work Desktop/);
  assert.match(readme, /sans `payload` ni `payload_json`/);
});

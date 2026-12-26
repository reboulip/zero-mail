import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveLocalAnalysis,
  detectPhishing,
  resolveFrenchDeadline,
} from '../app/src/local-analysis.mjs';

function message(overrides = {}) {
  return {
    id: 'message-1',
    sender: 'Alice <alice@example.com>',
    subject: 'Bonjour',
    date: '2026-03-17T08:30:00.000Z',
    snippet: 'Bonjour, merci pour votre message.',
    contentText: 'Bonjour, merci pour votre message.',
    contentHtml: null,
    attachments: [],
    ...overrides,
  };
}

test('les règles locales classent les cas clairs et laissent le cas ambigu inclassable', () => {
  assert.equal(deriveLocalAnalysis([message({ contentText: 'Pouvez-vous répondre à cette question ?' })]).type, 'reponse');
  assert.equal(deriveLocalAnalysis([message({ contentText: 'Merci de signer le contrat avant vendredi.' })]).type, 'action');
  assert.equal(deriveLocalAnalysis([message({ contentText: 'Newsletter mensuelle avec désinscription.' })]).type, 'alire');
  const ambiguous = deriveLocalAnalysis([message()]);
  assert.equal(ambiguous.type, 'inclassable');
  assert.equal(ambiguous.confidence, 0.2);
  assert.match(ambiguous.justification, /ventilation humaine/);
});

test('les dates françaises sont résolues depuis le message et le fuseau, pas depuis maintenant', () => {
  const friday = resolveFrenchDeadline([message({ contentText: 'Merci de répondre avant vendredi 18 h.' })], 'Europe/Paris');
  assert.equal(friday.deadlineAt, '2026-03-20T17:00:00.000Z');
  assert.equal(friday.deadlineOrigin, 'estimated');
  assert.equal(friday.deadlineRelative, true);
  assert.equal(friday.deadlineSource, 'avant vendredi 18 h');
  const threeDays = resolveFrenchDeadline([message({ contentText: 'Réponse dans trois jours.' })], 'Europe/Paris');
  assert.equal(threeDays.deadlineAt, friday.deadlineAt);
  const dst = resolveFrenchDeadline([message({
    date: '2026-03-28T08:30:00.000Z', contentText: 'Réunion demain à 18 h.',
  })], 'Europe/Paris');
  assert.equal(dst.deadlineAt, '2026-03-29T16:00:00.000Z');
});

test('le phishing expose les divergences et ne garantit jamais un message sans indicateur', () => {
  const suspect = detectPhishing([message({
    sender: 'Banque <alert@banque.example>',
    replyTo: 'Support <support@evil.example>',
    contentText: 'Urgent : vérifiez votre mot de passe et votre paiement.',
    contentHtml: '<a href="https://evil.example/login">https://banque.example</a>',
    authentication: { spf: 'pass', dkim: 'pass', dmarc: 'fail' },
  })]);
  assert.equal(suspect.status, 'suspect');
  assert.ok(suspect.motifs.some(motif => /Reply-To/.test(motif)));
  assert.ok(suspect.motifs.some(motif => /DMARC/.test(motif)));
  assert.ok(suspect.motifs.some(motif => /Domaine visible/.test(motif)));
  const unknown = detectPhishing([message()]);
  assert.equal(unknown.status, 'indeterminate');
  assert.ok(unknown.motifs.length > 0);
});

test('une demande de réunion produit seulement des paramètres Calendar modifiables', () => {
  const analysis = deriveLocalAnalysis([message({
    contentText: 'Peux-tu faire une réunion en visio avant vendredi ?',
  })], { timeZone: 'Europe/Paris' });
  assert.equal(analysis.calendarSuggestion.durationMinutes, 30);
  assert.equal(analysis.calendarSuggestion.location, 'Visio');
  assert.equal(analysis.calendarSuggestion.timeZone, 'Europe/Paris');
  assert.ok(analysis.calendarSuggestion.windowEnd > analysis.calendarSuggestion.windowStart);
  assert.match(analysis.calendarSuggestion.justification, /paramètres à confirmer/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { utcToZonedDateTime, zonedDateTimeToUtc } from '../app/src/timezone.mjs';

test('la conversion Europe/Paris respecte heure hiver et heure été', () => {
  assert.equal(zonedDateTimeToUtc('2026-01-15T09:30', 'Europe/Paris'), '2026-01-15T08:30:00.000Z');
  assert.equal(zonedDateTimeToUtc('2026-07-15T09:30', 'Europe/Paris'), '2026-07-15T07:30:00.000Z');
  assert.equal(utcToZonedDateTime('2026-01-15T08:30:00.000Z', 'Europe/Paris'), '2026-01-15T09:30');
  assert.equal(utcToZonedDateTime('2026-07-15T07:30:00.000Z', 'Europe/Paris'), '2026-07-15T09:30');
});

test('les fuseaux invalides et les heures locales inexistantes sont refusés', () => {
  assert.throws(() => zonedDateTimeToUtc('2026-01-15T09:30', 'Mars/Olympus'), /fuseau|IANA/i);
  assert.throws(() => zonedDateTimeToUtc('2026-03-29T02:30', 'Europe/Paris'), /inexistante|invalide/i);
  assert.throws(() => zonedDateTimeToUtc('not-a-date', 'Europe/Paris'), /format|date/i);
});

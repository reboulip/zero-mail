import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const specs = readFileSync(new URL('../docs/specs-fonctionnelles.md', import.meta.url), 'utf8');

test('SF-104 spécifie les garde-fous HTTP requis, est validée et prouvée', () => {
  const requirement = specs.match(/- \[x\] \*\*SF-104[\s\S]*?(?=\n\*\*Note de mise en œuvre)/);
  assert.ok(requirement, 'SF-104 doit être présente');
  for (const pattern of [
    /validée par l'utilisateur/,
    /127\.0\.0\.1:4319/,
    /`Host`/,
    /`Origin`/,
    /`Content-Type:\s*application\/json`/,
    /GET \/\.\.\/data\/zero-mail\.db/,
    /img-src 'self' data:/,
    /frame-ancestors 'none'/,
    /tests\/server\.test\.mjs/,
  ]) {
    assert.match(requirement[0], pattern);
  }
});

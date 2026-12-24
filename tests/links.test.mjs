import { test } from 'node:test';
import assert from 'node:assert/strict';

import { describeLink, extractLinks, linkText } from '../app/src/links.mjs';

test('un lien affiche son URL réelle et son domaine sans requête', () => {
  const link = describeLink('https://evil.example/login', 'https://bank.example');
  assert.equal(link.url, 'https://evil.example/login');
  assert.equal(link.domain, 'evil.example');
  assert.equal(link.divergent, true);
  assert.equal(link.blocked, false);
  assert.match(linkText(link), /https:\/\/evil\.example\/login/);
  assert.match(linkText(link), /evil\.example/);
  assert.match(linkText(link), /diffère|divergence|attention/i);
});

test('les schémas actifs sont bloqués et les liens sont seulement extraits du texte', () => {
  const blocked = describeLink('javascript:alert(1)', 'cliquer');
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.domain, null);
  const links = extractLinks('Voir https://bank.example puis https://evil.example/login.');
  assert.equal(links.length, 2);
  assert.deepEqual(links.map(link => link.domain), ['bank.example', 'evil.example']);
  assert.equal(extractLinks('javascript:alert(1)').length, 0);
});

test('un lien Markdown trompeur conserve le libellé et signale les deux domaines', () => {
  const links = extractLinks('Voir [https://bank.example](https://evil.example/login)');
  assert.equal(links.length, 1);
  assert.equal(links[0].domain, 'evil.example');
  assert.equal(links[0].divergent, true);
  assert.match(linkText(links[0]), /bank\.example/);
  assert.match(linkText(links[0]), /evil\.example/);
});

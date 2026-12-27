import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateAssets } from '../scripts/generate-assets.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function read(relative) {
  return readFileSync(join(ROOT, relative));
}

test('les assets versionnés correspondent au générateur sans dépendance', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zero-mail-assets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  generateAssets(dir);
  for (const name of ['zero-mail.svg', 'zero-mail.png', 'zero-mail-32.png', 'zero-mail.ico']) {
    const actual = readFileSync(join(dir, name));
    const expected = read(join('app/public/assets', name));
    if (name.endsWith('.svg')) {
      assert.equal(actual.toString('utf8').replace(/\r\n/g, '\n'), expected.toString('utf8').replace(/\r\n/g, '\n'), name);
    } else {
      assert.deepEqual(actual, expected, name);
    }
  }
});

test('le logo respecte la charte et les formats Windows', () => {
  const svg = read('app/public/assets/zero-mail.svg').toString('utf8');
  for (const color of ['#111214', '#E8E9EB', '#82B1E6', '#B3A2E0', '#292B30']) {
    assert.match(svg, new RegExp(color, 'i'));
  }
  assert.doesNotMatch(svg, /(?:href|src)=["']https?:\/\//i);
  assert.match(svg, /M14 27 32 11 50 27/);
  assert.match(svg, /M49 3 50\.5 7\.5 55 9/);

  const png = read('app/public/assets/zero-mail.png');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 256);
  assert.equal(png.readUInt32BE(20), 256);
  const small = read('app/public/assets/zero-mail-32.png');
  assert.equal(small.readUInt32BE(16), 32);
  assert.equal(small.readUInt32BE(20), 32);

  const ico = read('app/public/assets/zero-mail.ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 6);
  const sizes = [];
  for (let index = 0; index < 6; index++) {
    const entry = 6 + index * 16;
    sizes.push(ico[entry] === 0 ? 256 : ico[entry]);
    assert.equal(ico.readUInt16LE(entry + 6), 32);
    assert.equal(ico.subarray(ico.readUInt32LE(entry + 12), ico.readUInt32LE(entry + 12) + 8).toString('hex'), '89504e470d0a1a0a');
  }
  assert.deepEqual(sizes, [16, 32, 48, 64, 128, 256]);
});

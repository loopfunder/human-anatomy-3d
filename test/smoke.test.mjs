import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../vendor/three.mjs';
import { ANATOMY_MAP, SYSTEM_META } from '../src/anatomy-map.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('human-anatomy-3d index, vendored Three.js, and zero innerHTML', () => {
  const idx = JSON.parse(readFileSync(join(ROOT, 'parts/index.json'), 'utf8'));
  assert.equal(idx.counts.total, 30);
  assert.equal(idx.counts.built + idx.counts.open, 30);
  assert.equal(existsSync(join(ROOT, 'vendor/three.mjs')), true);
  for (const f of readdirSync(join(ROOT, 'src')).filter((x) => x.endsWith('.js'))) {
    const code = readFileSync(join(ROOT, 'src', f), 'utf8');
    assert.equal(/\.innerHTML\b/.test(code), false, `src/${f} must not use innerHTML`);
    for (const match of code.matchAll(/THREE\.([A-Za-z0-9_]+)/g)) {
      assert.ok(match[1] in THREE, `src/${f} uses THREE.${match[1]} which is missing from vendor/three.mjs`);
    }
  }
});

test('all 30 anatomical slots have valid body coordinates and zero museum plinth leftovers', () => {
  const idx = JSON.parse(readFileSync(join(ROOT, 'parts/index.json'), 'utf8'));
  for (const item of idx.items) {
    const p = ANATOMY_MAP[item.id];
    assert.ok(p, `Missing ANATOMY_MAP entry for ${item.id}`);
    assert.equal(p.pos.length, 3);
    assert.equal(p.explodeVec.length, 3);
    assert.ok(p.pos[1] >= 0 && p.pos[1] <= 1.75, `${item.id} Y=${p.pos[1]} out of 1.75m body bounds`);
    assert.ok(p.targetSize > 0 && p.targetSize <= 0.6, `${item.id} targetSize out of range`);
    assert.ok(p.system in SYSTEM_META, `${item.id} unknown system ${p.system}`);
    assert.equal(existsSync(join(ROOT, 'thumbs', `slot-${item.id}.svg`)), true, `Missing thumbs/slot-${item.id}.svg`);
  }

  const banned = /plinth|Front hall|North gallery|South gallery|Walk gallery|sculpted objects/i;
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.equal(banned.test(html), false, 'index.html must not contain gallery plinth leftovers');
  for (const f of ['app.js', 'viewer3d.js']) {
    const code = readFileSync(join(ROOT, 'src', f), 'utf8');
    assert.equal(banned.test(code), false, `src/${f} must not contain gallery plinth leftovers`);
  }
});

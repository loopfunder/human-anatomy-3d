import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../vendor/three.mjs';
import { ANATOMY_MAP, SYSTEM_META } from '../src/anatomy-map.js';
import { verifyPartBundle } from '../tools/desk-check/prop-part.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('human-anatomy-3d index, vendored Three.js, and zero innerHTML', () => {
  const project = JSON.parse(readFileSync(join(ROOT, 'desk/project.json'), 'utf8'));
  assert.equal(project.slug, 'human-anatomy-3d');
  assert.equal(project.slots[0].max_files, 3);

  const idx = JSON.parse(readFileSync(join(ROOT, 'parts/index.json'), 'utf8'));
  assert.equal(idx.project, 'human-anatomy-3d');
  assert.equal(idx.counts.total, 30);
  assert.equal(idx.counts.built + idx.counts.open, 30);
  const forbiddenHandle = /(?:^|[^a-z])(neon|claude|anthropic|openai|chatgpt|gpt|gemini|grok|xai|deepseek|mistral|llama|copilot|cursor|codex)(?:$|[^a-z])/i;
  for (const c of idx.credits) {
    assert.equal(forbiddenHandle.test(c.handle), false, `Forbidden handle in credits: ${c.handle}`);
  }
  for (const id of ['o0001', 'o0002', 'o0003']) {
    const jpgPath = join(ROOT, 'shots/parts', `${id}.jpg`);
    assert.equal(existsSync(jpgPath), true, `Missing shots/parts/${id}.jpg`);
    const hdr = readFileSync(jpgPath).subarray(0, 2);
    assert.equal(hdr[0] === 0xff && hdr[1] === 0xd8, true, `shots/parts/${id}.jpg must be valid JPEG`);
  }

  assert.equal(existsSync(join(ROOT, 'vendor/three.mjs')), true);
  for (const f of readdirSync(join(ROOT, 'src')).filter((x) => x.endsWith('.js'))) {
    const code = readFileSync(join(ROOT, 'src', f), 'utf8');
    assert.equal(/\.innerHTML\b/.test(code), false, `src/${f} must not use innerHTML`);
    for (const match of code.matchAll(/THREE\.([A-Za-z0-9_]+)/g)) {
      assert.ok(match[1] in THREE, `src/${f} uses THREE.${match[1]} which is missing from vendor/three.mjs`);
    }
  }
});

test('3-file bundles with build.py pass prop-part verifier', () => {
  for (const id of ['o0001', 'o0002', 'o0003']) {
    const item = JSON.parse(readFileSync(join(ROOT, 'desk/items', `${id}.json`), 'utf8'));
    assert.equal(item.spec.limits.max_files, 3);
    const buildText = readFileSync(join(ROOT, 'parts', id, 'build.py'), 'utf8');
    const gltfText = readFileSync(join(ROOT, 'parts', id, 'part.gltf'), 'utf8');
    const metaText = readFileSync(join(ROOT, 'parts', id, 'part.json'), 'utf8');
    const verdict = verifyPartBundle({
      itemId: id,
      files: [
        { rel: 'build.py', bytes: Buffer.byteLength(buildText, 'utf8'), text: buildText },
        { rel: 'part.gltf', bytes: Buffer.byteLength(gltfText, 'utf8'), text: gltfText },
        { rel: 'part.json', bytes: Buffer.byteLength(metaText, 'utf8'), text: metaText },
      ],
      spec: item.spec,
      existingFingerprints: [],
      bundleSha256: '0'.repeat(64),
    });
    assert.equal(verdict.accepted, true, `3-file bundle ${id} failed: ${verdict.reason}`);
    assert.equal(verdict.stats.file_count, 3);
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

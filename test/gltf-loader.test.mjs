import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GLTF_LIMITS,
  isAllowedResourceUri,
  loadPartModel,
  parseEmbeddedGltf,
  parseGlb,
  readImageSize,
  resolveModelUrl,
} from '../src/gltf-loader.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SITE = 'https://loopfunder.github.io/human-anatomy-3d/';

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const dataUri = (bytes, mime = 'application/octet-stream') => `data:${mime};base64,${b64(bytes)}`;

function png(width, height) {
  const buf = Buffer.alloc(45);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

// One triangle: 3 float32 positions (36 bytes) then 3 uint16 indices (6 bytes, padded to 8).
function triangleBuffer() {
  const buf = Buffer.alloc(44);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => buf.writeFloatLE(v, i * 4));
  [0, 1, 2].forEach((v, i) => buf.writeUInt16LE(v, 36 + i * 2));
  return buf;
}

function triangleDoc(mutate) {
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'root', mesh: 0 }],
    meshes: [{ name: 'tri', primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.2, 0.2, 1] } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
    ],
    buffers: [{ uri: dataUri(triangleBuffer()), byteLength: 44 }],
  };
  mutate?.(doc);
  return doc;
}

function glb(doc, bin = triangleBuffer()) {
  let json = Buffer.from(JSON.stringify(doc));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  const total = 12 + 8 + json.length + 8 + bin.length;
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(json.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(bin.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  const out = Buffer.concat([header, jh, json, bh, bin]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}

function countMeshes(root) {
  let n = 0;
  root.traverse((obj) => { if (obj.isMesh) n += 1; });
  return n;
}

const refused = (fn, pattern) => assert.throws(fn, (err) => err instanceof Error && pattern.test(err.message), String(pattern));

test('every published part still loads', () => {
  const dir = join(ROOT, 'parts');
  const ids = readdirSync(dir).filter((id) => existsSync(join(dir, id, 'part.gltf')));
  assert.ok(ids.length >= 1);
  for (const id of ids) {
    const root = parseEmbeddedGltf(readFileSync(join(dir, id, 'part.gltf'), 'utf8'));
    assert.ok(countMeshes(root) >= 1, id);
  }
});

test('a minimal glTF and GLB load', () => {
  assert.equal(countMeshes(parseEmbeddedGltf(JSON.stringify(triangleDoc()))), 1);
  assert.equal(countMeshes(parseEmbeddedGltf(triangleDoc())), 1);
  const doc = triangleDoc((d) => { d.buffers = [{ byteLength: 44 }]; });
  assert.equal(countMeshes(parseGlb(glb(doc))), 1);
  assert.equal(countMeshes(parseGlb(new Uint8Array(glb(doc)))), 1);
});

test('a part file cannot name anything outside this site', () => {
  const foreign = [
    'https://attacker.example/a.bin',
    'http://attacker.example/a.bin',
    '//attacker.example/a.bin',
    '/\\attacker.example/a.bin',
    'HTTPS://attacker.example/a.bin',
    'javascript:alert(1)',
    'blob:https://attacker.example/1',
    'file:///etc/passwd',
    'ftp://attacker.example/a.bin',
    '/absolute/on/this/host.bin',
    '../../other-repo/secret.bin',
    'textures/../../../up.png',
    'textures/%2e%2e/%2e%2e/up.png',
    'textures\\..\\up.png',
    'tex tures/a.png',
    'tex\ntures/a.png',
    '',
    7,
    null,
    { href: 'https://attacker.example' },
  ];
  for (const uri of foreign) assert.equal(isAllowedResourceUri(uri), false, String(uri));
  for (const uri of ['data:image/png;base64,AAAA', 'DATA:application/octet-stream;base64,AAAA', 'textures/albedo.png', 'albedo.jpg', './albedo.jpg']) {
    assert.equal(isAllowedResourceUri(uri), true, uri);
  }

  for (const uri of foreign.filter((u) => typeof u === 'string' && u !== '')) {
    refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.images = [{ uri }]; })), /uri points outside this site/);
    refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.buffers.push({ uri, byteLength: 4 }); })), /uri points outside this site|embedded base64 data URI/);
  }
  // Hidden in an extension, where a general-purpose loader might still go looking.
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    d.extensions = { KHR_audio_emitter: { audio: [{ uri: 'https://attacker.example/beacon.mp3' }] } };
  })), /uri points outside this site/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    d.materials[0].extensions = { VENDOR_remote: { source: { uri: '//attacker.example/t.ktx2' } } };
  })), /uri points outside this site/);
  // A relative buffer is not fetched either: buffers must be embedded.
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.buffers = [{ uri: 'part.bin', byteLength: 44 }]; })), /embedded base64 data URI/);
  refused(() => parseGlb(glb(triangleDoc((d) => { d.buffers = [{ uri: 'https://attacker.example/a.bin' }]; }))), /uri points outside this site|binary chunk/);
  refused(() => parseGlb(glb(triangleDoc((d) => { d.buffers = [{ uri: dataUri(triangleBuffer()) }]; }))), /binary chunk/);
});

test('loading never calls the network for anything inside the file', async () => {
  const calls = [];
  const body = JSON.stringify(triangleDoc((d) => { d.images = [{ uri: 'textures/albedo.png' }, { uri: dataUri(png(64, 64), 'image/png') }]; }));
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(body, { status: 200 }); };
  const root = await loadPartModel('parts/o0001/part.gltf', { fetchImpl, base: SITE });
  assert.equal(countMeshes(root), 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${SITE}parts/o0001/part.gltf`);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('the part file itself must come from this site', async () => {
  assert.equal(resolveModelUrl('parts/o0001/part.gltf', SITE), `${SITE}parts/o0001/part.gltf`);
  assert.equal(resolveModelUrl(`${SITE}parts/o0001/part.glb`, SITE), `${SITE}parts/o0001/part.glb`);
  assert.equal(resolveModelUrl('parts/o0001/part.gltf', undefined), 'parts/o0001/part.gltf');
  const bad = [
    'https://attacker.example/part.gltf',
    '//attacker.example/part.gltf',
    'http://loopfunder.github.io/human-anatomy-3d/parts/o0001/part.gltf',
    'https://loopfunder.github.io.attacker.example/part.gltf',
    'https://user:pw@loopfunder.github.io/human-anatomy-3d/part.gltf',
    'javascript:alert(1)',
    'data:model/gltf+json,{}',
    'parts/../../other/part.gltf',
    'parts/%2e%2e/%2e%2e/other/part.gltf',
    'parts\\o0001\\part.gltf',
    'parts/o0001/part.gltf\n',
    '',
    null,
    42,
  ];
  let fetched = 0;
  const fetchImpl = async () => { fetched += 1; return new Response('{}'); };
  for (const url of bad) {
    refused(() => resolveModelUrl(url, SITE), /model URL/);
    await assert.rejects(loadPartModel(url, { fetchImpl, base: SITE }), /model URL/, String(url));
  }
  for (const url of ['https://attacker.example/part.gltf', '/etc/part.gltf', 'file:///part.gltf']) {
    refused(() => resolveModelUrl(url, undefined), /model URL/);
  }
  assert.equal(fetched, 0);
});

test('an oversized download is cut off on the bytes received, whatever Content-Length says', async () => {
  const chunk = new Uint8Array(1024 * 1024);
  let pulled = 0;
  let cancelled = false;
  const endless = () => new ReadableStream({
    pull(controller) { pulled += 1; controller.enqueue(chunk); },
    cancel() { cancelled = true; },
  });
  const lying = async () => new Response(endless(), { status: 200, headers: { 'content-length': '100' } });
  await assert.rejects(loadPartModel('parts/o0001/part.gltf', { fetchImpl: lying, base: SITE }), /larger than/);
  assert.ok(pulled <= GLTF_LIMITS.maxFileBytes / chunk.byteLength + 3, `pulled ${pulled} chunks`);
  assert.equal(cancelled, true);

  let touched = false;
  const honest = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-length': String(GLTF_LIMITS.maxFileBytes + 1) }),
    get body() { touched = true; return null; },
    arrayBuffer: async () => { touched = true; return new ArrayBuffer(0); },
  });
  await assert.rejects(loadPartModel('parts/o0001/part.gltf', { fetchImpl: honest, base: SITE }), /larger than/);
  assert.equal(touched, false);

  await assert.rejects(
    loadPartModel('parts/o0001/part.gltf', { fetchImpl: async () => new Response('nope', { status: 404 }), base: SITE }),
    /HTTP 404/,
  );
  refused(() => parseEmbeddedGltf('x'.repeat(GLTF_LIMITS.maxFileBytes + 1)), /larger than/);
  refused(() => parseGlb(new ArrayBuffer(GLTF_LIMITS.maxFileBytes + 4)), /larger than/);
});

test('declared sizes are checked against the limits and the real buffer before any allocation', () => {
  // Before: a 1 KB file declaring count 400,000,000 made the loader allocate a 4.8 GB Float32Array.
  const before = process.memoryUsage().arrayBuffers;
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.accessors[0].count = 400_000_000; })), /count/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.accessors[1].count = 2 ** 31; })), /count/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.accessors[0].count = 300_000; })), /runs past the end/);
  assert.ok(process.memoryUsage().arrayBuffers - before < 64 * 1024 * 1024);

  const cases = [
    [(d) => { d.accessors[0].count = 4; }, /runs past the end/],
    [(d) => { d.accessors[0].count = -1; }, /count/],
    [(d) => { d.accessors[0].count = 2.5; }, /count/],
    [(d) => { d.accessors[0].count = '3'; }, /count/],
    [(d) => { d.accessors[0].byteOffset = 8; }, /runs past the end/],
    [(d) => { d.accessors[0].byteOffset = -4; }, /byteOffset/],
    [(d) => { d.accessors[0].bufferView = 9; }, /missing bufferView/],
    [(d) => { delete d.accessors[0].bufferView; }, /missing bufferView/],
    [(d) => { d.accessors[0].componentType = 5130; }, /unsupported/],
    [(d) => { d.accessors[0].type = 'MAT4'; }, /unsupported/],
    [(d) => { d.accessors[0].componentType = 5123; }, /runs past|unnormalized float32/],
    [(d) => { d.accessors[0].normalized = true; }, /unnormalized float32/],
    [(d) => { d.accessors[0].sparse = { count: 1 }; }, /sparse/],
    [(d) => { d.accessors[1].componentType = 5126; }, /runs past|unsigned integers/],
    [(d) => { d.bufferViews[0].byteLength = 10_000; }, /past the end of its buffer/],
    [(d) => { d.bufferViews[0].byteOffset = 2 ** 40; }, /past the end of its buffer/],
    [(d) => { d.bufferViews[0].buffer = 3; }, /missing buffer/],
    [(d) => { d.bufferViews[0].byteStride = 2; }, /byteStride/],
    [(d) => { d.bufferViews[0].byteStride = 8; }, /byteStride smaller/],
    [(d) => { d.bufferViews[0].byteStride = 1e9; }, /byteStride/],
    [(d) => { d.meshes[0].primitives[0].attributes.POSITION = 5; }, /out of range/],
    [(d) => { d.meshes[0].primitives[0].attributes.POSITION = '0'; }, /out of range/],
    [(d) => { delete d.meshes[0].primitives[0].attributes; }, /no attributes/],
    [(d) => { d.meshes[0].primitives[0].indices = 7; }, /out of range/],
    [(d) => { d.meshes[0].primitives[0].mode = 0; }, /triangle list/],
    [(d) => { d.meshes[0].primitives[0].attributes.NORMAL = 1; }, /does not match POSITION/],
    [(d) => { d.meshes[0].primitives = 'all'; }, /must be an array/],
    [(d) => { d.meshes = { 0: {} }; }, /must be an array/],
    [(d) => { d.nodes[0].mesh = 4; }, /missing mesh/],
    [(d) => { d.nodes[0].children = [0]; }, /multiple parents or cycle/],
    [(d) => { d.nodes[0].children = [3]; }, /out of range/],
    [(d) => { d.nodes = [null]; }, /not an object/],
    [(d) => { d.scenes = []; }, /exactly 1 scene/],
    [(d) => { d.scenes = [{ nodes: [0] }, { nodes: [0] }]; }, /exactly 1 scene/],
    [(d) => { d.scenes = [{ nodes: [] }]; }, /at least 1 root node/],
    [(d) => { d.scene = 1; }, /at least 1 root node/],
    [(d) => { d.buffers = [{ uri: 'data:application/octet-stream;base64,@@@@' }]; }, /valid base64/],
    [(d) => { d.buffers = [{ uri: 'data:application/octet-stream,rawbytes' }]; }, /embedded base64 data URI/],
    [(d) => { d.buffers = [null]; }, /not an object/],
    [(d) => { d.buffers = []; }, /missing buffer/],
  ];
  for (const [mutate, pattern] of cases) refused(() => parseEmbeddedGltf(triangleDoc(mutate)), pattern);

  // Indices past the last vertex and non-finite positions are caught when the data is read.
  const badIndex = triangleBuffer();
  badIndex.writeUInt16LE(9, 40);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.buffers = [{ uri: dataUri(badIndex) }]; })), /index points past/);
  const nan = triangleBuffer();
  nan.writeFloatLE(NaN, 4);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.buffers = [{ uri: dataUri(nan) }]; })), /finite number/);
  const inf = triangleBuffer();
  inf.writeFloatLE(Infinity, 8);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.buffers = [{ uri: dataUri(inf) }]; })), /finite number/);
});

test('table sizes, node depth and buffer size are capped', () => {
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    d.accessors = Array.from({ length: GLTF_LIMITS.maxAccessors + 1 }, () => d.accessors[0]);
  })), /accessors has \d+ entries/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    d.nodes = Array.from({ length: GLTF_LIMITS.maxNodes + 1 }, () => ({}));
  })), /nodes has \d+ entries/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    d.images = Array.from({ length: GLTF_LIMITS.maxImages + 1 }, () => ({ uri: 'a.png' }));
  })), /images has \d+ entries/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    d.meshes[0].primitives = Array.from({ length: GLTF_LIMITS.maxPrimitives + 1 }, () => d.meshes[0].primitives[0]);
  })), /primitives/);

  // A long single chain used to overflow the call stack.
  const chain = (length) => triangleDoc((d) => {
    d.nodes = Array.from({ length }, (_, i) => (i + 1 < length ? { children: [i + 1] } : { mesh: 0 }));
  });
  refused(() => parseEmbeddedGltf(chain(GLTF_LIMITS.maxNodeDepth + 2)), /deeper than/);
  assert.equal(countMeshes(parseEmbeddedGltf(chain(GLTF_LIMITS.maxNodeDepth))), 1);

  // Many primitives sharing one small accessor still cannot exceed the vertex budget.
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    const big = Buffer.alloc(120_000 * 12);
    d.buffers = [{ uri: dataUri(big) }];
    d.bufferViews = [{ buffer: 0, byteLength: big.length }];
    d.accessors = [{ bufferView: 0, componentType: 5126, count: 120_000, type: 'VEC3' }];
    d.meshes[0].primitives = Array.from({ length: 4 }, () => ({ attributes: { POSITION: 0 } }));
  })), /vertices/);

  const huge = `data:application/octet-stream;base64,${'A'.repeat(Math.ceil((GLTF_LIMITS.maxBufferBytes + 1024) / 3) * 4)}`;
  refused(() => parseEmbeddedGltf({ ...triangleDoc(), buffers: [{ uri: huge }] }), /larger than/);

  let deep = { uri: 'a.png' };
  for (let i = 0; i < 200; i++) deep = { extras: deep };
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.extras = deep; })), /nested too deeply/);
});

test('an image bomb is refused from its header without decoding a pixel', () => {
  assert.deepEqual(readImageSize(png(640, 480)), { width: 640, height: 480 });
  assert.equal(readImageSize(new Uint8Array(40)), null);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x00, 0x02, 0x00, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
  assert.deepEqual(readImageSize(jpeg), { width: 512, height: 256 });

  // 45 bytes that claim to be a 30000 x 30000 image (3.6 GB once decoded to RGBA).
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.images = [{ uri: dataUri(png(30000, 30000), 'image/png') }]; })), /30000x30000/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => {
    d.images = Array.from({ length: 5 }, () => ({ uri: dataUri(png(4096, 4096), 'image/png') }));
  })), /pixels/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.images = [{ uri: dataUri(Buffer.from('GIF89a-not-an-image-we-read'), 'image/gif') }]; })), /readable PNG, JPEG or WebP/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.images = [{ bufferView: 12 }]; })), /missing bufferView/);
  refused(() => parseEmbeddedGltf(triangleDoc((d) => { d.images = [{ uri: dataUri(png(0, 10), 'image/png') }]; })), /readable PNG/);

  const bin = Buffer.concat([triangleBuffer(), png(30000, 30000), Buffer.alloc(3)]);
  const doc = triangleDoc((d) => {
    d.buffers = [{ byteLength: bin.length }];
    d.bufferViews.push({ buffer: 0, byteOffset: 44, byteLength: 45 });
    d.images = [{ bufferView: 2, mimeType: 'image/png' }];
  });
  refused(() => parseGlb(glb(doc, bin)), /30000x30000/);

  assert.equal(countMeshes(parseEmbeddedGltf(triangleDoc((d) => { d.images = [{ uri: dataUri(png(1024, 1024), 'image/png') }]; }))), 1);
});

test('a damaged GLB container fails cleanly', () => {
  const good = Buffer.from(glb(triangleDoc((d) => { d.buffers = [{ byteLength: 44 }]; })));
  const cut = (n) => good.subarray(0, n);
  const patch = (offset, value) => { const b = Buffer.from(good); b.writeUInt32LE(value, offset); return b; };
  const cases = [
    [new ArrayBuffer(0), /Invalid GLB header/],
    [cut(8), /Invalid GLB header/],
    [patch(0, 0x12345678), /Invalid GLB header/],
    [patch(4, 1), /Invalid GLB header/],
    [patch(8, good.length + 100), /length does not match/],
    [patch(12, 0xffffffff), /JSON chunk runs past/],
    [patch(16, 0), /Missing GLB JSON chunk/],
    [cut(good.length - 44 - 8), /length does not match/],
  ];
  for (const [input, pattern] of cases) refused(() => parseGlb(input), pattern);

  const jsonLen = good.readUInt32LE(12);
  const noBin = Buffer.from(good.subarray(0, 20 + jsonLen));
  noBin.writeUInt32LE(noBin.length, 8);
  refused(() => parseGlb(noBin), /Missing GLB BIN chunk/);
  const bigBin = Buffer.from(good);
  bigBin.writeUInt32LE(0x7fffffff, 20 + jsonLen);
  refused(() => parseGlb(bigBin), /BIN chunk runs past/);
  const notJson = Buffer.from(good);
  notJson.write('{{{{', 20, 'latin1');
  refused(() => parseGlb(notJson), /not valid JSON/);
  refused(() => parseGlb('glTF'), /must be binary/);
  for (const text of ['', 'null', '[]', '"gltf"', '42', '{', 'undefined']) refused(() => parseEmbeddedGltf(text), /glTF refused/);
});

test('random damage never escapes as anything but a plain refusal', () => {
  let seed = 0x2f6e2b1;
  const rand = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 0x100000000; };
  const junk = [null, -1, 1e308, NaN, 2 ** 53, 0.5, 'x', '', [], {}, true, [[]], { length: 1e9 }, '__proto__'];
  const paths = (doc) => {
    const out = [];
    const walk = (node, path) => {
      if (node === null || typeof node !== 'object') return;
      for (const key of Object.keys(node)) {
        if (key === 'uri') continue;
        out.push([...path, key]);
        walk(node[key], [...path, key]);
      }
    };
    walk(doc, []);
    return out;
  };
  let loaded = 0;
  let refusedCount = 0;
  for (let round = 0; round < 1500; round++) {
    const doc = triangleDoc();
    const all = paths(doc);
    for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) {
      const path = all[Math.floor(rand() * all.length)];
      let node = doc;
      for (const key of path.slice(0, -1)) node = node?.[key];
      if (node && typeof node === 'object') {
        if (rand() < 0.2) delete node[path.at(-1)];
        else node[path.at(-1)] = junk[Math.floor(rand() * junk.length)];
      }
    }
    const started = Date.now();
    try {
      parseEmbeddedGltf(JSON.parse(JSON.stringify(doc)));
      loaded += 1;
    } catch (err) {
      assert.ok(err instanceof Error, `non-Error thrown: ${String(err)}`);
      assert.ok(!(err instanceof RangeError) && !(err instanceof TypeError), `${err.name}: ${err.message}\n${JSON.stringify(doc).slice(0, 400)}`);
      assert.match(err.message, /^glTF refused: /);
      refusedCount += 1;
    }
    assert.ok(Date.now() - started < 2000);
  }
  assert.ok(refusedCount > 300 && loaded > 50, `refused ${refusedCount}, loaded ${loaded}`);

  const good = Buffer.from(glb(triangleDoc((d) => { d.buffers = [{ byteLength: 44 }]; })));
  for (let round = 0; round < 1500; round++) {
    const bytes = Buffer.from(good);
    for (let k = 0; k < 1 + Math.floor(rand() * 4); k++) bytes[Math.floor(rand() * bytes.length)] = Math.floor(rand() * 256);
    try {
      parseGlb(bytes);
    } catch (err) {
      assert.ok(err instanceof Error && /^glTF refused: /.test(err.message), `${err?.name}: ${err?.message}`);
    }
  }
});

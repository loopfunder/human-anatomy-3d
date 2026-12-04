// Lightweight offline glTF 2.0 (embedded JSON and binary GLB) loader for Three.js.
// Enforces the same single-scene and unnormalized float32 POSITION rules as tools/desk-check/lib/glb-geometry.mjs.
//
// A part file is contributed content, so this loader treats it as untrusted even though the pull
// request gate has already checked it:
//   - It never fetches anything a part file names. Buffers must be embedded base64 data URIs, and any
//     other "uri" in the file must be a data URI or a plain same-site relative path (which is not
//     fetched either). A file that names another site is refused.
//   - It only fetches the part file itself, from this site, with a size cap enforced on the bytes
//     received and a time limit.
//   - Every count, offset and length is checked against fixed limits and against the real buffer
//     before anything is allocated or read.
//   - Every failure is an Error with a plain message; the viewer logs it and shows the slot marker.
import * as THREE from '../vendor/three.mjs';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const BASE64_BODY_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

const MIB = 1024 * 1024;
// Limits sit a little above the pull request gate (8 MiB, 200k vertices, 120k triangles, 2048 nodes),
// so every accepted part loads and nothing far beyond one can.
export const GLTF_LIMITS = Object.freeze({
  maxFileBytes: 12 * MIB,
  maxJsonChunkBytes: 12 * MIB,
  maxBufferBytes: 12 * MIB,
  maxBuffers: 8,
  maxBufferViews: 8192,
  maxAccessors: 8192,
  maxMeshes: 1024,
  maxPrimitives: 4096,
  maxMaterials: 512,
  maxImages: 128,
  maxImageBytes: 4 * MIB,
  maxImageSide: 4096,
  maxImagePixels: 64 * MIB,
  maxNodes: 4096,
  maxNodeDepth: 64,
  maxVertices: 400_000,
  maxIndices: 1_500_000,
  maxJsonDepth: 64,
  fetchTimeoutMs: 30_000,
});

const COMPONENT_BYTES = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function fail(message) {
  throw new Error(`glTF refused: ${message}`);
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

function listOf(doc, key, max) {
  const value = doc[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${key} must be an array`);
  if (value.length > max) fail(`${key} has ${value.length} entries (limit ${max})`);
  return value;
}

function entry(list, index, what) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= list.length) fail(`${what} index is out of range`);
  const value = list[index];
  if (!isObject(value)) fail(`${what} ${index} is not an object`);
  return value;
}

// A "uri" may only be an embedded data URI or a plain relative path on this site.
export function isAllowedResourceUri(uri) {
  if (typeof uri !== 'string' || uri.length === 0) return false;
  if (/^data:/i.test(uri)) return true;
  if (uri.length > 512) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f-￿\\]/.test(uri)) return false;
  if (URL_SCHEME_RE.test(uri) || uri.startsWith('/') || uri.includes('//')) return false;
  let decoded;
  try { decoded = decodeURIComponent(uri); } catch { return false; }
  if (decoded.includes('\\') || URL_SCHEME_RE.test(decoded) || decoded.startsWith('/')) return false;
  return !decoded.split(/[/?#]/).includes('..');
}

function assertNoForeignUris(doc) {
  const stack = [[doc, 0]];
  let visited = 0;
  while (stack.length > 0) {
    const [node, depth] = stack.pop();
    visited += 1;
    if (depth > GLTF_LIMITS.maxJsonDepth) fail('document is nested too deeply');
    if (visited > 2_000_000) fail('document has too many values');
    if (Array.isArray(node)) {
      for (const value of node) if (value !== null && typeof value === 'object') stack.push([value, depth + 1]);
    } else {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'uri' && value !== undefined && value !== null && !isAllowedResourceUri(value)) {
          fail('a uri points outside this site (only embedded data URIs and relative paths are allowed)');
        }
        if (value !== null && typeof value === 'object') stack.push([value, depth + 1]);
      }
    }
  }
}

function decodeBase64ToUint8(b64) {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binStr = atob(b64);
  const out = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) out[i] = binStr.charCodeAt(i);
  return out;
}

function decodeDataUri(uri, what, maxBytes) {
  if (typeof uri !== 'string' || !/^data:/i.test(uri)) fail(`${what} must use an embedded base64 data URI`);
  const comma = uri.indexOf(',');
  if (comma < 0 || comma > 128 || !/;base64$/i.test(uri.slice(0, comma))) fail(`${what} must use an embedded base64 data URI`);
  const body = uri.slice(comma + 1);
  if (Math.floor(body.length / 4) * 3 > maxBytes + 3) fail(`${what} is larger than ${maxBytes} bytes`);
  if (!BASE64_BODY_RE.test(body)) fail(`${what} is not valid base64`);
  let bytes;
  try { bytes = decodeBase64ToUint8(body); } catch { fail(`${what} is not valid base64`); }
  if (bytes.byteLength > maxBytes) fail(`${what} is larger than ${maxBytes} bytes`);
  return bytes;
}

// Width and height from a PNG, JPEG or WebP header. No pixels are decoded.
export function readImageSize(bytes) {
  const n = bytes.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, n);
  if (n >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && view.getUint32(12) === 0x49484452) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (n >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= n) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) return null;
      const segment = view.getUint16(i + 2);
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) {
        if (i + 9 > n) return null;
        return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) };
      }
      i += 2 + Math.max(2, segment);
    }
    return null;
  }
  if (n >= 30 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    const fourcc = view.getUint32(12);
    if (fourcc === 0x56503858) {
      return {
        width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
        height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
      };
    }
    if (fourcc === 0x56503820 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (fourcc === 0x5650384c && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

// Check the whole document against the limits and against the real buffers. Returns the checked
// tables, so the build step below never touches an unchecked index.
function validateDocument(doc, buffers) {
  if (!isObject(doc)) fail('document root must be a JSON object');
  assertNoForeignUris(doc);

  const bufferDefs = listOf(doc, 'buffers', GLTF_LIMITS.maxBuffers);
  if (buffers.length < bufferDefs.length) fail('a buffer has no embedded data');
  let bufferBytes = 0;
  for (const bytes of buffers) bufferBytes += bytes.byteLength;
  if (bufferBytes > GLTF_LIMITS.maxBufferBytes) fail(`buffers hold ${bufferBytes} bytes (limit ${GLTF_LIMITS.maxBufferBytes})`);

  const views = listOf(doc, 'bufferViews', GLTF_LIMITS.maxBufferViews).map((bv, i) => {
    if (!isObject(bv)) fail(`bufferView ${i} is not an object`);
    const bufferIndex = bv.buffer ?? 0;
    if (!Number.isSafeInteger(bufferIndex) || bufferIndex < 0 || bufferIndex >= buffers.length) fail(`bufferView ${i} names a missing buffer`);
    const byteOffset = bv.byteOffset ?? 0;
    const byteLength = bv.byteLength;
    if (!isCount(byteOffset) || !isCount(byteLength) || byteOffset + byteLength > buffers[bufferIndex].byteLength) {
      fail(`bufferView ${i} runs past the end of its buffer`);
    }
    const byteStride = bv.byteStride;
    if (byteStride !== undefined && (!Number.isSafeInteger(byteStride) || byteStride < 4 || byteStride > 252 || byteStride % 4 !== 0)) {
      fail(`bufferView ${i} has an invalid byteStride`);
    }
    return { bytes: buffers[bufferIndex], byteOffset, byteLength, byteStride };
  });

  const accessors = listOf(doc, 'accessors', GLTF_LIMITS.maxAccessors).map((acc, i) => {
    if (!isObject(acc)) fail(`accessor ${i} is not an object`);
    if (acc.sparse !== undefined) fail(`accessor ${i} uses sparse storage, which is not supported`);
    const componentBytes = COMPONENT_BYTES[acc.componentType];
    const components = TYPE_COMPONENTS[acc.type];
    if (!componentBytes || !components) fail(`accessor ${i} has an unsupported componentType or type`);
    if (!isCount(acc.count) || acc.count > Math.max(GLTF_LIMITS.maxVertices, GLTF_LIMITS.maxIndices)) {
      fail(`accessor ${i} declares an invalid or oversized count`);
    }
    if (!Number.isSafeInteger(acc.bufferView) || acc.bufferView < 0 || acc.bufferView >= views.length) fail(`accessor ${i} names a missing bufferView`);
    const view = views[acc.bufferView];
    const accOffset = acc.byteOffset ?? 0;
    if (!isCount(accOffset)) fail(`accessor ${i} has an invalid byteOffset`);
    const elementBytes = componentBytes * components;
    const stride = view.byteStride ?? elementBytes;
    if (stride < elementBytes) fail(`accessor ${i} has a byteStride smaller than one element`);
    const needed = acc.count === 0 ? 0 : (acc.count - 1) * stride + elementBytes;
    if (accOffset + needed > view.byteLength) fail(`accessor ${i} runs past the end of its bufferView`);
    return {
      componentType: acc.componentType,
      normalized: acc.normalized === true,
      type: acc.type,
      count: acc.count,
      components,
      componentBytes,
      stride,
      bytes: view.bytes,
      byteOffset: view.byteOffset + accOffset,
    };
  });

  const images = listOf(doc, 'images', GLTF_LIMITS.maxImages);
  let pixels = 0;
  images.forEach((img, i) => {
    if (!isObject(img)) fail(`image ${i} is not an object`);
    let bytes = null;
    if (typeof img.uri === 'string' && /^data:/i.test(img.uri)) {
      bytes = decodeDataUri(img.uri, `image ${i}`, GLTF_LIMITS.maxImageBytes);
    } else if (img.bufferView !== undefined) {
      if (!Number.isSafeInteger(img.bufferView) || img.bufferView < 0 || img.bufferView >= views.length) fail(`image ${i} names a missing bufferView`);
      const view = views[img.bufferView];
      if (view.byteLength > GLTF_LIMITS.maxImageBytes) fail(`image ${i} is larger than ${GLTF_LIMITS.maxImageBytes} bytes`);
      bytes = view.bytes.subarray(view.byteOffset, view.byteOffset + view.byteLength);
    }
    if (!bytes) return; // A relative path: this loader does not fetch or decode it.
    const size = readImageSize(bytes);
    if (!size || size.width < 1 || size.height < 1) fail(`image ${i} is not a readable PNG, JPEG or WebP`);
    if (size.width > GLTF_LIMITS.maxImageSide || size.height > GLTF_LIMITS.maxImageSide) {
      fail(`image ${i} is ${size.width}x${size.height} (limit ${GLTF_LIMITS.maxImageSide} per side)`);
    }
    pixels += size.width * size.height;
    if (pixels > GLTF_LIMITS.maxImagePixels) fail(`images hold more than ${GLTF_LIMITS.maxImagePixels} pixels`);
  });

  const materials = listOf(doc, 'materials', GLTF_LIMITS.maxMaterials);
  const meshes = listOf(doc, 'meshes', GLTF_LIMITS.maxMeshes);
  let primitives = 0;
  let vertices = 0;
  let indices = 0;
  meshes.forEach((mesh, m) => {
    if (!isObject(mesh)) fail(`mesh ${m} is not an object`);
    const prims = mesh.primitives ?? [];
    if (!Array.isArray(prims)) fail(`mesh ${m} primitives must be an array`);
    primitives += prims.length;
    if (primitives > GLTF_LIMITS.maxPrimitives) fail(`more than ${GLTF_LIMITS.maxPrimitives} primitives`);
    prims.forEach((prim, p) => {
      const where = `mesh ${m} primitive ${p}`;
      if (!isObject(prim) || !isObject(prim.attributes)) fail(`${where} has no attributes`);
      if (prim.mode !== undefined && prim.mode !== 4) fail(`${where} is not a triangle list`);
      const pos = entry(accessors, prim.attributes.POSITION, `${where} POSITION accessor`);
      if (pos.componentType !== 5126 || pos.normalized || pos.type !== 'VEC3') {
        fail(`POSITION accessor must be unnormalized float32 (got componentType ${pos.componentType})`);
      }
      vertices += pos.count;
      if (vertices > GLTF_LIMITS.maxVertices) fail(`more than ${GLTF_LIMITS.maxVertices} vertices`);
      for (const [name, type] of [['NORMAL', 'VEC3'], ['TEXCOORD_0', 'VEC2']]) {
        if (prim.attributes[name] === undefined) continue;
        const acc = entry(accessors, prim.attributes[name], `${where} ${name} accessor`);
        if (acc.type !== type || acc.count !== pos.count) fail(`${where} ${name} does not match POSITION`);
      }
      if (prim.indices !== undefined) {
        const idx = entry(accessors, prim.indices, `${where} index accessor`);
        if (idx.type !== 'SCALAR' || idx.componentType === 5126) fail(`${where} indices must be unsigned integers`);
        indices += idx.count;
      } else {
        indices += pos.count;
      }
      if (indices > GLTF_LIMITS.maxIndices) fail(`more than ${GLTF_LIMITS.maxIndices} indices`);
      if (prim.material !== undefined && !Number.isSafeInteger(prim.material)) fail(`${where} material must be an index`);
    });
  });

  const nodes = listOf(doc, 'nodes', GLTF_LIMITS.maxNodes);
  nodes.forEach((node, i) => {
    if (!isObject(node)) fail(`node ${i} is not an object`);
    if (node.children !== undefined && (!Array.isArray(node.children) || node.children.length > GLTF_LIMITS.maxNodes)) {
      fail(`node ${i} children must be an array`);
    }
    if (node.mesh !== undefined && (!Number.isSafeInteger(node.mesh) || node.mesh < 0 || node.mesh >= meshes.length)) {
      fail(`node ${i} names a missing mesh`);
    }
  });

  if (!Array.isArray(doc.scenes) || doc.scenes.length !== 1) {
    fail(`glTF must declare exactly 1 scene (found ${Array.isArray(doc.scenes) ? doc.scenes.length : 0})`);
  }
  const sceneIdx = Number.isInteger(doc.scene) ? doc.scene : 0;
  const roots = doc.scenes[0]?.nodes;
  if (sceneIdx !== 0 || !Array.isArray(roots) || roots.length < 1 || roots.length > GLTF_LIMITS.maxNodes) {
    fail('glTF scene 0 must contain at least 1 root node');
  }
  return { accessors, materials, meshes, nodes, roots };
}

function readAccessorArray(acc) {
  const total = acc.count * acc.components;
  const view = new DataView(acc.bytes.buffer, acc.bytes.byteOffset + acc.byteOffset);
  const out = acc.componentType === 5126 ? new Float32Array(total)
    : acc.componentType === 5125 ? new Uint32Array(total)
      : acc.componentType === 5123 ? new Uint16Array(total)
        : new Uint8Array(total);
  for (let i = 0; i < acc.count; i++) {
    const base = i * acc.stride;
    for (let c = 0; c < acc.components; c++) {
      const at = base + c * acc.componentBytes;
      out[i * acc.components + c] = acc.componentType === 5126 ? view.getFloat32(at, true)
        : acc.componentType === 5125 ? view.getUint32(at, true)
          : acc.componentType === 5123 ? view.getUint16(at, true)
            : view.getUint8(at);
    }
  }
  return out;
}

const finiteOr = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const unit = (value, fallback) => Math.min(1, Math.max(0, finiteOr(value, fallback)));

function numbers(value, length, fallback) {
  if (!Array.isArray(value) || value.length < length) return fallback;
  const out = value.slice(0, length);
  return out.every((x) => typeof x === 'number' && Number.isFinite(x)) ? out : fallback;
}

function buildGroupFromDoc(doc, buffers) {
  const checked = validateDocument(doc, buffers);

  const materials = checked.materials.map((raw) => {
    const m = isObject(raw) ? raw : {};
    const pbr = isObject(m.pbrMetallicRoughness) ? m.pbrMetallicRoughness : {};
    const c = numbers(pbr.baseColorFactor, 4, [0.65, 0.62, 0.58, 1]).map((x) => unit(x, 1));
    const emissive = numbers(m.emissiveFactor, 3, [0, 0, 0]).map((x) => unit(x, 0));
    const strength = isObject(m.extensions) && isObject(m.extensions.KHR_materials_emissive_strength)
      ? m.extensions.KHR_materials_emissive_strength.emissiveStrength
      : 1;
    const isBlend = m.alphaMode === 'BLEND' || c[3] < 0.99;
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace),
      metalness: unit(pbr.metallicFactor, 0.1),
      roughness: unit(pbr.roughnessFactor, 0.65),
      emissive: new THREE.Color().setRGB(emissive[0], emissive[1], emissive[2], THREE.LinearSRGBColorSpace),
      emissiveIntensity: Math.min(64, Math.max(0, finiteOr(strength, 1))),
      transparent: isBlend,
      opacity: c[3],
      side: m.doubleSided === true ? THREE.DoubleSide : THREE.FrontSide,
    });
  });
  const defaultMat = new THREE.MeshStandardMaterial({ color: 0x6f685f, metalness: 0.2, roughness: 0.7 });

  function buildMeshObject(meshDef) {
    const group = new THREE.Group();
    group.name = typeof meshDef.name === 'string' ? meshDef.name.slice(0, 120) : 'mesh';
    for (const prim of meshDef.primitives ?? []) {
      const geo = new THREE.BufferGeometry();
      const posAcc = checked.accessors[prim.attributes.POSITION];
      const pos = readAccessorArray(posAcc);
      for (let i = 0; i < pos.length; i++) {
        if (!Number.isFinite(pos[i])) fail('a vertex position is not a finite number');
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      // Normals and texture coordinates are only used when they are plain float32, as every gated part's are.
      const normAcc = checked.accessors[prim.attributes.NORMAL];
      if (normAcc && normAcc.componentType === 5126) {
        geo.setAttribute('normal', new THREE.BufferAttribute(readAccessorArray(normAcc), 3));
      }
      const uvAcc = checked.accessors[prim.attributes.TEXCOORD_0];
      if (uvAcc && uvAcc.componentType === 5126) {
        geo.setAttribute('uv', new THREE.BufferAttribute(readAccessorArray(uvAcc), 2));
      }
      if (prim.indices !== undefined) {
        const idx = readAccessorArray(checked.accessors[prim.indices]);
        for (let i = 0; i < idx.length; i++) {
          if (idx[i] >= posAcc.count) fail('an index points past the last vertex');
        }
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
      }
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      const mat = materials[prim.material] ?? defaultMat;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }

  const root = new THREE.Group();
  const visited = new Set();

  function buildNode(nodeIdx, depth) {
    if (depth > GLTF_LIMITS.maxNodeDepth) fail(`node tree is deeper than ${GLTF_LIMITS.maxNodeDepth} levels`);
    if (visited.has(nodeIdx)) fail(`glTF node ${nodeIdx} has multiple parents or cycle`);
    const n = entry(checked.nodes, nodeIdx, 'node');
    visited.add(nodeIdx);
    const obj = new THREE.Group();
    obj.name = typeof n.name === 'string' ? n.name.slice(0, 120) : `node_${nodeIdx}`;
    const matrix = numbers(n.matrix, 16, null);
    if (matrix) {
      new THREE.Matrix4().fromArray(matrix).decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      const t = numbers(n.translation, 3, null);
      const r = numbers(n.rotation, 4, null);
      const s = numbers(n.scale, 3, null);
      if (t) obj.position.fromArray(t);
      if (r) obj.quaternion.fromArray(r);
      if (s) obj.scale.fromArray(s);
    }
    if (n.mesh !== undefined) obj.add(buildMeshObject(checked.meshes[n.mesh]));
    for (const childIdx of n.children ?? []) obj.add(buildNode(childIdx, depth + 1));
    return obj;
  }

  for (const rIdx of checked.roots) root.add(buildNode(rIdx, 0));
  return root;
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return fail('file is not valid JSON'); }
}

export function parseEmbeddedGltf(jsonText) {
  if (typeof jsonText === 'string' && jsonText.length > GLTF_LIMITS.maxFileBytes) fail(`file is larger than ${GLTF_LIMITS.maxFileBytes} bytes`);
  const doc = typeof jsonText === 'string' ? parseJson(jsonText) : jsonText;
  if (!isObject(doc)) fail('document root must be a JSON object');
  const defs = listOf(doc, 'buffers', GLTF_LIMITS.maxBuffers);
  let remaining = GLTF_LIMITS.maxBufferBytes;
  const buffers = defs.map((b, i) => {
    if (!isObject(b)) fail(`buffer ${i} is not an object`);
    const bytes = decodeDataUri(b.uri, `buffer ${i}`, remaining);
    remaining -= bytes.byteLength;
    return bytes;
  });
  return buildGroupFromDoc(doc, buffers);
}

export function parseGlb(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer) && !ArrayBuffer.isView(arrayBuffer)) fail('GLB input must be binary');
  const bytes = arrayBuffer instanceof ArrayBuffer
    ? new Uint8Array(arrayBuffer)
    : new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength);
  if (bytes.byteLength > GLTF_LIMITS.maxFileBytes) fail(`file is larger than ${GLTF_LIMITS.maxFileBytes} bytes`);
  if (bytes.byteLength < 20) fail('Invalid GLB header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2) fail('Invalid GLB header');
  if (view.getUint32(8, true) !== bytes.byteLength) fail('GLB length does not match the file');
  const jsonLen = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON) fail('Missing GLB JSON chunk');
  if (jsonLen > GLTF_LIMITS.maxJsonChunkBytes || 20 + jsonLen > bytes.byteLength) fail('GLB JSON chunk runs past the end of the file');
  const doc = parseJson(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  if (!isObject(doc)) fail('document root must be a JSON object');
  if (listOf(doc, 'buffers', GLTF_LIMITS.maxBuffers).some((b) => isObject(b) && b.uri !== undefined)) {
    fail('a GLB must keep its data in the binary chunk');
  }
  const binOff = 20 + jsonLen;
  if (binOff + 8 > bytes.byteLength) fail('Missing GLB BIN chunk');
  const binLen = view.getUint32(binOff, true);
  if (view.getUint32(binOff + 4, true) !== CHUNK_BIN) fail('Missing GLB BIN chunk');
  if (binOff + 8 + binLen > bytes.byteLength) fail('GLB BIN chunk runs past the end of the file');
  const bin = bytes.subarray(binOff + 8, binOff + 8 + binLen);
  return buildGroupFromDoc(doc, [bin]);
}

// The part file itself must come from this site: a relative path or a same-origin URL, never
// another host, another scheme or a path that climbs out with "..".
export function resolveModelUrl(url, base = globalThis.location?.href) {
  if (typeof url !== 'string' || url.length === 0 || url.length > 1024) fail('model URL is not a string');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f\\]/.test(url)) fail('model URL contains characters that are not allowed');
  let decoded;
  try { decoded = decodeURIComponent(url); } catch { return fail('model URL is not valid'); }
  if (decoded.split(/[/?#]/).includes('..') || decoded.includes('\\')) fail('model URL must not contain ".." segments');
  if (typeof base !== 'string' || base.length === 0) {
    if (URL_SCHEME_RE.test(url) || url.startsWith('/')) fail('model URL must be a relative path on this site');
    return url;
  }
  let resolved;
  let origin;
  try {
    origin = new URL(base);
    resolved = new URL(url, origin);
  } catch { return fail('model URL is not valid'); }
  if (resolved.origin !== origin.origin || !/^https?:$/.test(resolved.protocol) || resolved.username || resolved.password) {
    fail('model URL must be on this site');
  }
  return resolved.href;
}

async function readCapped(res, maxBytes) {
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) fail(`file is larger than ${maxBytes} bytes`);
  if (!res.body?.getReader) {
    const whole = new Uint8Array(await res.arrayBuffer());
    if (whole.byteLength > maxBytes) fail(`file is larger than ${maxBytes} bytes`);
    return whole;
  }
  // Count the bytes that actually arrive; Content-Length is only a hint.
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      fail(`file is larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

export async function loadPartModel(url, { fetchImpl = globalThis.fetch, base = globalThis.location?.href } = {}) {
  const target = resolveModelUrl(url, base);
  const res = await fetchImpl(target, {
    credentials: 'same-origin',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(GLTF_LIMITS.fetchTimeoutMs) : undefined,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const bytes = await readCapped(res, GLTF_LIMITS.maxFileBytes);
  if (target.toLowerCase().split(/[?#]/)[0].endsWith('.glb')) return parseGlb(bytes);
  return parseEmbeddedGltf(new TextDecoder().decode(bytes));
}

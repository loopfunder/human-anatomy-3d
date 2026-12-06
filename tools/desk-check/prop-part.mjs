// Pure-Node deterministic verifier for Open 3D Human Anatomy Atlas (embedded glTF 2.0 bundles).
// Enforces CC0-1.0 dedication, footprints, height caps, tier triangle budgets, and the not-blocky floor.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countFloatingIslands, geometryDistance, inspectGltfGeometry, MAX_GLTF_BYTES } from './lib/glb-geometry.mjs';
import { parseStrictJson } from './lib/strict-json.mjs';

export const STAGE = 'prop-part';
export const MAX_BUNDLE_FILES = 3;
export const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;
export const MAX_BUILD_PY_BYTES = 65536;
export const ALLOWED_BUNDLE_FILES = new Set(['build.py', 'part.gltf', 'part.json']);
export const ALLOWED_LICENCES = new Set(['CC0-1.0']);

export const TIER_TRIANGLE_RANGES = {
  starter: { min: 1500, max: 8000 },
  standard: { min: 6000, max: 25000 },
  showcase: { min: 18000, max: 55000 },
};

const PART_META_KEYS = new Set(['title', 'note', 'licence', 'tool', 'tool_version']);
const DISALLOWED_TEXT_RE = /[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/;

function checkCleanTextField(name, value, minLen, maxLen) {
  if (typeof value !== 'string') throw new Error(`part.json ${name} is missing (needs ${minLen} to ${maxLen} characters)`);
  if (DISALLOWED_TEXT_RE.test(value)) throw new Error(`part.json ${name} contains disallowed control, bidi, or zero-width characters`);
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    throw new Error(`part.json ${name} length ${trimmed.length}, needs ${minLen} to ${maxLen} single-line characters`);
  }
  return trimmed;
}

export function parsePartMetadata(rawText) {
  if (typeof rawText !== 'string' || !rawText.length || Buffer.byteLength(rawText, 'utf8') > 8192) {
    throw new Error('part.json is empty or exceeds 8192 bytes');
  }
  let doc;
  try {
    doc = parseStrictJson(rawText, { maxDepth: 4, unsignedIntegers: false });
  } catch (err) {
    throw new Error(`part.json is not valid JSON (${err.message})`);
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('part.json must be a JSON object');
  for (const key of Object.keys(doc)) {
    if (!PART_META_KEYS.has(key)) throw new Error(`part.json has unknown key '${key}'`);
  }
  const title = checkCleanTextField('title', doc.title, 3, 100);
  const note = checkCleanTextField('note', doc.note, 10, 240);
  if (typeof doc.licence !== 'string' || !ALLOWED_LICENCES.has(doc.licence)) {
    throw new Error(`part.json licence '${doc.licence ?? 'missing'}' is not allowed (needed CC0-1.0)`);
  }
  const tool = checkCleanTextField('tool', doc.tool, 2, 60);
  const tool_version = checkCleanTextField('tool_version', doc.tool_version, 1, 40);
  return { title, note, licence: doc.licence, tool, tool_version };
}

export function loadExistingPartsContext(partsDir, excludeItemId = null) {
  const fingerprints = [];
  if (!existsSync(partsDir) || !lstatSync(partsDir).isDirectory()) return { fingerprints };
  for (const name of readdirSync(partsDir).sort()) {
    if (name === excludeItemId || name.startsWith('.') || name === 'index.json') continue;
    const slotDir = join(partsDir, name);
    if (!lstatSync(slotDir).isDirectory()) continue;
    const gltfPath = join(slotDir, 'part.gltf');
    if (!existsSync(gltfPath) || !lstatSync(gltfPath).isFile()) continue;
    try {
      const geom = inspectGltfGeometry(readFileSync(gltfPath), { maxTriangles: 65_000, maxVertices: 200_000 });
      if (geom.ok && geom.fingerprint) fingerprints.push({ item_id: name, fingerprint: geom.fingerprint });
    } catch { /* skip unreadable */ }
  }
  return { fingerprints };
}

export function verifyPartBundle({ itemId, files, spec, existingFingerprints = [], bundleSha256 = '' }) {
  const fail = (reason) => ({ stage: STAGE, item_id: itemId, bundle_sha256: bundleSha256, accepted: false, reason });

  if (!Array.isArray(files) || files.length === 0) {
    return fail('found 0 files in bundle, need part.gltf and part.json (and optional build.py)');
  }
  const maxFiles = Math.min(spec?.limits?.max_files ?? MAX_BUNDLE_FILES, MAX_BUNDLE_FILES);
  if (files.length > maxFiles) {
    return fail(`found ${files.length} files in bundle, maximum allowed is ${maxFiles} (build.py, part.gltf, and part.json)`);
  }

  const maxBytes = spec?.limits?.max_bytes ?? MAX_BUNDLE_BYTES;
  let totalBytes = 0;
  const byRel = new Map();
  for (const f of files) {
    if (!ALLOWED_BUNDLE_FILES.has(f.rel)) {
      return fail(`disallowed bundle file '${f.rel}'; only build.py, part.gltf, and part.json are allowed`);
    }
    totalBytes += Number.isSafeInteger(f.bytes) ? f.bytes : Buffer.byteLength(f.text ?? '', 'utf8');
    byRel.set(f.rel, f);
  }
  if (totalBytes > maxBytes) {
    return fail(`bundle total size is ${totalBytes} bytes, maximum allowed is ${maxBytes} bytes`);
  }

  const metaFile = byRel.get('part.json');
  const gltfFile = byRel.get('part.gltf');
  const buildFile = byRel.get('build.py');
  if (!metaFile) return fail('missing required bundle file part.json');
  if (!gltfFile) return fail('missing required bundle file part.gltf');
  if (buildFile) {
    const buildBytes = Number.isSafeInteger(buildFile.bytes) ? buildFile.bytes : Buffer.byteLength(buildFile.text ?? '', 'utf8');
    if (buildBytes > MAX_BUILD_PY_BYTES) {
      return fail(`build.py exceeds ${MAX_BUILD_PY_BYTES} bytes`);
    }
  }

  let meta;
  try { meta = parsePartMetadata(metaFile.text); } catch (err) { return fail(err.message); }

  const limits = spec?.limits ?? {};
  const tier = spec?.tier ?? 'starter';
  const tierTri = TIER_TRIANGLE_RANGES[tier] ?? TIER_TRIANGLE_RANGES.starter;
  const minTriangles = limits.min_triangles ?? tierTri.min;
  const maxTriangles = limits.max_triangles ?? tierTri.max;
  const maxVertices = limits.max_vertices ?? Math.max(80_000, maxTriangles * 3);
  const maxDegenerateRatio = limits.max_degenerate_ratio ?? 0.02;
  const maxTextureDim = limits.max_texture_dim ?? 1024;
  const maxTextures = limits.max_textures ?? 24;

  if (Buffer.byteLength(gltfFile.text, 'utf8') > MAX_GLTF_BYTES) {
    return fail(`part.gltf exceeds ${MAX_GLTF_BYTES} bytes`);
  }

  const geom = inspectGltfGeometry(gltfFile.text, {
    maxTriangles: Math.max(maxTriangles + 10_000, 65_000),
    maxVertices,
    maxTextures,
    maxTextureDim,
    maxDegenerateRatio,
    requireMaterial: true,
  });
  if (!geom.ok) return fail(geom.reason);

  if (geom.triangles < minTriangles) {
    return fail(`found ${geom.triangles} unique triangles, this ${tier} prop needs at least ${minTriangles} (allowed ${minTriangles} to ${maxTriangles})`);
  }
  if (geom.triangles > maxTriangles) {
    return fail(`found ${geom.triangles} unique triangles, this ${tier} prop allows at most ${maxTriangles} (allowed ${minTriangles} to ${maxTriangles})`);
  }

  // Slot box containment in prop-local metres
  const env = spec?.envelope;
  const envEps = 0.005;
  if (env) {
    const eb = geom.accessorBounds;
    for (let k = 0; k < 3; k++) {
      const axis = ['X', 'Y', 'Z'][k];
      if (eb.min[k] < env.min[k] - envEps || eb.max[k] > env.max[k] + envEps) {
        return fail(`prop exceeds bay slot box on ${axis}: found [${eb.min[k].toFixed(3)}, ${eb.max[k].toFixed(3)}] m, allowed [${env.min[k]}, ${env.max[k]}] m`);
      }
    }
  }

  // Ground plane contact & triangle-island connectivity
  const tol = spec?.tolerance_m ?? 0.015;
  const gp = spec?.ground_plane ?? { axis: 'y', value: 0.0, label: 'pavement plane Y = 0.0 m' };
  const actualMin = geom.bounds.min[1];
  const gap = Math.abs(actualMin - gp.value);
  if (gap > tol) {
    return fail(`prop does not rest on ${gp.label}: found min Y = ${actualMin.toFixed(4)} m (gap ${gap.toFixed(4)} m), needed within ${tol.toFixed(3)} m`);
  }
  const floating = countFloatingIslands(geom.islands, gp, { connectTol: 0.002, partMinOnAxis: actualMin });
  if (floating > 0) {
    return fail(`found ${floating} floating/disconnected triangle island(s) not contacting ${gp.label} or a grounded island within 2 mm`);
  }

  // Craft & richness checks
  if (limits.min_parts !== undefined && geom.parts < limits.min_parts) {
    return fail(`found ${geom.parts} mesh parts, this slot needs at least ${limits.min_parts}`);
  }
  if (limits.min_materials !== undefined && geom.materials < limits.min_materials) {
    return fail(`found ${geom.materials} materials, this slot needs at least ${limits.min_materials}`);
  }
  if (limits.min_surface_area_m2 !== undefined && geom.surfaceArea < limits.min_surface_area_m2) {
    return fail(`found surface area ${geom.surfaceArea.toFixed(2)} m^2, this slot needs at least ${limits.min_surface_area_m2} m^2`);
  }
  if (Array.isArray(limits.min_extent_m) && limits.min_extent_m.length === 3) {
    for (let k = 0; k < 3; k++) {
      const axis = ['X', 'Y', 'Z'][k];
      if (geom.bounds.extent[k] < limits.min_extent_m[k]) {
        return fail(`found extent ${geom.bounds.extent[k].toFixed(3)} m on ${axis}, this slot needs at least ${limits.min_extent_m[k]} m`);
      }
    }
  }

  const minOffAxis = limits.min_off_axis_area_share ?? 0.15;
  const minNormals = limits.min_distinct_normals ?? 18;
  if (geom.offAxisAreaShare < minOffAxis) {
    return fail(`prop is too blocky: ${(geom.offAxisAreaShare * 100).toFixed(1)}% off-axis normal area, needs at least ${(minOffAxis * 100).toFixed(1)}%`);
  }
  if (geom.distinctNormals < minNormals) {
    return fail(`prop is too blocky: found ${geom.distinctNormals} distinct face normals, needs at least ${minNormals}`);
  }

  const minDist = limits.min_distance ?? 0.04;
  for (const prev of existingFingerprints) {
    if (prev.item_id === itemId) continue;
    const dist = geometryDistance(geom.fingerprint, prev.fingerprint);
    if (dist < minDist) {
      return fail(`prop geometry is too similar to accepted prop ${prev.item_id} (distance ${dist.toFixed(4)}, needs at least ${minDist})`);
    }
  }

  return {
    stage: STAGE,
    item_id: itemId,
    bundle_sha256: bundleSha256,
    accepted: true,
    summary: `${itemId}: ${geom.triangles} tris, ${geom.bounds.max[1].toFixed(2)} m tall, ${geom.materials} mats, ${(geom.offAxisAreaShare * 100).toFixed(1)}% off-axis, ${geom.distinctNormals} normals, ${totalBytes} B`,
    meta,
    stats: {
      triangles: geom.triangles,
      vertices: geom.vertices,
      parts: geom.parts,
      materials: geom.materials,
      textures: geom.textures,
      height_m: Math.round(geom.bounds.max[1] * 1000) / 1000,
      surface_area_m2: Math.round(geom.surfaceArea * 1000) / 1000,
      degenerate_triangles: geom.degenerateTriangles,
      degenerate_ratio: geom.degenerateRatio,
      off_axis_area_share: geom.offAxisAreaShare,
      distinct_normals: geom.distinctNormals,
      total_bytes: totalBytes,
      file_count: files.length,
      bounds: geom.bounds,
      fingerprint_hash: geom.fingerprint.hash,
    },
    fingerprint: geom.fingerprint,
  };
}

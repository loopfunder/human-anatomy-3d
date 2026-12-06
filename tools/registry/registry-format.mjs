// Project-owned registry formatter for Open 3D Human Anatomy Atlas.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeBundleDigest, decodeUtf8, loadProject, readBaseJson } from '../desk-check/lib/common.mjs';
import { verifyPartBundle } from '../desk-check/prop-part.mjs';
import { addedCredit, credit } from './history.mjs';
import { BODY_HEIGHT_M, SYSTEM_META, getPlacement } from '../../src/anatomy-map.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PARTS_DIR = join(ROOT, 'parts');
const INDEX_PATH = join(PARTS_DIR, 'index.json');
const THUMBS_DIR = join(ROOT, 'thumbs');
const SEED_AUTHOR = '~human-anatomy-3d';

const SEED_ARRIVALS = {
  o0001: '2026-12-02T22:00:00Z',
  o0002: '2026-12-02T22:05:00Z',
  o0003: '2026-12-02T22:10:00Z',
};

const TIER_BADGE = {
  starter: '#0f766e',
  standard: '#b45309',
  showcase: '#7e22ce',
};

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function anatomyDiagramGlyph(title, stroke) {
  const s = title.toLowerCase();
  const cx = 148;
  const cy = 92;

  // Skull / cranium / dental / facial
  if (/cranium|skull|mandible|dental|facial/.test(s)) {
    return `<g fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M${cx - 22},${cy + 4} C${cx - 26},${cy - 24} ${cx + 26},${cy - 24} ${cx + 22},${cy + 4} L${cx + 15},${cy + 16} L${cx + 12},${cy + 27} L${cx - 12},${cy + 27} L${cx - 15},${cy + 16} Z" fill="${stroke}" fill-opacity="0.1"/>
      <ellipse cx="${cx - 9}" cy="${cy - 2}" rx="5.5" ry="4.5" fill="#0d1520"/>
      <ellipse cx="${cx + 9}" cy="${cy - 2}" rx="5.5" ry="4.5" fill="#0d1520"/>
      <path d="M${cx},${cy + 3} L${cx - 3.5},${cy + 11} L${cx + 3.5},${cy + 11} Z"/>
      <path d="M${cx - 10},${cy + 19} H${cx + 10} M${cx - 5},${cy + 17} V${cy + 22} M${cx},${cy + 17} V${cy + 22} M${cx + 5},${cy + 17} V${cy + 22}"/>
    </g>`;
  }
  // Heart / aorta / cardiovascular
  if (/heart|aortic|cardiac/.test(s)) {
    return `<g fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M${cx - 6},${cy - 18} C${cx - 6},${cy - 30} ${cx + 10},${cy - 30} ${cx + 10},${cy - 16} V${cy - 6}"/>
      <path d="M${cx - 15},${cy - 24} V${cy - 10} M${cx + 2},${cy - 29} V${cy - 34} M${cx + 7},${cy - 27} V${cy - 32}"/>
      <path d="M${cx - 18},${cy - 4} C${cx - 24},${cy - 18} ${cx - 4},${cy - 20} ${cx + 2},${cy - 8} C${cx + 14},${cy - 18} ${cx + 26},${cy - 4} ${cx + 16},${cy + 12} C${cx + 9},${cy + 23} ${cx + 4},${cy + 27} ${cx + 2},${cy + 28} C${cx - 8},${cy + 22} ${cx - 16},${cy + 10} ${cx - 18},${cy - 4} Z" fill="${stroke}" fill-opacity="0.14"/>
      <path d="M${cx - 2},${cy - 6} Q${cx + 4},${cy + 6} ${cx + 2},${cy + 22}" stroke-dasharray="2 2"/>
    </g>`;
  }
  // Ribcage / sternum / diaphragm
  if (/ribcage|sternum|thoracic|diaphragm/.test(s)) {
    return `<g fill="none" stroke="${stroke}" stroke-width="1.4" stroke-linecap="round">
      <line x1="${cx}" y1="${cy - 28}" x2="${cx}" y2="${cy + 14}" stroke-width="3.2" stroke-opacity="0.85"/>
      <path d="M${cx - 3},${cy - 22} C${cx - 24},${cy - 22} ${cx - 26},${cy - 12} ${cx - 4},${cy - 12}"/>
      <path d="M${cx + 3},${cy - 22} C${cx + 24},${cy - 22} ${cx + 26},${cy - 12} ${cx + 4},${cy - 12}"/>
      <path d="M${cx - 3},${cy - 11} C${cx - 30},${cy - 11} ${cx - 32},${cy + 1} ${cx - 4},${cy + 1}"/>
      <path d="M${cx + 3},${cy - 11} C${cx + 30},${cy - 11} ${cx + 32},${cy + 1} ${cx + 4},${cy + 1}"/>
      <path d="M${cx - 3},${cy + 1} C${cx - 32},${cy + 2} ${cx - 30},${cy + 14} ${cx - 6},${cy + 14}"/>
      <path d="M${cx + 3},${cy + 1} C${cx + 32},${cy + 2} ${cx + 30},${cy + 14} ${cx + 6},${cy + 14}"/>
      <path d="M${cx - 24},${cy + 22} Q${cx},${cy + 14} ${cx + 24},${cy + 22}" stroke-dasharray="3 2"/>
    </g>`;
  }
  // Lungs / bronchial / larynx
  if (/lung|bronch|larynx/.test(s)) {
    return `<g fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M${cx},${cy - 30} V${cy - 12} M${cx},${cy - 14} L${cx - 12},${cy - 4} M${cx},${cy - 14} L${cx + 12},${cy - 4}"/>
      <path d="M${cx - 5},${cy - 14} C${cx - 24},${cy - 12} ${cx - 30},${cy + 14} ${cx - 22},${cy + 26} C${cx - 14},${cy + 28} ${cx - 5},${cy + 20} ${cx - 5},${cy + 8} Z" fill="${stroke}" fill-opacity="0.12"/>
      <path d="M${cx + 5},${cy - 14} C${cx + 24},${cy - 12} ${cx + 30},${cy + 14} ${cx + 22},${cy + 26} C${cx + 14},${cy + 28} ${cx + 5},${cy + 20} ${cx + 5},${cy + 8} Z" fill="${stroke}" fill-opacity="0.12"/>
    </g>`;
  }
  // Brain / nervous / eye / ear / spinal cord
  if (/brain|cerebellum|eye|ear|spinal|lumbar/.test(s)) {
    return `<g fill="none" stroke="${stroke}" stroke-width="1.45" stroke-linecap="round">
      <path d="M${cx - 24},${cy + 2} C${cx - 28},${cy - 22} ${cx - 2},${cy - 28} ${cx},${cy - 12} C${cx + 2},${cy - 28} ${cx + 28},${cy - 22} ${cx + 24},${cy + 2} C${cx + 22},${cy + 18} ${cx + 4},${cy + 20} ${cx},${cy + 10} C${cx - 4},${cy + 20} ${cx - 22},${cy + 18} ${cx - 24},${cy + 2} Z" fill="${stroke}" fill-opacity="0.12"/>
      <path d="M${cx - 16},${cy - 8} Q${cx - 8},${cy - 14} ${cx - 5},${cy - 4} M${cx + 16},${cy - 8} Q${cx + 8},${cy - 14} ${cx + 5},${cy - 4} M${cx - 14},${cy + 6} Q${cx - 6},${cy + 2} ${cx - 4},${cy + 10} M${cx + 14},${cy + 6} Q${cx + 6},${cy + 2} ${cx + 4},${cy + 10}"/>
      <path d="M${cx - 4},${cy + 15} V${cy + 28} M${cx + 4},${cy + 15} V${cy + 28}"/>
    </g>`;
  }
  // Spine / vertebral
  if (/vertebra|spine/.test(s)) {
    return `<g fill="${stroke}" fill-opacity="0.14" stroke="${stroke}" stroke-width="1.35">
      <rect x="${cx - 11}" y="${cy - 28}" width="22" height="9" rx="3"/>
      <rect x="${cx - 12}" y="${cy - 15}" width="24" height="9" rx="3"/>
      <rect x="${cx - 13}" y="${cy - 2}" width="26" height="10" rx="3"/>
      <rect x="${cx - 14}" y="${cy + 12}" width="28" height="10" rx="3"/>
      <line x1="${cx}" y1="${cy - 32}" x2="${cx}" y2="${cy + 28}" stroke-dasharray="2 3"/>
    </g>`;
  }
  // Pelvis / sacrum
  if (/pelvi|sacrum/.test(s)) {
    return `<g fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round">
      <path d="M${cx - 6},${cy - 16} C${cx - 28},${cy - 22} ${cx - 32},${cy + 2} ${cx - 18},${cy + 18} C${cx - 10},${cy + 24} ${cx - 3},${cy + 16} ${cx},${cy + 12} C${cx + 3},${cy + 16} ${cx + 10},${cy + 24} ${cx + 18},${cy + 18} C${cx + 32},${cy + 2} ${cx + 28},${cy - 22} ${cx + 6},${cy - 16} Z" fill="${stroke}" fill-opacity="0.12"/>
      <polygon points="${cx - 7},${cy - 14} ${cx + 7},${cy - 14} ${cx},${cy + 6}" fill="${stroke}" fill-opacity="0.22"/>
    </g>`;
  }
  // Viscera: liver / stomach / kidney / pancreas / spleen
  if (/liver|stomach|kidney|pancreas|spleen/.test(s)) {
    return `<g fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round">
      <path d="M${cx - 22},${cy + 14} C${cx - 28},${cy - 14} ${cx - 4},${cy - 24} ${cx + 22},${cy - 12} C${cx + 26},${cy + 4} ${cx + 12},${cy + 20} ${cx - 6},${cy + 18} Z" fill="${stroke}" fill-opacity="0.13"/>
      <path d="M${cx - 8},${cy - 8} Q${cx + 6},${cy - 2} ${cx + 4},${cy + 14}" stroke-dasharray="3 2"/>
      <circle cx="${cx + 8}" cy="${cy + 4}" r="5" fill="${stroke}" fill-opacity="0.2"/>
    </g>`;
  }
  // Default anatomical limb / bone / muscle / lymphatic structure
  return `<g fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round">
    <path d="M${cx - 8},${cy - 26} C${cx - 14},${cy - 10} ${cx - 14},${cy + 10} ${cx - 8},${cy + 26}" />
    <path d="M${cx + 8},${cy - 26} C${cx + 14},${cy - 10} ${cx + 14},${cy + 10} ${cx + 8},${cy + 26}" />
    <ellipse cx="${cx}" cy="${cy - 24}" rx="10" ry="6" fill="${stroke}" fill-opacity="0.15"/>
    <ellipse cx="${cx}" cy="${cy + 24}" rx="10" ry="6" fill="${stroke}" fill-opacity="0.15"/>
    <line x1="${cx}" y1="${cy - 18}" x2="${cx}" y2="${cy + 18}" stroke-dasharray="3 3" stroke-opacity="0.6"/>
  </g>`;
}

function renderThumbSvg(item, built) {
  const id = item.item_id;
  const tier = item.spec.tier;
  const placement = getPlacement(id);
  const sys = SYSTEM_META[placement.system] ?? SYSTEM_META.organs;
  const badgeColor = TIER_BADGE[tier] ?? TIER_BADGE.starter;
  const stroke = sys.colorHex;
  const shortTitle = item.title.length > 24 ? `${item.title.slice(0, 23)}…` : item.title;
  const triHint = tier === 'showcase' ? '12k–45k tris' : tier === 'standard' ? '4.5k–24k tris' : '2.5k–45k tris';

  // Map true anatomical elevation (0..1.75m) onto the miniature body silhouette (y=138..44)
  const normY = Math.max(0, Math.min(1, placement.pos[1] / BODY_HEIGHT_M));
  const pinY = Math.round(138 - normY * 94);
  const pinX = Math.round(46 + placement.pos[0] * 48);

  const glyph = anatomyDiagramGlyph(item.title, stroke);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 175" width="240" height="175">
  <defs>
    <clipPath id="hdr"><rect x="10" y="6" width="162" height="22"/></clipPath>
    <pattern id="grid" width="12" height="12" patternUnits="userSpaceOnUse">
      <path d="M 12 0 L 0 0 0 12" fill="none" stroke="#1e2d3f" stroke-width="0.6"/>
    </pattern>
  </defs>
  <rect width="240" height="175" rx="8" fill="#0d1520" stroke="#24354a" stroke-width="1"/>
  <rect x="12" y="34" width="216" height="112" rx="5" fill="#101b29"/>
  <rect x="12" y="34" width="216" height="112" rx="5" fill="url(#grid)"/>
  <g clip-path="url(#hdr)">
    <text x="12" y="21" font-family="ui-sans-serif,system-ui,sans-serif" font-size="8.6" font-weight="600" fill="#f1f5f9">${esc(id.toUpperCase())} ${esc(shortTitle)}</text>
  </g>
  <rect x="176" y="9" width="54" height="16" rx="8" fill="${badgeColor}"/>
  <text x="203" y="20" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-size="7.3" font-weight="600" fill="#ffffff">${esc(tier.toUpperCase())}</text>
  <line x1="12" y1="30" x2="228" y2="30" stroke="#1e2d3f" stroke-width="1"/>

  <!-- Standing 1.75m anatomical locator silhouette -->
  <g stroke="#38bdf8" stroke-opacity="0.45" fill="#38bdf8" fill-opacity="0.08" stroke-width="1">
    <ellipse cx="46" cy="50" rx="5.5" ry="7"/>
    <path d="M36,61 Q46,57 56,61 L59,88 L54,94 L53,136 L48,136 L47,102 L45,102 L44,136 L39,136 L38,94 L33,88 Z"/>
    <line x1="34" y1="63" x2="28" y2="95" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="58" y1="63" x2="64" y2="95" stroke-width="2.2" stroke-linecap="round"/>
  </g>
  <!-- Anatomical position crosshair -->
  <line x1="20" y1="${pinY}" x2="76" y2="${pinY}" stroke="${stroke}" stroke-opacity="0.32" stroke-width="0.8" stroke-dasharray="2 2"/>
  <circle cx="${pinX}" cy="${pinY}" r="5.5" fill="none" stroke="${stroke}" stroke-width="1.1"/>
  <circle cx="${pinX}" cy="${pinY}" r="2.2" fill="${stroke}"/>
  <line x1="82" y1="40" x2="82" y2="140" stroke="#1e2d3f" stroke-width="1"/>

  <!-- Organ / system diagram -->
  <circle cx="148" cy="92" r="38" fill="none" stroke="${stroke}" stroke-opacity="0.18" stroke-width="0.9" stroke-dasharray="3 3"/>
  ${glyph}

  <text x="90" y="46" font-family="ui-monospace,monospace" font-size="6.8" fill="${stroke}">${esc(sys.label.toUpperCase())}</text>
  <text x="220" y="46" text-anchor="end" font-family="ui-monospace,monospace" font-size="6.8" fill="#94a3b8">${esc(triHint)}</text>
  <text x="12" y="162" font-family="ui-monospace,monospace" font-size="7.3" fill="#94a3b8">Y=${placement.pos[1].toFixed(2)}m · ${esc(placement.regionLabel)}</text>
  <text x="228" y="162" text-anchor="end" font-family="ui-monospace,monospace" font-size="7.4" font-weight="600" fill="${built ? '#2dd4bf' : stroke}">${built ? 'ASSEMBLED' : 'OPEN'}</text>
</svg>
`;
}

function collectBundleFiles(slotDir, prefix = '') {
  const out = [];
  for (const name of readdirSync(slotDir).sort()) {
    const abs = join(slotDir, name);
    const st = lstatSync(abs);
    if (st.isSymbolicLink() || name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (st.isDirectory()) out.push(...collectBundleFiles(abs, rel));
    else if (st.isFile()) {
      const buf = readFileSync(abs);
      const decoded = decodeUtf8(buf);
      if (decoded.reason) throw new Error(`${rel}: ${decoded.reason}`);
      out.push({ rel, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), text: decoded.text });
    }
  }
  out.sort((a, b) => Buffer.compare(Buffer.from(a.rel, 'utf8'), Buffer.from(b.rel, 'utf8')));
  return out;
}

function loadDeskCreditsMap(root) {
  const explicit = typeof process.env.DESK_CREDITS_PATH === 'string' && process.env.DESK_CREDITS_PATH.trim()
    ? process.env.DESK_CREDITS_PATH.trim()
    : null;
  const creditsPath = explicit || join(root, 'desk/credits.json');
  if (!existsSync(creditsPath)) return new Map();
  try {
    const doc = readBaseJson(creditsPath, { unsignedIntegers: false });
    if (!doc || doc.schema !== 'loopfunder-desk-credits-v1' || !doc.items || typeof doc.items !== 'object') {
      return new Map();
    }
    const map = new Map();
    for (const [id, entry] of Object.entries(doc.items)) {
      const maker = typeof entry?.maker === 'string' && entry.maker.trim()
        ? entry.maker.trim()
        : (Array.isArray(entry?.makers) && typeof entry.makers[0] === 'string' ? entry.makers[0].trim() : null);
      if (maker) map.set(id, maker);
    }
    return map;
  } catch {
    return new Map();
  }
}

export function buildIndexData(root = ROOT, { local = false } = {}) {
  const project = loadProject(join(root, 'desk/project.json'));
  const kit = readBaseJson(join(root, 'desk/kit.json'));
  const seedSet = new Set(kit.seedIds ?? []);
  const deskCredits = loadDeskCreditsMap(root);
  const itemsDir = join(root, 'desk/items');
  const partsDir = join(root, 'parts');
  const itemFiles = readdirSync(itemsDir).filter((f) => /^o\d{4,5}\.json$/.test(f)).sort();

  const items = [];
  const fingerprints = [];

  for (const file of itemFiles) {
    const item = readBaseJson(join(itemsDir, file), { unsignedIntegers: false });
    const id = item.item_id;
    const slotDir = join(partsDir, id);
    const existsDir = existsSync(slotDir) && lstatSync(slotDir).isDirectory();

    let built = false, builder = null, arrivedAt = null, part = null, geometry = null, shotUrl = null, turntableUrl = null;
    if (existsDir) {
      const files = collectBundleFiles(slotDir);
      if (files.length > 0) {
        const bundleSha256 = computeBundleDigest(files);
        const verdict = verifyPartBundle({ itemId: id, files, spec: item.spec, existingFingerprints: fingerprints, bundleSha256 });
        if (!verdict.accepted) throw new Error(`parts/${id}: ${verdict.reason}`);
        built = true;
        fingerprints.push({ item_id: id, fingerprint: verdict.fingerprint });
        let author = seedSet.has(id) ? SEED_AUTHOR : 'contributor';
        if (deskCredits.has(id)) {
          author = deskCredits.get(id);
        } else if (!local && !seedSet.has(id)) {
          const rec = addedCredit(`parts/${id}/part.json`, root);
          const resolved = credit(rec, project.desk_bot_id);
          if (resolved) author = resolved;
        }
        builder = author;
        arrivedAt = SEED_ARRIVALS[id] ?? null;
        const photographs = [`shots/parts/${id}-${bundleSha256}.jpg`, `shots/parts/${id}.jpg`];
        shotUrl = photographs.find((path) => existsSync(join(root, path))) ?? null;
        if (existsSync(join(root, `shots/turntables/${id}.mp4`))) turntableUrl = `shots/turntables/${id}.mp4`;
        part = {
          gltfUrl: `parts/${id}/part.gltf`,
          metaUrl: `parts/${id}/part.json`,
          title: verdict.meta.title,
          note: verdict.meta.note,
          licence: verdict.meta.licence,
          tool: verdict.meta.tool,
          tool_version: verdict.meta.tool_version,
          bundle_sha256: bundleSha256,
          total_bytes: verdict.stats.total_bytes,
          turntableUrl,
        };
        geometry = verdict.stats;
      }
    }

    items.push({
      id,
      item_id: id,
      title: item.title,
      category: item.spec.category,
      tier: item.spec.tier,
      points: item.points,
      built,
      builder,
      arrivedAt,
      street_placement: item.spec.street_placement,
      footprint_m: item.spec.footprint_m,
      max_height_m: item.spec.max_height_m,
      envelope: item.spec.envelope,
      preview: shotUrl ?? (built ? `thumbs/${id}.svg` : `thumbs/slot-${id}.svg`),
      detail: item.detail,
      part,
      geometry,
    });
  }

  const builtItems = items.filter((i) => i.built);
  const creditsMap = new Map();
  for (const it of builtItems) {
    const h = it.builder || SEED_AUTHOR;
    if (!creditsMap.has(h)) creditsMap.set(h, []);
    creditsMap.get(h).push({ id: it.id, title: it.part?.title ?? it.title });
  }

  return {
    version: 1,
    project: project.slug,
    generated_by: 'tools/registry/build-parts-index.mjs',
    counts: { total: items.length, built: builtItems.length, open: items.length - builtItems.length },
    credits: [...creditsMap.entries()].map(([handle, props]) => ({ handle, props })),
    items,
  };
}

export function main() {
  const local = process.argv.includes('--local');
  const index = buildIndexData(ROOT, { local });
  mkdirSync(THUMBS_DIR, { recursive: true });
  for (const it of index.items) {
    const doc = readBaseJson(join(ROOT, 'desk/items', `${it.id}.json`), { unsignedIntegers: false });
    const svg = renderThumbSvg(doc, it.built);
    writeFileSync(join(THUMBS_DIR, `slot-${it.id}.svg`), svg, 'utf8');
    if (it.built) {
      writeFileSync(join(THUMBS_DIR, `${it.id}.svg`), svg, 'utf8');
    }
  }
  writeFileSync(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  console.log(`INDEX OK: ${index.counts.built} assembled, ${index.counts.open} open (${index.counts.total} anatomical slots)`);
  return index;
}

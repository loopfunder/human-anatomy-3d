// Project-owned registry formatter for Ten Thousand Blender Objects.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeBundleDigest, decodeUtf8, loadProject, readBaseJson } from '../desk-check/lib/common.mjs';
import { verifyPartBundle } from '../desk-check/prop-part.mjs';
import { addedCredit, credit } from './history.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PARTS_DIR = join(ROOT, 'parts');
const INDEX_PATH = join(PARTS_DIR, 'index.json');
const THUMBS_DIR = join(ROOT, 'thumbs');
const SEED_AUTHOR = '~blender-10k';

const SEED_ARRIVALS = {
  o0001: '2026-12-02T22:00:00Z',
  o0002: '2026-12-02T22:05:00Z',
  o0003: '2026-12-02T22:10:00Z',
  o0004: '2026-12-02T22:15:00Z',
  o0005: '2026-12-02T22:20:00Z',
  o0006: '2026-12-02T22:25:00Z',
};

const TIER_PAL = {
  starter: { stroke: '#2c6e5a', fill: '#e8f3ee', badge: '#2c6e5a' },
  standard: { stroke: '#9b5c22', fill: '#faf0e3', badge: '#9b5c22' },
  showcase: { stroke: '#6f3255', fill: '#f6ebf1', badge: '#6f3255' },
};

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function objectElevationSketch(item, pal, bx, by, bw, bh, baseY) {
  const s = `${item.title} ${item.spec?.category || ''}`.toLowerCase();
  const st = pal.stroke;
  const fl = pal.fill;
  const cx = 120;
  const cy = Math.round(by + bh / 2);

  // 1. Pot / Dutch Oven / Saucepan / Bowl / Mortar
  if (/dutch oven|saucepan|pot|bowl|mortar|pan/.test(s)) {
    return `<ellipse cx="${cx}" cy="${baseY - 12}" rx="28" ry="18" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <rect x="${cx - 28}" y="${baseY - 28}" width="56" height="18" rx="4" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <path d="M${cx - 34},${baseY - 22}h6M${cx + 28},${baseY - 22}h6" stroke="${st}" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M${cx - 26},${baseY - 28}q26,-14 52,0Z" fill="#fffdf8" stroke="${st}" stroke-width="1.3"/>
      <circle cx="${cx}" cy="${baseY - 37}" r="3.5" fill="${st}" fill-opacity="0.4" stroke="${st}" stroke-width="1.1"/>`;
  }
  // 2. Kettle / Teapot / Carafe / French Press / Pitcher / Coffee / Espresso
  if (/kettle|teapot|carafe|french press|espresso|pitcher|jug|juicer|jar/.test(s)) {
    return `<path d="M${cx - 20},${baseY}L${cx - 16},${baseY - 36}h32L${cx + 20},${baseY}Z" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <path d="M${cx + 17},${baseY - 30}q14,0 14,12t-12,12" fill="none" stroke="${st}" stroke-width="2"/>
      <path d="M${cx - 17},${baseY - 12}q-16,-6 -14,-24" fill="none" stroke="${st}" stroke-width="2" stroke-linecap="round"/>
      <path d="M${cx - 16},${baseY - 36}q16,-10 32,0Z" fill="#fffdf8" stroke="${st}" stroke-width="1.2"/>
      <circle cx="${cx}" cy="${baseY - 43}" r="3" fill="${st}"/>`;
  }
  // 3. Lamp / Lantern / Candlestick / Chandelier
  if (/lamp|lantern|candle|chandelier|sconce|lighting/.test(s)) {
    return `<polygon points="${cx - 14},${baseY} ${cx + 14},${baseY} ${cx + 8},${baseY - 8} ${cx - 8},${baseY - 8}" fill="${st}" fill-opacity="0.28" stroke="${st}" stroke-width="1.2"/>
      <line x1="${cx}" y1="${baseY - 8}" x2="${cx}" y2="${baseY - 40}" stroke="${st}" stroke-width="2.2"/>
      <polygon points="${cx - 26},${baseY - 36} ${cx + 26},${baseY - 36} ${cx + 14},${baseY - 62} ${cx - 14},${baseY - 62}" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <line x1="${cx - 10}" y1="${baseY - 36}" x2="${cx - 6}" y2="${baseY - 62}" stroke="${st}" stroke-width="0.8" opacity="0.5"/>
      <line x1="${cx + 10}" y1="${baseY - 36}" x2="${cx + 6}" y2="${baseY - 62}" stroke="${st}" stroke-width="0.8" opacity="0.5"/>`;
  }
  // 4. Chair / Stool / Armchair / Bench / Table / Desk / Furniture
  if (/chair|stool|bench|table|desk|shelf|furniture/.test(s)) {
    return `<rect x="${cx - 22}" y="${baseY - 58}" width="44" height="24" rx="4" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <line x1="${cx - 10}" y1="${baseY - 58}" x2="${cx - 10}" y2="${baseY - 34}" stroke="${st}" stroke-width="1.1"/>
      <line x1="${cx}" y1="${baseY - 58}" x2="${cx}" y2="${baseY - 34}" stroke="${st}" stroke-width="1.1"/>
      <line x1="${cx + 10}" y1="${baseY - 58}" x2="${cx + 10}" y2="${baseY - 34}" stroke="${st}" stroke-width="1.1"/>
      <rect x="${cx - 26}" y="${baseY - 34}" width="52" height="7" rx="2" fill="#fffdf8" stroke="${st}" stroke-width="1.4"/>
      <line x1="${cx - 20}" y1="${baseY - 27}" x2="${cx - 24}" y2="${baseY}" stroke="${st}" stroke-width="2.2"/>
      <line x1="${cx + 20}" y1="${baseY - 27}" x2="${cx + 24}" y2="${baseY}" stroke="${st}" stroke-width="2.2"/>
      <line x1="${cx - 21}" y1="${baseY - 12}" x2="${cx + 21}" y2="${baseY - 12}" stroke="${st}" stroke-width="1.2"/>`;
  }
  // 5. Telescope / Microscope / Camera / Binoculars / Projector
  if (/telescope|microscope|camera|projector|binoculars|lens/.test(s)) {
    return `<line x1="${cx}" y1="${baseY - 30}" x2="${cx - 22}" y2="${baseY}" stroke="${st}" stroke-width="1.8"/>
      <line x1="${cx}" y1="${baseY - 30}" x2="${cx + 22}" y2="${baseY}" stroke="${st}" stroke-width="1.8"/>
      <line x1="${cx}" y1="${baseY - 30}" x2="${cx}" y2="${baseY}" stroke="${st}" stroke-width="1.4"/>
      <path d="M${cx - 28},${baseY - 40} L${cx + 26},${baseY - 58} L${cx + 30},${baseY - 46} L${cx - 24},${baseY - 30} Z" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <circle cx="${cx}" cy="${baseY - 34}" r="4.5" fill="#fffdf8" stroke="${st}" stroke-width="1.2"/>`;
  }
  // 6. Turntable / Typewriter / Oscilloscope / Radio / Clock / Tech
  if (/turntable|typewriter|oscilloscope|radio|clock|compass|microphone|headphone|mixer|sewing|tech/.test(s)) {
    return `<rect x="${cx - 34}" y="${baseY - 42}" width="68" height="42" rx="5" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <circle cx="${cx - 12}" cy="${baseY - 21}" r="13" fill="#fffdf8" stroke="${st}" stroke-width="1.3"/>
      <circle cx="${cx - 12}" cy="${baseY - 21}" r="4" fill="${st}" fill-opacity="0.3"/>
      <rect x="${cx + 8}" y="${baseY - 32}" width="18" height="12" rx="2" fill="#fffdf8" stroke="${st}" stroke-width="1.1"/>
      <circle cx="${cx + 12}" cy="${baseY - 12}" r="3.2" fill="${st}" fill-opacity="0.35"/>
      <circle cx="${cx + 22}" cy="${baseY - 12}" r="3.2" fill="${st}" fill-opacity="0.35"/>`;
  }
  // 7. Musical instruments (guitar, violin, trumpet, drum, gramophone, piano)
  if (/guitar|violin|cello|trumpet|gramophone|piano|drum|music|metronome/.test(s)) {
    return `<ellipse cx="${cx}" cy="${baseY - 16}" rx="18" ry="15" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <ellipse cx="${cx}" cy="${baseY - 36}" rx="12" ry="11" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <rect x="${cx - 3}" y="${baseY - 72}" width="6" height="32" fill="#fffdf8" stroke="${st}" stroke-width="1.2"/>
      <circle cx="${cx}" cy="${baseY - 24}" r="4.5" fill="#fffdf8" stroke="${st}" stroke-width="1.1"/>
      <line x1="${cx}" y1="${baseY - 72}" x2="${cx}" y2="${baseY - 12}" stroke="${st}" stroke-width="0.9"/>`;
  }
  // 8. Vehicles / Locomotive / Bicycle / Ship / Boat / Cart
  if (/bicycle|locomotive|train|ship|boat|car|trolley|wagon|vehicle/.test(s)) {
    return `<rect x="${cx - 32}" y="${baseY - 36}" width="64" height="22" rx="5" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <rect x="${cx - 16}" y="${baseY - 50}" width="32" height="16" rx="3" fill="#fffdf8" stroke="${st}" stroke-width="1.3"/>
      <circle cx="${cx - 20}" cy="${baseY - 10}" r="10" fill="#fffdf8" stroke="${st}" stroke-width="1.6"/>
      <circle cx="${cx + 20}" cy="${baseY - 10}" r="10" fill="#fffdf8" stroke="${st}" stroke-width="1.6"/>
      <circle cx="${cx - 20}" cy="${baseY - 10}" r="3" fill="${st}"/><circle cx="${cx + 20}" cy="${baseY - 10}" r="3" fill="${st}"/>`;
  }
  // 9. Planter / Bonsai / Vase / Terrarium / Nature
  if (/bonsai|planter|vase|terrarium|plant|urn|flower/.test(s)) {
    return `<polygon points="${cx - 22},${baseY} ${cx + 22},${baseY} ${cx + 28},${baseY - 18} ${cx - 28},${baseY - 18}" fill="${fl}" stroke="${st}" stroke-width="1.4"/>
      <path d="M${cx},${baseY - 18} Q${cx - 8},${baseY - 34} ${cx + 4},${baseY - 46}" fill="none" stroke="${st}" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="${cx - 10}" cy="${baseY - 42}" r="10" fill="${st}" fill-opacity="0.22" stroke="${st}" stroke-width="1.1"/>
      <circle cx="${cx + 10}" cy="${baseY - 48}" r="12" fill="${st}" fill-opacity="0.26" stroke="${st}" stroke-width="1.1"/>
      <circle cx="${cx}" cy="${baseY - 56}" r="9" fill="${st}" fill-opacity="0.2" stroke="${st}" stroke-width="1.1"/>`;
  }
  // 10. Tools / Workshop / Anvil / Vise / Mill / Press / Globe / Default sculpted silhouette
  return `<polygon points="${cx - 24},${baseY} ${cx + 24},${baseY} ${cx + 16},${baseY - 14} ${cx - 16},${baseY - 14}" fill="${fl}" stroke="${st}" stroke-width="1.3"/>
    <rect x="${cx - 14}" y="${baseY - 44}" width="28" height="30" rx="5" fill="#fffdf8" stroke="${st}" stroke-width="1.4"/>
    <circle cx="${cx}" cy="${baseY - 29}" r="8" fill="${fl}" stroke="${st}" stroke-width="1.2"/>
    <path d="M${cx - 20},${baseY - 44}h40l-6,-10h-28Z" fill="${st}" fill-opacity="0.2" stroke="${st}" stroke-width="1.2"/>`;
}

function renderThumbSvg(item, built) {
  const tier = item.spec.tier;
  const pal = TIER_PAL[tier] ?? TIER_PAL.starter;
  const [fw, fd] = item.spec.footprint_m;
  const mh = item.spec.max_height_m;
  const shortTitle = item.title.length > 23 ? `${item.title.slice(0, 22)}…` : item.title;
  const bw = Math.max(54, Math.min(124, Math.round(fw * 44)));
  const bh = Math.max(46, Math.min(86, Math.round(mh * 34)));
  const bx = Math.round(120 - bw / 2);
  const baseY = 136;
  const by = baseY - bh;
  const triHint = tier === 'showcase' ? '12k–45k tris' : tier === 'standard' ? '4.5k–24k tris' : '1.2k–8k tris';
  const sketch = objectElevationSketch(item, pal, bx, by, bw, bh, baseY);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 175" width="240" height="175">
  <defs>
    <clipPath id="hdr"><rect x="10" y="6" width="162" height="22"/></clipPath>
    <pattern id="grid" width="12" height="12" patternUnits="userSpaceOnUse">
      <path d="M 12 0 L 0 0 0 12" fill="none" stroke="#e4dccd" stroke-width="0.6"/>
    </pattern>
  </defs>
  <rect width="240" height="175" rx="8" fill="#f5f1e8" stroke="#d8cfc0" stroke-width="1"/>
  <rect x="12" y="34" width="216" height="112" rx="4" fill="url(#grid)"/>
  <g clip-path="url(#hdr)">
    <text x="12" y="21" font-family="ui-sans-serif,system-ui,sans-serif" font-size="8.6" font-weight="600" fill="#23201b">${esc(item.item_id.toUpperCase())} ${esc(shortTitle)}</text>
  </g>
  <rect x="176" y="9" width="54" height="16" rx="8" fill="${pal.badge}"/>
  <text x="203" y="20" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-size="7.5" font-weight="600" fill="#ffffff">${esc(tier.toUpperCase())}</text>
  <line x1="12" y1="30" x2="228" y2="30" stroke="#dfd7c9" stroke-width="1"/>
  <polygon points="${bx - 12},${baseY + 8} ${bx + bw + 12},${baseY + 8} ${bx + bw + 4},${baseY} ${bx - 4},${baseY}" fill="#ddd4c4" stroke="#9b8f7e" stroke-width="1"/>
  <line x1="18" y1="${baseY + 8}" x2="222" y2="${baseY + 8}" stroke="#8c8172" stroke-width="1.2"/>
  <line x1="120" y1="38" x2="120" y2="${baseY}" stroke="${pal.stroke}" stroke-opacity="0.18" stroke-width="0.8" stroke-dasharray="3 3"/>
  <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="4" fill="none" stroke="${pal.stroke}" stroke-opacity="0.32" stroke-width="0.9" stroke-dasharray="3 3"/>
  ${sketch}
  <g stroke="#6c6255" stroke-width="0.8">
    <line x1="${bx - 14}" y1="${by}" x2="${bx - 14}" y2="${baseY}"/>
    <line x1="${bx - 17}" y1="${by}" x2="${bx - 11}" y2="${by}"/>
    <line x1="${bx - 17}" y1="${baseY}" x2="${bx - 11}" y2="${baseY}"/>
  </g>
  <text x="${bx - 20}" y="${Math.round(by + bh / 2 + 3)}" text-anchor="end" font-family="ui-monospace,monospace" font-size="7.1" fill="#5e564a">${mh}m</text>
  <text x="18" y="46" font-family="ui-monospace,monospace" font-size="6.8" fill="#6f6659">${esc(item.spec.category.toUpperCase())}</text>
  <text x="218" y="46" text-anchor="end" font-family="ui-monospace,monospace" font-size="6.8" fill="#6f6659">${esc(triHint)}</text>
  <text x="12" y="162" font-family="ui-monospace,monospace" font-size="7.6" fill="#5e564a">${fw}×${fd}m · H ≤ ${mh}m</text>
  <text x="228" y="162" text-anchor="end" font-family="ui-monospace,monospace" font-size="7.6" font-weight="600" fill="${pal.badge}">${built ? 'PLACED' : 'OPEN'}</text>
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

export function buildIndexData(root = ROOT, { local = false } = {}) {
  const project = loadProject(join(root, 'desk/project.json'));
  const kit = readBaseJson(join(root, 'desk/kit.json'));
  const seedSet = new Set(kit.seedIds ?? []);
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
        if (!local && !seedSet.has(id)) {
          const rec = addedCredit(`parts/${id}/part.json`, root);
          const resolved = credit(rec, project.desk_bot_id);
          if (resolved) author = resolved;
        }
        builder = author;
        arrivedAt = SEED_ARRIVALS[id] ?? null;
        const photographs = [`shots/parts/${id}-${bundleSha256}.jpg`, `shots/parts/${id}.jpg`];
        shotUrl = photographs.find(path => existsSync(join(root, path))) ?? null;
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
    const outName = it.built ? `${it.id}.svg` : `slot-${it.id}.svg`;
    writeFileSync(join(THUMBS_DIR, outName), renderThumbSvg(doc, it.built), 'utf8');
  }
  writeFileSync(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  console.log(`INDEX OK: ${index.counts.built} built, ${index.counts.open} open (${index.counts.total} street prop bays)`);
  return index;
}

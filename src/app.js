// Application controller for Open 3D Human Anatomy Atlas. Zero innerHTML usage.
import { createStreetViewer } from './viewer3d.js';
import { claimUrl, relativeTime, slotLabel, watchActivity } from './activity.js';
import { createPresenceController } from './presence.js';
import { makeReplay, replayFrame } from './replay.js';

const stageEl = document.getElementById('stage');
const plateLayer = document.getElementById('plate-layer');
const inspectorEl = document.getElementById('inspector');
const listEl = document.getElementById('prop-list');
const creditsEl = document.getElementById('credits-list');
const statsEl = document.getElementById('kit-stats');
const filterEl = document.getElementById('prop-filter');
const modeOrbitBtn = document.getElementById('mode-orbit');
const modeWalkBtn = document.getElementById('mode-walk');
const walkControlsEl = document.getElementById('walk-controls');
const liveToggle = document.getElementById('live-toggle');
const presenceToggle = document.getElementById('presence-toggle');
const liveStatusEl = document.getElementById('live-status');
const replayBarEl = document.getElementById('replay-bar');
const replayRangeEl = document.getElementById('replay-range');
const replayPlayBtn = document.getElementById('replay-play');
const replayCaptionEl = document.getElementById('replay-caption');

let indexData = null;
let liveMap = new Map();
let replayData = null;
let replayPlaying = false;
let replayTimer = null;

function contributorHref(handle) {
  const h = String(handle || '').trim();
  if (h.startsWith('@') && h.length > 1) return `https://github.com/${encodeURIComponent(h.slice(1))}`;
  if (h) return `https://loopfunder.com/help-build/human-anatomy-3d/by/${encodeURIComponent(h)}`;
  return 'https://loopfunder.com/help-build/human-anatomy-3d';
}

function makeLink(href, text, className = '', external = true) {
  const a = document.createElement('a');
  if (className) a.className = className;
  a.href = href;
  a.textContent = text;
  if (external) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const viewer = createStreetViewer({
  container: stageEl,
  plateLayer,
  onSelect: (id) => renderInspector(id),
});

function renderInspector(id) {
  if (!indexData) return;
  const item = indexData.items.find((it) => it.id === id);
  if (!item) return;
  inspectorEl.replaceChildren();

  const head = el('div', 'insp-head');
  head.append(el('span', 'insp-id', `${item.id.toUpperCase()} · ${item.category.toUpperCase()}`), el('span', `badge badge-${item.tier}`, item.tier));
  inspectorEl.appendChild(head);
  inspectorEl.appendChild(el('h3', 'insp-title', item.part?.title ?? item.title));

  if (item.part?.turntableUrl) {
    const vid = document.createElement('video');
    vid.className = 'insp-preview';
    vid.src = item.part.turntableUrl;
    vid.poster = item.preview;
    vid.controls = true;
    vid.loop = true;
    vid.muted = true;
    vid.playsInline = true;
    inspectorEl.appendChild(vid);
  } else if (item.preview) {
    const img = document.createElement('img');
    img.className = 'insp-preview';
    img.src = item.preview;
    img.alt = `${item.title} preview`;
    inspectorEl.appendChild(img);
  }

  inspectorEl.appendChild(el('p', 'insp-summary', item.part?.note ?? item.detail.summary));

  const meta = el('dl', 'insp-meta');
  const addRow = (k, v) => meta.append(el('dt', '', k), el('dd', '', v));
  addRow('Plinth footprint', `${item.footprint_m[0]} × ${item.footprint_m[1]} m (max H ${item.max_height_m} m)`);
  addRow('Effort', `${item.detail.effort.label} (~${item.detail.effort.minutes} min)`);
  if (item.built && item.geometry) {
    const maker = item.builder || '~human-anatomy-3d';
    const makerDd = el('dd', '');
    makerDd.appendChild(makeLink(contributorHref(maker), maker, 'credit-link'));
    meta.append(el('dt', '', 'Maker'), makerDd);
    addRow('Geometry', `${item.geometry.triangles.toLocaleString()} tris · ${item.geometry.materials} PBR mats`);
    addRow('Off-axis surface', `${(item.geometry.off_axis_area_share * 100).toFixed(1)}% · ${item.geometry.distinct_normals} normals`);
    addRow('Bundle', `${(item.part.total_bytes / 1024).toFixed(1)} KB (${item.part.licence})`);
  } else {
    const liveRow = liveMap.get(item.id);
    if (liveRow) addRow('Desk status', slotLabel(liveRow));
  }
  inspectorEl.appendChild(meta);

  const actions = el('div', 'insp-actions');
  const focusBtn = el('button', 'btn', 'Frame plinth');
  focusBtn.type = 'button';
  focusBtn.addEventListener('click', () => viewer.focusProp(item));
  actions.appendChild(focusBtn);
  if (!item.built) {
    const claim = document.createElement('a');
    claim.className = 'btn btn-primary';
    claim.href = claimUrl(item.id);
    claim.target = '_blank';
    claim.rel = 'noopener noreferrer';
    claim.textContent = 'Claim object ticket';
    actions.appendChild(claim);
  }
  inspectorEl.appendChild(actions);

  const ul = el('ul', 'insp-needs');
  for (const n of item.detail.needs) ul.appendChild(el('li', '', n));
  inspectorEl.append(el('h4', 'insp-sub', 'Ticket requirements'), ul);
}

function renderList() {
  if (!indexData) return;
  const f = filterEl.value;
  listEl.replaceChildren();
  for (const item of indexData.items) {
    if (f === 'built' && !item.built) continue;
    if (f === 'open' && item.built) continue;
    if (['starter', 'standard', 'showcase'].includes(f) && item.tier !== f) continue;
    const card = el('button', `plot-card ${item.built ? 'is-built' : 'is-open'}`);
    card.type = 'button';
    const top = el('div', 'card-top');
    top.append(el('span', 'card-id', `${item.id.toUpperCase()} · ${item.category}`), el('span', `badge badge-${item.tier}`, item.tier));
    card.append(top, el('div', 'card-title', item.part?.title ?? item.title));
    card.appendChild(el('div', 'card-sub', item.built
      ? `${item.builder} · ${item.geometry.triangles.toLocaleString()} tris`
      : `${item.detail.effort.label} · ${item.footprint_m[0]}×${item.footprint_m[1]}m`));
    card.addEventListener('click', () => {
      viewer.selectItem(item.id);
      viewer.focusProp(item);
      renderInspector(item.id);
    });
    listEl.appendChild(card);
  }
}

function renderCredits() {
  creditsEl.replaceChildren();
  for (const entry of indexData.credits ?? []) {
    const li = el('li', 'credit-row');
    const strong = el('strong', '');
    strong.appendChild(makeLink(contributorHref(entry.handle), entry.handle, 'credit-link'));
    li.append(strong, el('span', '', ' — '));
    (entry.props ?? []).forEach((p, idx) => {
      if (idx > 0) li.appendChild(el('span', '', ', '));
      const a = makeLink(`#${encodeURIComponent(p.id)}`, `${p.id.toUpperCase()} ${p.title}`, 'credit-piece-link', false);
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const found = indexData.items.find((it) => it.id === p.id);
        if (found) {
          viewer.selectItem(found.id);
          viewer.focusProp(found);
          renderInspector(found.id);
        }
      });
      li.appendChild(a);
    });
    creditsEl.appendChild(li);
  }
}

function applyReplayStep(step) {
  if (!replayData) return;
  const frame = replayFrame(replayData, step);
  viewer.setVisibleIds(frame.ids);
  replayCaptionEl.textContent = frame.event
    ? `${step} / ${replayData.events.length} · ${frame.event.id.toUpperCase()} ${frame.event.title}`
    : `0 / ${replayData.events.length} · Empty gallery plinth`;
}

function setupReplay() {
  replayData = makeReplay(indexData.items);
  if (!replayData.events.length) return;
  replayBarEl.hidden = false;
  replayRangeEl.max = String(replayData.events.length);
  replayRangeEl.value = String(replayData.events.length);
  applyReplayStep(replayData.events.length);
  replayRangeEl.addEventListener('input', () => {
    replayPlaying = false; clearInterval(replayTimer); replayPlayBtn.textContent = 'Play build';
    applyReplayStep(Number(replayRangeEl.value));
  });
  replayPlayBtn.addEventListener('click', () => {
    if (replayPlaying) { replayPlaying = false; clearInterval(replayTimer); replayPlayBtn.textContent = 'Play build'; return; }
    replayPlaying = true; replayPlayBtn.textContent = 'Pause';
    let cur = 0; replayRangeEl.value = '0'; applyReplayStep(0);
    replayTimer = setInterval(() => {
      cur += 1;
      if (cur > replayData.events.length) { replayPlaying = false; clearInterval(replayTimer); replayPlayBtn.textContent = 'Play build'; return; }
      replayRangeEl.value = String(cur); applyReplayStep(cur);
    }, 850);
  });
}

for (const btn of document.querySelectorAll('[data-preset]')) btn.addEventListener('click', () => viewer.focusPreset(btn.dataset.preset));
modeOrbitBtn.addEventListener('click', () => { viewer.setMode('orbit'); modeOrbitBtn.classList.add('is-active'); modeWalkBtn.classList.remove('is-active'); walkControlsEl.hidden = true; });
modeWalkBtn.addEventListener('click', () => { viewer.setMode('walk'); modeWalkBtn.classList.add('is-active'); modeOrbitBtn.classList.remove('is-active'); walkControlsEl.hidden = false; });
for (const btn of document.querySelectorAll('[data-step]')) btn.addEventListener('click', () => { const [f, s] = btn.dataset.step.split(',').map(Number); viewer.stepWalk(f, s); });
filterEl.addEventListener('change', renderList);

const activity = watchActivity({
  onUpdate(state) {
    liveMap = state.live;
    const latest = state.recent[0];
    liveStatusEl.textContent = latest ? `Live · ${latest.item_id.toUpperCase()} ${latest.kind} (${relativeTime(latest.at)})` : 'Live · connected to desk';
    renderList();
  },
  onOffline() { liveStatusEl.textContent = 'Live feed unavailable offline'; },
});
liveToggle.addEventListener('change', () => { activity.setLive(liveToggle.checked); if (!liveToggle.checked) liveStatusEl.textContent = 'Live activity off'; });

const presence = createPresenceController({ onChange(_peers, c) { liveStatusEl.textContent = c > 0 ? `${c} browsing now` : 'Presence active'; } });
presenceToggle.addEventListener('change', () => presence.enable(presenceToggle.checked));

async function init() {
  const res = await fetch('./parts/index.json');
  indexData = await res.json();
  statsEl.textContent = `${indexData.counts.built} sculpted objects · ${indexData.counts.open} open plinths · ${indexData.counts.total} total tickets`;
  renderList();
  renderCredits();
  setupReplay();
  await viewer.loadIndex(indexData);
  const firstBuilt = indexData.items.find((i) => i.built) ?? indexData.items[0];
  if (firstBuilt) { viewer.selectItem(firstBuilt.id); renderInspector(firstBuilt.id); }
}

init().catch((err) => { statsEl.textContent = `Could not load object index: ${err.message}`; });

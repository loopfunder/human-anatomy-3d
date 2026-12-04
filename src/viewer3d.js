// Interactive Three.js 3D viewer for Prop Kit in Blender (shared sunlit market street).
import * as THREE from '../vendor/three.mjs';
import { loadPartModel } from './gltf-loader.js';

const TIER_COLORS = {
  starter: 0x2c6e5a,
  standard: 0x9b5c22,
  showcase: 0x6f3255,
};

const PRESETS = {
  market: { pos: [-11.5, 4.2, 11.2], target: [0.2, 1.4, -0.3] },
  north: { pos: [-3.0, 2.4, 2.4], target: [-1.2, 1.5, -4.0] },
  south: { pos: [-2.5, 2.8, -3.5], target: [0.2, 1.8, 4.2] },
  overview: { pos: [0.0, 24.0, 28.0], target: [0.0, 0.5, 0.0] },
};

export function createStreetViewer({ container, plateLayer, onSelect }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xefe9de);
  scene.fog = new THREE.Fog(0xefe9de, 38, 120);

  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 400);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const hemi = new THREE.HemisphereLight(0xfaf5eb, 0x8e8679, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.3);
  sun.position.set(18, 28, 16);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -40;
  sun.shadow.camera.right = 40;
  sun.shadow.camera.top = 24;
  sun.shadow.camera.bottom = -24;
  sun.shadow.bias = -0.0004;
  scene.add(sun);

  // Sunlit museum gallery limestone floor spanning the 10x10 plinth grid
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xe6dfd0, roughness: 0.86 });
  const borderMat = new THREE.MeshStandardMaterial({ color: 0xc8bfac, roughness: 0.82 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(48, 0.3, 48), floorMat);
  floor.position.set(0, -0.18, 0);
  floor.receiveShadow = true;
  scene.add(floor);
  const border = new THREE.Mesh(new THREE.BoxGeometry(38, 0.04, 38), borderMat);
  border.position.set(0, -0.02, 0);
  border.receiveShadow = true;
  scene.add(border);

  let mode = 'orbit';
  let target = new THREE.Vector3(...PRESETS.market.target);
  let sphRadius = 16.5;
  let sphTheta = Math.atan2(PRESETS.market.pos[0] - target.x, PRESETS.market.pos[2] - target.z);
  let sphPhi = Math.acos(THREE.MathUtils.clamp((PRESETS.market.pos[1] - target.y) / sphRadius, -0.98, 0.98));

  const walkPos = new THREE.Vector3(-12.0, 1.65, 0.0);
  let walkYaw = Math.PI * 0.5;
  let walkPitch = 0.02;

  const builtGroups = new Map();
  const openWireframes = new Map();
  const plateEls = new Map();
  const pickTargets = [];
  const keys = new Set();

  function syncCamera() {
    if (mode === 'orbit') {
      const sinP = Math.sin(sphPhi);
      camera.position.set(
        target.x + sphRadius * sinP * Math.sin(sphTheta),
        Math.max(0.5, target.y + sphRadius * Math.cos(sphPhi)),
        target.z + sphRadius * sinP * Math.cos(sphTheta),
      );
      camera.lookAt(target);
    } else {
      camera.position.copy(walkPos);
      const look = new THREE.Vector3(
        walkPos.x + Math.sin(walkYaw) * Math.cos(walkPitch) * 10,
        walkPos.y + Math.sin(walkPitch) * 10,
        walkPos.z + Math.cos(walkYaw) * Math.cos(walkPitch) * 10,
      );
      camera.lookAt(look);
    }
  }

  function resize() {
    const w = Math.max(320, container.clientWidth);
    const h = Math.max(320, container.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  function makePlate(item) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'maker-plate';
    btn.dataset.id = item.id;
    const t = document.createElement('span');
    t.className = 'plate-title';
    t.textContent = `${item.id.toUpperCase()} · ${item.part?.title ?? item.title}`;
    const m = document.createElement('span');
    m.className = 'plate-maker';
    m.textContent = item.builder ? `by ${item.builder}` : 'Seed';
    btn.append(t, m);
    btn.addEventListener('click', () => {
      selectItem(item.id);
      onSelect?.(item.id);
    });
    plateLayer.appendChild(btn);
    return btn;
  }

  function selectItem(id) {
    for (const [k, el] of plateEls.entries()) el.classList.toggle('is-selected', k === id);
    for (const [k, wf] of openWireframes.entries()) wf.material.opacity = k === id ? 0.95 : 0.45;
  }

  async function loadIndex(index) {
    for (const item of index.items) {
      const [px, py, pz] = item.street_placement.position;
      const rotY = ((item.street_placement.rotation_y_deg ?? 0) * Math.PI) / 180;
      if (item.built && item.part?.gltfUrl) {
        try {
          const model = await loadPartModel(item.part.gltfUrl);
          model.position.set(px, py, pz);
          model.rotation.y = rotY;
          model.traverse((obj) => {
            if (obj.isMesh) {
              obj.userData = { id: item.id, kind: 'built' };
              pickTargets.push(obj);
            }
          });
          scene.add(model);
          builtGroups.set(item.id, { group: model, pos: [px, py, pz], height: item.geometry?.height_m ?? 2.2 });
          plateEls.set(item.id, makePlate(item));
        } catch (err) {
          console.error(`Failed loading ${item.id}:`, err);
        }
      } else {
        const [fw, fd] = item.footprint_m;
        const h = item.max_height_m;
        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(fw, h, fd));
        const mat = new THREE.LineBasicMaterial({
          color: TIER_COLORS[item.tier] ?? 0x2c6e5a,
          transparent: true,
          opacity: 0.45,
        });
        const line = new THREE.LineSegments(edges, mat);
        line.position.set(px, h * 0.5, pz);
        scene.add(line);
        openWireframes.set(item.id, line);

        const hit = new THREE.Mesh(new THREE.BoxGeometry(fw, h, fd), new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.set(px, h * 0.5, pz);
        hit.userData = { id: item.id, kind: 'open' };
        scene.add(hit);
        pickTargets.push(hit);
      }
    }
    focusPreset('market');
  }

  function focusPreset(name) {
    const p = PRESETS[name] ?? PRESETS.market;
    mode = 'orbit';
    target.set(...p.target);
    const off = new THREE.Vector3(...p.pos).sub(target);
    sphRadius = off.length();
    sphTheta = Math.atan2(off.x, off.z);
    sphPhi = Math.acos(THREE.MathUtils.clamp(off.y / sphRadius, -0.98, 0.98));
    syncCamera();
  }

  function focusProp(item) {
    const [px, , pz] = item.street_placement.position;
    const h = item.geometry?.height_m ?? item.max_height_m;
    mode = 'orbit';
    target.set(px, h * 0.48, pz);
    sphRadius = Math.max(4.5, h * 2.1);
    sphPhi = 1.18;
    syncCamera();
  }

  function setMode(nextMode) {
    mode = nextMode === 'walk' ? 'walk' : 'orbit';
    if (mode === 'walk') {
      walkPos.set(-10.0, 1.65, 0.0);
      walkYaw = Math.PI * 0.5;
      walkPitch = 0.02;
    }
    syncCamera();
  }

  function setVisibleIds(visibleSet) {
    for (const [id, entry] of builtGroups.entries()) {
      const show = !visibleSet || visibleSet.has(id);
      entry.group.visible = show;
      const plate = plateEls.get(id);
      if (plate) plate.style.display = show ? '' : 'none';
    }
  }

  function stepWalk(forward, strafe) {
    walkPos.x = THREE.MathUtils.clamp(walkPos.x + Math.sin(walkYaw) * forward + Math.cos(walkYaw) * strafe, -22, 22);
    walkPos.z = THREE.MathUtils.clamp(walkPos.z + Math.cos(walkYaw) * forward - Math.sin(walkYaw) * strafe, -22, 22);
    syncCamera();
  }

  let dragging = false, moved = false, lastX = 0, lastY = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  renderer.domElement.addEventListener('pointerdown', (e) => {
    dragging = true; moved = false; lastX = e.clientX; lastY = e.clientY;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    if (Math.hypot(dx, dy) > 3) moved = true;
    lastX = e.clientX; lastY = e.clientY;
    if (mode === 'orbit') {
      sphTheta -= dx * 0.006;
      sphPhi = THREE.MathUtils.clamp(sphPhi - dy * 0.005, 0.18, Math.PI * 0.48);
    } else {
      walkYaw -= dx * 0.005;
      walkPitch = THREE.MathUtils.clamp(walkPitch - dy * 0.004, -0.4, 0.65);
    }
    syncCamera();
  });
  renderer.domElement.addEventListener('pointerup', (e) => {
    dragging = false;
    if (!moved) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickTargets, false);
      if (hits.length > 0 && hits[0].object.userData?.id) {
        selectItem(hits[0].object.userData.id);
        onSelect?.(hits[0].object.userData.id);
      }
    }
  });
  renderer.domElement.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (mode === 'orbit') {
      sphRadius = THREE.MathUtils.clamp(sphRadius * (1 + e.deltaY * 0.0012), 2.5, 65);
      syncCamera();
    } else {
      stepWalk(-Math.sign(e.deltaY) * 1.2, 0);
    }
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('resize', resize);

  const proj = new THREE.Vector3();
  function updatePlates() {
    const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
    for (const [id, entry] of builtGroups.entries()) {
      const el = plateEls.get(id);
      if (!el || !entry.group.visible) continue;
      proj.set(entry.pos[0], entry.height + 0.45, entry.pos[2]).project(camera);
      if (proj.z > 1 || proj.z < -1) { el.style.opacity = '0'; continue; }
      const x = (proj.x * 0.5 + 0.5) * w, y = (-proj.y * 0.5 + 0.5) * h;
      el.style.opacity = '1';
      el.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  let raf = 0;
  function tick() {
    if (mode === 'walk') {
      if (keys.has('KeyW') || keys.has('ArrowUp')) stepWalk(0.22, 0);
      if (keys.has('KeyS') || keys.has('ArrowDown')) stepWalk(-0.22, 0);
      if (keys.has('KeyA') || keys.has('ArrowLeft')) stepWalk(0, -0.22);
      if (keys.has('KeyD') || keys.has('ArrowRight')) stepWalk(0, 0.22);
    }
    renderer.render(scene, camera);
    updatePlates();
    raf = requestAnimationFrame(tick);
  }

  resize();
  syncCamera();
  tick();

  return { loadIndex, focusPreset, focusProp, setMode, setVisibleIds, selectItem, stepWalk, dispose() { cancelAnimationFrame(raf); renderer.dispose(); } };
}

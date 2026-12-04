// Interactive Three.js 3D anatomical atlas viewer for a standing 1.75m human body.
import * as THREE from '../vendor/three.mjs';
import { loadPartModel } from './gltf-loader.js';
import { BODY_HEIGHT_M, SYSTEM_META, getPlacement } from './anatomy-map.js';

const PRESETS = {
  full: {
    pos: [0.32, 1.06, 2.48],
    target: [0.0, 0.90, 0.0],
  },
  head: {
    pos: [0.22, 1.63, 0.56],
    target: [0.0, 1.59, 0.01],
  },
  thorax: {
    pos: [0.24, 1.32, 0.66],
    target: [0.01, 1.26, 0.0],
  },
};

function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b121c);

  const addPanel = (color, intensity, w, h, pos, lookAt = [0, 0, 0]) => {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    panel.position.set(...pos);
    panel.lookAt(...lookAt);
    envScene.add(panel);
  };

  // Overhead warm surgical softbox
  addPanel(0xfff6eb, 2.8, 6.0, 4.0, [1.5, 5.5, 2.2]);
  // Cool clinical fill softbox (left)
  addPanel(0x88c9ff, 1.7, 5.0, 5.0, [-5.5, 2.2, 1.8]);
  // Crisp rim strip (rear-right)
  addPanel(0xd8f3ff, 2.4, 4.0, 6.0, [2.6, 2.8, -5.2]);
  // Subtle lower slate bounce
  addPanel(0x1f3044, 0.8, 10.0, 10.0, [0, -3.5, 0]);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt;
}

function createGhostFresnelMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRimColor: { value: new THREE.Color(0x5eead4) },
      uCoreColor: { value: new THREE.Color(0x1e3a5f) },
      uOpacity: { value: 0.34 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uRimColor;
      uniform vec3 uCoreColor;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float fresnel = pow(1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), 2.35);
        vec3 col = mix(uCoreColor, uRimColor, fresnel);
        float alpha = clamp(0.045 + fresnel * uOpacity, 0.0, 0.58);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

function buildGhostHuman() {
  const ghost = new THREE.Group();
  ghost.name = 'GhostHumanSilhouette';

  const fresnelMat = createGhostFresnelMaterial();
  const wireMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  });
  const contourMat = new THREE.LineBasicMaterial({
    color: 0x67e8f9,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });

  function addPart(mesh, withWire = false) {
    mesh.renderOrder = 2;
    ghost.add(mesh);
    if (withWire) {
      const wf = new THREE.LineSegments(new THREE.WireframeGeometry(mesh.geometry), wireMat);
      wf.position.copy(mesh.position);
      wf.rotation.copy(mesh.rotation);
      wf.scale.copy(mesh.scale);
      wf.renderOrder = 1;
      ghost.add(wf);
    }
  }

  // 1. Cranium & Head oval (y = 1.50m to 1.75m)
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 22), fresnelMat);
  head.scale.set(0.086, 0.122, 0.106);
  head.position.set(0, 1.628, 0.008);
  addPart(head, false);

  // Subtle jaw contour
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), fresnelMat);
  jaw.scale.set(0.064, 0.064, 0.072);
  jaw.position.set(0, 1.548, 0.032);
  addPart(jaw, false);

  // 2. Neck (y = 1.43m to 1.53m)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.064, 0.115, 22), fresnelMat);
  neck.position.set(0, 1.478, -0.005);
  addPart(neck, false);

  // 3. Sculpted Torso via LatheGeometry (y = 0.85m pelvis floor to 1.45m shoulder base)
  const torsoProfile = [
    new THREE.Vector2(0.04, 0.83),
    new THREE.Vector2(0.145, 0.87),
    new THREE.Vector2(0.168, 0.93), // greater trochanter / hip
    new THREE.Vector2(0.156, 1.00), // iliac crest
    new THREE.Vector2(0.136, 1.08), // waist
    new THREE.Vector2(0.156, 1.18), // lower ribcage
    new THREE.Vector2(0.184, 1.30), // mid chest
    new THREE.Vector2(0.205, 1.40), // upper chest / pectorals
    new THREE.Vector2(0.145, 1.445), // trapezius slope
    new THREE.Vector2(0.064, 1.46), // neck base
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 32);
  const torso = new THREE.Mesh(torsoGeo, fresnelMat);
  torso.scale.set(1.0, 1.0, 0.65);
  torso.position.set(0, 0, -0.006);
  addPart(torso, false);

  // 4. Bilateral Shoulder Caps, Upper Arms, Forearms, Hands
  for (const side of [-1, 1]) {
    const deltoid = new THREE.Mesh(new THREE.SphereGeometry(0.062, 18, 14), fresnelMat);
    deltoid.position.set(side * 0.212, 1.395, -0.008);
    deltoid.scale.set(1.05, 1.0, 0.92);
    addPart(deltoid);

    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.23, 8, 16), fresnelMat);
    upperArm.position.set(side * 0.242, 1.245, -0.008);
    upperArm.rotation.z = side * 0.13;
    addPart(upperArm);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.21, 8, 16), fresnelMat);
    forearm.position.set(side * 0.282, 0.995, 0.005);
    forearm.rotation.z = side * 0.09;
    forearm.rotation.x = -0.06;
    addPart(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), fresnelMat);
    hand.scale.set(0.026, 0.088, 0.044);
    hand.position.set(side * 0.304, 0.805, 0.022);
    addPart(hand);
  }

  // 5. Bilateral Thighs, Knees, Calves, Feet
  for (const side of [-1, 1]) {
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.076, 0.31, 10, 18), fresnelMat);
    thigh.position.set(side * 0.102, 0.685, 0.0);
    thigh.rotation.z = -side * 0.035;
    addPart(thigh);

    const knee = new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 12), fresnelMat);
    knee.position.set(side * 0.096, 0.485, 0.01);
    addPart(knee);

    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.053, 0.31, 10, 18), fresnelMat);
    calf.position.set(side * 0.095, 0.285, -0.01);
    addPart(calf);

    const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.135, 8, 14), fresnelMat);
    foot.rotation.x = Math.PI * 0.5;
    foot.position.set(side * 0.095, 0.042, 0.052);
    addPart(foot);
  }

  // 6. Subtle medical cross-section meridian rings on the ghost torso & head
  const ringSpecs = [
    { y: 1.628, rx: 0.092, rz: 0.112, z: 0.008 }, // cranial orbit line
    { y: 1.40, rx: 0.212, rz: 0.132, z: -0.006 }, // shoulder/clavicle
    { y: 1.265, rx: 0.184, rz: 0.120, z: -0.006 }, // mid-thorax
    { y: 1.08, rx: 0.142, rz: 0.094, z: -0.006 }, // waist
    { y: 0.91, rx: 0.168, rz: 0.112, z: -0.006 }, // pelvis
  ];
  for (const r of ringSpecs) {
    const pts = [];
    const segs = 48;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * r.rx, r.y, r.z + Math.sin(a) * r.rz));
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), contourMat);
    line.renderOrder = 2;
    ghost.add(line);
  }

  return ghost;
}

function buildMedicalPlatform() {
  const platform = new THREE.Group();
  platform.name = 'MedicalStudioPlatform';

  // Main circular dark-slate dais (flush at y = 0)
  const diskMat = new THREE.MeshStandardMaterial({
    color: 0x16202c,
    roughness: 0.62,
    metalness: 0.18,
  });
  const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.80, 0.048, 64), diskMat);
  disk.position.set(0, -0.024, 0);
  disk.receiveShadow = true;
  platform.add(disk);

  // Subtle recessed metallic bevel collar
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x2a3b4e,
    roughness: 0.35,
    metalness: 0.6,
  });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.007, 12, 72), rimMat);
  rim.rotation.x = Math.PI * 0.5;
  rim.position.y = -0.001;
  platform.add(rim);

  // Extended subtle studio floor plane for shadow continuity
  const studioFloor = new THREE.Mesh(
    new THREE.CircleGeometry(6.5, 64),
    new THREE.MeshStandardMaterial({ color: 0x0d1520, roughness: 0.92, metalness: 0.05 }),
  );
  studioFloor.rotation.x = -Math.PI * 0.5;
  studioFloor.position.y = -0.049;
  studioFloor.receiveShadow = true;
  platform.add(studioFloor);

  // Concentric radial measurement rings
  const ringRadii = [0.22, 0.42, 0.62, 0.72];
  for (let i = 0; i < ringRadii.length; i++) {
    const r = ringRadii[i];
    const mat = new THREE.MeshBasicMaterial({
      color: i === ringRadii.length - 1 ? 0x38bdf8 : 0x475569,
      transparent: true,
      opacity: i === ringRadii.length - 1 ? 0.35 : 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.0025, r + 0.0025, 72), mat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.y = 0.0015;
    platform.add(ring);
  }

  // Cardinal anatomical axis crosshairs on platform
  const axisMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.22,
  });
  const tickPts = [
    new THREE.Vector3(-0.72, 0.002, 0), new THREE.Vector3(-0.14, 0.002, 0),
    new THREE.Vector3(0.14, 0.002, 0), new THREE.Vector3(0.72, 0.002, 0),
    new THREE.Vector3(0, 0.002, -0.72), new THREE.Vector3(0, 0.002, -0.14),
    new THREE.Vector3(0, 0.002, 0.14), new THREE.Vector3(0, 0.002, 0.72),
  ];
  platform.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tickPts), axisMat));

  // Subtle anterior direction chevron at +Z edge
  const chevPts = [
    new THREE.Vector3(-0.045, 0.002, 0.64),
    new THREE.Vector3(0, 0.002, 0.70),
    new THREE.Vector3(0, 0.002, 0.70),
    new THREE.Vector3(0.045, 0.002, 0.64),
  ];
  platform.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(chevPts),
    new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.55 }),
  ));

  // Subtle vertical stature ruler rail (0.0m to 1.75m) at x = -0.58m, z = -0.18m
  const railX = -0.58;
  const railZ = -0.18;
  const railPts = [
    new THREE.Vector3(railX, 0.0, railZ),
    new THREE.Vector3(railX, BODY_HEIGHT_M, railZ),
  ];
  for (const h of [0.0, 0.5, 1.0, 1.5, BODY_HEIGHT_M]) {
    railPts.push(new THREE.Vector3(railX - 0.025, h, railZ));
    railPts.push(new THREE.Vector3(railX + 0.025, h, railZ));
  }
  platform.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(railPts),
    new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.34 }),
  ));

  return platform;
}

function makeLeaderLine(origin, colorHex) {
  const geo = new THREE.BufferGeometry().setFromPoints([
    origin.clone(),
    origin.clone(),
  ]);
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  const line = new THREE.Line(geo, mat);
  line.visible = false;
  return line;
}

export function createAnatomyViewer({ container, plateLayer, onSelect, onHover, onAutoOrbitChange }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1520);
  scene.fog = new THREE.Fog(0x0d1520, 5.2, 13.5);

  const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.04, 60);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const envRT = createStudioEnvironment(renderer);
  scene.environment = envRT.texture;

  // Three-point surgical/medical studio lighting
  const hemi = new THREE.HemisphereLight(0xd9ecff, 0x16202d, 0.72);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.35);
  keyLight.position.set(2.4, 3.6, 2.6);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 10.5;
  keyLight.shadow.camera.left = -1.3;
  keyLight.shadow.camera.right = 1.3;
  keyLight.shadow.camera.top = 2.1;
  keyLight.shadow.camera.bottom = -0.3;
  keyLight.shadow.bias = -0.0003;
  keyLight.shadow.normalBias = 0.015;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x8ec5ff, 0.95);
  fillLight.position.set(-2.6, 1.9, 1.5);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xbae6fd, 1.45);
  rimLight.position.set(0.25, 2.4, -2.6);
  scene.add(rimLight);

  const platform = buildMedicalPlatform();
  scene.add(platform);

  const ghostHuman = buildGhostHuman();
  scene.add(ghostHuman);

  // Camera state with smooth exponential damping
  const target = new THREE.Vector3(...PRESETS.full.target);
  const desiredTarget = target.clone();
  const initialOff = new THREE.Vector3(...PRESETS.full.pos).sub(target);
  let sphRadius = initialOff.length();
  let desiredRadius = sphRadius;
  let sphTheta = Math.atan2(initialOff.x, initialOff.z);
  let desiredTheta = sphTheta;
  let sphPhi = Math.acos(THREE.MathUtils.clamp(initialOff.y / sphRadius, -0.98, 0.98));
  let desiredPhi = sphPhi;

  let autoOrbit = false;
  let explodeAmount = 0;
  let desiredExplode = 0;
  let activeSystem = 'all';
  let isolateSelected = false;
  let selectedId = null;
  let hoveredId = null;
  let replayVisibleSet = null;

  const builtEntries = new Map();
  const markerEntries = new Map();
  const plateEls = new Map();
  const pickTargets = [];

  // Floating hover tooltip for unbuilt anatomical markers
  const hoverBadge = document.createElement('div');
  hoverBadge.className = 'marker-tooltip';
  hoverBadge.hidden = true;
  plateLayer.appendChild(hoverBadge);

  function applyCameraFromSpherical() {
    const sinP = Math.sin(sphPhi);
    camera.position.set(
      target.x + sphRadius * sinP * Math.sin(sphTheta),
      Math.max(0.08, target.y + sphRadius * Math.cos(sphPhi)),
      target.z + sphRadius * sinP * Math.cos(sphTheta),
    );
    camera.lookAt(target);
  }

  function resize() {
    const w = Math.max(320, container.clientWidth);
    const h = Math.max(320, container.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  function makePlate(item, placement) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `maker-plate sys-${placement.system}`;
    btn.dataset.id = item.id;
    const dot = document.createElement('span');
    dot.className = 'plate-dot';
    dot.style.background = SYSTEM_META[placement.system]?.colorHex ?? '#5eead4';
    const textWrap = document.createElement('span');
    textWrap.className = 'plate-text';
    const t = document.createElement('span');
    t.className = 'plate-title';
    t.textContent = item.part?.title ?? item.title;
    const m = document.createElement('span');
    m.className = 'plate-maker';
    m.textContent = `${item.id.toUpperCase()} · ${SYSTEM_META[placement.system]?.label ?? 'Anatomy'}`;
    textWrap.append(t, m);
    btn.append(dot, textWrap);
    btn.addEventListener('click', () => {
      selectItem(item.id);
      onSelect?.(item.id);
    });
    plateLayer.appendChild(btn);
    return btn;
  }

  function isEntryVisible(id, system, isBuilt) {
    if (isBuilt && replayVisibleSet && !replayVisibleSet.has(id)) return false;
    if (isolateSelected && selectedId) return id === selectedId;
    if (activeSystem !== 'all' && system !== activeSystem) return false;
    return true;
  }

  function refreshVisibility() {
    for (const [id, entry] of builtEntries.entries()) {
      const show = isEntryVisible(id, entry.system, true);
      entry.group.visible = show;
      entry.leader.visible = show && explodeAmount > 0.015;
      const plate = plateEls.get(id);
      if (plate) plate.style.display = show ? '' : 'none';
    }
    for (const [id, entry] of markerEntries.entries()) {
      const show = isEntryVisible(id, entry.system, false);
      entry.group.visible = show;
      entry.leader.visible = show && explodeAmount > 0.015;
    }
  }

  function updateExplodedPositions() {
    for (const entry of builtEntries.values()) {
      const cx = entry.basePos.x + entry.explodeVec.x * explodeAmount;
      const cy = entry.basePos.y + entry.explodeVec.y * explodeAmount;
      const cz = entry.basePos.z + entry.explodeVec.z * explodeAmount;
      entry.group.position.set(cx, cy, cz);
      entry.currentPos.set(cx, cy, cz);

      const posAttr = entry.leader.geometry.getAttribute('position');
      posAttr.setXYZ(1, cx, cy, cz);
      posAttr.needsUpdate = true;
      entry.leader.visible = entry.group.visible && explodeAmount > 0.015;
    }
    for (const entry of markerEntries.values()) {
      const cx = entry.basePos.x + entry.explodeVec.x * explodeAmount;
      const cy = entry.basePos.y + entry.explodeVec.y * explodeAmount;
      const cz = entry.basePos.z + entry.explodeVec.z * explodeAmount;
      entry.group.position.set(cx, cy, cz);
      entry.currentPos.set(cx, cy, cz);

      const posAttr = entry.leader.geometry.getAttribute('position');
      posAttr.setXYZ(1, cx, cy, cz);
      posAttr.needsUpdate = true;
      entry.leader.visible = entry.group.visible && explodeAmount > 0.015;
    }
  }

  function refreshHighlights() {
    for (const [id, el] of plateEls.entries()) {
      el.classList.toggle('is-selected', id === selectedId);
      el.classList.toggle('is-hovered', id === hoveredId);
    }
    for (const [id, entry] of markerEntries.entries()) {
      const isSel = id === selectedId;
      const isHov = id === hoveredId;
      const s = isSel ? 1.65 : isHov ? 1.4 : 1.0;
      entry.visual.scale.setScalar(s);
      entry.ringMat.opacity = isSel ? 0.96 : isHov ? 0.85 : 0.42;
      entry.coreMat.opacity = isSel ? 1.0 : isHov ? 0.92 : 0.62;
    }
  }

  function selectItem(id) {
    selectedId = id;
    refreshVisibility();
    refreshHighlights();
  }

  function setHovered(id) {
    if (hoveredId === id) return;
    hoveredId = id;
    renderer.domElement.style.cursor = id ? 'pointer' : (dragging ? 'grabbing' : 'grab');
    refreshHighlights();
    onHover?.(id);
  }

  function buildMarker(item, placement) {
    const sysColor = SYSTEM_META[placement.system]?.color ?? 0x5eead4;
    const basePos = new THREE.Vector3(...placement.pos);
    const explodeVec = new THREE.Vector3(...placement.explodeVec);

    const group = new THREE.Group();
    group.position.copy(basePos);

    const visual = new THREE.Group();
    const coreMat = new THREE.MeshBasicMaterial({
      color: sysColor,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.010, 14, 12), coreMat);
    visual.add(core);

    const ringMat = new THREE.MeshBasicMaterial({
      color: sysColor,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.015, 0.022, 24), ringMat);
    visual.add(ring);
    group.add(visual);

    // Invisible generous hit target for effortless clicking/hovering
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 10, 8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.userData = { id: item.id, kind: 'open' };
    group.add(hit);
    pickTargets.push(hit);

    scene.add(group);
    const leader = makeLeaderLine(basePos, sysColor);
    scene.add(leader);

    markerEntries.set(item.id, {
      id: item.id,
      title: item.title,
      system: placement.system,
      regionLabel: placement.regionLabel,
      group,
      visual,
      ring,
      coreMat,
      ringMat,
      leader,
      basePos,
      currentPos: basePos.clone(),
      explodeVec,
      targetSize: placement.targetSize,
    });
  }

  async function loadIndex(index) {
    const loadTasks = [];
    for (const item of index.items) {
      const placement = getPlacement(item.id);
      if (item.built && item.part?.gltfUrl) {
        loadTasks.push(
          loadPartModel(item.part.gltfUrl)
            .then((rawModel) => {
              rawModel.updateMatrixWorld(true);
              const box = new THREE.Box3().setFromObject(rawModel);
              const size = new THREE.Vector3();
              const center = new THREE.Vector3();
              box.getSize(size);
              box.getCenter(center);
              const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
              const scale = placement.targetSize / maxDim;

              rawModel.scale.setScalar(scale);
              rawModel.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

              const anchor = new THREE.Group();
              anchor.name = `Anatomy_${item.id}`;
              anchor.add(rawModel);

              const basePos = new THREE.Vector3(...placement.pos);
              const explodeVec = new THREE.Vector3(...placement.explodeVec);
              anchor.position.copy(basePos);

              anchor.traverse((obj) => {
                if (obj.isMesh) {
                  obj.castShadow = true;
                  obj.receiveShadow = true;
                  if (obj.material && obj.material.isMeshStandardMaterial) {
                    obj.material.envMapIntensity = 0.85;
                  }
                  obj.userData = { id: item.id, kind: 'built' };
                  pickTargets.push(obj);
                }
              });

              scene.add(anchor);
              const sysColor = SYSTEM_META[placement.system]?.color ?? 0x5eead4;
              const leader = makeLeaderLine(basePos, sysColor);
              scene.add(leader);

              builtEntries.set(item.id, {
                id: item.id,
                title: item.part?.title ?? item.title,
                system: placement.system,
                regionLabel: placement.regionLabel,
                group: anchor,
                leader,
                basePos,
                currentPos: basePos.clone(),
                explodeVec,
                worldSize: size.multiplyScalar(scale),
                targetSize: placement.targetSize,
              });
              plateEls.set(item.id, makePlate(item, placement));
            })
            .catch((err) => {
              console.error(`Failed loading ${item.id}:`, err);
            }),
        );
      } else {
        buildMarker(item, placement);
      }
    }

    await Promise.all(loadTasks);
    updateExplodedPositions();
    refreshVisibility();
    refreshHighlights();
    focusPreset('full', true);
  }

  function focusPreset(name, immediate = false) {
    if (name === 'isolate') {
      if (selectedId) {
        isolateSelected = !isolateSelected;
        refreshVisibility();
        focusById(selectedId, immediate);
      }
      return isolateSelected;
    }

    isolateSelected = false;
    refreshVisibility();
    const p = PRESETS[name] ?? PRESETS.full;
    desiredTarget.set(...p.target);
    const off = new THREE.Vector3(...p.pos).sub(desiredTarget);
    desiredRadius = off.length();
    desiredTheta = Math.atan2(off.x, off.z);
    desiredPhi = Math.acos(THREE.MathUtils.clamp(off.y / desiredRadius, -0.98, 0.98));

    if (immediate) {
      target.copy(desiredTarget);
      sphRadius = desiredRadius;
      sphTheta = desiredTheta;
      sphPhi = desiredPhi;
      applyCameraFromSpherical();
    }
    return false;
  }

  function focusById(id, immediate = false) {
    const entry = builtEntries.get(id) ?? markerEntries.get(id);
    const placement = getPlacement(id);
    const center = entry ? entry.currentPos : new THREE.Vector3(...placement.pos);
    desiredTarget.copy(center);
    desiredRadius = THREE.MathUtils.clamp(placement.targetSize * 2.45, 0.34, 1.35);
    desiredPhi = 1.42;
    desiredTheta = center.x >= 0 ? 0.34 : -0.34;
    if (immediate) {
      target.copy(desiredTarget);
      sphRadius = desiredRadius;
      sphTheta = desiredTheta;
      sphPhi = desiredPhi;
      applyCameraFromSpherical();
    }
  }

  function focusProp(item) {
    focusById(item.id, false);
  }

  function setExplode(amount) {
    desiredExplode = THREE.MathUtils.clamp(Number(amount) || 0, 0, 1);
  }

  function setSystemFilter(system) {
    activeSystem = system || 'all';
    if (activeSystem !== 'all') isolateSelected = false;
    refreshVisibility();
  }

  function setGhostVisible(visible) {
    ghostHuman.visible = Boolean(visible);
  }

  function setAutoOrbit(enabled) {
    autoOrbit = Boolean(enabled);
    onAutoOrbitChange?.(autoOrbit);
  }

  function setIsolateSelected(enabled) {
    isolateSelected = Boolean(enabled) && Boolean(selectedId);
    refreshVisibility();
    if (isolateSelected && selectedId) focusById(selectedId, false);
    return isolateSelected;
  }

  function setVisibleIds(visibleSet) {
    replayVisibleSet = visibleSet;
    refreshVisibility();
  }

  // Pointer orbit, vertical pan, wheel zoom, hover & click pick
  let dragging = false;
  let panning = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  function pickAtClient(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickTargets, false);
    for (const h of hits) {
      let cur = h.object;
      let vis = true;
      while (cur) {
        if (!cur.visible) { vis = false; break; }
        cur = cur.parent;
      }
      if (vis && h.object.userData?.id) return h.object.userData.id;
    }
    return null;
  }

  renderer.domElement.style.cursor = 'grab';
  renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

  renderer.domElement.addEventListener('pointerdown', (e) => {
    dragging = true;
    panning = e.button === 2 || e.shiftKey;
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
    if (autoOrbit) setAutoOrbit(false);
    renderer.domElement.style.cursor = 'grabbing';
    renderer.domElement.setPointerCapture(e.pointerId);
  });

  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!dragging) {
      setHovered(pickAtClient(e.clientX, e.clientY));
      return;
    }
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.hypot(dx, dy) > 3) moved = true;
    lastX = e.clientX;
    lastY = e.clientY;

    if (panning) {
      const panScale = desiredRadius * 0.0018;
      desiredTarget.y = THREE.MathUtils.clamp(desiredTarget.y + dy * panScale, 0.08, 1.72);
    } else {
      desiredTheta -= dx * 0.0075;
      desiredPhi = THREE.MathUtils.clamp(desiredPhi - dy * 0.006, 0.14, Math.PI * 0.62);
    }
  });

  renderer.domElement.addEventListener('pointerup', (e) => {
    dragging = false;
    panning = false;
    renderer.domElement.style.cursor = hoveredId ? 'pointer' : 'grab';
    if (!moved) {
      const hitId = pickAtClient(e.clientX, e.clientY);
      if (hitId) {
        selectItem(hitId);
        onSelect?.(hitId);
      }
    }
  });

  renderer.domElement.addEventListener('pointerleave', () => {
    if (!dragging) setHovered(null);
  });

  renderer.domElement.addEventListener('wheel', (e) => {
    e.preventDefault();
    desiredRadius = THREE.MathUtils.clamp(desiredRadius * (1 + e.deltaY * 0.0011), 0.24, 4.4);
  }, { passive: false });

  window.addEventListener('resize', resize);

  const proj = new THREE.Vector3();
  function updatePlates() {
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    for (const [id, entry] of builtEntries.entries()) {
      const el = plateEls.get(id);
      if (!el || !entry.group.visible) continue;
      proj.set(
        entry.currentPos.x,
        entry.currentPos.y + entry.worldSize.y * 0.56 + 0.03,
        entry.currentPos.z,
      ).project(camera);
      if (proj.z > 1 || proj.z < -1) {
        el.style.opacity = '0';
        continue;
      }
      const x = (proj.x * 0.5 + 0.5) * w;
      const y = (-proj.y * 0.5 + 0.5) * h;
      el.style.opacity = '1';
      el.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }

    // Hover tooltip for unbuilt anatomical markers
    const activeMarkerId = hoveredId && markerEntries.has(hoveredId) ? hoveredId : null;
    if (activeMarkerId) {
      const m = markerEntries.get(activeMarkerId);
      if (m && m.group.visible) {
        proj.set(m.currentPos.x, m.currentPos.y + 0.045, m.currentPos.z).project(camera);
        if (proj.z <= 1 && proj.z >= -1) {
          const x = (proj.x * 0.5 + 0.5) * w;
          const y = (-proj.y * 0.5 + 0.5) * h;
          hoverBadge.hidden = false;
          hoverBadge.textContent = `${m.id.toUpperCase()} · ${m.title} (${m.regionLabel})`;
          hoverBadge.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
          return;
        }
      }
    }
    hoverBadge.hidden = true;
  }

  let raf = 0;
  let lastTime = performance.now();
  function tick(now = performance.now()) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (autoOrbit && !dragging) {
      desiredTheta += dt * 0.36;
    }

    const damp = 1 - Math.exp(-dt * 9.5);
    target.lerp(desiredTarget, damp);
    sphRadius += (desiredRadius - sphRadius) * damp;
    sphTheta += (desiredTheta - sphTheta) * damp;
    sphPhi += (desiredPhi - sphPhi) * damp;

    if (Math.abs(desiredExplode - explodeAmount) > 0.0005) {
      explodeAmount += (desiredExplode - explodeAmount) * (1 - Math.exp(-dt * 11));
      updateExplodedPositions();
    } else if (explodeAmount !== desiredExplode) {
      explodeAmount = desiredExplode;
      updateExplodedPositions();
    }

    applyCameraFromSpherical();

    // Billboard marker halo rings toward camera
    for (const entry of markerEntries.values()) {
      if (entry.group.visible) {
        entry.ring.quaternion.copy(camera.quaternion);
      }
    }

    renderer.render(scene, camera);
    updatePlates();
    raf = requestAnimationFrame(tick);
  }

  resize();
  applyCameraFromSpherical();
  tick();

  return {
    loadIndex,
    focusPreset,
    focusProp,
    setExplode,
    setSystemFilter,
    setGhostVisible,
    setAutoOrbit,
    setIsolateSelected,
    setVisibleIds,
    selectItem,
    getPlacement,
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      envRT.dispose();
      renderer.dispose();
    },
  };
}

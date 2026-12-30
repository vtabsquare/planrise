// Builds the 3D home and handles walking, the bird's-eye view, tours and exports.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { bigEnough, edgeOf, HEIGHTS as HT, CELL, USUAL_FLOORS } from './model.js';
import { createWalker, isVoid, raised, SLAB, stairRails, railings, underSky } from './building.js';
import { SIDES } from './furnish.js';
import { makeFurniture } from './furniture3d.js';
import { dark, onTheme } from './tone.js';

const EYE = 1.58;

export const worthSeeing = (r) => bigEnough(r) && r.type !== 'storage';
const SKYLINE = 0xdcecf7, sheet = () => (dark() ? ['#0e121b', '#2a3245'] : ['#e9ebf5', '#c3c7db']); // paper and dots
export const DAY = 75; // the daylight setting everything else is tuned for
export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.45;
  const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 300); camera.rotation.order = 'YXZ';
  const orbit = new OrbitControls(camera, canvas); orbit.maxPolarAngle = 1.45; orbit.enableDamping = true;
  const sky = new THREE.HemisphereLight(0xffffff, 0xcbb89c, 1.1), sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  // From above the home stands on a dotted sheet of paper; when walking there is grass and sky.
  const painted = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const skyMap = painted(4, 512, (x) => { const g = x.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, '#4f93d6'); g.addColorStop(0.5, '#dcecf7'); g.addColorStop(1, '#dcecf7'); x.fillStyle = g; x.fillRect(0, 0, 4, 512); });
  skyMap.mapping = THREE.EquirectangularReflectionMapping;
  const dots = (x) => { const [paper, dot] = sheet(); x.fillStyle = paper; x.fillRect(0, 0, 500, 500); x.fillStyle = dot; for (let i = 25; i < 500; i += 50) for (let j = 25; j < 500; j += 50) { x.beginPath(); x.arc(i, j, 2.4, 0, 7); x.fill(); } }, gridMap = painted(500, 500, dots); onTheme(() => { dots(gridMap.image.getContext('2d')); gridMap.needsUpdate = true; applyLight(); });
  gridMap.wrapS = gridMap.wrapT = THREE.RepeatWrapping; gridMap.repeat.set(56, 56);
  const board = new THREE.MeshBasicMaterial({ map: gridMap, toneMapped: false }), grass = new THREE.MeshStandardMaterial({ color: 0x86a568, roughness: 1 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(280, 280), board);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.06; ground.receiveShadow = true;
  const shade = new THREE.Mesh(ground.geometry, new THREE.ShadowMaterial({ opacity: 0.3 })); shade.rotation.x = -Math.PI / 2; shade.position.y = -0.055; shade.receiveShadow = true; // the paper itself takes no shadow
  scene.add(sky, sun, sun.target, ground, shade);

  const target = new THREE.Mesh(new THREE.RingGeometry(0.13, 0.2, 32), new THREE.MeshBasicMaterial({ color: 0x5a4de6, transparent: true, opacity: 0.85, depthTest: false })); target.rotation.x = -Math.PI / 2; target.visible = false; target.renderOrder = 6; scene.add(target);

  // levels: the floors, lowest first. Each has its own group, placed at its height and offset.
  let home = null, levels = [], items = [], groups = [], walker = null, box3 = null, mode = 'orbit', tour = null, start, viewed = null, withRoof = false, mark = null;
  const pos = new THREE.Vector3(), eye = new THREE.Vector3(), keys = new Set(); let yaw = 0, pitch = 0, showFurniture = true, showLabels = true, rising = 1, idle = 0, pace = 1;
  const look = { floor: 'oak', all: false, wall: '#f1ece2', light: DAY };

  const mat = {
    wall: new THREE.MeshStandardMaterial({ color: 0xf1ece2, roughness: 0.95 }),
    cap: new THREE.MeshStandardMaterial({ color: 0x3a4152, roughness: 0.9 }), // dark wall tops make the plan easy to read from above
    trim: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }),
    door: new THREE.MeshStandardMaterial({ color: 0x9c6b41, roughness: 0.55 }),
    panel: new THREE.MeshStandardMaterial({ color: 0xe9e2d5, roughness: 0.6 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x8d9599, roughness: 0.3, metalness: 0.8 }),
    stone: new THREE.MeshStandardMaterial({ color: 0xb9b5ab, roughness: 0.95 }), asphalt: new THREE.MeshStandardMaterial({ color: 0x696c71, roughness: 1 }), roof: new THREE.MeshStandardMaterial({ color: 0x5b5f6b, roughness: 0.9, side: THREE.DoubleSide }),
    water: new THREE.MeshStandardMaterial({ color: 0x4fa9c9, roughness: 0.08, metalness: 0.1 }), grass,
    glass: new THREE.MeshStandardMaterial({ color: 0xbfe0ea, roughness: 0.05, transparent: true, opacity: 0.22 }),
  };
  const capped = [mat.wall, mat.wall, mat.cap, mat.wall, mat.wall, mat.wall];
  const box = (parent, w, h, d, x, y, z, m, cast = true) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y + h / 2, z);
    b.castShadow = cast; b.receiveShadow = true; parent.add(b); return b;
  };

  function build(floors, pieces) {
    if (home) { scene.remove(home); home.traverse((o) => { o.geometry?.dispose(); if (o.userData.own) { o.material.map?.dispose(); o.material.dispose(); } }); }
    tour = null; rising = 1; mark = null; target.visible = false; levels = floors; items = pieces; home = new THREE.Group(); walker = createWalker(levels, items); walker.setFurniture(showFurniture);
    if (viewed !== null && viewed >= levels.length) viewed = null;
    groups = levels.map((L, f) => {
      const g = new THREE.Group(), part = (name, ...list) => { const q = new THREE.Group(); q.name = name; if (list.length) q.add(...list); g.add(q); g.userData[name] = q; return q; };
      g.name = `floor ${f + 1}`; g.position.set(L.off.x, L.y, L.off.z);
      L.geo.walls.forEach((w) => g.add(makeWall(L, w)));
      L.runs.forEach((run) => g.add(makeStairs(L, run))); L.geo.areas.forEach((a) => { if (!isVoid(a)) g.add(makeOutdoors(L, a)); }); if (L.voids.length) g.add(makeVoids(L));
      if (!f) { L.geo.outside.forEach((q) => g.add(makeSteps(L, q))); if (levels.plinth > 0.1) g.add(makeBase(L)); } else for (const run of levels[f - 1].runs) if (run.climbs) g.add(makeWell(L, levels[f - 1], run));
      part('floor', makeFloor(L)); part('ceiling', makeCeiling(L, levels[f + 1])); part('roof'); part('labels');
      const furniture = part('furniture'); furniture.visible = showFurniture;
      for (const it of items[f]) {
        const q = makeFurniture(it, box), [ix, iz] = SIDES[it.side], c = L.grid.cells[cellAt(L, it.x, it.z)] ?? 0;
        q.position.set(it.x, f || c ? 0.005 : walker.outdoors(it.x + (ix * it.d) / 2, it.z + (iz * it.d) / 2) + 0.03, it.z); q.rotation.y = Math.atan2(ix, iz); q.name = it.kind; q.userData.item = it.id ?? null; furniture.add(q);
      }
      for (const q of furniture.children) merge(q); merge(g, g.userData);
      home.add(g); return g;
    });
    roofs(); scene.add(home);

    const B = { x1: Infinity, x2: -Infinity, z1: Infinity, z2: -Infinity }, grow = (q, o) => { B.x1 = Math.min(B.x1, q.x1 + o.x); B.x2 = Math.max(B.x2, q.x2 + o.x); B.z1 = Math.min(B.z1, q.z1 + o.z); B.z2 = Math.max(B.z2, q.z2 + o.z); };
    for (const L of levels) { grow({ x1: 1, z1: 1, x2: L.geo.width - 1, z2: L.geo.depth - 1 }, L.off); for (const q of [...L.geo.areas, ...L.geo.outside]) grow(q, L.off); }
    box3 = { ...B, x: (B.x1 + B.x2) / 2, z: (B.z1 + B.z2) / 2, w: B.x2 - B.x1 + 2, d: B.z2 - B.z1 + 2, h: levels.at(-1).y + levels.at(-1).height };
    const { x: cx, z: cz } = box3, R = Math.hypot(box3.w, box3.d) / 2 + 2 + box3.h * 0.6;
    sun.position.set(cx - R * 0.55, R * 1.1, cz + R * 0.8); sun.target.position.set(cx, 0, cz);
    Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 0.5, far: R * 4 }); sun.shadow.camera.updateProjectionMatrix();
    ground.position.set(cx, -levels.plinth, cz); shade.position.set(cx, -levels.plinth + 0.005, cz);
    start = entrance();
    for (const far of [1, 0.8, 0.6]) { const x = start.x - Math.sin(start.yaw) * far, z = start.z - Math.cos(start.yaw) * far, s = walker.stand(x, z, 0); if (s && walker.straight(start, { x, z, y: s.y })) { Object.assign(start, { x, z, y: s.y }); break; } } // past the open front door
    // Face forward, unless a wall or an open door is right in front: then face the longest view.
    home.updateMatrixWorld(true); const eyes = new THREE.Vector3(start.x, start.y + EYE, start.z), sight = (yaw) => { ray.set(eyes, new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))); return ray.intersectObject(groups[0], true).find((h) => h.object.type === 'Mesh')?.distance ?? 0; };
    if (sight(start.yaw) < 2.6) start.yaw = Array.from({ length: 16 }, (_, i) => (i / 8) * Math.PI).sort((p, q) => sight(q) - sight(p))[0];
    showFloors();
  }
  // From above, a floor hides what is over it; walking shows everything.
  function showFloors() {
    const top = mode === 'walk' || viewed === null ? levels.length - 1 : viewed;
    groups.forEach((g, f) => { const u = g.userData; g.visible = f <= top; u.ceiling.visible = mode === 'walk' || f < top || (withRoof && viewed === null); u.roof.visible = mode === 'walk' || viewed === null; u.labels.visible = showLabels && mode === 'orbit' && f === top && rising >= 1 && !(withRoof && viewed === null); });
  }
  function roofs() { groups.forEach((g, f) => { const r = g.userData.roof; for (const q of [...r.children]) { q.geometry.dispose(); r.remove(q); } if (withRoof) { const q = makeRoof(levels[f], levels[f + 1]); if (q) r.add(q); } }); }

  // Joins all fixed pieces that share a material, so the graphics card draws a floor in a few steps instead of thousands.
  function merge(root, keep = {}) {
    const lots = new Map(), old = [], skip = new Set(Object.values(keep)); root.updateMatrix(); root.updateMatrixWorld(true); const back = root.matrixWorld.clone().invert();
    const visit = (o) => {
      if (skip.has(o)) return; for (const c of o.children) visit(c);
      if (!o.isMesh || o.userData.own || o.name === 'floor') return; old.push(o);
      const { position: p, normal: n, uv } = o.geometry.attributes, index = o.geometry.index, count = index ? index.count : p.count, mats = Array.isArray(o.material) ? o.material : null, m4 = back.clone().multiply(o.matrixWorld), m3 = new THREE.Matrix3().getNormalMatrix(m4), v = new THREE.Vector3();
      for (const part of mats ? o.geometry.groups : [{ start: 0, count, materialIndex: 0 }]) {
        const m = mats ? mats[part.materialIndex] : o.material, key = `${m.uuid} ${o.castShadow} ${o.receiveShadow}`; if (!lots.has(key)) lots.set(key, { m, o, p: [], n: [], uv: [] }); const lot = lots.get(key);
        for (let i = part.start; i < Math.min(count, part.start + part.count); i++) { const k = index ? index.getX(i) : i; v.fromBufferAttribute(p, k).applyMatrix4(m4); lot.p.push(v.x, v.y, v.z); v.fromBufferAttribute(n, k).applyMatrix3(m3).normalize(); lot.n.push(v.x, v.y, v.z); lot.uv.push(uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0); }
      }
    };
    visit(root); if (old.length < 2) return; for (const o of old) { o.removeFromParent(); o.geometry.dispose(); }
    for (const l of lots.values()) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(l.p, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(l.n, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(l.uv, 2)); const q = new THREE.Mesh(geo, l.m); q.castShadow = l.o.castShadow; q.receiveShadow = l.o.receiveShadow; q.name = 'joined'; root.add(q); }
  }

  const RAIL = 1.05; // height of a balcony railing
  const paints = new Map(), paint = (c) => { if (!paints.has(c)) paints.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 })); return paints.get(c); };
  function makeWall(L, w) {
    const g = new THREE.Group(), t = w.t, H = L.height, ux = (w.x2 - w.x1) / w.len, uz = (w.z2 - w.z1) / w.len; g.position.set(w.x1, 0, w.z1); g.rotation.y = -Math.atan2(w.z2 - w.z1, w.x2 - w.x1); g.name = 'wall';
    // The colour of the room on one side of the wall, if it has its own.
    const own = (along, s) => { const d = t / 2 + CELL * 1.5, a = Math.max(0, Math.min(w.len, along)); return L.rooms[L.grid.cells[cellAt(L, w.x1 + ux * a - uz * d * s, w.z1 + uz * a + ux * d * s)] - 1]?.wall ?? null; }, tinted = L.rooms.some((r) => r.wall);
    const slab = (a, b, y1, y2, front, back) => box(g, b - a, y2 - y1, t, (a + b) / 2, y1, 0, front || back ? [mat.wall, mat.wall, y2 === H ? mat.cap : mat.wall, mat.wall, front ? paint(front) : mat.wall, back ? paint(back) : mat.wall] : y2 === H ? capped : mat.wall);
    const low = railings(L, w), lowAt = (l) => low.some(([a, b]) => l >= a && l <= b), ends = low.map(([a, b]) => [a < 0.01 ? -t / 2 : a, b > w.len - 0.01 ? w.len + t / 2 : b]);
    const piece = (a, b, y1, y2) => {
      const e = y1 === 0 && ends.find(([p, q]) => q > a + 0.005 && p < b - 0.005); if (e) { const p = Math.max(a, e[0]), q = Math.min(b, e[1]); piece(a, p, y1, y2); rail(g, Math.max(0, p), 0, Math.min(w.len, q), 0, 0, mat.trim, RAIL); return piece(q, b, y1, y2); } // the railing of a balcony
      if (b - a <= 0.005 || y2 <= y1) return; if (!tinted) return void slab(a, b, y1, y2);
      for (let p = a; p < b - 0.005;) { const c = [own(p + 0.04, 1), own(p + 0.04, -1)]; let q = p + 0.08; while (q < b && own(q + 0.04, 1) === c[0] && own(q + 0.04, -1) === c[1]) q += 0.08; if (b - q < 0.05) q = b; slab(p, Math.min(q, b), y1, y2, ...c); p = q; }
    };
    if (L.index) box(g, w.len + t, SLAB, t, w.len / 2, -SLAB, 0, mat.wall); // closes the gap between two floors
    let at = -t / 2;
    for (const o of w.openings) {
      const a = Math.max(at, o.a), b = o.b; if (b <= a) continue; if (lowAt((a + b) / 2)) { if (o.type !== 'window') { piece(at, a, 0, H); at = b; } continue; }
      piece(at, a, 0, H); at = b;
      const c = (a + b) / 2, W = b - a, f = 0.05, D = t + 0.03;
      if (o.type === 'window') {
        piece(a, b, 0, HT.sill); piece(a, b, HT.windowTop, H);
        const h = HT.windowTop - HT.sill;
        box(g, W, h, 0.02, c, HT.sill, 0, mat.glass, false);
        box(g, W, f, D + 0.06, c, HT.sill, 0, mat.trim); box(g, W, f, D, c, HT.windowTop - f, 0, mat.trim);
        const bars = Math.max(1, Math.round(W / 0.9));
        for (let i = 0; i <= bars; i++) box(g, f, h, i % bars ? 0.05 : D, Math.min(b - f / 2, Math.max(a + f / 2, a + (W * i) / bars)), HT.sill, 0, mat.trim);
      } else {
        piece(a, b, HT.doorTop, H);
        box(g, f, HT.doorTop, D, a + f / 2, 0, 0, mat.trim); box(g, f, HT.doorTop, D, b - f / 2, 0, 0, mat.trim); box(g, W, f, D, c, HT.doorTop - f, 0, mat.trim);
        if (o.type === 'garage') { // rolled up under the ceiling
          box(g, W - 2 * f, 0.34, 0.12, c, HT.doorTop - 0.34, 0, mat.panel); for (const y of [0.22, 0.1]) box(g, W - 2 * f, 0.015, 0.13, c, HT.doorTop - 0.34 + y, 0, mat.metal);
        } else if (o.type === 'sliding') { // two panels, one slid open behind the other
          const half = W / 2; for (const z of [-0.025, 0.025]) box(g, half, HT.doorTop - f - 0.01, 0.03, a + f + half / 2 + (z > 0 ? 0.05 : 0), 0.01, z, mat.panel);
        } else if (o.type === 'door') { // left open so visitors can walk through
          const inside = W - 2 * f, leaves = W > 1.25 ? 2 : 1, wide = inside / leaves, side = o.side ?? roomierSide(L, w, c);
          for (let i = 0; i < leaves; i++) {
            const right = leaves === 2 ? i === 1 : o.hinge === 1, leaf = new THREE.Group();
            leaf.position.set(right ? b - f : a + f, 0, side * t / 2); leaf.rotation.y = right ? Math.PI + side * 1.48 : -side * 1.48;
            box(leaf, wide, HT.doorTop - f - 0.01, 0.04, wide / 2, 0.01, 0, mat.door); box(leaf, 0.12, 0.02, 0.12, wide - 0.1, 1, 0, mat.metal);
            g.add(leaf);
          }
        }
      }
    }
    piece(at, w.len + t / 2, 0, H);
    return g;
  }

  // Steps built up solid from the floor, with wooden treads and a rail on every open side. Stairs marked as going down show as a well that gets darker.
  function makeStairs(L, run) {
    const g = new THREE.Group(), n = run.treads.length; g.name = 'stairs';
    run.treads.forEach((t, i) => {
      const w = t.x2 - t.x1, d = t.z2 - t.z1, x = (t.x1 + t.x2) / 2, z = (t.z1 + t.z2) / 2;
      if (run.down) { const c = Math.round(150 - (110 * (i + 1)) / n), e = 0.012; box(g, t.along ? w : w - e, 0.012, t.along ? d - e : d, x, 0, z, paint(`rgb(${c},${Math.round(c * 0.86)},${Math.round(c * 0.7)})`), false); return; }
      const h = t.y, nose = t.landing ? 0 : 0.025, back = t.up > 0 ? -1 : 1;
      box(g, w, h - 0.035, d, x, t.y - h, z, mat.wall); box(g, w + (t.along ? 0 : nose), 0.035, d + (t.along ? nose : 0), x + (t.along ? 0 : (back * nose) / 2), t.y - 0.035, z + (t.along ? (back * nose) / 2 : 0), mat.door);
    });
    for (const q of stairRails(run, L.grid)) {
      if (run.down) { rail(g, q.x1, q.z1, q.x2, q.z2, 0, mat.trim); continue; }
      const len = Math.hypot(q.x2 - q.x1, q.z2 - q.z1), ix = -q.ox * 0.04, iz = -q.oz * 0.04; if (len < 0.12) continue;
      if (!q.slope || q.n < 2) { rail(g, q.x1 + ix, q.z1 + iz, q.x2 + ix, q.z2 + iz, q.low, mat.door, 0.9); continue; }
      // One straight handrail over the whole flight, with a baluster on each step.
      const r = new THREE.Group(), climb = q.high - q.low, tilt = Math.atan2(climb, len * (1 - 1 / q.n)), one = len / q.n; r.position.set(q.x1 + ix, 0, q.z1 + iz); r.rotation.y = -Math.atan2(q.z2 - q.z1, q.x2 - q.x1);
      for (let i = 0; i < q.n; i++) { const at = one * (i + 0.5), y = q.slope > 0 ? q.low + (climb * i) / (q.n - 1) : q.high - (climb * i) / (q.n - 1), post = i === 0 || i === q.n - 1; box(r, post ? 0.055 : 0.02, 0.88, post ? 0.055 : 0.02, at, y, 0, post ? mat.door : mat.trim); }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(len - one, climb) + 0.08, 0.05, 0.06), mat.door); bar.position.set(len / 2, (q.low + q.high) / 2 + 0.9, 0); bar.rotation.z = q.slope > 0 ? tilt : -tilt; bar.castShadow = true; r.add(bar); g.add(r);
    }
    return g;
  }
  // Places with no floor, so that the room below can be seen: a neat edge, and a rail wherever someone could walk up to it.
  function makeVoids(L) {
    const g = new THREE.Group(), { cols, rows, cells } = L.grid, hole = holeIn(L, L.voids), deep = L.index ? SLAB : 0.05; g.name = 'open to below';
    const side = (x1, z1, x2, z2, walk) => { box(g, x2 - x1 || 0.03, deep, z2 - z1 || 0.03, (x1 + x2) / 2, -deep, (z1 + z2) / 2, mat.trim, false); if (walk) rail(g, x1, z1, x2, z2, 0, mat.door); };
    const scan = (n, m, at, put) => { for (let j = 1; j < n; j++) { let from = 0, was = 0; for (let i = 0; i <= m; i++) { const a = i < m ? at(i, j - 1) : -1, b = i < m ? at(i, j) : -1, now = i < m && hole[a] !== hole[b] ? (cells[hole[a] ? b : a] > 0 ? 2 : 1) : 0; if (now !== was) { if (was) put(from, i, j, was === 2); from = i; was = now; } } } };
    scan(rows, cols, (i, j) => j * cols + i, (a, b, j, walk) => side(a * CELL, j * CELL, b * CELL, j * CELL, walk));
    scan(cols, rows, (i, j) => i * cols + j, (a, b, j, walk) => side(j * CELL, a * CELL, j * CELL, b * CELL, walk));
    if (!L.index) for (const a of L.voids) box(g, a.x2 - a.x1, 0.01, a.z2 - a.z1, (a.x1 + a.x2) / 2, -0.05, (a.z1 + a.z2) / 2, paint('#3a4152'), false); // nothing is drawn below
    return g;
  }
  function makeSteps(L, s) { // from a porch or door down to the ground
    const g = new THREE.Group(), P = levels.plinth; g.name = 'outside steps';
    for (let i = 0; i < s.steps; i++) {
      const a = s.up > 0 ? i / s.steps : 1 - (i + 1) / s.steps, y = (P * (i + 1)) / (s.steps + 1), X = s.x2 - s.x1, Z = s.z2 - s.z1;
      if (s.along) box(g, X, y, Z / s.steps, (s.x1 + s.x2) / 2, -P, s.z1 + Z * (a + 0.5 / s.steps), mat.stone); else box(g, X / s.steps, y, Z, s.x1 + X * (a + 0.5 / s.steps), -P, (s.z1 + s.z2) / 2, mat.stone);
    }
    return g;
  }
  function makeBase(L) { // the house stands a few steps above the ground
    const g = new THREE.Group(); g.name = 'base';
    for (const w of L.geo.walls) { const q = box(g, w.len + w.t + 0.04, levels.plinth, w.t + 0.04, (w.x1 + w.x2) / 2, -levels.plinth - 0.002, (w.z1 + w.z2) / 2, mat.stone); q.rotation.y = -Math.atan2(w.z2 - w.z1, w.x2 - w.x1); }
    return g;
  }
  function rail(g, x1, z1, x2, z2, y = 0, m = mat.trim, h = 0.95) {
    const len = Math.hypot(x2 - x1, z2 - z1), q = new THREE.Group(); if (len < 0.15) return; q.position.set(x1, y, z1); q.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
    box(q, len, 0.05, 0.05, len / 2, h - 0.05, 0, m); box(q, len, 0.03, 0.03, len / 2, 0.12, 0, m); const n = Math.max(1, Math.round(len / 0.16)); for (let i = 0; i <= n; i++) box(q, i % 6 && i !== n ? 0.018 : 0.05, h - 0.04, i % 6 && i !== n ? 0.018 : 0.05, (len * i) / n, 0, 0, m); g.add(q);
  }
  // The hole in an upper floor above the stairs: neat edges, and a rail wherever there is no wall or way out.
  function makeWell(L, low, run) {
    const g = new THREE.Group(), dx = low.off.x - L.off.x, dz = low.off.z - L.off.z, T = run.treads, f = run.last; g.name = 'stairwell';
    const x1 = Math.min(...T.map((t) => t.x1)) + dx, x2 = Math.max(...T.map((t) => t.x2)) + dx, z1 = Math.min(...T.map((t) => t.z1)) + dz, z2 = Math.max(...T.map((t) => t.z2)) + dz;
    for (const [a, b, c, d, side, up] of [[x1, z1, x2, z1, 1, -1], [x1, z2, x2, z2, 1, 1], [x1, z1, x1, z2, 0, -1], [x2, z1, x2, z2, 0, 1]]) {
      box(g, side ? c - a : 0.03, SLAB, side ? 0.03 : d - b, (a + c) / 2, -SLAB, (b + d) / 2, mat.trim, false);
      const out = [side ? 0 : up * 0.2, side ? up * 0.2 : 0], n = Math.max(1, Math.round(Math.max(c - a, d - b) / 0.1)); let from = null;
      for (let i = 0; i <= n; i++) {
        const x = a + ((c - a) * (i + 0.5)) / n, z = b + ((d - b) * (i + 0.5)) / n, exit = f.along === side && f.up === up && (side ? x > f.x1 + dx && x < f.x2 + dx : z > f.z1 + dz && z < f.z2 + dz);
        const open = i < n && !exit && L.grid.cells[cellAt(L, x + out[0], z + out[1])] > 0 && L.grid.cells[cellAt(L, x, z)] !== -1;
        if (open && from === null) from = i; else if (!open && from !== null) { rail(g, a + ((c - a) * from) / n, b + ((d - b) * from) / n, a + ((c - a) * i) / n, b + ((d - b) * i) / n, 0, mat.door); from = null; }
      }
    }
    return g;
  }

  // Porches are level with the house. Lawns, paths, drives and pools lie on the ground.
  function makeOutdoors(L, a) {
    const g = new THREE.Group(), W = a.x2 - a.x1, D = a.z2 - a.z1, wide = W >= D, cx = (a.x1 + a.x2) / 2, cz = (a.z1 + a.z2) / 2, up = raised(a) || L.index > 0, P = L.index ? SLAB : levels.plinth; g.name = a.kind;
    const skin = (kind) => { const m = new THREE.MeshStandardMaterial({ map: paving(kind, W, D), roughness: 0.85 }); return m; };
    const lay = (h, m) => { const q = box(g, W, h, D, cx, up ? -0.005 - h : -P, cz, m, false); if (![mat.grass, mat.asphalt, mat.water].includes(m)) q.userData.own = true; return q; };
    if (a.kind === 'garden') lay(0.05, mat.grass); else if (a.kind === 'driveway') lay(0.045, mat.asphalt); else if (a.kind === 'paved' || a.kind === 'path') lay(0.055, skin(a.kind === 'path' ? 'stone' : 'tile'));
    else if (a.kind === 'pool') { const e = 0.3; box(g, W - 2 * e, 0.05, D - 2 * e, cx, up ? -0.06 : -P, cz, mat.water, false); for (const s of [-1, 1]) { box(g, W, 0.12, e, cx, up ? -0.06 : -P, cz + (s * (D - e)) / 2, mat.stone); box(g, e, 0.12, D, cx + (s * (W - e)) / 2, up ? -0.06 : -P, cz, mat.stone); } }
    else lay(Math.max(0.05, P - 0.006), skin('deck'));
    const doors = L.geo.walls.flatMap((w) => w.openings.filter((o) => o.type !== 'window').map((o) => { const m = (o.a + o.b) / 2 / w.len; return [w.x1 + (w.x2 - w.x1) * m, w.z1 + (w.z2 - w.z1) * m]; }));
    const free = (x, z, r) => doors.every(([p, q]) => Math.hypot(p - x, q - z) > r) && (L.grid.cells[cellAt(L, x, z)] ?? 0) === 0 && !L.geo.outside.some((s) => x > s.x1 - 0.4 && x < s.x2 + 0.4 && z > s.z1 - 0.4 && z < s.z2 + 0.4);
    const put = (kind, w, d, x, z, turn) => { const f = makeFurniture({ kind, w, d }, box); f.position.set(x, up ? 0 : -P + 0.04, z); f.rotation.y = turn; g.add(f); };
    const len = wide ? W : D, S = wide ? D : W, at = (l, s) => (wide ? [a.x1 + l, a.z1 + s] : [a.x1 + s, a.z1 + l]);
    if (a.kind === 'garden' && a.plants !== false) for (let l = 0.6; l < len - 0.4; l += 1.25) { const [x, z] = at(l, S > 3 ? 0.6 : S / 2); if (free(x, z, 1.3)) put('bush', Math.min(0.9, S * 0.7), 0, x, z, 0); }
    else if (raised(a) && len > 2.2 && S > 1.3) for (const l of [0.7, len - 0.7]) { const [x, z] = at(l, S / 2), into = l < len / 2 ? 1 : -1; if (free(x, z, 1.1)) put('armchair', 0.7, 0.7, x - (wide ? into * 0.35 : 0), z - (wide ? 0 : into * 0.35), wide ? into * Math.PI / 2 : into > 0 ? 0 : Math.PI); }
    // A fence, or the rail of a balcony, along the sides that do not touch the house.
    if (a.fence || L.index) for (const [x1, z1, x2, z2, ox, oz] of [[a.x1, a.z1, a.x2, a.z1, 0, -1], [a.x1, a.z2, a.x2, a.z2, 0, 1], [a.x1, a.z1, a.x1, a.z2, -1, 0], [a.x2, a.z1, a.x2, a.z2, 1, 0]]) {
      const n = Math.max(1, Math.round(Math.hypot(x2 - x1, z2 - z1) / 0.3)); let from = null;
      for (let i = 0; i <= n; i++) {
        const x = x1 + ((x2 - x1) * (i + 0.5)) / n, z = z1 + ((z2 - z1) * (i + 0.5)) / n, open = i < n && [0, 0.35].every((e) => (L.grid.cells[cellAt(L, x + ox * e, z + oz * e)] ?? 0) === 0) && !L.geo.areas.some((b) => b !== a && x + ox * 0.3 > b.x1 && x + ox * 0.3 < b.x2 && z + oz * 0.3 > b.z1 && z + oz * 0.3 < b.z2) && !L.geo.outside.some((s) => x > s.x1 - 0.1 && x < s.x2 + 0.1 && z > s.z1 - 0.3 && z < s.z2 + 0.3);
        if (open && from === null) from = i; else if (!open && from !== null) { rail(g, x1 + ((x2 - x1) * from) / n, z1 + ((z2 - z1) * from) / n, x1 + ((x2 - x1) * i) / n, z1 + ((z2 - z1) * i) / n, up ? 0 : -P, L.index ? mat.trim : mat.panel, L.index ? 1 : 0.9); from = null; }
      }
    }
    return g;
  }
  function paving(kind, W, D) { const m = 90, c = pattern(kind, m), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set((W * m) / c.width, (D * m) / c.height); return t; }

  // For doors with no drawn swing: open into the larger room, never outdoors.
  function roomierSide(L, w, along) {
    const ux = (w.x2 - w.x1) / w.len, uz = (w.z2 - w.z1) / w.len, d = w.t / 2 + 0.25;
    const area = (s) => L.rooms[L.grid.cells[cellAt(L, w.x1 + ux * along - uz * d * s, w.z1 + uz * along + ux * d * s)] - 1]?.area ?? 0;
    return area(1) >= area(-1) ? 1 : -1;
  }

  function sheets({ grid }) {
    const px = Math.min(8, Math.floor(4096 / Math.max(grid.cols, grid.rows))) || 1;
    const make = (paint) => { const c = document.createElement('canvas'); c.width = grid.cols * px; c.height = grid.rows * px; const x = c.getContext('2d'); paint(x); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
    const W = grid.cols * CELL, D = grid.rows * CELL;
    const plane = (map, y, up, o) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.75, ...o })); p.rotation.x = -Math.PI / 2; p.position.set(W / 2, y, D / 2); p.receiveShadow = true; p.userData.own = true; p.name = up; return p; };
    return { px, make, plane };
  }
  // What each room's floor is made of: its own choice, or the home's, or what suits the room.
  const floorOf = (r) => r.floor ?? (look.all && r.type !== 'outdoor' ? look.floor : USUAL_FLOORS[r.type] ?? look.floor);
  function makeFloor(L) {
    const { grid, rooms } = L, { px, make, plane } = sheets(L), m = px / CELL, fills = {}, holes = holeIn(L, [...L.wells, ...L.voids]);
    return plane(make((x) => {
      for (const n of new Set(rooms.map(floorOf))) fills[n] = n === 'plain' ? '#b9b3a8' : x.createPattern(pattern(n, m), 'repeat');
      fills.wall = '#cbbfae';
      const by = [null, ...rooms.map((r) => fills[floorOf(r)])];
      grid.cells.forEach((v, k) => { if (v && !holes[k]) { x.fillStyle = v < 0 ? fills.wall : by[v]; x.fillRect((k % grid.cols) * px, Math.floor(k / grid.cols) * px, px, px); } });
    }), 0, 'floor', {});
  }
  function holeIn({ grid }, wells) { const h = new Uint8Array(grid.cells.length); for (const q of wells) for (let j = Math.max(0, Math.floor(q.z1 / CELL)); j < Math.min(grid.rows, q.z2 / CELL); j++) for (let i = Math.max(0, Math.floor(q.x1 / CELL)); i < Math.min(grid.cols, q.x2 / CELL); i++) h[j * grid.cols + i] = 1; return h; }
  function makeCeiling(L, above) {
    const { grid, rooms } = L, { px, make, plane } = sheets(L), shift = above ? { x: above.off.x - L.off.x, z: above.off.z - L.off.z } : null, holes = holeIn(L, above ? L.runs.filter((r) => r.climbs).flatMap((r) => r.treads).concat(above.voids.map((v) => ({ x1: v.x1 + shift.x, x2: v.x2 + shift.x, z1: v.z1 + shift.z, z2: v.z2 + shift.z }))) : []);
    const map = make((x) => { x.fillStyle = '#fbfaf6'; grid.cells.forEach((v, k) => { const r = rooms[v - 1]; if (v && !holes[k] && r?.type !== 'outdoor' && !underSky(L, k)) x.fillRect((k % grid.cols) * px, Math.floor(k / grid.cols) * px, px, px); }); });
    const roof = plane(map, L.height - 0.01, 'ceiling', { side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 }); roof.castShadow = true;
    return roof;
  }
  // A hipped roof over any outline: it rises with the distance from the eaves. Parts beside an upper floor lean against it.
  function makeRoof(L, above) {
    const S = 0.16, over = 3, { grid, rooms } = L, nx = Math.ceil((grid.cols * CELL) / S) + 2 * over, nz = Math.ceil((grid.rows * CELL) / S) + 2 * over, house = new Uint8Array(nx * nz), high = new Uint8Array(nx * nz);
    const covers = (Q, x, z) => { const k = cellAt(Q, x, z), v = Q.grid.cells[k]; return Boolean(v) && Q.rooms[v - 1]?.type !== 'outdoor' && !underSky(Q, k); };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = (i - over + 0.5) * S, z = (j - over + 0.5) * S, ax = x + L.off.x - (above?.off.x ?? 0), az = z + L.off.z - (above?.off.z ?? 0); house[j * nx + i] = covers(L, x, z) ? 1 : 0;
      // Rooms, balconies and terraces upstairs already cover this floor.
      if (above && (above.grid.cells[cellAt(above, ax, az)] || above.geo.areas.some((a) => !isVoid(a) && ax > a.x1 && ax < a.x2 && az > a.z1 && az < a.z2))) high[j * nx + i] = 1;
    }
    const dist = new Float32Array(nx * nz).fill(Infinity), q = [], out = new Uint8Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) for (let b = -over + 1; b < over; b++) for (let a = -over + 1; a < over; a++) if (house[(j + b) * nx + i + a] && !high[(j + b) * nx + i + a] && i + a >= 0 && i + a < nx) out[j * nx + i] = 1; // the eaves reach past the walls
    for (let k = 0; k < out.length; k++) if (!out[k] && !high[k]) { dist[k] = 0; q.push(k); }
    for (let h = 0; h < q.length; h++) { const k = q[h], i = k % nx, j = (k - i) / nx; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, z = j + b; if (x < 0 || z < 0 || x >= nx || z >= nz) continue; const n = z * nx + x; if (dist[n] === Infinity) { dist[n] = dist[k] + 1; q.push(n); } } }
    const y = (k) => Math.min(above ? 1.1 : 9, dist[k] === Infinity ? 1.1 : dist[k] * S * 0.55), v = [], put = (i, j) => v.push((i - over + 0.5) * S, y(j * nx + i), (j - over + 0.5) * S);
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const c = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1]; if (!c.some((k) => out[k] && !high[k])) continue;
      if (Math.abs(y(c[1]) - y(c[2])) < Math.abs(y(c[0]) - y(c[3]))) { put(i, j); put(i, j + 1); put(i + 1, j + 1); put(i, j); put(i + 1, j + 1); put(i + 1, j); } else { put(i, j); put(i, j + 1); put(i + 1, j); put(i + 1, j); put(i, j + 1); put(i + 1, j + 1); }
    }
    if (!v.length) return null;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); geo.computeVertexNormals();
    const roof = new THREE.Mesh(geo, mat.roof); roof.position.y = L.height + 0.01; roof.castShadow = true; roof.receiveShadow = true; roof.name = 'roof'; return roof;
  }
  function pattern(kind, m) {
    const c = document.createElement('canvas'), x = c.getContext('2d'), size = Math.round(kind === 'tile' ? 0.6 * m : kind === 'stone' ? 1.6 * m : kind === 'marble' ? 2.4 * m : 1.44 * m); c.width = c.height = size;
    if (kind === 'tile') { x.fillStyle = '#d9dcd8'; x.fillRect(0, 0, size, size); x.strokeStyle = '#b4bab7'; x.lineWidth = Math.max(1, m * 0.012); x.strokeRect(0, 0, size, size); return c; }
    if (kind === 'stone') { ['#cfc9bd', '#c8c2b5', '#cac4b8', '#d2ccc1'].forEach((t, i) => { x.fillStyle = t; x.fillRect((i % 2) * size / 2, (i >> 1) * size / 2, size / 2, size / 2); x.strokeStyle = '#aca596'; x.lineWidth = Math.max(1, m * 0.012); x.strokeRect((i % 2) * size / 2, (i >> 1) * size / 2, size / 2, size / 2); }); return c; }
    if (kind === 'marble') {
      x.fillStyle = '#eeece8'; x.fillRect(0, 0, size, size); x.lineCap = 'round';
      for (let i = 0; i < 9; i++) { x.strokeStyle = i % 3 ? '#cfcac3' : '#b3aca4'; x.lineWidth = Math.max(1, m * (i % 3 ? 0.008 : 0.014)); x.beginPath(); let a = ((i * 37) % 100) / 100 * size, b = ((i * 61) % 100) / 100 * size; x.moveTo(a, b); for (let k = 0; k < 4; k++) { const c = a + size * 0.09 * (1 + ((i + k) % 3)), d = b + size * (((i * 7 + k * 5) % 9) / 9 - 0.42) * 0.3; x.quadraticCurveTo((a + c) / 2, b, c, d); a = c; b = d; } x.stroke(); }
      x.strokeStyle = '#d6d2cb'; x.lineWidth = Math.max(1, m * 0.008); for (const a of [0, 0.5]) for (const b of [0, 0.5]) x.strokeRect(a * size, b * size, size / 2, size / 2); return c;
    }
    if (kind === 'carpet' || kind === 'concrete') { // a fine, even grain
      const [r, g, b, n] = kind === 'carpet' ? [186, 176, 162, 22] : [172, 172, 168, 9], d = x.createImageData(size, size); let s = 7; for (let i = 0; i < d.data.length; i += 4) { s = (s * 16807) % 2147483647; const e = (s / 2147483647 - 0.5) * 2 * n; d.data[i] = r + e; d.data[i + 1] = g + e; d.data[i + 2] = b + e; d.data[i + 3] = 255; } x.putImageData(d, 0, 0); return c;
    }
    const rowsN = 9, h = size / rowsN, tones = kind === 'deck' ? ['#a08a70', '#978168', '#a99379'] : kind === 'walnut' ? ['#7d5638', '#704b30', '#875f40', '#6b472d'] : ['#c49a6c', '#bb9062', '#cba376', '#b98d5f'];
    for (let i = 0; i < rowsN; i++) { const cut = ((i * 5) % 9) / 9 * size; x.fillStyle = tones[i % tones.length]; x.fillRect(0, i * h, size, h); x.fillStyle = tones[(i + 2) % tones.length]; x.fillRect(0, i * h, cut, h); x.fillStyle = '#7d5a3866'; x.fillRect(0, i * h, size, 1); x.fillRect(cut, i * h, 1, h); }
    return c;
  }

  let spot = null, onSpot = null, picked = null;
  const cellAt = ({ grid }, x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL); return i < 0 || j < 0 || i >= grid.cols || j >= grid.rows ? -1 : j * grid.cols + i; };
  const here = () => walker.stand(pos.x, pos.z, pos.y, true);
  const roomAt = (f, x, z) => { const L = levels[f]; return L.rooms[L.grid.cells[cellAt(L, x - L.off.x, z - L.off.z)] - 1] ?? null; };

  function entrance() {
    const { geo, grid, rooms } = levels[0]; let best = null;
    for (const w of geo.walls) for (const o of w.openings) {
      if (o.type === 'window') continue;
      const m = (o.a + o.b) / 2 / w.len, x = w.x1 + (w.x2 - w.x1) * m, z = w.z1 + (w.z2 - w.z1) * m, nx = -(w.z2 - w.z1) / w.len, nz = (w.x2 - w.x1) / w.len;
      for (const d of [1, -1]) {
        const a = grid.cells[cellAt(levels[0], x + nx * d * 0.6, z + nz * d * 0.6)], b = grid.cells[cellAt(levels[0], x - nx * d * 0.6, z - nz * d * 0.6)];
        // Prefer a real front door over a wide gap or a balcony.
        const score = (o.type === 'door' ? 2 : 0) + (['living', 'open', 'hallway'].includes(rooms[b - 1]?.type) ? 1 : 0);
        if ((a === 0 || a === undefined) && b > 0 && (!best || score > best.score)) best = { x: x - nx * d * 0.5, z: z - nz * d * 0.5, y: 0, yaw: Math.atan2(nx * d, nz * d), score };
      }
    }
    if (best) return best;
    const r = [...rooms].sort((a, b) => b.area - a.area)[0];
    return r ? { ...standIn(levels[0], r), yaw: 0 } : { x: geo.width / 2, z: geo.depth + 4, y: -levels.plinth, yaw: 0 };
  }
  // The clear spot nearest the middle of a room, in the building's metres.
  function standIn(L, room) {
    const f = L.index, x = room.x + L.off.x, z = room.z + L.off.z; let best = null;
    for (const k of room.cells) { const c = walker.centre(f, k), d = Math.hypot(c.x - x, c.z - z); if (best && d >= best.d) continue; const s = walker.on(f, c.x, c.z); if (s && !s.ramp) best = { ...c, ...s, d }; }
    return best ?? { x, z, y: L.y, f, k: null };
  }
  // Turn towards the longest clear view.
  function bestYaw(x, z, f) {
    let best = [0, -1]; const L = levels[f];
    for (let a = 0; a < 16; a++) { const y = (a / 16) * Math.PI * 2; let d = 0; while (d < 12) { const c = L.grid.cells[cellAt(L, x - L.off.x - Math.sin(y) * d, z - L.off.z - Math.cos(y) * d)]; if (c === -1 || c === undefined) break; d += 0.15; } if (d > best[1]) best = [y, d]; }
    return best[0];
  }

  function setMode(m) {
    mode = m; tour = null; settle(); target.visible = false; highlight(null);
    ground.material = m === 'walk' ? grass : board; shade.visible = m !== 'walk'; applyLight();
    keys.clear(); orbit.enabled = m === 'orbit'; showFloors();
    if (m === 'orbit') frameHome();
    else { camera.fov = 68; pos.set(start.x, start.y, start.z); yaw = start.yaw; pitch = -0.04; if (!walker.stand(pos.x, pos.z, pos.y)) { const r = levels[0].rooms[0]; if (r) goTo(0, r); } eye.copy(pos); }
    camera.updateProjectionMatrix();
  }
  function frameHome() {
    if (canvas.clientHeight) camera.aspect = canvas.clientWidth / canvas.clientHeight;
    const cx = box3.x, cz = box3.z + (camera.aspect > 1 ? box3.d * 0.02 : 0), top = levels[viewed ?? levels.length - 1], h = top.y + (withRoof && viewed === null ? 3 : 0), R = (Math.max(box3.w, box3.d * 1.22) + h * 0.5) * Math.max(1.12, 1 / camera.aspect);
    camera.fov = 45; const tall = withRoof && viewed === null; camera.position.set(cx - R * (tall ? 0.6 : 0.12), h * 0.6 + R * (tall ? 0.7 : 1.14), cz + R * (tall ? 0.95 : 0.52)); orbit.target.set(cx, h * 0.6, cz); orbit.update(); camera.updateProjectionMatrix();
  }
  // Less daylight is also warmer, down to a dim evening.
  function applyLight() {
    const k = look.light / DAY, low = Math.min(1, k), walk = mode === 'walk';
    sun.intensity = 2.6 * k; sun.color.set(0xffa560).lerp(new THREE.Color(0xfff1dc), low); sky.intensity = 1.1 * (0.3 + 0.7 * k); scene.environmentIntensity = 0.45 * (0.35 + 0.65 * k);
    scene.background = walk ? skyMap : new THREE.Color(sheet()[0]); scene.backgroundIntensity = walk ? 0.12 + 0.88 * low : 1;
    scene.fog = walk ? new THREE.Fog(new THREE.Color(SKYLINE).multiplyScalar(0.12 + 0.88 * low), 45, 130) : new THREE.Fog(sheet()[0], 45, 110);
  }
  function setLook(next) {
    const { floor, all } = look; Object.assign(look, next); mat.wall.color.set(look.wall); applyLight();
    if (home && (floor !== look.floor || all !== look.all)) groups.forEach((g, f) => { const h = g.userData.floor, old = h.children[0]; old.geometry.dispose(); old.material.map.dispose(); old.material.dispose(); h.remove(old); h.add(makeFloor(levels[f])); });
  }
  // Tints the floor of the chosen room.
  function highlight(at) {
    if (mark) { mark.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); mark.removeFromParent(); mark = null; } spot = null; onSpot?.(null);
    const L = at && levels[at.f]; if (!L) return; if (at.box) return markBox(at.f, at.box);
    const r = L.rooms.find((q) => q.id === at.id); if (!r) return;
    // The room's floor is tinted, and a strong line runs along the tops of its walls, where nothing hides it.
    const { px, make, plane } = sheets(L), w = L.grid.cols, line = Math.max(3, Math.round(0.11 / CELL * px)); mark = new THREE.Group(); mark.name = 'mark';
    const tint = make((x) => { x.fillStyle = '#5a4de6'; for (const k of r.cells) x.fillRect((k % w) * px, Math.floor(k / w) * px, px, px); }), rim = make((x) => { x.fillStyle = '#5a4de6'; for (const [a, b, c, d] of edgeOf(new Set(r.cells), w)) x.fillRect(a * px - line / 2, b * px - line / 2, (c - a) * px + line, (d - b) * px + line); });
    mark.add(plane(tint, 0.02, 'mark', { alphaTest: 0, transparent: true, opacity: 0.5, depthWrite: false }), plane(rim, (r.type === 'outdoor' && L.geo.drawn ? RAIL : L.height) + 0.03, 'mark', { alphaTest: 0.3, emissive: 0x5a4de6, emissiveIntensity: 0.5, depthTest: false, transparent: true })); mark.children[1].renderOrder = 3;
    for (const q of mark.children) q.receiveShadow = false; groups[at.f].add(mark);
  }
  // A see-through box round a selected object. b: middle x, z, foot y, size w, h, d, and turn.
  function markBox(f, b) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.06, b.h + 0.04, b.d + 0.06), new THREE.MeshBasicMaterial({ color: 0x5a4de6, transparent: true, opacity: 0.2, depthWrite: false })); m.name = 'mark';
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x4a3ce0, depthTest: false })); l.name = 'mark'; l.renderOrder = 4; m.add(l);
    m.position.set(b.x, (b.y ?? 0) + b.h / 2, b.z); m.rotation.y = b.turn ?? 0; mark = m; spot = { h: b.h / 2 + 0.05 }; groups[f].add(m);
  }
  // The walls grow out of the plan when a home is opened.
  function lift(v) { rising = v; const e = 1 - (1 - v) ** 3; home.scale.y = Math.max(0.01, e); showFloors(); }
  function settle() { if (home && rising < 1) lift(1); }
  function goTo(f, room) { if (mode !== 'walk') setMode('walk'); tour = null; target.visible = false; const p = viewpoint(levels[f], room); pos.set(p.x, levels[f].y, p.z); eye.copy(pos); yaw = Math.atan2(p.x - p.tx, p.z - p.tz); pitch = -0.16; }
  // Start an imported scan at a clear walkable point with a clear forward path.
  function goInside(f, room) {
    if (mode !== 'walk') setMode('walk'); tour = null; target.visible = false;
    const p = standIn(levels[f], room); pos.set(p.x, p.y, p.z); eye.copy(pos);
    let best = [bestYaw(p.x, p.z, f), -1];
    for(let i=0;i<32;i++) {
      const a=i*Math.PI/16; let d=0;
      while(d<8 && walker.stand(p.x-Math.sin(a)*(d+.1),p.z-Math.cos(a)*(d+.1),p.y))d+=.1;
      if(d>best[1])best=[a,d];
    }
    yaw=best[0];pitch=-.08;
  }
  // Stand at the edge of the room, looking across it.
  function viewpoint(L, room) {
    const f = L.index, tx = room.x + L.off.x, tz = room.z + L.off.z; let best = null; // the widest part of the room
    for (const k of room.cells) {
      const c = walker.centre(f, k), d = Math.hypot(c.x - tx, c.z - tz); if (d > 4 || (best && d <= best.d)) continue;
      const s = walker.on(f, c.x, c.z); if (!s || s.ramp) continue; let seen = true;
      for (let t = 0; t < 1 && seen; t += CELL / (d || 1)) seen = roomAt(f, c.x + (tx - c.x) * t, c.z + (tz - c.z) * t) === room;
      if (seen) best = { ...c, d, tx, tz };
    }
    return best && best.d > 0.3 ? best : { ...standIn(L, room), tx, tz: tz - 1 };
  }

  // Tour: visit rooms nearest-first along the walkable floor and stairs. The way may lead over a porch.
  function route() {
    const goals = new Map(levels.flatMap((L) => L.rooms.filter(worthSeeing).map((room) => ({ s: standIn(L, room), room }))).filter((g) => g.s.k !== null).map((g) => [walker.id(g.s), g]));
    let from = walker.stand(start.x, start.z, start.y); const legs = [];
    if (!from || from.k < 0) from = goals.values().next().value?.s;
    while (goals.size && from) {
      const way = walker.search(from, goals); if (!way) break;
      const g = goals.get(way.end); legs.push({ points: walker.smooth(way.path), room: g.room }); goals.delete(way.end); from = g.s;
    }
    return legs;
  }
  function playTour(onEnd, speed = 1) {
    pace = speed;
    if (mode !== 'walk') setMode('walk');
    const legs = route(); if (!legs.length) { onEnd?.(0); return 0; }
    const p = legs[0].points[0]; pos.set(p.x, p.y, p.z); eye.copy(pos); pitch = -0.06; target.visible = false;
    tour = { legs, leg: 0, i: 1, look: 0, onEnd }; return legs.length;
  }
  // Walk to a place the visitor clicked: round furniture, through doors and up stairs.
  function walkTo(p) {
    stopTour(); const from = here(); let to = null;
    for (let r = 0; r <= 1 && !to; r += 0.1) for (let a = 0; a < (r ? 12 : 1) && !to; a++) { const s = walker.stand(p.x + Math.sin(a / 12 * 6.283) * r, p.z + Math.cos(a / 12 * 6.283) * r, p.y); if (s) to = { ...s, x: p.x + Math.sin(a / 12 * 6.283) * r, z: p.z + Math.cos(a / 12 * 6.283) * r }; }
    if (!from || !to) return false;
    let points = null; const me = { x: pos.x, y: pos.y, z: pos.z };
    if (from.k < 0 || to.k < 0 || walker.straight(me, to)) points = [me, to];
    else { const way = walker.search(from, new Map([[walker.id(to), 1]]), true); if (way) points = [me, ...walker.smooth(way.path).slice(1)]; }
    if (!points) return false;
    pace = 1.5; tour = { legs: [{ points }], leg: 0, i: 1, look: 0, trip: true }; target.position.set(to.x, to.y + 0.03, to.z); target.visible = true; return true;
  }
  // Which ways the stairs lead from where the visitor is.
  const ways = () => { const f = here()?.f ?? 0, leads = (i) => Boolean(levels[i + 1] && levels[i]?.runs.some((r) => r.climbs)); return { f, up: leads(f), down: leads(f - 1) }; };
  // Walks up (1) or down (-1) one floor. run: the floor whose stairs are meant, if the visitor clicked them.
  function climb(dir, run = null) {
    const from = here(); if (!from) return false; const f = run === null ? from.f + dir : dir > 0 ? run + 1 : run; if (!levels[f] || (run === null && !ways()[dir > 0 ? 'up' : 'down'])) return false;
    stopTour(); const goals = new Map(), L = levels[f], stairs = levels[dir > 0 ? f - 1 : f].runs.filter((r) => r.climbs).flatMap((r) => r.treads), low = levels[dir > 0 ? f - 1 : f], clear = (c) => stairs.every((t) => { const dx = Math.max(t.x1 + low.off.x - c.x, 0, c.x - t.x2 - low.off.x), dz = Math.max(t.z1 + low.off.z - c.z, 0, c.z - t.z2 - low.off.z); return Math.hypot(dx, dz) > 0.5; });
    for (const r of L.rooms) for (const k of r.cells) { const c = walker.centre(f, k), s = clear(c) && walker.on(f, c.x, c.z); if (s && !s.ramp && s.f === f) goals.set(walker.id(s), 1); }
    const start = walker.stand(pos.x, pos.z, pos.y) ?? from, way = goals.size && start.k >= 0 ? walker.search(start, goals, true) : null; if (!way) return false;
    const points = [{ x: pos.x, y: pos.y, z: pos.z }, ...walker.smooth(way.path).slice(1)]; pace = 1.5; tour = { legs: [{ points }], leg: 0, i: 1, look: 0, trip: true }; return true;
  }
  const turn = (target, max) => { const d = Math.atan2(Math.sin(target - yaw), Math.cos(target - yaw)); yaw += Math.sign(d) * Math.min(Math.abs(d), max); return Math.abs(d); };
  function stepTour(dt) {
    const T = tour, leg = T.legs[T.leg];
    if (!leg) { tour = null; target.visible = false; T.onEnd?.(T.legs.length); return; }
    if (T.i >= leg.points.length) { // arrived: look around
      if (T.trip) { T.leg++; return; }
      if (!T.look) T.base = bestYaw(pos.x, pos.z, here()?.f ?? 0);
      T.look += dt;
      turn(T.base + Math.sin(Math.max(0, T.look - 0.6) * 1.1) * 0.75, dt * 1.6);
      if (T.look > 4.2) { T.leg++; T.i = 1; T.look = 0; }
      return;
    }
    const p = leg.points[T.i], dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz);
    if (d < 0.03) { const s = walker.stand(p.x, p.z, pos.y); if (s) pos.set(p.x, s.y, p.z); T.i++; return; }
    const off = d > 0.15 ? turn(Math.atan2(-dx, -dz), dt * 1.9) : 0, v = Math.min(d, dt * 1.25 * Math.max(0, 1 - off / 1.1));
    const s = walker.stand(pos.x + (dx / d) * v, pos.z + (dz / d) * v, pos.y); if (!s && T.trip && !walker.stand(pos.x + (dx / d) * 0.1, pos.z + (dz / d) * 0.1, pos.y)) { stopTour(); return; }
    pos.x += (dx / d) * v; pos.z += (dz / d) * v; if (s) pos.y = s.y; else if (d - v < 0.03) pos.y = p.y;
  }
  function stepWalk(dt) {
    const f = (keys.has('w') ? 1 : 0) - (keys.has('s') ? 1 : 0), r = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
    if (keys.has('q')) yaw += dt * 1.7; if (keys.has('e')) yaw -= dt * 1.7;
    if (!f && !r) return;
    const n = Math.hypot(f, r), v = (keys.has('shift') ? 3.2 : 1.7) * dt / n;
    const dx = (-Math.sin(yaw) * f + Math.cos(yaw) * r) * v, dz = (-Math.cos(yaw) * f - Math.sin(yaw) * r) * v;
    const stuck = !walker.stand(pos.x, pos.z, pos.y), go = (x, z) => { const s = walker.stand(x, z, pos.y, stuck); if (s) pos.set(x, s.y, z); return s; }; // stuck: e.g. furniture was just switched on
    if (!go(pos.x + dx, pos.z + dz)) { go(pos.x + dx, pos.z); go(pos.x, pos.z + dz); }
  }

  // Input
  const names = { arrowup: 'w', arrowdown: 's', arrowleft: 'q', arrowright: 'e' };
  const key = (e) => names[e.key.toLowerCase()] ?? e.key.toLowerCase();
  let active = false;
  addEventListener('keydown', (e) => {
    if (!active || mode !== 'walk' || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    const k = key(e); if (!['w', 'a', 's', 'd', 'q', 'e', 'shift'].includes(k)) return;
    if (k !== 'shift') { stopTour(); e.preventDefault(); } keys.add(k);
  });
  addEventListener('keyup', (e) => keys.delete(key(e)));
  addEventListener('blur', () => keys.clear());
  function stopTour() { target.visible = false; if (tour) { const t = tour; tour = null; t.onEnd?.(0, true); } }
  let grab = null, press = null, onPick = null, onMove = null, pull = null, placing = false;
  // Says where on the screen the top of the selected object is, for the small menu beside it.
  function tellSpot() {
    if (!onSpot || !spot || !mark || pull?.moved) return; const p = mark.getWorldPosition(new THREE.Vector3()); p.y += spot.h; p.project(camera);
    const x = Math.round(((p.x + 1) / 2) * canvas.clientWidth), y = Math.round(((1 - p.y) / 2) * canvas.clientHeight); if (spot.x === x && spot.y === y) return; spot.x = x; spot.y = y; onSpot({ x, y });
  }
  // Where the pointer meets the floor of a storey, in that floor's metres.
  function onFloor(e, f) {
    const r = canvas.getBoundingClientRect(), L = levels[f], p = new THREE.Vector3(); camera.updateMatrixWorld(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -L.y), p) ? { x: p.x - L.off.x, z: p.z - L.off.z } : null;
  }
  const ray = new THREE.Raycaster();
  function hitAt(e, more = [], glass = false) {
    const r = canvas.getBoundingClientRect(), list = [...more]; home.traverseVisible((o) => { if (o.isMesh && o.name !== 'mark') list.push(o); });
    camera.updateMatrixWorld(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
    return ray.intersectObjects(list, false).find((h) => (glass || h.object.material !== mat.glass) && !(['floor', 'ceiling'].includes(h.object.name) && holeHit(h)));
  }
  function holeHit(h) { const f = levels.findIndex((L, i) => groups[i] === h.object.parent.parent), L = levels[f]; if (!L) return false; const k = cellAt(L, h.point.x - L.off.x, h.point.z - L.off.z); return k < 0 || L.grid.cells[k] === 0 || holeIn(L, [...L.wells, ...L.voids])[k] === 1; }
  function clicked(e) {
    if (!home) return;
    if (mode === 'walk') {
      const h = hitAt(e, [ground]); if (!h) return; const n = h.face.normal.clone().transformDirection(h.object.matrixWorld), p = h.point;
      if (n.y < 0.6 || n.dot(ray.ray.direction) > 0) { p.addScaledVector(ray.ray.direction.clone().setY(0).normalize(), -0.4); p.y = pos.y; } // a wall or furniture: stop in front of it
      const s = walker.stand(p.x, p.z, p.y, true); if (s?.ramp && climb((here()?.y ?? 0) < s.y - 0.05 ? 1 : -1, s.f)) return; // a click on the stairs climbs them
      return void walkTo(p);
    }
    const h = hitAt(e, placing ? [ground] : [], true); if (!h) return onPick?.(null); if (h.object === ground) return onPick?.({ f: 0, at: { x: h.point.x - levels[0].off.x, z: h.point.z - levels[0].off.z } });
    let o = h.object, piece = null, f = -1; while (o && o !== home) { if ('item' in o.userData) piece = o; if (groups.includes(o)) f = groups.indexOf(o); o = o.parent; }
    if (f < 0) return; const p = h.point.clone(); if (Math.abs(h.face.normal.y) < 0.5) p.addScaledVector(h.face.normal.clone().transformDirection(h.object.matrixWorld), 0.15);
    const L = levels[f], room = roomAt(f, p.x, p.z), area = L.geo.areas.find((a) => p.x - L.off.x > a.x1 && p.x - L.off.x < a.x2 && p.z - L.off.z > a.z1 && p.z - L.off.z < a.z2);
    onPick?.({ f, room, area: room ? null : area ?? null, item: piece?.userData.item ?? null, part: piece ? null : partAt(L, h, f), at: { x: p.x - L.off.x, z: p.z - L.off.z } });
  }
  // The stairs, door, window or wall that was clicked. A wall is chosen by its top; its sides belong to the room.
  function partAt(L, h) {
    const x = h.point.x - L.off.x, y = h.point.y - L.y, z = h.point.z - L.off.z, by = (q, m = 0.1) => x > q.x1 - m && x < q.x2 + m && z > q.z1 - m && z < q.z2 + m;
    if (h.object.name !== 'floor') { const run = L.runs.find((r) => r.treads.some((t) => by(t) && (r.down ? y < 0.1 : y < t.y + 1.05 && y > 0.02))); if (run) return { kind: 'stairs', id: run.ids[0] }; const s = L.geo.outside.find((q) => by(q, 0.02)); if (s && y < 0.05) return { kind: 'stairs', id: s.id }; }
    let best = null;
    for (const w of L.geo.walls) { const ux = (w.x2 - w.x1) / w.len, uz = (w.z2 - w.z1) / w.len, l = (x - w.x1) * ux + (z - w.z1) * uz, d = Math.abs((z - w.z1) * ux - (x - w.x1) * uz); if (d < w.t / 2 + 0.06 && l > -w.t && l < w.len + w.t && (!best || d < best.d)) best = { w, l, d }; }
    if (!best || h.object.name === 'floor') return null; const o = best.w.openings.find((q) => best.l > q.a && best.l < q.b); if (o) return { kind: 'opening', id: o.id };
    return y > (railings(L, best.w).some(([a, b]) => best.l >= a && best.l <= b) ? 0.1 : L.height - 0.05) ? { kind: 'wall', id: best.w.id, at: best.l } : null;
  }
  // The selected piece of furniture can be dragged over the floor. Anything else turns the view.
  canvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'orbit' || !home || !picked || !e.isPrimary || e.button) return; const h = hitAt(e); let o = h?.object; while (o && o !== home && !('item' in o.userData)) o = o.parent;
    if (!o || o === home || o.userData.item !== picked.id) return; const from = onFloor(e, picked.f); if (!from) return; pull = { o, from, at: o.position.clone(), mark: mark?.position.clone(), moved: false }; orbit.enabled = false; canvas.setPointerCapture(e.pointerId);
  }, { capture: true });
  canvas.addEventListener('pointermove', (e) => {
    if (!pull) return; const p = onFloor(e, picked.f); if (!p) return; const dx = p.x - pull.from.x, dz = p.z - pull.from.z; if (!pull.moved && Math.hypot(dx, dz) < 0.06) return; if (!pull.moved) { pull.moved = true; onSpot?.(null); }
    pull.dx = dx; pull.dz = dz; pull.o.position.set(pull.at.x + dx, pull.at.y, pull.at.z + dz); if (mark && pull.mark) mark.position.set(pull.mark.x + dx, pull.mark.y, pull.mark.z + dz);
  });
  const drop = (keep) => { if (!pull) return; const q = pull; pull = null; orbit.enabled = mode === 'orbit'; if (spot) spot.x = null; if (!q.moved) return; press = null; if (keep) onMove?.({ ...picked, dx: q.dx, dz: q.dz }); else { q.o.position.copy(q.at); if (mark && q.mark) mark.position.copy(q.mark); } };
  canvas.addEventListener('pointerup', () => drop(true), { capture: true }); canvas.addEventListener('pointercancel', () => drop(false));
  canvas.addEventListener('pointerdown', (e) => { press = e.isPrimary && !e.button ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  canvas.addEventListener('pointerup', (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6 && performance.now() - press.t < 500) clicked(e); press = null; });
  canvas.addEventListener('pointerdown', (e) => { if (mode === 'walk') { stopTour(); grab = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); } });
  canvas.addEventListener('pointermove', (e) => { if (!grab || mode !== 'walk') return; yaw += (e.clientX - grab[0]) * 0.005; pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - grab[1]) * 0.004)); grab = [e.clientX, e.clientY]; });
  for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { grab = null; });

  let last = 0;
  function frame(now) {
    if (!active) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    advance(dt); render();
  }
  function advance(dt) {
    if (idle > 0) idle -= dt; else if (rising < 1) lift(Math.min(1, rising + dt / 1.5));
    if (mode === 'walk') { const touring = Boolean(tour); for (let left = touring ? dt * pace : dt; left > 1e-6; left -= 0.03) { const part = Math.min(left, 0.03); if (!touring) stepWalk(part); else if (tour) stepTour(part); } eye.set(pos.x, eye.y + (pos.y - eye.y) * (1 - Math.exp(-dt * 11)), pos.z); camera.position.set(eye.x, eye.y + EYE, eye.z); camera.rotation.set(pitch, yaw, 0); }
    else { orbit.update(dt); tellSpot(); }
  }
  function render() {
    const w = canvas.clientWidth, h = canvas.clientHeight, r = Math.min(devicePixelRatio || 1, 2);
    if (!w || !h) return;
    if (canvas.width !== Math.floor(w * r) || canvas.height !== Math.floor(h * r)) { renderer.setPixelRatio(r); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    renderer.render(scene, camera);
  }
  function setLabels() {
    levels.forEach((L, f) => {
      const labels = groups[f].userData.labels;
      for (const r of [...L.rooms, ...L.geo.areas.map((a) => ({ name: a.name, type: 'outdoor', area: (a.x2 - a.x1) * (a.z2 - a.z1), x: (a.x1 + a.x2) / 2, z: (a.z1 + a.z2) / 2 }))]) {
        if (r.type === 'void' && (L.geo.areas ?? []).some((a) => a.kind === 'void')) continue; const small = !bigEnough(r); // the name of a closet or a utility room is written smaller, so that it does not hide the plan
        const c = document.createElement('canvas'), x = c.getContext('2d'), font = '600 44px "Segoe UI",sans-serif'; x.font = font;
        c.width = Math.ceil(x.measureText(r.name).width) + 40; c.height = 72; x.font = font; x.fillStyle = '#232736ee'; x.beginPath(); x.roundRect(0, 0, c.width, 72, 18); x.fill(); x.fillStyle = '#fff'; x.fillText(r.name, 20, 51);
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false })); s.userData.own = true; s.renderOrder = 5;
        s.position.set(r.x, 1.4, r.z); const tall = small ? 0.27 : 0.42; s.scale.set(c.width / 72 * tall, tall, 1); labels.add(s);
      }
    });
  }

  return {
    // keep: stay where the visitor or camera is, e.g. after a change of floor or furniture.
    build(floors, pieces, keep) {
      const at = keep && home ? { p: pos.clone(), yaw, pitch } : null; build(floors, pieces); setLabels(); showFloors();
      if (at && mode === 'walk') { pos.copy(at.p); eye.copy(pos); yaw = at.yaw; pitch = at.pitch; }
    },
    setMode, setLook, highlight, frameHome, rise() { lift(0); idle = 0.25; }, goTo, goInside, walkTo, climb, ways, playTour, stopTour,
    setView(f) { viewed = f; if (home) { highlight(null); showFloors(); } }, setRoof(v) { withRoof = v; if (home) { roofs(); showFloors(); } },
    toFloor(f) { const r = levels[f].rooms.filter(bigEnough).sort((a, b) => b.area - a.area)[0] ?? levels[f].rooms[0]; if (r) goTo(f, r); },
    set onPick(fn) { onPick = fn; }, set onMove(fn) { onMove = fn; }, set onSpot(fn) { onSpot = fn; }, set placing(v) { placing = v; }, set grip(v) { picked = v; }, // grip: the piece that may be dragged
    get touring() { return Boolean(tour && !tour.trip); }, get walking() { return Boolean(tour?.trip); }, get mode() { return mode; },
    get place() { return { x: pos.x, y: pos.y, z: pos.z, yaw, f: here()?.f ?? 0 }; },
    shoot(from, to, w = 960, h = 640) { const old = [camera.position.clone(), camera.quaternion.clone(), camera.aspect], size = renderer.getSize(new THREE.Vector2()); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); camera.position.set(...from); camera.lookAt(...to); renderer.render(scene, camera); const url = renderer.domElement.toDataURL('image/jpeg', 0.85); renderer.setSize(size.x, size.y, false); camera.position.copy(old[0]); camera.quaternion.copy(old[1]); camera.aspect = old[2]; camera.updateProjectionMatrix(); return url; }, // a picture from anywhere, for checks
    state: () => { const s = here(); return { x: pos.x, y: pos.y, z: pos.z, yaw, mode, f: s?.f ?? null, room: roomAt(s?.f ?? 0, pos.x, pos.z)?.name ?? null, tour: tour ? tour.leg : null, blocked: !walker.stand(pos.x, pos.z, pos.y), info: { ...renderer.info.render } }; },
    advance, press: (k, on) => { if (on) { stopTour(); keys.add(k); } else keys.delete(k); },
    setActive(v) { if (v && !active) { active = true; last = performance.now(); requestAnimationFrame(frame); } else active = v; if (!v) { keys.clear(); stopTour(); } },
    zoom(f) { const o = camera.position.clone().sub(orbit.target); camera.position.copy(orbit.target).add(o.setLength(Math.min(120, Math.max(2, o.length() / f)))); },
    turn(a = Math.PI / 4) { camera.position.sub(orbit.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), a).add(orbit.target); },
    setLabels(v) { showLabels = v; showFloors(); },
    setFurniture(v) { showFurniture = v; walker?.setFurniture(v); groups.forEach((g) => { g.userData.furniture.visible = v; }); },
    picture: () => new Promise((ok) => { settle(); highlight(null); render(); canvas.toBlob(ok, 'image/png'); }),
    async exportGlb() {
      const { GLTFExporter } = await import('../vendor/GLTFExporter.js');
      settle(); highlight(null); const labels = groups.map((g) => g.userData.labels); labels.forEach((l) => l.removeFromParent());
      try { return new Blob([await new GLTFExporter().parseAsync(home, { binary: true, onlyVisible: false })], { type: 'model/gltf-binary' }); } finally { labels.forEach((l, i) => groups[i].add(l)); }
    },
    stream: () => canvas.captureStream(30),
  };
}

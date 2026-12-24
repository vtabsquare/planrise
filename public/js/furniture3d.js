// Simple furniture made from boxes. Local frame: back edge at z=0 against the wall, +z into the room.
import * as THREE from 'three';
const M = (color, roughness = 0.8, more = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...more });
const m = {
  cloth: M(0x5f7680, 0.95), cushion: M(0x7d939b, 0.95), warm: M(0xb8553a, 0.95), wood: M(0x8a5f3c, 0.6), pale: M(0xd6bd97, 0.65), white: M(0xf6f6f3, 0.4),
  sheet: M(0xf2eee6, 0.95), blanket: M(0x47697a, 0.95), dark: M(0x22282b, 0.35), stone: M(0x4c5254, 0.35), steel: M(0xbfc5c8, 0.3, { metalness: 0.7 }),
  leaf: M(0x4f7a45, 0.9), pot: M(0xa9613f, 0.9), rug: M(0xcfc6b4, 1), glass: M(0xc6e4ea, 0.05, { transparent: true, opacity: 0.3 }),
  splash: M(0xe4e7e4, 0.25), paint: M(0x9fb2bd, 0.3, { metalness: 0.4 }),
  books: [0x9c3f2c, 0x2f6070, 0xd2a24c, 0x5b6a4a, 0xe5dccb].map((c) => M(c)),
};
const legs = (b, g, w, d, h, z0, mat, s = 0.05) => { for (const x of [-1, 1]) for (const z of [0, 1]) b(g, s, h, s, x * (w / 2 - s), 0, z0 + s + z * (d - 2 * s), mat); };

// Base units with doors and a worktop; `oven` is where the oven door goes, if there is one.
function cupboards(g, b, w, d, oven) {
  b(g, w, 0.76, d - 0.06, 0, 0.1, d / 2 - 0.03, m.white); b(g, w, 0.1, d - 0.12, 0, 0, d / 2 - 0.06, m.dark); b(g, w, 0.04, d, 0, 0.86, d / 2, m.stone);
  const n = Math.max(1, Math.round(w / 0.6)); for (let i = 0; i < n; i++) { const x = -w / 2 + (w * (i + 0.5)) / n; b(g, w / n - 0.02, 0.72, 0.02, x, 0.12, d - 0.05, m.pale); b(g, Math.min(0.3, w / n - 0.12), 0.015, 0.02, x, 0.78, d - 0.03, m.steel); }
  if (oven !== null) { b(g, 0.58, 0.72, 0.024, oven, 0.12, d - 0.046, m.dark); b(g, 0.44, 0.02, 0.03, oven, 0.7, d - 0.025, m.steel); }
}
function wallCupboards(g, b, x1, x2) { const w = x2 - x1; if (w < 0.25) return; const n = Math.max(1, Math.round(w / 0.5)); b(g, w, 0.7, 0.32, (x1 + x2) / 2, 1.45, 0.16, m.white); for (let i = 0; i < n; i++) b(g, w / n - 0.02, 0.66, 0.02, x1 + (w * (i + 0.5)) / n, 1.47, 0.325, m.pale); }
const kinds = {
  sofa(g, b, w, d) { b(g, w, 0.3, d - 0.05, 0, 0.12, d / 2, m.cloth); b(g, w, 0.72, 0.22, 0, 0.1, 0.13, m.cloth); for (const s of [-1, 1]) { b(g, 0.18, 0.52, d - 0.05, s * (w / 2 - 0.09), 0.1, d / 2, m.cloth); b(g, w / 2 - 0.2, 0.13, d - 0.32, s * (w / 4 - 0.09), 0.42, d / 2 + 0.1, m.cushion); } b(g, 0.42, 0.36, 0.13, -w / 2 + 0.45, 0.55, 0.34, m.warm).rotation.x = -0.25; },
  armchair(g, b, w, d) { b(g, w, 0.3, d - 0.05, 0, 0.12, d / 2, m.warm); b(g, w, 0.7, 0.18, 0, 0.1, 0.11, m.warm); for (const s of [-1, 1]) b(g, 0.14, 0.48, d - 0.05, s * (w / 2 - 0.07), 0.1, d / 2, m.warm); },
  coffeeTable(g, b, w, d) { b(g, 1.9, 0.012, 1.3, 0, 0, d / 2, m.rug, false); b(g, w, 0.05, d, 0, 0.36, d / 2, m.wood); legs(b, g, w, d, 0.36, 0, m.wood); b(g, 0.24, 0.03, 0.18, 0.2, 0.41, d / 2, m.books[1]); },
  tv(g, b, w, d) { b(g, w, 0.42, d, 0, 0.08, d / 2, m.pale); b(g, Math.min(1.35, w), 0.76, 0.05, 0, 0.62, 0.16, m.dark); b(g, 0.3, 0.12, 0.12, 0, 0.5, 0.16, m.dark); },
  bed(g, b, w, d) { b(g, w, 0.28, d, 0, 0.06, d / 2, m.wood); b(g, w, 1.0, 0.07, 0, 0, 0.04, m.wood); b(g, w - 0.06, 0.2, d - 0.12, 0, 0.34, d / 2 + 0.03, m.sheet); b(g, w, 0.1, d * 0.62, 0, 0.47, d * 0.68, m.blanket); for (const s of w > 1.2 ? [-1, 1] : [0]) b(g, w > 1.2 ? w / 2 - 0.15 : w - 0.25, 0.13, 0.38, s * (w / 4 - 0.01), 0.54, 0.32, m.white); },
  nightstand(g, b, w, d) { b(g, w, 0.5, d, 0, 0, d / 2, m.wood); b(g, 0.05, 0.2, 0.05, 0, 0.5, d / 2, m.steel); b(g, 0.2, 0.18, 0.2, 0, 0.68, d / 2, m.sheet); },
  wardrobe(g, b, w, d) { b(g, w, 2.1, d - 0.03, 0, 0, d / 2, m.pale); const n = Math.max(2, Math.round(w / 0.6)); for (let i = 0; i < n; i++) { const x = -w / 2 + (w * (i + 0.5)) / n; b(g, w / n - 0.02, 2.0, 0.02, x, 0.06, d - 0.01, m.white); b(g, 0.02, 0.22, 0.03, x + (i % 2 ? -1 : 1) * (w / n / 2 - 0.06), 1, d + 0.01, m.steel); } },
  desk(g, b, w, d) { b(g, w, 0.04, d, 0, 0.71, d / 2, m.pale); legs(b, g, w, d, 0.71, 0, m.dark, 0.04); b(g, 0.55, 0.33, 0.03, 0, 0.87, 0.16, m.dark); b(g, 0.16, 0.12, 0.1, 0, 0.75, 0.16, m.dark); b(g, 0.42, 0.02, 0.14, 0, 0.75, d - 0.18, m.white); b(g, 0.44, 0.06, 0.4, 0, 0.44, d - 0.02, m.cloth); b(g, 0.44, 0.45, 0.05, 0, 0.5, d + 0.18, m.cloth); b(g, 0.06, 0.44, 0.06, 0, 0, d - 0.02, m.dark); },
  shelf(g, b, w, d) { for (const s of [-1, 1]) b(g, 0.03, 1.9, d, s * (w / 2 - 0.015), 0, d / 2, m.wood); b(g, w, 1.9, 0.02, 0, 0, 0.02, m.wood); for (let i = 0; i < 6; i++) { b(g, w - 0.04, 0.03, d - 0.02, 0, i * 0.37 + 0.02, d / 2, m.wood); if (i === 5) break; let x = -w / 2 + 0.07; for (let k = 0; x < w / 2 - 0.15 - (i % 3) * 0.18; k++) { const t = 0.03 + ((k * 7 + i * 3) % 4) * 0.012; b(g, t, 0.2 + ((k * 5 + i) % 4) * 0.025, 0.19, x + t / 2, i * 0.37 + 0.05, d / 2, m.books[(k * 3 + i) % 5], false); x += t + 0.004; } } },
  plant(g, b, w) { b(g, w * 0.6, 0.32, w * 0.6, 0, 0, w / 2, m.pot); b(g, 0.03, 0.5, 0.03, 0, 0.3, w / 2, m.wood); for (let i = 0; i < 9; i++) { const l = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13 + (i % 3) * 0.025, 0), m.leaf); l.position.set(Math.sin(i * 2.4) * 0.11, 0.62 + i * 0.065, w / 2 + Math.cos(i * 2.4) * 0.11); l.castShadow = true; g.add(l); } },
  // Sink on the left, stove with its oven on the right; wall cupboards and a hood above where there is no window.
  counter(g, b, w, d, it) {
    cupboards(g, b, w, d, w > 1.1 ? w / 2 - 0.42 : null); const hob = w / 2 - 0.42, sink = -w / 2 + Math.min(0.5, w / 4);
    b(g, 0.56, 0.012, 0.48, hob, 0.9, d / 2, m.dark); for (const x of [-1, 1]) for (const z of [-1, 1]) b(g, 0.15, 0.006, 0.15, hob + x * 0.13, 0.912, d / 2 + z * 0.11, m.stone, false);
    b(g, 0.5, 0.006, 0.4, sink, 0.9, d / 2, m.steel); b(g, 0.42, 0.004, 0.3, sink, 0.906, d / 2 + 0.02, m.stone, false); b(g, 0.03, 0.28, 0.03, sink, 0.9, 0.08, m.steel); b(g, 0.03, 0.03, 0.2, sink, 1.16, 0.16, m.steel);
    b(g, w, 0.5, 0.012, 0, 0.9, 0.006, m.splash); if (it.up) { wallCupboards(g, b, -w / 2, hob - 0.32); wallCupboards(g, b, hob + 0.32, w / 2); b(g, 0.6, 0.1, 0.46, hob, 1.55, 0.23, m.steel); b(g, 0.26, 0.55, 0.26, hob, 1.65, 0.13, m.steel); }
  },
  worktop(g, b, w, d, it) { cupboards(g, b, w, d, null); b(g, w, 0.5, 0.012, 0, 0.9, 0.006, m.splash); if (w > 1) { b(g, 0.3, 0.2, 0.2, w / 4, 0.9, 0.18, m.dark); b(g, 0.16, 0.24, 0.16, -w / 4, 0.9, 0.16, m.pot); } if (it.up) wallCupboards(g, b, -w / 2, w / 2); },
  fridge(g, b, w, d) { b(g, w, 1.85, d - 0.04, 0, 0, d / 2 - 0.02, m.steel); b(g, w - 0.02, 0.62, 0.03, 0, 1.21, d - 0.03, m.steel); b(g, w - 0.02, 1.14, 0.03, 0, 0.04, d - 0.03, m.steel); b(g, 0.03, 0.4, 0.04, -w / 2 + 0.08, 0.7, d, m.dark); },
  diningTable(g, b, w, d) { b(g, w, 0.05, d, 0, 0.7, d / 2, m.wood); legs(b, g, w, d, 0.7, 0, m.wood, 0.06); const n = w > 1.5 ? 2 : 1; for (const s of [0, 1]) for (let i = 0; i < n; i++) { const x = n === 1 ? 0 : (i - 0.5) * w * 0.5, z = s ? d + 0.12 : -0.12; b(g, 0.42, 0.05, 0.4, x, 0.43, z, m.pale); b(g, 0.42, 0.42, 0.04, x, 0.48, z + (s ? 0.2 : -0.2), m.pale); for (const a of [-1, 1]) for (const c of [-1, 1]) b(g, 0.035, 0.43, 0.035, x + a * 0.18, 0, z + c * 0.17, m.pale); } },
  toilet(g, b, w, d) {
    b(g, w, 0.42, 0.17, 0, 0.36, 0.085, m.white); b(g, 0.05, 0.015, 0.05, 0, 0.78, 0.085, m.steel); b(g, w * 0.55, 0.3, d - 0.3, 0, 0, d / 2, m.white);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.46, w * 0.34, 0.14, 24), m.white); bowl.scale.z = (d - 0.19) / (w * 0.92); bowl.position.set(0, 0.34, 0.17 + (d - 0.19) / 2); bowl.castShadow = true; g.add(bowl);
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.47, w * 0.47, 0.03, 24), m.sheet); seat.scale.z = bowl.scale.z; seat.position.set(0, 0.425, bowl.position.z); g.add(seat);
  },
  basin(g, b, w, d) { b(g, w, 0.6, d - 0.04, 0, 0.2, d / 2 - 0.02, m.pale); b(g, w + 0.02, 0.09, d, 0, 0.8, d / 2, m.white); b(g, 0.03, 0.14, 0.03, 0, 0.89, 0.08, m.steel); b(g, w * 0.8, 0.75, 0.02, 0, 1.2, 0.02, M(0xdfe9ec, 0.05, { metalness: 0.9 })); },
  shower(g, b, w, d) { b(g, w, 0.06, d, 0, 0, d / 2, m.white); b(g, w, 1.9, 0.015, 0, 0.06, d - 0.01, m.glass, false); b(g, 0.025, 1.0, 0.025, 0, 1.05, 0.05, m.steel); b(g, 0.22, 0.025, 0.22, 0, 2.03, 0.18, m.steel); },
  singleBed(g, b, w, d) { kinds.bed(g, b, w, d); },
  island(g, b, w, d) { b(g, w - 0.06, 0.86, d - 0.06, 0, 0, d / 2, m.pale); b(g, w, 0.04, d, 0, 0.86, d / 2, m.stone); },
  bath(g, b, w, d) { b(g, w, 0.16, d, 0, 0, d / 2, m.white); for (const s of [-1, 1]) { b(g, 0.08, 0.58, d, s * (w / 2 - 0.04), 0, d / 2, m.white); b(g, w, 0.58, 0.08, 0, 0, s < 0 ? 0.04 : d - 0.04, m.white); } b(g, w - 0.16, 0.02, d - 0.16, 0, 0.42, d / 2, m.glass, false); b(g, 0.04, 0.2, 0.04, 0, 0.58, 0.05, m.steel); },
  washer(g, b, w, d) { b(g, w, 0.85, d, 0, 0, d / 2, m.white); const q = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.3, w * 0.3, 0.03, 24), m.dark); q.rotation.x = Math.PI / 2; q.position.set(0, 0.42, d + 0.01); g.add(q); },
  rug(g, b, w, d) { b(g, w, 0.012, d, 0, 0, d / 2, m.rug, false); b(g, w - 0.24, 0.004, d - 0.24, 0, 0.012, d / 2, m.cushion, false); },
  bench(g, b, w, d) { for (let i = 0; i < 3; i++) b(g, w, 0.04, d / 3 - 0.02, 0, 0.42, d * (i + 0.5) / 3, m.wood); for (const y of [0.6, 0.76]) b(g, w, 0.09, 0.03, 0, y, 0.03, m.wood); for (const s of [-1, 1]) { b(g, 0.05, 0.85, 0.05, s * (w / 2 - 0.12), 0, 0.03, m.dark); b(g, 0.05, 0.42, 0.05, s * (w / 2 - 0.12), 0, d - 0.05, m.dark); } },
  tree(g, b, w) {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.045, w * 0.075, w * 0.75, 9), m.wood); trunk.position.set(0, w * 0.375, w / 2); trunk.castShadow = true; g.add(trunk);
    for (let i = 0; i < 9; i++) { const a = i * 2.4, r = i ? w * 0.24 : 0, l = new THREE.Mesh(new THREE.IcosahedronGeometry(w * (i ? 0.23 : 0.34), 1), m.leaf); l.position.set(Math.sin(a) * r, w * (0.95 + (i % 3) * 0.17), w / 2 + Math.cos(a) * r); l.castShadow = true; g.add(l); }
  },
  bush(g, b, w) { for (let i = 0; i < 7; i++) { const r = w * (i ? 0.24 : 0.36), l = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), m.leaf); l.position.set(i ? Math.sin(i * 1.05) * w * 0.26 : 0, i ? w * 0.3 : w * 0.42, i ? Math.cos(i * 1.05) * w * 0.26 : 0); l.castShadow = true; g.add(l); } },
  car(g, b, w, d) {
    b(g, w, 0.5, d, 0, 0.28, d / 2, m.paint); b(g, w * 0.86, 0.5, d * 0.5, 0, 0.78, d * 0.54, m.dark); b(g, w * 0.8, 0.05, d * 0.42, 0, 1.28, d * 0.54, m.paint);
    for (const z of [d * 0.2, d * 0.8]) for (const s of [-1, 1]) { const q = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 20), m.dark); q.rotation.z = Math.PI / 2; q.position.set(s * (w / 2 - 0.1), 0.32, z); q.castShadow = true; g.add(q); b(g, 0.02, 0.24, 0.24, s * (w / 2 + 0.015), 0.2, z, m.steel); }
    for (const s of [-1, 1]) { b(g, 0.34, 0.12, 0.03, s * (w / 2 - 0.25), 0.56, d, m.white); b(g, 0.34, 0.12, 0.03, s * (w / 2 - 0.25), 0.56, 0, m.warm); }
  },
  console(g, b, w, d) { b(g, w, 0.04, d, 0, 0.76, d / 2, m.wood); legs(b, g, w, d, 0.76, 0, m.wood, 0.035); b(g, 0.14, 0.22, 0.14, w / 4, 0.8, d / 2, m.pot); },
};
const own = new Map(), fixed = [m.steel, m.dark, m.glass, m.leaf, m.splash];
export function makeFurniture(item, box) {
  const g = new THREE.Group(); (kinds[item.kind] ?? kinds.plant)(g, box, item.w, item.d, item); if (!item.colour) return g;
  // The user's colour goes on the material that makes up most of the piece.
  const size = new Map(); g.traverse((o) => { if (!o.isMesh || fixed.includes(o.material)) return; o.geometry.computeBoundingBox(); const v = o.geometry.boundingBox.getSize(new THREE.Vector3()); size.set(o.material, (size.get(o.material) ?? 0) + v.x * v.y + v.y * v.z + v.x * v.z); });
  const main = [...size].sort((p, q) => q[1] - p[1])[0]?.[0]; if (!main) return g; const key = `${item.colour} ${main.roughness}`; if (!own.has(key)) own.set(key, M(item.colour, main.roughness)); g.traverse((o) => { if (o.material === main) o.material = own.get(key); }); return g;
}

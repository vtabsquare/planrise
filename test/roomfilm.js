// Draws what a phone would see in a made-up room, so that the video engine can be compared with the truth.
// Walls: 0 front, 1 right, 2 back, 3 left. Positions run along the plan, as in the app: from the left on front and back walls, from the front on the others.
const RAD = Math.PI / 180;
export const ROOM = { width: 5, depth: 4, height: 2.7, camera: [2.7, 1.45, 2.1], wall: [204, 196, 182], floor: [128, 88, 58], ceiling: [238, 238, 236],
  things: [{ side: 0, kind: 'window', at: 2.5, size: 1.8, low: 0.95, top: 2.15 }, { side: 2, kind: 'door', at: 1.2, size: 0.9, low: 0, top: 2.08 }, { side: 1, kind: 'poster', at: 1.5, size: 0.55, low: 1.35, top: 1.85 }], boxes: [] };
const noise = (a, b) => { const s = Math.sin(Math.floor(a) * 12.9898 + Math.floor(b) * 78.233) * 43758.5453; return s - Math.floor(s); };
function wallColour(room, side, u, y) {
  const t = room.things.find((q) => q.side === side && u >= q.at - q.size / 2 && u <= q.at + q.size / 2 && y >= q.low && y <= q.top);
  if (t?.kind === 'window') return Math.abs(u - t.at) < 0.03 ? [110, 110, 112] : y > 1.5 ? [246, 250, 252] : [222, 238, 246];
  if (t?.kind === 'door') return u > t.at + t.size / 2 - 0.12 && Math.abs(y - 1) < 0.05 ? [180, 180, 60] : [112, 70, 42];
  if (t?.kind === 'poster') return [150, 60, 60]; if (y < 0.08) return [150, 142, 130];
  const n = (noise(u * 9 + side * 50, y * 9) - 0.5) * 10 + Math.sin(u * 2.3 + side * 2) * 7; return room.wall.map((c) => c + n - side * 5);
}
export function look(room, yaw, pitch, { width: w = 240, height: h = 180, fov = 58 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4), t = Math.tan((fov * RAD) / 2), [cx, cy, cz] = room.camera, cp = Math.cos(pitch * RAD), sp = Math.sin(pitch * RAD), ca = Math.cos(yaw * RAD), sa = Math.sin(yaw * RAD);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const a = ((i + 0.5) / w * 2 - 1) * t * (w / h), b = (1 - ((j + 0.5) / h) * 2) * t, up = b * cp + sp, out = cp - b * sp, dx = a * ca + out * sa, dz = a * sa - out * ca; // front is towards -z
    let d = 1e9, c = null; const hit = (k, f) => { if (k > 1e-6 && k < d) { const v = f(cx + dx * k, cy + up * k, cz + dz * k); if (v) { d = k; c = v; } } };
    hit((0 - cz) / dz, (x, y) => wallColour(room, 0, x, y)); hit((room.width - cx) / dx, (_, y, z) => wallColour(room, 1, z, y)); hit((room.depth - cz) / dz, (x, y) => wallColour(room, 2, x, y)); hit((0 - cx) / dx, (_, y, z) => wallColour(room, 3, z, y));
    hit(-cy / up, (x, _, z) => room.floor.map((v) => v + (noise(x * 6, z * 1.2) - 0.5) * 9)); hit((room.height - cy) / up, () => room.ceiling);
    for (const q of room.boxes) for (const [axis, at] of [['x', q.x1], ['x', q.x2], ['y', q.y2], ['z', q.z1], ['z', q.z2]]) { const k = axis === 'x' ? (at - cx) / dx : axis === 'y' ? (at - cy) / up : (at - cz) / dz; hit(k, (x, y, z) => x >= q.x1 - 1e-6 && x <= q.x2 + 1e-6 && y >= 0 && y <= q.y2 + 1e-6 && z >= q.z1 - 1e-6 && z <= q.z2 + 1e-6 && [60, 84, 96].map((v) => v + (axis === 'y' ? 25 : 0))); }
    const p = 4 * (j * w + i); data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
  }
  return { width: w, height: h, data };
}
export const pitchFor = (i) => (i < 8 ? 0 : i < 16 ? 40 : i < 24 ? -40 : i === 24 ? 90 : -90);
export const views = (room, size) => Array.from({ length: 26 }, (_, i) => look(room, i < 24 ? (i % 8) * 45 : 0, pitchFor(i), size));
// Where the phone points at each moment of a guided clip: three turns at an uneven speed, then up and down.
export function aimAt(time, turn = 12) {
  const k = Math.min(2, Math.floor(time / (turn + 1))), t = Math.min(1, (time - k * (turn + 1)) / turn); if (time > 3 * (turn + 1)) return { yaw: 0, pitch: time < 3 * (turn + 1) + 2.5 ? 90 : -90 };
  return { yaw: 360 * (t + 0.035 * Math.sin(t * Math.PI * 2)), pitch: [0, 40, -40][k] };
}
export const CLIP = 44;

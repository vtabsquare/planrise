// Looks at the picture itself to tell what is drawn along a line: a wall, some marks, or nothing. Used to prove a repair
// before it is made. Colours are compared with this plan's own walls and with the floor right beside the line, so grey,
// green or faded walls and coloured floors all work.
import { median } from './detect.js';

const long = (w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
const mid = (list) => [0, 1, 2].map((i) => median(list.map((c) => c[i])));
const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function prover({ data, width: W, height: H }, plan) {
  const px = (x, y) => { const i = (Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const at = (x, y) => { // between four pixels, because walls on small pictures are only a few pixels wide
    x -= 0.5; y -= 0.5; const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = px(i, j), b = px(i + 1, j), c = px(i, j + 1), d = px(i + 1, j + 1);
    return [0, 1, 2].map((n) => (a[n] * (1 - u) + b[n] * u) * (1 - v) + (c[n] * (1 - u) + d[n] * u) * v);
  };
  const spot = (l) => { const n = long(l) || 1, ux = (l.x2 - l.x1) / n, uy = (l.y2 - l.y1) / n; return (a, b) => at(l.x1 + ux * a - uy * b, l.y1 + uy * a + ux * b); };
  // The usual colour of the walls, read away from doors and windows.
  const tones = plan.walls.flatMap((w) => {
    const see = spot(w), n = long(w), gaps = plan.openings.filter((o) => o.wall === w.id), out = [];
    for (let a = w.t; a < n - w.t; a += Math.max(2, n / 40)) if (!gaps.some((o) => Math.abs(o.pos - a) < o.width / 2 + w.t / 2)) out.push(see(a, 0)); return out;
  });
  const wall = tones.length ? mid(tones) : [0, 0, 0], spread = median(tones.map((c) => Math.hypot(...less(c, wall))));

  // What is drawn along a line of thickness t. `full`: share where the whole thickness is inked, `blank`: share with nothing,
  // `strength`: how dark it is next to a real wall, `lines`: some stroke runs all the way along.
  function look(line, t = line.t) {
    const n = long(line), see = spot(line), step = Math.max(0.5, Math.min(1, n / 40)), inner = [-0.28, -0.14, 0, 0.14, 0.28], all = [-0.5, -0.36, ...inner, 0.36, 0.5], beside = [];
    for (let a = 0; a <= n; a += step * 2) for (const b of [-2, -1.6, -1.25, 1.25, 1.6, 2]) beside.push(see(a, b * t));
    const floor = mid(beside), axis = less(wall, floor), size = dot(axis, axis); let full = 0, blank = 0, count = 0, run = 0, hole = 0, over = 0; const dark = [], uneven = [], tint = [], hits = all.map(() => 0);
    if (size < 900) return { full: 0, blank: 0, strength: 0, lines: 0, hole: n, over: 1, uneven: 1, tint: 1, known: false }; // wall and floor look alike here
    const worth = (c) => { const d = less(c, floor), v = dot(d, axis) / size; return Math.hypot(d[0] - axis[0] * v, d[1] - axis[1] * v, d[2] - axis[2] * v) > Math.sqrt(size) * 0.45 ? Math.min(v, 0.15) : v; };
    const off = (c) => { const d = less(c, floor), v = dot(d, axis) / size; return Math.hypot(d[0] - axis[0] * v, d[1] - axis[1] * v, d[2] - axis[2] * v) / (Math.sqrt(size) * Math.max(v, 0.2)); }; // a colour that is not the wall's
    for (let a = step / 2; a < n; a += step) {
      const row = all.map((b) => worth(see(a, b * t))), core = row.slice(2, 7), least = Math.min(...core); count++;
      row.forEach((v, i) => { if (Math.max(v, row[i - 1] ?? 0, row[i + 1] ?? 0) > 0.25) hits[i]++; });
      if (least > 0.18) { full++; dark.push(core.reduce((s, v) => s + v) / 5); uneven.push(Math.max(...core) - least); tint.push(Math.max(...[-0.2, 0, 0.2].map((b) => off(see(a, b * t))))); hole = Math.max(hole, run); run = 0; if (Math.max(worth(see(a, -t * 1.25)), worth(see(a, t * 1.25))) > 0.3) over++; } else run += step;
      if (Math.max(...row) < 0.2) blank++;
    }
    return { full: full / count, blank: blank / count, strength: median(dark), lines: Math.max(...hits) / count, hole: Math.max(hole, run), uneven: median(uneven), tint: median(tint), over: full ? over / full : 0, known: true };
  }
  return { at, look, wall, plain: spread < 60, W, H };
}
// Proof of a wall: inked evenly through its whole thickness from end to end, in the colour of the walls or a paler one, and
// no wider than a wall. Windows fail this: they are drawn with lines, in a tint or in another colour.
const band = (s, t) => s.known && s.full > 0.9 && s.hole < t * 0.5 && s.over < 0.4 && s.tint < 0.22;
export const provesWall = (s, t) => band(s, t) && s.strength > 0.42 && s.uneven < 0.3;
// Inked all along, but much paler than a wall or not evenly: a badly faded wall, or glass. Only the owner can tell.
export const paleBand = (s, t) => s.known && s.full > 0.9 && s.hole < t * 0.5 && s.tint < 0.22 && !provesWall(s, t);
export const provesOpen = (s) => s.known && s.blank > 0.75;
// May a wall be taken away? Only if most of its solid stretches lie where nothing is drawn, or if it doubles another wall.
export function removable(pic, plan, w) {
  const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, at = (a) => [w.x1 + ux * a, w.y1 + uy * a]; let from = 0, all = 0, empty = 0;
  const double = plan.walls.some((q) => {
    if (q.id === w.id) return false; const l = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1; if (Math.abs(((q.x2 - q.x1) * ux + (q.y2 - q.y1) * uy) / l) < 0.98) return false;
    const [a, b] = [[q.x1, q.y1], [q.x2, q.y2]].map(([x, y]) => (x - w.x1) * ux + (y - w.y1) * uy).sort((m, n) => m - n), apart = Math.abs((q.x1 - w.x1) * -uy + (q.y1 - w.y1) * ux); return apart < Math.max(w.t, q.t) * 1.5 && Math.min(b, L) - Math.max(a, 0) > L * 0.7;
  });
  if (double) return true;
  for (const o of [...plan.openings.filter((q) => q.wall === w.id).sort((p, q) => p.pos - q.pos), { pos: L, width: 0 }]) {
    const a = from + w.t * 0.6, b = Math.min(L, o.pos - o.width / 2) - w.t * 0.6; from = o.pos + o.width / 2; if (b - a < w.t) continue;
    const [x1, y1] = at(a), [x2, y2] = at(b); all += b - a; if (provesOpen(pic.look({ x1, y1, x2, y2, t: w.t }))) empty += b - a;
  }
  return all > 0 && empty > all / 2;
}

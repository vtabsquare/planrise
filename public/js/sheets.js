// Finds out whether one picture holds several floor plans, and which part belongs to each.
import { detectPlan } from './detect.js';
import { emptyPlan, findRooms, guessScale, planBounds, toMetres } from './model.js';

const real = (d) => { if (d.walls.length < 5) return null; const p = { ...emptyPlan(), walls: d.walls, openings: d.openings, stairs: d.stairs }; p.mPerPx = guessScale(p); const { rooms } = findRooms(toMetres(p)); return rooms.filter((r) => r.area > 3).length >= 2 ? planBounds(p) : null; };
const area = (b) => (b.x2 - b.x1) * (b.y2 - b.y1);

// Plans that stand close together are read as one wide house. A house always has walls running across it, so a strip
// between two long walls that no line crosses is the space between two plans. Returns where to cut, or null.
function gutter(image, d) {
  const { data, width: W } = image, all = planBounds(d), dark = (x, y) => { const i = (y * W + x) * 4; return 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2] < 170; }; let best = null;
  for (const axis of ['x', 'y']) {
    const [a1, a2, b1, b2] = axis === 'x' ? ['x1', 'x2', 'y1', 'y2'] : ['y1', 'y2', 'x1', 'x2'], lo = all[a1], hi = all[a2], span = hi - lo, high = all[b2] - all[b1], at = [];
    for (const w of d.walls) if (Math.abs(w[a1] - w[a2]) < 1) { const g = at.find((q) => Math.abs(q.at - w[a1]) < w.t); if (g) { g.len += Math.abs(w[b2] - w[b1]); g.t = Math.max(g.t, w.t); } else at.push({ at: w[a1], len: Math.abs(w[b2] - w[b1]), t: w.t }); }
    const long = at.filter((g) => g.len > high * 0.5).sort((p, q) => p.at - q.at);
    long.slice(1).forEach((q, i) => {
      const p = long[i], from = Math.ceil(p.at + p.t / 2 + 3), to = Math.floor(q.at - q.t / 2 - 3), wide = to - from; if (wide < span * 0.025 || p.at - lo < span * 0.2 || hi - q.at < span * 0.2) return;
      for (let b = Math.ceil(all[b1]); b < all[b2]; b++) { let n = 0; for (let a = from; a < to; a++) if (axis === 'x' ? dark(a, b) : dark(b, a)) n++; if (n > wide * 0.8) return; }
      if (!best || wide > best.wide) best = { axis, at: (from + to) / 2, wide };
    });
  }
  return best;
}
// Cuts a picture at every such strip. Returns the parts, each with the plan found in it, or null for a single plan.
function split(image, d, box, deep = 0) {
  const g = d.walls.length > 9 && deep < 2 ? gutter(image, d) : null; if (!g) return null;
  const { width: W, height: H } = image, sides = [{ ...box, [`${g.axis}2`]: g.at }, { ...box, [`${g.axis}1`]: g.at }].map((b) => {
    const data = new Uint8ClampedArray(image.data); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < b.x1 || x >= b.x2 || y < b.y1 || y >= b.y2) data.fill(255, (y * W + x) * 4, (y * W + x) * 4 + 4);
    const part = { data, width: W, height: H }, found = detectPlan(part), plan = real(found); return plan && { part, found, box: { ...b, plan } };
  });
  if (!sides[0] || !sides[1]) return null; const [p, q] = sides.map((s) => area(s.box.plan)); if (Math.min(p, q) < Math.max(p, q) * 0.2) return null;
  return sides.flatMap((s) => split(s.part, s.found, s.box, deep + 1) ?? [s.box]);
}
const inOrder = (p, q) => (Math.min(p.plan.y2, q.plan.y2) - Math.max(p.plan.y1, q.plan.y1) > 0 ? p.plan.x1 - q.plan.x1 : p.plan.y1 - q.plan.y1);

// image: { data, width, height }; first: what detectPlan found in it. Returns boxes in reading order, or [] for a single plan.
export function findSheets(image, first) {
  const { width: W, height: H } = image, parts = split(image, first, { x1: 0, y1: 0, x2: W, y2: H }); if (parts) return parts.sort(inOrder);
  const b = real(first); if (!b) return [];
  const found = [b], data = new Uint8ClampedArray(image.data);
  const room = () => { const x1 = Math.min(...found.map((q) => q.x1)), x2 = Math.max(...found.map((q) => q.x2)), y1 = Math.min(...found.map((q) => q.y1)), y2 = Math.max(...found.map((q) => q.y2)); return Math.max(x1 / W, 1 - x2 / W, y1 / H, 1 - y2 / H) > 0.27 || (found.length > 1 && found.length < 4); };
  while (found.length < 4 && room()) {
    // Paint the plans found so far white and look again.
    const q = found.at(-1), m = Math.max(q.x2 - q.x1, q.y2 - q.y1) * 0.04;
    for (let y = Math.max(0, Math.floor(q.y1 - m)); y < Math.min(H, q.y2 + m); y++) data.fill(255, (y * W + Math.max(0, Math.floor(q.x1 - m))) * 4, (y * W + Math.min(W, Math.ceil(q.x2 + m))) * 4);
    const next = real(detectPlan({ data, width: W, height: H })); if (!next || area(next) < area(b) * 0.2 || found.some((f) => next.x1 < f.x2 && next.x2 > f.x1 && next.y1 < f.y2 && next.y2 > f.y1)) break;
    found.push(next);
  }
  if (found.length < 2) return [];
  // Each plan gets the page around it, up to half way to its neighbours.
  return found.map((f) => {
    const box = { x1: 0, y1: 0, x2: W, y2: H };
    for (const o of found) if (o !== f) {
      const gaps = [['x2', o.x1 - f.x2, (o.x1 + f.x2) / 2], ['x1', f.x1 - o.x2, (o.x2 + f.x1) / 2], ['y2', o.y1 - f.y2, (o.y1 + f.y2) / 2], ['y1', f.y1 - o.y2, (o.y2 + f.y1) / 2]].sort((p, q) => q[1] - p[1])[0];
      box[gaps[0]] = gaps[0].endsWith('2') ? Math.min(box[gaps[0]], gaps[2]) : Math.max(box[gaps[0]], gaps[2]);
    }
    return { ...box, plan: f };
  }).sort(inOrder);
}

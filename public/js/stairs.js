// Whole stairs: one, two or more flights that are moved, resized and turned together. Works in image pixels.
import { climbs, newId } from './model.js';

const hull = (list) => ({ x1: Math.min(...list.map((f) => f.x1)), y1: Math.min(...list.map((f) => f.y1)), x2: Math.max(...list.map((f) => f.x2)), y2: Math.max(...list.map((f) => f.y2)) });
const dirOf = (f) => (f.along ? [0, f.up] : [f.up, 0]);
const footOf = (f) => (f.along ? { x: (f.x1 + f.x2) / 2, y: f.up > 0 ? f.y1 : f.y2 } : { x: f.up > 0 ? f.x1 : f.x2, y: (f.y1 + f.y2) / 2 });
const wideOf = (f) => (f.along ? f.x2 - f.x1 : f.y2 - f.y1);
const long = (box, u) => (u[0] ? box.x2 - box.x1 : box.y2 - box.y1);

// The flights that belong to the stairs with this id, in climbing order.
export const runOf = (plan, id) => { const own = plan.stairs.find((s) => s.id === id); return !own ? [] : own.out ? [own] : climbs(plan.stairs.filter((s) => !s.out)).find((r) => r.some((f) => f.id === id)) ?? []; };
// What the stairs look like: d is the way the first flight climbs, s the side the stairs turn to.
export function readStairs(run) {
  const [f, g] = run, d = dirOf(f), box = hull(run), wide = wideOf(f), shape = run.length === 1 ? 'straight' : run.length > 2 ? 'other' : f.along !== g.along ? 'l' : f.up !== g.up ? 'u' : 'other';
  if (shape === 'l') return { shape, d, s: dirOf(g), box, wide };
  const s = g && !(f.along === g.along && f.up === g.up) ? (f.along ? [Math.sign(g.x1 + g.x2 - f.x1 - f.x2) || 1, 0] : [0, Math.sign(g.y1 + g.y2 - f.y1 - f.y2) || 1]) : f.along ? [1, 0] : [0, 1];
  if (shape === 'u') { if (d[0]) box[d[0] > 0 ? 'x2' : 'x1'] += d[0] * wide; else box[d[1] > 0 ? 'y2' : 'y1'] += d[1] * wide; } // with the landing
  return { shape, d, s, box, wide };
}
// Draws stairs of a shape into a box. Gives the flights, lowest first.
export function layStairs({ shape, d, s, box, wide }) {
  const D = long(box, d), E = long(box, s), out = [];
  // A piece of the box: from a to b along u, and from c to e along v.
  const piece = (u, a, b, v, c, e, dir) => {
    const q = {}; for (const [w, p, r] of [[u, a, b], [v, c, e]]) { const k = w[0] ? 'x' : 'y', lo = box[`${k}1`], hi = box[`${k}2`]; if (w[0] + w[1] > 0) { q[`${k}1`] = lo + p; q[`${k}2`] = lo + r; } else { q[`${k}1`] = hi - r; q[`${k}2`] = hi - p; } }
    out.push({ ...q, along: dir[1] ? 1 : 0, up: dir[0] + dir[1] });
  };
  if (shape === 'l') { const w = Math.min(wide, D * 0.6, E * 0.6); piece(d, 0, D - w, s, 0, w, d); piece(s, w, E, d, D - w, D, s); }
  else if (shape === 'u') { const gap = E * 0.02, w = E / 2 - gap, l = D - Math.min(w, D * 0.5); piece(d, 0, l, s, 0, w, d); piece(d, 0, l, s, E - w, E, [-d[0], -d[1]]); }
  else piece(d, 0, D, s, 0, E, d);
  return out;
}
// Puts new flights in place of the old ones. The first keeps its id, so that it stays selected.
export function putStairs(plan, old, flights, more = {}) {
  const ids = old.map((f) => f.id), kept = plan.stairs.find((f) => f.id === ids[0]) ?? {}, start = footOf(flights[0]);
  const fresh = flights.map((f, i) => { const span = (f.along ? f.y2 - f.y1 : f.x2 - f.x1) * plan.mPerPx, { up, ...box } = f; return { id: ids[i] ?? newId('s'), ...box, steps: Math.max(1, Math.min(40, Math.round(span / 0.27))), start: { ...start }, ...(kept.down ? { down: true } : {}), ...(kept.count ? { count: kept.count } : {}), ...more }; });
  plan.stairs = plan.stairs.filter((f) => !ids.includes(f.id)).concat(fresh); return fresh[0].id;
}
const own = (plan, run) => run.map((f) => plan.stairs.find((s) => s.id === f.id)).filter(Boolean);
export function moveStairs(plan, ids, dx, dy) { for (const f of plan.stairs) if (ids.includes(f.id)) { f.x1 += dx; f.x2 += dx; f.y1 += dy; f.y2 += dy; if (f.start) f.start = { x: f.start.x + dx, y: f.start.y + dy }; } }
// Fits the stairs into a new box. Their shape and the width of L-shaped flights stay.
export function fitStairs(plan, id, box) {
  const run = runOf(plan, id), now = readStairs(run); if (run[0].out) return Object.assign(plan.stairs.find((f) => f.id === id), box);
  if (now.shape !== 'other') return putStairs(plan, run, layStairs({ ...now, box }));
  const X = (x) => box.x1 + ((x - now.box.x1) * (box.x2 - box.x1)) / (now.box.x2 - now.box.x1), Y = (y) => box.y1 + ((y - now.box.y1) * (box.y2 - box.y1)) / (now.box.y2 - now.box.y1);
  for (const f of own(plan, run)) { Object.assign(f, { x1: X(f.x1), x2: X(f.x2), y1: Y(f.y1), y2: Y(f.y2) }); if (f.start) f.start = { x: X(f.start.x), y: Y(f.start.y) }; }
}
// A quarter turn to the right, or a mirror image. The foot stays the foot.
function change(plan, id, map, swap) {
  const run = runOf(plan, id); if (!run.length) return; const { box } = readStairs(run), foot = footOf(run[0]), c = { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 }, start = map(foot, c);
  own(plan, run).forEach((f, i) => { const p = map({ x: f.x1, y: f.y1 }, c), q = map({ x: f.x2, y: f.y2 }, c), dir = map({ x: c.x + dirOf(run[i])[0], y: c.y + dirOf(run[i])[1] }, c); Object.assign(f, { x1: Math.min(p.x, q.x), x2: Math.max(p.x, q.x), y1: Math.min(p.y, q.y), y2: Math.max(p.y, q.y), along: swap ? 1 - f.along : f.along }); if (f.out) f.up = Math.sign(dir.x - c.x + dir.y - c.y); else f.start = { ...start }; });
}
export const rotateStairs = (plan, id) => change(plan, id, (p, c) => ({ x: c.x - (p.y - c.y), y: c.y + (p.x - c.x) }), true);
export function mirrorStairs(plan, id) { const run = runOf(plan, id); if (run.length) { const { s } = readStairs(run); change(plan, id, (p, c) => (s[0] ? { x: 2 * c.x - p.x, y: p.y } : { x: p.x, y: 2 * c.y - p.y }), false); } }
// Another shape of about the same length, near the same foot. fits(box) says how much of a box is free floor, 0 to 1;
// room is the box of the room it should stay in. The legs may differ in length to make it fit.
export function reshapeStairs(plan, id, shape, fits = () => 1, room = null) {
  const run = runOf(plan, id), now = readStairs(run); if (!run.length || now.shape === shape) return id;
  const w = now.wide, walk = run.reduce((t, f) => t + long(f, dirOf(f)), 0), foot = footOf(run[0]); let best = null;
  for (const part of shape === 'l' ? [0.5, 0.35, 0.65, 0.22, 0.78] : [1]) for (const less of [1, 0.85, 0.7]) for (const turn of [0, 1, 2, 3]) for (const k of [1, -1]) {
    if (shape === 'straight' && k < 0) continue; const len = walk * less, D = shape === 'l' ? len * part + w : shape === 'u' ? len / 2 + w : len, E = shape === 'l' ? len * (1 - part) + w : shape === 'u' ? (2 * w) / 0.96 : w;
    let d = now.d; for (let i = 0; i < turn; i++) d = [-d[1], d[0]]; const s = [-d[1] * k || 0, d[0] * k || 0], from = { x: foot.x - (s[0] * w) / 2, y: foot.y - (s[1] * w) / 2 }, to = { x: from.x + d[0] * D + s[0] * E, y: from.y + d[1] * D + s[1] * E };
    const box = { x1: Math.min(from.x, to.x), x2: Math.max(from.x, to.x), y1: Math.min(from.y, to.y), y2: Math.max(from.y, to.y) }; let moved = 0;
    if (room) for (const a of ['x', 'y']) { const lo = room[`${a}1`] - box[`${a}1`], hi = room[`${a}2`] - box[`${a}2`], m = lo > 0 ? lo : hi < 0 ? Math.max(hi, lo) : 0; box[`${a}1`] += m; box[`${a}2`] += m; moved += Math.abs(m); }
    const flights = layStairs({ shape, d, s, box, wide: w }), inside = Math.min(fits(box), ...flights.map(fits));
    const score = inside * 4 - turn * 0.02 - (1 - less) - Math.abs(part - 0.5) * 0.1 - (moved / walk) * 0.3 - (s[0] === now.s[0] && s[1] === now.s[1] ? 0 : 0.01); if (!best || score > best.score + 1e-9) best = { score, flights };
  }
  return putStairs(plan, run, best.flights);
}
// New stairs from a drag (foot to top) or, for a click, of a usual size around that point.
export function newStairs(plan, shape, a, b, small) {
  const k = 1 / plan.mPerPx, sx = Math.sign(b.x - a.x) || 1, sy = Math.sign(b.y - a.y) || -1, flat = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
  const usual = { straight: [1, 3.6], l: [3, 3], u: [2.1, 3.2] }[shape], tiny = !small && shape !== 'straight' && (Math.abs(b.x - a.x) < 1.6 * k || Math.abs(b.y - a.y) < 1.6 * k);
  let box = { x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x), y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y) }, d = flat && shape !== 'l' ? [sx, 0] : [0, sy], s = d[0] ? [0, sy] : [sx, 0];
  if (small || tiny) { const [w, h] = usual, c = small ? a : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; if (small) { d = [0, -1]; s = [1, 0]; } const [W, H] = d[0] ? [h, w] : [w, h]; box = { x1: c.x - (W * k) / 2, x2: c.x + (W * k) / 2, y1: c.y - (H * k) / 2, y2: c.y + (H * k) / 2 }; }
  return putStairs(plan, [], layStairs({ shape, d, s, box, wide: k }));
}
export function setWidth(plan, id, v) {
  const run = runOf(plan, id), now = readStairs(run); if (now.shape === 'other') { for (const f of own(plan, run)) { const k = f.along ? 'x' : 'y', c = (f[`${k}1`] + f[`${k}2`]) / 2; f[`${k}1`] = c - v / 2; f[`${k}2`] = c + v / 2; } return; }
  if (now.shape === 'l') return putStairs(plan, run, layStairs({ ...now, wide: v }));
  const E = now.shape === 'u' ? (2 * v) / 0.96 : v, k = now.s[0] ? 'x' : 'y', c = (now.box[`${k}1`] + now.box[`${k}2`]) / 2; fitStairs(plan, id, { ...now.box, [`${k}1`]: c - E / 2, [`${k}2`]: c + E / 2 });
}

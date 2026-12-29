// A wall that runs past several rooms is chosen, moved and removed in pieces: each piece ends where another wall meets it, so it belongs
// to the room (or the two rooms) beside it. The plan itself is only divided when a piece is really changed.
import { newId, wallLength } from './model.js';

// The pieces of a wall, as [from, to] along it.
export function piecesOf(plan, w) {
  const L = wallLength(w), k = 1 / plan.mPerPx, least = 0.3 * k; if (L < 2 * least) return [[0, L]];
  const u = [(w.x2 - w.x1) / L, (w.y2 - w.y1) / L], own = plan.openings.filter((o) => o.wall === w.id), cuts = [];
  for (const v of plan.walls) {
    if (v === w) continue; const n = w.t / 2 + v.t / 2 + 0.08 * k, [a, b] = [1, 2].map((e) => { const x = v[`x${e}`] - w.x1, y = v[`y${e}`] - w.y1; return { at: x * u[0] + y * u[1], off: y * u[0] - x * u[1] }; });
    if (Math.abs(a.off - b.off) < wallLength(v) * 0.3) continue; // it runs the same way
    const f = Math.max(0, Math.min(1, a.off / (a.off - b.off))), off = a.off + (b.off - a.off) * f, at = a.at + (b.at - a.at) * f; if (Math.abs(off) <= n) cuts.push(at);
  }
  const out = [0]; for (const c of cuts.sort((p, q) => p - q)) if (c - out.at(-1) >= least && L - c >= least && !own.some((o) => Math.abs(o.pos - c) < o.width / 2)) out.push(c);
  return out.map((v, i) => [v, out[i + 1] ?? L]);
}
export const pieceAt = (plan, w, pos) => { const l = piecesOf(plan, w); return l.find(([, b]) => pos <= b) ?? l.at(-1); };
export const stretch = (w, [a, b]) => { const L = wallLength(w) || 1, at = (d) => [w.x1 + ((w.x2 - w.x1) * d) / L, w.y1 + ((w.y2 - w.y1) * d) / L], [x1, y1] = at(a), [x2, y2] = at(b); return { ...w, x1, y1, x2, y2 }; };

// Makes a piece a wall of its own. It keeps the id; what lies before and behind it becomes new walls, with their doors and windows.
export function cutOut(plan, id, part) {
  const w = plan.walls.find((q) => q.id === id); if (!w || !part) return w; const L = wallLength(w), [a, b] = part, rest = [[0, a], [b, L]].filter(([p, q]) => q - p > 0.05 / plan.mPerPx).map((r) => ({ r, wall: { ...stretch(w, r), id: newId('w') } }));
  for (const o of plan.openings) if (o.wall === id) { const s = rest.find(({ r }) => o.pos > r[0] && o.pos < r[1]); if (s) { o.wall = s.wall.id; o.pos -= s.r[0]; } else o.pos -= a; }
  const { x1, y1, x2, y2 } = stretch(w, part); Object.assign(w, { x1, y1, x2, y2 }); plan.walls.push(...rest.map((s) => s.wall)); return w;
}
// All pieces of some walls as walls of their own, named id/0, id/1, ... for the AI, which gets the same names in its list.
export function divide(plan, ids) {
  for (const id of ids) { const w = plan.walls.find((q) => q.id === id), l = w ? piecesOf(plan, w) : []; if (l.length < 2) continue; const parts = l.map((r, i) => ({ r, wall: { ...stretch(w, r), id: `${id}/${i}` } })); plan.walls.splice(plan.walls.indexOf(w), 1, ...parts.map((p) => p.wall)); for (const o of plan.openings) if (o.wall === id) { const p = parts.find(({ r }) => o.pos <= r[1]) ?? parts.at(-1); o.wall = p.wall.id; o.pos -= p.r[0]; } }
}

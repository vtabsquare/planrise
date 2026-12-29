// Plans often leave out the line between indoors and a balcony, porch or parking space, so a lobby runs on into the
// open. The printed names tell them apart. This looks for the shortest gap that separates them and closes it.
import { CELL, findRooms, newId, planBounds, toMetres } from './model.js';

const upright = (w) => Math.abs(w.x1 - w.x2) < Math.abs(w.y1 - w.y2);
// labels: [{ x, y, out }], out: a name for somewhere outdoors. Returns the plan, changed only where that parts them.
export function closeOff(plan, labels) {
  const inside = labels.filter((l) => !l.out), outside = labels.filter((l) => l.out); if (!outside.length || !inside.length || plan.walls.length < 4) return plan;
  let now = plan; const box = planBounds(plan), k = plan.mPerPx, t = [...plan.walls].map((w) => w.t).sort((a, b) => a - b)[plan.walls.length >> 1], shut = new Set();
  const look = (p) => { const geo = toMetres(p), { grid, rooms } = findRooms(geo), at = (l) => { const q = geo.fromPlan(l.x, l.y), i = Math.floor(q.x / CELL), j = Math.floor(q.z / CELL); return i < 0 || j < 0 || i >= grid.cols || j >= grid.rows ? null : rooms.find((r) => r.id === grid.cells[j * grid.cols + i]) ?? null; }; return { rooms, at }; };
  for (let round = 0; round < 4; round++) {
    const L = look(now), away = (l) => l.x < box.x1 || l.x > box.x2 || l.y < box.y1 || l.y > box.y2;
    const bad = inside.find((l) => { if (away(l) || (now.areas ?? []).some((a) => l.x > a.x1 && l.x < a.x2 && l.y > a.y1 && l.y < a.y2)) return false; const r = L.at(l); return r ? outside.some((o) => L.at(o) === r) : outside.some((o) => !away(o) && !L.at(o)); }); if (!bad) break;
    let done = null;
    for (const c of gaps(now, t, k)) {
      const wall = { id: newId('w'), x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2, t }, next = { ...now, walls: [...now.walls, wall] }, N = look(next), r = N.at(bad);
      if (!r || r.area < 2.5 || outside.some((o) => N.at(o) === r) || N.rooms.length < L.rooms.length + 1) continue;
      const len = Math.hypot(c.x2 - c.x1, c.y2 - c.y1), first = !shut.size; shut.add(wall.id);
      next.openings = [...now.openings, { id: newId('o'), wall: wall.id, pos: len / 2, width: Math.min(len * 0.75, 1 / k), ...(first ? { type: 'door', hinge: 0, side: 1 } : { type: 'window' }) }]; done = next; break;
    }
    if (!done) break; now = done;
  }
  return now;
}
// Straight lines that could close a gap, shortest first.
export function gaps({ walls, areas = [] }, t, k) {
  const out = [], far = 3.2 / k, near = 0.6 / k;
  const ray = (x, y, dx, dy, own) => { // to the nearest wall across the way
    let best = far; for (const w of walls) if (w !== own && upright(w) === Boolean(dx)) { const [d, a, b, m] = dx ? [(w.x1 - x) * dx, Math.min(w.y1, w.y2), Math.max(w.y1, w.y2), y] : [(w.y1 - y) * dy, Math.min(w.x1, w.x2), Math.max(w.x1, w.x2), x]; if (d > near && d < best && m > a - t * 1.5 && m < b + t * 1.5) best = d; }
    // or to the end of a wall on the same line
    for (const w of walls) if (w !== own && upright(w) !== Boolean(dx)) for (const [p, q] of [[w.x1, w.y1], [w.x2, w.y2]]) { const d = dx ? (p - x) * dx : (q - y) * dy; if (d > near && d < best && Math.abs(dx ? q - y : p - x) < t) best = d; }
    if (best < far) out.push({ x1: x, y1: y, x2: x + dx * best, y2: y + dy * best, len: best });
  };
  // Where a drawn balcony or porch begins, between two walls that run on into the house.
  for (const a of areas) for (const up of [true, false]) for (const e of up ? [a.y1, a.y2] : [a.x1, a.x2]) {
    const [lo, hi] = up ? [a.x1, a.x2] : [a.y1, a.y2], at = walls.filter((w) => upright(w) === up).filter((w) => { const [p, q] = up ? [w.y1, w.y2] : [w.x1, w.x2]; return e > Math.min(p, q) + t && e < Math.max(p, q) - t; }).map((w) => (up ? w.x1 : w.y1)).filter((v) => v > lo - t * 2 && v < hi + t * 2).sort((p, q) => p - q);
    for (let i = 1; i < at.length; i++) { const len = at[i] - at[i - 1]; if (len > near && len < far * 1.5) out.push(up ? { x1: at[i - 1], x2: at[i], y1: e, y2: e, len: len * 0.98 } : { y1: at[i - 1], y2: at[i], x1: e, x2: e, len: len * 0.98 }); }
  }
  for (const w of walls) for (const [x, y, s] of [[w.x1, w.y1, -1], [w.x2, w.y2, 1]]) { const up = upright(w); for (const [dx, dy] of up ? [[0, s], [1, 0], [-1, 0]] : [[s, 0], [0, 1], [0, -1]]) ray(x, y, dx, dy, w); }
  return out.sort((p, q) => p.len - q.len);
}

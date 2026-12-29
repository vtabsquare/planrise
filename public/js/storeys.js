// Homes with several floors. Each floor has a draft of its own; the staircase joins them. An upper floor keeps in `below` what it
// must fit on: the place of the stairs and the rooms of the floor under it, measured from the corner of the stairs.
import { BACK, SIDES, arrange, drawDraft, hurry, onPlan } from './roomplan.js';
import { HEAD, exitOf, isStairs, turns } from './stairway.js';

export const FLOORS = ['Ground floor', 'First floor', 'Second floor', 'Third floor'];
const T = 0.15, flat = (side) => side === 'up' || side === 'down', r3 = (v) => Math.round(v * 1000) / 1000;
export const stairsUp = (d) => d.rooms.find((r) => r.steps === 'up'), well = (d) => d.rooms.find((r) => r.steps === 'well');

export function belowOf(low) { const r = stairsUp(low), { rects } = arrange(low), q = r && rects[r.id]; return q ? { w: r3(q.w), h: r3(q.h), climb: r.climb, exit: exitOf(r), rooms: Object.entries(rects).map(([id, p]) => ({ id, name: low.rooms.find((v) => v.id === id)?.name, ...(low.rooms.find((v) => v.id === id)?.type === 'outdoor' ? { out: true } : {}), x: r3(p.x - q.x), y: r3(p.y - q.y), w: r3(p.w), h: r3(p.h) })) } : null; }
// How much of this floor has nothing under it, from 0 to 1.
export function overhang(d, rects) {
  const s = well(d), q = s && rects[s.id]; if (!q || !d.below) return 0; let all = 0, held = 0; for (const p of Object.values(rects)) { all += p.w * p.h; for (const b of d.below.rooms) held += Math.max(0, Math.min(p.x - q.x + p.w, b.x + b.w) - Math.max(p.x - q.x, b.x)) * Math.max(0, Math.min(p.y - q.y + p.h, b.y + b.h) - Math.max(p.y - q.y, b.y)); } return Math.max(0, 1 - held / all);
}
// How many rooms of this floor hang in the air: almost nothing of them lies on the floor below.
export function hanging(d, rects) {
  const s = well(d), q = s && rects[s.id]; if (!q || !d.below) return 0; let n = 0; for (const r of d.rooms) { const p = rects[r.id]; if (!p || r === s || r.type === 'outdoor' || r.inside) continue; let held = 0; for (const b of d.below.rooms) held += Math.max(0, Math.min(p.x - q.x + p.w, b.x + b.w) - Math.max(p.x - q.x, b.x)) * Math.max(0, Math.min(p.y - q.y + p.h, b.y + b.h) - Math.max(p.y - q.y, b.y)); if (held < 0.3 * p.w * p.h) n++; } return n;
}
const worth = (d) => { const { rects, trouble } = arrange(d), l = Object.values(rects), span = (a, b) => Math.max(...l.map((q) => q[a] + q[b])) - Math.min(...l.map((q) => q[a])); return -trouble.reduce((s, t) => s + (t.kind === 'room' ? 6 : 3), 0) - 4 * overhang(d, rects) + (2 * l.reduce((s, q) => s + q.w * q.h, 0)) / (span('x', 'w') * span('y', 'h')); };

// Puts the place over the stairs at the first room of an upper floor, where the last step arrives in it. Every way is tried: the
// room lies straight on from the steps or beside their end, and becomes longer if its walls are too short for all the doors.
export function seat(draft) {
  const d = structuredClone(draft), root = d.rooms.find((r) => !r.from), { below: b } = d; if (!root || !b) return d; const was = well(d), id = was?.id ?? `r${++d.last}`, link = d.links.find((l) => l.b === id)?.id ?? `l_${id}`, { exit } = b, tall = flat(exit), size = tall ? 'h' : 'w', first = exit === 'up' || exit === 'left';
  d.rooms = d.rooms.filter((r) => r.id !== id); d.links = d.links.filter((l) => l.b !== id); if (root.grown) { root[root.grown.size] -= root.grown.by; delete root.grown; } let best = null; const all = [];
  for (const by of [0, 1.05, 1.9]) {
    for (const side of SIDES.filter((s) => s !== exit)) {
      const straight = side === BACK[exit], W = root.w + T + (size === 'w' ? by : 0), H = root.h + T + (size === 'h' ? by : 0), spots = []; if (straight && by) continue;
      if (straight) { const [room, own] = tall ? [W, b.w] : [H, b.h]; spots.push(...(room > own + 0.1 ? [0, (room - own) / 2, room - own] : [(room - own) / 2])); }
      else { const [room, own] = tall ? [H, b.h] : [W, b.w], reach = HEAD + T; if (room < reach) continue; spots.push(...(first ? [0, room - reach] : [room - own, reach - own])); }
      for (const along of new Set(spots.map(r3))) {
        const t = structuredClone(d), host = t.rooms.find((r) => !r.from); if (by) { host[size] = r3(host[size] + by); host.grown = { size, by }; }
        const r = { id, type: 'hallway', name: was?.name ?? 'Stairs', steps: 'well', climb: b.climb, from: host.id, side, along, w: r3(b.w - T), h: r3(b.h - T), sized: 'stairs', look: was?.look ?? {} }; t.rooms.splice(t.rooms.indexOf(host) + 1, 0, r); t.links.unshift({ id: link, a: host.id, b: id, how: 'open' });
        all.push({ v: hurry(() => worth(t)) - by * 0.15, t, by });
      }
    }
    if (by < 1.9 && !all.some((c) => c.v > 0)) continue; for (const c of all.sort((p, q) => q.v - p.v).slice(0, 3)) { const v = d.box ? c.v : worth(c.t) - c.by * 0.15; if (!best || v > best.v + 0.01) best = { v, t: c.t }; } if (best) break;
  }
  return best?.t ?? d;
}
// Where an upper floor lies on the lowest one, as a pair of points on the two plans: the stairs are above each other.
export function drawFloors(drafts) {
  const out = []; drafts.forEach((d, i) => {
    const now = drawDraft(d), mid = (q) => ({ x: (q.x1 + q.x2) / 2, y: (q.y1 + q.y2) / 2 }), low = out[i - 1], a = i && stairsUp(drafts[i - 1]), w = well(d); now.plan.align = null;
    if (i) { const p = a && low.rects[a.id] ? mid(onPlan(low.rects, low.rects[a.id])) : { x: 0, y: 0 }, q = w && now.rects[w.id] ? mid(onPlan(now.rects, now.rects[w.id])) : { x: 0, y: 0 }, u = low.plan.align; now.plan.align = { x: q.x, y: q.y, bx: u ? p.x - u.x + u.bx : p.x, by: u ? p.y - u.y + u.by : p.y }; } out.push(now);
  }); return out;
}
export { isStairs, turns };

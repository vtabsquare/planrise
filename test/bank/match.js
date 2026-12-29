// How much of a real home with several floors is drawn right, from 0 to 100, for the first drawing and without choosing pictures.
// Six parts count the same: how well each floor fills one rectangle and lies on the floor below, rooms on the right floor, doors on the right side, sizes (rooms and the outline of each floor), where
// rooms lie from each other, and how much of each room lies on the same room of the real plan.
import { draftsOf, reply, startTalk } from '../../public/js/roomtalk.js';
import { drawDraft } from '../../public/js/roomplan.js';
import { pair, score } from './score.js';

const FT = 0.3048, mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0), near = (a, b) => Math.min(a, b) / Math.max(a, b);
const box = (l) => { const x = Math.min(...l.map((q) => q.x)), y = Math.min(...l.map((q) => q.y)); return { x, y, w: Math.max(...l.map((q) => q.x + q.w)) - x, h: Math.max(...l.map((q) => q.y + q.h)) - y }; };
const cover = (a, b, dx, dy) => Math.max(0, Math.min(a.x + a.w, b.x + dx + b.w) - Math.max(a.x, b.x + dx)) * Math.max(0, Math.min(a.y + a.h, b.y + dy + b.h) - Math.max(a.y, b.y + dy));

export function matchDrafts(drafts, floors) {
  let real = 0, right = 0, made = 0; const shape = [], joined = [], size = [], placed = [], over = [];
  floors.forEach((truth, i) => {
    const names = Object.keys(truth.rooms), d = drafts[i]; real += names.length; if (!d) { shape.push(0); joined.push(0); size.push(0); placed.push(0); over.push(0); return; }
    const { rects } = drawDraft(d), map = pair(d, truth), s = score(d, truth), Q = Object.fromEntries(names.map((n) => { const [, x, y, w, h] = truth.rooms[n]; return [n, { x: x * FT, y: y * FT, w: w * FT, h: h * FT }]; })), hit = names.filter((n) => map.has(n)); right += hit.length; joined.push(s.joined / 100); placed.push(s.placed / 100);
    { const l = d.rooms.filter((r) => rects[r.id] && r.type !== 'outdoor').map((r) => rects[r.id]), b = box(l), w = d.rooms.find((r) => r.steps === 'well'), under = d.below?.rooms.filter((q) => !q.out); let on = 1; if (under && w) { const u = box(under), q = rects[w.id], c = { ...b, x: b.x - q.x, y: b.y - q.y }; on = cover(u, c, 0, 0) / Math.max(u.w * u.h, c.w * c.h); } shape.push((l.reduce((a, q) => a + q.w * q.h, 0) / (b.w * b.h)) * on); }
    const D = (n) => rects[map.get(n)], b = box(Object.values(rects)), t = box(Object.values(Q)), rooms = names.filter((n) => truth.rooms[n][0] !== 'storage'), alike = rooms.map((n) => { const q = D(n), v = Q[n]; return q ? Math.max(near(q.w, v.w) * near(q.h, v.h), 0) : 0; }); size.push((mean(alike) + near(b.w, t.w) * near(b.h, t.h)) / 2);
    let best = 0; const all = rooms.reduce((a, n) => a + Q[n].w * Q[n].h, 0), dx0 = [0, t.w - b.w, (t.w - b.w) / 2].map((v) => v + t.x - b.x), dy0 = [0, t.h - b.h, (t.h - b.h) / 2].map((v) => v + t.y - b.y); for (const dx of dx0) for (const dy of dy0) best = Math.max(best, rooms.reduce((a, n) => a + (D(n) ? cover(Q[n], D(n), dx, dy) : 0), 0) / all); over.push(best);
  });
  for (const d of drafts) made += d.rooms.filter((r) => r.steps !== 'well').length; const parts = { floor: (2 * right) / (real + made), shape: mean(shape), doors: mean(joined), size: mean(size), placed: mean(placed), over: mean(over) }, r = (v) => Math.round(v * 100); return { total: r(mean(Object.values(parts))), ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, r(v)])) };
}
export function match(home) { const r = reply(startTalk(), { text: home.text }); return r.understood ? matchDrafts(draftsOf(r.state).map((f) => f.draft), home.floors) : { total: 0 }; }

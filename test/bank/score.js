// How close a drawn home is to the real one, from 0 to 100. Truth: rooms { name: [type, x, y, width, depth] } in feet with the
// front door in the bottom wall, links [[from, to]], windows [[room, side]]. Four parts count the same: the right rooms, the right
// connections with the right side, where rooms lie from each other, and the walls that have windows.
import { drawDraft, shared } from '../../public/js/roomplan.js';

const FT = 0.3048, words = (n) => new Set(n.toLowerCase().split(/\W+/)), alike = (a, b) => { const p = words(a), q = words(b); return [...p].filter((w) => q.has(w)).length / Math.max(p.size, q.size); };
const mid = (q) => [q.x + q.w / 2, q.y + q.h / 2], f1 = (hit, a, b) => (a + b ? (2 * hit) / (a + b) : 1);
const sideOf = (a, b) => { const s = shared(a, b); if (s) return s.side; const [x, y] = mid(a), [u, v] = mid(b), dx = (u - x) / (a.w + b.w), dy = (v - y) / (a.h + b.h); return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'; };

// Which drawn room stands for which real one: by kind, then name and neighbours. Map: real name -> drawn id.
export function pair(draft, truth) {
  const { rects } = drawDraft(draft), rooms = draft.rooms.filter((r) => r.steps !== 'well' && rects[r.id]), real = Object.entries(truth.rooms).map(([name, [type]]) => ({ name, type })), first = draft.rooms.find((r) => !r.from);
  const linked = (id) => draft.links.filter((l) => l.how !== 'wall' && (l.a === id || l.b === id)).map((l) => (l.a === id ? l.b : l.a)), typeOf = (id) => draft.rooms.find((r) => r.id === id).type, around = (name) => truth.links.filter((l) => l.includes(name)).map((l) => truth.rooms[l[0] === name ? l[1] : l[0]][0]);
  const pairs = real.flatMap((t) => rooms.filter((r) => r.type === t.type).map((r) => { const near = linked(r.id).map(typeOf); return { t, r, v: alike(t.name, r.name) + around(t.name).filter((k) => near.includes(k)).length * 0.3 + (t.name === truth.first && r === first ? 1 : 0) }; })).sort((a, b) => b.v - a.v), map = new Map(), used = new Set();
  for (const p of pairs) if (!map.has(p.t.name) && !used.has(p.r.id)) { map.set(p.t.name, p.r.id); used.add(p.r.id); } return map;
}
export function score(draft, truth) {
  const { rects } = drawDraft(draft), known = draft.rooms.filter((r) => r.steps !== 'well'), rooms = known.filter((r) => rects[r.id]), real = Object.entries(truth.rooms).map(([name, [type, x, y, w, h]]) => ({ name, type, q: { x: x * FT, y: y * FT, w: w * FT, h: h * FT } })), first = draft.rooms.find((r) => !r.from);
  const linked = (id) => draft.links.filter((l) => l.how !== 'wall' && (l.a === id || l.b === id)).map((l) => (l.a === id ? l.b : l.a)), typeOf = (id) => draft.rooms.find((r) => r.id === id).type, around = (name) => truth.links.filter((l) => l.includes(name)).map((l) => truth.rooms[l[0] === name ? l[1] : l[0]][0]);
  const map = pair(draft, truth); const Q = Object.fromEntries(real.map((t) => [t.name, t.q])), D = (n) => rects[map.get(n)];
  let joined = 0; for (const [a, b] of truth.links) if (D(a) && D(b) && linked(map.get(a)).includes(map.get(b))) joined += sideOf(Q[a], Q[b]) === sideOf(D(a), D(b)) || truth.rooms[b][0] === 'storage' && inside(D(a), D(b)) === inside(Q[a], Q[b]) ? 1 : 0.4;
  let placed = 0, all = 0; for (let i = 0; i < real.length; i++) for (let j = i + 1; j < real.length; j++) { const [p, q] = [real[i], real[j]]; if (p.type === 'storage' || q.type === 'storage') continue; all++; const a = D(p.name), b = D(q.name); if (!a || !b) continue; const v = (m, n) => { const [x, y] = mid(m), [s, t] = mid(n), l = Math.hypot(s - x, t - y) || 1; return [(s - x) / l, (t - y) / l]; }, [x, y] = v(p.q, q.q), [s, t] = v(a, b); placed += Math.max(0, x * s + y * t); }
  const drawn = [...new Set(draft.openings.filter((o) => o.type === 'window').map((o) => `${o.room} ${o.side}`))], wanted = [...new Set(truth.windows.map(([n, side]) => `${map.get(n)} ${side}`))], parts = { rooms: f1(map.size, real.length, known.length), joined: f1(joined, truth.links.length, draft.links.filter((l) => l.how !== 'wall' && known.some((r) => r.id === l.b)).length), placed: all ? placed / all : 1, windows: f1(drawn.filter((w) => wanted.includes(w)).length, drawn.length, wanted.length) };
  return { total: Math.round((100 * (parts.rooms + parts.joined + parts.placed + parts.windows)) / 4), ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 100)])) };
}
// The wall of a bedroom that a closet lies on.
function inside(a, b) { const d = { left: Math.abs(b.x - a.x), right: Math.abs(a.x + a.w - b.x - b.w), up: Math.abs(b.y - a.y), down: Math.abs(a.y + a.h - b.y - b.h) }, thin = b.w < b.h ? ['left', 'right'] : ['up', 'down'], s = shared(a, b); return s ? s.side : thin[d[thin[0]] <= d[thin[1]] ? 0 : 1]; }

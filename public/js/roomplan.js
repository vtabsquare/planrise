// A home put together room by room. The draft holds facts ("bedroom, right of the hall, by a door"); the blueprint is
// worked out from all of them each time, so a corrected fact moves everything that depends on it.
import { cornersOf, cutOf, divideBox } from './boxplan.js';
import { emptyPlan, findRooms, toMetres } from './model.js';
import { flights, wayIn } from './stairway.js';

export const SIDES = ['up', 'right', 'down', 'left'];
export const BACK = { up: 'down', down: 'up', left: 'right', right: 'left' };
const K = 0.02, T = 0.15, PAD = 60, TOUCH = 1.05; // metres per pixel, wall, margin in pixels, least shared wall for a door
// Usual inside size (width, depth) and the least side, in metres, until the owner gives one.
export const USUAL = { hallway: [1.8, 2.6, 1], living: [4.8, 4.2, 2.8], open: [6, 4.8, 3.4], bedroom: [3.6, 3.4, 2.5], kitchen: [3, 2.8, 1.9], dining: [3.2, 3, 2.2], bathroom: [1.7, 2.3, 1.1], storage: [1.6, 1.8, 0.9], garage: [3.2, 5.4, 2.6], office: [3, 2.8, 2], outdoor: [3, 1.6, 1], other: [2.4, 2.2, 1.2] };
export const emptyDraft = () => ({ rooms: [], links: [], openings: [], front: { how: 'door', at: 0.5, width: 1 }, extras: [], keep: {}, last: 0 });
const flat = (side) => side === 'up' || side === 'down'; // whether the wall on that side runs from left to right
const r2 = (v) => Math.round(v * 1000) / 1000;
const meet = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.03 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.03;

// The wall two rooms share: { side (seen from a), at (its line), from, to }, or null.
export function shared(a, b) {
  const near = (p, q) => Math.abs(p - q) < 0.04, ys = [Math.max(a.y, b.y), Math.min(a.y + a.h, b.y + b.h)], xs = [Math.max(a.x, b.x), Math.min(a.x + a.w, b.x + b.w)];
  if (ys[1] - ys[0] > 0.2) { if (near(a.x + a.w, b.x)) return { side: 'right', at: b.x, from: ys[0], to: ys[1] }; if (near(b.x + b.w, a.x)) return { side: 'left', at: a.x, from: ys[0], to: ys[1] }; }
  if (xs[1] - xs[0] > 0.2) { if (near(a.y + a.h, b.y)) return { side: 'down', at: b.y, from: xs[0], to: xs[1] }; if (near(b.y + b.h, a.y)) return { side: 'up', at: a.y, from: xs[0], to: xs[1] }; }
  return null;
}
const doorRoom = (a, b) => { const s = shared(a, b); return s && s.to - s.from >= TOUCH - 0.02 ? s : null; };

// A closet lies inside its bedroom, along the whole wall on its side. Rooms are placed with their closets as one block, which is
// divided afterwards. Where a door already needs that wall, the closet is placed outside like any other room.
const DEEP = 0.65; let strips = new Map(); // block id -> [{ id, side, deep }], for the arrangement being worked out
function closets(draft, skip) {
  const out = new Map(), beside = new Map(); for (const c of draft.rooms) {
    if (!c.inside || !c.side) continue; const host = draft.rooms.find((r) => r.id === c.from); if (!host || skip.has(c.id) || (!host.from && c.side === 'down')) continue; if (host.from && c.side === BACK[host.side]) { if (![...beside.values()].includes(host.id) && (flat(c.side) ? host.h : host.w) > 2.4) beside.set(c.id, host.id); continue; }
    const mine = out.get(host.id) ?? [], span = flat(c.side) ? host.h : host.w, own = flat(c.side) ? c.h : c.w, deep = Math.min(c.sized ? own : Math.min(own, 0.8), span / 2); if (mine.some((v) => v.side === c.side) || draft.rooms.some((r) => r !== c && r.from === host.id && r.side === c.side) || span - deep - T < 1.8) continue;
    out.set(host.id, [...mine, { id: c.id, side: c.side, deep: deep + T }]);
  } return { strips: out, beside };
}
// On the wall with the bedroom door, the closet takes only the part that the door leaves free: { from, len } along the wall, or null.
function corner(H, P, c) {
  const e = edge(H, c.side), s = shared(H, P); if (!s) return null; const own = flat(c.side) ? c.h : c.w, deep = (c.sized ? own : Math.min(own, 0.8)) + T, L = e.to - e.from; let best = null;
  const tries = c.corner ? [[e.from + c.corner.from, c.corner.len]] : [2.5, 2.1, 1.7, 1.3].filter((v) => v < L).flatMap((v) => [[e.to - v, v], [e.from, v]]);
  for (const [from, len] of tries) { const left = Math.max(Math.min(s.to, from) - s.from, s.to - Math.max(s.from, from + len)); if (left >= TOUCH || c.corner) { best = { from, len }; break; } } if (!best) return null;
  return flat(c.side) ? { x: best.from, w: best.len, h: deep, y: c.side === 'up' ? H.y : H.y + H.h - deep } : { y: best.from, h: best.len, w: deep, x: c.side === 'left' ? H.x : H.x + H.w - deep };
}
// The part of the wall between two rooms that a closet leaves free for the door.
function clear(s, list) { let parts = [[s.from, s.to]]; for (const q of list) for (const side of SIDES) { const e = edge(q, side); if (flat(side) === flat(s.side) && Math.abs(e.at - s.at) < 0.04) parts = parts.flatMap(([a, b]) => [[a, Math.min(b, e.from)], [Math.max(a, e.to), b]].filter(([m, n]) => n > m)); } const [from, to] = parts.sort((p, q) => q[1] - q[0] - p[1] + p[0])[0] ?? [s.from, s.to]; return { ...s, from, to }; }
// The wall in which the door between two joined rooms is, seen from the first.
const seam = (rects, corners, a, b) => (corners[b] && corners[b].host === a ? { ...edge(rects[b], BACK[corners[b].side]) } : shared(rects[a], rects[b]));
function divide(rects, id, list) {
  for (const { id: c, side, deep } of list) { const q = { ...rects[id] }, s = { ...q }; if (flat(side)) { s.h = deep; q.h -= deep; if (side === 'up') q.y += deep; else s.y = q.y + q.h; } else { s.w = deep; q.w -= deep; if (side === 'left') q.x += deep; else s.x = q.x + q.w; } rects[id] = q; rects[c] = s; }
}
const trim = (id, p) => { const get = (side) => strips.get(id)?.find((v) => v.side === side)?.deep ?? 0; return p === 'x' ? [get('left'), get('right')] : [get('up'), get('down')]; };

// Every way to join room r to the room it hangs on: [{ rects, cost }]. `many` also tries smaller sizes when the full size fits.
function places(draft, rects, r, many) {
  const A = rects[r.from], byId = (id) => draft.rooms.find((q) => q.id === id), size = { w: r.w + T, h: r.h + T }, least = USUAL[r.type][2] + T, [p, len] = flat(r.side) ? ['x', 'w'] : ['y', 'h'], [o, deep] = flat(r.side) ? ['y', 'h'] : ['x', 'w'];
  const root = draft.rooms.find((q) => !q.from), out = [], others = Object.entries(rects).filter(([id]) => id !== r.from);
  const wants = draft.links.filter((l) => l.how !== 'wall' && (l.a === r.id || l.b === r.id)).map((l) => rects[l.a === r.id ? l.b : l.a]).filter((q) => q && q !== A), fixed = Number.isFinite(r.along), next = !fixed && r.next && rects[r.next.id]; // where the owner has seen it, it stays
  const [h0, h1] = trim(r.from, p), [r0, r1] = trim(r.id, p), attempt = (host, s, extra) => {
    const porch = porchOf(draft, r.from === root.id ? host : rects[root.id]); if (host !== A && (others.some(([, q]) => meet(host, q)) || (porch && meet(host, porch)))) return;
    const L = s[len], a = host[p], b = a + host[len], need = fixed ? 0.2 : Math.min(TOUCH, host[len], L), base = { ...rects, [r.from]: host }, all = [...others.map(([, q]) => q), host];
    const offs = Number.isFinite(r.along) ? [A[p] + r.along] : [...new Set([a, b - L, (a + b - L) / 2, a - L + need, b - need, ...(h0 || h1 || r0 || r1 ? [a + h0 - L + need + r1, b - h1 - need - r0, a + h0 - r0, b - h1 - L + r1] : []), ...all.flatMap((q) => [q[p], q[p] + q[len], q[p] - L, q[p] + q[len] - L])].map(r2))];
    const end = !fixed && r.spot && (flat(r.spot) !== flat(r.side)) ? r.spot : null; // "at the far end of the wall"
    for (const off of offs) {
      if (Math.min(off + L - r1, b - h1) - Math.max(off + r0, a + h0) < need - 0.01) continue; const q = { w: s.w, h: s.h }; q[p] = off; q[o] = r.side === 'up' || r.side === 'left' ? host[o] - s[deep] : host[o] + host[deep];
      if (all.some((v) => meet(q, v)) || (!fixed && porch && meet(q, porch))) continue; if (r.steps === 'up') { const e = wayIn(r, q, BACK[r.side], true); if (!e || Math.min(e.to, b) - Math.max(e.from, a) < 0.7) continue; } // the first step is at the room if (next && (r.next.dir === 'left' || r.next.dir === 'up' ? q[p] + L / 2 > next[p] + next[len] / 2 : q[p] + L / 2 < next[p] + next[len] / 2)) continue;
      const lined = [a, b].some((v) => Math.abs(v - off) < 0.03 || Math.abs(v - off - L) < 0.03);
      out.push({ rects: { ...base, [r.id]: q }, cost: extra + Math.abs(off + L / 2 - (a + b) / 2) * 0.05 + (lined ? 0 : 0.6) + (end ? Math.abs(end === 'left' || end === 'up' ? off - a : off + L - b) * 2 : 0) - wants.filter((v) => doorRoom(q, v)).length * 20 });
    }
  };
  const smaller = (k, j) => ({ w: Math.max(Math.min(least, size.w), size.w * (flat(r.side) ? k : j)), h: Math.max(Math.min(least, size.h), size.h * (flat(r.side) ? j : k)) }), squeeze = (ks) => { if (!r.sized) for (const k of ks) for (const j of [1, 0.85, 0.7]) attempt(A, smaller(k, j), (2 - k - j) * 3 + 0.5); };
  attempt(A, size, 0); if (draft.below && r.sized === 'said' && !r.steps && !fixed) { const turned = { w: size.h, h: size.w }; if (Math.abs(size.w - size.h) > 0.2) attempt(A, turned, 0.4); if (many) for (const s of [size, turned]) for (const [a, b] of [[0.92, 1], [1, 0.92], [0.92, 0.92]]) attempt(A, { w: s.w * a, h: s.h * b }, (s === turned ? 0.4 : 0) + (2 - a - b) * 10); } // "about 14 by 16 feet" says neither which way round nor to the inch
  if (out.length && !many) return out; squeeze(many ? [0.85, 0.7] : [0.9, 0.8]); if (out.length && !many) return out;
  if (!byId(r.from).sized && !Number.isFinite(r.along)) for (const g of [0.3, 0.6, 1, 1.4].map((k) => k * size[len])) for (const end of [0, 1]) { const host = { ...A, [len]: A[len] + g }; if (!end) host[p] -= g; attempt(host, size, 1 + g * 0.8); } // the room it joins grows along that wall
  if (!out.length) squeeze([0.7, 0.6, 0.5, 0.4]); return out;
}
// The ground before the front door stays free.
const porchOf = (draft, q) => (draft.front.how === 'none' ? null : { x: q.x + q.w * (draft.front.at ?? 0.5) - 0.7, y: q.y + q.h, w: 1.4, h: 1.4 });
const boxOf = (rects) => { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const k in rects) { const v = rects[k]; if (v.x < a) a = v.x; if (v.x + v.w > b) b = v.x + v.w; if (v.y < c) c = v.y; if (v.y + v.h > d) d = v.y + v.h; } return (b - a) * (d - c) * 0.06; };
// An upper floor is built around the stairs and inside the outline of the floor below: what lies outside it costs, and a room that is
// said to be above another one is drawn to it. The stairs are placed first, so both floors can be laid on each other.
function frameOf(draft) {
  const s = draft.below && draft.rooms.find((r) => r.steps === 'well'); if (!s) return null; const l = draft.below.rooms, x = Math.min(...l.map((q) => q.x)), y = Math.min(...l.map((q) => q.y)), X = Math.max(...l.map((q) => q.x + q.w)), Y = Math.max(...l.map((q) => q.y + q.h)), over = draft.rooms.filter((r) => r.over).map((r) => [r.id, l.find((q) => q.id === r.over)]).filter(([, q]) => q);
  return (rects) => { const q0 = rects[s.id]; if (!q0) return 0; let v = 0; for (const k in rects) { const q = rects[k], w = Math.min(q.x - q0.x + q.w, X) - Math.max(q.x - q0.x, x), h = Math.min(q.y - q0.y + q.h, Y) - Math.max(q.y - q0.y, y); v += q.w * q.h - Math.max(0, w) * Math.max(0, h); } for (const [id, p] of over) if (rects[id]) { const q = rects[id]; v += Math.min(3, Math.hypot(q.x - q0.x + q.w / 2 - p.x - p.w / 2, q.y - q0.y + q.h / 2 - p.y - p.h / 2)); } return v * 0.8; };
}
// Places the rooms one after another and keeps the `wide` best arrangements on the way.
function settle(draft, order, first, wide, framed = true) {
  let states = [{ rects: first, sum: 0, score: 0, lost: [] }]; const out = framed && frameOf(draft);
  for (const r of order) {
    const next = []; for (const s of states) { const ways = s.rects[r.from] ? places(draft, s.rects, r, wide > 1) : []; for (const v of ways) { const sum = s.sum + v.cost; next.push({ rects: v.rects, sum, score: sum + boxOf(v.rects) + (out ? out(v.rects) : 0) + s.lost.length * 1000, lost: s.lost }); } if (!ways.length) next.push({ ...s, score: s.score + 1000, lost: s.lost.concat(r) }); }
    states = next.sort((p, q) => p.score - q.score).slice(0, wide);
  }
  return states[0];
}
// Works out where every room lies. Returns { rects: { id: {x, y, w, h} }, trouble: [{ kind, room, other }] }.
const known = new Map(); // the last few drafts; one answer asks for the same arrangement several times
let fast = false; // a first look at many homes, without trying again for rooms that found no space
export const hurried = () => fast; let effort = 1; // how long to look for the best division of a rectangle
export function lightly(e, fn) { const was = effort; effort = e; try { return fn(); } finally { effort = was; } }
export function hurry(fn) { const was = fast; fast = true; try { return fn(); } finally { fast = was; } }
export function arrange(draft, quick = fast) {
  const key = JSON.stringify([quick, draft.box ? effort : 1, draft.rooms.map((r) => [r.id, r.type, r.from, r.side, r.w, r.h, r.sized, r.along, r.next, r.inside, r.spot, r.corner, r.steps, r.climb, r.over, r.grown, r.any]), draft.box && [draft.cut, draft.openings.filter((o) => o.told).map((o) => [o.room, o.side])], draft.links.map((l) => [l.a, l.b, l.how]), draft.front, draft.below, draft.home && [draft.home, draft.openings.map((o) => [o.room, o.side, o.type])]]); let r = known.get(key); if (!r) { r = draft.home && !(quick && draft.below) ? fitHome(draft, quick) : lay(draft, new Set(), quick); known.set(key, r); if (known.size > 120) known.delete(known.keys().next().value); } return structuredClone(r);
}
// The rooms under a roof, as one box; a balcony or a garden does not count.
const indoors = (draft, rects) => { const l = draft.rooms.filter((r) => rects[r.id] && r.type !== 'outdoor').map((r) => rects[r.id]); if (!l.length) return null; const x = Math.min(...l.map((q) => q.x)), y = Math.min(...l.map((q) => q.y)); return { x, y, w: Math.max(...l.map((q) => q.x + q.w)) - x, h: Math.max(...l.map((q) => q.y + q.h)) - y }; };
// The outside size of the drawn home in metres: { w, d }.
export function outsideOf(draft) { const b = indoors(draft, arrange(draft).rects); return b && { w: b.w + T, d: b.h + T }; }
// The owner gave the outside size of the home (draft.home). Rooms without a size of their own are made larger or smaller until
// the home has that size, and then grow into the corners that are still empty. A size the owner gave for a room stays.
function fitHome(draft, quick) {
  if (draft.box && !quick) { const r = lay(draft, new Set(), false, { w: draft.home.w - T, h: draft.home.d - T }); if (r.box) return r; }
  const W = draft.home.w - T, D = draft.home.d - T, bad = (r) => r.trouble.reduce((n, t) => n + (t.kind === 'room' ? 6 : 3), 0); let best = null, kx = 1, ky = 1;
  for (let i = 0; i < (quick ? 3 : 6); i++) {
    const d = { ...draft, rooms: draft.rooms.map((r) => (r.sized || r.steps || r.inside || r.type === 'outdoor' || (draft.below && !r.from) ? r : { ...r, w: Math.max(USUAL[r.type][2], r2(r.w * kx)), h: Math.max(USUAL[r.type][2], r2(r.h * ky)) })) };
    const r = lay(d, new Set(), quick), b = indoors(d, r.rects); if (!b) return r; const v = bad(r) + Math.abs(b.w - W) + Math.abs(b.h - D); if (!best || v < best.v - 0.01) best = { v, r, d }; if (Math.abs(b.w - W) + Math.abs(b.h - D) < 0.1) break; kx = Math.max(0.35, Math.min(4, (kx * W) / b.w)); ky = Math.max(0.35, Math.min(4, (ky * D) / b.h));
  }
  const full = lay(best.d, new Set(), quick, { w: W, h: D }); return bad(full) <= bad(best.r) ? full : best.r;
}
const GROW = { living: 3, open: 3, bedroom: 2.4, kitchen: 2.2, dining: 2.2, office: 2, garage: 1.4, other: 1.4, hallway: 1, bathroom: 0.7, storage: 0.6 };
// Rooms grow into the empty parts of a box, the main rooms first. No room covers the wall of another one that has a window in it.
function fillBox(draft, rects, loose, size, free) {
  const now = indoors(draft, rects), stairs = draft.rooms.find((r) => r.steps === 'well'), q0 = stairs && rects[stairs.id], low = q0 && draft.below?.rooms; if (!now) return;
  const box = low ? { x: q0.x + Math.min(...low.map((p) => p.x)), y: q0.y + Math.min(...low.map((p) => p.y)), w: size.w, h: size.h } : { x: now.x, y: Math.min(now.y, now.y + now.h - size.h), w: Math.max(now.w, size.w), h: Math.max(now.h, size.h) };
  const panes = draft.openings.filter((o) => o.type === 'window'), open = (l, o) => Boolean(l[o.room]) && outdoors(l, o.room, o.side).length > 0;
  for (let n = 0; n < 40; n++) {
    let best = null; for (const r of loose) if (GROW[r.type]) for (const side of SIDES) {
      const q = rects[r.id]; let by = { left: q.x - box.x, right: box.x + box.w - q.x - q.w, up: q.y - box.y, down: box.y + box.h - q.y - q.h }[side]; if (by < 0.05) continue;
      for (const [id, p] of Object.entries(rects)) if (id !== r.id) { const f = flat(side), span = f ? Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) : Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y), gap = { up: q.y - p.y - p.h, down: p.y - q.y - q.h, left: q.x - p.x - p.w, right: p.x - q.x - q.w }[side]; if (span > 0.03 && gap > -0.03) by = Math.min(by, gap); }
      if (by < 0.05) continue; const g = { ...q }; if (flat(side)) { g.h += by; if (side === 'up') g.y -= by; } else { g.w += by; if (side === 'left') g.x -= by; } if (!free(g, r.id)) continue;
      const long = Math.max(g.w, g.h) / Math.min(g.w, g.h), usual = USUAL[r.type], most = r.type === 'hallway' ? 9 : 2, large = (g.w * g.h) / ((usual[0] + T) * (usual[1] + T)); if (['bathroom', 'storage'].includes(r.type) && large > 2.2 && large * usual[0] * usual[1] > 7) continue; if (r.type === 'hallway' && Math.min(g.w, g.h) > 2.4) continue;
      const v = GROW[r.type] - Math.max(0, long - most) * 4 - Math.max(0, large - 2.2) * 0.4 + Math.min(1, (by * (flat(side) ? q.w : q.h)) / 10); if (v <= (best?.v ?? 0)) continue; const next = { ...rects, [r.id]: g }; if (panes.some((o) => open(rects, o) && !open(next, o))) continue; best = { v, id: r.id, g };
    }
    if (!best) break; rects[best.id] = best.g;
  }
}
const hash = (t) => { let a = 5381, b = 52711; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; } return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`; }, factsOf = (d) => hash(JSON.stringify([d.rooms.map((r) => [r.id, r.type, r.from, r.side, r.w, r.h, r.sized, r.next, r.spot, r.climb, r.over, r.any]), d.links.map((l) => [l.a, l.b, l.how === 'wall']), d.openings.filter((o) => o.told).map((o) => [o.room, o.side]), d.front.how === 'none', d.below, d.home]));
// The floor as one rectangle, with balconies and gardens outside it, or null if the rooms cannot lie that way.
const boxed = (draft) => { const by = Object.fromEntries(draft.rooms.map((r) => [r.id, r])), root = draft.rooms.find((r) => !r.from); if (root.type === 'outdoor' || draft.rooms.some((r) => (Number.isFinite(r.along) && r.steps !== 'well') || r.corner || (r.type !== 'outdoor' && by[r.from]?.type === 'outdoor'))) return null;
  return new Set(draft.rooms.filter((r) => r.type !== 'outdoor').map((r) => r.id)); };
// A floor with stairs, with a said size of the house or on top of another floor is always a rectangle. Another home is one if its words fit into it.
export const must = (d) => Boolean(d.below || d.home || d.rooms.some((r) => r.steps));
function asBox(draft, before, home) {
  const ids = boxed(draft); if (!ids) return null; const facts = factsOf(draft), out = draft.rooms.filter((r) => r.type === 'outdoor'), same = draft.cut?.facts === facts, had = cornersOf(draft.cut), ask = (corners, again = 0) => divideBox([{ draft }], ids, before, USUAL, { size: home, from: corners === had && !again ? draft.cut : null, again, effort: again ? 3 : same ? 0 : draft.cut?.like === false ? 0.45 : effort, corners })[0]; let r = ask(had); if (draft.below && r?.wrong && !same && draft.cut?.like !== false) for (let n = 1; n < 3 && r?.wrong; n++) r = ask(0, n); for (const c of same || draft.cut?.like === false ? [] : [0, 1, 2]) if ((!r || r.wrong) && c !== had) r = ask(c); if (!r || r.wrong || (r.cost > 18 && !must(draft) && !draft.cut)) return null; r.cut.facts = facts;
  let rects = r.rects; const lost = []; for (const q of out) { const ways = rects[q.from] ? places(draft, rects, q, false).filter((v) => [...ids].every((id) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(v.rects[id][k] - rects[id][k]) < 0.01))).sort((a, b) => a.cost - b.cost) : []; if (ways[0]) rects = ways[0].rects; else lost.push(q); } return { ...r, rects, lost };
}
function lay(draft, skip = new Set(), quick = false, home = null) {
  const root = draft.rooms.find((r) => !r.from), trouble = [], byId = Object.fromEntries(draft.rooms.map((r) => [r.id, r])); if (!root) return { rects: {}, trouble, inlaid: {}, corners: {} };
  const made = closets(draft, skip), beside = made.beside; strips = made.strips; const inlaid = Object.fromEntries([...strips].flatMap(([host, l]) => l.map((v) => [v.id, host])));
  // A room comes after the one it is joined to. Rooms in `early` come as soon as they can.
  const line = (early) => { const order = [], ready = (r) => r.from === root.id || order.some((q) => q.id === r.from); for (let left = draft.rooms.filter((r) => r !== root && !inlaid[r.id] && !beside.has(r.id)); left.length;) { const r = left.find((q) => early.has(q) && ready(q)) ?? left.find(ready); if (!r) break; order.push(r); left = left.filter((q) => q !== r); } return order; };
  const first = { [root.id]: { x: 0, y: 0, w: root.w + T, h: root.h + T } }; 
  let best = settle(draft, line(new Set()), first, 1); const box = draft.box && !quick ? asBox(draft, best.rects, home) : null; if (box) { best = { ...best, rects: box.rects, lost: box.lost }; home = null; strips = new Map(); beside.clear(); for (const k in inlaid) delete inlaid[k]; } else if (draft.below && !quick) best = settle(draft, line(new Set()), first, 16);
  for (const early = new Set(), tries = quick || box ? [] : [30, 30, 30, 60]; best.lost.length && tries.length;) { const next = settle(draft, line(early), first, tries.shift()); if (next.lost.length < best.lost.length) best = next; const n = early.size; for (const r of next.lost) for (let q = r; q && q !== root; q = byId[q.from]) early.add(q); if (early.size === n && n) break; }
  if (best.lost.length && draft.below && !box) { const next = settle(draft, line(new Set()), first, quick ? 1 : 30, false); if (next.lost.length < best.lost.length) best = next; } // a room outside the outline is better than no room
  const frame = frameOf(draft);
  // A room that was placed before its neighbours may lie better now that they are there. Rooms that others hang on stay.
  if (!box) for (const r of draft.rooms) {
    const q = best.rects[r.id]; if (!q || r === root || Number.isFinite(r.along) || draft.rooms.some((v) => v.from === r.id && best.rects[v.id])) continue; const { [r.id]: _, ...rest } = best.rects, worth = (v) => v.cost + boxOf(v.rects) + (frame ? frame(v.rects) : 0), same = (a, b) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 0.01);
    const ways = places(draft, rest, r, false).filter((v) => Object.keys(rest).every((k) => same(v.rects[k], rest[k])) && Math.abs(v.rects[r.id].w - q.w) < 0.01 && Math.abs(v.rects[r.id].h - q.h) < 0.01), now = ways.find((v) => same(v.rects[r.id], q)), top = ways.sort((a, b) => worth(a) - worth(b))[0]; if (now && top && worth(top) < worth(now) - 0.05) best = { ...best, rects: top.rects };
  }
  const rects = best.rects, all = () => Object.entries(rects), free = (q, skip) => { const porch = porchOf(draft, skip === root.id ? q : rects[root.id]); return !(porch && meet(q, porch)) && all().every(([id, p]) => id === skip || !meet(q, p)); };
  for (const r of best.lost) if (rects[r.from]) trouble.push({ kind: 'room', room: r.id, other: r.from });
  // Unmeasured rooms stretch a little to meet their neighbours, so that no slivers are left.
  const reach = (id, side, by) => { const q = { ...rects[id] }; if (flat(side)) { q.h += by; if (side === 'up') q.y -= by; } else { q.w += by; if (side === 'left') q.x -= by; } return q; };
  const gapTo = (a, b, side) => { const span = flat(side) ? Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) : Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return { span, gap: { up: a.y - b.y - b.h, down: b.y - a.y - a.h, left: a.x - b.x - b.w, right: b.x - a.x - a.w }[side] }; };
  const loose = draft.rooms.filter((r) => rects[r.id] && !r.sized && !inlaid[r.id] && !beside.has(r.id));
  if (home) fillBox(draft, rects, loose, home, free);
  for (const [id, l] of strips) if (rects[id]) divide(rects, id, l);
  const corners = {}; for (const [c, host] of beside) { if (!rects[host]) continue; const q = corner(rects[host], rects[byId[host].from], byId[c]); if (!q) return lay(draft, new Set([...skip, c]), quick, home); rects[c] = q; corners[c] = { host, side: byId[c].side }; }
  for (const l of draft.links) {
    if (l.how === 'wall' || corners[l.b] || !rects[l.a] || !rects[l.b] || doorRoom(rects[l.a], rects[l.b]) || (box && !box.lost.some((r) => r.id === l.b))) continue; let done = false;
    for (const [p, q] of [[l.a, l.b], [l.b, l.a]]) if (!done && !byId[p].sized) for (const side of SIDES) { const { span, gap } = gapTo(rects[p], rects[q], side); if (span < TOUCH || gap < -0.01 || gap > 3.5) continue; const next = reach(p, side, gap); if (free(next, p)) { rects[p] = next; done = true; break; } }
    if (!done) trouble.push({ kind: 'apart', room: l.a, other: l.b });
  }
  for (const r of loose) for (const side of SIDES) {
    let near = null; for (const [id, q] of all()) if (id !== r.id) { const { span, gap } = gapTo(rects[r.id], q, side); if (span > 0.3 && gap > 0.03 && gap < 0.7 && (!near || gap < near)) near = gap; }
    if (near) { const next = reach(r.id, side, near); if (free(next, r.id)) rects[r.id] = next; }
  }
  return { rects, trouble, inlaid, corners, ...(box ? { box: { cost: box.cost, cut: box.cut } } : {}) };
}

const edge = (q, side) => ({ side, at: { up: q.y, down: q.y + q.h, left: q.x, right: q.x + q.w }[side], from: flat(side) ? q.x : q.y, to: flat(side) ? q.x + q.w : q.y + q.h });
// The stretches of one side of a room that have open air behind them.
export function outdoors(rects, id, side) {
  const e = edge(rects[id], side); let parts = [[e.from, e.to]];
  for (const [k, q] of Object.entries(rects)) if (k !== id) { const s = shared(rects[id], q); if (s?.side === side) parts = parts.flatMap(([a, b]) => [[a, Math.min(b, s.from)], [Math.max(a, s.to), b]].filter(([m, n]) => n - m > 0.05)); }
  return parts.filter(([a, b]) => b - a > 0.6).map(([from, to]) => ({ ...e, from, to }));
}

// Closed spaces between the rooms that nobody named, if they are plain rectangles: [{ key, w, h, rect, beside: [{ id, side, along }] }].
export function gaps(draft) {
  const { rects } = arrange(draft), l = Object.entries(rects), out = [], xs = [...new Set(l.flatMap(([, q]) => [r2(q.x), r2(q.x + q.w)]))].sort((a, b) => a - b), ys = [...new Set(l.flatMap(([, q]) => [r2(q.y), r2(q.y + q.h)]))].sort((a, b) => a - b), n = xs.length - 1, m = ys.length - 1; if (n < 1) return out;
  const cell = (i, j) => { const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2; return l.some(([, q]) => x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h); }, seen = new Set();
  for (let a = 0; a < n * m; a++) {
    if (seen.has(a) || cell(a % n, Math.floor(a / n))) continue; const part = [a]; let open = false; seen.add(a);
    for (const c of part) { const i = c % n, j = (c - i) / n; for (const [u, v] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { if (u < 0 || v < 0 || u >= n || v >= m) { open = true; continue; } const k = v * n + u; if (!seen.has(k) && !cell(u, v)) { seen.add(k); part.push(k); } } }
    if (open) continue; const is = part.map((c) => c % n), js = part.map((c) => Math.floor(c / n)), i1 = Math.min(...is), i2 = Math.max(...is), j1 = Math.min(...js), j2 = Math.max(...js), rect = { x: xs[i1], y: ys[j1], w: xs[i2 + 1] - xs[i1], h: ys[j2 + 1] - ys[j1] };
    if (part.length !== (i2 - i1 + 1) * (j2 - j1 + 1) || Math.min(rect.w, rect.h) < 0.75) continue; const beside = l.map(([id, q]) => ({ id, s: shared(q, rect), q })).filter((v) => v.s).sort((p, q) => q.s.to - q.s.from - p.s.to + p.s.from).map(({ id, s, q }) => ({ id, side: s.side, along: r2(flat(s.side) ? rect.x - q.x : rect.y - q.y) }));
    out.push({ key: `gap:${beside.map((b) => b.id).sort()}`, w: r2(rect.w - T), h: r2(rect.h - T), rect, beside });
  }
  return out;
}

// Where a rectangle of the arrangement lies on the drawn plan.
// How well the rooms of a floor fit in one rectangle: the lower the better, or null if they do not.
export const boxCost = (draft) => arrange(draft).box?.cost ?? null;
// Remembers how the rectangle was divided, so that the plan stays as it is and a correction changes little.
export function keepCut(draft) { if (!draft.box) return draft; const b = arrange(draft).box; if (b) { draft.cut = b.cut; if (turnTo(draft, b.sides)) draft.cut.facts = factsOf(draft); } return draft; }
// Uses a division that was found for this very draft, and looks whether it can still be made a little better.
export function useCut(draft, cut, sides) { turnTo(draft, sides); draft.cut = cut; keepCut(draft); if (!draft.cut.facts) { draft.cut = { t: cut.t, w: cut.w, h: cut.h, facts: factsOf(draft) }; keepCut(draft); } return draft; }
// Rooms whose wall nobody named (r.any) lie at the wall where the rectangle has space for them.
export function turnTo(draft, sides = {}) { let n = 0; for (const r of draft.rooms) if (sides[r.id] && sides[r.id] !== r.side) { if (flat(sides[r.id]) !== flat(r.side)) [r.w, r.h] = [r.h, r.w]; r.side = sides[r.id]; n++; } return n; }
// The best division for each of many meanings of the same words: [{ k, cost, cut }], or null if a floor cannot be a rectangle.
export function bestBoxes(drafts) {
  const d = drafts[0].draft, ids = d.box && boxed(d); if (!ids) return null; const groups = new Map(); for (const [i, v] of drafts.entries()) { const key = JSON.stringify(v.group ?? ''); groups.set(key, [...(groups.get(key) ?? []), { ...v, i }]); }
  // Meanings that turn the whole floor are looked at one after another, so that none is left out.
  const sets = [...groups.values()].sort((a, b) => Math.min(...a.map((v) => v.bias)) - Math.min(...b.map((v) => v.bias))).slice(0, 5), each = Math.max(0.9, Math.min(2.2, 4.5 / sets.length));
  const loose = !must(d), look = (corners, some = sets, again = 0, turning = false) => some.flatMap((g) => divideBox(g, ids, hurry(() => arrange(g[0].draft)).rects, USUAL, { size: d.home && !d.below ? { w: d.home.w - T, h: d.home.d - T } : null, effort: d.below ? 4 : each * (corners ? 2 : 1.3), corners, again, lenient: again > 0, turning }).map((r) => ({ ...r, k: g[r.k].i }))).filter((r) => !r.wrong), best = new Map(), poor = () => ![...best.values()].some((r) => r.cost - (drafts[r.k].bias ?? 0) < 18);
  const add = (l) => { for (const r of l) if (!best.has(r.k) || r.cost < best.get(r.k).cost) best.set(r.k, r); };
  for (const c of loose ? [0] : [0, 1, 2]) if (c < 1 ? !d.below : !d.below && poor()) for (const r of look(c)) if (!best.has(r.k) || r.cost < best.get(r.k).cost) best.set(r.k, r);
  if (loose && poor()) return null;
  // The walls that the words name must be among the plans if they are possible at all.
  if (d.below) { add(look(0)); const near = drafts.reduce((a, b) => (b.bias < a.bias ? b : a)), like = drafts.map((v, i) => ({ ...v, i })).filter((v) => v.bias < near.bias + 6), same = (v) => JSON.stringify(v.group) === JSON.stringify(near.group); if (!like.some((v) => best.has(v.i))) for (const l of [like.filter(same), like.filter((v) => !same(v))]) if (l.length) add(look(0, [l], 1));
    // Rather a room at another wall than an uneven outside; a corner stays empty only if nothing else is possible.
    if (!best.size) add(look(0, sets.slice(0, 2), 1, true)); for (const c of [1, 2]) if (!best.size) add(look(c, sets.slice(0, 2), 1, true)); }
  return [...best.values()].sort((p, q) => p.cost - q.cost).map((r) => ({ ...r, cut: { ...r.cut, like: false } }));
}

export const onPlan = (rects, q) => { const l = Object.values(rects), X = (v) => (v - Math.min(...l.map((p) => p.x))) / K + PAD, Y = (v) => (v - Math.min(...l.map((p) => p.y))) / K + PAD; return { x1: X(q.x), y1: Y(q.y), x2: X(q.x + q.w), y2: Y(q.y + q.h) }; };

// Walls that the owner took away: draft.gone = [{ room, side, from, to, by, line }], from and to as shares of that side, by = the rooms
// behind it, line = whether a dashed line keeps the rooms apart there. If another room comes to that place, it gets its wall again.
const behind = (rects, id, side, at) => { const e = edge(rects[id], side), out = e.at + (side === 'up' || side === 'left' ? -0.3 : 0.3), [x, y] = flat(side) ? [at, out] : [out, at]; return Object.keys(rects).filter((k) => { const q = rects[k]; return k !== id && x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h; }); };
const goneNow = (draft, rects) => (draft.gone ?? []).flatMap((g) => { const q = rects[g.room]; if (!q) return []; const e = edge(q, g.side), n = e.to - e.from, v = { flat: flat(g.side), at: e.at, from: e.from + n * g.from, to: e.from + n * g.to, line: g.line }; return behind(rects, g.room, g.side, (v.from + v.to) / 2).every((k) => g.by.includes(k)) ? [v] : []; });
// The stretches of the rooms' sides without a wall in the plan. walls and splits: { flat, at, from, to }; open: rooms that are not closed.
function goneFrom(draft, now, walls, splits, open) {
  const on = (l, side, at, m) => l.some((w) => w.flat === flat(side) && Math.abs(w.at - at) < 0.2 && w.from - 0.05 < m && w.to + 0.05 > m), was = goneNow(draft, now), out = [];
  for (const [id, q] of Object.entries(now)) for (const side of SIDES) {
    const e = edge(q, side), n = e.to - e.from, ends = Object.values(now).flatMap((r) => (flat(side) ? (Math.abs(r.y - e.at) < 0.2 || Math.abs(r.y + r.h - e.at) < 0.2 || (r.y < e.at && r.y + r.h > e.at) ? [r.x, r.x + r.w] : []) : Math.abs(r.x - e.at) < 0.2 || Math.abs(r.x + r.w - e.at) < 0.2 || (r.x < e.at && r.x + r.w > e.at) ? [r.y, r.y + r.h] : [])).filter((v) => v > e.from + 0.2 && v < e.to - 0.2).sort((a, b) => a - b), cuts = [e.from, ...ends, e.to];
    for (let i = 0; i + 1 < cuts.length; i++) { const [a, b] = [cuts[i], cuts[i + 1]], m = (a + b) / 2; if (b - a < 0.25 || [0.25, 0.5, 0.75].some((s) => on(walls, side, e.at, a + (b - a) * s))) continue; const line = on(splits, side, e.at, m); if (!line && !open.has(id) && !on(was, side, e.at, m)) continue; out.push({ room: id, side, from: r2((a - e.from) / n), to: r2((b - e.from) / n), by: behind(now, id, side, m), line }); }
  }
  return out;
}

// Draws the draft: { plan, rects, trouble }. Every link, window and room keeps its id, so work done by hand can be found again.
export function drawDraft(draft) {
  const { rects, trouble, corners } = arrange(draft), plan = { ...emptyPlan(), mPerPx: K, drawn: true }, list = Object.values(rects); if (!list.length) return { plan, rects, trouble };
  const ox = Math.min(...list.map((q) => q.x)), oy = Math.min(...list.map((q) => q.y)), X = (v) => r2((v - ox) / K + PAD), Y = (v) => r2((v - oy) / K + PAD), lines = [];
  for (const q of list) for (const side of SIDES) { const e = edge(q, side); lines.push({ flat: flat(side), at: e.at, from: e.from, to: e.to }); }
  const walls = []; // edges on one line become one wall
  for (const l of lines.sort((p, q) => p.flat - q.flat || p.at - q.at || p.from - q.from)) { const w = walls.find((v) => v.flat === l.flat && Math.abs(v.at - l.at) < 0.04 && l.from <= v.to + 0.02 && l.to >= v.from - 0.02); if (w) { w.from = Math.min(w.from, l.from); w.to = Math.max(w.to, l.to); } else walls.push({ ...l }); }
  const gone = goneNow(draft, rects); for (const g of gone) for (const w of [...walls]) if (w.flat === g.flat && Math.abs(w.at - g.at) < 0.05 && w.from < g.to - 0.02 && w.to > g.from + 0.02) walls.splice(walls.indexOf(w), 1, ...[[w.from, g.from], [g.to, w.to]].filter(([a, b]) => b - a > 0.05).map(([from, to]) => ({ ...w, from, to })));
  const dashes = []; for (const g of gone) if (g.line && !dashes.some((d) => d.flat === g.flat && Math.abs(d.at - g.at) < 0.05 && d.from < g.to - 0.05 && d.to > g.from + 0.05)) dashes.push(g);
  walls.forEach((w, i) => { w.id = `w${i}`; plan.walls.push({ id: w.id, t: T / K, ...(w.flat ? { x1: X(w.from), x2: X(w.to), y1: Y(w.at), y2: Y(w.at) } : { x1: X(w.at), x2: X(w.at), y1: Y(w.from), y2: Y(w.to) }) }); });
  const taken = []; // [flat, at, from, to]
  const cut = (e, id, type, width, middle, more = {}) => {
    const w = walls.find((v) => v.flat === flat(e.side) && Math.abs(v.at - e.at) < 0.05 && v.from <= middle && v.to >= middle); if (!w) return false; if (gone.length) e = { ...e, from: Math.max(e.from, w.from), to: Math.min(e.to, w.to) }; const wide = Math.min(width, e.to - e.from - 0.2); if (wide < 0.4) return false;
    const pos = Math.max(e.from + wide / 2 + 0.1, Math.min(e.to - wide / 2 - 0.1, middle)); taken.push({ flat: w.flat, at: w.at, from: pos - wide / 2, to: pos + wide / 2 });
    plan.openings.push({ id, wall: w.id, type, pos: r2((pos - w.from) / K), width: r2(wide / K), ...(type === 'door' ? { hinge: 0, side: e.side === 'left' || e.side === 'down' ? 1 : -1 } : {}), ...more }); return true;
  };
  const place = (e, at) => e.from + (e.to - e.from) * at, root = draft.rooms.find((r) => !r.from);
  if (draft.front.how !== 'none' && rects[root.id]) { const e = edge(rects[root.id], 'down'); cut(e, 'front', draft.front.how, draft.front.width, place(e, draft.front.at), draft.front.more ?? { hinge: 0, side: -1 }); }
  const type = (id) => draft.rooms.find((r) => r.id === id).type;
  for (const l of draft.links) {
    let s = l.how !== 'wall' && rects[l.a] && rects[l.b] && seam(rects, corners, l.a, l.b); if (!s) continue; const steps = draft.rooms.find((r) => r.id === l.b && r.steps); if (steps) { const e = wayIn(steps, rects[l.b], BACK[s.side]); if (e) s = { ...s, from: Math.max(s.from, e.from), to: Math.min(s.to, e.to) }; } const near = Object.entries(corners).filter(([, v]) => v.host === l.a || v.host === l.b).map(([id]) => rects[id]), free = near.length && !corners[l.b] && l.at === undefined ? clear(s, near) : s; const small = ['bathroom', 'storage'].includes(type(l.a)) || ['bathroom', 'storage'].includes(type(l.b));
    // `lean` is where a photo shows the door in the wall of the first room, as a share of that wall.
    let at = place(free, l.at ?? 0.5); if (l.at === undefined && l.lean?.side === s.side) { const e = edge(rects[l.a], s.side); at = Math.max(free.from + 0.1, Math.min(free.to - 0.1, place(e, l.lean.at))); }
    cut(free, l.id, l.how === 'open' ? 'opening' : l.how, l.width ?? (l.how === 'open' ? Math.min(2.4, steps ? s.to - s.from - 0.2 : (s.to - s.from) * 0.8) : small ? 0.8 : 0.9), at, l.more ?? (l.how === 'door' && type(l.b) === 'outdoor' ? { hinge: 0, side: s.side === 'left' || s.side === 'down' ? -1 : 1 } : undefined)); // a balcony door opens into the home
  }
  for (const o of draft.openings.filter((v) => Number.isFinite(v.at))) if (rects[o.room]) { const e = edge(rects[o.room], o.side); cut(e, o.id, o.type, o.width, place(e, o.at), o.more); }
  for (const c of Object.keys(corners)) for (const side of SIDES) { const e = edge(rects[c], side); taken.push({ flat: flat(side), at: e.at, from: e.from - 0.1, to: e.to + 0.1 }); } // no window in the closet
  // Windows without a place of their own share the outside part of the wall.
  for (const id of Object.keys(rects)) for (const side of SIDES) {
    const mine = draft.openings.filter((o) => o.room === id && o.side === side && !Number.isFinite(o.at)); if (!mine.length) continue;
    const parts = outdoors(rects, id, side).flatMap((e) => { let bits = [[e.from + 0.15, e.to - 0.15]]; for (const t of taken) if (t.flat === flat(side) && Math.abs(t.at - e.at) < 0.05) bits = bits.flatMap(([a, b]) => [[a, Math.min(b, t.from - 0.15)], [Math.max(a, t.to + 0.15), b]].filter(([m, n]) => n > m)); return bits.map(([from, to]) => ({ ...e, from, to })); }).sort((p, q) => q.to - q.from - p.to + p.from), e = parts[0];
    if (!e || e.to - e.from < 0.6) { trouble.push({ kind: 'window', room: id, side }); continue; }
    // `lean` is the end of the wall where a photo shows the window.
    const rank = (o) => ({ start: 0, end: 2 })[o.lean] ?? 1; mine.sort((p, q) => rank(p) - rank(q)); if (rank(mine[0]) === rank(mine.at(-1)) && rank(mine[0]) !== 1 && (e.to - e.from) / 2 / mine.length > 1) { const half = (e.from + e.to) / 2; if (rank(mine[0])) e.from = half; else e.to = half; }
    mine.forEach((o, i) => { const L = (e.to - e.from) / mine.length, part = { ...e, from: e.from + L * i, to: e.from + L * (i + 1) }; cut(part, o.id, o.type, Math.min(o.width, L * 0.8), (part.from + part.to) / 2); });
  }
  for (const r of draft.rooms) if (rects[r.id]) { const q = rects[r.id]; plan.rooms.push({ id: r.id, x: X(q.x + q.w / 2), y: Y(q.y + q.h / 2), type: r.type, name: r.name, ...r.look, own: r2(q.w * q.h) }); }
  const out = (o) => { const q = { ...o }; for (const k of ['x', 'x1', 'x2']) if (k in q) q[k] = X(q[k]); for (const k of ['y', 'y1', 'y2']) if (k in q) q[k] = Y(q[k]); if (q.start) q.start = { x: X(q.start.x), y: Y(q.start.y) }; return q; };
  for (const w of draft.extras) plan.walls.push(out(w)); for (const [k, v] of Object.entries(draft.keep)) if (v) plan[k] = v.map(out); if (dashes.length) plan.splits = [...plan.splits, ...dashes.map((d, i) => ({ id: `lg${i}`, ...(d.flat ? { x1: X(d.from), x2: X(d.to), y1: Y(d.at), y2: Y(d.at) } : { x1: X(d.at), x2: X(d.at), y1: Y(d.from), y2: Y(d.to) }) }))]; for (const r of draft.rooms) if (r.steps === 'up' && !r.own && rects[r.id]) plan.stairs = [...(plan.stairs ?? []), ...flights(r, rects[r.id]).map(out)]; plan.wallHeight = draft.wallHeight ?? plan.wallHeight; plan.scaleSet = Boolean(draft.home) || draft.rooms.some((r) => r.sized);
  return { plan, rects, trouble };
}

// Takes over what the owner changed by hand on the blueprint, so that the next answer does not undo it.
export function adoptPlan(draft, plan) {
  const d = adoptRooms(draft, plan), was = draft.box && arrange(draft); if (!was?.box) return d;
  // If the rooms still fill one rectangle, it stays one: later corrections divide it again from here.
  const { rects } = arrange(d), e = structuredClone(d), stairs = e.rooms.find((r) => r.steps === 'well'), inner = Object.fromEntries(Object.entries(rects).filter(([id]) => e.rooms.find((r) => r.id === id).type !== 'outdoor')); for (const r of e.rooms) { if (r !== stairs) delete r.along; if (draft.rooms.find((q) => q.id === r.id)?.inside) r.inside = true; } e.box = true; e.cut = cutOf(inner, stairs && rects[stairs.id]); if (!e.cut) return d; if (draft.home && Math.abs(e.cut.w - was.box.cut.w) < 0.1 && Math.abs(e.cut.h - was.box.cut.h) < 0.1) e.home = draft.home; e.cut.facts = factsOf(e);
  const now = arrange(e), same = now.box && Object.entries(inner).every(([id, q]) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(now.rects[id][k] - q[k]) < 0.05)); return same ? e : d;
}
function adoptRooms(draft, plan) {
  // From here on the rooms keep the sizes they are drawn with, so a wall that was moved by hand is not evened out again.
  const d = structuredClone(draft), squared = Boolean(draft.box && arrange(draft).box), k = plan.mPerPx, { rects: before, inlaid, corners } = arrange(draft), root = d.rooms.find((r) => !r.from); delete d.home; delete d.box; delete d.cut; if (squared) for (const r of d.rooms) delete r.inside; if (!root) { return d; }
  const geo = toMetres(plan), { grid, rooms } = findRooms(geo), cell = 0.08, label = (id) => plan.rooms.find((q) => q.id === id), seen = new Map(), boxes = {};
  const bounds = [...plan.walls, ...(plan.splits ?? [])], vertical = bounds.filter((w) => Math.abs(w.x1 - w.x2) < 1).map((w) => ({ at: w.x1 * k, a: Math.min(w.y1, w.y2) * k, b: Math.max(w.y1, w.y2) * k })), level = bounds.filter((w) => Math.abs(w.y1 - w.y2) < 1).map((w) => ({ at: w.y1 * k, a: Math.min(w.x1, w.x2) * k, b: Math.max(w.x1, w.x2) * k }));
  const snap = (v, walls, mid) => { const w = walls.filter((q) => Math.abs(q.at - v) < 0.3 && q.a - 0.1 <= mid && q.b + 0.1 >= mid).sort((p, q) => Math.abs(p.at - v) - Math.abs(q.at - v))[0]; return w ? w.at : v; };
  for (const r of d.rooms) {
    const l = label(r.id); if (!l) continue; if (l.name) r.name = l.name; if (l.type) r.type = l.type; r.look = Object.fromEntries(['floor', 'wall'].filter((q) => l[q]).map((q) => [q, l[q]]));
    const p = geo.fromPlan(l.x, l.y), room = rooms.find((q) => q.id === grid.cells[Math.floor(p.z / cell) * grid.cols + Math.floor(p.x / cell)]); if (!room) continue; if (seen.has(room.id)) { seen.get(room.id).push(r.id); continue; } seen.set(room.id, [r.id]);
    let x1 = 1e9, x2 = 0, y1 = 1e9, y2 = 0; for (const c of room.cells) { const i = c % grid.cols, j = (c - i) / grid.cols; x1 = Math.min(x1, i); x2 = Math.max(x2, i + 1); y1 = Math.min(y1, j); y2 = Math.max(y2, j + 1); }
    const a = geo.toPlan(x1 * cell, y1 * cell), b = geo.toPlan(x2 * cell, y2 * cell), cx = ((a.x + b.x) / 2) * k, cy = ((a.y + b.y) / 2) * k, L = snap(a.x * k - T / 2, vertical, cy), R = snap(b.x * k + T / 2, vertical, cy), U = snap(a.y * k - T / 2, level, cx), D = snap(b.y * k + T / 2, level, cx);
    boxes[r.id] = { x: L, y: U, w: R - L, h: D - U };
  }
  for (const ids of seen.values()) if (ids.length > 1) for (const id of ids) delete boxes[id]; // the wall between them was taken away
  const base = boxes[root.id] ?? (() => { const l = label(root.id), q = before[root.id]; return l ? { x: l.x * k - q.w / 2, y: l.y * k - q.h / 2, w: q.w, h: q.h } : null; })(); if (!base) return d;
  const now = {}; for (const r of d.rooms) if (before[r.id]) now[r.id] = boxes[r.id] ? { ...boxes[r.id], x: boxes[r.id].x - base.x, y: boxes[r.id].y - base.y } : before[r.id];
  // A bedroom is measured with the closets in it, as long as they still fill its wall.
  const block = (rects, id) => Object.entries(inlaid).filter(([c, h]) => h === id && rects[c]).reduce((q, [c]) => { const s = rects[c], x = Math.min(q.x, s.x), y = Math.min(q.y, s.y); return { x, y, w: Math.max(q.x + q.w, s.x + s.w) - x, h: Math.max(q.y + q.h, s.y + s.h) - y }; }, rects[id]);
  for (const [c, h] of Object.entries(inlaid)) { const s = now[c] && now[h] && shared(now[h], now[c]), r = d.rooms.find((v) => v.id === c), f = s && flat(s.side); if (!s || s.side !== r.side || (f ? Math.abs(now[c].x - now[h].x) + Math.abs(now[c].w - now[h].w) : Math.abs(now[c].y - now[h].y) + Math.abs(now[c].h - now[h].h)) > 0.2) { delete inlaid[c]; delete r.inside; } }
  for (const r of d.rooms) {
    if (corners[r.id] && now[r.id] && now[corners[r.id].host]) { const q = now[r.id], was = before[r.id], h = now[corners[r.id].host], h0 = before[corners[r.id].host], f = flat(r.side), off = (p, k) => (f ? p.x - k.x : p.y - k.y); if (Math.abs(q.w - was.w) > 0.09 || Math.abs(q.h - was.h) > 0.09 || Math.abs(off(q, h) - off(was, h0)) > 0.09) { r.corner = { from: r2(off(q, h)), len: r2(f ? q.w : q.h) }; r.w = r2(q.w - T); r.h = r2(q.h - T); r.sized = 'hand'; } continue; }
    if (inlaid[r.id]) { const q = now[r.id], was = before[r.id]; if (Math.abs(q.w - was.w) > 0.09 || Math.abs(q.h - was.h) > 0.09) { r.w = r2(q.w - T); r.h = r2(q.h - T); if (Math.abs(flat(r.side) ? q.h - was.h : q.w - was.w) > 0.09) r.sized = 'hand'; } continue; }
    const q = now[r.id] && block(now, r.id), old = before[r.id] && block(before, r.id); if (!q || !old) continue; if (Math.abs(q.w - old.w) > 0.09 || Math.abs(q.h - old.h) > 0.09) r.sized = 'hand';
    if (squared || r.sized === 'hand' || !r.sized || (draft.below && r.sized === 'said' && !r.steps && Math.abs(old.w - r.w - T) + Math.abs(old.h - r.h - T) > 0.02)) { r.w = r2(q.w - T); r.h = r2(q.h - T); } if (r.from && now[r.from]) { const host = block(now, r.from), s = shared(host, q); if (s) r.side = s.side; r.along = r2(flat(r.side) ? q.x - host.x : q.y - host.y); }
  }
  const spot = (o) => { const w = plan.walls.find((q) => q.id === o.wall); if (!w) return null; const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, u = o.pos / L; return { x: (w.x1 + (w.x2 - w.x1) * u) * k - base.x, y: (w.y1 + (w.y2 - w.y1) * u) * k - base.y, flat: Math.abs(w.x2 - w.x1) > Math.abs(w.y2 - w.y1) }; };
  const share = (e, p) => r2(Math.max(0, Math.min(1, ((flat(e.side) ? p.x : p.y) - e.from) / (e.to - e.from)))), moreOf = (o) => (o.hinge === undefined ? undefined : { hinge: o.hinge, side: o.side }), found = new Set();
  const known = (id) => { const o = plan.openings.find((q) => q.id === id); if (o) found.add(id); return o; };
  const old = drawDraft(draft).plan.openings, was = (id) => old.some((o) => o.id === id);
  { const o = known('front'); if (o) { const p = spot(o), e = edge(now[root.id], 'down'); if (p?.flat && Math.abs(p.y - e.at) < 0.3) Object.assign(d.front, { how: o.type, at: share(e, p), width: r2(o.width * k), more: moreOf(o) }); else { d.front.how = 'none'; found.delete('front'); } } else if (was('front')) d.front.how = 'none'; }
  for (const l of d.links) {
    const o = known(l.id), s = now[l.a] && now[l.b] && seam(now, corners, l.a, l.b), together = [...seen.values()].some((v) => v.includes(l.a) && v.includes(l.b)); if (together && s) { Object.assign(l, { how: 'open', at: 0.5, width: r2(s.to - s.from - 0.2) }); continue; }
    if (!o) { if (was(l.id)) l.how = 'wall'; continue; } const p = spot(o); if (s && p && p.flat === flat(s.side) && Math.abs((p.flat ? p.y : p.x) - s.at) < 0.3 && (p.flat ? p.x : p.y) > s.from && (p.flat ? p.x : p.y) < s.to) Object.assign(l, { how: o.type === 'opening' ? 'open' : o.type, at: share(s, p), width: r2(o.width * k), more: moreOf(o) }); else { l.how = 'wall'; found.delete(l.id); }
  }
  const hosts = (p) => { for (const [id, q] of Object.entries(now)) for (const side of SIDES) { const e = edge(q, side); if (flat(side) === p.flat && Math.abs((p.flat ? p.y : p.x) - e.at) < 0.25 && (p.flat ? p.x : p.y) > e.from && (p.flat ? p.x : p.y) < e.to) return { id, e }; } return null; };
  const auto = new Map(d.openings.map((o) => [o.id, o])); d.openings = d.openings.filter((o) => !was(o.id)); // those that found no place yet stay as they are
  for (const o of plan.openings) { if (found.has(o.id)) continue; const p = spot(o), h = p && hosts(p); if (!h) continue; const kept = auto.get(o.id); d.openings = d.openings.filter((q) => q.id !== o.id).concat({ id: o.id, room: h.id, side: h.e.side, at: share(h.e, p), type: o.type, width: r2(o.width * k), more: moreOf(o), ...(kept?.count ? { count: kept.count } : {}) }); }
  const into = (o) => { const q = { ...o }; for (const n of ['x', 'x1', 'x2']) if (n in q) q[n] = q[n] * k - base.x; for (const n of ['y', 'y1', 'y2']) if (n in q) q[n] = q[n] * k - base.y; if (q.start) q.start = { x: q.start.x * k - base.x, y: q.start.y * k - base.y }; return q; };
  d.extras = plan.walls.map(into).filter((w) => { const f = Math.abs(w.y1 - w.y2) < 0.03, v = Math.abs(w.x1 - w.x2) < 0.03; if (!f && !v) return true; const at = f ? w.y1 : w.x1, a = f ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2), b = f ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2), m = (a + b) / 2; return !Object.values(now).some((q) => SIDES.some((side) => { const e = edge(q, side); return flat(side) === f && Math.abs(e.at - at) < 0.2 && m > e.from - 0.1 && m < e.to + 0.1; })); });
  const walls = new Set(d.extras.map((w) => w.id)); d.extras.forEach((w, i) => { w.id = walls.has(w.id) && /^x/.test(w.id) ? w.id : `x${d.last}_${i}`; });
  for (const key of ['stairs', 'areas', 'splits', 'furniture']) d.keep[key] = plan[key]?.length ? plan[key].map(into) : key === 'furniture' && plan[key] ? [] : null; d.wallHeight = plan.wallHeight;
  { const lines = (l) => l.map(into).flatMap((w) => (Math.abs(w.y1 - w.y2) < 0.03 ? [{ flat: true, at: w.y1, from: Math.min(w.x1, w.x2), to: Math.max(w.x1, w.x2) }] : Math.abs(w.x1 - w.x2) < 0.03 ? [{ flat: false, at: w.x1, from: Math.min(w.y1, w.y2), to: Math.max(w.y1, w.y2) }] : []));
    d.gone = goneFrom(draft, now, lines(plan.walls), lines(plan.splits ?? []), new Set(Object.keys(now).filter((id) => !boxes[id]))); const marks = goneNow(d, now); if (!d.gone.length) delete d.gone;
    if (d.keep.splits) { d.keep.splits = d.keep.splits.filter((l) => { const [q] = lines([{ ...l }].map((v) => ({ ...v, x1: (v.x1 + base.x) / k, x2: (v.x2 + base.x) / k, y1: (v.y1 + base.y) / k, y2: (v.y2 + base.y) / k }))); return !q || !marks.some((g) => g.line && g.flat === q.flat && Math.abs(g.at - q.at) < 0.2 && g.from < (q.from + q.to) / 2 && g.to > (q.from + q.to) / 2); }); if (!d.keep.splits.length) d.keep.splits = null; } }
  // The steps follow their room, until somebody changes the steps themselves.
  for (const r of d.rooms) if (r.steps === 'up' && !r.own) { const drawn = drawDraft(draft).plan.stairs.filter((f) => f.id.startsWith(`s_${r.id}`)), mine = plan.stairs.filter((f) => drawn.some((q) => q.id === f.id)), same = mine.length === drawn.length && mine.every((f) => { const q = drawn.find((v) => v.id === f.id); return ['x1', 'x2', 'y1', 'y2'].every((n) => Math.abs(f[n] - q[n]) < 3) && f.start?.x === q.start?.x && f.start?.y === q.start?.y; }); if (same) d.keep.stairs = d.keep.stairs?.filter((f) => !drawn.some((q) => q.id === f.id)) ?? null; else r.own = true; }
  return d;
}

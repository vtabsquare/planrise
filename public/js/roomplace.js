// Exact places for a home that is built one room at a time. Nothing is guessed from a whole description here: each new room is put
// at one wall of a room that is drawn already, with the size its owner gave, and stays there. What has no space is reported.
// A room keeps its place as `along`: how far it starts from the corner of the room it is entered from. drawDraft() draws exactly that.
import { BACK, SIDES, USUAL, shared } from './roomplan.js';
import { orient, wayIn } from './stairway.js';

const T = 0.15, DOOR = 0.95, NEAR = 0.42, r3 = (v) => Math.round(v * 1000) / 1000; // wall, least shared wall for a door, a measuring error that is evened out
export const AWAY = 1e6; // no place yet: settle() looks for one
export const flat = (side) => side === 'up' || side === 'down';
const axes = (side) => (flat(side) ? { p: 'x', len: 'w', o: 'y', deep: 'h' } : { p: 'y', len: 'h', o: 'x', deep: 'w' });
const over = (a, b) => ({ x: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), y: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });
const hits = (a, b) => { const v = over(a, b); return v.x > 0.03 && v.y > 0.03; };
export const boxOf = (l) => { const x = Math.min(...l.map((q) => q.x)), y = Math.min(...l.map((q) => q.y)); return { x, y, w: Math.max(...l.map((q) => q.x + q.w)) - x, h: Math.max(...l.map((q) => q.y + q.h)) - y }; };
const rootOf = (d) => d.rooms.find((r) => !r.from), byId = (d, id) => d.rooms.find((r) => r.id === id);
// Rooms after the ones they are entered from.
export function inOrder(d) { const out = [], left = new Set(d.rooms); for (let n = -1; n !== left.size;) { n = left.size; for (const r of left) if (!r.from || out.some((q) => q.id === r.from)) { out.push(r); left.delete(r); } } return out; }
const lies = (A, r, along, w = r.w + T, h = r.h + T) => { const { p, o, len, deep } = axes(r.side), q = { w, h }; q[p] = A[p] + along; q[o] = r.side === 'up' || r.side === 'left' ? A[o] - q[deep] : A[o] + A[deep]; return q; };
// Where every room lies: { id: { x, y, w, h } }, measured between the middles of the walls.
export function laid(d) { const R = {}; for (const r of inOrder(d)) R[r.id] = r.from ? lies(R[r.from], r, r.along ?? 0) : { x: 0, y: 0, w: r.w + T, h: r.h + T }; return R; }
// The outline of the floor below, seen from this floor.
export function outline(d, R = laid(d)) { const s = d.below && d.rooms.find((r) => r.steps === 'well'), q = s && R[s.id]; if (!q) return null; const l = d.below.rooms.filter((r) => !r.out); if (!l.length) return null; const b = boxOf(l); return { x: b.x + q.x, y: b.y + q.y, w: b.w, h: b.h }; }
// The ground before the front door stays free, but the door can move along the wall.
const doorstep = (d, R) => { const root = rootOf(d), q = root && R[root.id]; return !q || d.front.how === 'none' ? null : { x: q.x + q.w * d.front.at - 0.6, y: q.y + q.h, w: 1.2, h: 1.2 }; };
export function freeFront(d, R) {
  const root = rootOf(d), q = R[root.id]; if (d.front.how === 'none') return true; let parts = [[q.x, q.x + q.w]];
  for (const [id, b] of Object.entries(R)) if (id !== root.id && over({ x: q.x, y: q.y + q.h, w: q.w, h: 1.2 }, b).x > 0.03 && b.y < q.y + q.h + 1.2 && b.y + b.h > q.y + q.h + 0.03) parts = parts.flatMap(([m, n]) => [[m, Math.min(n, b.x)], [Math.max(m, b.x + b.w), n]].filter(([u, v]) => v > u));
  const now = q.x + q.w * d.front.at, half = Math.min(0.6, q.w / 2); if (parts.some(([m, n]) => m <= now - half + 0.03 && n >= now + half - 0.03)) return true; const best = parts.filter(([m, n]) => n - m >= 1.1).sort((m, n) => n[1] - n[0] - m[1] + m[0])[0]; if (!best) return false; d.front.at = r3(((best[0] + best[1]) / 2 - q.x) / q.w); return true;
}

// Every place at its wall where the room can lie: [{ along, w, h, lie, cut, loss, score }], the best first. `lie` is the end of the
// wall it lines up with. Small overlaps are measuring errors: the room is made that much smaller (`cut`). With `any`, larger cuts too.
export function ways(d, R, r, any = false) {
  const A = R[r.from], { p, len, deep, o } = axes(r.side), L = r[len] + T, D = r[deep] + T, a = A[p], b = a + A[len], root = rootOf(d), rest = Object.entries(R).filter(([id]) => id !== r.id && id !== r.from).map(([, q]) => q), low = r.type === 'outdoor' || r.over ? null : outline(d, R), step = r.from === root.id && r.side === 'down' ? null : doorstep(d, R), blocks = step ? [...rest, step] : rest;
  const least = (any === 'least' ? 1 : (USUAL[r.type] ?? USUAL.other)[2]) + T, need = Math.min(DOOR, L, A[len]), out = [], tries = [['start', a], ['end', b - L], ['middle', (a + b - L) / 2]];
  if (Number.isFinite(r.want)) tries.splice(0, 3, ['exact', a + r.want]); else for (const q of rest) for (const v of [q[p], q[p] + q[len], q[p] - L, q[p] + q[len] - L]) tries.push([null, v]); if (low && !Number.isFinite(r.want)) for (const v of [low[p], low[p] + low[len] - L]) tries.push([null, v]);
  const all = [...rest, A], now = boxOf(low ? [...all, low] : all);
  for (const [lie, off] of tries) {
    let from = off, to = off + L, dp = D; const at = () => { const q = {}; q[p] = from; q[len] = to - from; q[deep] = dp; q[o] = r.side === 'up' || r.side === 'left' ? A[o] - dp : A[o] + A[deep]; return q; };
    if (low) { from = Math.max(from, low[p]); to = Math.min(to, low[p] + low[len]); dp = Math.min(dp, { up: A[o] - low[o], left: A[o] - low[o], down: low[o] + low[deep] - A[o] - A[deep], right: low[o] + low[deep] - A[o] - A[deep] }[r.side]); if (to - from < 0.5 || dp < 0.5) continue; }
    let ok = true; for (let n = 0; ok && n < 12; n++) {
      const q = at(), k = blocks.find((v) => hits(q, v)); if (!k) break; const kf = k[p], kt = k[p] + k[len], gap = { up: A[o] - k[o] - k[deep], left: A[o] - k[o] - k[deep], down: k[o] - A[o] - A[deep], right: k[o] - A[o] - A[deep] }[r.side];
      const cuts = [[gap, (to - from) * gap, () => { dp = gap; }], [to - kt, dp * (to - kt), () => { from = kt; }], [kf - from, dp * (kf - from), () => { to = kf; }]].filter(([left]) => left > 0.5).filter(([, , go]) => { const was = [from, to, dp]; go(); const good = Math.min(to, b) - Math.max(from, a) >= Math.min(need, 0.9) - 0.01; [from, to, dp] = was; return good; }).sort((x, y) => y[1] - x[1]); if (!cuts.length) ok = false; else cuts[0][2]();
    }
    const q = ok && at(); if (!q || q.w < 0.7 || q.h < 0.7 || blocks.some((v) => hits(q, v)) || Math.min(to, b) - Math.max(from, a) < Math.min(need, to - from) - 0.02) continue; const cut = Math.max(L - (to - from), D - dp); if (!any && cut > NEAR) continue; if (any && Math.min(q.w, q.h) < Math.min(least, L, D) - 0.02) continue; if (r.steps && cut > 0.02) continue;
    if (r.steps === 'up') { const e = wayIn(r, q, BACK[r.side], true); if (!e || Math.min(e.to, b) - Math.max(e.from, a) < 0.7) continue; }
    if (r.from === root.id && r.side === 'down' && !freeFront(structuredClone({ rooms: d.rooms, front: d.front }), { ...R, [r.id]: q })) continue;
    const big = boxOf([now, q]), touch = all.reduce((n, v) => { const s = shared(q, v); return n + (s ? s.to - s.from : 0); }, 0), edge = low ? SIDES.reduce((n, side) => n + (Math.abs((side === 'up' ? q.y - low.y : side === 'left' ? q.x - low.x : side === 'down' ? low.y + low.h - q.y - q.h : low.x + low.w - q.x - q.w)) < 0.04 ? (flat(side) ? q.w : q.h) : 0), 0) : 0;
    const e = { along: r3(from - a), w: r3(q.w - T), h: r3(q.h - T), lie, cut: r3(Math.max(0, cut)), area: q.w * q.h, score: Math.max(0, cut) * 8 + (big.w * big.h - now.w * now.h) * 0.15 - (touch + edge) * 0.12 + (lie ? 0 : 0.3) + (lie === 'middle' ? 0.8 : 0) }; if (!out.some((v) => Math.abs(v.along - e.along) < 0.05 && Math.abs(v.w - e.w) + Math.abs(v.h - e.h) < 0.05)) out.push(e);
  }
  return out.sort(any ? (x, y) => y.area - x.area || x.score - y.score : (x, y) => x.score - y.score);
}
// The places that differ so much that only the owner can say which is right.
export function choices(list) { const out = []; for (const w of list) if (w.lie && !out.some((v) => v.lie === w.lie || Math.abs(v.along - w.along) < 0.6)) out.push(w); return out.length > 1 ? out : []; }
// Sizes that people give leave out the walls, so rooms that end at the same line miss it by a few inches. Such ends are lined up with the
// walls that are there. `nom` keeps the size as it was said.
const LINE = 0.27; export const nominal = (r) => (r.nom && Math.abs(r.nom[0] - r.w) < 0.3 && Math.abs(r.nom[1] - r.h) < 0.3 ? r.nom : [r.w, r.h]);
export function put(d, r, way) {
  r.nom = nominal(r).map((v) => r3(v)); if (Math.abs(way.w - r.w) > 0.3 || Math.abs(way.h - r.h) > 0.3) delete r.nom; r.w = way.w; r.h = way.h; r.along = way.along; let R = laid(d); if (!r.steps) {
    const low = r.type === 'outdoor' ? null : outline(d, R), rest = Object.entries(R).filter(([id]) => id !== r.id).map(([, q]) => q), lines = low ? [...rest, low] : rest, step = r.side === 'down' ? null : doorstep(d, R), q = { ...R[r.id] }, was = { ...q };
    for (const side of SIDES) { if (side === BACK[r.side]) continue; const [o, l] = flat(side) ? ['y', 'h'] : ['x', 'w'], far = side === 'down' || side === 'right', now = far ? q[o] + q[l] : q[o], to = lines.flatMap((v) => [v[o], v[o] + v[l]]).filter((v) => Math.abs(v - now) < LINE).sort((x, y) => Math.abs(x - now) - Math.abs(y - now))[0]; if (to === undefined || Math.abs(to - now) < 0.005) continue; const g = { ...q }; if (far) g[l] += to - now; else { g[o] = to; g[l] += now - to; }
      // Lined up at both ends, a room in the middle of a wall would lose a whole foot: then one end is lined up and the room keeps its size.
      if (Math.abs(g[l] - was[l]) > LINE) { Object.assign(g, q); if (!far) g[o] += q[l] - was[l]; g[l] = was[l]; } if (g[l] < 0.8 || rest.some((v) => hits(g, v)) || (step && hits(g, step))) continue; Object.assign(q, g); }
    const A = R[r.from], { p } = axes(r.side); r.w = r3(q.w - T); r.h = r3(q.h - T); r.along = r3(q[p] - A[p]); R = laid(d);
  } freeFront(d, R); return R;
}
// The wall is taken by rooms that were drawn before: they move along it, so that the new room gets a part of the wall too. Every order is
// tried. Returns [{ along: { id: along }, score }] with the new room as `new`, the best first.
export function shifts(d, r) {
  const R = laid(d), A = R[r.from]; if (!A || r.steps) return []; const { p, len } = axes(r.side), a = A[p], b = a + A[len], L = r[len] + T, near = d.rooms.filter((q) => q.from === r.from && q.side === r.side && !q.steps).sort((x, y) => R[x.id][p] - R[y.id][p]), out = []; if (!near.length || near.length > 3) return out;
  for (let k = 0; k <= near.length; k++) {
    const line = [...near.slice(0, k).map((q) => [q.id, R[q.id][len], R[q.id][p]]), ['new', L], ...near.slice(k).map((q) => [q.id, R[q.id][len], R[q.id][p]])], sum = line.reduce((n, v) => n + v[1], 0), first = line[0][1], last = line.at(-1)[1], starts = [a, b - sum, (a + b - sum) / 2, a + DOOR - first, b - DOOR - sum + last, ...(k ? [line[0][2]] : []), ...(k < near.length ? [line.at(-1)[2] + last - sum] : [])];
    for (const s of starts) { const t = structuredClone(d), along = {}; let v = s; for (const [id, l] of line) { along[id] = r3(v - a); v += l; } for (const q of near) t.rooms.find((x) => x.id === q.id).along = along[q.id]; const { lost, moved } = settle(t); if (lost.length || moved.length || near.some((q) => Math.abs(t.rooms.find((x) => x.id === q.id).along - along[q.id]) > 0.01) ) continue; const x = { ...r, id: 'new', want: along.new }, w = ways(t, laid(t), x)[0]; if (!w) continue; delete x.want; t.rooms.push(x); put(t, x, w); const box = boxOf(Object.values(laid(t))), go = near.reduce((n, q) => n + Math.abs(R[q.id][p] - a - along[q.id]), 0); if (!out.some((o) => Math.abs(o.along.new - along.new) + Math.abs(o.along[near[0].id] - along[near[0].id]) < 0.6)) out.push({ along, way: w, score: box.w * box.h * 0.15 + go * 0.2 }); }
  } return out.sort((x, y) => x.score - y.score);
}
// Two rooms on the same side of a room, as one clean block: their outer ends meet the ends of that room and their backs lie in one line,
// as far as the sizes allow. Sizes that the owner gave stay (up to a hand's width); guessed sizes give way. With `hall`, a small hallway
// lies in front of the new room, and both rooms are entered from it. Returns [{ order, size: { id: { from, side, w, h, along } }, score }],
// with the new room as `new` and the hallway as `hall`, the best first.
const HALL = 1.2 + T;
export function blocks(d, r, o, hall = false) {
  // Width and depth are easily mixed up, so a size that was given is tried the other way round too, if the block closes that way.
  const l = block(d, r, o, hall), turned = r.sized === 'said' && Math.abs(r.w - r.h) > 0.3 ? block(d, { ...r, w: r.h, h: r.w }, o, hall).filter((v) => v.fit) : []; return (l.some((v) => v.fit) ? [...l, ...turned] : [...turned, ...l]).sort((x, y) => Number(Boolean(y.fit)) - Number(Boolean(x.fit)) || x.score - y.score);
}
function block(d, r, o, hall) {
  const R = laid(d), A = R[r.from], K = R[o.id], { p, len, deep, o: q } = axes(r.side), give = (v, to, room) => (to > 0.9 && (Math.abs(to - v) <= 0.46 || (room.sized !== 'said' && to / v > 0.6 && to / v < 1.5)) ? to : v), out = [], back = r.side === 'up' || r.side === 'left';
  let rl = r[len] + T, rd = r[deep] + T, kl = K[len], kd = K[deep], hd = 0; const wall = A[len];
  if (hall) { hd = kd - rd; if (hd < 1.05 || hd > 2.6) { hd = HALL; rd = give(rd, kd - hd, r); if (rd !== kd - hd) kd = give(kd, hd + rd, o); } } else { rd = give(rd, kd, r); if (rd !== kd) kd = give(kd, rd, o); }
  const free = wall - rl - kl; if (Math.abs(free) > 0.01) { const l = give(kl, kl + free, o); if (l !== kl) kl = l; else rl = give(rl, rl + free, r); } if (hall && rl < 1.05) { kl -= 1.05 - rl; rl = 1.05; }
  for (const order of ['start', 'end']) for (const at of [0, wall - rl - kl, order === 'start' ? K[p] - A[p] - rl : K[p] - A[p]]) {
    const ra = order === 'start' ? at : at + kl, ka = order === 'start' ? at + rl : at, dims = (l, dp) => ({ [len]: r3(l - T), [deep]: r3(dp - T) }), size = {}; if (out.some((v) => v.order === order && Math.abs(v.at - at) < 0.3)) continue;
    if (hall) { const side = p === 'x' ? (order === 'start' ? 'right' : 'left') : order === 'start' ? 'down' : 'up'; size.hall = { from: r.from, side: r.side, along: r3(ra), ...dims(rl, hd) }; size.new = { from: 'hall', side: r.side, along: 0, ...dims(rl, rd) }; size[o.id] = { from: 'hall', side, along: r3(back ? hd - kd : 0), ...dims(kl, kd) }; }
    else { size.new = { from: r.from, side: r.side, along: r3(ra), ...dims(rl, rd) }; size[o.id] = { from: r.from, side: r.side, along: r3(ka), ...dims(kl, kd) }; }
    const t = structuredClone(d); if (hall) t.rooms.push({ id: 'hall', type: 'hallway', name: 'Hallway', sized: 'about', look: {} }); t.rooms.push({ ...r, id: 'new' }); for (const [id, v] of Object.entries(size)) { const x = byId(t, id); Object.assign(x, v); delete x.lie; delete x.nom; } t.rooms = inOrder(t); if (t.rooms.length !== d.rooms.length + (hall ? 2 : 1)) continue;
    const was = JSON.stringify(t.rooms.map((v) => [v.id, v.along, v.w, v.h])), { lost, moved } = settle(t); if (lost.length || moved.length || JSON.stringify(t.rooms.map((v) => [v.id, v.along, v.w, v.h])) !== was) continue;
    const L = Object.values(laid(t)), box = boxOf(L); out.push({ order, at, size, fit: Math.abs(wall - rl - kl) < 0.02, score: (box.w * box.h - L.reduce((n, v) => n + v.w * v.h, 0)) * 0.15 + Math.abs(ka + A[p] - K[p]) * 0.1 });
  } return out.sort((x, y) => x.score - y.score);
}
// Tries the stairs the other way round if the first step cannot be reached.
export function stairWays(d, R, r, any) { const l = ways(d, R, r, any); if (l.length || r.steps !== 'up') return l; const was = r.climb; r.climb = BACK[was]; const m = ways(d, R, r, any); if (!m.length) r.climb = was; return m; }

// After a change: rooms that still lie well stay; the others find a new place at the same wall. Returns { lost, moved } with rooms.
export function settle(d, touched = new Set()) {
  const R = {}, lost = [], moved = [], gone = new Set();
  for (const r of inOrder(d)) {
    if (!r.from) { R[r.id] = { x: 0, y: 0, w: r.w + T, h: r.h + T }; continue; } if (gone.has(r.from)) { gone.add(r.id); lost.push(r); continue; }
    const A = R[r.from], { p, len } = axes(r.side), q = lies(A, r, r.along ?? 0), part = Math.min(q[p] + q[len], A[p] + A[len]) - Math.max(q[p], A[p]), low = r.type === 'outdoor' || r.over || r.steps === 'well' ? null : outline(d, R), step = r.from === rootOf(d).id && r.side === 'down' ? null : doorstep(d, R);
    const e = r.steps === 'up' && wayIn(r, q, BACK[r.side], true), good = part >= Math.min(0.9, q[len], A[len]) - 0.02 && !Object.entries(R).some(([, v]) => hits(q, v)) && !(step && hits(q, step)) && !(low && (q.x < low.x - 0.04 || q.y < low.y - 0.04 || q.x + q.w > low.x + low.w + 0.04 || q.y + q.h > low.y + low.h + 0.04)) && !(r.steps === 'up' && (!e || Math.min(e.to, A[p] + A[len]) - Math.max(e.from, A[p]) < 0.7));
    if (good && !(touched.has(r.from) && r.lie && r.lie !== 'start')) { R[r.id] = q; continue; } if (r.steps === 'well') { gone.add(r.id); lost.push(r); continue; }
    const l = stairWays(d, R, r), w = l.find((v) => v.lie && v.lie === r.lie) ?? l[0]; if (!w) { if (good) { R[r.id] = q; continue; } gone.add(r.id); lost.push(r); continue; } r.w = w.w; r.h = w.h; r.along = w.along; R[r.id] = lies(A, r, r.along); if (!good) moved.push(r);
  }
  if (!lost.length && !freeFront(d, R)) lost.push(rootOf(d)); return { lost, moved };
}
// Writes places back into the facts of the rooms.
export function keep(d, R) { for (const r of d.rooms) { const q = R[r.id]; r.w = r3(q.w - T); r.h = r3(q.h - T); if (r.from) { const { p } = axes(r.side); r.along = r3(q[p] - R[r.from][p]); } } return d; }
// Turns a room and everything behind it, so that left stays left as you walk in.
export function turnTo(d, r, side) {
  const k = (SIDES.indexOf(side) - SIDES.indexOf(r.side) + 4) % 4, all = [r]; for (const q of all) all.push(...d.rooms.filter((v) => v.from === q.id)); const to = (s) => SIDES[(SIDES.indexOf(s) + k) % 4]; if (!k) return all;
  for (const q of all) { q.side = to(q.side); if (k % 2) { [q.w, q.h] = [q.h, q.w]; q.nom?.reverse(); } if (q.climb) q.climb = to(q.climb); q.along = AWAY; for (const o of d.openings) if (o.room === q.id) { o.side = to(o.side); delete o.lean; } } if (r.steps) orient(r, byId(d, r.from)); return all;
}

const grown = (q, side, by) => { const g = { ...q }; if (flat(side)) { g.h += by; if (side === 'up') g.y -= by; } else { g.w += by; if (side === 'left') g.x -= by; } return g; };
// How far a room can grow on one side: to the next room, or to the edge of the box.
function room(R, id, side, box) {
  const q = R[id]; let by = { left: q.x - box.x, right: box.x + box.w - q.x - q.w, up: q.y - box.y, down: box.y + box.h - q.y - q.h }[side];
  for (const [k, v] of Object.entries(R)) if (k !== id) { const s = over(q, v), gap = { up: q.y - v.y - v.h, down: v.y - q.y - q.h, left: q.x - v.x - v.w, right: v.x - q.x - q.w }[side]; if ((flat(side) ? s.x : s.y) > 0.03 && gap > -0.03) by = Math.min(by, Math.max(0, gap)); } return by;
}
const inside = (d, R) => Object.fromEntries(Object.entries(R).filter(([id]) => byId(d, id).type !== 'outdoor'));
const frame = (d, R) => { const b = boxOf(Object.values(inside(d, R))), low = outline(d, R); return low ? boxOf([b, low]) : b; };
const still = (d) => d.rooms.filter((r) => r.steps || r.type === 'outdoor').map((r) => r.id);
// Closes the narrow gaps that measuring errors leave between rooms and at the outside. Returns how many rooms changed.
export function tidy(d, most = 0.6) {
  let n = new Set(); for (let i = 0; i < 60; i++) {
    const R = laid(d), box = frame(d, R), fixed = still(d), step = doorstep(d, R); let best = null; for (const r of d.rooms) if (!fixed.includes(r.id)) for (const side of SIDES) { const by = room(R, r.id, side, box); if (by < 0.02 || by > most) continue; const g = grown(R[r.id], side, by); if (step && r !== rootOf(d) && hits(g, step)) continue; const v = by * (flat(side) ? g.w : g.h); if (!best || v > best.v) best = { v, id: r.id, g, side }; }
    if (!best) break; const next = { ...R, [best.id]: best.g };
    const was = structuredClone(d); keep(d, next); if (settle(structuredClone(d)).lost.length) { Object.assign(d, was); break; } n.add(best.id);
  } return n.size;
}
// Larger places inside the outside walls that no room fills: [{ key, rect, w, h, beside: [ids], grow: [{ id, side, by }] }], the largest first.
export function empties(d) {
  const R = laid(d), all = Object.values(R), box = frame(d, R), cutX = [...new Set([box.x, box.x + box.w, ...all.flatMap((q) => [q.x, q.x + q.w])].map(r3))].filter((v) => v >= box.x - 0.01 && v <= box.x + box.w + 0.01).sort((a, b) => a - b), cutY = [...new Set([box.y, box.y + box.h, ...all.flatMap((q) => [q.y, q.y + q.h])].map(r3))].filter((v) => v >= box.y - 0.01 && v <= box.y + box.h + 0.01).sort((a, b) => a - b), out = [], step = doorstep(d, R), way = step && { ...step, h: Math.max(step.h, box.y + box.h - step.y) }, taken = [...all, ...(way ? [way] : [])]; // the way to the front door is no forgotten room
  for (let n = 0; n < 6; n++) {
    let best = null; for (let i = 0; i < cutX.length; i++) for (let j = i + 1; j < cutX.length; j++) for (let k = 0; k < cutY.length; k++) for (let m = k + 1; m < cutY.length; m++) { const q = { x: cutX[i], y: cutY[k], w: cutX[j] - cutX[i], h: cutY[m] - cutY[k] }; if (Math.min(q.w, q.h) < 0.75 || (best && q.w * q.h <= best.w * best.h + 0.01) || taken.some((v) => hits(q, v))) continue; best = q; } if (!best) break; taken.push(best);
    const near = Object.entries(R).map(([id, q]) => ({ id, s: shared(q, best) })).filter((v) => v.s).sort((a, b) => b.s.to - b.s.from - a.s.to + a.s.from); if (!near.length || (way && Math.abs(best.y - way.y) < 0.05 && new Set(near.map((v) => v.s.side)).size < 2)) continue; const fixed = still(d), grow = [];
    for (const { id, s } of near) { if (fixed.includes(id)) continue; const by = room(R, id, s.side, box), g = grown(R[id], s.side, by), v = over(g, best), part = (Math.max(0, v.x) * Math.max(0, v.y)) / (best.w * best.h); if (by > 0.3 && part > 0.6) grow.push({ id, side: s.side, by: r3(by) }); }
    out.push({ key: `empty:${near.map((v) => v.id).sort()}`, rect: best, w: r3(best.w - T), h: r3(best.h - T), beside: near.filter((v) => v.s.to - v.s.from > 0.9).map((v) => ({ id: v.id, side: v.s.side, along: r3((flat(v.s.side) ? best.x - R[v.id].x : best.y - R[v.id].y)) })), grow });
  } return out;
}
export function growTo(d, id, side, by) { const R = laid(d); R[id] = grown(R[id], side, by); return keep(d, R); }
// Another room that a room touches, to be entered from there: { id, side } or null.
export function neighbour(d, r, skip = new Set()) { const R = laid(d); return d.rooms.filter((q) => q !== r && !skip.has(q.id) && !q.steps && q.type !== 'outdoor').map((q) => ({ id: q.id, s: shared(R[q.id], R[r.id]) })).filter((v) => v.s && v.s.to - v.s.from >= 0.9).sort((a, b) => b.s.to - b.s.from - a.s.to + a.s.from)[0] ?? null; }

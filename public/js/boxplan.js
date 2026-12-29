// Most homes are one plain rectangle outside, and an upper floor has the outline of the floor below. This file divides such a
// rectangle into the rooms of a floor: a cut from wall to wall gives two parts, each part is cut again, until every part is a room.
// Many ways of cutting are tried; the one that agrees best with what the owner said about doors, sides, sizes and windows wins.
// If the said sizes cannot fill a rectangle, one or two of its corners stay empty: then the home has the shape of an L.
// If the words can be meant in several ways, one search looks for the best meaning and the best division together.
import { wayIn } from './stairway.js';

const T = 0.15, LEAST = 0.6, BACK = { up: 'down', down: 'up', left: 'right', right: 'left' }, flat = (s) => s === 'up' || s === 'down', r3 = (x) => Math.round(x * 1000) / 1000;
const dice = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const copy = (n) => (n.i === undefined ? { v: n.v, at: n.at, a: copy(n.a), b: copy(n.b) } : { i: n.i });
const inner = (n, out = []) => { if (n.i === undefined) { out.push(n); inner(n.a, out); inner(n.b, out); } return out; };
const leaves = (n, out = []) => { if (n.i === undefined) { leaves(n.a, out); leaves(n.b, out); } else out.push(n); return out; };
const swapNames = (n, to) => (n.i === undefined ? { v: n.v, at: n.at === null ? null : r3(n.at), a: swapNames(n.a, to), b: swapNames(n.b, to) } : { i: to(n.i) });

// Where two parts touch: [side seen from a, from, to], or null.
function touch(a, b) {
  const x1 = Math.max(a.x, b.x), x2 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.max(a.y, b.y), y2 = Math.min(a.y + a.h, b.y + b.h);
  if (y2 - y1 > 0.05) { if (Math.abs(a.x + a.w - b.x) < 0.01) return ['right', y1, y2]; if (Math.abs(b.x + b.w - a.x) < 0.01) return ['left', y1, y2]; }
  if (x2 - x1 > 0.05) { if (Math.abs(a.y + a.h - b.y) < 0.01) return ['down', x1, x2]; if (Math.abs(b.y + b.h - a.y) < 0.01) return ['up', x1, x2]; }
  return null;
}
const apart = (a, b) => Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w) + Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h);

// A first way of cutting that keeps the order of rooms that were placed before.
function cutUp(ids, Q) {
  if (ids.length === 1) return { i: ids[0] }; let best = null;
  for (const v of [true, false]) { const mid = (i) => (v ? Q[i].x + Q[i].w / 2 : Q[i].y + Q[i].h / 2), lo = (i) => (v ? Q[i].x : Q[i].y), hi = (i) => (v ? Q[i].x + Q[i].w : Q[i].y + Q[i].h), l = [...ids].sort((p, q) => mid(p) - mid(q)); for (let k = 1; k < l.length; k++) { const a = l.slice(0, k), b = l.slice(k), over = Math.max(...a.map(hi)) - Math.min(...b.map(lo)); if (!best || over < best.over - 0.01) best = { over, v, a, b }; } }
  return { v: best.v, at: null, a: cutUp(best.a, Q), b: cutUp(best.b, Q) };
}

// The division behind a plan that was changed by hand: { t, w, h }, or null if its rooms no longer fill one rectangle that way.
export const cornersOf = (cut) => (cut ? leaves(cut.t).filter((q) => String(q.i)[0] === '_').length : 0);
export function cutOf(rects, corner = null) {
  const ids = Object.keys(rects), x = Math.min(...ids.map((i) => rects[i].x)), y = Math.min(...ids.map((i) => rects[i].y)), Q = Object.fromEntries(ids.map((i) => [i, { ...rects[i], x: rects[i].x - x, y: rects[i].y - y }])), w = Math.max(...ids.map((i) => Q[i].x + Q[i].w)), h = Math.max(...ids.map((i) => Q[i].y + Q[i].h)); if (Math.abs(ids.reduce((s, i) => s + Q[i].w * Q[i].h, 0) - w * h) > 0.25) return null;
  let ok = true; const [dx, dy] = corner ? [x - corner.x, y - corner.y] : [0, 0], t = cutUp(ids, Q), walk = (n) => { if (n.i !== undefined) return [n.i]; const a = walk(n.a), b = walk(n.b), end = Math.max(...a.map((i) => (n.v ? Q[i].x + Q[i].w : Q[i].y + Q[i].h))), begin = Math.min(...b.map((i) => (n.v ? Q[i].x : Q[i].y))); if (Math.abs(end - begin) > 0.04) ok = false; n.at = r3((end + begin) / 2 + (n.v ? dx : dy)); return [...a, ...b]; }; walk(t); return ok ? { t, w: r3(w), h: r3(h) } : null;
}

// One meaning of the words as numbers. `order` holds the names of the rooms, the same for every meaning.
function model(draft, order, usual, bias) {
  const all = order.map((name) => (name[0] === '_' ? { id: name, name, empty: true, type: 'empty' } : draft.rooms.find((r) => r.name === name))); if (all.some((r) => !r)) return null; const index = new Map(all.map((r, i) => [r.id, i])), root = index.get(draft.rooms.find((r) => !r.from).id), kid = all.map((r) => index.get(r.from) ?? -1);
  const want = all.map((r) => { if (r.empty) return { w: 2.6, h: 2.6, least: 0.9, k: 1 }; const u = usual[r.type], g = r.grown; return r.inside ? { w: 0.85, h: 2.2, least: 0.65, k: 0.6 } : { k: Math.max(0.6, Math.min(1.6, Math.sqrt((r.w * r.h) / 9))), w: r.w - (g?.size === 'w' ? g.by : 0) + T, h: r.h - (g?.size === 'h' ? g.by : 0) + T, least: u[2] + T }; });
  const links = draft.links.filter((l) => l.how !== 'wall' && index.has(l.a) && index.has(l.b)).map((l) => { let a = index.get(l.a), b = index.get(l.b); const child = kid[b] === a || kid[a] === b; if (kid[a] === b && kid[b] !== a) [a, b] = [b, a]; return { a, b, child, least: (all[a].type === 'bathroom' || all[b].type === 'bathroom' ? 0.92 : 1.05) - 0.02 }; });
  const yards = draft.rooms.filter((r) => r.type === 'outdoor' && index.has(r.from)).map((r) => ({ i: index.get(r.from), side: r.side })), panes = [...new Set(draft.openings.filter((o) => o.type === 'window' && o.told && index.has(o.room)).map((o) => `${index.get(o.room)} ${o.side}`))].map((k) => k.split(' ')).map(([i, side]) => ({ i: Number(i), side }));
  const low = draft.below?.rooms.filter((q) => !q.out), overs = low ? all.map((r, i) => [i, low.find((q) => q.id === r.over)]).filter(([, q]) => q) : [], ends = all.map((r, i) => (r.spot && kid[i] >= 0 && flat(r.spot) !== flat(r.side) ? { i, host: kid[i], p: flat(r.side) ? 'x' : 'y', len: flat(r.side) ? 'w' : 'h', first: r.spot === 'left' || r.spot === 'up' } : null)).filter(Boolean);
  const nexts = all.map((r, i) => (r.next && index.has(r.next.id) ? { i, o: index.get(r.next.id), p: flat(r.side) ? 'x' : 'y', len: flat(r.side) ? 'w' : 'h', first: r.next.dir === 'left' || r.next.dir === 'up' } : null)).filter(Boolean), closets = all.map((r, i) => all.flatMap((c, k) => (c.inside && kid[k] === i ? [k] : [])));
  // A room that is said to lie at one end of a wall comes behind all others at that wall.
  for (const e of ends) all.forEach((r, o) => { if (o !== e.i && kid[o] === e.host && r.side === all[e.i].side && r.spot !== all[e.i].spot && !r.inside && !nexts.some((v) => v.i === e.i && v.o === o)) nexts.push({ ...e, o, soft: true }); });
  const empty = all.flatMap((r, i) => (r.empty ? [i] : [])); return { all, root, want, empty, links, yards, panes, overs, ends, nexts, closets, front: !low && draft.front.how !== 'none', bias };
}

// drafts: the same rooms with one or more meanings: [{ draft, bias }]; ids: the rooms to place; before: where they were placed roughly;
// usual: the usual sizes; size: the size of the box, if it is known; from: an earlier division to begin with; effort: 1 looks well,
// less looks quicker. Returns the best division for each meaning: [{ k, rects, cost, wrong, why, cut }], the best first.
export function divideBox(drafts, ids, before, usual, { size = null, from = null, effort = 1, corners = 0, again = 0, lenient = true, turning = false } = {}) {
  const lead = drafts[0].draft, order = [...lead.rooms.filter((r) => ids.has(r.id)).map((r) => r.name), ...['_1', '_2'].slice(0, corners)], n = order.length, M = drafts.map(({ draft, bias = 0 }) => model(draft, order, usual, bias)), first = M[0]; if (n < 2 || !first) return [];
  const W0 = first.all.findIndex((r) => r.steps === 'well'), low = lead.below?.rooms.filter((q) => !q.out); if (lead.below && (W0 < 0 || !low.length)) return [];
  const base = low && (() => { const x = Math.min(...low.map((q) => q.x)), y = Math.min(...low.map((q) => q.y)); return { x, y, w: Math.max(...low.map((q) => q.x + q.w)) - x, h: Math.max(...low.map((q) => q.y + q.h)) - y }; })(), hole = low && { x: 0, y: 0, w: lead.below.w, h: lead.below.h };

  // Sizes that a part would like to have, and whether the hole of the stairs lies at one of its edges.
  const wish = (t, want) => {
    if (t.i !== undefined) { const q = want[t.i]; t.w = q.w; t.h = q.h; t.s = t.i === W0 ? 15 : 0; return; } wish(t.a, want); wish(t.b, want); const { a, b } = t, A = a.w * a.h, B = b.w * b.h;
    if (t.v) { t.w = a.w + b.w; t.h = (a.h * A + b.h * B) / (A + B); } else { t.h = a.h + b.h; t.w = (a.w * A + b.w * B) / (A + B); } // bits: 1 left, 2 right, 4 up, 8 down
    t.s = a.s ? 16 | (a.s & (t.v ? ~2 : ~8)) : b.s ? 16 | (b.s & (t.v ? ~1 : ~4)) : 0;
  };
  const spread = (t, x, y, w, h, Q) => {
    if (t.i !== undefined) { const q = Q[t.i]; q.x = x; q.y = y; q.w = w; q.h = h; return; } const { a, b } = t, o = t.v ? x : y, L = t.v ? w : h; let c = t.at !== null && t.at > o + LEAST && t.at < o + L - LEAST ? t.at : o + (L * (t.v ? a.w : a.h)) / (t.v ? a.w + b.w : a.h + b.h);
    if (a.s & (t.v ? 2 : 8)) c = t.v ? hole.x + hole.w : hole.y + hole.h; else if (b.s & (t.v ? 1 : 4)) c = t.v ? hole.x : hole.y; if (c < o + 0.3) c = o + 0.3; if (c > o + L - 0.3) c = o + L - 0.3; t.c = c;
    if (t.v) { spread(a, x, y, c - x, h, Q); spread(b, c, y, x + w - c, h, Q); } else { spread(a, x, y, w, c - y, Q); spread(b, x, c, w, y + h - c, Q); }
  };
  const beside = (q, side, m) => m.empty.some((i) => { const s = touch(q, Q[i]); return s && s[0] === side && s[2] - s[1] > 1; }); // open air at an empty corner
  const fits = (q, w, h) => { const a = Math.abs(Math.log(q.w / w)) + Math.abs(Math.log(q.h / h)), b = Math.abs(Math.log(q.w / h)) + Math.abs(Math.log(q.h / w)) + 0.3; return a < b ? a : b; };
  const free = (q, side, B) => Math.abs(side === 'up' ? q.y - B.y : side === 'down' ? B.y + B.h - q.y - q.h : side === 'left' ? q.x - B.x : B.x + B.w - q.x - q.w) < 0.01;
  let why = null, broken = 0, strict = 0; // what a broken rule costs on top; it grows during the search
  const Q = order.map(() => ({ x: 0, y: 0, w: 1, h: 1 })), box = { x: 0, y: 0, w: 1, h: 1 };
  // `limit`: a division that costs more is not looked at any further.
  const measure = (tree, B, m, like, list, limit = Infinity) => {
    wish(tree, m.want); spread(tree, B.x, B.y, B.w, B.h, Q); let v = m.bias, wrong = 0; const bad = (cost, text) => { v += cost + strict; wrong++; if (why) why.push(text()); };
    for (let i = 0; i < n; i++) {
      if (v > limit) return Infinity; const r = m.all[i], q = Q[i], g = m.want[i], small = q.w < q.h ? q.w : q.h, long = (q.w < q.h ? q.h : q.w) / small;
      if (r.empty) { const edge = (free(q, 'left', B) || free(q, 'right', B)) && (free(q, 'up', B) || free(q, 'down', B)), area = q.w * q.h; if (!edge) bad(8, () => 'hole'); v += 2 + area * 0.25 + (small < 1 ? 4 : 0); continue; }
      if (i === W0) { const off = Math.abs(q.x - hole.x) + Math.abs(q.y - hole.y) + Math.abs(q.w - hole.w) + Math.abs(q.h - hole.h); if (off > 0.02) bad(12 + off * 6, () => 'stairs'); continue; }
      if (r.steps === 'up') { const f = flat(r.climb), len = (f ? q.h : q.w) - (f ? g.h : g.w), wide = (f ? q.w : q.h) - (f ? g.w : g.h); if (len < -0.03) bad(6 - len * 8, () => 'short stairs'); else v += len * 1.6; if (small < 0.95) bad(6, () => 'narrow stairs'); if (wide > 0.6 || len > 2) bad(5, () => 'stairs too large'); v += Math.abs(wide) * 5 + (wide > 0.4 ? (wide - 0.4) * 12 : 0); continue; }
      if (small < g.least) { v += (g.least - small) * 14; if (small < g.least - 0.35) bad(3, () => `narrow ${r.name}`); } if (r.inside) { const area = q.w * q.h; v += (area > 2.6 ? (area - 2.6) * 1.5 : 0) + (small > 1.1 ? (small - 1.1) * 2 : 0); continue; }
      if (r.sized) { let d = fits(q, g.w, g.h); for (const c of m.closets[i]) { const s = touch(q, Q[c]); if (s) { const e = flat(s[0]) ? fits(q, g.w, Math.max(1, g.h - Q[c].h)) : fits(q, Math.max(1, g.w - Q[c].w), g.h); if (e < d) d = e; } } v += (d * 5 + (d > 0.3 ? (d - 0.3) * 8 : 0)) * g.k; const far = Math.min(Math.max(Math.abs(Math.log(q.w / g.w)), Math.abs(Math.log(q.h / g.h))), Math.max(Math.abs(Math.log(q.w / g.h)), Math.abs(Math.log(q.h / g.w)))); if (far > (g.k < 0.75 ? 0.85 : 0.56)) bad(4 + far * 4, () => `size ${r.name}`); } // a said size may be with or without the closet
      else { const most = r.type === 'hallway' ? 5 : 1.7; v += Math.abs(Math.log((q.w * q.h) / (g.w * g.h))) * (r.type === 'hallway' ? 0.8 : 1.5) + (long > most ? (long - most) * 3 : 0); } if (r.type !== 'hallway' && long > 2.4) v += (long - 2.4) * 3;
    }
    for (const l of m.links) {
      if (v > limit) return Infinity;
      const a = Q[l.a], b = Q[l.b], r = m.all[l.b], s = touch(a, b); let len = 0, side = null; if (s) { side = s[0]; let p = s[1], e = s[2]; const st = r.steps ? l.b : m.all[l.a].steps ? l.a : -1; if (st >= 0) { const q = m.all[st], z = wayIn(q, Q[st], st === l.b ? BACK[side] : side, q.steps === 'up'); if (z) { p = Math.max(p, z.from); e = Math.min(e, z.to) + 0.35; } else e = p; } len = e - p; }
      if (len < l.least) bad(9 + apart(a, b) * 1.5 - (len > 0 ? len * 3 : 0), () => `door ${m.all[l.a].name} - ${r.name}`); if (!l.child || r.steps === 'well') continue;
      if (side && (r.any || (turning && !r.inside && !r.steps))) { if (!r.any && side !== r.side) v += 9; continue; } if (side) { if (side !== r.side) { if (r.inside) v += 1; else bad(6, () => `side ${r.name}`); } } else if (r.any) v += 2 + apart(a, b); else if (!r.inside) { const d = r.side === 'up' ? b.y + b.h - a.y : r.side === 'down' ? a.y + a.h - b.y : r.side === 'left' ? b.x + b.w - a.x : a.x + a.w - b.x; v += 2 + (d > 0 ? d : 0); }
    }
    for (const { i, host, p, len, first: f } of m.ends) { const a = Q[host], b = Q[i], d = f ? b[p] - a[p] : a[p] + a[len] - b[p] - b[len]; if (d > 0) v += Math.min(3, d) * 1.6; } for (const { i, o, p, len, first: f, soft } of m.nexts) if (Q[i][p] + Q[i][len] / 2 < Q[o][p] + Q[o][len] / 2 !== f) { if (soft && lenient) v += 12; else bad(4, () => `order ${m.all[i].name}`); }
    for (const { i, side } of m.panes) if (!free(Q[i], side, B) && !beside(Q[i], side, m)) v += m.empty.length || !base ? 6 : 4; for (const { i, side } of m.yards) if (!free(Q[i], side, B) && !beside(Q[i], side, m)) bad(7, () => `outside wall ${m.all[i].name}`);
    if (m.front) { if (!free(Q[m.root], 'down', B)) bad(10, () => 'front door'); if (Q[m.root].w < 1.3) bad(4, () => 'front wall'); }
    for (const [i, p] of m.overs) v += Math.min(4, Math.hypot(Q[i].x + Q[i].w / 2 - p.x - p.w / 2, Q[i].y + Q[i].h / 2 - p.y - p.h / 2)) * 2.5; if (like) for (let i = 0; i < n; i++) if (like[i]) v += Math.min(3, Math.hypot(Q[i].x + Q[i].w / 2 - B.x - like[i][0], Q[i].y + Q[i].h / 2 - B.y - like[i][1])) * 0.35;
    if (v > limit) return Infinity; list ??= inner(tree); for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) if (list[a].v === list[b].v) { const d = Math.abs(list[a].c - list[b].c); if (d > 0.005 && d < 0.4) v += 0.35; } // walls that nearly meet
    broken = wrong; return why ? { v, wrong } : v;
  };

  const still = Boolean(base || size), old = from && (() => { const t = swapNames(from.t, (id) => first.all.findIndex((r) => r.id === id)), l = leaves(t); return l.length === n && new Set(l.map((q) => q.i)).size === n && l.every((q) => q.i >= 0) ? t : null; })();
  const start = old ?? cutUp(order.map((_, i) => i), first.all.map((r) => r.empty ? { x: 900, y: r.name === '_1' ? -900 : 900, w: 1, h: 1 } : before[r.id] ?? before[r.from] ?? before[first.all[first.root].id])); wish(start, first.want); const box0 = base ?? { x: 0, y: 0, w: size?.w ?? (old ? from.w : start.w), h: size?.h ?? (old ? from.h : start.h) };
  let like = null; if (old) { measure(start, box0, first, null, inner(start)); like = Q.map((q) => [q.x + q.w / 2 - box0.x, q.y + q.h / 2 - box0.y]); if (from.like === false) like = null; }
  const top = M.map(() => null), tries = effort < 0.5 ? 1 : old ? 2 : 3, N = Math.round((2400 + n * 300) * effort), usable = M.map((m, k) => (m ? k : -1)).filter((k) => k >= 0); void box;
  for (let k = 0; k < tries; k++) {
    const rnd = dice(7 + k * 101 + again * 1009), pick = (l) => l[Math.floor(rnd() * l.length)], hot = old && !k ? 0.8 : 5; let now = copy(start), B = { ...box0 }, list = inner(now), w = 0; strict = 0; let v = measure(now, B, M[0], like, list), off = broken; const real = (e) => e + broken * (50 - strict); if (!top[0] || real(v) < top[0].v) top[0] = { t: copy(now), B, v: real(v) };
    for (let i = 0; i < N; i++) {
      if (i % 200 === 0) { const more = 18 * Math.max(0, i / N - 0.25); v += (more - strict) * off; strict = more; } const heat = hot * (1 - i / N) ** 2 + 0.03, late = i > N * 0.6, act = rnd() * (still ? 0.9 : 1); let t = now, C = B, u = w;
      if (usable.length > 1 && rnd() < (late ? 0.06 : 0.15)) u = pick(usable);
      else { t = copy(now); if (act < (late ? 0.12 : 0.32) && n > 2) { // one room goes to another place
        const p = pick(inner(t).filter((q) => q.a.i !== undefined || q.b.i !== undefined)), side = p.a.i !== undefined && (p.b.i === undefined || rnd() < 0.5) ? 'a' : 'b', leaf = p[side], rest = p[side === 'a' ? 'b' : 'a']; if (rest.i !== undefined) { p.i = rest.i; delete p.a; delete p.b; } else { p.v = rest.v; p.at = rest.at; p.a = rest.a; p.b = rest.b; }
        const q = pick([...inner(t), ...leaves(t)]), same = q.i === undefined ? { v: q.v, at: q.at, a: q.a, b: q.b } : { i: q.i }, f = rnd() < 0.5; delete q.i; q.v = rnd() < 0.5; q.at = null; q.a = f ? leaf : same; q.b = f ? same : leaf;
      } else if (act < 0.42) { const l = leaves(t), a = pick(l), b = pick(l); [a.i, b.i] = [b.i, a.i]; } else if (act < 0.52) { const q = pick(inner(t)); q.v = !q.v; q.at = null; } else if (act < 0.6) { const q = pick(inner(t)); [q.a, q.b] = [q.b, q.a]; q.at = null; }
      else if (act < 0.9) { const j = Math.floor(rnd() * list.length), q = inner(t)[j], c = list[j].c ?? 0, other = list.filter((o) => o !== list[j] && o.v === q.v), how = rnd(); q.at = how < 0.3 && other.length ? pick(other).c : how < 0.38 && low ? (() => { const o = pick(low); return q.v ? (rnd() < 0.5 ? o.x : o.x + o.w) : rnd() < 0.5 ? o.y : o.y + o.h; })() : how < 0.45 ? null : c + (rnd() - 0.5) * (late ? 0.6 : 2); }
      else { C = { ...B }; if (rnd() < 0.5) C.w *= 1 + (rnd() - 0.5) * 0.12; else C.h *= 1 + (rnd() - 0.5) * 0.12; } }
      const most = v - heat * Math.log(rnd() || 1e-9), e = measure(t, C, M[u], like, t === now ? list : null, top[u] ? Math.max(most, top[u].v) : Infinity); if (e === Infinity) continue; if (!top[u] || real(e) < top[u].v - 1e-6) top[u] = { t: copy(t), B: C, v: real(e) }; if (e <= most) { if (t !== now) list = inner(t); now = t; B = C; v = e; w = u; off = broken; }
    }
  }
  strict = 0; return top.map((c, k) => { if (!c) return null; const m = M[k], cuts = inner(c.t); why = []; const { v, wrong } = measure(c.t, c.B, m, like, cuts), said = why; why = null; const o = Q[m.root], rects = {}; for (const q of cuts) q.at = q.c;
    m.all.forEach((r, i) => { if (r.empty) return; const q = Q[i], x = r3(q.x - o.x), y = r3(q.y - o.y); rects[r.id] = { x, y, w: r3(r3(q.x + q.w - o.x) - x), h: r3(r3(q.y + q.h - o.y) - y) }; }); const sides = Object.fromEntries(m.links.filter((l) => l.child && (m.all[l.b].any || (turning && !m.all[l.b].inside && !m.all[l.b].steps))).map((l) => [m.all[l.b].id, touch(Q[l.a], Q[l.b])?.[0]]).filter(([, s]) => s)); return { k, rects, sides, cost: v, wrong, why: said, cut: { t: swapNames(c.t, (i) => m.all[i].id), w: r3(c.B.w), h: r3(c.B.h) } }; }).filter(Boolean).sort((a, b) => a.cost - b.cost);
}

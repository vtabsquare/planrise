// Decides on which side every room lies, without asking. walk.js gives the sides that the words prove. For the others every possible layout
// is weighed against all evidence together: how far the camera turned between two doors (turning.js), what the AI believes to see, and
// what is usual in homes. One wrong hint is then outvoted by the others. Rooms decided here have src.place 'auto'.
import { entries, follow, saidAt } from './walk.js';
const SIDES = ['ahead', 'right', 'behind', 'left'], turn = (s) => SIDES.indexOf(s), wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180, find = (v, id) => v.rooms.find((r) => r.id === id);
const middle = (yaw, t, what = 1, wide = 0.4) => { const l = yaw.filter(([x]) => Math.abs(x - t) <= wide).map((y) => y[what] ?? 0).sort((a, b) => a - b); return l.length ? l[l.length >> 1] : null; };
// The moments at which somebody walked through a door, each with the headings they may have had, and how likely each is: h = [[degrees, weight]].
// The AI gives the time only to a few seconds, and by then people often look round already. But one has to walk to come through a door, and
// yaw tells when the person walks. Out of a small room people also walk backwards, with the camera still on it: then they go the other way.
export function crossings(v, yaw) {
  const come = entries(v), root = v.rooms.find((r) => r.root && !r.floor), out = []; for (const [i, c] of come.entries()) { if (c.by === null && c.id !== root?.id) continue; // A short look into a room from its door: the camera does not turn round to come back.
    const into = c.by !== null && find(v, c.by)?.from === c.id && [...come.slice(0, i)].reverse().find((x) => x.id === c.by); if (into && c.at - into.at < PEEK) continue; const same = come.filter((x) => x.at === c.at).length > 1 || (come[i + 1] && come[i + 1].at - c.at < 1), h = [];
    for (let d = -REACH; d <= REACH; d += 0.5) { const t = c.at + d; if (t < (come[i - 1]?.at ?? c.at) - 1 || t > (come[i + 1]?.at ?? Infinity) + 1) continue; const y = middle(yaw, t), on = Math.max(-0.4, Math.min(0.4, middle(yaw, t, 3, 0.6) ?? 0)), near = Math.exp(-((d / NEAR) ** 2) / 2); if (y === null) continue; h.push([y, near * (STAND + Math.max(0, on))]); if (into && on < 0) h.push([y + 180, -near * on]); }
    const all = h.reduce((n, [, w]) => n + w, 0); if (!all) continue; for (const x of h) x[1] /= all; const [x, y] = h.reduce(([x, y], [a, w]) => [x + w * Math.cos((a * Math.PI) / 180), y + w * Math.sin((a * Math.PI) / 180)], [0, 0]); out.push({ ...c, h, y: (Math.atan2(y, x) * 180) / Math.PI, vague: same }); } return out;
}
// Where one looks when walking through that door, in a layout.
const heading = (v, c) => { const r = find(v, c.id), by = find(v, c.by); if (!by || by.id === r.from || (r.root && !by.side)) return r.root ? 0 : turn(r.side); return by.from === r.id ? (r.root && by.type === 'outdoor' && by.side === 'behind' ? 0 : (turn(by.side) + 2) % 4) : null; };
// Close to a bare wall, or in a fast swing, there is little to follow, and a part of the turn is missed: the seconds of that.
function lost(yaw, a, b) { let s = 0; for (let i = 1; i < yaw.length; i++) { const [t, , n] = yaw[i]; if (t <= a || t > b) continue; const d = Math.min(0.5, t - yaw[i - 1][0]); s += n < 10 ? d : n < 22 ? d * 0.4 : 0; } return s; }
// How sure the turn between two moments is known: { gap, blind }, both in seconds. The same view at two moments (loops.js) is a shortcut.
function between(yaw, links, a, b) {
  const way = (x, y) => { const p = Math.min(x, y), q = Math.max(x, y); return { gap: q - p, blind: lost(yaw, p, q) }; }, cost = (c) => 0.5 * c.gap + 70 * c.blind, sum = (p, q) => ({ gap: p.gap + q.gap, blind: p.blind + q.blind }); let best = way(a, b);
  const open = links.map((l) => [l.a, l.b]).flatMap(([p, q]) => [{ at: p, to: q, c: way(a, p) }, { at: q, to: p, c: way(a, q) }]); while (open.length) { let i = 0; open.forEach((o, k) => { if (cost(o.c) < cost(open[i].c)) i = k; }); const [o] = open.splice(i, 1); if (cost(o.c) >= cost(best)) break; const c = { gap: o.c.gap + 6, blind: o.c.blind }, end = sum(c, way(o.to, b)); if (cost(end) < cost(best)) best = end; for (const q of open) { const d = sum(c, way(o.to, q.at)); if (cost(d) < cost(q.c)) q.c = d; } }
  return best;
}
// While somebody says "on the left", the camera shows where they look: that, and the side that was said, gives a direction on the plan.
function spoken(v, r, doors, yaw, blind) {
  if (r.at === null || !(r.hint || r.unseen)) return 0; const t = r.unseen ? r.at : saidAt(v, r), host = find(v, r.from), c = [...doors].reverse().find((x) => x.id === host.id && x.at <= t + 1), y = middle(yaw, t); if (!c || y === null || (r.wasPlace ?? r.src.place) === 'said') return 0; const from = heading(v, c); if (from === null || from < 0) return 0;
  const off = wrap(from * 90 + y - c.y + (r.unseen ? 0 : 90 * turn(r.hint)) - 90 * turn(r.side)), k = blind(c, { at: t }), wide = 40 + 0.4 * k.gap + 30 * k.blind; return Math.log(0.4 + 0.6 * Math.exp(-((off / wide) ** 2) / 2));
}
function fitness(v, doors, blind, yaw = []) {
  let s = 0; const width = (a, b) => { const k = blind(a, b); return 20 + 0.5 * k.gap + 70 * k.blind + (a.vague || b.vague ? 15 : 0); };
  // Every door is compared with the two before it, and with the one among all earlier doors to which the turn is known best.
  const compare = (a, b, weight) => {
    const p = heading(v, a), q = heading(v, b); if (p === null || q === null || p < 0 || q < 0) return; const want = 90 * (q - p), off = width(a, b); let sum = 0; for (const [x, k] of a.h) for (const [y, m] of b.h) sum += k * m * Math.exp(-((wrap(y - x - want) / off) ** 2) / 2); s += Math.log(FLOOR + (1 - FLOOR) * sum) * weight;
  };
  for (let i = 1; i < doors.length; i++) { compare(doors[i - 1], doors[i], 1); if (i > 1) compare(doors[i - 2], doors[i], 0.5); if (i > 2 && blind.links) { const a = blind.best(doors, i, width); if (a) compare(a, doors[i], 1); } }
  for (const r of v.rooms) {
    if (r.root || !r.side || r.src.place === 'said' || r.src.place === 'you') continue; const host = find(v, r.from), face = host.root || !host.side ? 0 : turn(host.side), seen = (turn(r.side) - face + 4) % 4;
    s += spoken(v, r, doors, yaw, blind);
    // "On the left side of the hall" is meant for the whole hall, as one sees it from its door.
    if (r.whole) s += Math.log(turn(r.hint) === seen ? 0.7 : 0.1);
    // "Left of the bathroom": on the same wall, or on the next one to the left.
    const next = r.beside && find(v, r.beside.id); if (next?.side && next.from === r.from) { const d = (turn(r.side) - turn(next.side) + 4) % 4; s += Math.log(d === 0 ? 0.4 : d === turn(r.beside.hint) ? 0.4 : 0.1); }
    // The AI often repeats the words here, which are old by then: that is no evidence of its own.
    if (r.wall && r.wall !== r.hint) s += Math.log(turn(r.wall) === seen ? WALL : (1 - WALL) / 3);
    if (seen === 2 && r.type !== 'outdoor') s += Math.log(r.type === 'bathroom' ? 0.9 : 0.35); // a door right beside the one that one came through
    if (v.rooms.some((q) => q !== r && q.from === r.from && q.side === r.side && q.type !== 'outdoor')) s += Math.log(0.55);
  } return s;
}
// v: the room list after the pictures. yaw: [[second, degrees]]. shape(v) -> { lost: rooms without space, fill: how compact }.
// Weights, found by trying them on filmed homes: see test/decide.test.js.
const FLOOR = 0.12, REACH = 7, NEAR = 4, STAND = 0.02, FILL = 16, MATCH = 2, LOOK = 0.5, TURNED = 0.25, WALL = 0.32, PEEK = 9, FT = 0.3048;
// Sizes that nobody gave: the usual ones, a small one for a small room, and a veranda as wide as the room behind it.
const guess = (v, r, usual) => { const host = find(v, r.from), side = turn(r.side) % 2; if (r.type === 'hallway' || (r.type === 'bathroom' && /\b(?:small|tiny|little)\b/i.test(`${r.name} ${r.quote}`))) return [5 * FT, 5 * FT]; if (r.type === 'outdoor' && host?.a && r.side === 'behind') return side ? [5 * FT, host.b] : [host.a, 5 * FT]; return usual(r.type); };
// "10 by 16" does not say which way the 16 runs, unless there are more words about it. Narrow rooms, such as a bathroom of 4 by 10, stay as said.
const LONG = /\b(?:wide|width|deep|depth|long|length|left to right|front to back|across)\b/i, free = (v, r) => r.a && !r.kept && r.src.size === 'said' && r.type !== 'stairs' && Math.max(r.a, r.b) / Math.min(r.a, r.b) > 1.25 && !LONG.test(r.quote);
// Rooms that share a whole wall: a bathroom of 4 by 10 at the 10 of its bedroom.
const matches = (v) => v.rooms.reduce((n, r) => { const h = find(v, r.from); if (!h || !r.side || !['said', 'you'].includes(r.src.size) || !['said', 'you'].includes(h.src.size)) return n; return n + (turn(r.side) % 2 ? Math.abs(r.b - h.b) < 0.06 : Math.abs(r.a - h.a) < 0.06); }, 0);
// The AI looked whether the long side runs away from the door through which one comes in, or across.
const looks = (v) => v.rooms.reduce((n, r) => { if (!r.long || !free(v, r) || Math.abs(r.a - r.b) < 0.1) return n; const across = turn(r.side) % 2 === 1 && !r.root; return n + ((r.long === 'deep') === (across ? r.a > r.b : r.b > r.a) ? LOOK : -LOOK); }, 0);
// Sizes and long sides of one layout, improved one room after the other.
function sizes(x, shape, usual, until) {
  const v = structuredClone(x.v), rate = () => { const q = shape(v); return { ...q, s: x.s + FILL * q.fill - 4 * q.lost + MATCH * matches(v) + looks(v) - TURNED * v.rooms.filter((r) => r.turned).length }; }, open = v.rooms.filter((r) => !r.a && !r.fresh && r.type !== 'stairs'), flips = v.rooms.filter((r) => free(v, r) && Math.min(r.a, r.b) > 2);
  for (const r of open) { [r.a, r.b] = guess(v, r, usual); r.src.size = 'usual'; } let best = rate(); const flip = (l) => { for (const r of l) { [r.a, r.b] = [r.b, r.a]; r.turned = !r.turned; } };
  for (let round = 0; round < 2; round++) {
    let better = false; const pairs = flips.flatMap((r, i) => [[r], ...flips.slice(i + 1).map((q) => [r, q])]); for (const l of pairs) { if (performance.now() > until) break; flip(l); for (const r of open) [r.a, r.b] = guess(v, r, usual); const n = rate(); if (n.s > best.s + 0.01) { best = n; better = true; } else { flip(l); for (const r of open) [r.a, r.b] = guess(v, r, usual); } }
    if (!better) break;
  } return { v, s: best.s, fill: best.fill, lost: best.lost };
}
export function decide(v0, yaw = [], { shape = () => ({ lost: 0, fill: 0 }), usual = () => [3, 3], width = 160, until = Infinity, links = [] } = {}) {
  const start = structuredClone(v0); for (const r of start.rooms) { if (r.src.place === 'auto') r.src.place = null; if (!r.root && !r.from && !r.fresh) { const host = start.rooms.find((q) => q.root && q.floor === r.floor); if (host && host !== r) r.from = host.id; } }
  for (const r of start.rooms) { const host = find(start, r.from); if (!host || !['left', 'right'].includes(r.hint)) continue; const names = [host.name, ...(host.type === 'living' ? ['hall', 'living room'] : [])].map((x) => x.replace(/[^\w ]/g, '')).join('|'), said = [r.quote, ...(start.lines ?? []).filter((l) => l.at !== null && r.at !== null && l.at <= r.at + 1 && l.at >= r.at - 15).map((l) => l.text)].join(' '); if (new RegExp(`\\b${r.hint}(?:[- ]hand)? side of (?:the |our |my |this )?(?:${names})\\b`, 'i').test(said)) r.whole = true; }
  let list = [{ v: follow(start), s: 0 }]; const doors = crossings(list[0].v, yaw), memo = new Map(), blind = (a, b) => { const k = `${a.at} ${b.at}`; if (!memo.has(k)) memo.set(k, between(yaw, links, a.at, b.at)); return memo.get(k); }, unsure = (v) => v.rooms.filter((r) => !r.root && r.from && !r.fresh && !['said', 'you', 'auto'].includes(r.src.place));
  const close = new Map(); blind.links = links.length; blind.best = (doors, i, width) => { if (!close.has(i)) { const l = doors.slice(0, i - 2).filter((d) => width(d, doors[i]) < 45).sort((p, q) => width(p, doors[i]) - width(q, doors[i])); close.set(i, l[0] ?? null); } return close.get(i); };
  for (let n = 0; n < start.rooms.length; n++) {
    let more = false; list = list.flatMap((x) => { const l = unsure(x.v), r = l.find((q) => !l.some((o) => o !== q && (o.id === q.from || o.id === q.waits))) ?? l[0]; if (!r) return [x]; more = true; return SIDES.map((side) => { const v = structuredClone(x.v), q = find(v, r.id); q.side = side; q.src.place = 'auto'; delete q.waits; return { v: follow(v) }; }); });
    if (!more) break; for (const x of list) x.s = fitness(x.v, doors, blind, yaw); list.sort((a, b) => b.s - a.s); list = list.slice(0, width);
  }
  for (const x of list) x.s = fitness(x.v, doors, blind, yaw); list.sort((a, b) => b.s - a.s); list = list.slice(0, 64); const half = performance.now() + (until - performance.now()) / 2; list = list.map((x, i) => { if (i && performance.now() > half) return null; const v = structuredClone(x.v); for (const r of v.rooms) if (!r.a && !r.fresh && r.type !== 'stairs') { [r.a, r.b] = guess(v, r, usual); r.src.size = 'usual'; } const q = shape(v); return { ...x, first: x.s + FILL * q.fill - 4 * q.lost + MATCH * matches(v) + looks(v) }; }).filter(Boolean).sort((a, b) => b.first - a.first).slice(0, 24).map((x, i) => i && performance.now() > until ? null : { ...sizes(x, shape, usual, until), turns: x.s }).filter(Boolean); list.sort((a, b) => b.s - a.s);
  
  // First the rooms that others depend on, by all layouts that agree on them together, then the small rooms at the edge.
  const LEAF = ['bathroom', 'storage', 'outdoor'], key = (x) => x.v.rooms.filter((r) => !LEAF.includes(r.type)).map((r) => r.side).join(), votes = new Map(), best = Math.max(...list.map((x) => x.s)); for (const x of list) votes.set(key(x), (votes.get(key(x)) ?? 0) + Math.exp(x.s - best)); list.sort((a, b) => votes.get(key(b)) - votes.get(key(a)) || b.s - a.s);
  const top = list[0], sum = list.reduce((n, x) => n + Math.exp(x.s - top.s), 0); for (const r of top.v.rooms) if (r.src.place === 'auto') r.trust = Math.round((list.reduce((n, x) => n + (find(x.v, r.id).side === r.side ? Math.exp(x.s - top.s) : 0), 0) / sum) * 100) / 100; return { v: top.v, score: top.s };
}

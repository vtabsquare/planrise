// Random homes that nobody prepared, and an owner who answers the questions of the guided conversation truthfully.
import { answer, question, startSteps } from '../../public/js/roomsteps.js';
import { drawDraft, arrange } from '../../public/js/roomplan.js';
import { draftsOf, heading } from '../../public/js/roomtalk.js';
const FT = 0.3048, SIDES = ['up', 'right', 'down', 'left'], BACK = { up: 'down', down: 'up', left: 'right', right: 'left' }, WORD = { left: 'on the left', right: 'on the right', ahead: 'straight ahead', behind: 'behind me' };
export const dice = (n) => { let a = n * 7919 + 13; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const touch = (a, b) => { const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y), x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); if (y >= 3.5) { if (a.x + a.w === b.x) return 'right'; if (b.x + b.w === a.x) return 'left'; } if (x >= 3.5) { if (a.y + a.h === b.y) return 'down'; if (b.y + b.h === a.y) return 'up'; } return null; };
function split(q, n, rnd) { // divides a rectangle into about n rooms, in whole feet
  if (n < 2) return [q]; const wide = q.w > q.h * 0.8 + rnd() * q.h * 0.4, L = wide ? q.w : q.h; if (L < 11 || (wide ? q.h : q.w) < 5) return [q]; const k = Math.max(5, Math.min(L - 5, Math.round(L * (0.3 + rnd() * 0.4)))), m = Math.max(1, Math.min(n - 1, Math.round((n * k) / L)));
  return wide ? [...split({ ...q, w: k }, m, rnd), ...split({ ...q, x: q.x + k, w: q.w - k }, n - m, rnd)] : [...split({ ...q, h: k }, m, rnd), ...split({ ...q, y: q.y + k, h: q.h - k }, n - m, rnd)];
}
const TYPES = [['bathroom', 'Bathroom', 70], ['storage', 'Store room', 60], ['kitchen', 'Kitchen', 200], ['dining', 'Dining room', 200], ['bedroom', 'Bedroom', 400]];
function tree(cells, root, rnd, up, used = {}) { // which room is entered from which, and what it is
  root.type = up ? 'hallway' : 'living'; root.name = up ? 'Landing' : 'Living room'; const done = [root], left = cells.filter((c) => c !== root);
  while (left.length) { const ways = done.filter((h) => !h.leaf).flatMap((h) => left.map((c) => ({ h, c, side: touch(h, c) }))).filter((w) => w.side); if (!ways.length) return null; const near = ways.filter((w) => w.h === root), { h, c, side } = (near.length ? near : ways)[Math.floor(rnd() * (near.length || ways.length))]; left.splice(left.indexOf(c), 1); done.push(c); Object.assign(c, { from: h, side });
    const area = c.w * c.h, [type, name] = area < 60 ? TYPES[rnd() < 0.7 ? 0 : 1] : !used.Kitchen && !up && area < 220 ? TYPES[2] : area < 130 && !used['Dining room'] && rnd() < 0.4 ? TYPES[3] : TYPES[4]; used[name] = (used[name] ?? 0) + 1; Object.assign(c, { type, name: used[name] > 1 ? `${name} ${used[name]}` : name }); c.leaf = (type === 'bathroom' || type === 'storage') && left.some((q) => touch(c, q) && !done.some((d) => d !== c && !d.leaf && touch(d, q))) ? false : type === 'bathroom' || type === 'storage'; if (type === 'storage') c.leaf = true; }
  return done;
}
export function home(seed, floors = 1) {
  for (let t = 0; t < 200; t++) {
    const rnd = dice(seed * 1000 + t), W = 24 + Math.floor(rnd() * 24), D = 24 + Math.floor(rnd() * 18), whole = { x: 0, y: 0, w: W, h: D }; if (floors === 1) { const cells = split(whole, 4 + Math.floor(rnd() * 6), rnd), low = cells.filter((c) => c.y + c.h === D && c.w * c.h > 110 && c.w >= 9); if (!low.length) continue; const l = tree(cells, low[Math.floor(rnd() * low.length)], rnd, false); if (l) return [l]; continue; }
    // The stairs run up along the outside wall, beside the first room; a room lies behind them on both floors.
    const right = rnd() < 0.5, len = 14 + Math.floor(rnd() * 2), wide = 4, back = 8 + Math.floor(rnd() * 6), st = { x: right ? W - wide : 0, y: back, w: wide, h: len }, deep = back + len; if (D < deep) continue;
    const main = Math.max(12, Math.min(W - wide - 8, 13 + Math.floor(rnd() * 8))), other = W - wide - main; if (other < 8) continue; const liv = { x: right ? other : wide, y: back, w: main, h: len }, make = (n) => [...split({ x: right ? 0 : W - other, y: back, w: other, h: len }, n, rnd), ...split({ x: 0, y: 0, w: W, h: back }, 1 + n, rnd)];
    const used = {}, g = tree([liv, ...make(1 + Math.floor(rnd() * 2))], liv, rnd, false, used); if (!g) continue; g.splice(1, 0, { ...st, type: 'stairs', name: 'Staircase', from: liv, side: right ? 'right' : 'left', stairs: true });
    // Upstairs: a landing beside the top of the stairs, and rooms around it.
    const hall = 5 + Math.floor(rnd() * 3), land = { x: right ? W - wide - hall : wide, y: back, w: hall, h: len }, rest = W - wide - hall; if (rest < 9) continue; const cells = [land, ...split({ x: right ? 0 : wide + hall, y: back, w: rest, h: len }, 1 + Math.floor(rnd() * 2), rnd), ...split({ x: 0, y: 0, w: W, h: back }, 2 + Math.floor(rnd() * 2), rnd)], u = tree(cells, land, rnd, true, used); if (!u) continue; u.push({ ...st, type: 'stairs', name: 'Stairs', stairs: true }); return [g, u];
  } return null;
}
const REL = ['ahead', 'right', 'behind', 'left'], look = (r, floor) => r.side ?? (floor ? 'up' : 'up'), rel = (h, side, floor) => REL[(SIDES.indexOf(side) - SIDES.indexOf(look(h, floor)) + 4) % 4], said = (r) => [r.w, r.h];
// How well drawn rooms lie on the true ones: the share of area that both cover. The two outlines are laid on each other, because the
// owner's sizes say nothing about the thickness of the walls.
const span = (l) => { const x = Math.min(...l.map((q) => q.x)), y = Math.min(...l.map((q) => q.y)); return { x, y, w: Math.max(...l.map((q) => q.x + q.w)) - x, h: Math.max(...l.map((q) => q.y + q.h)) - y }; };
export function match(truth, draft, part = false) {
  const R = arrange(draft).rects, by = (n) => draft.rooms.find((r) => r.name === n), some = part ? truth.filter((t) => R[by(t.name)?.id]) : truth, A = span(some), l = Object.values(R); if (!l.length) return { mean: 0, each: {} }; const B = span(part ? some.map((t) => R[by(t.name).id]) : l), kx = part ? 0.3048 : B.w / A.w, ky = part ? 0.3048 : B.h / A.h, each = {}; let sum = 0, all = 0;
  for (const t of some) { const r = by(t.name), q = r && R[r.id], b = { x: (t.x - A.x) * kx + B.x, y: (t.y - A.y) * ky + B.y, w: t.w * kx, h: t.h * ky }, area = b.w * b.h; let v = 0; if (q) { const i = Math.max(0, Math.min(q.x + q.w, b.x + b.w) - Math.max(q.x, b.x)) * Math.max(0, Math.min(q.y + q.h, b.y + b.h) - Math.max(q.y, b.y)); v = i / (area + q.w * q.h - i); } each[t.name] = v; sum += v * area; all += area; } return { mean: sum / all, each };
}
export function live(floors, seed, log = null) {
  const rnd = dice(seed + 5), left = floors.map((f) => f.filter((r) => r.name !== 'Stairs')); let s = startSteps(), asked = 0; const trouble = [], truth = (n, f) => floors[f].find((r) => r.name === n), full = (r, f) => { const [a, b] = said(r, f); return `${a} x ${b} feet`; };
  // The owner looks at the plan and sees a room that lies too far to one side.
  const nudged = {}, wrong = (s, F) => { const R = arrange(s.draft).rects; for (const r of s.draft.rooms) { const t = F.find((v) => v.name === r.name); if ((nudged[r.id] ?? 0) > 1 || !t || t.stairs || r.side !== t.side || !r.from) continue; const k = r.side === 'up' || r.side === 'down', p = k ? 'x' : 'y', h = F.find((v) => v === t.from), d = Math.round(t[p] - h[p] - (R[r.id][p] - R[r.from][p]) / FT); if (Math.abs(d) >= 2) return { r, d, k }; } return null; };
  for (; asked < 260; asked++) {
    const q = question(s), f = s.at ?? 0, c = s.cur, me = c?.name && truth(c.name, f); let a; const best = () => { const l = q.options.filter((o) => o.draft).map((o) => { const d = structuredClone(o.draft), x = d.rooms.find((r) => r.id === 'new'); if (x) x.name = c.name; return { v: o.v, m: match(floors[f], d, true) }; }); return l.sort((x, y) => y.m.mean - x.m.mean)[0].v; };
    if (q.ask === 'done') break; switch (q.ask) {
      case 'room': { const r = left[f].shift(); a = { text: rnd() < 0.5 ? `${r.name}, ${full(r, f)}` : r.name.toLowerCase() }; break; }
      case 'next': { const off = wrong(s, floors[f]); if (off && (nudged[off.r.id] ?? 0) < 2) { nudged[off.r.id] = (nudged[off.r.id] ?? 0) + 1; a = { text: `move the ${off.r.name.toLowerCase()} ${Math.abs(off.d)} feet ${off.k ? (off.d < 0 ? 'to the left' : 'to the right') : off.d < 0 ? 'up' : 'down'}` }; break; } const r = left[f].shift(); if (!r) { a = { pick: ['finish'] }; break; } const w = rel(r.from, r.side, f), k = rnd(), plain = look(r.from, f) === 'up'; a = { text: k < 0.35 && plain ? `${r.name.toLowerCase()} ${WORD[w]} of the ${r.from.name.toLowerCase()}, ${full(r, f)}`.replace('ahead of', 'ahead from').replace('me of', 'me in') : k < 0.7 ? r.name.toLowerCase() : `${r.name.toLowerCase()} from the ${r.from.name.toLowerCase()}, ${full(r, f)}` }; break; }
      case 'from': a = { pick: [s.draft.rooms.find((r) => r.name === me.from.name)?.id ?? q.options[0].v] }; break;
      case 'where': a = q.options.some((o) => o.v === `side:${me.side}`) ? { pick: [`side:${me.side}`] } : (trouble.push(`no wall for ${c.name}`), { pick: [q.options[0].v] }); break;
      case 'size': a = { text: full(me, f) }; break; case 'inside': a = { pick: ['out'] }; break; case 'spot': { a = { pick: [best()] }; const h = truth(me.from.name, f), k = me.side === 'up' || me.side === 'down', off = k ? me.x - h.x : me.y - h.y; if (off > 1 && off !== (k ? h.w - me.w : h.h - me.h)) a = { text: `${off} feet from the ${{ ahead: 'far', behind: 'near', left: 'left', right: 'right' }[rel(me.from, k ? 'left' : 'up', f)]} end` }; break; } case 'share': a = { pick: ['own'] }; break; case 'arrive': case 'shift': case 'view': a = { pick: [best()] }; break; case 'how': a = { pick: ['door'] }; break; case 'windows': a = { pick: [rnd() < 0.5 ? q.options[0].v : 'none'] }; break;
      case 'space': trouble.push(`no space for ${c.name}`); a = { pick: [q.options.some((o) => o.v === 'fit') ? 'fit' : 'drop'] }; break; case 'up': a = { pick: [f + 1 < floors.length ? 'yes' : 'no'] }; break;
      case 'empty': trouble.push(`empty place ${q.gap.w.toFixed(1)} x ${q.gap.h.toFixed(1)}`); a = { pick: ['leave'] }; break; case 'right': a = { pick: ['yes'] }; break; default: throw new Error(`unknown question ${q.ask}`);
    }
    const r = answer(s, a); if (log) log(`${q.text}\n     > ${JSON.stringify(a)}\n     < ${r.say}`, s, q); if (!r.understood) { trouble.push(`not understood: ${q.ask} ${JSON.stringify(a)}`); if (trouble.filter((t) => /understood/.test(t)).length > 3) break; } s = r.state;
  }
  return { state: s, asked, trouble, score: draftsOf(s).map((d, i) => match(floors[i] ?? [], d.draft)), bad: draftsOf(s).flatMap((d) => drawDraft(d.draft).trouble.filter((t) => t.kind === 'room')) };
}

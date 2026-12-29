// One description can fit several homes: "on the left" may be meant as you walk into a room or as seen from the front door, and
// in a hallway people turn around. This file lists every reading, draws each one, drops what cannot be and ranks the rest.
// A reading: { inside: 'walk' | 'door', face: { room: the way the speaker looks in it }, side: { room: wall }, spot: { room: 'near' | 'far' },
// corner: { room: true if a door in the far left or right corner is in the side wall, not in the far wall } }.
import { BACK, SIDES, bestBoxes, boxCost, drawDraft, hurry, hurried, keepCut, must, useCut } from './roomplan.js';
import { hanging, overhang } from './storeys.js';
import { isStairs } from './stairway.js';

const across = (side) => side === 'left' || side === 'right', isCloset = (r) => r.type === 'storage' && (r.inside || /closet|wardrobe/i.test(r.name));
const combine = (lists, most) => lists.reduce((all, l) => all.flatMap((a) => l.map((b) => ({ R: merge(a.R, b.R), prior: a.prior + b.prior }))).sort((p, q) => q.prior - p.prior).slice(0, most), [{ R: {}, prior: 0 }]);
const merge = (a, b) => { const out = { ...a }; for (const [k, v] of Object.entries(b)) out[k] = typeof v === 'object' ? { ...out[k], ...v } : v; return out; };

// Where the rooms lie, as text: two layouts with the same text look the same to an owner.
const layout = (d, rects) => d.rooms.filter((r) => r.from && !isCloset(r) && r.steps !== 'well').map((r) => { const h = rects[r.from], q = rects[r.id]; if (!h || !q) return `${r.name}?`; const f = across(r.side), span = f ? h.h - q.h : h.w - q.w, off = f ? q.y - h.y : q.x - h.x; return { key: `${r.name} ${r.side}`, off, span }; });
const same = (a, b) => a.every((v, i) => v.key === b[i].key), shifted = (a, b) => a.some((v, i) => v.key === b[i].key && Math.abs(v.off - b[i].off) > 1.2);
const contents = (d) => [...d.openings.filter((o) => o.type === 'window').map((o) => `${d.rooms.find((r) => r.id === o.room)?.name} ${o.side}`), ...d.rooms.filter(isCloset).map((r) => `${r.name} ${r.side}`)].sort().join();

// What speaks against a reading before anything is drawn.
function bias(d, prior) { let v = prior; for (const o of d.openings) { const r = d.rooms.find((q) => q.id === o.room); if (r?.from && o.type === 'window' && o.told && o.side === BACK[r.side]) v -= 1.5; } for (const r of d.rooms) { const h = d.rooms.find((q) => q.id === r.from); if (h?.from && r.side === BACK[h.side]) v -= isCloset(r) ? 0.2 : 6; } return v; }
const SHARE = 0.3; // how much a point of the division counts
// How likely a drawn reading is a real home.
function fit(d, prior) {
  const { rects, trouble } = drawDraft(d), l = Object.values(rects), xs = l.flatMap((q) => [q.x, q.x + q.w]), ys = l.flatMap((q) => [q.y, q.y + q.h]), box = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); let v = prior;
  for (const t of trouble) v -= { room: 6, apart: 3 }[t.kind] ?? 1.5; for (const o of d.openings) { const r = d.rooms.find((q) => q.id === o.room); if (r?.from && o.type === 'window' && o.told && o.side === BACK[r.side]) v -= 1.5; }
  for (const r of d.rooms) { const h = d.rooms.find((q) => q.id === r.from); if (h?.from && r.side === BACK[h.side]) v -= isCloset(r) ? 0.2 : 6; } if (d.box && !hurried()) v -= Math.min(8, (boxCost(d) ?? 30) * SHARE); return { v: v - 4.5 * overhang(d, rects) - 3 * hanging(d, rects) + (2 * l.reduce((s, q) => s + q.w * q.h, 0)) / box, rects };
}

// build(reading) -> { state, chosen: names of rooms whose wall the app chose }. Returns the layouts, the most likely first.
export function layouts(build, facts, rough = false) {
  const base = build({}); if (!base) return []; const d = base.state.draft, by = (id) => d.rooms.find((r) => r.id === id), said = new Set(facts.filter((f) => f.do === 'add_room' && f.side).map((f) => f.room)), spots = new Set(facts.filter((f) => f.spot).map((f) => f.room)), lists = [];
  for (const h of d.rooms) {
    if (h.from ? isStairs(h) : !h.facing) continue; const kids = d.rooms.filter((r) => r.from === h.id && !isCloset(r) && !isStairs(r) && said.has(r.name)); if (!kids.length) continue; const turn = (r, face) => SIDES[(SIDES.indexOf(r.side) - SIDES.indexOf(h.side ?? h.facing) + SIDES.indexOf(face) + 4) % 4];
    const look = h.side ?? h.facing, plain = d.box && h.from && facts.some((f) => f.do === 'add_room' && f.side === 'ahead' && !f.spot && kids.some((r) => r.name === f.room)); lists.push((h.from ? [[look, 0], ['up', plain ? -3 : -1], ['down', plain ? -4 : -2], [BACK[look], -2.5]] : [[look, 0], ['up', -1], ...SIDES.map((v) => [v, (v === BACK[look] ? -3 : -2) * (d.box && d.below ? 3 : 1)])]).filter(([face], i, l) => l.findIndex((v) => v[0] === face) === i && kids.every((r) => !h.from || turn(r, face) !== BACK[h.side])).map(([face, prior]) => ({ R: face === look ? {} : { face: { [h.name]: face } }, prior })));
    if (across(h.side) && !spots.has(h.name) && h.type === 'hallway') lists.push([{ R: {}, prior: 0 }, { R: { spot: { [h.name]: 'far' } }, prior: -0.1 }, { R: { spot: { [h.name]: 'near' } }, prior: -0.1 }]);
  }
  const up = d.rooms.find((r) => r.steps === 'up'), beside = up && d.rooms.some((r) => r !== up && r.from === up.from && !isCloset(r) && (r.side === up.side || spots.has(r.name))); if (beside && across(up.side)) lists.push([{ R: {}, prior: 0 }, { R: { spot: { [up.name]: 'near' } }, prior: -0.1 }, { R: { spot: { [up.name]: 'far' } }, prior: -0.1 }]); // the order of the stairs and a room on one wall
  const loose = base.chosen.map((n) => d.rooms.find((r) => r.name === n)).filter((r) => r && !isCloset(r)).slice(0, 4); for (const f of facts) if (f.do === 'add_room' && f.side === 'ahead' && ['left', 'right'].includes(f.spot)) lists.push([{ R: {}, prior: 0 }, { R: { corner: { [f.room]: true } }, prior: -0.4 }]); if (loose.length && !d.box) lists.push([{ R: {}, prior: 0 }, ...loose.flatMap((r) => SIDES.filter((s) => s !== r.side && s !== BACK[by(r.from).side ?? 'up']).map((s) => ({ R: { side: { [r.name]: s } }, prior: -0.5 })))]);
  if (d.below) for (const r of d.rooms) { const h = by(r.from), rel = facts.find((f) => f.do === 'add_room' && f.room === r.name)?.side; if (h && !h.from && !isCloset(r) && !isStairs(r) && ['left', 'right'].includes(rel)) lists.push([{ R: {}, prior: 0 }, { R: { ahead: { [r.name]: true } }, prior: -0.5 }]); } // "on the right side of the landing" may be the right end of the far wall
  const slow = d.below; let ways = combine(lists.map((l) => (l.length ? l : [{ R: {}, prior: 0 }])), 48);
  // An upper floor takes longer to work out: a quick look finds the best readings, and those are worked out in full.
  if (slow) ways = hurry(() => ways.map((w) => ({ ...w, v: insides(build, w.R, w.prior, ['walk'])[0].v }))).sort((p, q) => q.v - p.v).slice(0, 10);
  if (d.box && !hurried()) { // one search over all readings finds the best division for each
    const all = hurry(() => ways.flatMap((w) => ['walk', 'door'].map((inside) => { const R = { ...w.R, inside }, b = build(R), prior = w.prior + (inside === 'door' ? (Object.values(w.R.face ?? {}).includes('up') ? 0.5 : d.below ? -0.05 : -0.4) : 0); return { ...b, R, prior, draft: b.state.draft, group: b.state.draft.rooms.filter((r) => r.from === d.rooms[0].id && !isCloset(r) && !isStairs(r)).map((r) => (r.any ? '*' : r.side)), bias: -bias(b.state.draft, prior) / SHARE }; }))), seen = new Set(), found = bestBoxes(all);
    for (const f of found ?? []) useCut(all[f.k].draft, f.cut, f.sides);
    const l = (found ?? []).filter(({ k }) => { const key = JSON.stringify([all[k].draft.rooms.map((r) => [r.name, r.side]), contents(all[k].draft)]); return !seen.has(key) && seen.add(key); }).map((f) => ({ ...f, sides: all[f.k].draft.rooms.filter((r) => !isCloset(r)).map((r) => r.side).join() })).filter((f, i, m) => i < 2 || m.findIndex((o) => o.sides === f.sides) === i).slice(0, 7).map(({ k }) => { const c = all[k]; return { ...c, ...fit(c.draft, c.prior) }; }).filter((c) => c.draft.cut.facts).sort((p, q) => q.v - p.v); const plain = ways.find((w) => !Object.keys(w.R).length);
    // If the words taken literally do not give a rectangle, that plan is offered too, with the outline it then has.
    if (!l.length && !must(d)) return layouts((R) => build({ ...R, free: true }), facts, rough); // the words do not fit in one rectangle
    if (l.length && plain && !must(d) && !l.some((c) => c.prior > -0.9)) { const b = build({ inside: 'walk', free: true }), f = fit(b.state.draft, 0); if (f.v > -6) l.push({ ...b, R: { inside: 'walk', free: true }, prior: 0, draft: b.state.draft, ...f, v: l[0].v - 0.6 }); l.sort((p, q) => q.v - p.v); }
    if (l.length) return l.map((c) => ({ ...c, at: layout(c.draft, c.rects) }));
  }
  if (rough && d.below) return ways.slice(0, 1); if (d.box && !hurried()) ways = ways.slice(0, 1);
  const seen = new Map(); for (const { R, prior } of ways) { const c = insides(build, R, prior, slow ? ['walk'] : undefined)[0], key = JSON.stringify(R); if (!seen.has(key) || seen.get(key).v < c.v) seen.set(key, { ...c, prior }); }
  // There, windows and closets are turned in the best layouts only.
  if (slow) for (const [key, c] of [...seen].sort((a, b) => b[1].v - a[1].v).slice(0, 4)) { const { inside, ...R } = c.R, o = insides(build, R, c.prior, ['door'])[0]; if (o.v > c.v) seen.set(key, o); }
  return [...seen.values()].sort((a, b) => b.v - a.v).map((c) => ({ ...c, at: layout(c.state.draft, c.rects) }));
}
// The readings of windows and closets for one layout.
export function insides(build, R, prior = 0, ways = ['walk', 'door']) { return ways.map((inside) => { const b = build({ ...R, inside }), turned = Object.values(R.face ?? {}).includes('up'); return { ...b, R: { ...R, inside }, ...fit(b.state.draft, prior + (turned && inside === 'door' ? 0.5 : 0)) }; }).sort((a, b) => b.v - a.v); }

// The pictures worth showing: layouts that really differ and are not much less likely than the best one.
export function distinct(list, most = 4) {
  const out = list.slice(0, 1); for (const c of list) if (out.length < most && c.v > list[0].v - 4 && !out.some((o) => same(o.at, c.at))) out.push(c);
  for (const c of list) if (out.length < most && c.v > list[0].v - 1.5 && !out.some((o) => same(o.at, c.at) && !shifted(o.at, c.at))) out.push(c); return out;
}
export const differ = (list) => (list.length > 1 && list[1].v > list[0].v - 2.5 && contents(list[0].state.draft) !== contents(list[1].state.draft) ? list : list.slice(0, 1));

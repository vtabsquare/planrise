import test from 'node:test';
import assert from 'node:assert/strict';
import { stack, createWalker, lineUp, joinStairs, stairFault, SLAB } from '../public/js/building.js';
import { emptyPlan, findRooms, toMetres } from '../public/js/model.js';
import { areasOf, costOf, estimate, inWords, money, FEET } from '../public/js/cost.js';
import { closeOff } from '../public/js/closeoff.js';
import { openUp } from '../public/js/text.js';
import { furnish } from '../public/js/furnish.js';

const K = 0.02; // metres per pixel
// A 9 x 7 m floor drawn from (ox, oy): one inside wall with a door, U-shaped stairs in a corner.
function floor(ox, oy, extra = {}) {
  let n = 0; const wall = (x1, y1, x2, y2) => ({ id: `w${n++}`, x1: ox + x1 / K, y1: oy + y1 / K, x2: ox + x2 / K, y2: oy + y2 / K, t: 0.2 / K });
  const walls = [wall(0, 0, 9, 0), wall(0, 7, 9, 7), wall(0, 0, 0, 7), wall(9, 0, 9, 7), wall(5, 0, 5, 7)];
  const st = (id, y1, y2) => ({ id, x1: ox + 1 / K, x2: ox + 3.2 / K, y1: oy + y1 / K, y2: oy + y2 / K, along: 0, steps: 8 });
  return { ...emptyPlan(), walls, mPerPx: K, openings: [{ id: 'd', wall: 'w4', type: 'door', pos: 3 / K, width: 0.9 / K }, { id: 'f', wall: 'w1', type: 'door', pos: 3.5 / K, width: 1 / K }],
    stairs: [{ ...st('a', 0.2, 1.2), start: { x: ox + 3.4 / K, y: oy + 0.7 / K } }, st('b', 1.25, 2.25)], ...extra };
}
const down = (p) => ({ ...p, stairs: p.stairs.map((s) => ({ ...s, start: undefined, down: true })) });
const world = (L, r) => ({ x: r.x + L.off.x, z: r.z + L.off.z });

test('floors line up and a visitor can climb from the bottom to the top and back', () => {
  const plans = [floor(40, 60), floor(300, 20), down(floor(90, 500))];
  for (const p of plans.slice(1)) p.align = lineUp(plans[0], p);
  const levels = stack(plans);
  for (const L of levels) assert.ok(Math.abs(L.off.x) < 0.06 && Math.abs(L.off.z) < 0.06, `offset ${L.off.x} ${L.off.z}`);
  assert.equal(levels[2].y.toFixed(2), (2 * (2.7 + SLAB)).toFixed(2));
  assert.deepEqual(levels.map((L) => L.runs.length), [1, 1, 0], 'the top floor does not repeat the stairs');
  const items = levels.map((L) => furnish(L.geo, L)), walker = createWalker(levels, items);
  const at = (L, r) => { const p = world(L, r); let best = null; for (const k of r.cells) { const c = walker.centre(L.index, k), s = walker.on(L.index, c.x, c.z); if (s && !s.ramp && (!best || Math.hypot(c.x - p.x, c.z - p.z) < best.d)) best = { ...s, d: Math.hypot(c.x - p.x, c.z - p.z) }; } return best; };
  const big = (L) => L.rooms.reduce((a, b) => (a.x > b.x ? a : b)); // the room without the stairs
  const from = at(levels[0], big(levels[0])), to = at(levels[2], big(levels[2]));
  for (const [a, b] of [[from, to], [to, from]]) {
    const way = walker.search(a, new Map([[walker.id(b), 1]])); assert.ok(way, 'there is a way');
    for (let i = 1; i < way.path.length; i++) assert.ok(Math.abs(way.path[i].y - way.path[i - 1].y) <= 0.56, 'no jumps');
    const pts = walker.smooth(way.path); let y = pts[0].y; assert.ok(pts.length < 60);
    for (let i = 1; i < pts.length; i++) { const p = pts[i - 1], q = pts[i], d = Math.hypot(q.x - p.x, q.z - p.z); for (let t = 0; t <= d; t += 0.03) { const s = walker.stand(p.x + ((q.x - p.x) * t) / (d || 1), p.z + ((q.z - p.z) * t) / (d || 1), y); assert.ok(s, 'the walk is never blocked'); y = s.y; } }
    assert.ok(Math.abs(y - b.y) < 0.1);
  }
});

test('an upper floor smaller than the lower one still finds its place', () => {
  const low = floor(0, 0), up = floor(700, 90); // the same house without its right-hand part
  up.walls = up.walls.filter((w) => w.id !== 'w3').map((w) => (['w0', 'w1'].includes(w.id) ? { ...w, x2: 700 + 5 / K } : w));
  up.align = lineUp(low, up); const [, L] = stack([low, up]);
  assert.ok(Math.abs(L.off.x) < 0.11 && Math.abs(L.off.z) < 0.11, `offset ${L.off.x} ${L.off.z}`);
});

test('a split parts an open room without a wall', () => {
  const p = floor(0, 0, { stairs: [] }); p.splits = [{ id: 's', x1: 0, y1: 4 / K, x2: 5 / K, y2: 4 / K }];
  const geo = toMetres(p), { rooms, grid } = findRooms(geo); assert.equal(rooms.length, 3);
  assert.ok(!grid.cells.some((v) => v < -1));
  const whole = findRooms(toMetres({ ...p, splits: [] })).rooms; assert.equal(whole.length, 2);
  assert.ok(Math.abs(rooms.reduce((s, r) => s + r.area, 0) - whole.reduce((s, r) => s + r.area, 0)) < 0.1);
  const levels = stack([p]), walker = createWalker(levels, [[]]), c = walker.on(0, 1 + 2.5, 1 + 2); assert.ok(walker.straight({ x: 3.5, z: 3, y: 0 }, { x: 3.5, z: 6, y: 0 }) && c, 'and people walk across it');
});

test('steps lead from the ground up to the door', () => {
  const p = floor(0, 0, { stairs: [] }); p.stairs = [{ id: 'e', x1: 2.8 / K, x2: 4.2 / K, y1: 7.1 / K, y2: 8 / K, along: 1, steps: 2, out: true, up: -1 }];
  const levels = stack([p]); assert.ok(levels.plinth > 0.4);
  const walker = createWalker(levels, [[]]); let y = -levels.plinth; const seen = new Set();
  for (let z = 10; z > 6; z -= 0.05) { const s = walker.stand(4.5, z, y); assert.ok(s, `blocked at ${z}`); y = s.y; seen.add(y.toFixed(2)); }
  assert.equal(y, 0); assert.equal(seen.size, 4, 'ground, two steps, house');
});

test('the cost is the built area times the rate', () => {
  const p = floor(0, 0, { stairs: [] }); p.areas = [{ id: 'a', kind: 'patio', name: 'Porch', x1: 0, x2: 4 / K, y1: 7.1 / K, y2: 9.1 / K }, { id: 'b', kind: 'garden', name: 'Garden', x1: 5 / K, x2: 9 / K, y1: 7.1 / K, y2: 12 / K }];
  const L = stack([p]), a = areasOf(L[0]); assert.ok(Math.abs(a.indoor - 9.2 * 7.2) < 2, `${a.indoor}`); assert.ok(Math.abs(a.outdoor - 8) < 0.6, `${a.outdoor}`);
  const e = estimate(L, costOf({ rate: 100, unit: 'm', share: 50 })); assert.equal(e.price, e.charged * 100); assert.equal(e.charged, Math.round(e.indoor + e.outdoor / 2));
  assert.ok(Math.abs(estimate(L, costOf({ rate: 1, unit: 'ft', share: 0 })).price / (a.indoor * FEET) - 1) < 0.01);
  assert.deepEqual(costOf({ rate: 'x', unit: 'mile', share: 900, currency: '__proto__' }), costOf()); assert.match(money(6463800, 'INR'), /64,63,800/); assert.equal(inWords(6463800, 'INR'), 'about 64.6 lakh');
});
test('a lobby is parted from the open air, and a shut room gets its doorway', () => {
  const p = floor(0, 0, { stairs: [] }), at = (x, y, out) => ({ x: x / K, y: y / K, out });
  p.walls = p.walls.filter((w) => w.id !== 'w4').concat([{ id: 'c', x1: 3 / K, y1: 0, x2: 3 / K, y2: 3 / K, t: 0.2 / K }, { id: 'd', x1: 3 / K, y1: 5 / K, x2: 3 / K, y2: 7 / K, t: 0.2 / K }]); p.openings = []; p.areas = [];
  const next = closeOff(p, [at(1.5, 3.5, false), at(6, 3.5, true)]); assert.equal(findRooms(toMetres(next)).rooms.length, 2); assert.equal(next.openings.length, 1); assert.equal(next.openings[0].type, 'door'); assert.equal(closeOff(p, [at(1.5, 3.5, false)]), p);
  const q = floor(0, 0, { stairs: [] }); assert.deepEqual(openUp(q).openings, q.openings);
});

// ---- Stairs that lead somewhere ----
test('stairs that end at a wall are reported, and turned the right way when floors are joined', () => {
  const good = floor(100, 100), above = down(floor(100, 100)), wrong = structuredClone(good); assert.equal(stairFault(stack([good, above]), 0), null);
  // The same two flights, closer to the wall and climbed from that side.
  wrong.stairs.forEach((s) => { s.x1 -= 0.6 / K; s.x2 -= 0.6 / K; }); wrong.stairs = [{ ...wrong.stairs[0], start: { x: 100 + 0.3 / K, y: 100 + 0.7 / K } }, wrong.stairs[1]]; assert.match(stairFault(stack([wrong, above]), 0), /wall|open floor/);
  assert.match(stairFault(stack([{ ...good, stairs: [] }, above]), 0), /no stairs/); assert.equal(stairFault(stack([good]), 0), null);
  const p = { ...floor(100, 100), stairs: [] }, plans = [p, floor(100, 100)]; plans[1].stairs.forEach((s) => { delete s.start; }); assert.ok(joinStairs(plans) > 0); assert.equal(p.stairs.length, 2); assert.equal(stairFault(stack(plans), 0), null);
});

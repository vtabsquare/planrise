import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyPlan, turnStairs, edgeOf } from '../public/js/model.js';
import { runOf, readStairs, newStairs, moveStairs, fitStairs, rotateStairs, mirrorStairs, reshapeStairs, setWidth } from '../public/js/stairs.js';
import { stack, createWalker, stairRails } from '../public/js/building.js';
import { detectPlan } from '../public/js/detect.js';
import { raster } from './plans.js';

const K = 0.02, near = (a, b, m = 0.5) => assert.ok(Math.abs(a - b) < m, `${a} is not ${b}`);
const W = (id, x1, y1, x2, y2) => ({ id, x1: x1 / K, y1: y1 / K, x2: x2 / K, y2: y2 / K, t: 0.2 / K });
const room = () => ({ ...emptyPlan(), mPerPx: K, walls: [W('a', 0, 0, 9, 0), W('b', 0, 8, 9, 8), W('c', 0, 0, 0, 8), W('e', 9, 0, 9, 8)], stairs: [] });
const boxOf = (p, id) => readStairs(runOf(p, id)).box, climbable = (p, id) => {
  const up = { ...room(), align: { x: 0, y: 0, bx: 0, by: 0 } }, levels = stack([p, up]), run = levels[0].runs[0], walker = createWalker(levels, [[], []]); assert.equal(levels[0].runs.length, 1); assert.ok(run.climbs);
  const goals = new Map(); for (const k of levels[1].rooms[0].cells) { const c = walker.centre(1, k), s = walker.on(1, c.x, c.z); if (s && !s.ramp) goals.set(walker.id(s), 1); } const from = levels[0].rooms[0].cells.map((k) => walker.centre(0, k)).map((c) => walker.on(0, c.x, c.z)).find((q) => q && !q.ramp);
  assert.ok(walker.search(from, goals), `${id}: no way up`); return run;
};
test('stairs of every shape can be placed, turned, flipped, widened and climbed', () => {
  for (const [shape, flights] of [['straight', 1], ['l', 2], ['u', 2]]) for (let turns = 0; turns < 4; turns++) for (const flip of [false, true]) {
    const p = room(), id = newStairs(p, shape, { x: 225, y: 200 }, { x: 225, y: 200 }, true); for (let i = 0; i < turns; i++) rotateStairs(p, id); if (flip) mirrorStairs(p, id);
    assert.equal(p.stairs.length, flights); assert.equal(readStairs(runOf(p, id)).shape, shape, `${shape} ${turns} ${flip}`); climbable(p, `${shape} ${turns} ${flip}`);
    turnStairs(p, id); assert.equal(readStairs(runOf(p, id)).shape, shape); climbable(p, `${shape} ${turns} ${flip} the other way`);
  }
});
test('an L-shaped stair moves and resizes as one', () => {
  const p = room(), id = newStairs(p, 'l', { x: 100, y: 300 }, { x: 250, y: 150 }, false), other = runOf(p, id)[1].id; assert.deepEqual(boxOf(p, id), { x1: 100, y1: 150, x2: 250, y2: 300 });
  moveStairs(p, runOf(p, other).map((f) => f.id), 20, 10); assert.deepEqual(boxOf(p, other), { x1: 120, y1: 160, x2: 270, y2: 310 });
  for (const which of [id, other]) { fitStairs(p, which, { x1: 120, y1: 110, x2: 320, y2: 310 }); assert.deepEqual(boxOf(p, which), { x1: 120, y1: 110, x2: 320, y2: 310 }); assert.deepEqual(runOf(p, which).map((f) => f.id), [id, other]); near(readStairs(runOf(p, id)).wide, 50); }
  setWidth(p, other, 40); near(readStairs(runOf(p, id)).wide, 40); assert.deepEqual(boxOf(p, id), { x1: 120, y1: 110, x2: 320, y2: 310 });
  for (const f of p.stairs) f.count = 18; assert.equal(climbable(p, 'counted').treads.length, 18); for (const f of p.stairs) f.count = 4; const run = climbable(p, 'too few'); assert.equal(run.treads.length, run.least);
});
test('another shape stays inside the room', () => {
  const hall = { x1: 20, y1: 100, x2: 300, y2: 200 }, fits = (b) => { const x = Math.max(0, Math.min(b.x2, hall.x2) - Math.max(b.x1, hall.x1)), y = Math.max(0, Math.min(b.y2, hall.y2) - Math.max(b.y1, hall.y1)); return (x * y) / ((b.x2 - b.x1) * (b.y2 - b.y1)); };
  for (const shape of ['l', 'u']) { const p = { ...room(), stairs: [{ id: 's', x1: 40, y1: 150, x2: 220, y2: 190, along: 0, steps: 13, start: { x: 40, y: 170 } }] }; const id = reshapeStairs(p, 's', shape, fits, hall); assert.equal(readStairs(runOf(p, id)).shape, shape); const b = boxOf(p, id); assert.ok(fits(b) > 0.97, `${shape} ${JSON.stringify(b)}`); }
});
test('an L-shaped stair with a short leg is read from the picture', () => {
  const S = 80, line = (x1, y1, x2, y2) => [60 + Math.min(x1, x2) * S, 60 + Math.min(y1, y2) * S, Math.abs(x2 - x1) * S + 2, Math.abs(y2 - y1) * S + 2];
  const walls = [[0, 0, 9.6, 0, 0.2, []], [0, 7, 9.6, 7, 0.2, [['door', 2, 0.9]]], [0, 0, 0, 7, 0.2, []], [9.6, 0, 9.6, 7, 0.2, []], [4, 0, 4, 7, 0.15, [['door', 5.8, 0.9]]]];
  for (const [n, m] of [[2, 10], [9, 3]]) for (const swap of [false, true]) {
    const t = 0.275, L = []; for (let i = 0; i <= n; i++) L.push([0, 1 + i * t, 1, 1 + i * t]); for (let i = 0; i <= m; i++) L.push([1 + i * t, 0, 1 + i * t, 1]); L.push([0, 0, 0, 1 + n * t], [1, 1, 1, 1 + n * t], [0, 0, 1 + m * t, 0], [1, 1, 1 + m * t, 1]);
    const plan = detectPlan(raster({ scale: S, margin: 60, w: 9.6, h: 7, rooms: [], walls }, { dots: L.map(([a, b, c, d]) => (swap ? line(5.2 + b, 1.6 + a, 5.2 + d, 1.6 + c) : line(5.2 + a, 1.6 + b, 5.2 + c, 1.6 + d))) }));
    assert.deepEqual(plan.stairs.map((s) => s.steps).sort((a, b) => a - b), [n, m].sort((a, b) => a - b)); assert.equal(plan.walls.length, 5);
  }
});
test('the outline of a room follows its cells', () => {
  const lines = edgeOf(new Set([11, 12, 21]), 10), length = lines.reduce((s, [a, b, c, d]) => s + c - a + d - b, 0); assert.equal(length, 8); assert.equal(lines.length, 6);
});

// A rail across the way from one step to the next closes the stairs.
const closed = (run, grid) => { const rails = stairRails(run, grid), T = run.treads, out = [], mid = (t) => [(t.x1 + t.x2) / 2, (t.z1 + t.z2) / 2]; assert.ok(rails.length); for (let i = 0; i + 1 < T.length; i++) { const p = T[i].landing ? T[i + 1] : T[i], [a, b] = mid(p), l = T[i].landing ? T[i] : T[i + 1].landing ? T[i + 1] : null, [c, d] = l ? [p.along ? a : (l.x1 + l.x2) / 2, p.along ? (l.z1 + l.z2) / 2 : b] : mid(T[i + 1]); for (const r of rails) { const e = 1e-6, across = r.x1 === r.x2 ? (a - r.x1) * (c - r.x1) < 0 && Math.min(b, d) > r.z1 - e && Math.max(b, d) < r.z2 + e : (b - r.z1) * (d - r.z1) < 0 && Math.min(a, c) > r.x1 - e && Math.max(a, c) < r.x2 + e; if (across) out.push(i); } } return out; };
test('no rail stands across the way up, and the gap between two flights keeps its rail', () => {
  for (const shape of ['straight', 'l', 'u']) for (let turns = 0; turns < 4; turns++) for (const flip of [false, true]) for (const wide of [null, 45]) {
    const p = room(), id = newStairs(p, shape, { x: 225, y: 200 }, { x: 225, y: 200 }, true); for (let i = 0; i < turns; i++) rotateStairs(p, id); if (flip) mirrorStairs(p, id); if (wide) setWidth(p, id, wide);
    const L = stack([p, { ...room(), align: { x: 0, y: 0, bx: 0, by: 0 } }])[0]; assert.deepEqual(closed(L.runs[0], L.grid), [], `${shape} ${turns} ${flip} ${wide}`);
  }
});

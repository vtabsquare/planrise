// The plan check: known plans are damaged on purpose. It must mend what the picture proves, ask about the rest, and change nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPlan } from '../public/js/detect.js';
import { emptyPlan, findRooms, toMetres } from '../public/js/model.js';
import { applyChanges, checkPlan, settleSize, sizeFrom, stretchOf } from '../public/js/check.js';
import { prover, removable } from '../public/js/proof.js';
import { home, sketch, raster } from './plans.js';

const K = 80, M = 90;
// patch: [x1, y1, x2, y2, grey] in metres; paints over the picture.
function look(p, patches = [], o = {}) {
  const im = raster(p, o); for (const [a, b, c, d, v] of patches) for (let y = Math.round(M + b * K); y < M + d * K; y++) for (let x = Math.round(M + a * K); x < M + c * K; x++) { const i = (y * im.width + x) * 4; if (im.data[i] < 120) im.data.fill(v, i, i + 3); }
  const plan = { ...emptyPlan(), ...detectPlan(im) }; plan.mPerPx = 1 / K; return { plan, im, votes: [{ s: 1 / K, weight: 2 }, { s: 1 / K, weight: 2 }] };
}
const done = ({ plan, im, votes }) => { const r = checkPlan(plan, im, votes); return { ...r, after: applyChanges(r.plan, r.repairs.map((q) => q.change)) }; };
const holes = (p) => p.openings.length, rooms = (p) => findRooms(toMetres(p)).rooms.length, whole = home.walls.flatMap((w) => w[5]).length;
const at = (l, x, y) => { const mx = ((l.x1 + l.x2) / 2 - M) / K, my = ((l.y1 + l.y2) / 2 - M) / K; return Math.hypot(mx - x, my - y) < 1; };

for (const [name, p, o] of [['a clean plan', home, {}], ['a noisy photo', home, { shade: .4, noise: 25 }], ['a grey plan', home, { fg: 130 }], ['a line sketch', sketch, {}]]) test(`nothing is changed in ${name}`, () => {
  const r = done(look(p, [], o)); assert.deepEqual(r.repairs.map((q) => q.text), []); assert.deepEqual(r.questions.map((q) => q.text), []);
});
for (const [name, patch] of [['outside wall', [-.3, 2, .3, 2.2, 245]], ['inside wall', [1.4, 3.8, 1.6, 4.2, 245]]]) test(`a small break in the ${name} is joined`, () => {
  const r = done(look(home, [patch])); assert.equal(holes(r.after), whole); assert.equal(rooms(r.after), home.expect.rooms); assert.equal(r.questions.length, 0);
});
test('a faded piece of wall is mended, a very pale one is asked about', () => {
  const a = done(look(home, [[-.3, 1.5, .3, 2.7, 140]])); assert.equal(holes(a.after), whole); assert.equal(a.questions.length, 0);
  const b = done(look(home, [[-.3, 1.5, .3, 2.7, 185]])), fixed = holes(b.after) === whole; assert.ok(fixed || b.questions.some((q) => at(q.line, 0, 2.1)), 'neither mended nor asked');
  if (!fixed) { const q = b.questions.find((z) => at(z.line, 0, 2.1)), wall = q.options.find(([t]) => /wall/i.test(t)); assert.equal(holes(applyChanges(b.after, wall[1])), whole); }
});
test('a real door is never closed', () => { const r = done(look(home)); for (const o of r.plan.openings) assert.ok(r.after.openings.some((q) => q.id === o.id)); });

test('without a printed size one measurement is asked for, and it sets the scale', () => {
  const { plan } = look(home), s = settleSize(plan, []); assert.equal(s.sure, false); assert.notEqual(s.by, 'printed');
  const c = sizeFrom(plan, 12.24, true), n = applyChanges(plan, [c]); assert.ok(Math.abs(n.mPerPx * K - 1) < .03); assert.equal(n.scaleSet, true); assert.equal(sizeFrom(plan, 0, true), null);
  assert.equal(settleSize({ ...plan, scaleSet: true }, [{ s: 1 / K, weight: 2 }, { s: 1 / K, weight: 2 }]).sure, true);
});
test('a stretched picture is noticed only when the rooms agree', () => {
  assert.ok(Math.abs(stretchOf([1.17, 1.18, 1.19, 1.18]) - 1.18) < .02); assert.equal(stretchOf([1.01, .99, 1.02]), 1); assert.equal(stretchOf([1.2, 1.18]), 1); assert.equal(stretchOf([1.2, .9, 1.4, 1]), 1); assert.equal(stretchOf(), 1);
});
test('a drawn wall cannot be taken away by the AI, but an invented one or a double can', () => {
  const { plan, im } = look(home), pic = prover(im, plan), w = plan.walls[0], extra = { id: 'x', x1: M + 1 * K, y1: M + 7 * K, x2: M + 4 * K, y2: M + 7 * K, t: 11 };
  for (const q of plan.walls) assert.ok(!removable(pic, plan, q), JSON.stringify(q)); assert.ok(removable(pic, plan, extra));
  const twin = { ...w, id: 'y', x1: w.x1 + 2, x2: w.x2 + 2, y1: w.y1 + 2, y2: w.y2 + 2 }; assert.ok(removable(pic, { ...plan, walls: [...plan.walls, twin] }, twin));
});

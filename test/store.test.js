import test from 'node:test';
import assert from 'node:assert/strict';
import { unpack, pack, LOOK } from '../public/js/store.js';
import { emptyPlan } from '../public/js/model.js';

const plan = () => ({ ...emptyPlan(), walls: [{ id: 'w', x1: 0, y1: 0, x2: 100, y2: 0, t: 5 }] });
test('a project with floors comes back as it was saved', async () => {
  const p = { name: 'Home', roof: true, look: { ...LOOK, floor: 'marble', all: true }, floors: [{ name: 'Ground floor', plan: plan(), image: null }, { name: 'First floor', plan: { ...plan(), align: { x: 1, y: 2, bx: 3, by: 4 } }, image: null }] };
  const q = await unpack(pack(p));
  assert.equal(q.floors.length, 2); assert.deepEqual(q.look, p.look); assert.equal(q.roof, true); assert.deepEqual(q.floors[1].plan.align, p.floors[1].plan.align);
});
test('a file from the first version opens as one floor', async () => {
  const q = await unpack(JSON.stringify({ app: 'plan-walk', plan: { mPerPx: 0.02, walls: plan().walls, openings: [], rooms: [], look: { floor: 'walnut', wall: '#dcc9a8', light: 60 }, name: 'Old' } }));
  assert.equal(q.name, 'Old'); assert.equal(q.floors.length, 1); assert.equal(q.look.floor, 'walnut'); assert.deepEqual(q.floors[0].plan.splits, []);
});
test('damaged files are refused', async () => {
  const make = (change) => JSON.stringify({ app: 'plan-walk', version: 2, floors: [{ name: 'x', plan: { ...plan(), ...change } }] });
  for (const bad of ['{}', 'x', make({ mPerPx: -1 }), make({ furniture: [{ kind: 'dragon', x: 1, y: 1, w: 1, d: 1, side: 0 }] }), make({ align: { x: 'a' } })]) await assert.rejects(unpack(bad));
});

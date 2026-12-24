import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS, describe, layoutOf, placeIn, run, tidyNames } from '../public/js/agent.js';
import { cleanBrief, layOut, NoRoom, understand } from '../public/js/home.js';
import { stack, treads, createWalker } from '../public/js/building.js';
import { emptyPlan } from '../public/js/model.js';
import { furnish, lacking } from '../public/js/furnish.js';
import { piecesFor, scorePlan } from '../public/js/score.js';
import { alike, drawings, inkOf } from '../public/js/symbols.js';

const home = (text) => layOut(understand(text).brief).plans, score = (plans) => stack(plans).map((L) => scorePlan(L, { plan: plans[L.index], pieces: piecesFor(L), floors: plans.length }));
const room = (plan, name) => layoutOf(plan).rooms.find((r) => r.name === name);

test('a home made from a sentence is complete and every room can be reached', () => {
  for (const text of ['Create a 3-bedroom house, 30 x 40 feet, car parking, two floors', 'I need a 2bhk house with garden', 'one bedroom flat 6 x 8 m', 'a 5 bedroom home, three floors, 25 by 50 ft with parking']) {
    const plans = home(text), levels = stack(plans); for (const s of score(plans)) assert.deepEqual([s.score, s.missing], [100, []], text);
    const walker = createWalker(levels, levels.map((L) => piecesFor(L))), at = (L, r) => { const c = L.grid.cols; for (const k of [...r.cells].sort((a, b) => Math.hypot(((a % c) + 0.5) * 0.08 - r.x, Math.floor(a / c) * 0.08 - r.z) - Math.hypot(((b % c) + 0.5) * 0.08 - r.x, Math.floor(b / c) * 0.08 - r.z))) { const p = walker.centre(L.index, k), s = walker.on(L.index, p.x, p.z); if (s && !s.ramp) return s; } return null; };
    const start = at(levels[0], levels[0].rooms.find((r) => r.type === 'living')); for (const L of levels) for (const r of L.rooms) { const to = at(L, r); assert.ok(to && walker.search(start, new Map([[walker.id(to), 1]])), `${text}: ${r.name} on floor ${L.index}`); }
  }
  assert.equal(home('Create a 3-bedroom house, 30 x 40 feet, car parking, two floors').length, 2);
});
test('a big plot with few rooms gets a sensible house', () => {
  const { plans } = layOut({ width: 30, depth: 20, floors: [{ rooms: [{ type: 'open' }, { type: 'bathroom' }, { type: 'office' }, { type: 'bedroom' }] }, { rooms: [{ type: 'bedroom' }, { type: 'bedroom' }, { type: 'bathroom' }] }] });
  for (const L of stack(plans)) for (const r of L.rooms) assert.ok(r.area < { bathroom: 16, bedroom: 40, office: 20, open: 65 }[r.type] || r.type === 'hallway', `${r.name} ${r.area.toFixed(1)}`); for (const s of score(plans)) assert.equal(s.score, 100);
});
test('a brief from the AI is cleaned, and an impossible one is explained', () => {
  const b = cleanBrief({ width: 1e9, floors: [{ rooms: [{ type: 'bedroom', name: '<img onerror=x>' }, { type: 'dungeon' }] }] }); assert.equal(b.width, 40); assert.equal(b.floors[0].rooms.length, 1); assert.ok(!/[<>]/.test(b.floors[0].rooms[0].name));
  assert.throws(() => cleanBrief({ floors: 'x' }), NoRoom); assert.throws(() => layOut({ width: 5, depth: 6, floors: [{ rooms: Array.from({ length: 9 }, () => ({ type: 'bedroom' })) }] }), /at least/);
});
test('simple requests are understood without AI, and others are left alone', () => {
  assert.deepEqual(understand('Make the kitchen bigger').actions, [{ do: 'resize_room', room: 'kitchen', factor: 1.3 }]);
  assert.deepEqual(understand('add a bathroom beside bedroom 2').actions, [{ do: 'add_room', type: 'bathroom', beside: 'bedroom 2' }]);
  for (const t of ['make the kitchen bigger and add an island', 'make the bedroom in my house bigger', 'what is this?', 'add windows everywhere']) assert.equal(understand(t), null, t);
});
test('names from the AI are tidied and never replace a printed name', () => {
  const [plan] = home('I need a 2bhk house with garden'), L = layoutOf(plan), at = (r) => L.geo.toPlan(r.x, r.z), [p, q] = L.rooms; q.guessed = true; p.guessed = false;
  const r = tidyNames([{ do: 'name_room', name: 'WIDE ENTRANCE', ...at(p) }, { do: 'name_room', name: 'WASH AREA', ...at(q) }, { do: 'remove', id: 'w1' }], L);
  assert.deepEqual(r.map((a) => a.name ?? a.do), ['Wash area', 'remove']); assert.deepEqual(tidyNames(null, L), []);
});
test('changes are made, checked and refused with a reason', async () => {
  const [plan] = home('I need a 2bhk house with garden'), before = JSON.stringify(plan), kitchen = room(plan, 'Kitchen').area;
  const r = await run(plan, [{ do: 'resize_room', room: 'kitchen', factor: 1.25 }, { do: 'add_room', type: 'bathroom', beside: 'Bedroom 2' }, { do: 'name_room', room: 'bedroom 1', name: 'Guest <b>room' }, { do: 'add_piece', kind: 'plant', room: 'living room' },
    { do: 'add_wall', x1: 5000, y1: 5000, x2: 5400, y2: 5000 }, { do: 'add_opening', type: 'door', x: 9999, y: 9999 }, { do: 'add_piece', kind: 'rocket', room: 'kitchen' }, { do: 'constructor' }, { do: 'remove', id: 'nope' }, { do: 'set_size', width: 4000 }, null]);
  assert.equal(JSON.stringify(plan), before, 'the original is not touched'); assert.equal(r.done.length, 4, r.refused.map((q) => q.why).join()); assert.equal(r.refused.length, 7);
  assert.ok(room(r.plan, 'Kitchen').area > kitchen * 1.1); assert.ok(layoutOf(r.plan).rooms.some((q) => q.name === 'Bathroom 2')); assert.ok(layoutOf(r.plan).rooms.some((q) => q.name === 'Guest  b room'));
  assert.ok(score([r.plan])[0].score >= 90); assert.equal(ACTIONS.length, 14);
});
test('a new room never lands on another room or takes its name', async () => {
  const [plan] = home('design a 4 bedroom villa with 3 bathrooms, office, garage and garden'), L = layoutOf(plan), total = (l) => l.rooms.reduce((s, r) => s + r.area, 0);
  for (const r of L.rooms) for (const q of plan.rooms) if (q.name === r.name) q.parts = [{ x: q.x, y: q.y, name: q.name, type: q.type }];
  for (const r of L.rooms.filter((q) => q.type === 'bedroom' || q.type === 'living')) { const out = await run(plan, [{ do: 'add_room', type: 'bathroom', beside: r.name, name: 'New bath' }]); if (!out.done.length) continue; const N = layoutOf(out.plan); assert.equal(N.rooms.length, L.rooms.length + 1); assert.deepEqual(L.rooms.map((q) => q.name).filter((n) => !N.rooms.some((q) => q.name === n)), []); if (/built on/.test(out.done[0].text)) assert.ok(total(N) > total(L) + 2); }
});
test('building on does not turn guessed names into known ones', async () => {
  const [plan] = home('I need a 2bhk house with garden'); plan.rooms = plan.rooms.filter((r) => r.type !== 'bedroom'); const L = layoutOf(plan), guessed = L.rooms.filter((r) => r.guessed).length; assert.ok(guessed);
  const out = await run(plan, [{ do: 'add_room', type: 'bathroom', beside: L.rooms.find((r) => r.guessed).name }]); assert.equal(out.done.length, 1); assert.equal(layoutOf(out.plan).rooms.filter((r) => r.guessed).length, guessed);
});
test('AI positions become places on the plan', () => { assert.deepEqual(placeIn([{ do: 'add_wall', x1: 500, y1: 100, x2: null, width: 1.2 }, 'x'], { x: 0, y: 0, kx: 2, ky: 3 }), [{ do: 'add_wall', x1: 1000, y1: 300, width: 1.2 }]); assert.deepEqual(placeIn('no', {}), []); });
test('the score falls with what is missing', () => {
  const [plan] = home('I need a 2bhk house with garden'), of = (p, read = null) => { const L = stack([p])[0]; return scorePlan(L, { plan: p, read, pieces: piecesFor(L) }); };
  assert.equal(of(plan).level, 'yes'); assert.equal(of({ ...plan, scaleSet: false }).level, 'fix'); assert.ok(of({ ...plan, openings: [] }).score < 80); const none = of(emptyPlan(), { width: 900, solid: true }); assert.equal(none.level, 'no'); assert.ok(none.missing.length);
});
test('bathrooms and kitchens get what they need', () => {
  for (const [w, d] of [[1.6, 2.2], [1.5, 2.6], [2, 2], [2.4, 2.4], [3, 3]]) for (const type of ['bathroom', 'kitchen']) {
    if (type === 'kitchen' && w * d < 4.5) continue; const K = 0.02, W = (id, x1, y1, x2, y2) => ({ id, x1: x1 / K, y1: y1 / K, x2: x2 / K, y2: y2 / K, t: 0.12 / K }), p = { ...emptyPlan(), mPerPx: K, walls: [W('a', 0, 0, w, 0), W('b', 0, d, w, d), W('c', 0, 0, 0, d), W('e', w, 0, w, d)], openings: [{ id: 'o', wall: 'b', type: 'door', pos: 0.55 / K, width: 0.8 / K }], rooms: [{ id: 'r', x: w / 2 / K, y: d / 2 / K, type, name: type }] };
    const L = layoutOf(p), items = furnish(L.geo, L); assert.deepEqual(lacking(L.rooms[0], items.map((q) => q.kind)), [], `${type} ${w} x ${d}: ${items.map((q) => q.kind)}`);
  }
});
test('stairs climb the full height in even steps', () => {
  const grid = { cols: 125, rows: 125, cells: new Int16Array(125 * 125).fill(1) }, f = (x1, x2, up, n) => ({ x1, x2, z1: 3, z2: 5.4, along: 1, up, steps: n });
  for (const [run, climbs] of [[[f(2, 3, -1, 9), f(3.05, 4.05, 1, 9)], true], [[f(2, 3, -1, 4), f(3.05, 4.05, 1, 3)], false], [[f(2, 3, -1, 9), f(5, 6, 1, 9)], true]]) {
    const t = treads(run, grid, 2.95, climbs), ys = [...new Set(t.treads.map((q) => q.y.toFixed(4)))].map(Number).sort((a, b) => a - b); assert.ok(t.step > 0.15 && t.step < 0.21, `step ${t.step}`);
    ys.forEach((y, i) => assert.ok(Math.abs(y - t.step * (i + 1)) < 1e-3)); assert.ok(Math.abs(ys.at(-1) + t.step - 2.95) < 1e-3, 'the last step meets the floor above'); assert.ok(t.treads.some((q) => q.landing));
  }
});
test('an upper floor can be open to below', () => {
  const plans = home('Create a 3-bedroom house, 30 x 40 feet, car parking, two floors'), name = layoutOf(plans[1]).rooms.find((r) => r.type === 'bedroom').name; plans[1].rooms.find((r) => r.name === name).type = 'void';
  const levels = stack(plans), hole = levels[1].voids[0], walker = createWalker(levels, [[], []]); assert.ok(hole); assert.ok(!walker.on(1, (hole.x1 + hole.x2) / 2 + levels[1].off.x, (hole.z1 + hole.z2) / 2 + levels[1].off.z), 'nobody walks on air');
  assert.ok(!furnish(levels[1].geo, levels[1]).some((q) => q.room === levels[1].rooms.find((r) => r.type === 'void').id));
});
test('a remembered drawing is known again when turned', () => {
  const page = (draw) => { const W = 300, d = new Uint8ClampedArray(W * W * 4).fill(255); draw((x, y) => { d.set([0, 0, 0, 255], (y * W + x) * 4); }); return { data: d, width: W, height: W }; }, plan = { walls: [], mPerPx: 0.02 };
  const bed = (put, turn) => { const p = (x, y) => (turn ? put(60 + y, 60 + x) : put(60 + x, 60 + y)); for (let i = 0; i < 80; i++) { p(i, 0); p(i, 99); } for (let i = 0; i < 100; i++) { p(0, i); p(79, i); } for (let i = 8; i < 72; i++) { p(i, 24); p(i, 34); } for (let i = 24; i < 34; i++) p(40, i); };
  const table = (put) => { for (let i = 12; i < 40; i++) put(110 + i, 110); for (let a = 0; a < 700; a++) { put(Math.round(110 + 40 * Math.cos(a / 100)), Math.round(110 + 40 * Math.sin(a / 100))); put(Math.round(110 + 12 * Math.cos(a / 100)), Math.round(110 + 12 * Math.sin(a / 100))); } };
  const [a, b, c] = [(p) => bed(p, false), (p) => bed(p, true), table].map((f) => { const l = drawings(inkOf(page(f)), plan); assert.equal(l.length, 1); return l[0].sign; }); assert.ok(alike(b, a).score > 0.95); assert.ok(alike(c, a).score < 0.8);
});

test('descriptions on the landing page: clear ones are built without AI, vague ones are not guessed', async () => {
  const { layOut, namesHome, understand } = await import('../public/js/home.js');
  for (const [text, beds, floors] of [['3 bedrooms, two floors, with parking', 3, 2], ['2 BHK with a study', 2, 1], ['A 3-bedroom house, 30 x 40 feet, two floors, with parking and a garden', 3, 2], ['A 2-bedroom house, 30 x 45 feet, one floor, with parking', 2, 1], ['A 5-bedroom house, three floors, with a garden and a study', 5, 3]]) {
    assert.ok(namesHome(text), text); const { brief } = understand(`Create this new home: ${text}`);
    assert.equal(brief.floors.flatMap((f) => f.rooms).filter((r) => r.type === 'bedroom').length, beds, text); assert.equal(layOut(brief).plans.length, floors, text);
  }
  for (const text of ['hello', 'a calm place for my parents', 'something modern']) assert.equal(namesHome(text), false, text);
});
test('the AI can put a whole staircase right, and only a sensible one', async () => {
  const K = 0.02, wall = (id, x1, y1, x2, y2) => ({ id, x1: x1 / K, y1: y1 / K, x2: x2 / K, y2: y2 / K, t: 10 }), plan = { ...emptyPlan(), mPerPx: K, scaleSet: true, walls: [wall('a', 0, 0, 9, 0), wall('b', 9, 0, 9, 7), wall('c', 9, 7, 0, 7), wall('d', 0, 7, 0, 0)], stairs: [{ id: 'x', x1: 50, x2: 160, y1: 10, y2: 60, along: 0, steps: 8 }] };
  const flight = (x1, y1, x2, y2, up, steps) => ({ x1: x1 / K, y1: y1 / K, x2: x2 / K, y2: y2 / K, up, steps }), U = [flight(1, 0.2, 3.2, 1.2, 'left', 8), flight(1, 1.3, 3.2, 2.3, 'right', 7)];
  const r = await run(plan, [{ do: 'set_stairs', flights: U }]); assert.equal(r.done.length, 1, r.refused[0]?.why); assert.equal(r.done[0].text, 'Corrected the stairs'); assert.deepEqual(r.plan.stairs.map((s) => s.steps), [8, 7]); assert.ok(!r.plan.stairs.some((s) => s.id === 'x'));
  const said = describe(r.plan, null, { x: 0, y: 0, kx: 1, ky: 1 }).stairs; assert.deepEqual(said.map((s) => s.slice(5)), [['left', 1], ['right', 2]]);
  for (const flights of [[], [flight(1, 1, 3, 2, 'sideways')], [flight(20, 1, 22, 2, 'left')], [U[0], flight(7, 5, 8.5, 6, 'left')], [U[0], U[0]]]) assert.equal((await run(plan, [{ do: 'set_stairs', flights }])).done.length, 0);
  assert.equal(placeIn([{ do: 'set_stairs', flights: [{ x1: 10, y1: 10, x2: 20, y2: 20, up: 'up' }] }], { x: 0, y: 0, kx: 2, ky: 3 })[0].flights[0].y2, 60);
});
test('double walls and floors in the wrong order are warned about', () => {
  const plan = emptyPlan(); let n = 0; const wall = (x1, y1, x2, y2) => plan.walls.push({ id: `w${n++}`, x1, y1, x2, y2, t: 4 }); plan.mPerPx = 0.02; plan.scaleSet = true;
  for (const d of [0, 10]) { wall(d, d, 500 - d, d); wall(500 - d, d, 500 - d, 400 - d); wall(500 - d, 400 - d, d, 400 - d); wall(d, 400 - d, d, d); } wall(245, 10, 245, 390); wall(255, 10, 255, 390);
  const s = scorePlan(stack([plan])[0], { plan, order: 'Wrong order.', alerts: ['Look here.'] }), keys = s.missing.map((m) => m.key); assert.equal(s.level, 'no'); assert.ok(['double', 'order', 'ai'].every((k) => keys.includes(k)));
});
test('short names from the AI are written out', () => { const L = layoutOf(home('I need a 2bhk house with garden')[0]); for (const name of ['W/I', 'WIC', 'W.I.C.']) assert.deepEqual(tidyNames([{ do: 'name_room', name }], L), [{ do: 'name_room', name: 'Walk-in closet', type: 'storage' }]); assert.equal(tidyNames([{ do: 'name_room', name: 'WINE ROOM' }], L)[0].name, 'Wine room'); });

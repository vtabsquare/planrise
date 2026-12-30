// The guided room by room conversation: homes nobody tuned it for, and the ways people write.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addPhotos, answer, fromName, question, removeStep, startSteps, unread } from '../public/js/roomsteps.js';
import { laid } from '../public/js/roomplace.js';
import { adoptPlan, drawDraft } from '../public/js/roomplan.js';
import { findRooms, toMetres } from '../public/js/model.js';
import { lengthOf, roomSize, setUnit, sizeText } from '../public/js/measure.js';
import { cutOut, pieceAt, piecesOf } from '../public/js/pieces.js';
import { describe as inWords, metreFrame, run } from '../public/js/agent.js';
import { slider } from '../public/js/slide.js';
import { home, live } from './bank/owner.js';

const FT = 0.3048, near = (a, b, by = 0.03) => Math.abs(a - b) <= by, talk = (...said) => said.reduce((s, x) => { const r = answer(s, typeof x === 'string' ? { text: x } : x); assert.ok(r.understood, `not understood: ${JSON.stringify(x)} (${question(s).text})`); return r.state; }, startSteps());
const talk2 = (s, ...said) => said.reduce((v, x) => { const r = answer(v, typeof x === 'string' ? { text: x } : x); assert.ok(r.understood, JSON.stringify(x)); return r.state; }, s), near2 = (a, b, by = 1) => Math.abs(a - b) <= by;
const named = (s, name) => s.draft.rooms.find((r) => r.name === name);

for (const [floors, seeds, least] of [[1, 40, 0.95], [2, 14, 0.9]]) test(`random homes with ${floors} floor(s) come out as their owners describe them`, async () => {
  let sum = 0; for (let seed = 5000; seed < 5000 + seeds; seed++) { const truth = home(seed, floors), got = live(truth, seed); assert.deepEqual(got.bad, [], `home ${seed} has rooms that cannot be drawn`); sum += Math.min(...got.score.map((v) => v.mean), got.score.length < truth.length ? 0 : 1); }
  assert.ok(sum / seeds >= least, `mean ${(sum / seeds).toFixed(3)}`);
});

test('spoken sizes, sides and windows in one sentence', () => {
  const s = talk('this is my living room its sixteen by fourteen feet with two windows on the left wall'), r = named(s, 'Living room'), R = laid(s.draft)[r.id];
  assert.ok(near(r.w, 16 * FT, 0.2) && near(r.h, 14 * FT, 0.2), `${r.w} x ${r.h}`); assert.ok(R); assert.equal(question(s).ask, 'next');
  for (const t of ['living room 16 into 14 feet, no windows', 'living room 16 cross 14 feet, no windows', "living room 16' x 14', no windows"]) assert.ok(near(named(talk(t), 'Living room').w, 16 * FT, 0.2), t);
});

test('a room named early waits, keeps its way in and takes corrections', () => {
  let s = talk('living room 16 x 14 feet, no windows', 'kitchen on the left, 12 x 10', 'bedroom 2 on the right of living room 12x12 with attached bathroom 5 x 8 on the left'); assert.equal(s.todo[0].beside, 'Living room');
  s = answer(s, { text: 'make the bathroom 6 x 8 feet' }).state; assert.ok(near(s.todo.find((c) => c.type === 'bathroom').a, 6 * FT)); s = answer(s, { text: 'rename bedroom 2 to guest room' }).state;
  assert.equal(s.todo[0].name, 'Guest room'); assert.equal(s.todo[1].beside, 'Guest room');
});

test('photos are known by their file names and one room at a time', () => {
  assert.equal(fromName('01_living_room.jpg').type, 'living'); assert.equal(fromName('MasterBedroom-1.png').type, 'bedroom'); assert.ok(!fromName('IMG_2043.jpg').type);
  let s = addPhotos(startSteps(), [{ id: 'a', name: '01_living_room.jpg' }]); assert.deepEqual(s.hold, ['a']); s = answer(s, { text: 'sixteen by fourteen feet, no windows' }).state;
  assert.equal(s.photos[0].room, named(s, 'Living room').id); s = addPhotos(s, [{ id: 'b', name: '02_kitchen.jpg' }]); s = answer(s, { text: 'on the left of the living room, 12 x 10' }).state; assert.equal(s.cur.type, 'kitchen'); assert.equal(s.cur.side, 'left');
});

test('a correction that cannot be drawn changes nothing', () => {
  let s = talk('living room 16 x 14 feet, no windows', 'kitchen on the left, 12 x 10, no windows'); for (let i = 0; i < 6 && question(s).ask !== 'next'; i++) s = answer(s, { pick: [question(s).options[0].v] }).state;
  const before = structuredClone(laid(s.draft)), r = answer(s, { text: 'kitchen is 900 x 900 feet' }); assert.deepEqual(laid(r.state.draft), before); assert.equal(s.draft.rooms.length, 2);
  const gone = removeStep(s, named(s, 'Kitchen').id).state; assert.equal(gone.draft.rooms.length, 1);
});

test('sizes that the AI hands over in feet are turned into metres', () => {
  const ai = (text, width, depth) => named(answer(startSteps(), { text, facts: [{ do: 'add_room', room: 'Hall', type: 'living', width, depth }, { do: 'window', room: 'Hall', count: 0 }] }).state, 'Hall');
  for (const [w, d] of [[16, 14], [4.877, 4.267]]) assert.ok(near(ai('we come in to the hall, it is sixteen by fourteen', w, d).w, 16 * FT, 0.2)); assert.ok(near(ai('the hall is 9 x 8 metres', 9, 8).w, 9, 0.2));
  const s = answer(startSteps(), { text: 'the hall, sixteen by fourteen, no windows there', facts: [{ do: 'add_room', room: 'Hall', type: 'living', width: 4.9, depth: 4.3 }] }).state; assert.equal(question(s).ask, 'next');
});

test('nonsense is refused with help, and questions never run out of buttons', () => {
  const s = talk('living room 16 x 14 feet, no windows'), r = answer(s, { text: 'blorp zang' }); assert.equal(r.understood, false); assert.ok(r.say.length > 10); assert.ok(unread(s, 'the cooking area sits to the left').length > 0); assert.ok(question(s).options.some((o) => o.finish));
});

const SIDE = ['living room 18 x 18 feet, no windows', 'bedroom 2 on the right of the living room, 14 x 14 feet, no windows', { pick: ['end'] }];
const block = (s, names) => { const R = laid(s.draft), q = names.map((n) => R[named(s, n).id]), x = Math.min(...q.map((v) => v.x)), y = Math.min(...q.map((v) => v.y)), w = Math.max(...q.map((v) => v.x + v.w)) - x, h = Math.max(...q.map((v) => v.y + v.h)) - y; return { y, h, empty: w * h - q.reduce((n, v) => n + v.w * v.h, 0) }; };

test('a second room on the same side: the app asks how you walk in, and both stay one clean block', () => {
  let s = talk(...SIDE, 'common bathroom on the right of the living room, 8 x 5 feet, no windows'), q = question(s); assert.equal(q.ask, 'share'); assert.match(q.text, /How do you walk into the common bathroom/); assert.ok(q.options.some((o) => o.v === 'own') && q.options.some((o) => o.v === 'hall'));
  for (const reply of [{ pick: ['hall'] }, { text: 'it is behind a small hallway' }]) {
    let t = answer(s, reply).state; assert.equal(question(t).ask, 'shift'); t = answer(t, { pick: ['0'] }).state; const b = block(t, ['Hallway', 'Common bathroom', 'Bedroom 2']), R = laid(t.draft)[named(t, 'Living room').id];
    assert.ok(near(b.empty, 0, 0.05) && near(b.y, R.y) && near(b.h, R.h), JSON.stringify(b)); assert.equal(drawDraft(t.draft).trouble.length, 0);
    for (const n of ['Common bathroom', 'Bedroom 2']) assert.ok(t.draft.links.some((l) => l.a === named(t, 'Hallway').id && l.b === named(t, n).id), n);
  }
  let t = answer(s, { text: 'its own door from the living room' }).state; if (question(t).ask === 'shift') t = answer(t, { pick: ['0'] }).state; assert.ok(!named(t, 'Hallway')); assert.equal(named(t, 'Common bathroom').from, named(t, 'Living room').id);
  assert.equal(answer(talk(...SIDE, 'bathroom on the right of the living room, 6 x 8 feet'), { text: 'from the bedroom 2' }).state.cur.from, named(s, 'Bedroom 2').id);
});

test('sizes are written in feet and follow a wall that is moved', () => {
  assert.equal(sizeText(12 * FT, 13 * FT), '12 x 13 ft'); assert.equal(sizeText(12.5 * FT, 13 * FT), `12'6" x 13'`); assert.equal(lengthOf(9.999 * FT), '10 ft'); setUnit('m'); assert.equal(sizeText(3.6, 4), '3.6 x 4 m'); setUnit('ft');
  const s = talk(...SIDE), { plan } = drawDraft(s.draft), id = named(s, 'Bedroom 2').id, k = plan.mPerPx;
  const size = () => { const geo = toMetres(plan), g = findRooms(geo), l = plan.rooms.find((r) => r.id === id), p = geo.fromPlan(l.x, l.y), r = g.rooms.find((v) => v.id === g.grid.cells[Math.floor(p.z / 0.08) * g.grid.cols + Math.floor(p.x / 0.08)]); return r && roomSize(geo, g.grid, r); };
  const a = size(), wall = plan.walls.filter((w) => Math.abs(w.x1 - w.x2) < 1).sort((p, q) => q.x1 - p.x1)[0], go = slider(plan, wall.id); go.move(2 * FT / k); const b = size(); assert.ok(b, 'the room stays closed'); assert.ok(near(b.w - a.w, 2 * FT, 0.02) && near(b.h, a.h, 0.02), JSON.stringify([a, b]));
  const d = adoptPlan(s.draft, plan); assert.ok(near(d.rooms.find((r) => r.id === id).w - named(s, 'Bedroom 2').w, 2 * FT, 0.03)); go.move(-3 * FT / k); assert.ok(near(size().w - a.w, -3 * FT, 0.02)); go.move(0); assert.ok(near(size().w, a.w, 0.001));
  // The wall between two rooms: one gets bigger, the other smaller, nothing opens.
  const mid = plan.walls.filter((w) => Math.abs(w.x1 - w.x2) < 1).sort((p, q) => p.x1 - q.x1)[1], n = findRooms(toMetres(plan)).rooms.length; slider(plan, mid.id).move(1 * FT / k); assert.ok(near(size().w - a.w, -1 * FT, 0.02)); assert.equal(findRooms(toMetres(plan)).rooms.length, n);
});

test('photos go to the room with the name of their file, also when several wait', () => {
  let s = addPhotos(startSteps(), ['Living Room.png', 'Kitchen & Dining.png', 'Bedroom 2.png'].map((name, i) => ({ id: `p${i}`, name }))); s = answer(s, { text: 'living room 18 x 18 feet, no windows' }).state; assert.equal(s.photos[0].room, named(s, 'Living room').id); assert.ok(!question(s).options.some((o) => /living room/i.test(o.label)));
});

test('a wall is removed for one room only, stays removed, and the rooms stay', async () => {
  let s = talk('living room 18 x 18 feet, no windows', 'kitchen straight ahead of the living room 18 x 14 feet, no windows'); if (question(s).ask !== 'next') s = answer(s, { pick: ['door'] }).state;
  s = talk2(s, 'bedroom on the left of the living room, 10 x 14 feet, no windows', { pick: ['start'] }, 'bedroom 2 on the right of the living room, 14 x 14 feet, no windows', { pick: ['end'] }); assert.equal(s.draft.rooms.length, 4);
  const count = (p) => findRooms(toMetres(p)).rooms.length, names = (p) => findRooms(toMetres(p)).rooms.map((r) => r.name).sort().join(), all = names(drawDraft(s.draft).plan);
  for (const [room, side] of [['Living room', 'down'], ['Bedroom', 'up'], ['Living room', 'up'], ['Bedroom 2', 'right'], ['Living room', 'right']]) {
    const { plan, rects } = drawDraft(s.draft), l = plan.rooms.find((r) => r.name === room), q = rects[l.id], k = plan.mPerPx, p = { x: l.x + (side === 'right' ? q.w / 2 / k : 0), y: l.y + (side === 'up' ? -q.h / 2 / k : side === 'down' ? q.h / 2 / k : 0) };
    const near = (list) => list.map((w) => { const h = Math.abs(w.y1 - w.y2) < 1; return { w, d: h ? Math.abs(w.y1 - p.y) : Math.abs(w.x1 - p.x), on: h ? p.x >= Math.min(w.x1, w.x2) && p.x <= Math.max(w.x1, w.x2) : p.y >= Math.min(w.y1, w.y2) && p.y <= Math.max(w.y1, w.y2), h } }).filter((v) => v.on && v.d < 5 && v.h === (side !== 'right'))[0]?.w, w = near(plan.walls); assert.ok(w, `${room} ${side}`);
    const total = plan.walls.reduce((n, v) => n + Math.hypot(v.x2 - v.x1, v.y2 - v.y1), 0), pos = side === 'right' ? p.y - w.y1 : p.x - w.x1, part = pieceAt(plan, w, pos); cutOut(plan, w.id, part); assert.ok((part[1] - part[0]) * k <= Math.max(q.w, q.h) + 0.05, 'only the part of this room');
    plan.walls = plan.walls.filter((v) => v !== w); plan.openings = plan.openings.filter((o) => o.wall !== w.id); plan.splits.push({ id: 'x', x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 }); assert.equal(names(plan), all, `${room} ${side}: every room stays`);
    const left = plan.walls.reduce((n, v) => n + Math.hypot(v.x2 - v.x1, v.y2 - v.y1), 0); assert.ok(near2(total - left, part[1] - part[0]));
    // The next answer draws the plan again from the draft.
    const d = adoptPlan(s.draft, plan), again = drawDraft(d).plan; assert.ok(!near(again.walls), `${room} ${side} came back`); assert.ok(near2(again.walls.reduce((n, v) => n + Math.hypot(v.x2 - v.x1, v.y2 - v.y1), 0), left, 3)); assert.equal(names(again), all);
    const third = drawDraft(adoptPlan(d, again)).plan; assert.deepEqual(third.walls.length, again.walls.length); assert.equal(third.splits.length, again.splits.length);
    if (side === 'down') { let t = answer({ ...s, draft: d }, { text: 'store room on the right of the kitchen 6 x 8 feet, no windows' }).state; assert.ok(!near(drawDraft(t.draft).plan.walls) || drawDraft(t.draft).plan.rooms.find((r) => r.name === room).x !== l.x); }
    const both = { ...plan, splits: [] }, open = adoptPlan(s.draft, both); assert.ok(!near(drawDraft(open).plan.walls), 'also without the dashed line');
  }
  // Undo: the wall is back. A new room at an open side gets its wall.
  const { plan } = drawDraft(s.draft), top = adoptPlan(s.draft, plan); assert.ok(!top.gone); assert.equal(count(plan), 4);
  // The AI knows the pieces by name.
  const list = inWords(plan, [], metreFrame(plan)).walls, one = list.filter(([id]) => id.includes('/'))[0]; assert.ok(one); const r = await run(plan, [{ do: 'remove', id: one[0] }]); assert.equal(r.done.length, 1); assert.ok(list.length - 1 === inWords(r.plan, [], metreFrame(r.plan)).walls.length || r.plan.walls.length >= plan.walls.length); assert.ok(plan.walls.every((w) => piecesOf(plan, w).length));
});

test('one hall is one room, slips of the finger are understood, and a room that does not exist can be refused', () => {
  let s = talk('car parking 15x14 feet', 'living hall 16x17 from call parking'); assert.equal(s.cur.name, 'Living hall'); assert.equal(s.cur.from, s.draft.rooms[0].id); assert.deepEqual(s.todo, [], 'no second hall and no second parking'); assert.equal(question(s).ask, 'where');
  s = talk2(s, 'living hall 16x17 from car parking'); assert.deepEqual([s.cur.name, s.todo.length], ['Living hall', 0], 'said twice is still one room');
  s = talk2(s, 'straight ahead', 'no windows'); const asked = talk2(s, { pick: ['+hallway'] }); assert.equal(question(asked).ask, 'from');
  for (const no of ['no hall', 'No hallway.', 'there is no separate hall', "we don't have a hall", 'no such room', 'there is no hall on the ground floor']) { const v = talk2(asked, no); assert.equal(v.cur, null, no); assert.equal(question(v).ask, 'next'); assert.deepEqual(v.draft.rooms.map((r) => r.name), ['Car parking', 'Living hall'], no); }
  const drawn = talk2(s, 'hallway on the left of the living hall, 7x5 feet'); assert.ok(named(drawn, 'Hallway')); const gone = talk2(drawn, 'no hall'); assert.ok(!named(gone, 'Hallway') && named(gone, 'Living hall'), 'the small hall goes, the living hall stays');
  const later = talk2(s, 'bedroom on the right of the living hall 10x10 feet, then a kitchen'); assert.ok(later.todo.some((c) => c.type === 'kitchen')); assert.ok(!talk2(later, 'no kitchen').todo.some((c) => c.type === 'kitchen'));
  assert.equal(answer(s, { text: 'kichen on the left of the living hall, 10x12 feet' }).state.cur.name, 'Kitchen');
});

test('a hallway does not start in a bathroom that is only talked about', () => {
  const s = talk('living room 16x17 feet', 'no windows', 'bedroom on the left of the living room, 12x12 feet'); let v = s; for (let i = 0; i < 6 && v.cur?.type; i++) v = talk2(v, { pick: [question(v).options.at(-1).v] });
  v = talk2(v, 'attached bathroom on the left of the bedroom, 6x8 feet', 'hallway'); assert.equal(v.todo.find((c) => c.name === 'Hallway')?.beside, undefined);
});

test('a kitchen that is joined with the hallway by hand is still called Kitchen', () => {
const go = (s) => { for (let i = 0; i < 6 && s.cur?.type; i++) s = talk2(s, { pick: [question(s).options[0].v] }); return s; }; let s = go(talk('living room 16x17 feet', 'no windows', 'hallway on the left of the living room, 4x5 feet')); s = go(talk2(s, 'kitchen on the left of the hallway, 10x16 feet'));
  const { plan } = drawDraft(s.draft), k = plan.mPerPx, [hall, kitchen] = ['Hallway', 'Kitchen'].map((n) => plan.rooms.find((r) => r.name === n)), between = (w) => Math.abs(w.x1 - w.x2) < 1 && w.x1 < hall.x && w.x1 > kitchen.x; const cut = { ...plan, walls: plan.walls.filter((w) => !between(w)), openings: plan.openings.filter((o) => !between(plan.walls.find((w) => w.id === o.wall))) };
  assert.ok(k && cut.walls.length < plan.walls.length); const names = findRooms(toMetres(cut)).rooms.map((r) => r.name); assert.ok(names.includes('Kitchen') && !names.includes('Hallway'), names.join());
});

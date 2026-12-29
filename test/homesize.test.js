// The size of the whole home belongs to the home, not to a room.
import test from 'node:test';
import assert from 'node:assert/strict';
import { factsFrom, homeSizeIn } from '../public/js/describe.js';
import { adoptPlan, drawDraft, outsideOf } from '../public/js/roomplan.js';
import { draftsOf, homeFacts, reply, startTalk, withHome } from '../public/js/roomtalk.js';

const ROOMS = 'a living room, a kitchen, two bedrooms and a bathroom', near = (a, b, by = 0.35) => Math.abs(a - b) < by;
const TOLD = [`A house 10 m wide and 8 m deep with ${ROOMS}`, `A house 8 m deep and 10 m wide with ${ROOMS}`, `My house is 10 x 8 m. It has ${ROOMS}.`, `I have a small house. It is 10 m x 8 m. Inside there is ${ROOMS}.`, `10m x 8m house with ${ROOMS}`, `${ROOMS}. The whole house is 10 by 8 metres.`, `${ROOMS}, total size 10 x 8 m`, `The size of the house is 10 x 8 m. There is ${ROOMS}`, `Width 10 m, depth 8 m, ${ROOMS}`, `House with a width of 10 m and a length of 8 m, ${ROOMS}`, '2 bhk house 10 x 8 m'];
test('the size of the house shapes the whole home, however it is said', () => {
  for (const text of TOLD) {
    assert.deepEqual(homeSizeIn(text), { w: 10, d: 8, unit: 'm' }, text); assert.ok(!factsFrom(text).some((f) => f.width), text);
    const { state, say } = reply(startTalk(), { text }), out = outsideOf(state.draft), { rects, trouble } = drawDraft(state.draft); assert.ok(near(out.w, 10) && near(out.d, 8), `${text}: ${out.w} x ${out.d}`); assert.equal(state.draft.rooms.length, 5, text); assert.equal(trouble.length, 0, text); assert.match(say, /whole home is 10\.0 m x 8\.0 m/);
    const area = Object.values(rects).reduce((s, q) => s + q.w * q.h, 0) / (out.w * out.d); assert.ok(area > 0.85, `${text}: ${area}`);
  }
  const ft = homeSizeIn(`30 x 40 feet house, ${ROOMS}`); assert.ok(near(ft.w, 9.144, 0.01) && near(ft.d, 12.192, 0.01) && ft.unit === 'ft');
});
test('the size of a room stays with the room', () => {
  const sizes = (t) => factsFrom(t).filter((f) => f.width).map((f) => `${f.room} ${f.width}x${f.depth}`).join();
  for (const [text, want] of [['Living room 10 x 8 m. Kitchen on the left. Bedroom on the right.', 'Living room 10x8'], ['My house has a 5 x 4 m living room, a kitchen, a bedroom', 'Living room 5x4'], ['You enter the house into a living room, 5 x 4 m. Kitchen on the left. Bedroom on the right', 'Living room 5x4'], ['Kitchen at the back of the house, 4 x 3 m, living room, bedroom', 'Kitchen 4x3'], ['5 x 4 m living room, 3 x 3 m kitchen, 4 x 3 m bedroom', 'Living room 5x4,Kitchen 3x3,Bedroom 4x3'], ['Living room. Kitchen 3 m deep and 4 m wide on the left. Bedroom on the right.', 'Kitchen 4x3']]) { assert.equal(homeSizeIn(text), null, text); assert.equal(sizes(text), want, text); }
});
test('a house size in front of a description changes no other fact', () => {
  const homes = ['You enter the living room, 16 x 14 feet. On the right is the kitchen, 10 x 9 ft. The kitchen has a balcony straight ahead. On the left is a bedroom, 12 x 11 ft, with an attached bathroom.', 'Living room 5 x 4 m. Master bedroom on the right with a bathroom straight ahead. Kitchen on the left, 3 x 3 m, with a window on the left.', 'From the front door there is a hallway. The first door on the left is the kitchen. On the right is a bedroom of 4 x 3 m. Straight ahead is the living room.'];
  for (const text of homes) for (const first of ['The house is 14 x 12 m. ', 'My home is 45 feet wide and 40 feet deep. ', 'Total size 14 m x 12 m. ', 'It is a 14 x 12 m house. ']) { assert.ok(homeSizeIn(first + text), first); assert.deepEqual(factsFrom(first + text), factsFrom(text), first + text); }
});
test('rooms with a size keep it, and a home that cannot fit is said', () => {
  const s = reply(startTalk(), { text: 'The house is 12 x 9 m. You enter the living room, 5 x 4 m. On the right is the kitchen. On the left is a bedroom. Straight ahead is a bathroom.' }).state, q = drawDraft(s.draft).rects[s.draft.rooms[0].id]; assert.ok(near(q.w - 0.15, 5, 0.02) && near(q.h - 0.15, 4, 0.02));
  assert.match(reply(startTalk(), { text: `A house 5 x 5 m with a living room 6 x 5 m, a kitchen, two bedrooms and a bathroom` }).say, /You said the whole home is 5\.0 m x 5\.0 m.*check the room sizes/);
});
test('the size can be corrected, and changes by hand stay', () => {
  const s = reply(startTalk(), { text: TOLD[0] }).state, r = reply(s, { text: 'the house is 12 x 9 m' }); assert.ok(r.understood); const out = outsideOf(r.state.draft); assert.ok(near(out.w, 12) && near(out.d, 9));
  const kept = adoptPlan(r.state.draft, drawDraft(r.state.draft).plan), a = Object.values(drawDraft(r.state.draft).rects), b = Object.values(drawDraft(kept).rects); assert.deepEqual(kept.home, r.state.draft.home); { const wide = drawDraft(r.state.draft).plan, x = Math.max(...wide.walls.flatMap((w) => [w.x1, w.x2])); for (const w of wide.walls) for (const k of ['x1', 'x2']) if (w[k] > x - 1) w[k] += 25; assert.equal(adoptPlan(r.state.draft, wide).home, undefined); } // the said size stays until an outer wall is moved
  a.forEach((q, i) => { for (const k of ['w', 'h']) assert.ok(near(q[k], b[i][k], 0.1)); });
  assert.equal(reply(s, { text: 'Living room. Kitchen on the left. Bedroom on the right. Bathroom straight ahead.' }).state.draft.home, undefined, 'a new description starts anew');
});
test('both floors of a house get its size', () => {
  const s = reply(startTalk(), { text: 'The house is 11 x 9 m. Ground floor: living room, kitchen on the left, bathroom on the right, stairs straight ahead. First floor: landing, bedroom on the left, bedroom on the right, bathroom.' }).state, l = draftsOf(s).map((f) => outsideOf(f.draft ?? f)); assert.equal(l.length, 2); assert.ok(near(l[0].w, 11, 0.6) && near(l[0].d, 9, 0.6), JSON.stringify(l)); assert.ok(l[1].w < 13 && l[1].d < 11, JSON.stringify(l));
});
test('the AI cannot give the size of the house to a room', () => {
  const own = homeFacts(startTalk(), TOLD[0]), ai = [{ do: 'add_room', room: 'Living room', type: 'living', width: 10, depth: 8 }, { do: 'add_room', room: 'Kitchen', type: 'kitchen', beside: 'Living room', width: 3, depth: 3 }], got = withHome(ai, own); assert.equal(got[0].do, 'home_size'); assert.equal(got[1].width, undefined); assert.equal(got[2].width, 3); assert.deepEqual(withHome(ai, []), ai);
});

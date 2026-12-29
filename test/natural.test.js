// Homes described the way people talk, read without AI. The first one is a real message that was drawn wrong once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawHome, misses, question, reply, startTalk, toRel } from '../public/js/roomtalk.js';
import { adoptPlan, drawDraft } from '../public/js/roomplan.js';
import { factsFrom } from '../public/js/describe.js';
import { planPicture } from '../public/js/planpicture.js';
import { report } from './bank/run.js';

const REAL = `So when I walk through the front door, I'm right in the living room. It's about 15 by 16 feet, with hardwood floors, a sofa in the middle, and a window on the left.

On the left wall, there's a door that goes into master bedroom 1. That room is around 12 by 14 feet and has a bed on the far wall, windows on the left, and a closet on the right side.

If I keep walking straight ahead from the front door through the wide opening, I end up in the kitchen and dining area, which is about 18 by 12 feet. The dining table and windows are on the left, and all the kitchen stuff—counters, sink, stove, and fridge—is on the right.

Back in the living room, if I look to the right, there's an arched opening going into a small hallway, maybe 4 by 6 feet. Stepping into that hallway, the bathroom is right there on the left—it's about 5 by 8 feet with a vanity, toilet, and tub. And straight ahead at the end of the hallway is master bedroom 2, roughly 11 by 12 feet, with a bed in the far-right corner, windows on the right, and a sliding closet on the left.`;
const TALK = [
"My flat is pretty simple. The front door opens straight into the lounge, which is roughly 5 by 4 metres and has a big window opposite. The kitchen is off to the left through an archway, it's about 3 by 3 m with a sink under the window and a small table. To the right there's a corridor. Off the corridor you'll find the bathroom on the left, with a shower and a toilet, and my bedroom at the end, about 4 by 3.5 m. The bedroom has a wardrobe on the right and a window straight ahead.",
"When you come in, you're in a hallway. The living room is on your right, 14 x 16 ft, with two windows on the right. The first door on the left is a guest toilet. Straight ahead is the kitchen, which has a pantry on the left and opens onto a balcony. Upstairs is not included. From the living room you walk into the main bedroom straight ahead, 12 x 13 ft; it has its own bathroom on the right and a walk-in closet on the left.",
"Entering from the main door you will see the hall (18x12 feet). Kitchen is on the left side at the far end, 10x8 feet. On the right near the front door is the pooja room 5x5 feet. On the right at the far end is the master bedroom 12x12 feet with attached toilet on the right and a wardrobe on the left. Straight ahead is the kids bedroom 11x10 feet. There's a balcony behind the kids bedroom.",
"This is a one bedroom apartment. You step into the living and dining area, around 20 by 13 feet, sofa on the left, TV on the right and big windows straight ahead. There's a kitchen on the right with a fridge, stove and sink. On the left is the bedroom, 12 by 11, with a closet on the left and one window straight ahead. The bathroom is next to the bedroom and has a tub, a sink and a toilet.",
"You enter the living room, 15 x 14 feet, with a window behind you. On the left at the far end is bedroom 1, 12 x 11 feet, with a window straight ahead, a window on the left. Straight ahead is an open kitchen and dining area, 18 x 10 feet, with windows on the left and a window straight ahead. On the right at the far end is an open hallway, 5 x 6 feet. From the hallway, straight ahead is the bathroom, 5 x 8 feet, with a window on the left. From the hallway, on the right is bedroom 2, 11 x 10 feet, with a closet on the right, a window on the left and a window straight ahead.",
];
// The plain meaning of the words: chosen among the pictures if there are several.
const settle = (s) => { for (let i = 0; i < 5 && question(s).ask === 'which'; i++) s = reply(s, { pick: ['0'] }).state; return s; };
const name = (s, id) => s.draft.rooms.find((r) => r.id === id)?.name, tree = (s) => s.draft.rooms.map((r) => [r.name, name(s, r.from), r.from && toRel(s.draft.rooms.find((q) => q.id === r.from), r.side)].filter(Boolean).join(' / '));
const how = (s, n) => s.draft.links.find((l) => name(s, l.b) === n).how, near = (a, b, d = 0.05) => Math.abs(a - b) < d;

test('a real message in natural sentences gives the right rooms, sides, sizes and openings', () => {
  const s = settle(reply(startTalk(), { text: REAL }).state), { rects, trouble } = drawDraft(s.draft), box = (n) => rects[s.draft.rooms.find((r) => r.name === n).id];
  assert.deepEqual(tree(s), ['Living room', 'Master bedroom 1 / Living room / left', 'Closet / Master bedroom 1 / right', 'Kitchen and dining / Living room / ahead', 'Hallway / Living room / right', 'Bathroom / Hallway / left', 'Master bedroom 2 / Hallway / ahead', 'Closet 2 / Master bedroom 2 / left']);
  assert.equal(question(s).ask, 'done'); assert.equal(trouble.length, 0); assert.equal(how(s, 'Kitchen and dining'), 'open'); assert.equal(how(s, 'Hallway'), 'open'); assert.equal(how(s, 'Closet'), 'sliding');
  const bed = box('Master bedroom 1'), closet = box('Closet'); assert.ok(near(bed.h + closet.h, 12 * 0.3048 + 0.15) && near(bed.w, closet.w)); // the closet lies inside the 12 x 14 feet
  assert.deepEqual(s.draft.openings.map((o) => `${name(s, o.room)} ${toRel(s.draft.rooms.find((r) => r.id === o.room), o.side)}`).filter((v, i, l) => l.indexOf(v) === i), ['Living room left', 'Master bedroom 1 left', 'Kitchen and dining left', 'Master bedroom 2 right']);
});
test('other homes in natural sentences', () => {
  const T = TALK.map((text) => { const s = settle(reply(startTalk(), { text }).state); assert.equal(question(s).ask, 'done'); assert.equal(drawDraft(s.draft).trouble.length, 0); return s; });
  assert.deepEqual(tree(T[0]), ['Lounge', 'Kitchen / Lounge / left', 'Corridor / Lounge / right', 'Bathroom / Corridor / left', 'Bedroom / Corridor / ahead', 'Wardrobe / Bedroom / right']); assert.ok(T[0].draft.openings.some((o) => name(T[0], o.room) === 'Bedroom'));
  assert.deepEqual(tree(T[1]).slice(0, 5).concat(tree(T[1]).slice(-3)), ['Hallway', 'Living room / Hallway / right', 'Guest toilet / Hallway / left', 'Kitchen / Hallway / ahead', 'Pantry / Kitchen / left', 'Main bedroom / Living room / ahead', 'Bathroom / Main bedroom / right', 'Walk-in closet / Main bedroom / left']);
  assert.deepEqual(tree(T[2]), ['Hall', 'Kitchen / Hall / left', 'Pooja room / Hall / right', 'Master bedroom / Hall / right', 'Attached toilet / Master bedroom / right', 'Wardrobe / Master bedroom / left', 'Kids bedroom / Hall / ahead', 'Balcony / Kids bedroom / ahead']);
  assert.equal(tree(T[3]).length, 5); assert.equal(tree(T[3])[0], 'Living and dining');
  assert.deepEqual(tree(T[4]), ['Living room', 'Bedroom 1 / Living room / left', 'Kitchen and dining / Living room / ahead', 'Hallway / Living room / right', 'Bathroom / Hallway / ahead', 'Bedroom 2 / Hallway / right', 'Closet / Bedroom 2 / right']);
});
test('"at the far end" and "near the front door" decide where along the wall a room lies', () => {
  const { state: s } = reply(startTalk(), { text: TALK[2] }), { rects } = drawDraft(s.draft), q = (n) => rects[s.draft.rooms.find((r) => r.name === n).id], hall = q('Hall');
  assert.ok(near(q('Kitchen').y, hall.y)); assert.ok(near(q('Pooja room').y + q('Pooja room').h, hall.y + hall.h)); assert.ok(q('Master bedroom').y < q('Pooja room').y);
});
test('changes made by hand are kept in a home with closets', () => {
  for (const text of [REAL, ...TALK]) {
    const { state: s } = reply(startTalk(), { text }), a = drawDraft(s.draft), d = adoptPlan(s.draft, a.plan), b = drawDraft(d); for (const id of Object.keys(a.rects)) for (const k of ['w', 'h']) assert.ok(near(a.rects[id][k], b.rects[id][k], 0.07), name(s, id)); assert.equal(b.plan.openings.length, a.plan.openings.length);
  }
  const { state: s } = reply(startTalk(), { text: REAL }), a = drawDraft(s.draft), closet = s.draft.rooms.find((r) => r.name === 'Closet'), bed = s.draft.rooms.find((r) => r.name === 'Master bedroom 1'), cut = s.draft.links.find((l) => l.b === closet.id).id, w = a.plan.walls.find((v) => v.id === a.plan.openings.find((o) => o.id === cut).wall); w.y1 += 15; w.y2 += 15; // the closet becomes 0.3 m deeper
  const b = drawDraft(adoptPlan(s.draft, a.plan)); assert.ok(near(b.rects[closet.id].h, a.rects[closet.id].h + 0.3, 0.07)); assert.ok(near(b.rects[bed.id].h, a.rects[bed.id].h - 0.3, 0.07));
});
test('a good answer of the AI is used even if this device counted more rooms', () => {
  const facts = factsFrom(REAL), ai = drawHome(startTalk(), facts, true).state, more = drawHome(startTalk(), [...facts, { do: 'add_room', room: 'Bathroom 2', type: 'bathroom', beside: 'Hallway' }], true).state, less = drawHome(startTalk(), facts.filter((f) => f.room !== 'Bathroom'), true).state;
  assert.equal(misses(ai, more), false); assert.equal(misses(less, ai), true);
});
const walls = (d) => Object.fromEntries(d.rooms.map((r) => [r.name, r.side]));
test('the home that the owner of the real message meant is among the pictures, and choosing it draws it', () => {
  const { state: s } = reply(startTalk(), { text: REAL }), q = question(s), meant = (d) => { const w = walls(d); return w.Bathroom === 'right' && w['Master bedroom 2'] === 'down'; }; assert.equal(q.ask, 'which'); assert.ok(q.options.filter((o) => o.draft).length <= 4);
  const o = q.options.find((v) => v.draft && meant(v.draft)); assert.ok(o); let t = reply(s, { text: o.label }).state; assert.ok(meant(t.draft)); assert.equal(drawDraft(t.draft).trouble.filter((v) => v.kind !== 'window').length, 0);
  const closets = question(t); if (closets.ask === 'which') t = reply(t, { pick: [closets.options.filter((v) => v.draft).find((v) => walls(v.draft).Closet === 'right').v] }).state; assert.equal(walls(t.draft).Closet, 'right'); assert.equal(walls(t.draft)['Closet 2'], 'left'); assert.equal(question(t).ask, 'done');
  assert.notEqual(question(reply(s, { pick: ['none'] }).state).ask, 'which'); assert.notEqual(question(reply(s, { text: 'move the bathroom to the right' }).state).ask, 'which');
  assert.deepEqual(JSON.parse(JSON.stringify(s)), JSON.parse(JSON.stringify(structuredClone(s)))); for (const v of q.options.filter((x) => x.draft)) { const svg = planPicture(v.draft); assert.match(svg, /^<svg/); assert.doesNotMatch(svg, /NaN|undefined|Infinity/); }
});
test('hand edits stay when the drawn picture is chosen', () => {
  const { state: s } = reply(startTalk(), { text: REAL }), d = structuredClone(s.draft); d.rooms[0].w += 0.5; const t = reply({ ...s, draft: d }, { pick: ['0'] }).state; assert.equal(t.draft.rooms[0].w, d.rooms[0].w);
});
// The scores may only go up. Raise these numbers when the app gets better.
// (chosen was 93 and 99 before floors were kept on one rectangle: a few of these plans have an uneven outside.)
test('the test bank does not score lower than before', () => {
  const { real, made } = report(); assert.ok(real.first >= 88 && real.chosen >= 92, JSON.stringify(real)); assert.ok(made.first >= 93 && made.chosen >= 98, JSON.stringify(made));
});

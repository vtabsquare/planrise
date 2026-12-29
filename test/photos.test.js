// A home drawn from a conversation: the words that are understood, the questions, and the blueprint that comes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findRooms, toMetres } from '../public/js/model.js';
import { railings, stack } from '../public/js/building.js';
import { adoptPlan, drawDraft, shared } from '../public/js/roomplan.js';
import { applyFacts, question, reply, startTalk, takeGuesses, toRel } from '../public/js/roomtalk.js';
import { roomsWithSides, sizeIn } from '../public/js/roomwords.js';

const near = (a, b, e = 0.02) => Math.abs(a - b) < e;
const say = (s, text) => { const r = reply(s, { text }); assert.ok(r.understood, `not understood: "${text}" at ${s.queue[0].ask}: ${r.say}`); return r.state; };
const by = (s, name) => s.draft.rooms.find((r) => r.name.toLowerCase() === name.toLowerCase());
const drawn = (s) => findRooms(toMetres(drawDraft(s.draft).plan)).rooms;
// Answers whatever is asked from a table of answers, until the blueprint is ready.
function talk(answers, s = startTalk()) {
  const asked = []; for (let i = 0; i < 200; i++) { const q = question(s), r = s.draft.rooms.find((v) => v.id === q.room), key = [`${q.ask}:${r?.name}`, `${q.ask}:${q.what?.name}`, q.ask].find((k) => k in answers); if (q.ask === 'done') return { s, asked }; asked.push(q.ask); s = say(s, key ? answers[key] : 'not sure'); } assert.fail('the conversation did not end');
}

test('rooms and sides are read from plain sentences', () => {
  const f = (t) => roomsWithSides(t).map((v) => `${v.room.name}/${v.room.type}/${v.side}${v.room.count > 1 ? `x${v.room.count}` : ''}`);
  assert.deepEqual(f('from the entrance to the right there is a master bedroom'), ['Master bedroom/bedroom/right']);
  assert.deepEqual(f('Kitchen on the left and 2 bedrooms straight ahead'), ['Kitchen/kitchen/left', 'Bedroom/bedroom/aheadx2']);
  assert.deepEqual(f('on the left there is a bedroom and a bathroom, dining opposite'), ['Bedroom/bedroom/left', 'Bathroom/bathroom/left', 'Dining/dining/ahead']);
  assert.deepEqual(f('hall'), ['Hall/living/null']); assert.deepEqual(f('passage'), ['Passage/hallway/null']);
});
test('sizes are read in feet and metres', () => {
  for (const [t, a, b] of [['12 x 14 feet', 3.658, 4.267], ['12 by 14', 3.658, 4.267], ['3.5 x 4', 3.5, 4], ['3.5m by 4m', 3.5, 4], ["12'6\" x 10'", 3.81, 3.048], ['350 cm x 400 cm', 3.5, 4], ['10 feet wide', 3.048, null], ['4 x 3 ft', 1.219, 0.914]]) { const z = sizeIn(t); assert.ok(z && near(z.a, a) && (b === null ? z.b === null : near(z.b, b)), `${t}: ${JSON.stringify(z)}`); }
  assert.equal(sizeIn('no idea'), null); assert.equal(sizeIn('500 x 700 ft'), null);
});
test('a whole home from typed answers', () => {
  const { s, asked } = talk({ photos: 'done', first: 'living room', 'doors:Living room': 'master bedroom on the right, kitchen on the left and a dining room straight ahead', 'size:Living room': '16 x 14 feet', 'size:Master bedroom': '12 x 11 feet', how: 'open', 'doors:Master bedroom': 'attached bathroom', 'where:Attached bathroom': 'straight ahead', 'doors:Dining room': 'bedroom on the left', 'windows:Master bedroom': 'two on the left', missing: 'no' });
  assert.equal(s.draft.rooms.length, 6); assert.equal(drawn(s).length, 6); assert.deepEqual(drawDraft(s.draft).trouble, []); assert.ok(asked.length < 32, `${asked.length} questions`);
  const { rects, plan } = drawDraft(s.draft), at = (n) => rects[by(s, n).id], live = at('Living room');
  assert.ok(at('Master bedroom').x > live.x + 1 && at('Kitchen').x < live.x && at('Dining room').y < live.y, 'left, right and ahead, with the entrance at the bottom');
  assert.ok(near(live.w - 0.15, 16 * 0.3048) && near(live.h - 0.15, 14 * 0.3048));
  assert.ok(near(at('Master bedroom').h - 0.15, 12 * 0.3048), 'walking in to the right, the width runs up the blueprint');
  assert.equal(shared(at('Master bedroom'), at('Attached bathroom')).side, 'right', 'straight ahead in a room entered from the left is right on the blueprint');
  assert.equal(plan.openings.filter((o) => o.type === 'opening').length, 2); assert.equal(plan.openings.filter((o) => o.type === 'window').length, 2);
  const f = plan.openings.find((o) => o.id === 'front'), w = plan.walls.find((v) => v.id === f.wall); assert.ok(near(w.y1, w.y2) && w.y1 >= Math.max(...plan.walls.filter((v) => near(v.y1, v.y2)).map((v) => v.y1)) - 200, 'the entrance is in a lower wall');
});
test('buttons and photos do the same without typing', () => {
  let s = startTalk(); s.photos = ['a', 'b', 'c', 'd'].map((id) => ({ id })); s = takeGuesses(s, [{ id: 'a', type: 'living', group: 'L' }, { id: 'b', type: 'living', group: 'L' }, { id: 'c', type: 'bedroom', group: 'B', width: 3.4, depth: 3.1, windows: 1 }, { id: 'd', type: 'spaceship' }]); assert.equal(s.photos[3].guess, undefined);
  const pick = (...v) => { const r = reply(s, { pick: v }); assert.ok(r.understood); s = r.state; }, is = (ask) => { assert.equal(question(s).ask, ask); return question(s); };
  is('photos'); pick('go'); is('entrance'); pick('a'); assert.match(is('first').text, /living room/); pick('living'); assert.deepEqual(is('shots').chosen, ['b']); pick('b');
  is('doors'); pick('+bedroom', '+bedroom'); assert.match(is('where').text, /first bedroom/); pick('left'); assert.match(is('where').text, /second bedroom/); pick('left'); is('order'); pick('this');
  const [a, b] = [by(s, 'Bedroom'), by(s, 'Bedroom 2')], r = drawDraft(s.draft).rects; assert.ok(r[b.id].y > r[a.id].y, 'the door passed first is nearer to the entrance');
  is('size'); pick('usual'); is('windows'); pick('right', 'right'); assert.deepEqual(is('shots').chosen, ['c']); pick('c'); is('doors'); pick('none'); assert.ok(is('size').options.some((o) => o.v === 'photo')); pick('photo'); assert.ok(near(a.w, 3.4, 0.5)); is('windows');
  while (question(s).ask !== 'loose') pick('skip'); pick('new'); is('kind'); pick('bathroom'); is('from'); pick(by(s, 'Bedroom').id); is('where'); pick('ahead'); while (!['missing', 'loose'].includes(question(s).ask)) pick('skip'); if (question(s).ask === 'loose') pick(by(s, 'Bathroom').id); is('missing'); pick('no'); is('done'); assert.equal(drawn(s).length, 4);
});
test('corrections can be typed at any time', () => {
  let { s } = talk({ photos: 'go', first: 'living room', 'doors:Living room': 'bedroom on the right and kitchen on the left', missing: 'no' });
  const x = (n) => drawDraft(s.draft).rects[by(s, n).id].x; assert.ok(x('Bedroom') > 0);
  s = say(s, 'No, the bedroom is on the left'); assert.ok(x('Bedroom') < 0); s = say(s, 'kitchen is 10 x 12 feet'); assert.ok(near(by(s, 'Kitchen').h, 3.048)); s = say(s, 'rename bedroom to guest room'); assert.ok(by(s, 'Guest room'));
  s = say(s, 'add a balcony on the right of the living room'); assert.ok(by(s, 'Balcony').side === 'right'); while (question(s).ask !== 'missing' && question(s).ask !== 'done') s = say(s, 'not sure'); s = say(s, 'remove the kitchen'); assert.equal(by(s, 'Kitchen'), undefined); assert.equal(drawn(s).length, 3);
  const bad = reply(s, { text: 'purple monkeys' }); assert.equal(bad.understood, false); assert.equal(bad.state, s);
});
test('a window in a wall between two rooms is not drawn, and the chat says so', () => {
  const { s } = talk({ photos: 'go', first: 'living room', 'doors:Living room': 'bedroom on the right', 'size:Living room': '14 x 9 feet', 'size:Bedroom': '14 x 9 feet', missing: 'no' }); const r = reply(s, { text: 'there is a window on the right of the living room' }); assert.match(r.say, /another room fills the wall on the right/); assert.ok(!drawDraft(r.state.draft).plan.openings.some((o) => o.type === 'window'));
});
test('sizes that cannot all be true are asked about, not forced', () => {
  let s = startTalk(); for (const t of ['go', 'living room', 'three bedrooms on the right']) s = say(s, t); while (question(s).ask !== 'size') s = say(s, 'not sure');
  s = say(s, '14 x 9 feet'); for (const n of ['bedroom', 'bedroom 2', 'bedroom 3']) s = say(s, `${n} is 14 x 12 feet`);
  assert.equal(question(s).ask, 'fit'); assert.match(question(s).text, /not enough space/); s = say(s, 'let the app choose'); assert.notEqual(question(s).ask, 'fit'); assert.equal(drawn(s).length, 4);
});
test('work done by hand stays when the conversation goes on', () => {
  let { s } = talk({ photos: 'go', first: 'living room', 'doors:Living room': 'bedroom on the right and kitchen on the left', 'windows:Bedroom': 'one straight ahead', missing: 'no' }); const { plan } = drawDraft(s.draft), k = plan.mPerPx, bed = by(s, 'Bedroom').id, rects = drawDraft(s.draft).rects;
  assert.deepEqual(adoptPlan(s.draft, plan).extras, []);
  const right = Math.max(...plan.walls.map((w) => Math.max(w.x1, w.x2))); for (const w of plan.walls) for (const e of ['x1', 'x2']) if (near(w[e], right)) w[e] += 1 / k; // the outer wall is dragged one metre out
  const far = plan.walls.find((w) => near(w.x1, right + 1 / k) && near(w.x2, right + 1 / k)); plan.openings.push({ id: 'mine', wall: far.id, type: 'door', pos: 1 / k, width: 0.9 / k, hinge: 1, side: -1 }); plan.openings = plan.openings.filter((o) => o.type !== 'window'); plan.areas.push({ id: 'g', kind: 'garden', name: 'Lawn', x1: 0, y1: 0, x2: 50, y2: 50 });
  s.draft = adoptPlan(s.draft, plan); const next = drawDraft(s.draft); assert.ok(near(next.rects[bed].w, rects[bed].w + 1, 0.05)); assert.ok(next.plan.openings.some((o) => o.id === 'mine' && o.hinge === 1)); assert.ok(!next.plan.openings.some((o) => o.type === 'window')); assert.equal(next.plan.areas[0].name, 'Lawn');
  s = say(s, 'add a bathroom on the left of the bedroom'); const last = drawDraft(s.draft); assert.ok(near(last.rects[bed].w, rects[bed].w + 1, 0.05)); assert.ok(last.plan.openings.some((o) => o.id === 'mine'));
});
test('facts from the AI go through the same checks', () => {
  let s = say(startTalk(), 'go'); assert.equal(applyFacts(s, [{ do: 'move_room', room: 'Nowhere', side: 'left' }]), null);
  s = applyFacts(s, [{ do: 'add_room', room: 'Hall', type: 'living' }, { do: 'add_room', room: 'Kitchen', type: 'kitchen', beside: 'Hall', side: 'left' }, { do: 'set_size', room: 'Hall', width: 5, depth: 900 }, { do: 'add_room', room: 'X', type: 'spaceship', beside: 'Hall', side: 'left' }]).state; assert.equal(s.draft.rooms.length, 2); assert.equal(drawn(s).length, 2); assert.ok(!by(s, 'Hall').sized);
});
test('a balcony gets a railing where it meets open air, and the house keeps its walls', () => {
  const { s } = talk({ photos: 'go', first: 'living room', 'doors:Living room': 'balcony on the right', 'size:Living room': '16 x 14 feet', 'size:Balcony': '9 x 4 feet', missing: 'no' }), { plan } = drawDraft(s.draft);
  const low = (p) => { const [L] = stack([p]); return L.geo.walls.reduce((n, w) => n + railings(L, w).reduce((m, [a, b]) => m + b - a, 0), 0); };
  const q = drawDraft(s.draft).rects[by(s, 'Balcony').id]; assert.ok(near(low(plan), q.h + 2 * q.w, 0.5), `${low(plan)} m of railing for ${q.h} x ${q.w}`); // three sides, not the one with the house
  assert.equal(low({ ...plan, drawn: false }), 0, 'an uploaded plan keeps its walls'); for (const r of plan.rooms) r.type = 'bedroom'; assert.equal(low(plan), 0);
});
import { factsFrom } from '../public/js/describe.js';
const HOME = 'You enter the living room, 16 x 14 feet, with a window behind you. On the right is the master bedroom, 13 x 12 feet, with an attached bathroom straight ahead, 6 x 8 feet. On the left is the kitchen, 10 x 9 feet. Straight ahead is another bedroom, 12 x 11 feet. The master bedroom has a window on the left, and the kitchen has a window straight ahead.';
const tree = (s) => Object.fromEntries(s.draft.rooms.map((r) => [r.name, s.draft.rooms.find((v) => v.id === r.from)?.name ?? null]));
test('one message draws the whole home, and nothing is asked except which picture is right', () => {
  for (const ask of ['photos', 'first']) {
    let s = startTalk(); if (ask === 'first') s = reply(s, { pick: ['go'] }).state; const r = reply(s, { text: HOME }); assert.ok(r.understood); s = r.state;
    assert.deepEqual(tree(s), { 'Living room': null, 'Master bedroom': 'Living room', 'Attached bathroom': 'Master bedroom', Kitchen: 'Living room', Bedroom: 'Living room' });
    for (let i = 0; i < 3 && question(s).ask === 'which'; i++) s = reply(s, { pick: ['0'] }).state; assert.equal(question(s).ask, 'done'); assert.ok(s.draft.rooms.every((v) => v.sized)); assert.equal(s.draft.openings.filter((o) => o.type === 'window').length, 3); assert.equal(drawDraft(s.draft).trouble.length, 0); assert.ok(near(by(s, 'Kitchen').h, 10 * 0.3048, 0.01));
  }
});
test('a described home can be described again or added to', () => {
  let s = reply(startTalk(), { text: HOME }).state; const n = s.draft.rooms.length; s = reply(s, { text: HOME.replace('10 x 9', '12 x 10') }).state; assert.equal(s.draft.rooms.length, n);
  s = reply(s, { text: 'add a balcony on the right of the master bedroom, a store room behind the kitchen and a study on the left' }).state; assert.equal(s.draft.rooms.length, n + 3); assert.equal(tree(s).Balcony, 'Master bedroom'); assert.equal(tree(s)['Store room'], 'Kitchen');
  const one = reply(reply(startTalk(), { text: HOME }).state, { text: 'add a store room behind the kitchen' }).state; assert.equal(tree(one)['Store room'], 'Kitchen'); assert.equal(toRel(by(one, 'Kitchen'), by(one, 'Store room').side), 'ahead');
  s = reply(s, { text: 'kitchen is 11 x 10 feet' }).state; assert.equal(s.draft.rooms.length, n + 3);
});
test('descriptions written in many ways', () => {
  const of = (t) => Object.fromEntries(factsFrom(t).filter((f) => f.do === 'add_room').map((f) => [f.room, [f.beside, f.side, f.how].filter(Boolean).join(' ')]));
  assert.deepEqual(of('2BHK flat with attached bathroom'), { 'Living room': '', Kitchen: 'Living room', Bedroom: 'Living room', 'Bedroom 2': 'Living room', 'Attached bathroom': 'Bedroom 2' });
  assert.deepEqual(of('Two bedrooms on the right, each with an attached bathroom. Living room 5m x 4m in the center. Open kitchen on the left 3 by 3 m.'), { 'Living room': '', Bedroom: 'Living room right', 'Bedroom 2': 'Living room right', 'Attached bathroom': 'Bedroom', 'Attached bathroom 2': 'Bedroom 2', Kitchen: 'Living room left open' });
  assert.deepEqual(of('The front door opens into a hall of 15x12. Kitchen is on the left of the hall. A bedroom and a bathroom are on the right. Behind the kitchen there is a store room.'), { Hall: '', Kitchen: 'Hall left', Bedroom: 'Hall right', Bathroom: 'Hall right', 'Store room': 'Kitchen ahead' });
});
test('a bedroom with a bathroom and a balcony has both', () => { const f = factsFrom('Living room. Master bedroom on the right with an attached bathroom straight ahead and a balcony on the right. Kitchen on the left.'); assert.deepEqual(f.map((v) => [v.room, v.beside, v.side].filter(Boolean).join(' / ')), ['Living room', 'Master bedroom / Living room / right', 'Attached bathroom / Master bedroom / ahead', 'Balcony / Master bedroom / right', 'Kitchen / Living room / left']); });
test('an open kitchen in a description has no door', () => assert.equal(factsFrom('Living room 16 x 14. Kitchen on the left, 10 x 9 feet, open to the living room. Bedroom on the right.').find((f) => f.room === 'Kitchen').how, 'open'));
test('photos of a described home go to the only room they can show', () => {
  let s = startTalk(); s.photos = [{ id: 'a', guess: { type: 'kitchen', group: 'k' } }, { id: 'b', guess: { type: 'bedroom', group: 'x' } }, { id: 'c' }]; s = reply(s, { text: HOME + ' Photo 3 is the living room.' }).state; assert.deepEqual(factsFrom(HOME + ' Photos 7 and 8 show the kitchen. Photos 1 to 3 show the bedroom.').filter((f) => f.do === 'photos').map((f) => f.photos), [[7, 8], [1, 2, 3]]);
  assert.equal(s.photos[0].room, by(s, 'Kitchen').id); assert.equal(s.photos[2].room, by(s, 'Living room').id); assert.ok(!s.photos[1].room); while (question(s).ask === 'which') s = reply(s, { pick: ['0'] }).state; assert.equal(question(s).ask, 'done'); assert.equal(s.photos[0].room, by(s, 'Kitchen').id);
});

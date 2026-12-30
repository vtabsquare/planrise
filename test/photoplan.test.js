// A plan from photos alone. ai-photos.json holds what the AI really answered about the photos of five homes; no words were typed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answer, byName, fromName, fromPhotos, question, sceneText, startSteps } from '../public/js/roomsteps.js';
import { inWalkOrder, readScene } from '../public/js/photoplan.js';
import { drawDraft } from '../public/js/roomplan.js';
import { toRel } from '../public/js/roomtalk.js';

const bank = JSON.parse(fs.readFileSync(new URL('./bank/ai-photos.json', import.meta.url), 'utf8'));
const start = (k) => ({ ...startSteps(), photos: bank[k].names.map((name, i) => ({ id: `p${i + 1}`, name })) }), see = (k) => fromPhotos(start(k), bank[k].seen).state;
const named = (s, n) => s.draft.rooms.find((r) => r.name === n), where = (s, n) => { const r = named(s, n), h = s.draft.rooms.find((v) => v.id === r?.from); return h ? `${toRel(h, r.side)} of ${h.name}` : null; };
const say = (s, x) => { const r = answer(s, typeof x === 'string' ? { text: x } : x); assert.ok(r.understood, JSON.stringify(x)); return r.state; };

// Goes through the stages. `tell` answers a question that no photo answers; other questions fail the test. Returns the state and what was asked.
function stages(s, tell = {}, asked = []) {
  for (let i = 0; i < 40; i++) { const q = question(s), next = q.options.find((o) => o.v.startsWith('see:')); if (q.ask === 'next') { if (!next) return { s, asked }; s = say(s, { pick: [next.v] }); continue; } const name = s.cur?.name; asked.push(`${q.ask} ${name}`); const t = tell[`${q.ask} ${name}`] ?? tell[q.ask]; assert.ok(t, `asked without need: ${q.ask} ${name}`); s = say(s, t === '*' ? { pick: [q.options[0].v] } : t); }
  assert.fail('no end');
}
const panesOf = (s, n) => s.draft.openings.filter((o) => o.type === 'window' && o.room === named(s, n).id);

test('one room at a time: the photo gives size, windows and doors, and nothing is asked about them', () => {
  const r = fromPhotos(start('h5'), bank.h5.seen); assert.deepEqual(r.state.draft.rooms.map((v) => v.name), ['Living room'], 'only the first room'); assert.match(r.say, /one room at a time/); assert.match(r.say, /size looks like about 15 ft x 20 ft/); assert.match(r.say, /2 windows on the left/); assert.match(r.say, /stairs on the right/); const q = question(r.state); assert.equal(q.ask, 'next'); assert.match(q.text, /Next is the kitchen/); assert.equal(panesOf(r.state, 'Living room').length, 2);
  const { s, asked } = stages(r.state, { spot: '*', inside: 'beside' }); assert.ok(!asked.some((x) => /^(size|windows|where|from)/.test(x)), asked.join()); assert.equal(where(s, 'Kitchen & dining'), 'ahead of Living room'); assert.equal(where(s, 'Staircase'), 'right of Living room'); assert.equal(where(s, 'Powder room'), 'right of Living room'); assert.equal(panesOf(s, 'Kitchen & dining').length, 4);
  let u = say(s, 'finish'); while (question(u).ask === 'empty') u = say(u, { pick: [question(u).options.at(-1).v] }); u = say(u, { pick: ['yes'] }); assert.equal(u.at, 1); assert.equal(u.draft.rooms[0].name, 'Upper landing');
});

test('photos taken from corners are joined by the doors they share', () => {
  const { s, asked } = stages(see('h1'), { spot: '*' }); assert.equal(where(s, 'Kitchen'), 'left of Living room'); assert.equal(where(s, 'Bedroom'), 'ahead of Living room'); assert.equal(where(s, 'Master bedroom'), 'right of Living room'); assert.equal(named(s, 'Attached bathroom').from, named(s, 'Master bedroom').id); assert.ok(asked.every((x) => x.startsWith('spot'))); assert.ok(s.photos.every((p) => p.room), 'every photo belongs to a room');
});

test('what no photo shows is asked, with the photo', () => {
  let s = see('h3'); const seen = []; const { asked } = stages(s, { spot: '*', size: '6 x 12', windows: 'none', where: '*', space: '*', shift: '*' }, seen); assert.ok(asked.includes('size Hallway'), 'the hallway has no photo'); assert.ok(asked.includes('where Bathroom')); assert.ok(!asked.some((x) => /^(size|windows) (?!Hallway)/.test(x)), asked.join());
  while (question(s).ask !== 'where') s = say(s, question(s).ask === 'size' ? '6 x 12' : question(s).ask === 'windows' ? 'none' : { pick: [question(s).options.find((o) => o.v.startsWith('see:'))?.v ?? question(s).options[0].v] }); assert.ok(question(s).photo); assert.match(question(s).text, /No photo shows on which side/);
  const none = structuredClone(bank.h5.seen); none.rooms.find((r) => r.name === 'Living Room').width = 0; assert.equal(question(fromPhotos(start('h5'), none).state).ask, 'size', 'a size that cannot be judged is asked');
});

test('windows and doors lie where the photo shows them', () => {
  const w = (what, wall, spot, leads = '') => ({ what, wall, spot, count: 1, leads, sure: true, why: 'seen' }), raw = { rooms: [{ id: 'a', name: 'Living room', type: 'living', floor: 0, width: 5, depth: 6 }, { id: 'b', name: 'Kitchen', type: 'kitchen', floor: 0, width: 6, depth: 3 }], views: [{ photo: 'p1', room: 'a', doorway: true, stands: '', facing: 'wall', turned: 'first', walls: [w('window', 'left', 'near'), w('window', 'ahead', 'right'), w('door', 'right', 'near', 'b'), w('front_door', 'behind', 'left')] }], entrance: 'a' }, st = { ...startSteps(), photos: [{ id: 'p1', name: 'a.jpg' }, { id: 'p2', name: 'b.jpg' }] };
  raw.views.push({ photo: 'p2', room: 'b', doorway: true, stands: 'a', facing: 'wall', turned: 'first', walls: [w('window', 'ahead', 'left')] }); const { s } = stages(fromPhotos(st, raw).state, { spot: '*' }), { plan, rects } = drawDraft(s.draft), k = plan.mPerPx, L = rects[named(s, 'Living room').id], pos = (o) => { const v = plan.walls.find((x) => x.id === o.wall), f = Math.abs(v.y1 - v.y2) < 1; return { x: (f ? Math.min(v.x1, v.x2) + o.pos : v.x1) * k, y: (f ? v.y1 : Math.min(v.y1, v.y2) + o.pos) * k }; }, living = plan.rooms.find((r) => r.name === 'Living room'), mid = { x: living.x * k, y: living.y * k };
  const [left, top] = ['left', 'up'].map((side) => pos(plan.openings.find((o) => o.id === s.draft.openings.find((v) => v.room === named(s, 'Living room').id && v.side === side).id))), door = pos(plan.openings.find((o) => o.id === s.draft.links[0].id)), front = pos(plan.openings.find((o) => o.id === 'front'));
  assert.ok(left.y > mid.y + 0.5, 'left wall, near the way in'); assert.ok(top.x > mid.x + 0.5, 'wall ahead, on the right'); assert.ok(door.y > mid.y + 0.5, 'door on the right, near'); assert.ok(front.x < mid.x - 0.5, 'front door on the left'); assert.ok(L.h > L.w);
});

test('photos added one at a time, before or after the room is described', () => {
  const part = (...ids) => ({ ...bank.h5.seen, views: bank.h5.seen.views.filter((v) => ids.includes(v.photo.replace(/^photo /i, ''))) }), all = start('h5').photos, one = (i) => all.filter((p) => p.id === i);
  let s = fromPhotos({ ...startSteps(), photos: one('p7') }, part('p7')).state; assert.equal(s.draft.rooms.length, 1); assert.match(question(s).text, /Add its photo/); const r = fromPhotos({ ...s, photos: [...s.photos, ...one('p6')] }, part('p6', 'p7'), ['p6']); assert.match(r.say, /photo of the kitchen & dining/); s = r.state; while (question(s).ask === 'spot') s = say(s, { pick: [question(s).options[0].v] }); assert.equal(s.draft.rooms.length, 2, 'its photo starts the stage of the kitchen'); assert.equal(s.photos.find((p) => p.id === 'p6').room, named(s, 'Kitchen & dining').id);
  const two = fromPhotos({ ...s, photos: [...s.photos, ...one('p8'), ...one('p9')] }, part('p6', 'p7', 'p8', 'p9'), ['p8', 'p9']); assert.match(two.say, /the new photos: .*powder room/); assert.ok(two.state.cur || two.state.draft.rooms.length > 2, 'the next stage starts by itself');
  let t = say(startSteps(), 'living room 16 x 14 feet, no windows'); const q = fromPhotos({ ...t, photos: one('p7') }, part('p7')); assert.match(q.say, /its windows/); assert.ok(!/its size/.test(q.say), 'the size that was told stays'); assert.equal(q.state.draft.rooms.length, 1);
});

test('the words of the owner count more than a photo', () => {
  let s = stages(see('h1'), { spot: '*' }).s; s = say(s, 'the kitchen is on the right of the living room, 12 x 10 feet'); assert.equal(s.draft.rooms.filter((r) => r.type === 'kitchen').length, 1);
  let t = say(startSteps(), 'living room 16 x 14 feet, no windows'); t = say(t, 'kitchen on the right of the living room, 12 x 10 feet, no windows'); for (let i = 0; i < 5 && question(t).ask !== 'next'; i++) t = say(t, { pick: [question(t).options[0].v] }); const r = fromPhotos({ ...t, photos: start('h1').photos }, bank.h1.seen); assert.equal(where(r.state, 'Kitchen'), 'right of Living room'); assert.match(r.say, /looks to be on the left, but you told me on the right/);
});

test('answers of the AI that make no sense break nothing', () => {
  for (const raw of [null, {}, { rooms: 'x', views: 3 }, { rooms: [{ id: 'a', type: 'castle' }], views: [{ photo: 'p1', room: 'a' }] }]) assert.equal(fromPhotos(start('h1'), raw).understood, false);
  const odd = { rooms: [{ id: 'a', name: 'Bed', type: 'bedroom', floor: 9, width: -3, depth: 900 }, { id: 'b', name: 'Bed', type: 'bedroom', floor: 9 }], views: [{ photo: 'p1', room: 'a', walls: [{ what: 'door', wall: 'up', leads: 'b' }, { what: 'door', wall: 'left', leads: 'a' }, { what: 'door', wall: 'left', leads: 'zz' }, null] }], entrance: 'q' };
  const plain = { ...start('h1'), photos: start('h1').photos.map((p, i) => ({ ...p, name: `IMG_${i}.jpg` })) }, s = fromPhotos(plain, odd).state; assert.equal(question(s).ask, 'room', 'nobody comes in through a bedroom'); say(s, 'living room 16 x 14 feet, no windows'); assert.equal(typeof sceneText(s), 'string'); assert.ok(inWalkOrder(readScene(odd), 0).every((r) => r.lost));
});

// A real home, photographed with a phone and described in spoken words.
const WALK = "When you enter the house, we have a living room. It's 10 into 16 feet living room. From the left side, there is a door. When you go into that, there is a master bedroom. It was the same size with attached bathroom, and when we comes out and goes straight forward, there is a small hall. From the left side of the hall there is a bedroom which is 1016 1012, sorry, 1012. And on the right side it was a kitchen and it was 1012. The bedroom has a attached bathroom as well.";
const usual = { spot: '*', shift: '*', size: 'usual', windows: 'none', how: 'open', space: '*', view: '*', share: '*' }, ft = (s, n) => { const r = named(s, n), a = [r.w, r.h].map((v) => Math.round(v / 0.3048)); return a.sort((p, q) => p - q).join(' x '); };
const whole = (s, tell) => { for (let i = 0; i < 40; i++) { const q = question(s), next = q.options.find((o) => o.v.startsWith('see:')); if (q.ask === 'next' && !next) return s; const t = q.ask === 'where' ? (/^You said/.test(q.text) ? tell : '*') : usual[q.ask]; s = say(s, next ? { pick: [next.v] } : t === '*' ? { pick: [q.options[0].v] } : t); } return assert.fail('no end'); };

test('a walk through the home in spoken words', () => {
  const s = whole(say(startSteps(), WALK), '*'); assert.equal(s.draft.rooms.length, 7); assert.equal(where(s, 'Master bedroom'), 'left of Living room'); assert.equal(where(s, 'Hallway'), 'ahead of Living room'); assert.equal(where(s, 'Bedroom'), 'left of Hallway'); assert.equal(where(s, 'Kitchen'), 'right of Hallway'); assert.equal(named(s, 'Master bathroom').from, named(s, 'Master bedroom').id); assert.equal(named(s, 'Attached bathroom').from, named(s, 'Bedroom').id);
  assert.equal(ft(s, 'Living room'), '10 x 16'); assert.equal(ft(s, 'Master bedroom'), '10 x 16', 'the same size'); assert.equal(ft(s, 'Bedroom'), '10 x 12', 'after sorry'); assert.equal(ft(s, 'Kitchen'), '10 x 12');
});

test('words and photos of one home together: a side they disagree about is asked once', () => {
  const words = say(startSteps(), WALK), both = (s, k) => fromPhotos({ ...s, photos: start(k).photos }, bank[k].seen).state;
  for (const s of [both(words, 'h7'), say(see('h7'), WALK), fromPhotos(say(see('h7plain'), WALK), bank.h7.seen).state]) {
    let u = s; while (question(u).ask !== 'where') u = say(u, usual[question(u).ask]); const q = question(u); assert.match(q.text, /^You said the master bedroom is on the left, but in “Living Room 10x16.jpeg” it looks to be straight ahead/); assert.ok(q.photo); assert.equal(q.options.length, 3);
    const p = whole(say(u, { pick: [q.options.find((o) => o.label === 'Straight ahead').v] }), '*'); assert.equal(p.draft.rooms.length, 7, p.draft.rooms.map((r) => r.name).join()); assert.equal(where(p, 'Master bedroom'), 'ahead of Living room'); assert.equal(where(p, 'Hallway'), 'left of Living room', 'the photos count for the next rooms too'); assert.equal(where(p, 'Bedroom'), 'left of Hallway'); assert.equal(where(p, 'Kitchen'), 'right of Hallway');
    const o = whole(say(u, { pick: [q.options.find((x) => x.label === 'Left').v] }), '*'); assert.equal(where(o, 'Master bedroom'), 'left of Living room'); assert.equal(where(o, 'Hallway'), 'ahead of Living room'); assert.equal(o.draft.rooms.length, 7);
  }
});

test('file names give the room and its size, and keep two bedrooms apart', () => {
  assert.deepEqual(fromName('Master bedroom 10x16.jpeg').size.map((v) => Math.round(v / 0.3048)), [10, 16]); assert.equal(fromName('kitchen_2.jpg').size, undefined); assert.equal(fromName('IMG_20251229.jpg').size, undefined);
  const r = fromPhotos(start('h7plain'), bank.h7plain.seen); assert.equal(ft(r.state, 'Living room'), '10 x 16'); assert.match(r.say, /from the name of your photo/);
  const merged = { rooms: [{ id: 'a', name: 'Living room', type: 'living', floor: 0 }, { id: 'b', name: 'Bedroom', type: 'bedroom', floor: 0 }], views: [{ photo: 'p1', room: 'b', walls: [] }, { photo: 'p5', room: 'b', walls: [] }, { photo: 'p3', room: 'a', walls: [{ what: 'door', wall: 'left', leads: 'b', sure: true }] }], entrance: 'a' }, m = byName(merged, start('h7').photos); assert.equal(m.rooms.length, 3); assert.notEqual(m.views[0].room, m.views[1].room); assert.equal(m.views[2].walls[0].sure, false, 'it is not known any more which bedroom is behind the door');
});

test('two attached bathrooms with one name stay two rooms', () => {
  const add = (room, type, beside, side) => ({ do: 'add_room', room, type, ...(beside ? { beside } : {}), ...(side ? { side } : {}), width: 3, depth: 3 }), r = answer(startSteps(), { text: 'my home', facts: [add('living room', 'living'), add('bedroom 1', 'bedroom', 'living room', 'left'), add('bathroom', 'bathroom', 'bedroom 1'), add('bedroom 2', 'bedroom', 'living room', 'right'), add('bathroom', 'bathroom', 'bedroom 2')] }); assert.equal(whole(r.state, '*').draft.rooms.length, 5);
});

test('the AI puts the hall behind the room that was just left and forgets the attached bathrooms: the walk settles it', () => {
  // What a small model really answered.
  const facts = [{ do: 'add_room', room: 'master bedroom', type: 'bedroom', beside: 'living room', side: 'left', width: 3.048, depth: 4.8768 }, { do: 'add_room', room: 'hall', type: 'hallway', beside: 'master bedroom', side: 'ahead' }, { do: 'add_room', room: 'bedroom', type: 'bedroom', beside: 'hall', side: 'left', width: 3.048, depth: 3.6576 }, { do: 'add_room', room: 'kitchen', type: 'kitchen', beside: 'hall', side: 'right', width: 3.048, depth: 3.6576 }];
  const first = say(say(startSteps(), 'living room 10 x 16 feet'), 'none'), r = answer(first, { text: WALK, facts }); assert.ok(r.understood); const s = whole(r.state, '*');
  assert.equal(where(s, 'Hall'), 'ahead of Living room'); assert.equal(where(s, 'Bedroom'), 'left of Hall'); assert.equal(where(s, 'Kitchen'), 'right of Hall'); assert.equal(s.draft.rooms.length, 7, s.draft.rooms.map((v) => v.name).join());
});

test('a side that is taken: the question repeats what the owner said', () => {
  let s = startSteps(); for (const t of ['living room 10 x 16 feet', 'no windows', 'master bedroom on the left 16 x 10', { pick: ['near'] }, 'no windows', 'hallway on the left of the living room 9 x 6', 'a door', 'no windows', 'bedroom on the left of the hallway 10 x 12', { pick: ['walk'] }]) { if (t.pick) { const q = question(s); s = say(s, { pick: [t.pick[0] === 'near' ? (q.options.find((o) => /Near/.test(o.label)) ?? q.options[0]).v : q.options[0].v] }); } else s = say(s, t); }
  const q = question(s); assert.equal(q.ask, 'where'); assert.match(q.text, /You said the bedroom is on the left, but there is no space left there/); assert.doesNotMatch(q.text, /No photo shows/);
});

// "I told it 10 into 16. Why is it changing it by itself?"
const drawn = (s, n) => { const r = named(s, n); return [r.w, r.h].map((v) => Math.round(v / 0.3048)).join(' x '); };
const settled = (s) => { for (let i = 0; i < 20; i++) { const q = question(s); if (q.ask === 'next') return s; s = say(s, usual[q.ask] === '*' ? { pick: [q.options[0].v] } : usual[q.ask]); } return assert.fail('no end'); };
test('a size stays the way the owner said it, on every side', () => {
  const first = say(say(startSteps(), 'living room 10 x 16 feet'), 'no windows');
  for (const side of ['on the left side of', 'on the right side of', 'straight ahead from']) { let s = say(first, `bedroom comes ${side} the living room and its size is 10 into 16`); if (question(s).ask === 'view') s = say(s, { pick: ['walk'] }); assert.equal(drawn(settled(s), 'Bedroom'), '10 x 16', side); }
  let s = settled(say(first, 'bedroom on the left of the living room, 10 x 16')); assert.equal(named(s, 'Bedroom').side, 'left');
  let r = answer(s, { text: 'bedroom comes left of living room' }); assert.match(r.say, /already/); assert.equal(drawn(r.state, 'Bedroom'), '10 x 16'); assert.doesNotMatch(r.say, /make space/);
  for (const side of ['right', 'left']) { r = answer(s, { text: `move the bedroom to the ${side}` }); s = r.state; assert.equal(named(s, 'Bedroom').side, side); assert.equal(drawn(s, 'Bedroom'), '10 x 16', `moved ${side}`); assert.doesNotMatch(r.say, /The bedroom moved to make space/); }
  s = say(s, 'bedroom is 12 x 15'); assert.equal(drawn(s, 'Bedroom'), '12 x 15'); s = say(s, 'turn the bedroom round'); assert.equal(drawn(s, 'Bedroom'), '15 x 12', 'only if the owner asks for it');
  const facts = [{ do: 'add_room', room: 'kitchen', type: 'kitchen', beside: 'living room', side: 'right', width: 3.048, depth: 4.8768 }]; s = settled(answer(first, { text: 'kitchen right of the living room 10 x 16', facts }).state); assert.equal(drawn(s, 'Kitchen'), '10 x 16', 'read by the AI');
});

test('sizes of the buttons are drawn as they are written', () => {
  const first = say(say(startSteps(), 'living room 14 x 20 feet'), 'no windows'); let s = say(first, 'bathroom on the left of the living room'); while (question(s).ask !== 'size') s = say(s, { pick: [question(s).options[0].v] });
  const o = question(s).options.find((v) => v.v === 'usual'); s = settled(say(s, { pick: ['usual'] })); assert.equal(drawn(s, 'Bathroom'), /(\d+) ft x (\d+) ft/.exec(o.label).slice(1).join(' x '));
});

test('no space for a room the way it was said: it is asked, never turned silently', () => {
  let s = say(say(startSteps(), 'living room 10 x 16 feet'), 'no windows'); s.view = 'walk'; const one = s.draft.rooms[0].id, at = (id, type, name, from, side, w, h) => ({ id, type, name, from, side, w: w * 0.3048, h: h * 0.3048, along: 0, sized: 'said', look: {} });
  s.draft.rooms.push(at('h', 'hallway', 'Hallway', one, 'up', 5, 10), at('d', 'dining', 'Dining room', one, 'left', 14, 16), at('b', 'bedroom', 'Bedroom', 'd', 'up', 8, 10)); // a gap of 6 feet between hallway and bedroom
  s = say(s, 'kitchen on the left of the hallway 10 x 5'); const q = question(s); assert.equal(q.ask, 'space'); assert.equal(named(s, 'Kitchen'), undefined); assert.equal(q.options.find((o) => o.v === 'turn').label, 'Turn it round, 5 ft x 10 ft');
  s = settled(say(s, { pick: ['turn'] })); const [w, d] = [named(s, 'Kitchen').w, named(s, 'Kitchen').h].map((v) => v / 0.3048); assert.ok(w < 6 && Math.abs(d - 10) < 0.2);
});

test('the name of the photo names the room, and a bedroom has a door', () => {
  const seen = { rooms: [{ id: 'a', name: 'Living room', type: 'living', floor: 0 }, { id: 'b', name: 'Bedroom', type: 'bedroom', floor: 0 }], views: [{ photo: 'p1', room: 'a', facing: 'wall', turned: 'first', walls: [{ what: 'front_door', wall: 'behind', spot: 'middle', count: 1, sure: true }, { what: 'opening', wall: 'left', spot: 'far', count: 1, leads: 'b', sure: true }] }, { photo: 'p2', room: 'b', facing: 'wall', turned: 'first', doorway: true, stands: 'a', walls: [] }], entrance: 'a' };
  let s = fromPhotos({ ...startSteps(), photos: [{ id: 'p1', name: 'Living Room 10x16.jpeg' }, { id: 'p2', name: 'Master bedroom 10x16.jpeg' }] }, seen).state; for (let i = 0; i < 9; i++) { const o = question(s).options.find((v) => v.v.startsWith('see:')); if (o) s = say(s, { pick: [o.v] }); else if (question(s).ask === 'next') break; else s = say(s, { pick: [question(s).options[0].v] }); }
  const r = named(s, 'Master bedroom'); assert.ok(r, s.draft.rooms.map((v) => v.name).join()); assert.equal(r.side, 'left'); assert.equal(drawn(s, 'Master bedroom'), '10 x 16'); assert.equal(s.draft.links.find((l) => l.b === r.id).how, 'door');
});

test('a hall beside the living room is a hallway', () => {
  const first = say(say(startSteps(), 'living room 10 x 16 feet'), 'no windows'); for (const t of ['small hall straight ahead from the living room 6 x 9', 'hall straight ahead from the living room 6 x 9']) { const s = settled(say(first, t)); assert.equal(s.draft.rooms[1].type, 'hallway', t); assert.equal(s.draft.rooms.length, 2); }
  assert.equal(say(startSteps(), 'hall 14 x 18 feet').draft.rooms[0]?.type ?? 'living', 'living', 'the first room called hall is the living room');
  assert.equal(settled(answer(first, { text: 'x', facts: [{ do: 'add_room', room: 'hall', type: 'living', beside: 'living room', side: 'ahead', width: 2, depth: 3 }] }).state).draft.rooms[1].type, 'hallway');
});

test('a photo with a room in its name is never lost, also with a slip of the finger', () => {
  assert.deepEqual(['Ground floor ktiched 10 × 8 ft.png', 'kithcen 10x8 ft.jpg', 'Bed rom 10x12.jpg', 'ground living hall 16x17.png'].map((n) => fromName(n).name), ['Kitchen', 'Kitchen', 'Bed room', 'Living hall']); assert.deepEqual(fromName('Ground floor ktiched 10 × 8 ft.png').size.map((v) => Math.round(v / 0.3048)), [10, 8]);
  let s = say(startSteps(), 'living room 16 x 16 feet, no windows'); s = say(s, 'attached bathroom on the left of the living room, 6 x 8 feet'); assert.equal(s.cur.name, 'Attached bathroom');
  const photos = ['living room 16x16 ft.png', 'Ground floor ktiched 10 × 8 ft.png', 'download.jpg'].map((name, i) => ({ id: `p${i + 1}`, name })), R = (id, name, type) => ({ id, name, type, floor: 0 }), V = (photo, room) => ({ photo, room, facing: 'wall', turned: 'first', walls: [] }), a = R('a', 'Living room', 'living');
  for (const [rooms, views] of [[[a, R('k', 'Kitchen', 'kitchen')], [V('p1', 'a'), V('p2', 'k'), V('p3', 'k')]], [[a], [V('p1', 'a')]], [[a], [V('p1', 'a'), V('p2', 'a')]], [[a, R('d', 'Dining', 'dining')], [V('p1', 'a'), V('p2', 'd')]]]) {
    const r = fromPhotos({ ...s, photos }, { rooms, views, entrance: 'a' }, ['p2', 'p3']); assert.ok(r.state.seen.rooms.some((v) => v.name === 'Kitchen' && v.photos.includes('p2'))); assert.match(r.say, /kitchen/, 'the owner is told that the kitchen was seen');
  }
});

test('a parking in front of the house is where the walk begins, and its door leads into the hall', () => {
  const D = (what, wall, leads = '') => ({ what, wall, spot: 'middle', count: 1, leads, sure: true, why: 'seen' }), raw = { rooms: [{ id: 'R1', name: 'Car parking', type: 'garage', floor: 0 }, { id: 'R2', name: 'Living hall', type: 'living', floor: 0 }], entrance: 'R2', views: [{ photo: 'p1', room: 'R1', facing: 'wall', turned: 'first', walls: [D('front_door', 'ahead', 'R2')] }, { photo: 'p2', room: 'R2', facing: 'wall', turned: 'first', walls: [D('window', 'right'), D('front_door', 'behind', 'R1')] }] };
  const photos = ['car parking 15x14.png', 'ground living hall 16x17.png'].map((name, i) => ({ id: `p${i + 1}`, name })), side = (s) => { for (let i = 0; i < 4 && !named(s, 'Living hall'); i++) s = say(s, { pick: [question(s).options[0].v] }); return named(s, 'Living hall'); };
  const both = fromPhotos({ ...startSteps(), photos }, raw).state; assert.equal(both.draft.rooms[0].name, 'Car parking'); const hall = side(both); assert.equal(hall.side, 'up'); assert.deepEqual([hall.w, hall.h].map((v) => Math.round(v / 0.03048) / 10), [16, 17], 'the size in the file name stays, also in the middle of a wall that is a foot shorter');
  const late = fromPhotos({ ...say(startSteps(), 'car parking 15x14 feet'), photos }, raw).state; assert.equal(side(late).side, 'up', 'also when the parking was drawn before');
});

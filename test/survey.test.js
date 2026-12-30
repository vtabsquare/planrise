// A home built from a video: what was said counts exactly, what was only seen is asked, and nothing is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addRoom, byId, dropRoom, empty, facts, fromVoice, missing, numbersIn, open, question, setRoom, topFloor, turnRoom, withPictures } from '../public/js/survey.js';
import { drafts, toTalk } from '../public/js/surveyplan.js';
import { laid } from '../public/js/roomplace.js';
import { shared } from '../public/js/roomplan.js';
import { answer, question as chat } from '../public/js/roomsteps.js';
import { findRooms, toMetres } from '../public/js/model.js';

const FT = 0.3048, bank = JSON.parse(readFileSync(new URL('./bank/spoken-homes.json', import.meta.url))), named = (v, n) => v.rooms.find((r) => r.name === n);
const said = (list, transcript = '') => fromVoice({ transcript: transcript || list.map((r) => `${r.name} ${r.first ?? ''} ${r.second ?? ''}`).join('. '), mentions: [], rooms: list.map((r, i) => ({ id: `r${i + 1}`, type: 'bedroom', floor: 0, first: null, second: null, unit: 'feet', from: null, side: null, inside: false, at: i * 10, quote: '', ...r })) });
const HALL = { name: 'Hall', type: 'living', first: 16, second: 18 };
// Every drawn room has the size that was given, no two rooms lie on each other, and every room touches the one it is entered from.
function sound(v, made) {
  for (const { draft: d } of made.drafts) {
    const R = laid(d), l = d.rooms; for (const r of l) { const s = byId(v, r.key), q = R[r.id]; if (s?.a && !r.steps) assert.ok(Math.abs(q.w - 0.15 - s.a) < 0.006 && Math.abs(q.h - 0.15 - s.b) < 0.006, `${r.name} has another size`); if (r.from) { const w = shared(R[r.from], q); assert.ok(w && w.to - w.from > 0.6 && w.side === r.side, `${r.name} has no wall with its room`); }
      for (const o of l) if (o.id < r.id) { const p = R[o.id]; assert.ok(Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) < 0.031 || Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) < 0.031, `${r.name} lies on ${o.name}`); } }
  }
}

for (const [name, raw] of Object.entries(bank)) test(`spoken home ${name}: every room, exact sizes, no overlap`, () => {
  const v = fromVoice(raw), made = drafts(v); assert.equal(v.rooms.filter((r) => !/^[uw]\d/.test(r.id)).length, raw.rooms.length); sound(v, made); assert.equal(made.waiting.length, 0);
  // One home contradicts itself: the kitchen is right of a staircase that has the hall on its right.
  assert.equal(made.unplaced.length, name.startsWith('user15') ? 1 : 0); assert.equal(made.drafts.reduce((n, p) => n + p.draft.rooms.filter((r) => r.steps !== 'well').length, 0), v.rooms.length - made.unplaced.length);
});

test('a large home is drawn quickly', () => { const v = fromVoice(bank.big_1), t = performance.now(); drafts(v); assert.ok(performance.now() - t < 3000); });

test('what was not said is asked, and nothing is drawn with a size that nobody gave without saying so', () => {
  const v = said([HALL, { name: 'Kitchen', type: 'kitchen', from: 'r1', side: 'left' }, { name: 'Study', type: 'office', first: 8, second: 9 }]); assert.deepEqual(missing(v, named(v, 'Hall')), []); assert.deepEqual(missing(v, named(v, 'Kitchen')), ['size']); assert.deepEqual(missing(v, named(v, 'Study')), ['place']);
  assert.match(question(v, named(v, 'Kitchen')), /How large is the kitchen/); const d = drafts(v); assert.deepEqual(d.waiting, [named(v, 'Study').id]); assert.equal(d.drafts[0].draft.rooms.find((r) => r.name === 'Kitchen').sized, 'about');
});

test('a size with a number that is not in the words has to be checked', () => {
  const v = said([HALL, { name: 'Kitchen', type: 'kitchen', first: 11, second: 12, from: 'r1', side: 'left' }], 'This is the hall, sixteen by eighteen feet. On the left is the kitchen, ten by twelve.'); assert.deepEqual(missing(v, named(v, 'Hall')), []); assert.deepEqual(missing(v, named(v, 'Kitchen')), ['size']);
  assert.ok(numbersIn('twenty two feet').has(22)); assert.ok(numbersIn('12.5 by 9').has(12.5));
});

test('a room that was mentioned but left out of the list comes back as a question', () => {
  const v = said([HALL], 'This is the hall, 16 by 18, and there is a small bathroom too.'), r = v.rooms.find((x) => x.type === 'bathroom'); assert.ok(missing(v, r).includes('room')); assert.match(r.quote, /bathroom/);
});

const TIMES = Array.from({ length: 87 }, (_, i) => i + 0.4), look = (rooms, log = []) => ({ log, rooms: rooms.map((r, i) => ({ id: `s${i + 1}`, said: '', type: 'bedroom', floor: 0, pictures: [1], from: null, side: null, sure: true, ...r })) });
test('a room that nobody named is found in the pictures and has to be confirmed', () => {
  const v = withPictures(said([HALL]), look([{ said: 'v1', name: 'Hall', type: 'living', pictures: [3, 4] }, { name: 'Kitchen', type: 'kitchen', pictures: [50], from: 's1', side: 'left' }]), TIMES), k = named(v, 'Kitchen');
  assert.deepEqual(named(v, 'Hall').pics, [2.4, 3.4]); assert.deepEqual(missing(v, k), ['room', 'place', 'size']); assert.equal(k.side, 'left'); assert.match(question(v, k), /nobody named/);
  const w = setRoom(v, k.id, { name: 'Kitchen', type: 'kitchen', from: k.from, side: 'left', a: 3, b: 4 }); assert.equal(open(w).length, 0);
});

test('two bedrooms that the AI took for one are shown to the owner', () => {
  const v0 = said([HALL, { name: 'First bedroom', first: 12, second: 14, from: 'r1', side: 'ahead' }, { name: 'Bathroom', type: 'bathroom', first: 5, second: 8, from: 'r2', side: 'right', inside: true }]), rooms = [{ said: 'v1', name: 'Hall', type: 'living' }, { said: 'v2', name: 'Bedroom', pictures: [26, 75], from: 's1' }, { said: 'v3', name: 'Bathroom', type: 'bathroom', from: 's2' }], e = (room, first, last) => ({ place: '', first, last, room });
  const v = withPictures(v0, look(rooms, [e('s1', 1, 19), e('s2', 20, 41), e('s3', 42, 47), e('s1', 48, 69), e('s2', 70, 79)]), TIMES), q = v.rooms.find((r) => r.twin); assert.ok(q); assert.match(question(v, q), /again later/); assert.ok(q.pics.every((t) => t > 69 && t < 80)); assert.ok(named(v, 'First bedroom').pics.every((t) => t < 69));
  const same = dropRoom(v, q.id, q.twin); assert.equal(same.rooms.length, 3); assert.equal(open(same).length, 0);
  // Out of the attached bathroom and through the same bedroom is no second bedroom.
  assert.ok(!withPictures(v0, look(rooms, [e('s1', 1, 19), e('s2', 20, 41), e('s3', 42, 47), e('s2', 48, 52), e('s1', 53, 87)]), TIMES).rooms.some((r) => r.twin));
});

test('a room added by hand takes the kind that was said', () => {
  const a = addRoom(said([HALL]), {}), r = byId(a.v, a.id), f = facts(a.v, r, 'kitchen on the left of the hall, 10 by 12'); assert.ok(r.fresh); assert.equal(f.type, 'kitchen'); const v = setRoom(a.v, a.id, f); assert.equal(named(v, 'Kitchen').type, 'kitchen'); assert.ok(!named(v, 'Kitchen').fresh);
});

test('answers in own words', () => {
  const v = said([HALL, { name: 'Kitchen', type: 'kitchen', first: 10, second: 12, from: 'r1', side: 'left' }, { name: 'Bedroom' }]), r = named(v, 'Bedroom'), f = facts(v, r, 'straight ahead from the kitchen, ten by eleven feet'); assert.equal(f.from, named(v, 'Kitchen').id); assert.equal(f.side, 'ahead'); assert.ok(Math.abs(f.a - 10 * FT) < 0.01 && Math.abs(f.b - 11 * FT) < 0.01);
  assert.equal(facts(v, r, 'on the right of the hall').side, 'right'); assert.equal(facts(v, r, 'hello there'), null); assert.deepEqual(Object.keys(facts(v, r, '12 x 14')).sort(), ['a', 'b']);
});

test('a veranda that one walks through first lies in front of the hall', () => {
  const v = said([{ name: 'Veranda', type: 'outdoor', first: 16, second: 5 }, { ...HALL, from: 'r1', side: 'ahead' }]), p = named(v, 'Veranda'); assert.ok(named(v, 'Hall').root); assert.equal(p.side, 'behind'); const made = drafts(v), d = made.drafts[0].draft; assert.equal(d.front.how, 'none'); assert.equal(d.links.length, 1); sound(v, made);
});

test('circles, unknown rooms and nonsense do no harm', () => {
  const v = said([HALL, { name: 'A', from: 'r3', side: 'left' }, { name: 'B', from: 'r2', side: 'left' }, { name: 'C', from: 'r99', side: 'up', first: 900, second: -1 }]); assert.equal(v.rooms.length, 4); for (const n of ['C']) assert.deepEqual(missing(v, named(v, n)), ['place', 'size']); assert.ok(open(v).length >= 2); drafts(v);
  for (const raw of [null, {}, { rooms: 'x' }, { rooms: [null, {}] }]) assert.equal(fromVoice(raw).rooms.length, 0); assert.equal(withPictures(empty(), { rooms: [{ id: 's1', pictures: 'x' }] }, TIMES).rooms.length, 1); assert.deepEqual(drafts(empty()).drafts, []);
});

test('two floors ask for the stairs, and rooms can be added, moved up and taken away', () => {
  let v = said([HALL, { name: 'Landing', type: 'hallway', floor: 1, first: 10, second: 10 }]); const s = v.rooms.find((r) => r.type === 'stairs'); assert.ok(s); assert.deepEqual(missing(v, s), ['place']); v = setRoom(v, s.id, { from: named(v, 'Hall').id, side: 'right' }); assert.equal(open(v).length, 0); sound(v, drafts(v));
  const a = addRoom(v, { type: 'bedroom', floor: 1 }); v = setRoom(a.v, a.id, { from: named(a.v, 'Landing').id, side: 'left', a: 3.5, b: 4 }); assert.equal(topFloor(v), 1); assert.equal(drafts(v).unplaced.length, 0); v = dropRoom(v, a.id); assert.equal(v.rooms.length, 3);
});

test('the finished plan goes on in the chat, where corrections still work', () => {
  for (const k of ['own_1', 'big_1']) {
    const v = fromVoice(bank[k]), home = toTalk(v, { v1: ['p1'] }, 'Done.'); assert.equal(chat(home.talk).ask, 'done'); assert.equal(home.talk.photos[0].room, home.talk.draft.rooms[0].id); for (const f of home.floors) assert.ok(findRooms(toMetres(f.plan)).rooms.length >= 3); assert.ok(!home.talk.draft.rooms.some((r) => r.key));
    const kitchen = home.talk.draft.rooms.find((r) => r.type === 'kitchen'), r = answer(home.talk, { text: `make the ${kitchen.name.toLowerCase()} 9 by 10 feet` }); assert.ok(r.understood, r.say); const now = r.state.draft.rooms.find((x) => x.id === kitchen.id); assert.ok(Math.abs(now.w - 9 * FT) < 0.1 && Math.abs(now.h - 10 * FT) < 0.1);
  }
});

// The words of a real walk: "left" and "right" are said in the small hall, after walking into it, and in the living room after coming back.
test('left and right are taken from where the person stands', () => {
  const v0 = said([{ name: 'Veranda', type: 'outdoor', at: 3 }, { name: 'Living room', type: 'living', first: 16, second: 10, at: 13 }, { name: 'Small hall', type: 'hallway', from: 'r2', side: 'ahead', at: 41 }, { name: 'Room', first: 10, second: 12, from: 'r3', side: 'left', at: 49 }, { name: 'Kitchen', type: 'kitchen', first: 10, second: 12, from: 'r3', side: 'right', at: 62 }, { name: 'Master bedroom', first: 16, second: 10, from: 'r2', side: 'left', at: 67 }, { name: 'Attached bathroom', type: 'bathroom', first: 4, second: 10, from: 'r6', side: 'ahead', at: 98 }, { name: 'Small bathroom', type: 'bathroom', from: 'r4', inside: true, at: 135 }]);
  const kinds = ['outdoor', 'living', 'hallway', 'bedroom', 'kitchen', 'bedroom', 'bathroom', 'bathroom'], walk = [[1, 1], [2, 11], [3, 41], [4, 51], [5, 61], [2, 67], [6, 72], [7, 98], [2, 110], [3, 112], [4, 123], [8, 133], [5, 140], [2, 156], [1, 160]], times = Array.from({ length: 170 }, (_, i) => i);
  let v = withPictures(v0, look(kinds.map((type, i) => ({ said: `v${i + 1}`, name: v0.rooms.find((r) => r.id === `v${i + 1}`).name, type, wall: 'ahead', from: { 3: 's2', 4: 's3', 5: 's3', 6: 's2', 7: 's6', 8: 's4' }[i + 1] ?? null })), walk.map(([n, at], i) => ({ room: `s${n}`, first: at + 1, last: (walk[i + 1]?.[1] ?? 168) }))), times);
  assert.equal(v.rooms.length, 8); assert.ok(!v.rooms.some((r) => r.twin)); assert.deepEqual(missing(v, named(v, 'Veranda')), ['size']); assert.deepEqual(missing(v, named(v, 'Small hall')), ['place', 'size']); assert.match(question(v, named(v, 'Small hall')), /through the front door and look straight in/);
  assert.ok(!drafts(v).drafts[0].draft.rooms.some((r) => r.name === 'Small hall'), 'a guessed side is not drawn');
  // Only the side of the hall was not proven by the walk. With it, the rooms around the hall and the master bedroom follow from the words.
  v = setRoom(v, named(v, 'Small hall').id, { from: named(v, 'Living room').id, side: 'left', a: 5 * FT, b: 5 * FT }); assert.deepEqual(['Room', 'Kitchen', 'Master bedroom'].map((n) => [named(v, n).side, missing(v, named(v, n)).length]), [['behind', 0], ['ahead', 0], ['ahead', 0]]);
  v = setRoom(v, named(v, 'Attached bathroom').id, { side: 'left' }); v = setRoom(v, named(v, 'Small bathroom').id, { side: 'left', a: 4.5 * FT, b: 5 * FT }); v = setRoom(v, named(v, 'Veranda').id, { a: 16 * FT, b: 5 * FT }); assert.equal(open(v).length, 0); const made = drafts(v); assert.deepEqual(made.unplaced, []); sound(v, made);
});

test('the front door is no room, and times are read as minutes and seconds', () => {
  const v = fromVoice({ lines: [{ at: '0:02', text: 'This is the entrance.' }, { at: '1:05', text: 'This is the living room, 16 by 10.' }], rooms: [{ id: 'a', name: 'Entrance', type: 'hallway', floor: 0, first: null, second: null, unit: 'none', from: null, side: null, inside: false, at: '0:02', quote: '' }, { id: 'b', name: 'Living room', type: 'living', floor: 0, first: 16, second: 10, unit: 'feet', from: 'a', side: 'ahead', inside: false, at: '1:05', quote: '' }] });
  assert.deepEqual(v.rooms.map((r) => [r.name, r.at]), [['Living room', 65]]); assert.deepEqual(missing(v, v.rooms[0]), []);
});

test('a room can be turned: the size stays, the long side runs the other way', () => {
  const v = said([{ ...HALL, name: 'Living Room' }]), w = turnRoom(v, v.rooms[0].id); assert.equal(v.rooms[0].name, 'Living room'); assert.deepEqual([w.rooms[0].a, w.rooms[0].b, w.rooms[0].src.size], [v.rooms[0].b, v.rooms[0].a, 'said']);
});

test('a side that nobody said is not believed', () => {
  const room = (id, name, type, from, side, at, quote) => ({ id, name, type, floor: 0, first: null, second: null, unit: 'none', from, side, inside: false, at, quote });
  const v = fromVoice({ lines: [{ at: '0:10', text: 'This is the living room.' }, { at: '0:20', text: 'On the left' }, { at: '0:24', text: 'there is a bedroom.' }, { at: '0:28', text: 'It is nice.' }, { at: '0:31', text: 'It also has a small bathroom.' }], rooms: [room('a', 'Living room', 'living', null, null, '0:10', ''), room('b', 'Bedroom', 'bedroom', 'a', 'left', '0:24', 'there is a bedroom'), room('c', 'Bathroom', 'bathroom', 'b', 'left', '0:31', 'a small bathroom')] });
  assert.equal(named(v, 'Bedroom').side, 'left'); assert.equal(named(v, 'Bathroom').side, null); assert.ok(missing(v, named(v, 'Bathroom')).includes('place'));
});

test('a room that is told twice is one room, and a small hall is no second living room', () => {
  const R = (id, name, type, size, from, side, at) => ({ id, name, type, floor: 0, first: size?.[0] ?? null, second: size?.[1] ?? null, unit: size ? 'feet' : 'none', from, side, inside: true, at, quote: '' }), L = (at, text) => ({ at, text });
  const told = (last, between = true) => fromVoice({ mentions: [], lines: [L('0:17', 'So this is the 10 to 16 living room.'), L('0:45', 'there is one small hall.'), L('0:49', 'On the left'), L('0:55', 'there is an another 10 to 12 feet room.'), ...(between ? [L('1:08', 'And also from the living room on the left side, there is a master bedroom, 10 to 16 feet.')] : []), L('2:07', last), L('2:11', 'So this is the 10 to 12 feet room.'), L('2:15', 'This one also has a small attached bathroom.')],
    rooms: [R('r2', 'Living room', 'living', [10, 16], null, null, '0:17'), R('r3', 'Hall', 'living', null, 'r2', null, '0:45'), R('r4', 'Room', 'bedroom', [10, 12], 'r3', null, '0:55'), ...(between ? [R('r6', 'Master bedroom', 'bedroom', [10, 16], 'r2', 'left', '1:08')] : []), R('r8', 'Room 2', 'bedroom', [10, 12], 'r3', 'left', '2:07'), R('r9', 'Bathroom', 'bathroom', null, 'r8', null, '2:15')] });
  const v = told('On the left side, as you see, there is a room.'); assert.deepEqual(v.rooms.map((r) => r.name), ['Living room', 'Small hall', 'Room', 'Bathroom', 'Master bedroom']); assert.equal(named(v, 'Small hall').type, 'hallway'); assert.equal(named(v, 'Room').hint, 'left'); assert.equal(named(v, 'Bathroom').from, named(v, 'Room').id);
  assert.ok(named(told('On the left side there is another room.'), 'Room 2')); assert.ok(named(told('On the left side there is a room.', false), 'Room 2')); assert.ok(named(told('On the right side there is a room.'), 'Room') && named(told('On the left side there is a second room.'), 'Room 2'));
});

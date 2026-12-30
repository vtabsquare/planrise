// A complete plan without questions: the camera's turns are measured, and every side that the words do not prove is decided.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { turnMeter } from '../public/js/turning.js';
import { crossings } from '../public/js/decide.js';
import { complete } from '../public/js/complete.js';
import { join } from '../public/js/turnreader.js';
import { agree, bestPlan } from '../public/js/bestplan.js';
import { proven, sameViews, straighten } from '../public/js/loops.js';
import { fromVoice, mend, open, setRoom, turnRoom, withPictures } from '../public/js/survey.js';
import { drafts } from '../public/js/surveyplan.js';

const TIMES = Array.from({ length: 100 }, (_, i) => i + 0.5), named = (v, n) => v.rooms.find((r) => r.name === n);
const room = (id, name, type, first, second, from, side, at) => ({ id, name, type, floor: 0, first, second, unit: first ? 'feet' : 'none', from, side, inside: false, at, quote: side ?? '' });
const home = (rooms) => fromVoice({ transcript: rooms.map((r) => `${r.name} ${r.first ?? ''} ${r.second ?? ''}`).join('. '), mentions: [], rooms });
const seen = (v, log) => withPictures(v, { log: log.map(([room, first, last]) => ({ room, first, last })), rooms: v.rooms.map((r) => ({ id: r.id, said: r.id, name: r.name, type: r.type, floor: 0, pictures: [1], from: null, side: null, wall: null, long: null, sure: true })) }, TIMES);
// The heading over time: [[second, degrees], ...] with a quick turn at each.
const turns = (l) => TIMES.flatMap((t) => [0, 0.25, 0.5, 0.75].map((d) => [t + d, l.filter(([s]) => s <= t + d).at(-1)?.[1] ?? 0, 60]));

// A camera in the middle of a room with a pattern on its walls, turned by a known angle.
function picture(angle, w = 192, h = 108, view = 55) {
  const F = w / 2 / Math.tan((view * Math.PI) / 360), out = new Uint8Array(w * h), cell = (i, j) => { let n = (i * 374761393 + j * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) % 200; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = Math.atan2(x - w / 2, F) + (angle * Math.PI) / 180, b = (y - h / 2) / Math.hypot(F, x - w / 2), u = ((((a * 180) / Math.PI) % 360) + 360) % 360 / 5, v = b * 12 + 50, i = Math.floor(u), j = Math.floor(v), p = u - i, q = v - j, s = (t) => t * t * (3 - 2 * t); out[y * w + x] = 30 + (cell(i, j) * (1 - s(p)) + cell((i + 1) % 72, j) * s(p)) * (1 - s(q)) + (cell(i, j + 1) * (1 - s(p)) + cell((i + 1) % 72, j + 1) * s(p)) * s(q); }
  return out;
}
test('the turn of the camera is measured, to the right and to the left', () => {
  for (const to of [90, -90]) { const m = turnMeter({ w: 192, h: 108 }); for (let i = 0; i <= 30; i++) m.add(picture((to * i) / 30), i / 10); const y = m.yaw(55).at(-1)[1]; assert.ok(Math.abs(y - to) < 8, `${y} instead of ${to}`); }
});

test('parts of a video that were measured side by side become one', () => {
  assert.deepEqual(join([[[0, 0, 9], [1, 10, 9], [2, 20, 9]], [[1.9, 0, 9], [2, 1, 9], [3, 31, 9]]]), [[0, 0, 9], [1, 10, 9], [2, 20, 9], [3, 50, 9]]);
});

test('a side that nobody said follows from the turn between the doors', () => {
  const v0 = home([room('a', 'Hall', 'living', 14, 16, null, null, 1), room('b', 'Bedroom', 'bedroom', 11, 13, 'a', null, 22), room('c', 'Kitchen', 'kitchen', 10, 11, 'a', null, 52)]);
  for (const [first, second, yaw] of [['left', 'right', [[0, 0], [18, -90], [38, 90], [48, 90]]], ['right', 'left', [[0, 0], [18, 90], [38, 270], [48, 270]]]]) {
    const { v } = complete(seen(v0, [['v1', 1, 20], ['v2', 21, 40], ['v1', 41, 50], ['v3', 51, 90]]), turns(yaw)); assert.equal(named(v, 'Bedroom').side, first); assert.equal(named(v, 'Kitchen').side, second); assert.equal(open(v).length, 0); assert.equal(named(v, 'Bedroom').src.place, 'auto');
  }
});

test('nothing is asked: sizes, sides and rooms that were only seen are filled in, and what the owner may check is said', () => {
  const v0 = home([room('a', 'Living room', 'living', 16, 10, null, null, 1), room('b', 'Veranda', 'outdoor', null, null, 'a', 'behind', 2), room('c', 'Master bedroom', 'bedroom', 16, 10, 'a', null, 22), room('d', 'Bathroom', 'bathroom', 4, 10, 'c', null, 40)]);
  const raw = { log: [{ room: 's1', first: 1, last: 20 }, { room: 's3', first: 21, last: 38 }, { room: 's5', first: 60, last: 70 }], rooms: [...v0.rooms.map((r, i) => ({ id: `s${i + 1}`, said: r.id, name: r.name, type: r.type, floor: 0, pictures: [1], from: null, side: null, sure: true })), { id: 's5', said: '', name: 'Kitchen', type: 'kitchen', floor: 0, pictures: [62], from: 's1', side: 'left', sure: true }] };
  const { v } = complete(withPictures(v0, raw, TIMES), []); assert.equal(v.rooms.length, 5); assert.equal(open(v).length, 0); const made = drafts(v); assert.equal(made.unplaced.length + made.waiting.length, 0);
  assert.equal(named(v, 'Veranda').src.size, 'usual'); assert.ok(Math.abs(named(v, 'Veranda').a - named(v, 'Living room').a) < 0.01);
  // The numbers that were said stay; only the long side may run the other way. A bathroom as long as the bedroom is deep lies beside it.
  for (const r of v0.rooms.filter((q) => q.a)) assert.deepEqual([named(v, r.name).a, named(v, r.name).b].sort(), [r.a, r.b].sort()); assert.ok(['left', 'right'].includes(named(v, 'Bathroom').side));
});

test('sides that were said or given by the owner are never changed to make things fit nicer', () => {
  const bank = JSON.parse(readFileSync(new URL('./bank/spoken-homes.json', import.meta.url))); for (const k of ['own_1', 'user10_1', 'fix_1']) { const a = fromVoice(bank[k]), { v } = complete(a, [], 3000); assert.equal(open(v).length, 0); for (const r of a.rooms) if (r.src.place === 'said') assert.equal(v.rooms.find((q) => q.id === r.id).side, r.side, r.name); }
  const v0 = home([room('a', 'Hall', 'living', 14, 16, null, null, 1), room('b', 'Bedroom', 'bedroom', 11, 13, 'a', null, 22)]), b = v0.rooms[1]; Object.assign(b, { from: 'v1', side: 'right' }); b.src.place = 'you'; assert.equal(named(complete(v0, []).v, 'Bedroom').side, 'right');
});

test('an answer of the owner moves a room that was only guessed, and a room that the owner turned stays so', () => {
  const v0 = home([room('a', 'Living room', 'living', 16, 10, null, null, 1), room('b', 'Small hall', 'hallway', null, null, 'a', null, 20), room('c', 'Kitchen', 'kitchen', 10, 12, 'b', null, 40), room('d', 'Bedroom', 'bedroom', 10, 12, 'b', null, 60)]), { v } = complete(v0, []), k = named(v, 'Kitchen'), b = named(v, 'Bedroom'); assert.notEqual(k.side, b.side);
  const w = complete(setRoom(v, b.id, { name: 'Bedroom', type: 'bedroom', from: b.from, side: k.side, a: b.a, b: b.b }), []).v; assert.equal(named(w, 'Bedroom').side, k.side); assert.notEqual(named(w, 'Kitchen').side, k.side); assert.equal(drafts(w).unplaced.length, 0);
  const t = turnRoom(w, named(w, 'Bedroom').id), x = complete(t, []).v; assert.equal(named(x, 'Bedroom').a, named(t, 'Bedroom').a);
});

test('a log of the walk that contradicts the words is mended with the times at which the rooms were named', () => {
  const v = home([room('a', 'Hall', 'living', 14, 16, null, null, 2), room('b', 'Passage', 'hallway', 5, 5, 'a', null, 30), room('c', 'Kitchen', 'kitchen', 10, 11, 'b', null, 45), room('d', 'Bedroom', 'bedroom', 10, 12, 'b', null, 70)]), w = (id, at, to) => ({ id, at, to });
  assert.deepEqual(mend(v, [w('v1', 0, 40), w('v4', 68, 90)]).map((x) => x.id), ['v1', 'v2', 'v1', 'v3', 'v4']); const fine = [w('v1', 0, 28), w('v2', 29, 42), w('v3', 44, 60), w('v4', 68, 90)]; assert.deepEqual(mend(v, fine), fine);
  // The bedroom was seen through its door long before it was entered.
  assert.deepEqual(mend(v, [...fine.slice(0, 1), w('v4', 28, 29), ...fine.slice(1)]).map((x) => x.id), ['v1', 'v2', 'v3', 'v4']);
});

test('a home of 17 rooms is completed in time', () => { const bank = JSON.parse(readFileSync(new URL('./bank/spoken-homes.json', import.meta.url))), t = performance.now(), { v } = complete(fromVoice(bank.big_1), [], 3000); assert.ok(performance.now() - t < 8000); assert.equal(open(v).length, 0); assert.equal(crossings(v, []).length, 0); });


test('the width of the lens is found in the video itself', () => {
  for (const view of [55, 90]) { const m = turnMeter({ w: 192, h: 108 }); for (let i = 0; i <= 140; i++) m.add(picture(i * 2.5, 192, 108, view), i / 10); assert.ok(m.lens().n >= 6); const y = m.yaw().at(-1)[1]; assert.ok(Math.abs(y - 350) < 35, `${view}: ${y} instead of 350`); }
});

test('the same view at two moments takes out the error that grew in between, and a wrong pair does not spoil it', () => {
  const shots = [[0, 0], [0.5, 10], [20, 100], [40, 5]].map(([t, a]) => ({ t, grey: picture(a), w: 192, h: 108 })), links = sameViews(shots, 55); assert.ok(links.some((l) => l.a === 0 && l.b === 40 && Math.abs(l.turn - 5) < 3)); assert.ok(!links.some((l) => l.a === 20 || l.b === 20)); assert.equal(sameViews(shots, 55, () => false).length, 0);
  const yaw = Array.from({ length: 401 }, (_, i) => [i / 10, i * 0.125, 60, 0]), fixed = straighten(yaw, links); assert.ok(Math.abs(fixed.at(-1)[1] - 5) < 6, `${fixed.at(-1)[1]}`); assert.equal(fixed[9].length, 4);
  const all = [...links, ...links, { a: 1, b: 39, turn: 170, n: 14 }], good = proven(straighten(yaw, all), all); assert.ok(good.length && good.every((l) => l.turn < 100));
});

test('who walks backwards out of a room goes the other way than the camera looks', () => {
  // Into the bathroom on the left, backwards out of it with the camera still on it, then into the bedroom behind.
  const v0 = home([room('a', 'Hall', 'living', 20, 20, null, null, 1), room('b', 'Bathroom', 'bathroom', 10, 10, 'a', 'left', 20), room('c', 'Bedroom', 'bedroom', 16, 16, 'a', null, 40)]), walk = (t) => (t >= 20 && t < 23 ? 0.3 : t >= 34 && t < 37 ? -0.3 : t >= 42 && t < 46 ? 0.3 : 0), yaw = turns([[0, 0], [18, -90], [39, -180]]).map((y) => [...y, walk(y[0])]);
  const v = seen(v0, [['v1', 1, 20], ['v2', 21, 36], ['v1', 37, 40], ['v3', 41, 80]]), out = crossings(v, yaw).find((c) => c.id === 'v1' && c.by === 'v2'); assert.ok(Math.abs(((out.y - 90 + 540) % 360) - 180) < 25, `${out.y}`); const c = crossings(v, yaw).at(-1); assert.ok(Math.abs(((c.y + 180 + 540) % 360) - 180) < 25, `${c.y}`);
});

test('a bedroom beside the bathroom is not entered through the bathroom', () => {
  const v0 = home([room('a', 'Hall', 'living', 20, 20, null, null, 1), room('b', 'Bathroom', 'bathroom', 10, 10, 'a', 'left', 20), room('c', 'Bedroom', 'bedroom', 16, 16, 'b', 'left', 40)]), v = withPictures(v0, { log: [['s1', 1, 20], ['s2', 21, 38], ['s3', 39, 80]].map(([r, first, last]) => ({ room: r, first, last })), rooms: v0.rooms.map((r, i) => ({ id: `s${i + 1}`, said: r.id, name: r.name, type: r.type, floor: 0, pictures: [1], from: i ? 's1' : null, wall: i ? 'left' : null, sure: true })) }, TIMES); assert.equal(named(v, 'Bedroom').from, named(v, 'Hall').id);
});

test('the same answers always give the same plan, and one bad list of rooms is outvoted', () => {
  const heard = home([room('a', 'Hall', 'living', 14, 16, null, null, 1), room('b', 'Bedroom', 'bedroom', 11, 13, 'a', null, 22), room('c', 'Kitchen', 'kitchen', 10, 11, 'a', null, 52)]), look = (log) => ({ log: log.map(([r, first, last]) => ({ room: r, first, last })), rooms: heard.rooms.map((r) => ({ id: r.id, said: r.id, name: r.name, type: r.type, floor: 0, pictures: [1], from: r.id === 'v1' ? null : 'v1', sure: true })) });
  const good = look([['v1', 1, 20], ['v2', 21, 40], ['v1', 41, 50], ['v3', 51, 90]]), bad = look([['v3', 1, 20], ['v1', 21, 48], ['v2', 49, 90]]), yaw = turns([[0, 0], [18, -90], [38, 90], [48, 90]]), run = (looks) => bestPlan({ heard, looks, times: TIMES, film: { yaw } });
  const one = run([good]); assert.deepEqual(run([good]), one); for (const l of [[bad, good, good], [good, bad, good], [good, good, bad]]) assert.equal(agree(run(l).v, one.v), 1);
});

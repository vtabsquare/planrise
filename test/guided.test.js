// A home goes step by step: all photos first, then the ground floor until it is right, then the floor above, and the finished home last.
// Every floor is one plain rectangle, and an upper floor lies exactly on the one below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { draftsOf, drawHome, homeFacts, misses, question, onFloor, reply, startTalk, stepBack } from '../public/js/roomtalk.js';
import { adoptPlan, arrange, drawDraft } from '../public/js/roomplan.js';
import { storeys } from './bank/run.js';
import { twos } from './bank/twos.js';

const TEXT = storeys()[1].text, box = (d) => { const { rects } = arrange(d), l = d.rooms.filter((r) => rects[r.id] && r.type !== 'outdoor').map((r) => rects[r.id]), x = Math.min(...l.map((q) => q.x)), y = Math.min(...l.map((q) => q.y)), w = Math.max(...l.map((q) => q.x + q.w)) - x, h = Math.max(...l.map((q) => q.y + q.h)) - y; return { x, y, w, h, full: l.reduce((a, q) => a + q.w * q.h, 0) / (w * h) }; };
const square = (d, name) => { const b = box(d); assert.ok(b.full > 0.995, `${name}: ${b.full}`); return b; }, onto = (up, low, name) => { const a = square(up, name), b = square(low, name); assert.ok(Math.abs(a.w - b.w) < 0.03 && Math.abs(a.h - b.h) < 0.03, name); };
const pics = (s) => { while (question(s).ask === 'which') s = reply(s, { pick: ['0'] }).state; return s; }, photos = (s) => ({ ...s, photos: ['a', 'b'].map((id) => ({ id })) });

test('a description waits for the photos, and the ground floor is drawn first', () => {
  let s = reply(startTalk(true), { text: TEXT }).state; assert.equal(s.draft.rooms.length, 0); assert.equal(question(s).ask, 'photos'); assert.match(question(s).text, /add the photos/); assert.equal(s.later, TEXT);
  s = pics(reply(photos(s), { pick: ['go'] }).state); assert.equal(draftsOf(s).length, 1); assert.deepEqual(s.draft.rooms.map((r) => r.name), ['Living room', 'Staircase', 'Kitchen and dining', 'Common bathroom']); assert.equal(question(s).ask, 'right'); assert.match(question(s).text, /Step 1 of 2/);
  s = reply(s, { pick: ['no'] }).state; assert.match(question(s).text, /what is wrong/); const early = reply(s, { text: 'On the first floor there is a study on the left of the landing.' }); assert.match(early.say, /when the ground floor is right/); assert.equal(draftsOf(early.state).length, 1);
  s = JSON.parse(JSON.stringify(s)); s = pics(reply(s, { text: 'yes' }).state); assert.equal(draftsOf(s).length, 2); assert.equal(s.at, 1); assert.equal(question(s).ask, 'right'); const [low, up] = draftsOf(s).map((f) => f.draft); onto(up, low, 'home'); { const { rects } = arrange(up), q = (n) => rects[up.rooms.find((r) => r.name === n).id]; assert.ok(q('Bathroom').x > q('Master bedroom 2').x && q('Master bedroom 1').x < q('Landing').x); } s = reply(s, { pick: ['yes'] }).state; assert.equal(question(s).ask, 'done'); assert.ok(question(s).options.some((o) => o.v === '3d'));
});
test('the ground floor of the home of 24 x 28 feet lies as in its plan', () => {
  const s = pics(reply(photos(startTalk(true)), { text: TEXT }).state), { rects } = arrange(s.draft), q = (n) => rects[s.draft.rooms.find((r) => r.name === n).id], b = square(s.draft, 'ground');
  assert.ok(q('Common bathroom').x > q('Kitchen and dining').x && Math.abs(q('Common bathroom').y - b.y) < 0.03 && Math.abs(q('Common bathroom').x + q('Common bathroom').w - b.x - b.w) < 0.03); // bathroom in the corner at the back right
  assert.ok(Math.abs(q('Staircase').x + q('Staircase').w - b.x - b.w) < 0.03 && q('Staircase').y > q('Common bathroom').y + 1); // stairs along the right outer wall, in front of it
});
test('a correction changes the floor it is about, which stays one rectangle, and the next floor follows', () => {
  let s = pics(reply(photos(startTalk(true)), { text: TEXT }).state); const at = (d, n) => arrange(d).rects[d.rooms.find((r) => r.name === n).id], was = s.draft; s = pics(reply(s, { text: 'kitchen is 14 x 12 feet' }).state); square(s.draft, 'kitchen'); assert.equal(question(s).ask, 'right'); for (const n of ['Staircase', 'Common bathroom']) assert.ok(Math.hypot(at(s.draft, n).x - at(was, n).x, at(s.draft, n).y - at(was, n).y) < 1.5, n);
  s = pics(reply(s, { text: 'move the staircase to the left' }).state); square(s.draft, 'stairs'); assert.equal(s.draft.rooms.find((r) => r.steps).side, 'left'); s = pics(reply(s, { pick: ['yes'] }).state); const [low, up] = draftsOf(s).map((f) => f.draft); onto(up, low, 'stairs left');
});
test('a wall moved by hand stays where it was put, and the plan stays one rectangle', () => {
  const s = pics(reply(photos(startTalk(true)), { text: TEXT }).state), a = drawDraft(s.draft), same = adoptPlan(s.draft, a.plan); assert.ok(same.box); square(same, 'untouched'); const { rects } = arrange(same); for (const [id, q] of Object.entries(arrange(s.draft).rects)) for (const k of ['w', 'h']) assert.ok(Math.abs(q[k] - rects[id][k]) < 0.07);
});
test('one floor with stairs asks for the next one; a home without stairs is finished', () => {
  let s = pics(reply(photos(startTalk(true)), { text: 'You enter the living room, 16 x 14 feet. The kitchen is straight ahead, 12 x 10 feet. On the right is a staircase going up. On the left is a bedroom, 12 x 12 feet.' }).state); assert.equal(question(s).ask, 'right'); s = reply(s, { text: 'yes' }).state; assert.equal(question(s).ask, 'above');
  const t = pics(reply(s, { text: 'There is a landing. A bedroom is on the left, 12 x 12 feet, and a bathroom is straight ahead, 6 x 8 feet.' }).state); assert.equal(draftsOf(t).length, 2); assert.equal(question(t).ask, 'right'); assert.equal(question(reply(s, { pick: ['no'] }).state).ask, 'done');
  s = pics(reply(photos(startTalk(true)), { text: 'You enter the living room, 16 x 14 feet. The kitchen is straight ahead, 12 x 10 feet. On the left is a bedroom, 12 x 12 feet.' }).state); s = reply(s, { pick: ['yes'] }).state; assert.equal(question(s).ask, 'done');
});
test('made homes: every floor is one rectangle and lies on the one below', () => { for (const h of twos(9)) { const [low, up] = draftsOf(reply(startTalk(), { text: h.text }).state).map((f) => f.draft); onto(up, low, h.name); } });
test('an answer of the AI keeps the steps, and one that forgets the floor above is not used', () => {
  const s = photos(startTalk(true)), facts = homeFacts(s, TEXT), own = drawHome(s, facts, true).state; assert.equal(draftsOf(own).length, 1); assert.equal(own.next.length, 1); assert.equal(misses(own, own), false);
  const low = drawHome(s, facts.filter((f) => !f.floor), true).state; assert.equal(misses(low, own), true); const less = drawHome(s, facts.filter((f) => f.room !== 'Master bedroom 2' && f.beside !== 'Master bedroom 2'), true).state; assert.equal(misses(less, own), true); assert.equal(misses(own, less), false);
});
test('taking back a change on one floor never loses the other floor', () => {
  const low = pics(reply(photos(startTalk(true)), { text: TEXT }).state), all = pics(reply(low, { pick: ['yes'] }).state), here = onFloor(all, 0); assert.equal(draftsOf(low).length, 1);
  const back = stepBack(here, low); assert.equal(draftsOf(back).length, 2); assert.equal(back.at, 0); assert.deepEqual(back.draft.rooms, low.draft.rooms); assert.deepEqual(draftsOf(back)[1], draftsOf(here)[1]); assert.equal(draftsOf(onFloor(back, 1))[1].draft.rooms.length, all.draft.rooms.length);
  assert.deepEqual(draftsOf(stepBack(all, low)).map((f) => f.draft.rooms.length), draftsOf(all).map((f) => f.draft.rooms.length)); // the open floor did not exist then
});

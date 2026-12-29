// Homes with two floors, told in many ways: every room must be on its own floor, and the first drawing must be close to the real plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { better, draftsOf, drawHome, homeFacts, reply, startTalk, withHome } from '../public/js/roomtalk.js';
import { bare, floorsIn, overs } from '../public/js/floorwords.js';
import { match, matchDrafts } from './bank/match.js';
import { storeys } from './bank/run.js';
import { twos } from './bank/twos.js';

const read = (n) => JSON.parse(readFileSync(new URL(`./bank/${n}`, import.meta.url), 'utf8')), HOME = storeys()[1], at = (t, now) => floorsIn(t, now).floors.map((f) => f.floor);

test('a real description of a home of 24 x 28 feet is drawn close to its plan', () => { const m = match(HOME); assert.equal(m.floor, 100); assert.ok(m.total >= 88, JSON.stringify(m)); });
test('homes with two floors match their plans, however they are told', () => { const all = twos(24).map((h) => ({ name: h.name, ...match(h) })); for (const m of all) { assert.equal(m.floor, 100, m.name); assert.ok(m.total >= 80, JSON.stringify(m)); } assert.ok(all.reduce((n, m) => n + m.total, 0) / all.length >= 90); });
test('every room of a description is found on its floor, and nothing else', () => {
  for (const h of read('told.json')) {
    const r = reply(startTalk(), { text: h.text }), D = draftsOf(r.state); assert.ok(r.understood, h.name); assert.equal(D.length, h.floors.length, h.name);
    h.floors.forEach((want, i) => { const names = D[i].draft.rooms.filter((q) => q.steps !== 'well' && !(i && q.steps)).map((q) => `${q.name.toLowerCase()} ${q.type === 'bathroom' ? 'bathroom' : ''}${q.steps ? 'stair' : ''}`); for (const w of want) { const k = names.findIndex((n) => w.split('|').some((v) => n.includes(v))); assert.ok(k >= 0, `${h.name}: no ${w} on floor ${i}`); names.splice(k, 1); } assert.deepEqual(names, [], h.name); });
  }
});
test('looking at the stairs or comparing with another floor takes nobody there', () => {
  assert.deepEqual(at('You enter the living room. From the sofa you can look up the stairs. The kitchen is on the left.'), [0]);
  const { floors } = floorsIn('You enter the living room, with stairs on the right. When I get to the top of the stairs, I step onto a landing, looking back down the stairs. A bedroom is on the left. A bathroom is on the right, directly above the ground floor kitchen.'); assert.deepEqual(floors.map((f) => f.floor), [0, 1]); assert.match(floors[1].text, /bedroom.*bathroom/);
  const o = overs(bare(floors[1].text.replace('ground floor ', '')), [{ name: 'Kitchen', type: 'kitchen' }]); assert.deepEqual(o.over.map((v) => v.below), ['Kitchen']); assert.doesNotMatch(o.text, /kitchen/);
});
test('an answer of the AI in which a room has no floor is drawn on the right floors', () => {
  const own = homeFacts(startTalk(), HOME.text), raw = read('ai-two-floors.json'), facts = withHome(raw, own); assert.ok(raw.some((f) => f.do === 'add_room' && f.floor === undefined)); assert.equal(facts.find((f) => f.room === 'Attached Bathroom 1').floor, 1); assert.equal(facts.find((f) => f.do === 'over')?.room, 'Upstairs Bathroom');
  const ai = drawHome(startTalk(), facts), mine = drawHome(startTalk(), own), m = matchDrafts(draftsOf(ai.state).map((f) => f.draft), HOME.floors); assert.equal(m.floor, 100); assert.ok(m.total >= 88, JSON.stringify(m)); assert.equal(better(ai.state, mine.state, facts, own), false); assert.equal(better(mine.state, drawHome(startTalk(), own.filter((f) => f.room !== 'Master bedroom 2' && f.beside !== 'Master bedroom 2')).state, own, []), true);
});

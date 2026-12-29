import test from 'node:test';
import assert from 'node:assert/strict';
import { NAMES, isNamed, nameTip, readsAs, rulesHtml } from '../public/js/photorules.js';
import { fromName } from '../public/js/roomsteps.js';

test('every example name on the rules page is understood: room, size as written, floor', () => {
  const got = NAMES.map(([n]) => { const f = fromName(n); return [f.name, f.size.map((v) => Math.round(v / 0.3048)).join('x'), f.floor]; });
  assert.deepEqual(got, [['Living room', '16x16', null], ['Master bedroom', '10x16', null], ['Master bedroom', '10x16', null], ['Attached bathroom', '5x8', null], ['Bedroom 2', '10x12', null], ['Bedroom 3', '10x12', 1]]);
  for (const [n] of NAMES) assert.ok(rulesHtml().includes(n));
});
test('sizes in names: small rooms in feet, half feet and foot marks', () => {
  const feet = (n) => fromName(n).size?.map((v) => Math.round((v / 0.3048) * 10) / 10);
  assert.deepEqual(feet('Pooja room 5x5 ft.jpg'), [5, 5]); assert.deepEqual(feet('Living room 10.5x12 ft.jpg'), [10.5, 12]); assert.deepEqual(feet("Living room 10'x16'.jpg"), [10, 16]); assert.deepEqual(feet('4.Bedroom 10x12.jpg'), [10, 12]);
});
test('names that say nothing get one friendly tip, good names get none', () => {
  assert.ok(!isNamed('IMG_2043.jpg')); assert.ok(!isNamed('WhatsApp Image 2026-12-28 at 10.30.12.jpeg')); assert.equal(nameTip([{ name: 'Kitchen 10x8 ft.jpg' }]), '');
  assert.match(nameTip([{ name: 'IMG_1.jpg' }, { name: 'Kitchen.jpg' }]), /“IMG_1\.jpg” does not say/); assert.match(nameTip([{ name: 'a1.jpg' }, { name: 'a2.jpg' }]), /these files do not/);
  assert.match(readsAs('Kitchen 10x8 ft'), /Kitchen, 10 ft left to right, 8 ft top to bottom/); assert.match(readsAs('First floor hall'), /Hall, first floor\. No size/); assert.match(readsAs('IMG_1'), /No room name/);
});

// Correcting one room: take it away, and make a new one with a sentence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newRooms, question, reply, startTalk } from '../public/js/roomtalk.js';
import { drawDraft } from '../public/js/roomplan.js';
import { takeRoom } from '../public/js/takeroom.js';
import { layoutOf } from '../public/js/agent.js';
import { CELL } from '../public/js/model.js';

const REAL = JSON.parse(readFileSync(new URL('./bank/homes.json', import.meta.url), 'utf8'))[0].text, FT = 0.3048;
const start = () => { let s = reply(startTalk(), { text: REAL }).state; for (let i = 0; i < 5 && question(s).ask === 'which'; i++) s = reply(s, { pick: ['0'] }).state; return s; };
const say = (s, text) => { const r = reply(s, { text }); assert.ok(r.understood, `${text}: ${r.say}`); return r.state; };
const names = (s) => s.draft.rooms.map((r) => r.name), by = (s, n) => s.draft.rooms.find((r) => r.name === n), from = (s, n) => s.draft.rooms.find((r) => r.id === by(s, n)?.from)?.name;
const added = (a, b) => b.draft.rooms.filter((r) => !a.draft.rooms.some((q) => q.id === r.id)).map((r) => `${r.name} / ${b.draft.rooms.find((q) => q.id === r.from).name}${` / ${r.side}`}`);
const kept = (a, b) => a.draft.rooms.every((r) => { const q = b.draft.rooms.find((v) => v.id === r.id); return q && q.side === r.side && q.w === r.w && q.h === r.h && q.from === r.from; });

test('a bedroom goes with its closet and toilet, and a sentence puts a new one there', () => {
  const s = say(start(), 'remove master bedroom 1'); assert.ok(!names(s).includes('Master bedroom 1') && !names(s).includes('Closet')); assert.equal(s.draft.rooms.length, 6); assert.equal(question(s).ask, 'done');
  const t = say(s, 'from the left side of the living room create a new bedroom with attached toilet'); assert.deepEqual(added(s, t).map((v) => v.split(' / ').slice(0, 2).join(' / ')), ['Bedroom / Living room', 'Attached toilet / Bedroom']); assert.equal(by(t, 'Bedroom').side, 'left'); assert.ok(kept(s, t)); assert.equal(drawDraft(t.draft).trouble.length, 0);
  const u = say(t, 'remove bedroom'); assert.ok(kept(u, s)); // the only plain "Bedroom" is meant
});
test('many ways to ask for a room', () => {
  const s = say(start(), 'remove master bedroom 1'), of = (t) => { const r = say(s, t); assert.ok(kept(s, r), t); return added(s, r); };
  for (const t of ['create a new bedroom on the left of the living room', 'Add a bedroom on the left side of the living room.', 'On the left side of the living room, I want a bedroom', 'please build a bedroom to the left of the living room', 'In the living room on the left put one more bedroom', 'can you make another bedroom at the left wall of the living room?', 'add a big bedroom on the left', "from the living room's left side add a bedroom"]) assert.deepEqual(of(t), ['Bedroom / Living room / left'], t);
  assert.deepEqual(of('On the left side of the living room, I want a bedroom with attached bathroom and a balcony').map((v) => v.split(' / ')[0]), ['Bedroom', 'Attached bathroom', 'Balcony']);
  assert.deepEqual(of('create bedroom 3 on the left side of living room with attached toilet on the right side'), ['Bedroom 3 / Living room / left', 'Attached toilet / Bedroom 3 / up']);
  assert.deepEqual(of('please make a new store room behind the kitchen'), ['Store room / Kitchen and dining / up']); assert.deepEqual(of('build a bathroom in the hallway on the right side 5 x 8 feet'), ['Bathroom 2 / Hallway / down']);
  assert.deepEqual(of('can you please put one more bathroom inside master bedroom 2 on the right'), ['Bathroom 2 / Master bedroom 2 / down']);
});
test('a size in the sentence goes to the right room, also when it is said last', () => {
  const s = say(start(), 'remove master bedroom 1'); for (const t of ['create a new bedroom on the left of the living room with an attached toilet, 12 x 11 feet', 'add a 12 x 11 feet bedroom on the left of the living room with an attached toilet', 'add a bedroom, 12 x 11 feet, on the left of the living room with an attached toilet']) { const r = say(s, t), b = by(r, 'Bedroom'); assert.ok(Math.abs(b.h - 12 * FT) < 0.02 && Math.abs(b.w - 11 * FT) < 0.02, `${t}: ${b.h / FT} x ${b.w / FT}`); assert.ok(!by(r, 'Attached toilet').sized); }
});
test('other messages are not taken for a new room', () => {
  const s = start(); for (const t of ['make the kitchen 12 x 10 feet', 'move the bathroom to the right', 'add a window on the right in master bedroom 2', 'put the bathroom on the right', 'remove the bathroom', 'make master bedroom 2 bigger', REAL]) assert.equal(newRooms(s, t), null, t);
  const k = say(s, 'make the kitchen 12 x 10 feet'); assert.equal(k.draft.rooms.length, s.draft.rooms.length); assert.ok(Math.abs(by(k, 'Kitchen and dining').w - 12 * FT) < 0.02);
  assert.match(reply(s, { text: 'create a new room on the left' }).say, /kind of room/); assert.match(reply(s, { text: 'remove bedroom' }).say, /Which one/); assert.equal(reply(s, { text: 'remove bedroom' }).state.draft.rooms.length, s.draft.rooms.length); assert.match(reply(s, { text: 'remove the living room' }).say, /first room/);
});
test('a room with others behind it is not taken away without asking', () => {
  const s = start(), q = say(s, 'remove the hallway'); assert.equal(question(q).ask, 'gone'); assert.equal(q.draft.rooms.length, s.draft.rooms.length); assert.match(question(q).text, /bathroom.*master bedroom 2/);
  assert.equal(reply(q, { pick: ['all'] }).state.draft.rooms.length, 4); assert.equal(reply(q, { pick: ['keep'] }).state.draft.rooms.length, 8);
  const o = reply(q, { pick: ['only'] }).state; assert.equal(from(o, 'Bathroom'), 'Living room'); assert.equal(from(o, 'Master bedroom 2'), 'Living room'); assert.equal(from(o, 'Closet 2'), 'Master bedroom 2'); assert.ok(!names(o).includes('Hallway')); assert.ok(o.draft.links.every((l) => o.draft.rooms.some((r) => r.id === l.a) && o.draft.rooms.some((r) => r.id === l.b)));
  assert.equal(reply(s, { text: 'remove Bathroom', room: by(s, 'Bathroom').id }).state.draft.rooms.length, 7);
});
test('in an uploaded plan a room goes with its own walls, and the neighbours stay', () => {
  const { plan } = drawDraft(start().draft), L = layoutOf(plan), ids = Object.fromEntries(L.rooms.map((r) => [r.name, r.id])), at = (x, y) => { const p = L.geo.fromPlan(x, y); return L.rooms.find((r) => r.id === L.grid.cells[Math.floor(p.z / CELL) * L.grid.cols + Math.floor(p.x / CELL)])?.id ?? null; }; let n = 0; const area = (l, name) => l.rooms.find((r) => r.name === name)?.area;
  assert.equal(L.rooms.length, 8); let done = 0; for (const [name, id] of Object.entries(ids)) {
    const next = takeRoom(structuredClone(plan), id, at, (p) => `${p}x${++n}`); if (!next) continue; const M = layoutOf(next); assert.equal(M.rooms.length, 7, `${name}: ${M.rooms.map((r) => r.name)}`); assert.ok(!M.rooms.some((r) => r.name === name)); for (const r of M.rooms) assert.ok(Math.abs(r.area - area(L, r.name)) < 0.5, `${name} -> ${r.name}`);
    for (const o of next.openings) { const w = next.walls.find((v) => v.id === o.wall); assert.ok(w); const l = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); assert.ok(o.pos - o.width / 2 > -1 && o.pos + o.width / 2 < l + 1); } done++;
  } assert.ok(done >= 7, `${done}`);
});
test('a size after a numbered room is not mixed up with its number', () => {
  const s = start(); for (const t of ['make the master bedroom 2 14 x 12 feet', 'master bedroom 2 is 14 x 12 feet']) { const r = by(say(s, t), 'Master bedroom 2'), l = [r.w / FT, r.h / FT].sort((a, b) => a - b); assert.ok(Math.abs(l[0] - 12) < 0.1 && Math.abs(l[1] - 14) < 0.1, `${t}: ${l}`); }
});

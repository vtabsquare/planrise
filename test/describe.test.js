// Random homes, each written out in several styles, are read back without AI and drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { question, reply, startTalk, toRel } from '../public/js/roomtalk.js';
import { drawDraft } from '../public/js/roomplan.js';

const rnd = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const ON = { left: ['on the left', 'to the left', 'on the left side'], right: ['on the right', 'to the right', 'on the right side'], ahead: ['straight ahead', 'straight', 'opposite'] };
const SIZES = { living: [16, 14], bedroom: [12, 11], kitchen: [10, 9], bathroom: [6, 8], outdoor: [9, 4], dining: [11, 10], storage: [6, 6] };
function home(r) {
  const root = { name: 'living room', type: 'living' }, rooms = [root], beds = ['master bedroom', 'guest bedroom', 'kids bedroom'], kinds = [[beds[0], 'bedroom'], ['kitchen', 'kitchen'], [beds[1], 'bedroom'], ['dining room', 'dining'], [beds[2], 'bedroom']].slice(0, 2 + Math.floor(r() * 4)), sides = ['right', 'left', 'ahead'];
  kinds.forEach(([name, type], i) => rooms.push({ name, type, from: root, side: sides[i % 3] })); for (const b of rooms.filter((x) => x.type === 'bedroom')) if (r() < 0.5) rooms.push({ name: b.name === beds[0] ? 'attached bathroom' : `bathroom`, type: 'bathroom', from: b, side: 'ahead' });
  const seen = new Set(), out = rooms.filter((x) => !seen.has(x.name) && seen.add(x.name)); for (const x of out) x.size = SIZES[x.type].map((v) => v + Math.floor(r() * 3) - 1); return out;
}
const STYLES = [
  (h, on, sz) => `You enter the ${h[0].name}, ${sz(h[0])}. ${h.slice(1).map((x) => (x.from === h[0] ? `${on(x)} is the ${x.name}, ${sz(x)}.` : `The ${x.from.name} has ${/^a/.test(x.name) ? 'an' : 'a'} ${x.name} ${on(x)}, ${sz(x)}.`)).join(' ')}`,
  (h, on, sz) => `${h.map((x) => `${x.name} ${sz(x)}${x.from ? (x.from === h[0] ? ` ${on(x)}` : ` ${on(x)} of the ${x.from.name}`) : ''}`).join(', ')}`,
  (h, on, sz) => `From the entrance there is a ${h[0].name} of ${sz(h[0])}. ${h.slice(1).map((x) => `from the ${x.from.name} ${on(x)} there is a ${x.name} of ${sz(x)}`).join('. ')}`,
  (h, on, sz) => h.map((x) => `${x.name}: ${sz(x)}${x.from ? `, ${on(x)} from ${x.from.name}` : ''}`).join('\n'),
  (h, on, sz) => `Front door opens to the ${h[0].name} (${sz(h[0])}). ${h.slice(1).map((x) => `When you walk in to the ${x.from.name}, the ${x.name} (${sz(x)}) is ${on(x)}.`).join(' ')}`,
  (h, on, sz) => `The ${h[0].name} is ${sz(h[0])}. ${h.slice(1).map((x) => `The ${x.name} is ${on(x)} of the ${x.from.name} and it is ${sz(x)}.`).join(' ')}`,
];
STYLES.forEach((style, k) => test(`random homes written in style ${k + 1}`, () => {
  let total = 0, placed = 0; const wrong = [];
  for (let n = 0; n < 40; n++) {
    const r = rnd(n * 97 + k * 13 + 5), h = home(r), text = style(h, (x) => ON[x.side][Math.floor(r() * 3)], (x) => `${x.size[0]} x ${x.size[1]} ${['feet', 'ft'][Math.floor(r() * 2)]}`), a = reply(startTalk(), { text }); assert.ok(a.understood, text); const d = a.state.draft, got = (name) => d.rooms.find((v) => v.name.toLowerCase() === name);
    for (const x of h) { const v = got(x.name), other = v && question(a.state).options.some((o) => o.draft && toRel(o.draft.rooms.find((q) => q.id === v.from) ?? {}, o.draft.rooms.find((q) => q.id === v.id)?.side) === x.side), host = v && d.rooms.find((q) => q.id === v.from), rel = host && v && toRel(host, v.side), turned = v && (v.side === 'left' || v.side === 'right'), w = v && (turned ? v.h : v.w); if (!v || (x.from ? host?.name.toLowerCase() !== x.from.name || (rel !== x.side && !(x.type === 'bathroom' && other)) : host) || Math.abs(w / 0.3048 - x.size[0]) > 0.05) wrong.push(`${x.name}: ${host?.name} ${rel} ${w && (w / 0.3048).toFixed(1)}\n  ${text}`); }
    if (d.rooms.length !== h.length) wrong.push(`${d.rooms.length} rooms for ${h.length}\n  ${text}`); total += h.length; placed += Object.keys(drawDraft(d).rects).length;
  }
  assert.equal(wrong.length, 0, `${wrong.length} wrong:\n${wrong.slice(0, 4).join('\n')}`); assert.ok(placed / total > 0.93, `${placed} of ${total} rooms placed`);
}));

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHomes } from '../public/js/homesync.js';

const floor = (n) => ({ name: 'Floor 1', image: null, plan: { walls: Array(n).fill({}), rooms: [] } }), pack = (p) => JSON.stringify({ app: 'plan-walk', name: p.name, floors: p.floors });
function account() { // what the server does, with a list
  let t = Date.parse('2030-01-01'); const homes = new Map(), fail = (status) => Object.assign(new Error('no'), { status }); const a = { homes, off: false, writes: 0 };
  a.call = async (url, b) => {
    if (a.off) throw new TypeError('offline'); const list = [...homes.values()].sort((x, y) => (x.at < y.at ? 1 : -1));
    if (b) { const h = homes.get(b.id); if (h && h.at !== b.was) throw fail(409); const at = new Date(t += 1000).toISOString(); homes.set(b.id, { id: b.id, at, data: b.data }); a.writes++; return { at }; }
    if (/previous/.test(url)) return { home: list[1] ?? null }; const have = decodeURIComponent(url.split('have=')[1]); return list[0]?.at === have ? { same: true, more: list.length > 1 } : { home: list[0] ?? null, more: list.length > 1 };
  };
  a.device = () => { const m = new Map(), kept = { get: async (k) => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); } }; const d = { kept, said: [], open: () => createHomes({ owner: 'u', kept, call: a.call, pack, say: (x) => d.said.push(x), wait: 1e6 }) }; return d; };
  return a;
}
const put = async (h, p) => { h.changed(p); await h.flush(); };

test('a home saved on one device opens on another, and is sent only when it changed', async () => {
  const a = account(), one = a.device(), two = a.device(), h = one.open(), p = { id: 'a', name: 'Villa', floors: [floor(2)] }; assert.equal((await h.start(undefined)).text, undefined);
  await put(h, { ...p, floors: [floor(0)] }); assert.equal(a.writes, 0, 'an empty home is not sent'); await put(h, p); await put(h, p); assert.equal(a.writes, 1); assert.deepEqual(one.said, ['Saved to your account']);
  const h2 = two.open(), got = JSON.parse((await h2.start(undefined)).text); assert.equal(got.id, 'a'); assert.equal(got.name, 'Villa'); await put(h2, { ...p, name: 'Villa 2' });
  const again = await one.open().start(pack(p)); assert.equal(JSON.parse(again.text).name, 'Villa 2'); assert.equal(await one.kept.get('u:previous'), undefined, 'an older copy of the same home needs no keeping');
});

test('changes made on two devices are both kept', async () => {
  const a = account(), one = a.device(), h = one.open(), p = { id: 'a', name: 'Villa', floors: [floor(2)] }; await h.start(); await put(h, p);
  const h2 = a.device().open(); await h2.start(); await put(h2, { ...p, name: 'By two' }); const mine = { ...p, name: 'By one' }; await put(h, mine);
  assert.notEqual(mine.id, 'a'); assert.deepEqual([...a.homes.values()].map((x) => x.data.name).sort(), ['By one', 'By two']);
});

test('without internet the home stays in the browser and is sent at the next start', async () => {
  const a = account(), one = a.device(), h = one.open(), p = { id: 'a', name: 'Villa', floors: [floor(2)] }; await h.start(); await put(h, p); a.off = true; const warn = console.warn; console.warn = () => {};
  try { h.changed({ ...p, name: 'Later' }); await h.flush(); assert.equal((await one.open().start('local')).text, 'local'); } finally { console.warn = warn; }
  a.off = false; const real = Date.now; Date.now = () => Date.parse('2031-01-01'); try { const m = await one.kept.get('u:account'); await one.kept.put('u:account', { ...m, edited: Date.now() }); const next = one.open(), r = await next.start('local'); assert.equal(r.text, 'local'); assert.equal(r.owes, true); await put(next, { ...p, name: 'Later' }); } finally { Date.now = real; } assert.equal(a.homes.get('a').data.name, 'Later'); assert.equal(a.homes.size, 1);
  await h.flush(); // ends its timer for trying again
});

test('going back to the previous home makes no copy of it, and a home from before the account is not lost', async () => {
  const a = account(), one = a.device(), h = one.open(), p = { id: 'a', name: 'First', floors: [floor(2)] }, q = { id: 'b', name: 'Second', floors: [floor(3)] }; await h.start(); await put(h, p); await put(h, q); await put(h, { ...p, name: 'First again' }); assert.deepEqual([...a.homes.keys()].sort(), ['a', 'b']);
  const two = a.device(), h2 = two.open(); await two.kept.put('u:previous', 'older'); await h2.start('made before'); assert.equal(await two.kept.get('u:previous'), 'made before'); assert.equal(await two.kept.get('u:older'), 'older');
  const back = JSON.parse(await h2.previous()); assert.equal(back.id, 'b'); await put(h2, { ...q, name: 'Second again' }); assert.equal(a.homes.size, 2);
});

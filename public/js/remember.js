// Keeps what was found in a video on this device, so that the same video always gives the same plan, at once and without the AI.
// Nothing is sent anywhere. The video itself is not kept.
const NAME = 'spacewalk-videos', MOST = 12;
// Goes up when the way in which videos are read gets better, so that old results are not used any more.
export const VERSION = 1;
const store = async (mode, work) => { const db = await new Promise((ok, no) => { const q = indexedDB.open(NAME, 1); q.onupgradeneeded = () => q.result.createObjectStore('videos', { keyPath: 'key' }); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); try { return await new Promise((ok, no) => { const t = db.transaction('videos', mode), q = work(t.objectStore('videos')); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); } };
// The same content gives the same key, also under another file name. Read in parts, since a video can be large.
export async function keyOf(file) {
  const PART = 4 << 20, parts = file.size <= 3 * PART ? [file] : [file.slice(0, PART), file.slice((file.size - PART) / 2, (file.size + PART) / 2), file.slice(-PART)], data = new Uint8Array(await new Blob(parts).arrayBuffer());
  if (globalThis.crypto?.subtle) return `${VERSION}-${file.size}-${[...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  let a = 0x811c9dc5, b = 0x1000193; for (const x of data) { a = Math.imul(a ^ x, 0x01000193); b = Math.imul(b ^ x, 0x5bd1e995) + 1; } return `${VERSION}-${file.size}-${(a >>> 0).toString(16)}-${(b >>> 0).toString(16)}`;
}
export const recall = (key) => store('readonly', (s) => s.get(key)).then((x) => x ?? null).catch(() => null);
export async function remember(key, data) {
  try { await store('readwrite', (s) => s.put({ ...data, key, at: Date.now() })); const all = await store('readonly', (s) => s.getAll()); for (const x of all.sort((a, b) => b.at - a.at).slice(MOST)) await store('readwrite', (s) => s.delete(x.key)); } catch (e) { console.warn('This video could not be remembered', e); }
}

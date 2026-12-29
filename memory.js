// What the app has learned: pictures of drawn symbols with their meaning, shared by all users, and the AI settings. Kept in data/memory.json.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { keep } from './cloud.js';

const MOST = 400, PER_HOUR = 60;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const real = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0.05 && v <= 10;

// `online` is the online database (database.js), if there is one. Then the list here is only a copy, read again when it gets old.
export function openMemory(folder, online = null) {
  const file = path.join(folder, 'memory.json'); let data = { settings: {}, entries: [] };
  if (!online) try { const d = JSON.parse(readFileSync(file, 'utf8')); if (d && Array.isArray(d.entries)) data = { settings: d.settings ?? {}, entries: d.entries }; } catch (e) { if (e.code !== 'ENOENT') { console.error('The memory file could not be read; it is kept as memory-damaged.json.'); try { renameSync(file, path.join(folder, 'memory-damaged.json')); } catch { /* stays where it is */ } } }
  let read = 0; const fresh = async (now) => { if (!online || (!now && Date.now() - read < online.fresh)) return; data = await online.load(); read = Date.now(); };
  const save = async (how, what) => { if (online) try { return await online[how](what); } catch (e) { read = 0; throw e; } const text = JSON.stringify(data); mkdirSync(folder, { recursive: true }); writeFileSync(`${file}.new`, text); renameSync(`${file}.new`, file); keep('memory.json', text); };
  const admin = (me) => { if (me.role !== 'admin') fail(403, 'Only an administrator can do this.'); }, added = new Map();
  const api = {
    fresh,
    get settings() { return { autoFix: data.settings.autoFix !== false, learn: data.settings.learn !== false }; },
    list: async (me) => (await fresh(true), { entries: data.entries.map(({ by, ...e }) => (me.role === 'admin' ? { ...e, by } : e)), settings: api.settings }),
    async add(me, b) {
      await fresh();
      if (!api.settings.learn) fail(403, 'Learning is turned off.');
      if (typeof b.image !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]{40,16000}={0,2}$/.test(b.image) || typeof b.value !== 'string' || !/^[A-Za-z]{2,20}$/.test(b.value) || !real(b.w) || !real(b.d)) fail(400, 'Bad request.');
      const same = data.entries.find((e) => e.image === b.image); if (same) { same.value = b.value; same.w = b.w; same.d = b.d; await save('edit', same); return { id: same.id }; }
      const now = Date.now(), recent = (added.get(me.id) ?? []).filter((t) => now - t < 3600_000); if (recent.length >= PER_HOUR) fail(429, 'Too many new entries this hour.'); added.set(me.id, [...recent, now]);
      const e = { id: randomBytes(8).toString('hex'), image: b.image, value: b.value, w: b.w, d: b.d, from: b.from === 'ai' ? 'ai' : 'user', by: me.name, at: new Date(now).toISOString(), uses: 0 };
      if (data.entries.length >= MOST) { let k = 0; data.entries.forEach((q, i) => { if (q.uses < data.entries[k].uses) k = i; }); const [gone] = data.entries.splice(k, 1); if (online) await save('drop', gone.id); } // the least used makes room
      data.entries.push(e); try { await save('add', e); } catch (x) { if (!x.taken) throw x; await fresh(true); const same = data.entries.find((q) => q.image === b.image); if (!same) throw x; Object.assign(same, { value: b.value, w: b.w, d: b.d }); await save('edit', same); return { id: same.id }; } return { id: e.id };
    },
    async used(b) { await fresh(); const ids = new Set(Array.isArray(b.ids) ? b.ids.slice(0, 100) : []), hit = data.entries.filter((e) => ids.has(e.id)); for (const e of hit) e.uses++; if (hit.length) await save('uses', hit); return {}; },
    async remove(me, b) { admin(me); await fresh(true); const n = data.entries.length; data.entries = data.entries.filter((e) => e.id !== b.id); if (data.entries.length === n) fail(404, 'That entry is not there any more.'); await save('drop', b.id); return {}; },
    async set(me, b) { admin(me); await fresh(true); for (const k of ['autoFix', 'learn']) if (typeof b[k] === 'boolean') data.settings[k] = b[k]; await save('settings', data.settings); return api.settings; },
  };
  return api;
}

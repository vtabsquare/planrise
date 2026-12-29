// Homes in the user's account, so that they open on every device. The copy in this browser stays the first one: it is there at once
// and works without internet. `meta` remembers which version of the account's home this browser has.
// kept: storage of this browser; call: asks the server; pack: a home as text, without the photos and the photo conversation.
import { homeId } from './store.js';

export function createHomes({ owner, kept, call, pack, say, wait = 3000 }) {
  const key = `${owner}:account`; let meta = {}, next = null, timer = null, running = null, last = null;
  // `seen` holds the version of each home that was open here, so that going back to an earlier home does not make a copy of it.
  const remember = () => { if (meta.at) meta.seen = Object.fromEntries([[meta.id, meta.at], ...Object.entries(meta.seen ?? {}).filter(([id]) => id !== meta.id)].slice(0, 20)); return kept.put(key, meta).catch(() => {}); };
  const turnTo = (id) => { meta = { id, at: meta.seen?.[id], seen: meta.seen }; };
  // The drawing without its pictures, which are never exactly the same after opening. Tells whether something was really changed.
  const drawing = (text) => { const d = JSON.parse(text); return JSON.stringify({ ...d, floors: d.floors.map((f) => ({ ...f, image: Boolean(f.image) })) }); };
  const drawn = (p) => p?.floors.some((f) => f.plan.walls.length || f.plan.rooms.length);
  async function send() {
    if (running) return running; if (!next) return; clearTimeout(timer);
    running = (async () => {
      while (next) {
        const job = next; next = null; let text = pack(job); if (text.length > 5_500_000) text = pack({ ...job, floors: job.floors.map((f) => ({ ...f, image: null })) }); // too large with its pictures
        const now = drawing(text), same = meta.id === job.id; if (same && !meta.dirty && now === last) continue;
        if (!same) turnTo(job.id); Object.assign(meta, { dirty: true, edited: Date.now() }); remember();
        try {
          const go = () => call('api/project', { id: job.id, was: meta.at, name: job.name, data: JSON.parse(text) }); let r;
          // Changed on another device meanwhile: this one becomes a home of its own, so that neither is lost.
          try { r = await go(); } catch (e) { if (e.status !== 409) throw e; job.id = homeId(); await kept.put(`${owner}:current`, pack(job, true)); turnTo(job.id); Object.assign(meta, { dirty: true, edited: Date.now() }); r = await go(); }
          Object.assign(meta, { at: r.at, dirty: false }); last = now; await remember(); if (!next) say('Saved to your account');
        } catch (e) { console.warn('Not saved to the account:', e.message); next ??= job; if (!(e.status >= 400 && e.status < 500)) timer = setTimeout(send, 30_000); return; }
      }
    })().finally(() => { running = null; });
    return running;
  }
  return {
    // Which home opens: the one in this browser, or a newer one from the account. Gives { text, more, owes }.
    async start(local) {
      meta = (await kept.get(key).catch(() => null)) ?? {}; let r;
      try { r = await call(`api/project?have=${encodeURIComponent(meta.at ?? '')}`); } catch (e) { console.warn('The account could not be read:', e.message); return { text: local, owes: Boolean(local && meta.dirty) }; }
      const newer = r.home && !(local && meta.dirty && meta.edited > Date.parse(r.home.at)); if (!newer) return { text: local, more: r.more, owes: Boolean(local && (meta.dirty || (!r.same && !r.home))) };
      const text = JSON.stringify({ ...r.home.data, id: r.home.id });
      if (local && (meta.dirty || meta.id !== r.home.id)) { const before = await kept.get(`${owner}:previous`); if (before && !meta.id) await kept.put(`${owner}:older`, before); await kept.put(`${owner}:previous`, local); }
      await kept.put(`${owner}:current`, text); meta = { id: r.home.id, at: r.home.at, dirty: false, seen: meta.seen }; await remember(); return { text, more: r.more };
    },
    // The home as it was opened, to notice real changes later.
    opened(p) { if (p.id === meta.id && !meta.dirty) last = drawing(pack(p)); },
    changed(p) { if (!drawn(p)) return; next = p; clearTimeout(timer); timer = setTimeout(send, wait); },
    async previous() { const { home } = await call('api/project?previous=1'); if (home) meta.seen = { ...meta.seen, [home.id]: home.at }; return home && JSON.stringify({ ...home.data, id: home.id }); },
    flush: () => send(),
  };
}

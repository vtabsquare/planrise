// Makes a complete room list out of what was heard and seen, without a question to the owner. Everything decided here can be changed later.
// `told` are short notes about what the owner may want to look at.
import { decide } from './decide.js';
import { byId, dropRoom, rootOf, tidy } from './survey.js';
import { drafts, shape, usualSize } from './surveyplan.js';

const SIDES = ['ahead', 'left', 'right', 'behind'], sureOf = (r) => r.src.place === 'you';
// A room for which there is no space is put on another side, or beside another room. Only its place is changed, never its size.
function rescue(v0, until) {
  let v = v0, out = drafts(v).unplaced; for (const id of [...out]) {
    if (performance.now() > until) break; const r = byId(v, id); if (!r || r.root || r.type === 'stairs' || sureOf(r)) continue; let best = null; const halls = v.rooms.filter((q) => q.floor === r.floor && q.id !== id && q.id !== r.from && !v.rooms.some((k) => k.id === q.id && k.from === id) && ['hallway', 'living', 'open'].includes(q.type));
    for (const from of [r.from, ...halls.map((q) => q.id)]) {
      if (best || !from) break; for (const side of SIDES) { if (performance.now() > until) break; if (side === 'behind' && byId(v, from).root && r.type !== 'outdoor') continue; const w = structuredClone(v), q = byId(w, id); Object.assign(q, { from, side, moved: true }); q.src.place = 'auto'; delete q.waits; const s = shape(w); if (s.lost < out.length && (!best || s.lost < best.lost || (s.lost === best.lost && s.fill > best.fill))) best = { w, ...s }; }
    } if (best) { v = best.w; out = drafts(v).unplaced; }
  } return v;
}
// yaw: from turning.js, [] if it could not be measured. ms: the time it may take.
export function complete(v0, yaw = [], ms = 8000, links = []) {
  const until = performance.now() + ms, told = []; let v = structuredClone(v0); const named = v.rooms.some((r) => r.src.room === 'said' && /^v/.test(r.id));
  for (const r of [...v.rooms]) {
    if (r.src.room !== 'seen' || !byId(v, r.id)) continue;
    if (r.twin && byId(v, r.twin)) { told.push(`I took the ${byId(v, r.twin).name.toLowerCase()} that comes again later in the video for the same room.`); v = dropRoom(v, r.id, r.twin); continue; }
    // A balcony or garden is often only named at its door.
    if (!r.pics.length && r.type === 'outdoor') { const l = (v.lines ?? []).find((x) => x.text.toLowerCase().includes(r.name.toLowerCase())), q = byId(v, r.id), in_ = (v.walk ?? []).filter((w) => l && w.at <= l.at + 1).at(-1), host = byId(v, in_?.id); Object.assign(q, { at: l?.at ?? null, unseen: true, from: host && host.id !== q.id && !['bathroom', 'storage', 'outdoor'].includes(host.type) ? host.id : q.from }); q.src.room = 'auto'; told.push(`You named a ${r.name.toLowerCase()}, but did not go there. Please check its place and size.`); continue; }
    if (!r.pics.length) { told.push(`I heard “${r.name.toLowerCase()}”, but did not find that room in the video. Add it if it is missing.`); v = dropRoom(v, r.id); continue; }
    if (r.maybe && named && !v.rooms.some((q) => q.from === r.id)) { told.push(`I may have seen another room: ${r.name.toLowerCase()}. Add it if it is missing.`); v = dropRoom(v, r.id); continue; } const q = byId(v, r.id); q.src.room = 'auto'; delete q.maybe;
  }
  for (const r of v.rooms) if (r.src.size === 'seen') { r.src.size = 'heard'; told.push(`Please check the size of ${r.name}. I did not hear it clearly.`); }
  const best = decide(v, yaw, { shape, usual: usualSize, until: until - ms * 0.25, links }); v = rescue(best.v, until);
  for (const r of v.rooms) if (!r.root && r.from && !r.fresh && r.src.place !== 'said' && !sureOf(r) && r.side) r.src.place = 'auto';
  return { v, told, score: best.score };
}

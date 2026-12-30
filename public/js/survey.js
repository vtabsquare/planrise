// The room list of a home that was filmed. Every fact remembers where it comes from: `said` in the video, `seen` in its pictures, or
// given by `you`. Only what was said or given counts. What was only seen is a suggestion, and what is missing is asked. No screen code.
//
// { unit, floors, transcript, rooms: [{ id, name, type, floor, a, b, from, side, inside, at, pics, quote, src: { room, size, place } }] }
// a, b: size in metres, left to right and front to back. side: on the plan, which has the front door at the bottom. hint: the side as it was
// said, from where the person stood; walk.js turns it into the side on the plan.
import { normal } from './roomsteps.js';
import { clean, roomsIn, sizeIn } from './roomwords.js';
import { follow, reallySaid } from './walk.js';

export const TYPES = { living: 'Living room', open: 'Living room and kitchen', bedroom: 'Bedroom', kitchen: 'Kitchen', dining: 'Dining room', bathroom: 'Bathroom', office: 'Study', hallway: 'Hallway', storage: 'Store room', garage: 'Garage', outdoor: 'Veranda or balcony', stairs: 'Staircase', other: 'Other room' };
export const PLACES = { left: 'Left', ahead: 'Straight ahead', right: 'Right', behind: 'In front, outside' };
const FT = 0.3048, OPPOSITE = { left: 'right', right: 'left', ahead: 'behind', behind: 'ahead' }, up = (t) => t.charAt(0).toUpperCase() + t.slice(1), text = (v, most) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
// "Living Room" is written as "Living room". Names of people and brands keep their capitals.
const plain = (n) => n.split(' ').map((w, i) => (i && /^(?:Room|Bedroom|Bathroom|Toilet|Kitchen|Hall|Hallway|Area|Balcony|Veranda|Space|Store|Study|Office|Dining|Living|Washroom|Lobby|Passage|Attached|Small|Common)$/.test(w) ? w.toLowerCase() : w)).join(' ');
const good = (v) => Number.isFinite(v) && v >= 0.6 && v <= 40, type = (t) => (TYPES[t] ? t : 'other'), level = (v) => Math.max(0, Math.min(3, Math.round(Number(v) || 0)));
export const empty = () => ({ unit: 'ft', transcript: '', rooms: [] });
// A time as the AI writes it: 65, "65" or "1:05".
const second = (t) => { const q = /^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(String(t ?? '')); return q ? Number(q[1] ?? 0) * 60 + Number(q[2]) : null; };
export const byId = (v, id) => v.rooms.find((r) => r.id === id);
export const topFloor = (v) => Math.max(0, ...v.rooms.map((r) => r.floor));

// ---- Numbers that were really said ------------------------------------------------------------------------------------------------
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };
export function numbersIn(words) {
  const t = clean(words).replace(/-/g, ' '), out = new Set((t.match(/\d+(?:\.\d+)?/g) ?? []).map(Number)), w = t.split(/[^a-z]+/);
  w.forEach((x, i) => { const n = ONES.indexOf(x), tens = TENS[x]; if (n >= 0) out.add(n); if (tens) { out.add(tens); const next = ONES.indexOf(w[i + 1]); if (next > 0 && next < 10) out.add(tens + next); } }); return out;
}
const wasSaid = (n, said) => said.has(n) || said.has(Math.floor(n)); // "twelve feet six" and "nine and a half" have their whole number in the text

// ---- What the AI heard --------------------------------------------------------------------------------------------------------------
export function fromVoice(raw) {
  const v = empty(), list = (Array.isArray(raw?.rooms) ? raw.rooms : []).slice(0, 60).filter((r) => r && text(r.name, 40)); v.lines = (Array.isArray(raw?.lines) ? raw.lines : []).slice(0, 600).map((l) => ({ at: second(l?.at), text: text(l?.text, 400) })).filter((l) => l.text); v.transcript = text(raw?.transcript, 20_000) || v.lines.map((l) => l.text).join(' ').slice(0, 20_000); const said = numbersIn(v.transcript), units = list.filter((r) => Number.isFinite(r.first)).map((r) => r.unit), metres = units.filter((u) => u === 'metres').length > units.filter((u) => u === 'feet').length; v.unit = metres ? 'm' : 'ft';
  const ids = new Map(); for (const r of list) { const id = text(r.id, 20); if (id && !ids.has(id)) ids.set(id, `v${ids.size + 1}`); }
  for (const r of list) {
    const id = ids.get(text(r.id, 20)); if (!id || byId(v, id)) continue; const k = (r.unit === 'none' ? metres : r.unit === 'metres') ? 1 : FT, a = r.first * k, b = (r.second ?? r.first) * k, sized = r.first !== null && good(a) && good(b), sure = sized && wasSaid(r.first, said) && (r.second === null || wasSaid(r.second, said)), from = ids.get(text(r.from, 20)) ?? null, side = PLACES[r.side] ? r.side : null;
    v.rooms.push({ id, name: up(plain(text(r.name, 40))), type: type(r.type), floor: level(r.floor), a: sized ? a : null, b: sized ? b : null, from: from === id ? null : from, side, ...(from && side ? { hint: side } : {}), inside: r.inside === true, at: second(r.at), pics: [], quote: text(r.quote, 200), src: { room: 'said', size: sized ? (sure ? 'said' : 'seen') : null, place: from && side ? 'said' : null } });
  }
  for (const r of v.rooms) if (r.hint && r.type !== 'outdoor' && !reallySaid(v, r)) { delete r.hint; r.side = null; r.src.place = null; }
  // Small AIs leave the words out that go with a room; they are in the lines.
  for (const r of v.rooms) if (r.at !== null && r.quote.split(/\s+/).length < 6) r.quote = text(`${r.quote ? `${r.quote} … ` : ''}${wordsAt(v, r, 0).slice(0, r.quote ? -r.quote.length : undefined)}`, 200);
  smallHalls(v); toldTwice(v);
  // The front door is no room.
  for (const r of [...v.rooms]) if (!r.a && r.type === 'hallway' && /^(?:the )?(?:main |front |home |house )*(?:entrance|entry|entry way|entryway|door|gate)$/i.test(r.name) && v.rooms.length > 1) { v.rooms = v.rooms.filter((q) => q !== r); for (const q of v.rooms) if (q.from === r.id) q.from = r.from === q.id ? null : r.from; }
  // A kind of room that is in the words but not in the list was forgotten by the AI.
  const have = new Set(v.rooms.map((r) => r.type)); for (const g of roomsIn(v.transcript)) { const kin = g.type === 'open' || (g.type === 'hallway' && have.has('living')) || (g.type === 'living' && (have.has('hallway') || have.has('open'))) || (g.type === 'storage' && have.has('other')); if (have.has(g.type) || kin) continue; have.add(g.type); v.rooms.push({ ...blank(`w${v.rooms.length + 1}`, g.name, g.type), src: { room: 'seen', size: null, place: null }, quote: around(v.transcript, g) }); }
  return tidy(v);
}
// What was said while a room was presented: from a few seconds before until the next room.
const wordsAt = (v, r, before = 7) => { if (r.at === null) return r.quote; const next = Math.min(...v.rooms.filter((q) => q !== r && q.at !== null && q.at > r.at).map((q) => q.at), r.at + 12); return `${v.lines.filter((l) => l.at !== null && l.at >= r.at - before && l.at < next).map((l) => l.text).join(' ')} ${r.quote}`; };
// "One small hall" after the living room is a passage and no second living room.
function smallHalls(v) {
  const small = /\b(?:small|little|tiny|narrow)\s+(hall|lobby|passage|corridor)\b/i; for (const r of v.rooms) { if (r.type !== 'living' || r.a || r === v.rooms.find((q) => q.type === 'living') || !v.rooms.some((q) => q !== r && q.type === 'living')) continue; const m = small.exec(wordsAt(v, r, 1)); if (!m) continue; r.type = 'hallway'; if (/^hall(?: \d+)?$/i.test(r.name)) r.name = `Small ${m[1].toLowerCase()}`; }
}
// "On the left there is a 10 by 12 room", and a minute later, when the person goes in: "on the left there is the 10 by 12 room, as I told". That is
// one room. Two rooms are the same if they lie on the same side of the same room, have the same kind and size and no name of their own, and
// the person was somewhere else in between or says that it was told before. "Another room" is always another one.
function toldTwice(v) {
  const plainName = (r) => /^(?:(?:bed ?|bath ?|wash ?)?room|toilet)(?: \d+)?$/i.test(r.name), one = (a, b) => a === b || Math.abs(a - b) < 0.02, inside = (r, host) => { for (let q = r, n = 0; q && n < 20; q = byId(v, q.from), n++) if (q.id === host) return true; return false; };
  for (const r of [...v.rooms].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) {
    if (!plainName(r) || r.at === null || !r.from || !r.a) continue; const said = wordsAt(v, r); if (/\b(?:another|an other|second|one more|next|other)\b/i.test(said)) continue;
    const p = v.rooms.find((q) => q !== r && plainName(q) && q.at !== null && q.at < r.at - 10 && q.type === r.type && q.floor === r.floor && q.from === r.from && one(q.a, r.a) && one(q.b, r.b) && (!q.hint || !r.hint || q.hint === r.hint) && (q.hint || !r.hint || new RegExp(`\\b${r.hint}\\b`, 'i').test(wordsAt(v, q)))); if (!p) continue;
    const away = v.rooms.some((q) => q !== p && q !== r && q.at !== null && q.at > p.at && q.at < r.at && !inside(q, p.from)), told = /\b(?:as|like) i (?:told|said|mentioned|showed|have (?:told|said|mentioned))\b|\balready\b/i.test(said); if (!away && !told) continue;
    if (!p.hint && r.hint) Object.assign(p, { hint: r.hint, side: r.side, src: { ...p.src, place: r.src.place } }); v.rooms = v.rooms.filter((q) => q !== r); for (const q of v.rooms) if (q.from === r.id) q.from = p.id;
  }
}
const around = (t, g) => { const c = clean(t); return `${g.from > 30 ? '… ' : ''}${c.slice(Math.max(0, g.from - 30), g.to + 30)}${c.length > g.to + 30 ? ' …' : ''}`; };
const blank = (id, name, kind, floor = 0) => ({ id, name: up(name), type: type(kind), floor, a: null, b: null, from: null, side: null, inside: false, at: null, pics: [], quote: '', src: { room: 'you', size: null, place: null } });

// ---- What the AI saw ------------------------------------------------------------------------------------------------------------------
// times: the second of each numbered picture. Rooms that were named get their pictures; the others are added as suggestions.
export function withPictures(v0, raw, times) {
  const v = structuredClone(v0), list = (Array.isArray(raw?.rooms) ? raw.rooms : []).slice(0, 60).filter((r) => r && text(r.id, 20)), own = new Map(), taken = new Set();
  for (const r of list) {
    const pics = [...new Set((Array.isArray(r.pictures) ? r.pictures : []).map((n) => times[n - 1]).filter(Number.isFinite))].slice(0, 4), said = byId(v, text(r.said, 20)); let q = said && !taken.has(said.id) ? said : null;
    // The same kind of room, waiting for a picture and named at that time, is the same room even if the AI missed it.
    if (!q) q = v.rooms.find((x) => !taken.has(x.id) && x.type === type(r.type) && x.floor === level(r.floor) && x.at !== null && pics.some((t) => Math.abs(t - x.at) < 6)) ?? null;
    // One kitchen was named and one kitchen is in the pictures.
    if (!q) { const kin = v.rooms.filter((x) => x.type === type(r.type) && x.floor === level(r.floor) && x.src.room === 'said'), shown = list.filter((x) => type(x.type) === type(r.type) && level(x.floor) === level(r.floor)); if (kin.length === 1 && shown.length === 1 && !taken.has(kin[0].id)) q = kin[0]; }
    if (!q) { let n = 1; while (byId(v, `s${n}`)) n++; q = { ...blank(`s${n}`, freeName(v, plain(text(r.name, 40)) || TYPES[type(r.type)]), r.type, level(r.floor)), src: { room: 'seen', size: null, place: null }, maybe: r.sure !== true }; v.rooms.push(q); } taken.add(q.id); q.pics = pics; own.set(text(r.id, 20), q.id);
  }
  for (const r of list) { const q = byId(v, own.get(text(r.id, 20))); if (q && ['deep', 'wide'].includes(r.long)) q.long = r.long; }
  for (const r of list) { const q = byId(v, own.get(text(r.id, 20))), host = own.get(text(r.from, 20)); if (!q || q.src.place || !host || host === q.id || byId(v, host).floor !== q.floor) continue; if (!q.from) q.from = host; if (!q.side && q.from === host && PLACES[r.side]) { q.side = r.side; q.src.place = 'seen'; } const wall = r.wall === 'back' ? 'behind' : r.wall; if (q.from === host && PLACES[wall]) q.wall = wall; }
  same(v, taken); doorways(v, raw, own); again(v, raw, times, own); return tidy(v);
}
// "There is another room, 10 by 12", and later "this is the 10 by 12 room": one room that was heard twice. The pictures show it only once.
function same(v, taken) {
  for (const r of [...v.rooms]) { if (taken.has(r.id) || !r.a || !/^v/.test(r.id)) continue; const q = v.rooms.find((x) => x !== r && taken.has(x.id) && x.type === r.type && x.floor === r.floor && x.a && Math.abs(x.a - r.a) + Math.abs(x.b - r.b) < 0.02 && (!r.from || !x.from || x.from === r.from) && (!r.hint || !x.hint || x.hint === r.hint)); if (!q) continue; v.rooms = v.rooms.filter((x) => x !== r); for (const x of v.rooms) if (x.from === r.id) x.from = q.id; if (!q.from && r.from !== q.id) Object.assign(q, { from: r.from, side: r.side, ...(r.hint ? { hint: r.hint, at: r.at } : {}) }); }
}
// The AI may take two bedrooms for one. A bedroom, bathroom or the like that is entered again later is shown to the owner as a room of
// its own, with the question whether it is the same one. Coming back from a room behind it, such as its bathroom, is no second visit.
const ALIKE = ['bedroom', 'bathroom', 'office', 'storage'];
function again(v, raw, times, own) {
  const log = (Array.isArray(raw?.log) ? raw.log : []).map((l) => ({ id: own.get(text(l?.room, 20)), first: Math.round(l?.first), last: Math.min(times.length, Math.round(l?.last)) })).filter((l) => l.id && l.first >= 1 && l.last >= l.first), extra = new Map(), named = (t) => v.rooms.filter((r) => (r.type === t || (t === 'bedroom' && r.type === 'other')) && r.src.room === 'said').length;
  v.walk = mend(v, log.map((l) => ({ id: l.id, at: times[l.first - 1], to: times[l.last - 1] })));
  log.forEach((l, i) => {
    const r = byId(v, l.id); let j = i - 1; while (j >= 0 && log[j].id !== l.id) j--; if (j < 0 || !ALIKE.includes(r.type) || named(r.type) > 1 || log.slice(j + 1, i).every((x) => byId(v, x.id).from === l.id) || l.last - l.first < 1) return;
    const mid = (l.first + l.last) / 2, pics = [mid, l.first + (l.last - l.first) * 0.25, l.first + (l.last - l.first) * 0.75].map((n) => times[Math.round(n) - 1]).filter(Number.isFinite), old = extra.get(l.id); if (old) { old.pics = [...new Set([...old.pics, ...pics])].slice(0, 4); return; }
    let n = 1; while (byId(v, `s${n}`)) n++; const q = { ...blank(`s${n}`, freeName(v, `${TYPES[r.type]} 2`), r.type, r.floor), src: { room: 'seen', size: null, place: null }, twin: l.id, pics: [...new Set(pics)] }; r.pics = r.pics.filter((t) => t < times[l.first - 1] || t > times[l.last - 1]); extra.set(l.id, q); v.rooms.push(q);
  });
}
// "Left of the bathroom is the master bedroom" says that its door is beside that of the bathroom, not that one walks through the bathroom.
// If the pictures show from which room it is really entered, that counts, and the words only tell what lies side by side.
function doorways(v, raw, own) {
  const shown = new Map((Array.isArray(raw?.rooms) ? raw.rooms : []).map((r) => [own.get(text(r?.id, 20)), own.get(text(r?.from, 20))]));
  for (const r of v.rooms) {
    const by = byId(v, r.from), to = byId(v, shown.get(r.id)); if (!by || !to || to === by || to.id === r.id || to.floor !== r.floor || !['bathroom', 'storage', 'outdoor'].includes(by.type) || r.type === 'outdoor' || by.from === r.id) continue;
    if (r.hint) r.beside = { id: by.id, hint: r.hint }; delete r.hint; Object.assign(r, { from: to.id, side: null, inside: false }); r.src.place = null; if (PLACES[r.wall]) delete r.wall;
  }
}
// Who walks through a home names a room at about the time when they come to it. If the log of the pictures disagrees with that for several
// rooms, the log is poor: rooms are then put in where they were named, and visits long before a room was first named are taken out.
export function mend(v, all) {
  // A room seen through a door is no visit: it ended before the room was named, and the real visit is there too.
  // Through an open door one sees the room outside again. That is no way back if the next room is entered from the same one as before.
  all = all.filter((w, i) => { const p = byId(v, all[i - 1]?.id), n = byId(v, all[i + 1]?.id); return !(p && n && p !== n && p.from === w.id && n.from === p.id && w.to - w.at < 10); });
  const walk = all.filter((w) => { const r = byId(v, w.id); return !(r.src.room === 'said' && r.at !== null && w.to < r.at - 6 && all.some((q) => q.id === w.id && q.at <= r.at + 12 && q.to >= r.at - 6)); });
  const near = (r) => walk.some((w) => w.id === r.id && w.at <= r.at + 12 && w.to >= r.at - 6), told = v.rooms.filter((r) => r.src.room === 'said' && r.at !== null && walk.length && r.at >= walk[0].at && r.at <= walk.at(-1).to), off = told.filter((r) => !near(r)); if (told.length < 4 || off.length < 2) return walk;
  let out = walk.filter((w) => { const r = told.find((q) => q.id === w.id); return !r || w.to >= r.at - 15; });
  for (const r of off) { const at = r.at + 1, to = at + 3; out = out.flatMap((w) => (w.to <= at || w.at >= to ? [w] : [w.at < at && { ...w, to: at }, w.to > to && { ...w, at: to }].filter(Boolean))); out.push({ id: r.id, at, to }); out.sort((p, q) => p.at - q.at); } return out;
}
const freeName = (v, name, but) => { const n = up(name || 'Room'), used = (x) => v.rooms.some((r) => r.id !== but && clean(r.name) === clean(x)); if (!used(n)) return n; const base = n.replace(/ \d+$/, ''); for (let i = 2; ; i++) if (!used(`${base} ${i}`)) return `${base} ${i}`; };

// ---- Order --------------------------------------------------------------------------------------------------------------------------------
export const rootOf = (v, floor) => v.rooms.find((r) => r.floor === floor && r.root);
// One first room on each floor, every other room after the one it is told from, no circles, stairs wherever there is a floor above.
export function tidy(v0) {
  const v = { ...v0, rooms: v0.rooms.map((r) => ({ ...r, src: { ...r.src } })) }, levels = [...new Set(v.rooms.map((r) => r.floor))].sort(); levels.forEach((f, i) => { if (f !== i) for (const r of v.rooms) if (r.floor === f) r.floor = i; }); const top = topFloor(v);
  // The staircase that was filmed upstairs is the one that comes up from below.
  if (top) v.rooms = v.rooms.filter((r) => !(r.type === 'stairs' && r.floor === top)); const one = new Set(); v.rooms = v.rooms.filter((r) => r.type !== 'stairs' || (!one.has(r.floor) && one.add(r.floor)));
  for (let f = 0; f <= top; f++) {
    const l = v.rooms.filter((r) => r.floor === f), can = l.filter((r) => r.type !== 'stairs' && r.type !== 'outdoor'); let root = can.find((r) => r.root) ?? can.find((r) => !r.from) ?? can[0]; for (const r of l) delete r.root; if (!root) continue; root.root = true;
    // A veranda that one walks through first lies in front of the first room.
    const porch = l.find((r) => r.id === root.from && r.type === 'outdoor'); if (porch) { const side = OPPOSITE[root.side] ?? 'behind'; if (!porch.from || porch.from === root.id) { porch.from = root.id; porch.side = side === 'ahead' ? 'behind' : side; porch.src.place ??= root.src.place ?? 'said'; } } else if (!f) { const p = l.find((r) => r.type === 'outdoor' && !r.from && v.rooms.indexOf(r) < v.rooms.indexOf(root)); if (p) { p.from = root.id; p.side = 'behind'; p.src.place = 'seen'; } }
    root.from = null; root.side = null; root.src.place = null;
    for (const r of l) if (r !== root) { const host = byId(v, r.from); if (!host || host.floor !== f || host === r) { r.from = null; r.side = null; r.src.place = null; r.inside = false; } }
    const safe = new Set([root.id]); for (let n = -1; n !== safe.size;) { n = safe.size; for (const r of l) if (r.from && safe.has(r.from)) safe.add(r.id); } for (const r of l) if (r.from && !safe.has(r.id)) { let q = r; const seen = new Set(); while (q?.from && !seen.has(q.id)) { seen.add(q.id); q = byId(v, q.from); } if (q === r) { r.from = null; r.side = null; r.src.place = null; } }
    if (f < top && !l.some((r) => r.type === 'stairs')) { let n = 1; while (byId(v, `u${n}`)) n++; v.rooms.push({ ...blank(`u${n}`, 'Staircase', 'stairs', f), src: { room: 'said', size: null, place: null } }); }
  }
  const out = [], left = [...v.rooms]; for (let f = 0; f <= top; f++) { const add = (r) => { const i = left.indexOf(r); if (i < 0) return; left.splice(i, 1); out.push(r); for (const q of left.filter((x) => x.from === r.id)) add(q); }, root = rootOf(v, f); if (root) add(root); for (const r of [...left].filter((x) => x.floor === f)) if (!byId(v, r.from) || out.includes(byId(v, r.from))) add(r); } v.rooms = [...out, ...left];
  v.rooms.forEach((r, i) => { r.name = freeName({ rooms: v.rooms.slice(0, i) }, r.name); }); return follow(v);
}

// ---- What is still open ---------------------------------------------------------------------------------------------------------------------
// `room`: nobody named it, it was only seen. `place`: from which room and on which side. `size`: how large. Stairs have a usual size.
export function missing(v, r) { const out = []; if (r.src.room === 'seen') out.push('room'); if (!r.root && (!r.from || !r.side || r.src.place === 'seen')) out.push('place'); if (r.type !== 'stairs' && (!r.a || r.src.size === 'seen')) out.push('size'); return out; }
export const open = (v) => v.rooms.filter((r) => missing(v, r).length), nextOpen = (v, after = null) => { const l = open(v), i = v.rooms.findIndex((r) => r.id === after); const free = l.filter((r) => !l.some((q) => q.id === r.waits && q !== r)), pool = free.length ? free : l; return pool.find((r) => v.rooms.indexOf(r) > i) ?? pool[0] ?? null; };
const low = (n) => (/^[A-Z][a-z]/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n);
// Sides are asked as seen from the door through which one comes into the room.
export const standing = (v, host) => { const by = byId(v, host.from); return `You come into ${/\d$/.test(host.name) ? host.name : `the ${low(host.name)}`}${host.root ? (host.floor ? ' from the stairs' : ' through the front door') : by ? ` from the ${low(by.name)}` : ''} and look straight in.`; };
export function question(v, r) {
  const m = missing(v, r), the = /\d$/.test(r.name) ? r.name : `the ${low(r.name)}`, host = byId(v, r.from), parts = [];
  const twin = byId(v, r.twin); if (m.includes('room')) parts.push(twin ? `The video shows ${/^[aeiou]/i.test(TYPES[r.type]) ? 'an' : 'a'} ${low(TYPES[r.type])} again later. Is it another room, or is it the ${low(twin.name)} from before?` : r.pics.length ? `I see a room that nobody named. I think it is ${/^[aeiou]/i.test(r.name) ? 'an' : 'a'} ${low(r.name)}. Is that right?` : `I heard “${low(r.name)}”, but I am not sure that it is a room of its own.`);
  if (m.includes('place')) parts.push(host ? `${standing(v, host)} On which side is ${the}?` : `From which room does one enter ${the}?`);
  if (m.includes('size')) parts.push(r.a ? `I am not sure that I heard the size of ${the} correctly. Please check it.` : `How large is ${the}?`); return parts.join(' ') || (r.src.place === 'auto' ? `I worked out the side of ${the} from the video. Change it if it is wrong.` : `Everything about ${the} is known. You can still change it.`);
}

// ---- Answers --------------------------------------------------------------------------------------------------------------------------------
const below = (v, id) => { const l = [id]; for (const i of l) for (const r of v.rooms) if (r.from === i && !l.includes(r.id)) l.push(r.id); return l; };
export const hostsFor = (v, r, floor = r.floor) => { const not = below(v, r.id); return v.rooms.filter((q) => q.floor === floor && !not.includes(q.id) && q.type !== 'stairs' && (q.type !== 'outdoor' || r.type === 'outdoor')); };
// f: { name, type, floor, from, side, a, b, usual, root }. Whatever is given was decided by the owner.
export function setRoom(v0, id, f) {
  const v = structuredClone(v0), r = byId(v, id); if (!r) return v0; r.src.room = 'you'; delete r.maybe; delete r.twin; delete r.fresh; if (f.name && text(f.name, 40)) r.name = freeName(v, text(f.name, 40), id); if (TYPES[f.type]) r.type = f.type;
  if (Number.isInteger(f.floor) && f.floor !== r.floor) { for (const i of below(v, id)) byId(v, i).floor = level(f.floor); r.from = null; r.side = null; r.src.place = null; delete r.root; }
  if (f.from && byId(v, f.from) && !below(v, id).includes(f.from)) { if (f.from !== r.from) r.inside = true; r.from = f.from; } if (PLACES[f.side] && r.from) { if (r.src.place !== 'said' || r.side !== f.side) r.src.place = 'you'; r.side = f.side; delete r.waits; }
  if (good(f.a) && good(f.b)) { if (r.src.size !== 'said' || Math.abs(r.a - f.a) + Math.abs(r.b - f.b) > 0.01) r.src.size = 'you'; r.a = f.a; r.b = f.b; } if (f.usual) { r.a = f.usual[0]; r.b = f.usual[1]; r.src.size = 'usual'; } return tidy(v);
}
export function addRoom(v0, f = {}) { let n = 1; while (byId(v0, `m${n}`)) n++; const v = structuredClone(v0), kind = type(f.type ?? 'bedroom'); v.rooms.push({ ...blank(`m${n}`, freeName(v, f.name || TYPES[kind]), kind, f.floor ?? 0), fresh: true }); return { v: tidy(v), id: `m${n}` }; }
// The same size, the other way round: what ran from left to right runs from front to back.
export function turnRoom(v0, id) { const v = structuredClone(v0), r = byId(v, id); if (r?.a) { [r.a, r.b] = [r.b, r.a]; r.kept = true; } return v; }
// A room that is not there, or that is the same as another one. Rooms that were told from it are told from the room before it.
export function dropRoom(v0, id, same = null) {
  const v = structuredClone(v0), r = byId(v, id); if (!r) return v0; const to = byId(v, same) ? same : null; if (to) { const q = byId(v, to); q.pics = [...new Set([...q.pics, ...r.pics])].slice(0, 6); if (!q.a && r.a) Object.assign(q, { a: r.a, b: r.b }, { src: { ...q.src, size: r.src.size } }); if (q.from === id) { q.from = r.from === to ? null : r.from; q.side = r.side; } }
  v.rooms = v.rooms.filter((q) => q.id !== id); for (const q of v.rooms) if (q.from === id) { q.from = to && to !== q.id ? to : null; if (!to) { q.side = null; q.src.place = null; } } return tidy(v);
}
// One spoken or typed answer about a room: "left of the hall, 10 by 12 feet, it is the kids bedroom". Returns the facts in it, or null.
export function facts(v, r, words) {
  const t = clean(normal(words, v.unit)), out = {}, z = sizeIn(t); if (z) { out.a = z.a; out.b = z.b ?? z.a; } const known = v.rooms.filter((q) => q.id !== r.id && q.floor === r.floor).map((q) => ({ id: q.id, name: q.name, type: q.type })), named = roomsIn(t, known), can = new Set(hostsFor(v, r).map((q) => q.id));
  const host = named.find((g) => g.id && can.has(g.id)) ?? (() => { const g = named.find((x) => !x.id && /\b(?:of|from|to|in|inside|behind) (?:the |my |our )?$/.test(t.slice(0, x.from))), l = g ? hostsFor(v, r).filter((q) => q.type === g.type) : []; return l.length === 1 ? { ...g, id: l[0].id } : null; })(); if (host) out.from = host.id;
  const side = [['left', /\bleft\b/], ['right', /\b(?:the|my|your|to|on|at) right\b|\bright (?:side|of|hand)\b|^right\b/], ['ahead', /\b(?:straight|ahead|opposite|across|at the back)\b/], ['behind', /\b(?:in front|outside|behind)\b/]].map(([s, re]) => [s, re.exec(t)?.index ?? -1]).filter(([, i]) => i >= 0).sort((p, q) => p[1] - q[1])[0]; if (side) out.side = side[0];
  const self = named.find((g) => !g.id && (!host || g.from !== host.from)); if (self) { out.type = self.type; out.name = self.name; } return Object.keys(out).length ? out : null;
}

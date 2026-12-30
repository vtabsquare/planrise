// What the AI saw in the photos of a home, worked out into rooms and how they are connected. The AI only says what is on which wall
// of which photo; everything about left, right and ahead on the plan is worked out here. No screen code.
//
// Walls of a room are counted clockwise: 0 left, 1 ahead, 2 right, 3 behind, as in the first photo of the room.
import { clean } from './roomwords.js';
import { USUAL } from './roomplan.js';

export const REL = ['left', 'ahead', 'right', 'behind'];
const AT = { left: 0, ahead: 1, right: 2, behind: 3 }, TURNED = { left: 3, right: 1, back: 2, same: 0, first: 0 }, mod = (n) => ((n % 4) + 4) % 4;
const LEAF = ['bathroom', 'storage', 'outdoor', 'garage'], ENSUITE = /\b(?:en ?suite|attached|master bath\w*)\b/, attached = (r) => r.type === 'bathroom' && ENSUITE.test(clean(r.name)), GROUND = ['living', 'hallway', 'open', 'dining', 'kitchen'];

// The wall of a photo, and which way along that wall something lies. In a photo that looks into a corner two walls meet: the left one
// is followed clockwise by the right one.
function place(w, corner) {
  if (!corner) return { at: AT[w.wall] ?? 1, to: { near: 3, far: 1, left: 0, right: 2 }[w.spot] ?? null };
  const at = w.wall === 'left' || (w.wall === 'ahead' && w.spot === 'left') ? 0 : w.wall === 'behind' ? 3 : 1; return { at, to: at === 0 ? { near: 3, far: 1 }[w.spot] ?? null : at === 1 ? { near: 2, far: 0 }[w.spot] ?? null : null };
}
const mark = (i) => (i.what === 'front_door' ? 'front' : i.leads ? `to ${i.leads}` : i.what === 'stairs' ? 'stairs' : null);

// Puts the photos of one room together. Doors that are seen in two photos show how far the camera was turned.
function joinViews(views) {
  const seen = [], windows = [0, 0, 0, 0], panes = [[], [], [], []]; let doorway = null;
  for (const v of views) {
    const corner = v.facing === 'corner', items = (v.walls ?? []).map((w) => ({ ...w, ...place(w, corner), mid: !corner && w.wall !== 'behind' && w.spot === 'middle', photo: v.photo })); if (v.doorway && v.stands) { if (!items.some((i) => i.leads === v.stands)) items.push({ what: 'door', leads: v.stands, at: 3, to: null, sure: true, why: 'the photo is taken from there', photo: v.photo, count: 1 }); }
    const score = (off) => items.reduce((n, i) => { const k = mark(i), was = k ? seen.filter((x) => mark(x) === k) : []; return n + was.reduce((m, x) => m + (x.at === mod(i.at + off) || (k === 'front' && i.to === 3 && x.at === mod(i.to + off)) ? 1 : -1), 0) * (i.sure === false ? 0.5 : 1); }, 0) + (off === (TURNED[v.turned] ?? 0) ? 0.4 : 0);
    const off = seen.length || views.indexOf(v) ? [0, 1, 2, 3].sort((a, b) => score(b) - score(a))[0] : 0, here = [0, 0, 0, 0], where = [[], [], [], []];
    for (const i of items) { const at = mod(i.at + off); if (i.what === 'window' && !i.leads) { const n = Math.min(4, Math.max(1, Math.round(i.count) || 1)); here[at] += n; for (let k = 0; k < n; k++) where[at].push(i.to === null ? null : mod(i.to + off)); } else seen.push({ ...i, at, to: i.to === null ? null : mod(i.to + off) }); }
    here.forEach((n, i) => { if (n > windows[i]) { windows[i] = n; panes[i] = where[i]; } }); if (v.doorway && doorway === null) doorway = mod(3 + off);
  }
  // Of a door that was seen on two walls, the wall with more photos counts.
  const doors = [], keys = new Set(seen.map(mark).filter(Boolean)); for (const k of keys) { const l = seen.filter((i) => mark(i) === k), n = (at) => l.filter((i) => i.at === at).reduce((m, i) => m + (i.sure === false ? 0.5 : 1), 0), at = [...new Set(l.map((i) => i.at))].sort((a, b) => n(b) - n(a))[0], own = l.filter((i) => i.at === at); doors.push({ ...own[0], to: own.find((i) => i.to !== null)?.to ?? null, mid: own.some((i) => i.mid) && own.every((i) => i.to === null), sure: own.some((i) => i.sure !== false), open: own.some((i) => i.what === 'opening') }); }
  for (const i of seen.filter((x) => !mark(x))) if (!doors.some((d) => d.at === i.at && (d.to === i.to || !d.leads))) doors.push({ ...i, leads: '' });
  return { doors, windows, panes, doorway };
}

// Takes the answer of the AI. `floorOf(photo id)` gives the floor that the name of a photo tells, or null.
export function readScene(raw, floorOf = () => null) {
  const list = (v) => (Array.isArray(v) ? v : []), ids = new Set(list(raw?.rooms).map((r) => r?.id)), photo = (v) => String(v ?? '').replace(/^photo /i, '').trim();
  const views = list(raw?.views).filter((v) => ids.has(v?.room)).map((v) => ({ ...v, photo: photo(v.photo), stands: ids.has(v.stands) && v.stands !== v.room ? v.stands : '', walls: list(v.walls).filter((w) => w && AT[w.wall] !== undefined).map((w) => ({ ...w, leads: ids.has(w.leads) && w.leads !== v.room ? w.leads : '' })) }));
  const rooms = list(raw?.rooms).filter((r) => r?.id && USUAL[r.type] || r?.type === 'stairs').map((r) => {
    const mine = views.filter((v) => v.room === r.id), first = mine.findIndex((v) => v.turned === 'first'); if (first > 0) mine.unshift(...mine.splice(first, 1)); const told = mine.map((v) => floorOf(v.photo)).find((f) => f !== null && f !== undefined), size = (v) => (v > 0.6 && v < 20 ? v : null);
    return { id: r.id, type: r.type, name: String(r.name || r.type).slice(0, 40).replace(/ [A-Z][a-z]+/g, (w) => w.toLowerCase()), floor: Math.max(0, Math.min(3, told ?? (Math.round(r.floor) || 0))), w: size(r.width), d: size(r.depth), photos: mine.map((v) => v.photo), ...joinViews(mine) };
  });
  const low = Math.min(...rooms.map((r) => r.floor)); if (Number.isFinite(low) && low > 0) for (const r of rooms) r.floor -= low;
  // Stairs that are only seen in the photo of another room, in a home with a floor above.
  const top = Math.max(0, ...rooms.map((r) => r.floor)); for (let f = 0; f < top; f++) { if (rooms.some((r) => r.type === 'stairs' && r.floor === f)) continue; const h = rooms.find((r) => r.floor === f && r.doors.some((d) => d.what === 'stairs' && !d.leads)); if (!h) continue; const id = `stairs ${f}`; h.doors.find((d) => d.what === 'stairs' && !d.leads).leads = id; rooms.push({ id, type: 'stairs', name: 'Staircase', floor: f, w: null, d: null, photos: [], doors: [], windows: [0, 0, 0, 0], panes: [[], [], [], []], doorway: null }); }
  const by = new Map(rooms.map((r) => [r.id, r])), links = [];
  for (const r of rooms) for (const d of r.doors) { const o = by.get(d.leads); if (!o || o.floor !== r.floor) continue; let l = links.find((x) => x.ends.includes(r.id) && x.ends.includes(o.id)); if (!l) links.push(l = { ends: [r.id, o.id], at: {}, spot: {}, mid: {}, open: false, sure: false, why: '', photo: '' }); l.at[r.id] = d.at; l.spot[r.id] = d.to; l.mid[r.id] = Boolean(d.mid); l.open ||= Boolean(d.open); l.sure ||= d.sure; if (d.why && (!l.why || /is taken from there/.test(l.why))) { l.why = String(d.why).slice(0, 120); l.photo = d.photo; } }
  return { rooms, links, entrance: by.has(raw?.entrance) ? raw.entrance : null };
}

export { attached };
// The wall through which a room is entered: the door to the room one comes from, the front door, or the doorway the photo was taken from.
// In a parking or a porch the front door is the way on into the house, so one comes from the other side.
const entry = (scene, r, from) => { const house = !from && ['garage', 'outdoor'].includes(r.type) && r.doors.find((d) => d.what === 'front_door'); if (house) return mod(house.at + 2); const l = from && scene.links.find((x) => x.ends.includes(r.id) && x.ends.includes(from)); return l?.at[r.id] ?? (from ? null : (r.doors.filter((d) => d.what === 'front_door').map((d) => (d.to === 3 ? 3 : d.at))[0])) ?? r.doorway ?? 3; };
const relOf = (at, way) => REL[mod(at - way + 3)];
// Where on the wall `at` something lies, as seen by somebody who walks in: near or far on the walls at the sides, left or right on the others. null: not known, or in the middle.
const spotOf = (at, to, way) => (to === null || to === undefined || mod(to - at) % 2 === 0 ? null : { left: 'left', right: 'right', ahead: 'far', behind: 'near' }[relOf(to, way)]);
// Where the front door lies in the wall through which one comes in.
export const frontSpot = (scene, i) => { const r = scene.rooms.find((v) => v.id === i), d = r?.doors.find((v) => v.what === 'front_door'); return !d ? null : d.to === 3 && d.at !== 3 ? spotOf(3, d.at, 3) : spotOf(d.at, d.to, d.at); };
// Size and windows of a room as seen by somebody who comes in from the room `from`.
export function asEntered(scene, r, from) { const way = entry(scene, r, from), turned = way % 2 === 0; return { w: turned ? r.d : r.w, d: turned ? r.w : r.d, windows: r.windows.map((n, i) => ({ rel: relOf(i, way), n, spots: r.panes[i].map((to) => spotOf(i, to, way)) })).filter((v) => v.n && r.type !== 'stairs') }; }

// The rooms of one floor in the order in which they can be drawn: every room after the one it is entered from. `drawn` are rooms
// that are on the plan already: { id: id of the room it is entered from, or null }.
export function inWalkOrder(scene, floor, drawn = {}) {
  const top = Math.max(0, ...scene.rooms.map((r) => r.floor)), rooms = scene.rooms.filter((r) => r.floor === floor && !(r.type === 'stairs' && floor && floor >= top)), by = new Map(rooms.map((r) => [r.id, r])), from = {}, out = [], reached = [];
  for (const [i, f] of Object.entries(drawn)) if (by.has(i)) { from[i] = f; reached.push(i); }
  const links = scene.links.filter((l) => l.ends.every((i) => by.has(i))), many = (r) => links.filter((l) => l.ends.includes(r.id)).length;
  const tell = (r, l, h) => {
    const at = l && l.at[h.id], hostWay = h && entry(scene, h, from[h.id] ?? null), spot = l && l.spot[h.id];
    return { ...r, from: h?.id ?? null, side: at === undefined || at === null ? null : relOf(at, hostWay), spot: l?.mid[h?.id] ? 'middle' : spot === null || spot === undefined || at === undefined || mod(spot - at) % 2 === 0 ? null : { left: 'left', right: 'right', ahead: 'far', behind: 'near' }[relOf(spot, hostWay)], open: l?.open ?? false, sure: l?.sure ?? false, why: l?.why ?? '', seenIn: l?.photo ?? '', ...asEntered(scene, r, h?.id ?? null) };
  };
  const yard = (r) => r && ['garage', 'outdoor'].includes(r.type) && r.photos.length > 0, root = () => reached.find((i) => from[i] === null);
  if (!reached.length) { const could = (r) => r && (GROUND.includes(r.type) || (!floor && r.doors.some((d) => d.what === 'front_door'))), first = could(by.get(scene.entrance)) ? by.get(scene.entrance) : rooms.filter(could).sort((a, b) => (floor ? Number(b.type === 'hallway') - Number(a.type === 'hallway') : GROUND.includes(b.type) - GROUND.includes(a.type)) || many(b) - many(a))[0], door = !floor && first?.doors.find((d) => d.what === 'front_door' && yard(by.get(d.leads))), yardIn = !floor && first && rooms.find((r) => yard(r) && r.doors.some((d) => d.what === 'front_door' && d.leads === first.id && d.sure !== false)), before = door ? by.get(door.leads) : yardIn ? yardIn : !floor && first && yard(by.get(scene.start)) && !/balcon|terrace|patio/i.test(by.get(scene.start).name) && !many(by.get(scene.start)) ? by.get(scene.start) : null; // a parking or porch in front of the front door is where the walk begins
    if (before) { from[before.id] = null; reached.push(before.id); out.push({ ...tell(before), first: true, stairs: null }); } else if (first) { from[first.id] = null; reached.push(first.id); const up = floor ? first.doors.find((d) => d.what === 'stairs') : null; out.push({ ...tell(first), first: true, stairs: up ? relOf(up.at, entry(scene, first, null)) : null }); } }
  for (;;) {
    let best = null; for (const l of links) for (const [a, b] of [l.ends, [...l.ends].reverse()]) { if (!reached.includes(a) || reached.includes(b)) continue; const h = by.get(a), r = by.get(b); if (h.type === 'stairs' || (LEAF.includes(h.type) && !LEAF.includes(r.type) && !(yard(h) && a === root() && l.sure))) continue; // nobody walks to a bedroom through a bathroom
      const worth = (l.at[a] !== undefined ? 3 : 0) + (l.sure ? 2 : 0) - (LEAF.includes(h.type) ? 4 : 0) - reached.indexOf(a) * 0.01 + (attached(r) ? (h.type === 'bedroom' ? 1 : -3) : 0); if (!best || worth > best.worth) best = { worth, l, h, r }; }
    // No photo shows the way to the rest. The room that others lie behind comes first; the owner is asked where it is.
    if (!best) { const r = rooms.filter((v) => !reached.includes(v.id)).sort((a, b) => LEAF.includes(a.type) - LEAF.includes(b.type) || many(b) - many(a))[0]; if (!r) break; reached.push(r.id); from[r.id] = null; out.push({ ...tell(r), side: null, lost: true }); continue; }
    from[best.r.id] = best.h.id; reached.push(best.r.id); out.push(tell(best.r, best.l, best.h));
  }
  return out;
}
// Doors, openings and stairs of a room as seen when one walks in from `from`, without the door to that room: [{ what, rel, leads, open }]
export const doorsIn = (scene, i, from) => { const r = scene?.rooms.find((v) => v.id === i); return r ? r.doors.filter((d) => d.what !== 'front_door' && !(from && d.leads === from)).map((d) => ({ what: d.what, rel: relOf(d.at, entry(scene, r, from)), leads: d.leads, open: Boolean(d.open || d.what === 'opening') })).filter((d) => d.leads || d.rel !== 'behind') : []; };

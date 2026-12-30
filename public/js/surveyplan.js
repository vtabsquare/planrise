// Turns the room list of a filmed home into blueprints. A size that was given is never changed: if the rooms do not fit, their places
// along the walls are changed, in every order, and what still does not fit is reported. The result is a conversation of the kind
// that the photo chat uses, so that every later correction, the floors and the 3D view work as in any other home.
import { SIDES, USUAL, emptyDraft, shared } from './roomplan.js';
import { inOrder, laid, ways } from './roomplace.js';
import { startSteps } from './roomsteps.js';
import { LONG, WIDE, isStairs, orient, stairSize } from './stairway.js';
import { FLOORS, belowOf, drawFloors, seat, well } from './storeys.js';
import { byId, topFloor } from './survey.js';

const TO = { left: 'left', right: 'right', ahead: 'up', behind: 'down' }, T = 0.15, EXACT = 0.005, TRIES = 1500, POLISH = 150, LEAF = ['bathroom', 'storage', 'outdoor'], r3 = (v) => Math.round(v * 1000) / 1000;
export const usualSize = (kind) => (USUAL[kind] ?? USUAL.other).slice(0, 2);
const make = (r, id, from) => { const [w, h] = r.a ? [r.a, r.b] : usualSize(r.type); return { id, key: r.id, type: r.type, name: r.name, from, side: from ? TO[r.side] : null, w, h, nom: [w, h], sized: r.a && r.src.size !== 'usual' ? 'said' : 'about', look: {} }; };
// The staircase in all its shapes: along the wall, up the other way, and turning halfway.
function stairs(x, r, host) {
  const out = [], one = (more) => { const s = { ...x, type: 'hallway', steps: 'up', sized: 'stairs', w: WIDE, h: LONG }; delete s.nom; if (r.a && Math.max(r.a, r.b) < 8) { orient(s, host); stairSize(s, r.a, r.b); } else if (more.wide) { s.w = 2.1; s.h = 3.6; } orient(s, host); if (more.flip) s.climb = { up: 'down', down: 'up', left: 'right', right: 'left' }[s.climb]; return s; };
  for (const wide of [false, true]) for (const flip of [false, true]) out.push(one({ wide, flip })); return out;
}
// Tries places for all rooms, one after the other, until every one of them lies well. Returns { rooms, lost }.
function arrange(d, list, start) {
  let best = null, tries = 0, last = TRIES; const goal = (lost, sum) => lost * 1000 + sum;
  const go = (i, rooms, lost, sum) => {
    if (best && goal(lost.length, sum) >= best.goal) return; if (i === list.length) { best = { rooms, lost, goal: goal(lost.length, sum) }; if (!lost.length) last = Math.min(last, tries + POLISH); return; } if (tries > last && best) return; const { r, id, from } = list[i], host = rooms.find((q) => q.id === from); if (!host) return go(i + 1, rooms, [...lost, r.id], sum); tries++;
    const t = { ...d, rooms }, R = laid(t), x = make(r, id, from), shapes = r.type === 'stairs' ? stairs(x, r, host) : [x], spots = [], line = r.side === 'left' || r.side === 'right' ? ['y', 'h', 'ahead', 'behind'] : ['x', 'w', 'left', 'right'], rects = Object.values(R);
    shapes.forEach((s, n) => { for (const w of ways(t, R, s)) if (Math.abs(w.w - s.w) < EXACT && Math.abs(w.h - s.h) < EXACT) spots.push({ s, w, cost: w.score + n * 0.4 }); });
    // Rooms that come beside this one later, such as its bathroom, need their place between it and what is there.
    const beside = (side) => Math.max(0, ...list.filter((n) => n.from === id && n.r.side === side).map((n) => (n.r.a ? (line[1] === 'w' ? n.r.a : n.r.b) : usualSize(n.r.type)[line[1] === 'w' ? 0 : 1]) + T)), near = beside(line[2]), far = beside(line[3]), A = R[from], kept = [];
    if (r.type !== 'stairs' && (near || far)) for (const q of rects) for (const e of [q[line[0]], q[line[0]] + q[line[1]]]) for (const at of [near && e + near, far && e - far - x[line[1]] - T]) if (at) { const want = r3(at - A[line[0]]); for (const w of ways(t, R, { ...x, want })) if (Math.abs(w.w - x.w) < EXACT && Math.abs(w.h - x.h) < EXACT && ![...spots, ...kept].some((p) => Math.abs(p.w.along - w.along) < 0.05)) kept.push({ s: x, w, cost: w.score + 0.5 }); }
    // Upstairs a room may reach over the floor below if its size asks for it.
    if (d.below) for (const w of ways(t, R, { ...x, over: true })) if (Math.abs(w.w - x.w) < EXACT && Math.abs(w.h - x.h) < EXACT && !spots.some((p) => Math.abs(p.w.along - w.along) < 0.05)) spots.push({ s: { ...x, over: true }, w, cost: w.score + 6 });
    spots.sort((p, q) => p.cost - q.cost); kept.sort((p, q) => p.cost - q.cost); for (const { s, w, cost } of [...spots.slice(0, 7), ...kept.slice(0, 4)].sort((p, q) => p.cost - q.cost)) go(i + 1, [...rooms, { ...s, along: w.along }], lost, sum + cost); go(i + 1, rooms, [...lost, r.id], sum);
  };
  go(0, start, [], 0); return best;
}
// "Left of the bathroom" says where a room lies, not that one walks through the bathroom. The door goes to a room that one can pass.
function doors(d, v, notes) {
  const R = laid(d), order = inOrder(d);
  for (const r of order) {
    if (!r.from || isStairs(r)) continue; const s = byId(v, r.key), host = d.rooms.find((q) => q.id === r.from), poor = isStairs(host) || LEAF.includes(host.type) || host.type === 'bedroom'; if (!poor || s?.inside || r.type === 'outdoor' && !isStairs(host)) continue;
    const kids = [r.id]; for (const i of kids) for (const q of d.rooms) if (q.from === i) kids.push(q.id); const worth = { hallway: 0, living: 1, open: 1, dining: 2, kitchen: 3 };
    const to = d.rooms.filter((q) => !kids.includes(q.id) && !isStairs(q) && q.type in worth).map((q) => ({ q, s: shared(R[q.id], R[r.id]) })).filter(({ s: w }) => w && w.to - w.from >= 0.95).sort((p, q) => worth[p.q.type] - worth[q.q.type])[0];
    if (to) { r.from = to.q.id; r.side = to.s.side; const o = r.side === 'up' || r.side === 'down' ? 'x' : 'y'; r.along = r3(R[r.id][o] - R[to.q.id][o]); } else if (host.type !== 'bedroom') notes.push(`The only way into ${r.name} is through ${host.name}. If that is wrong, correct where it is.`);
  }
  d.rooms = inOrder(d);
  // The front door opens to the veranda.
  const root = d.rooms.find((r) => !r.from), porch = root && d.rooms.find((r) => r.from === root.id && r.side === 'down' && r.type === 'outdoor'); if (porch && d.front.how !== 'none') d.front = { ...d.front, how: 'none' };
  d.links = d.rooms.filter((r) => r.from).map((r) => ({ id: `l${++d.last}`, a: r.from, b: r.id, how: isStairs(r) ? 'open' : 'door', ...(r === porch ? { width: 1 } : {}) }));
}

// { drafts, unplaced: [survey ids that do not fit], waiting: [ids without a sure place], notes }
export function drafts(v) {
  const out = [], unplaced = [], waiting = [], notes = [], top = topFloor(v); let lower = null;
  for (let f = 0; f <= top; f++) {
    const here = v.rooms.filter((r) => r.floor === f), first = here.find((r) => r.root); if (!first) continue; const base = f * 1000, ids = new Map(here.map((r, i) => [r.id, `r${base + i + 1}`])), d = { ...emptyDraft(), ...(f ? { base } : {}), last: base + here.length + 1 }, ready = new Set([first.id]), list = [];
    for (const r of here) if (r !== first) { if (r.from && r.side && r.src.place !== 'seen' && ready.has(r.from)) { ready.add(r.id); list.push({ r, id: ids.get(r.id), from: ids.get(r.from) }); } else waiting.push(r.id); }
    const root = make(first, ids.get(first.id), null), low = f && lower ? belowOf(lower) : null; if (f) d.front = { how: 'none' }; else if (list.some(({ r }) => r.type === 'outdoor' && r.from === first.id && r.side === 'behind')) d.front = { ...d.front, how: 'none' }; if (low) { d.below = low; root.facing = low.exit; }
    let got = null; const tryIt = (start) => { const g = arrange({ ...d, rooms: start.rooms }, list, start.rooms); if (!got || g.goal + (start.cost ?? 0) < got.goal) got = { ...g, goal: g.goal + (start.cost ?? 0) }; };
    // Upstairs the first room lies where the stairs arrive, on one of three sides and at either end.
    if (low) { let fits = 0; for (const s of landings(d, root, low)) { tryIt(s); if (!got.lost.length && ++fits > 2) break; } if (!got) { const t = seat({ ...d, rooms: [root], links: [] }); notes.push(`${root.name} was made longer, so that the stairs reach it.`); tryIt({ rooms: t.rooms }); } } else tryIt({ rooms: [root] });
    d.rooms = got.rooms; unplaced.push(...got.lost); if (got.lost.length) for (const i of got.lost) if (got.lost.includes(byId(v, i).from)) unplaced.splice(unplaced.indexOf(i), 1);
    doors(d, v, notes); if (d.below && !well(d)) delete d.below; out.push({ name: f || top ? FLOORS[f] : null, draft: d }); lower = d.rooms.some((r) => r.steps === 'up') ? d : null;
  }
  return { drafts: out, unplaced, waiting, notes };
}
// How well a layout holds together: how many rooms have no space, and how much of its outline the rooms fill. Homes are compact.
export function shape(v) {
  const made = drafts(v); let own = 0, all = 0; for (const { draft: d } of made.drafts) { const l = Object.values(laid(d)); own += l.reduce((n, q) => n + q.w * q.h, 0); all += (Math.max(...l.map((q) => q.x + q.w)) - Math.min(...l.map((q) => q.x))) * (Math.max(...l.map((q) => q.y + q.h)) - Math.min(...l.map((q) => q.y))); }
  return { lost: made.unplaced.length, fill: all ? own / all : 0 };
}
function landings(d, root, b) {
  const exit = b.exit, tall = exit === 'up' || exit === 'down', out = [];
  for (const side of SIDES.filter((s) => s !== exit)) {
    const across = side === 'up' || side === 'down', straight = across === tall, room = (across ? root.w : root.h) + T, own = across ? b.w : b.h, reach = 1.05, end = exit === 'up' || exit === 'left', spots = straight ? [0, room - own, (room - own) / 2] : room < reach ? [] : end ? [0, room - reach, (room - reach) / 2] : [room - own, reach - own, (room + reach) / 2 - own];
    for (const along of new Set(spots.map(r3))) { const s = { id: `r${d.last}`, type: 'hallway', name: 'Stairs', steps: 'well', climb: b.climb, from: root.id, side, along, w: r3(b.w - T), h: r3(b.h - T), sized: 'stairs', look: {} }, rooms = [root, s], R = laid({ ...d, rooms }), w = R[s.id], q = R[root.id]; let over = 0; for (const p of b.rooms) if (!p.out) over += Math.max(0, Math.min(q.x + q.w, p.x + w.x + p.w) - Math.max(q.x, p.x + w.x)) * Math.max(0, Math.min(q.y + q.h, p.y + w.y + p.h) - Math.max(q.y, p.y + w.y)); out.push({ rooms, cost: 3 * (1 - Math.min(1, over / (q.w * q.h))) }); }
  }
  return out.sort((p, q) => p.cost - q.cost);
}

// The finished home as a conversation: { talk, floors: [{ name, plan }] }. pictures: { survey id: [photo ids] }, names: file names.
export function toTalk(v, pictures = {}, said = '') {
  const made = drafts(v), parts = made.drafts, photos = []; for (const p of parts) for (const r of p.draft.rooms) if (r.key) { (pictures[r.key] ?? []).forEach((id, i) => photos.push({ id, name: `${r.name} ${i + 1}.jpg`, room: r.id, seen: true })); delete r.key; }
  const one = (draft) => ({ draft, queue: [{ ask: 'done' }], cur: undefined, todo: [], more: false }), base = startSteps(), talk = { ...base, unit: v.unit, view: 'plan', video: true, sure: true, photos, ...one(parts[0].draft), log: said ? [{ me: false, text: said }] : [] }; delete talk.cur;
  if (parts.length > 1) { talk.floors = parts.map((p) => ({ name: p.name, sure: true, ...one(p.draft) })); talk.at = 0; }
  return { ...made, talk, floors: drawFloors(parts.map((p) => p.draft)).map((f, i) => ({ name: parts[i].name ?? 'Floor 1', plan: f.plan })) };
}

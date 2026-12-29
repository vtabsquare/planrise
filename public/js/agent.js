// The changes the AI may make to a plan. Each one is checked here and refused with a reason if it does not fit,
// so a wrong answer from the AI can never damage a plan.
import { divide, piecesOf, stretch } from './pieces.js';
import { areaText, lengthOf } from './measure.js';
import { AREAS, CELL, FLOORINGS, ROOM_TYPES, nearestOnWalls, newId, outerSize, planBounds, wallLength } from './model.js';
import { clearStairs, stack } from './building.js';
import { furnish, PIECES, SIDES } from './furnish.js';
import { median } from './detect.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), num = (...n) => n.every((v) => typeof v === 'number' && Number.isFinite(v)), no = (why) => { throw new Refused(why); };
export class Refused extends Error {}
const flat = (w) => Math.abs(w.x2 - w.x1) >= Math.abs(w.y2 - w.y1);
const OPENINGS = { door: ['Door', 0.9], sliding: ['Sliding door', 1.8], window: ['Window', 1.2], garage: ['Garage door', 2.4], opening: ['Open gap', 1.2] };
const text = (v) => (typeof v === 'string' ? v.replace(/[<>\u0000-\u001f]/g, ' ').trim().slice(0, 40) : '');
// holes: stairwells from the floor below, in plan pixels, where no furniture may stand.
export function layoutOf(plan) { const L = stack([{ ...plan, align: null }])[0]; L.geo.wells = (plan.holes ?? []).map((h) => { const p = L.geo.fromPlan(h.x1, h.y1), q = L.geo.fromPlan(h.x2, h.y2); return { x1: p.x, z1: p.z, x2: q.x, z2: q.z }; }); return L; }
export const roomAt = (L, x, y) => { const p = L.geo.fromPlan(x, y), i = Math.floor(p.x / CELL), j = Math.floor(p.z / CELL); return i < 0 || j < 0 || i >= L.grid.cols || j >= L.grid.rows ? null : L.rooms.find((r) => r.id === L.grid.cells[j * L.grid.cols + i]) ?? null; };
// A room by the name people use for it.
export function roomNamed(L, name) {
  const plain = (s) => String(s ?? '').toLowerCase().replace(/\broom\b|\bthe\b|[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim(), want = plain(name); if (!want) return null;
  return L.rooms.find((r) => plain(r.name) === want) ?? L.rooms.find((r) => plain(r.name) === want.replace(/ 1$/, '')) ?? L.rooms.find((r) => r.type === want || plain(ROOM_TYPES[r.type]) === want) ?? L.rooms.find((r) => plain(r.name).split(' ').some((w) => w.length > 3 && want.split(' ').includes(w))) ?? null;
}
const wanted = (L, a) => (a.room && roomNamed(L, a.room)) || (num(a.x, a.y) && roomAt(L, a.x, a.y)) || no(`I could not find the room${a.room ? ` "${text(a.room)}"` : ''}.`);
// The room as a box in plan pixels.
function boxOf(L, r) { const { cols } = L.grid; let x1 = Infinity, y1 = Infinity, x2 = -1, y2 = -1; for (const k of r.cells) { const i = k % cols, j = (k - i) / cols; x1 = Math.min(x1, i); x2 = Math.max(x2, i + 1); y1 = Math.min(y1, j); y2 = Math.max(y2, j + 1); } const p = L.geo.toPlan(x1 * CELL, y1 * CELL), q = L.geo.toPlan(x2 * CELL, y2 * CELL); return { x1: p.x, y1: p.y, x2: q.x, y2: q.y }; }
const markOf = (b, pad = 0) => ({ x1: b.x1 - pad, y1: b.y1 - pad, x2: b.x2 + pad, y2: b.y2 + pad });
const thick = (plan) => median(plan.walls.map((w) => w.t)) || 0.15 / plan.mPerPx;
const pieceBox = (f, k) => { const [ix, iz] = SIDES[f.side], w = f.w / k, d = f.d / k; return ix ? { x1: f.x + Math.min(0, ix * d), x2: f.x + Math.max(0, ix * d), y1: f.y - w / 2, y2: f.y + w / 2 } : { x1: f.x - w / 2, x2: f.x + w / 2, y1: f.y + Math.min(0, iz * d), y2: f.y + Math.max(0, iz * d) }; };
const cross = (a, b, slack = 0) => a.x1 < b.x2 - slack && b.x1 < a.x2 - slack && a.y1 < b.y2 - slack && b.y1 < a.y2 - slack;
// Makes the automatic furniture the plan's own, so that single pieces can change.
export function own(plan) { if (plan.furniture) return; const L = layoutOf(plan); plan.furniture = furnish(L.geo, L).map((f) => toPiece(L.geo, f)); }
const toPiece = (geo, f) => { const p = geo.toPlan(f.x, f.z); return { id: newId('f'), kind: f.kind, w: f.w, d: f.d, h: f.h, side: f.side, x: p.x, y: p.y }; };
// Arranges a room again, leaving the others alone.
export function refurnish(plan, room, L = layoutOf(plan)) {
  if (!plan.furniture) return; const b = boxOf(L, room), k = plan.mPerPx;
  plan.furniture = plan.furniture.filter((f) => { const q = pieceBox(f, k), x = (q.x1 + q.x2) / 2, y = (q.y1 + q.y2) / 2; return !(x > b.x1 && x < b.x2 && y > b.y1 && y < b.y2 && roomAt(L, x, y)?.id === room.id); }).concat(furnish(L.geo, L, [room.id]).map((f) => toPiece(L.geo, f)));
}

// Moves the part of a wall between two points of it, with jogs where the rest of the wall stays. by: in pixels, towards +x or +y.
function pushWall(plan, w, from, to, by) {
  const h = flat(w), [a, b] = h ? ['x', 'y'] : ['y', 'x'], up = w[`${a}2`] >= w[`${a}1`], lo = Math.min(w[`${a}1`], w[`${a}2`]), hi = Math.max(w[`${a}1`], w[`${a}2`]), line = (w[`${b}1`] + w[`${b}2`]) / 2, near = w.t;
  const p = from - lo < near * 1.5 ? lo : from, q = hi - to < near * 1.5 ? hi : to, make = (u, v, at) => ({ ...w, id: newId('w'), [`${a}1`]: u, [`${a}2`]: v, [`${b}1`]: at, [`${b}2`]: at }), parts = [];
  if (p > lo) parts.push(make(lo, p, line)); const moved = make(p, q, line + by); parts.push(moved); if (q < hi) parts.push(make(q, hi, line));
  for (const o of plan.openings.filter((x) => x.wall === w.id)) { const at = up ? lo + o.pos : hi - o.pos, part = parts.find((s) => at >= s[`${a}1`] && at <= s[`${a}2`]) ?? moved, len = wallLength(part); if (o.width > len) no('A door or window does not fit after that move.'); o.wall = part.id; o.pos = clamp(at - part[`${a}1`], o.width / 2, len - o.width / 2); }
  // Walls that end on the moved part follow it.
  for (const v of plan.walls) if (v !== w && flat(v) !== h && v[`${a}1`] > p - near && v[`${a}1`] < q + near) for (const e of ['1', '2']) {
    const other = v[`${b}${e === '1' ? 2 : 1}`], corner = v[`${a}1`] < p + near || v[`${a}1`] > q - near; if (Math.abs(v[`${b}${e}`] - line) > near * 1.2) continue;
    if (corner && ((v[`${a}1`] < p + near && p > lo) || (v[`${a}1`] > q - near && q < hi)) ) continue; // the rest of the wall still needs it here
    const next = line + by; if ((other - line) * (other - next) <= 0) no('Another room is in the way.');
    const first = Math.min(v[`${b}1`], v[`${b}2`]), up2 = v[`${b}2`] >= v[`${b}1`]; v[`${b}${e}`] = next; const now = Math.min(v[`${b}1`], v[`${b}2`]), len = wallLength(v);
    for (const o of plan.openings.filter((x) => x.wall === v.id)) { if (up2) o.pos += first - now; else if (e === '1') o.pos += (next - line) * -1 * (up2 ? 1 : -1); if (o.pos - o.width / 2 < 0 || o.pos + o.width / 2 > len) no('A door or window is in the way.'); }
  }
  const covered = (u) => plan.walls.some((v) => v !== w && flat(v) !== h && Math.abs(v[`${a}1`] - u) < near && Math.min(v[`${b}1`], v[`${b}2`]) < Math.min(line, line + by) + near && Math.max(v[`${b}1`], v[`${b}2`]) > Math.max(line, line + by) - near);
  for (const [u, side] of [[p, p > lo], [q, q < hi]]) if ((side || !plan.walls.some((v) => v !== w && Math.abs(v[`${a}1`] - u) < near)) && !covered(u)) plan.walls.push({ id: newId('w'), t: w.t, [`${a}1`]: u, [`${a}2`]: u, [`${b}1`]: line, [`${b}2`]: line + by });
  plan.walls.splice(plan.walls.indexOf(w), 1, ...parts); return moved;
}
// The walls along the four sides of a room: [wall, from, to, outward direction].
function sidesOf(plan, L, r) {
  const b = boxOf(L, r), out = [], t = thick(plan);
  for (const [h, line, dir] of [[true, b.y1, -1], [true, b.y2, 1], [false, b.x1, -1], [false, b.x2, 1]]) {
    const [a, c] = h ? ['x', 'y'] : ['y', 'x'], from = b[`${a}1`], to = b[`${a}2`];
    const w = plan.walls.filter((v) => flat(v) === h && Math.abs(v[`${c}1`] - line) < t * 1.6).map((v) => ({ v, over: Math.min(to, Math.max(v[`${a}1`], v[`${a}2`])) - Math.max(from, Math.min(v[`${a}1`], v[`${a}2`])) })).sort((p, q) => q.over - p.over)[0];
    if (w && w.over > (to - from) * 0.85) { const id = plan.walls.indexOf(w.v); out.push({ wall: id, h, from: from - t / 2, to: to + t / 2, dir, line, box: b }); }
  }
  return out;
}
const LEAST = { bathroom: 2.4, storage: 0.8, hallway: 2, bedroom: 7, kitchen: 4.5, living: 9, open: 14, dining: 6 }, copy = (p) => JSON.parse(JSON.stringify(p));
const sums = (L) => new Map(L.rooms.map((r) => [r.labelId ?? r.name, r]));
// Keeps names when rooms change shape: every room gets a label at its middle.
// Names from the AI come as printed, often in capitals, and sometimes for rooms whose printed name was read already.
export function tidyNames(actions, L) {
  return (Array.isArray(actions) ? actions : []).filter((a) => a?.do !== 'name_room' || !num(a.x, a.y) || (roomAt(L, a.x, a.y)?.guessed ?? true)).map((a) => (a?.do === 'name_room' && /^w\W?\s?i\W?\s?(c\W?|closet)?$/i.test(String(a.name ?? '').trim()) ? { ...a, name: 'Walk-in closet', type: 'storage' } : a)).map((a) => (a?.do === 'name_room' && typeof a.name === 'string' && a.name === a.name.toUpperCase() ? { ...a, name: a.name[0] + a.name.slice(1).toLowerCase() } : a));
}
export function pinNames(plan, L = layoutOf(plan)) { for (const r of L.rooms) { const p = L.geo.toPlan(r.x, r.z), l = plan.rooms.find((q) => q.id === r.labelId); if (l) { Object.assign(l, p); if (l.parts) { l.parts = l.parts.filter((q) => roomAt(L, q.x, q.y) === r); if (l.parts.length < 2) delete l.parts; } } else { const id = newId('r'); r.labelId = id; plan.rooms.push({ id, ...p, name: r.name, type: r.type, ...(r.guessed ? { guessed: true } : {}) }); } } }

// Places a door, window or gap on the nearest wall.
function addOpening(plan, { type, x, y, width }, reach = 0.6) {
  if (!OPENINGS[type]) no('That kind of opening is not known.'); if (!num(x, y)) no('No place was given.');
  const k = plan.mPerPx, w = clamp(num(width) && width > 0 ? width : OPENINGS[type][1], type === 'window' ? 0.4 : 0.6, type === 'garage' ? 5.5 : 4) / k, hit = nearestOnWalls(plan.walls.filter((q) => wallLength(q) > w * 1.02), x, y);
  if (!hit || hit.d * k > reach) no('There is no wall there.');
  const len = wallLength(hit.wall), pos = clamp(hit.pos, w / 2, len - w / 2); if (plan.openings.some((o) => o.wall === hit.wall.id && Math.abs(o.pos - pos) < (o.width + w) / 2 - 0.05 / k)) no('There is already a door or window there.');
  const o = { id: newId('o'), wall: hit.wall.id, type, pos, width: w }; plan.openings.push(o); return openingBox(plan, o);
}
function openingBox(plan, o) { const w = plan.walls.find((q) => q.id === o.wall), L = wallLength(w), ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, c = [w.x1 + ux * o.pos, w.y1 + uy * o.pos], r = o.width / 2, m = w.t; return { x1: c[0] - Math.abs(ux) * r - m, x2: c[0] + Math.abs(ux) * r + m, y1: c[1] - Math.abs(uy) * r - m, y2: c[1] + Math.abs(uy) * r + m }; }
const FACING = { down: 0, right: 1, up: 2, left: 3 };

// Every action takes the plan (a copy it may change) and returns { text, box }.
const DO = {
  add_wall(plan, a) {
    if (!num(a.x1, a.y1, a.x2, a.y2)) no('No place was given.'); const k = plan.mPerPx, t = thick(plan), h = Math.abs(a.x2 - a.x1) >= Math.abs(a.y2 - a.y1), w = { id: newId('w'), t };
    const mid = h ? (a.y1 + a.y2) / 2 : (a.x1 + a.x2) / 2; if (Math.min(Math.abs(a.x2 - a.x1), Math.abs(a.y2 - a.y1)) > Math.max(Math.abs(a.x2 - a.x1), Math.abs(a.y2 - a.y1)) * 0.2) {
      // A short wall at an angle has to join a wall at both ends.
      if (wallLength(a) * k > 3.5) no('Only short walls can stand at an angle.'); const ends = [[a.x1, a.y1], [a.x2, a.y2]].map(([x, y]) => nearestOnWalls(plan.walls, x, y)); if (ends.some((e) => !e || e.d * k > 0.6)) no('That wall does not join the others at both ends.');
      const [p, q] = ends.map((e) => { const o = e.wall, l = wallLength(o), at = e.pos * k < 0.4 ? 0 : (l - e.pos) * k < 0.4 ? l : e.pos; return { x: o.x1 + ((o.x2 - o.x1) * at) / l, y: o.y1 + ((o.y2 - o.y1) * at) / l }; }); if (Math.hypot(p.x - q.x, p.y - q.y) * k < 0.5) no('That wall is too short.');
      Object.assign(w, { x1: p.x, y1: p.y, x2: q.x, y2: q.y }); plan.walls.push(w); return { text: 'Added a wall at an angle', box: markOf({ x1: Math.min(p.x, q.x), y1: Math.min(p.y, q.y), x2: Math.max(p.x, q.x), y2: Math.max(p.y, q.y) }, t) };
    }
    const lay = (u, v) => Object.assign(w, h ? { x1: u, y1: mid, x2: v, y2: mid } : { x1: mid, y1: u, x2: mid, y2: v }); let [u, v] = h ? [Math.min(a.x1, a.x2), Math.max(a.x1, a.x2)] : [Math.min(a.y1, a.y2), Math.max(a.y1, a.y2)], held = 0;
    // The ends snap to the walls they nearly reach.
    const [p, q] = h ? ['x', 'y'] : ['y', 'x']; for (const o of plan.walls) { if (flat(o) === h || mid < Math.min(o[`${q}1`], o[`${q}2`]) - t * 1.5 || mid > Math.max(o[`${q}1`], o[`${q}2`]) + t * 1.5) continue; const c = o[`${p}1`]; if (Math.abs(c - u) * k < 0.45) { u = c; held++; } else if (Math.abs(c - v) * k < 0.45) { v = c; held++; } }
    if ((v - u) * k < 0.3) no('That wall is too short.'); if (plan.walls.length && !held) no('That wall does not join any other wall.');
    if (plan.walls.some((o) => flat(o) === h && Math.abs(o[`${q}1`] - mid) * k < 0.3 && Math.min(v, Math.max(o[`${p}1`], o[`${p}2`])) - Math.max(u, Math.min(o[`${p}1`], o[`${p}2`])) > (v - u) * 0.5)) no('There is already a wall there.');
    lay(u, v); plan.walls.push(w); return { text: `Added a wall, ${lengthOf((v - u) * k)} long`, box: markOf({ x1: Math.min(w.x1, w.x2), y1: Math.min(w.y1, w.y2), x2: Math.max(w.x1, w.x2), y2: Math.max(w.y1, w.y2) }, t) };
  },
  move_wall(plan, a) {
    const w = plan.walls.find((q) => q.id === a.id) ?? no('That wall was not found.'), by = num(a.by) ? clamp(a.by, -6, 6) / plan.mPerPx : no('No distance was given.'), h = flat(w), p = h ? 'x' : 'y';
    const m = pushWall(plan, w, Math.min(w[`${p}1`], w[`${p}2`]), Math.max(w[`${p}1`], w[`${p}2`]), by); return { text: `Moved a wall by ${lengthOf(Math.abs(a.by))}`, box: markOf({ x1: Math.min(m.x1, m.x2), y1: Math.min(m.y1, m.y2), x2: Math.max(m.x1, m.x2), y2: Math.max(m.y1, m.y2) }, m.t) };
  },
  add_opening(plan, a) { const box = addOpening(plan, a); return { text: `Added ${a.type === "opening" ? "an" : "a"} ${OPENINGS[a.type][0].toLowerCase()}`, box }; },
  change_opening(plan, a) {
    const o = plan.openings.find((q) => q.id === a.id) ?? no('That door or window was not found.'); if (a.type) o.type = OPENINGS[a.type] ? a.type : no('That kind of opening is not known.');
    if (num(a.width) && a.width > 0) { const len = wallLength(plan.walls.find((q) => q.id === o.wall)); o.width = Math.min(len, clamp(a.width, 0.4, 5.5) / plan.mPerPx); o.pos = clamp(o.pos, o.width / 2, len - o.width / 2); } return { text: `Changed a door or window to ${o.type === "opening" ? "an" : "a"} ${OPENINGS[o.type]?.[0].toLowerCase()}`, box: openingBox(plan, o) };
  },
  remove(plan, a) {
    if (typeof a.id !== 'string') no('Nothing to remove was named.'); const k = plan.mPerPx;
    const f = (plan.furniture ?? []).find((q) => q.id === a.id); if (f) { plan.furniture = plan.furniture.filter((q) => q !== f); return { text: `Removed: ${PIECES[f.kind][0].toLowerCase()}`, box: pieceBox(f, k) }; }
    const o = plan.openings.find((q) => q.id === a.id); if (o) { const box = openingBox(plan, o); plan.openings = plan.openings.filter((q) => q !== o); return { text: `Removed a ${(OPENINGS[o.type]?.[0] ?? 'opening').toLowerCase()}`, box }; }
    const w = plan.walls.find((q) => q.id === a.id); if (w) { plan.walls = plan.walls.filter((q) => q !== w); plan.openings = plan.openings.filter((q) => q.wall !== w.id); return { text: `Removed a wall, ${lengthOf(wallLength(w) * k)} long`, box: markOf({ x1: Math.min(w.x1, w.x2), y1: Math.min(w.y1, w.y2), x2: Math.max(w.x1, w.x2), y2: Math.max(w.y1, w.y2) }, w.t) }; }
    for (const [list, name] of [['stairs', 'stairs'], ['areas', 'outdoor area'], ['splits', 'split']]) { const q = plan[list].find((v) => v.id === a.id); if (q) { plan[list] = plan[list].filter((v) => v !== q); return { text: `Removed: ${name}`, box: { x1: q.x1, y1: q.y1, x2: q.x2, y2: q.y2 } }; } } return no('That was not found.');
  },
  name_room(plan, a, L = layoutOf(plan)) {
    const r = wanted(L, a), name = text(a.name), type = ROOM_TYPES[a.type] ? a.type : r.type; if (!name && !ROOM_TYPES[a.type]) no('No name was given.');
    const old = plan.rooms.find((q) => q.id === r.labelId), p = L.geo.toPlan(r.x, r.z), said = name || ROOM_TYPES[type]; if (!r.guessed && old?.name === said && old?.type === type) no('That room already has this name.');
    plan.rooms = plan.rooms.filter((q) => q !== old).concat({ ...old, id: old?.id ?? newId('r'), ...p, name: said, type, parts: undefined, guessed: undefined });
    if (type !== r.type && plan.furniture) { const N = layoutOf(plan), q = roomAt(N, p.x, p.y); if (q) refurnish(plan, q, N); } return { text: `Named ${r.guessed ? 'a room' : r.name}: ${said}`, box: boxOf(L, r) };
  },
  style_room(plan, a, L = layoutOf(plan)) {
    const r = wanted(L, a), p = L.geo.toPlan(r.x, r.z), old = plan.rooms.find((q) => q.id === r.labelId), change = {}; if (FLOORINGS[a.floor]) change.floor = a.floor; if (/^#[0-9a-f]{6}$/i.test(a.colour ?? '')) change.wall = a.colour; if (!Object.keys(change).length) no('No floor or colour was given.');
    plan.rooms = plan.rooms.filter((q) => q !== old).concat({ id: newId('r'), name: r.name, type: r.type, ...old, ...p, ...change }); return { text: `${r.name}: ${[change.floor && `${FLOORINGS[change.floor].toLowerCase()} floor`, change.wall && 'new wall colour'].filter(Boolean).join(' and ')}`, box: boxOf(L, r) };
  },
  add_stairs(plan, a, L = layoutOf(plan)) {
    if (!num(a.x1, a.y1, a.x2, a.y2)) no('No place was given.'); const b = { x1: Math.min(a.x1, a.x2), x2: Math.max(a.x1, a.x2), y1: Math.min(a.y1, a.y2), y2: Math.max(a.y1, a.y2) }, k = plan.mPerPx, along = a.up === 'up' || a.up === 'down' ? 1 : a.up === 'left' || a.up === 'right' ? 0 : b.y2 - b.y1 >= b.x2 - b.x1 ? 1 : 0;
    const long = (along ? b.y2 - b.y1 : b.x2 - b.x1) * k, wide = (along ? b.x2 - b.x1 : b.y2 - b.y1) * k; if (long < 1 || long > 8 || wide < 0.6 || wide > 3) no('Those stairs are not a sensible size.'); const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
    if (!roomAt(L, cx, cy)) no('Stairs must be inside the home.'); if (plan.stairs.some((s) => cross(s, b))) no('There are already stairs there.');
    const s = { id: newId('s'), ...b, along, steps: Math.max(3, Math.round(long / 0.27)) }; if (a.up) s.start = along ? { x: cx, y: a.up === 'up' ? b.y2 : b.y1 } : { x: a.up === 'left' ? b.x2 : b.x1, y: cy }; plan.stairs.push(s); return { text: 'Added stairs', box: b };
  },
  // A whole staircase, flight by flight from the bottom step to the top one. Takes the place of what was there.
  set_stairs(plan, a, L = layoutOf(plan)) {
    const list = Array.isArray(a.flights) ? a.flights.slice(0, 4) : [], k = plan.mPerPx; if (!list.length) no('No flights were given.');
    const flights = list.map((f) => {
      if (!num(f?.x1, f?.y1, f?.x2, f?.y2) || !(f.up in FACING)) no('A flight has no place or direction.');
      const b = { x1: Math.min(f.x1, f.x2), x2: Math.max(f.x1, f.x2), y1: Math.min(f.y1, f.y2), y2: Math.max(f.y1, f.y2) }, along = f.up === 'up' || f.up === 'down' ? 1 : 0, long = (along ? b.y2 - b.y1 : b.x2 - b.x1) * k, wide = (along ? b.x2 - b.x1 : b.y2 - b.y1) * k;
      if (long < 0.4 || long > 8 || wide < 0.6 || wide > 3) no('Those stairs are not a sensible size.'); if (!roomAt(L, (b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2)) no('Stairs must be inside the home.');
      return { ...b, along, up: f.up, steps: Math.max(2, Math.min(24, Math.round(num(f.steps) && f.steps > 1 ? f.steps : long / 0.27))) };
    });
    const reach = 1.8 / k; flights.forEach((f, i) => { const g = flights[i + 1]; if (g && !cross(f, g, -reach)) no('The flights of the stairs do not join.'); if (flights.some((q, j) => j > i && cross(f, q, 0.2 / k))) no('Two flights lie on top of each other.'); });
    const f = flights[0], start = f.along ? { x: (f.x1 + f.x2) / 2, y: f.up === 'up' ? f.y2 : f.y1 } : { x: f.up === 'left' ? f.x2 : f.x1, y: (f.y1 + f.y2) / 2 }, box = { x1: Math.min(...flights.map((q) => q.x1)), y1: Math.min(...flights.map((q) => q.y1)), x2: Math.max(...flights.map((q) => q.x2)), y2: Math.max(...flights.map((q) => q.y2)) };
    const old = new Set(L.geo.stairs.filter((r) => r.some((q) => { const s = plan.stairs.find((v) => v.id === q.id); return s && flights.some((g) => cross(s, g, -0.5 / k)); })).flat().map((q) => q.id));
    plan.stairs = plan.stairs.filter((s) => !old.has(s.id)).concat(flights.map(({ up, ...q }) => ({ id: newId('s'), ...q, start: { ...start } }))); clearStairs(plan);
    return { text: old.size ? 'Corrected the stairs' : 'Added stairs', box };
  },
  add_area(plan, a) {
    if (!AREAS[a.kind]) no('That kind of area is not known.'); if (!num(a.x1, a.y1, a.x2, a.y2)) no('No place was given.'); const b = { x1: Math.min(a.x1, a.x2), x2: Math.max(a.x1, a.x2), y1: Math.min(a.y1, a.y2), y2: Math.max(a.y1, a.y2) }; if (Math.min(b.x2 - b.x1, b.y2 - b.y1) * plan.mPerPx < 0.5) no('That area is too small.');
    if (plan.areas.some((g) => g.kind === a.kind && cross(g, b))) no('That area is already there.'); plan.areas.push({ id: newId('g'), ...b, kind: a.kind, name: text(a.name) || AREAS[a.kind] }); return { text: `Added: ${(text(a.name) || AREAS[a.kind]).toLowerCase()}`, box: b };
  },
  // A piece where the drawing shows it, or where it fits best in a room.
  add_piece(plan, a) {
    if (!PIECES[a.kind]) no('That piece of furniture is not known.'); own(plan); const L = layoutOf(plan), k = plan.mPerPx, [label, w0, d0, h] = PIECES[a.kind], outside = ['tree', 'bush', 'bench', 'car'].includes(a.kind);
    if (!num(a.x, a.y)) { const r = wanted(L, a), had = L.geo.furniture.map((f) => ({ ...f, room: r.id })), f = furnish(L.geo, L, [r.id], had.filter((q) => { const [ix, iz] = SIDES[q.side], c = L.geo.toPlan(q.x + (ix * q.d) / 2, q.z + (iz * q.d) / 2); return roomAt(L, c.x, c.y)?.id === r.id; }), [[a.kind, w0, d0, h, +(w0 * 0.75).toFixed(2)]])[0] ?? no(`There is no room for a ${label.toLowerCase()} in ${r.name}.`), q = toPiece(L.geo, f); plan.furniture.push(q); return { text: `Added to ${r.name}: ${label.toLowerCase()}`, box: pieceBox(q, k) }; }
    const w = clamp(num(a.width) && a.width > 0 ? a.width : w0, w0 * 0.6, w0 * 1.7), d = clamp(num(a.depth) && a.depth > 0 ? a.depth : d0, d0 * 0.6, d0 * 1.6), r = roomAt(L, a.x, a.y); if (!r && !outside) no('Furniture must be inside a room.');
    // Without a stated direction, its back goes to the nearest wall.
    let side = FACING[a.facing]; if (side === undefined) { const hit = nearestOnWalls(plan.walls, a.x, a.y), v = hit?.wall; side = !v ? 0 : flat(v) ? (a.y > (v.y1 + v.y2) / 2 ? 0 : 2) : a.x > (v.x1 + v.x2) / 2 ? 1 : 3; }
    const [ix, iz] = SIDES[side], f = { id: newId('f'), kind: a.kind, w, d, h, side, x: a.x - (ix * d) / 2 / k, y: a.y - (iz * d) / 2 / k };
    if (!outside) { // slide it off the walls it overlaps
      const t = L.geo.walls; for (let n = 0; n < 3; n++) { const b = pieceBox(f, k); let moved = false; for (const v of plan.walls) { const half = v.t / 2, q = { x1: Math.min(v.x1, v.x2) - (flat(v) ? 0 : half), x2: Math.max(v.x1, v.x2) + (flat(v) ? 0 : half), y1: Math.min(v.y1, v.y2) - (flat(v) ? half : 0), y2: Math.max(v.y1, v.y2) + (flat(v) ? half : 0) }; if (!cross(b, q, 0.02 / k)) continue; if (flat(v)) f.y += a.y > (v.y1 + v.y2) / 2 ? q.y2 - b.y1 : q.y1 - b.y2; else f.x += a.x > (v.x1 + v.x2) / 2 ? q.x2 - b.x1 : q.x1 - b.x2; moved = true; break; } if (!moved) break; if (n === 2 && t) no(`The ${label.toLowerCase()} does not fit there.`); }
      const b = pieceBox(f, k); for (const [x, y] of [[b.x1, b.y1], [b.x2, b.y1], [b.x1, b.y2], [b.x2, b.y2]]) { const q = roomAt(L, x + ((a.x > x ? 1 : -1) * 0.1) / k, y + ((a.y > y ? 1 : -1) * 0.1) / k); if (q?.id !== r.id) no(`The ${label.toLowerCase()} does not fit there.`); }
      if (plan.stairs.some((s) => cross(s, b, 0.05 / k))) no('Stairs are in the way.');
    }
    const b = pieceBox(f, k), mine = plan.furniture.filter((q) => q.kind !== 'rug' && a.kind !== 'rug' && cross(pieceBox(q, k), b, 0.08 / k)); if (mine.some((q) => q.kind === a.kind && q.drawn)) no('That piece is already there.');
    // What the drawing shows replaces what was arranged automatically.
    const one = ['sofa', 'bed', 'counter', 'fridge', 'toilet', 'basin', 'shower', 'bath', 'diningTable', 'tv'].includes(a.kind) ? plan.furniture.find((q) => q.kind === a.kind && !q.drawn && roomAt(L, (pieceBox(q, k).x1 + pieceBox(q, k).x2) / 2, (pieceBox(q, k).y1 + pieceBox(q, k).y2) / 2)?.id === r?.id) : null;
    if (mine.some((q) => q.drawn)) no('Another piece is in the way.'); plan.furniture = plan.furniture.filter((q) => !mine.includes(q) && q !== one).concat({ ...f, drawn: true }); return { text: `Placed as drawn: ${label.toLowerCase()}`, box: b };
  },
  set_size(plan, a) { const b = outerSize(plan) ?? no('There are no walls yet.'), k = [num(a.width) && a.width > 0 && a.width / b.w, num(a.depth) && a.depth > 0 && a.depth / b.h].filter(Boolean); if (!k.length) no('No size was given.'); if (Math.max(...k) / Math.min(...k) > 1.12) no('The two sizes do not agree.'); const s = k.reduce((x, y) => x + y) / k.length, long = Math.max(b.w, b.h) * s; if (long < 3 || long > 200) no('That size is not sensible for a home.'); plan.mPerPx = s; plan.scaleSet = true; return { text: `Set the real size: ${(b.w * s).toFixed(1)} by ${(b.h * s).toFixed(1)} m`, box: null }; },
  // Moves the wall that costs the other rooms least.
  resize_room(plan, a, L = layoutOf(plan), ground = true) {
    const r = wanted(L, a), goal = num(a.area) && a.area > 0 ? a.area : r.area * clamp(num(a.factor) ? a.factor : 1.3, 0.4, 2.5), k = plan.mPerPx; let best = null; if (Math.abs(goal / r.area - 1) < 0.03) no(`${r.name} is already that size.`);
    pinNames(plan, L); const before = sums(L), key = plan.rooms.find((q) => q.id === r.labelId).id;
    for (const s of sidesOf(plan, L, r)) for (const cut of [1, 0.7, 0.45]) {
      const wide = (s.h ? s.box.x2 - s.box.x1 : s.box.y2 - s.box.y1) * k, by = clamp(((goal - r.area) * cut) / wide, -5, 5), next = copy(plan); if (Math.abs(by) < 0.15) continue;
      try { pushWall(next, next.walls[s.wall], s.from, s.to, (by * s.dir) / k); } catch (e) { if (e instanceof Refused) continue; throw e; }
      const N = layoutOf(next), after = sums(N), me = after.get(key); if (!me || N.rooms.length !== L.rooms.length) continue; let cost = Math.abs(me.area - goal) * 2, ok = Math.sign(me.area - r.area) === Math.sign(goal - r.area), outward = 0;
      for (const [id, q] of before) { const n = after.get(id); if (!n) { ok = false; break; } if (id === key) continue; const lost = q.area - n.area; if (lost > 0.1) { if (n.area < (LEAST[q.type] ?? 4)) ok = false; cost += lost * 0.6 + (['bathroom', 'hallway', 'storage'].includes(q.type) ? lost * 3 : 0); } }
      outward = N.rooms.reduce((t, q) => t + q.area, 0) - L.rooms.reduce((t, q) => t + q.area, 0); if (outward > 0.3 && !ground) ok = false; if (outward > 0.3) cost += 1; if (plan.areas.some((g) => g.kind !== 'garden' && outward > 0.3 && cross(g, boxOf(N, me)))) ok = false; if (plan.stairs.some((q) => { const hit = next.walls.some((v) => { const w = { x1: Math.min(v.x1, v.x2) - 1, x2: Math.max(v.x1, v.x2) + 1, y1: Math.min(v.y1, v.y2) - 1, y2: Math.max(v.y1, v.y2) + 1 }; return cross(q, w, v.t); }), was = plan.walls.some((v) => cross(q, { x1: Math.min(v.x1, v.x2) - 1, x2: Math.max(v.x1, v.x2) + 1, y1: Math.min(v.y1, v.y2) - 1, y2: Math.max(v.y1, v.y2) + 1 }, v.t)); return hit && !was; })) ok = false;
      if (ok && (!best || cost < best.cost)) best = { cost, next, N, me, outward, lost: [...before].filter(([id, q]) => id !== key && q.area - after.get(id).area > 0.1).map(([id, q]) => ({ id, name: q.name })) };
    }
    if (!best) no(`${r.name} cannot be made ${goal > r.area ? 'bigger' : 'smaller'} without spoiling another room.`);
    Object.assign(plan, best.next); pinNames(plan, best.N); if (plan.furniture) for (const id of [key, ...best.lost.map((q) => q.id)]) { const N = layoutOf(plan), q = N.rooms.find((v) => v.labelId === id); if (q) refurnish(plan, q, N); }
    return { text: `${r.name} is now ${areaText(best.me.area)} (was ${areaText(r.area)})${best.lost.length ? `. Space came from ${best.lost.map((q) => q.name).join(' and ')}` : best.outward > 0.3 ? '. The house was extended' : ''}`, box: boxOf(best.N, best.me) };
  },
  // A new room beside another: built on where there is open ground, or else taken from the room itself.
  add_room(plan, a, L = layoutOf(plan), ground = true) {
    const type = ROOM_TYPES[a.type] ? a.type : 'other', r = wanted(L, { ...a, room: a.beside ?? a.room }), k = plan.mPerPx, t = thick(plan); pinNames(plan, L);
    const count = L.rooms.filter((q) => q.type === type).length, name = text(a.name) || `${type === 'other' ? 'Room' : ROOM_TYPES[type].replace(' or storage', '')}${count ? ` ${count + 1}` : ''}`, [long, deep] = { bathroom: [2.4, 1.8], storage: [1.8, 1.4], bedroom: [3.8, 3.4], kitchen: [3.4, 3], office: [3, 2.8], dining: [3.4, 3], living: [5, 4] }[type] ?? [3, 3], tries = [];
    for (const s of sidesOf(plan, L, r)) {
      const [p, q] = s.h ? ['x', 'y'] : ['y', 'x'], side = s.to - s.from, w = plan.walls[s.wall], line = w[`${q}1`], W = Math.min(side, long / k);
      for (const inside of ground ? [false, true] : [true]) for (const [end, u] of [[0, s.from + t / 2], [1, s.to - t / 2 - W]]) {
        const D = inside ? Math.min(deep / k, ((s.h ? s.box.y2 - s.box.y1 : s.box.x2 - s.box.x1) * 0.5)) : deep / k, far = line + s.dir * (inside ? -1 : 1) * D, next = copy(plan), put = (x1, y1, x2, y2) => next.walls.push(s.h ? { id: newId('w'), t, x1, y1, x2, y2 } : { id: newId('w'), t, x1: y1, y1: x1, x2: y2, y2: x2 });
        const b = s.h ? { x1: u, x2: u + W, y1: Math.min(line, far), y2: Math.max(line, far) } : { y1: u, y2: u + W, x1: Math.min(line, far), x2: Math.max(line, far) };
        if (!inside && [0.15, 0.5, 0.85].some((i) => [0.15, 0.5, 0.85].some((j) => roomAt(L, b.x1 + (b.x2 - b.x1) * i, b.y1 + (b.y2 - b.y1) * j)))) continue; // that side is another room
        if (!inside && (plan.walls.some((v) => v !== w && cross({ x1: Math.min(v.x1, v.x2) - t / 2, x2: Math.max(v.x1, v.x2) + t / 2, y1: Math.min(v.y1, v.y2) - t / 2, y2: Math.max(v.y1, v.y2) + t / 2 }, b, t * 1.1)) || plan.areas.some((g) => g.kind !== 'garden' && cross(g, b, t)) || plan.stairs.some((g) => cross(g, b, t)))) continue;
        if (inside && (plan.stairs.some((g) => cross(g, b)) || r.area - (W * D * k * k) < (LEAST[r.type] ?? 4) || plan.openings.some((o) => o.type !== 'window' && cross(openingBox(plan, o), b, t)))) continue;
        put(u, line, u, far); put(u + W, line, u + W, far); put(u, far, u + W, far); const doorLine = inside ? far : line, dw = type === 'bathroom' || type === 'storage' ? 0.8 : 0.9, mid = u + W / 2, at = (x, y) => (s.h ? { x, y } : { x: y, y: x });
        next.openings = next.openings.filter((o) => { if (o.wall !== w.id || inside) return true; const c = openingBox(next, o), v = (c[`${p}1`] + c[`${p}2`]) / 2; return !(v > u - o.width / 2 && v < u + W + o.width / 2 && o.type === 'window'); }); // no window onto the new room
        try { addOpening(next, { type: 'door', ...at(mid, doorLine), width: dw }, 0.3); if (!inside || ground) addOpening(next, { type: 'window', ...at(mid, inside ? line : far), width: type === 'bathroom' ? 0.6 : 1.2 }, 0.3); } catch (e) { if (!(e instanceof Refused)) throw e; if (!next.openings.some((o) => o.id.startsWith('on') && !plan.openings.some((v) => v.id === o.id) && o.type === 'door')) continue; }
        const c = at(mid, (line + far) / 2); next.rooms.push({ id: newId('r'), ...c, name, type }); const N = layoutOf(next), made = roomAt(N, c.x, c.y); if (!made || made.name !== name || N.rooms.length !== L.rooms.length + 1 || made.area < (type === 'bathroom' ? 2 : type === 'storage' ? 1 : 4) || N.rooms.some((v) => !v.doors && L.rooms.find((o) => o.labelId === v.labelId)?.doors)) continue;
        tries.push({ next, made, N, cost: (inside ? 5 : 0) + end * 0.1 - made.area * 0.05 + (inside ? 0 : Math.max(0, (outerSize(next).w * outerSize(next).h) / (outerSize(plan).w * outerSize(plan).h) - 1) * 6), inside });
      }
    }
    const best = tries.sort((p, q) => p.cost - q.cost)[0] ?? no(`There is no space for a ${name.toLowerCase()} beside ${r.name}.`); Object.assign(plan, best.next); pinNames(plan);
    if (plan.furniture) { const N = layoutOf(plan), m = N.rooms.find((q) => q.name === name), o = N.rooms.find((q) => q.labelId === r.labelId); if (o && best.inside) refurnish(plan, o, N); if (m) refurnish(plan, m, N); } return { text: `Added ${name}, ${areaText(best.made.area)}, ${best.inside ? `taken from ${r.name}` : `built on beside ${r.name}`}`, box: boxOf(best.N, best.made) };
  },
};
export const ACTIONS = Object.keys(DO);

// Runs actions one by one on copies. keep(plan, before) may refuse one that makes the plan worse.
// Returns { plan, done: [{ action, text, box }], refused: [{ action, why }] }.
export async function run(plan, actions, { keep = null, ground = true, pause = null, most = 60 } = {}) {
  const done = [], refused = []; let now = plan; const named = new Set((Array.isArray(actions) ? actions : []).map((a) => /^(.+)\/\d+$/.exec(a?.id ?? '')?.[1]).filter(Boolean)); if (named.size) { now = copy(plan); divide(now, named); }
  for (const action of (Array.isArray(actions) ? actions : []).slice(0, most)) {
    const work = Object.hasOwn(DO, action?.do ?? '') ? DO[action.do] : null; if (!work) { refused.push({ action, why: 'That kind of change is not allowed.' }); continue; }
    try { const next = copy(now), r = work(next, action, undefined, ground); if (keep) { const why = keep(next, now, action); if (why) no(why); } now = next; done.push({ action, ...r }); }
    catch (e) { if (!(e instanceof Refused)) { console.warn('An AI change failed', action, e); } refused.push({ action, why: e instanceof Refused ? e.message : 'It did not fit this plan.' }); }
    if (pause) await pause();
  }
  return { plan: now, done, refused };
}

// Positions from the AI are in thousandths of the picture; from the chat, in metres from the top left corner of the home.
export function placeIn(actions, { x, y, kx, ky, k }) {
  const X = (v) => (typeof v === 'number' ? x + v * kx : v), Y = (v) => (typeof v === 'number' ? y + v * ky : v);
  return (Array.isArray(actions) ? actions : []).filter((a) => a && typeof a === 'object').map((a) => { const b = {}; for (const [n, v] of Object.entries(a)) { if (v === null || v === undefined || v === '') continue; b[n] = n === 'flights' && Array.isArray(v) ? v.filter((f) => f && typeof f === 'object').map((f) => ({ ...f, x1: X(f.x1), x2: X(f.x2), y1: Y(f.y1), y2: Y(f.y2) })) : ['x', 'x1', 'x2'].includes(n) ? X(v) : ['y', 'y1', 'y2'].includes(n) ? Y(v) : v; } if (k && b.do !== 'set_size') for (const n of ['width', 'depth']) if (typeof b[n] === 'number') b[n] *= k; return b; });
}
// The plan in words for the AI, in the same units it answers in.
export function describe(plan, pieces, { x, y, kx, ky }, digits = 0) {
  const L = layoutOf(plan), X = (v) => +((v - x) / kx).toFixed(digits), Y = (v) => +((v - y) / ky).toFixed(digits), k = plan.mPerPx;
  return {
    rooms: L.rooms.map((r) => { const b = boxOf(L, r), p = L.geo.toPlan(r.x, r.z); return { name: r.name, type: r.type, guessed: r.guessed || undefined, areaM2: +r.area.toFixed(1), x: X(p.x), y: Y(p.y), box: [X(b.x1), Y(b.y1), X(b.x2), Y(b.y2)], doors: r.doors, windows: r.windows }; }),
    walls: plan.walls.flatMap((w) => piecesOf(plan, w).map((r, i, all) => { const q = stretch(w, r); return [all.length > 1 ? `${w.id}/${i}` : w.id, X(q.x1), Y(q.y1), X(q.x2), Y(q.y2)]; })), openings: plan.openings.map((o) => { const b = openingBox(plan, o); return [o.id, o.type, X((b.x1 + b.x2) / 2), Y((b.y1 + b.y2) / 2), +(o.width * k).toFixed(2)]; }),
    stairs: L.geo.stairs.flatMap((run) => run.map((f, i) => { const s = plan.stairs.find((q) => q.id === f.id); return [s.id, X(s.x1), Y(s.y1), X(s.x2), Y(s.y2), f.along ? (f.up > 0 ? 'down' : 'up') : f.up > 0 ? 'right' : 'left', i + 1]; })), areas: plan.areas.map((g) => [g.id, g.kind, X(g.x1), Y(g.y1), X(g.x2), Y(g.y2)]),
    furniture: (pieces ?? []).map((f) => { const b = pieceBox(f, k); return [f.id, f.kind, X((b.x1 + b.x2) / 2), Y((b.y1 + b.y2) / 2)]; }),
  };
}
export const pictureFrame = (image) => ({ x: 0, y: 0, kx: image.width / 1000, ky: image.height / 1000 });
export const metreFrame = (plan) => { const b = planBounds(plan) ?? { x1: 0, y1: 0 }; return { x: b.x1, y: b.y1, kx: 1 / plan.mPerPx, ky: 1 / plan.mPerPx }; };

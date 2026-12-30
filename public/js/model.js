// The plan (in image pixels plus a scale), and everything derived from it in metres.
import { median, TREAD } from './detect.js';

export const ROOM_TYPES = {
  living: 'Living room', open: 'Living, dining and kitchen', bedroom: 'Bedroom', kitchen: 'Kitchen', dining: 'Dining room', bathroom: 'Bathroom',
  office: 'Office', hallway: 'Hallway', storage: 'Closet or storage', outdoor: 'Balcony or patio', garage: 'Garage', void: 'Open to below', other: 'Room',
};
// What a room's floor is made of until the user chooses.
export const USUAL_FLOORS = { bathroom: 'tile', kitchen: 'tile', outdoor: 'deck', storage: 'plain', garage: 'plain' };
export const HEIGHTS = { wall: 2.7, doorTop: 2.1, sill: 0.9, windowTop: 2.1 };
export const CELL = 0.08;

let counter = 0;
export const newId = (p) => `${p}n${Date.now().toString(36)}${counter++}`;
// splits: lines that part one open space into rooms without a wall. furniture: null until the user moves something.
export const emptyPlan = () => ({ walls: [], openings: [], stairs: [], areas: [], rooms: [], splits: [], furniture: null, wallHeight: HEIGHTS.wall, mPerPx: 0.02, scaleSet: false });
export const AREAS = { patio: 'Porch or deck', garden: 'Lawn', paved: 'Stone patio', driveway: 'Driveway', path: 'Path', pool: 'Swimming pool', void: 'Open to below' };
export const FLOORINGS = { oak: 'Oak', walnut: 'Walnut', stone: 'Stone', tile: 'Tile', marble: 'Marble', carpet: 'Carpet', concrete: 'Concrete' };
export const wallLength = (w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);

export function planBounds(plan) {
  const xs = plan.walls.flatMap((w) => [w.x1, w.x2]), ys = plan.walls.flatMap((w) => [w.y1, w.y2]);
  return xs.length ? { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) } : null;
}

// Outside face to outside face, which is how plans are normally dimensioned.
export function outerSize(plan) {
  const b = planBounds(plan); if (!b) return null;
  const half = (test) => Math.max(0, ...plan.walls.filter(test).map((w) => w.t / 2));
  return {
    w: b.x2 - b.x1 + half((w) => Math.min(w.x1, w.x2) < b.x1 + 1) + half((w) => Math.max(w.x1, w.x2) > b.x2 - 1),
    h: b.y2 - b.y1 + half((w) => Math.min(w.y1, w.y2) < b.y1 + 1) + half((w) => Math.max(w.y1, w.y2) > b.y2 - 1),
  };
}

// Until the user gives a real measurement, assume a typical door is 0.9 m wide. Where no door swings are drawn, a gap may be
// anything, so the depth of the stair treads is a better guide.
export function guessScale(plan) {
  const b = planBounds(plan); if (!b) return 0.02;
  const size = Math.max(b.x2 - b.x1, b.y2 - b.y1, 1);
  const doors = plan.openings.filter((o) => o.type === 'door'), swings = doors.filter((o) => o.hinge !== undefined), door = median((swings.length ? swings : doors).map((o) => o.width));
  const tread = swings.length ? 0 : median((plan.stairs ?? []).filter((s) => !s.out).map((s) => (s.along ? s.y2 - s.y1 : s.x2 - s.x1) / s.steps));
  const m = tread ? TREAD / tread : door ? 0.9 / door : 12 / size;
  return Math.min(40 / size, Math.max(4 / size, m));
}

export function nearestOnWalls(walls, x, y) {
  let best = null;
  for (const w of walls) {
    const L = wallLength(w); if (!L) continue;
    const u = Math.max(0, Math.min(1, ((x - w.x1) * (w.x2 - w.x1) + (y - w.y1) * (w.y2 - w.y1)) / (L * L)));
    const d = Math.hypot(x - (w.x1 + u * (w.x2 - w.x1)), y - (w.y1 + u * (w.y2 - w.y1)));
    if (!best || d < best.d) best = { wall: w, pos: u * L, d };
  }
  return best;
}

// Rooms worth a label and a button in 3D.
export const bigEnough = (r) => r.type !== 'void' && r.area >= (r.type === 'bathroom' ? 1.5 : 3);
// Moves a door or window to the point (x, y): along its own wall, or onto another wall that is clearly nearer.
export function moveOpening(plan, o, x, y, margin = 0) {
  const own = nearestOnWalls(plan.walls.filter((w) => w.id === o.wall), x, y), best = nearestOnWalls(plan.walls.filter((w) => wallLength(w) >= o.width), x, y);
  const to = best && (!own || best.d < own.d - margin) ? best : own; if (!to) return;
  const L = wallLength(to.wall), half = Math.min(o.width, L) / 2;
  o.wall = to.wall.id; o.pos = Math.max(half, Math.min(L - half, to.pos));
}
// Drags one end (1 or 2) of a door or window to a place on its wall; the other end stays.
export function resizeOpening(o, end, at, length, least) {
  const a = o.pos - o.width / 2, b = o.pos + o.width / 2, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const p = end === 1 ? clamp(at, 0, b - least) : a, q = end === 2 ? clamp(at, a + least, length) : b;
  o.pos = (p + q) / 2; o.width = q - p;
}

// Sorts flights of stairs into runs that join, in climbing order. Each flight gets `up` (1 if it rises
// towards x2/y2, else -1). A run starts at its `start` point if it has one (printed UP), else at its freest end.
export function climbs(stairs) {
  const ends = (f) => (f.along ? [[(f.x1 + f.x2) / 2, f.y1], [(f.x1 + f.x2) / 2, f.y2]] : [[f.x1, (f.y1 + f.y2) / 2], [f.x2, (f.y1 + f.y2) / 2]]);
  const tread = (f) => (f.along ? f.y2 - f.y1 : f.x2 - f.x1) / f.steps, dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  // Stairs that arrive from below and stairs that go on up can stand close together; they are two staircases if they start at different places.
  const apart = (p, q) => Boolean(p.down) !== Boolean(q.down) && p.start && q.start && dist([p.start.x, p.start.y], [q.start.x, q.start.y]) > 1e-6;
  const joins = (p, q) => { if (apart(p, q)) return false; const m = Math.max(tread(p), tread(q)) * 5; return p.x1 - m < q.x2 && q.x1 - m < p.x2 && p.y1 - m < q.y2 && q.y1 - m < p.y2; };
  const left = [...stairs], runs = [];
  while (left.length) {
    const group = [left.shift()];
    for (let i = 0; i < group.length; i++) for (let j = left.length - 1; j >= 0; j--) if (joins(group[i], left[j])) group.push(...left.splice(j, 1));
    const said = group.find((f) => f.start)?.start; let best = null;
    for (const f of group) ends(f).forEach((p, e) => {
      const score = said ? -dist(p, [said.x, said.y]) : Math.min(Infinity, ...group.filter((q) => q !== f).flatMap((q) => ends(q).map((r) => dist(p, r))));
      if (!best || score > best.score) best = { f, e, score };
    });
    const run = []; let { f, e } = best;
    for (const rest = new Set(group); ;) {
      rest.delete(f); run.push({ ...f, up: e ? -1 : 1 }); if (!rest.size) break;
      const top = ends(f)[1 - e]; let next = null;
      for (const q of rest) ends(q).forEach((p, i) => { const d = dist(p, top); if (!next || d < next.d) next = { f: q, e: i, d }; });
      ({ f, e } = next);
    }
    runs.push(run);
  }
  return runs;
}
// Makes the stairs rise from their other end.
export function turnStairs(plan, id) {
  const own = plan.stairs.find((s) => s.id === id); if (own?.out) { own.up = -own.up; return; }
  const run = climbs(plan.stairs.filter((s) => !s.out)).find((r) => r.some((f) => f.id === id)); if (!run) return;
  const f = run.at(-1), start = f.along ? { x: (f.x1 + f.x2) / 2, y: f.up > 0 ? f.y2 : f.y1 } : { x: f.up > 0 ? f.x2 : f.x1, y: (f.y1 + f.y2) / 2 };
  for (const s of plan.stairs) if (run.some((q) => q.id === s.id)) { s.start = start; delete s.down; }
}

// Combines the on-device geometry with what the AI read. Measured walls are more
// precise than AI coordinates, so the AI's walls are used only when detection failed.
export function mergeAi(local, ai, W, H) {
  const sx = W / 1000, sy = H / 1000, ok = (...n) => n.every(Number.isFinite);
  let plan = local, source = 'device';
  if (findRooms(toMetres(local)).rooms.length < 2) {
    const walls = (ai.walls ?? []).filter((w) => ok(w.x1, w.y1, w.x2, w.y2))
      .map((w, i) => ({ id: `a${i}`, x1: w.x1 * sx, y1: w.y1 * sy, x2: w.x2 * sx, y2: w.y2 * sy, t: Math.max(W, H) * 0.01 }))
      .filter((w) => wallLength(w) > 2);
    if (walls.length >= 3) {
      plan = { ...emptyPlan(), walls }; source = 'ai';
      (ai.openings ?? []).filter((o) => ok(o.x, o.y, o.width)).forEach((o, i) => {
        const hit = nearestOnWalls(walls, o.x * sx, o.y * sy);
        if (!hit || hit.d > Math.max(W, H) * 0.04) return;
        const horizontal = Math.abs(hit.wall.x2 - hit.wall.x1) >= Math.abs(hit.wall.y2 - hit.wall.y1);
        plan.openings.push({ id: `ao${i}`, wall: hit.wall.id, type: ['door', 'window'].includes(o.type) ? o.type : 'opening', pos: hit.pos, width: o.width * (horizontal ? sx : sy) });
      });
      plan.mPerPx = guessScale(plan);
    }
  }
  const size = outerSize(plan);
  const scales = size ? [ai.overallWidthMetres / size.w, ai.overallHeightMetres / size.h].filter((n) => Number.isFinite(n) && n > 0) : [];
  let scaleRead = false;
  // Two readings that disagree mean the AI misread one, so neither is trusted.
  if (scales.length && Math.max(...scales) / Math.min(...scales) < 1.12) { plan.mPerPx = scales.reduce((s, n) => s + n) / scales.length; scaleRead = true; }
  plan.rooms = (ai.rooms ?? []).filter((r) => ok(r.x, r.y)).map((r, i) => ({
    id: `r${i}`, x: r.x * sx, y: r.y * sy, type: ROOM_TYPES[r.type] ? r.type : 'other', name: String(r.name || ROOM_TYPES[r.type] || 'Room').slice(0, 40),
  }));
  return { plan, source, scaleRead };
}

export function toMetres(plan) {
  const b = planBounds(plan) ?? { x1: 0, y1: 0, x2: 1, y2: 1 }, k = plan.mPerPx, pad = 1;
  const X = (x) => (x - b.x1) * k + pad, Z = (y) => (y - b.y1) * k + pad;
  const walls = plan.walls.filter((w) => wallLength(w) * k > 0.05).map((w) => {
    const len = wallLength(w) * k;
    const openings = plan.openings.filter((o) => o.wall === w.id).map((o) => {
      const width = Math.min(o.width * k, len), c = Math.min(len - width / 2, Math.max(width / 2, o.pos * k));
      return { id: o.id, type: o.type, hinge: o.hinge, side: o.side, a: c - width / 2, b: c + width / 2 };
    }).sort((p, q) => p.a - q.a);
    return { id: w.id, x1: X(w.x1), z1: Z(w.y1), x2: X(w.x2), z2: Z(w.y2), len, t: Math.min(0.4, Math.max(0.1, w.t * k)), openings };
  });
  return {
    walls, width: (b.x2 - b.x1) * k + 2 * pad, depth: (b.y2 - b.y1) * k + 2 * pad,
    labels: plan.rooms.map((r) => ({ ...r, x: X(r.x), z: Z(r.y) })),
    height: Math.min(6, Math.max(2.3, plan.wallHeight || HEIGHTS.wall)),
    stairs: climbs((plan.stairs ?? []).filter((s) => !s.out)).map((run) => run.map((f) => ({ ...f, x1: X(f.x1), x2: X(f.x2), z1: Z(f.y1), z2: Z(f.y2) }))),
    outside: (plan.stairs ?? []).filter((s) => s.out).map((f) => ({ ...f, x1: X(f.x1), x2: X(f.x2), z1: Z(f.y1), z2: Z(f.y2) })),
    splits: (plan.splits ?? []).map((l) => ({ id: l.id, x1: X(l.x1), z1: Z(l.y1), x2: X(l.x2), z2: Z(l.y2), len: wallLength(l) * k, t: CELL })).filter((l) => l.len > 0.1),
    furniture: plan.furniture ? plan.furniture.map((f) => ({ ...f, x: X(f.x), z: Z(f.y) })) : null,
    areas: (plan.areas ?? []).map((g) => ({ ...g, x1: X(g.x1), x2: X(g.x2), z1: Z(g.y1), z2: Z(g.y2) })),
    printedSizes: Boolean(plan.printedSizes), drawn: Boolean(plan.drawn), fromPlan: (x, y) => ({ x: X(x), z: Z(y) }),
    toPlan: (x, z) => ({ x: (x - pad) / k + b.x1, y: (z - pad) / k + b.y1 }),
  };
}

export function eachCellNear(grid, w, a, b, half, fn) {
  const dx = (w.x2 - w.x1) / w.len, dz = (w.z2 - w.z1) / w.len;
  const p = [w.x1 + dx * a, w.z1 + dz * a], q = [w.x1 + dx * b, w.z1 + dz * b];
  const c = (n, m) => Math.max(0, Math.min(m - 1, Math.floor(n / CELL)));
  for (let j = c(Math.min(p[1], q[1]) - half, grid.rows); j <= c(Math.max(p[1], q[1]) + half, grid.rows); j++) {
    for (let i = c(Math.min(p[0], q[0]) - half, grid.cols); i <= c(Math.max(p[0], q[0]) + half, grid.cols); i++) {
      const x = (i + 0.5) * CELL - w.x1, z = (j + 0.5) * CELL - w.z1;
      const along = x * dx + z * dz, off = Math.abs(x * -dz + z * dx);
      if (along >= a - 1e-6 && along <= b + 1e-6 && off <= half) fn(j * grid.cols + i, i, j);
    }
  }
}

// Fills the plan on a grid: -1 wall, 0 outside, 1..n rooms.
export function findRooms(geo) {
  const cols = Math.ceil(geo.width / CELL), rows = Math.ceil(geo.depth / CELL);
  const grid = { cols, rows, cells: new Int16Array(cols * rows).fill(-2) };
  for (const w of geo.walls) {
    const half = Math.max(w.t / 2, CELL * 0.75);
    eachCellNear(grid, w, -w.t / 2, w.len + w.t / 2, half, (k) => { grid.cells[k] = -1; });
  }
  // A split parts the space like a wall while rooms are found, and then belongs to the room beside it.
  const parted = []; for (const l of geo.splits ?? []) eachCellNear(grid, l, 0, l.len, CELL * 0.75, (k) => { if (grid.cells[k] === -2) { grid.cells[k] = -3; parted.push(k); } });
  const flood = (start, id) => {
    const stack = [start], found = []; grid.cells[start] = id;
    while (stack.length) {
      const k = stack.pop(), i = k % cols; found.push(k);
      for (const n of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols]) {
        if (n >= 0 && n < grid.cells.length && grid.cells[n] === -2) { grid.cells[n] = id; stack.push(n); }
      }
    }
    return found;
  };
  flood(0, 0);
  const rooms = [];
  for (let k = 0; k < grid.cells.length; k++) {
    if (grid.cells[k] !== -2) continue;
    const id = rooms.length + 1, cells = flood(k, id), area = cells.length * CELL * CELL;
    if (area < 0.8) { cells.forEach((c) => { grid.cells[c] = -1; }); continue; }
    rooms.push({ id, cells, area });
  }
  for (let left = parted; left.length;) {
    const next = left.filter((k) => { const id = [k - 1, k + 1, k - cols, k + cols].map((n) => grid.cells[n]).find((v) => v >= 0); if (id === undefined) return true; grid.cells[k] = -4 - id; return false; });
    for (const k of left) if (grid.cells[k] <= -4) { const id = -4 - grid.cells[k]; grid.cells[k] = id; if (id) { const r = rooms[id - 1]; r.cells.push(k); r.area += CELL * CELL; } }
    if (next.length === left.length) { next.forEach((k) => { grid.cells[k] = -1; }); break; } left = next;
  }
  for (const r of rooms) {
    // Rooms that were joined into one space have several names. In a home from the chat the largest of them names it, not the small hall.
    const inside = geo.labels.filter((l) => grid.cells[Math.floor(l.z / CELL) * cols + Math.floor(l.x / CELL)] === r.id), label = inside.length > 1 && inside.every((l) => l.own) ? inside.reduce((p, q) => (q.own > p.own ? q : p)) : inside[0];
    Object.assign(r, { type: label?.type, name: label?.name, sized: label?.sized, guessed: label?.guessed && label.name ? true : undefined, floor: label?.floor, wall: label?.wall, doors: 0, windows: 0, next: new Set(), wide: false, labelId: label?.id }, middle(grid, r));
  }
  for (const w of geo.walls) for (const o of w.openings) {
    const near = new Set(), d = w.t / 2 + CELL * 2, m = (o.a + o.b) / 2 / w.len, x = w.x1 + (w.x2 - w.x1) * m, z = w.z1 + (w.z2 - w.z1) * m, nx = -(w.z2 - w.z1) / w.len, nz = (w.x2 - w.x1) / w.len;
    for (const s of [-1, 1]) near.add(grid.cells[Math.floor((z + nz * d * s) / CELL) * cols + Math.floor((x + nx * d * s) / CELL)]);
    const sides = [...near].filter((id) => id > 0).map((id) => rooms[id - 1]);
    for (const r of sides) {
      r[o.type === 'window' ? 'windows' : 'doors']++;
      if (o.type !== 'window') for (const q of sides) if (q !== r) { r.next.add(q); if (o.type === 'opening' && o.b - o.a > 2) r.wide = true; }
    }
  }
  for (const f of (geo.stairs ?? []).flat()) { const r = rooms[grid.cells[Math.floor((f.z1 + f.z2) / 2 / CELL) * cols + Math.floor((f.x1 + f.x2) / 2 / CELL)] - 1]; if (r) r.stairs = true; }
  guessTypes(rooms, geo.printedSizes);
  return { grid, rooms };
}

// The cell furthest from any wall: a safe place for a label or a visitor.
function middle(grid, room) {
  const dist = new Map(room.cells.map((k) => [k, 0]));
  let ring = room.cells.filter((k) => [k - 1, k + 1, k - grid.cols, k + grid.cols].some((n) => !dist.has(n)));
  const seen = new Set(ring); let best = ring;
  while (ring.length) {
    best = ring; const next = [];
    for (const k of ring) for (const n of [k - 1, k + 1, k - grid.cols, k + grid.cols]) if (dist.has(n) && !seen.has(n)) { seen.add(n); next.push(n); }
    ring = next;
  }
  const k = best[Math.floor(best.length / 2)];
  return { x: ((k % grid.cols) + 0.5) * CELL, z: (Math.floor(k / grid.cols) + 0.5) * CELL };
}

// Without room names, guess from size, doors and which rooms have printed sizes. The user can change any of them.
function guessTypes(rooms, printedSizes) {
  const open = rooms.filter((r) => !r.type).sort((a, b) => b.area - a.area);
  const has = (...t) => rooms.some((r) => t.includes(r.type)), total = rooms.reduce((s, r) => s + r.area, 0);
  // With stairs, a bedroom and no living space named, this is a bedroom floor.
  const asleep = rooms.some((r) => r.stairs) && has('bedroom') && !has('living', 'open', 'kitchen', 'dining', 'garage');
  open.forEach((r, i) => {
    r.guessed = true;
    if (r.stairs && r.area < 16 && r.doors) { r.type = 'hallway'; return; }
    // Plans print sizes on living space but not on bathrooms, halls and closets.
    // A room reached only through small rooms, such as a dressing room, is a bathroom and never a kitchen.
    const tucked = r.next.size > 0 && [...r.next].every((q) => q.area < 8);
    const service = printedSizes && !r.sized && r.area < 20;
    if (r.area < 2.6 && r.doors < 3 && !(r.windows && (r.sized || r.area >= 2.2))) r.type = 'storage';
    else if (r.area < 15 && r.doors >= 3 && !(service && r.windows && r.area > 4) && (service || r.area < 7)) r.type = 'hallway';
    else if ((service && r.area < 12) || r.area < 6.5) r.type = has('bathroom') && r.area < 4 && !r.windows && !r.sized ? 'storage' : 'bathroom';
    else if (i === 0 && !asleep && !has('living', 'open')) r.type = !has('kitchen') && r.area > 28 && r.area > total * 0.3 ? 'open' : 'living';
    else if (r.area < 10 && tucked && !r.sized) r.type = 'bathroom';
    else if (r.area < 14 && !r.sized && !asleep && !has('kitchen', 'open')) r.type = 'kitchen';
    else if (r.wide && r.area >= 14) r.type = 'living'; // open to the next room, so not a bedroom
    else r.type = 'bedroom';
  });
  const count = {}, used = new Set(rooms.map((r) => r.name));
  for (const r of rooms) if (!r.name) {
    const base = r.type === 'storage' ? 'Closet' : ROOM_TYPES[r.type]; let name = base;
    if (r.type !== 'storage') while (used.has(name)) { count[base] = (count[base] ?? 1) + 1; name = `${base} ${count[base]}`; }
    used.add(name); r.name = name;
  }
}

// The outline of a set of grid cells, as lines [x1, y1, x2, y2] in cells.
export function edgeOf(cells, cols) {
  const out = [], flat = new Map(), up = new Map(), add = (map, line, at) => { if (!map.has(line)) map.set(line, []); map.get(line).push(at); };
  for (const k of cells) { const x = k % cols, y = (k - x) / cols; if (!cells.has(k - cols)) add(flat, y, x); if (!cells.has(k + cols)) add(flat, y + 1, x); if (!x || !cells.has(k - 1)) add(up, x, y); if (x === cols - 1 || !cells.has(k + 1)) add(up, x + 1, y); }
  for (const [map, turn] of [[flat, false], [up, true]]) for (const [line, list] of map) { list.sort((p, q) => p - q); for (let i = 0, from = list[0]; i < list.length; i++) if (!(list[i + 1] <= list[i] + 1)) { out.push(turn ? [line, from, line, list[i] + 1] : [from, line, list[i] + 1, line]); from = list[i + 1]; } }
  return out;
}

// Chooses furniture for each room and finds places where it fits, clear of doors and windows.
import { CELL, eachCellNear } from './model.js';

// w: along the wall, d: into the room, h: height (tall pieces stay clear of windows). Later sizes are fallbacks.
const SETS = {
  void: [],
  open: [['tv', 1.8, 0.45, 0.6], ['sofa', 2.2, 0.95, 0.8, 1.6], ['diningTable', 1.8, 0.9, 0.75, 1.2], ['armchair', 0.85, 0.85, 0.8], ['plant', 0.45, 0.45, 1.2]],
  living: [['tv', 1.8, 0.45, 0.6], ['sofa', 2.2, 0.95, 0.8, 1.6], ['shelf', 1.0, 0.35, 1.9], ['armchair', 0.85, 0.85, 0.8], ['plant', 0.45, 0.45, 1.2]],
  bedroom: [['bed', 1.6, 2.1, 1, 1.4, 0.95], ['wardrobe', 1.8, 0.6, 2.1, 1.2, 0.8], ['nightstand', 0.45, 0.4, 0.5], ['desk', 1.1, 0.55, 0.75], ['plant', 0.4, 0.4, 1.1]],
  kitchen: [['diningTable', 1.2, 0.8, 0.75]],
  dining: [['diningTable', 1.8, 0.9, 0.75, 1.2], ['shelf', 1.2, 0.4, 1.9], ['plant', 0.45, 0.45, 1.2]],
  bathroom: [],
  office: [['desk', 1.5, 0.7, 0.75, 1.1], ['shelf', 1.2, 0.35, 1.9, 0.8], ['armchair', 0.85, 0.85, 0.8], ['plant', 0.45, 0.45, 1.2]],
  hallway: [['console', 0.9, 0.3, 0.8]],
  storage: [['shelf', 1.0, 0.35, 1.9]],
  garage: [['car', 1.85, 4.4, 1], ['car', 1.85, 4.4, 1], ['shelf', 1.2, 0.4, 1.9]],
  outdoor: [['plant', 0.45, 0.45, 1.2], ['plant', 0.45, 0.45, 1.2]],
  other: [['shelf', 1.0, 0.35, 1.9], ['plant', 0.45, 0.45, 1.2]],
};
// Baths are tried in several orders, since the first piece can leave no room for the rest. Each piece says how much it matters.
const TUB = ['bath', 0.75, 1.7, 0.6], SHOWER = ['shower', 0.9, 0.9, 2, 0.8, 0.7], TOILET = ['toilet', 0.42, 0.7, 0.8, 0.38], BASIN = ['basin', 0.7, 0.45, 0.85, 0.5, 0.4];
const SLIM = { shower: ['shower', 0.8, 0.75, 2, 0.7], toilet: ['toilet', 0.38, 0.62, 0.8], basin: ['basin', 0.5, 0.36, 0.85, 0.4], bath: ['bath', 0.7, 1.6, 0.6] }; // for a tight fit
const WORTH = { toilet: 3, basin: 3, shower: 2, bath: 2.2 };
const bathOrders = (area) => (area < 1.9 ? [[TOILET, BASIN], [BASIN, TOILET]] : [...(area > 5.5 ? [[TUB, TOILET, BASIN], [TOILET, TUB, BASIN]] : []), [SHOWER, TOILET, BASIN], [TOILET, SHOWER, BASIN], [BASIN, SHOWER, TOILET], [TOILET, BASIN, SHOWER], [BASIN, TOILET, SHOWER]]);
// Which part of a shared open space each piece belongs to.
const PART = { counter: 'kitchen', worktop: 'kitchen', fridge: 'kitchen', island: 'kitchen', diningTable: 'dining', sofa: 'living', tv: 'living', armchair: 'living' };
// What a kitchen or bathroom still lacks, from the kinds of furniture in it.
export function lacking(room, kinds) {
  const has = (...k) => k.some((q) => kinds.includes(q));
  if (room.type === 'bathroom') return [[has('toilet'), 'toilet'], [has('basin'), 'basin'], [room.area < 2.2 || has('shower', 'bath'), 'shower']].filter(([ok]) => !ok).map(([, n]) => n);
  if (room.type === 'kitchen' || room.type === 'open') return [[has('counter'), 'counter with sink and stove'], [has('fridge'), 'fridge']].filter(([ok]) => !ok).map(([, n]) => n);
  return [];
}
const SIDES = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // direction into the room when the back faces N, W, S, E

// Pieces the user can add: [name, width, depth, height].
export const PIECES = {
  sofa: ['Sofa', 2.2, 0.95, 0.8], armchair: ['Armchair', 0.85, 0.85, 0.8], coffeeTable: ['Coffee table', 1, 0.55, 0.4], tv: ['TV and stand', 1.8, 0.45, 0.6], shelf: ['Bookshelf', 1, 0.35, 1.9], diningTable: ['Dining table', 1.8, 0.9, 0.75],
  bed: ['Double bed', 1.6, 2.1, 1], singleBed: ['Single bed', 0.95, 2.1, 1], wardrobe: ['Wardrobe', 1.8, 0.6, 2.1], nightstand: ['Nightstand', 0.45, 0.4, 0.5], desk: ['Desk', 1.4, 0.65, 0.75], console: ['Side table', 0.9, 0.3, 0.8],
  counter: ['Kitchen counter', 2.7, 0.62, 0.9], worktop: ['Extra worktop', 1.8, 0.62, 0.9], island: ['Kitchen island', 1.8, 0.9, 0.9], fridge: ['Fridge', 0.7, 0.68, 1.85], toilet: ['Toilet', 0.42, 0.7, 0.8], basin: ['Wash basin', 0.7, 0.45, 0.85], shower: ['Shower', 0.9, 0.9, 2], bath: ['Bathtub', 0.8, 1.7, 0.6], washer: ['Washing machine', 0.6, 0.6, 0.85],
  plant: ['Plant', 0.45, 0.45, 1.2], rug: ['Rug', 2, 1.4, 0.02], car: ['Car', 1.85, 4.4, 1], tree: ['Tree', 2.4, 2.4, 4], bush: ['Bush', 0.9, 0.9, 0.8], bench: ['Garden bench', 1.5, 0.5, 0.8],
};
// only: ids of the rooms to furnish. fixed: pieces that are already there and stay.
export function furnish(geo, { grid, rooms }, only = null, fixed = [], add = null) {
  const { cols, rows, cells } = grid, n = cells.length;
  const door = new Uint8Array(n), near = new Uint8Array(n), glass = new Uint8Array(n), doors = [];
  for (const w of geo.walls) for (const o of w.openings) {
    const isWindow = o.type === 'window';
    eachCellNear(grid, w, o.a, o.b, w.t / 2 + (isWindow ? 0.5 : 0.85), (k) => { (isWindow ? glass : door)[k] = 1; });
    if (!isWindow) eachCellNear(grid, w, o.a, o.b, w.t / 2 + 0.4, (k) => { near[k] = 1; }); // the least that must stay clear, for small rooms
    if (!isWindow) doors.push({ w, o });
  }
  for (const l of geo.splits ?? []) eachCellNear(grid, l, 0, l.len, 0.35, (k) => { door[k] = near[k] = 1; }); // keep the way between open rooms clear
  // Stairs, and the floor in front of the first step, stay clear.
  const steps = new Uint8Array(n), before = 0.8;
  for (const run of geo.stairs ?? []) run.forEach((f, q) => {
    const grow = [0, 0, 0, 0]; if (!q) grow[(f.along ? 1 : 0) + (f.up > 0 ? 0 : 2)] = before;
    for (let j = Math.floor((f.z1 - grow[1]) / CELL); j < (f.z2 + grow[3]) / CELL; j++) for (let i = Math.floor((f.x1 - grow[0]) / CELL); i < (f.x2 + grow[2]) / CELL; i++) if (i >= 0 && j >= 0 && i < cols && j < rows) steps[j * cols + i] = 1;
  });
  // The stairwell from the floor below.
  for (const q of [...(geo.wells ?? []), ...(geo.areas ?? []).filter((a) => a.kind === 'void')]) for (let j = Math.floor((q.z1 - 0.7) / CELL); j < (q.z2 + 0.7) / CELL; j++) for (let i = Math.floor((q.x1 - 0.7) / CELL); i < (q.x2 + 0.7) / CELL; i++) if (i >= 0 && j >= 0 && i < cols && j < rows) steps[j * cols + i] = 1;
  for (const q of geo.steps ?? []) for (let j = Math.floor((q.z1 - 0.1) / CELL); j < (q.z2 + 0.1) / CELL; j++) for (let i = Math.floor((q.x1 - 0.1) / CELL); i < (q.x2 + 0.1) / CELL; i++) if (i >= 0 && j >= 0 && i < cols && j < rows) steps[j * cols + i] = 1; // landings too
  const items = fixed.map((f) => ({ ...f })), given = items.length;
  for (const room of only ? rooms.filter((r) => only.includes(r.id)) : rooms) {
    const used = new Uint8Array(steps), inside = (k) => cells[k] === room.id;
    const box = room.cells.reduce((b, k) => [Math.min(b[0], k % cols), Math.min(b[1], (k / cols) | 0), Math.max(b[2], k % cols), Math.max(b[3], (k / cols) | 0)], [cols, rows, 0, 0]);
    const doorCells = room.cells.filter((k) => door[k]);
    const label = geo.labels?.find((l) => l.id === room.labelId), tidy = room.type === 'kitchen' || room.type === 'bathroom'; let tight = false;
    // Where the name of each part is printed, in a space with several names.
    const heart = (kind) => { const q = label?.parts?.length > 1 && label.parts.find((v) => v.type === PART[kind]); if (!q) return null; const p = geo.fromPlan(q.x, q.y); return p; };
    const place = ([kind, w, d, h, ...smaller], next = null) => {
      for (const width of [w, ...smaller]) {
        const gap = kind === 'diningTable' ? 0.55 : 0;
        const spot = search(kind, width, d, h, gap, next);
        if (!spot) continue;
        const mark = [];
        region(spot, 0, (k) => { if (!used[k]) { used[k] = 1; mark.push(k); } });
        if (!walkable(room, used, tight ? room.cells.filter((k) => near[k]) : doorCells, grid, tight ? 2 : 3)) { mark.forEach((k) => { used[k] = 0; }); continue; }
        items.push({ kind, room: room.id, w: width, d, h, x: spot.x, z: spot.z, side: spot.side });
        return items.at(-1);
      }
      return null;
    };
    const region = (s, grow, fn) => {
      const [ix, iz] = SIDES[s.side], alongX = ix === 0, hw = s.w / 2 + grow;
      const xs = alongX ? [s.x - hw, s.x + hw] : [s.x + Math.min(0, ix * s.d) - grow, s.x + Math.max(0, ix * s.d) + grow];
      const zs = alongX ? [s.z + Math.min(0, iz * s.d) - grow, s.z + Math.max(0, iz * s.d) + grow] : [s.z - hw, s.z + hw];
      for (let j = Math.round(zs[0] / CELL); j < Math.round(zs[1] / CELL); j++) for (let i = Math.round(xs[0] / CELL); i < Math.round(xs[1] / CELL); i++) if (fn(j * cols + i) === false) return false;
      return true;
    };
    const mine = (kind) => items.find((q) => q.room === room.id && q.kind === kind);
    const search = (kind, w, d, h, gap, next) => {
      const clear = tight ? near : door, spot = heart(kind);
      let best = null;
      const free = kind === 'diningTable' || kind === 'island';
      for (let j = box[1]; j <= box[3]; j++) for (let i = box[0]; i <= box[2]; i++) {
        const k = j * cols + i;
        if (!inside(k)) continue;
        for (let side = 0; side < 4; side++) {
          const [ix, iz] = SIDES[side], back = k - ix - iz * cols;
          if (!free && inside(back)) continue;
          const s = { side, w, d, x: (ix ? i + (ix < 0 ? 1 : 0) : i + 0.5) * CELL, z: (iz ? j + (iz < 0 ? 1 : 0) : j + 0.5) * CELL };
          if (!region(s, gap, (c) => inside(c) && !used[c] && !clear[c] && !(h > 1 && kind !== 'plant' && !(tight && kind === 'shower') && glass[c]))) continue;
          if (!free) { // most of the back must touch a wall
            let touch = 0, total = 0; const half = Math.round(w / 2 / CELL);
            for (let q = -half; q < half; q++) { total++; if (cells[back + (ix ? q * cols : q)] === -1) touch++; }
            if (touch < total * 0.85) continue;
          }
          const cx = s.x + ix * d / 2, cz = s.z + iz * d / 2;
          const mid = Math.hypot(cx - room.x, cz - room.z);
          let score = kind === 'plant' || room.type === 'bathroom' ? mid : -mid * 0.5; // baths are packed into the corners
          if (free) score = -mid;
          if (kind === 'counter' || kind === 'wardrobe') for (const e of [-1, 1]) { const q = w / 2 + CELL * 0.6, i2 = Math.floor((ix ? s.x + ix * 0.2 : s.x + e * q) / CELL), j2 = Math.floor((ix ? s.z + e * q : s.z + iz * 0.2) / CELL); if (!inside(j2 * cols + i2)) score += 1.5; } // into a corner
          if (spot) score = score * 0.2 - Math.hypot(cx - spot.x, cz - spot.z) * 2;
          if (next) { // a worktop carries on from the end of the counter, round the corner or across the room
            const [px, pz] = SIDES[next.side], turned = (px === 0) !== (ix === 0), across = px === -ix && pz === -iz, dist = Math.hypot(cx - (next.x + px * next.d / 2), cz - (next.z + pz * next.d / 2));
            if (kind === 'island') { const off = px ? (cx - next.x) * px : (cz - next.z) * pz, slip = Math.abs(px ? s.z - next.z : s.x - next.x); if (turned || off < next.d + 0.9 + d / 2 || off > next.d + 1.6 + d / 2) continue; score = -slip; }
            else if (!turned && !across) continue; else score = (turned ? 4 : 0) - dist;
          }
          const partner = kind === 'sofa' ? mine('tv') : kind === 'nightstand' ? mine('bed') : kind === 'fridge' ? mine('counter') : kind === 'car' ? mine('car') : null;
          if (partner) {
            const [px, pz] = SIDES[partner.side];
            if (kind === 'sofa') score += (px === -ix && pz === -iz ? 6 : 0) - Math.abs(px ? s.z - partner.z : s.x - partner.x) * 3;
            else if (kind === 'car') score = (partner.side === side ? 50 : 0) - Math.abs(px ? s.x - partner.x : s.z - partner.z) * 5 - Math.abs(Math.hypot(s.x - partner.x, s.z - partner.z) - 2.75) * 3;
            else score = (partner.side === side ? 5 : 0) - Math.hypot(s.x - partner.x, s.z - partner.z) * 3;
          }
          if (!best || score > best.score) best = { ...s, score };
        }
      }
      return best;
    };
    // A piece with room for wall cupboards above it: no window behind.
    const cupboards = (it) => { if (it) it.up = region(it, 0, (c) => !glass[c]); return it; };
    const kitchen = (area) => {
      const longest = area < 6 ? 2.4 : area < 10 ? 3 : 3.6, sizes = [3.6, 3, 2.7, 2.4, 2.1, 1.8, 1.5, 1.2].filter((v) => v <= longest);
      const main = mine('counter') ?? cupboards(place(['counter', sizes[0], 0.62, 0.9, ...sizes.slice(1)])); if (!main) return;
      const more = area > 5 && !mine('worktop'), side = [area > 9 ? 2.4 : 1.8, 0.62, 0.9, 1.8, 1.5, 1.2, 0.9, 0.6];
      const wing = more && place(['worktop', ...side], main); if (!mine('fridge')) { if (!place(['fridge', 0.7, 0.68, 1.85, 0.6]) && wing) { region(wing, 0, (c) => { used[c] = 0; }); items.splice(items.indexOf(wing), 1); place(['fridge', 0.7, 0.68, 1.85, 0.6]); } }
      cupboards(mine('worktop'));
      if (area > 13 && !mine('island')) place(['island', 1.8, 0.9, 0.9, 1.4], main);
    };
    for (const it of items.slice(0, given)) region(it, 0, (k) => { if (k >= 0 && k < n) used[k] = 1; });
    const start = items.length, clean = new Uint8Array(used), attempt = (work, loose) => { items.length = start; used.set(clean); tight = loose; work(); return { list: items.slice(start), used: new Uint8Array(used) }; };
    if (add) { add.forEach((q) => place(q)); continue; } // just these, beside what is there
    if (room.type === 'bathroom') {
      let best = null; const have = items.filter((q) => q.room === room.id).map((q) => q.kind), full = lacking(room, have).length;
      search: for (const loose of [false, true]) for (const order of bathOrders(room.area)) {
        const t = attempt(() => order.filter(([k]) => !have.includes(k) && !(['shower', 'bath'].includes(k) && (have.includes('shower') || have.includes('bath')))).forEach((q) => place(loose ? SLIM[q[0]] : q)), loose);
        t.score = t.list.reduce((v, q) => v + WORTH[q.kind], 0); if (!best || t.score > best.score) best = t;
        if (!lacking(room, have.concat(best.list.map((q) => q.kind))).length || !full) break search;
      }
      items.length = start; items.push(...best.list); used.set(best.used);
    } else if (room.type === 'kitchen' || room.type === 'open') {
      const area = room.type === 'open' ? Math.min(14, Math.max(8, room.area * 0.3)) : room.area; let best = null;
      for (const loose of [false, true]) { const t = attempt(() => kitchen(area), loose); if (!best || t.list.length > best.list.length) best = t; if (!lacking(room, items.filter((q) => q.room === room.id).map((q) => q.kind)).length) break; }
      items.length = start; items.push(...best.list); used.set(best.used); tight = false;
    }
    const set = room.type === 'storage' && room.area >= 3 ? [['wardrobe', 1.8, 0.6, 2.1, 1.2, 0.8], ['wardrobe', 1.8, 0.6, 2.1, 1.2, 0.8]] : SETS[room.type] ?? SETS.other;
    if (!given || !items.slice(0, given).some((q) => q.room === room.id) || tidy) for (const q of set) if (!given || !mine(q[0])) place(q);
    const sofa = mine('sofa');
    if (sofa) { // coffee table in front of the sofa, if there is room
      const [ix, iz] = SIDES[sofa.side], s = { side: sofa.side, w: 1.0, d: 0.55, x: sofa.x + ix * (sofa.d + 0.4), z: sofa.z + iz * (sofa.d + 0.4) };
      if (region(s, 0.1, (c) => inside(c) && !used[c] && !door[c])) {
        region(s, 0, (c) => { used[c] = 1; });
        if (walkable(room, used, doorCells, grid)) items.push({ kind: 'coffeeTable', room: room.id, h: 0.4, ...s });
      }
    }
  }
  return items.slice(given);
}

// True if a person can still get from every doorway to every other and into most of the free floor.
function walkable(room, used, doorCells, grid, r = 3) {
  const { cols } = grid;
  const open = new Set(room.cells.filter((k) => {
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (used[k + j * cols + i]) return false;
    return true;
  }));
  const start = doorCells.find((k) => open.has(k)) ?? open.values().next().value;
  if (start === undefined) return false;
  const seen = new Set([start]), stack = [start];
  while (stack.length) { const k = stack.pop(); for (const q of [k - 1, k + 1, k - cols, k + cols]) if (open.has(q) && !seen.has(q)) { seen.add(q); stack.push(q); } }
  return doorCells.every((k) => !open.has(k) || seen.has(k)) && seen.size > open.size * 0.8;
}
export { SIDES };

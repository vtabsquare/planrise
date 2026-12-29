// Stacks floors into one building: how they line up, the stairs between them, and where a visitor can stand.
import { climbs, toMetres, findRooms, eachCellNear, newId, CELL } from './model.js';
import { SIDES } from './furnish.js';

export const SLAB = 0.25; // from one floor's ceiling to the next floor
const BODY = 0.2, STEP = 0.55; // half a person's width, and the most they climb at once
const overlap = (a, b) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.z2, b.z2) - Math.max(a.z1, b.z1));
const size = (r) => (r.x2 - r.x1) * (r.z2 - r.z1);
export const isVoid = (a) => a.kind === 'void'; // no floor here: the room below reaches up
// A room of any shape as a few boxes.
function boxes(room, { cols }) {
  const rows = new Map(), out = []; for (const c of room.cells) { const x = c % cols, y = (c - x) / cols; if (!rows.has(y)) rows.set(y, []); rows.get(y).push(x); }
  let open = []; for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const xs = rows.get(y).sort((a, b) => a - b), next = []; let from = xs[0];
    for (let i = 0; i < xs.length; i++) if (xs[i + 1] !== xs[i] + 1) { const x1 = from * CELL, x2 = (xs[i] + 1) * CELL, z1 = y * CELL, same = open.find((q) => q.x1 === x1 && q.x2 === x2 && Math.abs(q.z2 - z1) < 1e-6); if (same) { same.z2 = z1 + CELL; next.push(same); } else { const q = { x1, x2, z1, z2: z1 + CELL }; out.push(q); next.push(q); } from = xs[i + 1]; }
    open = next;
  } return out;
}
export const raised = (a) => a.kind === 'patio'; // porches are level with the house; lawns, paths and pools lie on the ground
const cellIn = ({ cols, rows }, x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL); return i < 0 || j < 0 || i >= cols || j >= rows ? -1 : j * cols + i; };

// plans: one per floor, lowest first. Each floor keeps its own metres; `off` moves them to the lowest floor's.
export function stack(plans) {
  const levels = [];
  plans.forEach((plan, i) => {
    const geo = toMetres(plan), layout = findRooms(geo), low = levels[i - 1], a = plan.align, off = { x: 0, z: 0 };
    if (i && a) { const p = levels[0].geo.fromPlan(a.bx, a.by), q = geo.fromPlan(a.x, a.y); off.x = p.x - q.x; off.z = p.z - q.z; }
    const L = { index: i, geo, ...layout, off, y: low ? low.y + low.height + SLAB : 0, height: geo.height, runs: [], wells: [] };
    if (low) { const dx = low.off.x - off.x, dz = low.off.z - off.z; L.wells = low.runs.filter((r) => r.climbs).flatMap((r) => r.treads.map((t) => ({ x1: t.x1 + dx, x2: t.x2 + dx, z1: t.z1 + dz, z2: t.z2 + dz }))); }
    const last = i === plans.length - 1;
    for (const run of geo.stairs) {
      // Stairs drawn again on the floor above are the top of the same stairs.
      const onWell = run.reduce((s, f) => s + L.wells.reduce((m, w) => m + overlap(f, w), 0), 0) > run.reduce((s, f) => s + size(f), 0) * 0.3, down = run.some((f) => f.down);
      if (onWell && (down || last)) continue;
      // Nothing is above the top floor, so stairs drawn there lead down.
      if (last && i && !down) run.forEach((f) => { f.down = true; });
      L.runs.push(treads(run, layout.grid, L.height + (last ? 0 : SLAB), !last && !down));
    }
    // Open to below: areas marked by the user and rooms printed that way, as boxes without a floor.
    L.voids = geo.areas.filter(isVoid).concat(layout.rooms.filter((r) => r.type === 'void').flatMap((r) => boxes(r, layout.grid)));
    geo.wells = L.wells; geo.steps = L.runs.flatMap((r) => r.treads); levels.push(L);
  });
  const deep = Math.max(0, ...levels[0].geo.outside.map((s) => s.steps));
  return Object.assign(levels, { plinth: deep ? Math.min(0.5, 0.17 * (deep + 1)) : 0.06 });
}

// The steps of one run as boxes with heights, sharing the climb between its flights, with a landing at each turn.
// The drawing says where the stairs go; the number of steps comes from the height, so that every step is an easy one.
const RISER = 0.175, GOING = 0.2, WIDE = 1.1;
export function treads(run, grid, rise, climbs) {
  run = bridge(run, grid);
  const long = (f) => (f.along ? f.z2 - f.z1 : f.x2 - f.x1), length = run.reduce((s, f) => s + long(f), 0), turns = run.length - 1, down = run.some((f) => f.down), drawn = run.reduce((s, f) => s + f.steps, 0) + turns;
  // The user may ask for a number of steps; none is then higher than people can climb.
  const least = Math.max(turns + run.length, Math.ceil(rise / 0.22) - 1), asked = run.find((f) => f.count)?.count;
  const total = down ? drawn : asked ? Math.max(least, Math.min(40, asked)) : Math.max(turns + run.length, Math.min(Math.max(Math.round(rise / RISER) - 1, 3), Math.floor(length / GOING) + turns));
  // Each flight gets its share of the steps.
  const count = run.map((f) => (down ? f.steps : Math.max(1, Math.floor(((total - turns) * long(f)) / length)))); while (!down && count.reduce((s, c) => s + c, 0) < total - turns) { let k = 0; run.forEach((f, q) => { if (long(f) / count[q] > long(run[k]) / count[k]) k = q; }); count[k]++; }
  const h = rise / (count.reduce((s, c) => s + c, 0) + turns + 1), out = []; let level = 0;
  const add = (x1, z1, x2, z2, y, more) => { if (x2 - x1 > 0.05 && z2 - z1 > 0.05) out.push({ x1, z1, x2, z2, y, ...more }); };
  run.forEach((f, q) => {
    const L = long(f) / count[q], from = f.along ? f.z1 : f.x1;
    for (let i = 0; i < count[q]; i++) {
      const a = from + L * (f.up > 0 ? i : count[q] - 1 - i), y = down ? 0.01 : h * ++level, more = { along: f.along, up: f.up, flight: q, id: f.id };
      if (f.along) add(f.x1, a, f.x2, a + L, y, more); else add(a, f.z1, a + L, f.z2, y, more);
    }
    const next = run[q + 1]; if (!next) return;
    const p = edge(f, true), r = edge(next, false), land = [Math.min(p[0], r[0]), Math.min(p[1], r[1]), Math.max(p[2], r[2]), Math.max(p[3], r[3])];
    if (f.along === next.along && f.up !== next.up) { const k = f.along ? (f.up > 0 ? 3 : 1) : f.up > 0 ? 2 : 0; land[k] = (f.up > 0 ? Math.max(p[k], r[k]) : Math.min(p[k], r[k])) + f.up * reachOf(grid, f, land); }
    add(...land, down ? 0.01 : h * ++level, { landing: true });
  });
  return { treads: out, step: h, climbs, down, last: run.at(-1), ids: run.map((f) => f.id), least };
}
const edge = (s, top) => { const far = (s.up > 0) === top; return s.along ? [s.x1, far ? s.z2 : s.z1, s.x2, far ? s.z2 : s.z1] : [far ? s.x2 : s.x1, s.z1, far ? s.x2 : s.x1, s.z2]; };
// Turning back, the landing runs on to the next wall, up to the width of a flight.
function reachOf(grid, f, land) {
  const k = f.along ? (f.up > 0 ? 3 : 1) : f.up > 0 ? 2 : 0, cx = (land[0] + land[2]) / 2, cz = (land[1] + land[3]) / 2, wide = Math.min(WIDE, Math.max(0.7, f.along ? f.x2 - f.x1 : f.z2 - f.z1)); let d = 0;
  while (d < wide && grid.cells[cellIn(grid, f.along ? cx : land[k] + f.up * (d + CELL), f.along ? land[k] + f.up * (d + CELL) : cz)] > 0) d += CELL;
  return d;
}
// Two flights that run back past each other with a wide space between them have a third flight across that space.
function bridge(run, grid) {
  const out = [];
  run.forEach((f, q) => {
    out.push(f); const g = run[q + 1]; if (!g || f.down || g.down || f.along !== g.along || f.up === g.up) return;
    const [a, b] = f.along ? ['x', 'z'] : ['z', 'x'], first = g[`${a}1`] >= f[`${a}2`] - 0.05, from = first ? f[`${a}2`] : g[`${a}2`], to = first ? g[`${a}1`] : f[`${a}1`]; if (to - from < 0.8) return;
    const p = edge(f, true), r = edge(g, false), d = reachOf(grid, f, [Math.min(p[0], r[0]), Math.min(p[1], r[1]), Math.max(p[2], r[2]), Math.max(p[3], r[3])]); if (d < 0.6) return;
    const end = f.up > 0 ? Math.max(f[`${b}2`], g[`${b}2`]) : Math.min(f[`${b}1`], g[`${b}1`]);
    out.push({ id: `${f.id}+`, along: f.along ? 0 : 1, up: first ? 1 : -1, steps: Math.max(1, Math.round((to - from) / 0.27)), [`${a}1`]: from, [`${a}2`]: to, [`${b}1`]: f.up > 0 ? end : end - d, [`${b}2`]: f.up > 0 ? end + d : end });
  });
  return out;
}
// Where a stair needs a rail: every side of a step or landing with no wall and no other step beside it.
export function stairRails(run, grid) {
  const sides = [], T = run.treads;
  const open = (t, x, z) => { const c = grid.cells[cellIn(grid, x, z)]; if (c === undefined || c === -1) return false; const by = T.find((q) => q !== t && x > q.x1 && x < q.x2 && z > q.z1 && z < q.z2); return !by || (Math.abs(by.y - t.y) >= run.step * 1.6 && by.y <= t.y); };
  for (const t of T) for (const [x1, z1, x2, z2, ox, oz] of [[t.x1, t.z1, t.x2, t.z1, 0, -1], [t.x1, t.z2, t.x2, t.z2, 0, 1], [t.x1, t.z1, t.x1, t.z2, -1, 0], [t.x2, t.z1, t.x2, t.z2, 1, 0]]) {
    if (!t.landing && (t.along ? oz : ox)) continue; // the way up and down
    const more = { y: t.y, slope: t.landing ? 0 : t.up, along: t.along, flight: t.landing ? null : t.flight, ox, oz };
    if (!t.landing) { if (open(t, (x1 + x2) / 2 + ox * 0.14, (z1 + z2) / 2 + oz * 0.14)) sides.push({ x1, z1, x2, z2, ...more }); continue; }
    // Beside a landing flights arrive and leave: only what is left between them and beside them gets a rail.
    const flat = z1 === z2, [a, b] = flat ? [x1, x2] : [z1, z2], cuts = [...new Set([a, ...T.filter((q) => q !== t).flatMap((q) => (flat ? [q.x1, q.x2] : [q.z1, q.z2])).filter((v) => v > a && v < b), b])].sort((p, q) => p - q), parts = [];
    for (let i = 0; i + 1 < cuts.length; i++) { const n = Math.max(1, Math.ceil((cuts[i + 1] - cuts[i]) / CELL)), one = (cuts[i + 1] - cuts[i]) / n; for (let k = 0; k < n; k++) { const p = cuts[i] + one * k, m = p + one / 2, last = parts.at(-1); if (!open(t, flat ? m : x1 + ox * 0.14, flat ? z1 + oz * 0.14 : m)) continue; if (last && Math.abs(last[1] - p) < 1e-6) last[1] = p + one; else parts.push([p, p + one]); } }
    for (const [p, q] of parts) if (q - p > 0.12) sides.push(flat ? { x1: p, z1, x2: q, z2, ...more } : { x1, z1: p, x2, z2: q, ...more });
  }
  // The steps of one flight share a single sloping handrail.
  const rails = [];
  for (const s of sides) { const q = s.flight === null ? null : rails.find((v) => v.flight === s.flight && v.ox === s.ox && v.oz === s.oz); if (q) { q.x1 = Math.min(q.x1, s.x1); q.x2 = Math.max(q.x2, s.x2); q.z1 = Math.min(q.z1, s.z1); q.z2 = Math.max(q.z2, s.z2); q.low = Math.min(q.low, s.y); q.high = Math.max(q.high, s.y); q.n++; } else rails.push({ ...s, low: s.y, high: s.y, n: 1 }); }
  return rails;
}

// What is wrong with the stairs from floor i to the one above, in words, or null.
export function stairFault(levels, i) {
  const L = levels[i], U = levels[i + 1]; if (!U) return null;
  const runs = L.runs.filter((r) => r.climbs); if (!runs.length) return `There are no stairs from this floor to the next one.`;
  const dx = L.off.x - U.off.x, dz = L.off.z - U.off.z, open = (M, x, z) => M.grid.cells[cellIn(M.grid, x, z)] > 0;
  const clear = (M, t, dir, sx, sz) => [0.2, 0.4, 0.6].every((d) => { const x = (t.along ? (t.x1 + t.x2) / 2 : dir > 0 ? t.x2 + d : t.x1 - d) + sx, z = (t.along ? (dir > 0 ? t.z2 + d : t.z1 - d) : (t.z1 + t.z2) / 2) + sz; return open(M, x, z); });
  let fault = null;
  for (const r of runs) {
    const first = r.treads[0], last = r.treads.at(-1); fault = !clear(U, last, last.up, dx, dz) ? 'The stairs do not end on open floor upstairs. Check that the floors are lined up and which end the stairs start from.' : !clear(L, first, -first.up, 0, 0) ? 'The first step of the stairs is blocked by a wall. They may start from the other end.' : null;
    if (!fault) break;
  }
  if (fault) return fault;
  const drawn = U.geo.stairs.flat(); if (!U.geo.drawn && drawn.length && !drawn.some((f) => U.wells.some((q) => overlap(f, q) > 0))) return 'The stairs drawn on the two floors are not above each other. Line up the floors, or check the stairs.';
  return null;
}
// Makes one staircase of what two floors show. A plan cuts its stairs off where they pass overhead, and often only the
// floor above shows them whole, with the turn and the last flight. The lower floor gets the whole staircase, climbing
// from open floor below to open floor above. Changes the plans; gives how many staircases were completed or turned.
export function joinStairs(plans) {
  let changed = 0;
  for (let i = 0; i + 1 < plans.length; i++) {
    const [L, U] = stack(plans).slice(i, i + 2), P = plans[i], dx = U.off.x - L.off.x, dz = U.off.z - L.off.z;
    const lower = (run) => run.map((f) => ({ ...f, x1: f.x1 + dx, x2: f.x2 + dx, z1: f.z1 + dz, z2: f.z2 + dz })), hull = (r) => ({ x1: Math.min(...r.map((f) => f.x1)), x2: Math.max(...r.map((f) => f.x2)), z1: Math.min(...r.map((f) => f.z1)), z2: Math.max(...r.map((f) => f.z2)) });
    const long = (r) => r.reduce((s, f) => s + (f.along ? f.z2 - f.z1 : f.x2 - f.x1), 0), own = L.geo.stairs.filter((r) => !r.some((f) => f.down)), above = U.geo.stairs.map(lower);
    const free = (M, x, z, move) => { const c = cellIn(M.grid, x - (move ? dx : 0), z - (move ? dz : 0)); return c >= 0 && M.grid.cells[c] > 0; };
    const ends = (f) => (f.along ? [[(f.x1 + f.x2) / 2, f.z1, 0, -1], [(f.x1 + f.x2) / 2, f.z2, 0, 1]] : [[f.x1, (f.z1 + f.z2) / 2, -1, 0], [f.x2, (f.z1 + f.z2) / 2, 1, 0]]);
    const front = (M, e, move) => { let n = 0; for (const d of [0.25, 0.5, 0.75, 1, 1.25]) { if (!free(M, e[0] + e[2] * d, e[1] + e[3] * d, move)) break; n++; } return n / 5; };
    const jobs = own.map((r) => ({ low: r, up: above.find((q) => overlap(hull(q), hull(r)) > 0.3 * Math.min(size(hull(q)), size(hull(r)))) }));
    if (!own.length) for (const q of above) { const h = hull(q); if (q.reduce((s, f) => s + f.steps, 0) >= 4 && free(L, (h.x1 + h.x2) / 2, (h.z1 + h.z2) / 2)) { jobs.push({ up: q }); break; } }
    for (const { low, up } of jobs) {
      const whole = up && (!low || (long(up) > long(low) * 1.12 && up.length >= low.length)) ? up : low; if (whole === low && !up && i + 2 < plans.length) continue;
      // Tries every end as the start. The best way has clear floor before the first step below and after the last one above.
      const said = P.stairs.find((s) => low?.some((f) => f.id === s.id) && s.start)?.start, say = said && L.geo.fromPlan(said.x, said.y), gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const near = (e) => (low && whole !== low ? Math.max(0, 1 - Math.min(...low.flatMap((f) => ends(f).map((q) => gap(q, e)))) / 0.8) : 0);
      const way = (start) => {
        const run = climbs(whole.map(({ start: _, ...f }) => ({ ...f, y1: f.z1, y2: f.z2, start: { x: start[0], y: start[1] } }))).find((r) => r.length === whole.length); if (!run) return null;
        const e = run.map((f) => { const [p, q] = ends(f); return f.up > 0 ? [p, q] : [q, p]; }), foot = e[0][0], top = e.at(-1)[1]; let jump = 0; for (let q = 1; q < e.length; q++) jump += gap(e[q - 1][1], e[q][0]);
        return { foot, score: front(L, foot) * 2 + front(U, top, true) * 2 + near(foot) * 1.5 - jump * 0.3 + (say ? Math.max(0, 3 - gap([say.x, say.z], foot)) : 0) };
      };
      const now = way(ends(whole[0])[whole[0].up > 0 ? 0 : 1]), best = whole.flatMap((f) => ends(f)).map(way).filter(Boolean).reduce((p, q) => (q.score > p.score + 0.25 ? q : p), now), start = best.foot;
      if (whole === low && best === now) continue;
      const s = L.geo.toPlan(start[0], start[1]);
      if (whole !== low) {
        const gone = new Set((low ?? []).map((f) => f.id)), count = P.stairs.find((f) => gone.has(f.id))?.count; P.stairs = P.stairs.filter((f) => !gone.has(f.id));
        for (const f of up) { const a = L.geo.toPlan(f.x1, f.z1), b = L.geo.toPlan(f.x2, f.z2); P.stairs.push({ id: newId('s'), x1: a.x, y1: a.y, x2: b.x, y2: b.y, along: f.along, steps: f.steps, start: { ...s }, ...(count ? { count } : {}) }); }
      } else for (const f of P.stairs) if (low.some((q) => q.id === f.id)) f.start = { ...s };
      changed++;
    }
    clearStairs(P);
  }
  return changed;
}
// No wall or door can stand across the steps, so what was read there is taken out.
export function clearStairs(plan) {
  const L = stack([{ ...plan, align: null }])[0], k = plan.mPerPx, T = L.runs.filter((r) => !r.down).flatMap((r) => r.treads).map((t) => { const a = L.geo.toPlan(t.x1, t.z1), b = L.geo.toPlan(t.x2, t.z2); return { x1: a.x, y1: a.y, x2: b.x, y2: b.y }; });
  if (!T.length) return; const e = 0.12 / k;
  for (const w of [...plan.walls]) {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1), n = Math.ceil((len * k) / 0.05), at = (i) => [w.x1 + ((w.x2 - w.x1) * i) / n, w.y1 + ((w.y2 - w.y1) * i) / n], hit = (i) => { const [x, y] = at(i); return T.some((t) => x > t.x1 + e && x < t.x2 - e && y > t.y1 + e && y < t.y2 - e) || (T.some((t) => x > t.x1 + e && x < t.x2 - e && y > t.y1 - 1 && y < t.y2 + 1) && T.some((t) => x > t.x1 - 1 && x < t.x2 + 1 && y > t.y1 + e && y < t.y2 - e)); };
    const keep = []; let from = null, cut = 0; for (let i = 0; i <= n + 1; i++) { const h = i <= n && hit(i); if (h) cut++; if (i <= n && !h) from ??= i; else if (from !== null) { keep.push([from, i - 1]); from = null; } }
    if (cut * 0.05 < 0.3) continue;
    const own = plan.openings.filter((o) => o.wall === w.id); plan.openings = plan.openings.filter((o) => o.wall !== w.id); plan.walls = plan.walls.filter((v) => v !== w);
    for (const [a, b] of keep) {
      if ((b - a) * 0.05 < 0.15) continue; const [x1, y1] = at(a), [x2, y2] = at(b), id = newId('w'), p = (len * a) / n, q = (len * b) / n; plan.walls.push({ ...w, id, x1, y1, x2, y2 });
      for (const o of own) if (o.pos - o.width / 2 > p - 1 && o.pos + o.width / 2 < q + 1) plan.openings.push({ ...o, wall: id, pos: o.pos - p });
    }
  }
}

// Finds how an upper floor sits on the lowest one: outer walls over walls, stairs over stairs.
export function lineUp(base, plan) {
  const low = toMetres(base), up = toMetres(plan); if (!low.walls.length || !up.walls.length) return null;
  const flat = (g) => g.walls.filter((w) => w.len > 0.8).map((w) => ({ ...w, tall: Math.abs(w.x1 - w.x2) < Math.abs(w.z1 - w.z2) })), A = flat(low), B = flat(up);
  const tops = (tall, key) => {
    const m = new Map(); for (const a of A) for (const b of B) if (a.tall === tall && b.tall === tall) { const d = Math.round((a[key] - b[key]) / 0.1) / 10; m.set(d, (m.get(d) ?? 0) + Math.min(a.len, b.len)); }
    const near = [...m].map(([d]) => [d, [-0.1, 0, 0.1].reduce((s, e) => s + (m.get(Math.round((d + e) * 10) / 10) ?? 0), 0)]); return near.sort((p, q) => q[1] - p[1]).slice(0, 14).map(([d]) => d);
  };
  const stairs = (g) => g.stairs.map((r) => ({ x1: Math.min(...r.map((f) => f.x1)), x2: Math.max(...r.map((f) => f.x2)), z1: Math.min(...r.map((f) => f.z1)), z2: Math.max(...r.map((f) => f.z2)) })), S = stairs(low), T = stairs(up);
  const span = (w, lo, hi) => [Math.min(w[lo], w[hi]), Math.max(w[lo], w[hi])]; let best = null;
  for (const dx of [...tops(true, 'x1'), 0]) for (const dz of [...tops(false, 'z1'), 0]) {
    let score = 0;
    for (const b of B) for (const a of A) {
      if (a.tall !== b.tall) continue;
      const [off, key, d1, d2] = a.tall ? [a.x1 - b.x1 - dx, 'z', dz, 0] : [a.z1 - b.z1 - dz, 'x', dx, 0]; if (Math.abs(off) > 0.2) continue;
      const [p1, p2] = span(a, `${key}1`, `${key}2`), [q1, q2] = span(b, `${key}1`, `${key}2`).map((v) => v + d1 + d2); score += Math.max(0, Math.min(p2, q2) - Math.max(p1, q1)) * (1 - Math.abs(off));
    }
    for (const t of T) for (const s of S) score += 14 * Math.min(1, overlap(s, { x1: t.x1 + dx, x2: t.x2 + dx, z1: t.z1 + dz, z2: t.z2 + dz }) / Math.min(size(s), size(t)));
    // Upper floors rarely hang far over the edge.
    const over = Math.max(0, 1 - dx - 1.2, 1 - dz - 1.2, up.width + dx - low.width - 1.2, up.depth + dz - low.depth - 1.2); score -= over * 4;
    if (!best || score > best.score) best = { score, dx, dz };
  }
  return alignAt(low, up, best.dx, best.dz);
}
// Remembers the place as a pair of matching points on the two plans, so later edits do not shift it.
export function alignAt(low, up, dx, dz) { const x = up.width / 2, z = up.depth / 2, own = up.toPlan(x, z), b = low.toPlan(x + dx, z + dz); return { x: own.x, y: own.y, bx: b.x, by: b.y }; }

// Knows the height under a visitor's feet everywhere, and the way from one place to another.
export function createWalker(levels, items) {
  const maps = levels.map((L, f) => {
    const { grid, geo } = L, n = grid.cells.length, hard = new Uint8Array(n), ramp = new Float32Array(n).fill(NaN), climb = new Float32Array(n), hole = new Uint8Array(n);
    const rect = (q, fn) => { for (let j = Math.max(0, Math.floor(q.z1 / CELL)); j < Math.min(grid.rows, q.z2 / CELL); j++) for (let i = Math.max(0, Math.floor(q.x1 / CELL)); i < Math.min(grid.cols, q.x2 / CELL); i++) fn(j * grid.cols + i); };
    for (const w of geo.walls) eachCellNear(grid, w, -w.t / 2, w.len + w.t / 2, Math.max(w.t / 2, CELL * 0.75), (k) => { hard[k] = 1; });
    for (const w of geo.walls) for (const o of w.openings) if (o.type !== 'window') eachCellNear(grid, w, o.a, o.b, w.t / 2 + CELL, (k) => { hard[k] = 0; });
    const walls = new Uint8Array(hard);
    for (const run of L.runs) for (const t of run.treads) rect(t, (k) => { if (run.climbs) { ramp[k] = t.y; climb[k] = Math.max(0.3, run.step * 1.5); } else hard[k] = 1; });
    for (const w of [...L.wells, ...L.voids]) rect(w, (k) => { hole[k] = 1; });
    const grow = (src) => {
      const out = new Uint8Array(n), r = Math.floor(BODY / CELL);
      for (let j = 0; j < grid.rows; j++) for (let i = 0; i < grid.cols; i++) if (src[j * grid.cols + i]) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < grid.cols && y < grid.rows) out[y * grid.cols + x] = 1; }
      return out;
    };
    const bare = grow(hard), full = new Uint8Array(hard);
    for (const it of items[f]) {
      if (it.kind === 'rug') continue;
      const [ix, iz] = SIDES[it.side], hw = it.w / 2;
      rect({ x1: ix ? it.x + Math.min(0, ix * it.d) : it.x - hw, x2: ix ? it.x + Math.max(0, ix * it.d) : it.x + hw, z1: ix ? it.z - hw : it.z + Math.min(0, iz * it.d), z2: ix ? it.z + hw : it.z + Math.max(0, iz * it.d) }, (k) => { full[k] = 1; });
    }
    return { walls, ramp, climb, hole, blocked: [bare, grow(full)] };
  });
  // The cells of two floors rarely lie exactly above each other. A cell at the edge of the stairs that has no step under it is
  // floor, or else a gap of one cell would keep people from leaving the last step.
  levels.forEach((L, f) => { const low = levels[f - 1], M = maps[f]; if (!low) return; for (let k = 0; k < M.hole.length; k++) if (M.hole[k]) {
    const x = ((k % L.grid.cols) + 0.5) * CELL, z = (Math.floor(k / L.grid.cols) + 0.5) * CELL; if (L.voids.some((v) => x > v.x1 - CELL && x < v.x2 + CELL && z > v.z1 - CELL && z < v.z2 + CELL)) continue;
    const c = cellIn(low.grid, x + L.off.x - low.off.x, z + L.off.z - low.off.z); if (c < 0 || maps[f - 1].ramp[c] !== maps[f - 1].ramp[c]) M.hole[k] = 0; } });
  let furniture = 1;
  const inside = (r, x, z) => x > r.x1 && x < r.x2 && z > r.z1 && z < r.z2, G = levels[0].geo, plinth = levels.plinth;
  // Height of open ground, a porch or outside steps, by the lowest floor's metres.
  const outdoors = (x, z) => {
    if (G.areas.some((a) => raised(a) && inside(a, x, z))) return 0;
    const s = G.outside.find((q) => inside(q, x, z)); if (!s) return -plinth;
    const t = s.along ? (z - s.z1) / (s.z2 - s.z1) : (x - s.x1) / (s.x2 - s.x1); return -plinth + (plinth * (Math.floor((s.up > 0 ? t : 1 - t) * s.steps) + 1)) / (s.steps + 1);
  };
  // The surface of floor f at a place: { y, f, k }, or null where there is none or something is in the way.
  function on(f, x, z, any = false) {
    const L = levels[f], lx = x - L.off.x, lz = z - L.off.z, k = cellIn(L.grid, lx, lz), M = maps[f];
    if (k < 0) return f ? null : { y: outdoors(lx, lz), f, k };
    if (M.ramp[k] === M.ramp[k]) return M.walls[k] && !any ? null : { y: L.y + M.ramp[k], f, k, ramp: true, rise: M.climb[k] };
    if (M.hole[k] || (M.blocked[furniture][k] && !any)) return null;
    if (L.grid.cells[k] !== 0) return { y: L.y, f, k };
    if (f) return L.geo.areas.some((a) => !isVoid(a) && inside(a, lx, lz)) ? { y: L.y, f, k } : null;
    return { y: outdoors(lx, lz), f, k, open: true };
  }
  function stand(x, z, y, any) { let best = null; for (let f = 0; f < levels.length; f++) { const s = on(f, x, z, any); if (s && Math.abs(s.y - y) <= (s.rise ?? STEP) && (!best || Math.abs(s.y - y) < Math.abs(best.y - y))) best = s; } return best; }
  const centre = (f, k) => { const L = levels[f]; return { x: ((k % L.grid.cols) + 0.5) * CELL + L.off.x, z: (Math.floor(k / L.grid.cols) + 0.5) * CELL + L.off.z }; };
  const base = []; levels.reduce((s, L) => { base.push(s); return s + L.grid.cells.length; }, 0);
  const total = base.at(-1) + levels.at(-1).grid.cells.length, id = (s) => base[s.f] + s.k, nodeOf = (n) => { let f = levels.length - 1; while (base[f] > n) f--; return { f, k: n - base[f] }; };
  // Shortest way from a surface to the nearest goal (a map from node to anything). Ground counts only if `anywhere`.
  function search(from, goals, anywhere) {
    const prev = new Int32Array(total).fill(-2), q = [id(from)]; prev[q[0]] = -1; const heights = new Map([[q[0], from.y]]);
    for (let h = 0; h < q.length; h++) {
      const n = q[h];
      if (goals.has(n)) { const path = []; for (let c = n; c !== -1; c = prev[c]) { const p = nodeOf(c); path.push({ ...centre(p.f, p.k), y: heights.get(c), n: c }); } return { path: path.reverse(), end: n }; }
      const { f, k } = nodeOf(n), p = centre(f, k), y = heights.get(n), L = levels[f], ramp = maps[f].ramp[k] === maps[f].ramp[k];
      for (const [dx, dz] of SIDES) {
        const x = p.x + dx * CELL, z = p.z + dz * CELL, tries = [on(f, x, z)];
        if (ramp && levels[f + 1]) tries.push(on(f + 1, x, z));
        if (f) { const c = cellIn(L.grid, x - L.off.x, z - L.off.z); if (c >= 0 && maps[f].hole[c]) tries.push(on(f - 1, x, z)); }
        for (const s of tries) {
          if (!s || s.k < 0 || Math.abs(s.y - y) > (s.rise ?? STEP) || (s.open && !anywhere && !levels[0].geo.areas.some((a) => raised(a) && inside({ x1: a.x1 - 0.3, x2: a.x2 + 0.3, z1: a.z1 - 0.3, z2: a.z2 + 0.3 }, x, z)))) continue;
          const m = id(s); if (prev[m] === -2) { prev[m] = n; heights.set(m, s.y); q.push(m); }
        }
      }
    }
    return null;
  }
  // Walks a straight line; says where it ends if nothing is in the way.
  function straight(a, b) { const d = Math.hypot(b.x - a.x, b.z - a.z); let y = a.y; for (let t = 0.01; t < d; t += 0.01) { const s = stand(a.x + ((b.x - a.x) * t) / d, a.z + ((b.z - a.z) * t) / d, y); if (!s) return null; y = s.y; } const e = stand(b.x, b.z, y); return e && Math.abs(e.y - b.y) < 0.3 ? e : null; }
  function smooth(path) { const pts = [path[0]]; let i = 0; while (i < path.length - 1) { let j = Math.min(path.length - 1, i + 90); while (j > i + 1 && !straight(path[i], path[j])) j -= j - i > 20 ? 4 : 1; j = Math.max(i + 1, j); pts.push(path[j]); i = j; } return pts; }
  return { on, stand, search, smooth, straight, centre, id, outdoors, blocked: (f) => maps[f].blocked[furniture], setFurniture(v) { furniture = v ? 1 : 0; } };
}

// Whether a wall cell lies under a balcony railing only, so that no ceiling or roof belongs above it.
export function underSky(level, k) {
  const { geo, grid, rooms } = level; if (!geo.drawn || grid.cells[k] >= 0) return false; const x = k % grid.cols, y = (k - x) / grid.cols; let sky = false;
  for (let j = Math.max(0, y - 2); j <= Math.min(grid.rows - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(grid.cols - 1, x + 2); i++) { const v = grid.cells[j * grid.cols + i]; if (v > 0) { if (rooms[v - 1]?.type !== 'outdoor') return false; sky = true; } } return sky;
}

// The stretches of a wall that are only the railing of a balcony: a balcony on one side, open air (or another balcony) on
// the other. Only in homes the app drew itself; on an uploaded plan the walls stay as they were drawn. [[from, to]] in metres.
export function railings(level, w) {
  const { geo, grid, rooms } = level; if (!geo.drawn || !rooms.some((r) => r.type === 'outdoor')) return [];
  const ux = (w.x2 - w.x1) / w.len, uz = (w.z2 - w.z1) / w.len, d = w.t / 2 + CELL * 1.5, n = Math.max(1, Math.round(w.len / CELL)), step = w.len / n;
  const beside = (l, s) => { const i = Math.floor((w.x1 + ux * l - uz * d * s) / CELL), j = Math.floor((w.z1 + uz * l + ux * d * s) / CELL), v = i < 0 || j < 0 || i >= grid.cols || j >= grid.rows ? 0 : grid.cells[j * grid.cols + i]; return v < 0 ? null : v === 0 ? 'air' : rooms[v - 1]?.type === 'outdoor' ? 'balcony' : 'room'; };
  const marks = [...Array(n)].map((_, i) => { const a = beside((i + 0.5) * step, 1), b = beside((i + 0.5) * step, -1); return a === 'room' || b === 'room' ? false : a && b ? a === 'balcony' || b === 'balcony' : null; });
  const near = (i, by) => { let k = i; while (marks[k] === null) k += by; return marks[k]; }, low = marks.map((v, i) => v ?? ((near(i, -1) ?? near(i, 1) ?? false) && (near(i, 1) ?? near(i, -1) ?? false))); // where another wall crosses, the higher one counts
  const out = []; low.forEach((v, i) => { if (!v) return; if (out.at(-1)?.[1] === i) out.at(-1)[1] = i + 1; else out.push([i, i + 1]); }); return out.map(([a, b]) => [a * step, b * step]);
}

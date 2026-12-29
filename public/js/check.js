// The check between reading a plan and building it in 3D. It repairs only what the picture proves, leaves clear openings
// alone, and turns everything else that matters into a question. Nothing is changed without being listed.
import { lengthOf } from './measure.js';
import { CELL, findRooms, newId, outerSize, toMetres, wallLength } from './model.js';
import { TREAD, median } from './detect.js';
import { gaps } from './closeoff.js';
import { paleBand, prover, provesOpen, provesWall } from './proof.js';

const DOOR = 0.9, ratio = (a, b) => Math.max(a, b) / Math.min(a, b);
const upright = (w) => Math.abs(w.x1 - w.x2) < Math.abs(w.y1 - w.y2);
const along = (w, a, b) => { const n = wallLength(w) || 1, ux = (w.x2 - w.x1) / n, uy = (w.y2 - w.y1) / n; return { x1: w.x1 + ux * a, y1: w.y1 + uy * a, x2: w.x1 + ux * b, y2: w.y1 + uy * b, t: w.t }; };
const off = (x, y, w) => { const dx = w.x2 - w.x1, dy = w.y2 - w.y1, u = Math.max(0, Math.min(1, ((x - w.x1) * dx + (y - w.y1) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - w.x1 - dx * u, y - w.y1 - dy * u); };
const map = (plan) => { const geo = toMetres(plan); return { geo, ...findRooms(geo) }; };

// ---- Size ----
// Every clue to the real size, as metres per pixel. votes: printed sizes from applyText, [{ s, weight }].
export function sizeClues(plan, votes = []) {
  const doors = plan.openings.filter((o) => o.type === 'door' && o.hinge !== undefined).map((o) => o.width), treads = (plan.stairs ?? []).filter((s) => !s.out && s.steps > 2).map((s) => (s.along ? s.y2 - s.y1 : s.x2 - s.x1) / s.steps), out = [];
  if (plan.scaleSet) out.push({ from: 'printed', k: plan.mPerPx, weight: votes.filter((v) => ratio(v.s, plan.mPerPx) < 1.08).reduce((m, v) => m + v.weight, 0) });
  if (doors.length > 1) out.push({ from: 'doors', k: DOOR / median(doors) });
  if (treads.length) out.push({ from: 'stairs', k: TREAD / median(treads) });
  return out;
}
// Decides whether the clues settle the size. { k, by, sure, choices }
export function settleSize(plan, votes) {
  const clues = sizeClues(plan, votes), get = (f) => clues.find((c) => c.from === f), printed = get('printed'), rest = clues.filter((c) => c !== printed);
  if (printed) { // one printed size that everything else speaks against may have been misread
    const odd = printed.weight > 0 && printed.weight < 4 && rest.length && rest.every((c) => ratio(c.k, printed.k) > 1.4); return { k: printed.k, by: 'printed', sure: !odd, choices: clues };
  }
  const [d, s] = [get('doors'), get('stairs')]; if (d && s && ratio(d.k, s.k) < 1.13) return { k: Math.sqrt(d.k * s.k), by: 'agreed', sure: false, choices: clues }; // on real plans still up to 15% out
  return { k: plan.mPerPx, by: 'guess', sure: false, choices: clues };
}
// A picture stretched one way: the printed widths and depths then give two different scales, by the same amount in every room.
// pairs: for each room, the scale of its depth over that of its width. Returns how much taller the picture should be.
// Labels are not always exact, so this is only ever a question to the owner.
export function stretchOf(pairs = []) {
  const m = median(pairs); return pairs.length >= 3 && ratio(m, 1) > 1.06 && ratio(m, 1) < 1.5 && pairs.filter((r) => ratio(r, m) < 1.035).length >= Math.max(3, pairs.length * 0.6) ? m : 1;
}

// ---- Changes ----
// Repairs and answers are kept as small changes on top of the plan as it was read, so any of them can be taken back.
export function applyChanges(plan, changes) {
  let now = plan;
  for (const c of changes) {
    if (c.do === 'shut') now = { ...now, openings: now.openings.filter((o) => o.id !== c.opening) };
    if (c.do === 'kind') now = { ...now, openings: now.openings.map((o) => (o.id === c.opening ? { ...o, type: c.type } : o)) };
    if (c.do === 'wall') now = { ...now, walls: [...now.walls, { id: c.id, x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2, t: c.t }], openings: c.door ? [...now.openings, { id: `${c.id}d`, wall: c.id, ...c.door }] : now.openings };
    if (c.do === 'open') { // takes away the part of a wall between a and b
      const w = now.walls.find((q) => q.id === c.wall); if (!w) continue; const n = wallLength(w), id2 = `${w.id}b`, parts = [[0, c.a, w.id], [c.b, n, id2]].filter(([a, b]) => b - a > w.t);
      now = { ...now, walls: now.walls.flatMap((q) => (q === w ? parts.map(([a, b, id]) => ({ ...along(w, a, b), id })) : [q])), openings: now.openings.flatMap((o) => { if (o.wall !== w.id) return [o]; const p = parts.find(([a, b]) => o.pos > a && o.pos < b); return p ? [{ ...o, wall: p[2], pos: o.pos - p[0] }] : []; }) };
    }
    if (c.do === 'size') now = { ...now, mPerPx: c.k, scaleSet: c.set !== false, sizeBy: c.by };
  }
  return now;
}
const wallOf = (l, more = {}) => ({ do: 'wall', id: newId('w'), x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, t: l.t, ...more });
const doorIn = (l, k) => { const n = wallLength(l); return { type: 'door', pos: n / 2, width: Math.min(n * 0.8, DOOR / k), hinge: 0, side: 1 }; };

// ---- Gaps and walls ----
// most: the largest scale any clue gives, so that a break called narrow is narrow whichever clue is right.
// image: { data, width, height }, already dark on light. Returns { repairs: [{ id, text, line, change }], questions: [{ id, text, line, options }] }.
export function checkWalls(plan, image, most = plan.mPerPx) {
  const repairs = [], questions = []; if (plan.walls.length < 3) return { repairs, questions };
  const pic = prover(image, plan), k = plan.mPerPx, T = median(plan.walls.map((w) => w.t)); let now = plan, n = 0;
  const fix = (text, line, change) => { repairs.push({ id: `r${n++}`, text, line, change }); now = applyChanges(now, [change]); };
  const ask = (kind, text, line, options) => questions.push({ id: `q${n++}`, kind, text, line, options });
  const cm = (px) => `${Math.round((px * k * 100) / 5) * 5} cm`, onStairs = (l) => (plan.stairs ?? []).some((s) => Math.min(l.x1, l.x2) < s.x2 && Math.max(l.x1, l.x2) > s.x1 && Math.min(l.y1, l.y2) < s.y2 && Math.max(l.y1, l.y2) > s.y1);

  // 1. Doors and windows read where the picture shows wall, and breaks too narrow to walk through.
  for (const o of plan.openings) {
    const w = plan.walls.find((q) => q.id === o.wall); if (!w || o.hinge !== undefined) continue;
    const line = along(w, o.pos - o.width / 2, o.pos + o.width / 2), seen = pic.look(along(w, o.pos - o.width / 2 + w.t * 0.15, o.pos + o.width / 2 - w.t * 0.15));
    if (provesWall(seen, w.t)) fix(o.type === 'window' ? 'A pale part of a wall was read as a window. It is wall.' : 'A pale part of a wall was read as an opening. It is wall.', line, { do: 'shut', opening: o.id });
    else if (paleBand(seen, w.t) && o.width * k > 0.4 && (seen.uneven < 0.3 || !['window', 'sliding'].includes(o.type))) ask('pale', 'This part of the wall is pale or unclear in the picture. What is it?', line, [['A wall', [{ do: 'shut', opening: o.id }]], [o.type === 'window' ? 'A window' : 'An opening or door', []]]);
    else if (o.width * most < 0.4 && provesOpen(seen)) fix(`Joined a wall across a break of ${cm(o.width)}, too narrow for a door.`, line, { do: 'shut', opening: o.id });
    else if (o.width * k < 0.55 && !['window', 'sliding'].includes(o.type) && provesOpen(seen)) ask('narrow', `There is a small break in this wall (about ${cm(o.width)}). What is it?`, line, [['Solid wall', [{ do: 'shut', opening: o.id }]], ['Open, as drawn', []]]);
  }

  // 2. Walls that stop short of the next one.
  const loose = () => now.walls.flatMap((w) => [[w.x1, w.y1], [w.x2, w.y2]].filter(([x, y]) => !now.walls.some((q) => q !== w && off(x, y, q) < Math.max(T, w.t) * 1.2)).map(([x, y]) => ({ x, y, w })));
  const fromEnd = (l, ends) => ends.find((e) => Math.hypot(e.x - l.x1, e.y - l.y1) < 1);
  for (const c of gaps(now, T, k)) {
    const e = fromEnd(c, loose()); if (!e) continue; const line = { ...c, t: e.w.t }, n = wallLength(line), s = pic.look({ ...along(line, Math.min(n / 3, T * 0.6), n - Math.min(n / 3, T * 0.6)), t: e.w.t });
    if (provesWall(s, line.t)) fix('Continued a wall to the next one, where the picture shows a paler wall.', line, wallOf(line));
  }

  // 3. Wall drawn in the picture that was not read.
  for (const b of missedInk(pic, now, T)) {
    const line = b.up ? { x1: b.m, y1: b.a, x2: b.m, y2: b.b, t: b.t } : { x1: b.a, y1: b.m, x2: b.b, y2: b.m, t: b.t }, length = (b.b - b.a) * k; if (length < 0.45 || onStairs(line)) continue;
    const s = pic.look(line), touch = now.walls.filter((w) => off(line.x1, line.y1, w) < T * 1.6 || off(line.x2, line.y2, w) < T * 1.6), same = plan.walls.some((w) => ratio(w.t, b.t) < 1.25);
    // Pull its ends onto the walls they meet.
    for (const w of touch) if (upright(w) !== b.up) for (const p of [1, 2]) if (off(line[`x${p}`], line[`y${p}`], w) < T * 1.6) { if (b.up) line[`y${p}`] = w.y1; else line[`x${p}`] = w.x1; }
    if (touch.length && same && provesWall(s, b.t) && s.strength > 0.85) fix('Added a wall that is drawn in the picture but was missed.', line, wallOf(line));
    else if (touch.length && s.full > 0.9 && s.tint < 0.25 && (length > 0.8 || (s.strength > 0.85 && s.uneven < 0.3))) ask('ink', 'Is this a wall?', line, [['Yes, a wall', [wallOf(line)]], ['No', []]]);
  }

  // 4. Wall that was read where the picture shows nothing.
  for (const w of now.walls) {
    if (repairs.some((r) => r.change.id === w.id)) continue; const L = wallLength(w), cuts = now.openings.filter((o) => o.wall === w.id).sort((p, q) => p.pos - q.pos); let from = 0;
    for (const o of [...cuts, { pos: L * 2, width: L * 2 }]) {
      const to = Math.min(L, o.pos - o.width / 2); if ((to - from) * k > 0.5 && to - from > w.t * 2) { const line = along(w, from, to); if (provesOpen(pic.look(along(w, from + w.t, to - w.t)))) ask('empty', 'I see no line here. Is there a wall?', line, [['Yes, a wall', []], ['No, it is open', [{ do: 'open', wall: w.id, a: from, b: to }]]]); }
      from = o.pos + o.width / 2;
    }
  }

  // An empty break in the outside wall, on a plan that draws its other doors.
  const M0 = map(now), outer = (o, w) => { const p = along(w, o.pos, o.pos), q = M0.geo.fromPlan(p.x1, p.y1), up = upright(w), d = w.t * k / 2 + CELL * 2.5, cell = (s) => M0.grid.cells[Math.floor((q.z + (up ? 0 : d * s)) / CELL) * M0.grid.cols + Math.floor((q.x + (up ? d * s : 0)) / CELL)]; return (cell(1) === 0) !== (cell(-1) === 0); };
  if (now.openings.some((o) => o.hinge !== undefined)) for (const o of now.openings) {
    const w = now.walls.find((q) => q.id === o.wall); if (!w || o.hinge !== undefined || !['door', 'opening'].includes(o.type) || !outer(o, w) || !provesOpen(pic.look(along(w, o.pos - o.width / 2 + w.t * 0.3, o.pos + o.width / 2 - w.t * 0.3)))) continue;
    ask('bare', `The outside wall has an empty break here (${lengthOf(o.width * k)}) with no door drawn. What is it?`, along(w, o.pos - o.width / 2, o.pos + o.width / 2), [['A door', []], ['A window', [{ do: 'kind', opening: o.id, type: 'window' }]], ['Solid wall', [{ do: 'shut', opening: o.id }]]]);
  }

  // 5. Gaps that change the home: part of it lies open to the outside, or a line that may be a wall would part a room.
  let M = map(now); const ends = loose(); let shut = now; const asked = [];
  for (const c of gaps(now, T, k)) {
    if (questions.filter((q) => q.kind === 'side' || q.kind === 'line').length >= 4) break;
    const e = fromEnd(c, ends); if (!e || c.len < T * 1.5 || onStairs(c) || asked.some((q) => Math.hypot(q.x1 - c.x1, q.y1 - c.y1) < T * 2 || Math.hypot(q.x2 - c.x1, q.y2 - c.y1) < T * 2)) continue;
    const line = { x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2, t: e.w.t }, next = applyChanges(shut, [wallOf(line)]), N = map(next); if (N.rooms.length <= M.rooms.length || N.grid.cells.length !== M.grid.cells.length) continue;
    const fresh = N.rooms.filter((r) => r.area > 2.5 && r.cells.filter((i) => M.grid.cells[i] === 0).length > r.cells.length * 0.7);
    const outdoors = (r) => (plan.areas ?? []).some((g) => { const p = N.geo.fromPlan(g.x1, g.y1), q = N.geo.fromPlan(g.x2, g.y2); return r.cells.filter((i) => { const x = (i % N.grid.cols) * CELL, z = Math.floor(i / N.grid.cols) * CELL; return x > p.x && x < q.x && z > p.z && z < q.z; }).length > r.cells.length * 0.5; });
    const s = pic.look({ ...along(line, T * 0.6, wallLength(line) - T * 0.6), t: line.t }), options = [['A wall', [wallOf(line)]], ['A door', [wallOf(line, { door: doorIn(line, k) })]], ['Open, as drawn', []]];
    if (fresh.length) { if (fresh.every(outdoors)) continue; ask('side', `This part of the home is open to the outside here (${lengthOf(c.len * k)}). What is there?`, line, options); }
    else if (s.known && s.lines > 0.85 && !provesOpen(s) && N.rooms.filter((r) => r.area > 1.5).length > M.rooms.filter((r) => r.area > 1.5).length) ask('line', `A thin line carries on from this wall (${lengthOf(c.len * k)}). What is it?`, line, options);
    else continue;
    asked.push(line); shut = next; M = N;
  }
  return { repairs, questions };
}

// Bars of ink as thick and as dark as the walls that no wall was read on. Native pixels.
function missedInk({ at, wall, W, H }, plan, T) {
  const xs = plan.walls.flatMap((w) => [w.x1, w.x2]), ys = plan.walls.flatMap((w) => [w.y1, w.y2]), x0 = Math.max(0, Math.floor(Math.min(...xs) - T * 2)), y0 = Math.max(0, Math.floor(Math.min(...ys) - T * 2)), w = Math.min(W, Math.ceil(Math.max(...xs) + T * 2)) - x0, h = Math.min(H, Math.ceil(Math.max(...ys) + T * 2)) - y0;
  if (w < 5 || h < 5 || T < 3) return []; const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = at(x + x0 + 0.5, y + y0 + 0.5); if (Math.hypot(c[0] - wall[0], c[1] - wall[1], c[2] - wall[2]) < 45) ink[y * w + x] = 1; }
  const clear = (l, t) => { const n = Math.max(1, wallLength(l)), r = t / 2 + 1.5; for (let y = Math.max(0, Math.floor(Math.min(l.y1, l.y2) - r - y0)); y < Math.min(h, Math.max(l.y1, l.y2) + r - y0); y++) for (let x = Math.max(0, Math.floor(Math.min(l.x1, l.x2) - r - x0)); x < Math.min(w, Math.max(l.x1, l.x2) + r - x0); x++) if (n < 2 || off(x + x0 + 0.5, y + y0 + 0.5, l) <= r) ink[y * w + x] = 0; };
  for (const l of plan.walls) clear(l, l.t); const thin = Math.min(...plan.walls.map((q) => q.t)) * 0.5, out = [];
  // Each direction by itself: only ink in runs longer than a wall is thick, so the arms of an L are found one by one.
  for (const up of [false, true]) {
    const keep = new Uint8Array(w * h), [m, n] = up ? [w, h] : [h, w], id = (j, i) => (up ? i * w + j : j * w + i);
    for (let j = 0; j < m; j++) for (let i = 0, from = -1; i <= n; i++) { if (i < n && ink[id(j, i)]) { if (from < 0) from = i; } else if (from >= 0) { if (i - from >= T * 2.2) for (let q = from; q < i; q++) keep[id(j, q)] = 1; from = -1; } }
    for (let i = 0; i < w * h; i++) if (keep[i]) {
      const list = [i]; keep[i] = 0; let x1 = w, x2 = 0, y1 = h, y2 = 0;
      for (let c = 0; c < list.length; c++) { const p = list[c], x = p % w, y = (p - x) / w; x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (a >= 0 && b >= 0 && a < w && b < h && keep[b * w + a]) { keep[b * w + a] = 0; list.push(b * w + a); } }
      const a = x2 - x1 + 1, b = y2 - y1 + 1, [t, long] = up ? [a, b] : [b, a]; if (t < Math.max(3, thin) || t > T * 1.7 || long < t * 2.2 || list.length < a * b * 0.85) continue;
      out.push(up ? { up, m: x0 + (x1 + x2 + 1) / 2, a: y0 + y1, b: y0 + y2 + 1, t } : { up, m: y0 + (y1 + y2 + 1) / 2, a: x0 + x1, b: x0 + x2 + 1, t });
    }
  }
  return out;
}

// Everything together, for one floor. votes: the printed sizes that were read.
export function checkPlan(plan, image, votes = []) {
  const size = settleSize(plan, votes), base = size.by === 'agreed' ? { ...plan, mPerPx: size.k, sizeBy: 'agreed' } : { ...plan, sizeBy: size.by }, found = checkWalls(base, image, size.by === 'printed' ? size.k : Math.max(base.mPerPx, ...size.choices.map((c) => c.k)));
  return { plan: base, size, repairs: found.repairs, questions: found.questions };
}
// The size question, answered with one real measurement: metres for the whole width or depth.
export const sizeFrom = (plan, metres, wide) => { const o = outerSize(plan); return o && metres > 1 && metres < 200 ? { do: 'size', k: metres / (wide ? o.w : o.h), by: 'user' } : null; };

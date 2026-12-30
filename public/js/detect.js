// Finds straight walls, doors and windows in a floor plan image, on the device.
// Input: { data: RGBA bytes, width, height }. Output is in the same pixels.
//
// Walls are drawn thicker than furniture, stairs and lettering. The reader looks for that
// difference in each plan, keeps only the thick ink, and then studies the gaps in it.
export const TREAD = 0.28; // metres, the usual depth of an indoor step
const WORK = 1600; // every image is read at this size, so small web images keep their detail

export function detectPlan(image) {
  const k = WORK / Math.max(image.width, image.height);
  const { N, W, H } = prepare(image, k), F = flatten(N, W, H);
  const ink = new Uint8Array(N.length);
  for (let i = 0; i < N.length; i++) ink[i] = N[i] < 0.62 ? 1 : 0;
  const stairs = findStairs(F, W, H);
  const vivid = vividWalls(image, k, W, H), solid = vivid && readSolid(N, F, vivid, W, H, colourAt(image, k), true);
  let result = (solid?.walls.length > 4 ? solid : null) ?? readSolid(N, F, ink, W, H, colourAt(image, k)) ?? readThin(N, F, ink, W, H);
  // Walls drawn as two edges come out as pairs. Fill them in and read again.
  if (result !== solid && paired(result.walls) > 0.4) { const full = fillEdges(N, F, W, H), again = full && readSolid(N, F, full, W, H, colourAt(image, k), true); if (again?.walls.length > 4 && paired(again.walls) < paired(result.walls) * 0.5) result = Object.assign(again, { edges: true }); }
  if (result.solid) linkCorners(result, F, W, H);
  for (const w of result.walls) for (const p of ['x1', 'y1', 'x2', 'y2', 't']) w[p] /= k;
  for (const o of result.openings) { o.pos /= k; o.width /= k; }
  dropLining(result); result.stairs = fitStairs(stairs.flights, result, k);
  result.areas = findOutdoors(F, W, H, result, k, image);
  result.stairs.push(...outsideSteps(stairs, result, k));
  // Some plans draw no door swings at all. The depth of a stair tread then tells how wide each gap really is.
  const tread = median(result.stairs.filter((s) => !s.out).map((s) => (s.along ? s.y2 - s.y1 : s.x2 - s.x1) / s.steps));
  if (tread && !result.openings.some((o) => o.hinge !== undefined)) for (const o of result.openings) {
    const m = (o.width * TREAD) / tread;
    if (o.type === 'door' && m > 1.5) o.type = beside(result, o) ? 'sliding' : 'opening';
    else if (o.type === 'sliding' && m < 1.2) o.type = 'door';
  }
  // Wide glass that opens onto a porch or veranda is a sliding door. If no other door leads there and it is not very wide, it is the front door with
  // glass beside it.
  const door = median(result.openings.filter((o) => o.type === 'door').map((o) => o.width));
  const entry = result.openings.some((o) => o.type === 'door' && beside(result, o));
  for (const o of result.openings) {
    if (o.type !== 'window' || !door || o.width < door * 1.6) continue;
    if (beside(result, o)) o.type = entry || o.width > door * 2.6 ? 'sliding' : 'door';
  }
  return result;
}
// Share of the wall length that has a second wall running close beside it. Real homes have very little of that.
export function paired(walls) {
  const flat = walls.map((w) => (Math.abs(w.x1 - w.x2) < Math.abs(w.y1 - w.y2) ? { up: true, b: w.x1, p: Math.min(w.y1, w.y2), q: Math.max(w.y1, w.y2) } : { up: false, b: w.y1, p: Math.min(w.x1, w.x2), q: Math.max(w.x1, w.x2) }));
  const size = Math.max(...flat.map((w) => w.q)) - Math.min(...flat.map((w) => w.p)); let all = 0, two = 0;
  for (const w of flat) { const L = w.q - w.p; all += L; let most = 0; for (const v of flat) if (v !== w && v.up === w.up && Math.abs(v.b - w.b) < size * 0.032) most = Math.max(most, Math.min(v.q, w.q) - Math.max(v.p, w.p)); two += Math.max(0, most); }
  return all ? two / all : 0;
}
// Two corners of the house with no wall between them, though the picture shows one: a wall of glass, or a short wall
// at an angle, often with a door in it. Works at reading size.
function linkCorners(result, F, W, H) {
  const { walls, openings } = result; if (walls.length < 4) return;
  const T = median(walls.map((w) => w.t)), xs = walls.flatMap((w) => [w.x1, w.x2]), ys = walls.flatMap((w) => [w.y1, w.y2]), size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), nodes = [];
  for (const w of walls) for (const [x, y] of [[w.x1, w.y1], [w.x2, w.y2]]) if (!nodes.some((n) => Math.hypot(n.x - x, n.y - y) < T)) nodes.push({ x, y });
  const at = (x, y) => { x = Math.round(x); y = Math.round(y); let m = 1; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = x + i, b = y + j; if (a >= 0 && b >= 0 && a < W && b < H) m = Math.min(m, F[b * W + a]); } return m; };
  const crosses = (p, q) => walls.some((w) => { // some wall already runs there
    for (let i = 1; i < 12; i++) { const x = p.x + ((q.x - p.x) * i) / 12, y = p.y + ((q.y - p.y) * i) / 12, L2 = (w.x2 - w.x1) ** 2 + (w.y2 - w.y1) ** 2 || 1, u = Math.max(0, Math.min(1, ((x - w.x1) * (w.x2 - w.x1) + (y - w.y1) * (w.y2 - w.y1)) / L2)); if (Math.hypot(x - w.x1 - (w.x2 - w.x1) * u, y - w.y1 - (w.y2 - w.y1) * u) < T * 0.8 && i > 2 && i < 10) return true; } return false; });
  // What is drawn along a line of a wall's width: solid wall, two thin faces, or nothing.
  const study = (p, q) => {
    const L = Math.hypot(q.x - p.x, q.y - p.y), u = [(q.x - p.x) / L, (q.y - p.y) / L], tone = (a, b) => at(p.x + u[0] * a - u[1] * b, p.y + u[1] * a + u[0] * b), row = [];
    const face = (a, b) => { let m = 1; for (let d = -3; d <= 3; d++) m = Math.min(m, tone(a, b + d)); return m; }; let ends = 0;
    for (let a = 0; a < L; a += 2) row.push([-0.3, 0, 0.3].every((k) => tone(a, k * T) < 0.5) ? 2 : Math.max(face(a, -T / 2), face(a, T / 2)) < 0.9 ? 1 : 0);
    for (let a = T / 2; a < T * 2; a++) for (const v of [a, L - a]) if (Math.max(face(v, -T / 2), face(v, T / 2)) < 0.4) ends++;
    return { L, tone, row, ends: ends / (T * 3), // glass is set between short ends of real wall, unlike a balcony rail
      drawn: row.filter(Boolean).length / row.length, full: row.filter((v) => v === 2).length / row.length };
  };
  const outside = outsideTest(walls, (w) => [Math.min(w.x1, w.x2), Math.min(w.y1, w.y2), Math.max(w.x1, w.x2), Math.max(w.y1, w.y2)], [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], T);
  let n = 0; const add = (p, q, gap) => { const id = `k${n++}`; walls.push({ id, x1: p.x, y1: p.y, x2: q.x, y2: q.y, t: T }); if (gap) openings.push({ id: `${id}_0`, wall: id, ...gap }); };
  nodes.forEach((p, i) => nodes.slice(i + 1).forEach((q) => {
    const dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y), d = Math.hypot(dx, dy), straight = Math.min(dx, dy) < T * 1.1, slant = Math.min(dx, dy) > T * 1.4 && Math.min(dx, dy) > d * 0.3;
    if (d < T * 3 || d > size * (straight ? 0.35 : 0.16) || !(straight || slant) || crosses(p, q)) return;
    let best = null; const moves = [-0.5, 0, 0.5].map((v) => v * T), test = (P, Q) => { const r = study(P, Q); if (r.drawn > (slant ? 0.9 : 0.95) && (slant ? r.full > 0.1 : r.ends > 0.5) && (!best || r.drawn + r.full * 0.3 > best.score)) best = { ...r, P, Q, score: r.drawn + r.full * 0.3 }; };
    if (slant) { for (const a of moves) for (const b of moves) for (const c of moves) for (const e of moves) test({ x: p.x + a, y: p.y + b }, { x: q.x + c, y: q.y + e }); }
    else {
      // Glass stands between the home and the open air.
      const m = [(p.x + q.x) / 2, (p.y + q.y) / 2], o = T * 2.5, airy = dx < dy ? outside(m[0] - o, m[1]) || outside(m[0] + o, m[1]) : outside(m[0], m[1] - o) || outside(m[0], m[1] + o); if (!airy) return;
      const key = dx < dy ? 'x' : 'y'; for (let v = Math.min(p[key], q[key]) - T / 2; v <= Math.max(p[key], q[key]) + T / 2; v += 2) test({ ...p, [key]: v }, { ...q, [key]: v });
      if (best) { p = best.P; q = best.Q; }
    }
    if (!best) return;
    // The longest stretch that is not solid is the door or the glass.
    let from = -1, gap = [0, 0]; best.row.concat(2).forEach((v, j) => { if (v !== 2) { if (from < 0) from = j; } else { if (from >= 0 && j - from > gap[1] - gap[0]) gap = [from, j]; from = -1; } });
    const [a1, a2] = [gap[0] * 2, Math.min(best.L, gap[1] * 2)]; if (a2 - a1 < T) { if (best.full > 0.8) add(p, q); return; }
    const swing = findSwing(best, a1, a2, 0, T, 0.75); if (slant ? !swing : !swing && a2 - a1 < size * 0.05) return;
    const s = d / best.L; add(p, q, { type: swing ? 'door' : 'window', pos: ((a1 + a2) / 2) * s, width: (a2 - a1) * s, ...(swing ? { hinge: swing.hinge, side: swing.side } : {}) });
  }));
}
// Many plans draw a wall as its two edges, with colour or nothing between them. Gives the ink with such walls filled in,
// or null when the plan is not drawn that way.
function fillEdges(N, F, W, H) {
  const ink = new Uint8Array(N.length); for (let i = 0; i < ink.length; i++) ink[i] = N[i] < 0.72 && F[i] < 0.86 ? 1 : 0;
  const dim = Math.max(W, H), { h, v } = runLengths(ink, W, H), pairs = [];
  for (const axis of [0, 1]) {
    const A = axis ? H : W, B = axis ? W : H, along = axis ? v : h, across = axis ? h : v, at = axis ? (a, b) => a * W + b : (a, b) => b * W + a;
    const segs = trace(A, B, (a, b) => { const i = at(a, b); return ink[i] && along[i] >= dim * 0.012 && across[i] <= 9; }, 1.5).filter((s) => s.a2 - s.a1 >= dim * 0.012).sort((p, q) => p.b - q.b);
    segs.forEach((s, i) => { for (let j = i + 1; j < segs.length && segs[j].b - s.b < dim * 0.026; j++) {
      const o = segs[j], a1 = Math.max(s.a1, o.a1), a2 = Math.min(s.a2, o.a2), gap = o.b - s.b; if (gap < 5 || a2 - a1 < Math.max(gap * 1.2, dim * 0.012)) continue;
      let dark = 0, sum = 0, n = 0; const lo = Math.ceil(s.b + s.t / 2 + 1), hi = Math.floor(o.b - o.t / 2 - 1); if (hi < lo) continue;
      for (let a = Math.round(a1); a < a2; a++) { let m = 1; for (let b = lo; b <= hi; b++) { const g = N[at(a, b)]; if (g < m) m = g; } if (m < 0.62) dark++; sum += N[at(a, (lo + hi) >> 1)]; n++; }
      if (dark > n * 0.12) continue; // something else is drawn in between
      let edge = 0; for (const q of [s, o]) for (let a = Math.round(a1); a < a2; a++) edge += N[at(a, Math.round(q.b - 0.5))];
      pairs.push({ axis, at, a1, a2, b1: s.b, b2: o.b, gap, len: a2 - a1, shade: sum / n, edge: edge / n / 2 });
    } });
  }
  const total = (l) => l.reduce((m, p) => m + p.len, 0); let list = pairs;
  const tinted = list.filter((p) => p.shade < 0.93 && p.shade > p.edge + 0.08); if (total(tinted) > dim * 1.2) list = tinted; // coloured walls stand out from furniture
  const usual = median(list.flatMap((p) => Array(Math.round(p.len / 8)).fill(p.edge))); list = list.filter((p) => p.edge < usual + 0.2); // window glass and cupboards have paler lines
  if (total(list) < dim * 1.2) return null;
  // Where another wall joins, one edge stops for the width of that wall: carry on over it.
  for (const p of [...list]) for (const q of list) if (q.axis === p.axis && Math.abs(q.b1 - p.b1) < 3 && Math.abs(q.b2 - p.b2) < 3 && q.a1 > p.a2 && q.a1 - p.a2 < Math.max(p.gap, 14) * (q.shade < 0.93 ? 4.5 : 1.8)) {
    const mid = Math.round((p.b1 + p.b2) / 2), short = q.a1 - p.a2 < Math.max(p.gap, 14) * 1.8; let open = true, tint = 0; for (let a = Math.round(p.a2); a < q.a1; a++) { const g = N[p.at(a, mid)]; if (g < 0.62) open = false; else if (g < 0.93) tint++; }
    if (open && (short || tint > (q.a1 - p.a2) * 0.9)) list.push({ ...p, a1: p.a2, a2: q.a1 });
  }
  const out = new Uint8Array(ink.length); for (const p of list) for (let a = Math.round(p.a1); a < p.a2; a++) for (let b = Math.floor(p.b1); b <= p.b2; b++) out[p.at(a, b)] = 1;
  return out;
}
// Whether a door or window stands at the edge of a porch or balcony.
function beside({ walls, areas }, o) {
  const w = walls.find((q) => q.id === o.wall), L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1), x = w.x1 + ((w.x2 - w.x1) * o.pos) / L, y = w.y1 + ((w.y2 - w.y1) * o.pos) / L, r = w.t * 1.5 + 2;
  return areas.some((a) => a.kind === 'patio' && x > a.x1 - r && x < a.x2 + r && y > a.y1 - r && y < a.y2 + r);
}

// A dark sofa or cupboard pushed against a wall looks like a second wall touching the first.
function dropLining(result) {
  const line = (w) => (Math.abs(w.x1 - w.x2) < Math.abs(w.y1 - w.y2) ? { b: w.x1, p: Math.min(w.y1, w.y2), q: Math.max(w.y1, w.y2), up: true } : { b: w.y1, p: Math.min(w.x1, w.x2), q: Math.max(w.x1, w.x2), up: false }), gone = new Set();
  for (const w of result.walls) for (const v of result.walls) {
    if (w === v || gone.has(v.id)) continue; const a = line(w), b = line(v); if (a.up !== b.up || a.q - a.p >= b.q - b.p) continue;
    const gap = Math.abs(a.b - b.b) - (w.t + v.t) / 2; if (gap < w.t * 0.4 && Math.abs(a.b - b.b) > w.t * 0.5 && Math.min(a.q, b.q) - Math.max(a.p, b.p) > (a.q - a.p) * 0.9) { gone.add(w.id); break; }
  }
  result.walls = result.walls.filter((w) => !gone.has(w.id)); result.openings = result.openings.filter((o) => !gone.has(o.wall));
}

// Classic blueprints are light on dark. Turns those into dark on light, in place; returns whether it did.
export function invertIfDark({ data }) {
  const list = [], step = Math.max(1, Math.floor(data.length / 4 / 20000)) * 4;
  for (let i = 0; i < data.length; i += step) list.push(0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]);
  const page = median(list), k = 250 / (255 - page); // the page becomes near white, so text stands out
  if (page > 125) return false;
  for (let i = 0; i < data.length; i += 4) { const v = Math.min(255, (255 - (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2])) * k); data[i] = data[i + 1] = data[i + 2] = v; }
  return true;
}

// Grey levels at working size, divided by the local paper colour: 1 is paper, 0 is black.
function prepare({ data, width, height }, k) {
  const W = Math.max(1, Math.round(width * k)), H = Math.max(1, Math.round(height * k));
  const src = new Float32Array(width * height);
  for (let i = 0; i < src.length; i++) {
    const a = data[i * 4 + 3] / 255;
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], vivid = Math.max(r, g, b) - Math.min(r, g, b);
    // Vivid colours count as dark, so bright green or red walls are seen; pale floors do not.
    src[i] = Math.max(0, 0.3 * r + 0.59 * g + 0.11 * b - Math.max(0, vivid - 120) * 0.8) * a + 255 * (1 - a);
  }
  const g = new Float32Array(W * H), box = Math.max(1, Math.round(1 / k)); // average when shrinking
  const at = (x, y) => src[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let j = 0; j < box; j++) for (let i = 0; i < box; i++) {
      const sx = (x + (i + 0.5) / box) / k - 0.5, sy = (y + (j + 0.5) / box) / k - 0.5, x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
      sum += (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
    }
    g[y * W + x] = sum / (box * box);
  }
  // Paper colour per tile is a high percentile, smoothed, so shadows in photos do not matter.
  const S = 80, cw = Math.ceil(W / S) + 1, ch = Math.ceil(H / S) + 1, tile = new Float32Array(cw * ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const list = [];
    for (let y = Math.max(0, j * S - S); y < Math.min(H, j * S + S); y += 5) for (let x = Math.max(0, i * S - S); x < Math.min(W, i * S + S); x += 5) list.push(g[y * W + x]);
    list.sort((p, q) => p - q); tile[j * cw + i] = Math.max(60, list[Math.floor(list.length * 0.8)] ?? 255);
  }
  const N = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = Math.floor(x / S), j = Math.floor(y / S), fx = x / S - i, fy = y / S - j, c = j * cw + i;
    const paper = (tile[c] * (1 - fx) + tile[c + 1] * fx) * (1 - fy) + (tile[c + cw] * (1 - fx) + tile[c + cw + 1] * fx) * fy;
    N[y * W + x] = Math.min(1, g[y * W + x] / paper);
  }
  return { N, W, H };
}

// Takes out floor colour, tiles and shading, so only thin lines such as glass and door swings stay dark.
export function flatten(N, W, H, R = 6) {
  const a = new Float32Array(N.length), b = new Float32Array(N.length), size = 2 * R + 1;
  // Largest (or smallest) value within R along rows (step 1) or columns (step W), from running values in blocks.
  const pass = (src, out, step, most) => {
    const len = step === 1 ? W : H, lines = step === 1 ? H : W, jump = step === 1 ? W : 1, n = len + 2 * R, none = most ? -Infinity : Infinity;
    const v = new Float32Array(n), left = new Float32Array(n), right = new Float32Array(n), pick = most ? (p, q) => (p > q ? p : q) : (p, q) => (p < q ? p : q);
    for (let l = 0; l < lines; l++) {
      v.fill(none); for (let i = 0; i < len; i++) v[i + R] = src[l * jump + i * step];
      for (let i = 0; i < n; i++) left[i] = i % size ? pick(left[i - 1], v[i]) : v[i];
      for (let i = n - 1; i >= 0; i--) right[i] = i === n - 1 || (i + 1) % size === 0 ? v[i] : pick(right[i + 1], v[i]);
      for (let i = 0; i < len; i++) out[l * jump + i * step] = pick(right[i], left[i + 2 * R]);
    }
  };
  pass(N, a, 1, true); pass(a, b, W, true); pass(b, a, 1, false); pass(a, b, W, false);
  for (let i = 0; i < b.length; i++) b[i] = Math.min(1, N[i] / Math.max(0.05, b[i]));
  return b;
}
// A flight of stairs is a row of short parallel lines, evenly spaced. Gives { x1, y1, x2, y2, along, steps }, along 0 = the row runs left to right.
function findStairs(F, W, H) {
  const dim = Math.max(W, H), mark = new Uint8Array(F.length); for (let i = 0; i < F.length; i++) mark[i] = F[i] < 0.87 ? 1 : 0;
  const { h, v } = runLengths(mark, W, H), least = dim * 0.022;
  const [level, upright] = [0, 1].map((axis) => {
    const A = axis ? H : W, B = axis ? W : H, along = axis ? v : h, across = axis ? h : v;
    const raw = trace(A, B, (a, b) => { const i = axis ? a * W + b : b * W + a; return mark[i] && along[i] >= least * 0.4 && across[i] <= 9; }, 2).filter((s) => s.a2 - s.a1 >= least * 0.4).sort((p, q) => p.a1 - q.a1), out = [];
    for (const s of raw) { const p = out.find((q) => Math.abs(q.b - s.b) < 2.5 && s.a1 - q.a2 < 14 && s.a1 >= q.a1); if (p) p.a2 = Math.max(p.a2, s.a2); else out.push({ ...s }); }
    return out.filter((s) => s.a2 - s.a1 >= least).sort((p, q) => p.b - q.b);
  });
  const flights = [];
  [[upright, level, 0], [level, upright, 1]].forEach(([treads, cross, along]) => {
    const chains = [];
    treads.forEach((first, i) => treads.slice(i + 1).forEach((second) => {
      const gap = second.b - first.b, len = first.a2 - first.a1;
      if (gap < 9 || gap > dim * 0.04 || len < gap * 1.8 || len > gap * 11) return;
      const like = (s) => Math.min(s.a2, first.a2) - Math.max(s.a1, first.a1) > 0.55 * Math.max(len, s.a2 - s.a1);
      if (!like(second)) return;
      // An arrow or a printed size can hide a line or two, so the next may be further on.
      const chain = [first, second]; let n = 1;
      for (;;) {
        const last = chain.at(-1), at = (m) => treads.find((s) => like(s) && Math.abs(s.b - last.b - gap * m) < Math.max(2.2, gap * 0.16)), m = [1, 2, 3].find(at);
        if (!m) break; chain.push(at(m)); n += m;
      }
      if (chain.length >= 4 && chain.length >= n * 0.65) chains.push({ chain, steps: n, gap: (chain.at(-1).b - first.b) / n });
    }));
    const taken = new Set();
    for (const { chain, gap, steps } of chains.sort((p, q) => q.chain.length - p.chain.length)) {
      if (chain.some((s) => taken.has(s))) continue;
      const part = (key, q) => chain.map((s) => s[key]).sort((x, y) => x - y)[Math.round((chain.length - 1) * q)], a1 = part('a1', 0.25), a2 = part('a2', 0.75), b1 = chain[0].b, b2 = chain.at(-1).b;
      // Tiles have as many lines the other way; stairs have at most an arrow and a rail.
      if (cross.filter((s) => s.b > a1 + 4 && s.b < a2 - 4 && Math.min(s.a2, b2) - Math.max(s.a1, b1) > (b2 - b1) * 0.6).length > 3) continue;
      chain.forEach((s) => taken.add(s));
      // Very long lines are two flights side by side, up one and back along the other.
      const mid = (a1 + a2) / 2, sides = a2 - a1 > gap * 6 ? [[a1, mid], [mid, a2]] : [[a1, a2]];
      for (const [p, q] of sides) flights.push({ ...(along ? { x1: p, x2: q, y1: b1, y2: b2 } : { x1: b1, x2: b2, y1: p, y2: q }), along, steps, gap });
    }
    // Beside a full flight, the short one after the turn: its lines keep the same spacing, though an arrow may hide one.
    for (const f of flights.filter((q) => q.along === along && q.steps >= 5)) {
      const [f1, f2, g1, g2] = along ? [f.y1, f.y2, f.x1, f.x2] : [f.x1, f.x2, f.y1, f.y2], wide = g2 - g1;
      const near = treads.filter((s) => !taken.has(s) && Math.abs((((s.b - f1) / f.gap) % 1 + 1.5) % 1 - 0.5) < 0.12 && s.b > f1 - f.gap * 1.5 && s.b < f2 + f.gap * 1.5 && Math.abs(s.a2 - s.a1 - wide) < wide * 0.25 && (s.a1 > g2 ? s.a1 - g2 : g1 - s.a2) > -2 && (s.a1 > g2 ? s.a1 - g2 : g1 - s.a2) < wide);
      for (const s of near) {
        if (taken.has(s)) continue; const list = near.filter((q) => !taken.has(q) && Math.abs(q.a1 - s.a1) < 5 && Math.abs(q.a2 - s.a2) < 5); let b1 = list[0].b, b2 = list.at(-1).b;
        const n = Math.round((b2 - b1) / f.gap); if (list.length < 3 || n > list.length) continue; list.forEach((q) => taken.add(q));
        const line = (b) => treads.find((q) => Math.abs(q.b - b) < 2.5 && q.a1 < s.a1 + 5 && q.a2 > s.a2 - 5); // its first line may run on past both flights
        b1 = line(b1 - f.gap)?.b ?? b1; b2 = line(b2 + f.gap)?.b ?? b2;
        flights.push({ ...(along ? { x1: s.a1, x2: s.a2, y1: b1, y2: b2 } : { x1: b1, x2: b2, y1: s.a1, y2: s.a2 }), along, steps: Math.round((b2 - b1) / f.gap), gap: f.gap });
      }
    }
  });
  // Round the corner from a full flight: a leg of only a few steps, starting at the edge of the landing.
  const drawn = (x, y) => { for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (mark[(Math.round(y) + b) * W + Math.round(x) + a]) return true; return false; };
  for (const f of flights.filter((q) => q.steps >= 4)) {
    if (!flights.includes(f)) continue;
    const [l1, l2, g1, g2, lines] = f.along ? [f.y1, f.y2, f.x1, f.x2, upright] : [f.x1, f.x2, f.y1, f.y2, level], wide = g2 - g1, at = (l, g) => (f.along ? drawn(g, l) : drawn(l, g)); let best = null;
    for (const end of [-1, 1]) for (const side of [-1, 1]) {
      const edge = end > 0 ? l2 : l1, from = side > 0 ? g2 : g1, near = (s) => (end > 0 ? s.a1 - edge : edge - s.a2);
      const list = lines.filter((s) => near(s) > -f.gap * 0.4 && near(s) < f.gap * 1.6 && Math.abs(s.a2 - s.a1 - wide) < wide * 0.35), leg = [];
      for (let n = 1; ; n++) { const s = list.find((q) => Math.abs((q.b - from) * side - n * f.gap) < f.gap * 0.22 && (!leg.length || (Math.abs(q.a1 - leg[0].a1) < f.gap * 0.4 && Math.abs(q.a2 - leg[0].a2) < f.gap * 0.4))); if (!s) break; leg.push(s); }
      if (leg.length < (f.steps < 5 ? 4 : 2) || leg.length > 5) continue; const a1 = median(leg.map((s) => s.a1)), a2 = median(leg.map((s) => s.a2)), top = leg.at(-1).b, h = Math.abs(top - from);
      // Both sides of the leg are closed by a line or a wall, and so is the far side of the landing.
      const closed = (l) => { let n = 0; for (let i = 0; i < 10; i++) if (at(l, from + (side * h * (i + 0.5)) / 10)) n++; return n >= 7; }; if (!closed(a1) || !closed(a2)) continue;
      let far = 0; for (let i = 0; i < 10; i++) if (at(end > 0 ? a2 : a1, g1 + (wide * (i + 0.5)) / 10)) far++; if (far < 7) continue;
      const [b1, b2] = [from, top].sort((p, q) => p - q), box = f.along ? { x1: b1, x2: b2, y1: a1, y2: a2 } : { x1: a1, x2: a2, y1: b1, y2: b2 };
      const same = flights.filter((q) => q !== f && q.x1 < box.x2 - 3 && q.x2 > box.x1 + 3 && q.y1 < box.y2 - 3 && q.y2 > box.y1 + 3); if (same.some((q) => q.along === f.along || q.steps > leg.length)) continue;
      if (!best || leg.length > best.n) best = { n: leg.length, same, end, to: end > 0 ? a1 : a2, leg: { ...box, along: f.along ? 0 : 1, steps: leg.length, gap: f.gap } };
    }
    if (!best) continue; for (const q of best.same) flights.splice(flights.indexOf(q), 1); flights.push(best.leg); const key = `${f.along ? 'y' : 'x'}${best.end > 0 ? 2 : 1}`, more = Math.round(Math.abs(best.to - f[key]) / f.gap); f[key] = best.to; f.steps += more; // the line at the landing is part of a longer one
  }
  // Two flights side by side, up one way and back the other, share their lines. An arrow can hide a few of them on one side.
  for (const f of flights) for (const g of flights) {
    if (f === g || f.along !== g.along || f.steps >= g.steps || g.steps < 4) continue; const [l, h, p, q] = f.along ? ['y1', 'y2', 'x1', 'x2'] : ['x1', 'x2', 'y1', 'y2'], wide = f[q] - f[p];
    if (Math.abs(wide - (g[q] - g[p])) > wide * 0.3 || Math.max(g[p] - f[q], f[p] - g[q]) > wide * 1.2 || f[l] < g[l] - f.gap * 0.4 || f[h] > g[h] + f.gap * 0.4) continue;
    const seen = (at) => { let n = 0; for (let i = 0; i < 20; i++) { const c = f[p] + (wide * (i + 0.5)) / 20; if (f.along ? drawn(c, at) : drawn(at, c)) n++; } return n / 20; };
    let ok = true; for (let i = 0; i <= g.steps; i++) { const at = g[l] + ((g[h] - g[l]) * i) / g.steps; if ((at < f[l] - 3 || at > f[h] + 3) && seen(at) < 0.35) ok = false; }
    if (ok) { f[l] = g[l]; f[h] = g[h]; f.steps = g.steps; f.gap = g.gap; }
  }
  // Real flights: five lines or more, or a shorter one that joins them.
  const touch = (p, q) => { const m = p.gap * 5; return p.x1 - m < q.x2 && q.x1 - m < p.x2 && p.y1 - m < q.y2 && q.y1 - m < p.y2 && Math.max(p.gap, q.gap) / Math.min(p.gap, q.gap) < 1.35; };
  const sure = flights.filter((f) => f.steps >= 5);
  return { flights: flights.filter((f) => f.steps >= 5 || sure.some((g) => touch(f, g))), level, upright };
}
// Keeps the flights that make sense in this home, and fits them to the walls beside them. Works in image pixels.
function fitStairs(found, result, k) {
  const { walls, openings } = result; if (!walls.length) return [];
  const xs = walls.flatMap((w) => [w.x1, w.x2]), ys = walls.flatMap((w) => [w.y1, w.y2]), [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const door = median(openings.filter((o) => o.type === 'door' && o.hinge !== undefined).map((o) => o.width)), metre = door / 0.85;
  const upright = (w) => Math.abs(w.x1 - w.x2) < Math.abs(w.y1 - w.y2), mid = (s) => [(s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2];
  const split = (p, q) => { const [a, b] = mid(p), [c, d] = mid(q), beside = p.along === q.along && (p.along ? p.y1 < q.y2 && q.y1 < p.y2 : p.x1 < q.x2 && q.x1 < p.x2); return walls.some((w) => (beside && upright(w) !== Boolean(p.along) ? false : upright(w) ? (a - w.x1) * (c - w.x1) < 0 && Math.max(b, d) > w.y1 && Math.min(b, d) < w.y2 : (b - w.y1) * (d - w.y1) < 0 && Math.max(a, c) > w.x1 && Math.min(a, c) < w.x2)); };
  let list = found.map((s) => ({ x1: s.x1 / k, y1: s.y1 / k, x2: s.x2 / k, y2: s.y2 / k, along: s.along, steps: s.steps })).filter((s) => {
    const [x, y] = mid(s), step = (s.along ? s.y2 - s.y1 : s.x2 - s.x1) / s.steps, wide = s.along ? s.x2 - s.x1 : s.y2 - s.y1;
    // Hangers in a closet and slatted shelves are also rows of lines, but too close together or too short to climb.
    return x > l && x < r && y > t && y < b && (!door || (step > metre * 0.17 && step < metre * 0.45 && wide > metre * 0.4));
  });
  // A short or narrow flight counts only beside a full one, with no wall between them.
  const sure = (s) => s.steps >= 5 && (s.along ? s.x2 - s.x1 : s.y2 - s.y1) > metre * 0.7;
  list = list.filter((s) => sure(s) || list.some((q) => sure(q) && !split(s, q)));
  for (const s of list) for (const [lo, hi, u1, u2, up] of [['x1', 'x2', 'y1', 'y2', true], ['y1', 'y2', 'x1', 'x2', false]]) {
    // Printed sizes can hide part of a flight, so it runs on to a wall that is close by.
    const travel = (s.along === 1) !== up, size = s[hi] - s[lo], step = size / s.steps, m = (s[u1] + s[u2]) / 2;
    for (const [end, dir] of [[lo, -1], [hi, 1]]) {
      const gaps = walls.filter((w) => upright(w) === up && w[u1] <= m && w[u2] >= m).map((w) => ((w[lo] - s[end]) * dir) - w.t / 2).filter((d) => d > -step), d = Math.min(Infinity, ...gaps);
      if (!travel && d < size * 1.1 && !list.some((q) => q !== s && q[lo] < s[hi] + d && q[hi] > s[lo] - d && q[u1] < s[u2] && q[u2] > s[u1])) s[end] += dir * d;
      else if (travel && d > step * 1.2 && list.some((q) => q !== s && q.along === s.along && Math.abs(q[lo] - s[lo]) < step * 0.3 && Math.abs(q[hi] - s[hi]) < step * 0.3)) continue; // the landing where the stairs turn back
      else if (travel && d > step * 0.6 && d < step * 1.7) { const n = Math.round(d / step); s[end] += (dir * d * n) / Math.max(1, n); s.steps += n; }
    }
  }
  // Rails and gaps drawn across a flight are part of the stairs, not walls.
  const on = (x, y) => list.some((s) => x > s.x1 - 1 && x < s.x2 + 1 && y > s.y1 - 1 && y < s.y2 + 1), drop = new Set();
  for (const w of walls) {
    const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1), at = (p) => [w.x1 + ((w.x2 - w.x1) * p) / L, w.y1 + ((w.y2 - w.y1) * p) / L];
    let n = 0; for (let i = 1; i < 10; i++) if (on(...at((L * i) / 10))) n++;
    if (n >= 8) { drop.add(w.id); continue; }
    const o = openings.find((q) => q.wall === w.id && q.type !== 'window' && q.hinge === undefined && [-0.4, -0.2, 0, 0.2, 0.4].filter((f) => on(...at(q.pos + q.width * f))).length >= (on(...at(q.pos)) ? 1 : 2)); if (!o) continue;
    if (o.pos + o.width / 2 > L - Math.max(w.t * 2, o.width * 0.4)) { [w.x2, w.y2] = at(o.pos - o.width / 2); drop.add(o.id); }
    else if (o.pos - o.width / 2 < Math.max(w.t * 2, o.width * 0.4)) { const cut = o.pos + o.width / 2; [w.x1, w.y1] = at(cut); drop.add(o.id); for (const q of openings) if (q.wall === w.id) q.pos -= cut; }
  }
  result.walls = walls.filter((w) => !drop.has(w.id)); result.openings = openings.filter((o) => !drop.has(o.id) && !drop.has(o.wall));
  return list.map((s, i) => ({ id: `s${i}`, ...s }));
}
// The few steps from a porch or an outside door down to the ground: two or more equal lines, evenly
// spaced from the edge of the porch or wall, closed by a line at each side.
function outsideSteps({ level, upright }, { walls, openings, areas }, k) {
  const doors = openings.filter((o) => o.type === 'door' && o.hinge !== undefined).map((o) => o.width); if (!doors.length || !walls.length) return [];
  const metre = median(doors) / 0.85, out = [], px = (l) => l.map((s) => ({ a1: s.a1 / k, a2: s.a2 / k, b: s.b / k }));
  const edges = [];
  for (const a of areas) for (const [along, key, dir] of [[1, 'y1', -1], [1, 'y2', 1], [0, 'x1', -1], [0, 'x2', 1]]) edges.push({ along, dir, b: a[key], a1: along ? a.x1 : a.y1, a2: along ? a.x2 : a.y2, area: a, key });
  for (const o of openings) if (o.type !== 'window') {
    const w = walls.find((q) => q.id === o.wall), along = Math.abs(w.x1 - w.x2) >= Math.abs(w.y1 - w.y2) ? 1 : 0, m = along ? Math.min(w.x1, w.x2) + (w.x1 <= w.x2 ? o.pos : w.x1 - w.x2 - o.pos) : Math.min(w.y1, w.y2) + (w.y1 <= w.y2 ? o.pos : w.y1 - w.y2 - o.pos), b = along ? w.y1 : w.x1;
    // Outside means no other wall further out.
    for (const dir of [-1, 1]) if (!walls.some((q) => q !== w && (along ? Math.min(q.x1, q.x2) <= m && Math.max(q.x1, q.x2) >= m && ((q.y1 + q.y2) / 2 - b) * dir > w.t : Math.min(q.y1, q.y2) <= m && Math.max(q.y1, q.y2) >= m && ((q.x1 + q.x2) / 2 - b) * dir > w.t))) edges.push({ along, dir, b: b + (dir * w.t) / 2, a1: m - o.width * 1.5, a2: m + o.width * 1.5, through: m });
  }
  for (const e of edges) {
    const [treads, sides] = (e.along ? [level, upright] : [upright, level]).map(px), off = (s) => (s.b - e.b) * e.dir;
    const near = treads.filter((s) => { const L = s.a2 - s.a1; return L > metre * 0.8 && L < metre * 8 && off(s) > metre * 0.15 && off(s) < metre * 3 && s.a1 > e.a1 - metre * 0.3 && s.a2 < e.a2 + metre * 0.3 && (e.through === undefined || (s.a1 < e.through && s.a2 > e.through)); }).sort((p, q) => off(p) - off(q));
    let best = null;
    near.forEach((p, i) => near.slice(i + 1).forEach((q) => {
      const gap = off(q) - off(p), like = (s) => Math.abs(s.a1 - p.a1) < metre * 0.15 && Math.abs(s.a2 - p.a2) < metre * 0.15; if (gap < metre * 0.2 || gap > metre * 0.55 || !like(q)) return;
      let last = q, n = 2; for (;;) { const r = near.find((s) => like(s) && Math.abs(off(s) - off(last) - gap) < gap * 0.2); if (!r) break; last = r; n++; }
      const first = off(p) - gap; if (Math.abs(first) > metre * 0.4) return; // the first step starts at the porch or the wall
      const reach = [e.b + e.dir * off(p), last.b].sort((x, y) => x - y), closed = (a) => sides.some((s) => Math.abs(s.b - a) < metre * 0.15 && Math.min(s.a2, reach[1]) - Math.max(s.a1, reach[0]) > (reach[1] - reach[0]) * 0.6);
      if (closed(p.a1) && closed(p.a2) && (!best || n > best.n)) best = { n, gap, first, last, a1: p.a1, a2: p.a2 };
    }));
    if (!best) continue;
    if (e.area) { e.area[e.key] = e.b + e.dir * best.first; e.b = e.area[e.key]; }
    const [b1, b2] = [e.b, best.last.b].sort((x, y) => x - y), f = e.along ? { x1: best.a1, x2: best.a2, y1: b1, y2: b2 } : { x1: b1, x2: b2, y1: best.a1, y2: best.a2 };
    if (out.some((s) => s.x1 < f.x2 && s.x2 > f.x1 && s.y1 < f.y2 && s.y2 > f.y1)) continue;
    out.push({ id: `e${out.length}`, ...f, along: e.along, steps: best.n, out: true, up: -e.dir });
  }
  return out;
}
// Walls painted in one bright colour can be picked out by that colour, clear of any furniture against them.
function vividWalls(image, k, W, H) {
  const at = colourAt(image, k), hues = new Float32Array(36), hue = new Int8Array(W * H).fill(-1); let n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = at(x + 0.5, y + 0.5), hi = Math.max(r, g, b), d = hi - Math.min(r, g, b); if (d < 130) continue;
    const v = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4, i = Math.floor(v * 6) % 36; hue[y * W + x] = i; hues[i]++; n++;
  }
  if (n < W * H * 0.03) return null;
  const top = hues.indexOf(Math.max(...hues)), near = (i) => i >= 0 && Math.min((i - top + 36) % 36, (top - i + 36) % 36) <= 2, ink = new Uint8Array(W * H); let m = 0;
  for (let i = 0; i < ink.length; i++) if (near(hue[i])) { ink[i] = 1; m++; }
  return m > n * 0.7 ? ink : null;
}

// Verandas, porches, decks and gardens are drawn with thin lines against the outside of the house.
// Finds spaces that are closed on the page, lie outside the walls and share an edge with them. Image pixels.
function findOutdoors(F, W, H, { walls }, k, image) {
  if (walls.length < 3) return [];
  const S = 3, cols = Math.floor(W / S), rows = Math.floor(H / S), grid = new Uint8Array(cols * rows), house = new Uint8Array(cols * rows);
  for (let y = 0; y < rows * S; y++) for (let x = 0; x < cols * S; x++) if (F[y * W + x] < 0.9) grid[Math.floor(y / S) * cols + Math.floor(x / S)] = 1;
  const q = k / S;
  for (const w of walls) {
    const h = (w.t * q) / 2, fill = (m, g) => { for (let y = Math.max(0, Math.floor(Math.min(w.y1, w.y2) * q - g)); y <= Math.min(rows - 1, Math.max(w.y1, w.y2) * q + g); y++) for (let x = Math.max(0, Math.floor(Math.min(w.x1, w.x2) * q - g)); x <= Math.min(cols - 1, Math.max(w.x1, w.x2) * q + g); x++) m[y * cols + x] = 1; };
    fill(grid, h); fill(house, h);
  }
  // Close pin holes and the gaps of dashed lines.
  const shut = new Uint8Array(grid); for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) if (grid[y * cols + x]) for (const n of [-1, 1, -cols, cols]) shut[y * cols + x + n] = 1;
  const flood = (m, from, id) => { const stack = [from], cells = []; m[from] = id; while (stack.length) { const c = stack.pop(), x = c % cols; cells.push(c); for (const n of [x ? c - 1 : -1, x < cols - 1 ? c + 1 : -1, c - cols, c + cols]) if (n >= 0 && n < m.length && !m[n]) { m[n] = id; stack.push(n); } } return cells; };
  flood(house, 0, 2); flood(shut, 0, 2);
  const xs = walls.flatMap((w) => [w.x1, w.x2]), ys = walls.flatMap((w) => [w.y1, w.y2]), size = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) * q * q, out = [];
  // Lawns first, by their colour, since plants drawn on them break up the space; then anything closed by lines.
  const px = (c) => { const x = c % cols, i = (Math.min(image.height - 1, Math.floor(((c - x) / cols + 0.5) / q)) * image.width + Math.min(image.width - 1, Math.floor((x + 0.5) / q))) * 4; return [image.data[i], image.data[i + 1], image.data[i + 2]]; };
  const lawn = new Uint8Array(shut.length).fill(1); for (let c = 0; c < lawn.length; c++) if (house[c] === 2) { const [r, g, b] = px(c); if (g - Math.max(r, b) > 4) lawn[c] = 0; }
  for (const [page, green] of [[lawn, true], [shut, false]]) {
   const spaces = []; for (let c = 0; c < page.length; c++) if (!page[c]) spaces.push(flood(page, c, 3));
   spaces.sort((m, n) => n.length - m.length);
   for (const cells of spaces) {
    if (cells.length < size * 0.008) continue;
    if (cells.filter((n) => house[n] === 2).length < cells.length * 0.9) continue;
    let x1 = cols, x2 = 0, y1 = rows, y2 = 0; for (const n of cells) { const x = n % cols, y = (n - x) / cols; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; }
    const a = { x1: (x1 - 1) / q, y1: (y1 - 1) / q, x2: (x2 + 2) / q, y2: (y2 + 2) / q }, w = a.x2 - a.x1, h = a.y2 - a.y1;
    // Measured from edge to edge, so plants and furniture count as part of the space.
    const spans = [new Map(), new Map()]; for (const n of cells) { const x = n % cols, y = (n - x) / cols; [[y, x], [x, y]].forEach(([l, p], i) => { const s = spans[i].get(l); if (!s) spans[i].set(l, [p, p]); else { if (p < s[0]) s[0] = p; if (p > s[1]) s[1] = p; } }); }
    const filled = Math.max(...spans.map((m) => { let f = 0; for (const [p, r] of m.values()) f += r - p + 1; return f; }));
    const near = (Math.sqrt(size) / q) * 0.03;
    // One porch split by a line on the page is still one porch.
    const joined = out.find((o) => (o.kind === 'garden') === green && ((Math.abs(o.y1 - a.y1) + Math.abs(o.y2 - a.y2) < near && Math.min(Math.abs(o.x2 - a.x1), Math.abs(o.x1 - a.x2)) < near) || (Math.abs(o.x1 - a.x1) + Math.abs(o.x2 - a.x2) < near && Math.min(Math.abs(o.y2 - a.y1), Math.abs(o.y1 - a.y2)) < near)));
    if (joined && filled > (x2 - x1 + 1) * (y2 - y1 + 1) * 0.45) { Object.assign(joined, { x1: Math.min(joined.x1, a.x1), y1: Math.min(joined.y1, a.y1), x2: Math.max(joined.x2, a.x2), y2: Math.max(joined.y2, a.y2) }); continue; }
    if (filled < (x2 - x1 + 1) * (y2 - y1 + 1) * (green ? 0.6 : 0.64)) { if (!green && !cells.part) spaces.push(...cutCorner(cells, cols)); continue; }
    if (Math.min(w, h) * q < Math.sqrt(size) * 0.06) continue;
    // One side must run along the house.
    const along = [0, 0, 0, 0];
    for (const v of walls) {
      const up = Math.abs(v.x1 - v.x2) < Math.abs(v.y1 - v.y2), [p, r] = up ? [Math.min(v.y1, v.y2), Math.max(v.y1, v.y2)] : [Math.min(v.x1, v.x2), Math.max(v.x1, v.x2)];
      const share = up ? (Math.min(r, a.y2) - Math.max(p, a.y1)) / h : (Math.min(r, a.x2) - Math.max(p, a.x1)) / w; if (share <= 0) continue;
      (up ? [a.x1, a.x2] : [a.y1, a.y2]).forEach((e, i) => { if (Math.abs((up ? v.x1 : v.y1) - e) < near + v.t / 2) along[(up ? 0 : 2) + i] += share; });
    }
    if (Math.max(...along) < 0.45) continue;
    if (out.some((o) => Math.min(o.x2, a.x2) - Math.max(o.x1, a.x1) > w * 0.3 && Math.min(o.y2, a.y2) - Math.max(o.y1, a.y1) > h * 0.3)) continue;
    out.push({ id: `g${out.length}`, ...a, kind: green ? 'garden' : 'patio', name: green ? 'Garden' : 'Porch' });
   }
  }
  return out;
}
// A balcony that turns a corner is an L: gives its two arms, or nothing if it is some other shape.
function cutCorner(cells, cols) {
  const fill = (l) => { let x1 = Infinity, x2 = 0, y1 = Infinity, y2 = 0; for (const n of l) { const x = n % cols, y = (n - x) / cols; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; } return { x1, x2, y1, y2, share: l.length / ((x2 - x1 + 1) * (y2 - y1 + 1)) }; };
  const b = fill(cells); let best = null;
  for (const up of [true, false]) for (let i = 1; i < 40; i++) {
    const at = up ? b.x1 + ((b.x2 - b.x1) * i) / 40 : b.y1 + ((b.y2 - b.y1) * i) / 40, one = [], two = [];
    for (const n of cells) ((up ? n % cols : Math.floor(n / cols)) < at ? one : two).push(n);
    if (Math.min(one.length, two.length) < cells.length * 0.15) continue;
    const share = Math.min(fill(one).share, fill(two).share); if (!best || share > best.share) best = { share, parts: [one, two] };
  }
  return best?.share > 0.75 ? best.parts.map((l) => Object.assign(l, { part: true })) : [];
}
const colourAt = ({ data, width, height }, k) => (x, y) => { const i = (Math.min(height - 1, Math.floor(y / k)) * width + Math.min(width - 1, Math.floor(x / k))) * 4; return [data[i], data[i + 1], data[i + 2]]; };

// Bold titles can be as thick as walls. Three or more marks of one height in a tight row are lettering.
function dropText(ink, W, H) {
  const dim = Math.max(W, H), seen = new Uint8Array(ink), marks = [], stack = new Int32Array(W * H);
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] !== 1) continue;
    let top = 0, x1 = W, x2 = 0, y1 = H, y2 = 0; const cells = []; stack[top++] = s; seen[s] = 2;
    while (top) {
      const k = stack[--top], x = k % W, y = (k - x) / W; if (cells.length < 40000) cells.push(k);
      if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = x + i, b = y + j; if (a >= 0 && b >= 0 && a < W && b < H && seen[b * W + a] === 1) { seen[b * W + a] = 2; stack[top++] = b * W + a; } }
    }
    const w = x2 - x1 + 1, h = y2 - y1 + 1; if (Math.min(w, h) >= 4 && Math.max(w, h) >= 10 && Math.max(w, h) < dim * 0.15) marks.push({ x1, x2, y1, y2, w, h, cells });
  }
  const out = new Uint8Array(ink);
  for (const [lo, hi, tall, c1, c2] of [['x1', 'x2', 'h', 'y1', 'y2'], ['y1', 'y2', 'w', 'x1', 'x2']]) { // level text, then upright text
    const list = marks.filter((m) => m[tall] < dim * 0.06).sort((p, q) => p[lo] - q[lo]), used = new Set();
    for (const first of list) {
      if (used.has(first)) continue;
      const row = [first]; let end = first;
      for (const m of list) {
        if (m === first || used.has(m) || m[lo] <= end[lo]) continue;
        if (m[lo] - end[hi] > end[tall] * 0.9) { if (m[lo] - end[hi] > end[tall] * 3) break; continue; }
        if (Math.abs(m[tall] - first[tall]) < first[tall] * 0.25 && Math.abs(m[c1] + m[c2] - first[c1] - first[c2]) < first[tall] * 0.5) { row.push(m); end = m; }
      }
      if (row.length >= 3) for (const m of row) { used.add(m); for (const k of m.cells) out[k] = 0; }
    }
  }
  return out;
}

function runLengths(dark, W, H) {
  const h = new Uint16Array(W * H), v = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W;) {
    if (!dark[y * W + x]) { x++; continue; }
    let e = x; while (e < W && dark[y * W + e]) e++;
    for (let q = x; q < e; q++) h[y * W + q] = e - x;
    x = e;
  }
  for (let x = 0; x < W; x++) for (let y = 0; y < H;) {
    if (!dark[y * W + x]) { y++; continue; }
    let e = y; while (e < H && dark[e * W + x]) e++;
    for (let q = y; q < e; q++) v[q * W + x] = e - y;
    y = e;
  }
  return { h, v };
}

// Length of stroke found at each thickness.
function thicknesses({ h, v }, W, H) {
  const dim = Math.max(W, H), cap = Math.round(dim * 0.05), hist = new Float64Array(cap + 1);
  for (let i = 0; i < h.length; i++) {
    const t = Math.min(h[i], v[i]);
    if (t && t <= cap && Math.max(h[i], v[i]) >= Math.max(dim * 0.03, t * 1.8)) hist[t] += 1 / t;
  }
  return hist;
}

function readSolid(N, F, marks, W, H, colour, sure = false) {
  const ink = dropText(marks, W, H);
  const dim = Math.max(W, H), hist = thicknesses(runLengths(ink, W, H), W, H);
  let total = 0, length = 0, acc = 0, T = 4;
  for (let t = 4; t < hist.length; t++) { total += hist[t] * t; length += hist[t]; }
  if (length < dim * 0.8) return null;
  for (; T < hist.length; T++) { acc += hist[T] * T; if (acc >= total / 2) break; }
  // The cut-off is the emptiest thickness between thin lines and typical walls.
  let cut = Math.max(3, Math.round(T * 0.55)), low = Infinity;
  for (let t = Math.max(3, Math.floor(T * 0.3)); t <= T * 0.8; t++) {
    const s = (hist[t - 1] + 2 * hist[t] + (hist[t + 1] ?? 0)) / 4 + Math.abs(t / T - 0.55) * dim * 0.02;
    if (s < low) { low = s; cut = t; }
  }
  // Many plans draw inside walls thinner than outside ones: a second clear group of strokes below the first.
  const top = Math.max(cut, Math.round(T * 0.75)), above = hist.slice(top).reduce((m, n) => m + n, 0); let peak = 0, group = 0, most = 0;
  for (let t = top - 1; t >= 4; t--) {
    group += hist[t]; if (hist[t] > peak) { peak = hist[t]; most = t; }
    if (t <= T * 0.55 && hist[t] < peak * 0.3 && hist[t - 1] < peak * 0.45 && group > above * 0.24 && peak > dim * 0.1) {
      if (most < T * 0.42) break; // window glass, not a wall
      cut = Math.min(cut, t);
      if (hist[t - 1] > dim * 0.1 && hist[t - 1] < above * 0.25 && hist[t - 2] < hist[t - 1] * 0.3) cut = Math.min(cut, t - 1); // and a few walls thinner still
      break;
    }
  }
  const thick = keepThick(ink, W, H, cut), { h, v } = runLengths(thick, W, H);
  const tMax = T * 2.2 + 2;
  const sets = [0, 1].map((axis) => {
    // axis 0: horizontal walls (a = x, b = y). axis 1: vertical walls (a = y, b = x).
    const A = axis ? H : W, B = axis ? W : H, along = axis ? v : h, across = axis ? h : v;
    const idx = axis ? (a, b) => a * W + b : (a, b) => b * W + a;
    const pix = (m) => (a, b) => { const x = axis ? b : a, y = axis ? a : b; return x >= 0 && y >= 0 && x < W && y < H ? m[y * W + x] : m === N || m === F ? 1 : 0; };
    const segs = trace(A, B, (a, b) => { const i = idx(a, b); return thick[i] && across[i] <= tMax && along[i] >= across[i] * 0.8; }, Math.max(2, T * 0.35)).filter((s) => s.a2 - s.a1 >= 3 && (s.steady >= 0.6 || s.a2 - s.a1 > T * 5));
    for (const s of segs) { let sum = 0, n = 0; for (let a = Math.round(s.a1); a < s.a2; a++) for (const q of [-0.25, 0, 0.25]) { sum += pix(N)(a, Math.floor(s.b + q * s.t)); n++; } s.tone = sum / n; }
    for (const s of segs) { const c = [0, 0, 0]; let n = 0; for (let a = Math.round(s.a1); a < s.a2; a += 2) { const p = axis ? colour(s.b, a) : colour(a, s.b); for (let i = 0; i < 3; i++) c[i] += p[i]; n++; } s.colour = c.map((v) => v / n); }
    // Follow each wall on through a pier or solid block at its end.
    const solid = pix(thick);
    for (const s of segs) {
      s.own = s.a2 - s.a1; const b = Math.floor(s.b); let p = 0, q = 0;
      while (p < T * 5 && solid(Math.ceil(s.a2) + p, b)) p++; while (q < T * 5 && solid(Math.floor(s.a1) - 1 - q, b)) q++;
      if (p > T * 1.6) s.a2 += p; if (q > T * 1.6) s.a1 -= q; // less than that is just the corner
    }
    return { segs, pix: pix(thick), raw: pix(marks), tone: pix(F), shade: pix(N) };
  });
  // Shelves, rails and appliances are often hatched, which makes them paler than the walls.
  const tones = sets.flatMap((s) => s.segs).filter((s) => s.a2 - s.a1 > T * 2).sort((p, q) => p.tone - q.tone), sum = tones.reduce((m, q) => m + q.a2 - q.a1, 0);
  let part = 0; const usual = tones.find((q) => (part += q.a2 - q.a1) >= sum / 2)?.tone ?? 0;
  // On coloured plans the walls share one hue, unlike wooden furniture and stairs.
  const hue = (c) => { const m = (c[0] + c[1] + c[2]) / 3; return c.map((v) => v - m); };
  const wallHue = [0, 1, 2].map((i) => { let at = 0; return [...tones].sort((p, q) => hue(p.colour)[i] - hue(q.colour)[i]).find((q) => (at += q.a2 - q.a1) >= sum / 2)?.colour ?? [0, 0, 0]; }).map((c, i) => hue(c)[i]);
  const off = (q) => Math.hypot(...hue(q.colour).map((v, i) => v - wallHue[i]));
  if (!sure) for (const s of sets) s.segs = s.segs.filter((q) => q.tone <= usual + 0.2 && off(q) < (Math.hypot(...wallHue) > 15 ? 22 : 32));
  const long = sets.flatMap((s) => s.segs).filter((s) => s.a2 - s.a1 > T * 2);
  if (long.length < 3) return null;
  const ext = extent(sets.map((s) => s.segs.filter((q) => q.a2 - q.a1 > T * 2))), size = Math.max(ext.x2 - ext.x1, ext.y2 - ext.y1);
  const env = { size, T, solid: true, dim, stub: Math.max(T * 2, dim * 0.022) };
  let lines = sets.map((s) => joinCollinear(s, env));
  const real = (w) => w.solidRun > env.stub;
  // A line of short stubs may poke a little past the wall it meets, where furniture touches it: end it at that wall.
  lines.forEach((walls, axis) => {
    for (const w of walls) if (!real(w) && w.pieces.length > 1) for (const [end, p, dir] of [['a1', w.pieces[0], 1], ['a2', w.pieces.at(-1), -1]]) {
      const c = lines[1 - axis].find((q) => real(q) && w.b >= q.a1 - T && w.b <= q.a2 + T && (q.b - p[end]) * dir > T && (p[end === 'a1' ? 'a2' : 'a1'] - q.b) * dir > T);
      if (c) w[end] = p[end] = c.b;
    }
  });
  // Stubs left hanging at the end of a wall are porch posts, not part of the house.
  for (let round = 0; round < 2; round++) lines.forEach((walls, axis) => {
    // Across an open gap, a stub only counts if a long piece of wall holds it: two sides of one post do not hold each other.
    const held = (w, a, open) => lines[1 - axis].some((c) => real(c) && Math.abs(c.b - a) <= T * 1.5 && w.b >= c.a1 - T && w.b <= c.a2 + T && (!open || c.pieces.some((p) => p.own > env.stub && w.b >= p.a1 - T && w.b <= p.a2 + T)));
    for (const w of walls) {
      const free = (p, kind) => p.own <= env.stub && !held(w, p.a1, kind === 'empty') && !held(w, p.a2, kind === 'empty');
      while (w.pieces.length > 1 && free(w.pieces.at(-1), w.pieces.at(-1).kind)) { w.pieces.pop(); w.a2 = w.pieces.at(-1).a2; }
      while (w.pieces.length > 1 && free(w.pieces[0], w.pieces[1].kind)) { w.pieces.shift(); w.a1 = w.pieces[0].a1; }
      w.openings = w.openings.filter((o) => o.a1 >= w.a1 && o.a2 <= w.a2);
    }
  });
  // A line of short stubs is a wall only if it hangs between two real walls, like a closet front.
  lines = lines.map((walls, axis) => walls.filter((w) => real(w) || (w.openings.length && ['a1', 'a2'].every((end) =>
    lines[1 - axis].some((c) => real(c) && Math.abs(c.b - w[end]) <= T * 1.5 && w.b >= c.a1 - T && w.b <= c.a2 + T)))));
  closeCorners(lines, sets, env);
  closeJunctions(lines, sets, env);
  closeDoorways(lines, sets, env);
  return finish(lines, sets, env);
}
// A door hung straight between two parallel walls has no wall of its own; its swing shows where it is.
function closeDoorways(lines, sets, { size, T }) {
  lines.forEach((walls, axis) => {
    for (const c of walls) for (const end of ['a1', 'a2']) {
      if (c[end + 'ok']) continue;
      for (const dir of [-1, 1]) {
        const other = walls.filter((w) => w !== c && c[end] >= w.a1 - T && c[end] <= w.a2 + T && (w.b - c.b) * dir > T * 2).sort((p, q) => (p.b - q.b) * dir)[0];
        if (!other || Math.abs(other.b - c.b) > size * 0.13) continue;
        const [p, q] = dir > 0 ? [c, other] : [other, c], a1 = p.b + p.t / 2, a2 = q.b - q.t / 2, t = Math.min(p.t, q.t);
        const b = [0, 0.4, 0.8, 1.2].map((n) => c[end] + (end === 'a2' ? -1 : 1) * n * t).find((v) => gapKind(sets[1 - axis], a1, a2, v, t) !== 'solid' && findSwing(sets[1 - axis], a1, a2, v, t, 0.75));
        if (b === undefined) continue;
        lines[1 - axis].push({ a1: p.b, a2: q.b, b, t, openings: [{ kind: 'empty', a1, a2 }], solidRun: 0 }); c[end + 'ok'] = true; break;
      }
    }
  });
}

// Removes every stroke thinner than c: only pixels inside some fully inked c-by-c square stay.
function keepThick(ink, W, H, c) {
  const S = new Int32Array((W + 1) * (H + 1)), D = new Int32Array((W + 2) * (H + 2)), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { r += ink[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + r; } }
  const full = c * c * 0.97; // tolerate specks
  for (let y = 0; y + c <= H; y++) for (let x = 0; x + c <= W; x++) {
    if (S[(y + c) * (W + 1) + x + c] - S[y * (W + 1) + x + c] - S[(y + c) * (W + 1) + x] + S[y * (W + 1) + x] < full) continue;
    D[y * (W + 2) + x]++; D[y * (W + 2) + x + c]--; D[(y + c) * (W + 2) + x]--; D[(y + c) * (W + 2) + x + c]++;
  }
  for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { r += D[y * (W + 2) + x]; D[y * (W + 2) + x] = r + (y ? D[(y - 1) * (W + 2) + x] : 0); out[y * W + x] = D[y * (W + 2) + x] > 0 ? 1 : 0; } }
  return out;
}

// Plans drawn with single or double thin lines.
function readThin(N, F, ink, W, H) {
  const dim = Math.max(W, H), { h, v } = runLengths(ink, W, H), minRun = dim * 0.03;
  const sets = [0, 1].map((axis) => {
    const A = axis ? H : W, B = axis ? W : H, along = axis ? v : h, across = axis ? h : v;
    const idx = axis ? (a, b) => a * W + b : (a, b) => b * W + a;
    const pix = (m) => (a, b) => { const x = axis ? b : a, y = axis ? a : b; return x >= 0 && y >= 0 && x < W && y < H ? m[y * W + x] : m === N || m === F ? 1 : 0; };
    const segs = trace(A, B, (a, b) => { const i = idx(a, b); return ink[i] && along[i] >= minRun && across[i] <= 6; }, 2).filter((s) => s.a2 - s.a1 >= minRun);
    return { segs: mergeDoubleLines(segs, dim * 0.035), pix: pix(ink), tone: pix(F), shade: pix(N) };
  });
  const all = sets.flatMap((s) => s.segs);
  if (!all.length) return { walls: [], openings: [], solid: false };
  const ext = extent(sets.map((s) => s.segs)), size = Math.max(ext.x2 - ext.x1, ext.y2 - ext.y1);
  const env = { size, T: Math.max(5, median(all.map((s) => s.t))), solid: false, dim };
  let lines = sets.map((s) => joinCollinear(s, env));
  const near = env.T * 1.3 + 2; // short strokes that touch nothing are lettering
  lines = lines.map((walls, axis) => walls.filter((w) => w.a2 - w.a1 > size * 0.07 || w.openings.length
    || lines[1 - axis].some((c) => c.a2 - c.a1 > size * 0.07 && w.b >= c.a1 - near && w.b <= c.a2 + near && Math.min(Math.abs(c.b - w.a1), Math.abs(c.b - w.a2)) <= near)));
  closeCorners(lines, sets, env);
  closeJunctions(lines, sets, env);
  return finish(lines, sets, env);
}

// Follows strokes along `a`, allowing slight drift so a slightly tilted scan still works.
function trace(A, B, test, drift) {
  let active = []; const done = [];
  for (let a = 0; a < A; a++) {
    const next = [];
    for (let b = 0; b < B; b++) {
      if (!test(a, b)) continue;
      const s = b; while (b < B && test(a, b)) b++;
      const c = (s + b - 1) / 2, t = b - s;
      const k = active.findIndex((q) => Math.abs(q.last - c) <= drift);
      const q = k >= 0 ? active.splice(k, 1)[0] : { a1: a, sb: 0, st: 0, n: 0, ts: [] };
      q.ts.push(t); q.a2 = a; q.last = c; q.sb += c; q.st += t; q.n++;
      next.push(q);
    }
    active = active.filter((q) => (a - q.a2 <= 2 ? true : (done.push(q), false))).concat(next);
  }
  return done.concat(active).map((q) => ({ a1: q.a1, a2: q.a2 + 1, b: q.sb / q.n + 0.5, t: q.st / q.n, steady: steadiness(q.ts) }));
}
// Share of the stroke with its usual thickness: high for walls, low for arrowheads and plants.
function steadiness(ts) { const m = median(ts); return ts.filter((t) => Math.abs(t - m) <= Math.max(1.5, m * 0.2)).length / ts.length; }

// Hollow walls are drawn as two thin parallel lines; turn each pair into one wall.
function mergeDoubleLines(segs, maxGap) {
  const out = [], used = new Set(), sorted = [...segs].sort((p, q) => p.b - q.b);
  sorted.forEach((s, i) => {
    if (used.has(i)) return;
    for (let j = i + 1; j < sorted.length && sorted[j].b - s.b <= maxGap; j++) {
      const o = sorted[j], overlap = Math.min(s.a2, o.a2) - Math.max(s.a1, o.a1);
      if (used.has(j) || o.b - s.b < 4 || overlap < 0.6 * Math.max(s.a2 - s.a1, o.a2 - o.a1)) continue;
      used.add(j);
      out.push({ a1: Math.min(s.a1, o.a1), a2: Math.max(s.a2, o.a2), b: (s.b + o.b) / 2, t: o.b - s.b });
      return;
    }
    out.push(s);
  });
  return out;
}

// What is drawn in a gap: 'solid' wall, a continuous 'line' (glass or a sliding door), a dashed 'glass' box, or 'empty'.
function gapKind({ pix, tone }, a1, a2, b, t) {
  const lo = Math.round(b - t / 2), hi = Math.round(b + t / 2), from = Math.ceil(a1), to = Math.floor(a2), n = to - from;
  if (n < 2) return 'solid';
  let full = 0;
  for (let a = from; a < to; a++) { let c = 0; for (let q = lo; q <= hi; q++) c += pix(a, q); if (c >= t * 0.6) full++; }
  if (full / n > 0.7) return 'solid';
  const skip = Math.min(4, Math.floor(n / 6)); // blurred wall ends
  for (let q = lo - 3; q <= hi + 3; q++) {
    let sum = 0; const row = [];
    for (let a = from + skip; a < to - skip; a++) { const d = 1 - Math.min(tone(a, q - 1), tone(a, q), tone(a, q + 1)); row.push(d); sum += d; }
    const mean = sum / row.length;
    if (mean > 0.05 && row.filter((d) => d > mean * 0.45).length >= row.length * 0.95) return 'line';
  }
  // Some plans draw windows as a dashed box: dashes along both faces of the wall, over the whole gap.
  const dashed = (face) => {
    for (let q = face - 4; q <= face + 4; q++) {
      const row = []; for (let a = from + skip; a < to - skip; a++) row.push(1 - Math.min(tone(a, q - 1), tone(a, q), tone(a, q + 1)) > 0.12 ? 1 : 0);
      const share = (p) => p.reduce((m, d) => m + d, 0) / p.length, part = row.length / 5;
      if (part >= 6 && share(row) >= 0.5 && [0, 1, 2, 3, 4].every((i) => share(row.slice(Math.floor(i * part), Math.floor((i + 1) * part))) >= 0.3)) return true;
    }
    return false;
  };
  return t >= 12 && dashed(lo) && dashed(hi) ? 'glass' : 'empty';
}

// A door between two side windows: its hinge is somewhere inside the gap, so a full arc and a leaf are needed.
function findMiddleDoor({ tone }, a1, a2, b, t, T) {
  const width = a2 - a1, near = (a, q) => { a = Math.round(a); q = Math.round(q); let m = 1; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) m = Math.min(m, tone(a + i, q + j)); return m < 0.88; };
  let best = null;
  for (let r = Math.max(T * 2.5, width * 0.25); r <= width * 0.62; r += 2) for (const dir of [1, -1]) for (let h = a1 + T * 0.7; h <= a2 - T * 0.7; h += 2) {
    if (h + dir * r > a2 || h + dir * r < a1) continue;
    for (const side of [-1, 1]) for (const lift of [0, t / 2]) {
      let hit = 0, stray = 0, leaf = 0;
      for (let i = 0; i < 16; i++) {
        const g = ((8 + i * 4.9) * Math.PI) / 180, c = Math.cos(g), q = Math.sin(g);
        if (near(h + dir * r * c, b + side * (lift + r * q))) hit++;
        if (near(h + dir * r * 0.86 * c, b + side * (lift + r * 0.86 * q))) stray++; if (near(h + dir * r * 1.14 * c, b + side * (lift + r * 1.14 * q))) stray++;
        if (near(h, b + side * (lift + (r * (i + 2)) / 18))) leaf++;
      }
      const score = hit + leaf * 0.5 - stray * 0.5;
      if (hit >= 14 && leaf >= 13 && stray <= 8 && (!best || score > best.score)) best = Object.assign(dir > 0 ? [h, h + r] : [h - r, h], { hinge: dir > 0 ? 0 : 1, side, score });
    }
  }
  return best;
}

// Double doors: a quarter circle from each side of the gap, meeting in the middle. The doors may stand a little in front of the wall.
// `lined`: a line runs across the gap, as in a window. Then both door leaves must be drawn too, with clear floor under the arcs: a bed is no door.
function findDouble({ tone }, a1, a2, b, T, lined = false) {
  const dark = (a, q) => { a = Math.round(a); q = Math.round(q); let m = 1; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) m = Math.min(m, tone(a + i, q + j)); return m < 0.88; };
  for (const side of [-1, 1]) for (let shift = -T * 2; shift <= T * 2; shift += 2) for (let in1 = 0; in1 <= T; in1 += 2) for (let in2 = 0; in2 <= T; in2 += 2) {
    const r = (a2 - a1 - in1 - in2) / 2; let hit = 0, stray = 0;
    for (const [h, dir] of [[a1 + in1, 1], [a2 - in2, -1]]) for (let i = 0; i < 12; i++) {
      const g = ((10 + i * 6.2) * Math.PI) / 180, c = Math.cos(g), s = Math.sin(g);
      if (dark(h + dir * r * c, b + shift + side * r * s)) hit++;
      if (dark(h + dir * r * 0.82 * c, b + shift + side * r * 0.82 * s)) stray++;
    }
    if (hit < 21 || stray > (lined ? 3 : 6)) continue; if (!lined) return { side };
    const leaf = (h) => { let n = 0; for (let i = 2; i < 12; i++) if (dark(h, b + shift + (side * r * i) / 12)) n++; return n; }; let mess = 0;
    for (const [h, dir] of [[a1 + in1, 1], [a2 - in2, -1]]) for (let i = 0; i < 8; i++) { const g = ((20 + i * 7) * Math.PI) / 180; if (dark(h + dir * r * 0.6 * Math.cos(g), b + shift + side * r * 0.6 * Math.sin(g))) mess++; }
    if (mess <= 2 && leaf(a1 + in1) >= 8 && leaf(a2 - in2) >= 8) return { side };
  }
  return null;
}

// Looks for the quarter circle that shows a door swinging. Returns the part of the gap the door fills.
function findSwing({ tone }, a1, a2, b, t, least) {
  const width = a2 - a1, dark = (a, q) => { a = Math.round(a); q = Math.round(q); let m = 1; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) m = Math.min(m, tone(a + i, q + j)); return m < 0.88; };
  for (const [hinge, dir] of [[a1, 1], [a2, -1]]) for (const side of [-1, 1]) for (const lift of [0, t / 2, -t / 2]) for (let f = 1.12; f >= least; f -= 0.035) {
    const r = width * f; let hit = 0, early = 0, inside = 0, outside = 0;
    for (let i = 0; i < 16; i++) {
      const g = ((8 + i * 4.6) * Math.PI) / 180;
      if (dark(hinge + dir * r * Math.cos(g), b + side * (lift + r * Math.sin(g)))) { hit++; if (i < 8) early++; }
      // A real swing is a line with clear floor on both sides of it; beds, furniture and window frames are not.
      if (dark(hinge + dir * r * 1.14 * Math.cos(g), b + side * (lift + r * 1.14 * Math.sin(g)))) outside++;
      if (dark(hinge + dir * r * 0.86 * Math.cos(g), b + side * (lift + r * 0.86 * Math.sin(g)))) inside += i < 8 ? 1 : 0.5;
    }
    if (inside > 4 || inside + outside > 7) continue;
    if (hit >= 14 || (early === 8 && f > 0.8)) return Object.assign(f > 0.8 ? [a1, a2] : dir > 0 ? [a1, a1 + r] : [a2 - r, a2], { hinge: dir > 0 ? 0 : 1, side });
  }
  return null;
}

// Wall between two pieces that was not taken for wall, since a dark counter touches it or since it stands alone between two
// windows like a letter: it fills the whole thickness of
// the wall there and has one clear face.
function hiddenWall({ raw: pix }, a1, a2, middle, t, T) {
 for (const shift of [0, -2, 2, -4, 4]) {
  const b = middle + shift;
  const lo = Math.round(b - t * 0.4), hi = Math.round(b + t * 0.4), out = []; let from = null;
  const full = (a) => { for (let q = lo; q <= hi; q++) if (!pix(a, q)) return false; return true; }, clear = (p, r, q) => { let n = 0; for (let a = p; a < r; a++) if (!pix(a, q)) n++; return n >= (r - p) * 0.85; };
  for (let a = Math.ceil(a1); a <= Math.floor(a2); a++) {
    if (a < Math.floor(a2) && full(a)) { from ??= a; continue; } if (from === null) continue;
    if (a - from > T * 0.8 && [Math.round(b - t / 2 - T * 0.3), Math.round(b + t / 2 + T * 0.3)].some((q) => clear(from, a, q))) out.push({ a1: from, a2: a, t, own: a - from }); from = null;
  }
  if (out.length) return out;
 }
 return [];
}

function joinCollinear({ segs, pix, tone, raw }, { size, T, solid, stub: stubLength }) {
  const groups = [];
  for (const s of [...segs].sort((p, q) => p.b - q.b)) {
    const g = groups.at(-1);
    if (g && s.b - g.b <= Math.max(3, T * 0.6)) {
      g.items.push(s);
      const len = (q) => q.a2 - q.a1, L = g.items.reduce((m, q) => m + len(q), 0);
      g.b = g.items.reduce((m, q) => m + q.b * len(q), 0) / L;
    } else groups.push({ b: s.b, items: [s] });
  }
  const walls = [];
  for (const g of groups) {
    // First join what is unbroken, so each piece knows whether it is a wall or just a stub.
    const pieces = [];
    for (const s of g.items.sort((p, q) => p.a1 - q.a1)) {
      const p = pieces.at(-1);
      if (p && (s.a1 - p.a2 <= 1 || gapKind({ pix, tone }, p.a2, s.a1, g.b, Math.max(p.t, T * 0.6)) === 'solid')) {
        const l1 = p.a2 - p.a1, l2 = s.a2 - s.a1; p.t = (p.t * l1 + s.t * l2) / (l1 + l2); p.a2 = Math.max(p.a2, s.a2); p.own += (s.own ?? l2) + Math.max(0, s.a1 - p.a2);
      } else pieces.push({ a1: s.a1, a2: s.a2, t: s.t, own: s.own ?? s.a2 - s.a1 });
    }
    if (solid) for (let i = pieces.length - 1; i > 0; i--) if (pieces[i].a1 - pieces[i - 1].a2 > T * 2) pieces.splice(i, 0, ...hiddenWall({ raw }, pieces[i - 1].a2, pieces[i].a1, g.b, Math.min(pieces[i - 1].t, pieces[i].t), T));
    let cur = null;
    for (const s of pieces) {
      const run = s.own, stub = solid && run <= stubLength;
      if (cur) {
        const gap = s.a1 - cur.a2, kind = gapKind({ pix, tone }, cur.a2, s.a1, g.b, Math.max(cur.t, T));
        // Long glass is only believable between real walls, not between porch posts.
        const max = kind === 'glass' ? size * 0.35 : kind === 'line' ? size * (stub || cur.stub ? 0.2 : 0.35) : size * 0.13;
        if (gap <= max) {
          if (gap > T * 0.5) cur.openings.push({ kind, a1: cur.a2, a2: s.a1 });
          s.kind = kind; cur.pieces.push(s); cur.a2 = Math.max(cur.a2, s.a2); cur.solidRun = Math.max(cur.solidRun, run); cur.stub = stub;
          if (run > cur.best) { cur.best = run; cur.t = s.t; }
          continue;
        }
      }
      cur = { a1: s.a1, a2: s.a2, b: g.b, t: s.t, openings: [], solidRun: run, best: run, stub, pieces: [s] };
      walls.push(cur);
    }
  }
  return walls;
}

// Extends wall ends to the walls they meet. A door-sized gap before a crossing wall becomes a door.
function closeCorners(lines, sets, { size, T }) {
  const snap = T * 1.3 + 2;
  for (const reach of [snap, size * 0.2]) {
    lines.forEach((walls, axis) => {
      for (const w of walls) for (const end of ['a1', 'a2']) {
        if (w[end + 'ok']) continue;
        const dir = end === 'a1' ? -1 : 1;
        let best = null;
        for (const c of lines[1 - axis]) {
          if (w.b < c.a1 - snap || w.b > c.a2 + snap) continue;
          const d = (c.b - w[end]) * dir;
          if (d >= -snap && d <= reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, c };
        }
        if (!best) continue;
        if (best.d > snap) {
          const [p, q] = dir > 0 ? [w.a2, best.c.b - best.c.t / 2] : [best.c.b + best.c.t / 2, w.a1];
          const kind = gapKind(sets[axis], p, q, w.b, w.t);
          if (kind === 'empty' && best.d > size * 0.1 && !findDouble(sets[axis], p, q, w.b, T)) continue;
          if (kind !== 'solid') w.openings.push({ kind, a1: p, a2: q });
        }
        w[end] = best.c.b; w[end + 'ok'] = true;
      }
    });
  }
}

// A wall that stops at a junction with a doorway on one or both sides: bring the crossing walls to it.
function closeJunctions(lines, sets, { size, T }) {
  const snap = T * 1.3 + 2, reach = size * 0.1;
  lines.forEach((walls, axis) => {
    for (const c of walls) for (const end of ['a1', 'a2']) {
      if (c[end + 'ok']) continue;
      for (const w of lines[1 - axis]) {
        if (Math.abs(w.b - c[end]) > snap) continue;
        for (const side of ['a1', 'a2']) {
          const gap = side === 'a2' ? c.b - w.a2 : w.a1 - c.b;
          if (gap <= snap || gap > reach) continue;
          const [p, q] = side === 'a2' ? [w.a2, c.b - c.t / 2] : [c.b + c.t / 2, w.a1];
          const kind = gapKind(sets[1 - axis], p, q, w.b, w.t);
          if (kind !== 'solid') w.openings.push({ kind, a1: p, a2: q });
          w[side] = c.b; c[end] = w.b; c[end + 'ok'] = true;
        }
      }
    }
  });
}

function finish(lines, sets, { T, solid, size }) {
  let walls = lines.flatMap((ws, axis) => ws.map((w) => ({ ...w, axis })));
  walls = walls.filter((w) => w.a2 - w.a1 > T * 1.5);
  if (!walls.length) return { walls: [], openings: [], solid };
  const box = (w) => (w.axis ? [w.b, w.a1, w.b, w.a2] : [w.a1, w.b, w.a2, w.b]);
  // Keep the building with the most wall and anything inside it; drop title blocks and stray lines.
  const group = walls.map((_, i) => i);
  const root = (i) => { while (group[i] !== i) i = group[i]; return i; };
  const pad = T * 2 + 2;
  walls.forEach((p, i) => walls.forEach((q, j) => {
    if (j <= i) return;
    const a = box(p), b = box(q);
    if (a[0] - pad <= b[2] && b[0] - pad <= a[2] && a[1] - pad <= b[3] && b[1] - pad <= a[3]) group[root(i)] = root(j);
  }));
  const boxes = new Map();
  walls.forEach((w, i) => {
    const b = box(w), k = root(i), m = boxes.get(k) ?? [Infinity, Infinity, -Infinity, -Infinity, 0];
    boxes.set(k, [Math.min(m[0], b[0]), Math.min(m[1], b[1]), Math.max(m[2], b[2]), Math.max(m[3], b[3]), m[4] + w.a2 - w.a1]);
  });
  const parts = [...boxes.values()].sort((p, q) => q[4] - p[4]), main = parts.shift();
  // Glass walls and wide openings can split a building, so take in nearby pieces of thick wall. A single bar outside
  // that lines up with nothing is a printed scale.
  const fits = (p) => { const w = walls.filter((q) => { const b = box(q); return b[0] >= p[0] && b[1] >= p[1] && b[2] <= p[2] && b[3] <= p[3]; }); return w.some((q) => q.axis !== w[0].axis) || (p[0] < main[2] && p[2] > main[0] && p[1] < main[3] && p[3] > main[1]) || w.some((q) => walls.some((c) => c.axis !== q.axis && [q.a1, q.a2].some((a) => Math.abs(c.b - a) < T * 2))); };
  for (let grew = solid; grew;) {
    grew = false;
    const near = Math.max(main[2] - main[0], main[3] - main[1]) * 0.15;
    parts.forEach((p, i) => {
      if (!p || p[4] < size * 0.12 || !fits(p) || p[0] - near > main[2] || main[0] - near > p[2] || p[1] - near > main[3] || main[1] - near > p[3]) return;
      for (const k of [0, 1]) { main[k] = Math.min(main[k], p[k]); main[k + 2] = Math.max(main[k + 2], p[k + 2]); }
      parts[i] = null; grew = true;
    });
  }
  walls = walls.filter((w) => { const b = box(w); return b[0] >= main[0] - 1 && b[1] >= main[1] - 1 && b[2] <= main[2] + 1 && b[3] <= main[3] + 1; });

  // A gap ends at the face of any wall that meets it, so a door beside a corner keeps its true place and width.
  for (const w of walls) w.openings = w.openings.flatMap((o) => {
    let parts = [o];
    for (const c of walls) {
      if (c.axis === w.axis || w.b < c.a1 - T || w.b > c.a2 + T) continue;
      const p = c.b - c.t / 2, q = c.b + c.t / 2;
      // Glass carries on past an inside wall that meets it part way along.
      parts = parts.flatMap((g) => (q <= g.a1 || p >= g.a2 || (g.kind !== 'empty' && p - g.a1 > T && g.a2 - q > T) ? [g] : [{ ...g, a2: p }, { ...g, a1: q }].filter((h) => h.a2 - h.a1 > T)));
    }
    return parts;
  });

  // Small shapes that touch no other wall are headboards or lettering; a lone wall must stand indoors.
  {
    const outside = outsideTest(walls, box, main, T), id = walls.map((_, i) => i), top = (i) => { while (id[i] !== i) i = id[i]; return i; };
    walls.forEach((p, i) => walls.forEach((q, j) => { const a = box(p), b = box(q); if (j > i && a[0] - pad <= b[2] && b[0] - pad <= a[2] && a[1] - pad <= b[3] && b[1] - pad <= a[3]) id[top(i)] = top(j); }));
    const sets = new Map(); walls.forEach((w, i) => { const k = top(i); sets.set(k, [...(sets.get(k) ?? []), w]); });
    const drop = new Set();
    for (const g of sets.values()) {
      if (sets.size < 2) break;
      const b = g.map(box), wide = Math.max(...b.map((v) => v[2])) - Math.min(...b.map((v) => v[0])), high = Math.max(...b.map((v) => v[3])) - Math.min(...b.map((v) => v[1]));
      const bent = g.some((w) => w.axis) && g.some((w) => !w.axis), m = (b[0][0] + b[0][2]) / 2, n = (b[0][1] + b[0][3]) / 2, d = g[0].t / 2 + T;
      if ((bent && g.length < 4 && Math.max(wide, high) < size * 0.22) || (Math.max(wide, high) < size * 0.22 && outside(m - d, n - d) && outside(m + d, n + d))) g.forEach((w) => drop.add(w));
    }
    walls = walls.filter((w) => !drop.has(w));
  }

  // Name each gap. Glass belongs in outside walls; inside, a line across a gap is a sliding door.
  const outside = outsideTest(walls, box, main, T);
  const gaps = walls.flatMap((w) => w.openings.map((o) => ({ w, o })));
  for (const { w, o } of gaps) {
    const m = (o.a1 + o.a2) / 2, d = w.t / 2 + T;
    o.outer = w.axis ? outside(w.b - d, m) !== outside(w.b + d, m) : outside(m, w.b - d) !== outside(m, w.b + d);
    // A front door may share its gap with a side window.
    const pair = (o.kind === 'empty' || (o.outer && o.kind === 'line')) && o.a2 - o.a1 > T * 5 && findDouble(sets[w.axis], o.a1, o.a2, w.b, T, o.kind === 'line');
    o.swing = pair ? Object.assign([o.a1, o.a2], { hinge: 0, side: pair.side }) : findSwing(sets[w.axis], o.a1, o.a2, w.b, w.t, o.outer ? 0.5 : 0.84);
    if (!o.swing && o.outer && o.a2 - o.a1 > T * 5) o.swing = findMiddleDoor(sets[w.axis], o.a1, o.a2, w.b, w.t, T);
    if (o.swing && o.swing[1] - o.swing[0] < (o.a2 - o.a1) * 0.8) {
      const [p, q] = o.swing;
      for (const [a1, a2] of [[o.a1, p], [q, o.a2]]) if (a2 - a1 > T * 0.7) w.openings.push({ kind: 'line', outer: true, a1, a2 });
      o.a1 = p; o.a2 = q;
    }
    // Where one floor colour meets another there is an edge but no door.
    if (!o.outer && !o.swing && o.kind === 'line') {
      const { shade, tone } = sets[w.axis], off = w.t / 2 + 7; let one = 0, two = 0, ridge = 0, n = 0;
      for (let a = Math.round(o.a1 + 5); a < o.a2 - 5; a++) { one += shade(a, Math.round(w.b - off)); two += shade(a, Math.round(w.b + off)); let m = 1; for (let q = Math.round(w.b - off); q <= w.b + off; q++) m = Math.min(m, tone(a, q)); ridge += 1 - m; n++; }
      if (n && Math.abs(one - two) / n > 0.06 && ridge / n < 0.3) o.kind = 'empty';
    }
  }
  // A long line indoors is a ceiling beam or a change of floor, not a door: the space is open there.
  walls = walls.flatMap((w) => {
    const cuts = w.openings.filter((o) => !o.outer && !o.swing && o.a2 - o.a1 > size * 0.18), out = [];
    let from = w.a1; for (const c of cuts.sort((p, q) => p.a1 - q.a1)) { out.push([from, c.a1]); from = c.a2; } out.push([from, w.a2]);
    return out.filter(([a, b]) => b - a > T).map(([a1, a2]) => ({ ...w, a1, a2, openings: w.openings.filter((o) => o.a1 >= a1 - 1 && o.a2 <= a2 + 1) }));
  });
  const drawsSwings = gaps.some(({ o }) => o.swing);
  const out = { walls: [], openings: [], solid };
  walls.forEach((w, i) => {
    const [x1, y1, x2, y2] = box(w);
    out.walls.push({ id: `w${i}`, x1, y1, x2, y2, t: Math.max(w.t, 2) });
    w.openings.forEach((o, k) => {
      const type = o.swing ? 'door' : o.kind === 'line' || o.kind === 'glass' ? (o.outer ? 'window' : 'sliding') : drawsSwings && !o.outer ? 'opening' : 'door';
      out.openings.push({ id: `o${i}_${k}`, wall: `w${i}`, type, pos: (o.a1 + o.a2) / 2 - w.a1, width: o.a2 - o.a1,
        // Which end the hinge is on, and which side of the wall the door opens to (1 is right of the wall's direction).
        ...(type === 'door' && o.swing ? { hinge: o.swing.hinge, side: w.axis ? -o.swing.side : o.swing.side } : {}) });
    });
  });
  return out;
}

// Floods the page from its edge, treating doors and windows as closed.
function outsideTest(walls, box, main, T) {
  const c = Math.max(3, T / 2), pad = T * 4, ox = main[0] - pad, oy = main[1] - pad;
  const cols = Math.ceil((main[2] - main[0] + 2 * pad) / c), rows = Math.ceil((main[3] - main[1] + 2 * pad) / c), grid = new Uint8Array(cols * rows);
  for (const w of walls) {
    const b = box(w);
    for (let y = Math.floor((b[1] - oy) / c); y <= Math.floor((b[3] - oy) / c); y++) for (let x = Math.floor((b[0] - ox) / c); x <= Math.floor((b[2] - ox) / c); x++) if (x >= 0 && y >= 0 && x < cols && y < rows) grid[y * cols + x] = 1;
  }
  const stack = [0]; grid[0] = 2;
  while (stack.length) {
    const k = stack.pop(), x = k % cols;
    for (const n of [x ? k - 1 : -1, x < cols - 1 ? k + 1 : -1, k - cols, k + cols]) if (n >= 0 && n < grid.length && !grid[n]) { grid[n] = 2; stack.push(n); }
  }
  return (x, y) => { const i = Math.floor((x - ox) / c), j = Math.floor((y - oy) / c); return i < 0 || j < 0 || i >= cols || j >= rows || grid[j * cols + i] === 2; };
}

function extent([hs, vs]) {
  const e = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  const add = (x, y) => { e.x1 = Math.min(e.x1, x); e.x2 = Math.max(e.x2, x); e.y1 = Math.min(e.y1, y); e.y2 = Math.max(e.y2, y); };
  hs.forEach((s) => { add(s.a1, s.b); add(s.a2, s.b); });
  vs.forEach((s) => { add(s.b, s.a1); add(s.b, s.a2); });
  return e;
}
export function median(list) { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; }

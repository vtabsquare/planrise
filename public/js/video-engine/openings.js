// A second look at possible doors and windows. A door has two straight sides and reaches the floor; a shadow, poster or television does not fit.
const RAD = Math.PI / 180, TILT = [Math.cos(40 * RAD), Math.sin(40 * RAD)];
// A straight view of one wall, put together from the turned photos (one every 45 degrees). What is above or below a level photo
// comes from the photos up (8 to 15) and down (16 to 23). `only` uses the photos of a single direction.
export function faceWall(images, side, box, height, { fov = 58, width: W = 180, high: H = 120, only = null } = {}) {
  const data = new Uint8ClampedArray(W * H * 4), span = side % 2 ? box.depth : box.width, origin = (side % 2 ? box.y : box.x) * span, dist = box.distances[side], cam = box.cameraHeight || 1.45, t = Math.tan((fov * RAD) / 2);
  for (let i = 0; i < W; i++) {
    const horiz = (((i + 0.5) / W) * span - origin) * (side >= 2 ? -1 : 1), theta = side * 90 + Math.atan2(horiz, dist) / RAD, k = only ?? ((Math.round(theta / 45) % 8) + 8) % 8, delta = ((((theta - k * 45 + 180) % 360) + 360) % 360) - 180; if (Math.abs(delta) > 60) continue; const across = Math.hypot(horiz, dist) * Math.sin(delta * RAD), far = Math.hypot(horiz, dist) * Math.cos(delta * RAD);
    for (let j = 0; j < H; j++) {
      const z = (1 - (j + 0.5) / H) * height - cam;
      for (const [img, cos, sin] of [[images[k], 1, 0], z < 0 ? [images[k + 16], TILT[0], -TILT[1]] : [images[k + 8], TILT[0], TILT[1]]]) {
        if (!img) continue; const ahead = far * cos + z * sin, u = 0.5 + across / ahead / ((2 * t * img.width) / img.height), v = 0.5 - (z * cos - far * sin) / ahead / (2 * t); if (ahead <= 0 || u < 0 || u >= 1 || v < 0 || v >= 1) continue;
        const p = 4 * (Math.floor(v * img.height) * img.width + Math.floor(u * img.width)), q = 4 * (j * W + i); data[q] = img.data[p]; data[q + 1] = img.data[p + 1]; data[q + 2] = img.data[p + 2]; data[q + 3] = 255; break;
      }
    }
  }
  return { width: W, height: H, data, span, wallHeight: height };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function middleOf(L, w, from, to) { const l = []; for (let y = from; y <= to; y += 4) for (let x = 4; x < w - 4; x += 3) { const v = L(x, y); if (Number.isFinite(v)) l.push(v); } return l.sort((a, b) => a - b)[l.length >> 1]; }
function measureBox(rect, c) {
  const { width: w, height: h, data, span, wallHeight } = rect, L = (x, y) => { const p = 4 * (y * w + x); return data[p + 3] ? 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2] : NaN; };
  const x1 = Math.round((c.fraction - c.size / span / 2) * w), x2 = Math.round((c.fraction + c.size / span / 2) * w), mid = clamp(Math.round(c.fraction * w), 1, w - 2), row = (m) => clamp(Math.round((1 - m / wallHeight) * h), 1, h - 2), top0 = row(c.type === 'window' ? 1.9 : 1.8), low = row(c.type === 'window' ? 1.3 : 0.4);
  // The share of the height along which there is a clear step in brightness at the left and right side.
  const jamb = (x) => { let best = 0; for (let q = x - 4; q <= x + 4; q++) { if (q < 1 || q > w - 2) continue; let hit = 0, n = 0; for (let y = top0; y <= low; y++) { const d = Math.abs(L(q + 1, y) - L(q - 1, y)); if (!Number.isFinite(d)) continue; n++; if (d > 14) hit++; } if (n) best = Math.max(best, hit / n); } return best; };
  const mean = (a, b) => { let s = 0, n = 0, ss = 0; for (let x = clamp(a, 0, w - 1); x <= clamp(b, 0, w - 1); x++) for (let y = top0; y <= low; y += 2) { const v = L(x, y); if (Number.isFinite(v)) { s += v; ss += v * v; n++; } } return n > 5 ? { v: s / n, spread: Math.sqrt(Math.max(0, ss / n - (s / n) ** 2)) } : null; };
  const inside = mean(x1 + 3, x2 - 3), sides = [mean(x1 - 14, x1 - 5), mean(x2 + 5, x2 + 14)].filter(Boolean), all = mean(4, w - 5), spots = [...sides.map((q) => q.v), all && middleOf(L, w, top0, low)].filter(Number.isFinite).sort((a, b) => a - b), wall = spots.length ? spots[spots.length >> 1] : null; // beside a window there may be a door, so the usual brightness of the wall counts too
  // How far down and up the opening goes: from the middle until it looks like the wall again.
  const like = (y) => { let s = 0, n = 0; for (let x = clamp(mid - 3, 0, w - 1); x <= clamp(mid + 3, 0, w - 1); x++) { const v = L(x, y); if (Number.isFinite(v)) { s += v; n++; } } return n && wall !== null ? Math.abs(s / n - wall) < 12 : false; };
  const start = row(c.type === 'window' ? 1.6 : 1.1); let d = start, u = start; while (d < h - 2 && !like(d)) d++; while (u > 1 && !like(u)) u--;
  return { left: jamb(x1), right: jamb(x2), inside, wall, sill: ((h - d) / h) * wallHeight, top: ((h - u) / h) * wallHeight };
}
// A candidate may be a bit too wide, for example with a shadow beside it. Its sides are moved to the clearest upright edges close by.
function snap(rect, c) {
  const { width: w, height: h, data, span, wallHeight } = rect, x1 = (c.fraction - c.size / span / 2) * w, x2 = (c.fraction + c.size / span / 2) * w, wide = x2 - x1, top = Math.round((1 - (c.type === 'window' ? 1.9 : 1.8) / wallHeight) * h), low = Math.round((1 - (c.type === 'window' ? 1.3 : 0.4) / wallHeight) * h);
  const clear = (x) => { let hit = 0, n = 0; for (let y = Math.max(0, top); y <= Math.min(h - 1, low); y++) { const a = 4 * (y * w + x - 1), b = a + 8; if (!data[a + 3] || !data[b + 3]) continue; n++; if (Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]) > 40) hit++; } return n ? hit / n : 0; };
  const find = (from, to, near) => { let best = null; for (let x = Math.max(1, Math.round(from)); x <= Math.min(w - 2, Math.round(to)); x++) { const v = clear(x) - 0.004 * Math.abs(x - near); if (!best || v > best.v) best = { v, x }; } return best && best.v > 0.6 ? best.x + 0.5 : null; };
  const a = find(x1 - 5, x1 + wide * 0.4, x1) ?? x1, b = find(x2 - wide * 0.4, x2 + 5, x2) ?? x2, size = ((b - a) / w) * span; return size < 0.45 ? c : { ...c, fraction: (a + b) / 2 / w, size: Math.round(size * 100) / 100 };
}
// Doors that the first look missed, for example because the foot of the door is bent or hidden: two upright edges as far apart as
// a door, from knee to head height, with another brightness between them than on both sides, and wall again above.
export function doorsByEdges(rect, side, known = []) {
  const { width: w, height: h, data, span, wallHeight } = rect, row = (m) => clamp(Math.round((1 - m / wallHeight) * h), 1, h - 2), top = row(1.8), low = row(0.5), px = (m) => (m / span) * w, out = [];
  const light = (x, y) => { const p = 4 * (y * w + x); return data[p + 3] ? 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2] : NaN; };
  const mean = (a, b, from, to) => { let s = 0, n = 0; for (let x = Math.max(0, Math.round(a)); x <= Math.min(w - 1, Math.round(b)); x++) for (let y = from; y <= to; y += 3) { const v = light(x, y); if (Number.isFinite(v)) { s += v; n++; } } return n > 5 ? s / n : null; };
  const edge = Array.from({ length: w }, (_, x) => { if (x < 1 || x > w - 2) return 0; let hit = 0, n = 0; for (let y = top; y <= low; y++) { const v = Math.abs(light(x + 1, y) - light(x - 1, y)); if (Number.isFinite(v)) { n++; if (v > 14) hit++; } } return n > (low - top) / 2 ? hit / n : 0; });
  const sides = edge.flatMap((v, x) => (v > 0.7 && v >= edge[x - 1] && v > edge[x + 1] ? [x] : []));
  for (const a of sides) for (const b of sides) {
    const size = ((b - a) / w) * span; if (size < 0.6 || size > 1.25) continue;
    const inside = mean(a + 3, b - 3, top, low), left = mean(a - px(0.25), a - 3, top, low), right = mean(b + 3, b + px(0.25), top, low), above = mean(a + 3, b - 3, row(2.5), row(2.35)); if ([inside, left, right].some((v) => v === null) || Math.abs(left - right) > 25) continue;
    const wall = (left + right) / 2, step = Math.min(Math.abs(inside - left), Math.abs(inside - right)); if (step < 15 || (above !== null && Math.abs(above - inside) < Math.abs(above - wall))) continue;
    out.push({ type: 'door', side, fraction: (a + b) / 2 / w, size: Math.round(size * 100) / 100, suggested: true, step: step - Math.abs(size - 0.9) * 20 });
  }
  const apart = (p, q) => Math.abs(p.fraction - q.fraction) * span > (p.size + q.size) * 0.45, best = [];
  for (const { step, ...c } of out.sort((p, q) => q.step - p.step)) if ([...known, ...best].every((q) => apart(c, q))) best.push(c);
  return best.slice(0, 2);
}
// Gives every candidate a value from 0 to 1. What is clearly not an opening is taken away; doubtful ones stay, marked as suggestions.
export function verifyOpenings(rectWall, rawCandidates, adjacentDiagonal = null) {
  const out = [];
  for (const raw of rawCandidates) {
    const c = snap(rectWall, raw), m = measureBox(rectWall, c); if (!m.inside || m.wall === null) continue;
    const pair = Math.min(m.left, m.right) * 0.75 + Math.max(m.left, m.right) * 0.25, step = m.inside.v - m.wall, contrast = clamp(Math.abs(step) / 45, 0, 1), light = c.type === 'window' ? (step > 8 ? 1 : m.inside.spread > 22 ? 0.7 : 0.25) : step < -6 ? 1 : 0.6;
    const fits = c.type === 'window' ? m.sill > 0.35 && m.sill < 1.7 && m.top > 1.6 : m.sill < 0.32 && m.top > 1.75; if (!fits && pair < 0.6) continue;
    let conf = 0.4 * pair + 0.15 * contrast + 0.2 * light + 0.25 * (fits ? 1 : 0.15);
    for (const rect of [adjacentDiagonal].flat().filter(Boolean)) { const o = measureBox(rect, c); if (o.inside && o.wall !== null && Math.sign(o.inside.v - o.wall) === Math.sign(step) && Math.min(o.left, o.right) > 0.4) { conf += 0.12; break; } }
    conf = clamp(conf, 0, 1); if (conf < 0.35) continue; out.push({ type: c.type, side: c.side, fraction: c.fraction, size: c.size, conf: Math.round(conf * 100) / 100, suggested: true });
  }
  return out.sort((a, b) => b.conf - a.conf);
}

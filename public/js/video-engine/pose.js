// How far the phone turned between two frames, seen from how far the picture moved sideways. People never turn at an even speed.
const BANDS = 6;
// The brightness along the picture, for a few strips from top to bottom.
function strips(luma, w, h, [low, high] = [0, 1]) {
  const top = Math.floor(h * low), tall = Math.floor(h * (high - low));
  return Array.from({ length: BANDS }, (_, b) => {
    const from = top + Math.floor((b * tall) / BANDS), to = top + Math.floor(((b + 1) * tall) / BANDS), row = new Float32Array(w);
    for (let y = from; y < to; y++) for (let x = 0; x < w; x++) row[x] += luma[y * w + x]; for (let x = 0; x < w; x++) row[x] /= to - from || 1; return row;
  });
}
function match(a, b, w, lag) {
  let all = 0, n = 0; const from = Math.max(0, lag), to = Math.min(w, w + lag), m = to - from;
  for (let k = 0; k < BANDS; k++) {
    const p = a[k], q = b[k]; let sp = 0, sq = 0, pp = 0, qq = 0, pq = 0; for (let x = from; x < to; x++) { const u = p[x - lag], v = q[x]; sp += u; sq += v; pp += u * u; qq += v * v; pq += u * v; }
    const vp = pp / m - (sp / m) ** 2, vq = qq / m - (sq / m) ** 2; if (vp < 1 && vq < 1) continue; n++; all += (pq / m - (sp / m) * (sq / m)) / Math.sqrt(Math.max(1, vp) * Math.max(1, vq));
  }
  return n ? all / n : 0;
}
// dx: how many pixels the scene moved to the right. A phone that turns right moves the scene to the left, so dx is below 0.
export function estimateHorizontalShift(prev, curr, width, height, { maxShift = Math.floor(width * 0.45), rows } = {}) {
  const a = strips(prev, width, height, rows), b = strips(curr, width, height, rows), at = new Map(); let best = -2, dx = 0;
  for (let lag = -maxShift; lag <= maxShift; lag++) { const v = match(a, b, width, lag); at.set(lag, v); if (v > best + 1e-6 || (Math.abs(v - best) <= 1e-6 && Math.abs(lag) < Math.abs(dx))) { best = v; dx = lag; } }
  const l = at.get(dx - 1), r = at.get(dx + 1), bend = l + r - 2 * best, part = l !== undefined && r !== undefined && bend < -1e-6 ? (l - r) / (2 * bend) : 0;
  return { dx: dx + Math.max(-0.5, Math.min(0.5, part)), confidence: Math.max(0, Math.min(1, best)) };
}
// frames: [{ luma, width, height }] of one turn. The lens angle need not be right: a turn that ends where it began is 360 degrees.
export function estimateCumulativeAngles(frames, { fov = 58, pitch = 0 } = {}) {
  if (frames.length < 2) return { angles: frames.map(() => 0), loopClosed: false, totalTurn: 0, confidence: 0 };
  const { width: w, height: h } = frames[0], f = h / 2 / Math.tan((fov * Math.PI) / 360), rows = pitch > 20 ? [0.5, 1] : pitch < -20 ? [0, 0.5] : [0, 1], angles = [0]; // a tilted view is steadiest near the horizon
  const steps = frames.slice(1).map((q, i) => { const { dx, confidence } = estimateHorizontalShift(frames[i].luma, q.luma, w, h, { rows }); return { turn: (-Math.atan(dx / f) * 180) / Math.PI, confidence }; }), l = steps.filter((s) => s.confidence > 0.5).map((s) => s.turn).sort((a, b) => a - b), usual = l[l.length >> 1] ?? 0; let sure = 0;
  // A step that does not fit the others is a wrong match, unless the picture stood still.
  for (const { turn, confidence } of steps) { const fits = turn * usual > 0 && Math.abs(turn) < Math.abs(usual) * 2.2 && Math.abs(turn) > Math.abs(usual) * 0.3, ok = confidence > 0.35 && (fits || (confidence > 0.97 && Math.abs(turn) < Math.abs(usual))); sure += ok ? confidence : 0; angles.push(angles.at(-1) + (ok ? turn : usual)); }
  const raw = angles.at(-1), back = estimateHorizontalShift(frames[0].luma, frames.at(-1).luma, w, h, { rows }), loopClosed = back.confidence > 0.6 && Math.abs(back.dx) < w * 0.25 && Math.abs(raw) > 200 && Math.abs(raw) < 560;
  const scale = loopClosed ? (Math.sign(raw) * 360 - (Math.atan(back.dx / f) * 180) / Math.PI) / raw : 1;
  return { angles: angles.map((a) => a * scale), loopClosed, totalTurn: raw * scale, confidence: sure / (frames.length - 1) };
}
// The moment for each eighth of a turn: the right direction first, then the sharpest frame close to it.
export function viewsOfTurn(samples, pass, fov, pitch = 0) {
  const l = samples.filter((s) => s.luma && s.time >= pass.from - 1e-6 && s.time <= pass.to + 1e-6), { angles, loopClosed, totalTurn, confidence } = estimateCumulativeAngles(l, { fov, pitch }); if (!loopClosed || totalTurn < 0) return { loopClosed: false, confidence, views: [] };
  return { loopClosed, confidence, views: Array.from({ length: 8 }, (_, k) => { let best = null; l.forEach((s, i) => { const off = Math.abs(angles[i] - k * 45); if (off > 22) return; const v = off - 5 * (s.quality?.score ?? 0); if (!best || v < best.v) best = { v, s }; }); return best?.s ?? null; }) };
}

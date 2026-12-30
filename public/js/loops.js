// Small errors add up while the turns of a walk are measured. But people see the same view again: they come back into the hall, or look at
// the same door a second time. Then the turn between both moments is known exactly, and all errors in between can be taken out.
// No AI: the same small details have to be found in both pictures, at places that fit to one and the same turn.
import { corners, even, focal, half, pyramid, rotation, small, track } from './turning.js';
const ZOOM = [1, 0.8, 1.25], APART = 8, LEAST = 14, TRY = 16, wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
function zoomed(p, z) { const d = new Float32Array(p.w * p.h); for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const u = (x - p.w / 2) / z + p.w / 2, v = (y - p.h / 2) / z + p.h / 2, X = Math.max(0, Math.min(p.w - 2, Math.floor(u))), Y = Math.max(0, Math.min(p.h - 2, Math.floor(v))), a = Math.min(1, Math.max(0, u - X)), b = Math.min(1, Math.max(0, v - Y)), i = Y * p.w + X; d[y * p.w + x] = (p.d[i] * (1 - a) + p.d[i + 1] * a) * (1 - b) + (p.d[i + p.w] * (1 - a) + p.d[i + p.w + 1] * a) * b; } return { w: p.w, h: p.h, d }; }
function like(a, b, dx, dy) { const { w, h } = a, x0 = Math.max(0, -dx), x1 = Math.min(w, w - dx), y0 = Math.max(0, -dy), y1 = Math.min(h, h - dy); let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; for (let y = y0; y < y1; y++) { let i = y * w + x0, k = (y + dy) * w + x0 + dx; for (let x = x0; x < x1; x++, i++, k++, n++) { const p = a.d[i], q = b.d[k]; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; } } const va = aa - (sa * sa) / n, vb = bb - (sb * sb) / n; return va < n * 25 || vb < n * 25 ? -1 : (ab - (sa * sb) / n) / Math.sqrt(va * vb); }
const search = (a, b, cx, cy, X, Y) => { let best = [-1, 0, 0]; for (let dy = cy - Y; dy <= cy + Y; dy++) for (let dx = cx - X; dx <= cx + X; dx++) { const c = like(a, b, dx, dy); if (c > best[0]) best = [c, dx, dy]; } return best; };

// shots: [{ t, grey, w, h }]. together(t, u): whether both moments can be in the same room, since windows and doors of a home look alike.
// part of parts: the work can be shared. Returns [{ a, b, turn, n }]: from second a to second b the camera turned `turn` degrees, and n details prove it.
export function sameViews(shots, view, together = () => true, until = Infinity, [part, parts] = [0, 1]) {
  const list = shots.map(({ t, grey, w, h }) => { const l = pyramid(even(grey, w, h)), points = corners(l[0]); if (points.length < 25) return null; const s = small(l[0]); return { t, l, points, s, q: half(s), z: [] }; }).filter(Boolean); if (!list.length) return [];
  const { w, h } = list[0].l[0], f = focal(w, h, view), size = (s, i) => (s.z[i] ??= (() => { if (!i) return s; const l = pyramid(zoomed(s.l[0], ZOOM[i])), m = small(l[0]); return { l, s: m, q: half(m) }; })()), found = [], out = [];
  // The work is limited by numbers and not by time: the result must be the same on a slow computer. `until` is only for an emergency.
  for (const [i, A] of list.entries()) { if (performance.now() > until) break; if (Math.floor(A.t / 5) % parts !== part) continue; for (const B of list.slice(i + 1)) { if (B.t - A.t < APART || !together(A.t, B.t)) continue; for (let z = 0; z < ZOOM.length; z++) { const b = size(B, z), q = A.q, c = search(q, b.q, 0, 0, Math.round(q.w * 0.3), Math.round(q.h * 0.15)); if (c[0] < 0.15) continue; const e = search(A.s, b.s, c[1] * 2, c[2] * 2, 2, 2); if (e[0] > 0.15) found.push([e, A, B, z]); } } }
  // The most alike pairs of every two stretches of 5 seconds, until three of them are proven.
  const places = new Map(); for (const m of found.sort((p, q) => q[0][0] - p[0][0])) { const k = Math.floor(m[1].t / 5) * 1000 + Math.floor(m[2].t / 5), l = places.get(k); if (!l) places.set(k, [m]); else if (l.length < TRY) l.push(m); }
  for (const l of places.values()) { let proof = 0; for (const [[, dx, dy], A, B, i] of l) {
    if (proof > 2 || performance.now() > until) break; const b = size(B, i).l, z = ZOOM[i], k = w / A.s.w, P = [], Q = []; for (const [n, [, x, y]] of A.points.entries()) { if (n === 40 && P.length < 5) break; const q = track(A.l, b, x, y, dx * k, dy * k); if (!q) continue; const r = track(b, A.l, q[0], q[1], x - q[0], y - q[1]); if (!r || Math.hypot(r[0] - x, r[1] - y) > 1) continue; P.push([(x - w / 2) / f, (y - h / 2) / f, 1]); Q.push([(q[0] - w / 2) / z / f, (q[1] - h / 2) / z / f, 1]); }
    const r = P.length >= LEAST ? rotation(P, Q, 7, 6 / f) : null; if (r && r.n >= LEAST && r.n > P.length * 0.55) { out.push({ a: A.t, b: B.t, turn: (-r.w[1] * 180) / Math.PI, n: r.n }); proof++; }
  } }
  return out.sort((p, q) => p.a - q.a || p.b - q.b);
}
// The links that agree with the corrected turns. Only these may be trusted later.
export function proven(yaw, links) { const at = (t) => (yaw.find((y) => y[0] >= t) ?? yaw.at(-1))[1]; return links.filter((l) => Math.abs(wrap(at(l.b) - at(l.a) - l.turn)) < 20); }
// Takes the errors out of yaw. They are spread over the time in between, most of them where little could be seen.
export function straighten(yaw, links) {
  if (yaw.length < 3 || !links.length) return yaw; const n = yaw.length, near = (t) => { let a = 0, b = n - 1; while (a < b) { const m = (a + b) >> 1; if (yaw[m][0] < t) a = m + 1; else b = m; } return a; };
  const all = links.map((l) => { const i = near(l.a), j = near(l.b); return { i, j, d: -wrap(yaw[j][1] - yaw[i][1] - l.turn), k: Math.min(1, l.n / 40) }; }).filter((l) => l.j > l.i);
  const step = yaw.map(([t, y, p], i) => { if (!i) return 1; const dt = Math.min(1, t - yaw[i - 1][0]); return 1 / (0.6 * dt + Math.abs(y - yaw[i - 1][1]) * 0.03 + (p < 10 ? 12 * dt : p < 22 ? 4 * dt : 0) + 1e-3); });
  // Knots every half second keep the sums small: c is the correction, in degrees, at each knot.
  const knot = [0]; for (let i = 1; i < n; i++) if (yaw[i][0] - yaw[knot.at(-1)][0] >= 0.5) knot.push(i); const m = knot.length, of = new Int32Array(n); for (let k = 0; k < m; k++) for (let i = knot[k]; i < (knot[k + 1] ?? n); i++) of[i] = k;
  const stiff = knot.map((i, k) => { if (!k) return 0; let s = 0; for (let j = knot[k - 1] + 1; j <= i; j++) s += 1 / step[j]; return 1 / s; }); let c = new Float64Array(m);
  for (let round = 0; round < 12; round++) {
    const M = Array.from({ length: m }, () => new Float64Array(m)), b = new Float64Array(m); M[0][0] = 1e6; for (let k = 1; k < m; k++) { const s = stiff[k]; M[k][k] += s; M[k - 1][k - 1] += s; M[k][k - 1] -= s; M[k - 1][k] -= s; }
    // A wrong link disagrees with the others and loses its weight.
    for (const l of all) { const i = of[l.i], j = of[l.j]; if (i === j) continue; const e = round ? c[j] - c[i] - l.d : 0, s = (l.k * 0.4) / (1 + (e / Math.max(12, 120 * 0.7 ** round)) ** 2); M[i][i] += s; M[j][j] += s; M[i][j] -= s; M[j][i] -= s; b[j] += s * l.d; b[i] -= s * l.d; }
    for (let k = 0; k < m; k++) { const p = M[k][k]; for (let r = k + 1; r < m; r++) { const x = M[r][k] / p; if (!x) continue; for (let q = k; q < m; q++) M[r][q] -= x * M[k][q]; b[r] -= x * b[k]; } } for (let k = m - 1; k >= 0; k--) { let s = b[k]; for (let q = k + 1; q < m; q++) s -= M[k][q] * c[q]; c[k] = s / M[k][k]; }
  }
  return yaw.map(([t, y, ...rest], i) => { const k = of[i], a = yaw[knot[k]][0], z = yaw[knot[k + 1] ?? n - 1][0], u = z > a ? (t - a) / (z - a) : 0; return [t, Math.round((y + c[k] + (c[Math.min(m - 1, k + 1)] - c[k]) * u) * 10) / 10, ...rest]; });
}

// Measures how far the camera of a filmed walk turned, without AI: small details are followed from picture to picture, and the turn that
// moves all of them is computed. Nearby things also move because the person walks; such points disagree with the rest and are left out.
//
// Pictures are grey, small (about 192 points wide) and 8 to 12 per second. See turnMeter at the end.
const POINTS = 140, WIN = 5, LEVELS = 3;
export const half = (p) => { const w = p.w >> 1, h = p.h >> 1, d = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * p.w + x) * 2; d[y * w + x] = (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]) / 4; } return { w, h, d }; };
// Light changes at every window, so that each picture is evened out first: minus its surroundings, divided by their contrast.
export function even(grey, w, h) {
  const n = w * h, I = new Float64Array((w + 1) * (h + 1)), Q = new Float64Array((w + 1) * (h + 1)), d = new Float32Array(n), R = 12;
  for (let y = 0; y < h; y++) { let a = 0, b = 0; for (let x = 0; x < w; x++) { const v = grey[y * w + x]; a += v; b += v * v; const i = (y + 1) * (w + 1) + x + 1; I[i] = I[i - w - 1] + a; Q[i] = Q[i - w - 1] + b; } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1), c = (x1 - x0) * (y1 - y0), s = (A) => A[y1 * (w + 1) + x1] - A[y0 * (w + 1) + x1] - A[y1 * (w + 1) + x0] + A[y0 * (w + 1) + x0], m = s(I) / c, v = Math.sqrt(Math.max(0, s(Q) / c - m * m)); d[y * w + x] = ((grey[y * w + x] - m) / (v + 8)) * 40; }
  return { w, h, d };
}
export const pyramid = (p) => { const l = [p]; while (l.length < LEVELS + 1 && l.at(-1).w > 40) l.push(half(l.at(-1))); return l; };
export function corners({ w, h, d }) {
  const s = new Float32Array(w * h), gx = new Float32Array(w * h), gy = new Float32Array(w * h), m = WIN + 2; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; gx[i] = (d[i + 1] - d[i - 1]) / 2; gy[i] = (d[i + w] - d[i - w]) / 2; }
  const list = []; for (let y = m; y < h - m; y += 1) for (let x = m; x < w - m; x += 1) { let a = 0, b = 0, c = 0; for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) { const i = (y + v) * w + x + u, p = gx[i], q = gy[i]; a += p * p; b += p * q; c += q * q; } s[y * w + x] = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b); }
  // The best points of every part of the picture, so that one busy corner does not decide alone.
  const cw = w / 8, ch = h / 5; const cells = Array.from({ length: 40 }, () => []); for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) { const i = y * w + x, v = s[i]; if (v < 60 || v < s[i - 1] || v < s[i + 1] || v < s[i - w] || v < s[i + w]) continue; cells[Math.min(4, Math.floor(y / ch)) * 8 + Math.min(7, Math.floor(x / cw))].push([v, x, y]); }
  for (const c of cells) { c.sort((p, q) => q[0] - p[0]); list.push(...c.slice(0, 6)); } return list.sort((p, q) => q[0] - p[0]).slice(0, POINTS);
}
const at = ({ w, h, d }, x, y) => { x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x; y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y; const i = x | 0, j = y | 0, u = x - i, v = y - j, k = j * w + i; return (d[k] * (1 - u) + d[k + 1] * u) * (1 - v) + (d[k + w] * (1 - u) + d[k + w + 1] * u) * v; };
// One point from picture A to picture B, from coarse to fine (Lucas and Kanade).
const N = (2 * WIN + 1) ** 2, tv = new Float32Array(N), tx = new Float32Array(N), ty = new Float32Array(N);
export function track(A, B, x, y, dx = 0, dy = 0) {
  let gx = dx / 2 ** (A.length - 1), gy = dy / 2 ** (A.length - 1), err = 0;
  for (let l = A.length - 1; l >= 0; l--) {
    const a = A[l], b = B[l], px = x / 2 ** l, py = y / 2 ** l; let sxx = 0, sxy = 0, syy = 0, n = 0;
    for (let v = -WIN; v <= WIN; v++) for (let u = -WIN; u <= WIN; u++, n++) { const X = px + u, Y = py + v; tv[n] = at(a, X, Y); const p = tx[n] = (at(a, X + 1, Y) - at(a, X - 1, Y)) / 2, q = ty[n] = (at(a, X, Y + 1) - at(a, X, Y - 1)) / 2; sxx += p * p; sxy += p * q; syy += q * q; }
    const det = sxx * syy - sxy * sxy; if (det < 1e-3 * N) return null;
    for (let k = 0; k < 12; k++) { let ex = 0, ey = 0; err = 0; n = 0; for (let v = -WIN; v <= WIN; v++) for (let u = -WIN; u <= WIN; u++, n++) { const e = tv[n] - at(b, px + gx + u, py + gy + v); ex += e * tx[n]; ey += e * ty[n]; err += Math.abs(e); } const mx = (syy * ex - sxy * ey) / det, my = (sxx * ey - sxy * ex) / det; gx += mx; gy += my; if (mx * mx + my * my < 4e-4) break; }
    if (l) { gx *= 2; gy *= 2; }
  }
  const X = x + gx, Y = y + gy; return X < 1 || Y < 1 || X > B[0].w - 2 || Y > B[0].h - 2 || !(err / N < 14) ? null : [X, Y];
}
// The turn (a small rotation about the three axes) that moves the rays p to the rays q. Points that do not agree are dropped.
export function rotation(P, Q, seed, near) {
  const n = P.length; if (n < 6) return null; const step = (I, w0) => { // least squares for q = R(w) p, repeated
    let w = w0; for (let k = 0; k < 6; k++) { const M = [0, 0, 0, 0, 0, 0], b = [0, 0, 0]; for (const i of I) { const r = turnBy(w, P[i]), q = Q[i], ex = q[0] / q[2] - r[0] / r[2], ey = q[1] / q[2] - r[1] / r[2], X = r[0] / r[2], Y = r[1] / r[2], jx = [-X * Y, 1 + X * X, -Y], jy = [-(1 + Y * Y), X * Y, X]; let c = 0; for (let s = 0; s < 3; s++) { b[s] += jx[s] * ex + jy[s] * ey; for (let t = s; t < 3; t++) M[c++] += jx[s] * jx[t] + jy[s] * jy[t]; } } const d = solve3(M, b); if (!d) return null; w = after(d, w); if (Math.hypot(...d) < 1e-6) break; } return w; };
  const off = (w, i) => { const r = turnBy(w, P[i]), q = Q[i]; return Math.hypot(q[0] / q[2] - r[0] / r[2], q[1] / q[2] - r[1] / r[2]); }; let s = seed, best = null, most = -1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 60; k++) { const i = Math.floor(rnd() * n), j = Math.floor(rnd() * n); if (i === j) continue; const w = step([i, j], [0, 0, 0]); if (!w || Math.hypot(...w) > 1.2) continue; let c = 0; for (let m = 0; m < n; m++) { if (off(w, m) < near) c++; } if (c > most) { most = c; best = w; } }
  if (!best) return null; let I = []; for (let k = 0; k < 3; k++) { I = []; for (let m = 0; m < n; m++) if (off(best, m) < near) I.push(m); if (I.length < 5) break; best = step(I, best) ?? best; } return { w: best, n: I.length };
}
function turnBy([a, b, c], [x, y, z]) { const t = Math.hypot(a, b, c); if (t < 1e-9) return [x, y, z]; const k = [a / t, b / t, c / t], C = Math.cos(t), S = Math.sin(t), d = (k[0] * x + k[1] * y + k[2] * z) * (1 - C); return [x * C + (k[1] * z - k[2] * y) * S + k[0] * d, y * C + (k[2] * x - k[0] * z) * S + k[1] * d, z * C + (k[0] * y - k[1] * x) * S + k[2] * d]; }
// Two rotations, one after the other, as one.
function after(a, b) { const q = (w) => { const t = Math.hypot(...w), s = t < 1e-9 ? 0.5 : Math.sin(t / 2) / t; return [Math.cos(t / 2), w[0] * s, w[1] * s, w[2] * s]; }, p = q(a), r = q(b), o = [p[0] * r[0] - p[1] * r[1] - p[2] * r[2] - p[3] * r[3], p[0] * r[1] + p[1] * r[0] + p[2] * r[3] - p[3] * r[2], p[0] * r[2] - p[1] * r[3] + p[2] * r[0] + p[3] * r[1], p[0] * r[3] + p[1] * r[2] - p[2] * r[1] + p[3] * r[0]]; const s = Math.hypot(o[1], o[2], o[3]); if (s < 1e-12) return [0, 0, 0]; const t = 2 * Math.atan2(s, o[0]); return [(o[1] / s) * t, (o[2] / s) * t, (o[3] / s) * t]; }
function solve3([a, b, c, d, e, f], [x, y, z]) { const A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, D = a * A + b * B + c * C; if (Math.abs(D) < 1e-14) return null; return [(A * x + B * y + C * z) / D, (B * x + (a * f - c * c) * y + (b * c - a * e) * z) / D, (C * x + (b * c - a * e) * y + (a * d - b * b) * z) / D]; }

// Phones film with lenses of very different width, and message apps remove that from the file. But the video itself tells it: when the camera
// turns, the picture stretches towards its edges, and how much depends on nothing but the width of the lens. LENS: the widths that are tried,
// as the angle over the long side of the picture.
export const LENS = [40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110];
export const focal = (w, h, view) => Math.max(w, h) / 2 / Math.tan((view * Math.PI) / 360);
export function small(p) { let q = p; while (Math.max(q.w, q.h) > 44) q = half(q); return q; }
// By how much one small picture is moved against another: [likeness, dx, dy].
function moved(a, b) {
  const { w, h } = a, X = Math.round(w * 0.4), Y = Math.round(h * 0.12); let best = [-1, 0, 0];
  for (let dy = -Y; dy <= Y; dy++) for (let dx = -X; dx <= X; dx++) { const x0 = Math.max(0, -dx), x1 = Math.min(w, w - dx), y0 = Math.max(0, -dy), y1 = Math.min(h, h - dy); let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; for (let y = y0; y < y1; y++) { let i = y * w + x0, j = (y + dy) * w + x0 + dx; for (let x = x0; x < x1; x++, i++, j++, n++) { const p = a.d[i], q = b.d[j]; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; } } const va = aa - (sa * sa) / n, vb = bb - (sb * sb) / n; if (va < n * 25 || vb < n * 25) continue; const c = (ab - (sa * sb) / n) / Math.sqrt(va * vb); if (c > best[0]) best = [c, dx, dy]; }
  return best;
}
// The points of picture A in picture B, both measured from the middle. Only points that are found back the same way count.
function pairs(A, B, points, guess, back) {
  const { w, h } = A[0], P = [], Q = []; for (const [, x, y] of points) { const [gx, gy] = guess(x, y), q = track(A, B, x, y, gx, gy) ?? (back ? track(A, B, x, y) : null); if (!q) continue; const r = track(B, A, q[0], q[1], x - q[0], y - q[1]); if (!r || Math.hypot(r[0] - x, r[1] - y) > 0.7) continue; P.push([x - w / 2, y - h / 2]); Q.push([q[0] - w / 2, q[1] - h / 2]); } return [P, Q];
}
// The best width from the sums of several parts of a video: [{ n, cost }]. Without enough turns it is that of a usual phone.
export function lens(parts) {
  const n = parts.reduce((a, p) => a + p.n, 0); if (n < 6) return 60; const c = LENS.map((_, i) => parts.reduce((a, p) => a + p.cost[i], 0) / n), i = c.indexOf(Math.min(...c)); if (i === 0 || i === LENS.length - 1) return LENS[i];
  const bend = c[i - 1] - 2 * c[i] + c[i + 1]; return LENS[i] + (bend > 0 ? ((c[i - 1] - c[i + 1]) / 2 / bend) * 5 : 0);
}
// add(grey, second) for each picture. lens(): how well each width fits. yaw(view): [[second, degrees to the right since the start, points]].
export function turnMeter({ w, h }) {
  const F = focal(w, h, 65), ray = (f) => ([x, y]) => [x / f, y / f, 1], steps = [], sum = { n: 0, cost: LENS.map(() => 0) }; let was = null, last = [0, 0, 0], turned = 0, key = null;
  const test = (A, B) => {
    const c = moved(A.s, B.s); if (c[0] < 0.2) return; const k = w / A.s.w, [P, Q] = pairs(A.l, B.l, A.points, () => [c[1] * k, c[2] * k]); if (P.length < 16) return;
    const cost = LENS.map((v) => { const f = focal(w, h, v), p = P.map(ray(f)), r = rotation(p, Q.map(ray(f)), 7 + steps.length, 2 / f); if (!r) return Infinity; let s = 0; p.forEach((x, i) => { const u = turnBy(r.w, x); s += Math.min(9, (f * u[0] / u[2] - Q[i][0]) ** 2 + (f * u[1] / u[2] - Q[i][1]) ** 2); }); return s / p.length; });
    if (Math.min(...cost) > 5 || !cost.every(Number.isFinite)) return; sum.n++; cost.forEach((x, i) => { sum.cost[i] += x; });
  };
  return {
    add(grey, t) {
      const l = pyramid(even(grey, w, h)), now = { l, points: corners(l[0]), t }; let P = [], Q = [], r = null;
      if (was) { [P, Q] = pairs(was.l, l, was.points, (x, y) => { const g = turnBy(last, ray(F)([x - w / 2, y - h / 2])); return [(g[0] / g[2]) * F + w / 2 - x, (g[1] / g[2]) * F + h / 2 - y]; }, true); r = rotation(P.map(ray(F)), Q.map(ray(F)), 7 + steps.length, 1.4 / F); last = r && r.n >= 5 ? r.w : last.map((x) => x * 0.85); turned += (-last[1] * 180) / Math.PI; }
      steps.push({ t, P: Float32Array.from(P.flat()), Q: Float32Array.from(Q.flat()) }); was = now;
      if (!key || t - key.t > 2.5) key = { ...now, s: small(l[0]), turned }; else if (Math.abs(turned - key.turned) > 9) { const next = { ...now, s: small(l[0]), turned }; if (sum.n < 60) test(key, next); key = next; }
    },
    lens: () => sum,
    yaw(view = lens([sum])) {
      const f = focal(w, h, view), list = (a) => Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2] / f, a[i * 2 + 1] / f, 1]), out = []; let all = 0, before = [0, 0, 0];
      for (const [i, s] of steps.entries()) { const r = i ? rotation(list(s.P), list(s.Q), 7 + i, 1.4 / f) : null; if (i) { before = r && r.n >= 5 ? r.w : before.map((x) => x * 0.85); all += (-before[1] * 180) / Math.PI; }
        // Who walks forward sees everything grow away from the middle of the picture, and shrink when walking backwards: `on` tells how much, per second.
        let on = 0; if (i && s.P.length > 20) { const p = list(s.P), q = list(s.Q), g = []; p.forEach((x, k) => { const u = turnBy(before, x), X = u[0] / u[2], Y = u[1] / u[2], d = X * X + Y * Y; if (d > 0.01) g.push(((q[k][0] - X) * X + (q[k][1] - Y) * Y) / d); }); g.sort((x, y) => x - y); if (g.length > 7) on = g[g.length >> 1] / Math.max(0.03, s.t - steps[i - 1].t); }
        out.push([s.t, Math.round(all * 10) / 10, r ? r.n : 0, Math.round(on * 100) / 100]); } return out;
    },
  };
}

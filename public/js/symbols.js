// Remembers what drawn symbols mean. A symbol is kept as a small picture; the same drawing is found again in other plans,
// turned or mirrored, by comparing where its ink lies.
const N = 20, TURNS = 8;
const SURE = 0.88; // how alike two drawings must be before one is taken for the other

// ink: 1 where the box holds a dark line. Returns { v, aspect }: a blurred N x N map of the ink, cut to what is drawn.
function signature(ink, W, x1, y1, x2, y2) {
  let a = x2, b = y2, c = x1 - 1, d = y1 - 1; for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) if (ink[y * W + x]) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  const w = c - a + 1, h = d - b + 1; if (w < 6 || h < 6) return null; const m = new Float32Array(N * N);
  for (let y = b; y <= d; y++) for (let x = a; x <= c; x++) if (ink[y * W + x]) { // each dot is shared by the four nearest cells
    const u = ((x - a + 0.5) / w) * N - 0.5, v = ((y - b + 0.5) / h) * N - 0.5, i = Math.floor(u), j = Math.floor(v), p = u - i, q = v - j;
    for (const [s, t, f] of [[i, j, (1 - p) * (1 - q)], [i + 1, j, p * (1 - q)], [i, j + 1, (1 - p) * q], [i + 1, j + 1, p * q]]) if (s >= 0 && t >= 0 && s < N && t < N) m[t * N + s] += f;
  }
  const o = new Float32Array(N * N); let sum = 0, n = 0; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 0, k = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (x + i >= 0 && y + j >= 0 && x + i < N && y + j < N) { const f = i && j ? 1 : i || j ? 2 : 4; s += m[(y + j) * N + x + i] * f; k += f; } o[y * N + x] = Math.sqrt(s / k); sum += o[y * N + x]; }
  for (let i = 0; i < o.length; i++) { o[i] -= sum / o.length; n += o[i] * o[i]; } if (n < 1e-6) return null; n = Math.sqrt(n); for (let i = 0; i < o.length; i++) o[i] /= n; return { v: o, aspect: w / h };
}
// The place in the upright drawing of cell (x, y) of one turned by `t` quarter turns, and mirrored from 4 on.
const from = (x, y, t) => { if (t > 3) x = N - 1 - x; for (let i = 0; i < t % 4; i++) [x, y] = [y, N - 1 - x]; return y * N + x; };
const MAPS = Array.from({ length: TURNS }, (_, t) => { const m = new Uint16Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) m[y * N + x] = from(x, y, t); return m; });
export function alike(seen, known) { // best turn and how alike, from -1 to 1
  let best = { score: -1, turn: 0 }; for (let t = 0; t < TURNS; t++) { const as = t % 2 ? 1 / known.aspect : known.aspect, r = seen.aspect / as; if (r > 1.35 || r < 0.74) continue; let s = 0; const m = MAPS[t]; for (let i = 0; i < m.length; i++) s += seen.v[i] * known.v[m[i]]; if (s > best.score) best = { score: s, turn: t }; } return best;
}

// Dark lines of a page. Colour washes and pale tints are left out.
export function inkOf({ data, width, height }) {
  const g = new Uint8Array(width * height), hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) { g[i] = (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10; hist[g[i]]++; }
  let paper = 255, n = 0; for (let v = 255; v >= 0; v--) { n += hist[v]; if (n > g.length * 0.4) { paper = v; break; } } const cut = Math.max(70, paper - 70), ink = new Uint8Array(g.length); for (let i = 0; i < g.length; i++) ink[i] = g[i] < cut ? 1 : 0; return { ink, W: width, H: height };
}
// Separate drawings that are not walls, as boxes the size of furniture.
export function drawings(page, plan) {
  const { W, H } = page, k = plan.mPerPx, ink = new Uint8Array(page.ink);
  for (const w of plan.walls) { const r = w.t / 2 + 2; for (let y = Math.max(0, Math.floor(Math.min(w.y1, w.y2) - r)); y <= Math.min(H - 1, Math.max(w.y1, w.y2) + r); y++) for (let x = Math.max(0, Math.floor(Math.min(w.x1, w.x2) - r)); x <= Math.min(W - 1, Math.max(w.x1, w.x2) + r); x++) ink[y * W + x] = 0; }
  const seen = new Uint8Array(W * H), reach = Math.max(1, Math.min(4, Math.round(0.035 / k))), out = [], queue = new Int32Array(W * H), most = 3.4 / k, least = 0.33 / k;
  for (let s = 0; s < ink.length; s++) {
    if (!ink[s] || seen[s]) continue; let head = 0, tail = 0, x1 = W, y1 = H, x2 = 0, y2 = 0; queue[tail++] = s; seen[s] = 1;
    while (head < tail) { const p = queue[head++], x = p % W, y = (p - x) / W; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; for (let j = Math.max(0, y - reach); j <= Math.min(H - 1, y + reach); j++) for (let i = Math.max(0, x - reach); i <= Math.min(W - 1, x + reach); i++) { const q = j * W + i; if (ink[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } } }
    const w = x2 - x1 + 1, h = y2 - y1 + 1; if (Math.max(w, h) > most || Math.min(w, h) < least || tail < 24) continue; const own = new Uint8Array(w * h); for (let i = 0; i < tail; i++) { const p = queue[i], x = p % W; own[((p - x) / W - y1) * w + x - x1] = 1; }
    const sign = signature(own, w, 0, 0, w, h); if (sign) out.push({ x1, y1, x2: x2 + 1, y2: y2 + 1, ink: own, w, h, sign });
  }
  return out;
}
const both = (a, b) => { const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1), h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1); if (w <= 0 || h <= 0) return 0; return (w * h) / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - w * h); };
export const drawingAt = (list, box) => { const best = list.map((d) => ({ d, s: both(d, box) })).sort((p, q) => q.s - p.s)[0]; return best && best.s > 0.42 ? best.d : null; };

// A small upright picture of a drawing: `side` is where the back of the furniture is, which is turned to the top.
export function pictureOf(d, side = 0) {
  const S = 72, c = document.createElement('canvas'), full = document.createElement('canvas'), x = full.getContext('2d'); full.width = d.w; full.height = d.h; const p = x.createImageData(d.w, d.h); for (let i = 0; i < d.ink.length; i++) p.data.set(d.ink[i] ? [20, 24, 32, 255] : [255, 255, 255, 255], i * 4); x.putImageData(p, 0, 0);
  const odd = side % 2, w = odd ? d.h : d.w, h = odd ? d.w : d.h, k = S / Math.max(w, h); c.width = Math.max(8, Math.round(w * k)); c.height = Math.max(8, Math.round(h * k)); const o = c.getContext('2d'); o.fillStyle = '#fff'; o.fillRect(0, 0, c.width, c.height); o.imageSmoothingQuality = 'high'; o.translate(c.width / 2, c.height / 2); o.rotate(side * Math.PI / 2); o.drawImage(full, (-d.w * k) / 2, (-d.h * k) / 2, d.w * k, d.h * k); return c.toDataURL('image/png');
}
const known = new Map();
// Reads the pictures of remembered symbols once.
export async function study(entries) {
  for (const e of entries) if (!known.has(e.id)) { let s = null; try { const im = new Image(); im.src = e.image; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0); const { data } = x.getImageData(0, 0, c.width, c.height), ink = new Uint8Array(c.width * c.height); for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4] < 170 ? 1 : 0; s = signature(ink, c.width, 0, 0, c.width, c.height); } catch { s = null; } known.set(e.id, s); }
  return entries.filter((e) => known.get(e.id));
}
// Remembered symbols that appear in this plan, surest first, each drawing once: [{ d, entry, score, side }].
export function recognise(list, entries, k, sized) {
  const out = []; for (const d of list) { let best = null; for (const e of entries) { const s = known.get(e.id); if (!s) continue; const { score, turn } = alike(d.sign, s); if (sized && e.w && e.d) { const r = (Math.max(d.w, d.h) * k) / Math.max(e.w, e.d); if (r < 0.6 || r > 1.6) continue; } if (!best || score > best.score) best = { d, entry: e, score, side: [0, 3, 2, 1][turn % 4], turn }; } if (best && best.score > 0.6) out.push(best); }
  return out.sort((p, q) => q.score - p.score);
}
export { SURE, signature };

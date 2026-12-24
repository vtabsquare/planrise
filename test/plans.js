// Known plans in metres: wall = [x1,y1,x2,y2,thickness, [[type, from, to], ...]]
export const home = {
  scale: 80, margin: 90, w: 12, h: 9,
  walls: [
    [0, 0, 12, 0, .24, [['window', 1.2, 3.2], ['window', 5.2, 6.6], ['window', 9, 11]]],
    [0, 9, 12, 9, .24, [['window', 1.2, 3.8], ['door', 5.6, 6.6], ['window', 8.8, 11]]],
    [0, 0, 0, 9, .24, [['window', 5.6, 7.6]]],
    [12, 0, 12, 9, .24, [['window', 1.4, 2.8]]],
    [0, 4, 12, 4, .14, [['door', 3.1, 3.95], ['door', 5.6, 6.45], ['door', 8, 8.85]]],
    [4.5, 0, 4.5, 4, .14, []],
    [7.4, 0, 7.4, 4, .14, []],
    [4.8, 5.4, 4.8, 9, .14, [['opening', 6, 7.2]]],
    [7.6, 5.4, 7.6, 9, .14, [['door', 5.9, 6.75]]],
    [0, 5.4, 4.8, 5.4, .14, [['door', 3.6, 4.45]]],
    [7.6, 5.4, 12, 5.4, .14, []],
  ],
  rooms: [['Bedroom 1', 2.2, 2], ['Bathroom', 5.95, 2], ['Bedroom 2', 9.7, 2], ['Hall', 2, 4.7], ['Living room', 2.4, 7.4], ['Entry', 6.2, 7.6], ['Kitchen', 9.8, 7.4]],
  expect: { rooms: 6, windows: 7 },
};
export const sketch = {
  scale: 80, margin: 90, w: 10, h: 8, thin: 3,
  walls: [
    [0, 0, 10, 0, 0, []], [0, 8, 10, 8, 0, [['door', 4.6, 5.6]]], [0, 0, 0, 8, 0, []], [10, 0, 10, 8, 0, []],
    [0, 3.6, 10, 3.6, 0, [['door', 2.4, 3.3], ['door', 7.4, 8.3]]],
    [5, 0, 5, 3.6, 0, []],
    [6.8, 3.6, 6.8, 8, 0, [['door', 5.2, 6.1]]],
  ],
  rooms: [['Bedroom', 2.5, 1.8], ['Bath', 7.5, 1.8], ['Living', 3.2, 5.8], ['Kitchen', 8.4, 5.8]],
  expect: { rooms: 4, windows: 0 },
};

// Rectangles in pixels that draw the walls, plus thin window lines.
export function rects(p) {
  const k = p.scale, m = p.margin, out = [];
  for (const [x1, y1, x2, y2, t, ops] of p.walls) {
    const T = p.thin ?? t * k, horizontal = y1 === y2, base = horizontal ? x1 : y1, end = horizontal ? x2 : y2;
    const put = (a, b, off, th) => out.push(horizontal ? [m + a * k, m + y1 * k + off - th / 2, (b - a) * k, th] : [m + x1 * k + off - th / 2, m + a * k, th, (b - a) * k]);
    let at = base - T / 2 / k;
    for (const [type, a, b] of ops) {
      put(at, a, 0, T); at = b;
      if (type === 'window') { put(a, b, -T / 2 + 1, 2); put(a, b, T / 2 - 1, 2); put(a, b, 0, 1.5); }
    }
    put(at, end + T / 2 / k, 0, T);
  }
  return out;
}
export const sizeOf = (p) => [p.w * p.scale + 2 * p.margin, p.h * p.scale + 2 * p.margin];

export function raster(p, { extra = [], dots = [], clutter = 0, shade = 0, skew = 0, noise = 0, fg = 30 } = {}) {
  const [W, H] = sizeOf(p), data = new Uint8ClampedArray(W * H * 4), R = [...rects(p), ...extra];
  // Upright strokes like the letters of room labels and printed dimensions
  if (clutter) for (const [, x, y] of [...p.rooms, ['', p.w / 2, p.h + 0.75], ['', -0.8, p.h / 2]]) for (let i = 0; i < 7; i++) R.push([p.margin + x * p.scale + i * 9 - 30, p.margin + y * p.scale, 3, clutter]);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - .5;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = x + y * skew + .5, sy = y - x * skew + .5;
    const ink = R.some(([a, b, w, h]) => sx >= a && sx < a + w && sy >= b && sy < b + h);
    const v = (ink ? fg : 245) * (1 - shade * x / W) + rnd() * noise, i = (y * W + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  for (const [x, y, w, h] of dots) for (let j = Math.round(y); j < Math.round(y + h); j++) for (let i = Math.round(x); i < Math.round(x + w); i++) data.fill(fg, (j * W + i) * 4, (j * W + i) * 4 + 3);
  return { data, width: W, height: H };
}
export function svg(p) {
  const [W, H] = sizeOf(p), k = p.scale, m = p.margin;
  const t = (x, y, s, size, extra = '') => `<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" ${extra}>${s}</text>`;
  const arcs = p.walls.flatMap(([x1, y1, x2, y2, , ops]) => ops.filter((o) => o[0] === 'door').map(([, a, b]) => {
    const r = (b - a) * k;
    return y1 === y2 ? `M${m + a * k} ${m + y1 * k}v${-r}A${r} ${r} 0 0 1 ${m + b * k} ${m + y1 * k}` : `M${m + x1 * k} ${m + a * k}h${r}A${r} ${r} 0 0 1 ${m + x1 * k} ${m + b * k}`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial, sans-serif" fill="#222"><rect width="${W}" height="${H}" fill="#fff"/>
${rects(p).map((r) => `<rect x="${r[0].toFixed(1)}" y="${r[1].toFixed(1)}" width="${r[2].toFixed(1)}" height="${r[3].toFixed(1)}"/>`).join('')}
<path d="${arcs.join('')}" fill="none" stroke="#777" stroke-width="1.2"/>
${p.rooms.map(([n, x, y]) => t(m + x * k, m + y * k, n, 17)).join('')}
<path d="M${m} ${H - 38}h${p.w * k}M${m} ${H - 45}v14M${W - m} ${H - 45}v14M38 ${m}v${p.h * k}M31 ${m}h14M31 ${H - m}h14" stroke="#555" fill="none"/>
${t(W / 2, H - 14, `${p.w.toFixed(2)} m`, 15)}${t(24, H / 2, `${p.h.toFixed(2)} m`, 15, `transform="rotate(-90 24 ${H / 2})"`)}</svg>`;
}

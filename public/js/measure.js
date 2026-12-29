// How lengths, room sizes and areas are written: in feet and inches, or in metres for a home that its owner described in metres.
import { CELL } from './model.js';

const FT = 0.3048; let unit = 'ft';
export const setUnit = (u) => { unit = u === 'm' ? 'm' : 'ft'; }, isFeet = () => unit === 'ft';
const parts = (v) => { const n = Math.round(v / 0.0254); return [Math.floor(n / 12), n % 12]; }, metres = (v) => v.toFixed(2).replace(/\.?0+$/, '');
const feet = (v) => { const [f, i] = parts(v); return i ? `${f}'${i}"` : `${f}'`; };
export const lengthOf = (v) => { if (unit === 'm') return `${metres(v)} m`; const [f, i] = parts(v); return i ? feet(v) : `${f} ft`; };
// 12 x 13 ft, or 12'6" x 13' if there are inches.
export const sizeText = (w, h) => (unit === 'm' ? `${metres(w)} x ${metres(h)} m` : parts(w)[1] || parts(h)[1] ? `${feet(w)} x ${feet(h)}` : `${parts(w)[0]} x ${parts(h)[0]} ft`);
export const areaText = (v) => (unit === 'm' ? `${v.toFixed(1)} m²` : `${Math.round(v / FT / FT).toLocaleString('en-IN')} sq ft`);
// A number field that shows feet (or inches for something thin) and gives metres back.
export const fieldUnit = (thin = false) => (unit === 'm' ? { name: 'm', k: 1 } : thin ? { name: 'inches', k: 0.0254 } : { name: 'ft', k: FT });

// The inside width and depth of a room, from wall to wall as it is drawn. A room with corners cut out gets its largest width and depth.
export function roomSize(geo, grid, r) {
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const k of r.cells) { const i = k % grid.cols, j = Math.floor(k / grid.cols); a = Math.min(a, i); b = Math.max(b, i); c = Math.min(c, j); d = Math.max(d, j); }
  const box = { x1: a * CELL, x2: (b + 1) * CELL, z1: c * CELL, z2: (d + 1) * CELL };
  const face = (v, p, q, from, to, dir) => { let best = v, off = 0.2; for (const w of [...geo.walls, ...(geo.splits ?? []).map((l) => ({ ...l, t: 0.15 }))]) { if (Math.abs(w[`${p}1`] - w[`${p}2`]) > 0.06) continue; const lap = Math.min(Math.max(w[`${q}1`], w[`${q}2`]), to) - Math.max(Math.min(w[`${q}1`], w[`${q}2`]), from), at = (w[`${p}1`] + w[`${p}2`]) / 2 + dir * w.t / 2; if (lap > 0.25 && Math.abs(at - v) < off) { off = Math.abs(at - v); best = at; } } return best; };
  const x1 = face(box.x1, 'x', 'z', box.z1, box.z2, 1), x2 = face(box.x2, 'x', 'z', box.z1, box.z2, -1), z1 = face(box.z1, 'z', 'x', box.x1, box.x2, 1), z2 = face(box.z2, 'z', 'x', box.x1, box.x2, -1); return { w: x2 - x1, h: z2 - z1 };
}

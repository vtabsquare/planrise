// Where walls meet the floor and the ceiling, and what that says about the shape of the room.
// Sizes that come from here are estimates: they rest on how high the phone was held.
import { floorDistances } from '../scan-auto.js';
import { lumaOf } from './keyframes.js';

const RAD = Math.PI / 180, STRONG = 24;
// pitch: 0 for a level view, below 0 for a view down (only the floor line can be in it), above 0 for a view up (only the ceiling).
export function detectWallEdges(image, { pitch = 0 } = {}) {
  const { width: w, height: h } = image, l = lumaOf(image), rows = new Float32Array(h), rowsHit = new Float32Array(h), cols = new Float32Array(w);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, a = l[i - w - 1], b = l[i - w], c = l[i - w + 1], d = l[i - 1], e = l[i + 1], f = l[i + w - 1], g = l[i + w], k = l[i + w + 1], gx = c + 2 * e + k - a - 2 * d - f, gy = f + 2 * g + k - a - 2 * b - c, ax = Math.abs(gx), ay = Math.abs(gy);
    if (ay > STRONG && ay > ax * 1.5) { rows[y] += Math.min(160, ay); rowsHit[y]++; } else if (ax > STRONG && ax > ay * 1.5) cols[x]++;
  }
  // The join of wall and floor runs along the whole picture; the edge of a table does not.
  const line = (from, to, lowest, highest) => {
    from = Math.max(2, Math.round(from)); to = Math.min(h - 2, Math.round(to)); const at = (y) => { const wide = Math.min(1, (rowsHit[y - 1] + rowsHit[y] + rowsHit[y + 1]) / 2 / (w - 2)); return { y, wide, v: (rows[y - 1] + rows[y] * 2 + rows[y + 1]) * wide * wide }; };
    let best = null; for (let y = from; y < to; y++) { const q = at(y); if (q.wide > 0.3 && (!best || q.v > best.v)) best = q; } if (!best) return null;
    // A skirting board draws a second line just above the floor: the lower one of such a pair is the floor.
    if (lowest) for (let y = best.y + 2, end = Math.min(to, best.y + h * 0.07), top = best.v; y < end; y++) { const q = at(y); if (q.wide > 0.3 && q.v > top * 0.2 && q.v >= at(y - 1).v && q.v >= at(y + 1).v) best = q; }
    // The top of a window or door is a strong line too, but it lies below the ceiling and does not run along the whole wall.
    if (highest) for (let y = from; y < best.y - 2; y++) { const q = at(y); if (q.wide > 0.55 && q.wide > best.wide * 0.75 && q.v > best.v * 0.12 && q.v >= at(y - 1).v && q.v >= at(y + 1).v) { best = q; break; } }
    const [p, q, r] = [rows[best.y - 1], rows[best.y], rows[best.y + 1]]; return { at: (best.y + 0.5 + (r - p) / (p + q + r || 1)) / h, wide: best.wide };
  };
  const floor = pitch > 20 ? null : line(pitch < -20 ? h * 0.05 : h * 0.52, h * 0.97, true), ceiling = pitch < -20 ? null : line(h * 0.03, pitch > 20 ? h * 0.95 : h * 0.48, false, true), verticalCorners = [];
  for (let x = 2; x < w - 2; x++) if (cols[x - 1] + cols[x] + cols[x + 1] > h * 0.45 && cols[x] >= cols[x - 1] && cols[x] >= cols[x + 1]) { const at = (x + 0.5) / w; if (!verticalCorners.length || at - verticalCorners.at(-1) > 0.05) verticalCorners.push(at); }
  const parts = [floor, ceiling].filter(Boolean); return { floorLine: floor?.at ?? null, ceilingLine: ceiling?.at ?? null, floorWide: floor?.wide ?? 0, ceilingWide: ceiling?.wide ?? 0, verticalCorners, confidence: parts.length ? parts.reduce((s, p) => s + p.wide, 0) / (Math.abs(pitch) > 20 ? 1 : 2) : 0 };
}

const angleOf = (line, pitch, fov) => pitch * RAD - Math.atan((2 * line - 1) * Math.tan((fov * RAD) / 2)); // above 0 looks up
const away = (line, pitch, fov, rise) => { if (!Number.isFinite(line)) return NaN; const a = angleOf(line, pitch, fov) * Math.sign(rise); return a > 5 * RAD && a < 82 * RAD ? Math.abs(rise) / Math.tan(a) : NaN; };
// The other way round: where in the picture the floor line lies for a wall at this distance.
export const lineAt = (distance, pitch, fov, cameraHeight) => 0.5 + (0.5 * Math.tan(pitch * RAD + Math.atan(cameraHeight / distance))) / Math.tan((fov * RAD) / 2);
const middle = (l) => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// wallEdges: for the front, right, back and left wall { floor: { line, pitch }, ceiling: { line, pitch } }; either may be missing.
// Furniture hides the floor line: its foot makes a wall seem too near, its top edge too far. Nothing stands in front of the
// ceiling line, so if that one is clear it gives the distance.
export function fitRoomRatio(wallEdges, fov = 58, cameraHeight = 1.45, height = 2.7) {
  const none = { width: 4, depth: 4, ratio: 1, source: 'default', confidence: 0, distances: null };
  if (!Array.isArray(wallEdges) || wallEdges.length !== 4) return none;
  const shots = []; wallEdges.forEach((e, i) => { if (e?.floor) shots[16 + 2 * i] = { line: e.floor.line, pitch: e.floor.pitch, fov: e.floor.fov ?? fov }; });
  const whole = floorDistances(shots, cameraHeight, fov), floor = whole?.distances ?? wallEdges.map((e) => (e?.floor ? away(e.floor.line, e.floor.pitch, e.floor.fov ?? fov, -cameraHeight) : NaN)), ceiling = wallEdges.map((e) => (e?.ceiling ? away(e.ceiling.line, e.ceiling.pitch, e.ceiling.fov ?? fov, height - cameraHeight) : NaN));
  // If the ceiling is higher or lower than assumed, all its distances are off by the same factor.
  const pairs = floor.map((f, i) => ceiling[i] / f).filter(Number.isFinite), k = pairs.length > 2 ? middle(pairs) : 1; let fromFloor = 0, fromCeiling = 0, agree = 0;
  const distances = floor.map((f, i) => { const c = ceiling[i] / k; if (Number.isFinite(f) && Number.isFinite(c)) { if (Math.abs(f - c) <= 0.18 * Math.max(f, c)) { agree++; fromFloor++; fromCeiling++; return (f + c) / 2; } if (Math.abs(f - c) < 2.5 && (wallEdges[i].ceiling.wide ?? 1) > 0.7) { fromCeiling++; return c; } fromFloor++; return f; } if (Number.isFinite(f)) { fromFloor++; return f; } if (Number.isFinite(c)) { fromCeiling++; return c; } return NaN; });
  const [front, right, back, left] = distances, width = right + left, depth = front + back; if (!distances.every(Number.isFinite) || width < 1 || width > 30 || depth < 1 || depth > 30) return none;
  return { width, depth, ratio: width / depth, x: left / width, y: front / depth, distances, source: fromFloor && fromCeiling ? 'floor+ceiling' : fromFloor ? 'floor' : 'ceiling', confidence: [0.4, 0.45, 0.5, 0.65, 1][agree] };
}

// The heavy picture work for one room. It runs beside the page, so that buttons stay quick; without workers it is called directly.
import { openingCandidates } from '../scan-auto.js';
import { detectWallEdges, fitRoomRatio, lineAt } from './geometry.js';
import { scoreFrame } from './keyframes.js';
import { doorsByEdges, faceWall, verifyOpenings } from './openings.js';

// A skirting board would join a door to the rest of the wall, so the lowest strip is left out when looking for openings.
const aboveSkirting = (rect) => { const data = rect.data.slice(); data.fill(0, 4 * rect.width * Math.round(rect.height * (1 - 0.14 / rect.wallHeight))); return { ...rect, data }; };
// images: up to 26 views (8 level, 8 up, 8 down, straight up, straight down); shots: what is known of each view.
export function analyzeRoom({ images, shots, cameraHeight = 1.45, height = 2.7, fov = 58, aligned = true }) {
  const quality = images.map((q) => (q ? scoreFrame(q) : null)); if (!aligned) return { quality, geometry: null, lines: {}, openings: [], walls: images.slice(0, 8).filter((_, i) => i % 2 === 0) };
  const lens = (i) => shots[i]?.fov || fov, edge = (i, name) => { if (!images[i]) return null; const pitch = shots[i]?.pitch ?? 0, e = detectWallEdges(images[i], { pitch }), line = e[name]; return line === null ? null : { line, pitch, fov: lens(i), wide: e[name.replace('Line', 'Wide')] }; };
  const walls = [0, 1, 2, 3].map((s) => ({ floor: edge(16 + 2 * s, 'floorLine') ?? edge(2 * s, 'floorLine'), ceiling: edge(8 + 2 * s, 'ceilingLine') ?? edge(2 * s, 'ceilingLine') })), geometry = fitRoomRatio(walls, fov, cameraHeight, height), lines = {}, openings = [], pictures = [null, null, null, null];
  if (geometry.distances) {
    geometry.distances.forEach((d, s) => { const i = 16 + 2 * s; if (shots[i]) lines[i] = Math.min(0.99, Math.max(0.01, lineAt(d, shots[i].pitch, lens(i), cameraHeight))); }); const box = { ...geometry, cameraHeight }, view = { fov: lens(0) };
    for (let s = 0; s < 4; s++) { const rect = faceWall(images, s, box, height, view), beside = [2 * s - 1, 2 * s + 1].map((k) => (k + 8) % 8).filter((k) => images[k]).map((k) => faceWall(images, s, box, height, { ...view, only: k })); const first = verifyOpenings(rect, openingCandidates(aboveSkirting(rect), s), beside); openings.push(...first, ...verifyOpenings(rect, doorsByEdges(rect, s, first), beside)); pictures[s] = faceWall(images, s, box, height, { ...view, width: 380, high: 172 }); }
  }
  return { quality, geometry, lines, openings, walls: pictures };
}
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) globalThis.onmessage = ({ data }) => { try { globalThis.postMessage({ id: data.id, result: analyzeRoom(data.input) }); } catch (e) { globalThis.postMessage({ id: data.id, error: e.message }); } };

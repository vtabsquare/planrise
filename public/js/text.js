// Reads the room names and sizes printed on a plan, on the device, and maps them to the rooms.
import { flatten, median } from './detect.js';
import { closeOff } from './closeoff.js';
import { climbs, CELL, outerSize, planBounds, toMetres, findRooms } from './model.js';

// [type, whole words that mean it, tidy name]
const NAMES = [
  ['bedroom', 'MASTER,MSTR,MAS,MBR,OWNER,OWNERS,PRIMARY', 'Master bedroom'], ['bedroom', 'BEDROOM,BEDRM,BDRM,BED,BR,SCHLAFZIMMER,ZIMMER,NURSERY', 'Bedroom'], ['bedroom', 'GUEST', 'Guest room'], ['bedroom', 'SUITE', 'Master bedroom'],
  ['bathroom', 'BATHROOM,BATH,TOI,TOIBATH,ENSUITE,TOILET,WC,POWDER,PWDR,SHOWER,BAD', 'Bathroom'], ['storage', 'LAUNDRY,UTILITY,UTIL', 'Laundry'], ['storage', 'WASH', 'Wash area'],
  ['kitchen', 'KITCHEN,KITCHENETTE,KIT,KUCHE', 'Kitchen'], ['dining', 'DINING,DINGIN,DINETTE,NOOK,BREAKFAST', 'Dining room'],
  ['living', 'LIVING,FAMILY,LOUNGE,SITTING,WOHNZIMMER,DRAWING', 'Living room'], ['living', 'GREAT', 'Great room'], ['office', 'OFFICE,STUDY,DEN,LIBRARY', 'Office'],
  ['storage', 'LINEN,LIN', 'Linen closet'], ['storage', 'PANTRY,PAN', 'Pantry'], ['storage', 'DRESS,DRESSING', 'Dressing room'], ['storage', 'CLOSET,WIC,WARDROBE,STORAGE,STORE,CLO,KAMMER', 'Closet'], ['garage', 'GARAGE,CARPORT,GAR', 'Garage'], ['hallway', 'MUD,MUDROOM', 'Mudroom'], ['other', 'PUJA,POOJA,PRAYER', 'Puja room'],
  ['hallway', 'HALL,HALLWAY,ENTRY,LOBBY,PASSAGE,CORRIDOR,VESTIBULE,FLUR,STAIRS,STAIR', 'Hall'], ['hallway', 'FOYER', 'Foyer'], ['hallway', 'LANDING', 'Landing'], ['hallway', 'DN,DOWN,UP', 'Stairs'],
  ['garden', 'GARDEN,LAWN,GRASS', 'Garden'], ['garden', 'BACKYARD,YARD', 'Backyard'], ['outdoor', 'VERANDA,VERANDAH,SITOUT', 'Veranda'], ['outdoor', 'PORCH,PORTICO', 'Porch'], ['outdoor', 'DECK', 'Deck'], ['outdoor', 'PATIO,COURTYARD', 'Patio'],
  ['outdoor', 'BALCONY,BALKON,LOGGIA', 'Balcony'], ['outdoor', 'TERRACE,TERRASSE', 'Terrace'], ['outdoor', 'PARKING', 'Parking'], ['hallway', 'ENTRANCE', 'Entrance'],
];
const WORDS = new Map(NAMES.flatMap(([type, words, name]) => words.split(',').map((w) => [w, { type, name }])));

export function roomName(text) {
  const words = text.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/W\.?\s?I\.?\s?C\b\.?/g, 'WIC').replace(/\bW\s?\/\s?I\b/g, 'WIC').replace(/\bEN[\s-]+SUITE\b/g, 'ENSUITE').split(/[^A-Z0-9]+/).filter(Boolean);
  if (words.includes('VOID') || (words.includes('BELOW') && ['SEEN', 'OPEN', 'OPENTO'].some((w) => words.includes(w))) || (words.includes('DOUBLE') && words.includes('HEIGHT'))) return { type: 'void', name: 'Open to below' };
  if (words.includes('SIT') && words.includes('OUT')) return { type: 'outdoor', name: 'Veranda' };
  // "Hall/Dining" and "Living hall" are main rooms, not corridors.
  if (words.includes('HALL') && words.includes('DINING')) return { type: 'dining', name: 'Hall and dining' };
  if (words.includes('HALL') && words.includes('LIVING')) return { type: 'living', name: 'Living hall' };
  // A family bath is a bathroom, not a family room.
  if (words.some((w) => /^BATH(ROOM)?S?$/.test(w)) && !words.some((w) => /^BED/.test(w))) { const kind = [['ENSUITE', 'En-suite bathroom'], ['FAMILY', 'Family bathroom'], ['GUEST', 'Guest bathroom']].find(([w]) => words.includes(w)); if (kind) return { type: 'bathroom', name: kind[1] }; }
  for (let i = 0; i < words.length; i++) {
    const m = words[i].match(/^([A-Z]+?)(\d)?$/); if (!m) continue;
    let hit = WORDS.get(m[1]);
    if (!hit && m[1].length >= 6) for (const [w, v] of WORDS) if (w.length >= 6 && oneOff(w, m[1])) { hit = v; break; }
    if (!hit && m[1].startsWith('UV')) hit = WORDS.get(`LIV${m[1].slice(2)}`); // LI run together
    if (!hit && m[1].length >= 7) for (const [w, v] of WORDS) if (w.length === m[1].length && [...w].filter((c, j) => c !== m[1][j]).length <= 2) { hit = v; break; }
    if (!hit && m[1].length >= 5) for (const [w, v] of WORDS) if (w.length >= 6 && w.length - m[1].length < 3 && w.includes(m[1])) { hit = v; break; } // its first or last letter touches a drawing
    if (!hit) continue;
    const next = m[2] ?? words[i + 1], number = hit.name === 'Bedroom' && /^\d$/.test(next ?? '') ? ` ${next}` : '';
    return { type: hit.type, name: hit.name === 'Master bedroom' && words.includes('BATH') ? 'Master bathroom' : hit.name + number, ...(words.includes('BATH') ? { type: 'bathroom' } : {}) };
  }
  return null;
}
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, miss = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; } else { if (++miss > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } } }
  return miss + (a.length - i) + (b.length - j) <= 1;
}

// "10'-4" X 14'-0"", "13/0 X 12/8", "12' x 14'", "3.5 x 4.2 m", "3500 x 4200" -> metres
export function readSizes(text) {
  const t = text.replace(/[’‘`´]/g, "'").replace(/[”“]|''/g, '"').replace(/[×*]/g, 'x'), foot = 0.3048;
  const ft = String.raw`(\d{1,2})\s*(?:'\s*-?|[/-])\s*(\d{1,2})(?!\d)\s*["']{0,2}`;
  const feet = (a, b) => (Number(b) < 12 ? (Number(a) + Number(b) / 12) * foot : NaN);
  const ok = (l) => (l.every((n) => n >= 0.6 && n <= 60) ? l : null);
  let m = t.match(new RegExp(`${ft}\\s*x{1,2}\\s*${ft}`, 'i')); if (m) return ok([feet(m[1], m[2]), feet(m[3], m[4])]);
  const side = String.raw`(\d{1,2})\s*'(?:\s*-?\s*(\d{1,2})(?!\d)\s*["']{0,2})?`; // one side in whole feet: 6' X 5'-6"
  m = t.match(new RegExp(`${side}\\s*x\\s*${side}`, 'i')); if (m) return ok([feet(m[1], m[2] ?? 0), feet(m[3], m[4] ?? 0)]);
  m = t.match(/^\W*(\d{1,2})\s*x\s*(\d{1,2})\W*$/i); if (m) return ok([m[1] * foot, m[2] * foot]); // the foot marks were too small to read
  m = t.match(/(\d{1,2}[.,]\d{1,2})\s*m?\s*x\s*(\d{1,2}[.,]\d{1,2})/i); if (m) return ok([m[1], m[2]].map((n) => Number(n.replace(',', '.'))));
  m = t.match(/\b(\d{4,5})\s*x\s*(\d{4,5})\b/i); if (m) return ok([m[1] / 1000, m[2] / 1000]);
  m = t.match(new RegExp(String.raw`(\d{1,3})\s*'\s*-?\s*(\d{1,2})\s*"`)); if (m) return ok([feet(m[1], m[2])]);
  m = t.match(/\b(\d{1,2}[.,]\d{1,2})\s*m\b/i); return m ? ok([Number(m[1].replace(',', '.'))]) : null;
}

// One overall size printed beside the plan. The marks after the numbers are often misread: 53-10° is 53'-10".
export function outsideSize(text) {
  const one = readSizes(text); if (one) return one.length === 1 ? one[0] : null;
  const plain = text.replace(/[’‘`´]/g, "'"), whole = plain.match(/^\D{0,2}(\d{2})\s*\D{0,3}$/); if (whole) return whole[1] * 0.3048; // 50'
  const m = plain.match(/^\D{0,2}(\d{1,3})\s*(?:['°]?\s*-|['°.]\s*|\s)\s*(\d{1,2})\D{0,3}$/); return m && Number(m[2]) < 12 ? (Number(m[1]) + Number(m[2]) / 12) * 0.3048 : null;
}
// The scale that a width and a depth printed outside the plan agree on. Sizes: [{ size, wide }]. They usually run over everything with walls, balconies too; if that does not fit, over the rooms alone.
export function outsideScale(plan, sizes) {
  const { grid, rooms } = findRooms(toMetres(plan)), k = plan.mPerPx; if (!rooms.length) return null;
  const box = [Infinity, Infinity, 0, 0]; for (const r of rooms) for (const c of r.cells) { const x = c % grid.cols, z = Math.floor(c / grid.cols); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
  const wall = median(plan.walls.map((w) => w.t)) * 2, outer = outerSize(plan), inner = [0, 1].map((i) => ((box[i + 2] - box[i] + 1) * CELL) / k + wall);
  // A plan often prints part sizes and the size of the plot too, so both must match and be near the first estimate.
  for (const [w, h] of [[outer.w, outer.h], inner]) {
    const votes = sizes.map((s) => ({ wide: s.wide, s: s.size / (s.wide ? w : h) })).filter((v) => v.s / k > 0.65 && v.s / k < 1.55); let best = null;
    for (const a of votes) for (const b of votes) if (a.wide && !b.wide) { const off = Math.max(a.s, b.s) / Math.min(a.s, b.s); if (off < 1.06 && (!best || off < best.off)) best = { off, s: Math.sqrt(a.s * b.s) }; }
    if (best) return best.s;
  }
  return null;
}

// items: [{ text, x, y }] in image pixels. Adds names, room types and, if the sizes agree, the scale.
export function applyText(plan, items) {
  // "FAMILY" printed over "BATH" is one name.
  items = items.map((i) => { if (!/^\W*(EN[\s-]?SUITE|FAMILY|MASTER|GUEST|PRIMARY)\W*$/i.test(i.text)) return i; const b = items.find((q) => /^\W*BATH(ROOM)?\W*$/i.test(q.text) && q.y > i.y && q.y - i.y < 0.7 / plan.mPerPx && Math.abs(q.x - i.x) < 0.8 / plan.mPerPx); return b ? { ...i, text: `${i.text} ${b.text}`, with: b } : i; }); items = items.filter((i) => !items.some((q) => q.with === i));
  const geo = toMetres(plan), { grid, rooms } = findRooms(geo), k = plan.mPerPx;
  const roomAt = (x, y) => { const p = geo.fromPlan(x, y), i = Math.floor(p.x / CELL), j = Math.floor(p.z / CELL); return i < 0 || j < 0 || i >= grid.cols || j >= grid.rows ? null : rooms.find((r) => r.id === grid.cells[j * grid.cols + i]) ?? null; };
  const areas = (plan.areas ?? []).map((g) => ({ ...g })), found = new Map(), votes = [], pairs = [], outer = outerSize(plan);
  for (const it of items) {
    const room = roomAt(it.x, it.y), size = readSizes(it.text), name = roomName(it.text);
    if (room) {
      const f = found.get(room) ?? { names: [], sizes: 0, marks: 0 }; found.set(room, f);
      if (name) f.names.push({ ...name, x: it.x, y: it.y });
      for (const [i, m] of ['W', 'D'].entries()) if (it.text.toUpperCase().split(/[^A-Z0-9]+/).includes(m)) f.marks |= 1 << i;
      // A half-read size still tells us the room is living space, even if its numbers are not used.
      if (size || /\d\s*['"/-]+\s*\d.*x|\d\s*['"]+\s*x/i.test(it.text)) f.sizes++;
      if (size?.length === 2) {
        const xs = room.cells.map((c) => c % grid.cols), zs = room.cells.map((c) => Math.floor(c / grid.cols)), span = (l) => (l.reduce((m, v) => Math.max(m, v), 0) - l.reduce((m, v) => Math.min(m, v), Infinity) + 1.5) * CELL / k;
        const w = span(xs), h = span(zs);
        for (const [a, b] of [size, [size[1], size[0]]]) { const s = a / w, u = b / h; if (Math.max(s, u) / Math.min(s, u) < 1.15) { votes.push({ s: Math.sqrt(s * u), weight: 2 }); break; } }
        pairs.push([size, [size[1], size[0]]].map(([a, b]) => b / h / (a / w)).sort((p, q) => Math.abs(Math.log(p)) - Math.abs(Math.log(q)))[0]);
      }
    } else if (areas.some((g) => it.x > g.x1 && it.x < g.x2 && it.y > g.y1 && it.y < g.y2)) {
      const g = areas.find((q) => it.x > q.x1 && it.x < q.x2 && it.y > q.y1 && it.y < q.y2);
      if (name && ['outdoor', 'garden', 'hallway'].includes(name.type) && !g.named) Object.assign(g, { name: name.name, kind: name.type === 'garden' ? 'garden' : 'patio', named: true });
    } else if (size?.length === 1 && outer) for (const px of [outer.w, outer.h]) if (size[0] > 3) votes.push({ s: size[0] / px, weight: 1, item: it });
  }
  // Use the scale most of the printed sizes agree on. One size alone is not trusted.
  let best = null;
  for (const v of votes) {
    const same = votes.filter((q) => Math.max(q.s, v.s) / Math.min(q.s, v.s) < 1.08), weight = same.reduce((m, q) => m + q.weight, 0);
    if (!best || weight > best.weight) best = { weight, s: same.reduce((m, q) => m + q.s * q.weight, 0) / weight };
  }
  const scaleRead = Boolean(best && best.weight >= 2 && best.s * Math.max(outer.w, outer.h) < 200);
  const labels = [];
  let named = 0;
  for (const [r, f] of found) {
    // Stairs are drawn inside halls, so a real name beats "UP" or "DN".
    // A washer and a dryer are often marked only W and D.
    if (!f.names.length && f.marks === 3 && r.area < 15) f.names.push({ type: 'storage', name: 'Laundry' });
    const list = f.names.filter((n) => !['Stairs', 'Entrance'].includes(n.name) || f.names.every((q) => ['Stairs', 'Entrance'].includes(q.name))), p = geo.toPlan(r.x, r.z);
    for (const n of list) if (n.type === 'garden') n.type = 'outdoor'; const kinds = new Set(list.map((n) => n.type));
    let type = list[0]?.type, name = [...new Set(list.map((n) => n.name))].slice(0, 3).join(' / ');
    if (kinds.has('kitchen') && (kinds.has('living') || kinds.has('dining'))) type = 'open'; else if (kinds.has('living') && kinds.size > 1) type = 'living';
    if (type) named++;
    const parts = list.filter((n, i) => list.findIndex((q) => q.name === n.name) === i); // where each name is printed, in case the space is split later
    if (type || f.sizes) labels.push({ id: `t${r.id}`, ...p, type, name: name || undefined, sized: f.sizes, ...(parts.length ? { parts } : {}) });
  }
  // Two rooms with one printed name get a number.
  for (const l of labels) { const same = labels.filter((q) => q.name === l.name); if (l.name && l.type !== 'storage' && same.length > 1) same.slice(1).forEach((q, i) => { let n = i + 2; while (labels.some((v) => v.name === `${l.name} ${n}`)) n++; q.name = `${l.name} ${n}`; }); }
  const next = { ...plan, rooms: labels, mPerPx: scaleRead ? best.s : k };
  return { plan: { ...next, ...stairsAndGarage(next, items), areas, rooms: labels, mPerPx: scaleRead ? best.s : plan.mPerPx, scaleSet: scaleRead, printedSizes: labels.some((l) => l.sized) }, named, scaleRead, votes, pairs };
}

// "UP" marks where stairs start; stairs marked only "DN" lead to the floor below. A wide gap in a garage's outside wall is its door.
function stairsAndGarage(plan, items) {
  const mark = (re) => items.filter((i) => re.test(i.text.trim())), ups = mark(/^\W*UP(\s+TO\b.*)?\W*$/i), downs = mark(/^\W*(DN|DOWN)(\s+TO\b.*)?\W*$/i), reach = 1.6 / plan.mPerPx;
  const stairs = (plan.stairs ?? []).map((s) => ({ ...s })), by = (s, list) => list.find((i) => i.x > s.x1 - reach && i.x < s.x2 + reach && i.y > s.y1 - reach && i.y < s.y2 + reach);
  for (const run of climbs(stairs)) {
    const up = run.map((f) => by(f, ups)).find(Boolean), down = !up && run.some((f) => by(f, downs));
    for (const s of stairs) if (run.some((f) => f.id === s.id)) { if (up) s.start = { x: up.x, y: up.y }; if (down) s.down = true; }
  }
  const { grid, rooms } = findRooms(toMetres(plan)), geo = toMetres(plan), wide = new Set();
  for (const w of geo.walls) for (const o of w.openings) {
    if (o.b - o.a < 2.1 || !['window', 'sliding'].includes(o.type)) continue;
    const m = (o.a + o.b) / 2 / w.len, x = w.x1 + (w.x2 - w.x1) * m, z = w.z1 + (w.z2 - w.z1) * m, d = w.t / 2 + CELL * 2, nx = -(w.z2 - w.z1) / w.len * d, nz = (w.x2 - w.x1) / w.len * d;
    const at = (s) => grid.cells[Math.floor((z + nz * s) / CELL) * grid.cols + Math.floor((x + nx * s) / CELL)], sides = [at(1), at(-1)];
    if (sides.includes(0) && sides.some((id) => rooms[id - 1]?.type === 'garage')) wide.add(o.id);
  }
  // If several gaps are that wide, the widest is the door and the rest are windows.
  const widest = Math.max(0, ...plan.openings.filter((o) => wide.has(o.id)).map((o) => o.width));
  return { stairs, openings: plan.openings.map((o) => (wide.has(o.id) && o.width > widest * 0.8 ? { ...o, type: 'garage' } : o)) };
}

// Keeps only marks the size of letters, on a white page, so floors, lines and furniture do not confuse the reader.
export function lettersOnly({ data, width: W, height: H }, dim = Math.max(W, H)) {
  const ink = new Uint8Array(W * H), out = new Uint8ClampedArray(W * H * 4).fill(255);
  const grey = new Float32Array(W * H); for (let i = 0; i < grey.length; i++) grey[i] = (0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2]) / 255;
  const page = flatten(grey, W, H, Math.max(3, Math.round(dim * 0.008)));
  for (let i = 0; i < ink.length; i++) ink[i] = page[i] < 0.76 ? 1 : 0;
  const stack = new Int32Array(W * H);
  for (let s = 0; s < ink.length; s++) {
    if (ink[s] !== 1) continue;
    let n = 0, top = 0, x1 = W, x2 = 0, y1 = H, y2 = 0; const cells = []; stack[top++] = s; ink[s] = 2;
    while (top) {
      const k = stack[--top], x = k % W, y = (k - x) / W; n++; cells.push(k);
      if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = x + i, b = y + j; if (a >= 0 && b >= 0 && a < W && b < H && ink[b * W + a] === 1) { ink[b * W + a] = 2; stack[top++] = b * W + a; } }
    }
    if (Math.max(x2 - x1, y2 - y1) > dim * 0.065 || n < 4) continue;
    for (const k of cells) for (let c = 0; c < 3; c++) out[k * 4 + c] = page[k] * 255;
  }
  return { data: out, width: W, height: H };
}

// Runs the bundled Tesseract reader. Nothing leaves the device.
const MANY = Math.max(1, Math.min(3, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 2) / 2))), idle = [], waiting = []; let started = 0;
// Gives a job the next free reader; up to three work side by side.
async function withReader(job) {
  let w = idle.pop(); if (!w) { if (started < MANY) { started++; try { w = await reader(); } catch (e) { started--; throw e; } } else w = await new Promise((r) => waiting.push(r)); }
  try { return await job(w); } finally { const next = waiting.shift(); if (next) next(w); else idle.push(w); }
}
export async function readText(canvas, part = { x: 0, y: 0, w: canvas.width, h: canvas.height }, close = false, strong = false) {
  const whole = Math.max(canvas.width, canvas.height), k = Math.min(2000 / Math.max(part.w, part.h), 9000 / whole), c = document.createElement('canvas');
  c.width = Math.round(part.w * k); c.height = Math.round(part.h * k);
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; if (strong) x.filter = 'contrast(1.6)'; x.drawImage(canvas, part.x, part.y, part.w, part.h, 0, 0, c.width, c.height); x.filter = 'none';
  const page = x.getImageData(0, 0, c.width, c.height);
  if (close) for (let i = 0, d = page.data; i < d.length; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 45) d[i] = d[i + 1] = d[i + 2] = 255; // names are black; coloured tiles and plants go
  const clean = lettersOnly(page, whole * k); x.putImageData(new ImageData(clean.data, clean.width, clean.height), 0, 0);
  const { data } = await withReader((w) => w.recognize(c, {}, { blocks: true }));
  return linesOf(data, k).map((i) => ({ ...i, x: i.x + part.x, y: i.y + part.y }));
}
const PAGE = { tessedit_pageseg_mode: '11', tessedit_char_whitelist: '', user_defined_dpi: '200' };
// Reads several cut-out labels, digits only, until enough() is true.
const readDigits = (canvases, each, enough) => withReader(async (w) => {
  await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789.\'"-' });
  try { for (const c of canvases) { if (enough()) return; each((await w.recognize(c)).data.text.trim()); } } finally { await w.setParameters(PAGE); }
});
function reader() {
  return (async () => {
    const { createWorker } = (await import('../vendor/ocr/tesseract.esm.min.js')).default, base = new URL('../vendor/ocr', import.meta.url).href;
    const w = await createWorker('eng', 1, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, workerBlobURL: false, cacheMethod: 'none' });
    await w.setParameters(PAGE); return w;
  })();
}
// Reads the whole plan, then looks closer at each room that got no name.
export async function nameRooms(plan, canvas) {
  const items = await readText(canvas), part = () => { plan = closeOff(plan, items.map((i) => ({ x: i.x, y: i.y, name: roomName(i.text) })).filter((i) => i.name && !['Stairs', 'Entrance'].includes(i.name.name)).map((i) => ({ x: i.x, y: i.y, out: ['outdoor', 'garden'].includes(i.name.type) }))); };
  // On a small picture the sizes beside the plan are only readable up close.
  const margins = applyText(plan, items).scaleRead ? null : readMargins(plan, canvas).catch(() => []);
  part(); let first = applyText(plan, items); const geo = toMetres(first.plan), { grid, rooms } = findRooms(geo);
  const small = Math.max(canvas.width, canvas.height) < 1300;
  // Names on tiles or hatching, and in very large spaces that may be several rooms, need a closer look.
  const missed = rooms.filter((r) => (r.guessed && r.area > 2.5) || r.area > 28).sort((a, b) => b.area - a.area).slice(0, small ? 7 : 5);
  await Promise.all(missed.map(async (r) => {
    const xs = r.cells.map((c) => c % grid.cols), ys = r.cells.map((c) => Math.floor(c / grid.cols)), end = (l, f) => l.reduce((m, v) => f(m, v));
    const a = geo.toPlan(end(xs, Math.min) * CELL, end(ys, Math.min) * CELL), b = geo.toPlan((end(xs, Math.max) + 1) * CELL, (end(ys, Math.max) + 1) * CELL);
    const box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, had = new Set(items.map((i) => roomName(i.text)?.name));
    // Tiny, pale lettering shows better with more contrast; a name on coloured tiles or hatching only once the colours are gone.
    const plain = () => readText(canvas, box), strong = () => readText(canvas, box, false, true), bare = () => readText(canvas, box, true);
    for (const look of r.guessed ? (small ? [strong, plain] : [plain, bare]) : [small ? strong : bare]) { const found = await look(); items.push(...found.filter((i) => r.guessed || !had.has(roomName(i.text)?.name))); if (found.some((i) => roomName(i.text))) break; }
  }));
  if (missed.length) { part(); first = applyText(plan, items); }
  if (!first.scaleRead && margins) { const s = outsideScale(plan, await margins); if (s) { plan = { ...plan, mPerPx: s }; first = applyText(plan, items); first.scaleRead = first.plan.scaleSet = true; } }
  return { ...first, plan: openUp(first.plan), items };
}
// Some plans draw a doorway with thin lines, like a window. A room with no way in from the rest of the home has one of those.
export function openUp(plan) {
  let now = plan;
  for (let i = 0; i < 4; i++) {
    const geo = toMetres(now), { grid, rooms } = findRooms(geo); if (rooms.length < 3) return now;
    const group = (r) => { const set = new Set([r]); for (const q of set) for (const n of q.next) set.add(n); return set; }, home = rooms.map(group).sort((a, b) => b.size - a.size)[0]; if (home.size === rooms.length) return now;
    let best = null;
    for (const w of geo.walls) for (const o of w.openings) if (o.type === 'window') {
      const m = (o.a + o.b) / 2 / w.len, x = w.x1 + (w.x2 - w.x1) * m, z = w.z1 + (w.z2 - w.z1) * m, d = w.t / 2 + CELL * 2, nx = (-(w.z2 - w.z1) / w.len) * d, nz = ((w.x2 - w.x1) / w.len) * d, side = (s) => rooms[grid.cells[Math.floor((z + nz * s) / CELL) * grid.cols + Math.floor((x + nx * s) / CELL)] - 1], [p, q] = [side(1), side(-1)];
      if (p && q && home.has(p) !== home.has(q)) { const worth = (p.type === 'hallway' || q.type === 'hallway' ? 10 : 0) - Math.abs(o.b - o.a - 0.9); if (!best || worth > best.worth) best = { id: o.id, worth }; }
    }
    if (!best) return now; now = { ...now, openings: now.openings.map((o) => (o.id === best.id ? { ...o, type: 'door', hinge: 0, side: 1 } : o)) };
  }
  return now;
}
// Reads the overall sizes printed just outside the walls. Each label is cut out and read by itself, digits only.
async function readMargins(plan, canvas) {
  const b = planBounds(plan), deep = Math.max(b.x2 - b.x1, b.y2 - b.y1) * 0.15, gap = median(plan.walls.map((w) => w.t)), out = [], end = Date.now() + 12000;
  const enough = () => Date.now() > end || Boolean(outsideScale(plan, out));
  const paint = (x, y, w, h, turn, k, pad = 0, strong = false) => {
    const c = document.createElement('canvas'); c.width = Math.round((turn ? h : w) * k) + pad * 2; c.height = Math.round((turn ? w : h) * k) + pad * 2;
    const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; if (strong) g.filter = 'contrast(1.6)';
    g.translate(c.width / 2, c.height / 2); g.rotate((turn * Math.PI) / 2); g.scale(k, k); g.drawImage(canvas, x, y, w, h, -w / 2, -h / 2, w, h); return c;
  };
  const read = async (x1, y1, x2, y2, turns, wide) => {
    x1 = Math.max(0, x1); y1 = Math.max(0, y1); x2 = Math.min(canvas.width, x2); y2 = Math.min(canvas.height, y2);
    const w = x2 - x1, h = y2 - y1; if (w < 8 || h < 8) return;
    await Promise.all(turns.map(async (turn) => {
      const k = Math.min(4, (Math.max(canvas.width, canvas.height) < 1300 ? 3200 : 1600) / Math.max(w, h)), c = paint(x1, y1, w, h, turn, k), whole = Math.max(canvas.width, canvas.height) * k, cuts = [];
      for (const l of labelBoxes(lettersOnly(c.getContext('2d').getImageData(0, 0, c.width, c.height), whole)).slice(0, 8)) {
        // The label's box on the page, whichever way the strip was turned.
        const [u, v, p, q] = [l.x1 / k, l.y1 / k, (l.x2 - l.x1 + 1) / k, (l.y2 - l.y1 + 1) / k], at = turn === 0 ? [x1 + u, y1 + v, p, q] : turn === 1 ? [x1 + v, y2 - u - p, q, p] : [x2 - v - q, y1 + u, q, p];
        for (const [tall, strong] of [[44, false], [60, false], ...(q < 9 ? [[52, true], [36, true]] : [])]) cuts.push(paint(at[0] - 1, at[1] - 1, at[2] + 2, at[3] + 2, turn, tall / q, 16, strong));
      }
      if (cuts.length) await readDigits(cuts, (text) => { const bare = text.match(/^(\d{2})(\d|1[01])$/), size = bare ? (Number(bare[1]) + Number(bare[2]) / 12) * 0.3048 : outsideSize(text); // 250 is 25'-0" with its marks lost
        if (size > 3) out.push({ size, wide }); }, enough);
    }));
  };
  await Promise.all([read(b.x1, b.y1 - deep, b.x2, b.y1 - gap, [0], true), read(b.x1, b.y2 + gap, b.x2, b.y2 + deep, [0], true)]);
  if (out.length) await Promise.all([read(b.x2 + gap, b.y1, b.x2 + deep, b.y2, [1, -1], false), read(b.x1 - deep, b.y1, b.x1 - gap, b.y2, [1, -1], false)]);
  return out;
}
// Groups marks that stand side by side into labels, such as 53'-10". Input is a page from lettersOnly.
export function labelBoxes({ data, width: W, height: H }) {
  const seen = new Uint8Array(W * H), marks = [];
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] || data[s * 4] > 195) continue;
    const stack = [s], m = { x1: W, y1: H, x2: 0, y2: 0, n: 1 }; seen[s] = 1;
    while (stack.length) {
      const c = stack.pop(), x = c % W, y = (c - x) / W; m.x1 = Math.min(m.x1, x); m.x2 = Math.max(m.x2, x); m.y1 = Math.min(m.y1, y); m.y2 = Math.max(m.y2, y);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = x + i, b = y + j, q = b * W + a; if (a >= 0 && b >= 0 && a < W && b < H && !seen[q] && data[q * 4] <= 195) { seen[q] = 1; stack.push(q); } }
    }
    marks.push(m);
  }
  const labels = [];
  for (const m of marks.sort((p, q) => p.x1 - q.x1)) {
    const tall = (l) => l.y2 - l.y1 + 1, l = labels.find((l) => { const t = Math.max(tall(l), tall(m)); return m.x1 - l.x2 < t * 0.9 && Math.min(l.y2, m.y2) - Math.max(l.y1, m.y1) > Math.min(tall(l), tall(m)) * 0.5 && Math.max(l.y2, m.y2) - Math.min(l.y1, m.y1) < t * 1.4; });
    if (l) { l.x2 = Math.max(l.x2, m.x2); l.y1 = Math.min(l.y1, m.y1); l.y2 = Math.max(l.y2, m.y2); l.n++; } else labels.push({ ...m });
  }
  return labels.filter((l) => { const r = (l.x2 - l.x1 + 1) / (l.y2 - l.y1 + 1); return l.n >= 2 && l.y2 - l.y1 >= 12 && r > 1.2 && r < 7; }).sort((p, q) => q.n - p.n);
}
// "GROUND FLOOR PLAN", "SECOND FLOOR", "UPPER LEVEL" -> its name and place in the building.
const FLOORS = [[/BASEMENT|CELLAR/, 'Basement', -1], [/GROUND|STILT/, 'Ground floor', 0], [/MAIN|LOWER/, 'Main floor', 0.5], [/FIRST|1ST/, 'First floor', 1], [/SECOND|2ND/, 'Second floor', 2], [/UPPER/, 'Upper floor', 2.5], [/THIRD|3RD/, 'Third floor', 3], [/FOURTH|4TH/, 'Fourth floor', 4], [/ATTIC|LOFT/, 'Attic', 8]];
export function floorTitle(items) {
  // "Down to first floor" beside the stairs is not the title of this floor.
  const way = items.filter((i) => /^\W*(UP|DOWN|DN)(\s+TO)?\W*$/i.test(i.text)), title = (i) => /\b(PLAN|LAYOUT)\b/i.test(i.text);
  const list = items.filter((i) => !/\b(UP|DOWN|DN)\s+TO\b/i.test(i.text) && (title(i) || !way.some((w) => i.y > w.y && i.y - w.y < 60 && Math.abs(i.x - w.x) < 90))).sort((p, q) => title(q) - title(p));
  for (const { text } of list) { const t = text.toUpperCase(); if (!/FLOOR|LEVEL|STOR(E?Y)|BASEMENT|CELLAR|ATTIC/.test(t)) continue; const f = FLOORS.find(([re]) => re.test(t)); if (f) return { name: f[1], rank: f[2] }; }
  return null;
}
// Text on one line can belong to two rooms, so split where the space is wide.
export function linesOf(data, k = 1) {
  const items = [];
  for (const l of (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))) {
    let part = [];
    const flush = () => { if (part.length) { const b = part.map((w) => w.bbox); items.push({ text: part.map((w) => w.text).join(' '), x: (Math.min(...b.map((q) => q.x0)) + Math.max(...b.map((q) => q.x1))) / 2 / k, y: (Math.min(...b.map((q) => q.y0)) + Math.max(...b.map((q) => q.y1))) / 2 / k }); } part = []; };
    for (const w of l.words) {
      if (w.confidence < 25) continue;
      const p = part.at(-1); if (p && w.bbox.x0 - p.bbox.x1 > 2.2 * (w.bbox.y1 - w.bbox.y0)) flush();
      part.push(w);
    }
    flush();
  }
  return items;
}

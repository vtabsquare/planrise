// Reads the room names and sizes printed on a plan, on the device, and maps them to the rooms.
import { flatten, median } from './detect.js';
import { closeOff } from './closeoff.js';
import { climbs, CELL, outerSize, planBounds, toMetres, findRooms } from './model.js';

// [type, whole words that mean it, tidy name]
const NAMES = [
  ['bedroom', 'MASTER,MSTR,MAS,MBR,OWNER,OWNERS,PRIMARY', 'Master bedroom'], ['bedroom', 'BEDROOM,BEDRM,BDRM,BED,BR,SCHLAFZIMMER,ZIMMER,NURSERY', 'Bedroom'], ['bedroom', 'GUEST', 'Guest room'], ['bedroom', 'SUITE', 'Master bedroom'],
  ['bathroom', 'BATHROOM,BATH,TOI,TOIBATH,ENSUITE,TOILET,WC,POWDER,PWDR,SHOWER,BAD', 'Bathroom'], ['storage', 'LAUNDRY', 'Laundry'], ['storage', 'UTILITY,UTIL', 'Utility'], ['storage', 'WASH', 'Wash area'],
  ['kitchen', 'KITCHEN,KITCHENETTE,KIT,KUCHE', 'Kitchen'], ['dining', 'DINING,DINGIN,DINETTE,NOOK,BREAKFAST', 'Dining room'],
  ['living', 'LIVING,LOUNGE,SITTING,WOHNZIMMER', 'Living room'], ['living', 'FAMILY', 'Family room'], ['living', 'DRAWING', 'Drawing room'], ['living', 'GREAT', 'Great room'], ['office', 'OFFICE,STUDY,DEN,LIBRARY', 'Office'],
  ['storage', 'LINEN,LIN', 'Linen closet'], ['storage', 'PANTRY,PAN', 'Pantry'], ['storage', 'DRESS,DRESSING', 'Dressing room'], ['storage', 'CLOSET,WIC,WARDROBE,STORAGE,STORE,CLO,KAMMER', 'Closet'], ['garage', 'GARAGE,CARPORT,GAR', 'Garage'], ['hallway', 'MUD,MUDROOM', 'Mudroom'], ['other', 'PUJA,POOJA,PRAYER', 'Puja room'],
  ['hallway', 'HALL,HALLWAY,ENTRY,LOBBY,PASSAGE,CORRIDOR,VESTIBULE,FLUR,STAIRS,STAIR', 'Hall'], ['hallway', 'FOYER', 'Foyer'], ['hallway', 'LANDING', 'Landing'], ['hallway', 'DN,DOWN,UP', 'Stairs'],
  ['garden', 'GARDEN,LAWN,GRASS', 'Garden'], ['garden', 'BACKYARD,YARD', 'Backyard'], ['outdoor', 'VERANDA,VERANDAH,SITOUT', 'Veranda'], ['outdoor', 'PORCH,PORTICO', 'Porch'], ['outdoor', 'DECK', 'Deck'], ['outdoor', 'PATIO,COURTYARD', 'Patio'],
  ['outdoor', 'BALCONY,BALKON,LOGGIA', 'Balcony'], ['outdoor', 'TERRACE,TERRASSE', 'Terrace'], ['outdoor', 'PARKING', 'Parking'], ['hallway', 'ENTRANCE', 'Entrance'],
];
const SMALL = new Set(['Linen closet', 'Pantry', 'Closet']);
const WORDS = new Map(NAMES.flatMap(([type, words, name]) => words.split(',').map((w) => [w, { type, name }])));

export function roomName(text) {
  const words = text.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/W\.?\s?I\.?\s?C\b\.?/g, 'WIC').replace(/\bW\s?\/\s?I\b/g, 'WIC').replace(/\bEN[\s-]+SUITE\b/g, 'ENSUITE').split(/[^A-Z0-9]+/).filter(Boolean);
  if (words.includes('VOID') || (words.includes('BELOW') && ['SEEN', 'OPEN', 'OPENTO'].some((w) => words.includes(w))) || (words.includes('DOUBLE') && words.includes('HEIGHT'))) return { type: 'void', name: 'Open to below' };
  // "OPEN TO FOYER" upstairs is the empty space above the foyer, not a second foyer.
  if (/^OPEN TO (?:THE )?(?:FOYER|ENTRY|LIVING|FAMILY|GREAT|LOBBY|HALL|LOUNGE)\b/.test(words.join(' '))) return { type: 'void', name: `Open to ${words.slice(words[2] === 'THE' ? 3 : 2).join(' ').toLowerCase()}` };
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
    const next = m[2] ?? words[i + 1], number = (hit.name === 'Bedroom' || (hit.name === 'Bathroom' && !/\d['"’”]|\d\s*[xX×]/.test(text))) && /^\d$/.test(next ?? '') ? ` ${next}` : '';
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

// A width and a depth of the whole house that give the same scale, near the one that is known so far.
function wholeSize(sizes, outer, k) {
  let best = null; for (const a of sizes) for (const b of sizes) if (a.wide && !b.wide) { const s = a.size / outer.w, t = b.size / outer.h, off = Math.max(s, t) / Math.min(s, t), m = Math.sqrt(s * t); if (off < 1.035 && m / k > 0.7 && m / k < 1.45 && (!best || off < best.off)) best = { off, s: m }; } return best?.s ?? null;
}

// The letters W and D, about 0.4 to 1.3 m apart on one line: anything else is a scribble.
export function washer(items, k) {
  const one = (l) => items.filter((i) => i.text.trim() === l); for (const w of one('W')) for (const d of one('D')) { const a = Math.abs(w.x - d.x) * k, b = Math.abs(w.y - d.y) * k; if (Math.max(a, b) > 0.4 && Math.max(a, b) < 1.3 && Math.min(a, b) < 0.15) return [w, d]; } return [];
}

// Plans on one page share one scale. floors: [{ k, set, whole }], k in metres per pixel of the page, whole: read from the size of the whole house.
// Returns the scale to use and which floors must change to it.
export function shareScale(floors) {
  const mid = (l) => l.map((f) => f.k).sort((p, q) => p - q)[Math.floor(l.length / 2)], set = floors.filter((f) => f.set), sure = set.filter((f) => f.whole), k = mid(sure.length ? sure : set) ?? null;
  return { k, change: floors.map((f) => Boolean(k) && (!f.set || ((set.length > 2 || (sure.length > 0 && !f.whole)) && Math.abs(f.k / k - 1) > 0.1))) };
}

// items: [{ text, x, y }] in image pixels. Adds names, room types and, if the sizes agree, the scale.
export function applyText(plan, items, margins = []) {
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
  // The size of the whole house, printed along its width and its depth, counts more than the sizes in the rooms, which are often rounded or
  // do not fit the drawing. `loose`: the rooms do not agree with each other, so the edges of the page are worth a closer look.
  const { x1, y1, x2, y2 } = planBounds(plan), total = best && best.weight / votes.reduce((m, v) => m + v.weight, 0), whole = wholeSize(items.concat(margins).filter((i) => i.x < x1 || i.x > x2 || i.y < y1 || i.y > y2).flatMap((i) => { const size = i.size ?? outsideSize(i.text), over = i.x > x1 && i.x < x2; return size > 3 && over !== (i.y > y1 && i.y < y2) ? [{ size, wide: i.wide ?? over }] : []; }), outer, best?.s ?? k);
  if (whole) best = { weight: Math.max(4, best?.weight ?? 0), s: whole }; const loose = !whole && Boolean(best) && total < 0.6;
  const scaleRead = Boolean(best && best.weight >= 2 && best.s * Math.max(outer.w, outer.h) < 200);
  const labels = [];
  let named = 0;
  for (const [r, f] of found) {
    // Stairs are drawn inside halls, so a real name beats "UP" or "DN".
    // A washer and a dryer are often marked only W and D.
    if (!f.names.length && f.marks === 3 && r.area < 15) f.names.push({ type: 'storage', name: 'Laundry' });
    const list = f.names.filter((n) => !['Stairs', 'Entrance'].includes(n.name) || f.names.every((q) => ['Stairs', 'Entrance'].includes(q.name))), p = geo.toPlan(r.x, r.z);
    for (const n of list) if (n.type === 'garden') n.type = 'outdoor';
    // A linen closet or a pantry printed inside a larger room does not name that room.
    const main = list.filter((n) => !SMALL.has(n.name)), chief = main.length && r.area > 3 ? main : list, kinds = new Set(chief.map((n) => n.type));
    let type = chief[0]?.type, name = [...new Set(chief.map((n) => n.name))].slice(0, 3).join(' / ');
    if (kinds.has('kitchen') && (kinds.has('living') || kinds.has('dining'))) type = 'open'; else if (kinds.has('living') && kinds.size > 1) type = 'living';
    if (type) named++;
    const parts = list.filter((n, i) => list.findIndex((q) => q.name === n.name) === i); // where each name is printed, in case the space is split later
    if (type || f.sizes) labels.push({ id: `t${r.id}`, ...p, type, name: name || undefined, sized: f.sizes, ...(parts.length ? { parts } : {}) });
  }
  // Two rooms with one printed name get a number.
  for (const l of labels) { const same = labels.filter((q) => q.name === l.name); if (l.name && l.type !== 'storage' && same.length > 1) same.slice(1).forEach((q, i) => { let n = i + 2; while (labels.some((v) => v.name === `${l.name} ${n}`)) n++; q.name = `${l.name} ${n}`; }); }
  const next = { ...plan, rooms: labels, mPerPx: scaleRead ? best.s : k };
  return { plan: { ...next, ...stairsAndGarage(next, items), areas, rooms: labels, mPerPx: scaleRead ? best.s : plan.mPerPx, scaleSet: scaleRead, printedSizes: labels.some((l) => l.sized) }, named, scaleRead, votes: whole ? [{ s: whole, weight: 4 }, ...votes] : votes, pairs, loose, whole: Boolean(whole) };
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
// Single letters are overlooked in a page of text, so each one is cut out and read by itself.
export async function readLetters(canvas, b) {
  const k = 1000 / Math.max(b.w, b.h), c = document.createElement('canvas'); c.width = Math.round(b.w * k); c.height = Math.round(b.h * k); const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(canvas, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height);
  const { data } = x.getImageData(0, 0, c.width, c.height), W = c.width, H = c.height, seen = new Uint8Array(W * H), dark = (i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) < 125, out = [], letters = [];
  for (let i = 0; i < W * H; i++) {
    if (seen[i] || !dark(i)) continue; const stack = [i]; seen[i] = 1; let x1 = W, x2 = 0, y1 = H, y2 = 0;
    while (stack.length) { const p = stack.pop(), u = p % W, v = (p - u) / W; if (u < x1) x1 = u; if (u > x2) x2 = u; if (v < y1) y1 = v; if (v > y2) y2 = v; for (const q of [u ? p - 1 : -1, u < W - 1 ? p + 1 : -1, p - W, p + W]) if (q >= 0 && q < W * H && !seen[q] && dark(q)) { seen[q] = 1; stack.push(q); } }
    const w = x2 - x1 + 1, h = y2 - y1 + 1; if (h >= 24 && h <= 170 && w > h * 0.45 && w < h * 1.6) letters.push({ x1, y1, w, h });
  }
  if (!letters.length || letters.length > 24) return out;
  await withReader(async (w) => {
    await w.setParameters({ tessedit_pageseg_mode: '10', tessedit_char_whitelist: '' });
    try {
      for (const l of letters) {
        const t = 60 / l.h, m = document.createElement('canvas'), gap = l.h * 0.12; m.width = Math.round(l.w * t) + 50; m.height = 110; const g = m.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, m.width, m.height); g.imageSmoothingQuality = 'high';
        g.drawImage(c, l.x1 - gap, l.y1 - gap, l.w + 2 * gap, l.h + 2 * gap, 25 - gap * t, 25 - gap * t, (l.w + 2 * gap) * t, (l.h + 2 * gap) * t);
        const { data: d } = await w.recognize(m), text = d.text.trim().toUpperCase(); if (/^([A-Z])\1?$/.test(text) && d.confidence > 50) out.push({ text: text[0], x: b.x + (l.x1 + l.w / 2) / k, y: b.y + (l.y1 + l.h / 2) / k });
      }
    } finally { await w.setParameters(PAGE); }
  });
  return out;
}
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
  let sides = []; const outside = planBounds(plan), items = await readText(canvas), part = () => { plan = closeOff(plan, items.map((i) => ({ x: i.x, y: i.y, name: roomName(i.text) })).filter((i) => i.name && !['Stairs', 'Entrance'].includes(i.name.name)).map((i) => ({ x: i.x, y: i.y, out: ['outdoor', 'garden'].includes(i.name.type) }))); };
  // On a small picture the sizes beside the plan are only readable up close.
  const early = applyText(plan, items), margins = early.scaleRead && !early.loose ? null : readMargins(plan, canvas, early.scaleRead ? early.plan.mPerPx : plan.mPerPx).catch(() => []); if (early.scaleRead) margins?.then((l) => { sides = l.map((q) => ({ ...q, x: q.wide ? (outside.x1 + outside.x2) / 2 : outside.x1 - 9, y: q.wide ? outside.y1 - 9 : (outside.y1 + outside.y2) / 2 })); });
  part(); let first = applyText(plan, items); const geo = toMetres(first.plan), { grid, rooms } = findRooms(geo);
  const small = Math.max(canvas.width, canvas.height) < 1300;
  // Names on tiles or hatching, and in very large spaces that may be several rooms, need a closer look.
  const stairs = (r) => r.name === 'Stairs', missed = rooms.filter((r) => ((r.guessed || stairs(r)) && r.area > 2.5) || r.area > 28).sort((a, b) => b.area - a.area).slice(0, small ? 7 : 5);
  await Promise.all(missed.map(async (r) => {
    const xs = r.cells.map((c) => c % grid.cols), ys = r.cells.map((c) => Math.floor(c / grid.cols)), end = (l, f) => l.reduce((m, v) => f(m, v));
    const a = geo.toPlan(end(xs, Math.min) * CELL, end(ys, Math.min) * CELL), b = geo.toPlan((end(xs, Math.max) + 1) * CELL, (end(ys, Math.max) + 1) * CELL);
    const box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, had = new Set(items.map((i) => roomName(i.text)?.name));
    // Tiny, pale lettering shows better with more contrast; a name on coloured tiles or hatching only once the colours are gone.
    const plain = () => readText(canvas, box), strong = () => readText(canvas, box, false, true), bare = () => readText(canvas, box, true);
    for (const look of r.guessed || stairs(r) ? (r.area < 9 ? [strong, plain, bare] : small ? [strong, plain] : [plain, bare]) : [small ? strong : bare]) { const found = await look(); items.push(...found.filter((i) => r.guessed || stairs(r) || !had.has(roomName(i.text)?.name))); if (found.some((i) => roomName(i.text) && !['Stairs', 'Entrance'].includes(roomName(i.text).name))) return; }
    // A washer and a dryer side by side, marked only W and D.
    if (r.guessed && r.area < 9 && r.type !== 'bathroom') items.push(...washer(await readLetters(canvas, box), plan.mPerPx));
  }));
  if (missed.length) { part(); first = applyText(plan, items); }
  if (first.scaleRead && first.loose && margins) { await margins; first = applyText(plan, items, sides); }
  if (!first.scaleRead && margins) { const s = outsideScale(plan, await margins); if (s) { plan = { ...plan, mPerPx: s }; first = applyText(plan, items); first.scaleRead = first.whole = first.plan.scaleSet = true; } }
  return { ...first, plan: carveVoid(openUp(first.plan), items, canvas), items };
}
// "Open to foyer" is often only a part of the space it is printed in: beside it run the stairs and the way to the bedrooms. The empty part is
// the blank patch around the words, up to the railing. It becomes an opening in the floor, and the rest stays a hallway.
export function carveVoid(plan, items, canvas) {
  const words = items.map((i) => ({ ...i, is: roomName(i.text) })).filter((i) => i.is?.type === 'void'); if (!words.length) return plan;
  const geo = toMetres(plan), { grid, rooms } = findRooms(geo), step = Math.max(1, Math.round(Math.max(canvas.width, canvas.height) / 700)), W = Math.floor(canvas.width / step), H = Math.floor(canvas.height / step), { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height); let next = plan;
  for (const it of words) {
    const at = geo.fromPlan(it.x, it.y), id = grid.cells[Math.floor(at.z / CELL) * grid.cols + Math.floor(at.x / CELL)], r = rooms.find((q) => q.id === id); if (!r || next.areas.some((a) => a.kind === 'void' && it.x > a.x1 && it.x < a.x2 && it.y > a.y1 && it.y < a.y2)) continue;
    const patch = blank(data, canvas.width, step, W, H, it.x / step, it.y / step, 0.7 / plan.mPerPx / step), cells = r.cells.map((c) => geo.toPlan(((c % grid.cols) + 0.5) * CELL, (Math.floor(c / grid.cols) + 0.5) * CELL)); if (!patch) continue;
    const box = { x1: patch.x1 * step, y1: patch.y1 * step, x2: (patch.x2 + 1) * step, y2: (patch.y2 + 1) * step }, inside = cells.filter((c) => c.x > box.x1 && c.x < box.x2 && c.y > box.y1 && c.y < box.y2).length, m = (box.x2 - box.x1) * (box.y2 - box.y1) * plan.mPerPx ** 2; const mine = next.rooms.find((l) => l.id === `t${r.id}`) ?? next.rooms.find((l) => { const p = geo.fromPlan(l.x, l.y); return grid.cells[Math.floor(p.z / CELL) * grid.cols + Math.floor(p.x / CELL)] === r.id; });
    if (inside > cells.length * 0.88) { if (mine) next = { ...next, rooms: next.rooms.map((l) => (l === mine ? { ...l, type: 'void', name: it.is.name } : l)) }; continue; }
    const others = (mine?.parts ?? []).filter((p) => p.type !== 'void'), fits = m > 2 && inside * CELL * CELL > m * 0.7; if (!fits && !r.stairs && r.doors < 2) continue;
    const rest = others[0] ?? { type: 'hallway', name: 'Landing' }; next = { ...next, rooms: next.rooms.map((l) => (l === mine ? { ...l, type: rest.type, name: rest.name, parts: others } : l)), ...(fits ? { areas: [...next.areas, { id: `v${next.areas.length}`, ...box, kind: 'void', name: it.is.name }] } : {}) };
  }
  return next;
}
// The patch of one colour around a point, as a box, if it is about as full as a box. The words on it do not count.
function blank(data, width, step, W, H, x, y, reach) {
  const at = (i, j) => { const p = (j * step * width + i * step) * 4; return [data[p], data[p + 1], data[p + 2]]; }, near = []; for (let j = Math.max(0, Math.round(y - reach)); j <= Math.min(H - 1, y + reach); j++) for (let i = Math.max(0, Math.round(x - reach)); i <= Math.min(W - 1, x + reach); i++) near.push([i, j, at(i, j)]); if (!near.length) return null;
  const tone = [0, 1, 2].map((c) => median(near.map((n) => n[2][c]))), same = (c) => Math.max(...c.map((v, n) => Math.abs(v - tone[n]))) < 9, seen = new Uint8Array(W * H), stack = []; for (const [i, j, c] of near) if (same(c)) { seen[j * W + i] = 1; stack.push([i, j]); }
  while (stack.length) { const [i, j] = stack.pop(); for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) if (a >= 0 && b >= 0 && a < W && b < H && !seen[b * W + a] && same(at(a, b))) { seen[b * W + a] = 1; stack.push([a, b]); } }
  // Rows and columns with only a few points are where the patch leaks out along a line.
  const row = new Array(H).fill(0), col = new Array(W).fill(0); let n = 0; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (seen[j * W + i]) { row[j]++; col[i]++; n++; } const top = Math.max(...row), wide = Math.max(...col), js = row.flatMap((v, j) => (v > top * 0.5 ? [j] : [])), is = col.flatMap((v, i) => (v > wide * 0.5 ? [i] : [])); if (!js.length || !is.length) return null;
  const box = { x1: is[0], x2: is.at(-1), y1: js[0], y2: js.at(-1) }; return n > (box.x2 - box.x1 + 1) * (box.y2 - box.y1 + 1) * 0.72 ? box : null;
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
async function readMargins(plan, canvas, k0 = plan.mPerPx) {
  plan = { ...plan, mPerPx: k0 };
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

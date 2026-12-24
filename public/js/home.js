// Lays out a new home from a short brief, and reads simple requests without AI.
// Every floor is a corridor with rooms on both sides, so each room gets a door and daylight.
import { emptyPlan, newId, ROOM_TYPES } from './model.js';

const K = 0.02, T = 0.15, HALL = 1.2, STAIR = 2.2; // metres per pixel, wall, corridor and stair widths
// Least width, wished area.
const SIZE = { living: [3.4, 20], bedroom: [2.7, 13], kitchen: [2.3, 10], dining: [2.6, 11], bathroom: [1.6, 5], office: [2.2, 8], storage: [1.2, 3.5], garage: [3, 18], other: [2, 8], open: [4.5, 32] };
const RANK = { living: 0, open: 0, garage: 1, dining: 2, kitchen: 3, bedroom: 4, office: 5, other: 6, bathroom: 7, storage: 8 };
export class NoRoom extends Error {}

// Turns whatever was asked into a brief that can be built.
export function cleanBrief(b) {
  const n = (v, a, z) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.max(a, Math.min(z, v)) : null);
  const floors = (Array.isArray(b?.floors) ? b.floors : []).slice(0, 4).map((f) => ({ rooms: (Array.isArray(f?.rooms) ? f.rooms : []).slice(0, 14).filter((r) => SIZE[r?.type]).map((r) => ({ type: r.type, name: String(r.name ?? '').replace(/[<>\u0000-\u001f]/g, ' ').trim().slice(0, 40) })) })).filter((f) => f.rooms.length);
  if (!floors.length) throw new NoRoom('Tell me which rooms the home needs, for example three bedrooms, a kitchen and two bathrooms.');
  return { width: n(b.width, 5, 40), depth: n(b.depth, 5, 40), parking: Boolean(b.parking), garden: Boolean(b.garden), floors };
}
const leastOf = (rooms) => rooms.reduce((s, r) => s + SIZE[r.type][0] + T, T);
// Shares rooms over the front and the back of the corridor so that both rows fit the width.
function rows(rooms, stairs) {
  const sorted = [...rooms].sort((p, q) => RANK[p.type] - RANK[q.type] || SIZE[q.type][1] - SIZE[p.type][1]), front = [], back = []; const size = (list) => list.reduce((s, r) => s + SIZE[r.type][1], 0) + (list === back && stairs ? 9 : 0);
  for (const r of sorted) (['living', 'open', 'garage'].includes(r.type) ? front : size(front) <= size(back) ? front : back).push(r);
  if (!back.length && !stairs && front.length > 1) back.push(front.pop()); return { front, back };
}
const inOrder = (list) => { // wet rooms go between the others rather than all at one end
  const big = list.filter((r) => !['bathroom', 'storage'].includes(r.type)), small = list.filter((r) => ['bathroom', 'storage'].includes(r.type)), out = []; big.forEach((r, i) => { out.push(r); if (small.length && (i < big.length - 1 || big.length === 1)) out.push(small.shift()); }); return out.concat(small);
};

// Returns { plans, note }: the plans of all floors, lowest first, and what had to be decided. The corridor runs across the
// plot or, on a deep one, from front to back. If one floor cannot hold the rooms, the bedrooms go upstairs.
export function layOut(raw) {
  const brief = cleanBrief(raw), deep = brief.width && brief.depth && brief.depth > brief.width * 1.45; let first = null;
  const attempt = (b, note) => { for (const turned of deep ? [true, false] : [false, true]) try { return { plans: build(b, turned), note }; } catch (e) { if (!(e instanceof NoRoom)) throw e; if (!turned) first ??= e; } return null; };
  const done = attempt(brief, ''); if (done) return done;
  if (brief.floors.length === 1) {
    const all = brief.floors[0].rooms, day = all.filter((r) => ['living', 'open', 'kitchen', 'dining', 'garage'].includes(r.type)), rest = all.filter((r) => !day.includes(r)), wet = rest.filter((r) => r.type === 'bathroom'); if (wet.length > 1) { day.push(wet[0]); rest.splice(rest.indexOf(wet[0]), 1); }
    if (day.length && rest.length) { const two = attempt({ ...brief, floors: [{ rooms: day }, { rooms: rest }] }, 'The rooms did not fit on one floor, so the bedrooms are upstairs.'); if (two) return two; }
  }
  throw first;
}
function build(brief, turned) {
  const across = turned ? brief.depth : brief.width, along = turned ? brief.width : brief.depth, many = brief.floors.length > 1, sets = brief.floors.map((f) => rows(f.rooms, many)), stair = many ? STAIR + T : 0, least = Math.max(6, ...sets.map((s) => Math.max(leastOf(s.front), leastOf(s.back) + stair)));
  const area = Math.max(...brief.floors.map((f) => f.rooms.reduce((s, r) => s + SIZE[r.type][1], 0) * 1.18 + (many ? 9 : 0)));
  const car = brief.parking && !brief.floors[0].rooms.some((r) => r.type === 'garage') ? 4.9 : 0, low = many ? 7.2 : 6.6;
  let W = (across ? across - (turned ? car : 0) : null) ?? Math.max(least, Math.min(18, Math.sqrt(area * 1.3))); if (least > W + 0.01) throw new NoRoom(`These rooms need a home at least ${least.toFixed(1)} m (${Math.ceil(least / 0.3048)} feet) wide. Give it more width, more floors or fewer rooms.`);
  let D = along ? along - (turned ? 0 : car) : Math.max(7.6, Math.min(16, area / W)); if (D < low) throw new NoRoom(`That plot is not deep enough${car ? ' for the rooms and a parking space' : ''}. It needs at least ${(low + car).toFixed(1)} m (${Math.ceil((low + car) / 0.3048)} feet).`); D = Math.min(D, 14);
  // A big plot with few rooms gets a smaller house, not halls of 40 square metres.
  const most = area * 1.25; if (W * D > most) { const k = Math.sqrt(most / (W * D)); W = Math.max(least, W * k); D = Math.max(Math.min(D, 7.6), Math.min(D, most / W)); }
  const px = (v) => v / K + 60, h = (D - HALL) / 2, y0 = 0, y1 = h, y2 = h + HALL, y3 = D;
  return brief.floors.map((_, f) => {
    const p = { ...emptyPlan(), mPerPx: K, scaleSet: true, furniture: null, drawn: true, align: f ? { x: 0, y: 0, bx: 0, by: 0 } : null }, set = sets[f], top = f === brief.floors.length - 1;
    const wall = (x1, z1, x2, z2) => { const w = { id: newId('w'), x1: px(x1), y1: px(z1), x2: px(x2), y2: px(z2), t: T / K }; p.walls.push(w); return w; };
    const open = (w, type, at, width) => p.openings.push({ id: newId('o'), wall: w.id, type, pos: at / K, width: width / K, ...(type === 'door' ? { hinge: 0, side: 1 } : {}) });
    const N = wall(0, y0, W, y0), S = wall(0, y3, W, y3); wall(0, y0, 0, y3); wall(W, y0, W, y3); const B = wall(0, y1, W, y1), F = wall(0, y2, W, y2); let hallDoor = null; const count = {};
    const label = (type, name, x, z) => p.rooms.push({ id: newId('r'), x: px(x), y: px(z), type, name });
    const title = (r) => { const base = r.type === 'storage' ? 'Storage' : r.type === 'other' ? 'Room' : r.type === 'open' ? 'Living and kitchen' : ROOM_TYPES[r.type]; const same = brief.floors.flatMap((q) => q.rooms).filter((q) => q.type === r.type && !q.name).length; if (r.name) return r.name; const before = brief.floors.slice(0, f).flatMap((q) => q.rooms).filter((q) => q.type === r.type && !q.name).length; count[r.type] = (count[r.type] ?? 0) + 1; return same > 1 ? `${base} ${before + count[r.type]}` : base; };
    const row = (list, from, inner, outer, z) => {
      if (!list.length) { if (from < W) label('storage', 'Storage', (from + W) / 2, z), open(inner, 'door', (from + W) / 2, 0.8); return; }
      // Widths by wished area, never under the least, together filling the row.
      const free = W - from, w = list.map((r) => SIZE[r.type][0] + T), spare = free - w.reduce((s, v) => s + v, 0), wish = list.map((r, i) => Math.max(0.05, SIZE[r.type][1] / h - w[i])), all = wish.reduce((s, v) => s + v, 0); let x = from;
      list.forEach((r, i) => {
        const a = x, b = i === list.length - 1 ? W : x + w[i] + (spare * wish[i]) / all, c = (a + b) / 2, wide = b - a; x = b; if (i < list.length - 1) wall(b, z < y1 ? y0 : y2, b, z < y1 ? y1 : y3); label(r.type, title(r), c, z);
        if (r.type === 'living' || r.type === 'open' || r.type === 'dining') open(inner, 'opening', c, Math.min(1.6, wide - 0.8)); else open(inner, 'door', wide > 2.4 ? a + 0.9 : c, ['bathroom', 'storage'].includes(r.type) ? 0.8 : 0.9);
        const main = !turned && (r.type === 'living' || r.type === 'open') && z > y2 && f === 0 && !hallDoor;
        if (r.type === 'garage') open(outer, 'garage', c, Math.min(2.6, wide - 0.5)); else if (main) { hallDoor = { x: a + 0.95 }; open(outer, 'door', a + 0.95, 1); if (wide > 3.2) open(outer, 'window', (a + 1.6 + b) / 2, Math.min(1.8, wide - 2.2)); } else open(outer, 'window', c, r.type === 'bathroom' || r.type === 'storage' ? 0.6 : Math.min(1.6, wide * 0.5));
      });
    };
    if (many) { // two flights side by side in the back corner, at the same place on every floor
      wall(stair, y0, stair, y1); label('hallway', 'Stairs', stair / 2, y1 - 0.4); open(B, 'opening', stair / 2, STAIR - 0.35); open(N, 'window', stair / 2, 0.8);
      const w = (STAIR - T - 0.1) / 2, a = T / 2 + 0.02, long = Math.min(2.5, h - 1.35), lo = y1 - 0.2, up = lo - long, flight = (id, x) => ({ id: newId(id), x1: px(x), x2: px(x + w), y1: px(up), y2: px(lo), along: 1, steps: 8 });
      if (!top) p.stairs = [{ ...flight('s', a), start: { x: px(a + w / 2), y: px(lo) } }, flight('s', a + w + 0.05)];
    }
    row(inOrder(set.back), stair, B, N, h / 2); const front = set.front.length ? [...set.front.slice(0, 1), ...inOrder(set.front.slice(1))] : []; row(turned ? front.reverse() : front, 0, F, S, y2 + h / 2); label('hallway', 'Hallway', W / 2, y1 + HALL / 2);
    const end = p.walls[3]; if (turned && f === 0) { open(end, 'door', y1 + HALL / 2, 1); hallDoor = { x: y1 + HALL / 2 }; } else open(end, 'window', y1 + HALL / 2, 0.7);
    if (turned) { // built lying down: the end of the corridor becomes the front
      const swap = (q) => { [q.x1, q.y1, q.x2, q.y2] = [q.y1, q.x1, q.y2, q.x2]; }; p.walls.forEach(swap); p.stairs.forEach((q) => { swap(q); q.along = 1 - q.along; if (q.start) q.start = { x: q.start.y, y: q.start.x }; }); for (const q of p.rooms) [q.x, q.y] = [q.y, q.x];
    }
    if (f === 0) {
      if (!hallDoor) open(p.walls[2], 'door', y1 + HALL / 2, 0.95); const [across2, front2] = turned ? [D, W] : [W, D], right = across2 - 3.1, out = car || 2;
      const area = (kind, name, x1, z1, x2, z2, more) => p.areas.push({ id: newId('g'), kind, name, x1: px(x1), y1: px(z1), x2: px(x2), y2: px(z2), ...more }), way = Math.min(hallDoor?.x ?? 1, car ? Math.max(0.6, right - 0.7) : 99);
      if (car) area('driveway', 'Parking', right, front2 + 0.1, across2, front2 + car); area('path', 'Path', way - 0.6, front2 + 0.1, way + 0.6, front2 + out);
      if (brief.garden) { if (car && right - way > 1.8) area('garden', 'Front garden', way + 0.7, front2 + 0.1, right - 0.1, front2 + car); area('garden', 'Garden', 0, -4.2, across2, -0.1, { fence: true }); }
    }
    return p;
  });
}
export const floorNames = (n) => ['Ground floor', 'First floor', 'Second floor', 'Third floor'].slice(0, n).map((v) => (n === 1 ? 'Floor 1' : v));

// ---- Reading simple requests without AI ----
const WORD = { a: 1, an: 1, one: 1, single: 1, two: 2, double: 2, three: 3, four: 4, five: 5, six: 6 }, NUM = '(\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|single|double)', val = (v) => WORD[v] ?? Number(v);
const KINDS = [['bathroom', 'bath ?rooms?|toilets?|wash ?rooms?|baths?'], ['bedroom', 'bed ?rooms?|beds?|bhk|bk'], ['kitchen', 'kitchens?'], ['dining', 'dining(?: rooms?| areas?)?'], ['living', 'living(?: rooms?| areas?)?|halls?|lounges?'], ['office', 'offices?|studys?|studies|study rooms?|work ?rooms?'], ['storage', 'store ?rooms?|storages?|closets?|pantrys?|utility(?: rooms?)?|laundry(?: rooms?)?'], ['garage', 'garages?']];
const typeOf = (s) => KINDS.find(([, w]) => new RegExp(`^(?:${w})$`).test(s.trim()))?.[0];
const NEW = /\b(create|design|generate|draw|build|make|give|need|want|plan)\b/, HOME = /\b(house|home|villa|flat|apartment|bungalow|duplex|cottage|\d ?bhk|building|plan)\b/;

// Returns { brief } for a new home, { actions } for a change, or null if it needs the AI.
export function understand(raw) {
  const s = raw.toLowerCase().replace(/[’']s\b/g, ' ').replace(/(\d)\s*-\s*(?=[a-z])/g, '$1 ').replace(/[,;.!?]+(?=\s|$)/g, ' , ').replace(/\s+/g, ' ').trim();
  const room = '([a-z][a-z ]*?(?: \\d+)?)'; let m;
  if ((m = new RegExp(`\\b(?:make|enlarge|expand|extend|increase|reduce|shrink|widen) (?:the |my )?${room}(?: (?:a bit |a little |much |slightly )?(bigger|larger|wider|smaller))?(?: by (\\d+) ?(?:%|percent))?$`).exec(s)) && (m[2] || !/^make/.test(m[0])) && !HOME.test(m[1])) {
    const less = m[2] === 'smaller' || /^(reduce|shrink)/.test(m[0]), by = m[3] ? Number(m[3]) / 100 : /bit|little|slightly/.test(m[0]) ? 0.15 : /much/.test(m[0]) ? 0.6 : 0.3; return { actions: [{ do: 'resize_room', room: m[1], factor: less ? 1 - Math.min(0.6, by) : 1 + by }] };
  }
  if ((m = new RegExp(`\\badd (?:an? |another )?([a-z ]+?) (?:beside|next to|near|to|adjacent to|attached to|by|behind|with) (?:the |my )?${room}$`).exec(s)) && typeOf(m[1])) return { actions: [{ do: 'add_room', type: typeOf(m[1]), beside: m[2] }] };
  if ((m = new RegExp(`\\b(?:put|add|place) (?:an? |another )?([a-z ]+?) (?:in|into|to|inside) (?:the |my )?${room}$`).exec(s))) { const kind = PIECE[m[1].trim()]; if (kind) return { actions: [{ do: 'add_piece', kind, room: m[2] }] }; }
  if ((m = new RegExp(`\\b(?:rename|call|name) (?:the |my )?${room} (?:to|as|into) (.+)$`).exec(s))) return { actions: [{ do: 'name_room', room: m[1], name: raw.trim().slice(-m[2].length).replace(/^[a-z]/, (c) => c.toUpperCase()) }] };
  if ((m = new RegExp(`\\b(?:use|put|change|make|give) (?:the |my )?(?:${room} )?(?:floor |a |an )?(?:to |in |with )?(oak|walnut|stone|tile|marble|carpet|concrete)s?(?: floor(?:ing)?)?(?: (?:in|for|on) (?:the |my )?${room})?$`).exec(s)) && (m[1] || m[3])) return { actions: [{ do: 'style_room', room: (m[3] ?? m[1]).replace(/ floor$/, ''), floor: m[2] }] };
  if (!HOME.test(s) || /\b(bigger|larger|smaller|wider|beside|next to|add|remove|delete|move|swap)\b/.test(s)) return null;
  // A new home
  const count = {}; for (const [type, words] of KINDS) { const c = new RegExp(`\\b${NUM} (?:attached |separate |small |big |large |modern )?(?:${words})\\b`).exec(s) ?? new RegExp(`\\b(\\d+)(?:${words})\\b`).exec(s); if (c) count[type] = Math.min(8, val(c[1])); else if (new RegExp(`\\b(?:${words})\\b`).test(s)) count[type] = type === 'bedroom' ? 2 : 1; }
  if (!count.bedroom && Object.keys(count).length < 2 && !NEW.test(s)) return null;
  const size = /(\d+(?:\.\d+)?) ?(feet|foot|ft|'|metres?|meters?|m)? ?(?:x|×|by|\*) ?(\d+(?:\.\d+)?) ?(feet|foot|ft|'|metres?|meters?|m\b)?/.exec(s), storeys = new RegExp(`\\b${NUM} ?(?:floors?|storeys?|stor(?:y|ies)|levels?)\\b`).exec(s), floors = Math.max(1, Math.min(4, storeys ? val(storeys[1]) : /duplex|upstairs/.test(s) ? 2 : 1));
  const unit = size && (size[4] || size[2] || (Number(size[1]) > 20 || Number(size[3]) > 20 ? 'feet' : 'm')), k = unit && !/^m/.test(unit) ? 0.3048 : 1, beds = count.bedroom ?? 2, baths = Math.max(floors, count.bathroom ?? Math.max(1, Math.ceil(beds / 2))), list = Array.from({ length: floors }, () => ({ rooms: [] })), put = (f, type, n = 1) => { for (let i = 0; i < n; i++) list[f].rooms.push({ type, name: '' }); };
  put(0, 'living'); put(0, 'kitchen', count.kitchen ?? 1); if (count.dining || beds > 3) put(0, 'dining'); for (const t of ['office', 'storage', 'garage']) put(0, t, count[t] ?? 0);
  if (floors === 1) { put(0, 'bedroom', beds); put(0, 'bathroom', baths); } else { const down = beds > (floors - 1) * 2 ? Math.max(1, beds - (floors - 1) * 3) : 0; put(0, 'bedroom', down); put(0, 'bathroom'); for (let i = 0; i < beds - down; i++) put(1 + (i % (floors - 1)), 'bedroom'); for (let i = 0; i < baths - 1; i++) put(1 + (i % (floors - 1)), 'bathroom'); for (const f of list) if (f.rooms.length < 2) f.rooms.push({ type: 'living', name: 'Family lounge' }); }
  return { brief: { width: size ? Number(size[1]) * k : null, depth: size ? Number(size[3]) * k : null, parking: /\b(parking|car ?port|car|driveway)\b/.test(s), garden: /\b(garden|lawn|yard)\b/.test(s), floors: list } };
}
// Whether a description says enough to lay out a home without AI: a kind of home, or a number of rooms or floors.
export const namesHome = (text) => Boolean(understand(text)?.brief) || new RegExp(`\\b${NUM}[ -]*(?:${KINDS.map(([, w]) => w).join('|')}|floors?|storeys?|stor(?:y|ies))\\b`, 'i').test(text);
const PIECE = { sofa: 'sofa', couch: 'sofa', armchair: 'armchair', chair: 'armchair', 'coffee table': 'coffeeTable', tv: 'tv', television: 'tv', shelf: 'shelf', bookshelf: 'shelf', 'dining table': 'diningTable', table: 'diningTable', bed: 'bed', 'double bed': 'bed', 'single bed': 'singleBed', wardrobe: 'wardrobe', cupboard: 'wardrobe', nightstand: 'nightstand', desk: 'desk', console: 'console', counter: 'counter', worktop: 'worktop', island: 'island', 'kitchen island': 'island', fridge: 'fridge', refrigerator: 'fridge', toilet: 'toilet', basin: 'basin', sink: 'basin', shower: 'shower', bath: 'bath', bathtub: 'bath', 'washing machine': 'washer', washer: 'washer', plant: 'plant', rug: 'rug' };

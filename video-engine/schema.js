// What Gemini is asked about a room sheet, and how its short answer is turned into a change that the app can check.
import { readFileSync } from 'node:fs';
// Shared with video_engine.py
const request = JSON.parse(readFileSync(new URL('./request.json', import.meta.url), 'utf8'));
export const VIDEO_ENGINE_PROMPT = request.prompt, VIDEO_ENGINE_SCHEMA = request.schema;
// The two questions about a whole home, and the usual room sizes. Also shared.
const home = JSON.parse(readFileSync(new URL('./layout-request.json', import.meta.url), 'utf8'));
export const VIDEO_LAYOUT_PROMPT = home.layout.prompt, VIDEO_LAYOUT_SCHEMA = home.layout.schema, VIDEO_ORIENT_PROMPT = home.orient.prompt, VIDEO_ORIENT_SCHEMA = home.orient.schema;
const SIZES = home.sizes, DEFAULT_SIZE_BY_TYPE = home.defaultSize, LABELS = home.labels;

const TYPES = VIDEO_ENGINE_SCHEMA.properties.t.enum, SHAPES = { r: 'rect', l: 'l', c: 'corridor' };
const FLOORS = { wood: 'oak', oak: 'oak', laminate: 'oak', tile: 'tile', marble: 'marble', carpet: 'carpet', concrete: 'concrete', stone: 'stone' };
const SURE = 0.4; // openings that the AI itself doubts are left out
const number = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi, side = (v) => Number.isInteger(v) && v >= 0 && v <= 3, list = (v) => (Array.isArray(v) ? v : []);

// Only known keys are read, so a room size that the AI makes up never gets through.
export function expandCompactReply(compact) {
  const a = compact && typeof compact === 'object' && !Array.isArray(compact) ? compact : {}, patch = {};
  if (TYPES.includes(a.t) && a.t !== 'other') patch.type = a.t;
  if (Object.hasOwn(FLOORS, String(a.f))) patch.floor = FLOORS[a.f];
  if (typeof a.w === 'string' && /^#[0-9a-f]{6}$/i.test(a.w)) patch.wall = a.w.toLowerCase();
  if (Array.isArray(a.o)) patch.tags = a.o.slice(0, 40).filter((o) => o && ['window', 'door', 'opening'].includes(o.k) && side(o.s) && number(o.p, 0, 1) && number(o.m, 0.45, 6) && Number.isFinite(o.c) && o.c >= SURE).slice(0, 16)
    .map((o) => ({ type: o.k, side: o.s, fraction: o.p, size: Math.round(o.m * 100) / 100, conf: Math.min(1, o.c) }));
  const adjacent = list(a.adj).slice(0, 8).filter((r) => r && side(r.s) && TYPES.includes(r.to)).map((r) => ({ side: r.s, to: r.to, fraction: number(r.p, 0, 1) ? r.p : 0.5 }));
  return { patch, meta: { shape: Object.hasOwn(SHAPES, String(a.sh)) ? SHAPES[a.sh] : 'rect', adjacent }, reply: typeof a.n === 'string' ? a.n.replace(/[<>\x00-\x1f\x7f]/g, ' ').trim().slice(0, 140) : '' };
}

// Whole-home layout check: one timestamped storyboard image (+ optional voice audio track from the uploaded video).
// Returns EVERY distinct room (never duplicating a hall walked through twice), exact spoken sizes, finishes,
// visible openings, and real doorway topology.

const SPOKEN_TYPE_MAP = [
  ['bathroom', /\b(?:bath(?:room)?|en[\s-]*suite|washroom|toilet|restroom|wc|powder\s*room|cloakroom|lavatory|shower\s*room|wet\s*room|attached\s*bath|common\s*bath)\b/i],
  ['bedroom', /\b(?:master\s*bed(?:room)?|bed(?:room)?|guest\s*(?:bed)?room|kids?\s*room|children'?s?\s*room|nursery|maid'?s?\s*room|servant'?s?\s*room|bunk\s*room|sleeping\s*room)\b/i],
  ['kitchen', /\b(?:(?:modular|wet|dry)\s*kitchen|kitchen(?:ette)?|scullery|cook\s*house)\b/i],
  ['dining', /\b(?:dining(?:\s*(?:room|area|hall))?|breakfast\s*(?:nook|area|room))\b/i],
  ['open', /\b(?:open[\s-]*(?:plan|kitchen|living)|great\s*room|living[\s,&]+(?:and\s+)?dining(?:\s+kitchen)?|kitchen[\s,&]+living(?:\s+dining)?)\b/i],
  ['hallway', /\b(?:hall(?:way)?|corridor|passage(?:way)?|landing|foyer|lobby|entry(?:way)?|entrance(?:\s*hall)?|mud\s*room|vestibule|gallery|atrium|reception)\b/i],
  ['living', /\b(?:living(?:\s*(?:room|area))?|lounge|drawing(?:\s*room)?|family\s*room|sitting\s*room|tv\s*room|den|parlou?r|sun\s*room|conservatory)\b/i],
  ['office', /\b(?:(?:home\s*)?office|study(?:\s*room)?|library|work\s*(?:space|room)|studio|craft\s*room|hobby\s*room|sewing\s*room|computer\s*room)\b/i],
  ['garage', /\b(?:garage|parking|car\s*(?:port|park|porch)|bike\s*parking|workshop|shed)\b/i],
  ['outdoor', /\b(?:balcony|patio|(?:roof\s*)?terrace|rooftop|(?:sun\s*)?deck|(?:front\s*|back\s*)?porch|verandah?|sit[\s-]*out|portico|court\s*yard|garden|lawn|(?:back|front)?\s*yard|gazebo|pergola|loggia|lanai)\b/i],
  ['storage', /\b(?:stor(?:age|e\s*room)|(?:walk[\s-]*in\s*)?(?:closet|wardrobe)|dressing\s*(?:room|area)|utility(?:\s*room)?|laundry(?:\s*room)?|wash\s*area|pantry|larder|linen\s*closet|box\s*room|boiler\s*room|mechanical\s*room|electrical\s*room|server\s*room|(?:wine\s*)?cellar|loft|attic)\b/i],
  ['other', /\b(?:pooja|puja|prayer|temple|mandir|altar|meditation|yoga|(?:home\s*)?gym|fitness|sauna|spa|salon|(?:home\s*)?(?:theatre|theater|cinema|media\s*room)|entertainment\s*room|rec(?:reation)?\s*room|games?\s*room|play\s*room|(?:home\s*)?bar|music\s*room|basement|annex|outbuilding|security\s*room|guard\s*room|staff\s*room|clinic|shop)\b/i],
];
// Reads "hall 10 by 16" as well as "10 by 16 hall", sentence by sentence, so a size never lands on the next room.
const SPOKEN_SIZE = /(\d+(?:\.\d+)?)\s*(?:(?:ft|feet|foot|m|met(?:er|re)s?)\s*)?(?:by|x|×)\s*(\d+(?:\.\d+)?)(?:\s*(ft|feet|foot|m|met(?:er|re)s?)\b)?/gi;
const digits = (text) => text.toLowerCase().replace(/\b(one|two|three|four|five|six)\b/g, (w) => 1 + ['one', 'two', 'three', 'four', 'five', 'six'].indexOf(w));
function spokenType(text) {
  let best = null, at = -1;
  for (const [type, rx] of SPOKEN_TYPE_MAP) for (const m of text.matchAll(new RegExp(rx.source, 'gi'))) if (m.index > at) { best = type; at = m.index; }
  return best;
}
function parseSpokenDims(transcript) {
  const out = [];
  for (const line of String(transcript || '').split(/[;!?\n]|\.(?!\d)/)) {
    const sizes = [...line.matchAll(SPOKEN_SIZE)]; let from = 0;
    sizes.forEach((m, n) => {
      const end = m.index + m[0].length, w = Number(m[1]), d = Number(m[2]);
      let label = line.slice(from, m.index).trim().slice(-60), type = spokenType(label); from = end;
      if (!type) {
        label = line.slice(end, sizes[n + 1]?.index ?? line.length).split(/,|\band\b/i)[0]; type = spokenType(label);
        if (type) from = end + label.length;
      }
      if (type && w >= 1 && w <= 90 && d >= 1 && d <= 90) out.push({ type, label: digits(label), w, d, unit: m[3] ? (/^m/i.test(m[3]) ? 'm' : 'ft') : '', used: false });
    });
  }
  return out;
}

function parseSpokenStairShape(text) {
  if (!text) return undefined;
  const s = String(text);
  if (/\b(?:u[\s-]*shap(?:e|ed)|dog[\s-]*leg(?:ged)?|switch[\s-]*back|180[\s-]*(?:deg(?:ree)?s?|°)|turns?\s+back)\b/i.test(s)) return 'u';
  if (/\b(?:l[\s-]*shap(?:e|ed)|quarter[\s-]*turn|90[\s-]*(?:deg(?:ree)?s?|°))\b/i.test(s)) return 'l';
  if (/\b(?:straight[\s-]*(?:stair|flight|run))\b/i.test(s)) return 'straight';
  return undefined;
}

// Strictly validates the whole-home layout reply: no cycles, no out-of-range parents,
// spoken dimensions accepted only inside 1..30 m, multi-storey floor stacking via side=4,
// and siblings never collide on the same wall side.
export function expandLayoutReply(compact, roomCount = 0) {
  const raw = compact && typeof compact === 'object' && Array.isArray(compact.rooms) ? compact.rooms : [];
  const fixed = Number(roomCount) > 0;
  const count = fixed ? Math.max(0, Math.min(12, Number(roomCount))) : Math.max(0, Math.min(12, raw.length));
  const byIndex = new Map();
  if (fixed) {
    for (const r of raw) {
      if (r && Number.isInteger(r.i) && r.i >= 0 && r.i < count && !byIndex.has(r.i)) byIndex.set(r.i, r);
    }
  } else {
    raw.slice(0, count).forEach((r, idx) => { if (r && typeof r === 'object') byIndex.set(idx, r); });
  }
  const transcript = typeof compact?.tx === 'string' ? compact.tx.replace(/[<>\x00-\x1f\x7f]/g, ' ').trim().slice(0, 1500) : '';
  const stairCheck = typeof compact?.stairCheck === 'string' ? compact.stairCheck.replace(/[<>\x00-\x1f\x7f]/g, ' ').trim().slice(0, 240) : '';
  const hasStairWords = /\b(?:stair(?:case|way|well|s)?|steps?\s+(?:up|down)|upstairs|downstairs|first\s+floor|second\s+floor|upper\s+floor|ground\s+floor|mezzanine|duplex|two[\s-]*(?:storey|story)|multi[\s-]*(?:storey|story))\b/i.test(transcript);
  const checkSaysNone = /^\s*none\b/i.test(stairCheck);
  // Respect an explicit single-floor verdict (`floors: 1`, or `stairCheck: "none..."` when `floors` is set and speech mentions no stairs).
  const forceSingleFloor = compact?.floors === 1 || (Number.isInteger(compact?.floors) && checkSaysNone && !hasStairWords);
  // Detect multi-storey floors (`fl`: 0=ground, 1=first/upstairs, ...). Single-floor stays 0.
  const rawFloors = Array.from({ length: count }, (_, i) => {
    if (forceSingleFloor) return 0;
    const fl = byIndex.get(i)?.fl;
    return Number.isInteger(fl) && fl >= 0 && fl <= 5 ? fl : 0;
  });
  const uniqueFloors = [...new Set(rawFloors)].sort((a, b) => a - b);
  const floorRank = new Map(uniqueFloors.map((f, idx) => [f, idx]));
  const normFloors = rawFloors.map((f) => floorRank.get(f) ?? 0);
  const multiFloor = uniqueFloors.length > 1;
  // When multi-storey, order rooms by floor (ground first, then upper floors) so arrange(rooms)
  // can stack each floor via side=4 even if the camera started upstairs and walked downstairs.
  const order = Array.from({ length: count }, (_, i) => i);
  if (multiFloor) order.sort((a, b) => normFloors[a] - normFloors[b] || a - b);
  const oldToNew = new Map(order.map((oldIdx, newIdx) => [oldIdx, newIdx]));
  const UNIT_TO_M = { m: 1, ft: 0.3048, cm: 0.01, in: 0.0254 };
  const spokenStairShape = parseSpokenStairShape(transcript);
  const checkStairShape = parseSpokenStairShape(stairCheck);
  const explicitUnit = Object.hasOwn(UNIT_TO_M, String(compact?.u).toLowerCase()) ? String(compact.u).toLowerCase() : '';
  const mentionsMeters = /\b(?:met(?:er|re)s?)\b/i.test(transcript);
  const mentionsFeet = /\b(?:ft|feet|foot)\b/i.test(transcript);
  // What was said is the size, first number across and second number down the plan. The AI sometimes leaves it out,
  // turns it round or converts it wrongly, so the words themselves are read here and win.
  const spokenDims = ['cm', 'in'].includes(explicitUnit) ? [] : parseSpokenDims(transcript), said = new Map();
  const allFeet = mentionsFeet || (!mentionsMeters && explicitUnit !== 'm' && (explicitUnit === 'ft' || spokenDims.some((d) => Math.max(d.w, d.d) > 9)));
  for (const d of spokenDims) { const k = UNIT_TO_M[d.unit || (allFeet ? 'ft' : 'm')]; d.wm = d.w * k; d.dm = d.d * k; }
  const near = (a, b) => Math.abs(a - b) <= Math.max(0.06, b * 0.03), pair = (r, w, d) => near(r.wm, w) && near(r.dm, d);
  const fits = (type, d) => d.type === type
    || ((type === 'living' || type === 'hallway') && (d.type === 'living' || d.type === 'hallway'))
    || (type === 'open' && ['living', 'dining', 'kitchen'].includes(d.type))
    || (d.type === 'open' && ['living', 'dining', 'kitchen'].includes(type));
  const asked = Array.from({ length: count }, (_, i) => ({ i, r: byIndex.get(i) })).filter(({ r }) => r && !/\bstair/i.test(String(r.n || ''))).map((q) => ({ ...q, type: TYPES.includes(q.r.t) ? q.r.t : 'other', name: typeof q.r.n === 'string' ? digits(q.r.n.trim()) : '' }));
  const sized = (r) => number(r.wm, 1, 90) && number(r.dm, 1, 90);
  const byLabel = (q) => { if (!q.name || asked.filter((o) => o.name === q.name).length > 1) return null; const l = spokenDims.filter((d) => d.label.includes(q.name)); return l.length === 1 ? l[0] : null; };
  const rules = [
    byLabel,
    (q) => sized(q.r) && spokenDims.find((d) => !d.used && fits(q.type, d) && (pair(q.r, d.w, d.d) || pair(q.r, d.wm, d.dm))),
    (q) => sized(q.r) && spokenDims.find((d) => !d.used && fits(q.type, d) && (pair(q.r, d.d, d.w) || pair(q.r, d.dm, d.wm))),
    (q) => !sized(q.r) && spokenDims.find((d) => !d.used && fits(q.type, d)),
  ];
  for (const rule of rules) for (const q of asked) {
    if (said.has(q.i)) continue;
    const d = rule(q); if (!d || d.used || !number(d.wm, 1, 30) || !number(d.dm, 1, 30)) continue;
    d.used = true; said.set(q.i, d);
  }
  // Safety net: if Gemini returned raw feet numbers without converting to metres (e.g. a 10x10 bathroom or 16x16 bedroom),
  // detect and convert deterministically in JS (never trust LLM multiplication alone!).
  const measuredAreas = [];
  let hugeBath = false;
  for (let i = 0; i < count; i++) {
    if (said.has(i)) continue;
    const r = byIndex.get(i) ?? {};
    if (number(r.wm, 1, 30) && number(r.dm, 1, 30)) {
      measuredAreas.push(r.wm * r.dm);
      if (r.t === 'bathroom' && Math.min(r.wm, r.dm) >= 5.5) hugeBath = true;
    }
  }
  const avgMeasuredArea = measuredAreas.length ? measuredAreas.reduce((a, b) => a + b, 0) / measuredAreas.length : 0;
  let scaleToM = explicitUnit ? UNIT_TO_M[explicitUnit] : 1;
  // Note: if explicitUnit is 'ft' AND values are already converted to small metres (e.g. avg < 35), don't double-convert!
  if (explicitUnit === 'ft' && avgMeasuredArea > 0 && avgMeasuredArea < 35 && !hugeBath) scaleToM = 1;
  if (scaleToM === 1 && !mentionsMeters && measuredAreas.length && (hugeBath || avgMeasuredArea > 60 || (mentionsFeet && avgMeasuredArea > 35))) {
    scaleToM = UNIT_TO_M.ft;
  }
  const usedSides = new Map(); // parent -> Set of sides already taken by siblings
  const floorRooms = new Map(); // floorLevel -> array of new indices placed on that floor
  const rooms = [];
  for (let i = 0; i < count; i++) {
    const oldIdx = order[i];
    const r = byIndex.get(oldIdx) ?? {};
    const fl = normFloors[oldIdx];
    const hasStairs = !forceSingleFloor && Boolean(r.stair);
    const modelStairShape = ['straight', 'l', 'u'].includes(r.stairShape) ? r.stairShape : undefined;
    // Prefer an explicit spoken stair shape from audio ("U-shaped staircase", "L-shaped stairs", etc.)
    // over a generic model default, falling back to model stairShape and stairCheck.
    const stairShape = hasStairs ? (spokenStairShape ?? modelStairShape ?? checkStairShape) : undefined;
    const type = TYPES.includes(r.t) ? r.t : 'other';
    const szKey = Object.hasOwn(SIZES, r.sz) ? r.sz : DEFAULT_SIZE_BY_TYPE[type] || 'm';
    const [defW, defD] = SIZES[szKey][type] || SIZES[szKey].default;
    const rawW = number(r.wm, 1, scaleToM === 0.01 ? 3000 : scaleToM === 0.0254 ? 1200 : 90);
    const rawD = number(r.dm, 1, scaleToM === 0.01 ? 3000 : scaleToM === 0.0254 ? 1200 : 90);
    const spoken = said.get(oldIdx);
    const convW = Math.round((spoken ? spoken.wm : rawW ? r.wm * scaleToM : 0) * 100) / 100;
    const convD = Math.round((spoken ? spoken.dm : rawD ? r.dm * scaleToM : 0) * 100) / 100;
    const hasW = convW >= 1 && convW <= 30, hasD = convD >= 1 && convD <= 30;
    const width = hasW ? convW : defW;
    const depth = hasD ? convD : defD;
    const measured = Boolean(hasW && hasD);
    const rawName = typeof r.n === 'string' ? r.n.replace(/[<>\x00-\x1f\x7f]/g, ' ').trim().slice(0, 32) : '';
    const name = rawName || LABELS[type] || `Room ${i + 1}`;
    const floor = Object.hasOwn(FLOORS, String(r.f)) ? FLOORS[r.f] : undefined;
    const wall = typeof r.w === 'string' && /^#[0-9a-f]{6}$/i.test(r.w) ? r.w.toLowerCase() : undefined;
    const onThisFloor = floorRooms.get(fl) ?? [];
    let parent = -1, s = 1;
    if (i > 0) {
      if (multiFloor && onThisFloor.length === 0 && fl > 0) {
        // First room on an upper floor stacks vertically above a stair/hall/living room on floor fl - 1 via side=4.
        const prevFloor = floorRooms.get(fl - 1) ?? [0];
        const mappedParent = Number.isInteger(r.p) ? oldToNew.get(r.p) : undefined;
        const chosenParent = mappedParent !== undefined && prevFloor.includes(mappedParent)
          ? mappedParent
          : (prevFloor.find((idx) => rooms[idx]?.hasStairs)
            ?? prevFloor.find((idx) => ['hallway', 'living'].includes(rooms[idx]?.type))
            ?? prevFloor[prevFloor.length - 1]
            ?? 0);
        parent = chosenParent;
        s = 4;
      } else {
        // Same-floor room: connect ONLY to an earlier room on the same floor (never side=4).
        const allowedParents = multiFloor ? onThisFloor : Array.from({ length: i }, (_, idx) => idx);
        const mappedParent = Number.isInteger(r.p) ? oldToNew.get(r.p) : undefined;
        parent = mappedParent !== undefined && mappedParent >= 0 && mappedParent < i && allowedParents.includes(mappedParent)
          ? mappedParent
          : (allowedParents[0] ?? 0);
        const taken = usedSides.get(parent) ?? new Set();
        if (!usedSides.has(parent)) usedSides.set(parent, taken);
        // Reserve parent's incoming edge side only when it entered horizontally (side < 4).
        if (parent > 0 && rooms[parent] && rooms[parent].side < 4) taken.add((rooms[parent].side + 2) % 4);
        const preferred = side(r.s) ? r.s : (i % 2 === 1 ? 1 : 2);
        if (!taken.has(preferred)) s = preferred;
        else s = [1, 2, 0, 3].find((cand) => !taken.has(cand)) ?? preferred;
        taken.add(s);
      }
    }
    if (!floorRooms.has(fl)) floorRooms.set(fl, []);
    floorRooms.get(fl).push(i);
    const tags = list(r.o)
      .filter((o) => o && ['window', 'door', 'opening'].includes(o.k) && side(o.s) && number(o.p, 0.1, 0.9))
      .slice(0, 8)
      .map((o) => ({ type: o.k, side: o.s, fraction: o.p, size: o.k === 'door' ? 0.9 : 1.2, suggested: true }));
    const fromSec = number(r.from, 0, 3600) ? Math.round(r.from * 10) / 10 : undefined;
    const toSec = number(r.to, 0, 3600) ? Math.round(r.to * 10) / 10 : undefined;
    const enclosedRoom = type === 'bedroom' || type === 'bathroom' || type === 'garage' || (parent >= 0 && s < 4 && ['bedroom', 'bathroom', 'garage'].includes(rooms[parent]?.type));
    rooms.push({
      index: i, type, name, width, depth, measured, sizeClass: szKey,
      ...(multiFloor || fl > 0 ? { floorLevel: fl } : {}),
      ...(hasStairs ? { hasStairs: true } : {}),
      ...(hasStairs && stairShape ? { stairShape } : {}),
      ...(fromSec !== undefined ? { startSec: fromSec } : {}),
      ...(toSec !== undefined ? { endSec: toSec } : {}),
      ...(floor ? { floor } : {}),
      ...(wall ? { wall } : {}),
      parent, side: s, offset: 0, passage: s < 4 && Boolean(r.pass) && !enclosedRoom, tags,
    });
  }
  // Ensure exterior windows/doors never vanish on shared interior walls between parent & child rooms,
  // and merge duplicate windows placed too close together on the same wall.
  const sharedByRoom = Array.from({ length: count }, () => new Set());
  for (let i = 1; i < count; i++) {
    const p = rooms[i].parent, s = rooms[i].side;
    if (p >= 0 && s >= 0 && s <= 3) {
      sharedByRoom[p].add(s);
      sharedByRoom[i].add((s + 2) % 4);
    }
  }
  for (let i = 0; i < count; i++) {
    const shared = sharedByRoom[i], kept = [];
    for (const tag of rooms[i].tags) {
      let sideChoice = tag.side;
      if (shared.has(sideChoice)) {
        if (tag.type !== 'window') continue; // drop duplicate interior doors already drawn by the room connection
        const pref = [(sideChoice + 2) % 4, 0, 2, 1, 3];
        const free = pref.find((cand) => !shared.has(cand) && !kept.some((k) => k.side === cand && k.type === 'window'));
        if (free === undefined) continue;
        sideChoice = free;
      }
      // Deduplicate windows stacked too closely on the same wall.
      if (tag.type === 'window' && kept.some((k) => k.type === 'window' && k.side === sideChoice && Math.abs(k.fraction - tag.fraction) < 0.35)) continue;
      kept.push({ ...tag, side: sideChoice });
    }
    rooms[i].tags = kept;
  }
  const note = typeof compact?.note === 'string' ? compact.note.replace(/[<>\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160) : '';
  return { rooms, transcript, note };
}

// Pass 2 — Dedicated AI Spatial Orientation & Direction Verifier.
// Uses relative walking turns ("straight" | "left" | "right" | "back") instead of guessing raw 2D sides,
// then deterministic turtle geometry converts turns into exact non-mirrored screen coordinates.

const TURNS = ['straight', 'left', 'right', 'back'];
const TURN_DELTA = { straight: 0, right: 1, back: 2, left: 3 }; // clockwise in screen coords: 0=N/top, 1=E/right, 2=S/bottom, 3=W/left
const OPPOSITE_REF = /\b(?:opposite(?:\s+to)?|across\s+from)\s+(?:the\s+|that\s+|this\s+|our\s+|my\s+)?([^,.;\n]{2,40})/gi;

// Resolves explicit spoken "opposite to <room>" / "across from <room>" clues against a room connected
// to `parent` on the same floor so two opposite rooms sit 180° apart instead of 90° adjacent.
function oppositeSide(rooms, i, parent, text) {
  if (!text) return null;
  const s = String(text);
  const myFl = rooms[i].floorLevel ?? 0;
  const cands = [];
  for (let k = 0; k < i; k++) {
    if (k === parent || (rooms[k].floorLevel ?? 0) !== myFl) continue;
    const isSibling = rooms[k].parent === parent && rooms[k].side >= 0 && rooms[k].side < 4;
    const isEntry = rooms[parent]?.parent === k && rooms[parent].side >= 0 && rooms[parent].side < 4;
    if (isSibling || isEntry) cands.push({ k, isSibling, norm: digits(String(rooms[k].name || '')).replace(/\s+/g, ' ').trim() });
  }
  if (!cands.length) return null;
  for (const m of s.matchAll(new RegExp(OPPOSITE_REF.source, 'gi'))) {
    if (/\b(?:not|never)\s+$/i.test(s.slice(Math.max(0, m.index - 8), m.index))) continue;
    const phrase = m[1].split(/\b(?:we|there|you|is|are|has|have|was|lies|sits|leads|opens)\b/i)[0].trim();
    const norm = digits(phrase).replace(/\s+/g, ' ').trim();
    if (!norm) continue;
    let pick = cands.findLast((c) => c.norm && c.norm === norm);
    if (!pick && norm.length >= 4) {
      const hits = cands.filter((c) => c.norm && c.norm.includes(norm));
      if (hits.length === 1) pick = hits[0];
    }
    if (!pick) {
      const kind = spokenType(phrase);
      if (kind) pick = cands.findLast((c) => c.isSibling && rooms[c.k].type === kind) ?? cands.findLast((c) => rooms[c.k].type === kind);
    }
    if (pick) return pick.isSibling ? (rooms[pick.k].side + 2) % 4 : rooms[parent].side;
  }
  return null;
}

// Deterministic turtle-geometry converter: applies relative walking turns ("straight"|"left"|"right"|"back")
// onto Pass 1 rooms so the resulting 2D layout is non-mirrored, cycle-free, and collision-free.
export function applyOrientationReply(baseRooms, orient) {
  if (!Array.isArray(baseRooms) || baseRooms.length < 2 || !orient || typeof orient !== 'object') {
    return { rooms: baseRooms || [], orientNote: '' };
  }
  const rooms = baseRooms.map((r) => ({ ...r, tags: (r.tags || []).map((t) => ({ ...t })) }));
  const count = rooms.length;
  const linkByIdx = new Map();
  for (const l of list(orient.links)) {
    if (l && Number.isInteger(l.i) && l.i >= 1 && l.i < count && !linkByIdx.has(l.i)) linkByIdx.set(l.i, l);
  }
  const metaByIdx = new Map();
  for (const rm of list(orient.rooms)) {
    if (rm && Number.isInteger(rm.i) && rm.i >= 0 && rm.i < count && !metaByIdx.has(rm.i)) metaByIdx.set(rm.i, rm);
  }
  // If Pass 2 independently audited the video as single-storey (`verifiedFloors: 1`), collapse any Pass 1
  // multi-floor/stair hallucination onto one floor and reconnect side=4 rooms horizontally.
  const collapseFloors = orient.verifiedFloors === 1 && rooms.some((r) => (r.floorLevel ?? 0) > 0 || r.hasStairs);
  if (collapseFloors) {
    for (const r of rooms) {
      r.floorLevel = 0;
      delete r.hasStairs;
      delete r.stairShape;
    }
  }
  // Heading tracks the direction of entry into each room (first room on each floor faces East/right = 1).
  const heading = new Array(count).fill(1);
  const usedSides = new Map(); // parent -> Set of occupied wall sides
  for (let i = 1; i < count; i++) {
    // Preserve vertical floor-stacking links (side=4) only when Pass 2 did NOT collapse the home to single-storey.
    if (rooms[i].side === 4 && !collapseFloors) {
      heading[i] = 1;
      continue;
    }
    const lk = linkByIdx.get(i);
    if (!lk && rooms[i].side < 4) continue;
    const myFl = rooms[i].floorLevel ?? 0;
    const lkFromOk = lk && Number.isInteger(lk.from) && lk.from >= 0 && lk.from < i && (rooms[lk.from].floorLevel ?? 0) === myFl;
    const parent = lkFromOk ? lk.from : rooms[i].parent;
    const turn = lk && TURNS.includes(lk.turn) ? lk.turn : 'straight';
    const taken = usedSides.get(parent) ?? new Set();
    if (!usedSides.has(parent)) usedSides.set(parent, taken);
    // Reserve the wall where the parent itself was entered (only when entered horizontally, side < 4).
    if (parent > 0 && rooms[parent].side < 4) taken.add((rooms[parent].side + 2) % 4);
    const opp = lk ? oppositeSide(rooms, i, parent, lk.transcriptCheck) : null;
    const desired = opp !== null && !taken.has(opp) ? opp : (heading[parent] + TURN_DELTA[turn]) % 4;
    const chosen = !taken.has(desired) ? desired : ([desired, 1, 0, 2, 3].find((c) => !taken.has(c)) ?? desired);
    taken.add(chosen);
    rooms[i].parent = parent;
    rooms[i].side = chosen;
    // Closed/private rooms (bedroom, bathroom, garage) never lose their dividing wall to an open-passage flag,
    // and never turn into a missing wall if exitCheck itself describes a door/doorway (unless saying "no door").
    const enclosed = new Set(['bedroom', 'bathroom', 'garage']);
    const privateWall = enclosed.has(rooms[i].type) || enclosed.has(rooms[parent]?.type);
    const exitNote = String(lk?.exitCheck || '');
    const mentionsDoor = /\bdoor(?:way)?\b/i.test(exitNote) && !/\bno\s+door\b/i.test(exitNote);
    if (lk && typeof lk.pass === 'boolean') {
      rooms[i].passage = lk.pass && !privateWall && !(mentionsDoor && rooms[i].passage === false);
    } else if (privateWall) {
      rooms[i].passage = false;
    }
    heading[i] = chosen;
  }
  // Recompute shared interior walls after applying orientation.
  const sharedByRoom = Array.from({ length: count }, () => new Set());
  for (let i = 1; i < count; i++) {
    const p = rooms[i].parent, s = rooms[i].side;
    if (p >= 0 && s >= 0 && s <= 3) {
      sharedByRoom[p].add(s);
      sharedByRoom[i].add((s + 2) % 4);
    }
  }
  for (let i = 0; i < count; i++) {
    const m = metaByIdx.get(i);
    const rawTags = m && Array.isArray(m.o) && m.o.length
      ? m.o.filter((o) => o && ['window', 'door', 'opening'].includes(o.k) && side(o.side) && number(o.p, 0.1, 0.9))
          .slice(0, 8)
          .map((o) => ({ type: o.k, side: o.side, fraction: o.p, size: o.k === 'door' ? 0.9 : 1.2, suggested: true }))
      : rooms[i].tags;
    const shared = sharedByRoom[i], kept = [];
    for (const tag of rawTags) {
      let sideChoice = tag.side;
      if (shared.has(sideChoice)) {
        if (tag.type !== 'window') continue;
        const pref = [(sideChoice + 2) % 4, 0, 2, 1, 3];
        const free = pref.find((cand) => !shared.has(cand) && !kept.some((k) => k.side === cand && k.type === 'window'));
        if (free === undefined) continue;
        sideChoice = free;
      }
      if (tag.type === 'window' && kept.some((k) => k.type === 'window' && k.side === sideChoice && Math.abs(k.fraction - tag.fraction) < 0.35)) continue;
      kept.push({ ...tag, side: sideChoice });
    }
    rooms[i].tags = kept;
    if (m && side(m.facing)) rooms[i].facing = m.facing;
  }
  const orientNote = typeof orient.orientNote === 'string' ? orient.orientNote.replace(/[<>\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200) : '';
  return { rooms, orientNote };
}

const QUESTION_KINDS = ['storeys', 'stairs', 'connect', 'side', 'door'];
// Validates optional AI clarification questions without breaking legacy applyOrientationReply() parity.
export function expandQuestions(orient, roomCount = 0) {
  const count = Number.isInteger(roomCount) && roomCount > 0 ? roomCount : 12;
  const cleanText = (v, max) => (typeof v === 'string' ? v.replace(/[<>\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '');
  const out = [];
  for (const item of list(orient?.questions)) {
    if (!item || typeof item !== 'object' || !QUESTION_KINDS.includes(item.kind)) continue;
    const q = cleanText(item.q, 140);
    if (!q) continue;
    const room = Number.isInteger(item.room) && item.room >= 0 && item.room < count ? item.room : undefined;
    const target = Number.isInteger(item.target) && item.target >= 0 && item.target < count ? item.target : undefined;
    const why = cleanText(item.why, 160);
    out.push({ kind: item.kind, ...(room !== undefined ? { room } : {}), ...(target !== undefined ? { target } : {}), q, ...(why ? { why } : {}) });
    if (out.length >= 4) break;
  }
  return out;
}

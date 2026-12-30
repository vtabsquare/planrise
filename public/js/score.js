// How complete a plan is, as a percentage, with a list of what is missing. Used to colour a plan and to accept or refuse AI fixes.
import { CELL } from './model.js';
import { furnish, lacking } from './furnish.js';
import { paired } from './detect.js';

const PASS = 85, CLOSE = 50;
const names = (list) => new Intl.ListFormat('en').format(list.length > 4 ? [...list.slice(0, 3), `${list.length - 3} more`] : list);
const share = (good, all) => (all ? good / all : 1);

// True where a room has a stretch of outside wall long enough for a window.
function onOutside(room, { cells, cols, rows }) {
  let n = 0;
  for (const k of room.cells) { const i = k % cols, j = (k - i) / cols; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { let d = 1; while (d <= 6 && cells[(j + b * d) * cols + i + a * d] === -1) d++; if (d > 1 && d <= 6) { const x = i + a * d, y = j + b * d; if (x < 0 || y < 0 || x >= cols || y >= rows || cells[y * cols + x] === 0) n++; } } }
  return n * CELL > 1.2;
}

// level: a floor from stack(). read: how the picture was read ({ width, solid }), or null for a plan drawn here.
// pieces: its furniture; leave it out to skip that part, which is slow.
export function scorePlan(level, { plan, read = null, pieces, floors = 1, upper = false, stairs = null, order = null, alerts = [], doubts = [] }) {
  const rooms = level.rooms.filter((r) => r.type !== 'void'), inside = rooms.filter((r) => !['outdoor'].includes(r.type)), main = inside.filter((r) => r.area >= 2.5), parts = [], missing = [];
  const part = (key, weight, value) => parts.push({ key, weight, value: Math.max(0, Math.min(1, value)) }), miss = (key, text, more = {}) => missing.push({ key, text, ...more });
  // A closet has a door; a scrap of space between badly read walls has none.
  const small = rooms.filter((r) => r.area < 2.5 && !r.doors).length, broken = rooms.length < 2 || (small > 5 && small > rooms.length / 3);
  // Closed rooms are the base for everything else.
  if (broken) miss('walls', plan.walls.length ? 'The walls do not close into rooms. The plan may be turned, have angled walls, or show several floors.' : 'No clear walls stood out. The lines may be too faint, freehand or angled.');
  const twice = plan.walls.length > 5 && paired(plan.walls) > 0.35; if (twice) miss('double', 'Many walls are doubled: the two edges of each wall were taken for two walls, so the 3D home will look wrong. Use Fix with AI, or a clearer picture.');
  if (order) miss('order', order);
  part('walls', 30, twice ? 0.2 : broken ? (rooms.length ? 0.35 : 0) : 1 - Math.max(0, small - 3) * 0.08);
  // Every room needs a way in.
  const shut = main.filter((r) => !r.doors && !level.geo.splits?.length); if (shut.length) miss('doors', `No door found for ${names(shut.map((r) => r.name))}.`, { rooms: shut });
  const way = level.geo.walls.some((w) => w.openings.some((o) => o.type !== 'window')); part('doors', 15, way ? share(main.length - shut.length, main.length) : 0);
  // Rooms people live in need daylight.
  const lit = main.filter((r) => ['living', 'open', 'bedroom', 'kitchen', 'dining', 'office'].includes(r.type) && onOutside(r, level.grid)), dark = lit.filter((r) => !r.windows);
  if (dark.length) miss('windows', `No window found for ${names(dark.map((r) => r.name))}.`, { rooms: dark }); part('windows', 10, share(lit.length - dark.length, lit.length));
  const guessed = main.filter((r) => r.guessed), joined = main.filter((r) => r.name?.includes(' / '));
  if (guessed.length) miss('names', `${guessed.length} room ${guessed.length === 1 ? 'name is a guess' : 'names are guesses'}: ${names(guessed.map((r) => r.name))}.`, { rooms: guessed });
  if (joined.length) miss('split', `${joined.length === 1 ? 'One open space holds' : `${joined.length} open spaces hold`} several rooms. Use the Split tool to part them.`, { rooms: joined });
  part('names', 15, share(main.length - guessed.length - joined.length * 0.3, main.length));
  if (!plan.scaleSet) miss('size', 'The real size is an estimate. Enter one real measurement below.'); part('size', 14, plan.scaleSet ? 1 : 0);
  // Kitchens and bathrooms with what they need.
  if (pieces) {
    const wet = main.filter((r) => ['kitchen', 'open', 'bathroom'].includes(r.type)); let good = 0;
    for (const r of wet) { const lack = lacking(r, pieces.filter((p) => p.room === r.id || (p.room === undefined && within(p, r, level))).map((p) => p.kind)); if (lack.length) miss('rooms', `${r.name} has no ${new Intl.ListFormat('en', { type: 'disjunction' }).format(lack)}.`, { rooms: [r] }); else good++; }
    const home = main.length >= 4, bath = main.some((r) => r.type === 'bathroom'), cook = main.some((r) => ['kitchen', 'open'].includes(r.type)), ground = home && level.index === 0 && !upper; // upper floors need no kitchen
    if (home && !bath) miss('rooms', 'No bathroom was found.'); if (ground && !cook) miss('rooms', 'No kitchen was found.');
    part('rooms', 8, share(good, wet.length) * (home && !bath ? 0.5 : 1) * (ground && !cook ? 0.5 : 1));
  }
  if (floors > 1 && level.index < floors - 1) { const up = level.runs.some((r) => r.climbs); if (!up) miss('stairs', 'There are no stairs to the next floor.'); else if (stairs) miss('stairs', stairs); part('stairs', 10, up ? (stairs ? 0.3 : 1) : 0); }
  // A poor picture means walls may be wrong even where they look right.
  if (read && read.solid !== null) {
    if (read.width < 450) miss('picture', 'The picture is small. A larger copy will read better.'); else if (read.width < 1200 && guessed.length > 1) miss('picture', 'The lettering in this picture is too small to read well, so some names are guesses. A larger copy will read better.'); if (!read.solid && !broken) miss('lines', 'The walls are thin lines, so furniture or steps may have been taken for walls.');
    part('picture', 8, (read.width < 450 ? 0 : 0.5) + (read.solid ? 0.5 : 0));
  }
  const total = parts.reduce((s, p) => s + p.weight, 0); let score = parts.reduce((s, p) => s + p.weight * p.value, 0) / total * 100;
  for (const t of alerts) miss('ai', `AI: ${t}`);
  if (doubts.length) miss('check', `${doubts.length} ${doubts.length === 1 ? 'question from the plan check is' : 'questions from the plan check are'} still open: ${doubts[0]}`);
  if (broken || twice) score = Math.min(score, 40); else if (order || stairs || alerts.length || doubts.length) score = Math.min(score, PASS - 1);
  if (!broken && !twice && !plan.scaleSet) score = Math.min(score, PASS - 1); score = Math.round(score);
  return { score, level: score >= PASS ? 'yes' : score >= CLOSE ? 'fix' : 'no', missing, parts };
}
const SIDE = [[0, 1], [1, 0], [0, -1], [-1, 0]];
function within(p, r, { grid }) { const [ix, iz] = SIDE[p.side], x = p.x + (ix * p.d) / 2, z = p.z + (iz * p.d) / 2; return grid.cells[Math.floor(z / CELL) * grid.cols + Math.floor(x / CELL)] === r.id; }
export const piecesFor = (L) => L.geo.furniture ?? furnish(L.geo, L);
export const TITLES = { yes: 'This plan read well', fix: 'Check this plan closely', no: 'This plan was hard to read' };

// Problems found by a tester who uploaded plans: sizes, "open to foyer", small rooms, the double front door.
import test from 'node:test'; import assert from 'node:assert/strict';
import { applyText, carveVoid, roomName, shareScale, washer } from '../public/js/text.js';
import { emptyPlan, findRooms, toMetres } from '../public/js/model.js';
import { detectPlan } from '../public/js/detect.js';

const wall = (id, x1, y1, x2, y2) => ({ id, x1, y1, x2, y2, t: 10 }), FT = 0.3048;
// 1000 x 700 px, two rooms on the left and right.
const house = () => ({ ...emptyPlan(), mPerPx: 0.0125, walls: [wall('n', 100, 100, 1100, 100), wall('e', 1100, 100, 1100, 800), wall('s', 1100, 800, 100, 800), wall('w', 100, 800, 100, 100), wall('m', 500, 100, 500, 800)] });

test('the printed size of the whole house counts more than room sizes that do not fit the drawing', () => {
  const rooms = [{ text: "BEDROOM 1", x: 300, y: 400 }, { text: `20'0" x 34'6"`, x: 300, y: 440 }, { text: 'LIVING ROOM', x: 800, y: 400 }, { text: `29'0" x 34'6"`, x: 800, y: 440 }];
  const outside = [{ text: `40'-0"`, x: 600, y: 40 }, { text: `28'-3"`, x: 40, y: 450 }];
  const wide = (r) => (r.plan.mPerPx * 1000) / FT;
  assert.ok(wide(applyText(house(), rooms)) > 47, 'the rooms alone make it too wide');
  const r = applyText(house(), [...rooms, ...outside]); assert.ok(Math.abs(wide(r) - 40) < 1, `${wide(r)} ft`); assert.ok(r.whole);
  assert.ok(!applyText(house(), [...rooms, outside[0]]).whole, 'the width alone is not enough');
});

test('floors on one page follow the one whose outside size is printed', () => {
  assert.deepEqual(shareScale([{ k: 1.3, set: true }, { k: 1, set: true, whole: true }]), { k: 1, change: [true, false] });
  assert.deepEqual(shareScale([{ k: 1.02, set: true }, { k: 1, set: true, whole: true }]).change, [false, false]);
  assert.deepEqual(shareScale([{ k: 5 }, { k: 1, set: true }]), { k: 1, change: [true, false] });
  assert.deepEqual(shareScale([{ k: 5 }, { k: 6 }]), { k: null, change: [false, false] });
});

test('"open to foyer" is empty space, and other names stay apart', () => {
  assert.deepEqual(roomName('OPEN TO FOYER'), { type: 'void', name: 'Open to foyer' });
  assert.equal(roomName('FOYER').name, 'Foyer'); assert.equal(roomName('FAMILY ROOM').name, 'Family room'); assert.equal(roomName('UTILITY').name, 'Utility');
  assert.equal(roomName('BATH 2').name, 'Bathroom 2'); assert.equal(roomName("BATH 8' x 5'").name, 'Bathroom');
});

test('only the blank part of a hall becomes the opening to the floor below', () => {
  // The right-hand room is wood coloured, with a white patch where the floor is open.
  const W = 1200, H = 900, d = new Uint8ClampedArray(W * H * 4).fill(255), hole = { x1: 700, y1: 450, x2: 1090, y2: 790 };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!(x > hole.x1 && x < hole.x2 && y > hole.y1 && y < hole.y2)) d.set([225, 205, 185, 255], (y * W + x) * 4);
  const canvas = { width: W, height: H, getContext: () => ({ getImageData: () => ({ data: d }) }) }, items = [{ text: 'OPEN TO FOYER', x: 900, y: 620 }, { text: 'BEDROOM', x: 300, y: 400 }];
  const plan = carveVoid(applyText(house(), items).plan, items, canvas), v = plan.areas.filter((a) => a.kind === 'void');
  assert.equal(v.length, 1); for (const k of ['x1', 'y1', 'x2', 'y2']) assert.ok(Math.abs(v[0][k] - hole[k]) < 12, `${k} ${v[0][k]}`);
  assert.deepEqual(findRooms(toMetres(plan)).rooms.map((r) => r.name).sort(), ['Bedroom', 'Landing']);
});

test('a washer and a dryer marked W and D stand side by side', () => {
  const at = (text, x, y) => ({ text, x, y });
  assert.equal(washer([at('W', 0, 0), at('D', 70, 2)], 0.01).length, 2); assert.equal(washer([at('W', 0, 0), at('D', 70, 60)], 0.01).length, 0); assert.equal(washer([at('W', 0, 0), at('W', 70, 0)], 0.01).length, 0);
  assert.equal(findRooms(toMetres(applyText({ ...house(), mPerPx: 0.006 }, [at('W', 300, 400), at('D', 400, 400)]).plan)).rooms.some((r) => r.name === 'Laundry'), true);
});

// A drawing with a double front door: both leaves, two arcs, and the line of the step in front.
function picture(k, bed = false) {
  const W = Math.round(900 * k), H = Math.round(700 * k), d = new Uint8ClampedArray(W * H * 4).fill(255), dot = (x, y, r) => { for (let j = Math.floor((y - r) * k); j < (y + r) * k; j++) for (let i = Math.floor((x - r) * k); i < (x + r) * k; i++) if (i >= 0 && j >= 0 && i < W && j < H) d.set([20, 20, 20, 255], (j * W + i) * 4); };
  const line = (x1, y1, x2, y2, r) => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1)); for (let i = 0; i <= n; i++) dot(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n, r); };
  for (const [a, b, c, e] of [[100, 100, 800, 100], [800, 100, 800, 600], [100, 100, 100, 600], [100, 600, 373, 600], [527, 600, 800, 600], [450, 100, 450, 230], [450, 310, 450, 400], [100, 400, 450, 400], [450, 400, 800, 400].map((v, i) => (i === 2 ? 640 : v)), [720, 400, 800, 400]]) line(a, b, c, e, 7);
  line(380, 612, 520, 612, 1); line(380, 604, 520, 604, 1);
  if (!bed) for (const [h, s] of [[381, 1], [519, -1]]) { line(h, 600, h, 531, 1.5); for (let g = 0; g <= 90; g += 0.5) dot(h + s * 69 * Math.cos((g * Math.PI) / 180), 600 - 69 * Math.sin((g * Math.PI) / 180), 1); }
  return { data: d, width: W, height: H };
}
test('a double front door with the line of a step in front is a door, and without its arcs a window', () => {
  const front = (p) => { const w = p.walls.find((v) => Math.abs(v.y1 - v.y2) < 5 && v.y1 > p.walls.reduce((m, q) => Math.max(m, q.y1, q.y2), 0) - 15); return p.openings.filter((o) => o.wall === w.id).map((o) => o.type); };
  for (const k of [1, 1.6]) assert.deepEqual(front(detectPlan(picture(k))), ['door'], `at ${k}`);
  assert.deepEqual(front(detectPlan(picture(1, true))), ['window']);
});

test('many closets with doors do not make a plan hard to read', async () => {
  const { scorePlan } = await import('../public/js/score.js'), rooms = [...Array(6)].map((_, i) => ({ id: i, name: 'Closet', type: 'storage', area: 1.2, doors: 1, windows: 0, cells: [] })).concat([...Array(8)].map((_, i) => ({ id: i + 9, name: `Bedroom ${i}`, type: 'bedroom', area: 12, doors: 1, windows: 1, cells: [] })));
  const rate = (list) => scorePlan({ rooms: list, geo: { walls: [{ openings: [{ type: 'door' }] }], splits: [] }, grid: { cells: [], cols: 1, rows: 1 }, index: 1 }, { plan: { ...emptyPlan(), walls: house().walls, scaleSet: true } }).missing.map((m) => m.key);
  assert.ok(!rate(rooms).includes('walls')); assert.ok(rate(rooms.map((r) => (r.area < 2 ? { ...r, doors: 0 } : r))).includes('walls'), 'scraps without doors still count');
});

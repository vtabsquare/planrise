import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPlan, invertIfDark, paired } from '../public/js/detect.js';
import { climbs, turnStairs, moveOpening, resizeOpening, emptyPlan, findRooms, toMetres, guessScale, mergeAi, CELL } from '../public/js/model.js';
import { applyText, outsideScale, outsideSize, readSizes, roomName } from '../public/js/text.js';
import { furnish, SIDES } from '../public/js/furnish.js';
import { home, sketch, raster } from './plans.js';

const read = (p, o) => { const d = detectPlan(raster(p, o)); const plan = { ...emptyPlan(), ...d }; plan.mPerPx = 1 / p.scale; return plan; };
const layout = (plan) => { const geo = toMetres(plan); return { geo, ...findRooms(geo) }; };

const cases = [['clean', home, {}], ['shaded photo', home, { shade: .5, noise: 30 }], ['slightly tilted', home, { skew: .008 }], ['grey walls', home, { fg: 130 }], ['single-line sketch', sketch, {}],
  ['labelled sketch', { ...sketch, thin: 5 }, { clutter: 17 }], ['labelled home', home, { clutter: 17 }]];
for (const [name, p, o] of cases) test(`reads ${name}`, () => {
  const plan = read(p, o), { rooms, geo } = layout(plan);
  assert.equal(rooms.length, p.expect.rooms, 'rooms');
  assert.equal(plan.openings.filter((q) => q.type === 'window').length, p.expect.windows, 'windows');
  if (o.clutter) assert.equal(plan.walls.length, p.walls.length, 'labels must not become walls');
  const passages = p.walls.flatMap((w) => w[5]).filter((q) => q[0] !== 'window').length;
  assert.equal(plan.openings.filter((q) => q.type !== 'window').length, passages, 'doors');
  assert.ok(Math.abs(geo.width - 2 - p.w) < .25 && Math.abs(geo.depth - 2 - p.h) < .25, 'overall size');
  const g = guessScale(plan) * p.scale;
  assert.ok(g > .8 && g < 1.25, `scale guess ${g}`);
});

test('doors on both sides of a wall junction close all rooms', () => {
  const p = { scale: 80, margin: 60, w: 10, h: 8, rooms: [], walls: [
    [0, 0, 10, 0, .2, []], [0, 8, 10, 8, .2, []], [0, 0, 0, 8, .2, []], [10, 0, 10, 8, .2, []],
    [5, 0, 5, 3, .15, []], [5, 5, 5, 8, .15, []], [5, 4, 10, 4, .15, []], [0, 3, 5, 3, .15, []]] };
  const plan = read(p); assert.equal(layout(plan).rooms.length, 4); assert.equal(plan.openings.length, 2);
});

test('furniture, porch posts, arrows and stairs are not walls', () => {
  const at = (x, y, w, h) => [home.margin + x * 80, home.margin + y * 80, w, h], extra = [];
  const outline = (x, y, w, h, t) => extra.push(at(x, y, w * 80, t), at(x, y + h, w * 80, t), at(x, y, t, h * 80), at(x + w, y, t, h * 80));
  outline(0.4, 0.5, 1.8, 2, 3); outline(8, 6, 2, 1.2, 4); outline(5, 1, 0.8, 1.6, 3); // bed, table, bath
  for (let i = 0; i < 9; i++) extra.push(at(5.1, 6 + i * 0.25, 170, 2)); // stairs
  for (const y of [1, 3, 5]) extra.push(at(12.8, y, 18, 18)); // porch posts
  extra.push(at(12.9, 1, 2, 320));
  for (let i = 0; i < 40; i++) extra.push(at(-0.9, 2 + i / 80, i * 0.7, 1.5)); // arrowhead
  const plan = read(home, { dots: extra }), { rooms } = layout(plan);
  assert.equal(plan.walls.length, home.walls.length); assert.equal(rooms.length, 6);
  assert.equal(plan.openings.filter((o) => o.type === 'window').length, 7);
});

test('windows drawn as dashed boxes are windows', () => {
  const extra = [], k = home.scale, m = home.margin;
  const walls = home.walls.map(([x1, y1, x2, y2, t, ops]) => [x1, y1, x2, y2, t, ops.map(([type, a, b]) => {
    if (type !== 'window') return [type, a, b];
    for (const off of [-t * k / 2 + 1, t * k / 2 - 1]) for (let d = a * k; d < b * k - 6; d += 10) extra.push(y1 === y2 ? [m + d, m + y1 * k + off - 1, 7, 2] : [m + x1 * k + off - 1, m + d, 2, 7]);
    return ['dashed', a, b];
  })]);
  const plan = read({ ...home, walls }, { dots: extra });
  assert.equal(layout(plan).rooms.length, 6); assert.equal(plan.openings.filter((o) => o.type === 'window').length, 7);
});

test('a small image reads the same as a large one', () => {
  const small = { ...home, scale: 40, margin: 45 }, plan = read(small);
  assert.equal(layout(plan).rooms.length, 6); assert.equal(plan.walls.length, home.walls.length);
});

test('printed sizes in common styles', () => {
  const near = (t, ...want) => { const got = readSizes(t); assert.ok(got, t); want.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < 0.02, `${t} -> ${got}`)); };
  near('10\'-4" X 14\'-0"', 3.15, 4.27); near('13/0 X 12/8', 3.96, 3.86); near("12' x 14'", 3.66, 4.27); near('10-4" X 14-0"', 3.15, 4.27);
  near('3.5 x 4,2 m', 3.5, 4.2); near('3500 x 4200', 3.5, 4.2); near('« 48\'-0" »', 14.63);
  near("6' X 5'-6\"", 1.8288, 1.6764); near("10' X 12'", 3.048, 3.6576); assert.ok(Math.abs(outsideSize("50'") - 15.24) < 0.01);
  for (const t of ['MASTER', 'BR. 2', '12/70 X 10/6', '4', '']) assert.equal(readSizes(t), null, t);
});
test('room names', () => {
  for (const [t, type, name] of [['MASTER', 'bedroom', 'Master bedroom'], ['BR. 2', 'bedroom', 'Bedroom 2'], ['BR3', 'bedroom', 'Bedroom 3'], ['M. BATH', 'bathroom', 'Bathroom'], ['MASTER BATH', 'bathroom', 'Master bathroom'], ['KITCHEM', 'kitchen', 'Kitchen'], ['W.I.C.', 'storage', 'Closet'], ['Küche', 'kitchen', 'Kitchen'], ['HALL/DINING', 'dining', 'Hall and dining'], ['GUEST ROOM', 'bedroom', 'Guest room'], ['HALL', 'hallway', 'Hall']]) assert.deepEqual(roomName(t), { type, name }, t);
  for (const t of ['A', '[ala]', 'X', '48']) assert.equal(roomName(t), null, t);
});
test('printed text sets names and scale, and one wrong number is outvoted', () => {
  const plan = read(home); plan.mPerPx = 0.05;
  const at = (text, x, y) => ({ text, x: 90 + x * 80, y: 90 + y * 80 });
  const r = applyText(plan, [at('MASTER', 2, 2), at('4.31 x 3.81', 2, 2.4), at('BR. 2', 9.7, 2), at('4.41 x 3.81', 9.7, 2.4), at('9.99 x 9.00', 9.8, 7.4), at('30.00 m', 6, 9.8)]);
  assert.ok(r.scaleRead); assert.ok(Math.abs(r.plan.mPerPx * 80 - 1) < 0.03, r.plan.mPerPx * 80);
  const names = layout(r.plan).rooms.map((q) => q.name); assert.ok(names.includes('Master bedroom') && names.includes('Bedroom 2'));
  assert.equal(applyText(plan, [at('9.99 m', 6, 9.8)]).scaleRead, false);
});

test('blank image gives nothing and does not crash', () => {
  const data = new Uint8ClampedArray(200 * 100 * 4).fill(255);
  assert.deepEqual(detectPlan({ data, width: 200, height: 100 }).walls, []);
  assert.equal(layout(emptyPlan()).rooms.length, 0);
});

test('furniture stays inside its room, off doors, and never overlaps', () => {
  const plan = read(home), L = layout(plan), items = furnish(L.geo, L);
  assert.ok(items.length >= 12, `only ${items.length} items`);
  for (const r of L.rooms) if (['living', 'bedroom', 'bathroom', 'kitchen'].includes(r.type)) assert.ok(items.some((i) => i.room === r.id), `${r.name} is empty`);
  const boxes = items.map((s) => {
    const [ix, iz] = SIDES[s.side], hw = s.w / 2;
    return ix ? [Math.min(s.x, s.x + ix * s.d), s.z - hw, Math.max(s.x, s.x + ix * s.d), s.z + hw] : [s.x - hw, Math.min(s.z, s.z + iz * s.d), s.x + hw, Math.max(s.z, s.z + iz * s.d)];
  });
  const e = CELL * 1.5;
  boxes.forEach((a, i) => {
    for (let x = a[0] + e; x < a[2] - e; x += CELL) for (let z = a[1] + e; z < a[3] - e; z += CELL) assert.equal(L.grid.cells[Math.floor(z / CELL) * L.grid.cols + Math.floor(x / CELL)], items[i].room, items[i].kind);
    boxes.forEach((b, j) => { if (j > i) assert.ok(a[0] + e >= b[2] || b[0] + e >= a[2] || a[1] + e >= b[3] || b[1] + e >= a[3], `${items[i].kind} overlaps ${items[j].kind}`); });
  });
});

const ai = { overallWidthMetres: 12.24, overallHeightMetres: 9.24, walls: [], openings: [], rooms: [{ name: 'Master', type: 'bedroom', x: 250, y: 300 }] };
test('AI adds names and scale but keeps measured walls', () => {
  const local = read(home); local.mPerPx = .05;
  const r = mergeAi(local, ai, 1140, 900);
  assert.equal(r.source, 'device'); assert.ok(r.scaleRead);
  assert.ok(Math.abs(r.plan.mPerPx * 80 - 1) < .02);
  assert.ok(layout(r.plan).rooms.some((q) => q.name === 'Master'));
});
test('AI walls are used when detection fails, and bad values are ignored', () => {
  const w = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
  const r = mergeAi(emptyPlan(), { ...ai, overallHeightMetres: 40, walls: [w(100, 100, 900, 100), w(900, 100, 900, 900), w(900, 900, 100, 900), w(100, 900, 100, 100), w(500, 100, 500, 900), w(null, 1, 2, 3)], openings: [{ type: 'door', x: 500, y: 500, width: 90 }, { type: 'door', x: 300, y: 500, width: 90 }] }, 1000, 800);
  assert.equal(r.source, 'ai'); assert.equal(r.plan.walls.length, 5); assert.equal(r.plan.openings.length, 1);
  assert.equal(r.scaleRead, false, 'disagreeing sizes are rejected');
  assert.equal(layout(r.plan).rooms.length, 2);
});

test('white-on-blue blueprints read like ordinary plans', () => {
  const img = raster(home);
  assert.equal(invertIfDark(img), false);
  for (let i = 0; i < img.data.length; i += 4) { const ink = img.data[i] < 128; img.data[i] = ink ? 245 : 25; img.data[i + 1] = ink ? 245 : 75; img.data[i + 2] = ink ? 250 : 150; }
  assert.equal(invertIfDark(img), true);
  const plan = { ...emptyPlan(), ...detectPlan(img), mPerPx: 1 / home.scale };
  assert.equal(layout(plan).rooms.length, 6); assert.equal(plan.openings.filter((o) => o.type === 'window').length, 7);
});
// Lines and door swings drawn as small squares, in metres on the home plan.
const dots = (points) => points.map(([x, y]) => [home.margin + x * 80 - 1, home.margin + y * 80 - 1, 2, 2]);
const seg = (x1, y1, x2, y2) => { const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 80); return Array.from({ length: n + 1 }, (_, i) => [x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n]); };
const swing = (hx, hy, r, dx, dy) => [...Array.from({ length: 160 }, (_, i) => [hx + dx * r * Math.cos(i / 159 * Math.PI / 2), hy + dy * r * Math.sin(i / 159 * Math.PI / 2)]), ...seg(hx, hy, hx, hy + dy * r)];

test('a door beside a wall corner keeps its own width and swing', () => {
  // The door gap at 4.57-5.42 starts right at the face of the wall at x = 4.5.
  const walls = home.walls.map((w, i) => (i === 4 ? [0, 4, 12, 4, .14, [['door', 3.1, 3.95], ['door', 4.4, 5.42], ['door', 8, 8.85]]] : w));
  const plan = read({ ...home, walls }, { dots: dots(swing(4.57, 4, 0.85, 1, -1)) });
  const doors = plan.openings.filter((o) => o.type === 'door' && o.hinge !== undefined);
  assert.equal(doors.length, 1); const o = doors[0], w = plan.walls.find((q) => q.id === o.wall), left = (w.x1 + o.pos - o.width / 2 - 90) / 80;
  assert.ok(Math.abs(left - 4.57) < 0.06 && Math.abs(o.width / 80 - 0.85) < 0.08, `${left} ${o.width / 80}`); assert.equal(o.hinge, 0); assert.equal(o.side, -1);
});
test('a front door whose swing starts at the outer face of a thick wall is a door', () => {
  const plan = read(home, { dots: dots([...swing(6.6, 9.12, 1, -1, -1).filter(([, y]) => y < 8.88), ...seg(5.6, 9.12, 6.6, 9.12)]) });
  const w = plan.walls.find((q) => q.y1 === q.y2 && q.y1 > 780), o = plan.openings.filter((q) => q.wall === w.id);
  assert.deepEqual(o.map((q) => q.type).sort(), ['door', 'window', 'window']); assert.equal(o.find((q) => q.type === 'door').hinge, 1);
});
test('a bed under a window does not turn the window into a door', () => {
  const x = 1.2, W = 2, y = 0.16, bed = [seg(x, y, x, y + 2.6), seg(x + W, y, x + W, y + 2.6), seg(x, y + 2.6, x + W, y + 2.6), seg(x, y, x + W, y), seg(x, y + 0.6, x + W, y + 0.6),
    ...[0.04, W / 2 + 0.03].flatMap((d) => [seg(x + d, y + 0.06, x + d + 0.92, y + 0.06), seg(x + d, y + 0.54, x + d + 0.92, y + 0.54), seg(x + d, y + 0.06, x + d, y + 0.54), seg(x + d + 0.92, y + 0.06, x + d + 0.92, y + 0.54)]), seg(x + 1, y + 0.6, x, y + 1.2), seg(x + 1, y + 0.6, x + W, y + 1.2)].flat();
  assert.equal(read(home, { dots: dots(bed) }).openings.filter((o) => o.type === 'window').length, 7);
});

test('a door can be moved along its wall, onto another wall, and resized', () => {
  const plan = { ...emptyPlan(), walls: [{ id: 'a', x1: 0, y1: 0, x2: 400, y2: 0, t: 10 }, { id: 'b', x1: 400, y1: 0, x2: 400, y2: 300, t: 10 }, { id: 'c', x1: 200, y1: 0, x2: 200, y2: 40, t: 10 }] };
  const o = { id: 'o', wall: 'a', type: 'door', pos: 100, width: 80 }; plan.openings.push(o);
  moveOpening(plan, o, 150, 9, 12); assert.deepEqual([o.wall, o.pos], ['a', 150]);
  moveOpening(plan, o, -50, 5, 12); assert.deepEqual([o.wall, o.pos], ['a', 40], 'stays on the wall');
  moveOpening(plan, o, 200, 38, 12); assert.equal(o.wall, 'a', 'a wall too short for the door is skipped');
  moveOpening(plan, o, 395, 150, 12); assert.deepEqual([o.wall, o.pos], ['b', 150]);
  resizeOpening(o, 2, 250, 300, 30); assert.deepEqual([o.pos, o.width], [180, 140]);
  resizeOpening(o, 1, 900, 300, 30); assert.equal(o.width, 30);
});

const flight = (x, y, n, w, step) => Array.from({ length: n + 1 }, (_, i) => seg(x + i * step, y, x + i * step, y + w)).flat();
test('stairs are found, and closet hangers are not stairs', () => {
  const swings = [...swing(3.1, 4, 0.85, 1, -1), ...swing(5.6, 4, 0.85, 1, -1)];
  const plan = read(home, { dots: dots([...swings, ...flight(5, 6.6, 7, 1, 0.27), ...flight(0.3, 0.4, 14, 0.5, 0.11)]) });
  assert.equal(plan.stairs.length, 1); assert.equal(plan.stairs[0].steps, 7);
  assert.equal(plan.walls.length, home.walls.length); assert.equal(plan.openings.filter((o) => o.type === 'window').length, 7);
});
test('a tiled floor is not stairs', () => {
  const tiles = [...flight(8, 0.3, 8, 2, 0.25), ...Array.from({ length: 9 }, (_, i) => seg(8, 0.3 + i * 0.25, 10, 0.3 + i * 0.25)).flat()];
  assert.equal(read(home, { dots: dots(tiles) }).stairs.length, 0);
});
test('flights join in climbing order from UP, and can be turned round', () => {
  const plan = { ...emptyPlan(), stairs: [{ id: 'b', x1: 0, y1: 50, x2: 80, y2: 90, along: 0, steps: 8, start: { x: 0, y: 70 } }, { id: 'a', x1: 0, y1: 0, x2: 80, y2: 40, along: 0, steps: 8 }] };
  const order = () => climbs(plan.stairs).map((r) => r.map((f) => f.id + f.up).join());
  assert.deepEqual(order(), ['b1,a-1']); turnStairs(plan, 'a'); assert.deepEqual(order(), ['a1,b-1']);
});
test('bold titles are not walls', () => {
  const title = Array.from({ length: 8 }, (_, i) => [[90 + i * 44, 850, 14, 40], [90 + i * 44, 850, 32, 14]]).flat();
  assert.equal(read({ ...home, h: 9, margin: 90 }, { dots: title.map(([x, y, w, h]) => [x, y, w, h]) }).walls.length, home.walls.length);
});
test('brown furniture is not a wall when the walls are green', () => {
  const img = raster(home, { dots: [[250, 130, 130, 18], [250, 130, 18, 60]] }), { data, width } = img;
  for (let i = 0; i < data.length; i += 4) if (data[i] < 100) { const x = (i / 4) % width, y = Math.floor(i / 4 / width), bed = x >= 250 && x < 380 && y >= 130 && y < 190; [data[i], data[i + 1], data[i + 2]] = bed ? [120, 82, 50] : [55, 115, 62]; }
  assert.equal(detectPlan(img).walls.length, home.walls.length);
});
test('a wide gap in a garage wall becomes its door', () => {
  const plan = read(home); plan.mPerPx = 1 / 80; const at = (text, x, y) => ({ text, x: 90 + x * 80, y: 90 + y * 80 });
  const r = applyText(plan, [at('2-CAR GAR.', 9.8, 7)]).plan, w = (o) => r.walls.find((q) => q.id === o.wall);
  const g = r.openings.filter((o) => o.type === 'garage'); assert.equal(g.length, 1); assert.ok(w(g[0]).y1 > 700);
  const L = layout(r), room = L.rooms.find((q) => q.type === 'garage'); assert.ok(room);
});

test('inside walls much thinner than the outside ones are kept', () => {
  const walls = home.walls.map((w) => { const outer = w[4] > 0.2; return [w[0], w[1], w[2], w[3], outer ? 0.3 : 0.15, w[5]]; });
  const plan = read({ ...home, walls }); assert.equal(plan.walls.length, home.walls.length); assert.equal(layout(plan).rooms.length, 6);
});
test('bright walls are read by their colour, even with furniture against them', () => {
  const img = raster(home, { dots: [[94, 560, 40, 120], [600, 130, 150, 26]] }), { data, width } = img;
  for (let i = 0; i < data.length; i += 4) if (data[i] < 100) { const x = (i / 4) % width, y = Math.floor(i / 4 / width), wood = (x >= 102 && x < 134 && y >= 560 && y < 680) || (x >= 600 && x < 750 && y >= 130 && y < 156); [data[i], data[i + 1], data[i + 2]] = wood ? [120, 82, 50] : [0, 240, 10]; }
  assert.equal(detectPlan(img).walls.length, home.walls.length);
});
test('porches and gardens outside the walls are found, named, and can be told from callouts', () => {
  const frame = (x, y, w, h) => [seg(x, y, x + w, y), seg(x, y + h, x + w, y + h), seg(x, y, x, y + h), seg(x + w, y, x + w, y + h)].flat(), big = { ...home, margin: 260 }, k = (d) => d.map(([x, y]) => [260 + x * 80 - 1, 260 + y * 80 - 1, 2, 2]);
  const img = raster(big, { dots: k([...frame(0, -2, 12, 1.8), ...frame(3, 9.2, 4, 1.7), ...frame(13.2, 3, 1.6, 1)]) });
  for (let y = 105; y < 238; y++) for (let x = 265; x < 1215; x++) { const i = (y * img.width + x) * 4; if (img.data[i] > 200) { img.data[i] = 222; img.data[i + 1] = 238; img.data[i + 2] = 215; } }
  const d = detectPlan(img); assert.deepEqual(d.areas.map((a) => a.kind).sort(), ['garden', 'patio']);
  const plan = { ...emptyPlan(), ...d, mPerPx: 1 / 80 }, r = applyText(plan, [{ text: 'BACK YARD', x: 700, y: 170 }, { text: 'VERANDA', x: 660, y: 1050 }]).plan;
  assert.deepEqual(r.areas.map((a) => a.name).sort(), ['Backyard', 'Veranda']);
});

test('sizes printed beside the plan set the scale only when width and depth agree', () => {
  assert.ok(Math.abs(outsideSize('53-10°') - 16.41) < .01); assert.ok(Math.abs(outsideSize("45'-3\"") - 13.79) < .01); assert.equal(outsideSize('12-13'), null); assert.equal(outsideSize('hello'), null);
  const plan = read(home), k = 1 / home.scale, off = { ...plan, mPerPx: k * 1.2 }, w = { size: home.w, wide: true }, h = { size: home.h, wide: false };
  assert.ok(Math.abs(outsideScale(off, [w, h, { size: home.w * 1.3, wide: true }]) / k - 1) < .04);
  assert.equal(outsideScale(off, [w]), null); assert.equal(outsideScale(off, [w, { size: home.h * 1.2, wide: false }]), null);
});

test('with no door swings drawn, the stairs give the scale', () => {
  const plan = { ...emptyPlan(), walls: [{ id: 'a', x1: 0, y1: 0, x2: 300, y2: 0, t: 5 }], openings: [{ id: 'o', wall: 'a', type: 'door', pos: 100, width: 42 }], stairs: [{ id: 's', x1: 0, y1: 10, x2: 40, y2: 20, along: 0, steps: 8 }] };
  assert.ok(Math.abs(guessScale(plan) - .28 / 5) < 1e-9);
  plan.openings[0].hinge = 0; assert.ok(Math.abs(guessScale(plan) - .9 / 42) < 1e-9);
});

test('a balcony that turns a corner is read as two areas', () => {
  const ink = 140, s = home.scale, x = (v) => ink + v * s, line = (a, b, c, d) => [x(a), x(b), Math.max(2, (c - a) * s), Math.max(2, (d - b) * s)];
  const wide = { ...home, margin: ink }, extra = [line(-1.3, 1, -1.3, home.h + 1.3), line(-1.3, 1, 0, 1), line(-1.3, home.h + 1.3, 6, home.h + 1.3), line(6, home.h, 6, home.h + 1.3)];
  const img = raster(wide, { extra }), d = detectPlan(img); assert.equal(d.areas.length, 2);
});

test('a room behind a dressing room is a bathroom, not a kitchen', () => {
  const p = { scale: 80, margin: 60, w: 12, h: 8, rooms: [], walls: [
    [0, 0, 12, 0, .2, []], [0, 8, 12, 8, .2, []], [0, 0, 0, 8, .2, []], [12, 0, 12, 8, .2, []], [0, 3, 12, 3, .15, [['door', 4, 4.9]]], [3, 0, 3, 3, .15, [['door', 1.5, 2.3]]], [5.4, 0, 5.4, 3, .15, []]] };
  const { rooms } = layout(read(p)), back = rooms.find((r) => r.x < 4 && r.z < 4); assert.equal(back.type, 'bathroom');
});
test('walls drawn as two thin lines with a light fill are read as one wall', () => {
  const p = { ...home, scale: home.scale }, img = raster(p), { data, width: W, height: H } = img, dark = Array.from({ length: W * H }, (_, i) => data[i * 4] < 90), inside = (i) => { for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (!dark[i + y * W + x]) return false; return true; };
  let hollow = 0; for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) { const i = y * W + x; if (dark[i] && inside(i)) { data.set([222, 214, 190], i * 4); hollow++; } } assert.ok(hollow > 1000);
  const solid = detectPlan(raster(home)), r = detectPlan(img); assert.ok(paired(r.walls) < 0.3, `paired ${paired(r.walls)}`); assert.ok(Math.abs(r.walls.length - solid.walls.length) <= 3, `${r.walls.length} walls, ${solid.walls.length} when solid`);
});

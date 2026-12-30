import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBudget } from '../video-engine/budget.js';
import { openCache } from '../video-engine/cache.js';
import { createQueue } from '../video-engine/queue.js';
import { VIDEO_ENGINE_SCHEMA, applyOrientationReply, expandCompactReply, expandLayoutReply, expandQuestions } from '../video-engine/schema.js';
import { createVideoEngine } from '../video-engine/service.js';
import { buildProject, inspect } from '../public/js/scan.js';
import { estimateDraft, findGuidedPasses } from '../public/js/scan-auto.js';
import { localAdvice, validatedAdvice } from '../public/js/scan-advisor.js';
import { lumaOf, pickBestKeyframes, scoreFrame } from '../public/js/video-engine/keyframes.js';
import { estimateCumulativeAngles, estimateHorizontalShift, viewsOfTurn } from '../public/js/video-engine/pose.js';
import { detectWallEdges, fitRoomRatio } from '../public/js/video-engine/geometry.js';
import { verifyOpenings } from '../public/js/video-engine/openings.js';
import { enterFromBelow, inferRoomConnections, pickSegmentViews, segmentWalkthrough, splitSamplesBySegments } from '../public/js/video-engine/segmenter.js';
import { createLiveTranscriber, encodeWavBase64, normalizeTranscript, transcribeBlob } from '../public/js/video-engine/transcribe.js';
import { fuseTranscriptWithRoom } from '../public/js/video-engine/fusion.js';
import { scoreDraft } from '../public/js/video-engine/scorer.js';
import { analyzeRoom } from '../public/js/video-engine/worker.js';
import { stack, stairFault } from '../public/js/building.js';
import { analyzeWithVideoEngine } from '../public/js/video-engine/client.js';
import { CLIP, ROOM, aimAt, look, pitchFor, views } from './roomfilm.js';

const temp = async (t) => { const d = await mkdtemp(join(tmpdir(), 'planrise-engine-')); t.after(() => rm(d, { recursive: true, force: true })); return d; };
const KEY = { GEMINI_API_KEY: 'test' }, HASH = 'ab'.repeat(32), flat = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x, y), i = 4 * (y * w + x); data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; } return { width: w, height: h, data }; };

test('budget: limits per minute, per day and in tokens; a new day; real use against the estimate; kept on disk', async (t) => {
  const dir = await temp(t); let time = Date.parse('2026-12-28T23:58:00Z'); const open = (o) => openBudget(dir, { env: KEY, now: () => time, rpmCap: 2, dailyRequestCap: 4, dailyTokenCap: 1000, ...o }); let b = open();
  assert.equal(openBudget(dir, { env: {}, now: () => time }).canSpend(1).reason, 'ai_disabled'); b.reserve(100); b.reserve(100); assert.equal(b.canSpend(10).reason, 'rpm_cap'); assert.equal(b.canSpend(10).resetsAt, '2026-12-28T23:59:00.000Z');
  time += 61_000; assert.ok(b.canSpend(10).ok); assert.equal(b.canSpend(801).reason, 'daily_token_cap'); b.reconcile(40, 100); assert.equal(b.stats().tokensToday, 140); b = open(); assert.equal(b.stats().tokensToday, 140); assert.equal(b.stats().requestsToday, 2);
  b.reserve(1); b.reserve(1); assert.equal(b.canSpend(1).reason, 'daily_request_cap'); time += 90_000; assert.ok(b.canSpend(1).ok, 'a new day in UTC'); assert.equal(b.stats().requestsToday, 0); assert.equal(b.stats().day, '2026-12-29');
  await writeFile(join(dir, 'ai-budget.json'), '{broken'); assert.equal(open().stats().requestsToday, 0); const d = openBudget(dir, { env: { ...KEY, AI_RPM_CAP: 'x', AI_DAILY_REQUEST_CAP: '' } }).stats().caps; assert.deepEqual(d, { dailyRequestCap: 200, rpmCap: 10, dailyTokenCap: 150_000 });
});
test('cache: hits and misses, the oldest goes first, odd names refused, kept on disk', async (t) => {
  const dir = await temp(t), c = openCache(dir, { maxEntries: 2 }), [a, b, d] = ['a', 'b', 'd'].map((x) => x.repeat(16)); assert.equal(c.get(a), null); c.set(a, { n: 1 }); c.set(b, { n: 2 }); assert.equal(c.get(a).n, 1); c.set(d, { n: 3 });
  assert.equal(c.get(b), null); assert.equal(c.set('../x', {}), false); assert.equal(c.set('zz'.repeat(10), {}), false); assert.equal(c.get(undefined), null); assert.deepEqual(c.stats(), { hits: 1, misses: 3, size: 2 }); c.flush(); assert.equal(openCache(dir).get(d).n, 3);
});
test('queue: one at a time, in order, and a clear refusal when it is full', async () => {
  const q = createQueue({ concurrency: 1, maxQueue: 2 }), order = []; let free, now = 0, most = 0; const job = (n) => async () => { most = Math.max(most, ++now); if (n === 1) await new Promise((r) => { free = r; }); order.push(n); now--; return n; };
  const l = [q.run(job(1)), q.run(job(2)), q.run(job(3))]; await assert.rejects(q.run(job(4)), (e) => e.status === 429 && /busy/.test(e.message)); await new Promise((r) => setTimeout(r)); free(); assert.deepEqual(await Promise.all(l), [1, 2, 3]); assert.deepEqual(order, [1, 2, 3]); assert.equal(most, 1);
  await assert.rejects(q.run(() => { throw new Error('x'); })); assert.equal(await q.run(() => 5), 5);
});
test('short AI answers: good ones are used, sizes of the room and impossible openings never get through', () => {
  const r = expandCompactReply({ t: 'bedroom', sh: 'l', f: 'wood', w: '#AABBCC', width: 9, depth: 9, height: 9, o: [{ k: 'door', s: 2, p: 0.25, m: 0.9, c: 0.9 }, { k: 'window', s: 4, p: 0.5, m: 1, c: 1 }, { k: 'window', s: 0, p: 1.5, m: 1, c: 1 }, { k: 'window', s: 0, p: 0.5, m: 20, c: 1 }, { k: 'tv', s: 0, p: 0.5, m: 1, c: 1 }, { k: 'window', s: 0, p: 0.5, m: 1, c: 0.1 }, null, { k: 'window', s: 0.5, p: 0.5, m: 1, c: 1 }], adj: [{ s: 1, to: 'hallway', p: 0.5 }, { s: 1, to: 'moon' }], n: `<b>${'x'.repeat(300)}` });
  assert.deepEqual(r.patch, { type: 'bedroom', floor: 'oak', wall: '#aabbcc', tags: [{ type: 'door', side: 2, fraction: 0.25, size: 0.9, conf: 0.9 }] }); assert.equal(r.meta.shape, 'l'); assert.deepEqual(r.meta.adjacent, [{ side: 1, to: 'hallway', fraction: 0.5 }]); assert.ok(r.reply.length <= 140 && !r.reply.includes('<'));
  for (const v of [null, undefined, 5, 'x', [], {}, { t: {}, f: 'toString', w: 3, o: 'no', adj: 7, n: {}, sh: 'constructor' }, { o: [[], 3, { k: 'door' }] }]) assert.doesNotThrow(() => expandCompactReply(v)); assert.deepEqual(expandCompactReply({ f: 'toString', sh: 'constructor' }), { patch: {}, meta: { shape: 'rect', adjacent: [] }, reply: '' }); assert.ok(!('width' in VIDEO_ENGINE_SCHEMA.properties));
});

const ANSWER = { t: 'living', sh: 'r', o: [{ k: 'door', s: 2, p: 0.2, m: 0.9, c: 0.9 }], n: 'Bright room' }, say = (o, more) => ({ status: 200, data: { output_text: typeof o === 'string' ? o : JSON.stringify(o), ...more } });
test('service: remembered answers, no key, used-up budget, busy or broken AI', async (t) => {
  const dir = await temp(t), asked = []; let next = () => say(ANSWER, { usage: { total_tokens: 700 } }); const make = (env = KEY, folder = dir) => createVideoEngine({ dataDir: folder, env, extractTextFn: (r) => r.output_text, callGemini: async (b) => { asked.push(b); return next(b); } }), e = make(), ask = (image = 'AAAA', more = {}) => ({ hash: HASH, image, mimeType: 'image/jpeg', meta: { type: 'other', voice: 'a\u0000b', ...more } });
  const first = await e.analyze(ask()); assert.equal(first.source, 'ai'); assert.equal(first.patch.type, 'living'); assert.equal(first.budget.tokensToday, 700); assert.equal(first.budget.requestsToday, 1); assert.equal(asked[0].store, false); assert.equal(asked[0].generation_config.max_output_tokens, 320); assert.equal(asked[0].model, 'gemini-3.5-flash-lite'); assert.ok(!JSON.stringify(asked[0].input[1]).includes('\\u0000'));
  const again = await e.analyze(ask()); assert.equal(again.source, 'cache'); assert.equal(asked.length, 1); assert.equal(again.budget.cacheHitsToday, 1); const other = await e.analyze(ask('BBBB')); assert.equal(other.source, 'ai', 'the same hash with another picture does not return the first room'); assert.equal(asked.length, 2);
  next = () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }; const late = await e.analyze(ask('CCCC')); assert.deepEqual([late.source, late.reason, late.patch], ['local-fallback', 'provider_unavailable', null]); assert.equal(late.budget.tokensToday, 1400);
  next = (b) => (b.model.includes('lite') ? { status: 503, data: null } : say(ANSWER)); const backup = await e.analyze(ask('DDDD')); assert.equal(backup.source, 'ai'); assert.equal(backup.modelUsed, 'gemini-3.8-flash'); next = () => ({ status: 400, data: null }); const n = asked.length; assert.equal((await e.analyze(ask('EEEE'))).reason, 'provider_unavailable'); assert.equal(asked.length, n + 1, 'a refused request is not sent again');
  next = () => say('{"t":"liv'); assert.equal((await e.analyze(ask('FFFF'))).reason, 'unreadable_answer'); assert.equal((await make({}, join(dir, 'b')).analyze(ask())).reason, 'ai_disabled'); const poor = make({ ...KEY, AI_DAILY_TOKEN_CAP: '50' }, join(dir, 'c')), was = asked.length; assert.equal((await poor.analyze(ask())).reason, 'daily_token_cap'); assert.equal(asked.length, was);
  for (const b of [{}, { ...ask(), hash: 'x' }, { ...ask(), mimeType: 'image/svg+xml' }, { ...ask(), image: 5 }, { ...ask(), image: '<b>' }]) await assert.rejects(e.analyze(b), (x) => x.status === 400); await assert.rejects(e.analyze(ask('A'.repeat(1_200_000))), (x) => x.status === 413); e.close();
});

test('frames: sharp ones win over blurred, dark and repeated ones', () => {
  const sharp = look(ROOM, 20, 0), soft = flat(240, 180, (x, y) => { let s = 0, n = 0; for (let a = -4; a <= 4; a += 2) for (let b = -4; b <= 4; b += 2) { const p = 4 * (Math.min(179, Math.max(0, y + b)) * 240 + Math.min(239, Math.max(0, x + a))); s += sharp.data[p]; n++; } return s / n; }), a = scoreFrame(sharp), b = scoreFrame(soft), dark = scoreFrame(flat(60, 40, () => 3));
  assert.ok(a.sharpness > 4 * b.sharpness && a.score > 2 * b.score, `${a.sharpness} ${b.sharpness}`); assert.equal(dark.score, 0); assert.equal(dark.clipped, 1); const q = (score, sharpness = 50) => ({ score, sharpness, clipped: 0 }), h = (n) => Array.from({ length: 96 }, (_, i) => n * ((i % 5) - 2) * 9);
  const got = pickBestKeyframes([{ angle: 2, quality: q(0.3), hash: h(1) }, { angle: 358, quality: q(0.9), hash: h(2) }, { angle: 44, quality: q(0.9), hash: h(2) }, { angle: 46, quality: q(0.5), hash: h(3) }, { angle: 90, quality: q(0.9, 5), hash: h(4) }]); assert.deepEqual(got.map((s) => [s.bucket, s.angle]), [[0, 358], [1, 46]]);
});
test('turning: a known sideways move is found, and an uneven turn gives the right directions', () => {
  const wide = look(ROOM, 10, 0, { width: 320, height: 90, fov: 40 }), cut = (from) => { const d = new Uint8ClampedArray(160 * 90 * 4); for (let y = 0; y < 90; y++) d.set(wide.data.subarray(4 * (y * 320 + from), 4 * (y * 320 + from + 160)), y * 160 * 4); return lumaOf({ width: 160, height: 90, data: d }, true); };
  for (const s of [-31, -8, 0, 13, 40]) { const { dx, confidence } = estimateHorizontalShift(cut(80), cut(80 - s), 160, 90); assert.ok(Math.abs(dx - s) < 0.6, `${dx} for ${s}`); assert.ok(confidence > 0.9); }
  const size = { width: 160, height: 120 }, l = Array.from({ length: 37 }, (_, i) => { const time = i / 3, a = aimAt(time), p = look(ROOM, a.yaw, 0, size); return { time, yaw: a.yaw, luma: lumaOf(p, true), quality: scoreFrame(p), ...size }; }), turn = estimateCumulativeAngles(l, { fov: 50 }); assert.ok(turn.loopClosed && Math.abs(turn.totalTurn - 360) < 4, `${turn.totalTurn}`); assert.ok(l.every((s, i) => Math.abs(turn.angles[i] - s.yaw) < 9), 'every angle within 9 degrees, with a wrong lens angle');
  const { views: v } = viewsOfTurn(l, { from: 0, to: 12 }, 58); assert.ok(v.every((s, k) => Math.abs(((s.yaw - k * 45 + 540) % 360) - 180) < 14), v.map((s) => s.yaw | 0).join()); assert.equal(estimateCumulativeAngles(l.slice(0, 15)).loopClosed, false);
});
test('walls: the floor and ceiling line are found, and a hidden floor line is replaced by the ceiling', () => {
  const both = detectWallEdges(flat(160, 120, (x, y) => (y < 25 ? 240 : y < 95 ? 180 : 90))); assert.ok(Math.abs(both.floorLine - 95 / 120) < 0.02 && Math.abs(both.ceilingLine - 25 / 120) < 0.02, JSON.stringify(both)); assert.deepEqual(detectWallEdges(flat(160, 120, () => 150)), { floorLine: null, ceilingLine: null, floorWide: 0, ceilingWide: 0, verticalCorners: [], confidence: 0 }); const c = detectWallEdges(flat(160, 120, (x) => (x < 60 ? 150 : 200))).verticalCorners; assert.ok(c.length === 1 && Math.abs(c[0] - 60 / 160) < 0.02);
  const line = (d, rise, pitch) => ({ pitch, line: 0.5 - 0.5 * Math.tan(Math.atan(rise / d) - pitch * Math.PI / 180) / Math.tan(29 * Math.PI / 180) }), D = [2, 2.4, 2.1, 2.6], edges = D.map((d) => ({ floor: line(d, -1.45, -40), ceiling: line(d, 1.25, 40) })), near = (v, w) => assert.ok(Math.abs(v - w) < 0.05, `${v} for ${w}`);
  let fit = fitRoomRatio(edges); near(fit.width, 5); near(fit.depth, 4.1); assert.equal(fit.source, 'floor+ceiling'); assert.equal(fit.confidence, 1); edges[1].floor = line(1.5, -1.45, -40); fit = fitRoomRatio(edges); near(fit.width, 5); assert.ok(fit.confidence < 1); edges[1].floor = null; near(fitRoomRatio(edges).width, 5); assert.equal(fitRoomRatio(D.map((d) => ({ ceiling: line(d, 1.25, 40) }))).source, 'ceiling'); assert.equal(fitRoomRatio(D.map((d) => ({ floor: line(d, -1.45, -40) }))).source, 'floor'); assert.equal(fitRoomRatio([]).source, 'default'); assert.equal(fitRoomRatio([{}, {}, {}, {}]).confidence, 0);
});
test('openings: a door and a window rank above a poster', () => {
  const rect = { ...flat(180, 120, (x, y) => (x >= 20 && x < 52 && y >= 27 ? 80 : x >= 90 && x < 140 && y >= 25 && y < 78 ? 245 : x >= 152 && x < 170 && y >= 40 && y < 62 ? 120 : 185)), span: 5, wallHeight: 2.7 }, c = (type, a, b) => ({ type, side: 0, fraction: (a + b) / 360, size: ((b - a) / 180) * 5, suggested: true }), got = verifyOpenings(rect, [c('window', 152, 170), c('door', 20, 52), c('window', 90, 140), c('door', 60, 80)]);
  assert.deepEqual(new Set(got.slice(0, 2).map((o) => o.fraction.toFixed(2))), new Set(['0.20', '0.64'])); const poster = got.find((o) => o.fraction > 0.8); assert.ok(!poster || poster.conf < got[1].conf - 0.1, JSON.stringify(got)); assert.ok(!got.some((o) => Math.abs(o.fraction - 70 / 180) < 0.01), 'a bare wall is no door');
});
const roomOf = (r, size) => { const images = views(r, size), shots = images.map((q, i) => ({ ...inspect(q), quality: scoreFrame(q), pitch: pitchFor(i), fov: null, origin: 'Auto sweep' })); return { images, shots }; };
test('a filmed room: its size, door and window come back, also behind a sofa, and a clear room needs no AI', () => {
  for (const [name, room] of [['empty', ROOM], ['sofa', { ...ROOM, boxes: [{ x1: 3.9, x2: 5, y2: 0.75, z1: 0.9, z2: 3.2 }] }], ['other', { ...ROOM, width: 3.6, depth: 4.8, height: 2.9, camera: [1.7, 1.45, 2.5], things: [{ side: 3, kind: 'window', at: 2.4, size: 1.5, low: 1, top: 2.1 }, { side: 0, kind: 'door', at: 2.6, size: 0.9, low: 0, top: 2.05 }] }]]) {
    const { images, shots } = roomOf(room), a = analyzeRoom({ images, shots, aligned: true }), r = { shots, cameraHeight: 1.45, fov: 58, width: '', depth: '' }; for (const [i, line] of Object.entries(a.lines)) shots[i].line = line; estimateDraft(r);
    assert.ok(Math.abs(r.width - room.width) < 0.3 && Math.abs(r.depth - room.depth) < 0.3, `${name}: ${r.width} x ${r.depth} for ${room.width} x ${room.depth}`);
    for (const t of room.things.filter((q) => q.kind !== 'poster')) { const span = t.side % 2 ? room.depth : room.width, o = a.openings.find((q) => q.type === t.kind && q.side === t.side); assert.ok(o && Math.abs(o.fraction - t.at / span) < 0.07 && Math.abs(o.size - t.size) < 0.35, `${name}: ${t.kind} ${JSON.stringify(a.openings)}`); }
    assert.equal(a.openings.filter((o) => o.conf >= 0.7).length, 2, `${name}: ${JSON.stringify(a.openings)}`); assert.ok(a.walls.every((w) => w?.width === 380));
    const s = scoreDraft({ shots, geometry: a.geometry, openings: a.openings, pose: { loopClosed: true, confidence: 0.9 } }); assert.ok(s.score >= 0.8, `${name}: ${s.score} ${JSON.stringify(s.parts)}`); assert.equal(s.perWall.length, 4);
  }
  const { images, shots } = roomOf(ROOM, { width: 120, height: 90 }), part = shots.map((q, i) => (i < 5 ? { ...q, warning: 'Little detail' } : undefined)), loose = analyzeRoom({ images, shots, aligned: false }); assert.equal(loose.geometry, null); assert.equal(loose.walls.length, 4); assert.ok(scoreDraft({ shots: part, openings: [] }).score < 0.8); assert.equal(scoreDraft({}).score < 0.1, true);
});
test('a whole clip: three turns are found and every view points the right way', () => {
  const size = { width: 160, height: 120 }, samples = Array.from({ length: CLIP * 3 }, (_, i) => { const time = i / 3, a = aimAt(time), p = look(ROOM, a.yaw, a.pitch, size); return { ...inspect(p), time, actual: time, luma: lumaOf(p, true), quality: scoreFrame(p), ...size, aim: a }; }), passes = findGuidedPasses(samples, CLIP); assert.equal(passes.length, 3);
  passes.forEach((p, k) => { const t = viewsOfTurn(samples, p, 58, [0, 40, -40][k]); if (k === 0) assert.ok(t.loopClosed); t.views.forEach((s, i) => { assert.equal(s.aim.pitch, [0, 40, -40][k]); assert.ok(Math.abs(((s.aim.yaw - i * 45 + 540) % 360) - 180) < 15, `turn ${k}, view ${i}: ${s.aim.yaw}`); }); });
  assert.equal(segmentWalkthrough(samples.slice(0, 36)).length, 1);
});
test('another room in the clip is noticed by a jump in the picture or by what is said', () => {
  const other = { ...ROOM, width: 9, wall: [70, 90, 140], floor: [220, 220, 210], camera: [5, 1.45, 1] }, size = { width: 120, height: 90 }, l = Array.from({ length: 40 }, (_, i) => ({ ...inspect(look(i < 20 ? ROOM : other, (i % 20) * 9 + (i < 20 ? 0 : 150), 0, size)), time: i })), a = segmentWalkthrough(l); assert.equal(a.length, 2, JSON.stringify(a)); assert.equal(a[1].startSec, 20);
  const calm = Array.from({ length: 40 }, (_, i) => ({ time: i, hash: Array(96).fill(i) })), b = segmentWalkthrough(calm, [], [{ startSec: 1, endSec: 2, text: 'this is the kitchen' }, { startSec: 22, endSec: 24, text: 'now entering the bedroom' }]); assert.deepEqual(b.map((s) => s.startSec), [0, 22]); assert.deepEqual(b[1].reasons, ['voice']); assert.deepEqual(segmentWalkthrough([]), []);
});
test('voice: sizes and openings that were said go into the draft, which is still not verified', async () => {
  const room = { name: 'Room 1', type: 'other', width: 4, depth: 4, height: 2.7, tags: [], checked: true, shots: [], offset: 0, parent: 0, side: 1 }, l = [{ startSec: 1, endSec: 4, text: 'living room 5 x 4 m, window on front wall' }, { startSec: 5, endSec: 6, text: 'my aunt painted this' }, { startSec: 7, endSec: 8, text: 'the room is 90 by 80 m' }, { startSec: 100, endSec: 101, text: 'kitchen 2 x 2 m' }], { draft, voiceSummary, used } = fuseTranscriptWithRoom(room, l, { startSec: 0, endSec: 60 }, localAdvice);
  assert.deepEqual([draft.type, draft.width, draft.depth, draft.checked, used], ['living', 5, 4, false, 1]); assert.equal(draft.tags[0].type, 'window'); assert.ok(voiceSummary.includes('aunt') && voiceSummary.length <= 240); assert.equal(room.width, 4); assert.equal(fuseTranscriptWithRoom(room, [], null, localAdvice).draft, room);
  assert.deepEqual(normalizeTranscript([{ text: ' a  <b> ', startSec: -1 }, { text: '' }, null]), [{ startSec: 0, endSec: 0, text: 'a b' }]); assert.equal(createLiveTranscriber({}).supported, false); assert.deepEqual(await transcribeBlob({}), []);
});
test('a suggestion of the AI never changes the size and gives a home that can be built', () => { const room = { name: 'Room 1', type: 'other', width: 5, depth: 4, height: 2.7, tags: [{ type: 'door', side: 2, fraction: 0.2, size: 0.9 }], shots: [], offset: 0, parent: -1, side: 1, checked: true }, next = validatedAdvice(room, expandCompactReply({ ...ANSWER, width: 12, o: [...ANSWER.o, { k: 'window', s: 0, p: 0.5, m: 1.5, c: 0.8 }] }).patch, { vision: true }); assert.deepEqual([next.width, next.depth, next.type], [5, 4, 'living']); assert.equal(buildProject([next]).floors[0].plan.openings.length, 2); });
test('client: no answer from the server is not an error', async (t) => {
  const was = globalThis.fetch; t.after(() => { globalThis.fetch = was; }); const ask = () => analyzeWithVideoEngine({ contactSheet: { base64: 'AAAA', mimeType: 'image/jpeg' }, meta: {} }); globalThis.fetch = async () => { throw new TypeError('offline'); }; assert.deepEqual(await ask(), { source: 'local-fallback', reason: 'no_connection', patch: null }); globalThis.fetch = async () => new Response('<html>', { status: 500 }); assert.equal((await ask()).patch, null); let sent; globalThis.fetch = async (_, o) => { sent = JSON.parse(o.body); return Response.json({ source: 'ai', patch: {} }); }; assert.equal((await ask()).source, 'ai'); assert.match(sent.hash, /^[0-9a-f]{64}$/);
});

test('server: off by default, then only for members, with the switch of the administrator', async (t) => {
  const dir = await temp(t); let calls = 0; const google = http.createServer(async (req, res) => { for await (const _ of req); calls++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ output_text: JSON.stringify(ANSWER), usage: { total_tokens: 500 } })); }).listen(0, '127.0.0.1'); await once(google, 'listening'); delete process.env.VIDEO_ENGINE; Object.assign(process.env, { DATA_DIR: dir, GEMINI_API_KEY: 'test', GEMINI_URL: `http://127.0.0.1:${google.address().port}` });
  const { server, accounts } = await import('../server.js'); server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { for (const s of [server, google]) { s.closeAllConnections(); s.close(); } delete process.env.VIDEO_ENGINE; }); const at = `http://127.0.0.1:${server.address().port}/api/`; let cookie = ''; const post = (p, b) => fetch(at + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) }), get = (p) => fetch(at + p, { headers: { cookie } }), b = { hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', meta: {} };
  assert.equal((await post('video-engine/analyze', b)).status, 401); const r = await post('setup', { name: 'test-admin', password: 'test-admin-long-password', code: accounts.setupCode }); cookie = r.headers.get('set-cookie').split(';')[0]; assert.equal((await post('video-engine/analyze', b)).status, 404); assert.equal((await (await get('status')).json()).videoEngine, false); assert.equal((await post('ai/chat', { text: 'x' })).status, 200); calls = 0;
  process.env.VIDEO_ENGINE = 'on'; const s = await (await get('status')).json(); assert.deepEqual([s.videoEngine, s.videoThreshold], [true, 0.8]); assert.equal((await (await post('video-engine/analyze', b)).json()).source, 'ai'); assert.equal((await (await post('video-engine/analyze', b)).json()).source, 'cache'); assert.equal(calls, 1); assert.equal((await post('video-engine/analyze', { ...b, image: '' })).status, 400); assert.equal((await (await get('video-engine/stats')).json()).budget.requestsToday, 1);
  await post('settings', { autoFix: false }); assert.equal((await (await post('video-engine/analyze', b)).json()).reason, 'admin_disabled'); assert.equal(JSON.parse(await readFile(join(dir, 'ai-budget.json'), 'utf8')).tokensToday, 500);
});

test('a door with a bent foot is found by its two straight sides, a plain wall and a low cupboard are not', async () => {
  const { doorsByEdges } = await import('../public/js/video-engine/openings.js');
  const wall = (dark) => { const data = new Uint8ClampedArray(180 * 120 * 4); for (let j = 0; j < 120; j++) for (let i = 0; i < 180; i++) { const p = 4 * (j * 180 + i); data[p] = data[p + 1] = data[p + 2] = dark(i, (1 - (j + 0.5) / 120) * 2.7) ? 80 : 200; data[p + 3] = 255; } return { width: 180, height: 120, data, span: 5, wallHeight: 2.7 }; };
  const [door] = doorsByEdges(wall((x, y) => x >= 40 && x < 72 && y < 2.05 && (y > 0.35 || x < 40 + y * 80)), 2);
  assert.equal(door.type, 'door'); assert.equal(door.side, 2); assert.ok(Math.abs(door.fraction - 56 / 180) < 0.02); assert.ok(Math.abs(door.size - 0.89) < 0.08);
  assert.deepEqual(doorsByEdges(wall(() => false), 2), []);
  assert.deepEqual(doorsByEdges(wall((x, y) => x >= 40 && x < 72 && y < 0.9), 2), []);
});

test('whole-home video splitter slices segments, picks sharpest views, and connects rooms', () => {
  const samples = Array.from({ length: 18 }, (_, i) => ({ time: i, quality: { score: i % 3 === 1 ? 0.95 : 0.4 } }));
  const segments = [
    { startSec: 0, endSec: 6, reasons: [], shapeHint: 'rect' },
    { startSec: 6, endSec: 12, reasons: ['scene'], shapeHint: 'rect' },
    { startSec: 12, endSec: 17, reasons: ['voice'], shapeHint: 'rect' },
  ];
  const buckets = splitSamplesBySegments(samples, segments);
  assert.equal(buckets.length, 3);
  assert.equal(buckets[0].samples.length, 6);
  assert.equal(buckets[1].samples.length, 6);
  assert.equal(buckets[2].samples.length, 6);
  // Picks up to maxViews preferring sharper frames.
  const views = pickSegmentViews(buckets[0].samples, 3);
  assert.equal(views.length, 3);
  assert.ok(views.every((v) => v.quality.score >= 0.4));
  // Tiny sliver gets merged into previous room.
  const tiny = splitSamplesBySegments(
    [{ time: 0 }, { time: 1 }, { time: 2 }, { time: 3 }],
    [{ startSec: 0, endSec: 2.5 }, { startSec: 2.5, endSec: 3 }],
    { minSamples: 2 },
  );
  assert.equal(tiny.length, 1);
  // Voice cues control wall side & open passage.
  const links = inferRoomConnections(buckets, [
    { startSec: 6, endSec: 8, text: 'now entering the kitchen on the left through an open arch' },
    { startSec: 12, endSec: 14, text: 'going upstairs to the bedroom' },
  ]);
  assert.equal(links[0].parent, -1);
  assert.equal(links[1].parent, 0);
  assert.equal(links[1].side, 3); // left
  assert.equal(links[1].passage, true);
  assert.equal(links[2].parent, 1);
  assert.equal(links[2].side, 4); // floor above
});

test('gradual handheld walkthrough cuts still split two rooms without a sharp jump', () => {
  // Smooth blend from room A (low hash values) to room B (high hash values) over 6 frames.
  const mk = (t, v) => ({ time: t, hash: Array.from({ length: 64 }, () => v) });
  const samples = [];
  for (let i = 0; i < 40; i++) {
    const t = i * 0.5;
    const blend = i < 16 ? 0 : i > 22 ? 1 : (i - 16) / 6;
    samples.push(mk(t, Math.round(30 + blend * 140)));
  }
  const parts = segmentWalkthrough(samples);
  assert.ok(parts.length >= 2, `expected >= 2 rooms, got ${parts.length}`);
  assert.ok(parts[1].reasons.includes('walk'));
});

test('dark closed-doorway dips split a 3-room walkthrough and exclude the dark door frames', () => {
  const mk = (time, exposure) => ({ time, hash: Array(96).fill(0), quality: { exposure, score: exposure > 80 ? 0.8 : 0.2 } });
  const samples = [];
  for (let i = 0; i < 78; i++) {
    const t = +(i / 3).toFixed(3);
    const exp = (t >= 4.6 && t <= 5.8) || (t >= 12.6 && t <= 16.0) ? 50 : 120;
    samples.push(mk(t, exp));
  }
  const parts = segmentWalkthrough(samples);
  assert.equal(parts.length, 3);
  assert.ok(parts[1].reasons.includes('doorway'));
  assert.ok(parts[2].reasons.includes('doorway'));
  const buckets = splitSamplesBySegments(samples, parts);
  assert.equal(buckets.length, 3);
  for (const b of buckets) {
    assert.ok(b.samples.every((s) => s.quality.exposure > 80), 'dark door frames must be excluded');
    assert.equal(pickSegmentViews(b.samples, 8).length, 8);
  }
});

test('whole-home layout schema maps room types, realistic sizes, and prevents sibling wall collisions', () => {
  const layout = expandLayoutReply({
    rooms: [
      { i: 0, t: 'living', n: 'Living room', sz: 'l', f: 'tile', w: '#f1ece2', p: -1, s: 1, o: [{ k: 'window', s: 0, p: 0.5 }] },
      { i: 1, t: 'bathroom', n: 'Bathroom', sz: 'xs', f: 'tile', p: 0, s: 1, o: [] },
      // Deliberately collide on parent 0 side 1 + test invalid parent 99 -> clamped safely
      { i: 2, t: 'bedroom', n: 'Bedroom', sz: 'm', f: 'tile', p: 0, s: 1, o: [{ k: 'window', s: 3, p: 0.5 }] },
    ],
    note: 'Living room connects to both bathroom and bedroom.',
  }, 3);
  assert.equal(layout.rooms.length, 3);
  assert.equal(layout.rooms[0].type, 'living');
  assert.equal(layout.rooms[0].width, 5.0);
  assert.equal(layout.rooms[1].type, 'bathroom');
  assert.ok(layout.rooms[1].width * layout.rooms[1].depth < 6, 'bathroom should be realistically small');
  assert.equal(layout.rooms[2].parent, 0, 'bedroom connects to living room hub');
  assert.notEqual(layout.rooms[2].side, layout.rooms[1].side, 'sibling rooms must not collide on same wall');
  // Verify buildProject accepts the whole-home layout cleanly without overlap.
  const built = layout.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] }));
  assert.ok(buildProject(built));
});

test('video engine analyzeLayout caches one-shot whole-home reply and falls back safely without key', async (t) => {
  const dir = await temp(t); let calls = 0;
  const eng = createVideoEngine({
    dataDir: dir, env: { GEMINI_API_KEY: 'test' },
    extractTextFn: (d) => d.output_text,
    callGemini: async () => {
      calls++;
      return { status: 200, data: { usage: { total_tokens: 720 }, output_text: JSON.stringify({
        rooms: [
          { i: 0, t: 'living', n: 'Hall', sz: 'l', p: -1, s: 1 },
          { i: 1, t: 'bathroom', n: 'Bathroom', sz: 'xs', p: 0, s: 1 },
          { i: 2, t: 'bedroom', n: 'Bedroom', sz: 'm', p: 0, s: 2 },
        ],
        note: 'Hall hub with bath and bedroom.',
      }) } };
    },
  });
  const payload = { hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', meta: { roomCount: 3, segments: [{ from: 0, to: 4 }, { from: 6, to: 12 }, { from: 16, to: 25 }] } };
  const first = await eng.analyzeLayout(payload);
  assert.equal(first.source, 'ai');
  assert.equal(first.layout.rooms[1].type, 'bathroom');
  assert.equal(first.layout.rooms[2].parent, 0);
  const second = await eng.analyzeLayout(payload);
  assert.equal(second.source, 'cache');
  assert.equal(calls, 1, 'second call must come from cache');

  const noKey = createVideoEngine({ dataDir: await temp(t), env: {}, extractTextFn: (d) => d.output_text });
  const off = await noKey.analyzeLayout(payload);
  assert.equal(off.source, 'local-fallback');
  assert.equal(off.layout, null);
});

test('audio WAV encoder + layout spoken dimensions discovery (4 rooms with Hall hub)', async (t) => {
  const wav = encodeWavBase64(new Float32Array(800), 8000);
  assert.equal(wav.mimeType, 'audio/wav');
  assert.equal(Buffer.from(wav.base64, 'base64').subarray(0, 4).toString('ascii'), 'RIFF');
  const layout = expandLayoutReply({
    rooms: [
      { i: 0, t: 'bedroom', n: 'Bedroom 1', wm: 3.05, dm: 3.66, sz: 'm', p: -1, s: 1, from: 0, to: 16 },
      { i: 1, t: 'living', n: 'Hall', wm: 4.57, dm: 3.66, sz: 'l', p: 0, s: 1, from: 17, to: 21 },
      { i: 2, t: 'bathroom', n: 'Bathroom', wm: 1.83, dm: 1.52, sz: 'xs', p: 1, s: 2, from: 24, to: 34 },
      { i: 3, t: 'bedroom', n: 'Bedroom 2', wm: 3.05, dm: 3.05, sz: 'm', p: 1, s: 1, from: 48, to: 54.7 },
    ],
    tx: 'Bedroom 1 10x12 ft, hall 15x12 ft, bathroom 6x5 ft, bedroom 2 10x10 ft.',
    note: '4 rooms connected via Hall hub.',
  });
  assert.equal(layout.rooms.length, 4);
  assert.equal(layout.rooms[0].measured, true);
  assert.equal(layout.rooms[0].width, 3.05);
  assert.equal(layout.rooms[2].type, 'bathroom');
  assert.equal(layout.rooms[2].parent, 1, 'bathroom connects to Hall');
  assert.equal(layout.rooms[3].parent, 1, 'bedroom 2 connects to Hall');
  assert.ok(layout.transcript.includes('bathroom'));
  const built = layout.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] }));
  assert.ok(buildProject(built));
  // Out-of-range hallucinated dimensions fall back to room-type default with measured=false.
  const clamped = expandLayoutReply({ rooms: [{ i: 0, t: 'bathroom', wm: 500, dm: 0.1, sz: 'xs', p: -1, s: 1 }] });
  assert.equal(clamped.rooms[0].measured, false);
  assert.ok(clamped.rooms[0].width < 3);

  // Server service passes inline audio part to Gemini and keys cache by audio content.
  const dir = await temp(t); let sawAudio = false;
  const eng = createVideoEngine({
    dataDir: dir, env: { GEMINI_API_KEY: 'test' },
    extractTextFn: (d) => d.output_text,
    callGemini: async (body) => {
      sawAudio = body.input.some((p) => p.type === 'audio' && p.mime_type === 'audio/wav');
      return { status: 200, data: { usage: { total_tokens: 1200 }, output_text: JSON.stringify({
        rooms: [
          { i: 0, t: 'bedroom', n: 'Bedroom 1', wm: 3.05, dm: 3.66, sz: 'm', p: -1, s: 1 },
          { i: 1, t: 'living', n: 'Hall', sz: 'l', p: 0, s: 1 },
          { i: 2, t: 'bathroom', n: 'Bathroom', sz: 'xs', p: 1, s: 2 },
          { i: 3, t: 'bedroom', n: 'Bedroom 2', sz: 'm', p: 1, s: 1 },
        ],
        tx: 'Heard 4 rooms.',
      }) } };
    },
  });
  const got = await eng.analyzeLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', audio: { data: wav.base64, mimeType: 'audio/wav' }, meta: { durationSec: 54.7 } });
  assert.equal(sawAudio, true, 'must pass inline audio to Gemini');
  assert.equal(got.layout.rooms.length, 4);
});

test('layout prefers stronger model with medium thinking and falls back to flash-lite medium', async (t) => {
  const seen = [];
  const eng = createVideoEngine({
    dataDir: await temp(t),
    env: { GEMINI_API_KEY: 'test', AI_VIDEO_MODEL: 'gemini-3.5-flash-lite', GEMINI_BACKUP: 'gemini-3.8-flash', GEMINI_MODEL: 'gemini-helium' },
    extractTextFn: (d) => d.output_text,
    callGemini: async (body) => {
      seen.push([body.model, body.generation_config.thinking_level]);
      if (body.model === 'gemini-3.8-flash' || body.model === 'gemini-helium') return { status: 503, data: null, error: 'busy' };
      return { status: 200, data: { usage: { total_tokens: 900 }, output_text: JSON.stringify({ rooms: [{ i: 0, t: 'living', n: 'Hall', sz: 'l', p: -1, s: 1 }, { i: 1, t: 'bathroom', n: 'Bathroom', sz: 'xs', p: 0, s: 1 }] }) } };
    },
  });
  const res = await eng.analyzeLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', meta: { durationSec: 20 } });
  assert.equal(res.source, 'ai');
  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
  assert.deepEqual(seen, [['gemini-3.8-flash', 'medium'], ['gemini-helium', 'medium'], ['gemini-3.5-flash-lite', 'medium']]);
});

test('windows on shared interior walls remap to free outer walls and duplicate interior doors drop', () => {
  const layout = expandLayoutReply({
    rooms: [
      { i: 0, t: 'living', n: 'Hall', sz: 'm', p: -1, s: 1, o: [{ k: 'door', s: 2, p: 0.5 }, { k: 'window', s: 0, p: 0.5 }] },
      // Attached on Hall's bottom (side 2) -> Bathroom's top (side 0) is shared with Hall!
      { i: 1, t: 'bathroom', n: 'Bathroom', sz: 'm', p: 0, s: 2, o: [{ k: 'window', s: 0, p: 0.5 }, { k: 'door', s: 0, p: 0.5 }] },
    ],
  });
  // Hall's window on side 0 stays; Bathroom's shared-wall window moves to side 2 (outer wall); duplicate door dropped!
  assert.deepEqual(layout.rooms[0].tags.map((t) => [t.type, t.side]), [['door', 2], ['window', 0]].filter(([type, side]) => !(type === 'door' && side === 2)));
  assert.equal(layout.rooms[1].tags.length, 1);
  assert.equal(layout.rooms[1].tags[0].type, 'window');
  assert.equal(layout.rooms[1].tags[0].side, 2);
});

test('Pass 1 preserves genuine L-shapes and dedupes close windows on the same wall', () => {
  const layout = expandLayoutReply({
    rooms: [
      { i: 0, t: 'bedroom', n: 'Bedroom 1', wm: 4.88, dm: 4.88, sz: 'xl', p: -1, s: 1, o: [{ k: 'window', s: 0, p: 0.5 }] },
      { i: 1, t: 'hallway', n: 'Hall', wm: 3.05, dm: 3.05, sz: 'm', p: 0, s: 2 },
      { i: 2, t: 'bedroom', n: 'Bedroom 2', wm: 4.88, dm: 4.88, sz: 'xl', p: 1, s: 1, o: [{ k: 'window', s: 0, p: 0.4 }, { k: 'window', s: 0, p: 0.7 }] },
      { i: 3, t: 'bathroom', n: 'Bathroom', wm: 3.05, dm: 3.05, sz: 'm', p: 1, s: 2, o: [{ k: 'window', s: 2, p: 0.5 }] },
    ],
  });
  // No hardcoded override: Pass 1 keeps the shape it returned (Pass 2 decides T vs L dynamically!).
  assert.equal(layout.rooms[1].side, 2);
  assert.equal(layout.rooms[2].parent, 1);
  assert.equal(layout.rooms[3].parent, 1);
  // Close windows on Bedroom 2's top wall dedupe to 1 clean window.
  assert.equal(layout.rooms[2].tags.filter((t) => t.type === 'window' && t.side === 0).length, 1);
  // Bathroom keeps its bottom outer window.
  assert.equal(layout.rooms[3].tags[0].side, 2);
  const built = layout.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] }));
  assert.ok(buildProject(built));
});

test('Pass 2 orientation turtle math converts straight/left/right turns without mirroring and caches orientLayout', async (t) => {
  const base = [
    { index: 0, type: 'bedroom', name: 'Bedroom 1', width: 4.88, depth: 4.88, parent: -1, side: 1, tags: [] },
    { index: 1, type: 'hallway', name: 'Hall', width: 3.05, depth: 3.05, parent: 0, side: 2, tags: [] },
    { index: 2, type: 'bedroom', name: 'Bedroom 2', width: 4.88, depth: 4.88, parent: 1, side: 2, tags: [] },
    { index: 3, type: 'bathroom', name: 'Bathroom', width: 3.05, depth: 3.05, parent: 1, side: 1, tags: [] },
  ];
  const applied = applyOrientationReply(base, {
    links: [
      { i: 1, from: 0, turn: 'straight', pass: false }, // East (1)
      { i: 2, from: 1, turn: 'straight', pass: false }, // East (1) — opposite Bedroom 1!
      { i: 3, from: 1, turn: 'left', pass: false },     // North/Top (0) — left of walking path!
    ],
    rooms: [
      { i: 0, facing: 1, o: [{ k: 'window', side: 0, p: 0.5 }] },
      { i: 2, facing: 1, o: [{ k: 'window', side: 2, p: 0.5 }] },
      // Window accidentally placed on shared bottom wall (side 2) -> remapped to outer top wall (side 0)!
      { i: 3, facing: 0, o: [{ k: 'window', side: 2, p: 0.5 }] },
    ],
    orientNote: 'Bedroom 1 straight through Hall to Bedroom 2, Bathroom on the left.',
  });
  assert.equal(applied.rooms[1].side, 1);
  assert.equal(applied.rooms[2].side, 1);
  assert.equal(applied.rooms[3].side, 0);
  assert.equal(applied.rooms[3].tags[0].side, 0, 'bathroom window stays on outer top wall');
  assert.ok(applied.orientNote.includes('left'));

  const dir = await temp(t); let calls = 0;
  const eng = createVideoEngine({
    dataDir: dir, env: { GEMINI_API_KEY: 'test' },
    extractTextFn: (d) => d.output_text,
    callGemini: async () => {
      calls++;
      return { status: 200, data: { usage: { total_tokens: 480 }, output_text: JSON.stringify({
        links: [{ i: 1, from: 0, turn: 'straight', pass: false }, { i: 2, from: 1, turn: 'straight', pass: false }, { i: 3, from: 1, turn: 'right', pass: false }],
        orientNote: 'Straight line bedrooms, bath on right.',
      }) } };
    },
  });
  const first = await eng.orientLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', rooms: base });
  assert.equal(first.source, 'ai');
  assert.equal(first.rooms[3].side, 2, 'right of East is South/bottom (2)');
  const second = await eng.orientLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', rooms: base });
  assert.equal(second.source, 'cache');
  assert.equal(calls, 1);
});

test('orientLayout forwards verbatim voice transcript to Gemini and keys cache on it', async (t) => {
  const dir = await temp(t); const seen = [];
  const base = [
    { index: 0, type: 'bedroom', name: 'Master Bedroom', width: 4.88, depth: 4.88, parent: -1, side: 1, tags: [] },
    { index: 1, type: 'hallway', name: 'Hall', width: 3.05, depth: 4.88, parent: 0, side: 1, tags: [] },
    { index: 2, type: 'bathroom', name: 'Bathroom', width: 3.05, depth: 3.05, parent: 1, side: 0, tags: [] },
    { index: 3, type: 'bedroom', name: 'Bedroom 2', width: 3.05, depth: 4.88, parent: 1, side: 1, tags: [] },
  ];
  const eng = createVideoEngine({
    dataDir: dir, env: { GEMINI_API_KEY: 'test' },
    extractTextFn: (d) => d.output_text,
    callGemini: async (body) => {
      seen.push(body);
      return { status: 200, data: { usage: { total_tokens: 520 }, output_text: JSON.stringify({
        links: [
          { i: 1, exitCheck: 'Out of Master Bedroom into Hall.', transcriptCheck: 'hall next', sightlineCheck: 'straight', from: 0, turn: 'straight', pass: false },
          { i: 2, exitCheck: 'From Hall into Bathroom.', transcriptCheck: 'to the left bathroom', sightlineCheck: 'left wall', from: 1, turn: 'left', pass: false },
          { i: 3, exitCheck: 'Back in Hall into Bedroom 2.', transcriptCheck: 'opposite to bedroom one is bedroom two', sightlineCheck: 'opposite wall', from: 1, turn: 'straight', pass: false },
        ],
        orientNote: 'Master Bedroom straight through Hall to Bedroom 2, Bathroom on the left.',
      }) } };
    },
  });
  const tx = 'To the left of the bedroom we have a bathroom. Opposite to the bedroom one we have another bedroom two.';
  const res = await eng.orientLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', rooms: base, transcript: tx });
  assert.equal(res.source, 'ai');
  assert.equal(seen.length, 1);
  assert.ok(seen[0].input[1].text.includes('Opposite to the bedroom one'), 'transcript must be forwarded to Pass 2');
  assert.equal(res.rooms[1].side, 1, 'Hall straight ahead');
  assert.equal(res.rooms[2].side, 0, 'Bathroom to the left (top)');
  assert.equal(res.rooms[3].side, 1, 'Bedroom 2 opposite Master Bedroom (right)');
  // Different transcript must NOT collide in cache
  const res2 = await eng.orientLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', rooms: base, transcript: 'Different narration.' });
  assert.equal(res2.source, 'ai');
  assert.equal(seen.length, 2);
});

test('expandLayoutReply deterministically converts spoken feet to metres without double-converting metres', () => {
  // 1) Raw feet values returned without `u` field (like the 16x16 / 10x16 / 10x10 walkthrough)
  const rawFt = expandLayoutReply({
    tx: '16 by 16 master bedroom. Hall 10 by 16. Bathroom 10 by 10. Bedroom 2 10 by 16.',
    rooms: [
      { i: 0, t: 'bedroom', n: 'Master Bedroom', wm: 16, dm: 16, sz: 'xl', p: -1, s: 1 },
      { i: 1, t: 'hallway', n: 'Hall', wm: 10, dm: 16, sz: 'l', p: 0, s: 2 },
      { i: 2, t: 'bathroom', n: 'Bathroom', wm: 10, dm: 10, sz: 'm', p: 1, s: 1 },
      { i: 3, t: 'bedroom', n: 'Bedroom 2', wm: 10, dm: 16, sz: 'l', p: 1, s: 2 },
    ],
  });
  assert.deepEqual(rawFt.rooms.map((r) => [r.width, r.depth, r.measured]), [
    [4.88, 4.88, true],
    [3.05, 4.88, true],
    [3.05, 3.05, true],
    [3.05, 4.88, true],
  ]);

  // 2) Explicit u: 'ft' with raw feet converts cleanly
  const explicitFt = expandLayoutReply({
    u: 'ft',
    tx: '12 by 14 bedroom and 8 by 6 bathroom',
    rooms: [
      { i: 0, t: 'bedroom', n: 'Bedroom', wm: 12, dm: 14, sz: 'l', p: -1, s: 1 },
      { i: 1, t: 'bathroom', n: 'Bathroom', wm: 8, dm: 6, sz: 's', p: 0, s: 1 },
    ],
  });
  assert.deepEqual(explicitFt.rooms.map((r) => [r.width, r.depth]), [[3.66, 4.27], [2.44, 1.83]]);

  // 3) Explicit u: 'ft' with already-converted metre numbers must NOT double-convert
  const alreadyMeters = expandLayoutReply({
    u: 'ft',
    tx: '16 by 16 feet bedroom and 10 by 10 feet bathroom',
    rooms: [
      { i: 0, t: 'bedroom', n: 'Bedroom', wm: 4.88, dm: 4.88, sz: 'l', p: -1, s: 1 },
      { i: 1, t: 'bathroom', n: 'Bathroom', wm: 3.05, dm: 3.05, sz: 's', p: 0, s: 1 },
    ],
  });
  assert.deepEqual(alreadyMeters.rooms.map((r) => [r.width, r.depth]), [[4.88, 4.88], [3.05, 3.05]]);

  // 4) Genuine metre values with "metres" in transcript stay untouched
  const realMeters = expandLayoutReply({
    u: 'm',
    tx: '8 by 10 metres living hall',
    rooms: [
      { i: 0, t: 'living', n: 'Hall', wm: 8, dm: 10, sz: 'xl', p: -1, s: 1 },
    ],
  });
  assert.deepEqual(realMeters.rooms.map((r) => [r.width, r.depth]), [[8, 10]]);
});

test('applyOrientationReply keeps solid dividing walls for enclosed rooms and preserves open-plan archways', () => {
  const base = [
    { index: 0, type: 'bedroom', name: 'Master Bedroom', width: 4.88, depth: 4.88, parent: -1, side: 1, passage: false, tags: [] },
    { index: 1, type: 'hallway', name: 'Hall', width: 3.05, depth: 4.88, parent: 0, side: 1, passage: false, tags: [] },
    { index: 2, type: 'living', name: 'Living', width: 4.2, depth: 3.6, parent: 1, side: 1, passage: false, tags: [] },
    { index: 3, type: 'dining', name: 'Dining', width: 3.6, depth: 3.2, parent: 2, side: 1, passage: true, tags: [] },
  ];
  const out = applyOrientationReply(base, {
    links: [
      { i: 1, exitCheck: 'Steps through doorway into hall.', transcriptCheck: 'none', sightlineCheck: 'straight', from: 0, turn: 'straight', pass: true },
      { i: 2, exitCheck: 'Walks through open archway into living.', transcriptCheck: 'none', sightlineCheck: 'straight', from: 1, turn: 'straight', pass: true },
      { i: 3, exitCheck: 'Open transition into dining.', transcriptCheck: 'none', sightlineCheck: 'straight', from: 2, turn: 'straight', pass: true },
    ],
  });
  assert.equal(out.rooms[1].passage, false, 'bedroom↔hall must keep its solid wall and door');
  assert.equal(out.rooms[2].passage, true, 'hall↔living open archway stays open');
  assert.equal(out.rooms[3].passage, true, 'living↔dining open archway stays open');
});

test('multi-storey layout stacks upper floors via side=4, handles upstairs-first filming, and keeps floors separate in Pass 2', async (t) => {
  // 1) Normal ground-first 2-storey walkthrough (with sparse floor index 0 -> 2 normalized to 0 -> 1)
  const twoFloor = expandLayoutReply({
    u: 'ft',
    tx: 'Ground floor hall 16 by 12 with stairs, kitchen 10 by 10. Upstairs landing 10 by 8, bedroom 14 by 12, bathroom 8 by 6.',
    rooms: [
      { i: 0, fl: 0, stair: true, t: 'living', n: 'Hall', wm: 16, dm: 12, sz: 'l', p: -1, s: 1 },
      { i: 1, fl: 0, t: 'kitchen', n: 'Kitchen', wm: 10, dm: 10, sz: 's', p: 0, s: 1 },
      { i: 2, fl: 2, stair: true, t: 'hallway', n: 'Landing', wm: 10, dm: 8, sz: 's', p: 0, s: 4, o: [{ k: 'window', s: 2, p: 0.5 }] },
      { i: 3, fl: 2, t: 'bedroom', n: 'Upstairs Bedroom', wm: 14, dm: 12, sz: 'l', p: 2, s: 1 },
      { i: 4, fl: 2, t: 'bathroom', n: 'Upstairs Bath', wm: 8, dm: 6, sz: 'xs', p: 2, s: 0 },
    ],
  });
  assert.equal(twoFloor.rooms[0].floorLevel, 0);
  assert.equal(twoFloor.rooms[2].floorLevel, 1, 'sparse floor 2 normalizes to floorLevel 1');
  assert.equal(twoFloor.rooms[2].parent, 0, 'upper floor stacks onto ground stair room');
  assert.equal(twoFloor.rooms[2].side, 4, 'first room on upper floor uses side=4');
  assert.equal(twoFloor.rooms[3].parent, 2);
  assert.equal(twoFloor.rooms[4].parent, 2);
  assert.ok(twoFloor.rooms[3].side < 4 && twoFloor.rooms[4].side < 4);
  const proj = buildProject(twoFloor.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  assert.equal(proj.floors.length, 2, 'buildProject produces 2 stacked floors');
  assert.ok(proj.floors[1].plan.align, 'upper floor has alignment anchor');

  // 2) Pass 2 must preserve side=4, ignore cross-floor links, and forward fl/stair to Gemini
  const oriented = applyOrientationReply(twoFloor.rooms, {
    links: [
      { i: 1, exitCheck: 'hall to kitchen', transcriptCheck: 'kitchen right', sightlineCheck: 'right', from: 0, turn: 'right', pass: false },
      { i: 2, exitCheck: 'up stairs', transcriptCheck: 'upstairs', sightlineCheck: 'floor above', from: 0, turn: 'left', pass: false },
      { i: 3, exitCheck: 'from landing', transcriptCheck: 'bedroom straight', sightlineCheck: 'straight', from: 2, turn: 'straight', pass: false },
      // Cross-floor bogus link (from: 0 on ground floor!) must be ignored for floor 1 room 4
      { i: 4, exitCheck: 'from landing', transcriptCheck: 'bath left', sightlineCheck: 'left', from: 0, turn: 'right', pass: false },
    ],
  });
  assert.equal(oriented.rooms[2].side, 4, 'side=4 floor transition preserved');
  assert.equal(oriented.rooms[1].side, 2, 'ground floor kitchen turned right (South/2)');
  assert.equal(oriented.rooms[3].side, 1, 'upper floor heading reset East, straight = 1');
  assert.equal(oriented.rooms[4].parent, 2, 'cross-floor parent rejected');

  const dir = await temp(t); let sent = null;
  const eng = createVideoEngine({
    dataDir: dir, env: { GEMINI_API_KEY: 'test' },
    extractTextFn: (d) => d.output_text,
    callGemini: async (body) => {
      sent = JSON.parse(body.input[1].text);
      return { status: 200, data: { usage: { total_tokens: 400 }, output_text: JSON.stringify({
        links: [
          { i: 1, exitCheck: 'hall', transcriptCheck: 'none', sightlineCheck: 'right', from: 0, turn: 'right', pass: false },
          { i: 2, exitCheck: 'stairs', transcriptCheck: 'upstairs', sightlineCheck: 'above', from: 0, turn: 'straight', pass: false },
          { i: 3, exitCheck: 'landing', transcriptCheck: 'none', sightlineCheck: 'straight', from: 2, turn: 'straight', pass: false },
          { i: 4, exitCheck: 'landing', transcriptCheck: 'none', sightlineCheck: 'left', from: 2, turn: 'left', pass: false },
        ],
      }) } };
    },
  });
  const res = await eng.orientLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', rooms: twoFloor.rooms });
  assert.equal(res.source, 'ai');
  assert.equal(sent.rooms[2].fl, 1, 'orientLayout forwards fl to Gemini');
  assert.equal(sent.rooms[0].stair, true, 'orientLayout forwards stair flag to Gemini');

  // 3) Upstairs-first filming gets reordered so Floor 0 comes first and Floor 1 stacks cleanly
  const upstairsFirst = expandLayoutReply({
    rooms: [
      { i: 0, fl: 1, stair: true, t: 'bedroom', n: 'Upstairs Bed', sz: 'm', p: -1, s: 1 },
      { i: 1, fl: 0, stair: true, t: 'living', n: 'Downstairs Hall', sz: 'l', p: 0, s: 1 },
      { i: 2, fl: 0, t: 'kitchen', n: 'Kitchen', sz: 's', p: 1, s: 1 },
    ],
  });
  assert.deepEqual(upstairsFirst.rooms.map((r) => [r.name, r.floorLevel, r.parent, r.side]), [
    ['Downstairs Hall', 0, -1, 1],
    ['Kitchen', 0, 0, 1],
    ['Upstairs Bed', 1, 0, 4],
  ]);
  const proj2 = buildProject(upstairsFirst.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  assert.equal(proj2.floors.length, 2);
});

test('service skips daily-quota 429 models temporarily and recovers on 503 retry', async (t) => {
  const dir = await temp(t);
  const tried = [];
  let liteTries = 0;
  const eng = createVideoEngine({
    dataDir: dir,
    env: { GEMINI_API_KEY: 'test', AI_LAYOUT_MODEL: 'gemini-3.8-flash' },
    extractTextFn: (d) => d.output_text,
    callGemini: async (body) => {
      tried.push(body.model);
      if (body.model === 'gemini-3.8-flash') return { status: 429, data: null, error: 'limit: 20 requests per day on Free Tier' };
      if (++liteTries === 1) return { status: 503, data: null, error: 'high demand' };
      return { status: 200, data: { usage: { total_tokens: 300 }, output_text: JSON.stringify({
        stairCheck: 'stairs at 45s', floors: 2,
        rooms: [
          { i: 0, fl: 0, stair: true, t: 'living', n: 'Hall', from: 0, to: 40, sz: 'l', p: -1, s: 1 },
          { i: 1, fl: 1, stair: true, t: 'bedroom', n: 'Bedroom', from: 45, to: 80, sz: 'm', p: 0, s: 4 },
        ],
      }) } };
    },
  });
  const r1 = await eng.analyzeLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', meta: { durationSec: 80 } });
  assert.equal(r1.source, 'ai');
  assert.equal(r1.layout.rooms[1].side, 4);
  assert.deepEqual(tried, ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
  tried.length = 0;
  const r2 = await eng.analyzeLayout({ hash: 'cd'.repeat(32), image: 'BBBB', mimeType: 'image/jpeg', meta: { durationSec: 80 } });
  assert.equal(r2.source, 'ai');
  assert.deepEqual(tried, ['gemini-3.5-flash-lite'], 'daily-quota model skipped on next call');
});

test('spoken sizes in transcript fill omitted wm/dm and overhanging upper floors center cleanly on Floor 1', async () => {
  const layout = expandLayoutReply({
    stairCheck: 'stairs at 45s', floors: 2,
    tx: 'Living 20 by 21. Dining 10 by 10. Kitchen 10 by 8. Bathroom 10 by 10. Bedroom 16 by 16. Hall 10 by 16. Bedroom 10 by 10.',
    rooms: [
      { i: 0, fl: 0, stair: false, t: 'living', n: 'Living', from: 0, to: 19, sz: 'l', p: -1, s: 1 },
      { i: 1, fl: 0, stair: false, t: 'dining', n: 'Dining', from: 19, to: 30, sz: 'm', p: 0, s: 1 },
      { i: 2, fl: 0, stair: false, t: 'kitchen', n: 'Kitchen', from: 30, to: 43, sz: 'm', p: 1, s: 1 },
      { i: 3, fl: 0, stair: true, t: 'hallway', n: 'Stair Hall', from: 43, to: 50, sz: 's', p: 0, s: 2 },
      { i: 4, fl: 1, stair: true, t: 'bathroom', n: 'Bathroom', from: 50, to: 111, sz: 'm', p: 3, s: 4 },
      { i: 5, fl: 1, stair: false, t: 'bedroom', n: 'Bedroom 1', from: 111, to: 121, sz: 'xl', p: 4, s: 1 },
      { i: 6, fl: 1, stair: false, t: 'hallway', n: 'Upper Hall', from: 121, to: 130, sz: 'm', p: 4, s: 2 },
      { i: 7, fl: 1, stair: false, t: 'bedroom', n: 'Bedroom 2', from: 130, to: 139, sz: 'm', p: 6, s: 3 },
    ],
  });
  assert.deepEqual(layout.rooms.map((r) => [r.name, r.width, r.depth, r.measured]), [
    ['Living', 6.1, 6.4, true],
    ['Dining', 3.05, 3.05, true],
    ['Kitchen', 3.05, 2.44, true],
    ['Stair Hall', 3, 2.6, false],
    ['Bathroom', 3.05, 3.05, true],
    ['Bedroom 1', 4.88, 4.88, true],
    ['Upper Hall', 3.05, 4.88, true],
    ['Bedroom 2', 3.05, 3.05, true],
  ]);
  const proj = buildProject(layout.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  const [f0, f1] = proj.floors.map((f) => f.plan);
  // Confirm Floor 2 lies completely inside Floor 1's footprint in stacked 3D world coordinates.
  const { stack } = await import('../public/js/building.js');
  const [L0, L1] = stack([f0, f1]);
  const b0x1 = Math.min(...L0.geo.walls.flatMap((w) => [w.x1, w.x2])), b0x2 = Math.max(...L0.geo.walls.flatMap((w) => [w.x1, w.x2]));
  const b0z1 = Math.min(...L0.geo.walls.flatMap((w) => [w.z1, w.z2])), b0z2 = Math.max(...L0.geo.walls.flatMap((w) => [w.z1, w.z2]));
  const b1x1 = Math.min(...L1.geo.walls.flatMap((w) => [w.x1 + L1.off.x, w.x2 + L1.off.x])), b1x2 = Math.max(...L1.geo.walls.flatMap((w) => [w.x1 + L1.off.x, w.x2 + L1.off.x]));
  const b1z1 = Math.min(...L1.geo.walls.flatMap((w) => [w.z1 + L1.off.z, w.z2 + L1.off.z])), b1z2 = Math.max(...L1.geo.walls.flatMap((w) => [w.z1 + L1.off.z, w.z2 + L1.off.z]));
  assert.ok(b1x1 >= b0x1 && b1x2 <= b0x2 && b1z1 >= b0z1 && b1z2 <= b0z2, 'Floor 2 sits cleanly inside Floor 1');
  // Multi-storey video projects with hasStairs: true auto-place a climbable staircase and cut a Floor 2 stairwell well.
  assert.equal(f0.stairs.length, 1, 'auto-placed staircase on Floor 1');
  assert.equal(L0.runs.length, 1, 'Floor 1 has 1 climbable stair run');
  assert.ok(L0.runs[0].climbs, 'stair run climbs to Floor 2');
  assert.ok(L1.wells.length > 0, 'Floor 2 cuts a stairwell opening above the stairs');
});

test('U-shaped staircase mirrors to Floor 2 as down:true without double-drawing and aligns non-overhanging axis flush', async () => {
  const layout = expandLayoutReply({
    stairCheck: 'U-shaped stairs between dining and first floor hall', floors: 2,
    tx: 'Hall 20 by 21. Dining 10 by 10. Kitchen 8 by 10. First Floor Hall 10 by 16. Master Bedroom 16 by 16.',
    rooms: [
      { i: 0, fl: 0, stair: false, t: 'living', n: 'Hall', from: 0, to: 15, sz: 'xl', p: -1, s: 1 },
      { i: 1, fl: 0, stair: true, stairShape: 'u', t: 'dining', n: 'Staircase/Dining', from: 15, to: 30, sz: 'm', p: 0, s: 0 },
      { i: 2, fl: 0, stair: false, t: 'kitchen', n: 'Kitchen', from: 30, to: 42, sz: 's', p: 1, s: 0 },
      { i: 3, fl: 1, stair: true, stairShape: 'u', t: 'hallway', n: 'First Floor Hall', from: 42, to: 55, sz: 'l', p: 1, s: 4 },
      { i: 4, fl: 1, stair: false, t: 'bedroom', n: 'Master Bedroom', from: 55, to: 70, sz: 'xl', p: 3, s: 0 },
    ],
  });
  assert.equal(layout.rooms[1].stairShape, 'u');
  const proj = buildProject(layout.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  const [f0, f1] = proj.floors.map((f) => f.plan);
  assert.equal(f0.stairs.length, 2, 'U-shaped stair creates 2 flights on Floor 1');
  assert.equal(f1.stairs.length, 2, 'matching stair symbol mirrored to Floor 2');
  assert.ok(f1.stairs.every((s) => s.down === true), 'Floor 2 mirror marked down:true');
  const { stack } = await import('../public/js/building.js');
  const [L0, L1] = stack([f0, f1]);
  assert.equal(L0.runs.length, 1, '2 flights join into 1 U-shaped stair run');
  assert.equal(L1.runs.length, 0, 'Floor 2 mirror does not double-draw in 3D');
  assert.ok(L1.wells.length > 0, 'Floor 2 has stairwell cutout');
  const f0Left = Math.min(...L0.geo.walls.flatMap((w) => [w.x1, w.x2]));
  const f1Left = Math.min(...L1.geo.walls.flatMap((w) => [w.x1 + L1.off.x, w.x2 + L1.off.x]));
  assert.ok(Math.abs(f0Left - f1Left) < 0.01, 'shared left outer wall aligns flush between Floor 1 and Floor 2');
});

test('spoken stair shape in audio (U-shaped / L-shaped / straight) deterministically drives staircase geometry', () => {
  // Audio says "U-shaped staircase" even when Gemini defaults stairShape to "straight"
  const uLayout = expandLayoutReply({
    tx: 'Hall 20 by 21, dining with a U-shaped staircase going up to first floor hall.',
    rooms: [
      { i: 0, fl: 0, stair: false, t: 'living', n: 'Hall', sz: 'xl', p: -1, s: 1 },
      { i: 1, fl: 0, stair: true, stairShape: 'straight', t: 'dining', n: 'Dining', sz: 'm', p: 0, s: 0 },
      { i: 2, fl: 1, stair: true, t: 'hallway', n: 'First Floor Hall', sz: 'l', p: 1, s: 4 },
    ],
  });
  assert.equal(uLayout.rooms[1].stairShape, 'u');
  assert.equal(uLayout.rooms[2].stairShape, 'u');
  const uProj = buildProject(uLayout.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  assert.equal(uProj.floors[0].plan.stairs.length, 2, 'spoken U-shape builds 2-flight U staircase');

  // Audio says "L shape stairs"
  const lLayout = expandLayoutReply({
    tx: 'Here we have L shape stairs going upstairs.',
    rooms: [
      { i: 0, fl: 0, stair: true, t: 'living', n: 'Hall', sz: 'l', p: -1, s: 1 },
      { i: 1, fl: 1, stair: true, t: 'hallway', n: 'Landing', sz: 'm', p: 0, s: 4 },
    ],
  });
  assert.equal(lLayout.rooms[0].stairShape, 'l');

  // Silent video keeps Gemini's stairShape untouched
  const silentLayout = expandLayoutReply({
    tx: '',
    rooms: [
      { i: 0, fl: 0, stair: true, stairShape: 'l', t: 'living', n: 'Hall', sz: 'l', p: -1, s: 1 },
      { i: 1, fl: 1, stair: true, stairShape: 'l', t: 'hallway', n: 'Landing', sz: 'm', p: 0, s: 4 },
    ],
  });
  assert.equal(silentLayout.rooms[0].stairShape, 'l');
});

test('sizes that were said stay as said: not swapped, not left out, not on another room', () => {
  const sizes = (tx, rooms, u) => expandLayoutReply({ tx, u, rooms: rooms.map(([t, n, wm, dm], i) => ({ i, t, n, wm, dm, sz: 'm', p: i - 1, s: 1 })) }).rooms.map((r) => [r.name, Math.round(r.width / 0.03048) / 10, Math.round(r.depth / 0.03048) / 10]);
  assert.deepEqual(sizes('Bedroom 10 by 16 and living room 16 by 16.', [['bedroom', 'Bedroom', 4.88, 3.05], ['living', 'Living room', 4.88, 4.88]], 'ft'), [['Bedroom', 10, 16], ['Living room', 16, 16]]);
  assert.deepEqual(sizes('Master bedroom 10 by 16. Bedroom two 10 feet by 12 feet.', [['bedroom', 'Bedroom 2', 10, 16], ['bedroom', 'Master bedroom']], 'ft'), [['Bedroom 2', 10, 12], ['Master bedroom', 10, 16]]);
  assert.deepEqual(sizes('10 by 16 bedroom, 5 by 8 bathroom.', [['bathroom', 'Bathroom'], ['bedroom', 'Bedroom']]), [['Bathroom', 5, 8], ['Bedroom', 10, 16]]);
});
test('Node and Python give the same home for the same answer', async () => {
  // test/test_run.py reads the same file.
  for (const c of JSON.parse(await readFile(new URL('./bank/video-layout.json', import.meta.url), 'utf8'))) {
    const l = expandLayoutReply(c.a, c.count); assert.deepEqual(JSON.parse(JSON.stringify(l)), c.l);
    if (c.t) assert.deepEqual(JSON.parse(JSON.stringify(applyOrientationReply(l.rooms, c.q))), c.t);
  }
});
test('orientation: a remembered answer keeps the room sizes of this request, and odd rooms are refused', async (t) => {
  let calls = 0; const eng = createVideoEngine({ dataDir: await temp(t), env: { GEMINI_API_KEY: 'test' }, extractTextFn: (d) => d.output_text, callGemini: async () => (calls++, { status: 200, data: { output_text: JSON.stringify({ links: [{ i: 1, exitCheck: 'door', from: 0, turn: 'left' }] }) } }) });
  const ask = (width) => eng.orientLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', rooms: [{ name: 'Hall', type: 'hallway', width: 3, depth: 3, parent: -1, side: 1, tags: [] }, { name: 'Bedroom', type: 'bedroom', width, depth: 4.88, parent: 0, side: 1, tags: [] }] });
  assert.equal((await ask(3.05)).rooms[1].side, 0); const again = await ask(4); assert.deepEqual([again.source, again.rooms[1].width, calls], ['cache', 4, 1]);
  await assert.rejects(eng.orientLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', rooms: [{}, { parent: 5 }] }), { status: 400 });
});
test('a room on the left is left on the plan, and its size is not turned', () => {
  const home = [{ name: 'Hall', type: 'hallway', width: 4.88, depth: 4.27, parent: -1, side: 1, tags: [] }, ...['left', 'straight', 'right'].map((name) => ({ name, type: 'bedroom', width: 3.05, depth: 4.88, parent: 0, side: 1, tags: [{ type: 'window', side: 0, fraction: 0.5 }] })), { name: 'up', type: 'bedroom', width: 3, depth: 3, parent: 0, side: 4, tags: [] }];
  const { rooms } = applyOrientationReply(home, { links: ['left', 'straight', 'right'].map((turn, i) => ({ i: i + 1, from: 0, turn, exitCheck: 'door' })) }), up = enterFromBelow(rooms);
  assert.deepEqual(up.slice(1).map((r) => [r.name, r.side]), [['left', 3], ['straight', 0], ['right', 1], ['up', 4]]); assert.deepEqual([up[1].width, up[1].depth], [3.05, 4.88]); assert.equal(up[2].tags[0].side, (rooms[2].tags[0].side + 3) % 4);
});
test('stairs of a filmed home can be climbed on every floor and do not stand in front of a door', () => {
  const V = { height: 2.7, cameraHeight: 1.45, fov: 58, offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }], tags: [], type: 'bedroom', hasStairs: true };
  for (const stairShape of ['straight', 'l', 'u']) for (const [w, d] of [[4.9, 6.1], [6, 3.6], [4, 4]]) for (const beds of [[3], [0, 1], [1, 2, 3], [0, 2]]) {
    const home = [0, 1, 2].flatMap((f) => { const hub = f * (beds.length + 1), side = (s) => ({ ...V, hasStairs: false, name: `Bedroom ${s}`, width: 3.05, depth: 3.66, parent: hub, side: s }); return [{ ...V, stairShape, name: `Hall ${f}`, type: 'hallway', width: w, depth: d, parent: f ? hub - beds.length - 1 : -1, side: f ? 4 : 1 }, ...beds.map(side)]; });
    const levels = stack(buildProject(home).floors.map((f) => f.plan)), name = `${stairShape} ${w}x${d} ${beds}`;
    assert.equal(levels.length, 3); assert.equal(stairFault(levels, 0), null, name); assert.equal(stairFault(levels, 1), null, name);
  }
});
test('spoken "opposite to that bedroom" places rooms 180 degrees apart and perpendicular upper floors auto-rotate to fit Floor 1', () => {
  const base = expandLayoutReply({
    u: 'ft',
    tx: 'Hall 20 by 21 with a U-shaped staircase. Dining 10 by 10. Kitchen 8 by 10. Upstairs hall 10 by 16. To the left side we have a bedroom of 16 by 16, master bedroom. Opposite to that bedroom we have another bedroom of 10 by 16.',
    rooms: [
      { i: 0, fl: 0, stair: true, stairShape: 'u', t: 'living', n: 'Hall', wm: 20, dm: 21, sz: 'xl', p: -1, s: 1 },
      { i: 1, fl: 0, stair: false, t: 'dining', n: 'Dining', wm: 10, dm: 10, sz: 'm', p: 0, s: 1 },
      { i: 2, fl: 0, stair: false, t: 'kitchen', n: 'Kitchen', wm: 8, dm: 10, sz: 's', p: 1, s: 1 },
      { i: 3, fl: 1, stair: true, stairShape: 'u', t: 'hallway', n: 'Upper Hall', wm: 10, dm: 16, sz: 'l', p: 0, s: 4 },
      { i: 4, fl: 1, stair: false, t: 'bedroom', n: 'Master Bedroom', wm: 16, dm: 16, sz: 'xl', p: 3, s: 1 },
      { i: 5, fl: 1, stair: false, t: 'bedroom', n: 'Bedroom 2', wm: 10, dm: 16, sz: 'l', p: 3, s: 2 },
    ],
  });
  const oriented = applyOrientationReply(base.rooms, {
    links: [
      { i: 1, from: 0, turn: 'straight', pass: true, exitCheck: 'open', transcriptCheck: 'dining' },
      { i: 2, from: 1, turn: 'straight', pass: true, exitCheck: 'open', transcriptCheck: 'kitchen' },
      { i: 3, from: 0, turn: 'straight', pass: true, exitCheck: 'stairs', transcriptCheck: 'upstairs' },
      { i: 4, from: 3, turn: 'left', pass: false, exitCheck: 'door', transcriptCheck: 'To the left side we have a bedroom of 16 by 16, master bedroom' },
      { i: 5, from: 3, turn: 'straight', pass: false, exitCheck: 'door', transcriptCheck: 'Opposite to that bedroom we have another bedroom of 10 by 16' },
    ],
  });
  assert.equal(oriented.rooms[4].side, 0, 'Master Bedroom is left of entering Upper Hall (top/0)');
  assert.equal(oriented.rooms[5].side, 2, 'Bedroom 2 is 180 degrees opposite Master Bedroom (bottom/2), not adjacent');
  // "opposite wall" must NOT trigger sibling override.
  const wallOnly = applyOrientationReply(base.rooms, {
    links: [
      { i: 4, from: 3, turn: 'left', pass: false, exitCheck: 'door', transcriptCheck: 'left bedroom' },
      { i: 5, from: 3, turn: 'straight', pass: false, exitCheck: 'door', transcriptCheck: 'opposite wall straight ahead' },
    ],
  });
  assert.equal(wallOnly.rooms[5].side, 1, 'generic "opposite wall" leaves turn untouched');
  const entered = enterFromBelow(oriented.rooms).map((rm) => ({
    ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }],
  }));
  const proj = buildProject(entered);
  const [f0, f1] = proj.floors.map((f) => f.plan);
  const [L0, L1] = stack([f0, f1]);
  const span = (L, off = { x: 0, z: 0 }) => ({
    x1: Math.min(...L.geo.walls.flatMap((w) => [w.x1 + off.x, w.x2 + off.x])),
    x2: Math.max(...L.geo.walls.flatMap((w) => [w.x1 + off.x, w.x2 + off.x])),
    z1: Math.min(...L.geo.walls.flatMap((w) => [w.z1 + off.z, w.z2 + off.z])),
    z2: Math.max(...L.geo.walls.flatMap((w) => [w.z1 + off.z, w.z2 + off.z])),
  });
  const b0 = span(L0), b1 = span(L1, L1.off);
  assert.ok(b1.x1 >= b0.x1 - 0.01 && b1.x2 <= b0.x2 + 0.01 && b1.z1 >= b0.z1 - 0.01 && b1.z2 <= b0.z2 + 0.01, `Floor 2 ${JSON.stringify(b1)} fits inside Floor 1 ${JSON.stringify(b0)}`);
  assert.equal(f0.stairs.length, 2, 'U-shaped stairs placed on Floor 1');
  assert.equal(f1.stairs.length, 2, 'matching stairs mirrored to Floor 2');
  assert.ok(f1.stairs.every((s) => s.down === true));
  assert.equal(L0.runs.length, 1);
  assert.ok(L1.wells.length > 0);
  assert.equal(stairFault([L0, L1], 0), null);
});
test('single-floor videos suppress hallucinated stairs and second storeys in both Pass 1 and Pass 2', () => {
  // 1) Pass 1 explicitly says floors: 1 -> strip any stray fl=1 / stair=true on rooms
  const f1 = expandLayoutReply({
    floors: 1,
    stairCheck: 'none — single floor',
    rooms: [
      { i: 0, fl: 0, stair: true, stairShape: 'l', t: 'hallway', n: 'Entrance Hall', sz: 'm', p: -1, s: 1 },
      { i: 1, fl: 1, stair: true, t: 'living', n: 'Living Room', sz: 'xl', p: 0, s: 4 },
      { i: 2, fl: 1, stair: false, t: 'bedroom', n: 'Bedroom', sz: 'l', p: 1, s: 1 },
    ],
  });
  assert.ok(f1.rooms.every((r) => !r.floorLevel && !r.hasStairs && r.side < 4), 'floors: 1 keeps every room on floor 0 without stairs');
  assert.equal(buildProject(f1.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] }))).floors.length, 1);

  // 2) Pass 1 contradicts itself (floors: 2 but stairCheck: "none" and silent transcript) -> collapsed to single floor
  const contra = expandLayoutReply({
    floors: 2,
    stairCheck: 'none — no stairs seen',
    tx: '',
    rooms: [
      { i: 0, fl: 0, stair: true, t: 'hallway', n: 'Hall', sz: 'm', p: -1, s: 1 },
      { i: 1, fl: 1, stair: true, t: 'bedroom', n: 'Bedroom', sz: 'm', p: 0, s: 4 },
    ],
  });
  assert.ok(contra.rooms.every((r) => !r.floorLevel && !r.hasStairs && r.side < 4));

  // 3) Spoken "upstairs" keeps a genuine multi-storey home even if stairCheck started with "none"
  const realSpoken = expandLayoutReply({
    floors: 2,
    stairCheck: 'none seen on early frames',
    tx: 'Now we are going upstairs to the first floor bedroom.',
    rooms: [
      { i: 0, fl: 0, stair: true, t: 'living', n: 'Hall', sz: 'l', p: -1, s: 1 },
      { i: 1, fl: 1, stair: true, t: 'bedroom', n: 'Bedroom', sz: 'm', p: 0, s: 4 },
    ],
  });
  assert.equal(realSpoken.rooms[1].floorLevel, 1);
  assert.equal(realSpoken.rooms[1].side, 4);

  // 4) Pass 2 independent audit (`verifiedFloors: 1`) collapses a fake Pass 1 double-storey home into 1 floor with 0 stairs
  const fakeTwo = expandLayoutReply({
    floors: 2,
    stairCheck: '#15 48s possible steps',
    tx: '',
    rooms: [
      { i: 0, fl: 0, stair: true, stairShape: 'l', t: 'hallway', n: 'Entrance Hall', sz: 'm', p: -1, s: 1 },
      { i: 1, fl: 0, stair: false, t: 'living', n: 'Kitchen Living Dining', sz: 'xl', p: 0, s: 0 },
      { i: 2, fl: 0, stair: false, t: 'storage', n: 'Utility Room', sz: 's', p: 1, s: 1 },
      { i: 3, fl: 0, stair: false, t: 'office', n: 'Office', sz: 'm', p: 0, s: 1 },
      { i: 4, fl: 1, stair: true, stairShape: 'l', t: 'hallway', n: 'Hallway', sz: 'm', p: 0, s: 4 },
      { i: 5, fl: 1, stair: false, t: 'bedroom', n: 'Master Bedroom', sz: 'l', p: 4, s: 1 },
    ],
  });
  const collapsed = applyOrientationReply(fakeTwo.rooms, {
    storeyAudit: 'none — single floor walkthrough',
    verifiedFloors: 1,
    links: [
      { i: 1, from: 0, turn: 'left', pass: true, exitCheck: 'open arch' },
      { i: 2, from: 1, turn: 'straight', pass: false, exitCheck: 'door' },
      { i: 3, from: 0, turn: 'right', pass: false, exitCheck: 'door' },
      { i: 4, from: 0, turn: 'straight', pass: true, exitCheck: 'continues along hall' },
      { i: 5, from: 4, turn: 'straight', pass: false, exitCheck: 'door' },
    ],
  });
  assert.ok(collapsed.rooms.every((r) => r.floorLevel === 0 && !r.hasStairs && !r.stairShape && r.side < 4), 'Pass 2 collapses fake 2-storey cleanly');
  const proj = buildProject(collapsed.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  assert.equal(proj.floors.length, 1);
  assert.equal(proj.floors[0].plan.stairs.length, 0);

  // 5) Pass 2 `verifiedFloors: 2` preserves genuine 2-storey home untouched
  const kept = applyOrientationReply(fakeTwo.rooms, {
    storeyAudit: '#15 48s full staircase climb with handrail',
    verifiedFloors: 2,
    links: [{ i: 1, from: 0, turn: 'left', pass: true, exitCheck: 'open arch' }],
  });
  assert.equal(kept.rooms[4].floorLevel, 1);
  assert.equal(kept.rooms[4].side, 4);
  assert.equal(kept.rooms[4].hasStairs, true);
});
test('clarification questions show placement previews and apply storey, stair, wall, and connection answers safely', async () => {
  const { applyClarifyAnswer, buildClarifyQuestions, renderFloorSvgs } = await import('../public/js/video-engine/clarify.js');
  const aiQ = expandQuestions({
    questions: [
      { kind: 'bad', q: 'ignore' },
      { kind: 'side', room: 2, target: 0, q: 'Which wall opens to Office?', why: 'Silent clip' },
      { kind: 'storeys', room: 3, q: 'One floor or two?', why: 'Possible stairs' },
      { kind: 'door', room: 1, q: 'Door or open arch?' },
      { kind: 'connect', room: 2, q: 'Parent room?' },
      { kind: 'stairs', room: 0, q: 'Ignored fifth' },
    ],
  }, 4);
  assert.equal(aiQ.length, 4, 'capped at 4 validated AI questions');
  assert.deepEqual(aiQ.map((q) => q.kind), ['side', 'storeys', 'door', 'connect']);

  // When AI is confident (no aiQuestions), it decides storeys and layout directly with zero forced popups.
  const twoFloor = [
    { name: 'Hall', type: 'hallway', width: 4, depth: 4, height: 2.7, offset: 0, parent: -1, side: 1, hasStairs: true, stairShape: 'l', tags: [] },
    { name: 'Kitchen', type: 'kitchen', width: 3.5, depth: 3.2, height: 2.7, offset: 0, parent: 0, side: 0, passage: true, tags: [] },
    { name: 'Office', type: 'office', width: 3.2, depth: 3.0, height: 2.7, offset: 0, parent: 0, side: 1, tags: [] },
    { name: 'Upper Hall', type: 'hallway', width: 3.5, depth: 3.2, height: 2.7, offset: 0, parent: 0, side: 4, floorLevel: 1, hasStairs: true, stairShape: 'l', tags: [] },
    { name: 'Bedroom', type: 'bedroom', width: 4.0, depth: 3.6, height: 2.7, offset: 0, parent: 3, side: 1, tags: [] },
  ];
  assert.deepEqual(buildClarifyQuestions(twoFloor, { aiQuestions: [], transcript: '' }), [], 'confident AI decision triggers no forced storeys/stairs prompt');

  // When AI itself flags ambiguity via aiQuestions, show those interactive preview questions.
  const qs = buildClarifyQuestions(twoFloor, { aiQuestions: aiQ, transcript: '' });
  const storeysQ = qs.find((q) => q.kind === 'storeys');
  assert.ok(storeysQ);
  assert.ok(qs.some((q) => q.kind === 'side' && q.room === 2));

  // Preview SVG draws both floors before answering, with highlight on the room being asked about.
  const svgTwo = renderFloorSvgs(twoFloor, { activeIndex: 0, highlightIndex: 3, preview: true, previewNote: 'Preview: Two floors' });
  assert.ok(svgTwo.includes('FLOOR 1') && svgTwo.includes('FLOOR 2') && svgTwo.includes('stroke-dasharray') && svgTwo.includes('Preview: Two floors'));

  // Picking "Single floor (no stairs)" collapses cleanly to 1 floor with zero stairs and valid buildProject().
  const oneFloor = applyClarifyAnswer(twoFloor, storeysQ, '1');
  assert.ok(oneFloor.every((r) => !r.floorLevel && !r.hasStairs && !r.stairShape && r.side < 4));
  const builtOne = buildProject(oneFloor.map((rm) => ({ ...rm, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  assert.equal(builtOne.floors.length, 1);
  assert.equal(builtOne.floors[0].plan.stairs.length, 0);

  // Moving Office onto Kitchen's wall swaps siblings cleanly without overlap.
  const sideQ = qs.find((q) => q.kind === 'side' && q.room === 2);
  const swapped = applyClarifyAnswer(oneFloor, sideQ, '0');
  assert.equal(swapped[2].side, 0);
  assert.notEqual(swapped[1].side, 0);
  assert.equal(buildProject(swapped.map((rm) => ({ ...rm, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] }))).floors.length, 1);

  // Clear narrated single-floor video produces zero automatic nagging questions.
  const clearSingle = oneFloor.slice(0, 3);
  assert.deepEqual(buildClarifyQuestions(clearSingle, { transcript: 'Hall 12 by 12, kitchen on the left, office on the right.' }), []);
});
test('rearrange prompt moves, swaps, opposes, resizes, renames, collapses floors, and applies AI room facts', async () => {
  const { applyRoomFacts, rearrangeFromPrompt } = await import('../public/js/video-engine/clarify.js');
  const home = [
    { name: 'Hall', type: 'living', width: 4.5, depth: 5.0, height: 2.7, offset: 0, parent: -1, side: 1, tags: [] },
    { name: 'Common Bathroom', type: 'bathroom', width: 3.05, depth: 3.05, height: 2.7, offset: 0, parent: 0, side: 1, tags: [] },
    { name: 'Master Bedroom', type: 'bedroom', width: 4.0, depth: 4.0, height: 2.7, offset: 0, parent: 0, side: 0, tags: [] },
    { name: 'Second Bedroom', type: 'bedroom', width: 3.5, depth: 3.5, height: 2.7, offset: 0, parent: 2, side: 1, tags: [] },
  ];
  const r1 = rearrangeFromPrompt(home, 'Move Common Bathroom to the left of Hall');
  assert.ok(r1.changed);
  assert.equal(r1.rooms[1].parent, 0);
  assert.equal(r1.rooms[1].side, 3);

  const r2 = rearrangeFromPrompt(r1.rooms, 'Move Second Bedroom opposite Common Bathroom');
  assert.ok(r2.changed);
  assert.equal(r2.rooms[3].parent, 0);
  assert.equal(r2.rooms[3].side, 1, 'opposite left (3) is right (1)');

  const r3 = rearrangeFromPrompt(r2.rooms, 'Swap Master Bedroom and Second Bedroom');
  assert.ok(r3.changed);
  assert.equal(r3.rooms[2].side, 1, 'Master Bedroom moved to Second Bedroom wall (right/1)');
  assert.equal(r3.rooms[3].side, 0, 'Second Bedroom moved to Master Bedroom wall (top/0)');

  const r4 = rearrangeFromPrompt(r2.rooms, 'Rename Common Bathroom to Powder Room; make Second Bedroom 10 by 14 ft');
  assert.ok(r4.changed);
  assert.equal(r4.rooms[1].name, 'Powder Room');
  assert.deepEqual([r4.rooms[3].width, r4.rooms[3].depth], [3.05, 4.27]);

  // Anchor inversion keeps parent < child valid when asked to place Hall relative to a later room.
  const r5 = rearrangeFromPrompt(home, 'Move Hall below Master Bedroom');
  assert.ok(r5.changed);
  assert.equal(r5.rooms[2].parent, 0);
  assert.equal(r5.rooms[2].side, 0, 'Hall below Master == Master above Hall');

  // Structured AI facts from existing POST api/ai/rooms apply cleanly.
  const r6 = applyRoomFacts(home, [
    { do: 'move_room', room: 'Second Bedroom', beside: 'Hall', side: 'left' },
    { do: 'rename', room: 'Common Bathroom', name: 'Guest Bath' },
  ]);
  assert.ok(r6.changed);
  assert.equal(r6.rooms[3].parent, 0);
  assert.equal(r6.rooms[3].side, 3);
  assert.equal(r6.rooms[1].name, 'Guest Bath');
  assert.equal(buildProject(r6.rooms.map((rm) => ({ ...rm, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] }))).floors.length, 1);

  // Natural sentence from Architect assistant works without modifying unrelated rooms.
  const r7 = rearrangeFromPrompt(home, 'Second bedroom should be opposite to the master bedroom');
  assert.ok(r7.changed);
  assert.equal(r7.rooms[3].parent, 0);
  assert.equal(r7.rooms[3].side, 2, 'Second Bedroom placed opposite Master Bedroom (top/0 -> bottom/2)');
  assert.equal(r7.rooms[1].type, 'bathroom', 'Common Bathroom type untouched');
  assert.equal(r7.rooms[1].name, 'Common Bathroom', 'Common Bathroom name untouched');

  // Single-room finish/opening prompts must NOT be hijacked as room rearrangements.
  const singleRoom = rearrangeFromPrompt(home, 'living room 5 x 4 m, add window front wall, paint walls sage green');
  assert.equal(singleRoom.changed, false);
});
test('all room types (including open-plan, pooja, utility, laundry, dressing, ensuite, veranda, carport, gym) are detected and sized accurately', async () => {
  const layout = expandLayoutReply({
    floors: 1,
    stairCheck: 'none — single floor',
    u: 'ft',
    tx: 'Great room 20 by 16. Pooja room 6 by 5. Utility room 8 by 6. Dressing room 7 by 6. Ensuite 8 by 6. Kids room 12 by 10. Veranda 10 by 6. Carport 18 by 10. Home gym 12 by 14.',
    rooms: [
      { i: 0, fl: 0, stair: false, t: 'open', n: 'Great Room', sz: 'xl', p: -1, s: 1 },
      { i: 1, fl: 0, stair: false, t: 'other', n: 'Pooja Room', sz: 'xs', p: 0, s: 0 },
      { i: 2, fl: 0, stair: false, t: 'storage', n: 'Utility Room', sz: 's', p: 0, s: 1 },
      { i: 3, fl: 0, stair: false, t: 'storage', n: 'Dressing Room', sz: 's', p: 0, s: 2 },
      { i: 4, fl: 0, stair: false, t: 'bathroom', n: 'Ensuite', sz: 's', p: 0, s: 3 },
      { i: 5, fl: 0, stair: false, t: 'bedroom', n: 'Kids Room', sz: 'm', p: 2, s: 1 },
      { i: 6, fl: 0, stair: false, t: 'outdoor', n: 'Veranda', sz: 's', p: 3, s: 2 },
      { i: 7, fl: 0, stair: false, t: 'garage', n: 'Carport', sz: 'l', p: 1, s: 0 },
      { i: 8, fl: 0, stair: false, t: 'other', n: 'Home Gym', sz: 'l', p: 4, s: 3 },
    ],
  });
  assert.equal(layout.rooms[0].type, 'open');
  assert.deepEqual(layout.rooms.map((r) => [r.name, r.width, r.depth]), [
    ['Great Room', 6.1, 4.88],
    ['Pooja Room', 1.83, 1.52],
    ['Utility Room', 2.44, 1.83],
    ['Dressing Room', 2.13, 1.83],
    ['Ensuite', 2.44, 1.83],
    ['Kids Room', 3.66, 3.05],
    ['Veranda', 3.05, 1.83],
    ['Carport', 5.49, 3.05],
    ['Home Gym', 3.66, 4.27],
  ]);
  const built = buildProject(layout.rooms.map((rm) => ({ ...rm, height: 2.7, cameraHeight: 1.45, fov: 58, shots: [{ src: 'x', hash: Array(96).fill(0) }] })));
  assert.equal(built.floors.length, 1);
  assert.equal(built.floors[0].plan.rooms.length, 9);

  // Rearrange aliases & single-room advisor understand all new room kinds too.
  const { rearrangeFromPrompt } = await import('../public/js/video-engine/clarify.js');
  const mv = rearrangeFromPrompt(layout.rooms, 'move pooja to the left of veranda');
  assert.ok(mv.changed);
  assert.equal(localAdvice('pooja room 5 x 6 ft, utility room', { tags: [] }).patch.type, 'storage');
  assert.equal(localAdvice('great room 20 x 16 ft', { tags: [] }).patch.type, 'open');
  assert.equal(localAdvice('ensuite 6 x 8 ft', { tags: [] }).patch.type, 'bathroom');
  assert.equal(localAdvice('veranda 10 x 6 ft', { tags: [] }).patch.type, 'outdoor');
  assert.equal(localAdvice('carport 18 x 10 ft', { tags: [] }).patch.type, 'garage');
});
test('layout replies allow 8192 output tokens, parse fenced JSON, and retry once on truncation', async (t) => {
  const seen = [];
  const eng = createVideoEngine({
    dataDir: await temp(t),
    env: { GEMINI_API_KEY: 'test', AI_LAYOUT_MODEL: 'gemini-3.5-flash-lite' },
    extractTextFn: (d) => d.output_text,
    callGemini: async (body) => {
      seen.push({ thinking: body.generation_config.thinking_level, maxTokens: body.generation_config.max_output_tokens });
      if (seen.length === 1) return { status: 200, data: { status: 'incomplete', output_text: '{"floors":2,"rooms":[{"i":0,"n":"Hall"' } };
      return {
        status: 200,
        data: {
          status: 'completed',
          output_text: '```json\n' + JSON.stringify({
            floors: 2,
            stairCheck: '#14 57s full staircase climb',
            rooms: [
              { i: 0, fl: 0, stair: true, stairShape: 'u', t: 'living', n: 'Hall', sz: 'l', p: -1, s: 1 },
              { i: 1, fl: 1, stair: true, stairShape: 'u', t: 'hallway', n: 'Upper Hall', sz: 'm', p: 0, s: 4 },
            ],
          }) + '\n```',
        },
      };
    },
  });
  const res = await eng.analyzeLayout({ hash: HASH, image: 'AAAA', mimeType: 'image/jpeg', meta: { durationSec: 126.7 } });
  assert.equal(res.source, 'ai');
  assert.equal(res.layout.rooms.length, 2);
  assert.equal(res.layout.rooms[1].floorLevel, 1);
  assert.deepEqual(seen, [
    { thinking: 'medium', maxTokens: 8192 },
    { thinking: 'low', maxTokens: 8192 },
  ]);
});
test('resolveRoomOverlaps slides wider child rooms flush without dropping spoken sizes or storeys', async () => {
  const { resolveRoomOverlaps } = await import('../public/js/video-engine/clarify.js');
  const rooms = [
    { name: 'Entry', type: 'hallway', width: 3.6, depth: 3.4, height: 2.7, cameraHeight: 1.45, fov: 58, parent: -1, side: 0, offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }] },
    { name: 'Upper Hall', type: 'hallway', width: 6.1, depth: 6.4, height: 2.7, cameraHeight: 1.45, fov: 58, parent: 0, side: 4, floorLevel: 1, hasStairs: true, stairShape: 'straight', offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }] },
    { name: 'Common Bathroom', type: 'bathroom', width: 3.05, depth: 3.05, height: 2.7, cameraHeight: 1.45, fov: 58, parent: 1, side: 3, floorLevel: 1, offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }] },
    { name: 'Master Bedroom 1', type: 'bedroom', width: 4.88, depth: 4.88, height: 2.7, cameraHeight: 1.45, fov: 58, parent: 2, side: 2, floorLevel: 1, offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }] },
    { name: 'Master Bedroom 2', type: 'bedroom', width: 4.88, depth: 4.88, height: 2.7, cameraHeight: 1.45, fov: 58, parent: 1, side: 1, floorLevel: 1, offset: 0, shots: [{ src: 'x', hash: Array(96).fill(0) }] },
  ];
  assert.throws(() => buildProject(rooms), /overlap/i);
  const { rooms: fixed, adjusted } = resolveRoomOverlaps(rooms);
  assert.equal(adjusted, 1, 'only the colliding bedroom is shifted');
  assert.equal(fixed[3].parent, 2, 'keeps parent Common Bathroom');
  assert.equal(fixed[3].side, 2, 'keeps wall side 2');
  assert.equal(fixed[3].offset, -1.83, 'slides flush with Upper Hall');
  assert.deepEqual([fixed[3].width, fixed[3].depth], [4.88, 4.88], 'keeps exact spoken size');
  const proj = buildProject(fixed);
  assert.equal(proj.floors.length, 2);
  assert.equal(proj.floors[1].plan.rooms.length, 4);
});

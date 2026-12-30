import test from 'node:test'; import assert from 'node:assert/strict';
import { loudness, road } from '../public/js/filmshow.js'; import { encodeWavBase64 } from '../public/js/video-engine/transcribe.js';

test('the voice waves are as high as the sound is loud at that place', () => {
  const n = 8000 * 40, s = Float32Array.from({ length: n }, (_, i) => Math.sin(i / 3) * (i < n / 2 ? 0.1 : 0.8)), l = loudness(encodeWavBase64(s, 8000).base64, 20);
  assert.equal(l.length, 20); assert.ok(l.slice(0, 9).every((v) => v > 0.08 && v < 0.2), l.join()); assert.ok(l.slice(11).every((v) => v > 0.9), l.join());
  assert.deepEqual(loudness('', 4), [0, 0, 0, 0]);
});
test('the road goes through every stop and never runs back', () => {
  for (const flat of [true, false]) for (const n of [2, 6]) { const { stops, d } = road(n, 980, 220, flat), k = flat ? 'x' : 'y'; assert.equal(stops.length, n); assert.equal(d.split('C').length, n); for (let i = 1; i < n; i++) assert.ok(stops[i][k] > stops[i - 1][k]); for (const p of stops) assert.ok(p.x > 20 && p.x < 960 && p.y > 20 && p.y < 200); }
});

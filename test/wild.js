// Random answers to every question. The runs are split over a few files, which node tests side by side.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findRooms, toMetres } from '../public/js/model.js';
import { adoptPlan, drawDraft } from '../public/js/roomplan.js';
import { question, reply, startTalk } from '../public/js/roomtalk.js';

const drawn = (s) => findRooms(toMetres(drawDraft(s.draft).plan)).rooms;
export const wild = (start) => test(`random conversations always end in a sound blueprint, from ${start}`, () => {
  let seed = start; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, any = (l) => l[Math.floor(rnd() * l.length)]; let most = 0, out = 0, total = 0, slow = 0, extra = 0;
  for (let n = 0; n < 15; n++) {
    let s = startTalk(), i = 0; for (; i < 150; i++) {
      const q = question(s); assert.ok(q.text && q.options.length && !/undefined|null|NaN/.test(q.text + q.options.map((o) => o.label)), q.text); if (q.ask === 'done') break; const many = s.draft.rooms.length;
      let pick = [any(q.options).v]; if (q.ask === 'doors') pick = many > 7 ? ['none'] : [...Array(1 + Math.floor(rnd() * 3))].map(() => any(q.options).v).filter((v, k, l) => v !== 'none' || l.length === 1); if (q.ask === 'missing' && many > 4) pick = ['no'];
      const t = performance.now(), r = q.ask === 'size' && rnd() < 0.5 ? reply(s, { text: `${8 + Math.floor(rnd() * 9)} x ${8 + Math.floor(rnd() * 9)} feet` }) : reply(s, { pick }); slow = Math.max(slow, performance.now() - t); assert.ok(r.understood, `${q.ask} ${pick}`); s = r.state;
      if (s.draft.rooms.length) { const { rects } = drawDraft(s.draft), l = Object.values(rects); for (let a = 0; a < l.length; a++) for (let b = 0; b < a; b++) assert.ok(Math.min(l[a].x + l[a].w, l[b].x + l[b].w) - Math.max(l[a].x, l[b].x) < 0.05 || Math.min(l[a].y + l[a].h, l[b].y + l[b].h) - Math.max(l[a].y, l[b].y) < 0.05, 'rooms overlap'); if (i % 9 === 0) { const p = drawDraft(s.draft).plan, again = drawDraft(adoptPlan(s.draft, p)); assert.ok(Object.keys(again.rects).length >= l.length, 'reading the blueprint back loses no room'); } }
    }
    assert.ok(i < 150, 'it ends'); most = Math.max(most, i); total += s.draft.rooms.length; out += s.unplaced?.length ?? 0; const have = drawn(s).length, want = Object.keys(drawDraft(s.draft).rects).length; assert.ok(have >= want, `run ${n}: every room drawn is a closed room (${have} of ${want})`); extra += have - want;
  }
  console.log(`# ${total} rooms, ${out} left out, ${extra} unnamed spaces, up to ${most} questions, slowest answer ${Math.round(slow)} ms`); assert.ok(out / total < 0.12);
});

// From all that is known about a video to one plan. The AI's list of visited rooms can be wrong, and then the plan is too. If there are several
// lists, a plan is made from each, and the one with which the others agree most is taken. The same input always gives the same plan.
import { complete } from './complete.js';
import { proven, sameViews, straighten } from './loops.js';
import { withPictures } from './survey.js';

const SLACK = 3;
const roomsAt = (v, t) => new Set((v.walk ?? []).filter((w) => t >= w.at - SLACK && t <= w.to + SLACK).map((w) => w.id));
const together = (v) => (a, b) => { const x = roomsAt(v, a), y = roomsAt(v, b); return !x.size || !y.size || [...x].some((i) => y.has(i)); };
// How much two plans agree: rooms with the same name that lie on the same side of the same room.
export function agree(a, b) { const name = (v, id) => v.rooms.find((r) => r.id === id)?.name.toLowerCase() ?? '', key = (v) => new Set(v.rooms.map((r) => `${r.name.toLowerCase()}|${r.root ? '' : `${name(v, r.from)}|${r.side}`}`)), p = key(a), q = key(b); return [...p].filter((k) => q.has(k)).length / Math.max(p.size, q.size, 1); }
const near = (times, t) => [...times].sort((a, b) => Math.abs(a - t) - Math.abs(b - t)).slice(0, 2);
const listsOf = ({ heard, looks = [], times }) => (looks.length ? looks : [null]).map((raw) => { const v0 = structuredClone(heard), v = raw ? withPictures(v0, raw, times) : v0; for (const r of v.rooms) if (!r.pics.length && r.at !== null && r.src.room === 'said') r.pics = near(times, r.at + 2); return v; }).filter((v) => v.rooms.length);
// heard: answer of `listen`, or null. looks: answers of `look`. times: seconds of the pictures. film: { yaw, shots, view } from turnreader.js.
// The slow part, finding the same view again, can be shared: share = [part, parts].
export function viewsOf(input, share = [0, 1], ms = 45_000) { const { yaw = [], shots = [], view = 60 } = input.film ?? {}, same = listsOf(input).map(together); return shots.length && yaw.length && same.length ? sameViews(shots, view, (a, b) => same.some((f) => f(a, b)), performance.now() + ms, share) : []; }
// Returns { v, told, yaw, links, sure: 0 to 1, how much the others agree }.
export function bestPlan(input, { ms = 40_000, views = viewsOf(input) } = {}) {
  const until = performance.now() + ms, lists = listsOf(input), { yaw = [] } = input.film ?? {}, same = lists.map(together); if (!lists.length) return null; const all = [...views].sort((p, q) => p.a - q.a || p.b - q.b);
  const plans = lists.map((v, i) => { const links = all.filter((l) => same[i](l.a, l.b)), turns = straighten(yaw, links), good = proven(turns, links), { v: done, told, score: points } = complete(v, turns, Math.max(8000, (until - performance.now()) / (lists.length - i)), good); return { v: done, told, yaw: turns, links: good, points }; });
  const votes = plans.map((p) => plans.reduce((n, q) => n + (q === p ? 0 : agree(p.v, q.v)), 0)), best = plans.map((p, i) => i).sort((a, b) => votes[b] - votes[a] || plans[b].points - plans[a].points || a - b)[0]; const { points, ...plan } = plans[best]; return { ...plan, sure: plans.length > 1 ? votes[best] / (plans.length - 1) : 1 };
}

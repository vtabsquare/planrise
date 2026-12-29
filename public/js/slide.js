// Moving a wall in the plan. The walls that touch it stretch or shrink along, so the rooms on both sides stay closed and change their size.
import { wallLength } from './model.js';

const straight = (w) => (Math.abs(w.x1 - w.x2) < 1 ? 'x' : Math.abs(w.y1 - w.y2) < 1 ? 'y' : null);

// What is needed to move wall `id`, taken once when the drag starts. Returns move(d): puts the wall `d` pixels from where it was, across
// its own direction. null for a slanted wall.
export function slider(plan, id) {
  const all = plan.walls, w = all.find((q) => q.id === id), p = w && straight(w); if (!p) return null;
  const q = p === 'x' ? 'y' : 'x', near = 0.08 / plan.mPerPx, least = 0.4 / plan.mPerPx, group = [w], at = w[`${p}1`];
  const low = (v) => Math.min(v[`${q}1`], v[`${q}2`]), high = (v) => Math.max(v[`${q}1`], v[`${q}2`]), touch = (v, o) => v.t / 2 + o.t / 2 + near;
  const cross = all.filter((v) => v !== w && straight(v) === q), meets = (c, v, n) => Math.abs(c[`${q}1`] - v) <= n && Math.min(c[`${p}1`], c[`${p}2`]) - n <= at && Math.max(c[`${p}1`], c[`${p}2`]) + n >= at;
  // A wall in the same line that goes on where no other wall meets it is moved too.
  for (const g of group) for (const v of all) if (!group.includes(v) && straight(v) === p && Math.abs(v[`${p}1`] - at) <= near) for (const [a, b] of [[low(v), high(g)], [low(g), high(v)]]) if (Math.abs(a - b) <= touch(v, g) && !cross.some((c) => meets(c, (a + b) / 2, touch(c, g)))) { group.push(v); break; }
  const from = Math.min(...group.map(low)), to = Math.max(...group.map(high)), stay = all.filter((v) => !group.includes(v) && straight(v) === p && Math.abs(v[`${p}1`] - at) <= near);
  let min = -Infinity, max = Infinity; const ends = [];
  for (const c of cross) {
    const n = touch(c, w), y = c[`${q}1`]; if (y < from - n || y > to + n) continue;
    const first = c[`${p}1`] <= c[`${p}2`] ? 1 : 2, tied = stay.some((v) => low(v) - n <= y && high(v) + n >= y);
    for (const e of [1, 2]) {
      const v = c[`${p}${e}`], out = e === first ? -1 : 1, far = c[`${p}${3 - e}`], inside = Math.min(v, far) - n <= at && Math.max(v, far) + n >= at; if (!inside) continue;
      const here = Math.abs(v - at) <= n, own = plan.openings.filter((o) => o.wall === c.id), reach = own.length ? Math.max(...own.map((o) => (e === 2 ? o.pos : wallLength(c) - o.pos) + o.width / 2)) : 0;
      // `here`: this end lies on the wall and follows it. Another wall of the same line that stays there keeps it from getting shorter.
      ends.push({ c, e, v, out, here, tied, len: wallLength(c), own: own.map((o) => [o, o.pos]) });
      if (here && !tied) { const free = wallLength(c) - Math.max(least, reach + near); if (out < 0) max = Math.min(max, Math.max(0, free)); else min = Math.max(min, -Math.max(0, free)); }
    }
  }
  const lines = (plan.splits ?? []).flatMap((l) => [1, 2].filter((e) => Math.abs(l[`${p}${e}`] - at) <= w.t / 2 + 2 * near && l[`${q}${e}`] >= from - near && l[`${q}${e}`] <= to + near).map((e) => [l, e, l[`${p}${e}`]])), was = group.map((v) => [v, v[`${p}1`], v[`${p}2`]]);
  return { across: p, move(d) {
    d = Math.max(min, Math.min(max, d)); for (const [v, a, b] of was) { v[`${p}1`] = a + d; v[`${p}2`] = b + d; }
    for (const { c, e, v, out, here, tied, len, own } of ends) {
      const next = here ? (tied ? (d * out > 0 ? v + d : v) : v + d) : (at + d - v) * out > 0 ? at + d : v; c[`${p}${e}`] = next;
      if (e === 1) for (const [o, pos] of own) o.pos = pos + (wallLength(c) - len);
    }
    for (const [l, e, v] of lines) l[`${p}${e}`] = v + d; return d;
  } };
}

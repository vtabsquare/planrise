// A staircase in a home that is put together room by room. On the floor it starts from it is a narrow room with `steps: 'up'`;
// on the floor above, the room over it has `steps: 'well'`. `climb` is the way you look while you walk up the first steps.
export const FOOT = 0.65, HEAD = 0.9, WIDE = 1.2, LONG = 4.4; // free floor before and after the steps; usual inside width and length
const T = 0.15, LEAST = 4.25, BACK = { up: 'down', down: 'up', left: 'right', right: 'left' }, flat = (side) => side === 'up' || side === 'down';
export const isStairs = (r) => Boolean(r.steps);
// Stairs that are wide enough turn back halfway, so that you arrive above the place where you started.
export const turns = (r) => Math.min(r.w, r.h) >= 1.95;
export const exitOf = (r) => (turns(r) ? BACK[r.climb] : r.climb);

// Lies along the wall of the room it starts from, or leads on from it if it is straight ahead.
export function orient(r, host) { const look = host.side ?? host.facing ?? 'up', a = Math.min(r.w, r.h), b = Math.max(r.w, r.h); r.climb = r.side === BACK[look] ? r.side : look; [r.w, r.h] = flat(r.climb) ? [a, b] : [b, a]; return r; }
// Two lengths as the owner gave them. Steps that are too steep to climb get a longer place.
export function stairSize(r, a, b) { const wide = Math.max(0.9, Math.min(a, b)), long = Math.max(wide >= 1.95 ? 3.4 : LEAST, Math.max(a, b)); [r.w, r.h] = flat(r.climb ?? 'up') ? [wide, long] : [long, wide]; r.sized = 'said'; return long > Math.max(a, b) + 0.05; }

// The part of a side wall where you can walk in: at the first step, or for a well where the steps end. { from, to }
// `flatOnly`: without the part beside the first steps.
export function wayIn(r, q, side, flatOnly = false) {
  const end = r.steps === 'up' ? BACK[r.climb] : exitOf(r), free = r.steps === 'up' ? FOOT + (flatOnly ? 0 : 0.55) : HEAD; if (flat(side) === flat(end)) return side === end ? { from: flat(side) ? q.x : q.y, to: flat(side) ? q.x + q.w : q.y + q.h } : null;
  const [a, b] = flat(end) ? [q.y, q.y + q.h] : [q.x, q.x + q.w], reach = free + T; return end === 'up' || end === 'left' ? { from: a, to: a + reach } : { from: b - reach, to: b };
}
// The flights in the place q, in the same units as q: one straight, or two side by side.
export function flights(r, q) {
  const x1 = q.x + T / 2 + 0.02, x2 = q.x + q.w - T / 2 - 0.02, y1 = q.y + T / 2, y2 = q.y + q.h - T / 2, up = r.climb, along = flat(up) ? 1 : 0, [a, b] = along ? [y1, y2] : [x1, x2], [c, d] = along ? [x1, x2] : [y1 + 0.02, y2 - 0.02], first = up === 'down' || up === 'right', two = turns(r), foot = two ? HEAD : FOOT, head = two ? 1.05 : HEAD;
  const from = first ? a + foot : a + head, to = first ? b - head : b - foot, n = Math.max(3, Math.round((to - from) / 0.25)), one = (id, m, k, start) => ({ id, along, steps: n, ...(along ? { x1: m, x2: k, y1: from, y2: to } : { x1: from, x2: to, y1: m, y2: k }), ...(start ? { start: along ? { x: (m + k) / 2, y: first ? from : to } : { x: first ? from : to, y: (m + k) / 2 } } : {}) });
  if (!two) return [one(`s_${r.id}`, c, d, true)]; const mid = (c + d) / 2; return [one(`s_${r.id}`, c, mid - 0.03, true), one(`s_${r.id}b`, mid + 0.03, d)];
}

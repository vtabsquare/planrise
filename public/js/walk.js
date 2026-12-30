// "Left" and "straight" are said from where a person stands and looks, and that changes while they walk. This file follows the walk through
// the rooms, so that such words get their real direction on the plan. What the walk does not prove is left open and asked.
//
// The plan has the front door at the bottom. Quarter turns to the right: 0 = ahead (up), 1 = right, 2 = behind (down), 3 = left.
const SIDES = ['ahead', 'right', 'behind', 'left'], turn = (s) => SIDES.indexOf(s), FRESH = 12, EARLY = 4, PEEK = 20, PAIR = 25;
// The second at which the side was said: "On the left" ... "there is another room, 10 by 12" can be some seconds apart.
const WORD = { left: /\bleft\b/i, right: /\bright\b/i, ahead: /\b(?:straight|ahead|front|opposite)\b/i, behind: /\b(?:behind|back|outside)\b/i };
// It is looked for in the sentence that names the room and in the one before. A sentence can go over several lines.
const sideLine = (v, r) => {
  const l = (v.lines ?? []).filter((x) => x.at !== null && x.at <= r.at + 1); let i = l.length, ends = 0;
  while (i > 0) { if (i < l.length && /[.?!]\s*$/.test(l[i - 1].text) && !/\.\.\.\s*$/.test(l[i - 1].text) && ++ends === 2) break; i--; if (l[i].at < r.at - 15) return; if (WORD[r.hint]?.test(l[i].text)) return l[i]; }
};
export const saidAt = (v, r) => sideLine(v, r)?.at ?? r.at;
// The AI sometimes adds a side that nobody said. It counts only if the word is there.
export const reallySaid = (v, r) => !v.lines?.length || WORD[r.hint]?.test(r.quote) || (r.at !== null && !!sideLine(v, r));
const find = (v, id) => v.rooms.find((r) => r.id === id);
// The way one looks when coming into a room through its own door: the same as on the plan for the first room.
export const facing = (v, r) => (!r || r.root || !r.side ? 0 : turn(r.side));
// From "as seen when coming in" to the plan, and back.
export const onPlan = (v, host, side) => (turn(side) < 0 ? null : SIDES[(facing(v, find(v, host)) + turn(side)) % 4]);
export const fromDoor = (v, host, side) => (turn(side) < 0 ? null : SIDES[(turn(side) - facing(v, find(v, host)) + 4) % 4]);

// v.walk: [{ id, at }], the rooms in the order in which they were entered. Every time somebody comes into a room: { id, at, by }, where
// `by` is the room behind the door that was used. A room that the pictures skipped lies on the way from one to the next.
export function entries(v) {
  const up = (id) => { const l = []; for (let r = find(v, id); r && !l.includes(r.id); r = find(v, r.from)) l.push(r.id); return l; }, out = []; let last = null, end;
  for (const w of v.walk ?? []) {
    if (!find(v, w.id)) continue; if (last === null) { out.push({ id: w.id, at: w.at, by: null }); last = w.id; end = w.to; continue; } if (last === w.id) { end = w.to; continue; }
    const a = up(last), b = up(w.id), meet = a.find((i) => b.includes(i)); if (!meet) { out.push({ id: w.id, at: w.at, by: null }); last = w.id; end = w.to; continue; }
    const way = [...a.slice(0, a.indexOf(meet) + 1), ...b.slice(0, b.indexOf(meet)).reverse()]; for (let i = 1; i < way.length; i++) { const from = end ?? w.at; out.push({ id: way[i], at: from + ((w.at - from) * i) / (way.length - 1), by: way[i - 1], ...(i < way.length - 1 ? { skipped: true } : {}) }); } last = w.id; end = w.to;
  } return out;
}
// The time at which somebody came into the room `host` and then talked about it. After a short look into a side room, such as "on the left is
// a room", the next words, "and on the right the kitchen", are still said from the first standpoint.
function standpoint(v, come, host, r) {
  const l = come.filter((c) => c.id === host.id && c.at - (c.skipped ? 6 : 0) <= saidAt(v, r) + EARLY); let i = l.length - 1;
  for (; i > 0; i--) { const e = l[i], p = l[i - 1], side = find(v, e.by), went = side?.from === host.id && come[come.indexOf(p) + 1]; if (!went || e.at - went.at > PEEK || !v.rooms.some((q) => q !== r && q.from === host.id && q.hint && q.at !== null && saidAt(v, q) >= p.at - EARLY && saidAt(v, q) < e.at)) break; }
  return l[i];
}
// "On the left is a room ... on the right is the kitchen": said one after the other, so they lie opposite each other.
const pair = (v, host, r) => ['left', 'right'].includes(r.hint) && r.at !== null && v.rooms.find((q) => q !== r && q.from === host.id && q.at !== null && q.hint && q.hint !== r.hint && ['left', 'right'].includes(q.hint) && saidAt(v, q) < saidAt(v, r) && saidAt(v, r) - saidAt(v, q) <= PAIR);
// Gives every room its direction on the plan. hint: the side as it was said, wall: the side that the AI believes to see from the door.
// Sides given by the owner stay. src.place: 'said' if the walk proves it, 'seen' if it is a guess. waits: the room that has to be known first.
export function follow(v) {
  if (!v.walk) return v; const come = entries(v), sure = (r) => r.root || ['said', 'you', 'auto'].includes(r.src.place), porch = (r) => r.type === 'outdoor' && find(v, r.from)?.root && r.side === 'behind' && !r.hint;
  const open = v.rooms.filter((r) => !r.root && r.from && !['you', 'auto'].includes(r.src.place) && !porch(r)); const first = find(v, v.walk[0]?.id); if (first && porch(first) && first.src.place === 'seen') first.src.place = 'said'; for (const r of open) { r.src.place = null; delete r.waits; }
  const one = (r, last) => {
    const host = find(v, r.from), told = r.hint && r.at !== null; if (!sure(host)) { if (!last) return false; r.waits = host.id; }
    const other = pair(v, host, r); if (other && sure(other)) { r.side = SIDES[(turn(other.side) + 2) % 4]; r.src.place = 'said'; return true; }
    if (told) {
      const e = standpoint(v, come, host, r), first = e && Math.min(...v.rooms.filter((q) => q.from === host.id && q.hint && q.at !== null && saidAt(v, q) >= e.at - EARLY).map((q) => saidAt(v, q)));
      if (e && first - e.at <= FRESH) {
        const door = find(v, e.by), own = !door || door.id === host.from || host.root && !door.from; if (!own && door !== r && !sure(door) && !last) return false;
        if (own || door !== r) { r.side = SIDES[((own ? facing(v, host) : facing(v, door) + 2) + turn(r.hint)) % 4]; // Back from a short look into another room, one may still speak from the first standpoint.
          const p = come[come.indexOf(e) - 1], left = [...come].reverse().find((c) => c.id === host.id && c.at <= e.at && c !== e), brief = !own && p && left && e.at - come[come.indexOf(left) + 1].at <= PEEK, known = sure(host) && (own || sure(door)) && !brief && !other; r.src.place = known ? 'said' : 'seen'; if (!known) r.waits = !sure(host) ? host.id : other ? other.id : own || sure(door) ? undefined : door.id; return true; }
      }
    }
    if (!last) return false; const side = r.wall ?? r.hint; if (side) r.side = SIDES[(facing(v, host) + turn(side)) % 4]; r.src.place = r.side ? 'seen' : null; return true;
  };
  let left = open; for (let n = -1; n !== left.length;) { n = left.length; left = left.filter((r) => !one(r, false)); } for (const r of left) one(r, true); return v;
}

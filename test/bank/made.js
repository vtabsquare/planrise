// Homes made up for the bank. Each has a real plan, and is described by someone with one of three habits: sides as they walk into
// each room, sides as seen from the front door, or a mix. The habit is not told, as with real people.
import { startTalk, reply } from '../../public/js/roomtalk.js';
import { drawDraft, emptyDraft, SIDES } from '../../public/js/roomplan.js';

const FT = 0.3048, REL = ['ahead', 'right', 'behind', 'left'], SAY = { left: 'on the left', right: 'on the right', ahead: 'straight ahead', behind: 'behind you' };
const rnd = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const from = (heading, side) => REL[(SIDES.indexOf(side) - SIDES.indexOf(heading) + 4) % 4];
export function made(count = 60) {
  const out = [];
  for (let n = 0; out.length < count; n++) {
    const r = rnd(n * 7919 + 11), pick = (l) => l[Math.floor(r() * l.length)], d = emptyDraft(), add = (name, type, host, side, w, h, how = 'door') => { const q = { id: `r${++d.last}`, type, name, from: host?.id ?? null, side, w: w * FT, h: h * FT, sized: 'said', look: {} }; d.rooms.push(q); if (host) d.links.push({ id: `l${++d.last}`, a: host.id, b: q.id, how }); return q; };
    const living = add('living room', 'living', null, null, 15 + Math.floor(r() * 4), 14 + Math.floor(r() * 3)), sides = ['left', 'right', 'up'].sort(() => r() - 0.5), rooms = [];
    rooms.push(add('kitchen', 'kitchen', living, sides[0], 10, 9, pick(['door', 'open']))); const hall = r() < 0.6 && add('hallway', 'hallway', living, sides[1], 6, 6, 'open'), host = hall || living, back = hall && SIDES[(SIDES.indexOf(sides[1]) + 2) % 4], free = hall ? SIDES.filter((s) => s !== back).sort(() => r() - 0.5) : [sides[1], sides[2]];
    const bed = add('master bedroom', 'bedroom', host, free[0], 12, 12), bath = add('bathroom', 'bathroom', hall || bed, hall ? free[1] : pick(SIDES.filter((s) => s !== SIDES[(SIDES.indexOf(free[0]) + 2) % 4])), 8, 6); if (hall ? r() < 0.6 : true) rooms.push(add('kids bedroom', 'bedroom', living, sides[2], 11, 11));
    const { rects, trouble } = drawDraft(d); if (trouble.length) continue; const wins = []; for (const q of d.rooms.filter((v) => ['bedroom', 'kitchen'].includes(v.type))) { const side = SIDES.filter((s) => s !== SIDES[(SIDES.indexOf(q.side) + 2) % 4]).sort(() => r() - 0.5)[0], t = structuredClone(d); t.openings.push({ id: 'o1', room: q.id, side, type: 'window', width: 1.2 }); if (!drawDraft(t).trouble.length) wins.push([q.name, side]); }
    const habit = ['walk', 'door', 'mix'][n % 3], face = (q, thing) => (!q.from ? 'up' : habit === 'walk' || (habit === 'mix' && !thing) ? q.side : 'up'), size = (q) => { const wide = q.side === 'left' || q.side === 'right'; return `${Math.round((wide ? q.h : q.w) / FT)} by ${Math.round((wide ? q.w : q.h) / FT)} feet`; };
    const lines = [`You walk into the living room, ${size(living)}.`]; for (const q of d.rooms.slice(1)) { const h = d.rooms.find((v) => v.id === q.from), w = wins.filter(([m]) => m === q.name); lines.push(`${h === living ? (q === hall || r() < 0.5 ? 'From the living room, the' : 'In the living room, the') : `From the ${h.name}, the`} ${q.name} is ${SAY[from(face(h, false), q.side)]}, about ${size(q)}${w.length ? `, with a window ${SAY[from(face(q, true), w[0][1])]}` : ''}.`); }
    out.push({ name: `Made home ${n + 1} (${habit})`, by: 'made', text: lines.join(' '), truth: { rooms: Object.fromEntries(d.rooms.map((q) => [q.name, [q.type, rects[q.id].x / FT, rects[q.id].y / FT, rects[q.id].w / FT, rects[q.id].h / FT]])), first: living.name, links: d.links.map((l) => [l.a, l.b].map((id) => d.rooms.find((q) => q.id === id).name)), windows: wins } });
  }
  return out;
}

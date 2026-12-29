// The conversation that turns photos and answers into a blueprint. No screen code here: question() says what to ask,
// reply() takes the answer. The state is plain data, so it can be kept, undone and tested.
import { sizeText } from './measure.js';
import { arrange, hurry, keepCut, must, outsideOf, SIDES, BACK, USUAL, emptyDraft, drawDraft, gaps } from './roomplan.js';
import { differ, distinct, insides, layouts } from './readings.js';
import { describes, factsFrom, homeSizeIn } from './describe.js';
import { bare, floorsIn, overs, withoutFiles } from './floorwords.js';
import { LONG, WIDE, isStairs, orient, stairSize } from './stairway.js';
import { FLOORS, belowOf, seat, stairsUp, well } from './storeys.js';
import { clean, no, roomsIn, roomsWithSides, sidesIn, sizeIn, unsure, yes } from './roomwords.js';

const REL = ['ahead', 'right', 'behind', 'left'], WORDS = { ahead: 'straight ahead', right: 'on the right', left: 'on the left', behind: 'behind you' };
const LABEL = { left: 'Left', ahead: 'Straight ahead', right: 'Right', behind: 'Behind you' };
const NAME = { living: 'Living room', open: 'Open plan room', bedroom: 'Bedroom', kitchen: 'Kitchen', dining: 'Dining room', bathroom: 'Bathroom', office: 'Study', hallway: 'Hallway', storage: 'Store room', outdoor: 'Balcony', garage: 'Garage', other: 'Other room', stairs: 'Staircase' };
const LEAF = ['bathroom', 'storage', 'outdoor', 'garage'], NOWINDOW = ['storage', 'outdoor', 'garage'], AIRY = ['living', 'dining', 'kitchen', 'open', 'hallway'];
export const heading = (r) => r.side ?? r.facing ?? 'up'; // the way you look when you walk into a room
export const toSide = (r, rel) => SIDES[(SIDES.indexOf(heading(r)) + REL.indexOf(rel)) % 4];
export const toRel = (r, side) => REL[(SIDES.indexOf(side) - SIDES.indexOf(heading(r)) + 4) % 4];
const across = (r) => heading(r) === 'up' || heading(r) === 'down'; // width on the blueprint is width as you walk in
const list = (names) => new Intl.ListFormat('en').format(names), low = (n) => (/^[A-Z][a-z]/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n), the = (r) => `the ${low(r.name)}`;
const m = (v) => `${v.toFixed(1)} m`, feet = (v) => `${Math.round(v / 0.3048)} ft`;

// A guided conversation goes step by step: all photos first, then one floor after another, each confirmed before the next is drawn.
export const startTalk = (guided = false) => ({ ...(guided ? { guided } : {}), draft: emptyDraft(), photos: [], queue: [{ ask: 'photos' }], waived: [] });
const room = (s, id) => s.draft.rooms.find((r) => r.id === id);
// A home with several floors: `floors` holds the parts of each floor, `at` the one that is talked about. The parts of that one
// are in the state itself, so that everything below works on one floor without knowing about the others.
const PARTS = ['draft', 'queue', 'told', 'complete', 'unplaced', 'described', 'sure', 'cur', 'todo', 'closing', 'more'], at = (s) => s.at ?? 0;
export function onFloor(s, i) {
  if (i === at(s)) return s; const part = (o) => Object.fromEntries(PARTS.map((k) => [k, o[k]])), floors = s.floors.map((f, n) => (n === at(s) ? { name: f.name, ...part(s) } : f)); return { ...s, floors, at: i, ...part(floors[i]) };
}
// An earlier state of the open floor with the other floors as they are now.
export const keepFloors = (now, old) => (old.floors ? { ...old, floors: onFloor(at(now) === at(old) ? onFloor(now, at(now) ? 0 : 1) : now, at(old)).floors } : old);
// The open floor as it was after an earlier answer. If the home had fewer or more floors then, only its rooms go back: no floor is lost.
export const stepBack = (now, old) => ((now.floors?.length ?? 1) === (old.floors?.length ?? 1) ? keepFloors(now, old) : { ...now, draft: { ...((old.at ?? 0) === at(now) ? old.draft : now.draft) } });
export function dropFloor(state) { const s = structuredClone(onFloor(state, 0)); s.floors.pop(); if (s.floors.length < 2) { delete s.floors; delete s.at; } return s; }
export const draftsOf = (s) => (s.floors ? s.floors.map((f, i) => ({ name: f.name, draft: i === at(s) ? s.draft : f.draft })) : [{ name: null, draft: s.draft }]);
export const allRooms = (s) => draftsOf(s).flatMap((f, floor) => f.draft.rooms.map((r) => ({ ...r, floor })));
const id = (s, p) => `${p}${++s.draft.last}`;
export const photosOf = (s, roomId) => s.photos.filter((p) => p.room === roomId);
const unused = (s) => s.photos.filter((p) => !p.room && !p.skip);
export const free = (s, name) => { const base = name.replace(/ \d+$/, ''), has = (n) => allRooms(s).some((r) => clean(r.name) === clean(n)); if (!has(name)) return name; for (let i = 2; ; i++) if (!has(`${base} ${i}`)) return `${base} ${i}`; };

function addRoom(s, { type, name, from = null, side = null }) {
  if (type === 'stairs') { const host = room(s, from) ?? s.draft.rooms[0], r = { id: id(s, 'r'), type: 'hallway', name: free(s, 'Staircase'), steps: 'up', from: host.id, side: side ?? toSide(host, 'right'), w: WIDE, h: LONG, sized: 'stairs', look: {} }; orient(r, host); s.draft.rooms.push(r); s.draft.links.push({ id: id(s, 'l'), a: host.id, b: r.id, how: 'open' }); return r; }
  const u = USUAL[type], wide = !side || side === 'up' || side === 'down', r = { id: id(s, 'r'), type, name: free(s, name || NAME[type]), from, side, w: wide ? u[0] : u[1], h: wide ? u[1] : u[0], look: {} };
  if (type === 'storage' && /\b(?:closet|wardrobe)\b/i.test(r.name) && !/walk/i.test(r.name) && room(s, from)?.type === 'bedroom') { r.inside = true; r[wide ? 'h' : 'w'] = 0.65; } // a closet in a bedroom has sliding doors
  s.draft.rooms.push(r); if (from) s.draft.links.push({ id: id(s, 'l'), a: from, b: r.id, how: r.inside ? 'sliding' : 'door', ...(r.inside ? { width: 1.6 } : {}) }); return r;
}
const forget = (s, gone) => { const d = s.draft; d.rooms = d.rooms.filter((r) => !gone.has(r.id)); d.links = d.links.filter((l) => !gone.has(l.a) && !gone.has(l.b)); d.openings = d.openings.filter((o) => !gone.has(o.room)); s.queue = s.queue.filter((q) => !gone.has(q.room) && !gone.has(q.other)); for (const p of s.photos) if (gone.has(p.room)) p.room = null; for (const r of d.rooms) if (gone.has(r.next?.id)) delete r.next; };
function removeRoom(s, r) { const gone = new Set([r.id]); for (let n = 0; n !== gone.size;) { n = gone.size; for (const q of s.draft.rooms) if (gone.has(q.from)) gone.add(q.id); } forget(s, gone); return gone.size; }
// Closets, and the bathroom or balcony of a bedroom, belong to that room and go with it. Others behind it are asked about.
const behind = (s, r) => { const out = []; for (const list = [r]; list.length;) for (const q of s.draft.rooms.filter((x) => x.from === list[0].id).concat([null])) { if (!q) list.shift(); else { out.push(q); list.push(q); } } return out; };
function takeAway(s, r) {
  if (isStairs(r) && (r.steps === 'well' || s.floors?.length > at(s) + 1)) return 'The stairs join two floors, so they cannot be removed. You can move them, for example: move the staircase to the left.';
  if (!r.from) return `${r.name} is the first room ${at(s) ? 'at the top of the stairs' : 'behind the front door'}, so it cannot be removed. You can change its name, type or size.`;
  const more = behind(s, r); if (more.some((q) => !(q.inside || (LEAF.includes(q.type) && r.type === 'bedroom' && q.from === r.id)))) { s.queue = s.queue.filter((q) => q.ask !== 'gone'); s.queue.unshift({ ask: 'gone', room: r.id }); return ''; } return gone(s, r, more);
}
function gone(s, r, more) { const host = room(s, r.from), rel = WORDS[toRel(host, r.side)]; removeRoom(s, r); return `I removed ${list([r, ...more].map(the))}. To put a new room there, type for example: add a ${low(r.name.replace(/ \d+$/, ''))} ${rel === 'behind you' ? 'behind me' : rel} in ${the(host)}${r.type === 'bedroom' ? ', with an attached toilet' : ''}.`; }
// Only this room goes: the rooms behind it are entered from the room before it.
function lift(s, r) { const host = room(s, r.from); for (const q of s.draft.rooms) if (q.from === r.id) { if (q.inside) { removeRoom(s, q); continue; } const l = s.draft.links.find((v) => v.a === r.id && v.b === q.id); q.from = host.id; if (l) l.a = host.id; if (q.side !== r.side) moveTo(s, q, r.side); } }
const aboutRoom = (s, r) => (isStairs(r) ? [] : [...(unused(s).length ? [{ ask: 'shots', room: r.id }] : []), ...(LEAF.includes(r.type) ? [] : [{ ask: 'doors', room: r.id }]), ...(r.inside ? [] : [{ ask: 'size', room: r.id }]), ...(NOWINDOW.includes(r.type) ? [] : [{ ask: 'windows', room: r.id }])]);

// Joins a new room to `from`, or two rooms that exist. The questions that follow are put first or last in the queue.
function join(s, from, side, what) {
  const first = [];
  if (what.id) { if (what.id === from.id) return first; const l = s.draft.links.find((q) => (q.a === from.id && q.b === what.id) || (q.b === from.id && q.a === what.id)); if (l) { if (l.how === 'wall') l.how = 'door'; } else s.draft.links.push({ id: id(s, 'l'), a: from.id, b: what.id, how: 'door' }); return first; }
  const made = []; for (let i = 0; i < (what.count ?? 1); i++) made.push(addRoom(s, { ...what, from: from.id, side }));
  for (const r of made) { if (AIRY.includes(r.type) && AIRY.includes(from.type)) first.push({ ask: 'how', room: r.id }); const other = s.draft.rooms.filter((q) => q !== r && q.from === from.id && q.side === side).at(-1); if (other) first.push({ ask: 'order', room: r.id, other: other.id }); s.queue.push(...aboutRoom(s, r)); }
  return first;
}
// Puts the finishing questions at the end, once each.
function tail(s) {
  if (s.queue.length) return; if (!s.draft.rooms.length) { s.queue.push({ ask: 'first' }); return; }
  const p = unused(s)[0]; const gap = !p && gaps(s.draft).find((g) => !s.waived.includes(g.key)); s.queue.push(p ? { ask: 'loose', photo: p.id } : gap ? { ask: 'gap', gap, room: gap.beside[0].id } : s.complete ? { ask: s.guided && s.described && !s.sure ? 'right' : 'done' } : { ask: 'missing' });
}
// What the answers cannot both be true about comes before anything else.
function doubts(s) {
  s.queue = s.queue.filter((q) => q.ask !== 'fit' && q.ask !== 'apart'); keepCut(s.draft); const { trouble } = drawDraft(s.draft), key = (t) => `${t.kind}:${t.room}:${t.other}`, open = trouble.filter((t) => t.kind !== 'window' && !s.waived.includes(key(t)));
  s.unplaced = trouble.filter((t) => t.kind === 'room').map((t) => t.room); s.queue.unshift(...open.map((t) => ({ ask: t.kind === 'room' ? 'fit' : 'apart', room: t.room, other: t.other, key: key(t) })));
}

// What to ask now: { ask, text, options: [{ v, label, main? }], many?, photos?, chosen?, room?, sides?, hint }
export function question(s) {
  const q = s.queue[0], r = room(s, q.room), o = room(s, q.other), opt = (v, label, more) => ({ v, label, ...more }), skip = opt('skip', 'Not sure'), guess = (p) => p?.guess;
  const seen = [...new Set(s.photos.filter((p) => !p.room && !p.skip && guess(p)?.type).map((p) => p.guess.type))], kinds = [...seen, ...['living', 'bedroom', 'kitchen', 'bathroom', 'dining', 'hallway', 'outdoor', 'storage', 'office', 'open', 'garage', 'other'].filter((t) => !seen.includes(t))];
  const another = (t) => (t !== 'other' && s.draft.rooms.some((v) => v.type === t) ? `Another ${low(NAME[t])}` : NAME[t]);
  const walls = (room, skipIn) => { const e = ['left', 'ahead', 'right', 'behind'].map((rel) => ({ rel, side: toSide(room, rel), label: LABEL[rel] })); return skipIn ? e.filter((v) => v.rel !== 'behind') : e; }, into = (x) => (x.from ? `Walk into ${the(x)} from ${the(room(s, x.from))}` : at(s) ? `Come up the stairs into ${the(x)}` : `Stand at the front door and look into ${the(x)}`);
  const all = { ...q, text: '', options: [], hint: 'Type your answer' };
  switch (q.ask) {
    case 'photos': if (s.later) return { ...all, text: s.photos.length ? `${s.photos.length === 1 ? 'One photo is' : `${s.photos.length} photos are`} here, and I kept your description. Add more photos, or press the button and I draw the ground floor.` : 'Please add the photos of all rooms first. I kept your description and use it as soon as the photos are here.', options: [opt('go', s.photos.length ? 'All photos are added' : 'Continue without photos', { main: s.photos.length > 0 })], hint: 'Add photos with the button above' }; return { ...all, text: s.photos.length ? 'Add more photos if you have them. When all are here, press the button, or describe the whole home in one message.' : 'Let’s draw your home from photos. First add the photos of every room, two to four for each. Stand in a corner so that walls, doors and windows show. You can also describe the whole home in one message.', options: [opt('go', s.photos.length ? 'All photos are added' : 'Continue without photos', { main: s.photos.length > 0 })], hint: 'Or describe the whole home here' };
    case 'entrance': return { ...all, text: 'Which photo shows the first room you walk into from the front door?', photos: s.photos.map((p) => p.id), options: [opt('skip', 'None of these')], hint: 'A photo number, or describe the whole home' };
    case 'first': { const p = s.photos.find((v) => v.id === q.photo), g = guess(p)?.type; return { ...all, photo: q.photo, text: g ? `This looks like ${/^[aeiou]/i.test(NAME[g]) ? 'an' : 'a'} ${low(NAME[g])}. Is that right?` : 'What is the first room you walk into from the front door?', options: [...(g ? [opt(g, 'Yes, that is right', { main: true })] : []), ...['living', 'hallway', 'open', 'kitchen', 'dining', 'other'].filter((t) => t !== g).map((t) => opt(t, NAME[t]))], hint: 'Name the room, or describe the whole home' }; }
    case 'shots': { const have = photosOf(s, r.id), groups = new Set(have.map((p) => guess(p)?.group).filter(Boolean)), same = unused(s).filter((p) => (groups.size ? groups.has(guess(p)?.group) : guess(p)?.type === r.type)), group = guess(same[0])?.group, picked = same.filter((p) => !group || guess(p)?.group === group); return { ...all, text: `Which ${have.length ? 'other ' : ''}photos show ${the(r)}?${picked.length ? ' I marked the ones I think belong here.' : ''}`, photos: unused(s).map((p) => p.id), many: true, chosen: picked.map((p) => p.id), options: [opt('none', have.length ? 'No others' : 'No photo of it')], hint: 'Choose photos, or type their numbers' }; }
    case 'doors': { const near = s.draft.rooms.filter((v) => v !== r && v.id !== r.from && v.from !== r.id && !isStairs(v) && !s.draft.links.some((l) => (l.a === r.id && l.b === v.id) || (l.b === r.id && l.a === v.id)) && !LEAF.includes(v.type)); return { ...all, text: `Which ${s.draft.rooms.some((v) => v.from === r.id) ? 'other ' : ''}rooms can you walk into from ${the(r)}?`, many: true, count: true, options: [opt('none', s.draft.rooms.some((v) => v.from === r.id) ? 'No other rooms' : 'None'), ...kinds.map((t) => opt(`+${t}`, another(t))), ...near.slice(0, 6).map((v) => opt(v.id, `${v.name} (already drawn)`, { known: true }))], hint: 'For example: master bedroom on the right, kitchen on the left' }; }
    case 'where': return { ...all, text: `${into(r)}. Where is ${/^\d/.test(q.what.name) || q.what.count > 1 ? `the door to the ${q.what.count} ${low(q.what.name)}s` : `the ${low(q.what.name)}`}?`, sides: walls(r), options: [...walls(r).map((v) => opt(v.rel, v.label)), skip], hint: 'Left, right, straight ahead or behind you' };
    case 'move': return { ...all, text: `${into(r)}. On which side is the ${low(q.what.name)}?`, sides: walls(r), options: [...walls(r).map((v) => opt(v.rel, v.label)), skip], hint: 'Left, right, straight ahead or behind you' };
    case 'kind': return { ...all, text: 'What kind of room is it?', options: kinds.map((t) => opt(t, NAME[t])), hint: 'Or type the name of the room' };
    case 'how': return { ...all, text: `Is there a door between ${the(room(s, r.from))} and ${the(r)}, or is it open?`, options: [opt('door', 'A door'), opt('open', 'It is open'), skip], hint: 'Door or open' };
    case 'order': { const host = room(s, r.from), side = toRel(host, r.side), deep = side === 'left' || side === 'right'; return { ...all, text: `${r.name} and ${low(o.name)} are both ${WORDS[side]}. ${deep ? `Which door do you pass first, coming into ${the(host)}?` : 'Which one is further left?'}`, options: [opt('this', r.name), opt('other', o.name), skip], hint: 'Type the name of the room' }; }
    case 'size': { const g = photosOf(s, r.id).map((p) => p.guess).find((v) => v?.width && v?.depth); return { ...all, text: `How big is ${the(r)}? Give the width from left to right as you walk in, then the depth. A guess is fine.`, sides: walls(r, true), options: [...(g ? [opt('photo', `About ${m(g.width)} x ${m(g.depth)}, as in the photo`)] : []), opt('small', 'Small'), opt('usual', 'Usual'), opt('large', 'Large'), skip], hint: 'For example 12 x 14 feet, or 3.6 x 4.2 m' }; }
    case 'windows': { const n = Math.max(0, ...photosOf(s, r.id).map((p) => p.guess?.windows ?? 0)); return { ...all, text: `${into(r)}. Which walls have a window?${n ? ` I can see ${n === 1 ? 'one' : n} in a photo.` : ''}`, sides: walls(r), many: true, count: true, options: [...walls(r).map((v) => opt(v.rel, v.label)), opt('none', 'No windows')], hint: 'For example: two on the left, one straight ahead' }; }
    case 'fit': return { ...all, text: `There is not enough space for ${the(r)} beside ${the(o)}. ${r.sized || o.sized ? 'One of the sizes may be wrong.' : 'It may be on another wall.'} What should change?`, options: [...(r.sized ? [opt('a', `Size of ${the(r)}`)] : []), ...(o.sized ? [opt('b', `Size of ${the(o)}`)] : []), opt('side', 'It is on another wall'), ...(r.sized || o.sized ? [opt('loose', 'Let the app choose the sizes')] : []), opt('leave', 'Leave it out for now')], hint: 'Choose what is wrong' };
    case 'apart': return { ...all, text: `You said ${the(r)} and ${the(o)} are joined, but they do not touch on the blueprint. Can you walk straight from one into the other?`, options: [opt('no', 'No, you cannot'), opt('yes', 'Yes, I will fix it by hand')], hint: 'Yes or no' };
    case 'loose': { const g = guess(s.photos.find((p) => p.id === q.photo))?.type; return { ...all, photo: q.photo, text: `This photo is not used yet.${g ? ` It looks like a ${low(NAME[g])}.` : ''} Which room is it?`, options: [...s.draft.rooms.filter((v) => v.steps !== 'well').map((v) => opt(v.id, v.name)), opt('new', 'A room not drawn yet'), opt('skip', 'Do not use it')], hint: 'Type the name of the room' }; }
    case 'gap': return { ...all, room: undefined, box: q.gap.rect, text: `There is an empty space of about ${sizeText(q.gap.w, q.gap.h)} beside ${list(q.gap.beside.slice(0, 2).map((v) => the(room(s, v.id))))}. What is it?`, options: [...['storage', 'hallway', 'bathroom', 'other'].map((t) => opt(t, NAME[t])), opt('leave', 'Leave it empty')], hint: 'Or type the name of the room' };
    case 'gapdoor': return { ...all, text: `From which room do you walk into ${the(r)}?`, options: [...q.beside.map((v) => opt(v.id, room(s, v.id).name)), skip], hint: 'Type the name of the room' };
    case 'gone': { const more = behind(s, r); return { ...all, text: `You walk through ${the(r)} to ${list(more.map(the))}. Remove ${more.length === 1 ? 'it' : 'them'} too?`, options: [opt('only', `Only ${the(r)}`, { main: true }), opt('all', `Remove all ${more.length + 1}`), opt('keep', 'Remove nothing')], hint: 'Choose what to remove' }; }
    case 'which': return { ...all, room: undefined, text: q.step === 'rooms' ? 'Your words can mean more than one home. I drew the most likely one. Which picture is like yours?' : 'And the windows and closets: which picture is right?', options: [...q.list.map((c, i) => opt(String(i), i ? `Plan ${i + 1}` : 'Plan 1 (drawn)', { draft: c.draft })), opt('none', 'None of these')], hint: 'Choose a picture, or type what is different' };
    case 'right': {
      const i = at(s), up = s.next?.length ? low(FLOORS[s.next[0].floor]) : null, count = i + 1 + (s.next?.length ?? 0), name = count > 1 || i ? low(FLOORS[i]) : 'plan', eg = s.draft.rooms.find((v) => v.type === 'bathroom' && v.from) ?? s.draft.rooms.find((v) => v.from && !isStairs(v));
      return { ...all, text: q.help ? `Type what is wrong with the ${name}, one thing at a time. For example: ${eg ? `“move ${the(eg)} to the left”, ` : ''}“kitchen is 12 x 10 feet” or “remove ${eg ? the(eg) : 'the store room'}”. You can also describe the ${name} again, or change it with the tools on the left.` : `${count > 1 ? `Step ${i + 1} of ${count}: the ${name}. ` : ''}Please compare the drawing with your home. Is the ${name} right?${up ? ` If it is, we go on with the ${up}.` : ''}`, options: [opt('yes', up ? `Yes, go on with the ${up}` : i ? 'Yes, finish my home' : 'Yes, it is right', { main: true }), ...(q.help ? [] : [opt('no', 'Something is wrong')])], hint: 'Yes, or type what is different' };
    }
    case 'above': return { ...all, text: `The ${low(FLOORS[at(s)])} is ready, and it has stairs going up. Shall we go on with the ${low(FLOORS[at(s) + 1])}? Describe it in one message, starting where you arrive at the top of the stairs.`, options: [opt('up', 'Start with a landing'), opt('no', 'No, this is all')], hint: `Describe the ${low(FLOORS[at(s) + 1])}` };
    case 'missing': return { ...all, text: `${s.photos.length && s.photos.every((p) => p.room) ? 'All photos are used. ' : ''}${s.floors ? s.floors[at(s)].name : 'The blueprint'} has ${s.draft.rooms.length} ${s.draft.rooms.length === 1 ? 'room' : 'rooms'}. Is any room missing?`, options: [opt('no', 'No, all are there', { main: true }), ...kinds.map((t) => opt(`+${t}`, another(t)))], hint: 'Or type the missing room' };
    case 'from': return { ...all, text: `From which room do you walk into the ${low(q.what.name)}?`, options: s.draft.rooms.filter((v) => !['storage'].includes(v.type) && !isStairs(v)).map((v) => opt(v.id, v.name)), hint: 'Type the name of the room' };
    default: { const out = (s.unplaced ?? []).map((v) => room(s, v)?.name).filter(Boolean), about = s.draft.rooms.filter((v) => !v.sized && !v.inside).length; return { ...all, ask: 'done', text: `Your blueprint is ready.${out.length ? ` Not drawn, because there was no space: ${list(out.map(low))}.` : ''}${about ? ` ${about === 1 ? 'One room has' : `${about} rooms have`} a guessed size, marked “guess”. Type a size to correct it, such as “kitchen is 10 x 12 feet”.` : ''} You can fix walls, doors and windows with the tools on the left.`, options: [opt('3d', 'See it in 3D', { main: true }), opt('more', 'Add a room'), ...(at(s) === (s.floors?.length ?? 1) - 1 && at(s) < 3 ? [opt('up', 'Add a floor above')] : [])], hint: 'Type a correction' }; }
  }
}

const setSize = (r, a, b, how) => { if (r.steps === 'up') return void stairSize(r, a, b ?? Math.max(r.w, r.h)); const w = a ?? null, d = b ?? null; if (across(r)) { r.w = w ?? r.w; r.h = d ?? r.h; } else { r.h = w ?? r.h; r.w = d ?? r.w; } if (how) r.sized = how; else delete r.sized; };
const reset = (r) => { if (isStairs(r)) return void stairSize(r, WIDE, LONG); const u = USUAL[r.type]; setSize(r, u[0], u[1]); };
const addWindows = (s, r, rel, n) => { const side = toSide(r, rel); s.draft.openings = s.draft.openings.filter((o) => !(o.type === 'window' && o.room === r.id && o.side === side)); for (let i = 0; i < n; i++) s.draft.openings.push({ id: id(s, 'o'), room: r.id, side, type: 'window', width: r.type === 'bathroom' ? 0.6 : 1.3 }); };
// Windows go in outside walls only.
const noSpace = (s, r, only) => { const bad = drawDraft(s.draft).trouble.filter((t) => t.kind === 'window' && t.room === r.id).map((t) => toRel(r, t.side)).filter((rel) => !only || rel === only); return bad.length ? `On the blueprint another room fills the wall ${list(bad.map((b) => WORDS[b]))}, so I cannot draw that window yet. It appears if the wall becomes free.` : ''; };
const counted = (t, at) => { const w = /(?:^|\W)(\d|one|two|three|four)\b[^,;.]*$/.exec(clean(t).slice(0, at)); return w ? Math.min(4, { one: 1, two: 2, three: 3, four: 4 }[w[1]] ?? Number(w[1])) : 1; };
const NONE = 'I did not understand that. ';

// Takes one answer: { pick: [values] } from the buttons or photos, or { text }. Returns { state, say, understood }.
export function reply(state, input) { const r = answer(state, input); return r.understood ? firm(r) : r; }
// A correction that no longer lets the floor be one rectangle: its rooms are placed anew, with everything that was corrected.
function firm(r) {
  const s = r.state, d = s.draft; if (!d.cut || !d.box || !must(d) || arrange(d).box) return r; const got = drawOne({ ...s }, factsBack(d), true, true)?.state; if (!got?.draft.cut) return r;
  got.queue = s.queue.filter((q) => !['fit', 'apart', 'which'].includes(q.ask) && (!q.room || got.draft.rooms.some((v) => v.id === q.room))); got.told = s.told; delete got.sure; tail(got); matchPhotos(got); const t = relevel(got); delete t.redrawn; return { ...r, state: t, say: `${r.say} I placed the rooms of this floor anew, so that it stays one rectangle. Please check it.`.trim() };
}
function answer(state, { pick = null, text = '', room: gives = null, plain = false }) {
  if (state.queue[0].ask === 'photos' && state.guided) {
    if (waits(state, text)) return { state: { ...state, later: [state.later, text].filter(Boolean).join('\n') }, say: '', understood: true };
    if (state.later && (pick || /^(?:done|all|ready|continue|go|that'?s all|finished|next|ok|yes)/i.test(text.trim()))) return reply({ ...state, later: undefined, ready: true }, { text: state.later });
  }
  if (state.queue[0].ask === 'above' && !pick && !plain && text && !no(clean(text)) && !floorsIn(text, at(state)).floors.some((f) => f.told)) { const got = reply(state, { text: `Upstairs: ${text}` }); if (got.understood) return got; }
  if (!pick && !gives && !plain && text) { const other = elsewhere(state, text); if (other) return other; }
  const s = structuredClone(state), q = s.queue[0], t = clean(text), end = (say = '', understood = true) => { if (!understood) return { state, say, understood }; doubts(s); tail(s); const lined = relevel(s), anew = lined.redrawn ?? []; delete lined.redrawn; const t = hop(lined); return { state: t.state, say: [say, anew.length ? `I drew the ${list(anew.map((i) => low(FLOORS[i])))} again, so that it fits on the floor below.` : '', t.say].filter(Boolean).join(' '), understood }; };
  const more = !pick && newRooms(state, text); if (more) return more;
  if (!pick && state.draft.rooms.length && MAKE.test(t) && /\b(?:a|another|new|extra|one more) (?:new |extra )?(?:room|space)\b/.test(t) && !roomsIn(t, state.draft.rooms).some((g) => !g.id)) return { state, understood: true, say: 'What kind of room is it? Type for example: add a bedroom on the left of the living room, with an attached toilet.' };
  const home = !pick && homeIn(state, text); if (home) { const got = drawHome(state, homeFacts(state, text, home.drawn, home.from), !home.drawn.length); if (got) return { ...got, understood: true }; }
  if (!pick) { const one = gives && room(s, gives), said = one ? takeAway(s, one) || `${one.name} leads to other rooms.` : correct(s, t, q); if (said) { s.queue = s.queue.filter((v) => v.ask !== 'which'); return end(said); } }
  const r = room(s, q.room), next = (...more) => { s.queue.shift(); s.queue.unshift(...more); return end(); }, v = pick?.[0], numbers = () => (t.match(/\d+/g) ?? []).map((n) => s.photos[Number(n) - 1]?.id).filter(Boolean), sure = () => v === 'skip' || (!pick && unsure(t));
  switch (q.ask) {
    case 'photos': { if (pick || !t || /^(?:done|all|ready|continue|go|that'?s all|finished|next|ok)/.test(t)) return next(s.photos.length ? { ask: 'entrance' } : { ask: 'first' }); const got = roomsWithSides(t); if (!got.length) return end(NONE + 'Add photos with the button above, or press Continue.', false); s.queue = [{ ask: 'first' }]; return reply(s, { text }); }
    case 'entrance': { const ph = pick ? (v === 'skip' ? null : v) : numbers()[0]; if (!pick && !ph) { if (roomsIn(t).length) { s.queue[0] = { ask: 'first' }; return reply(s, { text }); } if (!no(t) && !unsure(t)) return end(NONE + 'Choose a photo or type its number.', false); } return next({ ask: 'first', photo: ph ?? undefined }); }
    case 'first': {
      const p = s.photos.find((f) => f.id === q.photo), got = pick ? [{ room: { type: v, name: p?.guess?.type === v && p.guess.name ? p.guess.name : NAME[v], count: 1 } }] : yes(t) && p?.guess?.type ? [{ room: { type: p.guess.type, name: NAME[p.guess.type] } }] : roomsWithSides(t);
      if (!got.length) { if (t && t.length < 30 && !no(t) && !unsure(t) && !/\d/.test(t)) got.push({ room: { type: 'other', name: text.trim() } }); else return end(NONE + 'Type the name of the room, such as living room.', false); }
      const root = addRoom(s, { type: got[0].room.type, name: got[0].room.name }); if (p) p.room = root.id; s.queue.shift(); s.queue.push(...aboutRoom(s, root)); const first = got.slice(1).flatMap((g) => (g.side ? join(s, root, toSide(root, g.side), g.room) : [{ ask: 'where', room: root.id, what: g.room }])); s.queue.unshift(...first); return end();
    }
    case 'shots': { const ids = pick ? pick.filter((x) => s.photos.some((p) => p.id === x)) : numbers(); if (!pick && !ids.length && !no(t) && !unsure(t)) return end(NONE + 'Choose the photos, or type their numbers.', false); for (const p of s.photos) if (ids.includes(p.id)) p.room = r.id; return next(); }
    case 'doors': {
      const got = pick ? pick.filter((x) => USUAL[x.slice(1)] || room(s, x)).reduce((a, x) => { const same = a.find((g) => g.key === x); if (same) same.room.count++; else a.push({ key: x, room: x[0] === '+' ? { type: x.slice(1), name: NAME[x.slice(1)], count: 1 } : { ...room(s, x), count: 1 } }); return a; }, []) : roomsWithSides(t, s.draft.rooms).filter((g) => g.room.id !== r.id && !(g.room.id && (g.room.id === r.from || room(s, g.room.id)?.from === r.id)));
      if (!got.length && !pick && !no(t) && !unsure(t)) return end(NONE + 'Name the rooms, such as “bedroom and kitchen”, or type no.', false);
      s.queue.shift(); const first = []; for (const g of got) if (g.room.id || g.side) first.push(...join(s, r, g.side && toSide(r, g.side), g.room.id ? { id: g.room.id } : g.room)); else for (let i = 0; i < g.room.count; i++) first.push({ ask: 'where', room: r.id, what: { type: g.room.type, name: g.room.count > 1 ? `${['first', 'second', 'third', 'fourth', 'fifth', 'sixth'][i]} ${low(g.room.name)}` : g.room.name, plain: g.room.name, count: 1 } });
      s.queue.unshift(...first); return end();
    }
    case 'where': { const rel = pick ? v : sidesIn(t)[0]?.side; if (!rel && !unsure(t)) return end(NONE + 'Is it left, right, straight ahead or behind you?', false); const used = (side) => s.draft.rooms.filter((x) => x.from === r.id && x.side === side).length, side = !rel || rel === 'skip' ? ['ahead', 'right', 'left'].map((x) => toSide(r, x)).sort((a, b) => used(a) - used(b))[0] : toSide(r, rel); s.queue.shift(); s.queue.unshift(...join(s, r, side, { type: q.what.type, name: q.what.plain ?? q.what.name, count: q.what.count })); return end(!rel || rel === 'skip' ? `I put it ${WORDS[toRel(r, side)]} for now. You can tell me later if it is somewhere else.` : ''); }
    case 'how': { const how = pick ? v : /\bopen|no door|without/.test(t) ? 'open' : /\bdoor|closed|yes/.test(t) ? 'door' : unsure(t) ? 'skip' : null; if (!how) return end(NONE + 'Is there a door, or is it open?', false); if (how !== 'skip') s.draft.links.find((l) => l.b === r.id && l.a === r.from).how = how; return next(); }
    case 'order': { const o = room(s, q.other), which = pick ? v : roomsIn(t, [r, o])[0]?.id === r.id ? 'this' : roomsIn(t, [r, o])[0]?.id === o.id ? 'other' : unsure(t) ? 'skip' : null; if (!which) return end(NONE + `Type ${low(r.name)} or ${low(o.name)}.`, false); if (which !== 'skip') { const host = room(s, r.from), rel = toRel(host, r.side), near = rel === 'left' || rel === 'right' ? BACK[heading(host)] : toSide(host, 'left'); r.next = { id: o.id, dir: which === 'this' ? near : BACK[near] }; delete r.along; } return next(); }
    case 'size': {
      if (sure()) return next(); const u = USUAL[r.type], k = { small: 0.82, usual: 1, large: 1.25 }[v] ?? (/^small/.test(t) ? 0.82 : /^(?:usual|normal|medium|average)/.test(t) ? 1 : /^(?:large|big)/.test(t) ? 1.25 : null);
      if (k) { setSize(r, u[0] * k, u[1] * k); return next(); } if (v === 'photo') { const g = photosOf(s, r.id).map((p) => p.guess).find((x) => x?.width && x?.depth); setSize(r, g.width, g.depth); return next(); }
      const z = sizeIn(t); if (!z) return end(NONE + 'Give two numbers, such as 12 x 14 feet, or type not sure.', false); setSize(r, z.a, z.b, 'said'); s.queue.shift(); return end(sizeSaid(r, z));
    }
    case 'windows': { if (pick) { for (const rel of REL) addWindows(s, r, rel, pick.filter((x) => x === rel).length); s.queue.shift(); return end(noSpace(s, r)); } const got = sidesIn(t); if (!got.length && !no(t) && !unsure(t)) return end(NONE + 'Say which walls, such as “left and straight ahead”, or type no.', false); const parts = t.split(/[,;.]+|\band\b/); for (const rel of REL) addWindows(s, r, rel, got.some((g) => g.side === rel) ? parts.reduce((n, p) => { const g = sidesIn(p).find((x) => x.side === rel); return n + (g ? counted(p, g.from) : 0); }, 0) : 0); s.queue.shift(); return end(noSpace(s, r)); }
    case 'fit': {
      const o = room(s, q.other), which = pick ? v : /wall|side/.test(t) ? 'side' : /leave|skip|out/.test(t) ? 'leave' : /app|choose|you/.test(t) || unsure(t) ? 'loose' : roomsIn(t, [r, o])[0]?.id === o.id ? 'b' : roomsIn(t, [r, o])[0]?.id === r.id ? 'a' : null; if (!which) return end(NONE + 'Choose one of the buttons.', false);
      if (which === 'leave') { s.waived.push(q.key); return next(); } if (which === 'side') { s.waived.push(q.key); const from = room(s, r.from); return next({ ask: 'move', room: from.id, move: r.id, key: q.key, what: { name: r.name, count: 1 } }); }
      if (which === 'loose') { for (const x of s.draft.rooms) if (x === r || x === o || x.from === o.id) { if (x.sized) reset(x); delete x.along; } return next(); } const x = which === 'a' ? r : o; reset(x); s.waived.push(q.key); return next({ ask: 'size', room: x.id });
    }
    case 'move': { const rel = pick ? v : sidesIn(t)[0]?.side; if (!rel && !unsure(t)) return end(NONE + 'Is it left, right, straight ahead or behind you?', false); s.waived = s.waived.filter((k) => k !== q.key); if (rel && rel !== 'skip') moveTo(s, room(s, q.move), toSide(r, rel)); else s.waived.push(q.key); return next(); }
    case 'apart': { const joined = pick ? v === 'yes' : yes(t) ? true : no(t) ? false : null; if (joined === null) return end(NONE + 'Type yes or no.', false); if (joined) s.waived.push(q.key); else { const l = s.draft.links.find((x) => x.a === q.room && x.b === q.other); if (l) l.how = 'wall'; } return next(); }
    case 'loose': { const p = s.photos.find((x) => x.id === q.photo), got = pick ? null : roomsIn(t, s.draft.rooms)[0], which = pick ? v : got?.id ?? (got ? 'new' : no(t) || unsure(t) ? 'skip' : null); if (!which) return end(NONE + 'Type the name of a room.', false); if (which === 'skip') { p.skip = true; return next(); } if (which !== 'new') { p.room = which; return next(); } const type = got?.type ?? p.guess?.type; return next(type ? { ask: 'from', what: { type, name: got?.name ?? NAME[type], count: 1 }, photo: p.id } : { ask: 'kind', photo: p.id }); }
    case 'kind': { const got = pick ? { type: v, name: NAME[v] } : roomsIn(t)[0] ?? (t && !no(t) ? { type: 'other', name: text.trim().slice(0, 30) } : null); if (!got) return end(NONE + 'Type the name of the room.', false); return next({ ask: 'from', what: { type: got.type, name: got.name, count: 1 }, photo: q.photo }); }
    case 'from': { const from = pick ? room(s, v) : room(s, roomsIn(t, s.draft.rooms).find((g) => g.id)?.id); if (!from) return end(NONE + 'Type the name of a room on the blueprint.', false); return next({ ask: 'where', room: from.id, what: q.what }); }
    case 'gap': {
      const got = pick ? (USUAL[v] ? { type: v, name: NAME[v] } : null) : roomsIn(t)[0] ?? (no(t) || unsure(t) || /leave|empty/.test(t) ? null : { type: 'other', name: text.trim().slice(0, 30) }); s.waived.push(q.gap.key); if (!got) return next();
      const { beside, w, h } = q.gap, x = addRoom(s, { type: got.type, name: got.name, from: beside[0].id, side: beside[0].side }); Object.assign(x, { w, h, along: beside[0].along }); s.draft.links.at(-1).how = 'wall'; return next({ ask: 'gapdoor', room: x.id, beside });
    }
    case 'gapdoor': { const from = pick ? v : roomsIn(t, s.draft.rooms).find((g) => g.id)?.id ?? (unsure(t) || no(t) ? 'skip' : null), b = q.beside.find((x) => x.id === from); if (!b && from !== 'skip') return end(NONE + `It touches ${list(q.beside.map((x) => the(room(s, x.id))))}. Which one?`, false); if (b) { Object.assign(r, { from: b.id, side: b.side, along: b.along }); Object.assign(s.draft.links.find((l) => l.b === r.id), { a: b.id, how: 'door' }); } return next(); }
    case 'gone': {
      const what = pick ? v : /\b(?:only|just)\b/.test(t) ? 'only' : no(t) ? 'only' : /\b(?:keep|nothing|cancel|stop)\b/.test(t) ? 'keep' : /\ball\b|both|them|too/.test(t) || yes(t) ? 'all' : null; if (!what) return end(NONE + 'Choose one of the buttons.', false);
      s.queue.shift(); if (what === 'keep') return end('Nothing was removed.'); if (what === 'only') lift(s, r); return end(gone(s, r, what === 'all' ? behind(s, r) : []));
    }
    case 'which': {
      const n = pick ? Number(v) : /^(?:plan |picture |number )?([1-4])\b/.exec(t)?.[1] - 1 || ({ first: 0, second: 1, third: 2, fourth: 3 }[/\b(first|second|third|fourth)\b/.exec(t)?.[1]] ?? (yes(t) ? 0 : /^(?:plan |picture |number )?1\b/.test(t) ? 0 : NaN)), c = q.list[n];
      if (!c) { s.queue.shift(); if (v === 'none' || no(t) || unsure(t)) return end('Type what is different, such as “move the bathroom to the right”, or describe the home again.'); tail(s); return reply(s, { text }); }
      s.queue = []; if (n) s.draft = structuredClone(c.draft); // the first one is drawn already, perhaps with changes by hand
      if (q.step === 'rooms' && s.told) { const base = { ...s, queue: [{ ask: 'missing' }] }; askInside(s, (R) => build(base, s.told, true, R, Boolean(s.floors)), c.R); }
      // Another ground floor may need other rooms above it, so the floors above are drawn again from the same words.
      if (n && q.step === 'rooms' && s.floors?.slice(at(s) + 1).every((f) => f.told)) { const here = at(s); let t = s; for (let i = here + 1; i < s.floors.length; i++) { const b = belowOf(draftsOf(t)[i - 1].draft); t = onFloor(t, i); if (!b) break; t.draft = { ...t.draft, below: b }; t = drawOne(t, t.told, true, true)?.state ?? t; } matchPhotos(t); Object.assign(s, onFloor(t, here)); } return end();
    }
    case 'right': {
      if (v === 'no' || (!pick && no(t))) { s.queue[0] = { ask: 'right', help: true }; return { state: s, say: '', understood: true }; } if (v !== 'yes' && !yes(t) && !/^(?:next|continue|go on|go ahead|correct|right|perfect|good|fine)\b/.test(t)) return end(NONE + 'Type yes if it is right, or what is different, such as “move the bathroom to the left”.', false);
      s.sure = true; s.queue.shift(); if (s.next?.length) { const [part, ...rest] = s.next, got = drawFloorsOf({ ...s, queue: [{ ask: 'done' }] }, [part], true); if (got) { got.state.next = rest.length ? rest : undefined; return { state: got.state, understood: true, say: got.say.replace(/^I drew this floor from your description\. /, '') }; } delete s.next; return end(`I could not draw the ${low(FLOORS[part.floor])} from your description. Please describe it again.`); }
      if (!s.next && stairsUp(s.draft) && at(s) === (s.floors?.length ?? 1) - 1 && at(s) < 3) s.queue.unshift({ ask: 'above' }); return end();
    }
    case 'above': if (v === 'no' || (!pick && no(t))) return next(); if (v !== 'up') return end(NONE + `Describe the ${low(FLOORS[at(s) + 1])}, for example: there is a landing with a bedroom on the left, 12 x 12 feet.`, false); // falls through
    case 'missing': case 'done': {
      if (v === 'up' || (!pick && /^(?:please )?(?:add|make|create|draw) (?:a |an |one |another |one more )*(?:floor|storey|story|level|upstairs)\b/.test(t) && !roomsIn(t).length)) { const r = addFloor(s), n = r.state, root = addRoom(n, { type: 'hallway', name: 'Landing' }); root.facing = n.draft.below.exit; n.queue = [{ ask: 'doors', room: root.id }, { ask: 'size', room: root.id }]; n.draft = seat(n.draft); return { state: n, understood: true, say: `I added the ${low(n.floors[at(n)].name)} with a landing at the top of the stairs. You can also describe the whole floor in one message.${r.say ? ` ${r.say}` : ''}` }; }
      if (v === 'more') { s.complete = false; return next(); } if (v === 'no' || (!pick && (no(t) || /^(?:done|finish|complete|all there)/.test(t)))) { s.complete = true; return next(); }
      const got = pick ? pick.filter((x) => x[0] === '+').map((x) => ({ room: { type: x.slice(1), name: NAME[x.slice(1)], count: 1 } })) : roomsWithSides(t).filter((g) => !s.draft.rooms.some((x) => clean(x.name) === clean(g.room.name) && q.ask === 'done')); if (!got.length) return end(NONE + (q.ask === 'done' ? 'Try “kitchen is 10 x 12 feet”, “move the bedroom to the left” or “add a balcony”.' : 'Type the missing room, or no.'), false);
      s.complete = false; return next(...got.map((g) => ({ ask: 'from', what: { type: g.room.type, name: g.room.name, count: g.room.count } })));
    }
    default: return end(NONE, false);
  }
}
const sizeSaid = (r, z) => { const [w, d] = across(r) ? [r.w, r.h] : [r.h, r.w], f = z.unit === 'ft' ? feet : m; return `${r.name}: ${f(w)} wide, ${f(d)} deep.${z.sure ? '' : ` I took that as ${z.unit === 'ft' ? 'feet' : 'metres'}.`}`; };
function moveTo(s, r, side) { const swap = (r.side === 'up' || r.side === 'down') !== (side === 'up' || side === 'down'); r.side = side; delete r.any; delete r.along; delete r.next; delete r.spot; delete r.corner; if (r.steps) orient(r, room(s, r.from)); else if (swap) [r.w, r.h] = [r.h, r.w]; s.waived = s.waived.filter((k) => !k.includes(`:${r.id}`)); }

const REMOVE = /^(?:(?:please|can you|could you|ok|okay|no|now|i want to|i want you to|you can)[\s,]+)*(?:remove|delete|erase|get rid of|take (?:out|away)|there is no|there's no)\b/;
// "The kitchen" is the room "Kitchen and dining" if it is the only kitchen.
const kin = (s, g) => { const some = s.draft.rooms.filter((r) => r.type === g.type && !(r.inside && g.type === 'storage' && !/closet|wardrobe/i.test(g.name))); return some.length === 1 ? some[0] : null; };
const MAKE = /\b(?:add|create|build|make|put|place|draw|insert|include|generate|need|want|like|attach|give)\b/, FRESH = /(?:^|\W)(?:a|an|another|one more|one|new|extra|second|third|two|three|\d)\s+(?:(?!(?:to|of|in|into|inside|within|from|by|the|and|on|at|for|with|off|beside|near|next|behind|beyond|attached|connected|\w*room|toilet|kitchen|balcony)\b)[\w-]+\s+){0,3}$/;
const LEAD = 'on|to|from|at|in|off|of|inside|into|behind|beyond|beside|near|by|next to|attached to|connected to|joined to|opposite|straight ahead|straight|ahead|the|my|our|this|that|left|right|hand|side|wall|corner|far|end|front|back';
// "From the left side of the living room create a new bedroom with an attached toilet": new rooms at a room that is there.
export function newRooms(state, text) {
  const s = state, all = s.draft.rooms, t = clean(text).replace(/[.!]+$/, ''); if (!all.length || !MAKE.test(t) || t.split(' ').length > 60 || /[.;] /.test(t) || REMOVE.test(t)) return null;
  const said = roomsIn(t, all).map((g) => { const before = t.slice(0, g.from), fresh = FRESH.test(before) || /\b(?:with|plus|attached|en-?suite)\s+$/.test(before) || (/^(?:attached|en-?suite)\b/.test(t.slice(g.from)) && !/\bthe\s+$/.test(before)); return fresh ? { ...g, id: null } : g.id ? g : /\b(?:the|my|our|this|that)\s+$/.test(before) ? { ...g, id: kin(s, g)?.id ?? null, the: true } : g; }), hosts = said.filter((g) => g.id), fresh = said.filter((g) => !g.id); if (!fresh.length || hosts.length > 1 || fresh.some((g) => g.the) || fresh.some((g) => ['living', 'open'].includes(g.type) && !hosts.length) || fresh.length > 4) return null;
  const host = hosts[0] && room(s, hosts[0].id); let rest = t, side = null;
  if (host) { const word = t.slice(hosts[0].from, hosts[0].to).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), m = new RegExp(`(?:,\\s*)?(?:\\b(?:${LEAD})\\b[\\s-]*)*\\b${word}\\b(?:'s)?(?:[\\s,-]*\\b(?:on|to|at|in|the|its|left|right|hand|side|wall|ahead|straight|opposite)\\b(?! ?\\d))*`).exec(t); if (!m) return null; side = new RegExp(`\\b(?:behind|beyond) (?:the |my |our )?${word}`).test(m[0]) ? 'ahead' : sidesIn(m[0])[0]?.side ?? null; rest = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`; }
  const main = roomsIn(rest)[0]; if (!main) return null; const after = rest.slice(main.from), cut = /\b(?:with|having|that has|which has|and|plus)\b/.exec(after)?.index ?? after.length; let first = after.slice(0, cut); const pre = rest.slice(0, main.from);
  if (!side) { side = sidesIn(first)[0]?.side ?? sidesIn(pre)[0]?.side ?? null; } if (!host && !side && fresh.length === 1 && !after.slice(cut)) return null; // one room and no place: ask where
  first = first.replace(/,?\s*\b(?:on|to|at|in)?\s*(?:the|my)?\s*(?:left|right|straight ahead|ahead|opposite)(?:[ -]hand)?(?: side| wall)?\b/g, ''); const size = /\d+(?:\.\d+)?\s*(?:ft|feet|foot|'|m|met\w+)?\s*(?:x|×|\*|by)\s*\d+(?:\.\d+)?\s*(?:ft|feet|foot|'|m\b|met\w+)?/.exec(pre)?.[0], base = host ?? all[0];
  const line = `in the zbase, ${side ? { left: 'on the left', right: 'on the right', ahead: 'straight ahead', behind: 'behind me' }[side] : ''} there ${main.count > 1 ? `are ${main.count}` : 'is a'} ${first.trim()}${size ? `, ${size},` : ''} ${after.slice(cut)}`, facts = factsFrom(line, [{ ...base, name: 'zbase' }]); if (!facts.some((f) => f.do === 'add_room')) return null;
  const lead = facts.find((f) => f.do === 'add_room'), big = facts.find((f) => f.do === 'add_room' && f !== lead && LEAF.includes(f.type) && Math.min(f.width, f.depth) >= 2.7); if (big && !lead.width && !LEAF.includes(lead.type)) { lead.width = big.width; lead.depth = big.depth; delete big.width; delete big.depth; } // "a bedroom with a toilet, 12 x 11 feet"
  const names = new Map([['zbase', base.name]]), taken = new Set(all.map((r) => clean(r.name))); for (const f of facts) if (f.do === 'add_room') { let n = f.room.replace(/^(?:big|large|small|tiny|nice|new|simple|separate) (.)/i, (_, c) => c.toUpperCase()); const plain = n; for (let i = 2; taken.has(clean(n)); i++) n = `${plain.replace(/ \d+$/, '')} ${i}`; taken.add(clean(n)); names.set(f.room, n); } const top = lead.room;
  for (const f of facts) { if (f.do === 'window' && f.room === 'zbase') f.room = top; f.room = names.get(f.room) ?? f.room; f.beside = names.get(f.beside) ?? f.beside; }
  const kept = s.queue.filter((q) => !['missing', 'done', 'which', 'gone', 'photos', 'first'].includes(q.ask)), r = build(state, facts, false, {}, true); r.state.queue = [...r.state.queue.filter((q) => !kept.length || !['missing', 'done'].includes(q.ask)), ...kept.filter((q) => !['fit', 'apart', 'gap', 'loose'].includes(q.ask))]; if (!r.state.queue.length) tail(r.state); delete r.state.told;
  const added = r.state.draft.rooms.filter((q) => !all.some((o) => o.id === q.id)); return { state: r.state, understood: true, say: `I added ${list(added.map(the))}, entered from ${the(base)}.${r.say.replace(/^I drew [^.]*\./, '')}` };
}

// Corrections that can be typed at any moment. Changes the state and returns what was done, or null.
function correct(s, t, q) {
  const all = s.draft.rooms; if (!all.length || !t) return null; const named = roomsIn(t, all).map((g) => { const one = !g.id && ['done', 'missing', 'which', 'gone'].includes(q.ask) && /\bthe\s+$/.test(t.slice(0, g.from)) && kin(s, g); return one ? { ...g, id: one.id, name: one.name } : g; }), known = named.filter((g) => g.id).map((g) => room(s, g.id)), sides = sidesIn(t); let g;
  if ((g = /^(?:rename|call|name)\s+(.+?)\s+(?:to|as)\s+(.+)$/.exec(t)) && (known[0])) { const r = known[0], name = g[2].replace(/^the /, ''); if (clean(r.name) !== name) { r.name = free(s, name.charAt(0).toUpperCase() + name.slice(1)); } return `It is now called ${r.name}.`; }
  if (REMOVE.test(t) && named.length && !/window|door/.test(t)) {
    const one = known[0] ?? kin(s, named[0]); if (one) return takeAway(s, one) || `${one.name} leads to other rooms.`; const some = all.filter((r) => r.type === named[0].type); return some.length ? `Which one? You have ${list(some.map(the))}. Type its name, or click it on the plan and press Remove.` : `There is no ${low(named[0].name)} on the plan.`;
  }
  if (/\bwindows?\b/.test(t) && known[0] && sides[0] && q.ask !== 'windows') { const r = known[0], none = /\b(?:no|remove|delete)\b/.test(t); addWindows(s, r, sides[0].side, none ? 0 : counted(t, t.indexOf('window'))); const full = noSpace(s, r, sides[0].side); if (full) return full; return `${none ? 'I removed the windows' : 'I added that'} ${WORDS[sides[0].side]} in ${the(r)}.`; }
  const whole = !named.length && !/window|door/.test(t) && homeSizeIn(t); if (whole) { s.home = whole; for (const f of [s, ...(s.floors ?? [])]) if (f.draft) f.draft.home = whole; return fits(s); }
  const z = known.length === 1 && !/window|door/.test(t) && /\d\s*(?:'|ft|feet|foot|m\b|met|x|by|×|\*)/.test(t) && sizeIn(t.slice(named.find((v) => v.id).to)); if (z) { const r = known[0]; setSize(r, z.a, z.b, 'said'); if (q.ask === 'size' && q.room === r.id) s.queue.shift(); return sizeSaid(r, z); }
  // "No, the bedroom is on the left": moves a room that is drawn. A new room in the same words is an answer, not a correction.
  if (known.length && sides.length === 1 && known.some((r) => r.from) && (/^(?:no|wrong|sorry|actually|move|put|change|correction)\b/.test(t) || !['doors', 'first', 'from', 'loose'].includes(q.ask)) && named.every((v) => v.id)) {
    const r = known.find((v) => v.from && !new RegExp(`(?:of|from|in) (?:the )?${clean(v.name)}`).test(t)) ?? known.find((v) => v.from), host = room(s, r.from), side = toSide(host, sides[0].side); if (side === r.side) return `${r.name} is already ${WORDS[sides[0].side]} from ${the(host)}.`; moveTo(s, r, side); return `I moved ${the(r)}: it is ${WORDS[sides[0].side]} as you walk into ${the(host)}.`;
  }
  if ((g = /^(?:add|there is also|there's also|also)\b/.exec(t)) && named.some((v) => !v.id) && q.ask !== 'doors') { const what = named.find((v) => !v.id), host = known[0], at = host && new RegExp(`\\b(?:behind|beyond) (?:the )?${clean(host.name)}`).test(t) ? 'ahead' : sides[0]?.side; s.complete = false; if (q.ask === 'missing' || q.ask === 'done') s.queue.shift(); if (host && at) s.queue.unshift(...join(s, host, toSide(host, at), what)); else s.queue.unshift(host ? { ask: 'where', room: host.id, what } : { ask: 'from', what }); return host && sides[0] ? `I added the ${low(what.name)}.` : `Let’s add the ${low(what.name)}.`; }
  return null;
}

// Whether a description has to wait for the photos.
export const waits = (s, text) => Boolean(s.guided && !s.ready && s.queue[0].ask === 'photos' && !s.photos.length && text && describes(text, 'photos'));
// A message about another floor than the open one: it goes there first. Returns the answer, or null.
function elsewhere(state, text) {
  // The app itself calls the floors ground floor and first floor, so here the first floor is the one above.
  if (!at(state) && (state.next?.length || state.floors || state.queue[0].ask === 'above') && !/\bground\b/i.test(text)) text = text.replace(/\b(?:on|in|at) the (?:first|1st) floor\b/gi, 'upstairs');
  const s = state, add0 = (r) => ({ ...r, say: `${r.say} I cannot draw a basement yet, so I left it out.`.trim() }), { floors, basement } = floorsIn(text, at(s)), told = floors.filter((f) => f.told), some = s.draft.rooms.length > 0 || Boolean(s.floors), count = s.floors?.length ?? 1; if (!some && floors.length < 2) return basement && floors.length ? add0(reply(s, { text: floors[0].text, plain: true })) : told.length ? reply(s, { text: bare(told[0].text), plain: true }) : null;
  const add = (r) => (basement && r ? add0(r) : r), note = homeNote(s, text);
  if (floors.length > 1 && (note || !some || floors.some((f) => f.floor >= count))) { const got = drawHome(s, homeFacts(s, text), true); return got && add({ ...got, understood: true }); }
  if (floors.length === 1 && told.length) {
    if (s.next?.length && told[0].floor >= count) return { state: s, understood: true, say: `We come to the ${low(FLOORS[Math.min(told[0].floor, 3)])} when the ${low(FLOORS[at(s)])} is right.` };
    const { floor, text: part } = told[0], to = Math.min(floor, count); if (to === count) { const facts = factsFrom(landed(bare(part))).filter((f) => f.type !== 'stairs').map((f) => ({ ...f, floor: to })); if (!facts.some((f) => f.do === 'add_room')) return null; const got = drawHome(s, facts, false); return got && add({ ...got, understood: true }); }
    const r = reply(onFloor(s, to), { text: bare(part), plain: true }); return r.understood ? r : null;
  }
  // "Make the kitchen bigger" while the first floor is open: the kitchen is downstairs.
  if (s.floors && !told.length) { const all = allRooms(s), found = roomsIn(clean(text), all).flatMap((g) => { if (g.id) return [all.find((r) => r.id === g.id).floor]; const kind = all.filter((r) => r.type === g.type && !isStairs(r)); return kind.length === 1 && !MAKE.test(clean(text).replace(/^(?:please )?make the\b/, '')) ? [kind[0].floor] : []; }); if (found.length && !found.includes(at(s))) { const r = reply(onFloor(s, found[0]), { text, plain: true }); return r.understood ? r : null; } }
  return null;
}
const homeNote = (s, text) => describes(text, s.queue[0].ask);

// Whether a message describes a whole home. `drawn` are the rooms that stay; it is empty when the home is described anew.
export function homeIn(s, text) {
  const q = s.queue[0], rooms = s.draft.rooms; const F = floorsIn(text, at(s)).floors; if (F.length > 1 || (F[0]?.told && F[0].floor !== at(s))) return describes(text, q.ask) ? { drawn: [], from: null } : null; if (!describes(text, q.ask) || newRooms(s, text)) return null; const t = clean(text), told = new Set(roomsIn(t, rooms).map((g) => g.id).filter(Boolean));
  const more = rooms.length && (/^(?:please |can you |now )?(?:add|also|and|there (?:is|are) also|move|change|make|put|remove)\b/.test(t) || told.size < Math.max(2, rooms.length / 2)); return { drawn: more ? rooms : [], from: more && ['doors', 'where'].includes(q.ask) ? room(s, q.room)?.name ?? null : null };
}
// Upstairs you come up into a landing, unless the text names a hall or a living room there.
const landed = (t) => (roomsIn(t).some((r) => ['hallway', 'living', 'open'].includes(r.type)) ? t : `there is a landing. ${t}`);
// The facts of one message about a home with several floors; every fact carries its floor.
export function homeFacts(state, text, drawn = [], from = null) {
  const facts = roomFacts(state, text, drawn, from), size = homeSizeIn(text); return size && facts.length ? [{ do: 'home_size', width: size.w, depth: size.d, unit: size.unit, ...(facts[0].floor === undefined ? {} : { floor: facts[0].floor }) }, ...facts] : facts;
}
// The AI's facts about a message, with the size of the home as this device reads it. The AI may take it for the size of a room.
export function withHome(all, own) {
  const facts = withFloors(all, own);
  const home = own.find((f) => f.do === 'home_size'), near = (f) => Math.abs(f.width - home.width) < 0.1 && Math.abs(f.depth - home.depth) < 0.1; if (!home) return facts;
  return [home, ...facts.filter((f) => f.do !== 'set_size' || !near(f)).map((f) => { if (f.do !== 'add_room' || !near(f) || own.some((o) => o.do === 'add_room' && near(o))) return f; const { width, depth, ...rest } = f; return rest; })];
}
// The AI sometimes leaves out the floor of a room, or calls the staircase another kind of room. A fact without a floor belongs to the
// floor of the same room in its other facts, in this device's reading, or of the room it is entered from.
function withFloors(all, own) {
  const facts = all.map((f) => (f.do === 'add_room' && /^(?:the )?(?:\w+ )?(?:staircase|stairs|stairway)$/i.test(f.room ?? '') ? { ...f, type: 'stairs' } : { ...f })); if (![...facts, ...own].some((f) => f.floor > 0)) return facts; const is = (a, b) => a && b && clean(a) === clean(b), of = (l, n) => l.find((v) => is(v.room, n) && Number.isFinite(v.floor))?.floor;
  for (const f of facts) if (!Number.isFinite(f.floor)) f.floor = of(facts, f.room) ?? of(own, f.room) ?? of(facts, f.beside) ?? of(own, f.beside) ?? 0;
  for (const o of own) if (o.do === 'over' && !facts.some((f) => f.do === 'over')) { const at0 = (n, floor) => { const l = facts.filter((f) => f.do === 'add_room' && f.floor === floor), type = own.find((v) => v.do === 'add_room' && v.floor === floor && is(v.room, n))?.type; return l.find((f) => is(f.room, n)) ?? l.find((f) => f.type === type && clean(f.room).endsWith(clean(n))); }, room = at0(o.room, o.floor), low = at0(o.below, o.floor - 1); if (room && low) facts.push({ ...o, room: room.room, below: low.room }); }
  return facts;
}
function roomFacts(state, text, drawn, from) {
  const { floors } = floorsIn(text, at(state)); if (floors.length < 2 && !floors.some((f) => f.told && (f.floor || state.floors))) return factsFrom(floors[0]?.told ? bare(floors[0].text) : withoutFiles(text), drawn, from);
  let low = [], was = -1; return floors.flatMap(({ floor, text: part }) => {
    if (floor && was !== floor - 1) low = (draftsOf(state)[floor - 1]?.draft.rooms ?? []).map((r) => ({ name: r.name, type: isStairs(r) ? 'stairs' : r.type })); const o = floor ? overs(part, low) : { text: part, over: [] }, all = factsFrom(floor ? landed(bare(o.text)) : bare(part), drawn.length && floor === at(state) ? drawn : []), made = all.filter((f) => f.do === 'add_room'); was = floor; low = made.map((f) => ({ name: f.room, type: f.type }));
    // The room of a sentence that lies above a room of the floor below.
    for (const { line, below } of o.over) { const f = roomsIn(bare(line)).filter((g) => !['stairs', 'hallway'].includes(g.type)).map((g) => made.find((v) => clean(v.room) === clean(g.name)) ?? made.find((v) => v.type === g.type && clean(v.room).endsWith(clean(g.name)))).filter(Boolean).at(-1); if (f) all.push({ do: 'over', room: f.room, below }); }
    return all.map((f) => ({ ...f, floor }));
  });
}
// Floors are numbered without gaps. An upper floor starts at a landing if no hall or living room is named there; names differ in the whole home.
function perFloor(s, facts) {
  const by = new Map(); for (const f of facts) { const n = Math.max(0, Math.min(9, Math.round(f.floor) || 0)); by.set(n, [...(by.get(n) ?? []), f]); } let keys = [...by.keys()].sort((a, b) => a - b); const have = s.draft.rooms.length || s.floors ? s.floors?.length ?? 1 : 0; if (!keys.length) return [];
  const numbered = keys.map((k, i) => [k < have ? k : have ? have + keys.filter((q) => q >= have).indexOf(k) : i, by.get(k)]).filter(([n]) => n < FLOORS.length), used = new Set(allRooms(s).filter((r) => !numbered.some(([n]) => n === r.floor)).map((r) => clean(r.name))), many = Math.max(have, ...numbered.map(([n]) => n + 1));
  return numbered.map(([floor, l]) => {
    let mine = floor ? l.filter((f) => !(f.type === 'stairs' || /^(?:stairs|staircase)$/i.test(f.room ?? ''))) : l; const adds = mine.filter((f) => f.do === 'add_room'), hall = adds.find((f) => ['hallway', 'living', 'open'].includes(f.type));
    if (floor && adds.length) { if (!hall) mine = [{ do: 'add_room', room: 'Landing', type: 'hallway', floor }, ...mine.map((f) => (f.do === 'add_room' && (!f.beside || (f.beside === adds[0].room && !LEAF.includes(f.type) && !f.side)) ? { ...f, beside: 'Landing' } : f))]; else if (adds[0] !== hall) mine = [{ ...hall, beside: undefined, side: undefined }, ...mine.filter((f) => f !== hall).map((f) => (f === adds[0] ? { ...f, beside: f.beside ?? hall.room } : f))]; }
    // The stairs get their place before the other rooms, whenever they were named: both floors depend on it.
    const st = mine.find((f) => f.do === 'add_room' && f.type === 'stairs'), host = st && (mine.find((f) => f.do === 'add_room' && f.room && st.beside && clean(f.room) === clean(st.beside)) ?? mine.find((f) => f.do === 'add_room' && f !== st)); if (host) { mine = mine.filter((f) => f !== st); mine.splice(mine.indexOf(host) + 1, 0, st); }
    const names = new Map(); for (const f of mine) if (f.do === 'add_room' && f.room) { let n = f.room; if (used.has(clean(n))) { const up = `Upstairs ${low(n)}`; n = many === 2 && floor && !used.has(clean(up)) && !/\d$/.test(n) ? up : n; for (let i = 2; used.has(clean(n)); i++) n = `${f.room.replace(/ \d+$/, '')} ${i}`; } used.add(clean(n)); names.set(clean(f.room), n); }
    const to = (n) => (n && names.get(clean(n))) ?? n; return { floor, facts: mine.map((f) => ({ ...f, room: to(f.room), ...(f.beside ? { beside: to(f.beside) } : {}) })) };
  }).filter((p) => p.facts.length);
}
// Makes room for one more floor on top. The floor under it gets a staircase if it has none.
function addFloor(state) {
  let s = structuredClone(state), say = ''; s.floors ??= [{ name: FLOORS[0] }]; const top = s.floors.length - 1; s = onFloor(s, top);
  if (!stairsUp(s.draft)) { const hall = s.draft.rooms.find((r) => r.type === 'hallway' && !isStairs(r)) ?? s.draft.rooms[0], queue = s.queue, r = build(s, [{ do: 'add_room', room: 'Staircase', type: 'stairs', beside: hall.name }], false, {}, true); s = r.state; s.queue = queue; say = 'You did not say where the stairs are, so I chose a place.'; }
  const base = 1000 * (top + 1); s.floors = [...s.floors, { name: FLOORS[top + 1], draft: { ...emptyDraft(), ...(s.home ? { home: s.home } : {}), base, last: base, below: belowOf(s.draft), front: { how: 'none' } }, queue: [{ ask: 'missing' }] }]; return { state: onFloor(s, top + 1), say };
}
// A drawn floor as facts, with everything its owner corrected, so that it can be drawn anew.
function factsBack(d) {
  const name = (i) => d.rooms.find((r) => r.id === i)?.name, l = d.rooms.filter((r) => r.steps !== 'well'); return [...l.map((r) => { const h = d.rooms.find((q) => q.id === r.from), [width, depth] = across(r) ? [r.w, r.h] : [r.h, r.w]; return { do: 'add_room', room: r.name, type: r.steps ? 'stairs' : r.type, ...(h ? { beside: h.name, side: toRel(h, r.side) } : {}), ...((r.sized === 'said' || r.steps) && !r.inside ? { width, depth } : {}) }; }),
    ...d.openings.filter((o) => o.type === 'window' && o.told).map((o) => ({ do: 'window', room: name(o.room), side: toRel(d.rooms.find((r) => r.id === o.room), o.side), count: 1 })).filter((f, i, m) => m.findIndex((g) => g.room === f.room && g.side === f.side) === i), ...d.links.filter((k) => k.how !== 'wall' && name(k.a) && name(k.b) && !d.rooms.some((r) => r.steps === 'well' && (r.id === k.a || r.id === k.b)) && d.rooms.find((r) => r.id === k.b).from !== k.a).map((k) => ({ do: 'join', room: name(k.a), beside: name(k.b) }))];
}
// After every answer the upper floors follow the stairs under them.
function relevel(s) {
  if (!s.floors) return s; const now = at(s), key = (b) => JSON.stringify(b && [b.w, b.h, b.climb, b.exit]); let t = s;
  for (let i = 1; i < s.floors.length; i++) {
    t = onFloor(t, i); const b = belowOf(draftsOf(t)[i - 1].draft); if (!b || !t.draft.rooms.length || JSON.stringify(b) === JSON.stringify(t.draft.below)) continue; const again = (d) => { const moved = key(b) !== key(d.below) || !well(d), n = { ...d, below: b }; return moved ? seat(n) : n; };
    const was = Boolean(t.draft.cut), moved = again(t.draft);
    // If its rooms no longer fill the rectangle of the floor below, the floor is drawn anew from the words of its owner.
    if (was && !arrange(moved).box) { const names = (f) => f.filter((v) => v.do === 'add_room').map((v) => v.room).sort().join(), now = factsBack(t.draft), words = t.told && names(t.told) === names(now) ? t.told : now, r = drawOne({ ...t, draft: { ...t.draft, below: b } }, words, true, true)?.state; if (r?.draft.cut) { matchPhotos(r); t = r; delete t.sure; t.redrawn = [...(t.redrawn ?? []), i]; continue; } }
    t = { ...t, draft: moved, queue: t.queue.map((q) => (q.ask === 'which' ? { ...q, list: q.list.map((c) => ({ ...c, draft: again(c.draft) })) } : q)) };
  }
  return onFloor(t, now);
}
// Of the likely plans for a floor, the one on which the next floor fits best: both are joined by the stairs, so neither is right alone.
function under(s, facts) {
  const q = s.queue[0]; if (s.draft.cut || q?.ask !== 'which' || q.step !== 'rooms' || q.list.length < 2 || (s.floors?.length ?? 1) > at(s) + 1) return s;
  const fit = (c) => { const t = addFloor({ ...s, draft: c.draft, queue: [{ ask: 'missing' }] }).state, l = hurry(() => layouts((R) => build(t, facts, true, R, true), facts, true)); return (c.v ?? 0) + (l[0]?.v ?? -20); }, list = q.list.map((c) => ({ c, n: fit(c) })).sort((a, b) => b.n - a.n).map(({ c }) => c); return { ...s, draft: list[0].draft, queue: [{ ...q, list }, ...s.queue.slice(1)] };
}
// Draws the floors that a message is about, from the lowest one up. The conversation starts with the lowest.
function drawFloorsOf(state, parts, again) {
  const staged = state.guided && parts.length > 1, now = staged ? parts.slice(0, 1) : parts, said = [], first = parts[0].floor; let s = staged && !first && again ? { ...state, floors: undefined, at: undefined, draft: emptyDraft(), sure: undefined, next: undefined } : state;
  for (const { floor, facts } of now) {
    if (floor >= (s.floors?.length ?? (s.draft.rooms.length ? 1 : 0)) && floor) { const r = addFloor(s); s = r.state; if (r.say) said.push(r.say); } else if (s.floors) s = onFloor(s, floor);
    const upper = parts.some((p) => p.floor > floor) || (s.floors?.length ?? 0) > floor + 1; let mine = facts; if (upper && (again || !s.draft.rooms.length) && !facts.some((f) => f.type === 'stairs')) { const adds = facts.filter((f) => f.do === 'add_room'), hall = adds.find((f) => f.type === 'hallway') ?? adds[0]; if (hall) mine = [...facts.slice(0, facts.indexOf(hall) + 1), { do: 'add_room', room: 'Staircase', type: 'stairs', beside: hall.room }, ...facts.slice(facts.indexOf(hall) + 1)]; }
    const r = drawOne(s, mine, again || !s.draft.rooms.length, true); if (!r) return null; s = r.state; said.push(r.say); if (!staged && parts.find((p) => p.floor === floor + 1)) s = under(s, parts.find((p) => p.floor === floor + 1).facts);
  }
  s = relevel(onFloor(s, s.floors ? first : 0)); matchPhotos(s); if (staged) return { state: { ...s, next: parts.slice(1) }, say: `I drew the ${low(FLOORS[first])} first${said.join(' ').replace(/^I drew \d+ rooms? from your description/, '')}` }; return { state: hop(s).state, say: `I drew ${parts.length === 1 ? 'this floor' : `${parts.length} floors`} from your description. ${said.join(' ').replace(/^I drew .*? from your description: (.)/, (_, c) => `Ground floor: ${c}`)}` };
}
// Once a floor is finished, the questions about the next one follow.
function hop(s) { if (!s.floors || s.queue[0]?.ask !== 'done') return { state: s, say: '' }; const next = s.floors.findIndex((f, i) => i !== at(s) && f.queue && !['done', 'missing'].includes(f.queue[0]?.ask)); return next < 0 ? { state: s, say: '' } : { state: onFloor(s, next), say: `Now the ${low(s.floors[next].name)}.` }; }

// Draws a whole home from the facts of one message. Nothing more is asked about it, except what cannot be drawn.
export function drawHome(from, all, again = !from.draft.rooms.length) {
  const size = all.find((f) => f.do === 'home_size'), facts = all.filter((f) => f !== size), state = size ? { ...from, home: { w: size.width, d: size.depth, unit: size.unit } } : again ? { ...from, home: undefined } : from, got = drawAll(state, facts, again);
  return got && size ? { ...got, say: `${got.say} ${fits(got.state)}` } : got;
}
// Says whether the drawn home has the size that was given for it.
function fits(s) {
  const { home } = s, b = outsideOf(s.draft), show = home.unit === 'ft' ? feet : m, give = `${show(home.w)} x ${show(home.d)}`, off = b ? [b.w - home.w, b.d - home.d] : [0, 0]; if (off.every((v) => Math.abs(v) < 0.35)) return `The whole home is ${give} on the outside, as you said. I chose the room sizes to fit, unless you gave them.`;
  return `You said the whole home is ${give}. With these rooms it comes to about ${show(b.w)} x ${show(b.d)}, so please check the room sizes.`;
}
function drawAll(state, facts, again) { const parts = state.floors || facts.some((f) => f.floor > 0) ? perFloor(state, facts) : []; return parts.length && (parts.length > 1 || parts[0].floor || state.floors) ? drawFloorsOf(state, parts, again) : drawOne(state, facts, again); }
function drawOne(state, facts, again, few = false) {
  const make = (R) => build(state, facts, again, R, few); if (!again) return make({}); const list = layouts(make, facts); if (!list.length) return null; const show = distinct(list), best = show[0]; best.state.told = facts;
  if (show.length > 1) best.state.queue = [{ ask: 'which', step: 'rooms', list: show.map((c) => ({ R: c.R, draft: c.state.draft, v: c.v })) }, ...best.state.queue.filter((q) => q.ask !== 'missing' && q.ask !== 'done')]; else askInside(best.state, make, best.R);
  return { state: best.state, say: `${best.say}${stretched(best.state.draft)}` };
}
// Rooms whose size had to change so that the floor is one rectangle.
function stretched(d) {
  if (!d.cut) return ''; const { rects } = arrange(d), off = (a, b) => Math.abs(Math.log(a / b)), changed = d.rooms.filter((r) => r.sized === 'said' && !isStairs(r) && rects[r.id]).filter((r) => { const q = rects[r.id], shut = d.rooms.filter((c) => c.inside && c.from === r.id && rects[c.id]).map((c) => rects[c.id]), sizes = [[q.w, q.h], ...shut.flatMap((c) => [[q.w + c.w, q.h], [q.w, q.h + c.h]])].map(([w, h]) => [w - 0.15, h - 0.15]); return !sizes.some(([w, h]) => Math.max(off(w, r.w), off(h, r.h)) < 0.15 || Math.max(off(w, r.h), off(h, r.w)) < 0.15); });
  return changed.length ? ` To keep the outside one straight rectangle, I changed the size of ${list(changed.map(the))}.` : '';
}
// After the rooms: windows and closets, if they too can be meant in two ways.
// In a rectangle the rooms stay where they are, and only what lies inside them changes.
function boxedInsides(s, make, R) {
  const list = differ(['walk', 'door'].map((inside) => { const now = inside === (R.inside ?? 'walk'), c = now ? { state: { draft: s.draft } } : hurry(() => make({ ...R, inside })); if (!now) { c.state.draft.cut = { ...s.draft.cut, facts: null }; keepCut(c.state.draft); } return { ...c, now, R: { ...R, inside }, v: now ? 0 : c.state.draft.cut.facts && drawDraft(c.state.draft).trouble.length <= drawDraft(s.draft).trouble.length ? -1 : -9 }; }).sort((a, b) => b.v - a.v)); return list;
}
function askInside(s, make, R) { const list = s.draft.cut ? boxedInsides(s, make, R) : differ(insides(make, R)); if (list.length > 1) s.queue = [{ ask: 'which', step: 'inside', list: list.map((c) => ({ R: c.R, draft: c.state.draft })) }, ...s.queue]; }
function build(state, facts, again, R, few = false) {
  const old = state.draft.rooms, names = new Set(facts.filter((f) => f.do === 'add_room' && f.room).map((f) => clean(f.room)));
  const { below, base = 0 } = state.draft; if (!few && !below && names.size + (again ? 0 : old.length) < 3) return null; const s = structuredClone(state); if (again) { const mine = new Set(old.map((r) => r.id)); s.draft = { ...emptyDraft(), ...(s.free || R.free ? {} : { box: true }), ...(s.home ? { home: s.home } : {}), ...(below ? { below, base, last: base, front: { how: 'none' } } : {}) }; if (!s.floors) s.waived = []; for (const p of s.photos) if (!s.floors || mine.has(p.room)) delete p.room; } else if (s.home) s.draft.home = s.home; s.queue = [];
  // Which wall is meant: as you walk into the room, or the way this reading says the speaker looks.
  const turned = (r, rel, inside) => { const look = !r.from ? heading(r) : inside ? (R.inside === 'door' ? 'up' : heading(r)) : R.face?.[r.name] ?? heading(r); return SIDES[(SIDES.indexOf(look) + REL.indexOf(rel)) % 4]; };
  const find = (n) => n && s.draft.rooms.find((r) => clean(r.name) === clean(n)), chosen = [], made = [], wait = [], lost = []; let longer = false; const ok = (v) => v >= 0.7 && v <= 30, put = (f) => {
    const type = USUAL[f.type] || (f.type === 'stairs' && s.draft.rooms.length) ? f.type : 'other', root = s.draft.rooms[0], host = find(f.beside) ?? root, aside = f.side === 'ahead' && R.corner?.[f.room], turnedTo = R.ahead?.[f.room] && ['left', 'right'].includes(f.side), given = aside ? f.spot : turnedTo ? 'ahead' : REL.includes(f.side) ? f.side : null, spot = aside ? 'far' : turnedTo ? f.side : f.spot, closet = type === 'storage' && host?.type === 'bedroom' && /\b(?:closet|wardrobe)\b/i.test(f.room) && !/walk/i.test(f.room); const same = find(f.room); if (same && (!host || !['storage', 'bathroom', 'outdoor'].includes(type) || same.from === host.id)) return; let side = null;
    if (host) { const used = (v) => s.draft.rooms.filter((x) => x.from === host.id && x.side === v).length + (facts.some((g) => g.do === 'window' && find(g.room) === host && REL.includes(g.side) && toSide(host, g.side) === v) ? 0.5 : 0) + facts.filter((g) => g.do === 'add_room' && !find(g.room) && find(g.beside) === host && REL.includes(g.side) && toSide(host, g.side) === v).length; side = given ? turned(host, given, closet) : R.side?.[f.room] ?? ['right', 'left', 'ahead'].map((v) => toSide(host, v)).sort((a, b) => used(a) - used(b))[0]; if (!given) chosen.push(f.room); }
    const r = addRoom(s, { type, name: String(f.room).slice(0, 30), from: host?.id ?? null, side }); if (host && !given && type !== 'stairs' && !closet && s.draft.box && !facts.some((g) => REL.includes(g.side) && ((g.do === 'window' && find(g.room) === r) || (g.do === 'add_room' && g.beside && find(g.beside) === r)))) r.any = true; if (!host && below) r.facing = R.face?.[r.name] ?? below.exit; made.push(r); if (type === 'stairs') { if (ok(f.width) && ok(f.depth) && stairSize(r, f.width, f.depth)) longer = true; const end = R.spot?.[r.name]; if (host && end) r.spot = end === 'far' ? heading(host) : BACK[heading(host)]; return; } if (f.how === 'open' && host) s.draft.links.at(-1).how = 'open'; if (ok(f.width) && ok(f.depth)) setSize(r, f.width, f.depth, 'said'); if (host && !r.inside && ['near', 'far'].includes(spot) && ['left', 'right'].includes(given)) r.spot = spot === 'far' ? heading(host) : BACK[heading(host)]; else if (host && !r.inside && ['left', 'right'].includes(spot) && given === 'ahead') r.spot = turned(host, spot); else if (host && R.spot?.[r.name]) r.spot = R.spot[r.name] === 'far' ? heading(host) : BACK[heading(host)];
  };
  for (const f of facts) if (f.do === 'add_room' && f.room) { if (f.beside && !find(f.beside) && names.has(clean(f.beside))) wait.push(f); else put(f); for (let i = 0; i < wait.length;) if (find(wait[i].beside)) { put(wait.splice(i, 1)[0]); i = 0; } else i++; } for (const f of wait) put(f);
  for (const f of facts) {
    const r = find(f.room), host = find(f.beside), n = Math.max(1, Math.min(4, Math.round(f.count) || 1)); if (!r) continue;
    if (f.do === 'over') { const low = below?.rooms.find((q) => q.name && clean(q.name) === clean(f.below)); if (low) r.over = low.id; } else if (f.do === 'join' && host && host !== r) join(s, host, null, { id: r.id }); else if (f.do === 'set_size' && ok(f.width) && ok(f.depth)) setSize(r, f.width, f.depth, 'said'); else if (f.do === 'move_room' && r.from && REL.includes(f.side)) moveTo(s, r, toSide(room(s, r.from), f.side));
    else if (f.do === 'photos') for (const k of f.photos ?? []) if (s.photos[k - 1]) s.photos[k - 1].room = r.id;
  }
  if (below) s.draft = seat(s.draft);
  // A room whose place the app chose, and that has no space there, tries the other walls, and then the walls of other rooms.
  const stuck = () => drawDraft(s.draft).trouble.filter((t) => t.kind === 'room').length; let left = chosen.length ? stuck() : 0;
  for (let tries = 0; left && tries < 40;) {
    const bad = new Set(drawDraft(s.draft).trouble.filter((t) => t.kind === 'room').map((t) => t.room)), r = s.draft.rooms.filter((x) => chosen.includes(x.name) && (bad.has(x.id))).at(-1); if (!r) break; const link = s.draft.links.find((l) => l.b === r.id && l.a === r.from), was = { from: r.from, side: r.side }, hosts = [room(s, r.from), ...s.draft.rooms.filter((x) => x !== r && x.id !== r.from && x.from !== r.id && !LEAF.includes(x.type) && !isStairs(x)).sort((a, b) => (r.type === 'bathroom' ? (b.type === 'bedroom') - (a.type === 'bedroom') : AIRY.includes(b.type) - AIRY.includes(a.type)))]; let won = false;
    for (const host of hosts) { for (const side of SIDES) { if (side === BACK[heading(host)] || tries++ > 40) continue; r.from = link.a = host.id; moveTo(s, r, side); const now = stuck(); if (now < left) { left = now; won = true; break; } } if (won || tries > 40) break; } if (!won) { r.from = link.a = was.from; moveTo(s, r, was.side); break; }
  }
  // A window without a side goes in a wall with open air behind it.
  const windows = facts.filter((f) => f.do === 'window' && find(f.room)); for (const f of windows.filter((v) => REL.includes(v.side))) { const r = find(f.room), side = turned(r, f.side, true); addWindows(s, r, toRel(r, side), Math.max(1, Math.min(4, Math.round(f.count) || 1))); for (const o of s.draft.openings) if (o.room === r.id && o.side === side) o.told = true; }
  for (const f of windows.filter((v) => !REL.includes(v.side))) { const r = find(f.room), free = ['ahead', 'left', 'right', 'behind'].filter((rel) => !s.draft.openings.some((o) => o.room === r.id && o.side === toSide(r, rel))); let done = 0; const want = Math.max(1, Math.min(4, Math.round(f.count) || 1)); for (const rel of free) { if (done >= want) break; addWindows(s, r, rel, 1); if (noSpace(s, r, rel)) addWindows(s, r, rel, 0); else done++; } if (!done) lost.push(r); }
  if (below && chosen.length) s.draft = seat(s.draft); s.complete = true; delete s.sure; s.described = true; if (!s.floors) matchPhotos(s); doubts(s); tail(s); for (const t of drawDraft(s.draft).trouble) if (t.kind === 'window') { const r = room(s, t.room); if (!lost.includes(r)) lost.push(r); }
  return { state: s, chosen, say: `${s.floors && again && made.length ? `${s.floors[at(s)].name}: ${list(made.map((r) => low(r.name)))}` : `I drew ${made.length ? `${made.length} ${made.length === 1 ? 'room' : 'rooms'}` : 'your changes'} from your description${made.length ? `: ${list(made.map((r) => low(r.name)))}` : ''}`}.${chosen.length ? ` You did not say where ${list(chosen.map((n) => `the ${low(n)}`))} ${chosen.length === 1 ? 'is' : 'are'}, so I chose a place.` : ''}${longer ? ' I made the staircase a little longer, because the steps would be too steep.' : ''}${lost.length ? ` There is no outside wall for a window in ${list(lost.map(the))}.` : ''}` };
}
// Whether the AI's reading misses something this device read. More rooms alone prove nothing: a word can be taken for a room.
export function misses(ai, own) {
  const count = (s, t) => allRooms(s).filter((r) => r.type === t && !isStairs(r)).length, sized = (s) => allRooms(s).filter((r) => r.sized && !isStairs(r)).length, meals = (s) => count(s, 'kitchen') + count(s, 'open') + count(s, 'dining');
  const later = (s, sized) => (s.next ?? []).flatMap((p) => p.facts).filter((f) => f.do === 'add_room' && (!sized || f.width)).length, levels = (s) => (s.floors?.length ?? 1) + (s.next?.length ?? 0); // floors that are still to be drawn count too
  if (levels(ai) < levels(own) || later(ai) < later(own) || later(ai, true) < later(own, true)) return true; return sized(ai) < sized(own) || count(ai, 'bedroom') < count(own, 'bedroom') || ['bathroom', 'outdoor', 'garage', 'office', 'hallway'].some((t) => count(own, t) && !count(ai, t)) || (meals(own) > 0 && !meals(ai));
}
// Whether the AI's reading is worth drawing after this device drew its own: it holds something more, or the wall of more rooms.
export function better(ai, own, aiFacts, ownFacts) { const sides = (l) => l.filter((f) => f.do === 'add_room' && f.side).length; return !misses(ai, own) && (misses(own, ai) || sides(aiFacts) > sides(ownFacts)); }
// Photos of a described home find their own room when only one can be meant. The others stay unused; pressing one gives it a room.
function matchPhotos(s) {
  for (const type of new Set(s.photos.map((p) => p.guess?.type).filter(Boolean))) { const rooms = allRooms(s).filter((r) => r.type === type && !isStairs(r)), mine = s.photos.filter((p) => p.guess?.type === type && !p.room); if (rooms.length === 1 && new Set(mine.map((p) => p.guess.group)).size === 1 && !photosOf(s, rooms[0].id).length) for (const p of mine) { p.room = rooms[0].id; delete p.skip; } }
  for (const p of s.photos) if (!p.room) p.skip = true;
}

// Facts understood by the AI from a longer message: [{ do, room, beside, side, width, depth, type, count }]
export function applyFacts(state, facts) {
  const s = structuredClone(state), said = [], find = (n) => n && s.draft.rooms.find((r) => clean(r.name) === clean(n)); let first = [];
  for (const f of facts.slice(0, 20)) {
    const r = find(f.room), host = find(f.beside), rel = REL.includes(f.side) ? f.side : null, n = Math.max(1, Math.min(4, Math.round(f.count) || 1)), type = USUAL[f.type] ? f.type : null;
    if (f.do === 'add_room' && !r && type && !s.draft.rooms.length) { const root = addRoom(s, { type, name: f.room || NAME[type] }); s.queue = aboutRoom(s, root); said.push(`added ${the(root)}`); }
    else if (f.do === 'add_room' && !r && host && type) { const what = { type, name: f.room || NAME[type], count: n }; if (rel) first.push(...join(s, host, toSide(host, rel), what)); else first.push({ ask: 'where', room: host.id, what }); said.push(`added the ${low(what.name)}`); }
    else if (f.do === 'move_room' && r?.from && rel) { moveTo(s, r, toSide(room(s, r.from), rel)); said.push(`moved ${the(r)}`); } else if (f.do === 'join' && r && host && r !== host) { join(s, host, null, { id: r.id }); said.push(`joined ${the(r)} and ${the(host)}`); }
    else if (f.do === 'set_size' && r && f.width >= 0.7 && f.width <= 30 && f.depth >= 0.7 && f.depth <= 30) { setSize(r, f.width, f.depth, 'said'); s.queue = s.queue.filter((v) => v.ask !== 'size' || v.room !== r.id); said.push(`set the size of ${the(r)}`); }
    else if (f.do === 'window' && r && rel) { addWindows(s, r, rel, n); said.push(`added ${n === 1 ? 'a window' : `${n} windows`} in ${the(r)}`); } else if (f.do === 'remove_room' && r?.from) { removeRoom(s, r); said.push(`removed ${the(r)}`); } else if (f.do === 'rename' && r && f.name) { r.name = free(s, String(f.name).slice(0, 30)); said.push(`renamed a room to ${r.name}`); }
  }
  if (!said.length) return null; s.queue.unshift(...first); doubts(s); tail(s); return { state: s, say: `I ${list(said)}.` };
}
// What the AI saw in the photos. Only suggestions: nothing is drawn from them until the owner agrees.
export function takeGuesses(state, guesses) {
  const s = structuredClone(state), ok = (v, a, b) => (v >= a && v <= b ? v : undefined);
  for (const g of guesses) { const p = s.photos.find((q) => q.id === g.id); if (p && USUAL[g.type]) p.guess = { type: g.type, group: String(g.group ?? '').slice(0, 40), windows: ok(Math.round(g.windows), 1, 6) ?? 0, doors: ok(Math.round(g.doors), 1, 6) ?? 0, width: ok(g.width, 0.9, 15), depth: ok(g.depth, 0.9, 15) }; } if (s.described) matchPhotos(s); return s;
}
export { NAME };

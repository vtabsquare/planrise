// Reads one message that describes a whole home, without AI. It returns the same facts as the AI does:
// { do: 'add_room' | 'join' | 'window' | 'photos', room, type, beside, side, spot, width, depth, how, count, photos }.
import { clean, roomsIn, sidesIn, sizeIn } from './roomwords.js';
import { homeSize, pairs } from './homesize.js';

const USUAL = { living: 'Living room', open: 'Open plan room', bedroom: 'Bedroom', kitchen: 'Kitchen', dining: 'Dining room', bathroom: 'Bathroom', office: 'Study', hallway: 'Hallway', storage: 'Store room', outdoor: 'Balcony', garage: 'Garage', other: 'Other room', stairs: 'Staircase' };
const WINDOW = /\bwindows?\b/, NEW = /(?:^|\W)(?:a|an|another|one more|second|third|new|\d|two|three|four|five)\s+$/;
const NEWISH = /(?:^|\W)(?:a|an|another)\s+(?:(?!(?:to|of|in|into|from|by|the|and|on|at|for|has)\b)[\w-]+\s+){1,2}$/; // "a sliding closet"
// Furniture says nothing about rooms, so "a bed on the far wall" is passed over.
const THING = /\b(?:beds?|sofas?|couch|tables?|chairs?|armchairs?|tv|television|desk|lamps?|rug|counters?|sink|stove|hob|cooker|oven|fridge|refrigerator|vanity|commode|tub|shower|mirror|basin|dresser|nightstands?|bookshel(?:f|ves)|shelves|cabinets?|carpet|tiles?|floors|flooring)\b/;
const LEAF = ['bathroom', 'storage', 'outdoor', 'garage'];
// A size needs two lengths: one number alone may be how many rooms there are.
const dims = (c) => { const v = /\d[^,;]*?(?:x|×|\*|\bby\b)\s*\d/.test(c) ? sizeIn(c.slice(c.search(/\d+(?:\.\d+)?\s*(?:'|ft|feet|foot|cm|m|met(?:er|re)s?)?\s*(?:\d+\s*(?:"|in\b|inch(?:es)?))?\s*(?:wide|deep|long)?\s*(?:x|×|\*|by)/))) : null; return v?.b ? v : null; };
const plainWord = (r) => /^(?:living|hall|living hall|lounge|bath|bathroom|toilet|bed ?room|kitchen|dining|dining room|living room|balcony|study|store|store room|washroom)$/i.test(r.name);
// A toilet or a bath in a list with a sink or a shower is a thing in the bathroom, not one more room.
const fixtures = (t) => t.split(/(?<=[.;])\s+/).map((l) => (/\b(?:vanity|tub|sink|basin|shower|mirror)\b/.test(l) && (/\b(?:bath|wash|rest) ?room|en-?suite/.test(l) || /^(?:it|inside|there|that|this|which)\b/.test(l)) ? l.replace(/(?<!attached |common |guest )\btoilet\b(?! room)/g, 'commode').replace(/(?<!attached |common |guest |master )\bbath\b(?! ?room)/g, 'tub') : l)).join(' ');
const corners = (t) => t.replace(/\bstraight up\b/g, 'up').replace(/\bstraight (?=(?:[\w-]+ ){0,2}(?:stair ?case|stair ?way|stairs|steps|flight)\b)/g, '').replace(/\b(?:in|at|on|near) (?:the |my )?(?:far|back|rear)[- ,]+(left|right)(?:[- ]hand)? corner\b/g, 'straight ahead corner$1').replace(/\b(?:in|at|on|near) (?:the |my )?(left|right)(?:[- ]hand)?[- ,]+(?:far|back|rear) corner\b/g, 'straight ahead corner$1').replace(/\b(?:in|at|on|near) (?:the |my )?(?:front|near)[- ,]+(left|right)(?:[- ]hand)? corner\b/g, 'on the $1 nearspot');
const things = (t) => fixtures(corners(t).replace(/\bbath ?tub\b/g, 'tub')).replace(/\bdining (?:table|set|chairs?)\b/g, 'table').replace(/\bkitchen (?:stuff|things|counters?|cabinets?|units?|appliances|sink|island|equipment|work ?tops?)\b/g, 'counters')
  .replace(/\bkitchen (?:and|cum) dining (?=area|space)/g, 'kitchen-dining ').replace(/\bopen kitchen (?:and|cum) dining\b(?! room)/g, 'open kitchen-dining area').replace(/\bliving and dining (?=area|space|room)/g, 'living-dining ')
  .replace(/\b(?:at|near|towards?) the (?:far|back) end of the (left|right)(?:-hand)?(?: wall| side)?/g, 'on the $1 farspot').replace(/\bon (?:the|my|your) (left|right)(?:-hand)?(?: wall| side)?,? (?:at|near|towards?) the (?:far end|end|back)(?! of)\b/g, 'on the $1 farspot')
  .replace(/\bon (?:the|my|your) (left|right)(?:-hand)?(?: wall| side)?,? (?:near|beside|next to|close to|by|just inside) the (?:(?:front|main|entrance) door|entrance)\b/g, 'on the $1 nearspot').replace(/\b(?:near|beside|next to|close to|by|just inside) the (?:(?:front|main|entrance) door|entrance),? on (?:the|my|your) (left|right)(?: wall| side)?/g, 'on the $1 nearspot');
const tidy = (text) => things(pairs(clean(text.replace(/\n+/g, '. ').replace(/,?\s*\b(?:reached|accessed|accessible) (?:by|via|through|using) (?:the |a )?(?:stairs|staircase|steps|lift|elevator)\b/gi, '').replace(/\bbehind (?:it|this|that)\b/gi, 'straight ahead').replace(/(?<!\d)\s*[—–]\s*|\s*[—–]\s*(?!\d)/g, ', ')))).replace(/\b(ft|sq|approx|no)\.(?=\s*(?:x|×|\*|by|wide|deep|long|ft|\d|and \d)|,)/g, '$1').replace(/\b(\d) ?bhk\b(.*)$/, (all, n, rest) => (roomsIn(rest).length > 1 ? rest : `living room, kitchen, ${n} bedrooms${/bath|toilet/.test(rest) ? '' : ' and a bathroom'} ${rest}`))
  .replace(/\b(?:\d|one|two|three|four|five)[- ]bed(?:room)?s? (?=(?:house|home|flat|apartment|villa|unit)\b)(?=.*\bbedrooms?\b.*\bbedroom)/g, '') // "a 2 bedroom house" counts the bedrooms that are named later
  .replace(/\b(house|home|flat|apartment|villa|plan|unit) (?:with|having|that has|which has)\b/g, '$1,').replace(/(\d ?(?:ft|feet|foot|'|m|met(?:er|re)s?)?)(?: (?:wide|long|deep|in width|in length))? and (\d+(?:\.\d+)? ?(?:ft|feet|foot|'|m|met(?:er|re)s?)\b)/g, '$1 x $2')
  .replace(/\bfacing (?:the )?(?:street|road|front)\b|\b(?:on|in|at) the front(?: wall| side)?\b/g, 'behind me').replace(/\b(?:at|in|on|to) the (?:back|rear|far end|end)(?: wall| side)?\b(?! of me)/g, 'straight ahead');

// The outside size of the whole home, if the text gives one: { w, d, unit } in metres, or null.
export const homeSizeIn = (text) => homeSize(tidy(text)).size;

// Whether a message is a description of a home, not an answer to one question.
export function describes(text, ask) {
  const t = tidy(text), rooms = roomsIn(t).filter((r) => r.type !== 'stairs'), n = rooms.reduce((s, r) => s + r.count, 0), words = t.split(' ').length, lines = t.split(/[.;](?=\s|$)/).filter((p) => roomsIn(p).length).length;
  return ['photos', 'entrance', 'first', 'missing', 'done', 'which', 'gone'].includes(ask) ? n >= 3 : n >= 3 && (words > 24 || lines > 1);
}

// drawn: the rooms that are there already and stay; from: the room that new ones are entered from if the text does not say.
// A staircase is one more thing beside a room: no room is entered from it, and only one is drawn.
export function factsFrom(text, drawn = [], from = null) {
  const t = homeSize(tidy(text)).rest, known = drawn.map((r) => ({ id: r.name, name: r.name, type: r.type })), facts = [], add = new Map(); let root = known[0]?.name ?? null, host = from, last = known.length ? [known.at(-1).name] : [];
  const free = (name) => { const base = name.replace(/ \d+$/, ''), has = (n) => known.some((r) => clean(r.name) === clean(n)); if (!has(name)) return name; for (let i = 2; ; i++) if (!has(`${base} ${i}`)) return `${base} ${i}`; };
  const typeOf = (name) => known.find((r) => r.name === name)?.type, put = (r, more) => { const name = free(/^kitchen.*din/i.test(r.name) ? 'Kitchen and dining' : /^living-dining/i.test(r.name) ? 'Living and dining' : r.name.length > 30 ? USUAL[r.type] : plainWord(r) ? USUAL[r.type] === 'Living room' && /hall|lounge/i.test(r.name) ? r.name : USUAL[r.type] : r.name); known.push({ id: name, name, type: r.type }); const f = { do: 'add_room', room: name, type: r.type, ...more }; facts.push(f); add.set(name, f); return name; };
  // A room in the text is one that was named before, or a new one.
  const refer = (r, before, line = '') => {
    if (r.type === 'stairs') return known.find((k) => k.type === 'stairs')?.name ?? null; if (NEW.test(before) || r.count > 1 || (LEAF.includes(r.type) && NEWISH.test(before))) return null; const both = known.find((k) => k.name === 'Kitchen and dining'); if (both && (/^kitchen.*din/i.test(r.name) || (r.type === 'dining' && /\b(?:the|that|this)\s+$/.test(before)))) return both.name; const same = known.find((k) => clean(k.name) === clean(r.name)); if (same) return same.name;
    const nth = /^(first|second|third) (.+)$/i.exec(r.name), list = known.filter((k) => k.type === r.type); if (nth && /\bthe\s+$/.test(before)) { const k = list[['first', 'second', 'third'].indexOf(nth[1].toLowerCase())]; if (k) return k.name; }
    const kind = known.filter((k) => k.type === r.type); if (kind.length === 1 && [r.name, kind[0].name].every((n) => /^living(?: ?(?:room|hall))?$/i.test(n))) return kind[0].name; const hosts = LEAF.includes(r.type) ? roomsIn(line, known).filter((g) => g.id && g.type !== 'stairs' && !LEAF.includes(g.type)).map((g) => g.id) : []; if (hosts.length && kind.length && !hosts.includes(add.get(kind[0].name)?.beside)) return null; // the bathroom of another bedroom
    if (r.type === 'bathroom' && kind.length === 1 && /^attached|en-?suite/i.test(kind[0].name) && /^(?:and )?the\s+$/.test(before)) return null; // "The bathroom is on the left" is another one than the attached one
    return kind.length === 1 && plainWord(r) && /\b(?:the|this|that|its)\s+$/.test(before) ? kind[0].name : null;
  };
  // The front door leads into the room that is said to be entered first; in a bare list, into the living room or hallway.
  if (!root) { const all = roomsIn(t); if (!all.length) return []; if (all.every((r) => r.type === 'stairs')) return []; const door = /\b(?:enter|entrance|entry|front door|main door|walk in|step in|come in|go in|start)\w*\b/.exec(t), near = door && (all.find((r) => r.type !== 'stairs' && r.from > door.index && !/[.;]/.test(t.slice(door.index, r.from))) ?? null), r = near ?? all.find((v) => ['living', 'open', 'hallway'].includes(v.type)) ?? all.find((v) => v.type !== 'stairs') ?? all[0]; root = put({ ...r, count: 1 }, {}); last = [root]; add.get(root).at = r.from; }
  let pos = 0;
  for (const line of t.split(/[.;](?=\s|$)/)) {
    const base = pos; pos += line.length + 1; const both = /^\s*(?:the|both|these|those)(?: (?:two|three|other|both|\d))? ([a-z]+(?: ?rooms|s))\b(?=[^,]*\b(?:left|right|ahead|both|each)\b)/.exec(line); // "The bedrooms are on the left and on the right, both 12 x 11 feet"
    if (both) { const kind = roomsIn(both[1])[0], mine = kind ? known.filter((k) => k.type === kind.type && add.has(k.name)) : []; if (mine.length > 1 && roomsIn(line.slice(both[0].length)).length === 0) { const said = line.split(/,|\band\b/).map((c) => sidesIn(c)[0]?.side).filter(Boolean), size = dims(line); mine.forEach((k, i) => { const f = add.get(k.name); if (said.length) f.side = said[Math.min(i, said.length - 1)]; if (size) Object.assign(f, { width: size.a, depth: size.b }); }); last = mine.map((k) => k.name); continue; } }
    const parts = []; let from = 0; for (const m of line.matchAll(/,(?!\d)|\band\b|\bwith\b|\bwhich has\b|\bthat has\b|\bhaving\b|\bthen\b|\bplus\b|\balso\b/g)) { parts.push([from, m.index, null]); from = m.index + (/^[,]/.test(m[0]) ? 1 : m[0].length); parts.push([from, from, /with|has|having/.test(m[0]) ? 'with' : m[0]]); } parts.push([from, line.length, null]);
    let word = null, side = null, inner = null, topic = null, waiting = [], subject = null, begun = false, told = false, pend, later; const photo = /\bphotos?\b/.test(line);
    if (photo) { const names = roomsIn(line, known), nums = [...line.replace(/(\d+)\s*(?:to|-|–)\s*(\d+)/g, (_, a, b) => Array.from({ length: Math.min(20, Math.max(0, b - a + 1)) }, (_, i) => Number(a) + i).join(' ')).matchAll(/\d+/g)].map((m) => Number(m[0])); if (names.length === 1 && nums.length && !dims(line)) { const r = names[0], name = refer(r, line.slice(0, r.from)) ?? known.find((k) => k.type === r.type)?.name; facts.push({ do: 'photos', room: name ?? USUAL[r.type], photos: nums }); continue; } }
    const it = /^\s*(?:it|this room|that room|the room|that (?:has|is)|there|inside|here)\b/.test(line) && !/^\s*there(?:'s| is| are)\b/.test(line); if (it) inner = last;
    for (const [a, b, mark] of parts) {
      if (mark !== null) { word = mark; if (mark === 'with') inner = last; continue; } const raw = line.slice(a, b), c = raw.trim(), start = a + raw.length - raw.trimStart().length; if (!c) continue;
      const window = WINDOW.test(c), found = roomsIn(c, known, true), sides = sidesIn(c), size = dims(c), each = /\b(?:each|both|every|all)\b/.test(line.slice(0, b));
      let base0 = null, at = null; const fresh = [], named = [];
      for (const r of found) {
        const before = c.slice(0, r.from), name = base + start + r.from === add.get(root)?.at ? root : refer(r, before, line), beyond = /\b(?:behind|beyond|after|past|in front of)\s+(?:(?:the|that|this|your|our)\s+)?$/.test(before);
        const place = /\b(?:from|of|in|inside|off|to|beside|near|between|by|through|into|connected to|attached to|next to|behind|beyond|after|past|opposite)\s+(?:(?:the|that|this|your|our)\s+)?$/.test(before);
        if (name && place && !(/\b(?:enter|walk|step|come|opens)\w*\s+(?:in|into|to|in to)\s+(?:the\s+)?$/.test(before) && name === root)) { base0 = [name]; if (beyond) at = 'ahead'; if (/\b(?:from|inside)\s+(?:the\s+)?$/.test(before)) begun = name; } else if (!name && /\b(?:behind|beyond|past|next to|beside|between|inside|off|from|of)\s+the\s+$/.test(before)) { base0 = [put(r, { beside: root })]; if (beyond) at = 'ahead'; } else if (name) named.push(name); else fresh.push(r);
      }
      const thing = THING.exec(c); if (thing && !fresh.length && !window && !size && !(found[0]?.from < thing.index)) { word = topic = null; continue; }
      if (!base0 && named.length && fresh.length && /\b(?:has|have|got|gets|contains|includes|leads? (?:in)?to|opens? (?:in)?to|connects? to)\b/.test(c.slice(0, fresh[0].from))) base0 = named.splice(0); // "the bedroom has a bathroom"
      if (each && found.length && found[0].count >= 1 && window) { const r = found[0], list = known.filter((k) => k.type === r.type).map((k) => k.name); if (list.length) { named.length = 0; named.push(...list); fresh.length = 0; } }
      if (/\b(?:every|all|each)(?: the)? rooms?\b/.test(c) && window) { named.length = 0; named.push(...known.filter((k) => !['storage', 'outdoor', 'garage'].includes(k.type)).map((k) => k.name)); }
      if (base0 && !named.length && !fresh.length && told && !window && last.at(-1) !== root && !base0.includes(last.at(-1)) && add.has(last.at(-1))) named.push(last.at(-1)); if (named.length || fresh.length) told = true; // "bathroom: 6 x 8 ft, on the left from the bedroom"
      const here = at ?? sides[0]?.side ?? null; if (base0) { inner = null; subject = /\b(?:near|between|beside|next to|by|opposite)\b/.test(c) ? null : base0; }
      if (window && !fresh.length) { // "a window on the left", "the kitchen has two windows"
        topic = 'window'; const who = named.length ? named : base0 ?? inner ?? (each ? last : last.slice(-1)), n = /(?:^|\W)(\d|two|three|four)\s+(?:\w+\s+)?windows/.exec(c), count = n ? { two: 2, three: 3, four: 4 }[n[1]] ?? Number(n[1]) : /windows/.test(c) ? 2 : 1; if (/\b(?:no|without|not any)\b/.test(c)) continue;
        for (const w of who) { const room = ['storage', 'garage'].includes(typeOf(w)) && !named.length ? add.get(w)?.beside ?? w : w, s = sides.map((v) => v.side); if (s.length > 1) for (const v of s) facts.push({ do: 'window', room, side: v, count: Math.max(1, Math.round(count / s.length)) }); else facts.push({ do: 'window', room, side: s[0], count }); } if (named.length) last = named; continue;
      }
      if (topic === 'window' && !found.length && sides.length && !size) { const f = facts.at(-1); if (f?.do === 'window') { if (!f.side) f.side = here; else facts.push({ ...f, side: here, count: 1 }); } continue; } topic = null;
      const how = (/\bopen\b(?! plan| to (?:the )?(?:sky|below))/.test(c) || (/\b(?:opening|arch(?:ed|way)?)\b/.test(c) && !/\bdoor\b/.test(c.replace(/\b(?:front|main) door\b/g, '')))) ? 'open' : found.length ? pend : undefined; pend = found.length ? undefined : how;
      const spot = /farspot/.test(c) ? 'far' : /nearspot/.test(c) ? 'near' : /corner(?:left|right)/.exec(c)?.[0].slice(6) ?? later; later = fresh.length || named.length ? undefined : spot;
      if (fresh.length) {
        const own = word === 'with' || (inner && word !== null && (!here || (/and|also|plus/.test(word) && LEAF.includes(fresh[0].type)))), attached = /\battached|en-?suite/.test(c), made = [];
        for (const r of fresh) {
          let hosts = base0 ?? (own && (LEAF.includes(r.type) || inner?.some((n) => typeOf(n) !== 'bedroom')) ? inner : null); if (!hosts && it) hosts = inner; if (!hosts && attached && !subject) { const bed = last.filter((n) => typeOf(n) === 'bedroom'), bare = known.filter((k) => k.type === 'bedroom' && ![...add.values()].some((f) => f.beside === k.name && f.type === 'bathroom')).map((k) => k.name); hosts = bed.length ? bed : bare.slice(0, 1); if (!hosts.length) hosts = null; }
          hosts ??= subject ?? [begun || host || root]; const several = /\b(?:bath ?rooms|baths|toilets|balconies|closets|wardrobes)\b/.test(c) && r.count === 2 && hosts.length > 1 && !/\b(?:two|three|\d)\s/.test(c.slice(0, r.from)); if (several) r.count = 1; if (!each && !several) hosts = hosts.slice(-1); // "two bedrooms with attached toilets"
          for (const h of hosts) for (let i = 0; i < r.count; i++) { const name = put(r, { beside: h, side: here ?? (own || base0 ? undefined : side) ?? undefined, how, spot }); made.push(name); if (!here && !side && !own) waiting.push(name); }
        }
        if (size) for (const n of made) Object.assign(add.get(n), { width: size.a, depth: size.b ?? size.a }); if (window) for (const n of made) facts.push({ do: 'window', room: n, count: 1 });
        if (here && !own) { for (const n of waiting) if (!made.includes(n)) add.get(n).side ??= here; waiting = []; side = here; } last = made; if (!own && !it) inner = null; word = null; continue;
      }
      if (named.length) { // a room named before: its side, size, or a door to another one
        const r = named[0], f = add.get(r); if (named.length > 1 && /\b(?:connect|join|door|between|lead)/.test(c)) facts.push({ do: 'join', room: named[1], beside: r }); else if (base0 && base0[0] !== r && r !== root && f && !f.fixed && (here || f.beside !== base0[0])) { if (f.side && f.beside !== base0[0] && !here) facts.push({ do: 'join', room: r, beside: base0[0] }); else { f.beside = base0[0]; if (here) f.side = here; } }
        else if (here && f && r !== root) f.side = here; else if (here && !f && r !== root) facts.push({ do: 'move_room', room: r, side: here }); if (size) { if (f) Object.assign(f, { width: size.a, depth: size.b ?? size.a }); else facts.push({ do: 'set_size', room: r, width: size.a, depth: size.b ?? size.a }); } if (how && f) f.how = how; if (spot && f) f.spot = spot; if (!base0) subject = r === root ? null : /\b(?:has|have|is connected|leads?|opens?)\b/.test(c) ? [r] : null; last = named; if (/\b(?:has|have)\b/.test(c)) inner = named; word = null; continue;
      }
      if (how && !here && told) { const f = add.get(last.at(-1)); if (f) f.how = how; }
      if (size) { for (const n of each ? last : last.slice(-1)) { const f = add.get(n); if (f) Object.assign(f, { width: size.a, depth: size.b ?? size.a }); else facts.push({ do: 'set_size', room: n, width: size.a, depth: size.b ?? size.a }); } if (!here) { word = null; continue; } }
      if (here) { const f = add.get(last.at(-1)); if (parts.length > 1 && f && !f.side && f.room !== root && last.at(-1) && !/^\s*(?:on|to|straight|at)\b.*$/.test(line.slice(0, a + 1)) && waiting.includes(f.room)) { for (const n of waiting) add.get(n).side ??= here; waiting = []; } side = here; } word = null;
    }
    if (begun) host = begun;
  }
  const stairs = [...add.values()].find((f) => f.type === 'stairs'); if (stairs) { const host = add.get(stairs.beside); const line = t.split(/[.;](?=\s|$)/).find((l) => roomsIn(l).some((r) => r.type === 'stairs')) ?? ''; if (host && ['bathroom', 'storage', 'outdoor', 'garage'].includes(host.type)) stairs.beside = host.beside ?? root; else if (host && !['living', 'hallway', 'open'].includes(host.type) && !roomsIn(line, known).some((r) => r.id === host.room)) stairs.beside = root; // stairs start in a hall or living room unless the sentence names another room
    delete stairs.how; for (const f of facts) if (f !== stairs && f.beside === stairs.room) f.beside = stairs.beside; }
  for (const f of facts) { delete f.at; if (f.room === root) delete f.how; for (const k of Object.keys(f)) if (f[k] === undefined || f[k] === null) delete f[k]; } return facts;
}

// Understands short answers about rooms, sides and sizes without AI.
const TYPES = [
  ['stairs', /\b(?:stair ?case|stair ?way|(?:flight of )?stairs)\b/],
  ['hallway', /\b(?:entrance hall|hall ?way|corridor|passage|foyer|lobby|landing)\b/], ['open', /\b(?:open plan(?: room)?|living[ ,/&-]+(?:and )?dining(?:[ ,/&-]+(?:and )?kitchen)?|living and kitchen)\b/], ['kitchen', /\b(?:kitchen ?[-&\/+] ?(?:dining|diner)(?: (?:area|space|room))?|eat-in kitchen)\b/],
  ['living', /\b(?:living(?: ?(?:room|hall))?|lounge|sitting (?:room|hall)|drawing (?:room|hall)|family (?:room|hall)|tv (?:room|hall)|main hall|hall(?! (?:bath|toilet|wash ?room|closet)))\b/], ['bathroom', /\b(?:(?:attached |common |guest |master |family |hall |hallway |en-?suite )?(?:bath ?rooms?|baths?|toilets?|wash ?rooms?|rest ?rooms?|shower rooms?|powder rooms?|wc|ensuite|en-suite))\b/],
  ['bedroom', /\b(?:(?:master |primary |principal |main |guest |kids'? |kid's |children'?s |child's |parents'? |small |big |second |first |third )*bed ?rooms?)\b/], ['kitchen', /\bkitchen(?:ette)?s?\b/], ['dining', /\b(?:dining(?: ?room| ?area| ?hall)?|breakfast room)\b/],
  ['office', /\b(?:study(?: ?room)?|home office|office)\b/], ['storage', /\b(?:store ?rooms?|store|storage(?: room)?|walk-?in (?:closet|wardrobe)|closets?|wardrobe|dressing room|pantry|utility(?: room| area)?|laundry(?: room)?)\b/], ['garage', /\b(?:garage|car ?port|car parking|parking)\b/],
  ['outdoor', /\b(?:balcon(?:y|ies)|patio|terrace|verandah?|sit-?out|deck|porch|courtyard)\b/], ['other', /\b(?:pooja(?: ?room)?|puja(?: ?room)?|prayer room|play ?room|gym|game room|music room|library)\b/],
];
const COUNT = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, both: 2 };
export const clean = (t) => String(t).toLowerCase().replace(/[’`]/g, "'").replace(/[“”″]/g, '"').replace(/′/g, "'").replace(/\s+/g, ' ').trim();
// Slips of the finger in the words for rooms: "ktiched", "bed rom", "call parking". Real words that only look alike stay.
const SPELL = 'kitchen bedroom bathroom washroom living dining parking garage balcony hallway corridor passage veranda verandah terrace toilet laundry utility staircase'.split(' ');
const REAL = new Set('lining liking lifting giving diving dinning packing parting perking paring garbage halfway kitten message package passing bedrooms'.split(' '));
const slips = (a, b) => { // letters that are wrong, missing, too many or swapped with the next one
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) { d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); }
  return d[a.length][b.length];
};
// `own`: names that the owner gave; their words are never touched.
export function spell(text, own = []) {
  const keep = new Set(own.flatMap((n) => clean(n).split(/[^a-z]+/)));
  return String(text).replace(/[a-z]{5,}/gi, (word) => {
    const w = word.toLowerCase(), one = w.replace(/s$/, ''); if (keep.has(w) || REAL.has(w) || SPELL.includes(w) || SPELL.includes(one)) return word;
    const hit = SPELL.map((t) => [slips(w, t), t]).filter(([n, t]) => t[0] === w[0] && n <= (t.length > 6 && w.length > 5 ? 2 : 1)).sort((p, q) => p[0] - q[0]); if (!hit.length || hit[1]?.[0] === hit[0][0]) return word; return /^[A-Z]/.test(word) ? title(hit[0][1]) : hit[0][1];
  }).replace(/\b(bed|bath|living|dining|wash)[ -](?:rom|rom|rooom|romm|roon|rm)\b/gi, '$1 room').replace(/\b(?:call|cal|care|cra|caar|kar) (?=parking\b)/gi, 'car ');
}
const title = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Rooms named in a text: [{ type, name, from, to, count, id? }]. Rooms that exist already come with their id.
// `strict`: "the kids bedroom" is not the room that is just called Bedroom.
const OTHER = "(?<!\\b(?:kids'?|kid's|children'?s|child's|parents'?|master|guest|attached|common|second|third) )";
export function roomsIn(text, known = [], strict = false) {
  let t = clean(text); const out = [], take = (at, len, r) => { out.push({ from: at, to: at + len, ...r }); t = t.slice(0, at) + '#'.repeat(len) + t.slice(at + len); };
  for (const r of [...known].sort((p, q) => q.name.length - p.name.length)) { const name = clean(r.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); for (let m; (m = new RegExp(`(?<![\\w#])${strict ? OTHER : ''}${name}(?![\\w#])${/\d$/.test(name) ? '' : "(?! ?\\d\\b(?! ?(?:x|by|ft|feet|m\\b|')))"}`).exec(t));) take(m.index, m[0].length, { type: r.type, name: r.name, id: r.id, count: 1 }); }
  for (const [type, re] of TYPES) for (let m; (m = re.exec(t));) {
    const before = /(?:^|\W)(\d|a|an|one|two|three|four|five|both)\s+$/.exec(t.slice(0, m.index)), after = /^ ?(\d)\b(?! ?(?:x|by|ft|feet|m\b|'))/.exec(t.slice(m.index + m[0].length)), n = before ? COUNT[before[1]] ?? Number(before[1]) : 1, word = m[0].trim(), many = n > 1 || /(?:rooms|baths|toilets|closets|balconies)$/.test(word);
    take(m.index, m[0].length, { type, name: title(many ? word.replace(/ies$/, 'y').replace(/s$/, '') : word) + (after ? ` ${after[1]}` : ''), count: Math.max(1, Math.min(6, many && n === 1 ? 2 : n)) });
  }
  return out.sort((p, q) => p.from - q.from);
}
const SIDE = [['left', /\bleft\b/], ['right', /\b(?:the|my|your|to|on) right\b|\bright\b(?! (?:now|away|here|there|in|into|inside|at|as|by|next|behind|beside|after|off|when|where|outside|through)\b)/], ['ahead', /\b(?:straight(?: ahead)?|ahead|opposite|in front|far (?:end|wall|side)|facing)\b/], ['behind', /\b(?:behind|same wall|back of me|beside the (?:front |main )?door)\b/]];
export const sidesIn = (text) => { const t = clean(text), out = []; for (const [side, re] of SIDE) { const m = re.exec(t); if (m) out.push({ side, from: m.index }); } return out.sort((p, q) => p.from - q.from); };

// "Right is a master bedroom, and a kitchen on the left" -> [{ room, side }]. A side said once counts for the rooms named with it.
export function roomsWithSides(text, known = []) {
  const parts = clean(text).split(/[,;.\n]+|\band\b|\bthen\b/).map((p) => ({ rooms: roomsIn(p, known), side: sidesIn(p)[0]?.side ?? null })).filter((p) => p.rooms.length || p.side), out = [];
  parts.forEach((p, i) => { for (const room of p.rooms) { let side = p.side; if (!side) { const back = parts.slice(0, i).reverse().find((q) => q.side), next = parts.slice(i + 1).find((q) => q.side); side = (back ?? next)?.side ?? null; } out.push({ room, side }); } });
  return out;
}

const FT = 0.3048;
// "12 x 14 ft", "3.5 by 4 m", "12'6\" x 10'", "10 feet wide" -> { a, b, unit } in metres; b is missing if one length was given.
export function sizeIn(text) {
  const t = clean(text).replace(/,(?=\d)/g, '.'), one = String.raw`(\d+(?:\.\d+)?)\s*(?:('|ft\b|feet\b|foot\b)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|''|in\b|inch(?:es)?\b)?)?|(cm\b)|(m\b|met(?:er|re)s?\b))?`, m = new RegExp(`${one}(?:\\s*(?:wide|deep|long)?\\s*(?:x|×|\\*|by|and)\\s*${one})?`).exec(t); if (!m) return null;
  const nums = [m[1], m[6]].filter((v) => v !== undefined).map(Number), says = m[2] || m[7] ? 'ft' : m[4] || m[9] ? 'cm' : m[5] || m[10] ? 'm' : null, unit = says ?? (Math.max(...nums) > 7.5 ? 'ft' : 'm');
  const len = (v, inch) => (unit === 'ft' ? (v + (inch ? Number(inch) / 12 : 0)) * FT : unit === 'cm' ? v / 100 : v), a = len(nums[0], m[3]), b = nums.length > 1 ? len(nums[1], m[8]) : null;
  return [a, b].every((v) => v === null || (v >= 0.7 && v <= 30)) ? { a, b, unit, sure: Boolean(says) } : null;
}
export const yes = (t) => /^(?:y|yes|yeah|yep|correct|right|ok|okay|sure|true|that's right|it is)\b/.test(clean(t));
export const no = (t) => /^(?:n|no|nope|none|nothing|not any|wrong|only a wall|just a wall)\b/.test(clean(t));
export const unsure = (t) => /^(?:not sure|don'?t know|do not know|i don'?t know|no idea|skip|unsure|maybe|next)\b/.test(clean(t));

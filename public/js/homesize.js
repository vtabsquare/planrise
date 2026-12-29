// The outside size of the whole home in a description: "a house 10 m wide and 8 m deep with a living room, ...".
// Every size in a text belongs to something: a room, or the home itself. This file finds the ones that belong to the home.
import { roomsIn } from './roomwords.js';

const FT = 0.3048, UNIT = String.raw`(?:'|ft\b|feet\b|foot\b|cm\b|m\b|met(?:er|re)s?\b)`, LEN = String.raw`\d+(?:\.\d+)?\s*${UNIT}?(?:\s*\d+(?:\.\d+)?\s*(?:"|inch(?:es)?\b))?`;
const WIDE = '(?:wide|in width|across)', DEEP = '(?:deep|long|in depth|in length)', SEP = String.raw`\s*(?:,?\s*\band\b|,|x|×|\*|\bby\b)?\s*`, IS = String.raw`(?:\s+(?:is|of|about|around))*\s*[:=]?\s*`;
const both = (a, b, order) => [new RegExp(`(${LEN})\\s*${a}\\b${SEP}(${LEN})\\s*${b}\\b`, 'g'), order];
const PAIRS = [both(WIDE, DEEP, '$1 x $2'), both(DEEP, WIDE, '$2 x $1'), ...[['(?:width|wide)', '(?:depth|length|deep|long)', '$1 x $2'], ['(?:depth|length|deep|long)', '(?:width|wide)', '$2 x $1']].map(([a, b, order]) => [new RegExp(`\\b${a}${IS}(${LEN})${SEP}(?:(?:a|the|its)\\s+)?${b}${IS}(${LEN})`, 'g'), order])];
// "8 m deep and 10 m wide" -> "10 m x 8 m": the width comes first, for rooms too.
export const pairs = (t) => PAIRS.reduce((s, [re, order]) => s.replace(re, order), t);

const HOME = String.raw`(?:house|home(?! office)|flat|apartment|villa|bungalow|cottage|cabin|duplex|building|property|plot|site|(?:floor ?|house )?plan|(?:ground|first|second|each|every|whole|entire|upper) floor)`;
const ALL = /\b(?:overall|total|in total|altogether|outside|outer|external|footprint|built[- ]?up)\b/, PLACE = /\b(?:of|in|into|enter|entering|to|from|inside|through|behind|beside|outside)\s+(?:(?:the|my|our|this|your|a)\s+)?$/, MEASURE = /\b(?:size|sizes|dimensions?|measurements?|width|area|footprint)\s+(?:of|for)\s+(?:(?:the|my|our|this|your|a)\s+)?(?:whole |entire )?$/;
const PLAIN = String.raw`(?:(?:big|large|small|sized?|single|double|one|two|three|\d|storey|story|floor|independent|residential|new|modern|simple|rectangular|bhk|bedroom)[\s-]+){0,4}`;
const metres = (text, unit) => { const [, n, u, inch] = /([\d.]+)\s*('|ft|feet|foot|cm|m(?:et(?:er|re)s?)?)?\s*([\d.]+)?/.exec(text), is = u ?? unit; return /^c/.test(is) ? n / 100 : /^m/.test(is) ? Number(n) : (Number(n) + (inch ? inch / 12 : 0)) * FT; };

// t: a tidied text. Returns { size: { w, d, unit } or null, rest: the text without the sizes of the home }.
export function homeSize(t) {
  const every = roomsIn(t).filter((r) => r.type !== 'stairs'), count = every.reduce((n, r) => n + r.count, 0), cuts = []; let size = null, pos = 0, home = false;
  for (const line of t.split(/[.;](?=\s|$)/)) {
    const start = pos; pos += line.length + 1; const rooms = every.filter((r) => r.from >= start && r.from < start + line.length).map((r) => ({ from: r.from - start, to: r.to - start }));
    const homes = [...line.matchAll(new RegExp(`\\b${HOME}\\b`, 'g'))].filter((m) => { const before = line.slice(0, m.index); return !PLACE.test(before) || MEASURE.test(before); }).map((m) => m.index);
    for (const m of line.matchAll(new RegExp(`(${LEN})\\s*(?:x|×|\\*|\\bby\\b)\\s*(${LEN})`, 'g'))) {
      const end = m.index + m[0].length, after = line.slice(end), room = rooms.filter((r) => r.to <= m.index).at(-1), near = rooms.find((r) => r.from >= end), gap = line.slice(room?.to ?? 0, m.index), owner = homes.filter((h) => h < m.index).at(-1);
      const named = new RegExp(`^\\s*${PLAIN}${HOME}\\b`).test(after), tight = near && /^\s*(?:(?!with\b|and\b)[\w-]+\s+){0,2}$/.test(line.slice(end, near.from)); if (tight && !named) continue;
      const u = [m[1], m[2]].map((v) => /\d\s*('|ft|feet|foot|cm|m)/.exec(v)?.[1]), nums = [m[1], m[2]].map(parseFloat), unit = u[1] ?? u[0] ?? (Math.max(...nums) <= 20 ? 'm' : 'ft'), w = metres(m[1], unit), d = metres(m[2], unit); if (Math.min(w, d) < 2.5 || Math.max(w, d) > 60) continue;
      const first = !every.some((r) => r.from < start + m.index) && count >= 3 && w * d >= 45 && /^\s*(?:$|,|with\b|has\b|having\b)/.test(after); // "30 x 40 ft, three bedrooms, a kitchen"
      const carried = home && !room && /^\s*(?:it|its|this|that|the (?:whole|total|overall|size|dimensions?)|size|dimensions?)\b/.test(line);
      if (!named && !(owner !== undefined && (!room || owner > room.from)) && !(ALL.test(gap) || /^\s*(?:,\s*)?(?:overall|in total|total|altogether|outside|(?:on|from) the outside)\b/.test(after)) && !carried && !first) continue;
      size ??= { w, d, unit: /^['f]/.test(unit) ? 'ft' : 'm' }; cuts.push([start + m.index, start + end]);
    }
    home = homes.length > 0 && !rooms.length;
  }
  return { size, rest: cuts.reverse().reduce((s, [a, b]) => `${s.slice(0, a)}${s.slice(b)}`, t).replace(/\s+/g, ' ').replace(/\b(house|home|flat|apartment|villa|plan|unit) (?:with|having|that has|which has)\b/g, '$1,').trim() };
}

// node test/bank/run.js [all]  Scores the app on every home of the bank: the plan it draws first, and the plan after choosing among
// the small pictures (as an owner who knows the home would).
import { readFileSync } from 'node:fs';
import { draftsOf, question, reply, startTalk } from '../../public/js/roomtalk.js';
import { score } from './score.js';
import { made } from './made.js';

export function measure(home) {
  const r = reply(startTalk(), { text: home.text }); if (!r.understood) return { first: { total: 0 }, best: { total: 0 }, taps: 0 }; let s = r.state, taps = 0; const first = score(s.draft, home.truth);
  for (let q = question(s); q.ask === 'which' && taps < 4; q = question(s)) { const o = q.options.filter((v) => v.draft).map((v) => [v.v, score(v.draft, home.truth).total]).sort((a, b) => b[1] - a[1])[0]; s = reply(s, { pick: [o[0]] }).state; taps++; }
  return { first, best: score(s.draft, home.truth), taps };
}
// Homes with several floors: each floor is scored against its own truth, and the pictures are chosen floor by floor.
export function measureFloors(home) {
  let s = reply(startTalk(), { text: home.text }).state; const all = (v) => { const d = draftsOf(v); return Math.round(home.floors.reduce((n, truth, i) => n + (d[i] ? score(d[i].draft, truth).total : 0), 0) / Math.max(home.floors.length, d.length)); }, first = all(s); let taps = 0;
  for (let q = question(s); q.ask === 'which' && taps < 8; q = question(s)) { const truth = home.floors[s.at ?? 0], o = q.options.filter((v) => v.draft).map((v) => [v.v, score(v.draft, truth).total]).sort((a, b) => b[1] - a[1])[0]; s = reply(s, { pick: [o[0]] }).state; taps++; } return { first, best: all(s), taps };
}
export const storeys = () => JSON.parse(readFileSync(new URL('./storeys.json', import.meta.url), 'utf8'));
export const bank = () => [...JSON.parse(readFileSync(new URL('./homes.json', import.meta.url), 'utf8')), ...made()];
const mean = (l) => Math.round(l.reduce((a, b) => a + b, 0) / l.length);
export function report(homes = bank()) { const rows = homes.map((h) => ({ ...h, ...measure(h) })), of = (l) => ({ homes: l.length, first: mean(l.map((r) => r.first.total)), chosen: mean(l.map((r) => r.best.total)), good: l.filter((r) => r.best.total >= 90).length, taps: +(l.reduce((a, r) => a + r.taps, 0) / l.length).toFixed(1) }); return { rows, real: of(rows.filter((r) => r.by !== 'made')), made: of(rows.filter((r) => r.by === 'made')) }; }
if (process.argv[1]?.replace(/\\/g, '/').endsWith('bank/run.js')) { const t = Date.now(), { rows, real, made: m } = report(); for (const r of rows) if (r.by !== 'made' || process.argv[2] === 'all') console.log(String(r.first.total).padStart(4), '->', String(r.best.total).padStart(3), `${r.taps} taps `, r.name, JSON.stringify(r.best)); for (const h of storeys()) { const r = measureFloors(h); console.log(String(r.first).padStart(4), '->', String(r.best).padStart(3), `${r.taps} taps `, h.name); } console.log('homes in the file', real, '\nmade homes', m, `\n${Date.now() - t} ms`); }

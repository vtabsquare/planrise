// The rules for photos: how to take them, in which order, and how to name the files. Shown when a home is started from photos.
import { fromName } from './roomsteps.js';

const room = '<path d="M10 10h64v44H10zM10 54l16-14h32l16 14M26 40V20h32v20M10 10l16 10M74 10 58 20"/>', no = 'stroke="var(--no)"', yes = 'stroke="var(--yes)"';
const COLUMNS = [
  { title: 'Take the photos', icon: 'yes', color: 'var(--yes)', items: [
    [`${room}<path d="M36 40V27h10v13" ${yes}/><circle cx="42" cy="50" r="3" fill="var(--yes)" stroke="none"/>`, 'Stand in the doorway or a corner', 'Step back until you see the floor, three walls and part of the ceiling.'],
    [`<rect x="16" y="16" width="52" height="32" rx="5" ${yes} stroke-width="2.500"/><path d="M24 24h36v16H24z"/>`, 'Hold the phone sideways', 'At chest height, held level, with the normal 1x lens.'],
    [`${room}<path d="M31 24h9v8h-9z" ${yes} stroke-width="2"/><path d="M46 40V26h8v14" ${yes} stroke-width="2"/>`, 'Show every door and window', 'Open the curtains, switch the lights on, and leave the doors open.'],
    ['<rect x="8" y="16" width="30" height="22" rx="3"/><rect x="46" y="16" width="30" height="22" rx="3"/><path d="M38 48h8m-3-3 3 3-3 3" stroke-width="2"/>', '1 or 2 photos of each room', 'Take the second from the opposite corner, so that the wall behind you is seen too. Up to 40 photos for a home.'],
  ] },
  { title: 'Keep this order', icon: 'plan', color: 'var(--fix)', items: [
    ['<path d="M12 12h60v40H12zM40 12v24M12 36h28"/><path d="M56 60V44H26V24" stroke="var(--fix)" stroke-width="2.500"/><circle cx="56" cy="58" r="3" fill="var(--fix)" stroke="none"/>', 'Start at the front door', 'The first photo is the room you enter first.'],
    ['<path d="M8 20h20v24H8zM32 20h20v24H32zM56 20h20v24H56z"/><path d="M18 32h48m-5-4 5 4-5 4" stroke="var(--fix)" stroke-width="2.500"/>', 'Go on as you walk', 'The next photo is the room behind the next door. Finish a bedroom together with its own bathroom.'],
    ['<path d="M14 34h56v18H14zM14 12h56v18H14z"/><path d="M42 47V18m-5 5 5-5 5 5" stroke="var(--fix)" stroke-width="2.500"/>', 'Ground floor first', 'Then the stairs, and then the rooms upstairs.'],
  ] },
  { title: 'Avoid', icon: 'no', color: 'var(--no)', items: [
    ['<path d="M22 14h40v36H22zM22 38h40M30 26h24v12H30z"/><path d="M8 8l68 48" stroke="var(--no)" stroke-width="2.500"/>', 'Close-ups', 'A photo of only a bed or a cupboard does not show the shape of the room.'],
    ['<path d="M8 24q34-18 68 0v18q-34 18-68 0z"/><path d="M8 8l68 48" stroke="var(--no)" stroke-width="2.500"/>', 'Panorama, zoom and mirror photos', 'They bend the walls or swap left and right.'],
    ['<rect x="14" y="10" width="26" height="20"/><rect x="44" y="10" width="26" height="20"/><rect x="14" y="34" width="26" height="20"/><rect x="44" y="34" width="26" height="20"/><path d="M8 8l68 48" stroke="var(--no)" stroke-width="2.500"/>', 'Several rooms in one picture', 'No collages. Use a separate file for each photo.'],
  ] },
];
// Every name here is read by the app itself in test/photorules.test.js, so the page never promises more than the app understands.
export const NAMES = [
  ['1 Living room 16x16 ft.jpg', 'The first room behind the front door'],
  ['2 Master bedroom 10x16 ft.jpg', 'The next room, with its size'],
  ['2 Master bedroom 10x16 ft other side.jpg', 'A second photo of the same room'],
  ['3 Attached bathroom 5x8 ft.jpg', 'The bathroom of that bedroom'],
  ['4 Bedroom 2 10x12 ft.jpg', 'A second bedroom has its own number'],
  ['5 First floor - Bedroom 3 10x12 ft.jpg', 'A room upstairs starts with the floor'],
];
const feet = (m) => String(Math.round((m / 0.3048) * 10) / 10), FLOOR = ['ground floor', 'first floor', 'second floor', 'third floor'];
export const isNamed = (file) => Boolean(fromName(file).type);
// What the app understands from a file name, in words.
export function readsAs(file) {
  const n = fromName(file); if (!n.type) return 'No room name found. Begin with the room, for example “Kitchen 10x8 ft”.';
  return `The app reads: ${[n.name, n.size && `${feet(n.size[0])} ft left to right, ${feet(n.size[1])} ft top to bottom`, n.floor != null && FLOOR[n.floor]].filter(Boolean).join(', ')}.${n.size ? '' : ' No size, so it is estimated from the photo.'}`;
}
// One sentence about photos whose names say nothing, or nothing.
export function nameTip(photos) {
  const l = photos.filter((p) => !isNamed(p.name)); if (!l.length) return '';
  return `Tip: ${l.length === photos.length ? (l.length === 1 ? 'the name of this file does' : 'the names of these files do') : l.length === 1 ? `the name “${l[0].name || 'Photo'}” does` : `${l.length} file names do`} not say which room it is. With a name like “Kitchen 10x8 ft.jpg” I get the room and its size right.`;
}
export const rulesHtml = () => `<div class="columns">${COLUMNS.map((c) => `<div class="col" style="--c:${c.color}"><h3><svg aria-hidden="true"><use href="#i-${c.icon}"/></svg>${c.title}</h3><ul>${c.items.map(([art, title, text]) => `<li><svg viewBox="0 0 84 64" aria-hidden="true">${art}</svg><span><strong>${title}</strong>${text}</span></li>`).join('')}</ul></div>`).join('')}</div>
<section class="naming"><h3>Name each file like this</h3>
<p class="pattern"><b>Number</b><b>Floor</b><b>Room name</b><b>Width x length ft</b></p>
<p>The number is the order you walk in. The floor is only needed upstairs. For the size, the first number goes left to right on the plan and the second goes top to bottom. The app keeps the size exactly as you write it. If you do not know the size, leave it out.</p>
<table>${NAMES.map(([name, why]) => `<tr><td><code>${name}</code></td><td>${why}</td></tr>`).join('')}</table>
<label>Try a name<input id="rulesTry" maxlength="80" autocomplete="off" spellcheck="false" placeholder="Kitchen 10x8 ft"></label><p id="rulesSays" role="status"></p></section>
<p class="note">After adding the photos, describe the home in your own words, for example: “You enter the living room. The master bedroom is on its left, with an attached bathroom. The kitchen is straight ahead.” Your words always count more than the photos.</p>`;

const KEY = 'planrise-photo-rules', read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export function createRules() {
  const $ = (id) => document.getElementById(id), d = $('rulesDialog'); let made = false;
  const open = () => {
    if (!made) { made = true; $('rulesBody').innerHTML = rulesHtml(); $('rulesTry').oninput = (e) => { $('rulesSays').textContent = e.target.value.trim() ? readsAs(e.target.value) : ''; }; }
    $('rulesSkip').checked = read() === 'skip'; d.showModal(); d.scrollTop = 0;
  };
  $('rulesSkip').onchange = (e) => { try { localStorage.setItem(KEY, e.target.checked ? 'skip' : 'show'); } catch { /* asked again next time */ } };
  document.querySelectorAll('.openRules').forEach((b) => { b.onclick = open; });
  return { open, atStart() { if (read() !== 'skip') open(); } };
}

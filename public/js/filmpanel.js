// Build a home from one video: choose or record it, listen to what is said, look at what is shown, measure the way that was walked, draw.
// The plan is complete without any question (complete.js); whatever is wrong can be changed afterwards.
// What is known about the rooms is kept in survey.js, and the drawing is made in surveyplan.js; this file only shows it.
import { planPicture } from './planpicture.js';
import { PLACES, TYPES, addRoom, byId, dropRoom, empty, facts, fromVoice, hostsFor, missing, nextOpen, open, question, setRoom, topFloor, turnRoom, standing } from './survey.js';
import { drafts, toTalk, usualSize } from './surveyplan.js';
import { fromDoor, onPlan } from './walk.js';
import { FLOORS } from './storeys.js';
import { canHear, createVoice } from './voice.js';
import { complete } from './complete.js';
import { planAside, readTurns } from './turnreader.js';
import { bestPlan } from './bestplan.js';
import { keyOf, recall, remember } from './remember.js';
import { createShow } from './filmshow.js';
import { extractAudioWav } from './video-engine/transcribe.js';

const LONGEST = 600, MOST = 88, FT = 0.3048, PER = 24;
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c !== null && c !== undefined && c !== false)); return e; };
const icon = (name) => { const v = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); v.setAttribute('aria-hidden', 'true'); u.setAttribute('href', `#i-${name}`); v.append(u); return v; };
const wait = (ms) => new Promise((done) => setTimeout(done, ms)), once = (target, good, bad, ms) => new Promise((ok, no) => { const end = (fn, v) => { clearTimeout(clock); target.removeEventListener(good, yes); target.removeEventListener(bad, fail); fn(v); }, yes = () => end(ok), fail = () => end(no, new Error(bad)), clock = setTimeout(() => end(no, new Error('late')), ms); target.addEventListener(good, yes); target.addEventListener(bad, fail); });

// ---- Pictures from the video -----------------------------------------------------------------------------------------------------------
export async function openVideo(file) {
  const v = el('video', { muted: true, playsInline: true, preload: 'auto' }), url = URL.createObjectURL(file); v.src = url; const close = () => { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); };
  try { await once(v, 'loadeddata', 'error', 30_000); } catch { close(); throw new Error('This browser cannot open the video. Save it as MP4 (H.264) and try again. On an iPhone choose Settings, Camera, Formats, Most Compatible.'); }
  if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await once(v, 'seeked', 'error', 15_000).catch(() => {}); } if (!v.videoWidth) { close(); throw new Error('This file has no picture. Choose a video.'); } return { v, close, seconds: Number.isFinite(v.duration) ? v.duration : v.currentTime };
}
const shot = (v, side) => { const k = Math.min(1, side / Math.max(v.videoWidth, v.videoHeight)), c = el('canvas', { width: Math.round(v.videoWidth * k), height: Math.round(v.videoHeight * k) }); c.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, c.width, c.height); return c; };
// How sharp a picture is: the differences between neighbouring points.
function sharp(c) { const w = 96, h = Math.max(1, Math.round((96 * c.height) / c.width)), t = el('canvas', { width: w, height: h }), g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data; let s = 0; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = (y * w + x) * 4 + 1, e = 4 * d[i] - d[i - 4] - d[i + 4] - d[i - w * 4] - d[i + w * 4]; s += e * e; } return s / (w * h); }
async function frames(v, seconds, extra, step, alive, shown = () => {}) {
  const gap = Math.max(1, seconds / MOST), times = []; for (let t = Math.min(0.4, seconds / 2); t < seconds - 0.15; t += gap) times.push(t); for (const t of extra) if (t < seconds - 0.2 && !times.some((x) => Math.abs(x - t) < 0.7)) times.push(t); times.sort((a, b) => a - b);
  const out = [], seek = async (t) => { const done = once(v, 'seeked', 'error', 8000); v.currentTime = t; await done; }, usual = [];
  for (const [i, t] of times.entries()) {
    if (!alive()) return out; step(i, times.length); try { await seek(t); } catch { continue; } let c = shot(v, 720), s = sharp(c), at = t; const mid = [...usual].sort((a, b) => a - b)[usual.length >> 1] ?? 0;
    if (s < mid * 0.45 && gap >= 0.9) { try { await seek(Math.min(seconds - 0.1, t + 0.35)); const d = shot(v, 720), q = sharp(d); if (q > s) { c = d; s = q; at = t + 0.35; } } catch { /* the first picture stays */ } } usual.push(s); if (usual.length > 15) usual.shift(); out.push({ at: Math.round(at * 10) / 10, src: c.toDataURL('image/jpeg', 0.8), w: c.width, h: c.height }); shown(out.at(-1).src);
  } return out;
}
// Numbered pictures on a few sheets, large enough to recognise a room.
async function sheets(list) {
  const tall = list[0].h > list[0].w, W = tall ? 216 : 384, H = Math.round((W * list[0].h) / list[0].w), cols = tall ? 8 : 5, per = tall ? PER : 25, out = [];
  for (let i = 0; i < list.length; i += per) {
    const part = list.slice(i, i + per), c = el('canvas', { width: cols * W, height: Math.ceil(part.length / cols) * H }), g = c.getContext('2d'); g.font = '600 15px sans-serif'; g.textBaseline = 'top';
    for (const [n, f] of part.entries()) { const p = new Image(); p.src = f.src; await p.decode(); const x = (n % cols) * W, y = Math.floor(n / cols) * H, tag = `#${i + n + 1} ${Math.round(f.at)}s`; g.drawImage(p, x, y, W - 2, H - 2); g.fillStyle = '#000'; g.fillRect(x, y, g.measureText(tag).width + 12, 21); g.fillStyle = '#ffd34d'; g.fillText(tag, x + 6, y + 3); }
    out.push({ caption: `Sheet ${out.length + 1}: pictures ${i + 1} to ${i + part.length}`, mimeType: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.78).split(',')[1] });
  } return out;
}

// ---- The AI --------------------------------------------------------------------------------------------------------------------------------
async function ask(task, data, busy, alive, tries = 3) {
  let why = ''; for (let n = 0; n < tries; n++) {
    if (n) { for (let s = 8 * n; s > 0 && alive(); s--) { busy(`Google’s free AI is busy. Trying again in ${s} s`); await wait(1000); } } if (!alive()) return null; busy('');
    try { const res = await fetch(`/api/ai/${task}`, { method: 'POST', signal: AbortSignal.timeout(180_000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }), d = await res.json().catch(() => ({})); if (res.ok) return d; why = d.error || 'The AI did not answer.'; if (![502, 503, 504].includes(res.status)) break; } catch (e) { why = e.name === 'TimeoutError' ? 'The AI took too long to answer.' : 'There is no connection to the server.'; }
  } throw new Error(why);
}

// app: { ai() -> { on, fix }, make({ talk, shots, floors }) }
export function createFilmPanel(app) {
  let v = null, pics = new Map(), at = null, run = 0, past = [], file = null, state = {}, shownFloor = 0, note = '', yaw = [], told = [], links = [], key = null, again = false;
  const box = el('dialog', { id: 'film' }), body = el('div', { className: 'filmBody' }), title = el('h2', { textContent: 'Build from video' }), shut = el('button', { type: 'button', className: 'plain', ariaLabel: 'Close', onclick: () => leave() }, icon('close')); box.setAttribute('aria-labelledby', 'filmTitle'); title.id = 'filmTitle'; box.append(el('header', {}, title, shut), body); document.body.append(box);
  const pick = el('input', { type: 'file', accept: 'video/*,.mp4,.mov,.webm', hidden: true }), record = el('input', { type: 'file', accept: 'video/*', hidden: true }); record.setAttribute('capture', 'environment'); for (const i of [pick, record]) i.onchange = () => { const f = i.files[0]; i.value = ''; if (f) read(f); }; box.append(pick, record);
  const voice = createVoice({ text(t) { const i = body.querySelector('#filmSay'); if (i) i.value = t; }, state(on) { const b = body.querySelector('#filmMic'); if (b) b.ariaPressed = String(on); if (!on) { const i = body.querySelector('#filmSay'); if (i?.value.trim()) i.form.requestSubmit(); } }, say(t) { note = t; const n = body.querySelector('.filmNote'); if (n) n.textContent = t; } });
  box.addEventListener('cancel', (e) => { e.preventDefault(); leave(); });
  function leave() { if (v?.rooms.length && !confirm('Close this video? The rooms and answers of this video will be lost.')) return; run++; voice.stop(); v = null; pics = new Map(); past = []; file = null; box.close(); }

  // 1. Choose
  function start(problem = '') {
    run++; v = null; past = []; title.textContent = 'Build from video'; const ai = app.ai(), phone = matchMedia('(pointer: coarse)').matches;
    body.replaceChildren(el('div', { className: 'filmStart' },
      el('div', { className: 'filmPick' }, el('p', { className: 'lead', textContent: 'Walk through your home with the camera and say what you see. The app finds every room, works out how they are connected, and draws the 2D plan. You can change anything afterwards.' }), problem && el('p', { className: 'error', textContent: problem, role: 'alert' }),
        el('div', { className: 'filmButtons' }, el('button', { type: 'button', className: 'primary', textContent: 'Choose a video', onclick: () => pick.click() }), phone && el('button', { type: 'button', textContent: 'Record now', onclick: () => record.click() })),
        el('p', { className: 'note', textContent: ai.fix ? 'MP4, MOV or WebM, up to 10 minutes. The video stays on this device. Its sound and small pictures of it go to Google Gemini, which may use them to improve its products.' : 'AI is not connected or turned off, so the app cannot listen or look. You can still add the rooms yourself and use pictures of the video.' })),
      el('div', { className: 'filmTips' }, el('h3', { textContent: 'Say this for each room' }), el('ul', {}, ...['“This is the living room, 16 by 16 feet.”', '“On the left is the kitchen, 10 by 12 feet.”', '“Inside the bedroom, on the right, is a bathroom, 5 by 8.”'].map((t) => el('li', { textContent: t }))), el('p', { textContent: 'Say left, right or straight right after you walk into a room, as you see it then. Name every hall too, even a small one. A size that you do not say gets a usual size, and you can change it later.' }))));
  }

  // 2. Listen and look
  async function read(f, fresh = false) {
    const mine = ++run, alive = () => mine === run; file = f; v = null; pics = new Map(); past = []; note = ''; yaw = []; told = []; links = []; key = null; again = false; let turned = {}; at = null; title.textContent = 'Reading your video'; const ai = app.ai().fix;
    const show = createShow(['video', 'voice', 'frames', 'turns', 'look', 'plan'].filter((k) => ai || ['video', 'frames'].includes(k))), set = show.set; body.replaceChildren(show.node); let film = null, heard = null, looks = []; const problems = [];
    try {
      set('video', 'on'); film = await openVideo(f); if (!alive()) return; const { seconds } = film; show.picture(shot(film.v, 720).toDataURL('image/jpeg', 0.8)); if (seconds > LONGEST + 1) throw new Error(`This video is ${Math.round(seconds / 60)} minutes long. The app can use up to 10 minutes. Please cut it or film a shorter one.`); if (seconds < 2) throw new Error('This video is too short.'); set('video', 'done', `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`);
      // The same video gives the same plan, with the changes that the owner made to it.
      if (ai) { key = await keyOf(f).catch(() => null); const old = !fresh && key && (await recall(key)); if (!alive()) return; if (old) { v = old.v; told = old.told; yaw = old.yaw; links = old.links; pics = new Map(old.pics); again = true; at = null; return check(); } }
      const listen = async () => { set('voice', 'on', 'Reading the sound'); const sound = await extractAudioWav(f, { maxSec: LONGEST, sampleRate: seconds <= 240 ? 16000 : 8000 }); if (!alive()) return; if (!sound?.base64) { set('voice', 'skip', 'No speech found'); return; } show.sound(sound.base64); heard = fromVoice(await ask('listen', { text: 'The sound of the video.', audio: { data: sound.base64, mimeType: 'audio/wav' } }, (t) => set('voice', 'on', t), alive)); show.rooms(heard.rooms.map((q) => q.name)); set('voice', heard.rooms.length ? 'done' : 'skip', heard.rooms.length ? `${heard.rooms.length} ${heard.rooms.length === 1 ? 'room' : 'rooms'} named` : 'Nobody names a room'); };
      // The turns of the camera are measured on this device while the AI listens and looks. Without them the plan is still made.
      const turns = ai ? (set('turns', 'on', '', 0), readTurns(openVideo, f, seconds, (p) => set('turns', 'on', '', p), alive).then((l) => { turned = l; yaw = l.yaw; set('turns', yaw.length ? 'done' : 'skip', yaw.length ? 'Measured' : 'Not possible in this browser'); }).catch((e) => { console.warn(e); set('turns', 'skip', 'Not possible in this browser'); })) : null;
      if (ai) await listen().catch((e) => { set('voice', 'bad', e.message); problems.push(`I could not listen to the video. ${e.message}`); }); if (!alive()) return;
      set('frames', 'on', '', 0); const list = await frames(film.v, seconds, (heard?.rooms ?? []).filter((r) => r.at !== null).map((r) => r.at + 2), (i, n) => set('frames', 'on', `Picture ${i + 1} of ${n}`, i / n), alive, show.picture); if (!alive()) return; if (!list.length) throw new Error('No picture could be taken from this video.'); set('frames', 'done', `${list.length} pictures`); for (const p of list) pics.set(p.at, p.src);
      if (ai) try { set('look', 'on'); const near = (t) => list.reduce((a, b) => (Math.abs(b.at - t) < Math.abs(a.at - t) ? b : a)).src, said = (heard?.rooms ?? []).filter((q) => q.at !== null); show.visit(said.length ? said.map((q) => ({ src: near(q.at + 2), name: q.name })) : list.filter((_, i) => i % Math.ceil(list.length / 12) === 0).map((p) => ({ src: p.src }))); const text = `Seconds of the video: ${Math.round(seconds)}.\nRooms that the person named: ${(heard?.rooms ?? []).map((r) => `${r.id} = ${r.name} (${r.type}, floor ${r.floor}${r.at === null ? '' : `, named at ${Math.round(r.at)} s`})`).join('; ') || 'none'}.\nWhat the person said: ${JSON.stringify((heard?.transcript ?? '').slice(0, 6000))}`; const data = { text, pictures: await sheets(list) }, first = await ask('look', data, (t) => set('look', 'on', t), alive); if (first) looks.push(first);
        // Only a small AI was free. It is asked two more times, and the answer with which the others agree counts.
        if (first?.small && alive()) { set('look', 'on', 'Checking the answer'); const more = (await Promise.all([1, 2].map((vote) => ask('look', { ...data, vote }, () => {}, alive, 1).catch(() => null)))).filter(Boolean), strong = more.find((x) => !x.small); looks = strong ? [strong] : [first, ...more]; } set('look', 'done'); } catch (e) { set('look', 'bad', e.message); problems.push(`I could not look at the pictures. ${e.message}`); } if (!alive()) return;
      note = problems.join(' '); const times = list.map((p) => p.at), known = { heard: heard ?? empty(), looks, times };
      if (!ai) { v = known.heard; if (!v.rooms.length) return failed([]); at = nextOpen(v)?.id ?? null; return check(); } await turns; if (!alive()) return; set('plan', 'on');
      const all = await planAside({ ...known, film: turned }).catch((e) => { console.warn(e); return bestPlan({ ...known, film: { yaw } }); }); if (!alive()) return; if (!all?.v.rooms.length) return failed(problems.length ? problems : ['I found no room in this video.']);
      ({ v, told, yaw, links } = all); at = null; if (!problems.length) save(); set('plan', 'done'); await show.finish(drafts(v).drafts); if (alive()) check();
    } catch (e) { console.error(e); if (alive()) start(e.message); } finally { show.close(); film?.close(); }
  }
  const save = () => { if (key && v) remember(key, { v, told, yaw, links, pics: [...pics] }); };
  // Nothing was found: that is said, and no room is made up.
  function failed(problems) {
    title.textContent = 'No rooms yet'; body.replaceChildren(el('div', { className: 'filmFail' }, ...problems.map((t) => el('p', { className: 'error', textContent: t })), el('p', { textContent: 'Nothing was drawn. You can try the same video again, or add the rooms yourself and answer the questions.' }), el('div', { className: 'filmButtons' }, el('button', { type: 'button', className: 'primary', textContent: 'Try again', onclick: () => read(file) }), el('button', { type: 'button', textContent: 'Add the rooms myself', onclick: () => { v = empty(); const a = addRoom(v, { type: 'living' }); v = a.v; at = a.id; check(); } }), el('button', { type: 'button', textContent: 'Choose another video', onclick: () => start() }))));
  }

  // 3. Check room by room
  // After a change, whatever lost its place by it is worked out again.
  const change = (next, id = undefined) => { past.push({ v, at }); v = next; if (v.rooms.some((r) => !r.fresh && missing(v, r).length)) v = complete(v, yaw, 1500, links).v;
    // The owner's answer counts more than what was worked out: rooms that are in its way are given another place.
    const lost = drafts(v).unplaced.length; if (lost) { const w = complete(v, yaw, 1500, links).v; if (drafts(w).unplaced.length < lost) v = w; }
    note = ''; at = id === undefined ? nextOpen(v, at)?.id ?? null : id; check(); };
  const made = () => { if (state.v !== v) state = { v, ...drafts(v) }; return state; };
  function check() {
    voice.stop(); title.textContent = 'Check the rooms'; const plan = made(), todo = open(v), stuck = plan.unplaced.map((i) => byId(v, i)).filter((q) => q && !missing(v, q).length); if (!byId(v, at)) at = todo[0]?.id ?? null;
    const ready = !todo.length && v.rooms.length > 0, r = byId(v, at), old = body.querySelector('.filmList')?.scrollTop ?? 0; shownFloor = r ? r.floor : Math.min(shownFloor, topFloor(v));
    body.replaceChildren(el('div', { className: 'filmCheck' }, r ? card(r, stuck.includes(r)) : finish(ready, stuck), side(plan, todo, stuck, ready))); const l = body.querySelector('.filmList'); l.scrollTop = old; const now = l.querySelector('[aria-current]'); if (now) { const p = l.getBoundingClientRect(), q = now.getBoundingClientRect(); if (q.top < p.top) l.scrollTop -= p.top - q.top; else if (q.bottom > p.bottom) l.scrollTop += q.bottom - p.bottom; } for (let e = l.parentElement; e && e !== box; e = e.parentElement) e.scrollTop = 0; box.scrollTop = 0; if (matchMedia('(pointer: fine)').matches) body.querySelector('.filmCard [data-first]')?.focus({ preventScroll: true });
  }
  // Its side follows from the words as soon as the side of another room is known.
  const later = (r) => r.waits && byId(v, r.waits) && missing(v, r).join() === 'place';
  function side(plan, todo, stuck, ready) {
    const levels = [...new Set(v.rooms.map((r) => r.floor))].sort(), part = plan.drafts[levels.indexOf(shownFloor)] ?? plan.drafts[0], picture = el('div', { className: 'filmPlan' }); if (part?.draft.rooms.length) { picture.innerHTML = planPicture(part.draft); picture.firstChild.setAttribute('role', 'img'); picture.firstChild.setAttribute('aria-label', 'The plan so far'); picture.firstChild.removeAttribute('aria-hidden'); }
    return el('div', { className: 'filmSide' }, levels.length > 1 && el('div', { className: 'filmFloors', role: 'group', ariaLabel: 'Floor' }, ...levels.map((f) => el('button', { type: 'button', textContent: FLOORS[f], ariaPressed: String(f === shownFloor), onclick: () => { at = null; shownFloor = f; check(); } }))), picture,
      el('ul', { className: 'filmList' }, ...v.rooms.map((r) => { const m = missing(v, r), bad = stuck.includes(r), b = el('button', { type: 'button', onclick: () => { at = r.id; note = ''; check(); } }, el('b', { textContent: r.name }), el('span', { className: m.length || bad ? 'need' : '', textContent: bad ? 'does not fit' : later(r) ? `after ${byId(v, r.waits).name}` : m.length ? m.map((x) => ({ room: 'is it a room?', place: 'where?', size: 'size?' })[x]).join(' ') : r.type === 'stairs' && !r.a ? 'ready' : `${size(r)}${r.src.size === 'usual' ? ' (usual size)' : ''}` })); if (r.id === at) b.setAttribute('aria-current', 'true'); return el('li', {}, b); })),
      el('div', { className: 'filmButtons' }, el('button', { type: 'button', textContent: 'Add a room', onclick: () => { const a = addRoom(v, { floor: shownFloor }); change(a.v, a.id); } }), el('button', { type: 'button', textContent: 'Undo', disabled: !past.length, onclick: () => { ({ v, at } = past.pop()); note = ''; check(); } }), el('button', { type: 'button', className: 'primary', textContent: ready ? 'Make the 2D plan' : `${todo.filter((q) => !later(q)).length} to fill in`, disabled: !ready, onclick: done })));
  }
  const size = (r) => { const one = (n) => (v.unit === 'm' ? `${+n.toFixed(2)}` : feet(n)); return `${one(r.a)} × ${one(r.b)}${v.unit === 'm' ? ' m' : ''}`; }, feet = (n) => { const i = Math.round(n / 0.0254), f = Math.floor(i / 12); return `${f} ft${i % 12 ? ` ${i % 12} in` : ''}`; };
  // The rooms whose side has the weakest evidence.
  const doubt = () => v.rooms.filter((r) => r.src.place === 'auto' && (r.trust ?? 1) < 0.6).sort((a, b) => a.trust - b.trust).slice(0, 3).map((r) => r.name);
  // "10 by 16" does not say which way the 16 runs. The numbers stay as they were said, the long side is chosen by how the rooms fit together, and the owner can turn it.
  const turns = () => { const l = v.rooms.filter((r) => r.floor === shownFloor && r.a && r.type !== 'stairs' && Math.abs(r.a - r.b) > 0.15); return l.length > 0 && el('div', { className: 'filmTurns' }, el('p', { textContent: 'Does the long side of a room run the wrong way? Turn it.' }), ...l.map((r) => el('div', {}, el('b', { textContent: r.name }), el('span', { className: 'note', textContent: `${size(r)}, long side ${r.a > r.b ? 'left to right' : 'front to back'}` }), el('button', { type: 'button', ariaLabel: `Turn ${r.name}`, textContent: 'Turn', onclick: () => { change(turnRoom(v, r.id), null); if (made().unplaced.length) { note = `With ${r.name} turned, not every room fits. Turn it back or change a size.`; check(); } } })))); };
  const finish = (ready, stuck) => el('section', { className: 'filmCard' }, el('h3', { textContent: ready ? 'Your plan is ready' : 'Choose a room' }), el('p', { textContent: ready ? 'Compare it with your home. If something is wrong, choose the room in the list and change its side or size.' : 'Choose a room in the list to see or change it.' }), ready && again && el('div', { className: 'filmTurns' }, el('div', {}, el('span', { className: 'note', textContent: 'You used this video before, so this is the same plan again, with your changes.' }), el('button', { type: 'button', textContent: 'Read it again', onclick: () => { if (confirm('Read this video again? Your changes to these rooms will be lost.')) read(file, true); } }))), ready && doubt().length > 0 && el('p', { className: 'note', textContent: `I am least sure where ${doubt().join(' and ')} ${doubt().length > 1 ? 'lie' : 'lies'}. Please look there first.` }), stuck.length > 0 && el('p', { className: 'error', textContent: `There is no space for ${stuck.map((r) => r.name).join(', ')}, so the plan leaves ${stuck.length > 1 ? 'them' : 'it'} out. Change the side or the size.` }), ready && turns(), ...[...told, ...made().notes].map((t) => el('p', { className: 'note', textContent: t })), note && el('p', { className: 'error filmNote', textContent: note }));
  function card(r, stuck) {
    const m = missing(v, r), hosts = hostsFor(v, r), unit = v.unit === 'm' ? 'm' : 'ft', shown = (n) => (n ? String(+(unit === 'm' ? n : n / FT).toFixed(2)) : ''), form = el('form', { className: 'filmCard' }); let place = r.side && !m.includes('place') ? fromDoor(v, r.from, r.side) : null, usual = r.src.size === 'usual';
    const field = (label, input, need) => el('label', { className: need ? 'need' : '' }, el('span', { textContent: label }), input), select = (list, value) => { const s = el('select', {}, ...list.map(([k, t]) => new Option(t, k))); s.value = value ?? ''; return s; };
    const name = el('input', { value: r.name, maxLength: 40, required: true }), kind = select(Object.entries(TYPES), r.type), floor = select(FLOORS.map((t, i) => [i, t]), r.floor), from = select([['', 'Choose a room'], ...hosts.map((q) => [q.id, q.name])], r.from ?? (hosts.length === 1 ? hosts[0].id : '')), wide = el('input', { value: shown(r.a), inputMode: 'decimal', autocomplete: 'off' }), deep = el('input', { value: shown(r.b), inputMode: 'decimal', autocomplete: 'off' });
    const sides = el('div', { className: 'filmPlaces', role: 'group', ariaLabel: 'Side' }), paint = () => { for (const b of sides.children) b.ariaPressed = String(b.value === place); }; for (const [k, t] of Object.entries(PLACES)) sides.append(el('button', { type: 'button', value: k, textContent: t, onclick: () => { place = k; paint(); } })); paint(); const stand = el('p', { className: 'note' }), where = () => { const q = byId(v, from.value); stand.textContent = q ? standing(v, q) : ''; }; from.onchange = where; where(); const err = el('p', { className: 'error filmNote', role: 'alert', textContent: note });
    const same = select([['', 'It is the same room as …'], ...v.rooms.filter((q) => q.id !== r.id && q.floor === r.floor && q.type !== 'stairs').map((q) => [q.id, q.name])]); same.onchange = () => { if (same.value) change(dropRoom(v, r.id, same.value)); };
    const guess = usualSize(r.type), skip = el('button', { type: 'button', textContent: `I don’t know (use ${size({ a: guess[0], b: guess[1] })})`, onclick: () => { usual = true; wide.value = shown(guess[0]); deep.value = shown(guess[1]); } }); for (const i of [wide, deep]) i.oninput = () => { usual = false; };
    const say = el('input', { id: 'filmSay', autocomplete: 'off', placeholder: `Or say it: left of the hall, ${unit === 'm' ? '3 by 4 metres' : '10 by 12 feet'}`, ariaLabel: 'Answer in your own words' }), speak = el('form', { className: 'filmSpeak' }, say, canHear() && el('button', { type: 'button', id: 'filmMic', ariaLabel: 'Speak your answer', ariaPressed: 'false', onclick: () => (voice.listening ? voice.stop() : voice.start('')) }, icon('mic')), el('button', { textContent: 'Fill in' }));
    speak.onsubmit = (e) => { e.preventDefault(); const f = facts(v, r, say.value); if (!f) { err.textContent = say.value.trim() ? 'I did not understand that. Say a side, a room or a size.' : ''; return; } if (f.a) { wide.value = shown(f.a); deep.value = shown(f.b); usual = false; } if (f.from && !r.root) { from.value = f.from; where(); } if (f.side) { place = f.side; paint(); } if (f.type && (r.fresh || m.includes('room'))) { kind.value = f.type; name.value = f.name; } say.value = ''; err.textContent = 'Filled in. Please check it, then save.'; };
    const len = (t) => { const s = t.trim().replace(',', '.'), q = /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(\d+(?:\.\d+)?)?\s*(?:"|in|inches)?$/i.exec(s); return q ? (Number(q[1]) + Number(q[2] ?? 0) / 12) * FT : /^\d+(?:\.\d+)?$/.test(s) ? Number(s) * (unit === 'm' ? 1 : FT) : NaN; };
    form.onsubmit = (e) => {
      e.preventDefault(); const f = { name: name.value, type: kind.value }, moved = Number(floor.value) !== r.floor, need = kind.value !== 'stairs' || wide.value.trim(); if (moved) f.floor = Number(floor.value);
      if (!r.root && !moved) { if (!from.value || !place) { err.textContent = !from.value ? 'Choose the room that you enter it from.' : 'Choose the side.'; return; } f.from = from.value; f.side = onPlan(v, from.value, place); }
      if (need) { const a = len(wide.value), b = len(deep.value); if (!(a >= 0.6 && a <= 40 && b >= 0.6 && b <= 40)) { err.textContent = `Type both sizes in ${unit === 'm' ? 'metres' : 'feet'}, such as ${unit === 'm' ? '3.5 and 4' : '10 and 12'}. If you do not know them, press “I don’t know”.`; wide.focus(); return; } if (usual) f.usual = [a, b]; else { f.a = a; f.b = b; } }
      const next = setRoom(v, r.id, f), before = new Set(made().unplaced), id = r.id; change(next, moved ? id : undefined); const bad = made().unplaced.find((i) => !before.has(i) || i === id); if (bad) { at = bad; note = 'That does not fit with the other rooms. Please check the side and the size.'; check(); }
    };
    const twin = m.includes('room') && byId(v, r.twin), picture = (q, t) => pics.has(t) && el('figure', {}, el('img', { src: pics.get(t), alt: `${q.name} in the video` }), twin && el('figcaption', { textContent: q === r ? 'This one' : `${q.name}, before` })), pictures = [...r.pics.slice(0, twin ? 2 : 3).map((t) => picture(r, t)), ...(twin ? twin.pics.slice(0, 1).map((t) => picture(twin, t)) : [])].filter(Boolean); (m.includes('room') || !m.length ? name : m.includes('place') ? sides.firstChild : wide).dataset.first = '';
    // What is asked comes first.
    const names = el('div', { className: 'filmFields' }, field('Name', name), field('Kind of room', kind, m.includes('room')), field('Floor', floor)), spot = r.root ? el('p', { className: 'note', textContent: r.floor ? 'The stairs arrive here.' : 'This is the first room behind the front door.' }) : el('fieldset', { className: m.includes('place') ? 'need' : '' }, el('legend', { textContent: 'Where is it?' }), field('Enter it from', from), stand, sides),
      long = el('fieldset', { className: m.includes('size') ? 'need' : '' }, el('legend', { textContent: r.type === 'stairs' ? 'Size, if you know it' : `Size in ${unit === 'm' ? 'metres' : 'feet'}` }), el('div', { className: 'filmSize' }, field('Left to right', wide), field('Front to back', deep)), r.type !== 'stairs' && skip), asked = m.length && !m.includes('room') && !stuck, parts = asked ? [m.includes('place') && spot, m.includes('size') && long] : [names, spot, long], rest = asked ? [names, !m.includes('place') && spot, !m.includes('size') && long] : [];
    form.append(...[el('small', { textContent: `Room ${v.rooms.indexOf(r) + 1} of ${v.rooms.length}` }), el('h3', { textContent: r.name }), el('p', { textContent: stuck ? `There is no space for ${r.name} there. Another room is in the way. Please check its side, its size, or the room it is entered from.` : question(v, r) }), r.quote && el('p', { className: 'note', textContent: `You said: “${r.quote}”` }), pictures.length > 0 && el('div', { className: 'filmPics' }, ...pictures), twin && el('div', { className: 'filmButtons' }, el('button', { type: 'button', textContent: `It is the same as ${twin.name}`, onclick: () => change(dropRoom(v, r.id, twin.id)) }), el('span', { className: 'note', textContent: 'If it is another room, fill in the rest below.' })),
      ...parts,
      err, el('div', { className: 'filmButtons' }, el('button', { className: 'primary', textContent: 'Save and go on' }), el('button', { type: 'button', textContent: m.includes('room') ? 'Not a room' : 'Remove', onclick: () => change(dropRoom(v, r.id)) }), same), ...rest].filter(Boolean));
    return el('div', { className: 'filmLeft' }, form, speak);
  }

  // 4. The plan
  function done() {
    const shots = {}, own = {}; for (const r of v.rooms) own[r.id] = r.pics.filter((t) => pics.has(t)).slice(0, 2).map((t) => { const id = `v${String(t).replace('.', '_')}_${r.id}`; shots[id] = pics.get(t); return id; });
    const guessed = v.rooms.filter((r) => r.src.size === 'usual').map((r) => r.name), n = v.rooms.length, home = toTalk(v, own, `This plan was made from your video: ${n} ${n === 1 ? 'room' : 'rooms'}.${guessed.length ? ` These have a usual size, not a real one: ${guessed.join(', ')}.` : ''} Doors are placed in the middle of the shared wall. Type a correction or change it on the plan.${made().notes.length ? `\n${made().notes.join('\n')}` : ''}`);
    save(); Promise.resolve(app.make({ talk: home.talk, shots, floors: home.floors })).then((ok) => { if (ok === false) return; run++; voice.stop(); v = null; pics = new Map(); past = []; file = null; box.close(); }).catch((e) => { console.error(e); note = 'The plan could not be opened. Please try again.'; check(); });
  }
  return { open(f) { if (!box.open) box.showModal(); if (f) read(f); else start(); }, get on() { return box.open; } };
}

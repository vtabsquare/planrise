import { areaText, fieldUnit, lengthOf, roomSize, setUnit, sizeText } from './measure.js';
import { nominal } from './roomplace.js';
import { detectPlan, invertIfDark } from './detect.js';
import { FEET, costOf, currencies, estimate, inWords, money } from './cost.js';
import { call, startAccount } from './account.js';
import { createHomes } from './homesync.js';
import { edgeOf, AREAS, CELL, FLOORINGS, HEIGHTS, USUAL_FLOORS, bigEnough, emptyPlan, guessScale, outerSize, turnStairs, wallLength, ROOM_TYPES, newId } from './model.js';
import { applyText, nameRooms, floorTitle, openUp, shareScale } from './text.js';
import { stretchOf } from './check.js';
import { reviewPlan } from './plancheck.js';
import { furnish, PIECES } from './furnish.js';
import { stack, lineUp, alignAt, joinStairs, stairFault } from './building.js';
import { findSheets } from './sheets.js';
import { createEditor } from './editor.js';
import { dark, onTheme } from './tone.js';
import { mirrorStairs, readStairs, reshapeStairs, runOf, setWidth } from './stairs.js';
import { guideHtml } from './guide.js';
import { scorePlan, TITLES } from './score.js';
import { answer, improve, learn } from './assist.js';
import { layoutOf } from './agent.js';
import { takeRoom } from './takeroom.js';
import { LOOK, homeId, pack, unpack, kept } from './store.js';
import { pickFloors } from './pickfloors.js';
import { createLanding } from './landing.js';
import { namesHome } from './home.js';
import { createPhotoPanel } from './photopanel.js';
import { createRules } from './photorules.js';
import { adoptPlan, drawDraft, onPlan } from './roomplan.js';
import { draftsOf } from './roomtalk.js';
import { drawFloors } from './storeys.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const icon = (id) => { const t = document.createElement('template'); t.innerHTML = `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`; return t.content.firstChild; };
const MAX = 2000, calm = matchMedia('(prefers-reduced-motion:reduce)').matches, phone = matchMedia('(max-width:900px)');
// The project: a name, a look, and floors from the lowest up. `plan` and `image` belong to the floor being edited.
let project = null, at = 0, plan = null, image = null, levels = null, layout = null, geo = null, view = null, stale = true, current = 'plan', viewed = null, ai = { on: false, fix: false, learn: false }, heldBack = [false, false], owner = 'local', dirty = false;

const editor = createEditor($('plan'), {
  hintEl: $('hint'), onRoom: removeRoom, onChange: refresh, onLive() { measure(); labelRooms(); }, onStep: () => followUndo(), onSelect: (s) => { noteDrawing(s); showSelected(s); }, roomAt: (x, y) => roomAt(x, y),
  onCrop: (box) => (marking ? markFloor(box) : crop(box)), onPlace: (p) => { if (flat()) placePopup(p); }, onHistory(...can) { heldBack = can; if (can[0]) dirty = true; historyButtons(); },
  insets: () => (document.body.classList.contains('talkbig') ? { left: 48, right: 48, top: 56, bottom: 40 } : phone.matches && talkOpen() ? { left: 16, right: 16, top: 72, bottom: 14 } : phone.matches ? { left: 24, right: 24, top: 122, bottom: 216 } : { left: 88, right: 76, top: 92, bottom: 128 }),
  onMeasure(px) {
    const d = $('sizeDialog'); $('realLength').value = toField(px * plan.mPerPx); d.returnValue = 'cancel'; d.showModal(); $('realLength').select();
    d.onclose = () => { const m = Number($('realLength').value) * fieldUnit().k; if (d.returnValue === 'ok' && m > 0) setScale(m / px); };
  },
});

// Reading pictures
const say = (text) => { if (landing.on) return landing.say(text); $('startError').textContent = text; if (text && !$('importDialog').open) $('importDialog').showModal(); };
async function busy(text, work) {
  $('busyText').textContent = text; $('busy').hidden = false;
  await new Promise((r) => setTimeout(r, 40)); // let the message paint
  try { return await work(); } finally { $('busy').hidden = true; }
}
async function toCanvas(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w = img.naturalWidth || 1000, h = img.naturalHeight || 1000, k = Math.min(MAX / Math.max(w, h), blob.type === 'image/svg+xml' ? 4 : 1);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    c.sourceWidth = blob.type === 'image/svg+xml' ? c.width : w;
    return c;
  } finally { URL.revokeObjectURL(url); }
}
// Cuts a part out of a picture, enlarged if it is small. `times` is how much larger its pixels are.
function cut(source, { x, y, w, h }) {
  const x1 = Math.max(0, Math.round(x)), y1 = Math.max(0, Math.round(y)), W = Math.min(source.width, Math.round(x + w)) - x1, H = Math.min(source.height, Math.round(y + h)) - y1; if (W < 60 || H < 60) return null;
  let times = Math.min(3, Math.max(1, 1100 / Math.max(W, H))); if (times < 1.25) times = 1; const c = document.createElement('canvas'); c.width = Math.round(W * times); c.height = Math.round(H * times);
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(source, x1, y1, W, H, 0, 0, c.width, c.height);
  return Object.assign(c, { sourceWidth: W, times });
}
async function fileCanvas(file, complain) {
  if (file.type === 'application/pdf') return complain('PDF files are not supported yet. Save the page as a PNG or take a screenshot of it, then choose that.');
  if (!/^image\/(png|jpeg|webp|avif|svg\+xml)$/.test(file.type)) return complain('That file is not a supported image. Choose a PNG, JPG, WebP, AVIF or SVG.');
  try { return await toCanvas(file); } catch { return complain('That image could not be opened. It may be damaged.'); }
}
const pixelsOf = (c) => {
  const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height); if (!invertIfDark(pixels)) return { pixels, page: c };
  const page = document.createElement('canvas'); page.width = c.width; page.height = c.height; page.getContext('2d', { willReadFrequently: true }).putImageData(pixels, 0, 0); return { pixels, page };
};
// Reads one floor plan. Returns { plan, note, solid, title }.
async function readPlan(c, { sample = null, seen = null, straight = false } = {}) {
  const { pixels, page } = pixelsOf(c), found = seen ?? detectPlan(pixels); let note = '', title = null, items = null, votes = [], tall = 1, whole = false;
  let next = { ...emptyPlan(), walls: found.walls, openings: found.openings, stairs: found.stairs ?? [], areas: found.areas ?? [] }; next.mPerPx = guessScale(next);
  if (!sample && next.walls.length >= 3) {
    $('busyText').textContent = 'Reading room names and sizes';
    try {
      const r = await Promise.race([nameRooms(next, page), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 40_000))]);
      if (!straight && r.items) tall = stretchOf(r.pairs);
      next = r.plan; title = floorTitle(r.items); items = r.items; votes = r.votes ?? []; whole = Boolean(r.whole);
      if (r.scaleRead) note += ' The real size was worked out from the measurements printed on the plan.';
    } catch (e) { console.warn('Text reading failed', e); }
  }
  if (sample) { // samples ship with room names; positions are fractions of the image
    next.rooms = sample.rooms.map(([name, type, x, y], i) => ({ id: `s${i}`, name, type, x: x * c.width, y: y * c.height }));
    note = ' This sample already includes its room names.';
  }
  return { plan: next, note, solid: found.solid, title, items, votes, tall, whole, image: c };
}
// The plan check: repairs what the picture proves and asks about the rest. Names are then matched to the rooms again.
async function checkRead(r, { title = '', askSize = true } = {}) {
  if (r.plan.walls.length < 3) return r;
  const was = r.plan, { plan: next, repaired, doubts, stretch } = await reviewPlan({ plan: was, picture: r.image, pixels: pixelsOf(r.image).pixels, votes: r.votes, tall: r.tall, title, askSize }); let now = next;
  if (stretch) { // the owner agrees that the picture was squashed or stretched: put it right and read it again
    const c = r.image, w = Object.assign(document.createElement('canvas'), { width: c.width, height: Math.round(c.height * r.tall) }), x = w.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, w.width, w.height); w.sourceWidth = c.sourceWidth; w.times = c.times;
    $('busy').hidden = false; const again = await readPlan(w, { straight: true }); $('busy').hidden = true; if (!askSize) { again.plan.mPerPx = was.mPerPx; again.plan.scaleSet = was.scaleSet; }
    again.note += ' The stretched picture was put right.'; Object.assign(r, again); return checkRead(r, { title, askSize });
  }
  if (r.items && (next.walls !== was.walls || next.openings !== was.openings)) { const t = applyText(next, r.items).plan; now = openUp({ ...t, mPerPx: next.mPerPx, scaleSet: next.scaleSet }); }
  if (repaired.length) r.note += ` ${repaired.length} ${repaired.length === 1 ? 'place was' : 'places were'} repaired from the picture.`;
  return Object.assign(r, { plan: now, doubts });
}
async function readFile(file, mayAsk, sample) {
  say(''); const c = await fileCanvas(file, say); if (!c) return;
  const name = sample?.name ?? (file.name ? file.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60) : '');
  $('importDialog').close(); $('floorDialog').close();
  const { seen, sheets } = await busy('Finding the walls', async () => { const { pixels } = pixelsOf(c), seen = detectPlan(pixels); return { seen, sheets: sample ? [] : findSheets(pixels, seen) }; });
  let parts = sheets.map((b) => cut(c, { x: b.x1, y: b.y1, w: b.x2 - b.x1, h: b.y2 - b.y1 }));
  if (parts.length > 1) { const pick = await pickFloors(parts, storey); if (pick === null) return; parts = pick.map((i) => parts[i]); }
  await busy('Finding the walls', async () => {
    if (!parts.length) { const r = await readPlan(c, { sample, seen }); if (!sample) { $('busy').hidden = true; await checkRead(r); } return open({ name, floors: [{ name: r.title?.name ?? 'Floor 1', plan: r.plan, image: r.image }] }, { ...r, width: c.sourceWidth }); }
    $('busyText').textContent = `Reading ${parts.length === 1 ? 'the floor' : `${parts.length} floors`}`; await new Promise((r) => setTimeout(r, 30)); const read = await Promise.all(parts.map((part) => readPlan(part)));
    // Plans on one page share one scale.
    const { k: scale, change } = shareScale(read.map((r) => ({ k: r.plan.mPerPx * r.image.times, set: r.plan.scaleSet, whole: r.whole })));
    read.forEach((r, i) => { if (change[i]) { r.plan.mPerPx = scale / r.image.times; r.plan.scaleSet = true; r.votes = [{ s: r.plan.mPerPx, weight: 4 }]; } });
    $('busy').hidden = true;
    for (const [i, r] of read.entries()) {
      const known = read[0].plan.mPerPx * read[0].image.times; if (i && !scale) { r.plan.mPerPx = known / r.image.times; r.plan.scaleSet = read[0].plan.scaleSet; } // one answer sets the size of every floor
      await checkRead(r, { title: `${storey(i)}, ${i + 1} of ${read.length}`, askSize: !i });
    }
    read.forEach((r, i) => { r.plan.align = i ? lineUp(read[0].plan, r.plan) : null; }); if (read.length > 1) joinStairs(read.map((r) => r.plan));
    const floors = []; for (const [i, r] of read.entries()) floors.push({ name: storey(i), // the order the plans were clicked in counts, not what is printed
      plan: r.plan, image: r.image, read: { ...r, width: r.image.sourceWidth } });
    return open({ name, floors }, floors[0].read);
  });
  if (!sample) improveAll(mayAsk);
}
async function crop(box) {
  if (plan.walls.length && !confirm('Read this part again? Your current walls on this floor will be replaced.')) return;
  const c = cut(image, box); if (!c) return;
  await busy('Finding the walls', async () => {
    const r = await readPlan(c); if (at) fitScale(r.plan); $('busy').hidden = true; await checkRead(r, { askSize: !at }); const f = project.floors[at]; f.plan = r.plan; f.image = r.image; f.read = { ...r, width: c.sourceWidth }; f.plan.align = at ? lineUp(project.floors[0].plan, r.plan) : null;
    if (!at) for (const o of project.floors.slice(1)) o.plan.align = lineUp(r.plan, o.plan);
    goFloor(at); setTool('select'); await show('plan');
  });
}

// Opens a project. `read` tells how well a picture was read; saved projects and blank sheets have none.
function open(p, read = null) {
  if (!booting) toStudio(); const first = !project; project = { id: homeId(), name: 'Untitled home', roof: false, ...p, look: { ...LOOK, ...p.look } }; project.name ||= 'Untitled home'; $('projectName').value = project.name;
  const sample = Boolean(read?.note?.includes('sample')); if (!first && dirty) keepPrevious(); dirty = !sample;
  drawnAs.clear(); photoPanel.enter(null); viewed = null; view?.setView(null); view?.setRoof(project.roof); $('roof').checked = project.roof; $('importDialog').close(); $('floorDialog').close(); $('sampleNote').hidden = !sample; $('refineCapture').hidden = !p.scan;
  if (read) project.floors[0].read ??= read; goFloor(0); showLook(); talkShown(Boolean(project.talk)); if (project.talk) { photoPanel.enter(project.talk, project.shots); photoPanel.floor(at); refresh(); photoPanel.show(); } saveSoon();
  setTool(plan.walls.length || p.talk ? 'select' : 'wall'); return show(p.floors.length > 1 && read ? 'orbit' : 'plan');
}
function report(read) {
  const note = read?.note ?? '', n = plan.walls.length, count = (t) => plan.openings.filter((o) => (t === 'window') === (o.type === 'window')).length, many = project.floors.length;
  $('message').textContent = !read && n ? '' : (n ? `Found ${new Intl.ListFormat('en').format([[n, 'wall'], [count('door'), 'door or gap', 'doors or gaps'], [count('window'), 'window'], [layout.rooms.length, 'room'], [plan.areas.length, 'outdoor area']].filter(([q]) => q).map(([q, one, more = `${one}s`]) => `${q} ${q === 1 ? one : more}`).concat(plan.stairs.length ? ['stairs'] : []))}${many > 1 ? ' on this floor' : ''}. Compare them with your plan. If something is wrong, click it to move or remove it.` : image ? 'No walls were found. Trace them with the Wall tool, or try a sharper image.' : 'Draw the outside walls first, then the inside ones.') + note;
  showScore(false);
}

// The score of the open floor, what is missing, and what the AI changed
const KEYS = ['walls', 'openings', 'stairs', 'areas', 'rooms', 'splits', 'furniture', 'wallHeight', 'mPerPx', 'scaleSet'], stampOf = (p) => JSON.stringify(KEYS.map((k) => (k === 'rooms' ? p.rooms?.map(({ own: _, ...r }) => r) : p[k]))), clone = (i) => { const L = levels[i], holes = L.wells.map((w) => { const p = L.geo.toPlan(w.x1, w.z1), q = L.geo.toPlan(w.x2, w.z2); return { x1: p.x, y1: p.y, x2: q.x, y2: q.y }; }); return JSON.parse(JSON.stringify({ ...project.floors[i].plan, holes })); };
const fixes = new Map(); // plan -> { state: 'busy' | 'done' | 'kept', text, done, before, after, from, note }
const upperFloor = (i) => i > 0 || /first|second|third|upper|attic|bedroom/i.test(project.floors[i].name);
const rate = (i, pieces) => scorePlan(levels[i], { plan: project.floors[i].plan, read: project.floors[i].read ?? null, pieces, floors: levels.length, upper: upperFloor(i), stairs: stairFault(levels, i), order: orderOf(i), alerts: project.floors[i].read?.alerts, doubts: project.floors[i].read?.doubts });
// The titles printed on the plans should run the same way as the floors.
function orderOf(i) {
  const f = project.floors, t = f[i].read?.title, bad = t && f.some((q, k) => q.read?.title && k !== i && Math.sign(q.read.title.rank - t.rank) === Math.sign(i - k));
  return bad ? `The plan used as ${f[i].name.toLowerCase()} is titled “${t.name}”. The floors may be in the wrong order; the arrows under Floors change it.` : null;
}
// What needs the owner's eye, also outside the 2D plan. Shown after an upload until it is closed.
let noticed = null; const SERIOUS = ['double', 'order', 'walls', 'check', 'stairs', 'ai', 'doors', 'picture', 'lines', 'rooms', 'size'];
function notice() {
  const box = $('notice'); if (noticed !== project) { box.hidden = true; return; }
  const all = project.floors.map((f, i) => ({ f, i, ...rate(i, piecesOf(i)), fix: fixes.get(f.plan) })), many = all.length > 1, found = all.flatMap((s) => s.missing.filter((m) => SERIOUS.includes(m.key)).map((m) => ({ ...m, s, rank: SERIOUS.indexOf(m.key) }))).sort((a, b) => a.rank - b.rank), list = found.filter((m, k) => found.findIndex((q) => q.text === m.text || (m.key === 'order' && q.key === 'order')) === k);
  const busyNow = all.some((s) => s.fix?.state === 'busy'), made = all.reduce((n, s) => n + (s.fix?.state === 'done' ? s.fix.done.length : 0), 0), notes = all.map((s) => s.fix?.note).filter(Boolean), bad = notes.find((t) => /could not help|did not work/.test(t)), failed = Boolean(bad), note = bad ?? notes[0] ?? '';
  const worst = all.reduce((p, q) => (q.score < p.score ? q : p)); box.hidden = !list.length && !busyNow && !made && !failed; box.style.setProperty('--c', `var(--${list.length || failed ? (worst.level === 'yes' ? 'fix' : worst.level) : 'yes'})`);
  $('noticeTitle').textContent = !list.length ? (busyNow ? 'Checking your plan' : failed ? (many ? 'AI did not check every floor' : 'AI did not check this home') : 'This plan read well') : worst.level === 'no' ? 'This plan was hard to read' : 'Please check this home';
  $('noticeList').replaceChildren(...list.slice(0, 4).map((m) => el('li', { textContent: `${many && m.key !== 'order' ? `${m.s.f.name}: ` : ''}${m.text}` })), ...(list.length > 4 ? [el('li', { textContent: `And ${list.length - 4} more, listed in 2D.` })] : []));
  $('noticeAi').textContent = busyNow ? (ai.fix ? 'AI is comparing the home with your picture…' : 'Looking for known symbols…') : [made ? `${made} ${made === 1 ? 'fix was' : 'fixes were'} made for you. Check in 2D before you keep ${made === 1 ? 'it' : 'them'}.` : '', failed ? `${note} Open 2D and press Fix with AI to try again.` : made ? '' : note].filter(Boolean).join(' ') || (ai.on ? '' : 'AI checking is off, so only the built-in checks were made.');
  $('noticeShow').onclick = async () => { goFloor((list[0]?.s ?? worst).i); await show('plan'); };
}
$('noticeClose').onclick = () => { noticed = null; notice(); };
function showScore(full = true) {
  const read = project.floors[at].read, sample = Boolean(read?.note?.includes('sample')), blank = plan.walls.length < 3, s = rate(at, full ? piecesOf(at) : undefined), f = fixes.get(plan), working = f?.state === 'busy', changes = f?.state === 'done' && f.done.length > 0;
  $('verdict').style.setProperty('--c', blank && !image ? 'var(--green)' : `var(--${s.level})`); $('verdictTitle').textContent = blank && !image ? 'Draw your plan' : sample ? 'Sample plan' : read ? TITLES[s.level] : { yes: 'This plan is complete', fix: 'Some things are missing', no: 'This plan needs work' }[s.level];
  $('score').hidden = $('scoreBar').hidden = blank && !image; $('score').textContent = `${s.score}%`; $('scoreBar').firstElementChild.style.width = `${s.score}%`;
  $('missing').hidden = !s.missing.length || (blank && !image) || sample; $('reasons').replaceChildren(...s.missing.map((m) => el('li', { textContent: m.text })));
  $('fixes').hidden = !changes; if (changes) { $('fixesTitle').textContent = `${f.done.length} ${f.done.length === 1 ? 'change' : 'changes'} made for you in ${Math.max(1, f.took)} s${f.from === s.score ? '' : `: ${f.from}% to ${s.score}%`}`; $('fixList').replaceChildren(...f.done.map((d) => el('li', {}, d.text, ...(d.by === 'memory' ? [el('small', { textContent: ' from memory' })] : [])))); }
  $('fixNote').textContent = working ? `${f.text}…` : f?.note ?? ''; $('fixNote').hidden = !$('fixNote').textContent; $('verdict').classList.toggle('working', working);
  $('fixNow').hidden = !image || sample || changes || (!ai.fix && s.level === 'yes'); if (working) fixTime(); $('fixNow').lastChild.textContent = working ? 'Stop' : ai.fix ? 'Fix with AI' : 'Look for known symbols';
  $('verdictGuide').hidden = s.level === 'yes' || sample || !image; if (noticed) notice(); return s;
}
function adopt(i, next) { const p = project.floors[i].plan; if (i === at) editor.remember(); for (const k of KEYS) p[k] = next[k]; dirty = true; refresh(); return p; }
// Tells the AI where in the building this floor is, so that it knows where stairs must lead.
const placeOf = (i) => { const n = project.floors.length; return n < 2 ? 'This is the only floor that was given.' : `This is floor ${i + 1} of ${n}, counted from the bottom.${i < n - 1 ? ' Stairs must lead from open floor here up to the next floor.' : ''}${i ? ' The stairs drawn here come up from the floor below; their last step must arrive at open floor here.' : ''}`; };
// Whether new stairs lead somewhere at least as well as the ones there. Stairs that already work keep their bottom step:
// where both ends have open floor, the AI is wrong about the direction more often than the drawing.
function stairsFit(floor, next, now) {
  const i = project.floors.indexOf(floor), at = (p) => { const L = stack(project.floors.map((f) => (f === floor ? { ...p, align: f.plan.align } : f.plan))), t = L[i].runs.find((r) => r.climbs)?.treads[0]; return { wrong: L.filter((_, k) => stairFault(L, k)).length, foot: t && { x: (t.x1 + t.x2) / 2 + L[i].off.x, z: (t.z1 + t.z2) / 2 + L[i].off.z } }; };
  const a = at(now), b = at(next); if (b.wrong !== a.wrong) return b.wrong < a.wrong;
  if (i && i === project.floors.length - 1) return a.wrong > 0; return a.wrong > 0 || i === project.floors.length - 1 || !a.foot || !b.foot || Math.hypot(a.foot.x - b.foot.x, a.foot.z - b.foot.z) < 1.2;
}
// Compares a floor with its picture and applies what fits. Work done meanwhile by the user is never overwritten.
async function improveFloor(i, ask) {
  const home = project, floor = project.floors[i], p = floor.plan; if (!floor.image || fixes.get(p)?.state === 'busy') return;
  const before = clone(i), stamp = stampOf(p), old = floor.read?.alerts, first = (floor.read && delete floor.read.alerts, rate(i, piecesOf(i))), f = { state: 'busy', text: 'Checking', done: [], from: first.score, since: performance.now(), stop: new AbortController() }, show = () => { if (project === home && plan === p) showScore(); }; fixes.set(p, f); show(); const clock = setInterval(() => { if (project === home && plan === p) fixTime(); }, 1000);
  const r = await improve({ plan: before, image: floor.image, missing: first.missing, ai: ask && ai.fix, pixelsOf, signal: f.stop.signal, place: placeOf(i), stairsFit: (next, now) => stairsFit(floor, next, now), say: (t) => { f.text = t; show(); } }).catch((e) => { console.error(e); return { done: [], note: 'The check did not work this time.' }; });
  clearInterval(clock); if (floor.read) delete floor.read.alerts; f.state = 'done'; f.note = r.note; f.took = Math.round((performance.now() - f.since) / 1000); const n = project === home ? project.floors.indexOf(floor) : -1; if (n < 0) return fixes.delete(p);
  if (r.done.length && stampOf(p) !== stamp) { f.note = 'You changed the plan while it was being checked, so nothing was applied. Press the button to try again.'; return show(); }
  if (r.done.length) { // the whole result must score at least as well as before
    Object.assign(f, { before }); adopt(n, r.plan); const after = rate(n, piecesOf(n)).score;
    if (after < first.score) { adopt(n, before); f.note = 'The suggested changes did not improve this plan, so it was left as it was.'; } else { f.done = r.done; f.after = stampOf(p); if (plan === p) editor.setMarks(r.done.filter((d) => d.action.do !== 'name_room').map((d) => d.box).filter(Boolean)); }
  }
  // Only now, so that a warning from the AI does not count against its own fixes.
  if (floor.read) floor.read.alerts = r.alerts?.length || ask ? r.alerts : old; show(); if (noticed === project) notice();
}
// Floors are checked side by side, so a tall home takes no longer than its slowest floor. The AI looks at every
// upload: a plan can score well and still be wrong.
async function improveAll(ask) {
  const home = project; noticed = home; await Promise.all(home.floors.map((_, i) => improveFloor(i, ask))); if (project !== home) return;
  if (levels.some((_, i) => stairFault(levels, i)) && joinStairs(home.floors.map((f) => f.plan))) refresh(); // the stairs on two floors may have changed
  notice();
}
$('fixNow').onclick = () => { const f = fixes.get(plan); if (f?.state === 'busy') f.stop.abort(); else improveFloor(at, true); };
function fixTime() { const f = fixes.get(plan); if (f?.state === 'busy') $('fixNote').textContent = `${f.text}… ${Math.round((performance.now() - f.since) / 1000)} s. You can keep working.`; }
$('fixUndo').onclick = () => { const f = fixes.get(plan); fixes.delete(plan); adopt(at, f.before); showScore(); };
$('fixKeep').onclick = async () => {
  const f = fixes.get(plan), p = plan, im = image; f.state = 'kept'; f.note = ''; editor.setMarks([]); showScore(); let n = 0;
  if (ai.learn) for (const d of f.done) if (d.by === 'ai' && d.action.do === 'add_piece') { const q = p.furniture?.find((v) => v.drawn && v.kind === d.action.kind && d.box && Math.abs(v.x - (d.box.x1 + d.box.x2) / 2) < d.box.x2 - d.box.x1 + 2 && Math.abs(v.y - (d.box.y1 + d.box.y2) / 2) < d.box.y2 - d.box.y1 + 2); if (q && await learn(im, p, q, pixelsOf, 'ai')) n++; }
  if (n) { f.note = `Remembered ${n} ${n === 1 ? 'symbol' : 'symbols'} for next time.`; if (plan === p) showScore(); }
};
// When the user puts furniture on top of a drawing, that drawing is remembered.
let handled = null;
async function noteDrawing(sel) {
  const last = handled; handled = sel?.kind === 'piece' ? { id: sel.id, plan, image } : null; if (!last?.image || !ai.learn || (sel?.kind === 'piece' && sel.id === last.id)) return;
  const f = last.plan.furniture?.find((q) => q.id === last.id); if (f?.placed && await learn(last.image, last.plan, f, pixelsOf, 'user')) $('saved').textContent = `Remembered this drawing as: ${PIECES[f.kind][0].toLowerCase()}`;
}

// The assistant
const talk = []; const chatOpen = (on) => { if (on) panel(false); $('chat').hidden = !on; document.body.classList.toggle('chatting', on); $('openChat').setAttribute('aria-expanded', on); if (on) { ideas(); $('chatText').focus(); } };
$('openChat').onclick = () => chatOpen($('chat').hidden); $('closeChat').onclick = () => { chatOpen(false); $('openChat').focus(); };
function ideas() {
  const room = (t) => layout.rooms.find((r) => t.includes(r.type))?.name, first=layout.rooms[0]?.name?.toLowerCase(), list = project?.scan&&first?[`Make the ${first} bigger by 10%`,`Put a sofa in ${first}`,`Use oak flooring in ${first}`]:[room(['kitchen']) && `Make the ${room(['kitchen']).toLowerCase()} bigger`, room(['bedroom']) && `Add a bathroom beside ${room(['bedroom']).toLowerCase()}`, 'Create a 3-bedroom house, 30 x 40 feet, two floors, with parking'].filter(Boolean);
  $('chatIdeas').hidden = talk.length > 0; $('chatIdeas').replaceChildren(...list.map((t) => el('button', { type: 'button', textContent: t, onclick: () => ask(t) }))); $('chatNote').textContent = ai.on ? 'Messages and room sizes go to Google Gemini. Your picture does not.' : 'Working without AI: simple requests only.';
}
function bubble(me, text, changes = [], undo = null) {
  const b = el('div', { className: me ? 'me' : 'it' }, el('p', { textContent: text })); if (changes.length) b.append(el('ul', {}, ...changes.map((c) => el('li', { textContent: c.text })))); if (undo) { const u = el('button', { onclick() { const why = undo(); u.replaceWith(el('small', { textContent: why ?? 'Undone.' })); } }, icon('undo'), 'Undo'); b.append(u); }
  $('chatLog').append(b); $('chatLog').scrollTop = $('chatLog').scrollHeight; talk.push({ me, text: changes.length ? `${text} ${changes.map((c) => c.text).join('; ')}` : text }); return b;
}
async function ask(text) {
  text = text.trim(); if (!text || $('chatSend').disabled) return; $('chatText').value = ''; $('chatIdeas').hidden = true; bubble(true, text); $('chatSend').disabled = true; const wait = el('div', { className: 'it wait' }, el('p', { textContent: 'Working on it' })); $('chatLog').append(wait); $('chatLog').scrollTop = 1e6;
  const home = project, p = plan, i = at, stamp = stampOf(p), pieces = p.furniture ?? piecesOf(i).map((f) => ({ ...f, ...geo.toPlan(f.x, f.z) }));
  try {
    await new Promise((r) => setTimeout(r, 30)); const r = await answer(text, { plan: clone(i), pieces, ground: i === 0, ai: ai.on, capture: Boolean(home.scan), history: talk.slice(0, -1), floor: home.floors[i].name, floors: home.floors.length }); wait.remove();
    if ((r.plan || r.home) && (project !== home || stampOf(p) !== stamp)) return void bubble(false, 'The home changed while I was working, so I did not touch it. Please ask again.');
    if (r.home) { await open({ name: 'New home', floors: r.home.plans.map((q, n) => ({ name: r.home.names[n], plan: q, image: null })) }); await show('orbit'); const made = project; bubble(false, r.text, [], () => { if (project !== made) return 'Another project is open now.'; open(home).then(() => show('orbit')); return null; }); } else if (r.plan) {
      const marks = r.changes.map((c) => c.box).filter(Boolean); adopt(i, r.plan); editor.setMarks(marks); const after = stampOf(p);
      bubble(false, r.text, r.changes, () => { const n = project.floors.findIndex((f) => f.plan === p); if (n < 0 || stampOf(p) !== after) return 'Something else changed since. Use the Undo button at the top.'; if (n !== at) goFloor(n); editor.undo(); return null; });
    } else bubble(false, r.text);
  } catch (e) { console.error(e); wait.remove(); bubble(false, 'Something went wrong, and nothing was changed. Please try again.'); } finally { $('chatSend').disabled = false; if (!phone.matches) $('chatText').focus(); }
}
$('chatForm').onsubmit = (e) => { e.preventDefault(); ask($('chatText').value); };

// A home built from photos. The conversation keeps its own draft of the rooms; the open blueprint is drawn from it, and
// what is changed by hand is read back into the draft before the next answer.
const drawnAs = new Map(), talkOpen = () => document.body.classList.contains('talking') && !landing.on; // how the blueprint looked after each answer
const talkShown = (on) => { document.body.classList.toggle('talking', on); if (!on) document.body.classList.remove('talkbig'); $('talkAgain').hidden = !project?.talk || on; if (on) { chatOpen(false); panel(false); } requestAnimationFrame(() => editor.fit()); };
const talkAt = () => photoPanel.state?.at ?? 0, talkFloors = (s) => s?.floors?.length ?? 1; // the floor that the conversation is about
const noteDrawn = (s) => { drawnAs.set(stampOf(project.floors[s.at ?? 0].plan), s); if (drawnAs.size > 80) drawnAs.delete(drawnAs.keys().next().value); };
const photoPanel = createPhotoPanel({
  ai: () => ai, read: async (f) => { let why = 'This photo could not be opened.'; if (/hei[cf]$/i.test(f.type || f.name)) return 'HEIC photos are not supported. Save it as JPG first.'; return (await fileCanvas(f, (t) => { why = t; })) ?? why; },
  // The state that belongs to the blueprint as it is now.
  chosen: () => (editor.selected?.kind === 'room' && at === talkAt() ? layout.rooms.find((r) => r.id === editor.selected.id)?.name : null),
  sync(s) { const p = project.floors[s.at ?? 0]?.plan; if (!p) return s; if (!s.draft.rooms.length || stampOf(p) === stampOf(drawDraft(s.draft).plan)) return s; const draft = adoptPlan(s.draft, p); for (const r of draft.rooms) { const o = s.draft.rooms.find((v) => v.id === r.id); if (o && r.nom) { const [w, h] = nominal(o), a = r.w - o.w, b = r.h - o.h; if (Math.abs(a) > 0.02 || Math.abs(b) > 0.02) { r.nom = [w + a, h + b]; } } } return { ...s, draft }; },
  draw(s, before) {
    const had = talkFloors(before), n = talkFloors(s), all = drawFloors(draftsOf(s).map((f) => f.draft)), here = s.at ?? 0, P = project.floors; project.talk = s;
    if (n < had) P.splice(n, had - n); else if (n > had) P.splice(had, 0, ...all.slice(had).map((f, i) => ({ name: s.floors[had + i].name, plan: { ...emptyPlan(), drawn: true }, image: null }))); if (n > 1 && P[0].name === 'Floor 1') P[0].name = s.floors[0].name; if (n === 1 && had > 1 && P[0].name === 'Ground floor') P[0].name = 'Floor 1';
    all.forEach((f, i) => { const p = P[i].plan; p.align = f.plan.align; if (i !== here && stampOf(f.plan) !== stampOf(p)) for (const k of KEYS) p[k] = f.plan[k]; }); drawnAs.set(stampOf(all[here].plan), s);
    if (at !== here || plan !== P[here]?.plan) goFloor(here); if (stampOf(all[here].plan) !== stampOf(plan)) { if (editor.selected && editor.selected.kind !== 'room') editor.select(null); adopt(here, all[here].plan); editor.fit(); if (s.draft.rooms.length === 1) editor.zoom(0.6); } else { refresh(); if (n !== had || (before?.at ?? 0) !== here) editor.fit(); } noteDrawn(s);
  },
  save() { project.talk = photoPanel.state; dirty = true; saveSoon(); }, view3d: () => show('orbit'), resized: () => requestAnimationFrame(() => editor.fit()),
  mark(q) {
    if (at !== talkAt() || !q) return editor.setMarks([]); if (q.box) { const { rects } = drawDraft(photoPanel.state.draft); return editor.setMarks([onPlan(rects, q.box)]); }
    const r = q.room && layout.rooms.find((v) => v.labelId === q.room); if (!r) return editor.setMarks([]); const { cols } = layout.grid, xs = r.cells.map((c) => c % cols), ys = r.cells.map((c) => Math.floor(c / cols)), ends = (l) => l.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]), [x1, x2] = ends(xs), [y1, y2] = ends(ys), a = geo.toPlan(x1 * CELL, y1 * CELL), b = geo.toPlan((x2 + 1) * CELL, (y2 + 1) * CELL);
    editor.setMarks([{ x1: a.x, y1: a.y, x2: b.x, y2: b.y, sides: Object.fromEntries((q.sides ?? []).map((v) => [v.side, v.label])) }]);
  },
});
// Undo at the top of the page takes back an answer together with what it drew. Only Undo and Redo do this: opening another floor also
// shows a plan that was there after an earlier answer, but takes nothing back.
function followUndo() { if (!photoPanel.on || at !== talkAt()) return; const s = drawnAs.get(stampOf(plan)); if (s && s !== photoPanel.state && s.draft !== photoPanel.state.draft) queueMicrotask(() => { if (drawnAs.get(stampOf(project.floors[at].plan)) === s && s.draft !== photoPanel.state?.draft) { photoPanel.back(s); project.talk = photoPanel.state; } }); }
$('talkDetails').onclick = () => { talkShown(false); if (phone.matches) panel(true); }; $('talkOpen').onclick = () => { talkShown(true); photoPanel.show(); };

// Floors
function goFloor(i) {
  const was = plan; at = Math.max(0, Math.min(project.floors.length - 1, i)); ({ plan, image } = project.floors[at]);
  editor.load(plan, image); if (photoPanel.on && at < talkFloors(photoPanel.state)) photoPanel.floor(at); if (plan !== was) $('scalePanel').open = Boolean(image) && !plan.scaleSet; $('cropTool').hidden = !image; refresh(); report(project.floors[at].read);
}
const short = (name, i) => (/basement|cellar/i.test(name) ? 'B' : /ground/i.test(name) ? 'G' : name.match(/\d+/)?.[0] ?? ({ first: '1', second: '2', third: '3', fourth: '4', attic: 'A' }[name.toLowerCase().split(' ')[0]] ?? String(i + 1)));
function listFloors() {
  const many = project.floors.length > 1, on = current === 'orbit' ? viewed : current === 'walk' ? view?.place.f ?? 0 : at;
  $('floorDock').replaceChildren(
    ...(many && current === 'orbit' ? [el('button', { textContent: 'All', title: 'Whole building', onclick: () => lookAt(null), ariaPressed: String(viewed === null) })] : []),
    ...project.floors.map((f, i) => el('button', { textContent: short(f.name, i), title: f.name, ariaLabel: f.name, ariaPressed: String(on === i), onclick: () => pickFloor(i) })).reverse(),
    ...(current === 'walk' ? [] : [el('span', { className: 'sep' }), el('button', { title: 'Add a floor', ariaLabel: 'Add a floor', onclick: addFloor }, icon('plus'))]));
  $('floorDock').hidden = current === 'walk' && !many; $('belowChip').hidden = !at;
}
function lookAt(i) { viewed = i; if (i !== null && project.roof) setRoof(false); // one floor is seen from above, so its roof comes off
  if (i !== null && i !== at) goFloor(i); view.setView(i); view.frameHome(); listFloors(); }
function pickFloor(i) { if (current === 'walk') { view.toFloor(i); listFloors(); } else if (current === 'orbit') lookAt(i); else if (i !== at) { goFloor(i); if (tool === 'align' && !i) setTool('select'); } }
function addFloor() {
  $('floorError').textContent = ''; $('floorMark').hidden = !image; $('floorCopy').hidden = !plan.walls.length; $('floorCopyName').textContent = `Its outside walls and windows, from ${project.floors[at].name}`; $('floorDialog').showModal();
}
const nextName = (floors = project.floors) => { const top = floors.at(-1).name.toLowerCase(), names = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor'], i = names.findIndex((n) => n.toLowerCase() === top); return i >= 0 && names[i + 1] ? names[i + 1] : `Floor ${floors.length + 1}`; };
const storey = (i) => ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor'][i] ?? `Floor ${i + 1}`;
const freshName = (name, floors = project.floors) => (name && !floors.some((f) => f.name === name) ? name : floors.length ? nextName(floors) : 'Floor 1');
function putFloor(f) { project.floors.push({ image: null, ...f, name: freshName(f.name) }); $('floorDialog').close(); goFloor(project.floors.length - 1); dirty = true; }
// Without printed sizes, an upper floor is taken to be as wide as the lowest one.
function fitScale(p) { const low = project.floors[0].plan, a = outerSize(low), b = outerSize(p); if (p.scaleSet || !a || !b) return; const k = Math.max(a.w, a.h) * low.mPerPx / Math.max(b.w, b.h); p.mPerPx = k; p.scaleSet = low.scaleSet; }
async function floorFrom(c, scale = null) {
  await busy('Finding the walls', async () => {
    const r = await readPlan(c); if (scale) { r.plan.mPerPx = scale; r.plan.scaleSet = plan.scaleSet; } else fitScale(r.plan);
    $('busy').hidden = true; await checkRead(r, { askSize: false });
    r.plan.align = lineUp(project.floors[0].plan, r.plan); joinStairs([...project.floors.map((f) => f.plan), r.plan]); putFloor({ name: r.title?.name, plan: r.plan, image: r.image, read: { ...r, width: c.sourceWidth } }); setTool('select');
  });
  await show('plan'); hint('Check that the purple outline of the floor below matches. If not, use Line up in the panel.');
}
let marking = false;
$('floorPicture').onclick = () => $('floorFile').click();
$('floorFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const c = await fileCanvas(f, (t) => { $('floorError').textContent = t; }); if (c) { $('floorDialog').close(); await floorFrom(c); } };
$('floorMark').onclick = async () => { $('floorDialog').close(); await show('plan'); setTool('crop'); marking = true; hint('Drag a box around the plan of the next floor.'); };
async function markFloor(box) { marking = false; const c = cut(image, box); if (c) await floorFrom(c, plan.mPerPx / c.times); }
$('floorCopy').onclick = async () => {
  const p = { ...emptyPlan(), mPerPx: plan.mPerPx, scaleSet: plan.scaleSet, wallHeight: plan.wallHeight, align: at ? { ...plan.align } : { x: 0, y: 0, bx: 0, by: 0 } };
  for (const { wall: w, a, b } of outsideWalls()) {
    const X = w.x2 - w.x1, Y = w.y2 - w.y1, len = wallLength(w), id = newId('w'); p.walls.push({ ...w, id, x1: w.x1 + X * a, y1: w.y1 + Y * a, x2: w.x1 + X * b, y2: w.y1 + Y * b });
    for (const o of plan.openings) if (o.wall === w.id && o.type === 'window' && o.pos - o.width / 2 >= a * len && o.pos + o.width / 2 <= b * len) p.openings.push({ ...o, id: newId('o'), wall: id, pos: o.pos - a * len });
  }
  putFloor({ plan: p }); $('verdictTitle').textContent = 'Outside walls copied'; $('message').textContent = 'Now draw the inside walls and doors of this floor.'; setTool('wall'); await show('plan');
};
$('floorBlank').onclick = async () => { const low = project.floors[0].plan; putFloor({ plan: { ...emptyPlan(), mPerPx: low.mPerPx, scaleSet: low.scaleSet, align: { x: 0, y: 0, bx: 0, by: 0 } } }); report(null); setTool('wall'); await show('plan'); };
// The stretch of each wall that has open air on one side, as fractions of its length.
function outsideWalls() {
  const { cells, cols, rows } = layout.grid, air = (x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL); return i < 0 || j < 0 || i >= cols || j >= rows || cells[j * cols + i] === 0; }, out = [];
  for (const w of geo.walls) {
    const d = w.t / 2 + CELL * 2, ux = (w.x2 - w.x1) / w.len, uz = (w.z2 - w.z1) / w.len, n = Math.max(4, Math.ceil(w.len / 0.1)), hits = [];
    for (let i = 0; i < n; i++) { const l = (w.len * (i + 0.5)) / n; if ([1, -1].some((s) => air(w.x1 + ux * l - uz * d * s, w.z1 + uz * l + ux * d * s))) hits.push(l); }
    if (!layout.rooms.length) { out.push({ wall: plan.walls.find((q) => q.id === w.id), a: 0, b: 1 }); continue; }
    if (hits.length < 3 || hits.length * (w.len / n) < 0.25) continue;
    const a = hits[0] < 0.6 ? 0 : (hits[0] - 0.25) / w.len, b = w.len - hits.at(-1) < 0.6 ? 1 : (hits.at(-1) + 0.25) / w.len; out.push({ wall: plan.walls.find((q) => q.id === w.id), a, b });
  }
  return out;
}
// Moves a floor up (1) or down (-1), or takes it out (0), keeping every floor where it stands.
function arrange(step) {
  if (project.talk?.floors && at < talkFloors(project.talk)) { if (step || at !== talkFloors(project.talk) - 1 || !at) { $('hint').textContent = 'The floors of a home from the photo chat keep their order. Only the top floor can be removed.'; return; } return photoPanel.dropFloor(); }
  const list = project.floors, kept = list[at], places = new Map(list.map((f, i) => [f, levels[i]])), i = at; list.splice(i, 1); if (step) list.splice(i + step, 0, kept);
  const low = places.get(list[0]); list.forEach((f, k) => { const L = places.get(f); f.plan.align = k ? alignAt(low.geo, L.geo, L.off.x - low.off.x, L.off.z - low.off.z) : null; });
  viewed = null; view?.setView(null); goFloor(step ? i + step : Math.min(i, list.length - 1)); dirty = true;
}
$('floorName').onchange = (e) => { project.floors[at].name = e.target.value = e.target.value.trim() || `Floor ${at + 1}`; listFloors(); saveSoon(); };
$('wallHeight').onchange = (e) => { const h = fromField(e); if (h >= 2.29 && h <= 6.01) { editor.remember(); plan.wallHeight = h; } refresh(); };
$('floorUp').onclick = () => arrange(1); $('floorDown').onclick = () => arrange(-1); $('floorDelete').onclick = () => { if (confirm(`Remove ${project.floors[at].name} from this home? This cannot be undone.`)) arrange(0); };
$('floorAlign').onclick = () => { if (phone.matches) panel(false); setTool('align'); }; $('floorAuto').onclick = () => { const a = lineUp(project.floors[0].plan, plan); if (a) { editor.remember(); plan.align = a; refresh(); } };

// Load the capture tools only when requested. No video or still is included in project data.
let scanHome;
async function captureHome(file, existing=false) {
  try {
    scanHome ??= (await import('./capture.js')).createCapture(async (draft, mode, close) => {
      if (dirty && project?.floors.some(f => f.plan.walls.length)) {
        if (!confirm('Open the scan as a new project? The current design will move to Previous project.')) return;
        await saveNow();
        if ($('saved').textContent !== 'Saved on this device') throw Error('Export your current project before replacing it. Device storage is unavailable.');
      }
      close();
      await open(draft);
      if (mode !== 'plan') {
        try {
          if(!await show(mode)) {
            await show('plan');
            alert('The 2D draft is ready. This browser could not open 3D graphics. Try Chrome or Edge with hardware acceleration enabled.');
          }
        }catch(e){console.error(e);await show('plan');alert('The 2D draft was created, but the 3D renderer failed. Try again from the 3D View button.');}
      }
      $('message').textContent = 'Video capture draft. Verify dimensions and opening suggestions. Use the Architect assistant to refine the design.';
      if(mode==='plan')editor.fit();
    },()=>ai);
    $('importDialog').close();
    scanHome(file,existing);
  } catch (err) { console.error(err); alert('Could not open capture. Reload the app and try again.'); }
}
// One video of the whole home becomes a room list, then a 2D plan with the conversation of the photo chat. The old capture only opens its own scans.
let film;
async function filmHome(file) {
  try { film ??= (await import('./filmpanel.js')).createFilmPanel({ ai: () => ai, async make({ talk, shots, floors }) {
    if (dirty && project?.floors.some((f) => f.plan.walls.length)) { if (!confirm('Open this home as a new project? The current design will move to Previous project.')) return false; await saveNow(); }
    await open({ name: 'My home', talk, shots, floors: floors.map((f) => ({ ...f, image: null })) }); requestAnimationFrame(() => requestAnimationFrame(() => editor.fit())); return true;
  } }); $('importDialog').close(); film.open(file); } catch (err) { console.error(err); alert('Could not open the video tool. Reload the app and try again.'); }
}
$('homeCapture').onclick = $('studioCapture').onclick = () => filmHome();
$('refineCapture').onclick=()=>captureHome(null,true);

const isVideo=f=>f.type.startsWith('video/')||/\.(mp4|mov|webm|m4v)$/i.test(f.name);
// Import window
$('file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if(f)(isVideo(f)?filmHome(f):readFile(f,$('useAi').checked)); };
// A plan can be dropped on the import window or anywhere in the studio.
for (const t of ['dragover', 'dragleave', 'drop']) document.addEventListener(t, (e) => { e.preventDefault(); for (const d of [$('drop'), $('homeDrop')]) d.classList.toggle('over', t === 'dragover'); if (t !== 'drop' || !e.dataTransfer.files[0]) return; if (document.querySelector('#scan[open]')) return; const f = e.dataTransfer.files[0]; if (talkOpen()) photoPanel.add([...e.dataTransfer.files]); else if (isVideo(f)) filmHome(f); else readFile(f, $('useAi').checked); });
const openSample = async (b) => { try { await readFile(await (await fetch(b.dataset.sample)).blob(), false, await (await fetch(b.dataset.sample.replace('.svg', '.json'))).json()); } catch (e) { console.error(e); say('The sample could not be loaded.'); } };
document.querySelectorAll('[data-sample]').forEach((b) => { b.onclick = () => openSample(b); });
$('blank').onclick = () => { say(''); open({ name: '', floors: [{ name: 'Floor 1', plan: emptyPlan(), image: null }] }); };
$('openProject').onclick = () => $('projectFile').click();
$('projectFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { open(await unpack(await f.text(), toCanvas)); } catch (err) { console.warn(err); say('That is not a SpaceWalk project file.'); } };
const privacy = () => { $('privacy').hidden = ai.fix && $('useAi').checked; landing.setFix(ai.fix, $('useAi').checked); };
$('homeAi').onchange = (e) => { $('useAi').checked = e.target.checked; $('useAi').onchange({ target: $('useAi') }); };
$('useAi').onchange = (e) => { privacy(); try { localStorage.setItem('planrise-ai', e.target.checked ? 'on' : 'off'); } catch { /* the choice lasts for this visit */ } };
function useSettings(s) { ai = { on: Boolean(s.ai), fix: Boolean(s.ai && s.settings?.autoFix), learn: Boolean(s.settings?.learn), video: Boolean(s.video), videoEngine: s.videoEngine === true, videoThreshold: s.videoThreshold }; $('aiRow').hidden = !ai.fix; landing.setAi(ai); let choice = null; try { choice = localStorage.getItem('planrise-ai'); } catch { /* no storage */ } $('useAi').checked = choice !== 'off'; privacy(); if (project) showScore(); }

// Saving in this browser, for each user, and in the account if the server has the online database
let timer = null, homes = null;
function saveSoon() { if (!project || !dirty) return; clearTimeout(timer); $('saved').textContent = 'Saving'; timer = setTimeout(saveNow, 1200); }
async function saveNow() { clearTimeout(timer); timer = null; try { await kept.put(`${owner}:current`, pack(project, true)); $('saved').textContent = 'Saved on this device'; homes?.changed(project); } catch (e) { console.warn(e); $('saved').textContent = 'Not saved. Export a project file.'; } }
const leaveSafely = async () => { if (timer) await saveNow(); await homes?.flush(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) leaveSafely(); });
async function keepPrevious() { try { const last = await kept.get(`${owner}:current`); if (last) { await kept.put(`${owner}:previous`, last); $('previous').hidden = false; } } catch (e) { console.warn(e); } }
// The landing page after signing in. The studio stays as it is underneath. The address ends in #studio while a home is open, so Back and reload work.
let booting = false;
const landing = createLanding({
  choose: (f) => isVideo(f)?filmHome(f):readFile(f, $('useAi').checked),
  async sample(b) { await openSample(b); if (!landing.on) await show('orbit'); },
  blank: () => $('blank').click(), project: () => $('projectFile').click(), carryOn() { toStudio(); show(project.talk ? 'plan' : 'orbit'); },
  async photos() { const { talk, shots } = photoPanel.start(); await open({ name: 'My home', talk, shots, floors: [{ name: 'Floor 1', plan: { ...emptyPlan(), drawn: true }, image: null }] }); rules.atStart(); },
  // Asks for a new home. If the AI is away, only words this device understands are followed; it never guesses.
  async create(text) {
    const clear = namesHome(text); if (!ai.on && !clear) return 'Name the rooms you need, such as “3 bedrooms, two floors, with parking”.';
    const r = await answer(`Create this new home: ${text}`, { plan: emptyPlan(), pieces: [], ground: true, ai: ai.on, history: [], floor: 'Floor 1', floors: 1 });
    if (r.home && r.byDevice && !clear) return 'The AI could not answer just now. Try again in a minute, or name the rooms, such as “3 bedrooms, two floors, with parking”.';
    if (!r.home) return r.text; if (!landing.on) return ''; // the person opened something else meanwhile
    await open({ name: 'New home', floors: r.home.plans.map((q, n) => ({ name: r.home.names[n], plan: q, image: null })) }); await show('orbit'); bubble(false, r.text); return '';
  },
});
function toStudio() { landing.leave(); if (location.hash !== '#studio') history.pushState(null, '', '#studio'); }
async function toLanding(push = true) {
  if (landing.on) return; if (timer) await saveNow(); chatOpen(false); if (project) await show('plan'); editor.select(null);
  if (push && location.hash) history.pushState(null, '', location.pathname + location.search); landing.enter(project && $('sampleNote').hidden && project.floors.some((f) => f.plan.walls.length) ? project : null);
}
addEventListener('popstate', () => { if (location.hash === '#studio' && project) { if (landing.on) { toStudio(); show(project.talk ? 'plan' : 'orbit'); } } else toLanding(false); });
$('goHome').onclick = $('homeButton').onclick = () => toLanding();
$('previous').onclick = async () => { try { open(await unpack(await kept.get(`${owner}:previous`) ?? await homes?.previous(), toCanvas, true)); } catch { say('The previous project could not be opened.'); } };

// Windows
$('guideColumns').innerHTML = guideHtml(); const rules = createRules();
for (const [button, dialog] of [['openImport', 'importDialog'], ['sampleImport', 'importDialog'], ['openExport', 'exportDialog'], ['openTour', 'tourDialog'], ['verdictGuide', 'guideDialog']]) $(button).onclick = () => { if (dialog === 'importDialog') $('startError').textContent = ''; if (dialog === 'tourDialog') tourList(); $(dialog).showModal(); };
$('addFloor').onclick = addFloor;
document.querySelectorAll('.openGuide').forEach((b) => { b.onclick = () => $('guideDialog').showModal(); });
document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) return d.close(); const r = d.getBoundingClientRect(); if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close(); });
});
const panel = (on) => { $('panel').classList.toggle('open', on); $('openPanel').setAttribute('aria-expanded', on); };
$('openPanel').onclick = () => { chatOpen(false); panel(true); $('closePanel').focus(); }; $('closePanel').onclick = () => { panel(false); $('openPanel').focus(); };
$('projectName').onchange = (e) => { project.name = e.target.value = e.target.value.trim() || 'Untitled home'; dirty = true; saveSoon(); };

// Editing
let furnishing = null, items = new Map(); // arranged furniture per floor, until something changes
// What a room measures. Rooms of the conversation keep the size their owner gave: walls are lined up by a few inches when they are drawn.
// What is changed by hand is added to it.
const sizeLabel = (r) => sizeText(...sizeOf(r));
// A plain rectangle: width times depth, so that it agrees with the size beside it.
const areaOf = (r) => { const [w, h] = sizeOf(r); return Math.abs(w * h / r.area - 1) < 0.07 ? w * h : r.area; };
function sizeOf(r) {
  const { w, h } = roomSize(geo, layout.grid, r), s = photoPanel?.state, q = at === talkAt() && s?.draft.rooms.find((v) => v.id === r.labelId), said = q && !q.steps && Math.abs(q.w - w) < 3 && Math.abs(q.h - h) < 3 ? nominal(q) : null, near = (v, own) => (Math.abs(v) < 0.02 ? own : own + v);
  const real = (v, own, drawn) => (own === undefined || Math.abs(own - drawn) > 0.16 ? v : near(v - drawn, own));
  return [real(w, said?.[0], q?.w), real(h, said?.[1], q?.h)];
}
// The fixed number fields, in the unit of this home.
const fromField = (e) => Number(e.target.value) * fieldUnit().k, toField = (v) => (v / fieldUnit().k).toFixed(2);
function units() { const u = fieldUnit(); document.querySelectorAll('.unit').forEach((n) => { n.textContent = u.name; }); for (const [i, a, b] of [['wallHeight', 2.3, 6], ['planW', 1, 200], ['planH', 1, 200], ['realLength', 0.1, 200]]) { $(i).min = (Math.ceil(a / u.k * 10) / 10).toFixed(1); $(i).max = (Math.floor(b / u.k * 10) / 10).toFixed(1); $(i).step = 'any'; } }
const measure = () => { levels = stack(project.floors.map((f) => f.plan)); layout = levels[at]; geo = layout.geo; };
function labelRooms() {
  editor.setRooms(layout.rooms.map((r) => { const p = geo.toPlan(r.x, r.z); return { id: r.id, name: r.name, area: r.area, size: sizeLabel(r), wide: roomSize(geo, layout.grid, r).w / plan.mPerPx, guess: at === talkAt() && photoPanel.state?.draft.rooms.some((q) => q.id === r.labelId && (!q.sized || q.sized === 'about')), px: p.x, py: p.y, strips: () => strips(r), edge: () => { const k = CELL, P = (x, y) => geo.toPlan(x * k, y * k); return edgeOf(new Set(r.cells), layout.grid.cols).map(([a, b, c, d]) => { const q = P(a, b), t = P(c, d); return [q.x, q.y, t.x, t.y]; }); } }; }));
}
function refresh() {
  if (plan !== project.floors[at].plan) return;
  stale = true; items = new Map(); measure(); if (shareNames()) measure();
  setUnit(project.talk?.unit); units(); labelRooms();
  { const n = new Map(); for (const run of layout.runs) if (!run.down) for (const t of run.treads) if (t.id) n.set(t.id, (n.get(t.id) ?? 0) + 1); editor.setCounts(n); }
  const low = at ? project.floors[at - 1].plan : null, b = outerSize(plan), rooms = levels.flatMap((L) => L.rooms);
  editor.setGhost(low && plan.align ? { x: plan.align.x, y: plan.align.y, lines: levels[at - 1].geo.walls.map((w) => { const dx = levels[at - 1].off.x - layout.off.x, dz = levels[at - 1].off.z - layout.off.z, p = geo.toPlan(w.x1 + dx, w.z1 + dz), q = geo.toPlan(w.x2 + dx, w.z2 + dz); return [p.x, p.y, q.x, q.y, w.t / plan.mPerPx]; }) } : null);
  $('planW').disabled = $('planH').disabled = !b;
  if (b) { $('planW').value = toField(b.w * plan.mPerPx); $('planH').value = toField(b.h * plan.mPerPx); }
  $('sizeNote').textContent = plan.scaleSet ? '' : 'This is an estimate. Enter one real measurement to correct it.';
  $('sizeNote').className = plan.scaleSet ? '' : 'error';
  const none = !levels[0].rooms.length; document.querySelectorAll('.needsRooms').forEach((q) => { q.disabled = none; }); for (const id of ['build', 'exportPhoto', 'export', 'exportVideo']) $(id).disabled = none;
  $('facts').innerHTML = `<div><dt>Floor area</dt><dd>${areaText(rooms.reduce((s, r) => s + (r.type === 'void' ? 0 : r.area), 0))}</dd></div><div><dt>${levels.length > 1 ? 'Floors' : 'Wall height'}</dt><dd>${levels.length > 1 ? levels.length : lengthOf(geo.height)}</dd></div>`;
  $('floorName').value = project.floors[at].name; $('wallHeight').value = toField(geo.height); $('floorUp').disabled = at === project.floors.length - 1; $('floorDown').disabled = !at; $('floorDelete').disabled = project.floors.length < 2; $('alignRow').hidden = !at;
  const climbs = levels.findIndex((L, i) => i < levels.length - 1 && !L.runs.some((r) => r.climbs)); $('stairsNote').textContent = climbs < 0 ? '' : `${project.floors[climbs].name} has no stairs up. Add them with the Stairs tool.`;
  listRooms(); listFloors(); showLook(); saveSoon();
  clearTimeout(furnishing); furnishing = setTimeout(() => { editor.setAuto(plan.furniture ? [] : piecesOf(at).map((f) => { const p = geo.toPlan(f.x, f.z); return { id: f.id, kind: f.kind, w: f.w, d: f.d, h: f.h, side: f.side, x: p.x, y: p.y }; })); $('resetPieces').hidden = !plan.furniture; listObjects(); showScore(); }, 350);
  if (!flat()) rebuild();
}
// Furniture of a floor in metres: what the user arranged, or what suits its rooms.
function piecesOf(i) { if (!items.has(i)) { const L = levels[i]; items.set(i, L.geo.furniture ?? furnish(L.geo, L).map((f, n) => ({ ...f, id: `a${n}` }))); } return items.get(i); }
function strips(room) { // the room as rows, in plan pixels, for tinting it
  const { cols } = layout.grid, rows = new Map(); for (const c of room.cells) { const x = c % cols, y = (c - x) / cols; if (!rows.has(y)) rows.set(y, []); rows.get(y).push(x); }
  const k = CELL / plan.mPerPx, out = []; for (const [y, xs] of rows) { xs.sort((a, b) => a - b); for (let i = 0, from = xs[0]; i < xs.length; i++) if (xs[i + 1] !== xs[i] + 1) { const p = geo.toPlan(from * CELL, y * CELL); out.push([p.x, p.y, (xs[i] - from + 1) * k, k]); from = xs[i + 1]; } } return out;
}
$('resetPieces').onclick = () => { editor.remember(); const outside = plan.furniture.filter((f) => ['tree', 'bush', 'bench'].includes(f.kind)); plan.furniture = outside.length ? outside.concat(furnish(geo, layout).map(toPixels)) : null; editor.select(null); refresh(); };
const toPixels = (f) => { const p = geo.toPlan(f.x, f.z); return { id: newId('f'), kind: f.kind, w: f.w, d: f.d, h: f.h, side: f.side, x: p.x, y: p.y }; };
const roomAt = (x, y) => { const p = geo.fromPlan(x, y), { cells, cols } = layout.grid; return layout.rooms.find((r) => r.id === cells[Math.floor(p.z / CELL) * cols + Math.floor(p.x / CELL)]); };
// Once a space with several printed names is split, each name goes to the side it is printed on.
function shareNames() {
  let any = false;
  plan.rooms = plan.rooms.flatMap((l) => {
    const sides = new Map(); for (const q of l.parts ?? []) { const r = roomAt(q.x, q.y); if (r) sides.set(r, (sides.get(r) ?? []).concat(q)); }
    const here = roomAt(l.x, l.y); if (!sides.size || (sides.size === 1 && sides.has(here))) return [l]; any = true;
    const bare = here && !sides.has(here) && (l.floor || l.wall) ? [{ id: newId('r'), x: l.x, y: l.y, floor: l.floor, wall: l.wall }] : [];
    return bare.concat([...sides].map(([r, list]) => { const p = geo.toPlan(r.x, r.z), kinds = list.map((q) => q.type); return { id: newId('r'), ...p, name: list.map((q) => q.name).join(' / '), type: kinds.includes('kitchen') && kinds.some((k) => ['living', 'dining'].includes(k)) ? 'open' : kinds[0], floor: l.floor, wall: l.wall, parts: list }; }));
  });
  return any;
}
// Takes the chosen room away. In a home from the photo chat its draft knows which rooms belong together; in other plans the
// room's own walls go and the walls shared with a neighbour stay.
function removeRoom(id) {
  const r = layout.rooms.find((q) => q.id === id); if (!r) return; const say = (t) => { $('hint').textContent = t; if (current === 'orbit') $('message').textContent = t; };
  if (project.talk && at === talkAt() && photoPanel.on) { const go = () => { talkShown(true); photoPanel.remove(r.labelId); }; if (photoPanel.state.draft.rooms.some((q) => q.id === r.labelId)) { editor.select(null); return current === 'plan' ? go() : show('plan').then(go); } }
  const next = takeRoom(clone(at), id, (x, y) => roomAt(x, y)?.id ?? null, newId), kept = next && layoutOf({ ...next, wallHeight: plan.wallHeight }).rooms.length; if (!next) return say(`${r.name} lies between other rooms, so all its walls belong to them. Remove the wall you do not need instead.`);
  if (kept < layout.rooms.length - 1) return say(`${r.name} is open to the room beside it. Draw a wall between them first, then remove it.`);
  adopt(at, next); editor.select(null); say(`${r.name} was removed. Use Undo to bring it back.`);
}
// Notes something about a room, at a point inside it. A guessed room stays a guess until it gets a name or a type.
function setRoom(r, change) {
  editor.remember(); const p = geo.toPlan(r.x, r.z), old = plan.rooms.find((q) => q.id === r.labelId) ?? { id: newId('r') }, retyped = change.type && change.type !== r.type;
  plan.rooms = plan.rooms.filter((q) => q !== old).concat({ ...old, ...(change.name && change.name !== r.name ? { parts: undefined } : {}), ...p, ...(r.guessed && !change.name && !change.type ? {} : { name: r.name, type: r.type, guessed: undefined }), ...change });
  if (retyped && plan.furniture) { // furnish it for its new use, and leave the other rooms alone
    levels = stack(project.floors.map((f) => f.plan)); const L = levels[at], inside = (f) => { const [ix, iz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][f.side], x = f.x + (ix * f.d) / 2, z = f.z + (iz * f.d) / 2; return L.grid.cells[Math.floor(z / CELL) * L.grid.cols + Math.floor(x / CELL)] === r.id; }, gone = new Set(L.geo.furniture.filter(inside).map((f) => f.id));
    plan.furniture = plan.furniture.filter((f) => !gone.has(f.id)).concat(furnish(L.geo, L, [r.id]).map((f) => { const q = L.geo.toPlan(f.x, f.z); return { id: newId('f'), kind: f.kind, w: f.w, d: f.d, h: f.h, side: f.side, x: q.x, y: q.y }; }));
  }
  refresh(); if (editor.selected?.kind === 'room') showSelected(editor.selected);
}
// Chooses something from a list in the panel: it is marked on the plan or in 3D, and the list stays where it is.
let fromList = null;
function pick(sel, node) {
  const s = editor.selected; if (s?.kind === sel.kind && s.id === sel.id) return; const top = node.getBoundingClientRect().top; fromList = sel.id;
  if (current === 'orbit' && levels.length > 1 && (viewed ?? levels.length - 1) !== at) { lookAt(at); fromList = sel.id; } // a floor above would hide it
  editor.select(sel);
  if (sel.kind === 'room' && flat()) editor.reveal(sel.id); $('panel').scrollTop += node.getBoundingClientRect().top - top;
}
// Everything that stands on this floor, room by room.
function listObjects() {
  const box = $('objects'), by = new Map(), add = (title, sel, name) => { if (!by.has(title)) by.set(title, []); by.get(title).push([sel, name]); };
  for (const f of editor.pieces) { const [ix, iz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][f.side], r = roomAt(f.x + (ix * f.d) / 2 / plan.mPerPx, f.y + (iz * f.d) / 2 / plan.mPerPx); add(r?.name ?? 'Outdoors', { kind: 'piece', id: f.id }, PIECES[f.kind]?.[0] ?? 'Object'); }
  for (const run of layout.runs) { const s = plan.stairs.find((q) => run.ids.includes(q.id)); if (s) add('Stairs', { kind: 'stairs', id: s.id }, run.down ? 'Stairs down' : 'Stairs'); } for (const s of plan.stairs) if (s.out) add('Stairs', { kind: 'stairs', id: s.id }, 'Outside steps');
  for (const o of plan.openings) add('Doors and windows', { kind: 'opening', id: o.id }, { door: 'Door', window: 'Window', sliding: 'Sliding door', garage: 'Garage door' }[o.type] ?? 'Open gap');
  box.replaceChildren(...[...by].map(([title, list]) => { const seen = {}, total = {}; for (const [, n] of list) total[n] = (total[n] ?? 0) + 1; return el('div', {}, el('h3', { textContent: title }), el('div', { className: 'chips' }, ...list.map(([sel, n]) => { seen[n] = (seen[n] ?? 0) + 1; const b = el('button', { textContent: total[n] > 1 ? `${n} ${seen[n]}` : n }); b.dataset.pick = sel.id; b.onclick = () => pick(sel, b); return b; }))); }));
  markLists(editor.selected);
}
function markLists(sel) { for (const b of document.querySelectorAll('[data-pick]')) b.setAttribute('aria-pressed', b.dataset.pick === sel?.id || (sel?.kind === 'stairs' && runOf(plan, sel.id).some((f) => f.id === b.dataset.pick))); for (const r of document.querySelectorAll('#rooms .room')) r.classList.toggle('on', sel?.kind === 'room' && r.dataset.room === String(sel.id)); }
// The same choice in the 3D view: the room's floor is tinted, or a box is drawn round the object.
function mark3d(sel = editor.selected) {
  map.sheet = null; if (!view || flat()) return; view.grip = sel?.kind === 'piece' ? { f: at, id: sel.id } : null; view.highlight(!sel || current === 'walk' ? null : sel.kind === 'room' ? { f: at, id: sel.id } : { f: at, box: boxOf(sel) });
}
function boxOf(sel) {
  const has = (q) => q.id === sel.id, over = (list, h) => { const x1 = Math.min(...list.map((q) => q.x1)), x2 = Math.max(...list.map((q) => q.x2)), z1 = Math.min(...list.map((q) => q.z1)), z2 = Math.max(...list.map((q) => q.z2)); return { x: (x1 + x2) / 2, z: (z1 + z2) / 2, w: x2 - x1, d: z2 - z1, h }; };
  if (sel.kind === 'piece') { const f = piecesOf(at).find(has); if (!f) return null; const [ix, iz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][f.side]; return { x: f.x + (ix * f.d) / 2, z: f.z + (iz * f.d) / 2, w: ix ? f.d : f.w, d: ix ? f.w : f.d, h: f.h }; }
  if (sel.kind === 'stairs') { const run = layout.runs.find((r) => r.ids.includes(sel.id)), out = geo.outside.find(has); return run ? over(run.treads, Math.max(0.1, ...run.treads.map((t) => t.y))) : out ? { ...over([out], levels.plinth), y: -levels.plinth } : null; }
  if (sel.kind === 'area') { const a = geo.areas.find(has); return a ? over([a], 0.12) : null; }
  for (const w of geo.walls) { const o = w.openings.find(has); if (!o && w.id !== sel.id) continue; const [a, b] = o ? [o.a, o.b] : sel.part?.map((v) => v * plan.mPerPx) ?? [0, w.len], m = (a + b) / 2 / w.len; return { x: w.x1 + (w.x2 - w.x1) * m, z: w.z1 + (w.z2 - w.z1) * m, w: b - a, d: w.t, h: o ? HEIGHTS.doorTop : geo.height, turn: -Math.atan2(w.z2 - w.z1, w.x2 - w.x1) }; }
  return null;
}

function roomFields(r) {
  const name = el('input', { type: 'text', value: r.name, maxLength: 40, ariaLabel: 'Room name' }), type = el('select', { ariaLabel: `Type of ${r.name}` });
  for (const [k, v] of Object.entries(ROOM_TYPES)) type.add(new Option(v, k, false, k === r.type));
  name.onchange = () => setRoom(r, { name: name.value.trim() || ROOM_TYPES[r.type], type: r.type });
  type.onchange = () => setRoom(r, { name: r.guessed || r.name === ROOM_TYPES[r.type] ? ROOM_TYPES[type.value] : r.name, type: type.value });
  return [name, type];
}
function listRooms() {
  const box = $('rooms'); box.replaceChildren();
  if (!layout.rooms.length) { box.textContent = 'No closed rooms yet. A room needs walls all the way round, so look for a gap at a corner.'; return; }
  for (const r of layout.rooms) {
    const row = el('div', { className: 'room' }, ...roomFields(r), el('small', { textContent: `${sizeLabel(r)}, ${areaText(areaOf(r))}${r.guessed ? ', guessed from its size' : ''}` })), choose = () => pick({ kind: 'room', id: r.id }, row);
    row.dataset.room = r.id; row.addEventListener('focusin', choose); row.addEventListener('click', choose); box.append(row);
  }
  markLists(editor.selected); $('roomsNote').textContent = `${levels.length > 1 ? `These are on ${project.floors[at].name}. ` : ''}Click a room to see it marked in the picture.`;
}
function setScale(k) {
  if (!Number.isFinite(k) || k <= 0) return refresh();
  const b = outerSize(plan), size = b ? Math.max(b.w, b.h) * k : 0;
  if (size > 200) { refresh(); $('message').textContent = `That would make the building over ${lengthOf(200)} long, so the size was not changed.`; return; }
  editor.remember(); plan.mPerPx = k; plan.scaleSet = true; refresh();
}
$('planW').onchange = (e) => { setScale(fromField(e) / outerSize(plan).w); };
$('planH').onchange = (e) => { setScale(fromField(e) / outerSize(plan).h); };
// The panel for the selected thing
function showSelected(sel) {
  const box = $('selected'), scroll = $('panel').scrollTop; box.replaceChildren(); if (!plan || !layout) { box.hidden = true; return; } if (fromList !== sel?.id) fromList = null; mark3d(sel); markLists(sel);
  if (project && !sel) { $('matRoom').value = ''; showLook(); }
  const again = () => { refresh(); showSelected(editor.selected); }, find = (list) => list.find((q) => q.id === sel.id);
  const field = (label, value, set, more = {}) => { if (/\(m\)$/.test(label)) { const u = fieldUnit(/^Thick/.test(label)), was = set; label = label.replace('(m)', `(${u.name})`); value = (value / u.k).toFixed(u.k < 0.1 ? 1 : 2); set = (v) => was(v * u.k); more = { step: 'any', min: '0.1', ...(more.step ? {} : more) }; } const i = el('input', { type: 'number', step: '0.01', min: '0.05', value, ...more }); i.onchange = () => { const v = Number(i.value); if (v > 0) { editor.remember(); set(v); again(); } }; return el('label', {}, label, i); };
  const choice = (label, options, value, set) => { const t = el('select'); for (const [k, v] of Object.entries(options)) t.add(new Option(v, k, false, k === value)); t.onchange = () => { editor.remember(); set(t.value); again(); }; return el('label', {}, label, t); };
  const tick = (label, on, set) => { const i = el('input', { type: 'checkbox', checked: on }); i.setAttribute('role', 'switch'); i.onchange = () => { editor.remember(); set(i.checked); again(); }; return el('label', { className: 'switch' }, label, i); };
  const turn = (label, act) => el('button', { onclick: act }, icon('turn'), label), row = (...a) => el('div', { className: 'row' }, ...a), del = el('button', { className: 'danger', onclick: () => editor.remove() }, icon('bin'), 'Remove'), m = plan?.mPerPx, size = (v) => (v * m).toFixed(2);
  const item = !sel ? null : sel.kind === 'room' ? layout.rooms.find((r) => r.id === sel.id) : sel.kind === 'piece' ? find(editor.pieces) : find({ wall: plan.walls, end: plan.walls, opening: plan.openings, size: plan.openings, stairs: plan.stairs, area: plan.areas, split: plan.splits }[sel.kind] ?? []);
  box.hidden = !item || (sel.kind === 'room' && fromList !== null); if (!item) return; // a room chosen in the list has its fields there
  const mine = () => { editor.own(); return find(plan.furniture); }, head = (t) => box.append(el('div', { className: 'scoreRow' }, el('h2', { textContent: t }), el('button', { className: 'plain', ariaLabel: 'Done', title: 'Done', onclick: () => editor.select(null) }, icon('close'))));
  if (sel.kind === 'room') {
    const [name, type] = roomFields(item); $('matRoom').value = String(item.id); showLook();
    head(item.name); box.append(row(el('label', {}, 'Name', name), el('label', {}, 'Type', type)), el('p', { className: 'note', textContent: `${sizeLabel(item)}, ${areaText(areaOf(item))}. Choose its floor and wall colour under Materials.${item.name.includes(' / ') ? ' To give each part its own name and floor, draw a line between them with the Split tool.' : ''}` }), del);
  } else if (sel.kind === 'wall') { head(`Wall, ${lengthOf((sel.part ? sel.part[1] - sel.part[0] : wallLength(item)) * m)} long`); box.append(row(field('Thickness (m)', size(item.t), (v) => { editor.single(); item.t = v / m; }), del)); }
  else if (sel.kind === 'split') { head('Room split'); box.append(el('p', { className: 'note', textContent: 'Parts one open space into two rooms, with no wall between them.' }), del); }
  else if (sel.kind === 'piece') {
    const tint = el('input', { type: 'color', value: item.colour ?? '#8a7a68', ariaLabel: 'Colour' }); tint.onchange = () => { editor.remember(); mine().colour = tint.value; again(); };
    const names = Object.fromEntries(Object.entries(PIECES).map(([k, [n]]) => [k, n]));
    head(PIECES[item.kind][0]); box.append(row(choice('Change to', names, item.kind, (v) => { const [, w, d, h] = PIECES[v]; Object.assign(mine(), { kind: v, w, d, h }); }), el('label', { className: 'tint' }, 'Colour', tint)), row(field('Width (m)', item.w.toFixed(2), (v) => { mine().w = Math.min(8, Math.max(0.2, v)); }), field('Depth (m)', item.d.toFixed(2), (v) => { mine().d = Math.min(8, Math.max(0.2, v)); })), row(turn('Turn', () => { editor.turnPiece(); showSelected(editor.selected); }), el('button', { onclick: () => editor.copyPiece() }, icon('copy'), 'Copy'), del)); if (item.colour) box.append(el('button', { className: 'link', textContent: 'Use the usual colour', onclick: () => { editor.remember(); delete mine().colour; again(); } }));
  }
  else if (sel.kind === 'area') {
    const name = el('input', { type: 'text', maxLength: 40, value: item.name }); name.onchange = () => { editor.remember(); item.name = name.value.trim() || AREAS[item.kind]; again(); };
    head('Outdoor area'); const w = (k) => size(item[`${k}2`] - item[`${k}1`]), grow = (k) => (v) => { item[`${k}2`] = item[`${k}1`] + v / m; };
    box.append(row(el('label', {}, 'Name', name), choice('Type', AREAS, item.kind, (v) => { if (['Porch', 'Garden', 'Patio', ...Object.values(AREAS)].includes(item.name)) item.name = { patio: 'Porch', garden: 'Garden', paved: 'Patio' }[v] ?? AREAS[v]; item.kind = v; })), row(field('Width (m)', w('x'), grow('x')), field('Depth (m)', w('y'), grow('y'))));
    if (item.kind === 'garden') box.append(tick('Row of bushes', item.plants !== false, (v) => { item.plants = v; })); if (!at) box.append(tick('Fence', Boolean(item.fence), (v) => { item.fence = v; })); box.append(del);
  } else if (sel.kind === 'stairs') {
    // All flights are changed together. The steps shown are the ones really built.
    const run = runOf(plan, item.id), shape = readStairs(run).shape, built = layout.runs.find((r) => r.ids.includes(item.id)), steps = item.out ? item.steps : built?.treads.length ?? run.reduce((s, f) => s + f.steps, 0), all = (fn) => { for (const f of plan.stairs) if (run.some((q) => q.id === f.id)) fn(f); };
    const its = roomAt((run[0].x1 + run[0].x2) / 2, (run[0].y1 + run[0].y2) / 2), bounds = its && strips(its).reduce((b, [x, y, w, h]) => ({ x1: Math.min(b.x1, x), y1: Math.min(b.y1, y), x2: Math.max(b.x2, x + w), y2: Math.max(b.y2, y + h) }), { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity });
    const free = (b) => { let n = 0; for (let i = 0; i < 49; i++) if (its && roomAt(b.x1 + ((b.x2 - b.x1) * ((i % 7) + 0.1)) / 6.2, b.y1 + ((b.y2 - b.y1) * (Math.floor(i / 7) + 0.1)) / 6.2) === its) n++; return n / 49; };
    head(item.out ? 'Outside steps' : 'Stairs'); if (!item.out) box.append(choice('Shape', { straight: 'Straight', l: 'L-shaped', u: 'U-shaped', ...(shape === 'other' ? { other: 'As drawn' } : {}) }, shape, (v) => { if (v !== 'other') editor.select({ kind: 'stairs', id: reshapeStairs(plan, item.id, v, free, bounds) }); }));
    box.append(row(field('Steps', steps, (v) => { const n = Math.min(40, Math.max(1, Math.round(v))); if (item.out) item.steps = n; else all((f) => { f.count = n; }); }, { step: '1', min: '1' }), field('Width (m)', size(run[0].along ? run[0].x2 - run[0].x1 : run[0].y2 - run[0].y1), (v) => setWidth(plan, item.id, Math.min(4, Math.max(0.5, v)) / m))));
    if (built && !built.down) box.append(el('p', { className: 'note', textContent: `Each step is ${(built.step * 100).toFixed(0)} cm high.${item.count && item.count < built.least ? ` This height needs at least ${built.least} steps.` : ''}` }));
    const act = (fn) => () => { editor.remember(); fn(plan, item.id); again(); };
    box.append(row(turn('Turn', turnSelected), el('button', { onclick: act(mirrorStairs) }, icon('flip'), 'Flip')), el('button', { onclick: act(turnStairs) }, icon('stairs'), 'Start from the other end'), del);
  } else {
    head('Opening'); box.append(row(choice('Type', { door: 'Door', sliding: 'Sliding door', window: 'Window', garage: 'Garage door', opening: 'Open gap' }, item.type, (v) => { item.type = v; }), field('Width (m)', size(item.width), (v) => { item.width = Math.min(v / m, wallLength(plan.walls.find((q) => q.id === item.wall))); })), item.type === 'door' ? row(turn('Turn door', turnSelected), del) : del);
  }
  $('panel').scrollTop = flat() ? scroll : 0;
}
// The small menu beside the selected thing
function placePopup(p) {
  const box = $('popup'); box.hidden = !p; if (!p) return;
  $('popupName').textContent = p.name; $('popupTurn').hidden = !p.turns; $('popupCopy').hidden = !p.copies;
  const W = box.offsetWidth, H = box.offsetHeight, stage = box.parentElement, top = 76, gap = 22 + Math.min(120, p.clear); // leave the door's swing in view
  let x = p.upright ? p.x + gap : p.x - W / 2, y = p.upright ? p.y - H / 2 : p.y - H - gap;
  if (p.upright && x + W > stage.clientWidth - 8) x = p.x - W - gap;
  if (!p.upright && y < top) y = p.y + gap;
  box.style.left = `${Math.max(8, Math.min(stage.clientWidth - W - 8, x))}px`; box.style.top = `${Math.max(top, Math.min(stage.clientHeight - H - 8, y))}px`;
}
function turnSelected() {
  const s = editor.selected; if (s?.kind === 'piece') return editor.turnPiece(); if (s?.kind === 'stairs') return editor.turnStairs(); editor.remember();
  { const o = plan.openings.find((q) => q.id === s?.id); if (!o) return; const n = ((o.hinge ?? 0) * 2 + ((o.side ?? 1) === 1 ? 0 : 1) + 1) % 4; o.hinge = n >> 1; o.side = n & 1 ? -1 : 1; } // the four ways a door can open
  refresh();
}
$('popupRemove').onclick = () => editor.remove(); $('popupTurn').onclick = turnSelected; $('popupCopy').onclick = () => editor.copyPiece();

// Tools. Some offer a choice of what to add.
const CHOICES = {
  area: { title: 'Garden and outdoors', list: [['garden', 'Lawn', 'area'], ['paved', 'Stone patio', 'area'], ['patio', 'Porch or deck', 'area'], ['driveway', 'Driveway', 'area'], ['path', 'Path', 'area'], ['pool', 'Swimming pool', 'area'], ['void', 'Open to below', 'area'], ['tree', 'Tree', 'piece'], ['bush', 'Bush', 'piece'], ['bench', 'Garden bench', 'piece']] },
  stairs: { title: 'Stairs', list: [['stairs', 'Straight stairs', 'stairs'], ['lstairs', 'L-shaped stairs', 'stairs'], ['ustairs', 'U-shaped stairs', 'stairs'], ['steps', 'Outside steps', 'steps']] },
  piece: { title: 'Add an object', list: Object.entries(PIECES).filter(([k]) => !['tree', 'bush', 'bench'].includes(k)).map(([k, [name]]) => [k, name, 'piece']) },
};
let tool = 'select', menu = null;
function setTool(t, option = null, from = CHOICES[t] ? t : null) {
  const list = CHOICES[from]?.list; if (list && !option) [option, , t] = list[0];
  tool = t; marking = false; menu = from; editor.setTool(t, option); if (view) view.placing = t === 'piece' && !flat();
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === (from ?? t)));
  $('palette').hidden = !from; if (from) $('palette').replaceChildren(el('strong', { textContent: CHOICES[from].title }), el('div', {}, ...list.map(([k, name, kind]) => el('button', { textContent: name, ariaPressed: String(k === option), onclick: () => { setTool(kind, k, from); if (phone.matches) $('palette').hidden = true; } }))));
}
document.querySelectorAll('[data-tool]').forEach((b) => { b.setAttribute('aria-label', b.textContent); b.onclick = async () => { const t = b.dataset.tool; if (current === 'walk' && t === 'piece') await show('orbit'); else if (!flat() && t !== 'piece' && t !== 'select') await show('plan'); setTool(menu === t ? 'select' : t); if (!flat() && tool === 'select') hint(); }; });
$('addObject').onclick = async () => { if (phone.matches) panel(false); if (current === 'walk') await show('orbit'); setTool('piece'); };
document.addEventListener('keydown', (e) => { if (current !== 'orbit' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || document.querySelector('dialog[open]')) return; if ((e.key === 'Delete' || e.key === 'Backspace') && editor.selected) { e.preventDefault(); editor.remove(); } else if (e.key === 'Escape') { if (tool !== 'select') { setTool('select'); hint(); } else editor.select(null); } });
const flat = () => current === 'plan';
function historyButtons() { $('undo').disabled = !heldBack[0]; $('redo').disabled = !heldBack[1]; }
$('undo').onclick = () => editor.undo(); $('redo').onclick = () => editor.redo();
$('fit').onclick = () => (flat() ? editor.fit() : view.frameHome()); $('zoomIn').onclick = () => (flat() ? editor : view).zoom(1.25); $('zoomOut').onclick = () => (flat() ? editor : view).zoom(0.8); $('turnView').onclick = () => view.turn();
document.addEventListener('keydown', (e) => {
  const k = (e.key || '').toLowerCase(); if (landing.on || !(e.ctrlKey || e.metaKey) || !['z', 'y'].includes(k) || /INPUT|SELECT/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
  e.preventDefault(); k === 'y' || e.shiftKey ? editor.redo() : editor.undo();
});
$('showImage').onchange = (e) => editor.setShowImage(e.target.checked); $('showBelow').onchange = (e) => editor.setShowGhost(e.target.checked);
const save = (blob, end) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${project.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'home'}${end}`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); };
$('save').onclick = () => { $('exportDialog').close(); save(new Blob([pack(project)], { type: 'application/json' }), '-project.json'); };

// The three views: 2D plan, 3D from above, and walking inside
function build3d(keep) { view.setLook(project.look); view.setRoof(project.roof); view.build(levels, levels.map((_, i) => piecesOf(i)), keep); stale = false; }
let rebuilding = null;
function rebuild() { clearTimeout(rebuilding); rebuilding = setTimeout(() => { if (flat() || !stale) return; if (!levels[0].rooms.length) return void show('plan'); build3d(true); if (editor.selected?.kind === 'room') view.highlight(null); else mark3d(); map.sheet = null; }, 30); } // a room's new floor is shown without the tint
async function show(next) {
  if (!project || (next !== 'plan' && !levels[0].rooms.length)) return false;
  if (next !== 'plan') {
    const ok = !stale || await busy('Building the home', async () => {
      try { if (!view) { view = (await import('./scene.js')).createScene($('view')); view.onPick = picked; view.onMove = moved; view.onSpot = (p) => { const s = editor.selected; placePopup(p && s && current === 'orbit' ? { ...p, upright: false, clear: 0, name: nameOf(s), turns: ['piece', 'stairs'].includes(s.kind) || plan.openings.find((o) => o.id === s.id)?.type === 'door', copies: s.kind === 'piece' } : null); }; } }
      catch (e) { console.error(e); $('message').textContent = 'This browser could not start 3D graphics. Try Chrome or Edge, and check that hardware acceleration is on.'; return false; }
      view.setView(viewed); build3d(false); view.setMode('orbit'); if (!calm && next === 'orbit') view.rise();
      return true;
    });
    if (!ok) { if (current !== 'plan' || !document.body.dataset.view) await show('plan'); return false; }
  }
  view?.stopTour(); if (editor.selected && next !== current) editor.select(null);
  current = next; document.body.dataset.step = next === 'plan' ? 'edit' : 'walk'; document.body.dataset.view = next; panel(false);
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === next)); historyButtons(); listFloors(); map.sheet = null;
  if (next !== 'plan') { document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === 'select')); $('palette').hidden = true; menu = null; tool = 'select'; editor.setTool('select'); if (view) view.placing = false; }
  if (next === 'plan') { view?.setActive(false); setTool(['select', 'wall'].includes(tool) ? tool : 'select'); editor.draw(); return true; }
  if (view.mode !== next) {view.setMode(next);if(next==='walk'&&project.scan){const room=levels[at]?.rooms[0];if(room)view.goInside(at,room);}}
  view.setActive(true); hint(); if (next === 'walk') { $('view').focus({ preventScroll: true, focusVisible: false }); requestAnimationFrame(drawMap); }
  return true;
}
document.querySelectorAll('button[data-view]').forEach((b) => { b.onclick = () => show(b.dataset.view); });
$('build').onclick = () => show('orbit');
// A click on the 3D home selects a room, an outdoor area or a piece of furniture.
function picked(p) {
  if (!p) return editor.select(null);
  if (p.f !== at) goFloor(p.f);
  if (tool === 'piece' && !p.item) { const q = geo.toPlan(p.at.x, p.at.z); return editor.addPiece(chosenPiece(), q.x, q.y); }
  const sel = p.item ? { kind: 'piece', id: p.item } : p.part ? p.part : p.room ? { kind: 'room', id: p.room.id } : p.area ? { kind: 'area', id: p.area.id } : null;
  editor.select(sel); if (sel && phone.matches) panel(true);
}

const chosenPiece = () => CHOICES.piece.list[[...$('palette').querySelectorAll('button')].findIndex((b) => b.getAttribute('aria-pressed') === 'true')]?.[0] ?? 'plant';
const nameOf = (s) => (s.kind === 'piece' ? PIECES[editor.pieces.find((q) => q.id === s.id)?.kind]?.[0] ?? 'Object' : s.kind === 'stairs' ? (plan.stairs.find((q) => q.id === s.id)?.out ? 'Outside steps' : 'Stairs') : s.kind === 'area' ? plan.areas.find((q) => q.id === s.id)?.name ?? 'Outdoor area' : s.kind === 'wall' ? 'Wall' : { door: 'Door', window: 'Window', sliding: 'Sliding door', garage: 'Garage door' }[plan.openings.find((q) => q.id === s.id)?.type] ?? 'Open gap');
// A piece was dragged to another place in 3D.
function moved({ id, dx, dz }) { editor.remember(); editor.own(); const f = plan.furniture.find((q) => q.id === id); if (!f) return; f.placed = true; f.x += dx / plan.mPerPx; f.y += dz / plan.mPerPx; refresh(); }

// Materials for the whole home or one room, light and what is shown
document.querySelector('.floors').replaceChildren(...Object.entries(FLOORINGS).map(([k, name]) => { const b = el('button', {}, el('i'), name); b.dataset.floor = k; b.onclick = () => setFloor(k); return b; }));
const chosen = () => layout?.rooms.find((r) => String(r.id) === $('matRoom').value) ?? null;
function showLook() {
  if (!project || !layout) return; const keep = $('matRoom').value, { look } = project;
  $('matRoom').replaceChildren(new Option('Whole home', ''), ...layout.rooms.filter((r) => r.type !== 'outdoor').map((r) => new Option(r.name, r.id))); $('matRoom').value = layout.rooms.some((r) => String(r.id) === keep) ? keep : '';
  const r = chosen(), floor = r ? r.floor ?? (look.all ? look.floor : USUAL_FLOORS[r.type] ?? look.floor) : look.floor, wall = r?.wall ?? look.wall, named = [...document.querySelectorAll('[data-wall]')].some((b) => b.dataset.wall === wall);
  document.querySelectorAll('[data-floor]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.floor === floor));
  document.querySelectorAll('[data-wall]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.wall === wall));
  $('wallColour').value = wall; $('wallColour').parentElement.classList.toggle('on', !named); $('wallColour').parentElement.style.setProperty('--s', named ? '' : wall); $('light').value = look.light;
  $('matNote').textContent = r ? `Only ${r.name} changes.` : 'Every room on every floor changes. To change one room, click it or choose it above.'; $('everywhere').hidden = !r;
}
const setLook = (part) => { Object.assign(project.look, part); dirty = true; showLook(); view?.setLook(project.look); saveSoon(); };
// A choice for the whole home replaces what single rooms had.
function clearRooms(key) { const some = project.floors.some((f) => f.plan.rooms.some((r) => r[key])); for (const f of project.floors) for (const r of f.plan.rooms) delete r[key]; return some; }
function setFloor(k, all = false) { const r = all ? null : chosen(); if (r) return setRoom(r, { floor: k }); const some = clearRooms('floor'); setLook({ floor: k, all: true }); if (some) refresh(); }
function setWall(c, all = false) { const r = all ? null : chosen(); if (r) return setRoom(r, { wall: c }); const some = clearRooms('wall'); setLook({ wall: c }); if (some) refresh(); }
$('matRoom').onchange = () => { const r = chosen(); editor.select(r ? { kind: 'room', id: r.id } : null); };
$('everywhere').onclick = () => { const r = chosen(), floor = document.querySelector('[data-floor][aria-pressed=true]')?.dataset.floor ?? project.look.floor, wall = r?.wall ?? project.look.wall; editor.select(null); setFloor(floor, true); setWall(wall, true); };
document.querySelectorAll('[data-wall]').forEach((b) => { b.onclick = () => setWall(b.dataset.wall); });
$('wallColour').onchange = (e) => setWall(e.target.value); $('light').oninput = (e) => setLook({ light: Number(e.target.value) });
$('furniture').onchange = (e) => { view?.setFurniture(e.target.checked); editor.setShowPieces(e.target.checked); }; $('showLabels').onchange = (e) => view.setLabels(e.target.checked);
function setRoof(on) { project.roof = on; $('roof').checked = on; dirty = true; view?.setRoof(on); saveSoon(); }
$('roof').onchange = (e) => { const on = e.target.checked; if (on && viewed !== null) lookAt(null); setRoof(on); if (on && current === 'orbit') view.frameHome(); };
// The stairs, for visitors who would rather not steer up them.
function takeStairs(dir) { const { f } = view.ways(); if (view.climb(dir)) return hint(dir > 0 ? 'Walking upstairs.' : 'Walking downstairs.'); view.toFloor(f + dir); listFloors(); hint('Something blocks the way to the stairs, so you were taken straight to the other floor.'); }
$('goUp').onclick = () => takeStairs(1); $('goDown').onclick = () => takeStairs(-1);

// Cost estimate
$('costCurrency').replaceChildren(...currencies.map((c) => new Option(c, c)));
const savedCost = () => { try { return costOf(JSON.parse(localStorage.getItem('planrise-cost'))); } catch { return costOf(); } };
const costNow = () => costOf({ rate: Number($('costRate').value) || 0, unit: $('costUnit').value, share: Number($('costShare').value) || 0, currency: $('costCurrency').value });
$('openCost').onclick = () => { const c = project.cost ?? savedCost(); $('costRate').value = c.rate; $('costUnit').value = c.unit; $('costShare').value = c.share; $('costCurrency').value = c.currency; $('costSaved').textContent = ''; showCost(); $('costDialog').showModal(); };
function showCost() {
  const c = costNow(), e = estimate(levels, c), n = (v) => v.toLocaleString(c.currency === 'INR' ? 'en-IN' : 'en'), unit = c.unit === 'ft' ? 'ft²' : 'm²', row = (name, f) => el('tr', {}, el('th', { textContent: name, scope: 'row' }), ...[n(f.indoor), n(f.outdoor), money(f.price, c.currency)].map((t) => el('td', { textContent: t })));
  $('costTotal').textContent = money(e.price, c.currency); $('costWords').textContent = inWords(e.price, c.currency);
  $('costTable').replaceChildren(el('thead', {}, el('tr', {}, ...['Floor', `Indoors (${unit})`, `Outdoors (${unit})`, 'Cost'].map((t) => el('th', { textContent: t, scope: 'col' })))), el('tbody', {}, ...e.floors.map((f, i) => row(project.floors[i].name, f))), ...(e.floors.length > 1 ? [el('tfoot', {}, row('Total', e))] : []));
  $('costNote').textContent = `${project.cost || localStorage.getItem('planrise-cost') ? '' : 'The rate shown is only an example. Enter a local builder’s rate. '}Areas are taken from the plan, with walls included${project.floors.every((f) => f.plan.scaleSet || !f.image) ? '' : ', but the real size is still an estimate, so set it first'}. Land, permits, taxes and loose furniture are not included.`;
}
for (const id of ['costRate', 'costUnit', 'costShare', 'costCurrency']) $(id).oninput = (e) => {
  if (id === 'costUnit') { const k = e.target.value === 'm' ? FEET : 1 / FEET; $('costRate').value = Math.round(Number($('costRate').value) * k); } $('costSaved').textContent = ''; showCost();
};
$('costSave').onclick = () => { project.cost = costNow(); try { localStorage.setItem('planrise-cost', JSON.stringify(project.cost)); } catch { /* the home still keeps it */ } dirty = true; saveSoon(); showCost(); $('costSaved').textContent = 'Saved for this home and as your usual rate.'; };

// Walking, tours and exports
const touch = matchMedia('(pointer:coarse)').matches;
const HINT = { walk: touch ? 'Drag to look around. Tap the floor to walk there, or use the buttons.' : 'Click the floor to walk there. Drag to look around. The buttons, W A S D and arrow keys also work.', orbit: touch ? 'Tap anything to change it. Drag a chosen object to move it. Drag elsewhere to turn.' : 'Click anything to change it, then drag an object to move it. Drag elsewhere to turn the home, scroll to zoom.' };
const hint = (text = HINT[current] ?? '') => { $('hint').textContent = text; };
function tourList() {
  const many = levels.length > 1; $('tourLead').textContent = `Starts at the front door and visits every room it can reach${many ? ', on all floors' : ''}.`;
  $('goto').replaceChildren(...levels.flatMap((L, f) => L.rooms.filter(bigEnough).map((r) => el('button', { className: 'item', async onclick() { $('tourDialog').close(); if (await show('walk')) view.goTo(f, levels[f].rooms.find((q) => q.id === r.id)); } }, r.name, el('small', { textContent: `${many ? `${project.floors[f].name}, ` : ''}${r.area.toFixed(1)} m²` })))));
}
async function startTour(video) {
  for (const id of ['tourDialog', 'exportDialog']) $(id).close();
  if (!(await show('walk'))) return;
  let rec = null; const parts = [];
  if (video) {
    const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((t) => window.MediaRecorder?.isTypeSupported(t));
    if (!type) return hint('This browser cannot record video. Try Chrome or Edge.');
    rec = new MediaRecorder(view.stream(), { mimeType: type, videoBitsPerSecond: 10_000_000 });
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.onstop = () => save(new Blob(parts, { type }), `-tour.${type.includes('mp4') ? 'mp4' : 'webm'}`);
  }
  const all = levels.flatMap((L) => L.rooms).filter((r) => bigEnough(r) && r.type !== 'storage').length;
  const n = view.playTour(() => { $('tourBar').hidden = true; $('stage').classList.remove('touring'); hint(); if (rec && rec.state !== 'inactive') rec.stop(); }, Number($('tourSpeed').value));
  if (!n) return hint('There is no route to tour. Check that the rooms have doors.');
  rec?.start(1000); $('stage').classList.add('touring'); $('tourBar').hidden = false; $('tourBar').classList.toggle('recording', Boolean(rec));
  $('tourText').textContent = `${rec ? 'Recording' : 'Touring'} ${n < all ? `${n} of ${all} rooms. The others cannot be reached.` : n === 1 ? 'the room' : `${n} rooms`}`; $('stopTour').textContent = rec ? 'Stop and save' : 'Stop';
}
$('tour').onclick = () => startTour(false); $('tourVideo').onclick = $('record').onclick = $('exportVideo').onclick = () => startTour(true); $('stopTour').onclick = () => view.stopTour();
$('photo').onclick = $('exportPhoto').onclick = async () => { $('exportDialog').close(); if (flat() && !(await show('orbit'))) return; save(await view.picture(), '.png'); };
$('export').onclick = async () => { $('exportDialog').close(); if (flat() && !(await show('orbit'))) return; await busy('Preparing the 3D file', async () => { try { save(await view.exportGlb(), '.glb'); } catch (e) { console.error(e); hint('The 3D file could not be made.'); } }); };
document.querySelectorAll('#pad button').forEach((b) => {
  const go = (on) => view.press(b.dataset.k, on);
  b.onpointerdown = (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); go(true); }; b.onpointerup = b.onpointercancel = b.onlostpointercapture = () => go(false); b.oncontextmenu = (e) => e.preventDefault();
  b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(true); } }; b.onkeyup = b.onblur = () => go(false);
});
// The small map: the floor the visitor is on, where they are and which way they look.
const map = { sheet: null, f: -1 }; onTheme(() => { map.sheet = null; });
function drawMap() {
  if (current !== 'walk') return; requestAnimationFrame(drawMap); if (stale) return;
  const c = $('map'), p = view.place, r = devicePixelRatio || 1, L = levels[p.f], W = c.clientWidth, H = c.clientHeight; if (!W) return;
  if (map.f !== p.f || !map.sheet) {
    const { cols, rows, cells } = L.grid, s = document.createElement('canvas'), x = s.getContext('2d'); s.width = cols; s.height = rows; const d = x.createImageData(cols, rows);
    const on = p.f === at && editor.selected?.kind === 'room' ? editor.selected.id : null; const night = dark(); cells.forEach((v, k) => { if (!v) return; const q = v < 0 ? (night ? [219, 225, 239] : [35, 39, 54]) : v === on ? [150, 139, 245] : night ? [45, 49, 78] : [239, 237, 255]; d.data.set([...q, 255], k * 4); }); x.putImageData(d, 0, 0);
    x.globalCompositeOperation = 'destination-over'; for (const a of L.geo.areas) { x.fillStyle = a.kind === 'garden' ? (night ? '#2c4a30' : '#cfe3c4') : night ? '#3d3a33' : '#e2dccf'; x.fillRect(a.x1 / CELL, a.z1 / CELL, (a.x2 - a.x1) / CELL, (a.z2 - a.z1) / CELL); }
    x.globalCompositeOperation = 'source-over'; x.fillStyle = night ? '#a79dff66' : '#5a4de655'; for (const t of L.runs.flatMap((q) => q.treads)) x.fillRect(t.x1 / CELL, t.z1 / CELL, (t.x2 - t.x1) / CELL, (t.z2 - t.z1) / CELL);
    const go = view.ways(); $('goUp').hidden = !go.up; $('goDown').hidden = !go.down;
    if (map.f !== p.f) { map.f = p.f; listFloors(); } map.sheet = s; $('mapName').textContent = project.floors[p.f].name;
  }
  if (c.width !== Math.round(W * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
  const x = c.getContext('2d'), s = map.sheet, k = Math.min(W / s.width, H / s.height), ox = (W - s.width * k) / 2, oy = (H - s.height * k) / 2; map.at = { k, ox, oy };
  x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, W, H); x.drawImage(s, ox, oy, s.width * k, s.height * k);
  x.translate(ox + ((p.x - L.off.x) / CELL) * k, oy + ((p.z - L.off.z) / CELL) * k); x.rotate(-p.yaw); x.fillStyle = dark() ? '#a79dff' : '#5a4de6'; x.strokeStyle = dark() ? '#0e121b' : '#fff'; x.lineWidth = 2; x.beginPath(); x.moveTo(0, -9); x.lineTo(6.5, 7); x.lineTo(0, 3.5); x.lineTo(-6.5, 7); x.closePath(); x.stroke(); x.fill();
}
$('map').onclick = (e) => { const L = levels[map.f], q = $('map').getBoundingClientRect(), i = Math.floor((e.clientX - q.left - map.at.ox) / map.at.k), j = Math.floor((e.clientY - q.top - map.at.oy) / map.at.k), r = L.rooms.find((o) => o.id === L.grid.cells[j * L.grid.cols + i]); if (r) view.goTo(map.f, r); };

if (new URLSearchParams(location.search).has('debug')) window.app = { landing, openText: async (t) => open(await unpack(t, toCanvas)), get view() { return view; }, get project() { return project; }, get plan() { return plan; }, get layout() { return layout; }, get levels() { return levels; }, get geo() { return geo; }, get at() { return at; }, editor, readFile, ask, improveFloor, fixes, rate, get ai() { return ai; }, set ai(v) { ai = v; }, floorFrom, toCanvas, piecesOf, show, goFloor };
// After signing in comes the landing page. A reload while a home is open goes back to that home.
startAccount(async (s) => {
  useSettings(s); owner = s.user?.id ?? 'local'; let last = null, more = false, owes = false;
  if (s.homes) { homes = createHomes({ owner, kept, call, pack, say: (t) => { if (!timer) $('saved').textContent = t; } }); for (const id of ['homePrivacy', 'privacy']) $(id).textContent = 'Your plan is read on this device. The finished home is saved in your account.'; }
  try { const moved = await kept.get(`${owner}:earlier`); if (moved?.length) { await kept.put(`${owner}:previous`, moved[0]); await kept.put(`${owner}:earlier-kept`, moved); await kept.put(`${owner}:earlier`, null); } } catch (e) { console.warn(e); } // homes kept by a short-lived version
  try { let text = await kept.get(`${owner}:current`); if (homes) ({ text, more = false, owes = false } = await homes.start(text)); $('previous').hidden = !(more || await kept.get(`${owner}:previous`)); if (text) last = await unpack(text, toCanvas, true); } catch (e) { console.warn('The saved project could not be opened', e); }
  if (last) { booting = true; try { await open(last); homes?.opened(project); if (owes) await saveNow(); } finally { booting = false; } if (location.hash === '#studio') { landing.leave(); return show(project.talk ? 'plan' : 'orbit'); } }
  if (location.hash) history.replaceState(null, '', location.pathname + location.search); landing.on = false; return toLanding(false);
}, leaveSafely, useSettings);

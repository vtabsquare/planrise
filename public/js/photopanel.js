// The panel beside the blueprint when a home is built from photos: the photos, the questions and the answers.
// What to ask and what an answer means is decided in roomsteps.js; this file only shows it. Homes that were made before the guided
// conversation came keep their own questions, from roomtalk.js.
import { planPicture } from './planpicture.js';
import { addPhotos, answer as stepAnswer, fromPhotos, holdPhoto, sceneText, normal, question as stepQuestion, removeStep, startSteps, unread } from './roomsteps.js';
import { canHear, createVoice } from './voice.js';
import { nameTip } from './photorules.js';
import { allRooms, applyFacts, better, withHome, drawHome, dropFloor, homeFacts, homeIn, onFloor, question as talkQuestion, reply, stepBack, takeGuesses, waits } from './roomtalk.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const icon = (name) => { const v = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); v.setAttribute('aria-hidden', 'true'); u.setAttribute('href', `#i-${name}`); v.append(u); return v; };
const MOST = 40, SIDE = 960, GROUP = 6;

// app: { sync(state) -> state, draw(state), mark(question or null), save(), read(file) -> canvas or text, view3d(), ai() }
export function createPhotoPanel(app) {
  let s = null, shots = {}, past = [], chosen = [], busy = false, reading = 0, note = '', visit = 0;
  const talking = () => Boolean(s), log = (me, text, photos) => { if (text) s.log = [...(s.log ?? []), { me, text, ...(photos?.length ? { photos } : {}) }].slice(-80); }, question = (v) => (v.steps ? stepQuestion({ ...v, eyes: wantsAi() }) : talkQuestion(v));
  const wantsAi = () => app.ai().fix && $('shotsAi').checked;
  async function post(task, data, wait) { const res = await fetch(`/api/ai/${task}`, { signal: wait ? AbortSignal.timeout(wait) : undefined, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }), d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'The AI did not answer.'); return d; }

  // Photos
  async function add(files) {
    if (busy || !s) return; const list = [...files], mine = visit, bad = [], more = []; busy = true; let n = 0;
    try {
      for (const f of list) {
        if (s.photos.length + more.length >= MOST) { bad.push(`Only ${MOST} photos fit in one home.`); break; } note = `Adding photo ${++n} of ${list.length}`; show(false); const c = await app.read(f); if (mine !== visit) return; if (typeof c === 'string') { bad.push(`${f.name}: ${c}`); continue; }
        const k = Math.min(1, SIDE / Math.max(c.width, c.height)), t = el('canvas', { width: Math.round(c.width * k), height: Math.round(c.height * k) }); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height); const id = `p${Date.now().toString(36)}${n}`; shots[id] = t.toDataURL('image/jpeg', 0.8); const p = { id, name: f.name }; if (s.steps) more.push(p); else s = { ...s, photos: [...s.photos, p] };
      }
    } finally { if (mine === visit) { busy = false; note = bad.slice(0, 3).join(' '); } }
    if (more.length) { const eyes = s.steps && wantsAi() && !s.video; s = eyes ? { ...s, photos: [...s.photos, ...more], unseen: undefined } : addPhotos(s, more); if (!eyes && !more.some((p) => s.hold.includes(p.id))) note = note || 'Tap the photos of the room you describe next. The others wait.'; } if (s.steps || !['photos', 'entrance'].includes(s.queue[0].ask)) look(); app.save(); show(); if (s.steps) $('talkText').focus();
  }
  // The pictures of all photos, small enough to go together.
  async function small(photos) {
    const side = photos.length <= 12 ? SIDE : photos.length <= 24 ? 768 : 600; if (side === SIDE) return photos.map((p) => shots[p.id].split(',')[1]);
    return Promise.all(photos.map(async (p) => { const i = new Image(); i.src = shots[p.id]; await i.decode(); const k = Math.min(1, side / Math.max(i.width, i.height)), t = el('canvas', { width: Math.round(i.width * k), height: Math.round(i.height * k) }); t.getContext('2d').drawImage(i, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', 0.75).split(',')[1]; }));
  }
  // The guided conversation: the AI looks at all photos of the home together and finds out how the rooms are connected. The plan is
  // drawn from that. Photos that come later are looked at together with the earlier ones, because they show where a room belongs.
  const unlooked = () => s.photos.filter((p) => shots[p.id] && (!s.seen || !p.seen));
  async function see(again = false) {
    if (!wantsAi() || reading || s.video) return; const mine = visit, photos = s.photos.filter((p) => shots[p.id]), fresh = unlooked().map((p) => p.id); if (!fresh.length) return; reading = photos.length; s = { ...s, unseen: undefined }; show(false); let raw = null, why = '';
    try {
      const pictures = await small(photos), rooms = allRooms(s).filter((r) => r.steps !== 'well'), told = (s.log ?? []).filter((l) => l.me).slice(-8).map((l) => l.text);
      raw = await post('layout', { text: `${photos.length} photos of one home.\nRooms on the plan already: ${rooms.map((r) => { const own = s.photos.filter((p) => p.room === r.id).map((p) => p.id); return `${r.name} (${r.steps ? 'stairs' : r.type}${own.length ? `, photos ${own.join(', ')}` : ''})`; }).join('; ') || 'none'}.\nWhat the owner said about the home: ${JSON.stringify(told.join(' | ').slice(0, 1500))}`, pictures: photos.map((p, i) => ({ caption: `Photo ${p.id}, file ${String(p.name || 'without name').slice(0, 120)}`, mimeType: 'image/jpeg', data: pictures[i] })) }, 110_000);
    } catch (e) { why = e.name === 'TimeoutError' ? 'The AI took too long to answer.' : e.message; }
    while (busy && mine === visit) await new Promise((done) => setTimeout(done, 200)); if (mine !== visit) return; reading = 0; const before = s = app.sync(s), here = fresh.filter((i) => s.photos.some((p) => p.id === i)), r = raw && fromPhotos(s, raw, here); if (raw && !r.understood) why = 'I could not find a room in these photos.';
    if (r?.understood) { past.push(before); if (past.length > 60) past.shift(); s = r.state; if (!again) log(true, here.length === 1 ? 'I added a photo.' : `I added ${here.length} photos.`, here); else log(true, 'Look at my photos again with this description.'); log(false, `${r.say || 'I looked at the photos. They show nothing new.'}${raw.small ? '\nThe better free AI models are used up or busy now, so a smaller one looked at the photos. Please check left and right carefully.' : ''}${tip(here)}`); note = ''; chosen = []; app.draw(s, before); }
    else { const left = s.photos.filter((p) => here.includes(p.id)); s = { ...addPhotos({ ...s, photos: s.photos.filter((p) => !here.includes(p.id)) }, left), unseen: true }; log(false, `I could not look at your photos, so the plan does not use them yet. ${why} Press “Look at the photos again”, or go on by describing the rooms.`); note = ''; }
    app.save(); show(); if (!s.unseen && unlooked().length) see();
  }
  // Sends photos that were not looked at yet, a few at a time. What comes back are suggestions; the conversation never waits for them.
  async function look() {
    if (s?.steps) return see(); if (!wantsAi() || reading) return; const fresh = s.photos.filter((p) => !p.guess && !p.seen), mine = visit; if (!fresh.length) return; reading = fresh.length; show(false);
    try {
      for (let i = 0; i < fresh.length; i += GROUP) {
        const part = fresh.slice(i, i + GROUP), known = s.photos.filter((p) => p.guess).map((p) => `${p.guess.group} (${p.guess.type})`), r = await post('photos', { text: `Photos of one home.${known.length ? ` Rooms seen in earlier photos: ${[...new Set(known)].join(', ')}. Use the same label if a photo shows one of them.` : ''}`, pictures: part.map((p) => ({ caption: `Photo ${p.id}`, mimeType: 'image/jpeg', data: shots[p.id].split(',')[1] })) }); if (mine !== visit) return;
        if (s.steps) { const by = new Map((Array.isArray(r.photos) ? r.photos : []).map((v) => [String(v.id).replace(/^Photo /, ''), v])); s = { ...s, photos: s.photos.map((p) => (by.has(p.id) ? { ...p, guess: by.get(p.id) } : p)) }; } else s = takeGuesses(s, Array.isArray(r.photos) ? r.photos : []); s.photos = s.photos.map((p) => (part.some((q) => q.id === p.id) ? { ...p, seen: true } : p)); reading = Math.max(0, fresh.length - i - GROUP); app.save(); show(chosen.length === 0);
      }
      note = '';
    } catch (e) { if (mine === visit) note = `${e.message} You can go on without it: just answer the questions.`; } finally { if (mine === visit) { reading = 0; show(chosen.length === 0); } }
  }
  // Said once for each home: a good file name gives the room and its size.
  const tip = (ids) => { const t = s.tipped ? '' : nameTip(s.photos.filter((p) => ids.includes(p.id))); if (t) s = { ...s, tipped: true }; return t && `\n${t}`; };
  function drop(id) { if (s.steps) { s = { ...s, photos: s.photos.filter((p) => p.id !== id), hold: (s.hold ?? []).filter((v) => v !== id) }; delete shots[id]; app.save(); $('shotDialog').close(); return show(); } s = { ...s, photos: s.photos.filter((p) => p.id !== id), queue: s.queue.filter((q) => q.ask !== 'loose' || q.photo !== id).map((q) => (q.photo === id ? { ...q, photo: undefined } : q)) }; delete shots[id]; past = []; if (!s.queue.length) s.queue = [{ ask: 'missing' }]; app.save(); $('shotDialog').close(); show(); }
  function enlarge(id) {
    const p = s.photos.find((q) => q.id === id), pick = $('shotRoom'); $('shotLarge').src = shots[id]; $('shotTitle').textContent = p.name || `Photo ${s.photos.indexOf(p) + 1}`; pick.replaceChildren(new Option('Not used', ''), ...allRooms(s).filter((r) => r.steps !== 'well').map((r) => new Option(r.name, r.id))); pick.value = p.room ?? ''; pick.disabled = !s.draft.rooms.length;
    pick.onchange = () => { s = { ...s, photos: s.photos.map((q) => (q.id === id ? { ...q, room: pick.value || null } : q)) }; app.save(); show(); }; $('shotRemove').onclick = () => drop(id); $('shotDialog').showModal();
  }

  // Answers
  function take(next, me, said) { past.push(s); if (past.length > 60) past.shift(); const q = question(s); s = next; log(false, q.text); log(true, me); log(false, said); chosen = []; note = ''; }
  // The guided conversation. This device understands most answers at once; the AI reads what it does not understand, or a longer message.
  async function step(input, me) {
    s = app.sync(s); const here = input.text && app.chosen(); if (here) input = { text: input.text.replace(/\b(?:this|that|the (?:selected|chosen|marked)) (?:room|one|space)\b/gi, `the ${here}`) }; const before = s, own = stepAnswer(s, input), held = (s.hold ?? []).slice(), done = (r) => { past.push(before); if (past.length > 60) past.shift(); const q = question(before); s = { ...r.state, photos: s.photos.map((p) => { const v = r.state.photos.find((w) => w.id === p.id); return v ? { ...p, room: v.room, skip: v.skip } : p; }) }; const shown = held.filter((i) => !(before.log ?? []).some((l) => l.photos?.includes(i))); log(false, q.text); log(true, me, shown); log(false, r.say); chosen = []; note = ''; clear(); if (JSON.stringify(s.draft) !== JSON.stringify(before.draft) || s.floors !== before.floors) app.draw(s, before); app.save(); show(); };
    const odd = input.text ? unread(s, input.text).length : 0; if (!input.text || !app.ai().on || (own.understood ? odd < 2 : odd < 1 && input.text.trim().split(/\s+/).length < 3)) { if (own.understood) return done(own); note = own.say; return show(false); }
    const mine = visit; busy = true; note = 'Thinking about your message'; show(false); let got = null, why = own.say;
    try { const r = await post('step', { text: picture(before, input.text) }, 25_000); if (mine !== visit) return; const facts = Array.isArray(r.facts) ? r.facts.filter((f) => f && f.do && f.room) : [], say = typeof r.say === 'string' ? r.say.slice(0, 400) : ''; if (facts.length) { got = stepAnswer(before, { text: input.text, facts, say: '' }); if (!got.understood) got = null; } if (!got && say) why = say; } catch { /* without the AI, this device's own reading counts */ }
    if (mine !== visit) return; busy = false; if (got || own.understood) { done(got ?? own); // a description of the whole home helps the AI to understand photos that it saw before
      const more = (s.todo ?? []).filter((c) => c.type && !(before.todo ?? []).some((v) => v.name === c.name)).length; if (before.seen && more > 2 && wantsAi() && !reading) { s = { ...s, photos: s.photos.map((p) => ({ ...p, seen: undefined })) }; see(true); } return; } if (why === own.say) note = why; else { log(false, question(s).text); log(true, me); log(false, why); note = ''; clear(); app.save(); } show();
  }
  // What the AI has to know to understand a message.
  function picture(v, text) {
    const q = question(v), c = v.cur, name = (i) => v.draft.rooms.find((r) => r.id === i)?.name, l = v.draft.rooms.map((r) => `${r.name} (${r.steps ? 'stairs' : r.type}, ${(r.w * 1).toFixed(1)} x ${(r.h * 1).toFixed(1)} m on the plan${r.from ? `, entered from ${name(r.from)}` : ', the first room'})`);
    return `Floor: ${v.floors?.[v.at ?? 0]?.name ?? 'Ground floor'}. Unit of this home: ${v.unit === 'm' ? 'metres' : v.unit === 'ft' ? 'feet' : 'not known yet; bare numbers of 8 or more are feet'}.\nDrawn rooms: ${l.join('; ') || 'none yet'}.\nRoom that is talked about now: ${c?.type ? `${c.name} (${c.type})${c.id ? ', drawn' : ', not drawn yet'}` : 'none; the user names it now'}.\nQuestion of the app: ${q.text}\nButtons: ${q.options.map((o) => o.label).join(' | ')}\nWhat the photos show: ${sceneText(v) || 'no photos were looked at'}.\nEarlier messages:\n${(v.log ?? []).slice(-6).map((m) => `${m.me ? 'User' : 'App'}: ${m.text}`).join('\n') || 'none'}\nThe user's message: ${JSON.stringify(normal(text, v.unit))}`;
  }
  function answer(input, me) {
    if (!s || busy) return; if (s.steps) return void step(input, me); if (s.later && input.pick?.[0] === 'go') { const text = s.later; past.push(s); log(false, question(s).text); log(true, me); s = { ...s, later: undefined, ready: true }; const home = app.ai().on && homeIn(s, text); return home ? tellAll(text, home) : settle({ text }, text); }
    s = app.sync(s); const here = input.text && app.chosen(); if (here && input.text.trim().split(/\s+/).length < 40) input = { text: input.text.replace(/\b(?:this|that|the (?:selected|chosen|marked)) (?:room|one|space)\b/gi, `the ${here}`) }; const home = input.text && app.ai().on && homeIn(s, input.text); if (home && !waits(s, input.text)) return tellAll(input.text, home); settle(input, me);
  }
  function settle(input, me, how = '', r = reply(s, input)) {
    const before = s, asked = s.queue[0].ask;
    if (r.understood) { take(r.state, me, r.say); note = how; clear(); if (asked === 'photos') look(); if (r.state.draft !== before.draft) app.draw(s, before); app.save(); return show(); }
    if (input.text && app.ai().on && input.text.trim().split(/\s+/).length > 2) return ask(input.text, r.say); note = r.say; show(false);
  }
  // One message that describes the whole home. This device reads it and draws at once. The AI reads it too, in the background; it only
  // draws again if it found more and nothing was changed in the meantime. If this device cannot read the message, the AI is waited for.
  async function tellAll(text, home) {
    busy = true; note = 'Reading your description'; show(false); await new Promise((done) => setTimeout(done, 30)); const mine = visit; if (!s) return; const before = s, first = s.queue[0].ask === 'photos', own = reply(s, { text }), key = () => JSON.stringify([s.draft, s.floors, s.queue]); let shown = null;
    if (own.understood) { busy = false; settle({ text }, text, '', own); shown = key(); note = 'The AI is checking your description too. You can go on.'; } show(false); let got = null, facts = [], failed = false; const mineFacts = homeFacts(before, text, home.drawn, home.from);
    try { const r = await post('rooms', { text: `Known rooms: ${home.drawn.map((v) => `${v.name} (${v.type})`).join('; ') || 'none yet'}.\nThe user describes the whole home${before.floors ? `, which has ${before.floors.length} floors so far; the open one is number ${before.at ?? 0}` : ''}. Return every room, size, door and window that the message gives.\nThe user's message: ${JSON.stringify(text)}` }, 60_000); if (mine !== visit) return; facts = withHome(Array.isArray(r.facts) ? r.facts : [], mineFacts); const on = (l) => new Set(l.map((f) => f.floor ?? 0)), mineOn = on(mineFacts), its = on(facts), now = shown ? { ...before, photos: s.photos.map(({ room, skip, ...p }) => p) } : s; if ([...mineOn].every((n) => its.has(n)) && (!allRooms(before).length || [...its].every((n) => mineOn.has(n)))) got = drawHome(now, facts, !home.drawn.length); } catch { failed = true; }
    if (mine !== visit) return;
    if (shown) { note = failed ? 'The AI did not answer. The app read your description itself.' : ''; if (got && key() === shown && better(got.state, own.state, facts, mineFacts)) { const was = s; s = got.state; log(false, `The AI found more in your description, so I drew it again. ${got.say}`); chosen = []; app.draw(s, was); app.save(); return show(); } return show(false); }
    busy = false; if (!got) return settle({ text }, text, 'The AI did not answer, so the app read your description itself.'); take(got.state, text, got.say); clear(); app.draw(s, before); app.save(); show(); if (first) look();
  }
  // Longer messages that this device does not understand go to the AI, which returns facts for the same checks.
  async function ask(text, otherwise) {
    const mine = visit; busy = true; note = 'Reading your answer'; show(false); let got = null, why = otherwise;
    try { const q = question(s), names = (r) => { const from = s.draft.rooms.find((v) => v.id === r.from); return `${r.name} (${r.type}${from ? `, entered from ${from.name}` : ', the first room from the front door'})`; }, r = await post('rooms', { text: `Known rooms: ${s.draft.rooms.map(names).join('; ') || 'none yet'}.\nQuestion asked: ${q.text}\nThe user's message: ${JSON.stringify(text)}` }); got = applyFacts(s, Array.isArray(r.facts) ? r.facts : []); } catch (e) { why = `${otherwise}(${e.message})`; }
    if (mine !== visit) return; busy = false; if (got) { const before = s; take(got.state, text, got.say); clear(); app.draw(s, before); app.save(); return show(); } note = why; show(false);
  }
  // An earlier state, with the photos that are here now.
  const goTo = (old) => ({ ...old, photos: s.photos.map((p) => { const was = old.photos.find((q) => q.id === p.id); return { ...p, room: was?.room ?? null, skip: was?.skip }; }) });
  function undo() { if (!past.length || busy) return; const before = s; s = goTo(past.pop()); chosen = []; note = 'The last answer was taken back.'; app.draw(s, before); app.save(); show(); }
  const send = () => { voice.stop(); const text = $('talkText').value.trim(); if (!text) { if (s?.steps && s.hold?.length) { note = 'Now type or say which room this photo shows.'; show(false); $('talkText').focus(); } return; } if (/^(?:undo|go back|back)$/i.test(text)) { $('talkText').value = ''; return undo(); } if (s.queue[0].ask === 'done' && /\b3d\b/i.test(text)) { $('talkText').value = ''; return app.view3d(); } answer({ text }, text); };
  const fit = () => { const t = $('talkText'); t.style.height = ''; if (t.value) t.style.height = `${Math.min(Math.max(84, Math.round($('photoPanel').clientHeight * 0.26)), t.scrollHeight + 2)}px`; const long = t.offsetHeight > 70, was = $('photoPanel').classList.contains('writing'); $('photoPanel').classList.toggle('writing', long); if (long !== was) toEnd(); t.scrollTop = t.scrollHeight; }, clear = () => { $('talkText').value = ''; fit(); };
  $('talkText').oninput = fit; $('talkText').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('talkForm').requestSubmit(); } };
  $('talkForm').onsubmit = (e) => { e.preventDefault(); send(); }; $('talkUndo').onclick = undo;
  $('shotFile').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; add(f); }; $('shotsAi').onchange = () => { try { localStorage.setItem('planrise-photos-ai', $('shotsAi').checked ? 'on' : 'off'); } catch { /* the choice lasts for this visit */ } if (s && (s.steps || s.queue[0].ask !== 'photos')) look(); show(false); };
  try { $('shotsAi').checked = localStorage.getItem('planrise-photos-ai') !== 'off'; } catch { /* no storage */ }

  // Speaking instead of typing.
  const voice = createVoice({ text(t) { $('talkText').value = t; fit(); }, state(on) { $('talkMic').ariaPressed = String(on); $('talkMic').title = on ? 'Stop listening' : 'Speak your answer'; $('talkMic').ariaLabel = $('talkMic').title; document.body.classList.toggle('hearing', on); if (on) note = 'Listening. Speak, check the text, then press Send.'; else if (/^Listening/.test(note)) note = ''; if (s) show(false); if (!on && s) $('talkText').focus(); }, say(t) { note = t; show(false); } });
  $('talkMic').onclick = () => { if (voice.listening) return voice.stop(); if (!canHear()) { note = 'Speech to text works in Chrome, Edge and Safari. This browser does not have it.'; return show(false); } voice.start($('talkText').value); };
  // The large chat, with the plan small beside it.
  const large = (on) => { document.body.classList.toggle('talkbig', on); const b = $('talkBig'); b.title = on ? 'Make the chat smaller' : 'Make the chat bigger'; b.ariaLabel = b.title; b.ariaPressed = String(on); app.resized(); toEnd(); }; new ResizeObserver(() => { if (document.body.classList.contains('talkbig')) app.resized(); }).observe($('photoPanel')); $('talkBig').onclick = () => large(!document.body.classList.contains('talkbig'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('talkbig') && !document.querySelector('dialog[open]')) large(false); });
  // Photos of the guided conversation: a tap says that a photo belongs to the room that is described now.
  function strip(nameOf) {
    const hold = s.hold ?? []; $('shots').replaceChildren(...s.photos.map((p) => { const on = hold.includes(p.id), room = nameOf(p), name = p.name || 'Photo', pick = el('button', { type: 'button', className: 'shotPick', ariaPressed: String(on), title: room ? `${name}: ${room}` : on ? `${name}: used for the next message` : `${name}: tap to use it`, ariaLabel: `${name}${room ? `, ${room}` : ''}` }, el('img', { src: shots[p.id] ?? '', alt: '' }), el('span', { textContent: room ?? (on ? 'This room' : '') })); pick.onclick = () => { if (room || busy) return enlarge(p.id); s = holdPhoto(s, p.id); app.save(); show(chosen.length === 0); };
      return el('figure', { className: `shotCard${room ? ' used' : ''}` }, pick, el('button', { type: 'button', className: 'shotZoom', title: 'See it large', ariaLabel: `See ${name} large`, onclick: () => enlarge(p.id) }, icon('fit')), el('figcaption', { textContent: name, title: name })); }));
    $('talkHeld').replaceChildren(...hold.map((i) => s.photos.find((p) => p.id === i)).filter(Boolean).map((p) => el('span', {}, el('img', { src: shots[p.id] ?? '', alt: '' }), el('b', { textContent: p.name || 'Photo' }), el('button', { type: 'button', title: 'Take it off this message', ariaLabel: `Take ${p.name || 'the photo'} off this message`, textContent: '×', onclick: () => { s = holdPhoto(s, p.id); app.save(); show(chosen.length === 0); } }))));
  }
  const toEnd = () => { const go = () => { const f = $('talkFlow'), q = $('talkLog').querySelector('.now'); f.scrollTop = f.scrollHeight; if (q && q.getBoundingClientRect().top < f.getBoundingClientRect().top) f.scrollTop += q.getBoundingClientRect().top - f.getBoundingClientRect().top; }; go(); requestAnimationFrame(go); }; // again once the panel is laid out
  // `fresh` draws the question again; without it only the notes and photos change, so that a choice being made is not lost.
  function show(fresh = true) {
    if (!s) return; const q = question(s), every = allRooms(s).filter((r) => r.steps !== 'well'), nameOf = (p) => every.find((r) => r.id === p.room)?.name, rooms = every.length;
    $('talkUndo').disabled = !past.length || busy; $('talkCount').textContent = rooms ? `${rooms} ${rooms === 1 ? 'room' : 'rooms'} so far` : '';
    document.body.classList.toggle('bystep', Boolean(s.steps)); $('talkMic').hidden = $('talkAttach').hidden = false; $('talkHeld').replaceChildren(); if (s.steps) strip(nameOf); else $('shots').replaceChildren(...s.photos.map((p, i) => el('button', { type: 'button', className: `shot${p.room ? ' used' : ''}`, title: nameOf(p) ?? 'Not used yet', ariaLabel: `Photo ${i + 1}, ${nameOf(p) ?? 'not used yet'}. Enlarge`, onclick: () => enlarge(p.id) }, el('img', { src: shots[p.id] ?? '', alt: '' }), el('b', { textContent: i + 1 }), el('span', { textContent: nameOf(p) ?? '' }))));
    $('shotsBox').classList.toggle('empty', !s.photos.length); $('photoPanel').querySelector('h2').textContent = s.video ? 'Build from video' : 'Build from photos'; $('shotsAiRow').hidden = !app.ai().fix || Boolean(s.video); $('shotsAiRow').classList.toggle('brief', s.steps ? s.photos.length > 0 : q.ask !== 'photos'); $('shotsPrivacy').hidden = wantsAi() || Boolean(s.video); $('shotsPrivacy').textContent = s.steps && app.ai().fix ? 'Your photos stay on this device, so the plan is drawn only from your words. Switch the AI on to draw it from the photos.' : 'Your photos stay on this device.'; $('talkSend').disabled = busy; $('talkText').placeholder = q.hint;
    $('talkNote').textContent = busy && note ? note : reading ? s.steps ? `Looking at ${reading === 1 ? 'your photo' : `your ${reading} photos together`} to find out how the rooms are connected. This can take up to a minute.` : `AI is looking at ${reading === 1 ? 'a photo' : `${reading} photos`}. You can go on.` : note; $('talkNote').classList.toggle('wait', busy || reading > 0); if (!fresh) { toEnd(); return; }
    chosen = [...(q.chosen ?? [])]; const lines = (s.log ?? []).map((l) => el('div', { className: l.me ? 'me' : 'it' }, el('p', { textContent: l.text }), ...(l.photos?.some((i) => shots[i]) ? [el('span', { className: 'said' }, ...l.photos.filter((i) => shots[i]).map((i) => el('img', { src: shots[i], alt: '', title: s.photos.find((p) => p.id === i)?.name ?? '', onclick: () => s.photos.some((p) => p.id === i) && enlarge(i) })))] : []))), now = el('div', { className: 'it now' }, el('p', { textContent: q.text }));
    if (q.photo && shots[q.photo]) now.append(el('img', { className: 'large', src: shots[q.photo], alt: 'The photo this question is about' }));
    $('talkLog').replaceChildren(...lines, now); choices(q); toEnd(); app.mark(q);
  }
  function choices(q) {
    const box = $('talkAsk'), labels = (v) => q.options.find((o) => o.v === v)?.label ?? v, number = (id) => s.photos.findIndex((p) => p.id === id) + 1, parts = [];
    const done = el('button', { type: 'button', className: 'primary', onclick: () => { const v = [...chosen]; answer({ pick: v.length ? v : ['none'] }, !v.length ? labels('none') : q.photos ? `Photo ${v.map(number).join(', ')}` : [...new Set(v)].map((x) => { const n = v.filter((y) => y === x).length; return n > 1 ? `${n} x ${labels(x)}` : labels(x); }).join(', ')); } }), tell = () => { done.hidden = !chosen.length; done.textContent = q.photos ? `Use ${chosen.length} ${chosen.length === 1 ? 'photo' : 'photos'}` : 'Done'; };
    if (q.photos?.length) parts.push(el('div', { className: 'pickShots' }, ...q.photos.map((id) => { const b = el('button', { type: 'button', ariaPressed: String(chosen.includes(id)), ariaLabel: `Photo ${number(id)}` }, el('img', { src: shots[id], alt: '' }), el('b', { textContent: number(id) })); b.onclick = () => { if (!q.many) return answer({ pick: [id] }, `Photo ${number(id)}`); chosen = chosen.includes(id) ? chosen.filter((v) => v !== id) : [...chosen, id]; b.ariaPressed = String(chosen.includes(id)); tell(); }; return b; })));
    const plans = q.options.filter((o) => o.draft); if (plans.length) parts.push(el('div', { className: 'pickPlans' }, ...plans.map((o) => { const b = el('button', { type: 'button', ariaLabel: o.label, onclick: () => answer({ pick: [o.v] }, o.label) }), pic = el('span', { innerHTML: planPicture(o.draft) }); b.append(pic, el('b', { textContent: o.label })); return b; })));
    parts.push(el('div', { className: 'answers' }, ...q.options.filter((o) => !o.draft).map((o) => {
      const b = el('button', { type: 'button', textContent: o.label, className: o.main ? 'primary' : o.finish ? 'finish' : o.tool ? 'tool' : '' }); if (!q.many || q.photos || o.v === 'none') { b.onclick = () => (o.v === '3d' ? app.view3d() : answer({ pick: [o.v] }, o.label)); return b; }
      // Pressing a kind of room again adds another one; the small cross takes it off.
      const paint = () => { const n = chosen.filter((v) => v === o.v).length; b.ariaPressed = String(n > 0); b.replaceChildren(n > 1 ? `${o.label} x ${n}` : o.label, ...(n ? [el('span', { className: 'less', title: 'One less', textContent: '×', onclick: (e) => { e.stopPropagation(); chosen.splice(chosen.lastIndexOf(o.v), 1); paint(); tell(); } })] : [])); }; b.onclick = () => { const n = chosen.filter((v) => v === o.v).length; if (o.known && n) return; if (n < 4) chosen.push(o.v); paint(); tell(); }; b.ariaPressed = 'false'; return b;
    })));
    if (s.steps && !s.video && wantsAi() && !reading && unlooked().length) parts.unshift(el('div', { className: 'answers' }, el('button', { type: 'button', className: 'primary', textContent: s.unseen ? 'Look at the photos again' : 'Look at the photos', onclick: () => see() })));
    if (q.many) { tell(); parts.push(done); } if (q.count) parts.push(el('small', { className: 'note', textContent: 'Choose all that apply. Press twice for two.' })); box.replaceChildren(...parts);
  }

  return {
    get on() { return talking(); }, get state() { return s; }, add, show,
    start: () => ({ talk: startSteps(), shots: {} }),
    // Opens the conversation that belongs to a home, or closes the panel if it has none.
    enter(talk, pictures) { visit++; voice.stop(); if (!talk) { large(false); document.body.classList.remove('bystep'); } s = talk ?? null; shots = pictures ?? {}; past = []; chosen = []; busy = false; reading = 0; note = ''; if (s) show(); else app.mark(null); },
    // A room chosen on the plan is taken away, with a question first if other rooms lie behind it.
    remove(id) { if (!s || busy) return false; s = app.sync(s); const r = s.draft.rooms.find((q) => q.id === id); if (!r) return false; if (s.steps) { const before = s, got = removeStep(s, id); past.push(before); s = got.state; log(true, `Remove ${r.name}`); log(false, got.say); chosen = []; note = ''; app.draw(s, before); app.save(); show(); return true; } settle({ text: `remove ${r.name}`, room: id }, `Remove ${r.name}`); return true; },
    // The blueprint went back to how it was after an earlier answer, by the Undo button of the editor.
    back(state) { s = stepBack(s, goTo(state)); chosen = []; note = ''; show(); },
    // Another floor was opened: the conversation goes on about that one. Changes by hand on the floor that is left are kept.
    floor(i) { if (!s?.floors || busy || i === (s.at ?? 0) || i >= s.floors.length) return; s = onFloor(app.sync(s), i); chosen = []; note = ''; app.save(); show(); },
    dropFloor() { if (!s?.floors || busy) return; s = app.sync(s); const before = s; take(dropFloor(s), `Remove ${s.floors.at(-1).name}`, ''); app.draw(s, before); app.save(); show(); },
  };
}

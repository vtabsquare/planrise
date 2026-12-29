// The AI side of the app: fixing what a reading missed, remembering symbols, and the chat. Everything here also works,
// in a smaller way, without an AI key: remembered symbols are recognised on this device, and simple requests are understood.
import { prover, provesOpen, removable } from './proof.js';
import { mergeAi, toMetres } from './model.js';
import { describe, layoutOf, metreFrame, pictureFrame, placeIn, run, tidyNames } from './agent.js';
import { stack } from './building.js';
import { scorePlan } from './score.js';
import { PIECES } from './furnish.js';
import { drawingAt, drawings, inkOf, pictureOf, recognise, study, SURE } from './symbols.js';
import { NoRoom, floorNames, layOut, understand } from './home.js';

const FACING = ['down', 'right', 'up', 'left'], breathe = () => new Promise((r) => setTimeout(r, 0));
export async function send(url, data, signal) {
  let res; try { res = await fetch(url, data && { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); } catch (e) { if (signal?.aborted) throw e; throw new Error('The app cannot be reached. Check that it is still running.'); }
  const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error ?? 'Something went wrong. Try again.'); return out;
}
// Quick score of a plan's walls, doors and names, for judging one change.
const quick = (plan) => { const L = stack([{ ...plan, align: null }])[0]; return { L, ...scorePlan(L, { plan }) }; };

// ---- Memory ----
let entries = [], asked = null; const seen = new WeakMap(), taught = new Set();
export async function remembered(fresh = false) { if (!asked || fresh) asked = send('api/memory').then(async (r) => { entries = await study(r.entries.filter((e) => PIECES[e.value])); }).catch(() => { entries = []; }); await asked; return entries; }
function drawnOn(image, plan, pixelsOf) { // the separate drawings of a picture, kept until the walls or the scale change
  const key = `${plan.walls.length} ${plan.mPerPx}`, old = seen.get(image); if (old?.key === key) return old.list; const page = old?.page ?? inkOf(pixelsOf(image).pixels), list = drawings(page, plan); seen.set(image, { key, page, list }); return list;
}
const plain = (d) => { let all = 0, mid = 0; for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) if (d.ink[y * d.w + x]) { all++; if (x > d.w * 0.25 && x < d.w * 0.75 && y > d.h * 0.25 && y < d.h * 0.75) mid++; } return mid < all * 0.05 || all > d.w * d.h * 0.8; }; // empty boxes and solid blocks could be anything
const boxIn = (f, k) => { const odd = f.side % 2, w = (odd ? f.d : f.w) / k, h = (odd ? f.w : f.d) / k, [ix, iz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][f.side], cx = f.x + (ix * f.d) / 2 / k, cy = f.y + (iz * f.d) / 2 / k; return { x1: cx - w / 2, x2: cx + w / 2, y1: cy - h / 2, y2: cy + h / 2 }; };
// Keeps what a piece on the plan is drawn like, if there is a drawing under it. Returns true if something was learned.
export async function learn(image, plan, piece, pixelsOf, by) {
  if (!image || ['rug', 'plant', 'tree', 'bush'].includes(piece.kind)) return false; const k = plan.mPerPx, d = drawingAt(drawnOn(image, plan, pixelsOf), boxIn(piece, k)); if (!d || plain(d)) return false;
  const picture = pictureOf(d, piece.side), key = `${piece.kind} ${picture}`; if (taught.has(key)) return false; taught.add(key); const odd = piece.side % 2, size = (v) => Math.min(10, Math.max(0.05, +(v * k).toFixed(2)));
  try { await send('api/memory', { image: picture, value: piece.kind, w: size(odd ? d.h : d.w), d: size(odd ? d.w : d.h), from: by }); asked = null; return true; } catch (e) { console.warn('Not remembered', e); return false; }
}

// ---- Fixing a reading ----
function jpeg(source, most, draw) { const k = Math.min(1, most / Math.max(source.width, source.height)), c = document.createElement('canvas'); c.width = Math.round(source.width * k); c.height = Math.round(source.height * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); draw(x, k, c); return c.toDataURL('image/jpeg', 0.88).split(',')[1]; }
function overlay(image, plan) {
  return jpeg(image, 1000, (x, k, c) => {
    x.globalAlpha = 0.25; x.drawImage(image, 0, 0, c.width, c.height); x.globalAlpha = 1; const line = (a, b, colour, w) => { x.strokeStyle = colour; x.lineWidth = w; x.beginPath(); x.moveTo(a[0] * k, a[1] * k); x.lineTo(b[0] * k, b[1] * k); x.stroke(); };
    for (const w of plan.walls) line([w.x1, w.y1], [w.x2, w.y2], '#2457d6', Math.max(3, w.t * k));
    for (const o of plan.openings) { const w = plan.walls.find((q) => q.id === o.wall); if (!w) continue; const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, u = [(w.x2 - w.x1) / L, (w.y2 - w.y1) / L], p = (v) => [w.x1 + u[0] * v, w.y1 + u[1] * v]; line(p(o.pos - o.width / 2), p(o.pos + o.width / 2), o.type === 'window' ? '#e8890c' : '#1f9d55', Math.max(4, w.t * k * 1.3)); }
    // The stairs in red: an arrow up each flight, numbered in climbing order.
    for (const run of toMetres(plan).stairs) run.forEach((f, i) => {
      const s = plan.stairs.find((q) => q.id === f.id), cx = (s.x1 + s.x2) / 2, cy = (s.y1 + s.y2) / 2, a = f.along ? [cx, f.up > 0 ? s.y1 : s.y2] : [f.up > 0 ? s.x1 : s.x2, cy], b = f.along ? [cx, f.up > 0 ? s.y2 : s.y1] : [f.up > 0 ? s.x2 : s.x1, cy], h = 9 / k, d = f.along ? [0, f.up] : [f.up, 0];
      x.strokeStyle = '#d32f2f'; x.lineWidth = 3; x.strokeRect(s.x1 * k, s.y1 * k, (s.x2 - s.x1) * k, (s.y2 - s.y1) * k); line(a, b, '#d32f2f', 3); for (const n of [-1, 1]) line(b, [b[0] - d[0] * h + n * d[1] * h, b[1] - d[1] * h + n * d[0] * h], '#d32f2f', 3);
      x.font = '700 16px sans-serif'; x.fillStyle = '#d32f2f'; x.fillText(String(i + 1), s.x1 * k + 4, s.y1 * k + 18);
    });
    x.font = '600 13px sans-serif'; x.fillStyle = '#c2185b'; for (const w of plan.walls) x.fillText(w.id, ((w.x1 + w.x2) / 2) * k + 3, ((w.y1 + w.y2) / 2) * k - 3);
  });
}
// Improves one floor. ai: whether the picture may go to the AI. Returns { plan, done, refused, note, fresh } without changing anything itself.
export async function improve({ plan, image, missing, ai, pixelsOf, signal, place = '', stairsFit = () => true, say = () => {} }) {
  let now = plan, note = '', used = [], alerts = []; const done = [], refused = []; if (!image) return { plan, done, refused, note, alerts };
  const start = quick(plan), steady = (next, before, action) => { // no change may make the reading worse
    const a = quick(before), b = quick(next); if (b.score < a.score) return 'It would make the plan worse.'; if (/stairs$/.test(action.do) && !stairsFit(next, before)) return 'The stairs already lead to the next floor better than that.'; if (action.do === 'remove' && b.L.rooms.length < a.L.rooms.length && a.L.rooms.length < 12 && a.L.rooms.every((r) => r.area > 1.5)) return 'It would open up a closed room.'; return null;
  };
  // The AI may only add a wall where something is drawn, and never take away one that is plainly there.
  let pic = null; const proven = (next, before, action) => {
    pic ??= prover(pixelsOf(image).pixels, plan); const has = (p, w) => p.walls.some((q) => q.id === w.id);
    if (next.walls.some((w) => !has(before, w) && provesOpen(pic.look(w)))) return 'The picture shows nothing drawn there.';
    if (action.do === 'remove' && before.walls.some((w) => !has(next, w) && !removable(pic, before, w))) return 'The picture shows lines there, so remove it yourself if it is not a wall.';
    if (action.do === 'set_size' && before.scaleSet) return 'The size is already known.';
    return steady(next, before, action);
  };
  // What earlier plans have taught comes first, on this device.
  let known = [];
  if (start.L.rooms.length > 1) try {
    say('Looking for symbols it knows'); known = recognise(drawnOn(image, plan, pixelsOf), await remembered(), plan.mPerPx, plan.scaleSet); const sure = known.filter((h) => h.score >= SURE), k = plan.mPerPx;
    const r = await run(now, sure.map((h) => ({ do: 'add_piece', kind: h.entry.value, x: (h.d.x1 + h.d.x2) / 2, y: (h.d.y1 + h.d.y2) / 2, width: (h.side % 2 ? h.d.h : h.d.w) * k, depth: (h.side % 2 ? h.d.w : h.d.h) * k, facing: FACING[h.side], known: h.entry.id })), { keep: steady, pause: breathe });
    now = r.plan; done.push(...r.done.map((d) => ({ ...d, text: d.text.replace('Placed as drawn', 'Recognised'), by: 'memory' }))); used = [...new Set(r.done.map((d) => d.action.known))]; if (used.length) send('api/memory/used', { ids: used }).catch(() => {});
  } catch (e) { console.warn('Memory could not be used', e); }
  if (ai && !signal?.aborted) try {
    say('AI is comparing it with your picture');
    const twice = start.missing.some((m) => m.key === 'double');
    if (start.L.rooms.length < 2 || twice) { // nothing worth repairing, so the AI reads the whole plan
      const data = await send('api/read-plan', { mimeType: 'image/jpeg', image: jpeg(image, 1200, (x, k, c) => x.drawImage(image, 0, 0, c.width, c.height)) }, signal), r = mergeAi(JSON.parse(JSON.stringify(twice ? { ...plan, walls: [], openings: [] } : plan)), data, image.width, image.height), after = quick(r.plan);
      if (r.source === 'ai' && after.score > start.score) { now = r.plan; now.scaleSet ||= r.scaleRead; done.push({ action: { do: 'read' }, text: `Read the whole plan again: ${after.L.rooms.length} rooms`, box: null, by: 'ai' }); } else note = 'The AI could not read this plan better.';
    } else {
      const frame = pictureFrame(image), examples = [...new Map([...known.map((h) => h.entry), ...[...entries].sort((p, q) => q.uses - p.uses)].map((e) => [e.id, e])).values()].slice(0, 6);
      const text = `${place ? `${place}\n` : ''}Plan data (thousandths of the picture; walls [id,x1,y1,x2,y2], openings [id,type,x,y,width in metres], stairs [id,x1,y1,x2,y2,way it climbs on the page,place in climbing order], furniture is not listed):\n${JSON.stringify(describe(now, null, frame))}\n\nMissing according to the program:\n${missing.map((m) => `- ${m.text}`).join('\n') || '- nothing certain'}`;
      const answer = await send('api/ai/fix', { text, pictures: [{ caption: 'Picture 1: the floor plan', mimeType: 'image/jpeg', data: jpeg(image, 1200, (x, k, c) => x.drawImage(image, 0, 0, c.width, c.height)) }, { caption: 'Picture 2: what was found', mimeType: 'image/jpeg', data: overlay(image, now) }, ...examples.map((e) => ({ caption: `Known symbol: ${PIECES[e.value][0]} (${e.value}), back at the top`, mimeType: 'image/png', data: e.image.split(',')[1] }))] }, signal);
      alerts = (Array.isArray(answer.warnings) ? answer.warnings : []).filter((t) => typeof t === 'string' && t.trim()).slice(0, 4).map((t) => t.replace(/[<>\u0000-\u001f]/g, ' ').trim().slice(0, 160));
      say('Checking each fix'); const r = await run(now, tidyNames(placeIn(answer.changes, frame), quick(now).L), { keep: proven, pause: breathe }); now = r.plan; done.push(...r.done.map((d) => ({ ...d, by: 'ai' }))); refused.push(...r.refused);
      if (r.refused.some((q) => /stairs$/.test(q.action?.do))) alerts = alerts.filter((t) => !/stair|flight/i.test(t)); // the ones there were checked and are better
      if (!r.done.length) { const why = [...new Set(r.refused.map((q) => q.why))].slice(0, 2).join(' '); note = r.refused.length ? `The AI suggested ${r.refused.length} ${r.refused.length === 1 ? 'change' : 'changes'}, but none fitted this plan, so it was left as it was. ${why}` : 'The AI compared the plan with your picture and found nothing to change.'; }
    }
  } catch (e) { note = signal?.aborted ? 'Stopped.' : `The AI could not help this time. ${e.message}`; }
  return { plan: now, done, refused, note, alerts };
}

// ---- Chat ----
const HELP = 'Try “make the kitchen bigger”, “add a bathroom beside bedroom 2”, “put a desk in bedroom 1”, or “create a 3-bedroom house, 30 x 40 feet, two floors, with parking”.';
// Answers one message. Returns { text, changes?, plan?, home? }; the caller applies them.
export async function answer(message, { plan, pieces, ground, ai, history, floor, floors, capture=false }) {
  const simple = understand(message); const newHome=/\b(?:create|design|build|generate|draw)\b.*\b(?:new|another|separate)\b.*\b(?:home|house|plan|villa|apartment)\b/i.test(message); let reply = '', actions = null, brief = null, problem = '';
  if (simple?.actions) actions = simple.actions;
  else if (ai) try {
    const frame = metreFrame(plan), text = `${capture&&!newHome?'This is a captured room, preserve the observed layout. Modify this existing plan unless the user explicitly requests a separate new home. Do not invent unseen rooms or measurements. ':''}Open home, ${floor}${floors > 1 ? ` (one of ${floors} floors; changes apply to this one)` : ''}. Plan data in metres (walls [id,x1,y1,x2,y2], openings [id,type,x,y,width], furniture [id,kind,x,y]):\n${JSON.stringify(describe(plan, pieces, frame, 2))}\n\nConversation so far:\n${history.slice(-6).map((h) => `${h.me ? 'User' : 'You'}: ${h.text.slice(0, 500)}`).join('\n') || '(none)'}\n\nUser: ${message.slice(0, 1000)}`;
    const r = await send('api/ai/chat', { text }); reply = typeof r.reply === 'string' ? r.reply.slice(0, 600) : ''; if (r.home?.floors?.length && (!capture||newHome)) brief = r.home; else if (r.changes?.length) actions = placeIn(r.changes, frame);
  } catch (e) { problem = e.message; }
  if (!actions && !brief && simple?.brief && (!capture||newHome)) brief = simple.brief;
  if (brief) try { const { plans, note } = layOut(brief), size = outside(plans[0]), rooms = plans.flatMap((p) => layoutOf(p).rooms); const some = (list, one) => `${list.length} ${one}${list.length === 1 ? '' : 's'}`; return { byDevice: Boolean(problem), home: { plans, names: floorNames(plans.length) }, text: `Here is a new home of ${size}${plans.length > 1 ? ` with ${plans.length} floors` : ''}: ${some(rooms.filter((r) => r.type === 'bedroom'), 'bedroom')}, ${some(rooms.filter((r) => r.type === 'bathroom'), 'bathroom')} and ${some(rooms.filter((r) => !['bedroom', 'bathroom', 'hallway'].includes(r.type)), 'other room')}.${note ? ` ${note}` : ''}${problem ? ' The AI could not be reached, so this was made on this device from your words.' : ''}` }; } catch (e) { if (!(e instanceof NoRoom)) throw e; return { text: e.message }; }
  if (actions) {
    if (!plan.walls.length) return { text: 'There is no home open yet. Import a plan, or ask me to create a house.' };
    const r = await run(plan, actions, { ground, pause: breathe }), bad = r.refused.map((q) => q.why); if (!r.done.length) return { text: [...new Set(bad)].join(' ') || 'I could not make that change.' };
    return { text: bad.length ? `Done, except: ${[...new Set(bad)].join(' ')}` : 'Done.', changes: r.done, plan: r.plan };
  }
  return { text: reply || (capture&&!newHome&&!actions?'I can refine the captured design with requests such as “make the living room bigger by 10%”, “put a sofa in the living room”, or “use oak flooring in the living room”. For exact dimensions and detected openings, choose Refine scan. '+(problem||''):problem ? `The AI could not answer. ${problem} Simple requests still work. ${HELP}` : `I did not understand that. ${HELP}`) };
}
const outside = (p) => { const g = toMetres(p); return `${(g.width - 2 + 0.15).toFixed(1)} by ${(g.depth - 2 + 0.15).toFixed(1)} m`; };

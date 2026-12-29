// The "Plan check" window, between reading a picture and building the home. It shows what is sure, what was repaired and
// what only the owner can answer. The plan is used once every question has an answer; "Not sure" is one too.
import { applyChanges, checkPlan, sizeFrom } from './check.js';
import { outerSize } from './model.js';
import { viewer } from './pickfloors.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const NAMES = { printed: 'the sizes printed on the plan', doors: 'the doors', stairs: 'the stairs' }, FOOT = 0.3048;

// pixels: the picture, dark on light. tall: how much taller the printed sizes say it should be.
// Resolves to { plan, repaired: [text], doubts: [text], stretch }; with stretch, the picture is to be put right and read again.
export async function reviewPlan({ plan, picture, pixels, votes = [], tall = 1, title = '', askSize = true }) {
  const { plan: base, size, repairs, questions } = checkPlan(plan, pixels, votes);
  if (tall !== 1) { const xs = base.walls.flatMap((w) => [w.x1, w.x2]), ys = base.walls.flatMap((w) => [w.y1, w.y2]), x = (Math.min(...xs) + Math.max(...xs)) / 2; questions.unshift({ id: 'tall', kind: 'tall', text: `The printed room sizes do not fit the shapes drawn. The picture may be ${tall > 1 ? 'squashed' : 'stretched'} from top to bottom by about ${Math.round(Math.abs(1 - 1 / tall) * 100)}%.`, line: { x1: x, x2: x, y1: Math.min(...ys), y2: Math.max(...ys) }, options: [['Put it right', []], ['It is fine as it is', []]] }); }
  const sizing = askSize && !size.sure && base.walls.length > 2;
  if (!repairs.length && !questions.length && !sizing) return { plan: base, repaired: [], doubts: [] };
  const off = new Set(), answers = new Map(), cards = [], d = $('checkDialog'), go = $('checkGo'); let metres = null, wide = true, unit = 'm', chosen = null;
  const result = () => { const c = [...repairs.filter((r) => !off.has(r.id)).map((r) => r.change), ...questions.flatMap((q) => answers.get(q.id)?.changes ?? [])]; if (metres > 0) { const s = sizeFrom(base, metres, wide); if (s) c.push(s); } return applyChanges(base, c); };
  const open = () => questions.filter((q) => !answers.has(q.id)).length + (sizing && metres === null ? 1 : 0);

  const paint = (c, s, x, y) => {
    const P = (px, py) => [x + px * s, y + py * s], stroke = (l, colour, width, dash = []) => { c.beginPath(); c.moveTo(...P(l.x1, l.y1)); c.lineTo(...P(l.x2, l.y2)); c.strokeStyle = colour; c.lineWidth = width; c.setLineDash(dash); c.lineCap = 'round'; c.stroke(); c.setLineDash([]); };
    c.fillStyle = '#ffffff8c'; c.fillRect(x, y, picture.width * s, picture.height * s); const sure = css('--yes');
    for (const w of base.walls) {
      const n = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, at = (a) => ({ x: w.x1 + ((w.x2 - w.x1) * a) / n, y: w.y1 + ((w.y2 - w.y1) * a) / n }), holes = base.openings.filter((o) => o.wall === w.id).sort((p, q) => p.pos - q.pos); let from = 0;
      const line = (a, b, colour, k) => { const p = at(a), q = at(b); stroke({ x1: p.x, y1: p.y, x2: q.x, y2: q.y }, colour, k); };
      for (const o of holes) { if (o.pos - o.width / 2 > from) line(from, o.pos - o.width / 2, sure, 4); line(o.pos - o.width / 2, o.pos + o.width / 2, '#7fb59f', 2); from = o.pos + o.width / 2; } if (from < n) line(from, n, sure, 4);
    }
    for (const r of repairs) stroke(r.line, off.has(r.id) ? '#9aa3a0' : '#1f6fd1', 7, off.has(r.id) ? [6, 6] : []);
    questions.map((q, i) => [q, i]).sort(([a], [b]) => (a.id === chosen) - (b.id === chosen)).forEach(([q, i]) => {
      const done = answers.has(q.id), colour = done ? css('--green') : '#d9660a', m = P((q.line.x1 + q.line.x2) / 2, (q.line.y1 + q.line.y2) / 2); stroke(q.line, colour, 7, [2, 10]);
      c.beginPath(); c.arc(...m, chosen === q.id ? 17 : 13, 0, 7); c.fillStyle = colour; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#fff'; c.stroke(); c.fillStyle = '#fff'; c.font = '700 14px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(i + 1), m[0], m[1] + 0.5);
    });
    if (sizing) { // the side that is being measured
      const xs = base.walls.flatMap((w) => [w.x1, w.x2]), ys = base.walls.flatMap((w) => [w.y1, w.y2]), a = [Math.min(...xs), Math.min(...ys)], b = [Math.max(...xs), Math.max(...ys)], gap = 14 / s, top = Math.max(gap / 2, a[1] - gap), left = Math.max(gap / 2, a[0] - gap), l = wide ? { x1: a[0], x2: b[0], y1: top, y2: top } : { x1: left, x2: left, y1: a[1], y2: b[1] };
      stroke(l, metres === null ? '#d9660a' : css('--green'), 3); for (const [px, py] of [[l.x1, l.y1], [l.x2, l.y2]]) { c.beginPath(); c.arc(...P(px, py), 5, 0, 7); c.fillStyle = metres === null ? '#d9660a' : css('--green'); c.fill(); }
    }
  };
  const share = el('span', { className: 'share' }), b = (label, name, onclick) => { const e = el('button', { type: 'button', className: 'plain', ariaLabel: label, title: label, onclick }); e.innerHTML = `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`; return e; };
  const view = viewer(picture, (px, py) => { const near = questions.map((q) => ({ q, d: Math.hypot((q.line.x1 + q.line.x2) / 2 - px, (q.line.y1 + q.line.y2) / 2 - py) })).sort((a, b) => a.d - b.d)[0]; if (near && near.d < Math.max(picture.width, picture.height) * 0.06) choose(near.q, true); }, (k) => { share.textContent = `${Math.round(k * 100)}%`; }, paint);
  view.canvas.ariaLabel = 'Your plan with what was found on it. Plus and minus zoom, arrow keys move.';
  function choose(q, scroll) { chosen = q?.id ?? null; for (const c of cards) c.box.classList.toggle('on', c.id === chosen); if (scroll) cards.find((c) => c.id === chosen)?.box.scrollIntoView({ block: 'nearest' }); view.draw(); }
  function show() {
    const left = open(); go.disabled = left > 0; go.lastElementChild.textContent = left ? `${left} ${left === 1 ? 'question' : 'questions'} left` : 'Use this plan'; for (const c of cards) c.update(); view.draw();
  }

  const list = [];
  if (sizing) {
    const about = (k, o = outerSize(base)) => ((wide ? o.w : o.h) * k) / (unit === 'm' ? 1 : FOOT), field = el('input', { type: 'number', min: 1, max: 700, step: 'any', inputMode: 'decimal', ariaLabel: 'Real length' }), side = el('select', { ariaLabel: 'Which side' }, el('option', { value: 'w', textContent: 'Width' }), el('option', { value: 'd', textContent: 'Depth' })), units = el('select', { ariaLabel: 'Unit' }, el('option', { value: 'm', textContent: 'm' }), el('option', { value: 'ft', textContent: 'ft' })), hint = el('p', { className: 'note' }), skip = el('button', { type: 'button', textContent: 'Not sure' });
    const take = () => { const v = Number(field.value); metres = field.value && v > 0 ? v * (unit === 'm' ? 1 : FOOT) : null; if (metres !== null && (metres < 2 || metres > 200)) metres = null; show(); };
    field.oninput = take; side.onchange = () => { wide = side.value === 'w'; take(); }; units.onchange = () => { unit = units.value; take(); }; skip.onclick = () => { field.value = ''; metres = metres === 0 ? null : 0; show(); };
    const why = size.by === 'printed' ? 'The size printed on the plan does not fit its doors and stairs, so it may have been misread.' : 'No size could be read from this picture.';
    const box = el('div', { className: 'ask', onfocusin: () => choose({ id: 'size' }) }, el('strong', { textContent: 'How big is the home, outside to outside?' }), el('p', { textContent: `${why} One real measurement sets everything right.` }), el('div', { className: 'sizeRow' }, side, field, units), hint, el('div', { className: 'opts' }, skip));
    cards.push({ id: 'size', box, update() { box.classList.toggle('done', metres !== null); skip.setAttribute('aria-pressed', metres === 0); const c = size.choices; hint.textContent = c.length ? `${metres === 0 ? 'The estimate is used. ' : ''}Judging by ${c.map((q) => `${NAMES[q.from]}, about ${about(q.k).toFixed(unit === 'm' ? 1 : 0)} ${unit}`).join('; by ')}.` : metres === 0 ? 'A rough estimate is used.' : ''; } }); list.push(box);
  }
  questions.forEach((q, i) => {
    const opts = [...q.options.map(([label, changes]) => ({ label, changes })), { label: 'Not sure', changes: [], doubt: true }], buttons = opts.map((o) => el('button', { type: 'button', textContent: o.label, onclick: () => { if (answers.get(q.id) === o) answers.delete(q.id); else answers.set(q.id, o); choose(q); show(); } }));
    const box = el('div', { className: 'ask', onclick: () => choose(q), onfocusin: () => choose(q) }, el('strong', {}, el('b', { textContent: i + 1 }), el('span', { textContent: q.text })), el('div', { className: 'opts' }, ...buttons));
    cards.push({ id: q.id, box, update() { box.classList.toggle('done', answers.has(q.id)); buttons.forEach((b, n) => b.setAttribute('aria-pressed', answers.get(q.id) === opts[n])); } }); list.push(box);
  });
  if (repairs.length) {
    list.push(el('h3', { textContent: `Repaired from the picture (${repairs.length})` }));
    for (const r of repairs) { const b = el('button', { type: 'button', onclick: () => { if (!off.delete(r.id)) off.add(r.id); show(); } }), box = el('div', { className: 'ask fixed' }, el('p', { textContent: r.text }), b); cards.push({ id: r.id, box, update() { b.textContent = off.has(r.id) ? 'Repair again' : 'Undo'; box.classList.toggle('undone', off.has(r.id)); } }); list.push(box); }
  }
  $('checkTitle').textContent = title ? `Plan check: ${title}` : 'Plan check'; $('checkFrame').replaceChildren(view.canvas); $('checkZoom').replaceChildren(b('Zoom out', 'minus', () => view.zoom(1 / 1.4)), share, b('Zoom in', 'plus', () => view.zoom(1.4)), b('Fit to view', 'fit', view.fit)); $('checkList').replaceChildren(...list); $('checkList').scrollTop = 0;
  return new Promise((done) => {
    go.onclick = () => d.close();
    d.onclose = () => { view.end(); done({ stretch: answers.get('tall')?.label === 'Put it right', plan: result(), repaired: repairs.filter((r) => !off.has(r.id)).map((r) => r.text), doubts: questions.filter((q) => !answers.has(q.id) || answers.get(q.id).doubt).map((q) => q.text) }); };
    d.showModal(); show();
  });
}

// The window for a picture that holds several floor plans. Each plan can be zoomed and moved, and is chosen by a click:
// lowest floor first. A second click clears a plan, and the floors above it move down.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const icon = (id) => { const t = document.createElement('template'); t.innerHTML = `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`; return t.content.firstChild; };

// The part of a picture that has something drawn on it, so that the plan fills its frame.
export function drawnPart(c) {
  const k = Math.min(1, 300 / Math.max(c.width, c.height)), s = document.createElement('canvas'); s.width = Math.max(1, Math.round(c.width * k)); s.height = Math.max(1, Math.round(c.height * k));
  const x = s.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, s.width, s.height); const { data } = x.getImageData(0, 0, s.width, s.height); let a = s.width, b = s.height, p = 0, q = 0;
  for (let j = 0; j < s.height; j++) for (let i = 0; i < s.width; i++) { const n = (j * s.width + i) * 4; if (Math.min(data[n], data[n + 1], data[n + 2]) < 215) { a = Math.min(a, i); p = Math.max(p, i + 1); b = Math.min(b, j); q = Math.max(q, j + 1); } }
  if (p - a < s.width * 0.2 || q - b < s.height * 0.2) return { x: 0, y: 0, w: c.width, h: c.height }; const m = 6; a = Math.max(0, a - m); b = Math.max(0, b - m); p = Math.min(s.width, p + m); q = Math.min(s.height, q + m); return { x: a / k, y: b / k, w: (p - a) / k, h: (q - b) / k };
}
// A picture in a frame. Scroll or pinch to zoom, drag to move; a plain click calls onClick.
// onClick gets the place in the picture; paint, if given, draws on top.
export function viewer(picture, onClick, onZoom, paint = null) {
  const canvas = el('canvas', { className: 'look', tabIndex: 0, ariaLabel: 'Floor plan. Plus and minus zoom, arrow keys move, Enter chooses it.' }), part = drawnPart(picture), touch = new Map(); let s = 1, x = 0, y = 0, base = 1, moved = false, gap = 0;
  const size = () => [canvas.clientWidth, canvas.clientHeight];
  function draw() {
    const [W, H] = size(), r = devicePixelRatio || 1; if (!W) return; if (canvas.width !== Math.round(W * r) || canvas.height !== Math.round(H * r)) { canvas.width = Math.round(W * r); canvas.height = Math.round(H * r); }
    const c = canvas.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, W, H); c.imageSmoothingQuality = 'high'; c.drawImage(picture, x, y, picture.width * s, picture.height * s); paint?.(c, s, x, y); onZoom(s / base); const near = s > base * 1.01; canvas.style.cursor = near ? 'grab' : 'pointer'; canvas.style.touchAction = near ? 'none' : 'pan-y'; // on a phone, a plan at its full size lets the window scroll
  }
  function hold() { const [W, H] = size(), lim = (v, at, len, view) => { const a = -at * s, b = view - (at + len) * s; return len * s <= view ? (a + b) / 2 : Math.min(a + 40, Math.max(b - 40, v)); }; x = lim(x, part.x, part.w, W); y = lim(y, part.y, part.h, H); }
  function fit() { const [W, H] = size(); if (!W) return; s = base = Math.min(W / part.w, H / part.h); x = y = 0; hold(); draw(); }
  function zoom(k, cx = size()[0] / 2, cy = size()[1] / 2) { const n = Math.min(base * 10, Math.max(base, s * k)); x = cx - ((cx - x) * n) / s; y = cy - ((cy - y) * n) / s; s = n; hold(); draw(); }
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0018), ...at(e)); }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => { if (e.button) return; canvas.setPointerCapture(e.pointerId); touch.set(e.pointerId, at(e)); if (touch.size === 1) moved = false; gap = 0; });
  canvas.addEventListener('pointermove', (e) => {
    const was = touch.get(e.pointerId); if (!was) return; const now = at(e);
    if (touch.size > 1) { touch.set(e.pointerId, now); const [p, q] = [...touch.values()], d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (gap) zoom(d / gap, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2); gap = d; moved = true; return; }
    if (!moved && Math.hypot(now[0] - was[0], now[1] - was[1]) < 5) return; moved = true; touch.set(e.pointerId, now); x += now[0] - was[0]; y += now[1] - was[1]; hold(); draw();
  });
  canvas.addEventListener('pointerup', (e) => { if (!touch.delete(e.pointerId)) return; gap = 0; if (!moved && !touch.size) { const [a, b] = at(e); onClick((a - x) / s, (b - y) / s); } }); canvas.addEventListener('pointercancel', (e) => touch.delete(e.pointerId));
  canvas.addEventListener('keydown', (e) => {
    const go = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (e.key === 'Enter' || e.key === ' ') onClick(); else if (e.key === '+' || e.key === '=') zoom(1.4); else if (e.key === '-') zoom(1 / 1.4); else if (e.key === '0') fit(); else if (go) { x += go[0]; y += go[1]; hold(); draw(); } else return; e.preventDefault();
  });
  const watch = new ResizeObserver(() => { if (s <= base * 1.01) fit(); else { hold(); draw(); } }); watch.observe(canvas);
  return { canvas, zoom, fit, draw, end: () => watch.disconnect() };
}
// parts: one canvas per plan. storey(i): the name of the i-th floor. Resolves to the numbers of the chosen plans, lowest first, or null.
export function pickFloors(parts, storey) {
  const d = $('sheetsDialog'), picked = [], go = $('sheetsAll'); $('sheetsTitle').textContent = `This picture holds ${parts.length} floor plans`;
  const tiles = parts.map((c, i) => {
    const toggle = () => { const n = picked.indexOf(i); if (n < 0) picked.push(i); else picked.splice(n, 1); show(); }, share = el('span', { className: 'share' }), v = viewer(c, toggle, (k) => { share.textContent = `${Math.round(k * 100)}%`; });
    const b = (name, id, onclick) => el('button', { className: 'plain', ariaLabel: `${name}, plan ${i + 1}`, title: name, onclick }, icon(id)), choose = el('button', { className: 'choose', onclick: toggle }), mark = el('b');
    return { v, choose, mark, box: el('div', { className: 'sheet' }, el('div', { className: 'frame' }, v.canvas, mark, el('div', { className: 'zoomer' }, b('Zoom out', 'minus', () => v.zoom(1 / 1.4)), share, b('Zoom in', 'plus', () => v.zoom(1.4)), b('Fit to view', 'fit', v.fit))), choose) };
  });
  function show() {
    tiles.forEach((t, i) => { const n = picked.indexOf(i), on = n >= 0; t.box.classList.toggle('on', on); t.choose.setAttribute('aria-pressed', on); t.mark.textContent = on ? n + 1 : ''; t.choose.textContent = on ? `${storey(n)}. Click to clear` : `Choose as ${storey(picked.length).toLowerCase()}`; });
    go.disabled = !picked.length; go.lastElementChild.textContent = picked.length > 1 ? `Build these ${picked.length} floors` : picked.length ? 'Build only this floor' : 'Choose the ground floor first'; $('sheetsClear').disabled = !picked.length;
  }
  return new Promise((done) => {
    let answer = null; $('sheetList').style.setProperty('--n', Math.min(parts.length, 3)); $('sheetList').replaceChildren(...tiles.map((t) => t.box)); show();
    go.onclick = () => { answer = [...picked]; d.close(); }; $('sheetsClear').onclick = () => { picked.length = 0; tiles.forEach((t) => t.v.fit()); show(); };
    d.onclose = () => { tiles.forEach((t) => t.v.end()); done(answer); }; d.showModal();
  });
}

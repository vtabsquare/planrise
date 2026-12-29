// 2D plan editor. Works in image pixels; plan.mPerPx turns them into metres.
import { areaText, lengthOf, sizeText } from './measure.js';
import { slider } from './slide.js';
import { cutOut, pieceAt, stretch } from './pieces.js';
import { PIECES, SIDES } from './furnish.js';
import { AREAS, newId, wallLength, nearestOnWalls, planBounds, moveOpening, resizeOpening, climbs } from './model.js';
import { runOf, readStairs, moveStairs, fitStairs, rotateStairs, newStairs } from './stairs.js';
import { dark, inverted, onTheme } from './tone.js';

// The colours of the drawing, for the light and the dark theme.
const PAPER = { dot: '#c3c7db', sheet: '#e9ebf5', wall: '#2b3144', accent: '#5a4de6', on: '#ffffff', bad: '#b8431c', stairs: '#0d7a6b', window: '#2f7fb5', door: '#8a5a2b', piece: '#ffffffb8', pieceLine: '#8a8f9e', green: '#3f8a45', outdoor: '#96601d', areas: { garden: '#2e7d32', pool: '#1f7fa3', driveway: '#5f636b', path: '#77705f', paved: '#77705f', void: '#4a5164' } };
const NIGHT = { dot: '#2a3245', sheet: '#0e121b', wall: '#dbe1ef', accent: '#a79dff', on: '#14122b', bad: '#ff8b66', stairs: '#3fc9b3', window: '#62b4ec', door: '#d9a066', piece: '#1d2537cc', pieceLine: '#7d88a3', green: '#6cc074', outdoor: '#d7a05a', areas: { garden: '#5fbf67', pool: '#4fb4dc', driveway: '#98a0b0', path: '#b3a98f', paved: '#b3a98f', void: '#8b95ad' } };

const HINTS = {
  select: 'Click anything to change it. Drag to move it, or drag its corners to resize it. Drag empty space to move the plan.',
  erase: 'Click anything on the plan to remove it. Undo brings it back.',
  wall: 'Drag to draw a wall. Lines snap straight and to nearby corners.',
  door: 'Click a wall to add a door.', window: 'Click a wall to add a window.', opening: 'Click a wall to add a gap with no door.',
  crop: 'Drag a box around the floor you want. Only that part is read again.',
  area: 'Drag a box on the plan to place it.',
  stairs: 'Click where the stairs should stand, or drag from the bottom step to the top.', steps: 'Drag from the ground up to the door or porch.',
  split: 'Drag a line across an open space. Each side becomes its own room, with no wall.',
  piece: 'Click where it should stand. Drag it afterwards to move it.',
  align: 'Drag the purple outline of the floor below until it matches this floor.',
  measure: 'Drag along something you know the real length of.',
};
export function createEditor(canvas, { onChange, onLive, onSelect, onMeasure, onCrop, onPlace, onHistory, onStep, onRoom, roomAt, insets, hintEl }) {
  const ctx = canvas.getContext('2d');
  let plan = null, image = null, rooms = [], showImage = true, tool = 'select', sel = null, drag = null, history = [], future = [], hover = null, option = null, auto = [], ghost = null, strips = [];
  const kept = new WeakMap(); // undo steps of each floor
  let s = 1, ox = 0, oy = 0, showPieces = true, showGhost = true, counts = new Map(); // counts: the steps each flight really gets
  const wallOf = (o) => plan.walls.find((w) => w.id === o.wall);
  const P = (x, y) => [x * s + ox, y * s + oy];
  const toPlan = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - ox) / s, y: (e.clientY - r.top - oy) / s }; };
  const pointOn = (w, d) => { const L = wallLength(w) || 1; return [w.x1 + (w.x2 - w.x1) * d / L, w.y1 + (w.y2 - w.y1) * d / L]; };

  let marks = []; // what the AI changed last
  const snapshot = () => JSON.stringify(Object.fromEntries(['walls', 'openings', 'stairs', 'areas', 'rooms', 'splits', 'furniture', 'wallHeight', 'align', 'mPerPx', 'scaleSet'].map((k) => [k, plan[k] ?? null])));
  // Furniture is arranged automatically until the user changes a piece; from then on it is part of the plan.
  const pieces = () => plan.furniture ?? auto, own = () => { plan.furniture ??= auto.map((f) => ({ ...f })); };
  const pieceBox = (f) => { const k = 1 / plan.mPerPx, [ix, iz] = SIDES[f.side], w = f.w * k, d = f.d * k; return ix ? { x1: f.x + Math.min(0, ix * d), x2: f.x + Math.max(0, ix * d), y1: f.y - w / 2, y2: f.y + w / 2 } : { x1: f.x - w / 2, x2: f.x + w / 2, y1: f.y + Math.min(0, iz * d), y2: f.y + Math.max(0, iz * d) }; };
  const boxOf = (h) => {
    if (h?.kind === 'area') return plan.areas.find((q) => q.id === h.id);
    if (h?.kind === 'piece') { const f = pieces().find((q) => q.id === h.id); return f && pieceBox(f); }
    const run = h?.kind === 'stairs' ? runOf(plan, h.id) : []; return run.length ? readStairs(run).box : undefined;
  };
  const setBox = (h, b) => {
    if (h.kind === 'area') return void Object.assign(plan.areas.find((q) => q.id === h.id), b);
    if (h.kind === 'stairs') { fitStairs(plan, h.id, b); const f = plan.stairs.find((q) => q.id === h.id); if (f.out) f.steps = stepCount(f); return; }
    own(); const f = plan.furniture.find((q) => q.id === h.id), [ix, iz] = SIDES[f.side], W = b.x2 - b.x1, H = b.y2 - b.y1, m = plan.mPerPx; f.placed = true;
    f.w = (ix ? H : W) * m; f.d = (ix ? W : H) * m; f.x = ix ? (ix > 0 ? b.x1 : b.x2) : (b.x1 + b.x2) / 2; f.y = ix ? (b.y1 + b.y2) / 2 : iz > 0 ? b.y1 : b.y2;
  };
  function addPiece(kind, x, y, more = {}) {
    const [, w, d, h] = PIECES[kind] ?? PIECES.plant; remember(); own(); const f = { id: newId('f'), kind, w, d, h, side: 0, ...more, placed: true }, [ix, iz] = SIDES[f.side];
    f.x = x - (ix * f.d) / 2 / plan.mPerPx; f.y = y - (iz * f.d) / 2 / plan.mPerPx; plan.furniture.push(f); sel = { kind: 'piece', id: f.id }; changed(); select(sel);
  }
  const remember = (snap = snapshot()) => { marks = []; history.push(snap ?? snapshot()); if (history.length > 60) history.shift(); future.length = 0; onHistory(true, false); };
  // The sizes of the rooms follow while a wall is dragged.
  let waiting = 0; const live = () => { if (!waiting && onLive) waiting = setTimeout(() => { waiting = 0; if (drag?.moved) onLive(); }, 60); };
  const changed = () => { onChange(); draw(); };
  // A wall is chosen in pieces: the part of it that belongs to the room beside the click.
  const piece = (h) => { const w = h?.kind === 'wall' && plan.walls.find((q) => q.id === h.id); return w ? stretch(w, h.part ?? [0, wallLength(w)]) : null; };
  const single = () => { if (sel?.kind === 'wall' && sel.part) { cutOut(plan, sel.id, sel.part); sel = { kind: 'wall', id: sel.id }; } };
  const select = (v) => { if (v?.kind === 'wall' && !v.part && Number.isFinite(v.at)) { const w = plan.walls.find((q) => q.id === v.id); v = { kind: 'wall', id: v.id, part: w && pieceAt(plan, w, v.at / plan.mPerPx) }; } sel = v; strips = []; onSelect(v); draw(); };

  function hit(x, y) {
    const r = 9 / s;
    if (sel?.kind === 'wall') { const w = piece(sel); if (w) for (const end of [1, 2]) if (Math.hypot(w['x' + end] - x, w['y' + end] - y) < r * 1.4) return { kind: 'end', id: w.id, end }; }
    if (sel?.kind === 'opening') { const o = plan.openings.find((q) => q.id === sel.id), w = o && wallOf(o); if (w) for (const end of [1, 2]) { const [a, b] = pointOn(w, o.pos + (end === 1 ? -1 : 1) * o.width / 2); if (Math.hypot(a - x, b - y) < Math.min(r, o.width * 0.25)) return { kind: 'size', id: o.id, end }; } }
    { const b = boxOf(sel); if (b) for (const [cx, cy] of [[1, 1], [2, 1], [1, 2], [2, 2]]) if (Math.hypot(b[`x${cx}`] - x, b[`y${cy}`] - y) < Math.min(r * 1.3, sel.kind === 'piece' ? Math.min(b.x2 - b.x1, b.y2 - b.y1) * 0.3 : Infinity)) return { kind: 'corner', id: sel.id, cx, cy, of: sel.kind }; }
    for (const o of plan.openings) {
      const w = wallOf(o); if (!w) continue;
      const q = nearestOnWalls([w], x, y);
      if (q && q.d < Math.max(w.t / 2, r) && Math.abs(q.pos - o.pos) < o.width / 2) return { kind: 'opening', id: o.id };
    }
    const n = nearestOnWalls(plan.walls, x, y);
    if (n && n.d < Math.max(n.wall.t / 2, r)) return { kind: 'wall', id: n.wall.id, part: pieceAt(plan, n.wall, n.pos) };
    const free = ['select', 'erase', 'piece'].includes(tool), line = free && nearestOnWalls(plan.splits, x, y);
    if (line && line.d < r) return { kind: 'split', id: line.wall.id };
    const item = free && [...pieces()].reverse().find((q) => { const b = pieceBox(q); return x > b.x1 && x < b.x2 && y > b.y1 && y < b.y2; });
    if (item) return { kind: 'piece', id: item.id };
    const f = ['select', 'erase'].includes(tool) && plan.stairs.find((q) => x > q.x1 && x < q.x2 && y > q.y1 && y < q.y2);
    if (f) return { kind: 'stairs', id: f.id };
    const g = ['select', 'erase'].includes(tool) && plan.areas.find((q) => x > q.x1 && x < q.x2 && y > q.y1 && y < q.y2);
    return g ? { kind: 'area', id: g.id } : null;
  }
  function snap(p, from, skip) {
    let { x, y } = p; const r = 12 / s;
    if (from) { if (Math.abs(x - from.x) < Math.abs(y - from.y) * 0.2) x = from.x; else if (Math.abs(y - from.y) < Math.abs(x - from.x) * 0.2) y = from.y; }
    for (const w of plan.walls) if (w.id !== skip) for (const [cx, cy] of [[w.x1, w.y1], [w.x2, w.y2]]) if (Math.hypot(cx - p.x, cy - p.y) < r) return { x: cx, y: cy };
    const n = nearestOnWalls(plan.walls.filter((w) => w.id !== skip), x, y);
    if (n && n.d < r) { // land on the crossing wall without bending the new one
      const [qx, qy] = pointOn(n.wall, n.pos), vertical = Math.abs(n.wall.x2 - n.wall.x1) < 1;
      return vertical ? { x: qx, y } : Math.abs(n.wall.y2 - n.wall.y1) < 1 ? { x, y: qy } : { x: qx, y: qy };
    }
    return { x, y };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!plan) return;
    canvas.focus({ preventScroll: true, focusVisible: false }); canvas.setPointerCapture(e.pointerId);
    const p = toPlan(e), before = snapshot();
    if (e.button === 1 || e.button === 2) { drag = { kind: 'pan', cx: e.clientX, cy: e.clientY }; return; }
    if (['wall', 'measure', 'crop', 'area', 'stairs', 'steps', 'split'].includes(tool)) { const a = tool === 'wall' || tool === 'split' ? snap(p) : p; drag = { kind: tool, a, b: a }; return; }
    if (tool === 'erase') { const h = hit(p.x, p.y); if (h) { hover = null; const what = nameOf(h); sel = h; hintEl.textContent = ''; remove(); if (h.kind !== 'wall') hintEl.textContent = `${what} removed. Click another, or Undo to bring it back.`; else if (!hintEl.textContent.startsWith('The wall')) hintEl.textContent = 'Wall removed. Click another, or Undo to bring it back.'; } else drag = { kind: 'pan', cx: e.clientX, cy: e.clientY }; return; }
    if (tool === 'align') { drag = { kind: 'align', last: p, before, moved: false }; return; }
    const on = hit(p.x, p.y);
    if (tool === 'piece' && on?.kind !== 'piece') {
      addPiece(option, p.x, p.y); return;
    }
    // an existing door or window is moved, not covered by a second one
    if (!['select', 'piece'].includes(tool) && !['opening', 'size'].includes(on?.kind)) {
      const n = nearestOnWalls(plan.walls, p.x, p.y);
      if (!n || n.d > Math.max(n.wall.t, 16 / s)) return;
      remember();
      const L = wallLength(n.wall), width = Math.min(L, { door: 0.9, window: 1.4, opening: 1.2 }[tool] / plan.mPerPx);
      const o = { id: newId('o'), wall: n.wall.id, type: tool, width, pos: Math.max(width / 2, Math.min(L - width / 2, n.pos)) };
      plan.openings.push(o); select({ kind: 'opening', id: o.id }); changed();
      return;
    }
    const h = on;
    if (!h) { drag = { kind: 'pan', cx: e.clientX, cy: e.clientY, click: p }; return; }
    if (!['end', 'size', 'corner'].includes(h.kind)) select(h);
    drag = { ...h, last: p, before, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) {
      if (!plan || !['select', 'erase', 'door', 'window', 'opening', 'piece'].includes(tool)) return;
      const p = toPlan(e); let h = hit(p.x, p.y); if (!['select', 'erase'].includes(tool) && (h?.kind === 'wall' || (tool === 'piece' && h?.kind !== 'piece'))) h = null;
      canvas.style.cursor = h ? (tool === 'erase' ? 'pointer' : 'move') : tool === 'select' || tool === 'erase' ? 'grab' : 'crosshair';
      if (h?.id !== hover?.id || h?.part?.[0] !== hover?.part?.[0]) { hover = h; draw(); }
      return;
    }
    const p = toPlan(e);
    if (drag.kind === 'pan') { if (Math.hypot(p.x - (drag.click?.x ?? p.x), p.y - (drag.click?.y ?? p.y)) * s > 4) drag.click = null; if (drag.click) return; ox += e.clientX - drag.cx; oy += e.clientY - drag.cy; drag.cx = e.clientX; drag.cy = e.clientY; }
    else if ('a' in drag && !['wall', 'split'].includes(drag.kind)) drag.b = p;
    else if ('a' in drag) drag.b = snap(p, drag.a);
    else {
      if (!drag.moved && Math.hypot(p.x - drag.last.x, p.y - drag.last.y) * s < 4) return;
      if (!drag.moved && ['wall', 'end'].includes(drag.kind)) single();
      drag.moved = true;
      if (drag.kind === 'opening') {
        moveOpening(plan, plan.openings.find((q) => q.id === drag.id), p.x, p.y, 12 / s);
      } else if (drag.kind === 'size') {
        const o = plan.openings.find((q) => q.id === drag.id), w = wallOf(o);
        resizeOpening(o, drag.end, nearestOnWalls([w], p.x, p.y).pos, wallLength(w), 0.3 / plan.mPerPx);
      } else if (drag.kind === 'align') { plan.align.x += p.x - drag.last.x; plan.align.y += p.y - drag.last.y; drag.last = p;
      } else if (drag.kind === 'piece') { own(); const f = plan.furniture.find((q) => q.id === drag.id); f.placed = true; f.x += p.x - drag.last.x; f.y += p.y - drag.last.y; drag.last = p;
      } else if (drag.kind === 'corner') {
        const on = { kind: drag.of, id: drag.id }, b = { ...boxOf(on) }, least = (drag.of === 'stairs' && !plan.stairs.find((q) => q.id === drag.id).out ? 0.6 : drag.of === 'piece' ? 0.2 : 0.3) / plan.mPerPx, X = `x${drag.cx}`, Y = `y${drag.cy}`;
        b[X] = drag.cx === 1 ? Math.min(p.x, b.x2 - least) : Math.max(p.x, b.x1 + least); b[Y] = drag.cy === 1 ? Math.min(p.y, b.y2 - least) : Math.max(p.y, b.y1 + least);
        setBox(on, { x1: b.x1, x2: b.x2, y1: b.y1, y2: b.y2 });
      } else if (drag.kind === 'stairs') { drag.ids ??= runOf(plan, drag.id).map((f) => f.id); moveStairs(plan, drag.ids, p.x - drag.last.x, p.y - drag.last.y); drag.last = p;
      } else if (['area', 'split'].includes(drag.kind)) {
        const b = drag.kind === 'split' ? plan.splits.find((q) => q.id === drag.id) : boxOf(drag), dx = p.x - drag.last.x, dy = p.y - drag.last.y;
        b.x1 += dx; b.x2 += dx; b.y1 += dy; b.y2 += dy; if (b.start) b.start = { x: b.start.x + dx, y: b.start.y + dy }; drag.last = p;
      } else {
        const w = plan.walls.find((q) => q.id === drag.id);
        if (drag.kind === 'end') {
          const o = drag.end === 1 ? { x: w.x2, y: w.y2 } : { x: w.x1, y: w.y1 }, L = wallLength(w), q = snap(p, o, w.id);
          w['x' + drag.end] = q.x; w['y' + drag.end] = q.y;
          if (drag.end === 1) { const d = wallLength(w) - L; plan.openings.forEach((k) => { if (k.wall === w.id) k.pos += d; }); }
        } else {
          drag.slide ??= slider(plan, w.id) ?? {}; // straight walls slide sideways
          if (drag.slide.move) drag.slide.move(p[drag.slide.across] - drag.last[drag.slide.across]);
          else { const dx = p.x - drag.last.x, dy = p.y - drag.last.y; w.x1 += dx; w.x2 += dx; w.y1 += dy; w.y2 += dy; drag.last = p; }
        }
      }
      if (['wall', 'end'].includes(drag.kind)) live();
    }
    draw();
  });
  const stepCount = (b) => { const len = (b.along ? b.y2 - b.y1 : b.x2 - b.x1) * plan.mPerPx; return Math.max(b.out ? 1 : 3, Math.min(40, Math.round(len / (b.out ? 0.32 : 0.27)))); };
  const release = () => {
    const d = drag; drag = null; if (!d) return;
    if (d.kind === 'pan') { if (d.click && tool === 'select') { const r = roomAt(d.click.x, d.click.y); select(r ? { kind: 'room', id: r.id } : null); } draw(); return; }
    if ('a' in d && ['area', 'stairs', 'steps'].includes(d.kind)) {
      if (d.kind === 'stairs') { remember(); const id = newStairs(plan, { lstairs: 'l', ustairs: 'u' }[option] ?? 'straight', d.a, d.b, Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * s < 10); sel = { kind: 'stairs', id }; changed(); select(sel); return; }
      const k = 1 / plan.mPerPx, small = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * s < 10; // a click places a usual size
      if (small) { const [w, h] = d.kind === 'area' ? [4, 3] : d.kind === 'steps' ? [1.4, 0.7] : [1, 3.6]; d.b = { x: d.a.x + (w * k) / 2, y: d.a.y - (h * k) / 2 }; d.a = { x: d.a.x - (w * k) / 2, y: d.a.y + (h * k) / 2 }; }
      const b = { x1: Math.min(d.a.x, d.b.x), y1: Math.min(d.a.y, d.b.y), x2: Math.max(d.a.x, d.b.x), y2: Math.max(d.a.y, d.b.y) }; remember();
      if (d.kind === 'area') { const g = { id: newId('g'), ...b, kind: option ?? 'garden', name: { patio: 'Porch', garden: 'Garden', paved: 'Patio' }[option] ?? AREAS[option] ?? 'Garden' }; plan.areas.push(g); select({ kind: 'area', id: g.id }); }
      else {
        const along = d.kind === 'steps' ? (Math.abs(d.b.y - d.a.y) <= Math.abs(d.b.x - d.a.x) ? 1 : 0) : Math.abs(d.b.y - d.a.y) >= Math.abs(d.b.x - d.a.x) ? 1 : 0, up = (along ? d.b.y - d.a.y : d.b.x - d.a.x) >= 0 ? 1 : -1;
        const f = { id: newId('s'), ...b, along, ...(d.kind === 'steps' ? { out: true, up } : { start: along ? { x: (b.x1 + b.x2) / 2, y: d.a.y } : { x: d.a.x, y: (b.y1 + b.y2) / 2 } }) }; f.steps = stepCount(f); plan.stairs.push(f); select({ kind: 'stairs', id: f.id });
      }
      changed(); return;
    }
    if ('a' in d) {
      const len = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y);
      if (len * s > 10) {
        if (d.kind === 'measure') onMeasure(len);
        else if (d.kind === 'split') { remember(); for (const [a, b] of [['x', 'y'], ['y', 'x']]) if (Math.abs(d.a[a] - d.b[a]) < 0.08 * Math.abs(d.a[b] - d.b[b])) d.a = { ...d.a, [a]: d.b[a] }; const l = { id: newId('l'), x1: d.a.x, y1: d.a.y, x2: d.b.x, y2: d.b.y }; plan.splits.push(l); select({ kind: 'split', id: l.id }); changed(); }
        else if (d.kind === 'crop') onCrop({ x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), w: Math.abs(d.b.x - d.a.x), h: Math.abs(d.b.y - d.a.y) });
        else {
          remember();
          const w = { id: newId('w'), x1: d.a.x, y1: d.a.y, x2: d.b.x, y2: d.b.y, t: 0.12 / plan.mPerPx };
          plan.walls.push(w); select({ kind: 'wall', id: w.id }); changed();
        }
      }
    } else if (d.moved) { remember(d.before); changed(); onSelect(sel); }
    draw();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { if (hover && !drag) { hover = null; draw(); } });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); const r = canvas.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
    else if (e.key === 'Escape') { drag = null; select(null); }
  });

  function zoom(f, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) { const n = Math.min(20, Math.max(0.05, s * f)); f = n / s; ox = cx - (cx - ox) * f; oy = cy - (cy - oy) * f; s = n; draw(); }
  function fit(whole) {
    const b = (whole === true && image ? null : planBounds(plan)) ?? (image ? { x1: 0, y1: 0, x2: image.width, y2: image.height } : { x1: 0, y1: 0, x2: 600, y2: 450 });
    if (whole !== true && plan.walls.length) for (const g of plan.areas) { b.x1 = Math.min(b.x1, g.x1); b.y1 = Math.min(b.y1, g.y1); b.x2 = Math.max(b.x2, g.x2); b.y2 = Math.max(b.y2, g.y2); }
    const i = insets(), W = canvas.clientWidth - i.left - i.right, H = canvas.clientHeight - i.top - i.bottom; // the part not covered by toolbars
    s = Math.max(0.05, Math.min(W / (b.x2 - b.x1 || 1), H / (b.y2 - b.y1 || 1)));
    ox = i.left + W / 2 - s * (b.x1 + b.x2) / 2; oy = i.top + H / 2 - s * (b.y1 + b.y2) / 2; draw();
  }
  const nameOf = (h) => (h.kind === 'piece' ? PIECES[pieces().find((q) => q.id === h.id)?.kind]?.[0] ?? 'Furniture' : h.kind === 'split' ? 'Room split' : h.kind === 'stairs' ? (boxOf(h)?.out ? 'Outside steps' : 'Stairs') : h.kind === 'area' ? plan.areas.find((q) => q.id === h.id)?.name ?? 'Outdoor area' : h.kind === 'wall' || h.kind === 'end' ? 'Wall' : { door: 'Door', window: 'Window', sliding: 'Sliding door', garage: 'Garage door', opening: 'Gap' }[plan.openings.find((o) => o.id === h.id)?.type] ?? 'Item');
  // Tells the app where the selected item is, so its small menu can sit beside it.
  function place() {
    if (drag && drag.moved) return onPlace(null);
    if (sel?.kind === 'room') { const r = rooms.find((q) => q.id === sel.id), l = r?.strips() ?? []; if (!l.length) return onPlace(null); const x1 = Math.min(...l.map((q) => q[0])), x2 = Math.max(...l.map((q) => q[0] + q[2])), [x, y] = P((x1 + x2) / 2, Math.min(...l.map((q) => q[1]))); return onPlace({ x, y: y + 4, upright: false, name: r.name, clear: 0, room: true }); }
    const item = sel?.kind === 'piece' && pieces().find((q) => q.id === sel.id), l = sel?.kind === 'split' && plan.splits.find((q) => q.id === sel.id), f = item ? pieceBox(item) : l ? { x1: l.x1, x2: l.x2, y1: Math.min(l.y1, l.y2) } : boxOf(sel);
    if (f) { const [x, y] = P((f.x1 + f.x2) / 2, f.y1); return onPlace({ x, y, upright: false, name: nameOf(sel), clear: 0, turns: ['piece', 'stairs'].includes(sel.kind), copies: sel.kind === 'piece' }); }
    const o = sel?.kind === 'opening' && plan.openings.find((q) => q.id === sel.id), w = sel && (o ? wallOf(o) : piece(sel));
    if (!w || (drag && drag.moved)) return onPlace(null);
    const [x, y] = P(...pointOn(w, o ? o.pos : wallLength(w) / 2)); onPlace({ x, y, upright: Math.abs(w.y2 - w.y1) > Math.abs(w.x2 - w.x1), name: nameOf(sel), clear: o?.type === 'door' ? o.width * s : 0, turns: o?.type === 'door' });
  }
  function remove() {
    if (!sel) return; if (sel.kind === 'room') return onRoom(sel.id); remember(); let said = '';
    if (sel.kind === 'piece') { own(); plan.furniture = plan.furniture.filter((q) => q.id !== sel.id); select(null); changed(); return; }
    if (sel.kind === 'split') { plan.splits = plan.splits.filter((q) => q.id !== sel.id); select(null); changed(); return; }
    if (sel.kind === 'area') plan.areas = plan.areas.filter((q) => q.id !== sel.id);
    else if (sel.kind === 'stairs') { const ids = runOf(plan, sel.id).map((f) => f.id); plan.stairs = plan.stairs.filter((q) => !ids.includes(q.id)); }
    else if (sel.kind === 'wall') {
      // Where the wall kept a room closed, a dashed line stays, so the rooms keep their names and sizes.
      single(); const w = plan.walls.find((q) => q.id === sel.id), L = wallLength(w) || 1, d = w.t / 2 + 0.25 / plan.mPerPx, n = [-(w.y2 - w.y1) / L * d, (w.x2 - w.x1) / L * d], [a, b] = [1, -1].map((e) => roomAt((w.x1 + w.x2) / 2 + n[0] * e, (w.y1 + w.y2) / 2 + n[1] * e)?.id);
      if (a !== b) { plan.splits.push({ id: newId('l'), x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 }); said = 'The wall is removed. The dashed line only shows where the room ends; it is not a wall. Undo brings the wall back.'; }
      plan.walls = plan.walls.filter((w) => w.id !== sel.id); plan.openings = plan.openings.filter((o) => o.wall !== sel.id); }
    else plan.openings = plan.openings.filter((o) => o.id !== sel.id);
    select(null); changed(); if (said) hintEl.textContent = said;
  }
  function step(from, to) { const h = from.pop(); if (!h) return; to.push(snapshot()); Object.assign(plan, JSON.parse(h)); select(null); changed(); hintEl.textContent = HINTS[tool]; onHistory(history.length > 0, future.length > 0); onStep?.(); }
  function copyPiece() { const f = sel?.kind === 'piece' && pieces().find((q) => q.id === sel.id); if (!f) return; const b = pieceBox(f), k = 0.35 / plan.mPerPx; addPiece(f.kind, (b.x1 + b.x2) / 2 + k, (b.y1 + b.y2) / 2 + k, { w: f.w, d: f.d, h: f.h, side: f.side, ...(f.colour ? { colour: f.colour } : {}) }); }
  function turnStairs() { if (sel?.kind !== 'stairs') return; remember(); rotateStairs(plan, sel.id); changed(); }
  function turnPiece() { if (sel?.kind !== 'piece') return; remember(); own(); const f = plan.furniture.find((q) => q.id === sel.id), b = pieceBox(f), c = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2]; f.placed = true; f.side = (f.side + 1) % 4; const [ix, iz] = SIDES[f.side], d = f.d / 2 / plan.mPerPx; f.x = c[0] - ix * d; f.y = c[1] - iz * d; changed(); }
  const undo = () => step(history, future), redo = () => step(future, history);

  function draw() {
    const W = canvas.clientWidth, H = canvas.clientHeight, r = devicePixelRatio || 1;
    if (!W || !plan) return; const isDark = dark(), C = isDark ? NIGHT : PAPER;
    if (canvas.width !== Math.round(W * r) || canvas.height !== Math.round(H * r)) { canvas.width = Math.round(W * r); canvas.height = Math.round(H * r); }
    ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, W, H);
    const step = s / plan.mPerPx; // one metre
    if (step > 14) { ctx.fillStyle = C.dot; for (let x = ox % step; x < W; x += step) for (let y = oy % step; y < H; y += step) ctx.fillRect(x - 1, y - 1, 2, 2); }
    if (image && showImage) { ctx.globalAlpha = 0.38; ctx.drawImage(isDark ? inverted(image) : image, ox, oy, image.width * s, image.height * s); ctx.globalAlpha = 1; }
    const tone = (id) => (sel?.id === id || (hover?.id === id && tool === 'erase') ? C.bad : hover?.id === id ? C.accent : null);
    const line = (a, b, w, c) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); };
    for (const g of plan.areas) {
      const [x1, y1] = P(g.x1, g.y1), [x2, y2] = P(g.x2, g.y2), c = tone(g.id) ?? (C.areas[g.kind] ?? C.outdoor);
      ctx.fillStyle = `${c}2b`; ctx.fillRect(x1, y1, x2 - x1, y2 - y1); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.setLineDash([7, 5]); ctx.strokeRect(x1, y1, x2 - x1, y2 - y1); ctx.setLineDash([]);
    }
    if (sel?.kind === 'room') { if (!strips.length) strips = rooms.find((q) => q.id === sel.id)?.strips() ?? []; ctx.fillStyle = `${C.accent}5c`; ctx.beginPath(); for (const [x, y, w, h] of strips) { const [a, b] = P(x, y); ctx.rect(a, b, w * s + 0.5, h * s + 0.5); } ctx.fill(); }
    if (showPieces) for (const f of pieces()) {
      const b = pieceBox(f), [x1, y1] = P(b.x1, b.y1), [x2, y2] = P(b.x2, b.y2), c = tone(f.id), [ix, iz] = SIDES[f.side], green = ['plant', 'tree', 'bush'].includes(f.kind), round = green && Math.min(x2 - x1, y2 - y1) / 2;
      ctx.fillStyle = c ? `${c}2b` : green ? `${C.green}26` : C.piece; ctx.strokeStyle = c ?? (green ? C.green : C.pieceLine); ctx.lineWidth = c ? 2 : 1.2; ctx.beginPath(); if (round) ctx.arc((x1 + x2) / 2, (y1 + y2) / 2, round, 0, 7); else ctx.roundRect(x1, y1, x2 - x1, y2 - y1, 3); ctx.fill(); ctx.stroke();
      if (!round && f.kind !== 'rug') { const e = 3; line(ix ? [ix > 0 ? x1 + e : x2 - e, y1 + 3] : [x1 + 3, iz > 0 ? y1 + e : y2 - e], ix ? [ix > 0 ? x1 + e : x2 - e, y2 - 3] : [x2 - 3, iz > 0 ? y1 + e : y2 - e], 1.2, c ?? C.pieceLine); } // the back
    }
    if (ghost && (showGhost || tool === 'align')) { const dx = (plan.align?.x ?? 0) - ghost.x, dy = (plan.align?.y ?? 0) - ghost.y; ctx.globalAlpha = tool === 'align' ? 0.75 : 0.28; ctx.lineCap = 'square'; for (const [a, b, c, d, t] of ghost.lines) line(P(a + dx, b + dy), P(c + dx, d + dy), Math.max(2, t * s * 0.6), C.accent); ctx.globalAlpha = 1; }
    for (const l of plan.splits) { ctx.setLineDash([9, 6]); line(P(l.x1, l.y1), P(l.x2, l.y2), 2.5, tone(l.id) ?? C.accent); ctx.setLineDash([]); }
    // Walls cast a soft shadow first, so they stand up from the sheet.
    ctx.lineCap = 'square'; ctx.shadowColor = '#23273640'; ctx.shadowBlur = 8 * r; ctx.shadowOffsetX = 2 * r; ctx.shadowOffsetY = 4 * r;
    for (const w of plan.walls) line(P(w.x1, w.y1), P(w.x2, w.y2), Math.max(3, w.t * s * 0.9), C.wall);
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
    for (const w of plan.walls) { ctx.lineCap = 'square'; line(P(w.x1, w.y1), P(w.x2, w.y2), Math.max(3, w.t * s * 0.9), (sel?.id === w.id && sel.part) || (hover?.id === w.id && hover.part) ? C.wall : tone(w.id) ?? C.wall); }
    for (const [h, c] of [[hover, tool === 'erase' ? C.bad : C.accent], [sel, C.bad]]) { const w = h?.part && piece(h); if (w) line(P(w.x1, w.y1), P(w.x2, w.y2), Math.max(3, w.t * s * 0.9), c); }
    ctx.lineCap = 'butt';
    for (const run of [...climbs(plan.stairs.filter((q) => !q.out)), plan.stairs.filter((q) => q.out)]) for (const f of run) { // treads, with an arrow pointing up
      const steps = counts.get(f.id) ?? f.steps, [x1, y1] = P(f.x1, f.y1), [x2, y2] = P(f.x2, f.y2), c = (f.out ? tone(f.id) : run.map((q) => tone(q.id)).find(Boolean)) ?? C.stairs, cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      ctx.fillStyle = `${c}22`; ctx.fillRect(x1, y1, x2 - x1, y2 - y1); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      for (let i = 1; i < steps; i++) { const t = i / steps; line(f.along ? [x1, y1 + (y2 - y1) * t] : [x1 + (x2 - x1) * t, y1], f.along ? [x2, y1 + (y2 - y1) * t] : [x1 + (x2 - x1) * t, y2], 1, c); }
      const u = f.down ? -f.up : f.up, L = (f.along ? y2 - y1 : x2 - x1) * 0.36 * u, at = (l, o) => (f.along ? [cx + o, cy + l] : [cx + l, cy + o]), h = 7 * Math.sign(L);
      line(at(-L, 0), at(L, 0), 2.5, c); line(at(L - h, -6), at(L, 0), 2.5, c); line(at(L - h, 6), at(L, 0), 2.5, c);
    }
    for (const o of plan.openings) {
      const w = wallOf(o); if (!w) continue;
      const a = P(...pointOn(w, o.pos - o.width / 2)), b = P(...pointOn(w, o.pos + o.width / 2)), th = Math.max(5, w.t * s) + 2, on = Boolean(tone(o.id));
      line(a, b, th, C.sheet);
      const c = on ? tone(o.id) : o.type === 'window' ? C.window : C.door;
      if (o.type === 'window') line(a, b, th * 0.5, c);
      else if (o.type === 'door') for (const [p, q] of o.width * plan.mPerPx > 1.25 ? [a, b].map((e) => [e, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]) : [o.hinge === 1 ? [b, a] : [a, b]]) {
        const sd = o.side ?? 1, flip = (q[0] - p[0]) * (b[0] - a[0]) + (q[1] - p[1]) * (b[1] - a[1]) < 0 ? -1 : 1, dx = (q[0] - p[0]) * flip, dy = (q[1] - p[1]) * flip, tip = [p[0] - dy * sd, p[1] + dx * sd];
        const from = Math.atan2(tip[1] - p[1], tip[0] - p[0]), to = Math.atan2(q[1] - p[1], q[0] - p[0]), turn = Math.atan2(Math.sin(to - from), Math.cos(to - from));
        line(p, tip, 2.5, c); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(...p, Math.hypot(dx, dy), from, to, turn < 0); ctx.stroke();
      } else if (o.type === 'garage') line(a, b, th * 0.45, c);
      else if (o.type === 'sliding') { const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = [-(b[1] - a[1]), b[0] - a[0]].map((v) => v / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * 2.5); line([a[0] + n[0], a[1] + n[1]], [m[0] + n[0], m[1] + n[1]], 2.5, c); line([m[0] - n[0], m[1] - n[1]], [b[0] - n[0], b[1] - n[1]], 2.5, c); }
      if (o.type === 'opening' || on) { ctx.setLineDash([5, 4]); line(a, b, 2, c); ctx.setLineDash([]); }
    }
    if (sel?.kind === 'room') { const edge = rooms.find((q) => q.id === sel.id)?.edge() ?? []; ctx.strokeStyle = C.accent; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); for (const [a, b, c, d] of edge) { ctx.moveTo(...P(a, b)); ctx.lineTo(...P(c, d)); } ctx.stroke(); ctx.lineCap = 'butt'; }
    ctx.textAlign = 'center'; ctx.lineJoin = 'round';
    for (const m of [...rooms.map((r) => ({ ...r, on: sel?.kind === 'room' && sel.id === r.id })), ...plan.areas.map((g) => ({ name: g.name, size: sizeText((g.x2 - g.x1) * plan.mPerPx, (g.y2 - g.y1) * plan.mPerPx), wide: g.x2 - g.x1, area: (g.x2 - g.x1) * (g.y2 - g.y1) * plan.mPerPx ** 2, px: (g.x1 + g.x2) / 2, py: (g.y1 + g.y2) / 2 }))]) {
      const [x, y] = P(m.px, m.py);
      const put = (t, yy, f) => { ctx.font = f; ctx.lineWidth = m.on ? 6 : 4; ctx.strokeStyle = m.on ? C.accent : C.sheet; ctx.strokeText(t, x, yy); ctx.fillStyle = m.on ? C.on : C.wall; ctx.fillText(t, x, yy); };
      // In the small plan beside the large chat, a name is as small as its room.
      const tiny = document.body.classList.contains('talkbig'), f = tiny ? Math.max(8, Math.min(14, (Math.sqrt(m.area) / plan.mPerPx) * (P(1, 0)[0] - P(0, 0)[0]) * 2 / Math.max(4, m.name.length))) : 14;
      // Names and sizes of narrow rooms get smaller, so that they stay between their walls.
      const room = m.wide ? m.wide * (P(1, 0)[0] - P(0, 0)[0]) - 10 : Infinity, fit = (t, font, max, min) => { ctx.font = font(max); return Math.max(min, Math.min(max, max * room / ctx.measureText(t).width)); }, bold = (v) => `600 ${v}px "Segoe UI",sans-serif`, thin = (v) => `${m.guess ? 'italic ' : ''}${v}px "Segoe UI",sans-serif`; put(m.name, y, bold(fit(m.name, bold, f, 8)));
      if (f > 12) { const size = m.size ?? areaText(m.area); let t = `${size}${m.guess ? ', guess' : ''}`; if (m.guess && fit(t, thin, 12, 1) < 12) t = `~${size}`; put(t, y + 16, thin(fit(t, thin, 12, 8))); }
    }
    const w = piece(sel);
    if (w) for (const [x, y] of [P(w.x1, w.y1), P(w.x2, w.y2)]) { ctx.fillStyle = '#fff'; ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.stroke(); }
    const so = sel?.kind === 'opening' && plan.openings.find((q) => q.id === sel.id), sw = so && wallOf(so);
    if (sw) for (const k of [-1, 1]) { const [x, y] = P(...pointOn(sw, so.pos + k * so.width / 2)); ctx.fillStyle = '#fff'; ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill(); ctx.stroke(); }
    { const b = boxOf(sel); if (b) for (const [x, y] of [P(b.x1, b.y1), P(b.x2, b.y1), P(b.x1, b.y2), P(b.x2, b.y2)]) { ctx.fillStyle = '#fff'; ctx.strokeStyle = C.bad; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill(); ctx.stroke(); } }
    place();
    for (const m of marks) { const [x1, y1] = P(m.x1, m.y1), [x2, y2] = P(m.x2, m.y2); ctx.fillStyle = `${C.accent}1f`; ctx.strokeStyle = C.accent; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.roundRect(x1 - 4, y1 - 4, x2 - x1 + 8, y2 - y1 + 8, 5); ctx.fill(); ctx.stroke(); ctx.setLineDash([]); for (const [side, t] of Object.entries(m.sides ?? {})) { ctx.font = '600 13px "Segoe UI",sans-serif'; const w = ctx.measureText(t).width + 18, x = side === 'left' ? x1 - w / 2 - 12 : side === 'right' ? x2 + w / 2 + 12 : (x1 + x2) / 2, y = side === 'up' ? y1 - 22 : side === 'down' ? y2 + 22 : (y1 + y2) / 2; ctx.fillStyle = C.accent; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 12, w, 24, 12); ctx.fill(); ctx.fillStyle = C.on; ctx.fillText(t, x, y + 4.5); } }
    if (drag?.a) { const a = P(drag.a.x, drag.a.y), b = P(drag.b.x, drag.b.y); if (['crop', 'area', 'stairs', 'steps'].includes(drag.kind)) { ctx.strokeStyle = C.bad; ctx.lineWidth = 3; ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); } else line(a, b, 3, C.bad); if (['wall', 'split'].includes(drag.kind)) { ctx.font = '600 14px "Segoe UI"'; ctx.fillStyle = C.bad; ctx.fillText(lengthOf(Math.hypot(drag.b.x - drag.a.x, drag.b.y - drag.a.y) * plan.mPerPx), (a[0] + b[0]) / 2 + 30, (a[1] + b[1]) / 2 - 10); } }
  }
  new ResizeObserver(draw).observe(canvas); onTheme(draw);

  return {
    load(p, img) { marks = []; plan = p; plan.stairs ??= []; plan.areas ??= []; plan.splits ??= []; image = img; if (!kept.has(p)) kept.set(p, [[], []]); [history, future] = kept.get(p); onHistory(history.length > 0, future.length > 0); sel = null; auto = []; ghost = null; strips = []; onSelect(null); requestAnimationFrame(fit); },
    setAuto(list) { auto = list; draw(); }, setGhost(g) { ghost = g; draw(); }, setShowPieces(v) { showPieces = v; draw(); }, setShowGhost(v) { showGhost = v; draw(); },
    select, turnPiece, copyPiece, turnStairs, addPiece, own, setCounts(m) { counts = m; },
    // Brings the chosen room into view if it is outside the window.
    reveal(id) { const r = rooms.find((q) => q.id === id); if (!r) return; const [x, y] = P(r.px, r.py); if (x < 20 || y < 90 || x > canvas.clientWidth - 20 || y > canvas.clientHeight - 60) fit(); },
    get pieces() { return pieces(); },
    setRooms(r) { rooms = r; strips = []; draw(); },
    setTool(t, o = null) { tool = t; option = o; hover = null; if (t === 'erase' && plan) select(null); canvas.style.cursor = t === 'select' || t === 'erase' ? 'grab' : 'crosshair'; hintEl.textContent = HINTS[t]; if (t === 'crop') fit(true); },
    setShowImage(v) { showImage = v; draw(); }, setMarks(list) { marks = list; draw(); },
    get selected() { return sel; }, single, remember, remove, undo, redo, fit, zoom, draw,
  };
}

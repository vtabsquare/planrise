// Interactive clarification questions and live multi-floor SVG previews for whole-home video drafts.
import { arrange, clamp } from '../scan.js';

const SIDE_LABELS = ['Front (top)', 'Right', 'Back (bottom)', 'Left'];
const STAIR_WORD = /\b(?:stair(?:case|way|well|s)?|upstairs|downstairs|first\s+floor|second\s+floor|upper\s+floor|ground\s+floor|mezzanine|duplex|two[\s-]*(?:storey|story)|multi[\s-]*(?:storey|story))\b/i;
const ENCLOSED = new Set(['bedroom', 'bathroom', 'garage']);
const esc = (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const cloneRooms = (rooms) => rooms.map((r) => ({ ...r, tags: (r.tags || []).map((t) => ({ ...t })) }));
const fits = (list) => { try { arrange(list); return true; } catch { return false; } };
const firstMulti = (rooms) => rooms.some((r, i) => i > 0 && (r.side === 4 || (r.floorLevel ?? 0) > 0));
const safeIndex = (rooms, i, fallback = 1) => (Number.isInteger(i) && i >= 0 && i < rooms.length ? i : fallback);

// Resolves geometric overlaps or tiny shared walls in AI-generated walkthrough drafts WITHOUT
// changing any room's spoken width, depth, name, type, floor, or stairs.
// Expects rooms already in buildProject() coordinates (i.e. after enterFromBelow()).
export function resolveRoomOverlaps(input) {
  if (!Array.isArray(input) || input.length < 2) return { rooms: Array.isArray(input) ? cloneRooms(input) : [], adjusted: 0 };
  const rooms = cloneRooms(input);
  const r2 = (n) => Math.round(n * 100) / 100;
  const wallBox = (r) => ({ w: r2((Number(r.width) || 3) + 0.14), h: r2((Number(r.depth) || 3) + 0.14) });
  const boxes = [];
  let adjusted = 0;

  const placeAt = (p, side, w, h, offset) => {
    const vertical = side % 2;
    const x = p.x + (vertical ? (side === 1 ? p.w : -w) : offset);
    const y = p.y + (vertical ? offset : (side === 2 ? p.h : -h));
    const lo = Math.max(vertical ? y : x, vertical ? p.y : p.x);
    const hi = Math.min(vertical ? y + h : x + w, vertical ? p.y + p.h : p.x + p.w);
    return { x, y, w, h, floor: p.floor, shared: hi - lo };
  };
  const collides = (cand) => boxes.some((b) =>
    b.floor === cand.floor
    && Math.min(b.x + b.w, cand.x + cand.w) - Math.max(b.x, cand.x) > 0.001
    && Math.min(b.y + b.h, cand.y + cand.h) - Math.max(b.y, cand.y) > 0.001);
  const candidateOffsets = (p, side, w, h, pref) => {
    const vertical = side % 2;
    const pOrigin = vertical ? p.y : p.x, pSpan = vertical ? p.h : p.w, rSpan = vertical ? h : w;
    const raw = [pref, 0, r2(pSpan - rSpan), r2((pSpan - rSpan) / 2)];
    for (const b of boxes) {
      if (b.floor !== p.floor) continue;
      const bMin = vertical ? b.y : b.x, bMax = bMin + (vertical ? b.h : b.w);
      raw.push(r2(bMin - rSpan - pOrigin), r2(bMax - pOrigin));
    }
    return [...new Set(raw.filter((o) => Number.isFinite(o) && Math.abs(o) <= 30))]
      .sort((a, b) => Math.abs(a - pref) - Math.abs(b - pref));
  };
  const tryFit = (parentIdx, side, w, h, prefOffset) => {
    const p = boxes[parentIdx];
    for (const off of candidateOffsets(p, side, w, h, prefOffset)) {
      const cand = placeAt(p, side, w, h, off);
      if (cand.shared >= 0.95 && !collides(cand)) return { parent: parentIdx, side, offset: off, cand };
    }
    return null;
  };
  const takenSides = (parentIdx, selfIdx) => {
    const taken = new Set();
    if (parentIdx > 0 && rooms[parentIdx].side < 4) taken.add((rooms[parentIdx].side + 2) % 4);
    for (let k = 1; k < selfIdx; k++) if (rooms[k].parent === parentIdx && rooms[k].side < 4) taken.add(rooms[k].side);
    return taken;
  };

  for (let i = 0; i < rooms.length; i++) {
    const rm = rooms[i], { w, h } = wallBox(rm);
    if (i === 0) {
      boxes.push({ x: 0, y: 0, w, h, floor: 0 });
      continue;
    }
    const origParent = Number.isInteger(rm.parent) && rm.parent >= 0 && rm.parent < i ? rm.parent : i - 1;
    const origSide = Number.isInteger(rm.side) && rm.side >= 0 && rm.side <= 4 ? rm.side : 1;
    const origOffset = Number.isFinite(rm.offset) ? r2(rm.offset) : 0;
    if (origSide === 4) {
      rm.parent = origParent; rm.side = 4; rm.offset = 0;
      boxes.push({ x: 0, y: 0, w, h, floor: boxes[origParent].floor + 1 });
      continue;
    }
    const p0 = boxes[origParent];
    const direct = placeAt(p0, origSide, w, h, origOffset);
    if (direct.shared >= 0.95 && !collides(direct)) {
      rm.parent = origParent; rm.side = origSide; rm.offset = origOffset;
      boxes.push(direct);
      continue;
    }
    // 1) Keep exact parent & wall side — just slide offset flush to avoid overlap.
    let pick = tryFit(origParent, origSide, w, h, origOffset);
    // 2) Try another wall side of the same parent (preferring unused walls).
    if (!pick) {
      const taken = takenSides(origParent, i);
      const others = [(origSide + 1) % 4, (origSide + 3) % 4, (origSide + 2) % 4];
      for (const s of [...others.filter((x) => !taken.has(x)), ...others.filter((x) => taken.has(x))]) {
        pick = tryFit(origParent, s, w, h, 0);
        if (pick) break;
      }
    }
    // 3) Last resort: attach to the nearest earlier room on the same floor.
    if (!pick) {
      const floor = p0.floor;
      for (let j = i - 1; j >= 0 && !pick; j--) {
        if (j === origParent || boxes[j].floor !== floor) continue;
        const taken = takenSides(j, i);
        const order = [origSide, (origSide + 1) % 4, (origSide + 3) % 4, (origSide + 2) % 4];
        for (const s of [...order.filter((x) => !taken.has(x)), ...order.filter((x) => taken.has(x))]) {
          pick = tryFit(j, s, w, h, 0);
          if (pick) break;
        }
      }
    }
    if (pick) {
      rm.parent = pick.parent; rm.side = pick.side; rm.offset = pick.offset;
      boxes.push(pick.cand);
      adjusted++;
    } else {
      rm.parent = origParent; rm.side = origSide; rm.offset = origOffset;
      boxes.push(direct);
    }
  }
  return { rooms, adjusted };
}

function freeSideFor(rooms, idx, parent, preferred = []) {
  const order = [...new Set([...preferred, 1, 2, 0, 3])];
  const taken = new Set();
  if (parent > 0 && rooms[parent]?.side < 4) taken.add((rooms[parent].side + 2) % 4);
  for (let k = 1; k < rooms.length; k++) {
    if (k !== idx && rooms[k].parent === parent && rooms[k].side < 4) taken.add(rooms[k].side);
  }
  const free = order.filter((s) => !taken.has(s));
  for (const s of [...free, ...order]) {
    const trial = cloneRooms(rooms);
    trial[idx].parent = parent; trial[idx].side = s; trial[idx].offset = 0;
    if (fits(trial)) return s;
  }
  return order[0];
}

function makeQuestion(rooms, kind, raw = {}) {
  const roomIdx = safeIndex(rooms, raw.room, kind === 'storeys' || kind === 'stairs' ? rooms.findIndex((r) => r.side === 4) : 1);
  const rm = rooms[roomIdx] || rooms[0];
  if (kind === 'storeys') {
    const two = firstMulti(rooms);
    return {
      id: 'storeys',
      kind: 'storeys',
      room: roomIdx >= 1 ? roomIdx : Math.min(1, rooms.length - 1),
      q: raw.q || (two ? 'Does this video really have two floors and a staircase?' : 'Is this home single-storey or two-storey?'),
      why: raw.why || 'No staircase was clearly confirmed in the audio — confirm before building.',
      options: [
        { label: 'Single floor (no stairs)', value: '1' },
        { label: 'Two floors (with stairs)', value: '2' },
      ],
    };
  }
  if (kind === 'stairs') {
    return {
      id: 'stairs',
      kind: 'stairs',
      room: roomIdx >= 0 ? roomIdx : 0,
      q: raw.q || 'What shape is the staircase between floors?',
      why: raw.why || 'Pick the shape so the 2D plan and 3D stairs match your video.',
      options: [
        { label: 'U-shaped', value: 'u' },
        { label: 'L-shaped', value: 'l' },
        { label: 'Straight', value: 'straight' },
        { label: 'No staircase', value: 'none' },
      ],
    };
  }
  if (kind === 'connect' && roomIdx >= 1) {
    const opts = [];
    for (let p = 0; p < roomIdx; p++) {
      if ((rooms[p].floorLevel ?? 0) !== (rm.floorLevel ?? 0) && rm.side !== 4) continue;
      opts.push({ label: rooms[p].name, value: String(p) });
    }
    if (opts.length < 2) return null;
    return {
      id: `connect:${roomIdx}`,
      kind: 'connect',
      room: roomIdx,
      q: raw.q || `Which room opens into ${rm.name}?`,
      why: raw.why || 'Hover each option to see where it attaches on the plan.',
      options: opts.slice(0, 4),
    };
  }
  if (kind === 'side' && roomIdx >= 1) {
    const parent = Number.isInteger(raw.target) && raw.target >= 0 && raw.target < roomIdx ? raw.target : rm.parent;
    const pName = rooms[parent]?.name || 'the previous room';
    return {
      id: `side:${roomIdx}`,
      kind: 'side',
      room: roomIdx,
      target: parent,
      q: raw.q || `From ${pName}, which wall should ${rm.name} be on?`,
      why: raw.why || 'Hover each wall to preview the placement before confirming.',
      options: SIDE_LABELS.map((label, s) => ({ label, value: String(s) })),
    };
  }
  if (kind === 'door' && roomIdx >= 1) {
    const parent = rm.parent;
    if (ENCLOSED.has(rm.type) || ENCLOSED.has(rooms[parent]?.type)) return null;
    const pName = rooms[parent]?.name || 'the previous room';
    return {
      id: `door:${roomIdx}`,
      kind: 'door',
      room: roomIdx,
      target: parent,
      q: raw.q || `Between ${pName} and ${rm.name}, is there a door or an open arch?`,
      why: raw.why || 'Choose whether to draw a solid wall with a door or an open passage.',
      options: [
        { label: 'Door with wall', value: 'door' },
        { label: 'Open archway', value: 'open' },
      ],
    };
  }
  return null;
}

// Builds interactive placement questions ONLY when the AI itself flagged genuine ambiguity
// (or Pass 2 timed out). Otherwise the AI's storey count and layout decision stands as-is.
export function buildClarifyQuestions(rooms, { aiQuestions = [], transcript = '', orientFailed = false } = {}) {
  if (!Array.isArray(rooms) || rooms.length < 2) return [];
  const out = [], seen = new Set();
  const push = (q) => { if (q && !seen.has(q.id) && out.length < 5) { seen.add(q.id); out.push(q); } };
  const spokeStairs = STAIR_WORD.test(transcript || '');
  // Show ONLY questions Gemini explicitly raised (skipping storeys if speech already stated floors/stairs).
  for (const item of Array.isArray(aiQuestions) ? aiQuestions : []) {
    if (item?.kind === 'storeys' && spokeStairs) continue;
    if (item?.kind === 'storeys' || item?.kind === 'stairs' || item?.kind === 'connect' || item?.kind === 'side' || item?.kind === 'door') {
      push(makeQuestion(rooms, item.kind, item));
    }
  }
  if (!out.length && orientFailed) {
    const idx = rooms.findIndex((r, i) => i >= 1 && r.side < 4);
    if (idx >= 1) push(makeQuestion(rooms, 'side', { room: idx, target: rooms[idx].parent, why: 'Direction check timed out — verify where this room attaches.' }));
  }
  return out;
}

// Applies one clarification answer purely, always returning a valid non-overlapping room list when possible.
export function applyClarifyAnswer(rooms, question, value) {
  const next = cloneRooms(rooms);
  if (!question || next.length < 2) return next;
  const val = String(value);

  if (question.kind === 'storeys') {
    if (val === '1') {
      for (const r of next) {
        r.floorLevel = 0;
        delete r.hasStairs;
        delete r.stairShape;
      }
      for (let i = 1; i < next.length; i++) {
        if (next[i].side === 4) {
          next[i].side = freeSideFor(next, i, next[i].parent, [1, 2, 0, 3]);
          next[i].offset = 0;
        }
      }
      // Last-resort guarantee: if flattening caused a loop overlap, re-attach offending rooms cleanly.
      if (!fits(next)) {
        for (let i = 1; i < next.length; i++) {
          const prefix = next.slice(0, i + 1);
          if (!fits(prefix)) {
            let fixed = false;
            for (const p of [next[i].parent, 0, ...Array.from({ length: i }, (_, k) => k)]) {
              if (p < 0 || p >= i) continue;
              const s = freeSideFor(next.slice(0, i + 1), i, p, [1, 2, 0, 3]);
              const trial = next.slice(0, i + 1); trial[i].parent = p; trial[i].side = s; trial[i].offset = 0;
              if (fits(trial)) { next[i].parent = p; next[i].side = s; next[i].offset = 0; fixed = true; break; }
            }
            if (!fixed) next[i].side = 1;
          }
        }
      }
      return next;
    }
    if (val === '2') {
      if (firstMulti(next)) return next;
      const splitIdx = clamp(Number.isInteger(question.room) && question.room >= 1 ? question.room : Math.ceil(next.length / 2), 1, next.length - 1);
      const entry = next[splitIdx], parent = entry.parent >= 0 && entry.parent < splitIdx ? entry.parent : 0;
      entry.parent = parent;
      entry.side = 4;
      entry.offset = 0;
      entry.floorLevel = 1;
      entry.hasStairs = true;
      entry.stairShape = entry.stairShape || next[parent].stairShape || 'u';
      next[parent].hasStairs = true;
      next[parent].stairShape = next[parent].stairShape || entry.stairShape;
      for (let i = splitIdx + 1; i < next.length; i++) {
        next[i].floorLevel = 1;
        if (next[i].parent < splitIdx) next[i].parent = splitIdx;
      }
      return next;
    }
  }

  if (question.kind === 'stairs') {
    if (val === 'none') {
      for (const r of next) { delete r.hasStairs; delete r.stairShape; }
      return next;
    }
    if (['straight', 'l', 'u'].includes(val)) {
      const entry = next.findIndex((r, i) => i > 0 && r.side === 4);
      if (entry >= 1) {
        const p = next[entry].parent;
        next[entry].hasStairs = true; next[entry].stairShape = val;
        if (next[p]) { next[p].hasStairs = true; next[p].stairShape = val; }
      } else {
        const idx = safeIndex(next, question.room, 0);
        next[idx].hasStairs = true; next[idx].stairShape = val;
      }
    }
    return next;
  }

  const idx = safeIndex(next, question.room, -1);
  if (idx < 1) return next;

  if (question.kind === 'side') {
    const newSide = Number(val);
    if (!Number.isInteger(newSide) || newSide < 0 || newSide > 3) return next;
    const parent = Number.isInteger(question.target) && question.target >= 0 && question.target < idx ? question.target : next[idx].parent;
    const oldSide = next[idx].side;
    const blocker = next.findIndex((r, k) => k !== idx && k >= 1 && r.parent === parent && r.side === newSide);
    next[idx].parent = parent;
    next[idx].side = newSide;
    next[idx].offset = 0;
    if (blocker >= 1) {
      // Swap sibling walls cleanly so neither disappears or overlaps.
      next[blocker].side = oldSide < 4 && next[idx].parent === parent ? oldSide : freeSideFor(next, blocker, parent, [1, 2, 0, 3]);
      next[blocker].offset = 0;
    }
    if (!fits(next)) return rooms.map((r) => ({ ...r, tags: (r.tags || []).map((t) => ({ ...t })) }));
    return next;
  }

  if (question.kind === 'connect') {
    const newParent = Number(val);
    if (!Number.isInteger(newParent) || newParent < 0 || newParent >= idx) return next;
    const s = freeSideFor(next, idx, newParent, [next[idx].side < 4 ? next[idx].side : 1, 1, 2, 0, 3]);
    next[idx].parent = newParent;
    next[idx].side = s;
    next[idx].offset = 0;
    return fits(next) ? next : cloneRooms(rooms);
  }

  if (question.kind === 'door') {
    if (!ENCLOSED.has(next[idx].type) && !ENCLOSED.has(next[next[idx].parent]?.type)) {
      next[idx].passage = val === 'open';
    }
    return next;
  }

  return next;
}

// Renders ALL floors side by side as crisp inline SVGs, with optional dashed-gold placement highlight.
export function renderFloorSvgs(rooms, { activeIndex = 0, highlightIndex = -1, preview = false, previewNote = '' } = {}) {
  const boxes = arrange(rooms);
  const maxFloor = Math.max(...boxes.map((b) => b.floor));
  const stairTag = (r) => (r.hasStairs ? (r.stairShape === 'u' ? 'U' : r.stairShape === 'l' ? 'L' : 'S') : '');
  const panels = [];
  for (let f = 0; f <= maxFloor; f++) {
    const group = boxes.map((b, i) => ({ b, i })).filter(({ b }) => b.floor === f);
    const l = Math.min(...group.map(({ b }) => b.x)), t = Math.min(...group.map(({ b }) => b.y));
    const w = Math.max(...group.map(({ b }) => b.x + b.w)) - l, h = Math.max(...group.map(({ b }) => b.y + b.h)) - t;
    const rects = group.map(({ b, i }) => {
      const r = rooms[i], hi = i === highlightIndex, on = i === activeIndex;
      const fill = hi ? (preview ? 'rgba(230,190,108,0.28)' : 'rgba(230,190,108,0.18)') : on ? 'var(--room-on,var(--mint,#c8e5d9))' : 'var(--room,var(--sheet,#fff))';
      const stroke = hi ? 'var(--sw-gold,#d4a34a)' : 'var(--room-wall,var(--ink,#16453a))';
      const dash = hi && preview ? ' stroke-dasharray="0.22 0.14"' : '';
      const sw = hi ? '.14' : '.08';
      const fs = Math.min(0.42, Math.max(0.24, b.w / (Math.max(4, r.name.length) * 0.68 + 1)));
      const st = stairTag(r);
      const dims = Number.isFinite(r.width) && Number.isFinite(r.depth) ? `${r.width.toFixed(1)}×${r.depth.toFixed(1)}m` : '';
      return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}/>`
        + `<text text-anchor="middle" x="${b.x + b.w / 2}" y="${b.y + b.h / 2 - (dims ? 0.08 : -0.1)}" font-size="${fs}" font-weight="${hi ? 700 : 500}" fill="var(--ink,#16453a)">${esc(r.name)}</text>`
        + (dims ? `<text text-anchor="middle" x="${b.x + b.w / 2}" y="${b.y + b.h / 2 + fs * 0.95}" font-size="${Math.max(0.18, fs * 0.62)}" fill="var(--soft,#57605c)">${dims}</text>` : '')
        + (st ? `<g><rect x="${b.x + 0.14}" y="${b.y + 0.14}" width="0.72" height="0.46" rx="0.1" fill="var(--sw-gold,#d4a34a)"/><text text-anchor="middle" x="${b.x + 0.5}" y="${b.y + 0.46}" font-size="0.26" font-weight="700" fill="#14110a">${st}↑</text></g>` : '');
    }).join('');
    const links = group.map(({ b, i }) => {
      if (i !== highlightIndex || !i || rooms[i].side >= 4) return '';
      const pb = boxes[rooms[i].parent];
      if (!pb || pb.floor !== f) return '';
      return `<line x1="${pb.x + pb.w / 2}" y1="${pb.y + pb.h / 2}" x2="${b.x + b.w / 2}" y2="${b.y + b.h / 2}" stroke="var(--sw-gold,#d4a34a)" stroke-width=".1" stroke-dasharray="0.18 0.12" opacity=".9"/>`;
    }).join('');
    const tags = group.map(({ b, i }) => (rooms[i].tags || []).map((tag) => {
      const vertical = tag.side % 2, at = [b.y, b.x + b.w, b.y + b.h, b.x][tag.side];
      const len = vertical ? b.h : b.w, lo = vertical ? b.y : b.x;
      const mid = lo + clamp(tag.fraction, 0.1, 0.9) * len, half = Math.min(len - 0.2, tag.size || 1) / 2;
      const color = tag.type === 'window' ? '#4a8aa6' : '#db9853';
      return `<line x1="${vertical ? at : mid - half}" y1="${vertical ? mid - half : at}" x2="${vertical ? at : mid + half}" y2="${vertical ? mid + half : at}" stroke="${color}" stroke-width=".16"/>`;
    }).join('')).join('');
    const openLinks = group.map(({ b, i }) => {
      const lk = b.link;
      if (!lk) return '';
      const mid = (lk.lo + lk.hi) / 2, half = Math.min(lk.hi - lk.lo - 0.2, lk.size || 0.9) / 2;
      return `<line x1="${lk.vertical ? lk.at : mid - half}" y1="${lk.vertical ? mid - half : lk.at}" x2="${lk.vertical ? lk.at : mid + half}" y2="${lk.vertical ? mid + half : lk.at}" stroke="${lk.type === 'opening' ? '#2fd096' : '#db9853'}" stroke-width=".14"${lk.type === 'opening' ? ' stroke-dasharray="0.2 0.14"' : ''}/>`;
    }).join('');
    const title = maxFloor > 0 ? `FLOOR ${f + 1} · FRONT ↑` : `FLOOR 1 · FRONT ↑`;
    panels.push(`<div class="sc-floor-panel"><small>${title}${preview && group.some(({ i }) => i === highlightIndex) ? ' · PREVIEW' : ''}</small><svg viewBox="${[l - 0.35, t - 0.35, w + 0.7, h + 0.7].join(' ')}" aria-label="Floor ${f + 1} layout">${rects}${links}${tags}${openLinks}</svg></div>`);
  }
  const head = previewNote ? `<div class="sc-preview-banner">${esc(previewNote)}</div>` : '';
  return `${head}<div class="sc-floors${maxFloor > 0 ? ' multi' : ''}">${panels.join('')}</div>`;
}

const WORD_DIGITS = ['one', 'two', 'three', 'four', 'five', 'six'];
const normName = (s) => String(s || '').toLowerCase()
  .replace(/\b(one|two|three|four|five|six)\b/g, (w) => String(1 + WORD_DIGITS.indexOf(w)))
  .replace(/[^a-z0-9]+/g, ' ').trim();
const SIDE_WORDS = [
  [0, /\b(?:top|front|above|north|ahead|upper|in\s+front\s+of|north\s+of)\b/i],
  [2, /\b(?:bottom|back|below|south|behind|lower|under|south\s+of)\b/i],
  [3, /\b(?:left(?:\s+(?:side|wall))?|west)\b/i],
  [1, /\b(?:right(?:\s+(?:side|wall))?|east)\b/i],
];
const SIDE_NAME = ['front (top)', 'right', 'back (bottom)', 'left'];

function findRoomIndex(rooms, phrase, exclude = -1) {
  const q = normName(phrase).replace(/^(?:the|my|our|a|an|that|this)\s+/, '').trim();
  if (!q) return -1;
  const names = rooms.map((r, i) => ({ i, n: normName(r.name), t: normName(r.type) })).filter((x) => x.i !== exclude);
  const exact = names.find((x) => x.n === q);
  if (exact) return exact.i;
  // Prefer the longest matching room name contained inside the phrase (e.g. "master bedroom" over "bedroom").
  const contained = names.filter((x) => x.n && q.includes(x.n)).sort((a, b) => b.n.length - a.n.length);
  if (contained.length === 1 || (contained.length > 1 && contained[0].n.length > contained[1].n.length)) return contained[0].i;
  // Otherwise match a unique substring or room type.
  const sub = names.filter((x) => x.n && q.length >= 3 && x.n.includes(q));
  if (sub.length === 1) return sub[0].i;
  const TYPE_ALIAS = {
    bathroom: /\b(?:bath|en[\s-]*suite|washroom|toilet|restroom|wc|powder|cloakroom|shower|wet\s*room)\b/,
    bedroom: /\b(?:bed|guest|kids?|nursery|maid|servant)\b/,
    kitchen: /\b(?:kitchen|kitchenette|scullery)\b/,
    dining: /\b(?:dining|breakfast)\b/,
    open: /\b(?:open|great\s*room)\b/,
    living: /\b(?:hall|lounge|drawing|family|sitting|tv|sun\s*room)\b/,
    hallway: /\b(?:hall|corridor|passage|foyer|lobby|landing|mud\s*room|entry)\b/,
    office: /\b(?:office|study|library|studio|workspace)\b/,
    storage: /\b(?:stor|closet|wardrobe|dressing|utility|laundry|pantry|cellar|attic|loft)\b/,
    outdoor: /\b(?:balcony|patio|terrace|deck|porch|verandah?|sit[\s-]*out|portico|court\s*yard|garden)\b/,
    garage: /\b(?:garage|parking|car\s*port|workshop|shed)\b/,
    other: /\b(?:pooja|puja|prayer|temple|mandir|gym|yoga|theatre|theater|media|cinema|play\s*room|bar|music|basement)\b/,
  };
  const byType = names.filter((x) => x.t && (q.includes(x.t) || (TYPE_ALIAS[x.t] && TYPE_ALIAS[x.t].test(q))));
  return byType.length === 1 ? byType[0].i : -1;
}

function parseSide(clause) {
  for (const [s, rx] of SIDE_WORDS) if (rx.test(clause)) return s;
  return null;
}

function placeRoom(rooms, idx, parent, side) {
  // arrange() requires parent < idx; if asked to place the earlier anchor relative to a later room, invert cleanly.
  if (idx < parent) {
    if (side === null || side >= 4) return { rooms, moved: -1, desc: `${rooms[idx].name} is the anchor room — try moving ${rooms[parent].name} relative to ${rooms[idx].name}.` };
    return placeRoom(rooms, parent, idx, (side + 2) % 4);
  }
  const next = cloneRooms(rooms);
  const targetSide = side !== null && side < 4 ? side : freeSideFor(next, idx, parent, [next[idx].side < 4 ? next[idx].side : 1, 1, 2, 0, 3]);
  const oldParent = next[idx].parent, oldSide = next[idx].side;
  const blocker = next.findIndex((r, k) => k !== idx && k >= 1 && r.parent === parent && r.side === targetSide);
  next[idx].parent = parent;
  next[idx].side = targetSide;
  next[idx].offset = 0;
  next[idx].floorLevel = next[parent].floorLevel ?? 0;
  if (blocker >= 1) {
    next[blocker].side = oldParent === parent && oldSide < 4 ? oldSide : freeSideFor(next, blocker, parent, [1, 2, 0, 3]);
    next[blocker].offset = 0;
  }
  if (!fits(next)) {
    const safe = freeSideFor(rooms, idx, parent, [targetSide, 1, 2, 0, 3]);
    const alt = cloneRooms(rooms);
    alt[idx].parent = parent; alt[idx].side = safe; alt[idx].offset = 0; alt[idx].floorLevel = alt[parent].floorLevel ?? 0;
    if (!fits(alt)) return { rooms, moved: -1, desc: `Could not move ${rooms[idx].name} without overlapping another room.` };
    return { rooms: alt, moved: idx, desc: `Moved ${alt[idx].name} to the ${SIDE_NAME[safe]} wall of ${alt[parent].name}.` };
  }
  return {
    rooms: next,
    moved: idx,
    desc: blocker >= 1
      ? `Moved ${next[idx].name} to the ${SIDE_NAME[targetSide]} of ${next[parent].name} (swapped with ${next[blocker].name}).`
      : `Moved ${next[idx].name} to the ${SIDE_NAME[targetSide]} wall of ${next[parent].name}.`,
  };
}

function swapRooms(rooms, a, b) {
  if (a === b || a < 0 || b < 0) return null;
  const next = cloneRooms(rooms);
  // Same parent siblings: swap their wall sides cleanly.
  if (a >= 1 && b >= 1 && next[a].parent === next[b].parent && next[a].side < 4 && next[b].side < 4) {
    [next[a].side, next[b].side] = [next[b].side, next[a].side];
    next[a].offset = next[b].offset = 0;
    if (fits(next)) return { rooms: next, moved: a, desc: `Swapped ${next[a].name} and ${next[b].name}.` };
  }
  // General swap: trade positions (keeping index 0 anchor intact by swapping identity/size/finish/tags/shots).
  const keep = ['name', 'type', 'width', 'depth', 'height', 'floor', 'wall', 'tags', 'shots', 'checked', 'estimated', 'measuredFromVoice', 'autoSplit', 'segment', 'engine', 'hasStairs', 'stairShape'];
  for (const k of keep) [next[a][k], next[b][k]] = [next[b][k], next[a][k]];
  return fits(next) ? { rooms: next, moved: b, desc: `Swapped ${next[a].name} and ${next[b].name}.` } : null;
}

const stripFill = (s) => String(s || '').replace(/\s+(?:should|must|needs?\s+to|ought\s+to|belongs?|goes?|sits?|lies?|is|are)(?:\s+be(?:\s+placed|\s+put|\s+moved)?)?$/i, '').trim();

// Parses natural-language room rearrangement instructions locally (instant, zero quota).
export function rearrangeFromPrompt(inputRooms, text) {
  let cur = cloneRooms(inputRooms);
  const changes = [];
  let moved = -1;
  const clauses = String(text || '').split(/[;\n]|(?:\.(?!\d))|,\s*(?=(?:and\s+)?(?:move|put|place|swap|switch|attach|connect|make|set|rename|open|close|remove|add|delete)\b)/i).map((c) => c.trim()).filter(Boolean);

  for (const clause of clauses) {
    const low = clause.toLowerCase();
    // Never hijack single-room finish/opening instructions in Architect assistant (e.g. "add window front wall").
    const singleRoomEdit = /\b(?:window|ceiling|paint|colou?r|oak|walnut|tile|marble|carpet|concrete|stone|flooring|rug|sofa|bed\b|table)\b/i.test(low);
    const hasMoveVerb = /\b(?:move|put|place|swap|switch|exchange|flip|attach|connect|shift|slide|opposite|across\s+from|single\s+floor|two\s+floors?|double\s+storey|upstairs|downstairs|stair)/i.test(low);
    if (singleRoomEdit && !hasMoveVerb) continue;
    // 1) Whole-house storey / stair commands
    if (/\b(?:single|one|1)[\s-]*(?:floor|storey|story)\b|\bno\s+stairs?(?:case)?\b|\bremove\s+stairs?(?:case)?\b/i.test(low)) {
      const next = applyClarifyAnswer(cur, { kind: 'storeys' }, '1');
      if (fits(next)) { cur = next; changes.push('Set layout to single floor (no stairs).'); continue; }
    }
    if (/\b(?:two|double|2)[\s-]*(?:floor|storey|story)\b/i.test(low) && !/\bmove|put|place\b/i.test(low)) {
      const target = findRoomIndex(cur, low);
      const next = applyClarifyAnswer(cur, { kind: 'storeys', room: target >= 1 ? target : Math.ceil(cur.length / 2) }, '2');
      if (fits(next)) { cur = next; moved = Math.max(1, target); changes.push('Set layout to two floors with stairs.'); continue; }
    }
    if (/\b(?:u[\s-]*shap(?:e|ed)|dog[\s-]*leg(?:ged)?)\b/i.test(low) && /\bstair/i.test(low)) {
      cur = applyClarifyAnswer(cur, { kind: 'stairs' }, 'u'); changes.push('Set staircase shape to U-shaped.'); continue;
    }
    if (/\bl[\s-]*shap(?:e|ed)\b/i.test(low) && /\bstair/i.test(low)) {
      cur = applyClarifyAnswer(cur, { kind: 'stairs' }, 'l'); changes.push('Set staircase shape to L-shaped.'); continue;
    }
    if (/\bstraight\b/i.test(low) && /\bstair/i.test(low)) {
      cur = applyClarifyAnswer(cur, { kind: 'stairs' }, 'straight'); changes.push('Set staircase shape to straight.'); continue;
    }

    // 2) Rename command: "rename X to Y"
    const ren = /\brename\s+(.+?)\s+to\s+(.+)$/i.exec(clause);
    if (ren) {
      const idx = findRoomIndex(cur, ren[1]);
      const newName = ren[2].replace(/[<>]/g, '').trim().slice(0, 40);
      if (idx >= 0 && newName) { const old = cur[idx].name; cur[idx].name = newName; moved = idx; changes.push(`Renamed ${old} to ${newName}.`); continue; }
    }

    // 3) Swap / switch two rooms: "swap A and B"
    const sw = /\b(?:swap|switch|exchange|flip)\s+(.+?)\s+(?:and|with)\s+(.+)$/i.exec(clause);
    if (sw) {
      const a = findRoomIndex(cur, sw[1]), b = findRoomIndex(cur, sw[2], a);
      const res = a >= 0 && b >= 0 ? swapRooms(cur, a, b) : null;
      if (res) { cur = res.rooms; moved = res.moved; changes.push(res.desc); continue; }
    }

    // 4) Open arch / door toggle: "open arch between A and B" / "door between A and B"
    const dr = /\b(?:open\s*(?:arch(?:way)?|passage|wall)?|no\s+(?:door|wall)|remove\s+(?:door|wall)|(?:add|put|close)\s*(?:a\s+)?door)\s+(?:between|from)\s+(.+?)\s+(?:and|to)\s+(.+)$/i.exec(clause);
    if (dr) {
      const a = findRoomIndex(cur, dr[1]), b = findRoomIndex(cur, dr[2], a);
      if (a >= 0 && b >= 0) {
        const child = a > b ? a : b, open = /\bopen|no\s+(?:door|wall)|remove\s+(?:door|wall)\b/i.test(clause);
        cur = applyClarifyAnswer(cur, { kind: 'door', room: child }, open ? 'open' : 'door');
        moved = child;
        changes.push(open ? `Opened passage to ${cur[child].name}.` : `Set solid door to ${cur[child].name}.`);
        continue;
      }
    }

    // 5) Opposite / across from: "move A opposite B" / "A should be opposite to B"
    const opp = /\b(?:move|put|place)?\s*(.+?)\s+(?:opposite(?:\s+to)?|across\s+from)\s+(.+)$/i.exec(clause);
    if (opp) {
      const a = findRoomIndex(cur, stripFill(opp[1])), b = findRoomIndex(cur, opp[2], a);
      if (a >= 1 && b >= 1 && cur[b].side < 4) {
        const res = placeRoom(cur, a, cur[b].parent, (cur[b].side + 2) % 4);
        cur = res.rooms; if (res.moved >= 0) moved = res.moved; changes.push(res.desc); continue;
      }
      if (a >= 1 && b === 0 && cur[a].parent > 0 && cur[cur[a].parent].parent === 0 && cur[cur[a].parent].side < 4) {
        const res = placeRoom(cur, a, cur[a].parent, cur[cur[a].parent].side);
        cur = res.rooms; if (res.moved >= 0) moved = res.moved; changes.push(res.desc); continue;
      }
    }

    // 6) Resize inline: "make X 12 by 14 ft" / "set X to 4 x 5 m"
    const sz = /\b(?:make|set|resize)\s+(.+?)\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*(?:ft|feet|m|met(?:er|re)s?)?\s*(?:by|x|×)\s*(\d+(?:\.\d+)?)\s*(ft|feet|foot|m|met(?:er|re)s?)?\b/i.exec(clause);
    if (sz) {
      const idx = findRoomIndex(cur, sz[1]);
      if (idx >= 0) {
        const isFt = /^f/i.test(sz[4] || '') || /\b(?:ft|feet|foot)\b/i.test(clause);
        const w = Math.round(Number(sz[2]) * (isFt ? 0.3048 : 1) * 100) / 100;
        const d = Math.round(Number(sz[3]) * (isFt ? 0.3048 : 1) * 100) / 100;
        if (w >= 1 && w <= 30 && d >= 1 && d <= 30) {
          const trial = cloneRooms(cur); trial[idx].width = w; trial[idx].depth = d; trial[idx].manual = true; trial[idx].measuredFromVoice = true;
          if (fits(trial)) { cur = trial; moved = idx; changes.push(`Resized ${cur[idx].name} to ${w.toFixed(2)}×${d.toFixed(2)} m.`); continue; }
        }
      }
    }

    // 7) Move room onto floor: "move X upstairs / to first floor / to ground floor"
    const flm = /\b(?:move|put|place)\s+(.+?)\s+(?:to\s+(?:the\s+)?)?(upstairs|first\s+floor|second\s+floor|upper\s+floor|ground\s+floor|downstairs)\b/i.exec(clause);
    if (flm) {
      const idx = findRoomIndex(cur, flm[1]);
      if (idx >= 1) {
        const up = /up|first|second|upper/i.test(flm[2]);
        const next = up ? applyClarifyAnswer(cur, { kind: 'storeys', room: idx }, '2') : placeRoom(cur, idx, 0, null).rooms;
        if (fits(next)) { cur = next; moved = idx; changes.push(up ? `Moved ${cur[idx].name} upstairs.` : `Moved ${cur[idx].name} to ground floor.`); continue; }
      }
    }

    // 8) Move / put / place / attach / connect room relative to another room or wall side
    const side = parseSide(clause);
    const mv = /\b(?:move|put|place|attach|connect|shift|slide|keep)\s+(.+?)\s+(?:to|on|at|beside|next\s+to|from|in\s+front\s+of|behind|above|below|under|to\s+the\s+left\s+of|to\s+the\s+right\s+of|on\s+the\s+(?:left|right|top|front|bottom|back)\s+(?:wall\s+|side\s+)?of)\s+(.+)$/i.exec(clause);
    if (mv) {
      const a = findRoomIndex(cur, stripFill(mv[1])), b = findRoomIndex(cur, mv[2], a);
      if (a >= 0 && b >= 0) {
        const res = placeRoom(cur, a, b, side);
        cur = res.rooms; if (res.moved >= 0) moved = res.moved; changes.push(res.desc); continue;
      }
      if (a >= 1 && side !== null) {
        const res = placeRoom(cur, a, cur[a].parent, side);
        cur = res.rooms; if (res.moved >= 0) moved = res.moved; changes.push(res.desc); continue;
      }
    }
    // Short form: "Common Bathroom left of Hall" / "Common Bathroom should be on the left of Hall"
    if (side !== null && !/\b(?:door|opening)\b/i.test(low)) {
      const rx = /\b(?:of|from|to)\s+(.+)$/i.exec(clause);
      const b = rx ? findRoomIndex(cur, rx[1]) : -1;
      const head = rx ? clause.slice(0, rx.index) : clause;
      const a = findRoomIndex(cur, stripFill(head), b);
      if (a >= 1 && b >= 0) {
        const res = placeRoom(cur, a, b, side);
        cur = res.rooms; if (res.moved >= 0) moved = res.moved; changes.push(res.desc); continue;
      }
      if (a >= 1 && cur[a].parent >= 0) {
        const res = placeRoom(cur, a, cur[a].parent, side);
        cur = res.rooms; if (res.moved >= 0) moved = res.moved; changes.push(res.desc); continue;
      }
    }
  }

  return {
    rooms: cur,
    changes,
    moved,
    changed: changes.length > 0,
    note: changes.length ? changes.join(' ') : 'Try: “Move Common Bathroom to the left of Hall”, “Swap Master Bedroom and Second Bedroom”, or click Ask AI.',
  };
}

// Applies structured `facts[]` returned by existing POST api/ai/rooms onto a whole-home video draft.
export function applyRoomFacts(inputRooms, facts) {
  let cur = cloneRooms(inputRooms);
  const changes = [];
  let moved = -1;
  const sideMap = { ahead: 0, right: 1, behind: 2, left: 3 };
  for (const f of Array.isArray(facts) ? facts : []) {
    if (!f || typeof f !== 'object') continue;
    const idx = findRoomIndex(cur, f.room);
    if (idx < 0) continue;
    if (f.do === 'move_room') {
      const parent = f.beside ? findRoomIndex(cur, f.beside, idx) : cur[idx].parent;
      const side = Object.hasOwn(sideMap, f.side) ? sideMap[f.side] : null;
      if (parent >= 0) {
        const res = placeRoom(cur, idx, parent, side);
        cur = res.rooms; if (res.moved >= 0) moved = res.moved; changes.push(res.desc);
      }
    } else if (f.do === 'join' && f.beside) {
      const b = findRoomIndex(cur, f.beside, idx);
      if (b >= 0) {
        const child = Math.max(idx, b);
        cur = applyClarifyAnswer(cur, { kind: 'door', room: child }, f.how === 'open' ? 'open' : 'door');
        moved = child;
        changes.push(f.how === 'open' ? `Opened passage to ${cur[child].name}.` : `Set door to ${cur[child].name}.`);
      }
    } else if (f.do === 'rename' && typeof f.name === 'string' && f.name.trim()) {
      const old = cur[idx].name; cur[idx].name = f.name.replace(/[<>]/g, '').trim().slice(0, 40); moved = idx;
      changes.push(`Renamed ${old} to ${cur[idx].name}.`);
    } else if (f.do === 'set_size' && Number.isFinite(f.width) && Number.isFinite(f.depth) && f.width >= 1 && f.width <= 30 && f.depth >= 1 && f.depth <= 30) {
      const trial = cloneRooms(cur); trial[idx].width = Math.round(f.width * 100) / 100; trial[idx].depth = Math.round(f.depth * 100) / 100;
      if (fits(trial)) { cur = trial; moved = idx; changes.push(`Resized ${cur[idx].name} to ${cur[idx].width.toFixed(2)}×${cur[idx].depth.toFixed(2)} m.`); }
    }
  }
  return { rooms: cur, changes, moved, changed: changes.length > 0, note: changes.join(' ') || 'AI did not find a matching room change. Try naming the rooms directly.' };
}

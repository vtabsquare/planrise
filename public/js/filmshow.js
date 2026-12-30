// The screen while a video is read: a road with one stop for each step, and above it the pictures, the voice and the rooms as they are found.
// It only shows what the reading tells it (filmpanel.js). Only positions and opacity move, so the reading beside it is not slowed down.
import { planPicture } from './planpicture.js';

const NS = 'http://www.w3.org/2000/svg', BARS = 56, CARDS = 5;
const STEPS = {
  video: ['video', 'Open the video', 'Opening your video', 'It stays on this device.'],
  voice: ['mic', 'Listen to you', 'Listening to your voice', 'Writing down every room and size that you say.'],
  frames: ['photo', 'Take pictures', 'Walking through your home', 'Taking pictures along the way.'],
  turns: ['turn', 'Follow your steps', 'Following your steps', 'Measuring every turn of the camera.'],
  look: ['select', 'Find the rooms', 'Finding every room', 'Comparing the pictures with what you said. This takes up to a minute.'],
  plan: ['plan', 'Draw the plan', 'Drawing your plan', 'Trying how the rooms fit together.'],
};
const el = (tag, className = '', ...children) => { const e = document.createElement(tag); e.className = className; e.append(...children); return e; };
const svg = (tag, props = {}, ...children) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); e.append(...children); return e; };
const icon = (name) => svg('svg', { 'aria-hidden': 'true' }, svg('use', { href: `#i-${name}` }));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// How loud the sound is along the video, from 0 to 1: 16-bit samples behind a header of 44 bytes, looked at in short pieces.
export function loudness(base64, n = BARS) {
  const size = Math.floor((base64.length * 3) / 4) - 44, out = []; if (size < n * 2) return Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let top = 0; for (let k = 0; k < 6; k++) { const at = Math.floor((44 + ((i + k / 6) / n) * size) / 6) * 8, s = atob(base64.slice(at, at + 512).replace(/=+$/, '')); for (let j = 0; j + 1 < s.length; j += 2) { const v = s.charCodeAt(j) | (s.charCodeAt(j + 1) << 8); top = Math.max(top, Math.abs(v > 32767 ? v - 65536 : v)); } } out.push(top);
  }
  const most = Math.max(...out, 1); return out.map((v) => v / most);
}
// The stops lie on a road that swings to and fro. `flat`: from left to right, otherwise from top to bottom.
export function road(n, w, h, flat) {
  const stops = Array.from({ length: n }, (_, i) => { const t = n > 1 ? i / (n - 1) : 0.5, swing = i % 2 ? 1 : -1; if (!flat) return { x: 44 + swing * 9, y: 30 + t * (h - 60) }; const edge = Math.min(90, w / n / 2 + 8); return { x: edge + t * (w - 2 * edge), y: h / 2 + swing * 21 }; });
  let d = `M${stops[0].x} ${stops[0].y}`; for (let i = 1; i < n; i++) { const a = stops[i - 1], b = stops[i], x = (a.x + b.x) / 2, y = (a.y + b.y) / 2; d += flat ? `C${x} ${a.y} ${x} ${b.y} ${b.x} ${b.y}` : `C${a.x} ${y} ${b.x} ${y} ${b.x} ${b.y}`; } return { stops, d };
}

export function createShow(keys) {
  const now = {}, stop = {}, main = keys.filter((k) => k !== 'turns');
  // ---- The stage
  const head = el('h3'), sub = el('p', 'showSub'), rooms = el('ul', 'showRooms'), warn = el('div', 'showWarn'), talk = el('div', 'showTalk', head, sub, rooms, warn); head.setAttribute('aria-live', 'polite'); warn.setAttribute('role', 'alert');
  const cards = Array.from({ length: CARDS }, () => { const i = el('img', 'showCard'); i.alt = ''; i.hidden = true; return i; }), tag = el('span', 'showTag'), beam = el('i', 'showBeam'), frame = el('div', 'showFrame', el('i'), el('i'), el('i'), el('i'), beam, tag), plan = el('div', 'showPlan'), draft = svg('svg', { class: 'showDraft', viewBox: '0 0 200 150' }, ...['M20 135V20H180V135H20', 'M20 80H92V20', 'M92 80V135', 'M92 58H180', 'M135 58V135', 'M135 98H180', 'M20 108H60V135'].map((d, i) => { const p = svg('path', { d, pathLength: 1 }); p.style.setProperty('--i', i); return p; })), screen = el('div', 'showScreen', ...cards, frame, draft, plan); tag.hidden = true; screen.setAttribute('aria-hidden', 'true');
  const wave = el('div', 'showWave', ...Array.from({ length: BARS }, (_, i) => { const b = el('i'); b.style.setProperty('--i', i); return b; })); wave.setAttribute('aria-hidden', 'true');
  const stage = el('section', 'showStage', el('div', 'showFloor'), talk, screen, wave);
  // ---- The road
  const clip = svg('rect', { x: 0, y: 0, width: 0, height: 0 }), ids = `road${Math.random().toString(36).slice(2, 8)}`, ways = ['showWay', 'showWay gone', 'showLine'].map((c) => svg('path', { class: c })); ways[1].setAttribute('clip-path', `url(#${ids})`);
  const drawing = svg('svg', { class: 'showDraw', 'aria-hidden': 'true' }, svg('clipPath', { id: ids }, clip), ...ways), walker = el('span', 'showWalker', icon('walk')); walker.setAttribute('aria-hidden', 'true');
  const list = el('ol', '', ...keys.map((k) => { const small = el('span'), li = el('li', '', el('i', 'showDot', icon(STEPS[k][0])), el('div', '', el('b', '', STEPS[k][1]), small)); stop[k] = { li, small }; return li; })), strip = el('div', 'showRoad', drawing, list, walker), node = el('div', 'show', stage, strip); strip.style.setProperty('--stops', keys.length);

  let way = null, at = 0, goal = 0, moving = 0, box = '';
  // The point of the road that is as far as `p` stops; the road never runs back, so it can be searched.
  const point = (p) => { const i = Math.min(keys.length - 1, Math.floor(p)), a = way.stops[i], b = way.stops[Math.min(keys.length - 1, i + 1)], k = way.flat ? 'x' : 'y', want = a[k] + (b[k] - a[k]) * (p - i); let lo = 0, hi = way.len; for (let n = 0; n < 14; n++) { const mid = (lo + hi) / 2; if (ways[0].getPointAtLength(mid)[k] < want) lo = mid; else hi = mid; } return ways[0].getPointAtLength(hi); };
  const stand = () => { if (!way) return; const p = point(at); walker.style.transform = `translate(${p.x}px,${p.y}px)`; clip.setAttribute(way.flat ? 'width' : 'height', way.flat ? p.x : p.y); };
  const step = () => { moving = 0; const d = goal - at; at = Math.abs(d) < 0.004 || calm() ? goal : at + Math.sign(d) * Math.min(Math.abs(d), Math.max(0.006, Math.abs(d) * 0.07)); stand(); if (at !== goal && node.isConnected) moving = requestAnimationFrame(step); };
  const go = (p) => { goal = Math.max(goal, p); if (!moving) moving = requestAnimationFrame(step); };
  function lay() {
    const flat = strip.clientWidth >= 640; strip.classList.toggle('flat', flat); const w = strip.clientWidth, h = strip.clientHeight; if (!w || !h || box === `${w} ${h}`) return; box = `${w} ${h}`; way = { ...road(keys.length, w, h, flat), flat };
    drawing.setAttribute('viewBox', `0 0 ${w} ${h}`); for (const p of ways) p.setAttribute('d', way.d); way.len = ways[0].getTotalLength(); clip.setAttribute('width', w); clip.setAttribute('height', h); keys.forEach((k, i) => { const { li } = stop[k]; li.style.left = `${way.stops[i].x}px`; li.style.top = `${way.stops[i].y}px`; li.classList.toggle('up', flat && i % 2 === 0); }); stand();
  }
  const watch = new ResizeObserver(lay); watch.observe(strip);

  // What is going on now: the step of the walk itself, or the turns if only they are still being measured.
  function tell() { const k = main.findLast((x) => now[x]?.on === 'on') ?? (now.turns?.on === 'on' ? 'turns' : null); if (!k) return; node.dataset.now = k; if (head.textContent !== STEPS[k][2]) head.textContent = STEPS[k][2]; sub.textContent = now[k].text || STEPS[k][3]; if (k !== 'turns') go(Math.min(keys.length - 1, keys.indexOf(k) + (now[k].share ?? 0) * 0.85)); }
  // The newest picture is in front, the older ones lie behind it.
  let front = -1; const put = (src, name = '') => { front = (front + 1) % CARDS; const c = cards[front]; c.hidden = false; c.src = src; cards.forEach((x, i) => { x.dataset.far = (front - i + CARDS) % CARDS; }); tag.textContent = name; tag.hidden = !name; };
  let tour = 0; const still = () => { clearInterval(tour); tour = 0; };

  return {
    node,
    // on: 'on', 'done', 'skip' or 'bad'. share: how much of the step is done, if that is known.
    set(k, on, text = '', share = null) {
      if (!stop[k]) return; const { li, small } = stop[k]; now[k] = { on, text, share }; li.dataset.is = on; li.style.setProperty('--share', on === 'done' ? 1 : share ?? 0); small.textContent = on === 'bad' ? 'Did not work' : on === 'on' ? (share === null ? 'Now' : `${Math.round(share * 100)} %`) : text || (on === 'done' ? 'Done' : '');
      if (on === 'bad') warn.append(el('p', 'error', text)); if (k === 'look' && on !== 'on') { still(); tag.hidden = true; } tell();
    },
    picture: (src) => { if (!tour) put(src); },
    // The pictures are looked at again, one after the other, each with the name that was said there.
    visit(l) { still(); if (!l.length) return; let i = 0; const next = () => { const p = l[i++ % l.length]; put(p.src, p.name); }; next(); if (l.length > 1) tour = setInterval(() => (node.isConnected ? next() : still()), 1900); },
    sound(base64) { loudness(base64).forEach((v, i) => wave.children[i].style.setProperty('--loud', Math.max(0.06, v).toFixed(2))); node.classList.add('heard'); },
    rooms(names) { rooms.replaceChildren(...names.map((t, i) => { const li = el('li', '', t); li.style.setProperty('--i', Math.min(i, 14)); return li; })); },
    // The plan that was found is drawn wall by wall.
    async finish(drafts) {
      still(); node.dataset.now = 'ready'; head.textContent = 'Your plan is ready'; sub.textContent = ''; go(keys.length - 1); tag.hidden = true;
      plan.replaceChildren(...drafts.filter((d) => d.draft.rooms.length).map((d) => { const f = el('div'); f.innerHTML = planPicture(d.draft); [...f.querySelectorAll('rect')].forEach((r, i) => r.style.setProperty('--i', i)); const walls = [...f.querySelectorAll('svg > path')]; walls.forEach((p, i) => { p.setAttribute('pathLength', 1); p.style.setProperty('--i', Math.round((i / walls.length) * 20)); }); return f; }));
      await new Promise((ok) => { setTimeout(ok, calm() ? 0 : 2600); });
    },
    close() { still(); watch.disconnect(); cancelAnimationFrame(moving); },
  };
}

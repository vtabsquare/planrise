// Project files, and the copy kept in this browser so that closing the tab loses nothing.
import { costOf } from './cost.js';
import { AREAS, FLOORINGS, HEIGHTS, emptyPlan } from './model.js';
import { PIECES } from './furnish.js';

export const LOOK = { floor: 'oak', all: false, wall: '#f1ece2', light: 75 };
// Each home has its own number, by which the account knows it. (crypto.randomUUID is missing on pages without https.)
export const homeId = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const h = [...b].map((v) => v.toString(16).padStart(2, '0')).join(''); return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-'); };
const pictures = new WeakMap();
const picture = (c) => { if (!c) return null; if (!pictures.has(c)) pictures.set(c, c.toDataURL('image/jpeg', 0.85)); return pictures.get(c); };
// What the photo conversation needs to go on stays in this browser: `talk` and the photos are not written into exported files.
export const pack = (p, own = false) => JSON.stringify({ app: 'plan-walk', version: 2, name: p.name, look: p.look, roof: p.roof, cost: p.cost, scan: p.scan, ...(own ? { id: p.id } : {}), ...(own && p.talk ? { talk: p.talk, shots: p.shots } : {}), floors: p.floors.map((f) => ({ name: f.name, plan: f.plan, image: picture(f.image) })) });

// Checks everything in a file before it is used. Files from the first version hold a single floor.
export async function unpack(text, toCanvas, own = false) {
  const d = JSON.parse(text), n = Number.isFinite, box = (q) => n(q.x1) && n(q.y1) && n(q.x2) && n(q.y2), hex = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : undefined);
  if (d.app !== 'plan-walk') throw new Error('not a project');
  const list = d.version === 2 ? d.floors : [{ name: 'Floor 1', plan: d.plan, image: d.image }], look = (d.version === 2 ? d.look : d.plan.look) ?? {}, name = d.version === 2 ? d.name : d.plan.name, floors = [];
  if (!Array.isArray(list) || !list.length || list.length > 12) throw new Error('no floors');
  for (const [i, f] of list.entries()) {
    const p = f.plan;
    const good = n(p.mPerPx) && p.mPerPx > 0 && p.walls.every((w) => box(w) && n(w.t)) && p.openings.every((o) => n(o.pos) && n(o.width)) && Array.isArray(p.rooms) && (p.stairs ?? []).every((s) => box(s) && s.steps > 0 && s.steps < 100) && (p.areas ?? []).every(box) && (p.splits ?? []).every(box)
      && (p.furniture ?? []).every((q) => PIECES[q.kind] && n(q.x) && n(q.y) && q.w > 0 && q.w < 20 && q.d > 0 && q.d < 20 && [0, 1, 2, 3].includes(q.side)) && (!p.align || ['x', 'y', 'bx', 'by'].every((k) => n(p.align[k])));
    if (!good) throw new Error('damaged');
    for (const a of p.areas ?? []) if (!AREAS[a.kind]) a.kind = 'patio';
    for (const r of p.rooms) { r.floor = FLOORINGS[r.floor] ? r.floor : undefined; r.wall = hex(r.wall); if (r.parts && !(Array.isArray(r.parts) && r.parts.every((q) => n(q.x) && n(q.y)))) delete r.parts; }
    p.wallHeight = p.wallHeight >= 2.3 && p.wallHeight <= 6 ? p.wallHeight : HEIGHTS.wall; delete p.look; delete p.name;
    floors.push({ name: String(f.name || `Floor ${i + 1}`).slice(0, 30), plan: { ...emptyPlan(), ...p }, image: /^data:image\/jpeg;/.test(f.image) ? await toCanvas(await (await fetch(f.image)).blob()) : null });
  }
  return { ...(own && /^[0-9a-f-]{36}$/.test(d.id) ? { id: d.id } : {}), name: typeof name === 'string' ? name.slice(0, 60) : '', roof: d.roof === true, ...(d.cost ? { cost: costOf(d.cost) } : {}), ...(own && Array.isArray(d.talk?.queue) && d.talk.draft ? { talk: d.talk, shots: d.shots ?? {} } : {}), ...(Array.isArray(d.scan?.rooms)?{scan:{rooms:d.scan.rooms.slice(0,100).map(r=>({name:String(r?.name||'Room').slice(0,40),views:Math.max(0,Math.min(28,Number(r?.views)||0)),expected:r?.expected===28?28:26,mode:['panorama','guided','partial','unaligned'].includes(r?.mode)?r.mode:'guided',measured:r?.measured===true}))}}:{}), floors, look: { floor: FLOORINGS[look.floor] ? look.floor : LOOK.floor, all: look.all === true, wall: hex(look.wall) ?? LOOK.wall, light: look.light >= 10 && look.light <= 100 ? Number(look.light) : LOOK.light } };
}

const open = () => new Promise((ok, no) => { const r = indexedDB.open('planrise', 1); r.onupgradeneeded = () => r.result.createObjectStore('projects'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function run(mode, work) { const db = await open(); try { return await new Promise((ok, no) => { const t = db.transaction('projects', mode), r = work(t.objectStore('projects')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); } }
export const kept = { put: (key, value) => run('readwrite', (s) => s.put(value, key)), get: (key) => run('readonly', (s) => s.get(key)) };

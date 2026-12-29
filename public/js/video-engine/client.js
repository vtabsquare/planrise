// Runs the room analysis beside the page, and asks the server about rooms that the app itself is unsure of.
import { analyzeRoom } from './worker.js';
let worker = null, last = 0; const waiting = new Map();
const direct = (input) => analyzeRoom(input);
export function analyzeInWorker(input) {
  if (worker === false || typeof Worker === 'undefined') return Promise.resolve().then(() => direct(input));
  return new Promise((ok, no) => {
    const id = ++last, again = () => { if (!waiting.has(id)) return; waiting.delete(id); try { ok(direct(input)); } catch (e) { no(e); } }; waiting.set(id, { ok, again });
    try {
      if (!worker) { worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); worker.onmessage = ({ data }) => { const w = waiting.get(data.id); if (!w) return; if (data.error) return w.again(); waiting.delete(data.id); w.ok(data.result); }; worker.onerror = () => { worker?.terminate?.(); worker = false; for (const w of [...waiting.values()]) w.again(); }; }
      worker.postMessage({ id, input });
    } catch { worker = false; again(); }
  });
}

export async function sha256Hex(text) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
// Never fails: without an answer the draft made on this device simply stays.
export async function analyzeWithVideoEngine({ contactSheet, meta }, { signal } = {}) {
  const local = (reason) => ({ source: 'local-fallback', reason, patch: null });
  try {
    const hash = await sha256Hex(contactSheet.base64 + JSON.stringify(meta)), limit = AbortSignal.timeout(30_000), res = await fetch('api/video-engine/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash, image: contactSheet.base64, mimeType: contactSheet.mimeType, meta }), signal: signal ? AbortSignal.any([signal, limit]) : limit });
    const d = await res.json().catch(() => null); return res.ok && d && typeof d === 'object' ? d : local(res.status === 429 ? 'too_many' : 'server_error');
  } catch { return local('no_connection'); }
}

// One-shot whole-home layout check: classifies all detected rooms, spoken sizes, openings & real doorway topology.
export async function analyzeLayoutWithVideoEngine({ contactSheet, audio = null, meta }, { signal } = {}) {
  const local = (reason) => ({ source: 'local-fallback', reason, layout: null });
  try {
    const hash = await sha256Hex('layout:v6:' + contactSheet.base64 + (audio?.base64?.length || 0) + JSON.stringify(meta)), limit = AbortSignal.timeout(85_000);
    const payload = { hash, image: contactSheet.base64, mimeType: contactSheet.mimeType, meta };
    if (audio?.base64) payload.audio = { data: audio.base64, mimeType: audio.mimeType };
    const res = await fetch('api/video-engine/layout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: signal ? AbortSignal.any([signal, limit]) : limit });
    const d = await res.json().catch(() => null);
    return res.ok && d && typeof d === 'object' ? d : local(res.status === 429 ? 'too_many' : 'server_error');
  } catch { return local('no_connection'); }
}

// Pass 2 — dedicated AI spatial orientation & turn verifier (reuses storyboard image + Pass 1 voice transcript, no audio re-sent).
export async function orientLayoutWithVideoEngine({ contactSheet, rooms, transcript = '' }, { signal } = {}) {
  const local = (reason) => ({ source: 'local-fallback', reason, orient: null, rooms: null });
  try {
    const multiFloor = rooms.some((r) => (r.floorLevel ?? 0) > 0);
    const keyRooms = rooms.map((r) => multiFloor ? [r.name, r.type, r.floorLevel ?? 0, r.startSec, r.endSec] : [r.name, r.type, r.startSec, r.endSec]);
    const hash = await sha256Hex('orient:v6:' + contactSheet.base64 + transcript + JSON.stringify(keyRooms)), limit = AbortSignal.timeout(60_000);
    const res = await fetch('api/video-engine/orient', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash, image: contactSheet.base64, mimeType: contactSheet.mimeType, rooms, transcript }), signal: signal ? AbortSignal.any([signal, limit]) : limit });
    const d = await res.json().catch(() => null);
    return res.ok && d && typeof d === 'object' ? d : local(res.status === 429 ? 'too_many' : 'server_error');
  } catch { return local('no_connection'); }
}

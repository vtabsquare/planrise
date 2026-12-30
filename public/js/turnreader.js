// Reads a video fast and measures how far the camera turned (turning.js). The video is read in a few parts at the same time.
import { lens } from './turning.js';
const WIDE = 320, GAP = 0.085, HOLE = 0.16, STALL = 2500;
const worker = () => new Worker(new URL('./turnworker.js', import.meta.url), { type: 'module' });
const answer = (w, message, ms) => new Promise((ok, no) => { const clock = setTimeout(() => no(new Error('late')), ms); w.onmessage = ({ data }) => { clearTimeout(clock); if (data.error) no(new Error(data.error)); else ok(data); }; w.onerror = (e) => { clearTimeout(clock); no(new Error(e.message || 'worker')); }; w.postMessage(message); });

// The parts one after the other, each going on from where the one before stopped.
export function join(parts) { const out = []; let sum = 0, end = -1; for (const p of parts) { const l = p.filter(([t]) => t > end); if (!l.length) continue; const from = p.findLast?.(([t]) => t <= end)?.[1] ?? p[0][1]; for (const [t, y, ...rest] of l) out.push([t, Math.round((sum + y - from) * 10) / 10, ...rest]); sum = out.at(-1)[1]; end = out.at(-1)[0]; } return out; }

async function part(open, file, from, to, step, alive, until, agree) {
  const film = await open(file), { v } = film, w = worker(); try {
    const k = WIDE / Math.max(v.videoWidth, v.videoHeight), W = Math.round(v.videoWidth * k), H = Math.round(v.videoHeight * k), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true }); w.postMessage({ start: { w: W, h: H }, gap: Math.max(0.5, v.duration / 320 || 0.5) }); let last = -1;
    const take = (t) => { if (t - last < GAP) return; last = t; g.drawImage(v, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data, grey = new Uint8Array(W * H); for (let i = 0; i < grey.length; i++) grey[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; w.postMessage({ grey, t: Math.round(t * 1000) / 1000 }, [grey.buffer]); step((t - from) / (to - from)); };
    const seek = (t) => new Promise((ok) => { const end = () => { clearTimeout(clock); v.removeEventListener('seeked', end); ok(); }, clock = setTimeout(end, 4000); v.addEventListener('seeked', end); v.currentTime = t; }); await seek(from); take(v.currentTime);
    // Playing it fast is the quickest way. Where the browser does not show the pictures, such as in a hidden tab, they are fetched one by one.
    if (v.requestVideoFrameCallback) await new Promise((ok) => {
      let seen = performance.now(), n = 0, since = from, rate = 1.5, again = 0, stuck = -1; const stop = () => { clearInterval(clock); v.pause(); ok(); }, clock = setInterval(() => { if (!alive() || performance.now() > until || performance.now() - seen > STALL) stop(); }, 300);
      const speed = (k) => { rate = Math.max(0.4, Math.min(3, rate * k)); v.playbackRate = rate; }, next = (_, m) => {
        const t = m.mediaTime; seen = performance.now(); if (t >= to || !alive()) return stop(); v.requestVideoFrameCallback(next); if (t <= last) return;
        // Pictures are missing, and a fast turn would be lost with them: back to that point, slower. Some videos have such holes themselves.
        if (t - last > HOLE && (stuck !== last || again < 2)) { again = stuck === last ? again + 1 : 1; stuck = last; speed(0.75); n = 0; since = last; v.currentTime = last + 0.02; return; }
        take(t); n++; if (t - since > 1) { speed(Math.max(0.8, Math.min(1.12, n / (t - since) / 20))); n = 0; since = t; }
      };
      v.onended = stop; v.requestVideoFrameCallback(next); v.playbackRate = rate; v.play().catch(stop);
    });
    for (let t = last + 0.1; t < to - 0.05 && !v.ended && alive() && performance.now() < until; t += 0.1) { await seek(t); take(t); }
    // The width of the lens is the same in all parts, so they decide it together.
    const view = await agree((await answer(w, { lens: true }, Math.max(1000, until - performance.now()) + 30_000)).lens); return { ...(await answer(w, { view }, 30_000)), view };
  } finally { w.terminate(); film.close(); }
}
// open: opens the file as { v, close }. Returns { yaw: [[second, degrees, points, walking]], shots, view }.
export async function readTurns(open, file, seconds, step, alive) {
  const n = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2), Math.ceil(seconds / 20))), size = seconds / n, done = Array(n).fill(0), until = performance.now() + Math.max(60, seconds) * 1000, told = []; let settle, fail; const view = new Promise((ok, no) => { settle = ok; fail = no; }); view.catch(() => {}); const agree = (l) => { told.push(l); if (told.length === n) settle(lens(told)); return view; };
  const parts = await Promise.all(done.map((_, i) => part(open, file, i * size, Math.min(seconds, (i + 1) * size + 0.3), (p) => { done[i] = Math.min(1, p); step(done.reduce((a, b) => a + b, 0) / n); }, alive, until, agree).catch((e) => { fail(e); throw e; })));
  const shots = []; for (const p of parts) for (const s of p.shots) if (!shots.length || s.t > shots.at(-1).t + 0.2) shots.push(s); return { yaw: join(parts.map((p) => p.yaw)), shots, view: parts[0].view };
}
// The plan, worked out beside the screen: see bestplan.js.
export async function planAside(input) {
  const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1)), one = async (message, ms) => { const w = worker(); try { return await answer(w, message, ms); } finally { w.terminate(); } };
  const views = (await Promise.all(Array.from({ length: n }, (_, k) => one({ input, share: [k, n] }, 60_000)))).flatMap((x) => x.views); return (await one({ input: { ...input, film: { yaw: input.film?.yaw } }, views }, 60_000)).plan;
}

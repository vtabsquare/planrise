// Finds the sharp, well lit frames of a clip. A small look at the whole clip comes first; only chosen frames are read in full size.
import { inspect } from '../scan.js';
import { difference } from '../scan-auto.js';

let buffer = new Float32Array(0);
// Brightness of every pixel. The buffer is used again by the next call, unless `own` asks for a copy to keep.
export function lumaOf({ data, width, height }, own = false) {
  const n = width * height; if (buffer.length < n) buffer = new Float32Array(n); const out = own ? new Float32Array(n) : buffer;
  for (let i = 0, p = 0; i < n; i++, p += 4) out[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  return out;
}

export function scoreFrame(image) {
  const { width: w, height: h } = image, l = lumaOf(image); let sum = 0, clippedPixels = 0, a = 0, b = 0, n = 0;
  for (let i = 0; i < w * h; i++) { sum += l[i]; if (l[i] < 8 || l[i] > 248) clippedPixels++; }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, v = 4 * l[i] - l[i - 1] - l[i + 1] - l[i - w] - l[i + w]; a += v; b += v * v; n++; }
  const sharpness = n ? b / n - (a / n) ** 2 : 0, exposure = sum / (w * h || 1), clipped = clippedPixels / (w * h || 1), off = exposure < 35 ? (35 - exposure) / 35 : exposure > 220 ? (exposure - 220) / 35 : 0;
  return { sharpness, exposure, clipped, score: Math.min(1, sharpness / 120) * (1 - Math.min(1, off)) * (1 - Math.min(0.9, clipped)) };
}

const usable = (q, least) => q && q.sharpness >= least && q.clipped < 0.6;
// The best frame for each direction. Without angles the order in the clip is used. Frames that repeat a chosen one are left out.
export function pickBestKeyframes(samples, bucketCount = 8, minSharpness = 18) {
  const turned = samples.every((s) => Number.isFinite(s.angle)), groups = Array.from({ length: bucketCount }, () => []), out = [];
  samples.forEach((s, i) => { const at = turned ? Math.round((((s.angle % 360) + 360) % 360) / (360 / bucketCount)) % bucketCount : Math.min(bucketCount - 1, Math.floor((i * bucketCount) / samples.length)); if (usable(s.quality, minSharpness)) groups[at].push(s); });
  groups.forEach((g, bucket) => { const s = g.sort((p, q) => q.quality.score - p.quality.score).find((c) => !c.hash || !out.some((o) => o.hash && difference(o, c) < 3)); if (s) out.push({ ...s, bucket }); });
  return out;
}

const canvas = (w, h) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); return c.getContext('2d', { willReadFrequently: true }); };
export function seekTo(video, t, wait = 4000) {
  return new Promise((ok, no) => {
    const end = () => { clearTimeout(timer); video.removeEventListener('seeked', end); ok(); }, timer = setTimeout(() => { video.removeEventListener('seeked', end); no(new Error('The video could not be read at this place.')); }, wait);
    video.addEventListener('seeked', end); video.currentTime = t;
  });
}
// Looks at the clip in small size, by jumping from moment to moment. Gives up (null) if this device is slow at jumping or
// does not show the frames; the caller then plays the clip instead.
export async function sampleVideo(video, { length, step, alive, update, limit = 20_000 }) {
  const w = 160, h = Math.max(1, Math.round((w * video.videoHeight) / video.videoWidth)), ctx = canvas(w, h), out = [], since = performance.now(), many = Math.ceil((length - 0.04) / step);
  for (let i = 0; i < many; i++) {
    const time = i * step; try { await seekTo(video, Math.min(length - 0.05, Math.max(0.02, time))); } catch { return null; } if (!alive()) return [];
    ctx.drawImage(video, 0, 0, w, h); const p = ctx.getImageData(0, 0, w, h); if (!p.data[(w * (h >> 1) + (w >> 1)) * 4 + 3]) return null;
    out.push({ ...inspect(p), time, actual: video.currentTime, quality: scoreFrame(p), luma: lumaOf(p, true), small: p.data, width: w, height: h });
    const spent = performance.now() - since; if (i === 7 && (spent / 8) * many > limit) return null; if (i % 8 === 0) update(`Looking through the video · ${Math.round((i / many) * 100)}%`);
  }
  return out;
}
// Reads the chosen moments in full size.
export async function readFrames(video, samples, { alive, update, most = 640 }) {
  const k = Math.min(1, most / Math.max(video.videoWidth, video.videoHeight)), ctx = canvas(Math.round(video.videoWidth * k), Math.round(video.videoHeight * k)); let n = 0;
  for (const s of samples) { try { await seekTo(video, s.actual); } catch { continue; } if (!alive()) return; ctx.drawImage(video, 0, 0, ctx.canvas.width, ctx.canvas.height); s.src = ctx.canvas.toDataURL('image/jpeg', 0.82); update(`Reading the best views · ${++n} / ${samples.length}`); }
}

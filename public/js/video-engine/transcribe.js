// Turns speech into text while filming, only after the user switches it on. The browser does the listening; some browsers send
// the sound to their maker for that, and the capture screen says so.
export function normalizeTranscript(segments) {
  return (Array.isArray(segments) ? segments : []).filter((s) => s && typeof s.text === 'string' && s.text.trim()).map((s) => { const a = Number.isFinite(s.startSec) ? Math.max(0, s.startSec) : 0; return { startSec: a, endSec: Number.isFinite(s.endSec) ? Math.max(a, s.endSec) : a, text: s.text.replace(/[\x00-\x1f\x7f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) }; }).sort((a, b) => a.startSec - b.startSec);
}
export function createLiveTranscriber({ onSegment, onEnd = () => {}, lang } = {}) {
  const Speech = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition; if (!Speech) return { supported: false, start() {}, stop() {} };
  let on = false, r = null, since = 0, from = 0; const now = () => (performance.now() - since) / 1000;
  const listen = () => {
    r = new Speech(); r.continuous = true; r.interimResults = false; r.lang = lang || navigator.language || 'en-US'; from = now();
    r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) { const [s] = normalizeTranscript([{ startSec: from, endSec: now(), text: e.results[i][0].transcript }]); from = now(); if (s) onSegment(s); } };
    r.onerror = (e) => { if (['not-allowed', 'service-not-allowed', 'audio-capture', 'network'].includes(e.error)) { on = false; onEnd(e.error); } };
    r.onend = () => { if (on) try { listen(); } catch { on = false; onEnd('stopped'); } }; r.start(); // browsers stop listening after a pause
  };
  return { supported: true, start() { if (on) return; on = true; since = performance.now(); try { listen(); } catch { on = false; onEnd('stopped'); } }, stop() { on = false; try { r?.stop(); } catch { /* was not listening */ } } };
}
// A place for a speech reader that works on a video file. None is built in, so the voice in an uploaded clip is not used locally.
let reader = null;
export const useReader = (fn) => { reader = fn; };
export async function transcribeBlob(videoFile, { onProgress = () => {} } = {}) { return reader ? normalizeTranscript(await reader(videoFile, { onProgress })) : []; }

// Encodes mono Float32 PCM samples into a compact 16-bit PCM WAV base64 payload (no dependencies).
export function encodeWavBase64(samples, sampleRate = 8000) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(bin), mimeType: 'audio/wav', byteLength: bytes.length };
}

// Extracts the audio track from an uploaded video file in the browser (no ffmpeg, 0 packages)
// resampled to 8 kHz mono WAV (~16 KB/s). Returns null for silent or audio-less videos.
export async function extractAudioWav(videoFile, { maxSec = 180, sampleRate = 8000, minRms = 0.004 } = {}) {
  const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  const OfflineCtx = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!videoFile || !AudioCtx || !OfflineCtx) return null;
  let ctx = null;
  try {
    // A phone writes 60 to 130 MB a minute, so the limit has to be well above that.
    if (!videoFile.size || videoFile.size > 400 * 1024 * 1024) return null;
    const ab = await videoFile.arrayBuffer();
    ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(ab);
    const dur = Math.min(decoded.duration, maxSec);
    if (!(dur >= 0.5)) return null;
    const frames = Math.ceil(dur * sampleRate);
    const offline = new OfflineCtx(1, frames, sampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0, 0, dur);
    const rendered = await offline.startRendering();
    const pcm = rendered.getChannelData(0);
    // Skip silent videos so we don't spend audio tokens on silence.
    let sq = 0;
    const step = Math.max(1, Math.floor(pcm.length / 8000));
    let cnt = 0;
    for (let i = 0; i < pcm.length; i += step) { sq += pcm[i] * pcm[i]; cnt++; }
    if (!cnt || Math.sqrt(sq / cnt) < minRms) return null;
    const wav = encodeWavBase64(pcm, sampleRate);
    return { ...wav, duration: +dur.toFixed(1) };
  } catch {
    return null;
  } finally {
    try { await ctx?.close?.(); } catch {}
  }
}

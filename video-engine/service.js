// One room sheet in, one checked suggestion out: remembered answer, then budget, then queue, then Gemini.
// Whatever goes wrong with the AI, the caller gets a plain "local-fallback" and the draft made on the device stays as it is.
import { createHash } from 'node:crypto';
import { openBudget } from './budget.js';
import { openCache } from './cache.js';
import { createQueue } from './queue.js';
import { VIDEO_ENGINE_PROMPT, VIDEO_ENGINE_SCHEMA, VIDEO_LAYOUT_PROMPT, VIDEO_LAYOUT_SCHEMA, VIDEO_ORIENT_PROMPT, VIDEO_ORIENT_SCHEMA, applyOrientationReply, expandCompactReply, expandLayoutReply, expandQuestions } from './schema.js';

const MAX_IMAGE = 800_000, MAX_LAYOUT_IMAGE = 1_200_000, MAX_AUDIO = 3_000_000, SECONDS = 20, LAYOUT_SECONDS = 95, ORIENT_SECONDS = 85, LAYOUT_MAX_TOKENS = 8192, RETRY = [404, 429, 500, 502, 503, 504];
const AUDIO_MIME = /^audio\/(wav|mp3|mpeg|ogg|webm|mp4|aac)$/;
const bad = (text) => Object.assign(new Error(text), { status: 400 });
const clean = (v, most) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most) : '');
const num = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined);

function parseJsonReply(raw) {
  if (typeof raw !== 'string') throw new Error('empty reply');
  let s = raw.trim();
  if (!s) throw new Error('empty reply');
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) s = fence[1].trim();
  try {
    const parsed = JSON.parse(s);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch { /* fall through to brace extraction */ }
  const first = s.indexOf('{'), last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const parsed = JSON.parse(s.slice(first, last + 1));
    if (parsed && typeof parsed === 'object') return parsed;
  }
  throw new Error('unparseable json');
}

// Only known parts of the draft go along, short and without room names that people typed.
export function metaTextOf(meta) {
  const m = meta && typeof meta === 'object' ? meta : {}, boxes = (Array.isArray(m.candidates) ? m.candidates : []).slice(0, 16).filter((c) => c && typeof c === 'object').map((c, i) => ({ n: i + 1, k: clean(c.type, 8), s: num(c.side), p: num(c.fraction), c: num(c.conf) }));
  return JSON.stringify({ guess: clean(m.type, 12) || undefined, ratio: num(m.ratio), boxes: boxes.length ? boxes : undefined, said: clean(m.voice, 300) || undefined });
}

async function gemini(env, body, signal) {
  const res = await fetch(env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/interactions', { method: 'POST', headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' }, body: JSON.stringify(body), signal });
  if (res.ok) return { status: res.status, data: await res.json(), error: '' };
  const txt = await res.text().catch(() => '');
  return { status: res.status, data: null, error: txt.slice(0, 200) };
}

export function createVideoEngine({ dataDir, env = process.env, callGemini = (body, signal) => gemini(env, body, signal), extractTextFn, now }) {
  const budget = openBudget(dataDir, { env, ...(now ? { now } : {}) }), cache = openCache(dataDir), queue = createQueue();
  const clock = now ?? (() => Date.now());
  const quotaSkip = new Map(); // model -> timestamp until which daily-quota-exhausted model is skipped
  const busySkip = new Map(); // non-lite model -> timestamp until which timed-out/503 model is skipped
  const models = () => [...new Set([env.AI_VIDEO_MODEL || 'gemini-3.5-flash-lite', ...(env.GEMINI_BACKUP ?? 'gemini-3.8-flash,gemini-3.5-flash-lite').split(',').map((m) => m.trim()).filter(Boolean), env.GEMINI_MODEL || ''].filter(Boolean))];
  // Whole-home layout reconstruction uses a stronger reasoning model first (still 1 cached call per video!).
  const layoutModels = () => [...new Set([
    ...(env.AI_LAYOUT_MODEL ? env.AI_LAYOUT_MODEL.split(',').map((m) => m.trim()).filter(Boolean) : []),
    'gemini-3.8-flash',
    env.GEMINI_MODEL || '',
    env.AI_VIDEO_MODEL || 'gemini-3.5-flash-lite',
    ...(env.GEMINI_BACKUP ?? 'gemini-3.5-flash-lite').split(',').map((m) => m.trim()).filter(Boolean),
  ].filter(Boolean))];
  const local = (reason, more = {}) => { budget.note('fallback'); return { source: 'local-fallback', reason, patch: null, ...more, budget: budget.stats() }; };

  async function call(image, mimeType, text, { prompt = VIDEO_ENGINE_PROMPT, schema = VIDEO_ENGINE_SCHEMA, maxTokens = Number(env.AI_VIDEO_MAX_OUTPUT_TOKENS) || 320, audio = null, timeoutSec = SECONDS, perTrySec = 35, modelList = null, nonLiteThinking = 'low', liteThinking = 'minimal', useBusySkip = false } = {}) {
    const overall = AbortSignal.timeout(timeoutSec * 1000); let tries = 0;
    const parts = [{ type: 'text', text: prompt }, { type: 'text', text }, { type: 'image', data: image, mime_type: mimeType }];
    if (audio) parts.push({ type: 'audio', data: audio.data, mime_type: audio.mimeType });
    const rawList = modelList ?? models();
    const t0 = clock();
    const fresh = rawList.filter((m) => (quotaSkip.get(m) ?? 0) <= t0 && (!useBusySkip || (busySkip.get(m) ?? 0) <= t0));
    const candidates = fresh.length ? fresh : rawList;
    // If models hit temporary 503, back off briefly and retry flash-lite up to 2 times before giving up.
    let saw503 = false;
    for (let pass = 0; pass < 3; pass++) {
      const list = pass === 0 ? candidates : (saw503 && !overall.aborted ? ['gemini-3.5-flash-lite'] : []);
      for (const model of list) {
        if (overall.aborted) break;
        if (tries++) { if (!budget.canSpend(0).ok) break; budget.reserve(0); } // every try counts as a request at Google
        // flash-lite supports minimal/low/medium/high; larger models use low/medium.
        const thinkingLevel = /flash-lite/.test(model) ? liteThinking : nonLiteThinking;
        const perTry = AbortSignal.any([overall, AbortSignal.timeout(Math.min(perTrySec, timeoutSec) * 1000)]);
        let r;
        try {
          r = await callGemini({ model, store: false, input: parts,
            generation_config: { thinking_level: thinkingLevel, max_output_tokens: maxTokens },
            response_format: { type: 'text', mime_type: 'application/json', schema } }, perTry);
        } catch (e) {
          if (useBusySkip && !/flash-lite/.test(model) && e?.name === 'TimeoutError') busySkip.set(model, clock() + 2 * 60_000);
          console.error('Video engine: Gemini timeout/error', model, e?.name || 'Error');
          continue;
        }
        if (r.data) return { model, data: r.data };
        if (r.status === 503) { saw503 = true; if (useBusySkip && !/flash-lite/.test(model)) busySkip.set(model, clock() + 2 * 60_000); }
        if (r.status === 429 && /per day|free tier/i.test(r.error || '')) quotaSkip.set(model, clock() + 5 * 60_000);
        console.error('Video engine: Gemini error', model, r.status, r.error || ''); if (!RETRY.includes(r.status)) return null;
      }
      if (saw503 && pass < 2 && !overall.aborted) await new Promise((ok) => setTimeout(ok, (pass + 1) * 1600));
      else if (pass > 0) break;
    }
    return null;
  }

  return {
    async analyze(input) {
      const { hash, image, mimeType, meta } = input ?? {};
      if (typeof hash !== 'string' || !/^[0-9a-f]{16,128}$/i.test(hash)) throw bad('Bad request.');
      if (typeof mimeType !== 'string' || !/^image\/(jpeg|png|webp)$/.test(mimeType) || typeof image !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw bad('Send a PNG, JPEG or WebP image.');
      if (image.length * 0.75 > MAX_IMAGE) throw Object.assign(new Error('That image is too large.'), { status: 413 });
      // The answer is kept under a number made here from the picture itself. A number sent by a browser could point to someone else's room.
      const text = metaTextOf(meta), key = createHash('sha256').update(image).update(text).digest('hex'), known = cache.get(key);
      if (known) { budget.note('cache'); return { source: 'cache', ...known, budget: budget.stats() }; }
      if (!env.GEMINI_API_KEY) return local('ai_disabled');
      const est = Math.ceil((text.length + 1200) / 4) + 260, may = budget.canSpend(est); if (!may.ok) return local(may.reason, { resetsAt: may.resetsAt });
      budget.reserve(est); let got;
      try { got = await queue.run(() => call(image, mimeType, text)); } catch (e) { budget.reconcile(0, est); if (e.status !== 429) console.error('Video engine:', e.name); return local(e.status === 429 ? 'queue_busy' : 'provider_unavailable'); }
      if (!got) { budget.reconcile(0, est); return local('provider_unavailable'); }
      const spent = got.data.usage?.total_tokens; if (Number.isFinite(spent) && spent >= 0) budget.reconcile(spent, est);
      let compact; try { compact = parseJsonReply(extractTextFn(got.data)); } catch (e) { console.error('Video engine: unreadable reply', got.model, got.data?.status, e?.message); return local('unreadable_answer'); }
      const result = { modelUsed: got.model, ...expandCompactReply(compact) }; cache.set(key, result);
      return { source: 'ai', ...result, budget: budget.stats() };
    },
    async analyzeLayout(input) {
      const { hash, image, mimeType, audio, meta } = input ?? {};
      if (typeof hash !== 'string' || !/^[0-9a-f]{16,128}$/i.test(hash)) throw bad('Bad request.');
      if (typeof mimeType !== 'string' || !/^image\/(jpeg|png|webp)$/.test(mimeType) || typeof image !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw bad('Send a PNG, JPEG or WebP image.');
      if (image.length * 0.75 > MAX_LAYOUT_IMAGE) throw Object.assign(new Error('That image is too large.'), { status: 413 });
      let validAudio = null;
      if (audio != null) {
        if (typeof audio !== 'object' || typeof audio.mimeType !== 'string' || !AUDIO_MIME.test(audio.mimeType) || typeof audio.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio.data)) throw bad('Bad audio clip.');
        if (audio.data.length * 0.75 > MAX_AUDIO) throw Object.assign(new Error('That audio clip is too large.'), { status: 413 });
        validAudio = { data: audio.data, mimeType: audio.mimeType };
      }
      const m = meta && typeof meta === 'object' ? meta : {};
      // roomCount is optional: when omitted/0, the model discovers every distinct room from storyboard + voice!
      const fixedCount = Number.isInteger(m.roomCount) && m.roomCount >= 2 && m.roomCount <= 12 ? m.roomCount : 0;
      const text = JSON.stringify({
        durationSec: num(m.durationSec),
        roomsHint: fixedCount || undefined,
        hasAudio: Boolean(validAudio),
        segments: (Array.isArray(m.segments) ? m.segments : []).slice(0, 12).map((s, i) => ({
          i, from: num(s?.from), to: num(s?.to), said: clean(s?.voice, 120) || undefined,
        })),
        said: clean(m.voice, 240) || undefined,
      });
      const hasher = createHash('sha256').update('layout:v7:').update(image).update(text);
      if (validAudio) hasher.update(validAudio.data);
      const key = hasher.digest('hex'), known = cache.get(key);
      if (known) { budget.note('cache'); return { source: 'cache', ...known, budget: budget.stats() }; }
      if (!env.GEMINI_API_KEY) return local('ai_disabled', { layout: null });
      const audioTok = validAudio ? Math.ceil((Number(m.durationSec) || 60) * 28) : 0;
      const est = Math.ceil((text.length + 3800) / 4) + audioTok + 1400, may = budget.canSpend(est);
      if (!may.ok) return local(may.reason, { layout: null, resetsAt: may.resetsAt });
      budget.reserve(est); let got;
      const runLayout = (thinking, perTrySec) => queue.run(() => call(image, mimeType, text, { prompt: VIDEO_LAYOUT_PROMPT, schema: VIDEO_LAYOUT_SCHEMA, maxTokens: LAYOUT_MAX_TOKENS, audio: validAudio, timeoutSec: LAYOUT_SECONDS, perTrySec, modelList: layoutModels(), nonLiteThinking: thinking, liteThinking: thinking, useBusySkip: true }));
      try { got = await runLayout('medium', 28); }
      catch (e) { budget.reconcile(0, est); if (e.status !== 429) console.error('Video layout:', e.name); return local(e.status === 429 ? 'queue_busy' : 'provider_unavailable', { layout: null }); }
      if (!got) { budget.reconcile(0, est); return local('provider_unavailable', { layout: null }); }
      const spent = got.data.usage?.total_tokens; if (Number.isFinite(spent) && spent >= 0) budget.reconcile(spent, est);
      let compact;
      try {
        compact = parseJsonReply(extractTextFn(got.data));
      } catch (e) {
        const raw = typeof extractTextFn(got.data) === 'string' ? extractTextFn(got.data) : '';
        console.error('Video layout: unreadable reply', got.model, got.data?.status, 'len=' + raw.length, 'thought=' + (got.data?.usage?.total_thought_tokens ?? '?'), 'out=' + (got.data?.usage?.total_output_tokens ?? '?'), e?.message, JSON.stringify(raw.slice(-160)));
        if (!budget.canSpend(est).ok) return local('unreadable_answer', { layout: null });
        budget.reserve(est);
        try { got = await runLayout('low', 40); }
        catch (e2) { budget.reconcile(0, est); console.error('Video layout retry:', e2.name); return local('unreadable_answer', { layout: null }); }
        if (!got) { budget.reconcile(0, est); return local('unreadable_answer', { layout: null }); }
        const spent2 = got.data.usage?.total_tokens; if (Number.isFinite(spent2) && spent2 >= 0) budget.reconcile(spent2, est);
        try { compact = parseJsonReply(extractTextFn(got.data)); }
        catch (e2) {
          const raw2 = typeof extractTextFn(got.data) === 'string' ? extractTextFn(got.data) : '';
          console.error('Video layout retry: unreadable reply', got.model, got.data?.status, 'len=' + raw2.length, e2?.message, JSON.stringify(raw2.slice(-160)));
          return local('unreadable_answer', { layout: null });
        }
      }
      const layout = expandLayoutReply(compact, fixedCount);
      if (!layout.rooms.length) return local('empty_layout', { layout: null });
      const result = { modelUsed: got.model, layout };
      cache.set(key, result);
      return { source: 'ai', ...result, budget: budget.stats() };
    },
    async orientLayout(input) {
      const { hash, image, mimeType, rooms, transcript } = input ?? {};
      if (typeof hash !== 'string' || !/^[0-9a-f]{16,128}$/i.test(hash)) throw bad('Bad request.');
      if (typeof mimeType !== 'string' || !/^image\/(jpeg|png|webp)$/.test(mimeType) || typeof image !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw bad('Send a PNG, JPEG or WebP image.');
      if (image.length * 0.75 > MAX_LAYOUT_IMAGE) throw Object.assign(new Error('That image is too large.'), { status: 413 });
      if (!Array.isArray(rooms) || rooms.length < 2 || rooms.length > 12) throw bad('Expected 2 to 12 rooms.');
      if (rooms.some((rm, i) => !rm || typeof rm !== 'object' || (i && !(Number.isInteger(rm.parent) && rm.parent >= 0 && rm.parent < i)) || (rm.tags != null && !Array.isArray(rm.tags)))) throw bad('Bad request.');
      // Do NOT send Pass 1's parent/side — otherwise Pass 2 anchors on Pass 1's mistakes instead of reading the video!
      // DO send the verbatim voice transcript so spoken relative directions ("opposite to X", "left/right of X") guide orientation.
      const multiFloor = rooms.some((rm) => Number.isInteger(rm?.floorLevel) && rm.floorLevel > 0);
      const cleanRooms = rooms.map((rm, i) => ({
        i,
        name: clean(rm?.name, 32) || `Room ${i + 1}`,
        type: clean(rm?.type, 16) || 'other',
        ...(multiFloor ? { fl: Number.isInteger(rm?.floorLevel) ? rm.floorLevel : 0 } : {}),
        ...(rm?.hasStairs ? { stair: true } : {}),
        from: num(rm?.startSec),
        to: num(rm?.endSec),
      }));
      const spoken = clean(transcript, 1500) || undefined;
      const text = JSON.stringify({ rooms: cleanRooms, transcript: spoken });
      const key = createHash('sha256').update('orient:v7:').update(image).update(text).digest('hex'), known = cache.get(key);
      // Only the turns are remembered: the rooms come from the browser, and their sizes may differ the next time.
      const turned = (modelUsed, orient) => { const applied = applyOrientationReply(rooms, orient); return { modelUsed, orient, rooms: applied.rooms, orientNote: applied.orientNote, questions: expandQuestions(orient, rooms.length) }; };
      if (known) { budget.note('cache'); return { source: 'cache', ...turned(known.modelUsed, known.orient), budget: budget.stats() }; }
      if (!env.GEMINI_API_KEY) return local('ai_disabled', { orient: null });
      const est = Math.ceil((text.length + 2800) / 4) + 1500, may = budget.canSpend(est);
      if (!may.ok) return local(may.reason, { orient: null, resetsAt: may.resetsAt });
      budget.reserve(est); let got;
      // Prefer the stronger reasoning models for independent storey/stair audit & spatial turn verification,
      // falling back cleanly to gemini-3.5-flash-lite if a stronger model is busy/rate-limited.
      const orientModels = [...new Set([...(env.AI_ORIENT_MODEL ? env.AI_ORIENT_MODEL.split(',').map((s) => s.trim()).filter(Boolean) : []), ...layoutModels()])];
      const runOrient = (thinking, perTrySec) => queue.run(() => call(image, mimeType, text, { prompt: VIDEO_ORIENT_PROMPT, schema: VIDEO_ORIENT_SCHEMA, maxTokens: LAYOUT_MAX_TOKENS, timeoutSec: ORIENT_SECONDS, perTrySec, modelList: orientModels, nonLiteThinking: thinking, liteThinking: thinking, useBusySkip: true }));
      try { got = await runOrient('medium', 26); }
      catch (e) { budget.reconcile(0, est); if (e.status !== 429) console.error('Video orient:', e.name); return local(e.status === 429 ? 'queue_busy' : 'provider_unavailable', { orient: null }); }
      if (!got) { budget.reconcile(0, est); return local('provider_unavailable', { orient: null }); }
      const spent = got.data.usage?.total_tokens; if (Number.isFinite(spent) && spent >= 0) budget.reconcile(spent, est);
      let compact;
      try {
        compact = parseJsonReply(extractTextFn(got.data));
      } catch (e) {
        const raw = typeof extractTextFn(got.data) === 'string' ? extractTextFn(got.data) : '';
        console.error('Video orient: unreadable reply', got.model, got.data?.status, 'len=' + raw.length, 'thought=' + (got.data?.usage?.total_thought_tokens ?? '?'), 'out=' + (got.data?.usage?.total_output_tokens ?? '?'), e?.message, JSON.stringify(raw.slice(-160)));
        if (!budget.canSpend(est).ok) return local('unreadable_answer', { orient: null });
        budget.reserve(est);
        try { got = await runOrient('low', 38); }
        catch (e2) { budget.reconcile(0, est); console.error('Video orient retry:', e2.name); return local('unreadable_answer', { orient: null }); }
        if (!got) { budget.reconcile(0, est); return local('unreadable_answer', { orient: null }); }
        const spent2 = got.data.usage?.total_tokens; if (Number.isFinite(spent2) && spent2 >= 0) budget.reconcile(spent2, est);
        try { compact = parseJsonReply(extractTextFn(got.data)); }
        catch (e2) {
          const raw2 = typeof extractTextFn(got.data) === 'string' ? extractTextFn(got.data) : '';
          console.error('Video orient retry: unreadable reply', got.model, got.data?.status, 'len=' + raw2.length, e2?.message, JSON.stringify(raw2.slice(-160)));
          return local('unreadable_answer', { orient: null });
        }
      }
      cache.set(key, { modelUsed: got.model, orient: compact });
      return { source: 'ai', ...turned(got.model, compact), budget: budget.stats() };
    },
    stats: () => ({ budget: budget.stats(), cache: cache.stats(), queue: queue.stats() }),
    close: () => cache.flush(),
  };
}

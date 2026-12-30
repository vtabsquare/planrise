// Serves the app behind a sign-in and, if GEMINI_API_KEY is set, reads plans with Gemini. No dependencies.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openAccounts } from './accounts.js';
import { allKept, bringBack, cloudReady } from './cloud.js';
import { databaseSet, openDatabase } from './database.js';
import { mailReady } from './mail.js';
import { openMemory } from './memory.js';
import {decodeUpload,decoderAvailable,command} from './video-decode.js';
import {validatedAdvice} from './public/js/scan-advisor.js';
import { createVideoEngine } from './video-engine/service.js';
const videoReady=await decoderAvailable();

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MAX_BODY = 16 * 1024 * 1024; // the sound of a ten minute video
const PER_HOUR = { read: 20, fix: 30, chat: 60, photos: 30, layout: 30, rooms: 60, step: 120, scan: 20, video: 8, listen: 20, look: 40 };
const OPEN = new Set(['/login.html', '/style.css', '/spacewalk-ui.css', '/js/login.js', '/js/theme.js', '/img/login.jpg', '/img/vtab-crest.png', '/img/logo.svg']); // all a visitor sees before signing in
const DATA = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
await bringBack(DATA, ['users.json', 'memory.json']);
// With SUPABASE_URL set, accounts, sign-ins, symbols and homes are kept in Supabase, the same for every device and server.
const online = databaseSet() ? await openDatabase(DATA).catch((e) => { console.error(e.message); process.exit(1); }) : null;
export const accounts = openAccounts(DATA, online?.accounts);
const memory = openMemory(DATA, online?.memory);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json' };

// The video engine is off unless VIDEO_ENGINE=on.
const engineOn = () => process.env.VIDEO_ENGINE === 'on', threshold = () => { const n = Number(process.env.VIDEO_CONFIDENCE_THRESHOLD); return n > 0 && n <= 1 ? n : 0.8; };
const videoEngine = createVideoEngine({ dataDir: DATA, extractTextFn: (r) => extractText(r) });

// Shared with run.py
const TASKS = JSON.parse(await readFile(new URL('./ai-request.json', import.meta.url), 'utf8'));

export function extractText(reply) {
  if (typeof reply?.output_text === 'string') return reply.output_text;
  const steps = reply?.steps ?? reply?.outputs ?? [];
  return steps
    .filter((s) => !s.type || s.type === 'model_output' || s.type === 'text')
    .flatMap((s) => s.content ?? [s])
    .filter((c) => !c?.type || c.type === 'text')
    .map((c) => c?.text ?? '').join('');
}

const PICTURE = /^image\/(png|jpeg|webp)$/, SOUND = /^audio\/wav$/;
// How hard the AI thinks before it answers. Its own default is high, which can take minutes.
const THINKING = ['low', 'medium', 'high'].includes(process.env.GEMINI_THINKING) ? process.env.GEMINI_THINKING : 'low';
const SECONDS = Number(process.env.GEMINI_SECONDS) || 90, EACH = 60;
// Free models are often busy or used up for the day; then the next one is asked.
const MODELS = [...new Set([process.env.GEMINI_MODEL || 'gemini-helium', ...(process.env.GEMINI_BACKUP ?? 'gemini-3.8-flash,gemini-3.5-flash-lite').split(',').map((m) => m.trim()).filter(Boolean)])];
// A task can name more models. Each of them has its own free limit, and none of them may use up the time of the others.
async function ask({ prompt, schema, thinking, again, models: more, last = [], seed }, parts, vote = 0) {
  const seconds = more ? Math.max(SECONDS, 170) : SECONDS, models = more ? [...new Set([...MODELS.slice(0, -1), ...more, ...MODELS.slice(-1)])] : MODELS, signal = AbortSignal.timeout(seconds * 1000), late = () => Object.assign(new Error(`The AI did not answer within ${seconds} seconds.`), { status: 504 }), codes = [], busy = new Set();
  // Where it matters most, a model that was only busy is asked a second time. The weakest models (`last`) come after that.
  const good = models.filter((m) => !last.includes(m)), order = [good, again ? good : [], last, again ? last : []].flatMap((l, i) => l.map((m) => [m, i % 2 === 1]));
  // With the same seed, the same model gives the same answer to the same video. Other votes get another seed.
  let fixed = seed === undefined ? {} : { seed: seed + vote };
  for (let i = 0; i < order.length; i++) {
    const [model, second] = order[i];
    if (second) { if (!busy.has(model)) continue; await new Promise((done) => setTimeout(done, 1500)); if (signal.aborted) throw late(); }
    let res, text;
    try {
      res = await fetch(process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
        body: JSON.stringify({
          model,
          store: false, // the API keeps requests by default
          input: [{ type: 'text', text: prompt }, ...parts],
          generation_config: { thinking_level: process.env.GEMINI_THINKING ? THINKING : thinking ?? THINKING, ...fixed },
          response_format: { type: 'text', mime_type: 'application/json', schema },
        }),
        signal: more ? AbortSignal.any([signal, AbortSignal.timeout(EACH * 1000)]) : signal,
      });
      text = await res.text();
    } catch (e) { if (more && !signal.aborted) { console.error('Gemini error', model, 'no answer'); codes.push(503); continue; } throw signal.aborted ? late() : Object.assign(new Error('The AI service could not be reached.'), { status: 502 }); }
    if (res.ok) try { const answer=JSON.parse(extractText(JSON.parse(text))); return again && /lite/.test(model) ? { ...answer, small: true } : answer; } catch { throw Object.assign(new Error('The AI gave an answer that could not be read. Try again.'), { status: 502 }); }
    if (res.status === 400 && 'seed' in fixed && /seed/i.test(text)) { fixed = {}; i--; continue; } // a model that does not know it
    console.error('Gemini error', model, res.status); codes.push(res.status); if (res.status === 503) busy.add(model);
    if (![404, 429, 500, 502, 503, 504].includes(res.status)) break;
  }
  throw Object.assign(new Error(whyNot(codes)), { status: 502 });
}
function whyNot(codes) {
  if (codes.some((c) => c === 401 || c === 403)) return 'Google did not accept the AI key. Check it in the .env file.';
  if (codes.includes(503)) return 'Google’s free AI is very busy right now. Try again in a few minutes.';
  return codes.includes(429) ? 'The free AI limit has been reached for now. Try again later.' : 'The AI service returned an error.';
}

const hits = new Map();
// What the app sends along: the plan as text, pictures each with a caption, and the sound of a video.
function partsOf(b) {
  const pictures = b.pictures ?? []; if (typeof b.text !== 'string' || b.text.length > 120_000 || !Array.isArray(pictures) || pictures.length > 40 || pictures.some((p) => typeof p?.data !== 'string' || !PICTURE.test(p.mimeType) || typeof p.caption !== 'string' || p.caption.length > 200)) throw Object.assign(new Error('Bad request.'), { status: 400 });
  if (b.audio && (typeof b.audio.data !== 'string' || !SOUND.test(b.audio.mimeType))) throw Object.assign(new Error('Bad request.'), { status: 400 });
  return [{ type: 'text', text: b.text }, ...(b.audio ? [{ type: 'audio', data: b.audio.data, mime_type: b.audio.mimeType }] : []), ...pictures.flatMap((p) => [{ type: 'text', text: p.caption }, { type: 'image', data: p.data, mime_type: p.mimeType }])];
}
function allowed(ip, task = 'read') {
  ip = `${task} ${ip}`;
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= PER_HOUR[task]) return false;
  if (hits.size > 5000) hits.clear();
  hits.set(ip, [...recent, now]);
  return true;
}

async function body(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw Object.assign(new Error('Bad request.'), { status: 415 }); // other sites cannot send this type
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('That image is too large.'), { status: 413 });
    chunks.push(c);
  }
  try { const v = JSON.parse(Buffer.concat(chunks)); if (!v || typeof v !== 'object') throw 0; return v; } catch { throw Object.assign(new Error('Bad request.'), { status: 400 }); }
}

// Behind Render every visitor seems to come from the same address; the real one is in this header, which visitors cannot set there.
const addressOf = (req) => (process.env.RENDER && req.headers['cf-connecting-ip']) || req.socket.remoteAddress;

export const server = http.createServer(async (req, res) => {
  const json = (status, data, cookie) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(cookie === undefined ? {} : { 'Set-Cookie': `planwalk=${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${cookie ? 43200 : 0}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}` }) }); res.end(JSON.stringify(data)); };
  try {
    const url = new URL(req.url, 'http://x');
    const token = /(?:^|;\s*)planwalk=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1], me = await accounts.who(token), ip = addressOf(req), api = url.pathname.startsWith('/api/') && url.pathname.slice(5), post = req.method === 'POST';
    if (api && me) await memory.fresh(); if (api === 'status') await accounts.look();
    if (api === 'status') return json(200, { ai: Boolean(me && process.env.GEMINI_API_KEY), ...(me ? { settings: memory.settings, homes: Boolean(online), video: videoReady, videoEngine: engineOn(), ...(engineOn() ? { videoThreshold: threshold() } : {}) } : {}), setup: accounts.needsSetup, user: me });
    if (post && api === 'setup') return json(200, {}, await accounts.setup(ip, await body(req)));
    if (post && api === 'login') return json(200, {}, await accounts.signIn(ip, await body(req)));
    if (post && api === 'signup') return json(200, await accounts.signUp(ip, await body(req)));
    if (post && api === 'signup/again') return json(200, await accounts.sendAgain(ip, await body(req)));
    if (post && api === 'signup/code') return json(200, {}, await accounts.confirm(await body(req)));
    if (post && api === 'forgot') return json(200, await accounts.forgotPassword(ip, await body(req)));
    if (post && api === 'forgot/again') return json(200, await accounts.sendResetAgain(ip, await body(req)));
    if (post && api === 'forgot/reset') return json(200, {}, await accounts.resetPassword(ip, await body(req)));
    if (post && api === 'logout') { await body(req); await accounts.signOut(token); return json(200, {}, ''); }
    if (api && !me) return json(401, { error: 'Please sign in again.' });
    if (post && api === 'password') return json(200, {}, await accounts.changePassword(ip, me, await body(req)));
    if (api && me.mustChange) return json(403, { error: 'Choose a new password first.' });
    if (api === 'users') return json(200, post ? await accounts.create(me, await body(req)) : { users: await accounts.list(me) });
    if (post && api === 'users/reset') return json(200, await accounts.reset(me, await body(req)));
    if (post && api === 'users/active') return json(200, await accounts.setActive(me, await body(req)));
    if (api === 'memory') return json(200, await (post ? memory.add(me, await body(req)) : memory.list(me)));
    if (post && api === 'memory/used') return json(200, await memory.used(await body(req)));
    if (post && api === 'memory/remove') return json(200, await memory.remove(me, await body(req)));
    if (post && api === 'settings') return json(200, await memory.set(me, await body(req)));
    if (api === 'project') { if (!online) return json(404, { error: 'Homes are kept in the browser on this server.' }); return json(200, post ? await online.homes.save(me, await body(req)) : await online.homes.open(me, { have: url.searchParams.get('have'), previous: url.searchParams.has('previous') })); }
    if (api === 'video-engine/stats' && !post) return me.role === 'admin' ? json(200, videoEngine.stats()) : json(403, { error: 'Only an administrator can see this.' });
    if (post && api === 'video-engine/analyze') {
      if (!engineOn()) return json(404, { error: 'Video engine is disabled.' });
      if (!memory.settings.autoFix) return json(200, { source: 'local-fallback', reason: 'admin_disabled', patch: null });
      const b = await body(req); if (!allowed(ip, 'scan')) return json(429, { error: 'Too many AI requests this hour.' });
      return json(200, await videoEngine.analyze(b));
    }
    if (post && api === 'video-engine/layout') {
      if (!engineOn()) return json(404, { error: 'Video engine is disabled.' });
      if (!memory.settings.autoFix) return json(200, { source: 'local-fallback', reason: 'admin_disabled', layout: null });
      const b = await body(req); if (!allowed(ip, 'scan')) return json(429, { error: 'Too many AI requests this hour.' });
      return json(200, await videoEngine.analyzeLayout(b));
    }
    if (post && api === 'video-engine/orient') {
      if (!engineOn()) return json(404, { error: 'Video engine is disabled.' });
      if (!memory.settings.autoFix) return json(200, { source: 'local-fallback', reason: 'admin_disabled', orient: null });
      const b = await body(req); if (!allowed(ip, 'scan')) return json(429, { error: 'Too many AI requests this hour.' });
      return json(200, await videoEngine.orientLayout(b));
    }
    if(post && api==='video/decode'){
      if(!videoReady)return json(503,{error:'Server video processing is unavailable. Try on-device processing.'});
      if(req.headers['x-planrise-video']!=='decode')return json(415,{error:'Choose a video in SpaceWalk.'});
      if(!allowed('user:'+me.id,'video')||!allowed('ip:'+ip,'video'))return json(429,{error:'Too many video scans this hour.'});
      const data=await decodeUpload(req,res,{format:url.searchParams.get('format')||'auto',time:Number(url.searchParams.get('time')||0)});
      return json(200,data);
    }
    if (post && ['ai/fix', 'ai/chat', 'ai/photos', 'ai/layout', 'ai/rooms', 'ai/step', 'ai/scan', 'ai/listen', 'ai/look'].includes(api)) {
      const task = api.slice(3), b = await body(req);
      if (!process.env.GEMINI_API_KEY) return json(503, { error: 'AI is not set up on this server.' });
      if (!memory.settings.autoFix && (task === 'fix' || task === 'photos' || task === 'layout' || b.audio || b.pictures?.length)) return json(403, { error: 'An administrator has turned off sending plans to the AI.' });
      const parts = partsOf(b); if (!allowed(ip, task)) return json(429, { error: 'Too many AI requests this hour.' });
      return json(200, await ask(TASKS[task], parts, [1, 2].includes(b.vote) ? b.vote : 0));
    }
    if (url.pathname === '/api/read-plan') {
      if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
      if (!process.env.GEMINI_API_KEY) return json(503, { error: 'AI reading is not set up on this server.' });
      if (!memory.settings.autoFix) return json(403, { error: 'An administrator has turned off sending plans to the AI.' });
      if (!allowed(ip)) return json(429, { error: 'Too many AI readings this hour.' });
      const b = await body(req);
      if (typeof b?.image !== 'string' || !PICTURE.test(b.mimeType)) return json(400, { error: 'Send a PNG, JPEG or WebP image.' });
      return json(200, await ask(TASKS, [{ type: 'image', data: b.image, mime_type: b.mimeType }]));
    }
    let page = decodeURIComponent(url.pathname); if (page === '/' || page === '/index.html') page = me && !me.mustChange ? '/index.html' : '/login.html';
    else if (!OPEN.has(page) && !(me && !me.mustChange)) return json(401, { error: 'Please sign in.' });
    const file = path.join(ROOT, page);
    if (!file.startsWith(ROOT + path.sep)) return json(404, { error: 'Not found' });
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': file.endsWith('.html') ? 'no-store' : 'no-cache', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  } catch (e) {
    if (['ENOENT', 'EISDIR'].includes(e.code) || e instanceof URIError) return json(404, { error: 'Not found' });
    if (!e.status) console.error(e);
    if(res.destroyed||res.headersSent)return;
    json(e.status ?? 500, { error: e.status ? e.message : e.name === 'TimeoutError' ? 'The AI took too long to answer.' : 'Something went wrong on the server.' });
  }
});

// Opt-in deployment verification uses a generated image, never a customer's
// video, and the same Gemini request path/schema as authenticated scan advice.
async function deploymentSmoke(){
  console.log('SpaceWalk diagnostics: video decoder '+(videoReady?'PASS':'FAIL'));
  if(!process.env.GEMINI_API_KEY){console.log('SpaceWalk diagnostics: Gemini key not configured');return;}
  try{
    const jpg=await command(process.env.FFMPEG_PATH||'ffmpeg',['-v','error','-nostdin','-f','lavfi','-i','color=c=beige:s=240x180:d=1','-vf','drawbox=x=35:y=35:w=75:h=80:color=blue:t=fill','-frames:v','1','-c:v','mjpeg','-threads','1','-f','image2pipe','pipe:1']);
    const room={name:'Test room',type:'living',width:5,depth:4,height:2.7,tags:[],floor:'tile'};
    const result=await ask(TASKS.scan,partsOf({text:JSON.stringify({request:'For this synthetic test image, set the floor finish to oak. Leave dimensions unchanged.',room,photos:true}),pictures:[{caption:'Synthetic test image; front wall',mimeType:'image/jpeg',data:jpg.toString('base64')}]}));
    const updated=validatedAdvice(room,result.patch,{vision:true});
    if(updated.floor!=='oak'||updated.width!==5||updated.depth!==4||typeof result.reply!=='string')throw Error('Unexpected structured response');
    console.log('SpaceWalk diagnostics: live Gemini multimodal structured response PASS (oak finish validated)');
  }catch(e){console.error('SpaceWalk diagnostics: live Gemini FAIL',e.status||'validation',e.message);}
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT) || 5173;
  const url = process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`;
  process.on('SIGTERM', async () => { await Promise.race([allKept(), new Promise((ok) => setTimeout(ok, 10_000))]); process.exit(0); });
  server.listen(port, () => console.log(`SpaceWalk: ${url}${accounts.needsAdmin ? `\nThere is no administrator yet. Open this link to create one: ${url}/#setup=${accounts.setupCode}${process.env.ADMIN_EMAIL && mailReady() ? '\nOr sign up in the app with the ADMIN_EMAIL address.' : ''}` : ''}\nAI reading is ${process.env.GEMINI_API_KEY ? 'on' : 'off'}. Sign-up emails are ${mailReady() ? 'on' : 'off'}. Accounts are kept ${online ? 'in Supabase' : cloudReady() ? 'in the online store' : 'on this disk'}.`));
  if(process.env.PLANRISE_SMOKE==='1')void deploymentSmoke();
}

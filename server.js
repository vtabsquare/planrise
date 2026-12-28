// Serves the app behind a sign-in and, if GEMINI_API_KEY is set, reads plans with Gemini. No dependencies.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openAccounts } from './accounts.js';
import { allKept, bringBack, cloudReady } from './cloud.js';
import { mailReady } from './mail.js';
import { openMemory } from './memory.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MAX_BODY = 6 * 1024 * 1024;
const PER_HOUR = { read: 20, fix: 30, chat: 60, scan: 20 };
const OPEN = new Set(['/login.html', '/style.css', '/js/login.js', '/img/login.jpg']); // all a visitor sees before signing in
const DATA = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
await bringBack(DATA, ['users.json', 'memory.json']);
export const accounts = openAccounts(DATA);
const memory = openMemory(DATA);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json' };

// Shared with run.py
const TASKS = JSON.parse(await readFile(new URL('./ai-request.json', import.meta.url), 'utf8'));

export function extractText(reply) {
  if (typeof reply?.output_text === 'string') return reply.output_text;
  const steps = reply?.steps ?? reply?.outputs ?? [];
  return steps
    .filter((s) => !s.type || s.type === 'model_output' || s.type === 'text')
    .flatMap((s) => s.content ?? [s])
    .map((c) => c?.text ?? '').join('');
}

const PICTURE = /^image\/(png|jpeg|webp)$/;
// How hard the AI thinks before it answers. Its own default is high, which can take minutes.
const THINKING = ['low', 'medium', 'high'].includes(process.env.GEMINI_THINKING) ? process.env.GEMINI_THINKING : 'low';
const SECONDS = Number(process.env.GEMINI_SECONDS) || 90;
// Free models are often busy or used up for the day; then the next one is asked.
const MODELS = [...new Set([process.env.GEMINI_MODEL || 'gemini-helium', ...(process.env.GEMINI_BACKUP ?? 'gemini-3.8-flash,gemini-3.5-flash-lite').split(',').map((m) => m.trim()).filter(Boolean)])];
async function ask({ prompt, schema }, parts) {
  const signal = AbortSignal.timeout(SECONDS * 1000), late = () => Object.assign(new Error(`The AI did not answer within ${SECONDS} seconds.`), { status: 504 }), codes = [];
  for (const model of MODELS) {
    let res, text;
    try {
      res = await fetch(process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
        body: JSON.stringify({
          model,
          store: false, // the API keeps requests by default
          input: [{ type: 'text', text: prompt }, ...parts],
          generation_config: { thinking_level: THINKING },
          response_format: { type: 'text', mime_type: 'application/json', schema },
        }),
        signal,
      });
      text = await res.text();
    } catch (e) { throw signal.aborted ? late() : Object.assign(new Error('The AI service could not be reached.'), { status: 502 }); }
    if (res.ok) try { return JSON.parse(extractText(JSON.parse(text))); } catch { throw Object.assign(new Error('The AI gave an answer that could not be read. Try again.'), { status: 502 }); }
    console.error('Gemini error', model, res.status, text.slice(0, 500)); codes.push(res.status);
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
// What the app sends along: the plan as text, and pictures each with a caption.
function partsOf(b) {
  const pictures = b.pictures ?? []; if (typeof b.text !== 'string' || b.text.length > 120_000 || !Array.isArray(pictures) || pictures.length > 16 || pictures.some((p) => typeof p?.data !== 'string' || !PICTURE.test(p.mimeType) || typeof p.caption !== 'string' || p.caption.length > 200)) throw Object.assign(new Error('Bad request.'), { status: 400 });
  return [{ type: 'text', text: b.text }, ...pictures.flatMap((p) => [{ type: 'text', text: p.caption }, { type: 'image', data: p.data, mime_type: p.mimeType }])];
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
    const token = /(?:^|;\s*)planwalk=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1], me = accounts.who(token), ip = addressOf(req), api = url.pathname.startsWith('/api/') && url.pathname.slice(5), post = req.method === 'POST';
    if (api === 'status') return json(200, { ai: Boolean(me && process.env.GEMINI_API_KEY), ...(me ? { settings: memory.settings } : {}), setup: accounts.needsSetup, user: me });
    if (post && api === 'setup') return json(200, {}, await accounts.setup(ip, await body(req)));
    if (post && api === 'login') return json(200, {}, await accounts.signIn(ip, await body(req)));
    if (post && api === 'signup') return json(200, await accounts.signUp(ip, await body(req)));
    if (post && api === 'signup/again') return json(200, await accounts.sendAgain(ip, await body(req)));
    if (post && api === 'signup/code') return json(200, {}, await accounts.confirm(await body(req)));
    if (post && api === 'logout') { await body(req); accounts.signOut(token); return json(200, {}, ''); }
    if (api && !me) return json(401, { error: 'Please sign in again.' });
    if (post && api === 'password') return json(200, {}, await accounts.changePassword(ip, me, await body(req)));
    if (api && me.mustChange) return json(403, { error: 'Choose a new password first.' });
    if (api === 'users') return json(200, post ? await accounts.create(me, await body(req)) : { users: accounts.list(me) });
    if (post && api === 'users/reset') return json(200, await accounts.reset(me, await body(req)));
    if (post && api === 'users/active') return json(200, accounts.setActive(me, await body(req)));
    if (api === 'memory') return json(200, post ? memory.add(me, await body(req)) : memory.list(me));
    if (post && api === 'memory/used') return json(200, memory.used(await body(req)));
    if (post && api === 'memory/remove') return json(200, memory.remove(me, await body(req)));
    if (post && api === 'settings') return json(200, memory.set(me, await body(req)));
    if (post && (api === 'ai/fix' || api === 'ai/chat' || api === 'ai/scan')) {
      const task = api.slice(3), b = await body(req);
      if (!process.env.GEMINI_API_KEY) return json(503, { error: 'AI is not set up on this server.' });
      if (!memory.settings.autoFix && (task === 'fix' || b.pictures?.length)) return json(403, { error: 'An administrator has turned off sending plans to the AI.' });
      const parts = partsOf(b); if (!allowed(ip, task)) return json(429, { error: 'Too many AI requests this hour.' });
      return json(200, await ask(TASKS[task], parts));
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
    json(e.status ?? 500, { error: e.status ? e.message : e.name === 'TimeoutError' ? 'The AI took too long to answer.' : 'Something went wrong on the server.' });
  }
});

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT) || 5173;
  const url = process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`;
  process.on('SIGTERM', async () => { await Promise.race([allKept(), new Promise((ok) => setTimeout(ok, 10_000))]); process.exit(0); });
  server.listen(port, () => console.log(`PlanRise: ${url}${accounts.needsAdmin ? `\nThere is no administrator yet. Open this link to create one: ${url}/#setup=${accounts.setupCode}${process.env.ADMIN_EMAIL && mailReady() ? '\nOr sign up in the app with the ADMIN_EMAIL address.' : ''}` : ''}\nAI reading is ${process.env.GEMINI_API_KEY ? 'on' : 'off'}. Sign-up emails are ${mailReady() ? 'on' : 'off'}. Accounts are kept ${cloudReady() ? 'in the online store' : 'on this disk'}.`));
}

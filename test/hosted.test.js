// The app as a free host runs it: the disk is wiped at every restart, mail ports are closed. Both online services are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), pass = 'some long words 5';
for (const way of ['google', 'brevo and upstash']) test(`accounts and sign-up survive a host that wipes its disk: ${way}`, async (t) => {
  const base = mkdtempSync(path.join(tmpdir(), 'planrise-')), kept = new Map(), mails = [], apps = []; let broken = false;
  // The real script, with stand-ins for Google's services that keep to its limits.
  const props = new Map(), google = vm.createContext({ LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, MailApp: { sendEmail: (m) => mails.push({ to: [{ email: m.to }], subject: m.subject, textContent: m.body }) }, PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperties: (o) => { for (const [k, v] of Object.entries(o)) { if (v.length > 9000) throw new Error('Argument too large'); props.set(k, v); } } }) }, ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (x) => ({ x, setMimeType() { return this; } }) } });
  vm.runInContext(readFileSync(path.join(ROOT, 'google-script.gs'), 'utf8'), google); let said = '';
  const users = () => JSON.parse(way === 'google' ? Array.from({ length: Number(props.get('parts')) }, (_, i) => props.get(`part${i}`)).join('') : kept.get('planrise:users.json')).users;
  const fake = http.createServer(async (req, res) => {
    if (req.url === '/said') { res.end(said); return; } // Google hands its answer over with a redirect
    const c = []; for await (const d of req) c.push(d); const b = JSON.parse(Buffer.concat(c)), send = (s, v) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (req.url === '/exec') { if (broken) { res.end('<html>Sorry</html>'); return; } google.e = { postData: { contents: JSON.stringify(b) } }; said = vm.runInContext('doPost(e)', google).x; res.writeHead(302, { Location: '/said' }); res.end(); return; }
    if (req.url === '/mail') { assert.equal(req.headers['api-key'], 'brevo-test'); mails.push(b); return send(201, { messageId: '1' }); }
    if (broken || req.headers.authorization !== 'Bearer store-test') return send(401, { error: 'WRONGPASS' });
    if (b[0] === 'SET') { kept.set(b[1], b[2]); return send(200, { result: 'OK' }); } return send(200, { result: kept.get(b[1]) ?? null });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r)); const store = `http://127.0.0.1:${fake.address().port}`;
  const hook = path.join(base, 'hook.mjs'); writeFileSync(hook, `const f=fetch;globalThis.fetch=(u,o)=>f(String(u)==='https://api.brevo.com/v3/smtp/email'?'${store}/mail':u,o);`);
  t.after(() => { apps.forEach((a) => a.kill()); fake.close(); rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  let n = 0;
  const start = async () => {
    const port = 20000 + Math.floor(Math.random() * 20000), env = { ...process.env, PORT: String(port), DATA_DIR: path.join(base, `disk${n++}`), RENDER: 'true', RENDER_EXTERNAL_URL: 'https://planrise.example', ADMIN_EMAIL: 'Owner@Example.com', ...(way === 'google' ? { GOOGLE_SCRIPT_URL: `${store}/exec` } : { BREVO_EMAIL: 'app@example.com', BREVO_API_KEY: 'brevo-test', UPSTASH_REDIS_REST_URL: store, UPSTASH_REDIS_REST_TOKEN: 'store-test' }), GEMINI_API_KEY: '' };
    const app = spawn(process.execPath, ['--import', pathToFileURL(hook).href, 'server.js'], { cwd: ROOT, env }); apps.push(app); let out = ''; app.stdout.on('data', (d) => { out += d; }); app.stderr.on('data', (d) => { out += d; });
    await new Promise((ok) => { app.stdout.on('data', () => /Accounts are kept/.test(out) && ok()); app.on('exit', ok); }); let cookie = '';
    const call = async (url, b) => { const r = await fetch(`http://127.0.0.1:${port}${url}`, { method: b ? 'POST' : 'GET', headers: { cookie, 'cf-connecting-ip': '9.9.9.9', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b && JSON.stringify(b) }); cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie; return { status: r.status, json: await r.json().catch(() => null) }; };
    return { app, call, out: () => out, stop: () => new Promise((ok) => { app.on('exit', ok); app.kill(); }) };
  };
  const signUp = async (a, name) => { const { ticket } = (await a.call('/api/signup', { name, password: pass })).json; return a.call('/api/signup/code', { ticket, code: /\d{6}/.exec(mails.at(-1).textContent)[0] }); };
  if (way === 'google') { const long = 'x'.repeat(50_000), ask = (b) => { google.e = { postData: { contents: JSON.stringify(b) } }; return JSON.parse(vm.runInContext('doPost(e)', google).x).result; }; ask({ do: 'set', text: long }); assert.equal(ask({ do: 'get' }), long, 'long lists are stored in parts'); props.clear(); }
  let a = await start(); assert.match(a.out(), /https:\/\/planrise\.example\/#setup=/); assert.equal((await a.call('/api/status')).json.setup, true);
  assert.equal((await signUp(a, 'friend@example.com')).status, 200, 'people can sign up before there is an administrator'); assert.equal((await a.call('/api/status')).json.user.role, 'member');
  assert.equal((await signUp(a, 'owner@example.com')).status, 200); assert.equal((await a.call('/api/status')).json.user.role, 'admin', 'ADMIN_EMAIL becomes administrator'); assert.deepEqual(mails[0].to, [{ email: 'friend@example.com' }]); if (way !== 'google') assert.equal(mails[0].sender.email, 'app@example.com');
  await a.stop(); a = await start(); assert.doesNotMatch(a.out(), /#setup=/); assert.equal((await a.call('/api/login', { name: 'friend@example.com', password: pass })).status, 200, 'the account is still there after a restart with an empty disk');
  const { ticket } = (await a.call('/api/signup', { name: 'lost@example.com', password: pass })).json; broken = true; assert.equal((await a.call('/api/signup/code', { ticket, code: /\d{6}/.exec(mails.at(-1).textContent)[0] })).status, 503, 'never says yes to an account that is not stored');
  if (way === 'google') { assert.equal((await a.call('/api/signup', { name: 'x@example.com', password: pass })).status, 502); assert.ok(!a.out().includes('/exec\n') && !a.out().includes(store), 'the script address is never written to the log'); } await a.stop();
  a = await start(); assert.match(a.out(), /could not be read/); assert.notEqual(a.app.exitCode, 0); assert.equal(users().length, 2, 'a store that fails is never overwritten');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mailbox } from './mailbox.js';

const dir = mkdtempSync(path.join(tmpdir(), 'planwalk-')); process.env.DATA_DIR = dir;
const { server, accounts, extractText } = await import('../server.js');
const realFetch = fetch; let base;
test.before(async () => { delete process.env.GEMINI_API_KEY; await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; });
test.after(() => { server.close(); rmSync(dir, { recursive: true }); });
const visitor = () => { // a browser with its own cookie
  let cookie = '';
  return async (url, b, type = 'application/json') => {
    const res = await realFetch(base + url, { method: b === undefined ? 'GET' : 'POST', headers: { cookie, ...(b === undefined ? {} : { 'content-type': type }) }, body: b === undefined ? undefined : JSON.stringify(b) });
    const set = res.headers.get('set-cookie'); if (set) { assert.match(set, /HttpOnly; SameSite=Lax/); cookie = set.split(';')[0]; }
    return { status: res.status, text: await res.clone().text(), json: await res.json().catch(() => null) };
  };
};
const boss = visitor(), pass = 'correct horse 1';

test('accounts', async () => {
  const out = visitor();
  assert.match((await out('/')).text, /id="signIn"/, 'visitors get the sign-in page');
  for (const f of ['/js/app.js', '/samples/home.svg', '/vendor/three.module.js']) assert.equal((await out(f)).status, 401, f);
  assert.match((await out('/js/%2e%2e/index.html')).text, /id="signIn"/);
  assert.equal((await out('/js/login.js')).status, 200);
  assert.equal((await out('/api/users')).status, 401);
  assert.equal((await out('/api/read-plan', {})).status, 401);
  assert.deepEqual((await out('/api/status')).json, { ai: false, setup: true, user: null });
  assert.equal((await out('/api/setup', { code: 'wrong', name: 'boss@example.com', password: pass })).status, 403);
  assert.equal((await boss('/api/setup', { code: accounts.setupCode, name: 'boss@example.com', password: 'short' })).status, 400);
  assert.equal((await boss('/api/setup', { code: accounts.setupCode, name: 'Boss@Example.com', password: pass })).status, 200);
  assert.equal((await out('/api/setup', { code: accounts.setupCode, name: 'other', password: pass })).status, 409, 'only the first visitor can set up');
  assert.match((await boss('/')).text, /id="plan"/);
  assert.ok(!readFileSync(path.join(dir, 'users.json'), 'utf8').includes(pass), 'passwords are never stored');
  assert.equal((await out('/api/login', { name: 'boss@example.com', password: pass }, 'text/plain')).status, 415, 'other sites cannot post a sign-in');

  const made = (await boss('/api/users', { name: 'client01', role: 'member' })).json; assert.match(made.password, /^\w{4}-\w{4}-\w{4}$/);
  assert.equal((await boss('/api/users', { name: 'CLIENT01' })).status, 409);
  const client = visitor(); assert.equal((await client('/api/login', { name: 'client01', password: made.password })).status, 200);
  assert.match((await client('/')).text, /id="signIn"/, 'a temporary password must be changed first');
  assert.equal((await client('/js/app.js')).status, 401);
  assert.equal((await client('/api/password', { current: 'nope', password: 'my own words 2' })).status, 403);
  assert.equal((await client('/api/password', { current: made.password, password: 'my own words 2' })).status, 200);
  assert.match((await client('/')).text, /id="plan"/);
  assert.equal((await client('/api/users')).status, 403, 'members cannot see accounts');
  assert.equal((await client('/api/users', { name: 'friend' })).status, 403);

  const list = (await boss('/api/users')).json.users; assert.equal(list.length, 2); assert.ok(!('hash' in list[0]));
  assert.equal((await boss('/api/users/active', { id: list[0].id, active: false })).status, 400, 'an administrator cannot lock themselves out');
  await boss('/api/users/active', { id: made.user.id, active: false });
  assert.equal((await client('/api/status')).json.user, null, 'disabling signs the person out');
  assert.equal((await client('/api/login', { name: 'client01', password: 'my own words 2' })).status, 401);
  await boss('/api/users/active', { id: made.user.id, active: true });
  const again = (await boss('/api/users/reset', { id: made.user.id })).json.password;
  assert.equal((await client('/api/login', { name: 'client01', password: 'my own words 2' })).status, 401);
  assert.equal((await client('/api/login', { name: 'client01', password: again })).status, 200);
  await client('/api/logout', {}); assert.equal((await client('/api/status')).json.user, null);
  let last; for (let i = 0; i < 9; i++) last = await out('/api/login', { name: 'nobody', password: 'x' }); assert.equal(last.status, 429, 'guessing is slowed down');
});

test('files and AI', async (t) => {
  for (const f of ['/..%2fserver.js', '/..%2f.env', '/..%2fdata%2fusers.json']) assert.equal((await boss(f)).status, 404, 'files outside public are not served');
  const post = (b) => boss('/api/read-plan', b);
  assert.equal((await post({})).status, 503);
  process.env.GEMINI_API_KEY = 'test-only'; let sent;
  t.after(() => { delete process.env.GEMINI_API_KEY; globalThis.fetch = realFetch; });
  globalThis.fetch = async (_u, o) => { sent = JSON.parse(o.body); return Response.json({ steps: [{ type: 'thought', content: [{ text: 'no' }] }, { type: 'model_output', content: [{ type: 'text', text: '{"rooms":[]}' }] }] }); };
  assert.equal((await post({ image: 'x', mimeType: 'text/html' })).status, 400);
  assert.deepEqual((await post({ image: 'AAAA', mimeType: 'image/png' })).json, { rooms: [] });
  assert.equal(sent.store, false, 'Google must not be asked to store the plan');
  globalThis.fetch = async () => new Response('{}', { status: 429 });
  const r = await post({ image: 'AAAA', mimeType: 'image/png' });
  assert.equal(r.status, 502); assert.match(r.json.error, /limit/);
  assert.equal(extractText({ output_text: 'a' }), 'a');
  // A busy model hands over to the next one; quick thinking is asked for.
  const asked = []; globalThis.fetch = async (_u, o) => { sent = JSON.parse(o.body); asked.push(sent.model); return asked.length < 2 ? new Response('{}', { status: 503 }) : Response.json({ output_text: '{"rooms":[1]}' }); };
  assert.deepEqual((await post({ image: 'AAAA', mimeType: 'image/png' })).json, { rooms: [1] }); assert.equal(asked.length, 2); assert.notEqual(asked[0], asked[1]); assert.equal(sent.generation_config.thinking_level, 'low');
  globalThis.fetch = async () => new Response('{}', { status: 503 }); assert.match((await post({ image: 'AAAA', mimeType: 'image/png' })).json.error, /busy/);
  let tries = 0; globalThis.fetch = async () => { tries++; return new Response('{}', { status: 403 }); }; assert.match((await post({ image: 'AAAA', mimeType: 'image/png' })).json.error, /key/); assert.equal(tries, 1);

  // Fixes and chat
  const picture = { data: 'AAAA', mimeType: 'image/png', caption: 'Picture 1' }; let model;
  globalThis.fetch = async (_u, o) => { sent = JSON.parse(o.body); return Response.json({ output_text: model }); };
  model = '{"changes":[]}'; assert.deepEqual((await boss('/api/ai/fix', { text: 'plan', pictures: [picture] })).json, { changes: [] });
  assert.equal(sent.store, false); assert.deepEqual(sent.input.map((q) => q.type), ['text', 'text', 'text', 'image']); assert.ok(sent.response_format.schema.properties.changes);
  assert.equal((await boss('/api/ai/fix', { text: 'plan', pictures: [{ ...picture, mimeType: 'text/html' }] })).status, 400);
  model = '{"photos":[]}'; assert.deepEqual((await boss('/api/ai/photos', { text: 'photos', pictures: [picture] })).json, { photos: [] }); model = '{"rooms":[]}'; assert.deepEqual((await boss('/api/ai/layout', { text: 'photos', pictures: Array(20).fill(picture) })).json, { rooms: [] }); model = '{"facts":[]}'; assert.deepEqual((await boss('/api/ai/rooms', { text: 'the kitchen is on the left' })).json, { facts: [] });
  // A video: its sound is written down, its pictures are looked at.
  const audio = { data: 'AAAA', mimeType: 'audio/wav' }; model = '{"rooms":[],"mentions":[],"lines":[]}'; assert.equal((await boss('/api/ai/listen', { text: 'sound', audio })).status, 200); assert.ok(sent.input.some((q) => q.type === 'audio' && q.mime_type === 'audio/wav')); assert.ok(sent.response_format.schema.properties.lines); assert.equal(sent.store, false);
  // Every model has its own daily limit: a video goes on to the next one, also when one gives no answer at all.
  { const was = globalThis.fetch, asked = []; globalThis.fetch = async (_u, o) => { asked.push(JSON.parse(o.body).model); if (asked.length < 3) return new Response('{}', { status: 429 }); if (asked.length === 3) throw new DOMException('late', 'TimeoutError'); return Response.json({ output_text: model }); };
    assert.equal((await boss('/api/ai/listen', { text: 'sound', audio })).status, 200); assert.equal(asked.length, 4); assert.equal(new Set(asked).size, 4); globalThis.fetch = was; }
  assert.equal((await boss('/api/ai/listen', { text: 'sound', audio: { ...audio, mimeType: 'text/html' } })).status, 400); assert.equal((await boss('/api/ai/listen', { text: 'sound', audio: { data: 5, mimeType: 'audio/wav' } })).status, 400);
  assert.equal((await boss('/api/ai/look', { text: 'pictures', pictures: [picture] })).status, 200); assert.ok(sent.response_format.schema.properties.log);
  model = 'not json'; assert.equal((await boss('/api/ai/chat', { text: 'hi' })).status, 502);
  model = '{"reply":"ok"}'; assert.equal((await boss('/api/ai/chat', { text: 'hi' })).json.reply, 'ok');

  // What is remembered, and the switches
  const entry = { image: `data:image/png;base64,${'A'.repeat(60)}`, value: 'sofa', w: 2, d: 0.9 };
  assert.equal((await boss('/api/memory', { ...entry, image: 'javascript:x' })).status, 400); assert.equal((await boss('/api/memory', { ...entry, value: '<b>' })).status, 400); assert.equal((await boss('/api/memory', { ...entry, w: 99 })).status, 400);
  const { id } = (await boss('/api/memory', entry)).json; assert.equal((await boss('/api/memory', { ...entry, value: 'bed' })).json.id, id, 'the same drawing is corrected, not doubled');
  const made = (await boss('/api/users', { name: 'member2' })).json, member = visitor(); await member('/api/login', { name: 'member2', password: made.password }); await member('/api/password', { current: made.password, password: 'some lab words 7' });
  await member('/api/memory/used', { ids: [id] }); let list = (await member('/api/memory')).json.entries; assert.equal(list[0].value, 'bed'); assert.equal(list[0].uses, 1); assert.ok(!('by' in list[0]), 'members do not see who taught it');
  assert.equal((await member('/api/memory/remove', { id })).status, 403); assert.equal((await member('/api/settings', { autoFix: false })).status, 403);
  assert.deepEqual((await boss('/api/settings', { autoFix: false, learn: false })).json, { autoFix: false, learn: false });
  assert.equal((await member('/api/ai/listen', { text: 'sound', audio })).status, 403); assert.equal((await member('/api/ai/look', { text: 'pictures', pictures: [picture] })).status, 403);
  assert.equal((await member('/api/ai/photos', { text: 'photos', pictures: [picture] })).status, 403); assert.equal((await member('/api/ai/layout', { text: 'photos', pictures: [picture] })).status, 403); assert.equal((await member('/api/ai/fix', { text: 'plan', pictures: [picture] })).status, 403); assert.equal((await member('/api/ai/chat', { text: 'x', pictures: [picture] })).status, 403); assert.equal((await member('/api/ai/chat', { text: 'x' })).status, 200);
  assert.equal((await post({ image: 'AAAA', mimeType: 'image/png' })).status, 403); assert.equal((await member('/api/memory', entry)).status, 403);
  assert.equal((await boss('/api/memory/remove', { id })).status, 200); assert.equal((await boss('/api/memory')).json.entries.length, 0);
});

test('sign-up needs the code from the email', async (t) => {
  const box = await mailbox(), v = visitor(), pw = 'a long new word 3', users = () => JSON.parse(readFileSync(path.join(dir, 'users.json'), 'utf8')).users, code = () => /\d{6}/.exec(box.mails.at(-1).text)[0];
  t.after(() => { box.close(); for (const k of ['MAIL_USER', 'MAIL_PASSWORD', 'MAIL_HOST', 'MAIL_PORT']) delete process.env[k]; });
  assert.equal((await v('/api/signup', { name: 'new@example.com', password: pw })).status, 503, 'says so when email is not set up');
  Object.assign(process.env, { MAIL_USER: 'app@example.com', MAIL_PASSWORD: 'abcd efgh', MAIL_HOST: '127.0.0.1', MAIL_PORT: String(box.port) });
  for (const name of ['client', 'a@b', 'a b@example.com', 'x@example.com\r\nBcc: y@example.com', 'x@example.com>', '', null, 5]) assert.equal((await v('/api/signup', { name, password: pw })).status, 400, String(name));
  assert.equal((await v('/api/signup', { name: 'new@example.com', password: 'short' })).status, 400); assert.equal(box.mails.length, 0);
  const before = users().length, made = await v('/api/signup', { name: ' New@Example.com ', password: pw }), { ticket } = made.json; assert.equal(made.status, 200); assert.deepEqual(Object.keys(made.json), ['ticket'], 'the code is only in the email');
  assert.equal(box.login, '\0app@example.com\0abcdefgh'); assert.equal(box.mails[0].to, 'new@example.com'); assert.match(box.mails[0].subject, /^\d{6} is your/);
  assert.equal(users().length, before, 'no account before the code'); assert.equal((await v('/api/login', { name: 'new@example.com', password: pw })).status, 401); assert.equal((await v('/api/status')).json.user, null);
  const first = code(); assert.equal((await v('/api/signup/again', { ticket })).status, 200); if (first !== code()) assert.equal((await v('/api/signup/code', { ticket, code: first })).status, 403, 'only the newest code works');
  assert.equal((await v('/api/signup/code', { ticket: 'x', code: code() })).status, 410); assert.equal((await v('/api/signup/code', { ticket, code: Number(code()) })).status, 403);
  assert.equal((await v('/api/signup/code', { ticket, code: code() })).status, 200); const me = (await v('/api/status')).json.user; assert.deepEqual([me.name, me.role, me.mustChange], ['new@example.com', 'member', false]); assert.match((await v('/')).text, /id="plan"/);
  assert.equal((await v('/api/signup/code', { ticket, code: code() })).status, 410, 'a code works once'); assert.equal((await v('/api/users')).status, 403); assert.equal((await visitor()('/api/login', { name: 'new@example.com', password: pw })).status, 200);
  // Someone who already has an account: the page answers the same, the email explains.
  const twice = await v('/api/signup', { name: 'boss@example.com', password: pw }); assert.equal(twice.status, 200); assert.match(box.mails.at(-1).subject, /already have/); assert.equal((await v('/api/signup/code', { ticket: twice.json.ticket, code: '000000' })).status, 403);
  // Guessing
  const other = (await v('/api/signup', { name: 'guess@example.com', password: pw })).json.ticket, right = code(), wrong = right === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) assert.equal((await v('/api/signup/code', { ticket: other, code: wrong })).status, 403); assert.equal((await v('/api/signup/code', { ticket: other, code: right })).status, 410, 'five wrong tries end a code');
  // Expiry, refused addresses, a broken mail server, too many emails
  const late = (await v('/api/signup', { name: 'late@example.com', password: pw })).json.ticket, now = Date.now; Date.now = () => now() + 11 * 60_000; try { assert.equal((await v('/api/signup/code', { ticket: late, code: code() })).status, 410); } finally { Date.now = now; }
  box.refuse.add('no@example.com'); assert.match((await v('/api/signup', { name: 'no@example.com', password: pw })).json.error, /refused/);
  let last; for (let i = 0; i < 6; i++) last = await v('/api/signup', { name: 'many@example.com', password: pw }); assert.equal(last.status, 429);
  process.env.MAIL_PORT = '1'; const down = await v('/api/signup', { name: 'down@example.com', password: pw }); assert.equal(down.status, 502); assert.ok(!/abcd/.test(down.text));
});

test('forgot password sends a code, verifies it, and immediately resets the password', async (t) => {
  const box = await mailbox(), v = visitor(), oldPw = 'correct horse 1', newPw = 'brand new pass 9', code = () => /\d{6}/.exec(box.mails.at(-1).text)[0];
  t.after(() => { box.close(); for (const k of ['MAIL_USER', 'MAIL_PASSWORD', 'MAIL_HOST', 'MAIL_PORT']) delete process.env[k]; });
  // Mail not configured yet
  assert.equal((await v('/api/forgot', { name: 'boss@example.com' })).status, 503);
  Object.assign(process.env, { MAIL_USER: 'app@example.com', MAIL_PASSWORD: 'abcd efgh', MAIL_HOST: '127.0.0.1', MAIL_PORT: String(box.port) });
  // Invalid email
  assert.equal((await v('/api/forgot', { name: 'not-an-email' })).status, 400);
  // Existing signed-in session should be invalidated after reset
  const otherDevice = visitor();
  assert.equal((await otherDevice('/api/login', { name: 'boss@example.com', password: oldPw })).status, 200);
  // Unknown email does not leak existence
  const ghost = await v('/api/forgot', { name: 'nobody@example.com' });
  assert.equal(ghost.status, 200);
  assert.match(box.mails.at(-1).subject, /Password reset request/);
  assert.equal((await v('/api/forgot/reset', { ticket: ghost.json.ticket, code: '123456', password: newPw })).status, 403);
  // Real user reset flow
  const req = await v('/api/forgot', { name: 'Boss@Example.com' });
  assert.equal(req.status, 200);
  assert.deepEqual(Object.keys(req.json), ['ticket']);
  assert.match(box.mails.at(-1).subject, /^\d{6} is your SpaceWalk reset code$/);
  const firstCode = code();
  // Cross-flow ticket reuse must fail
  assert.equal((await v('/api/signup/code', { ticket: req.json.ticket, code: firstCode })).status, 410);
  // Resend rotates code
  assert.equal((await v('/api/forgot/again', { ticket: req.json.ticket })).status, 200);
  const latestCode = code();
  if (firstCode !== latestCode) assert.equal((await v('/api/forgot/reset', { ticket: req.json.ticket, code: firstCode, password: newPw })).status, 403);
  // Short password fails validation without burning a code attempt
  assert.equal((await v('/api/forgot/reset', { ticket: req.json.ticket, code: latestCode, password: 'short' })).status, 400);
  // Valid reset signs the user in immediately, invalidates old session, and swaps password
  const done = await v('/api/forgot/reset', { ticket: req.json.ticket, code: latestCode, password: newPw });
  assert.equal(done.status, 200);
  assert.equal((await v('/api/status')).json.user.name, 'boss@example.com');
  assert.equal((await otherDevice('/api/status')).json.user, null, 'old session revoked');
  assert.equal((await v('/api/forgot/reset', { ticket: req.json.ticket, code: latestCode, password: 'another pass 8' })).status, 410, 'ticket works once');
  assert.equal((await visitor()('/api/login', { name: 'boss@example.com', password: oldPw })).status, 401);
  assert.equal((await visitor()('/api/login', { name: 'boss@example.com', password: newPw })).status, 200);
  // Five wrong tries lock out a reset code
  const lock = (await v('/api/forgot', { name: 'boss@example.com' })).json.ticket, right = code(), wrong = right === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) assert.equal((await v('/api/forgot/reset', { ticket: lock, code: wrong, password: 'another pass 8' })).status, 403);
  assert.equal((await v('/api/forgot/reset', { ticket: lock, code: right, password: 'another pass 8' })).status, 410);
});

test('a visitor can load everything the sign-in page needs, from both servers', async () => {
  const { readFile } = await import('node:fs/promises'), root = new URL('../', import.meta.url), html = await readFile(new URL('public/login.html', root), 'utf8'), css = await readFile(new URL('public/spacewalk-ui.css', root), 'utf8');
  const needs = [...html.matchAll(/(?:src|href)="([^"#]+)"/g), ...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]); assert.ok(needs.includes('js/theme.js'));
  const node = (await readFile(new URL('server.js', root), 'utf8')).match(/const OPEN = new Set\(\[([^\]]+)/)[1], py = (await readFile(new URL('run.py', root), 'utf8')).match(/^OPEN = \{([^}]+)/m)[1];
  for (const f of new Set(needs)) { assert.ok(node.includes(`'/${f}'`), `server.js: ${f}`); assert.ok(py.includes(`"${f}"`), `run.py: ${f}`); }
});

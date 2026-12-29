// Two servers (Node and Python) on one online database, like a laptop and the live site: an account works on both at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAccounts } from '../accounts.js';
import { fakeSupabase } from './supabase-fake.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), pass = 'some long words 5';
const python = ['py', 'python3', 'python'].find((c) => spawnSync(c, ['--version']).status === 0);
// TEST_DATABASE=address of another stand-in, for example one with a real Postgres behind it
const open = () => (process.env.TEST_DATABASE ? import(process.env.TEST_DATABASE).then((m) => m.open()) : fakeSupabase());
const home = (name, walls = 1) => ({ app: 'plan-walk', version: 2, name, floors: [{ name: 'Floor 1', plan: { mPerPx: 0.02, walls: Array(walls).fill({ x1: 0 }), rooms: [] }, image: null }] });

async function world(t) {
  const db = await open(), base = mkdtempSync(path.join(tmpdir(), 'spacewalk-')), apps = [];
  t.after(async () => { await Promise.all(apps.map((a) => new Promise((ok) => { if (a.exitCode !== null || a.signalCode) return ok(); a.on('exit', ok); a.kill(); }))); db.close(); rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const start = async (kind, disk, more = {}) => {
    const port = 20000 + Math.floor(Math.random() * 20000), dir = path.join(base, disk), env = { ...process.env, PORT: String(port), DATA_DIR: dir, SUPABASE_URL: `${db.url}/`, SUPABASE_SECRET_KEY: db.secret, SUPABASE_SERVICE_ROLE_KEY: '', GOOGLE_SCRIPT_URL: `${db.url}/mail`, BREVO_API_KEY: '', BREVO_EMAIL: '', MAIL_USER: '', RENDER: '', UPSTASH_REDIS_REST_URL: '', ADMIN_EMAIL: 'owner@example.com', GEMINI_API_KEY: '', PYTHONUNBUFFERED: '1', ...more };
    const app = kind === 'node' ? spawn(process.execPath, ['server.js'], { cwd: ROOT, env }) : spawn(python, ['run.py', '--no-browser', '--port', String(port)], { cwd: ROOT, env }); apps.push(app);
    let out = ''; for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { out += d; }); await new Promise((ok) => { app.stdout.on('data', () => /Accounts are kept/.test(out) && ok()); app.on('exit', ok); });
    const device = () => { const me = { cookie: '' }; me.call = async (url, b) => { const r = await fetch(`http://127.0.0.1:${port}${url}`, { method: b ? 'POST' : 'GET', headers: { cookie: me.cookie, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b && JSON.stringify(b) }); me.cookie = r.headers.get('set-cookie')?.split(';')[0] ?? me.cookie; return { status: r.status, json: await r.json().catch(() => null) }; }; return me; };
    return { app, device, dir, out: () => out, stop: () => new Promise((ok) => { app.on('exit', ok); app.kill(); }) };
  };
  return { db, start, base, code: () => /\d{6}/.exec(db.mails.at(-1).text)[0] };
}

for (const [first, second] of [['node', 'python'], ['python', 'node']]) test(`one account on every device: signed up on ${first}, used on ${second}`, { skip: !python && 'no Python here' }, async (t) => {
  const w = await world(t), old = path.join(w.base, 'one'); mkdirSync(old);
  const before = openAccounts(old); await before.setup('x', { code: before.setupCode, name: 'boss@example.com', password: pass });
  writeFileSync(path.join(old, 'memory.json'), JSON.stringify({ settings: { learn: true, autoFix: false }, entries: [{ id: 'aa', image: `data:image/png;base64,${'A'.repeat(60)}`, value: 'bed', w: 1, d: 2, from: 'user', by: 'boss@example.com', at: '2026-01-02T03:04:05Z', uses: 3 }] }));
  let a = await w.start(first, 'one'); assert.match(a.out(), /1 account from this (server|computer) moved into Supabase/); assert.match(a.out(), /Accounts are kept in Supabase/); assert.ok(!existsSync(path.join(old, 'users.json')) && existsSync(path.join(old, 'users-moved.json')));
  const b = await w.start(second, 'two'), boss = a.device(), phone = a.device(), laptop = b.device(); assert.equal((await laptop.call('/api/status')).json.setup, false);
  // Accounts from before keep working, on every server.
  assert.equal((await boss.call('/api/login', { name: 'Boss@Example.com', password: pass })).status, 200); assert.equal((await boss.call('/api/status')).json.homes, true); assert.equal((await b.device().call('/api/login', { name: 'boss@example.com', password: pass })).status, 200);
  // Sign-up on one, the code typed on the other
  const up = (await phone.call('/api/signup', { name: 'ann+1@example.com', password: pass })).json; assert.ok(up.ticket);
  assert.equal((await laptop.call('/api/signup/code', { ticket: up.ticket, code: 'nothing' })).status, 403); assert.equal((await laptop.call('/api/signup/code', { ticket: up.ticket, code: w.code() })).status, 200);
  assert.equal((await laptop.call('/api/status')).json.user.name, 'ann+1@example.com'); assert.equal((await laptop.call('/api/signup/code', { ticket: up.ticket, code: w.code() })).status, 410, 'a code works once');
  assert.equal((await phone.call('/api/login', { name: 'ann+1@example.com', password: 'something else 1' })).status, 401); assert.equal((await phone.call('/api/login', { name: 'ann+1@example.com', password: pass })).status, 200);
  await phone.call('/api/signup', { name: 'ann+1@example.com', password: pass }); assert.match(w.db.mails.at(-1).subject, /already have/);
  // Five tries, also when they come at once; a new code starts again
  const bad = (await phone.call('/api/signup', { name: 'eve@example.com', password: pass })).json, tries = await Promise.all(Array.from({ length: 9 }, (_, i) => (i % 2 ? a : b).device().call('/api/signup/code', { ticket: bad.ticket, code: 'x' }))); assert.ok(tries.filter((r) => r.status === 403).length <= 5); for (let i = 0; i < 6; i++) await phone.call('/api/signup/code', { ticket: bad.ticket, code: 'x' });
  assert.equal((await phone.call('/api/signup/code', { ticket: bad.ticket, code: w.code() })).status, 410); assert.equal((await laptop.call('/api/signup/again', { ticket: bad.ticket })).status, 200); const eve = b.device(); assert.equal((await eve.call('/api/signup/code', { ticket: bad.ticket, code: w.code() })).status, 200);
  const owner = b.device(), o = (await owner.call('/api/signup', { name: 'owner@example.com', password: pass })).json; await owner.call('/api/signup/code', { ticket: o.ticket, code: w.code() }); assert.equal((await owner.call('/api/status')).json.user.role, 'admin');
  // Homes
  const id = '11111111-2222-4333-8444-555555555555', save = (d, x) => d.call('/api/project', { id, name: 'Villa', data: home('Villa'), ...x }); assert.deepEqual((await phone.call('/api/project?have=')).json.home, null);
  const v1 = await save(phone); assert.equal(v1.status, 200); let got = (await laptop.call('/api/project?have=')).json; assert.deepEqual(got.home, { id, at: v1.json.at, data: home('Villa') }); assert.equal((await laptop.call(`/api/project?have=${encodeURIComponent(v1.json.at)}`)).json.same, true);
  const v2 = await save(laptop, { was: v1.json.at, data: home('Villa', 2) }); assert.equal(v2.status, 200); assert.equal((await save(phone, { was: v1.json.at })).status, 409, 'a newer version from another device is never overwritten');
  assert.equal((await eve.call('/api/project?have=')).json.home, null, 'nobody sees the homes of others'); assert.equal((await save(eve, { was: v2.json.at })).status, 409); assert.equal((await save(eve, { id: 'x' })).status, 400); assert.equal((await b.device().call('/api/project')).status, 401);
  for (let i = 0; i < 11; i++) assert.equal((await save(phone, { id: id.replace('1111', `${1000 + i}`), name: `Home ${i}`, data: home(`Home ${i}`) })).status, 200);
  got = (await laptop.call('/api/project?have=x')).json; assert.equal(got.home.data.name, 'Home 10'); assert.equal((await laptop.call('/api/project?previous=1')).json.home.data.name, 'Home 9'); assert.equal((await save(laptop, { was: v2.json.at })).status, 200, 'only the ten newest stay, and an old one can come back');
  // Symbols and settings
  assert.equal((await laptop.call('/api/memory')).json.entries[0].uses, 3); assert.equal((await laptop.call('/api/status')).json.settings.autoFix, false); await laptop.call('/api/memory/used', { ids: ['aa'] });
  const s = await laptop.call('/api/memory', { image: `data:image/png;base64,${'B'.repeat(60)}`, value: 'sofa', w: 2, d: 1 }); assert.equal(s.status, 200); assert.equal((await phone.call('/api/memory', { image: `data:image/png;base64,${'B'.repeat(60)}`, value: 'desk', w: 2, d: 1 })).json.id, s.json.id);
  const seen = (await boss.call('/api/memory')).json.entries; assert.deepEqual(seen.map((e) => [e.value, e.uses]), [['bed', 4], ['desk', 0]]); assert.equal((await phone.call('/api/memory/remove', { id: 'aa' })).status, 403); assert.equal((await boss.call('/api/memory/remove', { id: 'aa' })).status, 200); assert.equal((await owner.call('/api/memory')).json.entries.length, 1);
  assert.deepEqual((await boss.call('/api/settings', { autoFix: true })).json, { autoFix: true, learn: true });
  // The administrator, and staying signed in after a restart
  const people = (await boss.call('/api/users')).json.users; assert.deepEqual(people.map((u) => u.name), ['boss@example.com', 'ann+1@example.com', 'eve@example.com', 'owner@example.com']); const made = (await boss.call('/api/users', { name: 'client01' })).json; assert.equal((await owner.call('/api/users', { name: 'client01' })).status, 409);
  const c = b.device(); assert.equal((await c.call('/api/login', { name: 'client01', password: made.password })).status, 200); assert.equal((await c.call('/api/password', { current: made.password, password: 'my own words 77' })).status, 200); assert.equal((await a.device().call('/api/login', { name: 'client01', password: 'my own words 77' })).status, 200);
  assert.equal((await boss.call('/api/users/active', { id: made.user.id, active: false })).status, 200); assert.equal((await b.device().call('/api/login', { name: 'client01', password: 'my own words 77' })).status, 401);
  const cookie = phone.cookie; await a.stop(); a = await w.start(first, 'one'); const again = a.device(); again.cookie = cookie; assert.equal((await again.call('/api/status')).json.user.name, 'ann+1@example.com', 'still signed in after a restart'); await again.call('/api/logout', {}); again.cookie = cookie; assert.equal((await again.call('/api/status')).json.user, null);
  const all = await w.db.dump(); for (const p of [pass, 'my own words 77', made.password, cookie.split('=')[1], up.ticket]) assert.ok(!all.includes(p), 'no password, sign-in or ticket can be read in the database');
});

test('without the right settings the app says what to do and does not start', async (t) => {
  const w = await world(t);
  for (const kind of ['node', python && 'python'].filter(Boolean)) for (const [env, words] of [[{ SUPABASE_SECRET_KEY: '' }, /SUPABASE_SECRET_KEY is empty/], [{ SUPABASE_SECRET_KEY: 'sb_publishable_x' }, /publishable key/], [{ SUPABASE_SECRET_KEY: 'sb_secret_wrong' }, /did not accept/], [{ SUPABASE_URL: 'http://127.0.0.1:9' }, /could not be reached/], [{ SUPABASE_URL: 'nonsense' }, /Project URL/]]) {
    const a = await w.start(kind, 'x', env); assert.match(a.out(), words); assert.notEqual(a.app.exitCode, 0); assert.ok(!a.out().includes('sb_secret_'.concat('wrong')) && !/\bat .*:\d+:\d+/.test(a.out()), 'no key and no program lines in the message');
  }
});

// Accounts, passwords and sign-ins for server.js. accounts.py does the same for run.py, using the same file.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { keep } from './cloud.js';
import { mailReady, sendMail } from './mail.js';

const HOURS = 12 * 3600_000, WINDOW = 15 * 60_000, TRIES = 8, TRIES_PER_IP = 40;
// Sign-up: how long a code works, wrong tries per code, and emails per hour to one address, from one visitor and in all.
const CODE_LIFE = 10 * 60_000, CODE_TRIES = 5, HOUR = 3600_000, MAILS = { to: 5, ip: 20, all: 60 };
const fail = (status, message, more) => Object.assign(new Error(message), { status, ...more });
const ownerName = () => (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
const hash = (password, salt) => new Promise((ok, no) => scrypt(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));
const temporary = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + 'abcdefghjkmnpqrstuvwxyz23456789'[randomInt(31)]).join('');

// Keeps users in data/users.json, and sign-ins and sign-ups in memory. database.js has the same functions for the online database.
function fileStore(dir) {
  const file = path.join(dir, 'users.json'), sessions = new Map(), waiting = new Map();
  const users = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).users : [];
  const store = () => { mkdirSync(dir, { recursive: true }); const text = JSON.stringify({ users }, null, 2); writeFileSync(`${file}.new`, text); try { chmodSync(`${file}.new`, 0o600); } catch { /* not supported on this disk */ } renameSync(`${file}.new`, file); return keep('users.json', text); };
  for (const u of users) if (ownerName() && u.name === ownerName() && u.role !== 'admin') { u.role = 'admin'; store(); }
  return {
    get empty() { return !users.length; }, get noAdmin() { return !users.some((u) => u.role === 'admin'); }, async look() {},
    async find(by, value) { return users.find((u) => u[by] === value); },
    async list() { return users; },
    async add(u, sure) {
      if (users.some((q) => q.name === u.name)) throw fail(409, 'That is already there.', { taken: true }); users.push(u); const kept = store();
      if (sure && !(await kept)) { users.splice(users.indexOf(u), 1); store(); throw fail(503, 'Your account could not be saved. Sign up again in a minute.'); }
    },
    async change(u, fields) { Object.assign(u, fields); store(); },
    session: {
      async add(token, id, until) { for (const [t, s] of sessions) if (s.until < Date.now()) sessions.delete(t); sessions.set(token, { id, until }); },
      async user(token) { const s = sessions.get(token); return s && s.until > Date.now() ? users.find((q) => q.id === s.id) : undefined; },
      async remove(token) { sessions.delete(token); },
      async removeAll(id) { for (const [t, s] of sessions) if (s.id === id) sessions.delete(t); },
    },
    waiting: {
      async room() { for (const [t, w] of waiting) if (w.gone < Date.now()) waiting.delete(t); return waiting.size < 1000; },
      async add(ticket, w) { waiting.set(ticket, w); }, async get(ticket) { return waiting.get(ticket); }, async renew() {},
      async count(ticket, w) { w.tries++; return true; }, async take(ticket) { return waiting.delete(ticket); },
    },
  };
}

export function openAccounts(dir, store = fileStore(dir)) {
  const misses = new Map(), mails = new Map(), setupCode = randomBytes(9).toString('hex');
  // The owner of this address becomes administrator by signing up like anyone else.
  const owner = ownerName(), byName = (name) => store.find('name', name);
  const byId = async (id) => { const u = typeof id === 'string' && await store.find('id', id); if (!u) throw fail(404, 'That account no longer exists.'); return u; };
  const add = async (u, taken, sure) => { try { await store.add(u, sure); } catch (e) { throw e.taken ? fail(409, taken) : e; } };
  const show = (u) => ({ id: u.id, name: u.name, role: u.role, active: u.active, mustChange: u.mustChange, lastSignIn: u.lastSignIn });
  const cleanName = (v) => { const n = typeof v === 'string' ? v.trim().toLowerCase() : ''; if (!/^[a-z0-9._%+@-]{3,80}$/.test(n)) throw fail(400, 'Use an email address or a user ID of 3 or more letters and numbers, with no spaces.'); return n; };
  const checkPassword = (v, name) => { if (typeof v !== 'string' || v.length < 10 || v.length > 200) throw fail(400, 'Use a password of at least 10 characters.'); if (v.toLowerCase() === name) throw fail(400, 'The password cannot be the same as the user ID.'); };
  const secret = async (password, mustChange) => { const salt = randomBytes(16).toString('hex'), key = await hash(password, salt); return { salt, hash: key.toString('hex'), mustChange }; };
  const matches = async (u, password) => { const salt = u?.salt ?? '00'.repeat(16), key = await hash(typeof password === 'string' ? password.slice(0, 200) : '', salt); return Boolean(u) && timingSafeEqual(key, Buffer.from(u.hash, 'hex')); };
  const start = async (u) => { const token = randomBytes(32).toString('hex'); await store.session.add(token, u.id, Date.now() + HOURS); return token; };
  const recent = (key) => (misses.get(key) ?? []).filter((t) => Date.now() - t < WINDOW);
  const guard = (ip, name) => { if (recent(`${ip} ${name}`).length >= TRIES || recent(ip).length >= TRIES_PER_IP) throw fail(429, 'Too many attempts. Wait 15 minutes, then try again.'); };
  const miss = (ip, name) => { if (misses.size > 5000) misses.clear(); for (const k of [`${ip} ${name}`, ip]) misses.set(k, [...recent(k), Date.now()]); };
  const admin = (me) => { if (me.role !== 'admin') throw fail(403, 'Only an administrator can do that.'); };

  const codeHash = (ticket, code) => createHash('sha256').update(`${ticket} ${code}`).digest('hex');
  const EMAIL = /^[a-z0-9_%+-]+(\.[a-z0-9_%+-]+)*@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
  const RESET_SALT = '00'.repeat(16), RESET_HASH = '00'.repeat(32);
  const isReset = (w) => w.salt === RESET_SALT && w.hash === RESET_HASH;
  const checkEmail = (v) => { const n = typeof v === 'string' ? v.trim().toLowerCase() : ''; if (n.length > 80 || !EMAIL.test(n)) throw fail(400, 'Enter a full email address, such as name@example.com.'); return n; };
  const takeMailSlot = (ip, name) => {
    const now = Date.now(), keys = [[`to ${name}`, MAILS.to], [`ip ${ip}`, MAILS.ip], ['all', MAILS.all]], sent = (k) => (mails.get(k) ?? []).filter((t) => now - t < HOUR);
    if (keys.some(([k, most]) => sent(k).length >= most)) throw fail(429, 'Too many codes were sent. Wait an hour, then try again.');
    for (const k of mails.keys()) if (!sent(k).length) mails.delete(k); for (const [k] of keys) mails.set(k, [...sent(k), now]);
    return now;
  };
  const deliverMail = async (message) => {
    try { await sendMail(message); }
    catch (e) { console.error('Email could not be sent:', e.message); throw e.refused ? fail(400, 'That email address was refused. Check that it is written correctly.') : fail(502, 'The code could not be sent. Try again later, or tell your administrator.'); }
  };
  // Sends the code for a sign-up. An address that already has an account gets a note instead, so that the page never tells who has one.
  const sendCode = async (ip, ticket, w) => {
    const now = takeMailSlot(ip, w.name), code = String(randomInt(1_000_000)).padStart(6, '0'), taken = Boolean(await byName(w.name));
    Object.assign(w, { code: taken ? null : codeHash(ticket, code), until: now + CODE_LIFE, tries: 0 });
    await deliverMail(taken ? { to: w.name, subject: 'You already have a SpaceWalk account', text: 'Someone, probably you, tried to sign up for SpaceWalk with this email address.\n\nThere is already an account for it, so just sign in. If you forgot the password, use Forgot password on the sign-in page.\n\nIf this was not you, you can ignore this email.\n' }
      : { to: w.name, subject: `${code} is your SpaceWalk code`, text: `Your SpaceWalk sign-up code is ${code}\n\nType it on the sign-up page within 10 minutes. Never give it to anyone else.\n\nIf you did not sign up, you can ignore this email.\n` });
  };
  // Sends a password-reset code (namespace-separated with "reset:"). Unknown or inactive emails get a polite note with code=null so the page never reveals who has an account.
  const sendResetCode = async (ip, ticket, w) => {
    const now = takeMailSlot(ip, w.name), code = String(randomInt(1_000_000)).padStart(6, '0'), u = await byName(w.name), ok = Boolean(u?.active);
    Object.assign(w, { code: ok ? codeHash(ticket, `reset:${code}`) : null, until: now + CODE_LIFE, tries: 0 });
    await deliverMail(ok ? { to: w.name, subject: `${code} is your SpaceWalk reset code`, text: `Your SpaceWalk password reset code is ${code}\n\nEnter it with your new password within 10 minutes. Never give it to anyone else.\n\nIf you did not ask to reset your password, you can ignore this email.\n` }
      : { to: w.name, subject: 'Password reset request for SpaceWalk', text: 'Someone tried to reset the password for this email address on SpaceWalk, but no active account uses it.\n\nIf this was not you, you can ignore this email.\n' });
  };

  const waitingFor = async (ticket, kind = 'signup') => {
    const w = typeof ticket === 'string' ? await store.waiting.get(ticket) : null;
    if (!w || w.gone < Date.now() || (kind === 'reset') !== isReset(w)) throw fail(410, kind === 'reset' ? 'This reset request has expired. Start again.' : 'This sign-up has expired. Start again.');
    return w;
  };

  return {
    setupCode,
    get needsSetup() { return store.empty; },
    get needsAdmin() { return store.noAdmin; },
    look: () => store.look(), // another server may have made the first account
    async who(token) { const u = token && await store.session.user(token); return u?.active ? show(u) : null; },
    async setup(ip, { code, name, password }) {
      await store.look(); if (!store.noAdmin) throw fail(409, 'This app is already set up. Sign in instead.');
      guard(ip, 'setup'); if (code !== setupCode) { miss(ip, 'setup'); throw fail(403, 'That setup code is not right. It is shown in the window where the app was started.'); }
      const n = cleanName(name); checkPassword(password, n);
      const u = { id: randomBytes(8).toString('hex'), name: n, role: 'admin', active: true, lastSignIn: new Date().toISOString(), ...(await secret(password, false)) };
      await store.look(); if (!store.noAdmin) throw fail(409, 'This app is already set up. Sign in instead.');
      await add(u, 'There is already an account with that user ID.'); return start(u);
    },
    async signIn(ip, { name, password }) {
      const n = typeof name === 'string' ? name.trim().toLowerCase().slice(0, 80) : ''; guard(ip, n);
      const u = await byName(n), ok = await matches(u, password);
      if (!ok || !u.active) { miss(ip, n); throw fail(401, 'That user ID or password is not right.'); }
      misses.delete(`${ip} ${n}`); await store.change(u, { lastSignIn: new Date().toISOString() }); return start(u);
    },
    // The account is only made once the code from the email is typed in. Until then nothing is stored.
    async signUp(ip, { name, password }) {
      if (!mailReady()) throw fail(503, 'Sign-up is not ready yet: email is not set up on this server. Ask your administrator.');
      const n = checkEmail(name);
      checkPassword(password, n); if (!(await store.waiting.room())) throw fail(503, 'Too many people are signing up right now. Try again later.');
      const ticket = randomBytes(24).toString('hex'), w = { name: n, gone: Date.now() + HOUR, ...(await secret(password, false)) }; await sendCode(ip, ticket, w); await store.waiting.add(ticket, w); return { ticket };
    },
    async sendAgain(ip, { ticket }) { const w = await waitingFor(ticket); await sendCode(ip, ticket, w); await store.waiting.renew(ticket, w); return {}; },
    async confirm({ ticket, code }) {
      const w = await waitingFor(ticket);
      if (w.until < Date.now() || w.tries >= CODE_TRIES || !(await store.waiting.count(ticket, w))) throw fail(410, 'That code no longer works. Send a new one.');
      if (!w.code || typeof code !== 'string' || !timingSafeEqual(Buffer.from(w.code), Buffer.from(codeHash(ticket, code)))) throw fail(403, w.tries >= CODE_TRIES ? 'That code is not right, and it no longer works. Send a new one.' : 'That code is not right. Check the newest email.');
      if (!(await store.waiting.take(ticket))) throw fail(410, 'This sign-up has expired. Start again.');
      const u = { id: randomBytes(8).toString('hex'), name: w.name, role: w.name === owner ? 'admin' : 'member', active: true, lastSignIn: new Date().toISOString(), salt: w.salt, hash: w.hash, mustChange: false };
      await add(u, 'There is already an account with that email address. Sign in instead.', true); return start(u);
    },
    async forgotPassword(ip, { name }) {
      if (!mailReady()) throw fail(503, 'Password reset is not ready yet: email is not set up on this server. Ask your administrator.');
      const n = checkEmail(name);
      if (!(await store.waiting.room())) throw fail(503, 'Too many requests right now. Try again later.');
      const ticket = randomBytes(24).toString('hex'), w = { name: n, gone: Date.now() + HOUR, salt: RESET_SALT, hash: RESET_HASH };
      await sendResetCode(ip, ticket, w); await store.waiting.add(ticket, w); return { ticket };
    },
    async sendResetAgain(ip, { ticket }) { const w = await waitingFor(ticket, 'reset'); await sendResetCode(ip, ticket, w); await store.waiting.renew(ticket, w); return {}; },
    async resetPassword(ip, { ticket, code, password }) {
      const w = await waitingFor(ticket, 'reset');
      checkPassword(password, w.name); // validate before consuming a code try
      if (w.until < Date.now() || w.tries >= CODE_TRIES || !(await store.waiting.count(ticket, w))) throw fail(410, 'That code no longer works. Send a new one.');
      if (!w.code || typeof code !== 'string' || !timingSafeEqual(Buffer.from(w.code), Buffer.from(codeHash(ticket, `reset:${code}`)))) throw fail(403, w.tries >= CODE_TRIES ? 'That code is not right, and it no longer works. Send a new one.' : 'That code is not right. Check the newest email.');
      const u = await byName(w.name);
      if (!u?.active) throw fail(410, 'This reset request has expired. Start again.');
      if (!(await store.waiting.take(ticket))) throw fail(410, 'This reset request has expired. Start again.');
      misses.delete(`${ip} ${u.name}`);
      await store.change(u, { ...(await secret(password, false)), lastSignIn: new Date().toISOString() });
      await store.session.removeAll(u.id);
      return start(u);
    },
    async signOut(token) { if (token) await store.session.remove(token); },
    async changePassword(ip, me, { current, password }) {
      const u = await byId(me.id); guard(ip, u.name); if (!(await matches(u, current))) { miss(ip, u.name); throw fail(403, 'Your current password is not right.'); }
      checkPassword(password, u.name); if (password === current) throw fail(400, 'Choose a password that is different from the current one.');
      await store.change(u, await secret(password, false)); await store.session.removeAll(u.id); return start(u);
    },
    async list(me) { admin(me); return (await store.list()).map(show); },
    async create(me, { name, role }) {
      admin(me); const n = cleanName(name), password = temporary(), u = { id: randomBytes(8).toString('hex'), name: n, role: role === 'admin' ? 'admin' : 'member', active: true, lastSignIn: null, ...(await secret(password, true)) };
      await add(u, 'There is already an account with that user ID.'); return { user: show(u), password };
    },
    async reset(me, { id }) { admin(me); if (id === me.id) throw fail(400, 'Use Change password for your own account.'); const u = await byId(id), password = temporary(); await store.change(u, await secret(password, true)); await store.session.removeAll(u.id); return { user: show(u), password }; },
    async setActive(me, { id, active }) { admin(me); if (id === me.id) throw fail(400, 'You cannot disable your own account.'); const u = await byId(id); await store.change(u, { active: active === true }); if (!u.active) await store.session.removeAll(u.id); return { user: show(u) }; },
  };
}

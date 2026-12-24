// Accounts, passwords and sign-ins for server.js. accounts.py does the same for run.py, using the same file.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { keep } from './cloud.js';
import { mailReady, sendMail } from './mail.js';

const HOURS = 12 * 3600_000, WINDOW = 15 * 60_000, TRIES = 8, TRIES_PER_IP = 40;
// Sign-up: how long a code works, wrong tries per code, and emails per hour to one address, from one visitor and in all.
const CODE_LIFE = 10 * 60_000, CODE_TRIES = 5, HOUR = 3600_000, MAILS = { to: 5, ip: 20, all: 60 };
const fail = (status, message) => Object.assign(new Error(message), { status });
const hash = (password, salt) => new Promise((ok, no) => scrypt(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));
const temporary = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + 'abcdefghjkmnpqrstuvwxyz23456789'[randomInt(31)]).join('');

export function openAccounts(dir) {
  const file = path.join(dir, 'users.json'), sessions = new Map(), misses = new Map(), waiting = new Map(), mails = new Map();
  const users = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).users : [];
  const setupCode = randomBytes(9).toString('hex');
  const store = () => { mkdirSync(dir, { recursive: true }); const text = JSON.stringify({ users }, null, 2); writeFileSync(`${file}.new`, text); try { chmodSync(`${file}.new`, 0o600); } catch { /* not supported on this disk */ } renameSync(`${file}.new`, file); return keep('users.json', text); };
  // The owner of this address becomes administrator by signing up like anyone else.
  const owner = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase(), needsAdmin = () => !users.some((u) => u.role === 'admin');
  for (const u of users) if (owner && u.name === owner && u.role !== 'admin') { u.role = 'admin'; store(); }
  const byName = (name) => users.find((u) => u.name === name);
  const byId = (id) => { const u = users.find((q) => q.id === id); if (!u) throw fail(404, 'That account no longer exists.'); return u; };
  const show = (u) => ({ id: u.id, name: u.name, role: u.role, active: u.active, mustChange: u.mustChange, lastSignIn: u.lastSignIn });
  const signOutAll = (id) => { for (const [t, s] of sessions) if (s.id === id) sessions.delete(t); };
  const cleanName = (v) => { const n = typeof v === 'string' ? v.trim().toLowerCase() : ''; if (!/^[a-z0-9._%+@-]{3,80}$/.test(n)) throw fail(400, 'Use an email address or a user ID of 3 or more letters and numbers, with no spaces.'); return n; };
  const checkPassword = (v, name) => { if (typeof v !== 'string' || v.length < 10 || v.length > 200) throw fail(400, 'Use a password of at least 10 characters.'); if (v.toLowerCase() === name) throw fail(400, 'The password cannot be the same as the user ID.'); };
  const setPassword = async (u, password, mustChange) => { const salt = randomBytes(16).toString('hex'), key = await hash(password, salt); Object.assign(u, { salt, hash: key.toString('hex'), mustChange }); };
  const matches = async (u, password) => { const salt = u?.salt ?? '00'.repeat(16), key = await hash(typeof password === 'string' ? password.slice(0, 200) : '', salt); return Boolean(u) && timingSafeEqual(key, Buffer.from(u.hash, 'hex')); };
  const start = (u) => { const now = Date.now(); for (const [t, s] of sessions) if (s.until < now) sessions.delete(t); const token = randomBytes(32).toString('hex'); sessions.set(token, { id: u.id, until: now + HOURS }); return token; };
  const recent = (key) => (misses.get(key) ?? []).filter((t) => Date.now() - t < WINDOW);
  const guard = (ip, name) => { if (recent(`${ip} ${name}`).length >= TRIES || recent(ip).length >= TRIES_PER_IP) throw fail(429, 'Too many attempts. Wait 15 minutes, then try again.'); };
  const miss = (ip, name) => { if (misses.size > 5000) misses.clear(); for (const k of [`${ip} ${name}`, ip]) misses.set(k, [...recent(k), Date.now()]); };
  const admin = (me) => { if (me.role !== 'admin') throw fail(403, 'Only an administrator can do that.'); };

  const codeHash = (ticket, code) => createHash('sha256').update(`${ticket} ${code}`).digest();
  // Sends the code for a sign-up. An address that already has an account gets a note instead, so that the page never tells who has one.
  const sendCode = async (ip, ticket, w) => {
    const now = Date.now(), keys = [[`to ${w.name}`, MAILS.to], [`ip ${ip}`, MAILS.ip], ['all', MAILS.all]], sent = (k) => (mails.get(k) ?? []).filter((t) => now - t < HOUR);
    if (keys.some(([k, most]) => sent(k).length >= most)) throw fail(429, 'Too many codes were sent. Wait an hour, then try again.');
    for (const k of mails.keys()) if (!sent(k).length) mails.delete(k); for (const [k] of keys) mails.set(k, [...sent(k), now]);
    const code = String(randomInt(1_000_000)).padStart(6, '0'), taken = Boolean(byName(w.name));
    Object.assign(w, { code: taken ? null : codeHash(ticket, code), until: now + CODE_LIFE, tries: 0 });
    try {
      await sendMail(taken ? { to: w.name, subject: 'You already have a PlanRise account', text: 'Someone, probably you, tried to sign up for PlanRise with this email address.\n\nThere is already an account for it, so just sign in. If you forgot the password, ask your administrator for a new one.\n\nIf this was not you, you can ignore this email.\n' }
        : { to: w.name, subject: `${code} is your PlanRise code`, text: `Your PlanRise sign-up code is ${code}\n\nType it on the sign-up page within 10 minutes. Never give it to anyone else.\n\nIf you did not sign up, you can ignore this email.\n` });
    } catch (e) { console.error('Email could not be sent:', e.message); throw e.refused ? fail(400, 'That email address was refused. Check that it is written correctly.') : fail(502, 'The code could not be sent. Try again later, or tell your administrator.'); }
  };

  return {
    setupCode,
    get needsSetup() { return !users.length; },
    get needsAdmin() { return needsAdmin(); },
    who(token) { const s = sessions.get(token), u = s && s.until > Date.now() ? users.find((q) => q.id === s.id && q.active) : null; return u ? show(u) : null; },
    async setup(ip, { code, name, password }) {
      if (!needsAdmin()) throw fail(409, 'This app is already set up. Sign in instead.');
      guard(ip, 'setup'); if (code !== setupCode) { miss(ip, 'setup'); throw fail(403, 'That setup code is not right. It is shown in the window where the app was started.'); }
      const n = cleanName(name); checkPassword(password, n);
      const u = { id: randomBytes(8).toString('hex'), name: n, role: 'admin', active: true, lastSignIn: new Date().toISOString() }; await setPassword(u, password, false);
      if (!needsAdmin()) throw fail(409, 'This app is already set up. Sign in instead.'); if (byName(n)) throw fail(409, 'There is already an account with that user ID.');
      users.push(u); store(); return start(u);
    },
    async signIn(ip, { name, password }) {
      const n = typeof name === 'string' ? name.trim().toLowerCase().slice(0, 80) : ''; guard(ip, n);
      const u = byName(n), ok = await matches(u, password);
      if (!ok || !u.active) { miss(ip, n); throw fail(401, 'That user ID or password is not right.'); }
      misses.delete(`${ip} ${n}`); u.lastSignIn = new Date().toISOString(); store(); return start(u);
    },
    // The account is only made once the code from the email is typed in. Until then nothing is stored.
    async signUp(ip, { name, password }) {
      if (!mailReady()) throw fail(503, 'Sign-up is not ready yet: email is not set up on this server. Ask your administrator.');
      const n = typeof name === 'string' ? name.trim().toLowerCase() : ''; if (n.length > 80 || !/^[a-z0-9_%+-]+(\.[a-z0-9_%+-]+)*@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(n)) throw fail(400, 'Enter a full email address, such as name@example.com.');
      checkPassword(password, n); const now = Date.now(); for (const [t, w] of waiting) if (w.gone < now) waiting.delete(t); if (waiting.size >= 1000) throw fail(503, 'Too many people are signing up right now. Try again later.');
      const ticket = randomBytes(24).toString('hex'), w = { name: n, gone: now + HOUR }; await setPassword(w, password, false); await sendCode(ip, ticket, w); waiting.set(ticket, w); return { ticket };
    },
    async sendAgain(ip, { ticket }) { const w = waiting.get(ticket); if (!w || w.gone < Date.now()) throw fail(410, 'This sign-up has expired. Start again.'); await sendCode(ip, ticket, w); return {}; },
    async confirm({ ticket, code }) {
      const w = waiting.get(ticket); if (!w || w.gone < Date.now()) throw fail(410, 'This sign-up has expired. Start again.');
      if (w.until < Date.now() || w.tries >= CODE_TRIES) throw fail(410, 'That code no longer works. Send a new one.');
      w.tries++; if (!w.code || typeof code !== 'string' || !timingSafeEqual(w.code, codeHash(ticket, code))) throw fail(403, w.tries >= CODE_TRIES ? 'That code is not right, and it no longer works. Send a new one.' : 'That code is not right. Check the newest email.');
      waiting.delete(ticket); if (byName(w.name)) throw fail(409, 'There is already an account with that email address. Sign in instead.');
      const u = { id: randomBytes(8).toString('hex'), name: w.name, role: w.name === owner ? 'admin' : 'member', active: true, lastSignIn: new Date().toISOString(), salt: w.salt, hash: w.hash, mustChange: false }; users.push(u);
      if (!(await store())) { users.splice(users.indexOf(u), 1); store(); throw fail(503, 'Your account could not be saved. Sign up again in a minute.'); } return start(u);
    },
    signOut(token) { sessions.delete(token); },
    async changePassword(ip, me, { current, password }) {
      const u = byId(me.id); guard(ip, u.name); if (!(await matches(u, current))) { miss(ip, u.name); throw fail(403, 'Your current password is not right.'); }
      checkPassword(password, u.name); if (password === current) throw fail(400, 'Choose a password that is different from the current one.');
      await setPassword(u, password, false); store(); signOutAll(u.id); return start(u);
    },
    list(me) { admin(me); return users.map(show); },
    async create(me, { name, role }) {
      admin(me); const n = cleanName(name), password = temporary(), u = { id: randomBytes(8).toString('hex'), name: n, role: role === 'admin' ? 'admin' : 'member', active: true, lastSignIn: null };
      await setPassword(u, password, true); if (byName(n)) throw fail(409, 'There is already an account with that user ID.');
      users.push(u); store(); return { user: show(u), password };
    },
    async reset(me, { id }) { admin(me); if (id === me.id) throw fail(400, 'Use Change password for your own account.'); const u = byId(id), password = temporary(); await setPassword(u, password, true); store(); signOutAll(id); return { user: show(u), password }; },
    setActive(me, { id, active }) { admin(me); if (id === me.id) throw fail(400, 'You cannot disable your own account.'); const u = byId(id); u.active = active === true; store(); if (!u.active) signOutAll(id); return { user: show(u) }; },
  };
}

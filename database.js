// The online database (Supabase) for server.js; database.py does the same for run.py. With it, accounts, sign-ins, learned symbols
// and homes are the same on every device and every server. The tables are made by supabase/setup.sql. Only the server has the key.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import path from 'node:path';

const fail = (status, message, more) => Object.assign(new Error(message), { status, ...more });
const env = (...names) => names.map((n) => process.env[n]?.trim()).find(Boolean) ?? '';
const key = () => env('SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY');
// Also takes the address of the project's dashboard page.
export function address(text = env('SUPABASE_URL')) { const ref = /supabase\.com\/dashboard\/project\/([a-z0-9]+)/.exec(text)?.[1]; return ref ? `https://${ref}.supabase.co` : text.replace(/\/+$/, '').replace(/\/rest\/v1$/, ''); }
export const databaseSet = () => Boolean(env('SUPABASE_URL') || key());

// One request. `query` holds filters such as { id: 'eq.5' }. Errors never contain the key.
async function ask(method, table, query = {}, body, prefer) {
  const url = `${address()}/rest/v1/${table}?${new URLSearchParams(query)}`, k = key();
  const headers = { apikey: k, 'User-Agent': 'spacewalk-server', ...(k.startsWith('eyJ') ? { Authorization: `Bearer ${k}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), Prefer: prefer ?? 'return=minimal' };
  let res, text;
  for (let turn = 1; ; turn++) try { res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000) }); text = await res.text(); break; } catch (e) {
    if (method === 'GET' && turn < 2) continue; console.error('The database could not be reached:', e.cause?.code ?? e.name); throw fail(503, 'The online database could not be reached. Try again in a minute.', { why: 'away' });
  }
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { /* not from the database itself */ }
  if (res.ok) return data;
  if (res.status === 409 && data?.code === '23505') throw fail(409, 'That is already there.', { taken: true });
  console.error('Database error', method, table, res.status, data?.code ?? '', String(data?.message ?? '').slice(0, 200)); throw fail(503, 'The online database gave an error. Try again in a minute.', { why: res.status, code: data?.code });
}
const eq = (v) => `eq.${v}`, any = (list) => `in.(${list.join(',')})`, sha = (text) => createHash('sha256').update(text).digest('hex'), iso = (t) => new Date(t).toISOString();

const TABLES = ['app_users', 'app_sessions', 'app_signups', 'app_projects', 'app_symbols', 'app_settings'];
// Stops the start with plain words if something is not set up: guessing would split people over two places.
async function check() {
  const no = (m) => { throw new Error(`SpaceWalk did not start, because the Supabase database is not ready.\n${m}`); };
  if (!/^https:\/\/[^/]+$|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(address())) no('SUPABASE_URL must be the Project URL, such as https://abcdefgh.supabase.co.');
  if (!key()) no('SUPABASE_SECRET_KEY is empty. Copy the secret key from Settings > API Keys in Supabase.');
  if (key().startsWith('sb_publishable_')) no('SUPABASE_SECRET_KEY holds the publishable key. Copy the secret key instead; it starts with sb_secret_.');
  await Promise.all(TABLES.map((t) => ask('GET', t, { select: '*', limit: '1' }).catch((e) => {
    if (e.why === 'away') no('It could not be reached. Check SUPABASE_URL and the internet connection. A free project that was not used for a week is paused: open it in Supabase and restore it.');
    if (e.code === '42501') no('This key may not open the tables. Use the secret key, which starts with sb_secret_, and run supabase/setup.sql.');
    if (e.why === 401 || e.why === 403) no('Supabase did not accept SUPABASE_SECRET_KEY. Copy it again from Settings > API Keys.');
    if (e.why === 404) no(`The table ${t} is missing. Run supabase/setup.sql in the SQL Editor of Supabase.`);
    no(`It answered with error ${e.why}.`);
  })));
}

const COLUMNS = { id: 'id', name: 'name', role: 'role', active: 'active', mustChange: 'must_change', salt: 'password_salt', hash: 'password_hash', lastSignIn: 'last_sign_in' };
const toRow = (u) => Object.fromEntries(Object.entries(u).filter(([k]) => COLUMNS[k]).map(([k, v]) => [COLUMNS[k], v])), toUser = (r) => Object.fromEntries(Object.entries(COLUMNS).map(([k, c]) => [k, r[c]]));
const FRESH = 30_000; // for so long a sign-in is not looked up again

// Where accounts.js keeps users, sign-ins and sign-ups.
function accountStore() {
  const seen = new Map(), full = 'return=representation';
  const store = {
    empty: false, noAdmin: false,
    async look() {
      if (!store.empty && !store.noAdmin) return; const one = async (q) => !(await ask('GET', 'app_users', { select: 'id', limit: '1', ...q })).length;
      store.empty = await one({}); store.noAdmin = store.empty || await one({ role: 'eq.admin' });
    },
    async find(by, value) { const r = await ask('GET', 'app_users', { [by]: eq(value), limit: '1' }); return r[0] ? toUser(r[0]) : undefined; },
    async list() { const all = []; for (;;) { const r = await ask('GET', 'app_users', { order: 'created_at,id', limit: '500', offset: String(all.length) }); all.push(...r); if (r.length < 500) return all.map(toUser); } },
    async add(u) { await ask('POST', 'app_users', {}, toRow(u)); store.empty = false; if (u.role === 'admin') store.noAdmin = false; },
    async change(u, fields) { const r = await ask('PATCH', 'app_users', { id: eq(u.id), select: 'id' }, toRow(fields), full); if (!r.length) throw fail(404, 'That account no longer exists.'); seen.clear(); Object.assign(u, fields); },
    session: {
      async add(token, id, until) { ask('DELETE', 'app_sessions', { expires_at: `lt.${iso(Date.now())}` }).catch(() => {}); await ask('POST', 'app_sessions', {}, { token_hash: sha(token), user_id: id, expires_at: iso(until) }); },
      // A page asks for many files at once: they share one look at the database.
      user(token) {
        const now = Date.now(), was = seen.get(token); if (was && now - was.at < FRESH) return was.user; if (seen.size > 2000) seen.clear();
        const user = (async () => { const s = (await ask('GET', 'app_sessions', { token_hash: eq(sha(token)), expires_at: `gt.${iso(now)}`, limit: '1' }))[0]; return s ? store.find('id', s.user_id) : undefined; })();
        seen.set(token, { at: now, user }); user.catch(() => seen.delete(token)); return user;
      },
      async remove(token) { seen.delete(token); await ask('DELETE', 'app_sessions', { token_hash: eq(sha(token)) }); },
      async removeAll(id) { seen.clear(); await ask('DELETE', 'app_sessions', { user_id: eq(id) }); },
    },
    waiting: {
      async room() { await ask('DELETE', 'app_signups', { expires_at: `lt.${iso(Date.now())}` }); return (await ask('GET', 'app_signups', { select: 'ticket_hash', limit: '1000' })).length < 1000; },
      async add(ticket, w) { await ask('POST', 'app_signups', {}, { ticket_hash: sha(ticket), name: w.name, password_salt: w.salt, password_hash: w.hash, code_hash: w.code, tries: w.tries, code_expires_at: iso(w.until), expires_at: iso(w.gone) }); },
      async get(ticket) { const r = (await ask('GET', 'app_signups', { ticket_hash: eq(sha(ticket)), limit: '1' }))[0]; return r && { name: r.name, salt: r.password_salt, hash: r.password_hash, code: r.code_hash, tries: r.tries, until: Date.parse(r.code_expires_at), gone: Date.parse(r.expires_at) }; },
      async renew(ticket, w) { await ask('PATCH', 'app_signups', { ticket_hash: eq(sha(ticket)) }, { code_hash: w.code, tries: 0, code_expires_at: iso(w.until) }); },
      // Counts one try. False if another try came first, so that nobody gets more tries by asking many times at once.
      async count(ticket, w) { const r = await ask('PATCH', 'app_signups', { ticket_hash: eq(sha(ticket)), tries: eq(w.tries), select: 'tries' }, { tries: w.tries + 1 }, full); w.tries++; return r.length > 0; },
      async take(ticket) { return (await ask('DELETE', 'app_signups', { ticket_hash: eq(sha(ticket)), select: 'ticket_hash' }, undefined, full)).length > 0; },
    },
  };
  return store;
}

// Where memory.js keeps what the app has learned.
const memoryStore = {
  fresh: FRESH,
  async load() {
    const [rows, set] = await Promise.all([ask('GET', 'app_symbols', { order: 'created_at,id', limit: '1000' }), ask('GET', 'app_settings', { limit: '1' })]);
    return { entries: rows.map((r) => ({ id: r.id, image: r.image, value: r.value, w: r.width_m, d: r.depth_m, from: r.source, by: r.added_by, at: r.created_at, uses: r.uses })), settings: set[0] ? { autoFix: set[0].auto_fix, learn: set[0].learn } : {} };
  },
  add: (e) => ask('POST', 'app_symbols', {}, { id: e.id, image: e.image, value: e.value, width_m: e.w, depth_m: e.d, source: e.from, added_by: e.by, uses: e.uses, created_at: e.at }),
  edit: (e) => ask('PATCH', 'app_symbols', { id: eq(e.id) }, { value: e.value, width_m: e.w, depth_m: e.d }),
  drop: (id) => ask('DELETE', 'app_symbols', { id: eq(id) }),
  async uses(list) { const same = new Map(); for (const e of list) same.set(e.uses, [...(same.get(e.uses) ?? []), e.id]); for (const [n, ids] of same) await ask('PATCH', 'app_symbols', { id: any(ids) }, { uses: n }); },
  settings: (s) => ask('POST', 'app_settings', { on_conflict: 'id' }, { id: true, auto_fix: s.autoFix !== false, learn: s.learn !== false, updated_at: iso(Date.now()) }, 'resolution=merge-duplicates,return=minimal'),
};

// The homes of each user. The newest one opens when they sign in on another device; the ten newest are kept.
const KEEP = 10, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const homes = {
  async open(me, { have, previous }) {
    const mine = { user_id: eq(me.id), order: 'updated_at.desc,id' }, list = await ask('GET', 'app_projects', { ...mine, select: 'id,updated_at', limit: '2' }), row = list[previous ? 1 : 0];
    if (!row) return { home: null }; const more = list.length > 1; if (!previous && have === row.updated_at) return { same: true, more };
    const r = (await ask('GET', 'app_projects', { id: eq(row.id), user_id: eq(me.id), limit: '1' }))[0]; return { home: r ? { id: r.id, at: r.updated_at, data: r.data } : null, more };
  },
  // `was` is the time of the version the change was made on. If another device saved since then, nothing is overwritten.
  async save(me, { id, was, name, data }) {
    if (typeof id !== 'string' || !UUID.test(id) || data?.app !== 'plan-walk' || !Array.isArray(data.floors) || !data.floors.length || data.floors.length > 12) throw fail(400, 'Bad request.');
    const row = { name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : 'My home', data, updated_at: iso(Date.now()) }, full = 'return=representation';
    if (typeof was === 'string' && was) { const r = await ask('PATCH', 'app_projects', { id: eq(id), user_id: eq(me.id), updated_at: eq(was), select: 'updated_at' }, row, full); if (r.length) return { at: r[0].updated_at }; }
    let made; try { made = await ask('POST', 'app_projects', { select: 'updated_at' }, { id, user_id: me.id, ...row }, full); } catch (e) { if (e.taken) throw fail(409, 'This home was changed on another device.'); throw e; }
    const old = await ask('GET', 'app_projects', { user_id: eq(me.id), order: 'updated_at.desc,id', select: 'id', offset: String(KEEP), limit: '50' }); if (old.length) await ask('DELETE', 'app_projects', { user_id: eq(me.id), id: any(old.map((r) => r.id)) });
    return { at: made[0].updated_at };
  },
};

// Accounts and symbols this server had before move into the database once. What is there already is never changed.
async function moveIn(dir, store) {
  const read = (name) => { const f = path.join(dir, name); if (!existsSync(f)) return null; try { return JSON.parse(readFileSync(f, 'utf8')); } catch { console.error(`${name} could not be read, so it was not moved.`); return null; } };
  const done = (name) => renameSync(path.join(dir, name), path.join(dir, name.replace('.json', '-moved.json')));
  const users = read('users.json')?.users?.filter((u) => /^[a-z0-9._%+@-]{3,80}$/.test(u.name) && /^[0-9a-f]{32}$/.test(u.salt) && /^[0-9a-f]{64}$/.test(u.hash));
  if (users) { if (users.length) await ask('POST', 'app_users', { on_conflict: 'name' }, users.map((u) => toRow({ lastSignIn: null, ...u, role: u.role === 'admin' ? 'admin' : 'member', active: u.active !== false, mustChange: u.mustChange === true })), 'resolution=ignore-duplicates,return=minimal'); done('users.json'); console.log(`${users.length} ${users.length === 1 ? 'account' : 'accounts'} from this server moved into Supabase.`); }
  const old = read('memory.json'); if (!old || !Array.isArray(old.entries)) return;
  for (const e of old.entries) try { await store.add(e); } catch (x) { if (x.why === 'away') throw x; } // one that is there already, or damaged, is left out
  if (Object.keys(old.settings ?? {}).length) await store.settings(old.settings); done('memory.json');
}

export async function openDatabase(dir) {
  await check(); const accounts = accountStore(); await moveIn(dir, memoryStore);
  const owner = env('ADMIN_EMAIL').toLowerCase(), u = owner && await accounts.find('name', owner); if (u && u.role !== 'admin') await accounts.change(u, { role: 'admin' });
  accounts.empty = accounts.noAdmin = true; await accounts.look(); return { accounts, memory: memoryStore, homes };
}

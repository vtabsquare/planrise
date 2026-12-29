// A stand-in for the part of Supabase's web interface that database.js and database.py use, kept in memory.
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const KEY = { app_users: 'id', app_sessions: 'token_hash', app_signups: 'ticket_hash', app_projects: 'id', app_symbols: 'id', app_settings: 'id' };
export async function fakeSupabase(secret = 'sb_secret_test') {
  const now = () => new Date().toISOString().replace('Z', '+00:00'), tables = Object.fromEntries(Object.keys(KEY).map((t) => [t, []])), mails = []; tables.app_settings.push({ id: true, auto_fix: true, learn: true });
  const unique = (t, a, b) => a[KEY[t]] === b[KEY[t]] || (t === 'app_users' && a.name === b.name) || (t === 'app_symbols' && a.image === b.image);
  const time = (v) => (/^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : v);
  const passes = (row, [k, f]) => { const [, op, v] = /^(\w+)\.(.*)$/s.exec(f), x = row[k]; return op === 'eq' ? String(time(x)) === String(time(v)) : op === 'gt' ? time(x) > time(v) : op === 'lt' ? time(x) < time(v) : v.slice(1, -1).split(',').includes(x); };
  const server = http.createServer(async (req, res) => {
    const c = []; for await (const d of req) c.push(d); const body = c.length ? JSON.parse(Buffer.concat(c)) : null, url = new URL(req.url, 'http://x'), send = (s, v) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(v === undefined ? '' : JSON.stringify(v)); };
    if (url.pathname === '/mail') { mails.push(body); return send(200, { result: 'OK' }); }
    if (req.headers.apikey !== secret) return send(401, { message: 'Invalid API key' }); if (req.headers.authorization) return send(401, { message: 'not a JWT' });
    const t = url.pathname.replace('/rest/v1/', ''), q = Object.fromEntries(url.searchParams), rows = tables[t]; if (!rows) return send(404, { code: 'PGRST205', message: 'missing' });
    const { select = '*', order = '', limit = 1000, offset = 0, on_conflict: _, ...filters } = q, pick = (r) => (select === '*' ? r : Object.fromEntries(select.split(',').map((k) => [k, r[k]]))), hit = rows.filter((r) => Object.entries(filters).every((f) => passes(r, f)));
    const back = (list) => (/representation/.test(req.headers.prefer) ? send(req.method === 'POST' ? 201 : 200, list.map(pick)) : send(req.method === 'POST' ? 201 : 204));
    if (req.method === 'GET') { for (const o of order.split(',').filter(Boolean).reverse()) { const [k, way] = o.split('.'); hit.sort((a, b) => (time(a[k]) < time(b[k]) ? -1 : time(a[k]) > time(b[k]) ? 1 : 0) * (way === 'desc' ? -1 : 1)); } return send(200, hit.slice(Number(offset), Number(offset) + Number(limit)).map(pick)); }
    if (req.method === 'PATCH') { hit.forEach((r) => Object.assign(r, body)); return back(hit); }
    if (req.method === 'DELETE') { tables[t] = rows.filter((r) => !hit.includes(r)); if (t === 'app_users') for (const o of ['app_sessions', 'app_projects']) tables[o] = tables[o].filter((r) => !hit.some((u) => u.id === r.user_id)); return back(hit); }
    const made = []; for (const b of [body].flat()) {
      const same = rows.find((r) => unique(t, r, b)); if (same && /merge/.test(req.headers.prefer)) { Object.assign(same, b); continue; } if (same && /ignore/.test(req.headers.prefer)) continue; if (same) return send(409, { code: '23505', message: 'duplicate key' });
      const r = { id: randomUUID(), created_at: now(), updated_at: now(), ...b }; rows.push(r); made.push(r);
    }
    return back(made);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); return { url: `http://127.0.0.1:${server.address().port}`, secret, mails, dump: async () => JSON.stringify(tables), close: () => server.close() };
}

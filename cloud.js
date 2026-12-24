// Keeps the data online as well, for hosts whose own disk is wiped at every restart, such as Render's free plan. Two ways, used by
// server.js only: the owner's Google script (GOOGLE_SCRIPT_URL, on Render, accounts only), or a free Upstash Redis store.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const settings = () => ({ url: process.env.UPSTASH_REDIS_REST_URL?.trim(), token: process.env.UPSTASH_REDIS_REST_TOKEN?.trim() });
const redis = () => { const s = settings(); return Boolean(s.url && s.token); }, script = () => Boolean(process.env.GOOGLE_SCRIPT_URL?.trim() && process.env.RENDER);
export const cloudReady = () => redis() || script();
const holds = (name) => redis() || (script() && name === 'users.json'); // the script has room for accounts, not for pictures
// Asks the Google script. Errors never contain its address, which works like a password.
export async function askScript(data) {
  let res, text; try { res = await fetch(process.env.GOOGLE_SCRIPT_URL.trim(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(40_000) }); text = await res.text(); } catch (e) { throw new Error(`The Google script could not be reached (${e.name}).`); }
  let r; try { r = JSON.parse(text); } catch { throw new Error(`The Google script did not answer properly (${res.status}). Check that it is deployed with access for Anyone, and that the address ends in /exec.`); }
  if (r.error || !('result' in r)) throw new Error(`The Google script said: ${String(r.error).slice(0, 200)}`); return r.result;
}
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms).unref?.(); });
async function command(...parts) {
  if (!redis()) return askScript(parts[0] === 'SET' ? { do: 'set', text: parts[2] } : { do: 'get' });
  const { url, token } = settings(), res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(parts), signal: AbortSignal.timeout(15_000) });
  const data = await res.json().catch(() => ({})); if (!res.ok || data.error || !('result' in data)) throw new Error(`Storage answered ${res.status} ${String(data.error ?? '').slice(0, 120)}`); return data.result;
}
const key = (name) => `planrise:${name}`;

// Brings the files back before the app starts. It throws if the store cannot be read: starting empty would overwrite everyone's account.
export async function bringBack(dir, names) {
  if (!cloudReady()) return;
  for (const name of names.filter(holds)) for (let i = 1; ; i++) try {
    const text = await command('GET', key(name)); if (typeof text === 'string') { JSON.parse(text); mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, name), text, { mode: 0o600 }); } break;
  } catch (e) { if (i >= 3) throw new Error(`The stored accounts could not be read, so the app did not start. Check GOOGLE_SCRIPT_URL or the UPSTASH_ settings. ${e.message}`); await new Promise((ok) => setTimeout(ok, i * 1000)); }
}
// Saves the newest text of a file. Resolves to whether it is stored; if not, it keeps trying in the background.
const files = new Map();
export function keep(name, text) {
  if (!holds(name)) return Promise.resolve(true);
  const f = files.get(name) ?? { next: null, last: Promise.resolve(true) }; files.set(name, f); f.next = text;
  f.last = f.last.then(async () => {
    if (f.next === null) return true; const now = f.next; f.next = null;
    try { await command('SET', key(name), now); return true; } catch (e) { console.error('Could not save to the store:', e.message); f.next ??= now; wait(20_000).then(() => { if (f.next !== null) keep(name, f.next); }); return false; }
  });
  return f.last;
}
export const allKept = () => Promise.all([...files.values()].map((f) => f.last));

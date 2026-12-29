// Remembers answers, so the same room sheet is never paid for twice. The answers used longest ago are dropped first.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { keep } from './budget.js';

const HASH = /^[0-9a-f]{16,128}$/i;
export function openCache(dataDir, { maxEntries = 500, wait = 300 } = {}) {
  const file = path.join(dataDir, 'video-cache.json'); let map = new Map(), hits = 0, misses = 0, timer = null;
  try { const d = JSON.parse(readFileSync(file, 'utf8')); if (Array.isArray(d)) map = new Map(d.filter((e) => Array.isArray(e) && HASH.test(e[0]) && e[1] && typeof e[1] === 'object').slice(-maxEntries)); } catch { /* first start, or a damaged file */ }
  const flush = () => { clearTimeout(timer); timer = null; keep(file, [...map]); };
  return {
    get(hash) { if (typeof hash !== 'string' || !HASH.test(hash) || !map.has(hash)) { misses++; return null; } const v = map.get(hash); map.delete(hash); map.set(hash, v); hits++; return structuredClone(v); },
    set(hash, value) { if (typeof hash !== 'string' || !HASH.test(hash)) return false; map.delete(hash); map.set(hash, structuredClone(value)); while (map.size > maxEntries) map.delete(map.keys().next().value); timer ??= setTimeout(flush, wait); timer?.unref?.(); return true; },
    stats: () => ({ hits, misses, size: map.size }), flush,
  };
}

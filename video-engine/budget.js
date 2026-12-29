// Keeps the video engine inside the free limits: requests a minute, requests a day and tokens a day. Shared by all users.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const cap = (value, otherwise) => { const n = Number(value); return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? n : otherwise; };
const COUNTS = ['requestsToday', 'tokensToday', 'cacheHitsToday', 'fallbacksToday'];

// A file is written beside the old one and then put in its place, so a crash never leaves half a file.
export function keep(file, data) {
  try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(`${file}.tmp`, JSON.stringify(data)); renameSync(`${file}.tmp`, file); } catch (e) { console.error('Video engine could not save', path.basename(file), e.code); }
}

export function openBudget(dataDir, { env = process.env, now = Date.now, dailyRequestCap = cap(env.AI_DAILY_REQUEST_CAP, 200), rpmCap = cap(env.AI_RPM_CAP, 10), dailyTokenCap = cap(env.AI_DAILY_TOKEN_CAP, 150_000) } = {}) {
  const file = path.join(dataDir, 'ai-budget.json'), today = () => new Date(now()).toISOString().slice(0, 10), empty = () => ({ day: today(), ...Object.fromEntries(COUNTS.map((k) => [k, 0])) });
  let s = empty(), recentRequests = [];
  try { const d = JSON.parse(readFileSync(file, 'utf8')); if (d.day === s.day) for (const k of COUNTS) if (Number.isFinite(d[k]) && d[k] >= 0) s[k] = d[k]; if (Array.isArray(d.recentRequests)) recentRequests = d.recentRequests.filter(Number.isFinite); } catch { /* first start, or a damaged file */ }
  const save = () => keep(file, { ...s, recentRequests });
  const lately = () => { recentRequests = recentRequests.filter((t) => t <= now() && now() - t < 60_000); return recentRequests; };
  function resetIfNewDay() { if (s.day === today()) return false; s = empty(); save(); return true; }
  const tomorrow = () => new Date(Date.parse(`${today()}T00:00:00Z`) + 86_400_000).toISOString();
  return {
    resetIfNewDay,
    canSpend(estTokens) {
      resetIfNewDay(); const stop = (reason, resetsAt) => ({ ok: false, reason, resetsAt });
      if (!env.GEMINI_API_KEY) return stop('ai_disabled', null);
      if (s.requestsToday >= dailyRequestCap) return stop('daily_request_cap', tomorrow());
      if (s.tokensToday + estTokens > dailyTokenCap) return stop('daily_token_cap', tomorrow());
      if (lately().length >= rpmCap) return stop('rpm_cap', new Date((recentRequests[0] ?? now()) + 60_000).toISOString());
      return { ok: true };
    },
    reserve(estTokens) { resetIfNewDay(); s.requestsToday++; s.tokensToday += estTokens; lately().push(now()); save(); },
    reconcile(actualTokens, reservedTokens) { resetIfNewDay(); s.tokensToday = Math.max(0, s.tokensToday + actualTokens - reservedTokens); save(); },
    note(kind) { resetIfNewDay(); s[kind === 'cache' ? 'cacheHitsToday' : 'fallbacksToday']++; save(); },
    stats() { resetIfNewDay(); return { ...s, requestsLastMinute: lately().length, caps: { dailyRequestCap, rpmCap, dailyTokenCap } }; },
  };
}

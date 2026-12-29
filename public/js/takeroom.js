// Takes one room out of a plan that has only walls, such as an uploaded one. Its own outside walls go; walls shared with a
// neighbour stay, and so do the neighbours. at(x, y) gives the id of the room at a point of the plan, or null for outside.
const len = (w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;

export function takeRoom(plan, id, at, newId) {
  const m = 1 / plan.mPerPx, step = 0.05 * m, out = { ...plan, walls: [], openings: [] }; let taken = 0; const doors = [];
  const cross = (w, L, u, p) => { let best = p, d = 0.45 * m; for (const v of plan.walls) { if (v === w) continue; const a = (v.x1 - w.x1) * u[0] + (v.y1 - w.y1) * u[1], b = (v.x2 - w.x1) * u[0] + (v.y2 - w.y1) * u[1], off = [v.x1, v.x2].map((x, i) => Math.abs((x - w.x1) * -u[1] + ([v.y1, v.y2][i] - w.y1) * u[0])); if (Math.abs(a - b) > 0.2 * m || Math.min(...off) > 0.4 * m) continue; const c = (a + b) / 2; if (c > 0 && c < L && Math.abs(c - p) < d) { d = Math.abs(c - p); best = c; } } return best; };
  for (const w of plan.walls) {
    const L = len(w), u = [(w.x2 - w.x1) / L, (w.y2 - w.y1) / L], off = w.t / 2 + 0.12 * m, n = Math.max(2, Math.ceil(L / step)), kinds = [];
    for (let i = 0; i < n; i++) { const p = ((i + 0.5) * L) / n, x = w.x1 + u[0] * p, y = w.y1 + u[1] * p, a = at(x - u[1] * off, y + u[0] * off), b = at(x + u[1] * off, y - u[0] * off); kinds.push(a === id || b === id ? (a === b || a === null || b === null ? 'own' : 'shared') : a === null && b === null ? null : 'other'); }
    // The ends lie in the corners, where nothing can be told: they follow what is next to them.
    const short = 0.45 * m * (n / L); for (let i = 0; i < n;) { let j = i; while (j < n && kinds[j] === kinds[i]) j++; if (kinds[i] === null) { const near = [kinds[i - 1], kinds[j]].filter(Boolean), v = j - i <= short && near.length ? (near.every((k) => k === 'own') ? 'own' : near.find((k) => k !== 'own')) : 'other'; kinds.fill(v, i, j); } i = j; }
    const holes = plan.openings.filter((o) => o.wall === w.id); if (!kinds.includes('own')) { out.walls.push(w); for (const o of holes) { if (o.type === 'door' && kinds[Math.min(n - 1, Math.floor((o.pos / L) * n))] === 'shared') doors.push(o.id); out.openings.push(o); } continue; }
    const keep = []; for (let i = 0; i < n;) { let j = i; const own = kinds[i] === 'own'; while (j < n && (kinds[j] === 'own') === own) j++; if (!own) keep.push([i ? cross(w, L, u, (i * L) / n) : 0, j < n ? cross(w, L, u, (j * L) / n) : L]); i = j; } taken += L - keep.reduce((s, [a, b]) => s + b - a, 0);
    keep.filter(([a, b]) => b - a > 0.15 * m).forEach(([a, b], k) => { const v = { ...w, id: k ? newId('w') : w.id, x1: w.x1 + u[0] * a, y1: w.y1 + u[1] * a, x2: w.x1 + u[0] * b, y2: w.y1 + u[1] * b }; out.walls.push(v); for (const o of holes) if (o.pos - o.width / 2 >= a - 1 && o.pos + o.width / 2 <= b + 1) { if (o.type === 'door' && kinds[Math.min(n - 1, Math.floor((o.pos / L) * n))] === 'shared') doors.push(o.id); out.openings.push({ ...o, wall: v.id, pos: o.pos - a }); } });
  }
  if (taken < 0.4 * m) return null; const here = (q) => at(q.x, q.y) === id; out.openings = out.openings.filter((o) => !doors.includes(o.id)); // a door that led into the room
  out.rooms = plan.rooms.filter((r) => !here(r)); if (plan.furniture) out.furniture = plan.furniture.filter((f) => !here(f)); out.splits = (plan.splits ?? []).filter((l) => at((l.x1 + l.x2) / 2 + 2, (l.y1 + l.y2) / 2 + 2) !== id || at((l.x1 + l.x2) / 2 - 2, (l.y1 + l.y2) / 2 - 2) !== id); return out;
}

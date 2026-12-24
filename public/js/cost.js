// A rough building cost: the area of each floor times one rate that the user enters. Nothing leaves this device.
import { CELL } from './model.js';
import { isVoid } from './building.js';

export const FEET = 10.7639; // square feet in a square metre
export const RATE = { rate: 2000, unit: 'ft', share: 50, currency: 'INR' }; // only an example to start from
const MONEY = { INR: 'en-IN', USD: 'en-US', EUR: 'en-IE', GBP: 'en-GB', AED: 'en-AE' };
export const currencies = Object.keys(MONEY);

// Built-up area of one floor in m²: indoors with its walls, and balconies, porches and terraces. Gardens and open wells cost nothing here.
export function areasOf({ grid, rooms, geo }) {
  const open = new Set(rooms.filter((r) => r.type === 'outdoor').map((r) => r.id)), none = new Set(rooms.filter((r) => r.type === 'void' || r.type === 'garden').map((r) => r.id)); let indoor = 0, outdoor = 0;
  for (const v of grid.cells) if (v && !none.has(v)) { if (open.has(v)) outdoor++; else indoor++; }
  for (const a of geo.areas) if (!isVoid(a) && a.kind !== 'garden') {
    let used = 0; for (let j = Math.max(0, Math.floor(a.z1 / CELL)); j < Math.min(grid.rows, a.z2 / CELL); j++) for (let i = Math.max(0, Math.floor(a.x1 / CELL)); i < Math.min(grid.cols, a.x2 / CELL); i++) if (grid.cells[j * grid.cols + i]) used++;
    outdoor += Math.max(0, ((a.x2 - a.x1) * (a.z2 - a.z1)) / (CELL * CELL) - used);
  }
  return { indoor: indoor * CELL * CELL, outdoor: outdoor * CELL * CELL };
}
export function estimate(levels, cost) {
  const k = cost.unit === 'ft' ? FEET : 1, floors = levels.map((L) => { const a = areasOf(L), indoor = Math.round(a.indoor * k), outdoor = Math.round(a.outdoor * k), charged = Math.round(indoor + (outdoor * cost.share) / 100); return { indoor, outdoor, charged, price: charged * cost.rate }; });
  const sum = (key) => floors.reduce((s, f) => s + f[key], 0); return { floors, indoor: sum('indoor'), outdoor: sum('outdoor'), charged: sum('charged'), price: sum('price') };
}
// Checks what was saved, so a damaged file cannot break the estimate.
export function costOf(c) {
  const num = (v, lo, hi, or) => (typeof v === 'number' && v >= lo && v <= hi ? v : or);
  return { rate: num(c?.rate, 0, 1e7, RATE.rate), unit: c?.unit === 'm' ? 'm' : 'ft', share: num(c?.share, 0, 100, RATE.share), currency: Object.hasOwn(MONEY, c?.currency ?? '') ? c.currency : RATE.currency };
}
export const money = (v, currency) => new Intl.NumberFormat(MONEY[currency], { style: 'currency', currency, maximumFractionDigits: 0 }).format(v);
// Large rupee amounts are easier to read in lakh and crore.
export const inWords = (v, currency) => (currency !== 'INR' || v < 1e5 ? '' : v >= 1e7 ? `about ${(v / 1e7).toFixed(2)} crore` : `about ${(v / 1e5).toFixed(1)} lakh`);

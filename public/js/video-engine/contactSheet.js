// One small picture of all four walls for the AI: ticks to read positions from, and numbers on what the app is not sure about.
const NAMES = ['FRONT', 'RIGHT', 'BACK', 'LEFT'], make = (w, h) => (typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));
export const DOUBT = 0.7;
export function buildContactSheet(rectWalls, { candidates = [], ratio = 1, width = 768, height = 384, quality = 0.68, names = NAMES } = {}) {
  const c = make(width, height), g = c.getContext('2d'), w = width / 2, h = height / 2, foot = 16; g.fillStyle = '#20302d'; g.fillRect(0, 0, width, height); g.textBaseline = 'middle'; g.font = '600 11px sans-serif';
  rectWalls.slice(0, 4).forEach((r, i) => {
    const x = (i % 2) * w + 2, y = (i >> 1) * h + 2, W = w - 4, H = h - foot - 4;
    if (r) { const t = make(r.width, r.height); t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0); g.drawImage(t, x, y, W, H); }
    g.strokeStyle = '#ffffff88'; g.fillStyle = '#fff'; for (const k of [0.25, 0.5, 0.75]) { g.beginPath(); g.moveTo(x + W * k, y + H - 7); g.lineTo(x + W * k, y + H + 5); g.stroke(); g.textAlign = 'center'; g.fillText(`${k * 100}%`, x + W * k + 15, y + H + 9); }
    g.textAlign = 'left'; g.fillText(names[i], x + 3, y + H + 9);
  });
  candidates.forEach((o, n) => { if ((o.conf ?? 0) >= DOUBT || !rectWalls[o.side]) return; const r = rectWalls[o.side], W = w - 4, H = h - foot - 4, x = (o.side % 2) * w + 2 + (o.fraction - o.size / r.span / 2) * W, y = (o.side >> 1) * h + 2, [low, top] = o.type === 'window' ? [0.8, 2.1] : [0, 2.1], a = y + H * (1 - top / r.wallHeight), b = y + H * (1 - low / r.wallHeight); g.strokeStyle = '#ffd34d'; g.lineWidth = 2; g.strokeRect(x, a, (o.size / r.span) * W, b - a); g.fillStyle = '#ffd34d'; g.fillRect(x, a, 26, 14); g.fillStyle = '#20302d'; g.fillText(`#${n + 1}?`, x + 3, a + 8); g.lineWidth = 1; });
  if (ratio) { const k = 22 / Math.max(ratio, 1); g.fillStyle = '#20302dcc'; g.fillRect(width / 2 - 17, height / 2 - 17, 34, 34); g.strokeStyle = '#ffd34d'; g.strokeRect(width / 2 - (ratio * k) / 2, height / 2 - k / 2, ratio * k, k); } // the shape of the room from above
  const base64 = c.toDataURL('image/jpeg', quality).split(',')[1]; return { base64, mimeType: 'image/jpeg', byteLength: Math.floor((base64.length * 3) / 4) };
}

// One compact multi-row picture for a whole-home walkthrough video:
// each row is one detected room (R1, R2, ...) with up to 4 evenly spaced crisp views.
export async function buildWholeHomeSheet(rooms, { width = 960, rowHeight = 190, cols = 4, quality = 0.72 } = {}) {
  const rows = rooms.slice(0, 8), labelW = 68, cellW = Math.floor((width - labelW - 6) / cols), totalH = Math.max(rowHeight, rows.length * rowHeight);
  const c = make(width, totalH), g = c.getContext('2d');
  g.fillStyle = '#182421'; g.fillRect(0, 0, width, totalH);
  g.textBaseline = 'middle';
  for (let ri = 0; ri < rows.length; ri++) {
    const room = rows[ri], y = ri * rowHeight;
    g.fillStyle = '#243632'; g.fillRect(2, y + 2, labelW - 4, rowHeight - 4);
    g.fillStyle = '#ffd34d'; g.font = '700 18px sans-serif'; g.textAlign = 'center';
    g.fillText(`R${ri + 1}`, labelW / 2, y + rowHeight / 2 - 10);
    g.fillStyle = '#cfe0dc'; g.font = '500 11px sans-serif';
    const seg = room.segment;
    if (seg && Number.isFinite(seg.startSec) && Number.isFinite(seg.endSec)) {
      g.fillText(`${Math.round(seg.startSec)}–${Math.round(seg.endSec)}s`, labelW / 2, y + rowHeight / 2 + 12);
    }
    const shots = (room.shots || []).filter((q) => q?.src);
    const chosen = [];
    for (let k = 0; k < cols && shots.length; k++) {
      const idx = Math.min(shots.length - 1, Math.floor((k * shots.length) / cols));
      chosen.push(shots[idx]);
    }
    for (let ci = 0; ci < chosen.length; ci++) {
      const x = labelW + ci * cellW + 2, W = cellW - 4, H = rowHeight - 8;
      try {
        const img = new Image(); img.src = chosen[ci].src; await img.decode();
        const k = Math.min(W / (img.width || 1), H / (img.height || 1));
        const dw = Math.round((img.width || W) * k), dh = Math.round((img.height || H) * k);
        g.drawImage(img, x + Math.floor((W - dw) / 2), y + 4 + Math.floor((H - dh) / 2), dw, dh);
      } catch { /* skip unreadable frame */ }
    }
  }
  const base64 = c.toDataURL('image/jpeg', quality).split(',')[1];
  return { base64, mimeType: 'image/jpeg', byteLength: Math.floor((base64.length * 3) / 4) };
}

// Builds a single timestamped storyboard across the ENTIRE video timeline:
// 5x4 (20 frames) for short clips (< 70 s) and 6x5 (30 frames) for longer / multi-storey walkthroughs.
// Picks the brightest/sharpest frame inside each time slot so closed dark doors are skipped.
export async function buildTimelineSheet(samples, { durationSec = 0, cols = 0, rows = 0, width = 0, height = 0, quality = 0 } = {}) {
  const usable = (samples || []).filter((s) => s?.src);
  if (!usable.length) return null;
  const long = durationSec >= 70;
  cols = cols || (long ? 6 : 5);
  rows = rows || (long ? 5 : 4);
  width = width || (long ? 1800 : 1600);
  height = height || (long ? 1100 : 960);
  quality = quality || (long ? 0.78 : 0.8);
  const total = cols * rows, picks = [];
  for (let i = 0; i < total; i++) {
    const from = Math.floor((i * usable.length) / total), to = Math.max(from + 1, Math.floor(((i + 1) * usable.length) / total));
    const slice = usable.slice(from, to);
    const best = slice.reduce((a, b) => {
      const sa = (a.quality?.exposure ?? 100) * 0.6 + (a.quality?.score ?? 0.5) * 80;
      const sb = (b.quality?.exposure ?? 100) * 0.6 + (b.quality?.score ?? 0.5) * 80;
      return sb > sa ? b : a;
    }, slice[0]);
    picks.push(best);
  }
  const c = make(width, height), g = c.getContext('2d'), cellW = Math.floor(width / cols), cellH = Math.floor(height / rows);
  g.fillStyle = '#141d1b'; g.fillRect(0, 0, width, height);
  g.font = '700 14px sans-serif'; g.textBaseline = 'top';
  for (let i = 0; i < picks.length; i++) {
    const x = (i % cols) * cellW + 2, y = Math.floor(i / cols) * cellH + 2, W = cellW - 4, H = cellH - 4;
    try {
      const img = new Image(); img.src = picks[i].src; await img.decode();
      // Preserve true aspect ratio (no stretching portrait phone videos!) using contain-fit inside the tile.
      const k = Math.min(W / (img.width || 1), H / (img.height || 1));
      const dw = Math.round((img.width || W) * k), dh = Math.round((img.height || H) * k);
      g.drawImage(img, x + Math.floor((W - dw) / 2), y + Math.floor((H - dh) / 2), dw, dh);
    } catch { /* skip unreadable frame */ }
    const t = picks[i].actual ?? picks[i].time ?? 0;
    const tag = `#${i + 1} ${t.toFixed(1)}s`;
    const bw = Math.max(76, g.measureText(tag).width + 12);
    g.fillStyle = '#000000c4'; g.fillRect(x + 4, y + 4, bw, 22);
    g.fillStyle = '#ffd34d'; g.fillText(tag, x + 10, y + 8);
  }
  const base64 = c.toDataURL('image/jpeg', quality).split(',')[1];
  return { base64, mimeType: 'image/jpeg', byteLength: Math.floor((base64.length * 3) / 4), frames: picks.length };
}

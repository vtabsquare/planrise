// Segments a single whole-home walkthrough video into per-room chunks and infers room connections.
import { difference } from '../scan-auto.js';
const ENTER = /\b(?:now (?:entering|going into|we are in)|next room|moving (?:on )?to|this is (?:the|my|our) (?:\w+ )?(?:living room|kitchen|bed ?room|bath ?room|toilet|hall(?:way)?|dining room|study|office|balcony|corridor))\b/i;
// Helper: read average frame brightness (0..255) from quality.exposure or small RGBA buffer.
function exposureOf(s) {
  if (Number.isFinite(s?.quality?.exposure)) return s.quality.exposure;
  const d = s?.small;
  if (!d?.length) return null;
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
  return n ? sum / n : null;
}

// Finds sustained dark/closed-doorway dips (e.g. walking through a door between two rooms).
function findDoorwayDips(samples, end) {
  const exps = samples.map(exposureOf);
  const valid = exps.filter(Number.isFinite);
  if (valid.length < 10) return [];
  const sorted = [...valid].sort((a, b) => a - b);
  const med = sorted[sorted.length >> 1];
  if (med < 70) return []; // genuinely dim clip: don't confuse darkness with doorways
  const darkAt = med * 0.65;
  const runs = [];
  let start = -1;
  for (let i = 0; i <= samples.length; i++) {
    const isDark = i < samples.length && Number.isFinite(exps[i]) && exps[i] < darkAt;
    if (isDark && start === -1) start = i;
    else if (!isDark && start !== -1) {
      const from = samples[start].time, to = samples[i - 1].time;
      // Keep dips lasting >= 0.5 s that sit cleanly inside the video (at least 1.5 s from ends).
      if (to - from >= 0.5 && from >= 1.5 && end - to >= 1.5) {
        runs.push({ from, to, mid: (from + to) / 2 });
      }
      start = -1;
    }
  }
  return runs;
}

export function segmentWalkthrough(samples, edgesBySample = [], transcriptSegments = [], { ratio } = {}) {
  if (!samples.length) return [];
  const jumps = samples.slice(1).map((s, i) => difference(samples[i], s)), usual = [...jumps].sort((a, b) => a - b)[jumps.length >> 1] ?? 0, cuts = [], end = samples.at(-1).time, gap = Math.max(3, end * 0.05);
  const cut = (time, why, span = null) => { if (time < gap || end - time < gap) return; const near = cuts.find((c) => Math.abs(c.time - time) < gap); if (near) { near.why.add(why); if (span) near.span = span; } else cuts.push({ time, why: new Set([why]), span }); };
  // 1) Sharp single-frame cuts (hard edits or fast doorway turns).
  jumps.forEach((d, i) => { if (d < Math.max(32, usual * 4)) return; const a = edgesBySample[i]?.floorLine, b = edgesBySample[i + 1]?.floorLine, depth = Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > 0.12; cut(samples[i + 1].time, depth ? 'depth' : 'scene'); });
  // 2) Voice narration cues ("now entering the kitchen", "next room", etc.).
  let named = false; for (const t of transcriptSegments) if (ENTER.test(t.text)) { if (named || /next|now|moving/i.test(t.text)) cut(t.startSec, 'voice'); named = true; }
  // 3) Closed-doorway / dark-dip transitions (common in real phone walkthroughs).
  if (!cuts.length) {
    for (const dip of findDoorwayDips(samples, end)) {
      if (cuts.length >= 7) break;
      cut(dip.mid, 'doorway', { from: dip.from, to: dip.to });
    }
  }
  // 4) Gradual walkthrough cuts (only when no sharp, voice, or doorway cuts were found):
  //    compare frames ~2s before vs ~2s after each point so smooth walks still split.
  if (!cuts.length && samples.length >= 10 && end >= 8) {
    const dt = Math.max(0.1, (end - samples[0].time) / Math.max(1, samples.length - 1));
    const win = Math.max(2, Math.min(8, Math.round(2 / dt)));
    const wDiff = [];
    for (let i = win; i < samples.length - win; i++) {
      const before = samples[i - win], after = samples[i + win];
      if (!before?.hash || !after?.hash) continue;
      wDiff.push({ i, time: samples[i].time, d: difference(before, after) });
    }
    if (wDiff.length >= 5) {
      const sorted = wDiff.map((x) => x.d).sort((a, b) => a - b);
      const med = sorted[sorted.length >> 1] ?? 0;
      const threshold = Math.max(30, med * 2.0);
      const peaks = wDiff.filter((x, k) => {
        if (x.d < threshold) return false;
        const left = wDiff[k - 1]?.d ?? -1, right = wDiff[k + 1]?.d ?? -1;
        return x.d >= left && x.d >= right;
      }).sort((a, b) => b.d - a.d);
      for (const p of peaks) {
        if (cuts.length >= 7) break;
        const near = cuts.find((c) => Math.abs(c.time - p.time) < Math.max(gap, 4));
        if (!near) cut(p.time, 'walk');
      }
    }
  }
  const corners = edgesBySample.map((e) => e?.verticalCorners?.length).filter(Number.isFinite), busy = corners.length ? corners.filter((n) => n >= 3).length / corners.length : 0, shapeHint = ratio && Math.max(ratio, 1 / ratio) > 2.4 ? 'corridor' : busy > 0.4 ? 'l' : 'rect';
  const ordered = [...cuts].sort((a, b) => a.time - b.time);
  const times = [samples[0].time, ...ordered.map((c) => c.time), end];
  return times.slice(1).map((to, i) => {
    const prevCut = i ? ordered[i - 1] : null, nextCut = ordered[i] ?? null;
    // Trim closed-door frames from the edges of each room segment so room views stay clean.
    const activeFrom = prevCut?.span ? prevCut.span.to : times[i];
    const activeTo = nextCut?.span ? nextCut.span.from : to;
    return { startSec: times[i], endSec: to, activeFrom, activeTo, reasons: prevCut ? [...prevCut.why] : [], shapeHint };
  });
}

// Slices sampled frames into per-room buckets matching segmentWalkthrough() output.
// Excludes dark closed-doorway transition frames when activeFrom/activeTo are set.
export function splitSamplesBySegments(samples, segments, { minSamples = 2, maxRooms = 8 } = {}) {
  if (!samples?.length || !segments?.length) return [];
  const buckets = segments.map((segment, idx) => {
    const isLast = idx === segments.length - 1;
    const lo = Number.isFinite(segment.activeFrom) ? segment.activeFrom : segment.startSec;
    const hi = Number.isFinite(segment.activeTo) ? segment.activeTo : segment.endSec;
    const strictLo = Number.isFinite(segment.activeFrom) && segment.activeFrom > segment.startSec;
    const strictHi = Number.isFinite(segment.activeTo) && segment.activeTo < segment.endSec;
    let list = samples.filter((s) => (strictLo ? s.time > lo : s.time >= lo) && (strictHi ? s.time < hi : isLast ? s.time <= hi : s.time < hi));
    if (list.length < minSamples) {
      list = samples.filter((s) => s.time >= segment.startSec && (isLast ? s.time <= segment.endSec : s.time < segment.endSec));
    }
    return { segment, samples: list };
  });
  if (buckets.length === 1) return buckets;
  const kept = [];
  for (const b of buckets) {
    if (b.samples.length >= minSamples || !kept.length) kept.push(b);
    else {
      // Merge tiny transition sliver into the previous room segment.
      const prev = kept[kept.length - 1];
      prev.samples = [...prev.samples, ...b.samples];
      prev.segment = { ...prev.segment, endSec: b.segment.endSec };
    }
  }
  return kept.slice(0, maxRooms);
}

// Picks evenly spaced representative samples from one room segment (up to maxViews),
// preferring sharper frames inside each sub-window when sharpness scores exist.
export function pickSegmentViews(segmentSamples, maxViews = 8) {
  if (!segmentSamples?.length) return [];
  if (segmentSamples.length <= maxViews) return segmentSamples.slice();
  const out = [];
  const step = segmentSamples.length / maxViews;
  for (let i = 0; i < maxViews; i++) {
    const from = Math.floor(i * step), to = Math.max(from + 1, Math.floor((i + 1) * step));
    const slice = segmentSamples.slice(from, to);
    const best = slice.reduce((a, b) => ((b.quality?.score ?? 0) > (a.quality?.score ?? 0) ? b : a), slice[0]);
    if (best && !out.includes(best)) out.push(best);
  }
  return out;
}

// Infers parent room + connection side (0=front, 1=right, 2=back, 3=left) for each room.
// Uses voice cues when present, and attaches rooms to an earlier hub (like Room 1 / hall)
// when their doorway/edge frames look noticeably closer to that hub than the previous room.
export function inferRoomConnections(buckets, transcriptSegments = []) {
  const usedSides = new Map();
  const minDiff = (listA, listB) => {
    let best = Infinity;
    for (const a of listA) if (a?.hash) for (const b of listB) if (b?.hash) best = Math.min(best, difference(a, b));
    return best;
  };
  return buckets.map(({ segment, samples }, i) => {
    if (i === 0) return { parent: -1, side: 1, offset: 0, passage: false };
    const windowText = transcriptSegments
      .filter((t) => t.startSec >= segment.startSec - 4 && t.startSec <= segment.startSec + 4)
      .map((t) => t.text).join(' ').toLowerCase();
    let parent = i - 1;
    // Compare this room's boundary frames against Room 1 (index 0) vs previous room when hashes exist.
    if (i >= 2 && samples?.length && buckets[0]?.samples?.length) {
      const edge = [...samples.slice(0, 2), ...samples.slice(-2)];
      const toHub = minDiff(edge, buckets[0].samples);
      const toPrev = minDiff(edge, buckets[i - 1].samples ?? []);
      if (Number.isFinite(toHub) && toHub < 32 && toHub < toPrev * 0.85) parent = 0;
    }
    const taken = usedSides.get(parent) ?? new Set();
    if (!usedSides.has(parent)) usedSides.set(parent, taken);
    let side = null;
    if (/\b(upstairs|next floor|second floor|first floor|upper floor)\b/.test(windowText)) side = 4;
    else if (/\b(left|west)\b/.test(windowText)) side = 3;
    else if (/\b(right|east)\b/.test(windowText)) side = 1;
    else if (/\b(front|ahead|forward|north)\b/.test(windowText)) side = 0;
    else if (/\b(back|behind|rear|south)\b/.test(windowText)) side = 2;
    else {
      const preferred = i % 2 === 1 ? 1 : 2;
      side = !taken.has(preferred) ? preferred : ([1, 2, 0, 3].find((c) => !taken.has(c)) ?? preferred);
    }
    if (side < 4) taken.add(side);
    const passage = /\b(open|arch|archway|passage|open kitchen)\b/.test(windowText);
    return { parent, side, offset: 0, passage };
  });
}
// The AI describes a home that is entered from the left edge of the plan. Everywhere else in the app you enter from the bottom, so that
// "on the left" is left on the plan. Turns the connections and openings; sizes stay as they are, because they are given in plan order.
export const enterFromBelow = (rooms) => rooms.map((r) => ({ ...r, side: r.side < 4 ? (r.side + 3) % 4 : r.side, ...(r.tags ? { tags: r.tags.map((t) => ({ ...t, side: (t.side + 3) % 4 })) } : {}), ...(Number.isInteger(r.facing) ? { facing: (r.facing + 3) % 4 } : {}) }));

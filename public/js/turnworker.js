// Runs the slow parts beside the screen: measuring the turns of the camera, and weighing all layouts.
import { turnMeter } from './turning.js';
import { bestPlan, viewsOf } from './bestplan.js';
// Every half second one picture is kept, to find the same view again later (loops.js).
let meter = null, size = null, shots = [], gap = 0.5;
onmessage = ({ data: m }) => {
  try {
    if (m.start) { meter = turnMeter(m.start); size = m.start; gap = m.gap ?? 0.5; } else if (m.grey) { meter.add(m.grey, m.t); if (!shots.length || Math.floor(m.t / gap) > Math.floor(shots.at(-1).t / gap)) shots.push({ t: m.t, grey: m.grey, ...size }); } else if (m.lens) postMessage({ lens: meter.lens() }); else if (m.view) postMessage({ yaw: meter.yaw(m.view), shots }); else if (m.share) postMessage({ views: viewsOf(m.input, m.share) }); else if (m.input) postMessage({ plan: bestPlan(m.input, { views: m.views }) });
  } catch (e) { postMessage({ error: String(e?.message ?? e) }); }
};

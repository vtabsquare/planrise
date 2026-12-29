// Puts what was said while filming a room into its draft. Sizes that were spoken count as given by the user, but are never "verified".
import { normalizeTranscript } from './transcribe.js';
const LIMITS = { width: [1, 30], depth: [1, 30], height: [2.3, 6] };
export function fuseTranscriptWithRoom(roomDraft, transcriptSegments, segmentRange, localAdviceFn) {
  const { startSec = 0, endSec = Infinity } = segmentRange ?? {}; let draft = { ...roomDraft, tags: (roomDraft.tags ?? []).map((t) => ({ ...t })) }, used = 0; const open = [];
  for (const s of normalizeTranscript(transcriptSegments)) {
    if (s.endSec < startSec || s.startSec > endSec) continue; let patch = {}; try { patch = { ...localAdviceFn(s.text, draft).patch }; } catch { /* not understood */ }
    for (const [k, [lo, hi]] of Object.entries(LIMITS)) if (k in patch && !(patch[k] >= lo && patch[k] <= hi)) delete patch[k];
    if (!Object.keys(patch).length) { open.push(s.text); continue; } used++; draft = { ...draft, ...patch, ...(['width', 'depth', 'height'].some((k) => k in patch) ? { manual: true } : {}), checked: false };
  }
  return { draft: used ? draft : roomDraft, used, voiceSummary: open.join('; ').slice(0, 240) };
}

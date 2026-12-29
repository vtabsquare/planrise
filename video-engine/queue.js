// Runs a few AI requests at a time, first come, first served.
export function createQueue({ concurrency = 1, maxQueue = 20 } = {}) {
  const waiting = []; let running = 0;
  const next = () => { while (running < concurrency && waiting.length) { const { fn, ok, no } = waiting.shift(); running++; Promise.resolve().then(fn).then(ok, no).finally(() => { running--; next(); }); } };
  return {
    run: (fn) => new Promise((ok, no) => { if (waiting.length >= maxQueue) return no(Object.assign(new Error('Video analysis queue is busy.'), { status: 429 })); waiting.push({ fn, ok, no }); next(); }),
    stats: () => ({ running, pending: waiting.length, concurrency, maxQueue }),
  };
}

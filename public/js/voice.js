// Speech to text for the chat, with the recogniser that is built into the browser (Chrome, Edge and Safari have one). It is free.
export const canHear = () => Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition);
const WHY = { 'not-allowed': 'The browser may not use the microphone. Allow it with the lock icon in the address bar, then try again.', 'service-not-allowed': 'This browser does not allow speech to text here.', 'audio-capture': 'No microphone was found.', network: 'Speech to text needs an internet connection.', 'language-not-supported': 'This language is not supported.' };

// on: { text(all so far), state(listening), say(problem) }. Returns { listening, start(text before), stop() }.
export function createVoice(on) {
  let ear = null, wanted = false, base = '', sure = '';
  const join = (a, b) => [a.trim(), b.trim()].filter(Boolean).join(' '), off = () => { wanted = false; const e = ear; ear = null; if (e) { e.onend = e.onresult = e.onerror = null; try { e.abort(); } catch { /* it had stopped */ } } on.state(false); };
  function listen() {
    const e = new (window.SpeechRecognition ?? window.webkitSpeechRecognition)(); ear = e; sure = ''; e.lang = /^en\b/i.test(navigator.language) ? navigator.language : 'en-IN'; e.continuous = true; e.interimResults = true;
    e.onresult = (r) => { let done = '', open = ''; for (const v of r.results) if (v.isFinal) done = join(done, v[0].transcript); else open = join(open, v[0].transcript); sure = done; on.text(join(base, join(done, open))); };
    e.onerror = (r) => { if (r.error === 'no-speech' || r.error === 'aborted') return; const why = WHY[r.error] ?? 'Speech to text stopped. Please try again.'; off(); on.say(why); };
    e.onend = () => { if (ear !== e) return; base = join(base, sure); if (wanted) { try { listen(); } catch { off(); } } else off(); }; // browsers stop after a pause; go on until the button is pressed
    e.start();
  }
  return { get listening() { return wanted; }, start(before = '') { if (!canHear() || wanted) return; base = before; wanted = true; try { listen(); on.state(true); } catch { off(); on.say('Speech to text could not start.'); } }, stop: off };
}

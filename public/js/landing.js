// The landing page after signing in: what the app does, which plans work, how AI helps, and four ways to begin.
import { guideHtml } from './guide.js';
const $ = (id) => document.getElementById(id);
const IDEAS = [['3 bedrooms, two floors', 'A 3-bedroom house, 30 x 40 feet, two floors, with parking and a garden'], ['2 bedrooms, one floor', 'A 2-bedroom house, 30 x 45 feet, one floor, with parking'], ['5 bedrooms with a study', 'A 5-bedroom house, three floors, with a garden and a study']];

export function createLanding({ choose, sample, blank, project, carryOn, create, photos }) {
  let on = true, ai = false, busy = false; const under = () => [$('stage'), $('panel'), $('photoPanel')];
  const say = (text) => { $('homeError').textContent = text; if (text) $('homeError').scrollIntoView({ block: 'nearest' }); };
  const label = () => { $('createGo').firstElementChild.textContent = ai ? 'Create with AI' : 'Create home'; };
  $('homeGuide').innerHTML = guideHtml();
  $('homeFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) choose(f); };
  for (const id of ['homeSample', 'homeSketch']) $(id).onclick = () => { say(''); sample($($(id).dataset.from)); };
  $('homeBlank').onclick = blank; $('homePhotos').onclick = () => { say(''); photos(); }; $('homeProject').onclick = () => { say(''); project(); }; $('carryOn').onclick = carryOn;
  document.querySelectorAll('#homeNav a').forEach((a) => { a.onclick = (e) => { e.preventDefault(); if (a.hash === '#about') $('landing').scrollTop = 0; else document.querySelector(a.hash).scrollIntoView(); }; }); // the address stays free for #studio
  $('createIdeas').replaceChildren(...IDEAS.map(([name, text]) => Object.assign(document.createElement('button'), { type: 'button', textContent: name, onclick() { $('createText').value = text; $('createText').focus(); } })));
  $('createText').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('createForm').requestSubmit(); } };
  $('createForm').onsubmit = async (e) => {
    e.preventDefault(); if (busy) return; const text = $('createText').value.trim(); say(''); if (!text) { say('Describe the home first, for example “3 bedrooms, two floors, with parking”.'); return $('createText').focus(); }
    const since = performance.now(), tick = () => { $('createGo').firstElementChild.textContent = `Designing your home, ${Math.round((performance.now() - since) / 1000)} s`; }; busy = $('createGo').disabled = true; tick(); const clock = setInterval(tick, 1000);
    try { const problem = await create(text); if (on && problem) say(problem); } catch (err) { console.error(err); if (on) say('That did not work this time. Please try again.'); } finally { clearInterval(clock); busy = $('createGo').disabled = false; label(); }
  };
  return {
    get on() { return on; }, set on(v) { on = v; }, say,
    setAi(a) { ai = a.on; label(); $('createNote').textContent = ai ? 'Your description goes to Google Gemini. It can take up to a minute.' : 'AI is not connected, so name the rooms, floors and size. The home is made on this device.'; $('aiState').textContent = ai ? 'AI is connected. It uses Google Gemini.' : 'AI is not connected yet. An administrator can add a free Google Gemini key. The app works without it, but only simple requests are understood.'; },
    setFix(can, wanted) { $('homeAiRow').hidden = !can; $('homeAi').checked = wanted; $('homePrivacy').hidden = can && wanted; },
    enter(last) { on = true; document.body.dataset.page = 'home'; for (const e of under()) e.inert = true; say(''); $('carryOn').hidden = !last; if (last) $('carryOn').lastElementChild.textContent = `Continue with ${last.name}`; $('landing').scrollTop = 0; },
    leave() { on = false; document.body.dataset.page = 'studio'; for (const e of under()) e.inert = false; },
  };
}

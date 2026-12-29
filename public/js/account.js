// The account menu, and for administrators the list of people who can sign in.
const $ = (id) => document.getElementById(id);
import { PIECES } from './furnish.js';
let me = null, leaving = null, tell = null, status = null;
export async function call(url, data) {
  let res; try { res = await fetch(url, data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); } catch { throw new Error('The app cannot be reached. Check that it is still running.'); }
  const out = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(out.error ?? 'Something went wrong. Try again.'), { status: res.status });
  return out;
}
export async function startAccount(done, leave, settings) {
  leaving = leave; tell = settings;
  try { status = await call('api/status'); } catch { return done({}); } // a plain file host has no accounts
  done(status); me = status.user; if (!me) return;
  $('openAccount').hidden = false; $('openAccount').textContent = me.name[0].toUpperCase(); $('openAccount').setAttribute('aria-label', `Account: ${me.name}`); $('openAccount').title = me.name;
  $('meName').textContent = $('passwordFor').value = me.name; $('meRole').textContent = me.role === 'admin' ? 'Administrator' : 'Member'; $('openUsers').hidden = $('openMemory').hidden = me.role !== 'admin';
}
const menu = (on) => { $('accountMenu').hidden = !on; $('openAccount').setAttribute('aria-expanded', on); };
$('openAccount').onclick = (e) => { e.stopPropagation(); menu($('accountMenu').hidden); };
document.addEventListener('click', (e) => { if (!e.target.closest('#accountMenu')) menu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('accountMenu').hidden) { menu(false); $('openAccount').focus(); } });
$('signOut').onclick = async () => { try { await leaving?.(); await call('api/logout', {}); } finally { location.replace('./'); } };

$('openPassword').onclick = () => { menu(false); $('passwordForm').reset(); $('passwordFor').value = me.name; $('passwordError').textContent = ''; $('passwordDialog').showModal(); };
$('passwordForm').onsubmit = async (e) => {
  e.preventDefault(); $('passwordError').textContent = '';
  try { await call('api/password', { current: $('currentPassword').value, password: $('newPassword').value }); $('passwordDialog').close(); } catch (err) { $('passwordError').textContent = err.message; }
};

const day = (t) => (t ? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(t)) : 'Never');
function oneTime(name, password) { $('oneTimeText').textContent = `Temporary password for ${name}. It is shown only once, so pass it on now. They choose their own when they sign in.`; $('oneTimeCode').textContent = password; $('copyCode').textContent = 'Copy'; $('oneTime').hidden = false; }
$('copyCode').onclick = async () => { try { await navigator.clipboard.writeText($('oneTimeCode').textContent); $('copyCode').textContent = 'Copied'; } catch { getSelection().selectAllChildren($('oneTimeCode')); } };
async function act(work) { $('usersError').textContent = ''; try { await work(); await list(); } catch (e) { $('usersError').textContent = e.message; } }
async function list() {
  const { users } = await call('api/users');
  $('usersLead').textContent = `Administrator: ${me.name}. ${users.length} ${users.length === 1 ? 'account' : 'accounts'}.`;
  $('users').replaceChildren(...users.map((u) => {
    const row = document.createElement('div'), who = document.createElement('span'), name = document.createElement('strong'), role = document.createElement('small'), state = document.createElement('span'), last = document.createElement('small'), acts = document.createElement('span');
    row.className = 'user'; name.textContent = u.name; role.textContent = `${u.role === 'admin' ? 'Administrator' : 'Member'}${u.id === me.id ? ', you' : ''}`; who.append(name, role);
    state.className = `state ${u.active ? (u.mustChange ? 'wait' : 'ok') : 'off'}`; state.textContent = u.active ? (u.mustChange ? 'Temporary password' : 'Active') : 'Disabled';
    last.textContent = `Last sign-in: ${day(u.lastSignIn)}`;
    if (u.id !== me.id) {
      const reset = document.createElement('button'), off = document.createElement('button'); reset.textContent = 'Reset password'; off.textContent = u.active ? 'Disable' : 'Enable'; off.className = u.active ? 'danger' : '';
      reset.onclick = () => { if (confirm(`Reset the password for ${u.name}? Their current one stops working.`)) act(async () => { oneTime(u.name, (await call('api/users/reset', { id: u.id })).password); }); };
      off.onclick = () => { if (!u.active || confirm(`Disable ${u.name}? They are signed out and cannot sign in until you enable them again.`)) act(() => call('api/users/active', { id: u.id, active: !u.active })); };
      acts.append(reset, off);
    }
    row.append(who, state, last, acts); return row;
  }));
}
$('openUsers').onclick = () => { menu(false); $('oneTime').hidden = true; $('oneTimeCode').textContent = ''; $('users').replaceChildren(); $('usersDialog').showModal(); act(() => {}); };
$('newUser').onsubmit = (e) => { e.preventDefault(); act(async () => { const r = await call('api/users', { name: $('newName').value, role: $('newRole').value }); $('newUser').reset(); oneTime(r.user.name, r.password); }); };

// What the app has learned, and what it may send to the AI. Administrators only.
async function memoryList() {
  const { entries, settings } = await call('api/memory'); status.settings = settings; tell?.(status); $('setAutoFix').checked = settings.autoFix; $('setLearn').checked = settings.learn;
  $('memoryLead').textContent = status.ai ? 'AI is connected.' : 'AI is not connected. Put your Gemini key in the .env file and start the app again. Remembered symbols work without it.';
  $('memoryCount').textContent = entries.length ? `${entries.length} remembered ${entries.length === 1 ? 'symbol' : 'symbols'}` : 'Nothing remembered yet';
  $('memoryList').replaceChildren(...(entries.length ? entries.toReversed().map((e) => {
    const card = document.createElement('div'), im = document.createElement('img'), name = document.createElement('strong'), more = document.createElement('small'), del = document.createElement('button'), what = PIECES[e.value]?.[0] ?? e.value;
    card.className = 'symbol'; im.src = e.image; im.alt = `Drawing of: ${what}`; name.textContent = what; more.textContent = `${e.from === 'ai' ? 'AI fix kept by' : 'Shown by'} ${e.by}, ${day(e.at)}. Used ${e.uses} ${e.uses === 1 ? 'time' : 'times'}.`; del.textContent = 'Delete'; del.className = 'danger'; del.onclick = () => { if (confirm(`Forget this drawing of a ${what.toLowerCase()}? This cannot be undone.`)) memoryAct(() => call('api/memory/remove', { id: e.id })); };
    card.append(im, name, more, del); return card;
  }) : [Object.assign(document.createElement('p'), { className: 'note', textContent: 'Place furniture over a drawing in the 2D plan, or keep an AI fix, and it appears here.' })]));
}
async function memoryAct(work) { $('memoryError').textContent = ''; try { await work(); } catch (e) { $('memoryError').textContent = e.message; } try { await memoryList(); } catch (e) { $('memoryError').textContent = e.message; } }
$('openMemory').onclick = () => { menu(false); $('memoryList').replaceChildren(); $('memoryDialog').showModal(); memoryAct(() => {}); };
$('setAutoFix').onchange = (e) => memoryAct(() => call('api/settings', { autoFix: e.target.checked })); $('setLearn').onchange = (e) => memoryAct(() => call('api/settings', { learn: e.target.checked }));

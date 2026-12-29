// Signs in, signs up or resets a password with a code sent by email, creates the first administrator, or replaces a temporary password.
const $ = (id) => document.getElementById(id);
let mode = 'login', pending = null, resetPending = null;
const storeKey = (k, v) => { try { if (v) sessionStorage.setItem(k, JSON.stringify(v)); else sessionStorage.removeItem(k); } catch { /* no storage */ } };
const keep = (p) => { pending = p; storeKey('planrise-signup', p); };
const keepReset = (p) => { resetPending = p; storeKey('planrise-reset', p); };
const SWAP = {
  login: ['New here?', 'Create an account'],
  signup: ['Already have an account?', 'Sign in'],
  code: ['No email?', 'Send a new code'],
  forgot: ['Remembered it?', 'Sign in'],
  reset: ['No email?', 'Send a new code'],
};
const TEXT = {
  login: ['Welcome back', 'Sign in to open your plans.', 'Password', 'Sign in', ''],
  setup: ['Set up VTAB SpaceWalk', 'Create the administrator account. You can add other people after this.', 'Choose a password', 'Create account', 'Use at least 10 characters. Nobody can read it back, so keep it somewhere safe.'],
  signup: ['Create your account', 'We send a code to your email to check that it is yours.', 'Choose a password', 'Send me the code', 'Use at least 10 characters for the password.'],
  code: ['Check your email', '', '', 'Verify and open SpaceWalk', 'The code works for 10 minutes. If it does not arrive, look in the spam folder.'],
  forgot: ['Reset your password', 'Enter your account email and we will send you a 6-digit code.', '', 'Send reset code', ''],
  reset: ['Create a new password', '', 'New password', 'Reset password', 'Use at least 10 characters. The code works for 10 minutes; check spam if needed.'],
  password: ['Choose your password', 'Your temporary password worked. Replace it with one only you know.', 'Temporary password', 'Save password', 'Use at least 10 characters.'],
};
function show(m) {
  mode = m; const [title, lead, label, go, foot] = TEXT[m];
  const isCode = m === 'code' || m === 'reset';
  $('title').textContent = title; $('lead').textContent = lead; $('passwordLabel').textContent = label; $('go').textContent = go; $('foot').textContent = foot; $('foot').hidden = !foot; $('error').textContent = '';
  $('codeRow').hidden = !isCode && (m !== 'setup' || Boolean($('code').value));
  $('nameRow').hidden = m === 'password' || isCode;
  $('passwordRow').hidden = m === 'code' || m === 'forgot';
  $('againRow').hidden = m !== 'password' && m !== 'signup' && m !== 'reset';
  $('forgotRow').hidden = m !== 'login';
  $('nameLabel').textContent = m === 'signup' || m === 'forgot' ? 'Email' : 'Email or user ID';
  $('name').inputMode = m === 'signup' || m === 'forgot' ? 'email' : 'text';
  $('againLabel').textContent = m === 'signup' || m === 'reset' ? 'Repeat the password' : 'New password';
  $('codeLabel').textContent = isCode ? 'Code from the email' : 'Setup code';
  $('code').inputMode = isCode ? 'numeric' : 'text';
  $('code').autocomplete = isCode ? 'one-time-code' : 'off';
  $('swapRow').hidden = !SWAP[m]; if (SWAP[m]) [$('swapText').textContent, $('swap').textContent] = SWAP[m];
  $('back').hidden = !isCode;
  if (m === 'code') { $('lead').textContent = `We sent a 6-digit code to ${pending.name}.`; $('code').value = ''; }
  if (m === 'reset') { $('lead').textContent = `We sent a 6-digit code to ${resetPending.name}. Enter it and choose your new password.`; $('code').value = ''; $('password').value = ''; $('again').value = ''; }
  $('password').autocomplete = m === 'setup' || m === 'signup' || m === 'reset' ? 'new-password' : 'current-password';
  document.querySelector('label:not([hidden]) input')?.focus();
}
const post = async (url, data) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error ?? 'Something went wrong. Try again.'), { status: res.status }); return res.json();
};
$('show').onclick = () => { const on = $('password').type === 'password'; $('password').type = $('again').type = on ? 'text' : 'password'; $('show').setAttribute('aria-pressed', on); $('show').setAttribute('aria-label', on ? 'Hide password' : 'Show password'); };
$('forgot').onclick = () => show('forgot');
$('signIn').onsubmit = async (e) => {
  e.preventDefault(); const name = $('name').value.trim(), password = $('password').value, code = $('code').value.replace(/\s/g, ''); $('error').textContent = '';
  const bad = mode === 'code' ? !code
    : mode === 'forgot' ? !name
      : mode === 'reset' ? (!code || !password || !$('again').value)
        : (mode !== 'password' && !name) || !password || ((mode === 'password' || mode === 'signup') && !$('again').value);
  if (bad) { $('error').textContent = 'Fill in every box first.'; return; }
  if ((mode === 'signup' || mode === 'reset') && password !== $('again').value) { $('error').textContent = 'The two passwords are not the same.'; return; }
  $('go').disabled = $('swap').disabled = $('forgot').disabled = true;
  try {
    if (mode === 'signup') { const { ticket } = await post('api/signup', { name, password }); keep({ ticket, name }); $('password').value = $('again').value = ''; show('code'); return; }
    if (mode === 'code') { await post('api/signup/code', { ticket: pending.ticket, code }); keep(null); location.replace('./'); return; }
    if (mode === 'forgot') { const { ticket } = await post('api/forgot', { name }); keepReset({ ticket, name }); show('reset'); return; }
    if (mode === 'reset') { await post('api/forgot/reset', { ticket: resetPending.ticket, code, password }); keepReset(null); location.replace('./'); return; }
    if (mode === 'setup') await post('api/setup', { code: $('code').value.trim(), name, password });
    else if (mode === 'password') await post('api/password', { current: password, password: $('again').value });
    else await post('api/login', { name, password });
    const { user } = await (await fetch('api/status')).json();
    if (user?.mustChange) show('password'); else location.replace('./');
  } catch (err) { $('error').textContent = err instanceof TypeError ? 'The app cannot be reached. Check that it is still running.' : err.message; if (mode === 'setup' && /setup code/.test(err.message)) $('codeRow').hidden = false; }
  finally { $('go').disabled = $('swap').disabled = $('forgot').disabled = false; }
};
$('swap').onclick = async () => {
  if (mode !== 'code' && mode !== 'reset') return show(mode === 'login' ? 'signup' : 'login');
  $('error').textContent = ''; $('swap').disabled = true;
  try {
    if (mode === 'code') { await post('api/signup/again', { ticket: pending.ticket }); $('lead').textContent = `We sent a new code to ${pending.name}. The old one no longer works.`; }
    else { await post('api/forgot/again', { ticket: resetPending.ticket }); $('lead').textContent = `We sent a new code to ${resetPending.name}. The old one no longer works.`; }
    $('code').value = ''; $('code').focus();
  } catch (err) { $('error').textContent = err instanceof TypeError ? 'The app cannot be reached. Check that it is still running.' : err.message; }
  finally { $('swap').disabled = false; }
};
$('back').onclick = () => {
  if (mode === 'reset') { const name = resetPending?.name ?? ''; keepReset(null); show('forgot'); $('name').value = name; }
  else { const name = pending?.name ?? ''; keep(null); show('signup'); $('name').value = name; }
};
$('code').value = /^#setup=([0-9a-f]+)$/.exec(location.hash)?.[1] ?? ''; if (location.hash) history.replaceState(null, '', './');
const status = await fetch('api/status').then((r) => r.json()).catch(() => ({}));
try { pending = JSON.parse(sessionStorage.getItem('planrise-signup')); } catch { /* no storage */ }
try { resetPending = JSON.parse(sessionStorage.getItem('planrise-reset')); } catch { /* no storage */ }
// The administrator's own link opens the setup form. Everyone else signs in, or signs up while nobody has an account yet.
show($('code').value ? 'setup' : status.user?.mustChange ? 'password' : resetPending ? 'reset' : pending ? 'code' : status.setup ? 'signup' : 'login');

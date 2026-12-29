// Sends plain emails for server.js: over SMTP, or, where a host blocks SMTP as Render's free plan does, through the owner's
// Google script or Brevo.
// accounts.py does the same for run.py, with the same settings.
import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';
import { askScript } from './cloud.js';

const settings = () => { const e = process.env; return { user: e.MAIL_USER?.trim(), pass: e.MAIL_PASSWORD?.replace(/\s/g, ''), host: e.MAIL_HOST || 'smtp.gmail.com', port: Number(e.MAIL_PORT) || 465, brevo: e.BREVO_API_KEY?.trim(), from: (e.BREVO_API_KEY?.trim() && e.BREVO_EMAIL?.trim()) || e.MAIL_FROM?.trim() || e.MAIL_USER?.trim() }; };
export const mailReady = () => { const s = settings(); return Boolean(process.env.GOOGLE_SCRIPT_URL?.trim()) || Boolean(s.from && s.brevo) || Boolean(s.user && s.pass); };
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);

export async function sendMail({ to, subject, text }) {
  const { user, pass, host, port, from, brevo } = settings(), local = LOCAL.has(host);
  if ([to, from ?? '', subject].some((v) => /[\r\n<>]/.test(v))) throw new Error('Bad mail header.');
  if (process.env.GOOGLE_SCRIPT_URL?.trim()) { await askScript({ do: 'mail', to, subject, text }); return; }
  if (brevo) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': brevo, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ sender: { name: 'SpaceWalk', email: from }, to: [{ email: to }], subject, textContent: text }), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${(await res.text()).slice(0, 200)}`); return;
  }
  let socket, buffer = '', waiting = null, failed = null;
  const stop = (e) => { failed ??= e; waiting?.no(failed); waiting = null; };
  const pump = () => { const m = /^(?:\d{3}-.*\r?\n)*(\d{3})(?: .*)?\r?\n/.exec(buffer); if (m && waiting) { buffer = buffer.slice(m[0].length); const w = waiting; waiting = null; w.ok({ code: Number(m[1]), text: m[0].trim() }); } };
  const listen = (s) => { socket = s; s.setEncoding('utf8'); s.setTimeout(20_000, () => { stop(new Error('The mail server did not answer.')); s.destroy(); }); s.on('data', (d) => { buffer += d; pump(); }); s.on('error', stop); s.on('close', () => stop(new Error('The mail server closed the connection.'))); };
  const reply = async (...good) => { const r = await new Promise((ok, no) => { if (failed) return no(failed); waiting = { ok, no }; pump(); }); if (!good.includes(r.code)) throw Object.assign(new Error(`Mail server: ${r.text.slice(0, 200)}`), { code: r.code }); return r; };
  const say = (line, ...good) => { socket.write(`${line}\r\n`); return reply(...good); };
  try {
    listen(port === 465 && !local ? tls.connect({ host, port, servername: host }) : net.connect({ host, port }));
    await reply(220); await say('EHLO planrise', 250);
    if (port !== 465 && !local) { // never sign in over an open line
      await say('STARTTLS', 220); const plain = socket; for (const e of ['data', 'error', 'close', 'timeout']) plain.removeAllListeners(e);
      buffer = ''; listen(tls.connect({ socket: plain, servername: host })); await say('EHLO planrise', 250);
    }
    await say(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`, 235);
    await say(`MAIL FROM:<${from}>`, 250);
    try { await say(`RCPT TO:<${to}>`, 250, 251); } catch (e) { throw Object.assign(e, { refused: e.code >= 550 && e.code < 560 }); }
    await say('DATA', 354);
    const head = [`From: SpaceWalk <${from}>`, `To: <${to}>`, `Subject: ${subject}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${randomBytes(16).toString('hex')}@${from.split('@')[1] ?? 'planrise'}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64'];
    await say(`${head.join('\r\n')}\r\n\r\n${Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n.`, 250);
    socket.write('QUIT\r\n');
  } finally { socket?.end(); }
}

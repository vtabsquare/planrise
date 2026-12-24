// A stand-in mail server for tests: keeps what it is sent and delivers nothing.
import net from 'node:net';
export async function mailbox(port = 0) {
  const mails = [], refuse = new Set(); let login = null;
  const server = net.createServer((s) => {
    let buf = '', data = null, to = ''; s.write('220 test\r\n'); s.on('error', () => {});
    s.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\r\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) { if (line === '.') { const [head, body] = data.join('\r\n').split('\r\n\r\n'); mails.push({ to, head, subject: /^Subject: (.*)$/m.exec(head)[1].trim(), text: /base64/.test(head) ? Buffer.from(body, 'base64').toString() : body }); data = null; s.write('250 ok\r\n'); } else data.push(line); continue; }
      if (/^EHLO/i.test(line)) s.write('250-test\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n'); else if (/^AUTH PLAIN /.test(line)) { login = Buffer.from(line.slice(11), 'base64').toString(); s.write('235 ok\r\n'); }
      else if (/^RCPT/i.test(line)) { to = /<(.*)>/.exec(line)[1]; s.write(refuse.has(to) ? '550 no such user\r\n' : '250 ok\r\n'); } else if (/^DATA/i.test(line)) { data = []; s.write('354 go\r\n'); } else if (/^QUIT/i.test(line)) s.end('221 bye\r\n'); else s.write('250 ok\r\n'); } });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { port: server.address().port, mails, refuse, get login() { return login; }, close: () => server.close() };
}

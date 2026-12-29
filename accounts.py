"""Accounts, passwords and sign-ins for run.py. accounts.js does the same for server.js, using the same file."""
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import ssl
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from pathlib import Path

HOURS, WINDOW, TRIES, TRIES_PER_IP = 12 * 3600, 15 * 60, 8, 40
# Sign-up: how long a code works, wrong tries per code, and emails per hour to one address, from one visitor and in all.
CODE_LIFE, CODE_TRIES, HOUR, MAILS = 10 * 60, 5, 3600, {"to": 5, "ip": 20, "all": 60}
EMAIL = re.compile(r"[a-z0-9_%+-]+(\.[a-z0-9_%+-]+)*@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}")


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def mail_settings():
    get = lambda name: (os.environ.get(name) or "").strip()
    return get("MAIL_USER"), re.sub(r"\s", "", get("MAIL_PASSWORD")), get("MAIL_HOST") or "smtp.gmail.com", int(get("MAIL_PORT") or 465), (get("BREVO_API_KEY") and get("BREVO_EMAIL")) or get("MAIL_FROM") or get("MAIL_USER")


def mail_ready():
    user, password, _, _, sender = mail_settings()
    return bool((os.environ.get("GOOGLE_SCRIPT_URL") or "").strip()) or bool(sender and os.environ.get("BREVO_API_KEY")) or bool(user and password)


def send_mail(to, subject, text):
    user, password, host, port, sender = mail_settings()
    brevo, script = ((os.environ.get(k) or "").strip() for k in ("BREVO_API_KEY", "GOOGLE_SCRIPT_URL"))
    if script:  # the owner's Google script; its address works like a password, so errors never show it
        try:
            with urllib.request.urlopen(urllib.request.Request(script, json.dumps({"do": "mail", "to": to, "subject": subject, "text": text}).encode(), {"Content-Type": "application/json"}), timeout=40) as reply:
                said = json.loads(reply.read())
        except (OSError, ValueError) as e:
            raise OSError(f"The Google script did not answer properly ({type(e).__name__}).") from None
        if said.get("result") != "OK":
            raise OSError(f"The Google script said: {str(said.get('error'))[:200]}")
        return
    if brevo:  # a web service, for hosts that block SMTP
        body = {"sender": {"name": "SpaceWalk", "email": sender}, "to": [{"email": to}], "subject": subject, "textContent": text}
        try:
            urllib.request.urlopen(urllib.request.Request("https://api.brevo.com/v3/smtp/email", json.dumps(body).encode(), {"api-key": brevo, "Content-Type": "application/json", "Accept": "application/json"}), timeout=20).close()
        except urllib.error.HTTPError as e:
            raise OSError(f"Brevo answered {e.code}: {e.read(300).decode('utf-8', 'replace')}") from None
        return
    local = host in ("127.0.0.1", "localhost", "::1")
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = f"SpaceWalk <{sender}>", to, subject
    message["Date"], message["Message-ID"] = formatdate(), make_msgid(domain=sender.split("@")[-1])
    message.set_content(text)
    secure = ssl.create_default_context()
    with smtplib.SMTP_SSL(host, port, timeout=20, context=secure) if port == 465 and not local else smtplib.SMTP(host, port, timeout=20) as server:
        if port != 465 and not local:  # never sign in over an open line
            server.starttls(context=secure)
        server.login(user, password)
        server.send_message(message, sender, [to])


def make_hash(password, salt):
    return hashlib.scrypt(unicodedata.normalize("NFKC", password).encode("utf-8", "surrogatepass"), salt=bytes.fromhex(salt), n=32768, r=8, p=3, maxmem=128 * 1024 * 1024, dklen=32).hex()


def temporary():
    letters = "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(12))
    return "-".join(letters[i:i + 4] for i in (0, 4, 8))


def now_text():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def show(u):
    return {k: u[k] for k in ("id", "name", "role", "active", "mustChange", "lastSignIn")}


def clean_name(value):
    name = value.strip().lower() if isinstance(value, str) else ""
    if not re.fullmatch(r"[a-z0-9._%+@-]{3,80}", name):
        raise Problem(400, "Use an email address or a user ID of 3 or more letters and numbers, with no spaces.")
    return name


def check_password(value, name):
    if not isinstance(value, str) or not 10 <= len(value) <= 200:
        raise Problem(400, "Use a password of at least 10 characters.")
    if value.lower() == name:
        raise Problem(400, "The password cannot be the same as the user ID.")


def admin(me):
    if me["role"] != "admin":
        raise Problem(403, "Only an administrator can do that.")


class Accounts:
    """Kept in data/users.json. database.py has the same with the online database, by replacing the helpers below."""
    LIFE = HOURS

    def __init__(self, folder, load=True):
        self.file = Path(folder) / "users.json"
        self.users = json.loads(self.file.read_text(encoding="utf-8"))["users"] if load and self.file.is_file() else []
        self.sessions, self.misses, self.waiting, self.mails, self.lock = {}, {}, {}, {}, threading.RLock()
        self.setup_code = secrets.token_hex(9)
        # The owner of this address becomes administrator by signing up like anyone else.
        self.owner = (os.environ.get("ADMIN_EMAIL") or "").strip().lower()
        for user in self.users:
            if self.owner and user["name"] == self.owner and user["role"] != "admin":
                user["role"] = "admin"
                self._store()

    @property
    def needs_setup(self):
        return not self.users

    @property
    def needs_admin(self):
        return not any(u["role"] == "admin" for u in self.users)

    def look(self):
        pass

    # Helpers
    def _store(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        new = self.file.with_name("users.json.new")
        new.write_text(json.dumps({"users": self.users}, indent=2), encoding="utf-8")
        try:
            os.chmod(new, 0o600)
        except OSError:
            pass
        os.replace(new, self.file)

    def _find(self, **by):
        (key, value), = by.items()
        return next((u for u in self.users if u[key] == value), None)

    def _all(self):
        return self.users

    def _add(self, user, taken):
        with self.lock:
            if self._find(name=user["name"]):
                raise Problem(409, taken)
            self.users.append(user)
            self._store()

    def _change(self, user, **fields):
        with self.lock:
            user.update(fields)
            self._store()

    def _by_id(self, user_id):
        user = self._find(id=user_id) if isinstance(user_id, str) else None
        if not user:
            raise Problem(404, "That account no longer exists.")
        return user

    def _sign_out_all(self, user_id):
        with self.lock:
            self.sessions = {t: s for t, s in self.sessions.items() if s[0] != user_id}

    def _start(self, user, keep=True):
        now, token = time.time(), secrets.token_hex(32)
        if keep:
            with self.lock:
                self.sessions = {t: s for t, s in self.sessions.items() if s[1] > now}
                self.sessions[token] = (user["id"], now + self.LIFE)
        return token

    # Sign-ups that wait for their code
    def _wait_room(self):
        with self.lock:
            self.waiting = {t: w for t, w in self.waiting.items() if w["gone"] > time.time()}
            return len(self.waiting) < 1000

    def _wait_add(self, ticket, wait):
        with self.lock:
            self.waiting[ticket] = wait

    def _wait_get(self, ticket):
        return self.waiting.get(ticket)

    def _wait_renew(self, ticket, wait):
        pass

    def _wait_count(self, ticket, wait):
        with self.lock:
            wait["tries"] += 1
            return wait["tries"] <= CODE_TRIES

    def _wait_take(self, ticket):
        with self.lock:
            return self.waiting.pop(ticket, None) is not None

    def _recent(self, key):
        return [t for t in self.misses.get(key, []) if time.time() - t < WINDOW]

    def _guard(self, ip, name):
        with self.lock:
            if len(self._recent(f"{ip} {name}")) >= TRIES or len(self._recent(ip)) >= TRIES_PER_IP:
                raise Problem(429, "Too many attempts. Wait 15 minutes, then try again.")

    def _miss(self, ip, name):
        with self.lock:
            if len(self.misses) > 5000:
                self.misses.clear()
            for key in (f"{ip} {name}", ip):
                self.misses[key] = self._recent(key) + [time.time()]

    @staticmethod
    def _secret(password, must_change):
        salt = secrets.token_hex(16)
        return {"salt": salt, "hash": make_hash(password, salt), "mustChange": must_change}

    @staticmethod
    def _matches(user, password):
        made = make_hash(password[:200] if isinstance(password, str) else "", user["salt"] if user else "00" * 16)
        return bool(user) and hmac.compare_digest(made, user["hash"])

    def who(self, token):
        with self.lock:
            session = self.sessions.get(token)
            user = self._find(id=session[0]) if session and session[1] > time.time() else None
            return show(user) if user and user["active"] else None

    def setup(self, ip, data):
        self.look()
        if not self.needs_admin:
            raise Problem(409, "This app is already set up. Sign in instead.")
        self._guard(ip, "setup")
        if data.get("code") != self.setup_code:
            self._miss(ip, "setup")
            raise Problem(403, "That setup code is not right. It is shown in the window where the app was started.")
        name = clean_name(data.get("name"))
        check_password(data.get("password"), name)
        user = {"id": secrets.token_hex(8), "name": name, "role": "admin", "active": True, "lastSignIn": now_text(), **self._secret(data["password"], False)}
        with self.lock:
            self.look()
            if not self.needs_admin:
                raise Problem(409, "This app is already set up. Sign in instead.")
            self._add(user, "There is already an account with that user ID.")
        return self._start(user)

    def sign_in(self, ip, data):
        name = data["name"].strip().lower()[:80] if isinstance(data.get("name"), str) else ""
        self._guard(ip, name)
        user = self._find(name=name)
        ok = self._matches(user, data.get("password"))
        if not ok or not user["active"]:
            self._miss(ip, name)
            raise Problem(401, "That user ID or password is not right.")
        with self.lock:
            self.misses.pop(f"{ip} {name}", None)
        self._change(user, lastSignIn=now_text())
        return self._start(user)

    # Sign-up. The account is only made once the code from the email is typed in. Until then nothing is stored.
    @staticmethod
    def _code_hash(ticket, code):
        return hashlib.sha256(f"{ticket} {code}".encode("utf-8", "surrogatepass")).hexdigest()

    def _send_code(self, ip, ticket, wait):
        """An address that already has an account gets a note instead, so that the page never tells who has one."""
        now, name = time.time(), wait["name"]
        keys = {f"to {name}": MAILS["to"], f"ip {ip}": MAILS["ip"], "all": MAILS["all"]}
        with self.lock:
            self.mails = {k: kept for k, v in self.mails.items() if (kept := [t for t in v if now - t < HOUR])}
            if any(len(self.mails.get(k, [])) >= most for k, most in keys.items()):
                raise Problem(429, "Too many codes were sent. Wait an hour, then try again.")
            for k in keys:
                self.mails.setdefault(k, []).append(now)
        code, taken = f"{secrets.randbelow(1_000_000):06d}", bool(self._find(name=name))
        wait.update(code=None if taken else self._code_hash(ticket, code), until=now + CODE_LIFE, tries=0)
        if taken:
            mail = ("You already have a SpaceWalk account", "Someone, probably you, tried to sign up for SpaceWalk with this email address.\n\nThere is already an account for it, so just sign in. If you forgot the password, ask your administrator for a new one.\n\nIf this was not you, you can ignore this email.\n")
        else:
            mail = (f"{code} is your SpaceWalk code", f"Your SpaceWalk sign-up code is {code}\n\nType it on the sign-up page within 10 minutes. Never give it to anyone else.\n\nIf you did not sign up, you can ignore this email.\n")
        try:
            send_mail(name, *mail)
        except smtplib.SMTPRecipientsRefused as e:
            print("Email was refused:", next((r[0] for r in e.recipients.values()), ""), file=sys.stderr)
            if any(550 <= r[0] < 560 for r in e.recipients.values()):
                raise Problem(400, "That email address was refused. Check that it is written correctly.")
            raise Problem(502, "The code could not be sent. Try again later, or tell your administrator.")
        except (OSError, smtplib.SMTPException) as e:
            print(f"Email could not be sent: {type(e).__name__}: {e}", file=sys.stderr)
            raise Problem(502, "The code could not be sent. Try again later, or tell your administrator.")

    def _waiting(self, ticket):
        wait = self._wait_get(ticket) if isinstance(ticket, str) else None
        if not wait or wait["gone"] < time.time():
            raise Problem(410, "This sign-up has expired. Start again.")
        return wait

    def sign_up(self, ip, data):
        if not mail_ready():
            raise Problem(503, "Sign-up is not ready yet: email is not set up on this server. Ask your administrator.")
        name = data["name"].strip().lower() if isinstance(data.get("name"), str) else ""
        if len(name) > 80 or not EMAIL.fullmatch(name):
            raise Problem(400, "Enter a full email address, such as name@example.com.")
        check_password(data.get("password"), name)
        if not self._wait_room():
            raise Problem(503, "Too many people are signing up right now. Try again later.")
        ticket, wait = secrets.token_hex(24), {"name": name, "gone": time.time() + HOUR, "secret": self._secret(data["password"], False)}
        self._send_code(ip, ticket, wait)
        self._wait_add(ticket, wait)
        return {"ticket": ticket}

    def send_again(self, ip, data):
        wait = self._waiting(data.get("ticket"))
        self._send_code(ip, data["ticket"], wait)
        self._wait_renew(data["ticket"], wait)
        return {}

    def confirm(self, data):
        ticket, code = data.get("ticket"), data.get("code")
        wait = self._waiting(ticket)
        if wait["until"] < time.time() or wait["tries"] >= CODE_TRIES or not self._wait_count(ticket, wait):
            raise Problem(410, "That code no longer works. Send a new one.")
        if not wait["code"] or not isinstance(code, str) or not hmac.compare_digest(wait["code"], self._code_hash(ticket, code)):
            raise Problem(403, "That code is not right, and it no longer works. Send a new one." if wait["tries"] >= CODE_TRIES else "That code is not right. Check the newest email.")
        if not self._wait_take(ticket):
            raise Problem(410, "This sign-up has expired. Start again.")
        user = {"id": secrets.token_hex(8), "name": wait["name"], "role": "admin" if wait["name"] == self.owner else "member", "active": True, "lastSignIn": now_text(), **wait["secret"]}
        self._add(user, "There is already an account with that email address. Sign in instead.")
        return self._start(user)

    def sign_out(self, token):
        with self.lock:
            self.sessions.pop(token, None)

    def change_password(self, ip, me, data):
        user = self._by_id(me["id"])
        self._guard(ip, user["name"])
        if not self._matches(user, data.get("current")):
            self._miss(ip, user["name"])
            raise Problem(403, "Your current password is not right.")
        check_password(data.get("password"), user["name"])
        if data["password"] == data["current"]:
            raise Problem(400, "Choose a password that is different from the current one.")
        secret = self._secret(data["password"], False)
        self._change(user, **secret)
        self._sign_out_all(user["id"])
        return self._start(user)

    def list(self, me):
        admin(me)
        return [show(u) for u in self._all()]

    def create(self, me, data):
        admin(me)
        name, password = clean_name(data.get("name")), temporary()
        user = {"id": secrets.token_hex(8), "name": name, "role": "admin" if data.get("role") == "admin" else "member", "active": True, "lastSignIn": None, **self._secret(password, True)}
        self._add(user, "There is already an account with that user ID.")
        return {"user": show(user), "password": password}

    def reset(self, me, data):
        admin(me)
        if data.get("id") == me["id"]:
            raise Problem(400, "Use Change password for your own account.")
        user, password = self._by_id(data.get("id")), temporary()
        secret = self._secret(password, True)
        self._change(user, **secret)
        self._sign_out_all(user["id"])
        return {"user": show(user), "password": password}

    def set_active(self, me, data):
        admin(me)
        if data.get("id") == me["id"]:
            raise Problem(400, "You cannot disable your own account.")
        user = self._by_id(data.get("id"))
        self._change(user, active=data.get("active") is True)
        if not user["active"]:
            self._sign_out_all(user["id"])
        return {"user": show(user)}

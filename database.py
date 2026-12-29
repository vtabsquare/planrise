"""The online database (Supabase) for run.py; database.js does the same for server.js. With it, accounts, sign-ins, learned symbols
and homes are the same on every device and every server. The tables are made by supabase/setup.sql. Only the server has the key."""
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from accounts import Accounts, Problem, show
from memory import Memory

TABLES = ("app_users", "app_sessions", "app_signups", "app_projects", "app_symbols", "app_settings")
COLUMNS = {"id": "id", "name": "name", "role": "role", "active": "active", "mustChange": "must_change", "salt": "password_salt", "hash": "password_hash", "lastSignIn": "last_sign_in"}
FRESH = 30  # seconds for which a sign-in or a symbol is not looked up again
KEEP = 10  # homes of each user
FULL = "return=representation"
UUID = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")


class Taken(Problem):
    pass


class Trouble(Problem):
    def __init__(self, message, why, code=None):
        super().__init__(503, message)
        self.why, self.code = why, code


def env(*names):
    return next((v for n in names if (v := (os.environ.get(n) or "").strip())), "")


def key():
    return env("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY")


def address():
    """Also takes the address of the project's dashboard page."""
    text = env("SUPABASE_URL")
    found = re.search(r"supabase\.com/dashboard/project/([a-z0-9]+)", text)
    return f"https://{found[1]}.supabase.co" if found else re.sub(r"/rest/v1$", "", text.rstrip("/"))


def database_set():
    return bool(env("SUPABASE_URL") or key())


def ask(method, table, query=None, body=None, prefer="return=minimal"):
    """One request. `query` holds filters such as {"id": "eq.5"}. Errors never contain the key."""
    url, k = f"{address()}/rest/v1/{table}?{urllib.parse.urlencode(query or {})}", key()
    headers = {"apikey": k, "User-Agent": "spacewalk-server", "Prefer": prefer}
    if k.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {k}"
    if body is not None:
        headers["Content-Type"] = "application/json"
    for turn in (1, 2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, None if body is None else json.dumps(body).encode(), headers, method=method), timeout=15) as reply:
                text = reply.read()
            return json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            try:
                said = json.loads(e.read())
            except ValueError:
                said = {}
            said = said if isinstance(said, dict) else {}
            if e.code == 409 and said.get("code") == "23505":
                raise Taken(409, "That is already there.") from None
            print("Database error", method, table, e.code, said.get("code") or "", str(said.get("message") or "")[:200], file=sys.stderr)
            raise Trouble("The online database gave an error. Try again in a minute.", e.code, said.get("code")) from None
        except (OSError, ValueError) as e:
            if method == "GET" and turn == 1:
                continue
            print("The database could not be reached:", type(e).__name__, file=sys.stderr)
            raise Trouble("The online database could not be reached. Try again in a minute.", "away") from None


def sha(text):
    return hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()


def iso(t=None):
    return datetime.fromtimestamp(time.time() if t is None else t, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def seconds(text):
    # Python 3.9 reads only 3 or 6 digits after the point, and the database leaves out zeros at the end.
    text = re.sub(r"\.(\d{1,6})", lambda m: "." + m[1].ljust(6, "0"), text.replace("Z", "+00:00"))
    return datetime.fromisoformat(text).timestamp()


def any_of(ids):
    return f"in.({','.join(ids)})"


def to_row(user):
    return {COLUMNS[k]: v for k, v in user.items() if k in COLUMNS}


def to_user(row):
    return {k: row[c] for k, c in COLUMNS.items()}


def check():
    """Stops the start with plain words if something is not set up: guessing would split people over two places."""
    def no(message):
        sys.exit(f"SpaceWalk did not start, because the Supabase database is not ready.\n{message}")
    if not re.fullmatch(r"https://[^/]+|http://(127\.0\.0\.1|localhost)(:\d+)?", address()):
        no("SUPABASE_URL must be the Project URL, such as https://abcdefgh.supabase.co.")
    if not key():
        no("SUPABASE_SECRET_KEY is empty. Copy the secret key from Settings > API Keys in Supabase.")
    if key().startswith("sb_publishable_"):
        no("SUPABASE_SECRET_KEY holds the publishable key. Copy the secret key instead; it starts with sb_secret_.")
    for table in TABLES:
        try:
            ask("GET", table, {"select": "*", "limit": 1})
        except Trouble as e:
            if e.why == "away":
                no("It could not be reached. Check SUPABASE_URL and the internet connection. A free project that was not used for a week is paused: open it in Supabase and restore it.")
            if e.code == "42501":
                no("This key may not open the tables. Use the secret key, which starts with sb_secret_, and run supabase/setup.sql.")
            if e.why in (401, 403):
                no("Supabase did not accept SUPABASE_SECRET_KEY. Copy it again from Settings > API Keys.")
            if e.why == 404:
                no(f"The table {table} is missing. Run supabase/setup.sql in the SQL Editor of Supabase.")
            no(f"It answered with error {e.why}.")


class OnlineAccounts(Accounts):
    """The same rules as in accounts.py, with everything kept in the database."""
    def __init__(self, folder):
        super().__init__(folder, load=False)
        self.empty = self.no_admin = True
        self.seen, self.locks, self.guard = {}, {}, threading.Lock()
        owner = self._find(name=self.owner) if self.owner else None
        if owner and owner["role"] != "admin":
            self._change(owner, role="admin")
        self.look()

    needs_setup = property(lambda self: self.empty)
    needs_admin = property(lambda self: self.no_admin)

    def look(self):  # another server may have made the first account
        if self.empty or self.no_admin:
            self.empty = not ask("GET", "app_users", {"select": "id", "limit": 1})
            self.no_admin = self.empty or not ask("GET", "app_users", {"select": "id", "limit": 1, "role": "eq.admin"})

    def _find(self, **by):
        (column, value), = by.items()
        rows = ask("GET", "app_users", {column: f"eq.{value}", "limit": 1})
        return to_user(rows[0]) if rows else None

    def _all(self):
        users = []
        while True:
            rows = ask("GET", "app_users", {"order": "created_at,id", "limit": 500, "offset": len(users)})
            users += map(to_user, rows)
            if len(rows) < 500:
                return users

    def _add(self, user, taken):
        try:
            ask("POST", "app_users", None, to_row(user))
        except Taken:
            raise Problem(409, taken) from None
        self.empty, self.no_admin = False, self.no_admin and user["role"] != "admin"

    def _change(self, user, **fields):
        if not ask("PATCH", "app_users", {"id": f"eq.{user['id']}", "select": "id"}, to_row(fields), FULL):
            raise Problem(404, "That account no longer exists.")
        self.seen = {}
        user.update(fields)

    def _start(self, user):
        token = super()._start(user, keep=False)
        try:
            ask("DELETE", "app_sessions", {"expires_at": f"lt.{iso()}"})
        except Problem:
            pass  # old rows can wait
        ask("POST", "app_sessions", None, {"token_hash": sha(token), "user_id": user["id"], "expires_at": iso(time.time() + self.LIFE)})
        return token

    def who(self, token):
        if not token:
            return None
        with self.guard:  # a page asks for many files at once: they share one look at the database
            if len(self.locks) > 2000:
                self.locks = {}
            lock = self.locks.setdefault(token, threading.Lock())
        with lock:
            was = self.seen.get(token)
            if was and time.time() - was[0] < FRESH:
                user = was[1]
            else:
                rows = ask("GET", "app_sessions", {"token_hash": f"eq.{sha(token)}", "expires_at": f"gt.{iso()}", "limit": 1})
                user = self._find(id=rows[0]["user_id"]) if rows else None
                if len(self.seen) > 2000:
                    self.seen = {}
                self.seen[token] = (time.time(), user)
        return show(user) if user and user["active"] else None

    def sign_out(self, token):
        if token:
            self.seen.pop(token, None)
            ask("DELETE", "app_sessions", {"token_hash": f"eq.{sha(token)}"})

    def _sign_out_all(self, user_id):
        self.seen = {}
        ask("DELETE", "app_sessions", {"user_id": f"eq.{user_id}"})

    # Sign-ups that wait for their code
    def _wait_room(self):
        ask("DELETE", "app_signups", {"expires_at": f"lt.{iso()}"})
        return len(ask("GET", "app_signups", {"select": "ticket_hash", "limit": 1000})) < 1000

    def _wait_add(self, ticket, w):
        ask("POST", "app_signups", None, {"ticket_hash": sha(ticket), "name": w["name"], "password_salt": w["secret"]["salt"], "password_hash": w["secret"]["hash"],
                                          "code_hash": w["code"], "tries": w["tries"], "code_expires_at": iso(w["until"]), "expires_at": iso(w["gone"])})

    def _wait_get(self, ticket):
        rows = ask("GET", "app_signups", {"ticket_hash": f"eq.{sha(ticket)}", "limit": 1})
        if not rows:
            return None
        r = rows[0]
        return {"name": r["name"], "secret": {"salt": r["password_salt"], "hash": r["password_hash"], "mustChange": False}, "code": r["code_hash"], "tries": r["tries"],
                "until": seconds(r["code_expires_at"]), "gone": seconds(r["expires_at"])}

    def _wait_renew(self, ticket, w):
        ask("PATCH", "app_signups", {"ticket_hash": f"eq.{sha(ticket)}"}, {"code_hash": w["code"], "tries": 0, "code_expires_at": iso(w["until"])})

    def _wait_count(self, ticket, w):
        """Counts one try. False if another try came first, so that nobody gets more tries by asking many times at once."""
        rows = ask("PATCH", "app_signups", {"ticket_hash": f"eq.{sha(ticket)}", "tries": f"eq.{w['tries']}", "select": "tries"}, {"tries": w["tries"] + 1}, FULL)
        w["tries"] += 1
        return bool(rows)

    def _wait_take(self, ticket):
        return bool(ask("DELETE", "app_signups", {"ticket_hash": f"eq.{sha(ticket)}", "select": "ticket_hash"}, None, FULL))


class OnlineMemory(Memory):
    """The list in `data` is only a copy, read again when it gets old."""
    def __init__(self, folder):
        super().__init__(folder, load=False)
        self.read = 0

    def fresh(self, now=False):
        with self.lock:
            if not now and time.time() - self.read < FRESH:
                return
            rows, chosen = ask("GET", "app_symbols", {"order": "created_at,id", "limit": 1000}), ask("GET", "app_settings", {"limit": 1})
            self.data = {"entries": [{"id": r["id"], "image": r["image"], "value": r["value"], "w": r["width_m"], "d": r["depth_m"], "from": r["source"], "by": r["added_by"], "at": r["created_at"], "uses": r["uses"]} for r in rows],
                         "settings": {"autoFix": chosen[0]["auto_fix"], "learn": chosen[0]["learn"]} if chosen else {}}
            self.read = time.time()

    def save(self, how, what):
        try:
            if how == "add":
                ask("POST", "app_symbols", None, {"id": what["id"], "image": what["image"], "value": what["value"], "width_m": what["w"], "depth_m": what["d"], "source": what["from"], "added_by": what["by"], "uses": what["uses"], "created_at": what["at"]})
            elif how == "edit":
                ask("PATCH", "app_symbols", {"id": f"eq.{what['id']}"}, {"value": what["value"], "width_m": what["w"], "depth_m": what["d"]})
            elif how == "drop":
                ask("DELETE", "app_symbols", {"id": f"eq.{what}"})
            elif how == "uses":
                for n in {e["uses"] for e in what}:
                    ask("PATCH", "app_symbols", {"id": any_of([e["id"] for e in what if e["uses"] == n])}, {"uses": n})
            else:
                ask("POST", "app_settings", {"on_conflict": "id"}, {"id": True, "auto_fix": what.get("autoFix") is not False, "learn": what.get("learn") is not False, "updated_at": iso()}, "resolution=merge-duplicates,return=minimal")
        except Taken:
            self.fresh(True)  # another server learned the same symbol a moment ago
        except Problem:
            self.read = 0
            raise


class Homes:
    """The homes of each user. The newest one opens when they sign in on another device; the ten newest are kept."""
    def open(self, me, have=None, previous=False):
        mine = {"user_id": f"eq.{me['id']}"}
        rows = ask("GET", "app_projects", {**mine, "order": "updated_at.desc,id", "select": "id,updated_at", "limit": 2})
        if len(rows) <= previous:
            return {"home": None}
        row, more = rows[previous], len(rows) > 1
        if not previous and have == row["updated_at"]:
            return {"same": True, "more": more}
        rows = ask("GET", "app_projects", {**mine, "id": f"eq.{row['id']}", "limit": 1})
        return {"home": {"id": rows[0]["id"], "at": rows[0]["updated_at"], "data": rows[0]["data"]} if rows else None, "more": more}

    def save(self, me, b):
        """`was` is the time of the version the change was made on. If another device saved since then, nothing is overwritten."""
        id_, was, name, data = b.get("id"), b.get("was"), b.get("name"), b.get("data")
        floors = data.get("floors") if isinstance(data, dict) else None
        if not isinstance(id_, str) or not UUID.fullmatch(id_) or not floors or data.get("app") != "plan-walk" or not isinstance(floors, list) or len(floors) > 12:
            raise Problem(400, "Bad request.")
        row = {"name": (name.strip()[:60] if isinstance(name, str) else "") or "My home", "data": data, "updated_at": iso()}
        mine = {"user_id": f"eq.{me['id']}"}
        if isinstance(was, str) and was:
            done = ask("PATCH", "app_projects", {**mine, "id": f"eq.{id_}", "updated_at": f"eq.{was}", "select": "updated_at"}, row, FULL)
            if done:
                return {"at": done[0]["updated_at"]}
        try:
            made = ask("POST", "app_projects", {"select": "updated_at"}, {"id": id_, "user_id": me["id"], **row}, FULL)
        except Taken:
            raise Problem(409, "This home was changed on another device.") from None
        old = ask("GET", "app_projects", {**mine, "order": "updated_at.desc,id", "select": "id", "offset": KEEP, "limit": 50})
        if old:
            ask("DELETE", "app_projects", {**mine, "id": any_of([r["id"] for r in old])})
        return {"at": made[0]["updated_at"]}


def move_in(folder, memory):
    """Accounts and symbols this server had before move into the database once. What is there already is never changed."""
    folder = Path(folder)

    def read(name):
        if not (folder / name).is_file():
            return None
        try:
            return json.loads((folder / name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            print(f"{name} could not be read, so it was not moved.", file=sys.stderr)

    def done(name):
        os.replace(folder / name, folder / name.replace(".json", "-moved.json"))
    data = read("users.json")
    if data:
        good = [u for u in data["users"] if re.fullmatch(r"[a-z0-9._%+@-]{3,80}", u["name"]) and re.fullmatch(r"[0-9a-f]{32}", u["salt"]) and re.fullmatch(r"[0-9a-f]{64}", u["hash"])]
        rows = [to_row({"lastSignIn": None, **u, "role": "admin" if u["role"] == "admin" else "member", "active": u["active"] is not False, "mustChange": u["mustChange"] is True}) for u in good]
        if rows:
            ask("POST", "app_users", {"on_conflict": "name"}, rows, "resolution=ignore-duplicates,return=minimal")
        done("users.json")
        print(f"{len(rows)} {'account' if len(rows) == 1 else 'accounts'} from this computer moved into Supabase.")
    data = read("memory.json")
    if data and isinstance(data.get("entries"), list):
        for e in data["entries"]:
            try:
                memory.save("add", e)
            except Trouble as x:  # one that is damaged is left out
                if x.why == "away":
                    raise
        if data.get("settings"):
            memory.save("settings", data["settings"])
        done("memory.json")


def open_database(folder):
    check()
    memory = OnlineMemory(folder)
    move_in(folder, memory)
    return OnlineAccounts(folder), memory, Homes()

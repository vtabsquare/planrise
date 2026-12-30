"""Starts SpaceWalk and opens it in the browser:  py run.py

Needs only Python 3.9 or newer: no Node and no packages.
Options: --port 8000, --no-browser, --test-email you@example.com (sends a test and stops)
"""
import argparse
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from accounts import Accounts, Problem, mail_ready, send_mail
from database import database_set, open_database
from memory import Memory
from video_engine import VideoEngine

HERE = Path(__file__).resolve().parent
PUBLIC = HERE / "public"
MAX_BODY = 16 * 1024 * 1024  # the sound of a ten minute video
PER_HOUR = {"read": 20, "fix": 30, "chat": 60, "photos": 30, "layout": 30, "rooms": 60, "step": 120, "scan": 20, "listen": 20, "look": 40}
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
# Set here because Windows can report the wrong type for .js, which stops the page loading.
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json"}


OPEN = {"login.html", "style.css", "spacewalk-ui.css", "js/login.js", "js/theme.js", "img/login.jpg", "img/vtab-crest.png", "img/logo.svg"}  # all a visitor sees before signing in
accounts = memory = video_engine = homes = None  # set by open_accounts once .env has been read


def open_accounts(folder=None):
    global accounts, memory, video_engine, homes
    folder = folder or os.environ.get("DATA_DIR") or HERE / "data"
    # With SUPABASE_URL set, accounts, sign-ins, symbols and homes are kept in Supabase, the same for every device and server.
    accounts, memory, homes = open_database(folder) if database_set() else (Accounts(folder), Memory(folder), None)
    video_engine = VideoEngine(folder, extract_text)
    return accounts


def load_env(path=HERE / ".env"):
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        name, eq, value = line.strip().partition("=")
        if eq and not name.startswith("#"):
            os.environ.setdefault(name.strip(), value.strip().strip("\"'"))


def engine_status():
    """The video engine is off unless VIDEO_ENGINE=on."""
    on = os.environ.get("VIDEO_ENGINE") == "on"
    try:
        least = float(os.environ.get("VIDEO_CONFIDENCE_THRESHOLD") or 0.8)
    except ValueError:
        least = 0.8
    return {"videoEngine": on, **({"videoThreshold": least if 0 < least <= 1 else 0.8} if on else {})}


def extract_text(reply):
    if isinstance(reply.get("output_text"), str):
        return reply["output_text"]
    text = ""
    for step in reply.get("steps") or reply.get("outputs") or []:
        if step.get("type") in (None, "model_output", "text"):
            text += "".join(part.get("text") or "" for part in step.get("content") or [step])
    return text


def ask(task, parts, vote=0):
    shared = json.loads((HERE / "ai-request.json").read_text(encoding="utf-8"))
    shared = shared if task == "read" else shared[task]
    # How hard the AI thinks before it answers. Its own default is high, which can take minutes.
    thinking = os.environ.get("GEMINI_THINKING")
    thinking = thinking if thinking in ("low", "medium", "high") else shared.get("thinking", "low")
    # A task can name more models. Each of them has its own free limit, and none of them may use up the time of the others.
    more, each = shared.get("models"), 60
    seconds = int(os.environ.get("GEMINI_SECONDS") or 0) or 90
    seconds = max(seconds, 170) if more else seconds
    # Free models are often busy or used up for the day; then the next one is asked.
    backup = os.environ.get("GEMINI_BACKUP", "gemini-3.8-flash,gemini-3.5-flash-lite").split(",")
    models = dict.fromkeys([os.environ.get("GEMINI_MODEL") or "gemini-helium", *(m.strip() for m in backup if m.strip())])
    models = list(models)
    if more:
        models = list(dict.fromkeys([*models[:-1], *more, *models[-1:]]))
    # Where it matters most, a model that was only busy is asked a second time.
    again, busy, asked = shared.get("again"), set(), set()
    end, codes, late = time.monotonic() + seconds, [], Problem(504, f"The AI did not answer within {seconds} seconds.")
    # The weakest models (`last`) come after that.
    last = shared.get("last", [])
    good = [m for m in models if m not in last]
    # With the same seed, the same model gives the same answer to the same video. Other votes get another seed.
    fixed = {} if shared.get("seed") is None else {"seed": shared["seed"] + vote}
    order = [*good, *(good if again else []), *last, *(last if again else [])]
    while order:
        model = order.pop(0)
        if model in asked:
            if model not in busy:
                continue
            time.sleep(1.5)
        asked.add(model)
        left = end - time.monotonic()
        if left < 1:
            raise late
        body = {
            "model": model,
            "store": False,  # the API keeps requests by default
            "input": [{"type": "text", "text": shared["prompt"]}, *parts],
            "generation_config": {"thinking_level": thinking, **fixed},
            "response_format": {"type": "text", "mime_type": "application/json", "schema": shared["schema"]},
        }
        request = urllib.request.Request(os.environ.get("GEMINI_URL") or GEMINI_URL, json.dumps(body).encode(), {
            "x-goog-api-key": os.environ["GEMINI_API_KEY"], "Content-Type": "application/json", "Api-Revision": "2026-05-20"})
        try:
            with urllib.request.urlopen(request, timeout=min(left, each) if more else left) as response:
                reply = response.read()
        except urllib.error.HTTPError as e:
            why = e.read(500).decode("utf-8", "replace")
            if e.code == 400 and fixed and "seed" in why.lower():  # a model that does not know it
                fixed = {}
                asked.discard(model)
                order.insert(0, model)
                continue
            print("Gemini error", model, e.code, why, file=sys.stderr)
            codes.append(e.code)
            if e.code == 503:
                busy.add(model)
            if e.code in (404, 429, 500, 502, 503, 504):
                continue
            break
        except (TimeoutError, urllib.error.URLError) as e:
            if more and end - time.monotonic() > 1:
                print("Gemini error", model, "no answer", file=sys.stderr)
                codes.append(503)
                continue
            if isinstance(e, TimeoutError) or isinstance(e.reason, TimeoutError):
                raise late
            print("Gemini unreachable:", e.reason, file=sys.stderr)
            raise Problem(502, "The AI service could not be reached.")
        try:
            answer = json.loads(extract_text(json.loads(reply)))
            # The page then asks again and lets the answers vote.
            return {**answer, "small": True} if again and "lite" in model else answer
        except ValueError:
            raise Problem(502, "The AI gave an answer that could not be read. Try again.")
    raise Problem(502, why_not(codes))


def why_not(codes):
    if 401 in codes or 403 in codes:
        return "Google did not accept the AI key. Check it in the .env file."
    if 503 in codes:
        return "Google’s free AI is very busy right now. Try again in a few minutes."
    return "The free AI limit has been reached for now. Try again later." if 429 in codes else "The AI service returned an error."


def parts_of(b):
    """What the app sends along: the plan as text, pictures each with a caption, and the sound of a video."""
    text, pictures = b.get("text"), b.get("pictures") or []
    good = isinstance(text, str) and len(text) <= 120_000 and isinstance(pictures, list) and len(pictures) <= 40
    for p in pictures if good else []:
        good = good and isinstance(p, dict) and isinstance(p.get("data"), str) and is_picture(p.get("mimeType")) and isinstance(p.get("caption"), str) and len(p["caption"]) <= 200
    sound = b.get("audio")
    if sound:
        good = good and isinstance(sound, dict) and isinstance(sound.get("data"), str) and sound.get("mimeType") == "audio/wav"
    if not good:
        raise Problem(400, "Bad request.")
    parts = [{"type": "text", "text": text}]
    if sound:
        parts.append({"type": "audio", "data": sound["data"], "mime_type": "audio/wav"})
    for p in pictures:
        parts += [{"type": "text", "text": p["caption"]}, {"type": "image", "data": p["data"], "mime_type": p["mimeType"]}]
    return parts


def is_picture(mime_type):
    return bool(re.fullmatch(r"image/(png|jpeg|webp)", str(mime_type)))


OFF = "An administrator has turned off sending plans to the AI."
hits, hits_lock = {}, threading.Lock()


def allowed(ip, task="read"):
    ip, now = f"{task} {ip}", time.time()
    with hits_lock:
        recent = [t for t in hits.get(ip, []) if now - t < 3600]
        if len(recent) >= PER_HOUR[task]:
            return False
        if len(hits) > 5000:
            hits.clear()
        hits[ip] = recent + [now]
        return True


class Handler(BaseHTTPRequestHandler):
    timeout = 60

    def do_GET(self):
        self.answer(self.get)

    def do_POST(self):
        self.answer(self.post)

    def answer(self, work):
        try:
            work()
        except Problem as e:
            self.send_json(e.status, {"error": str(e)})
        except ConnectionError:
            pass  # the browser closed the connection
        except Exception as e:
            print(f"{type(e).__name__}: {e}", file=sys.stderr)
            self.send_json(500, {"error": "Something went wrong on the server."})

    def get(self):
        path, me = unquote(urlsplit(self.path).path), accounts.who(self.token())
        if me and path.startswith("/api/"):
            memory.fresh()
        if path == "/api/status":
            accounts.look()
            return self.send_json(200, {"ai": bool(me and os.environ.get("GEMINI_API_KEY")), "setup": accounts.needs_setup, "user": me, **({"settings": memory.settings, "homes": homes is not None, **engine_status()} if me else {})})
        if path == "/api/project":
            me, query = self.member(), parse_qs(urlsplit(self.path).query, keep_blank_values=True)
            return self.send_json(200, self.homes().open(me, (query.get("have") or [None])[0], "previous" in query))
        if path == "/api/memory":
            return self.send_json(200, memory.list(self.member()))
        if path == "/api/video-engine/stats":
            if self.member()["role"] != "admin":
                raise Problem(403, "Only an administrator can see this.")
            return self.send_json(200, video_engine.stats())
        if path == "/api/users":
            return self.send_json(200, {"users": accounts.list(self.member())})
        if path.startswith("/api/"):
            raise Problem(405, "Use POST.")
        ready, page = bool(me and not me["mustChange"]), path.lstrip("/")
        if page in ("", "index.html"):
            page = "index.html" if ready else "login.html"
        elif not ready and page not in OPEN:
            raise Problem(401, "Please sign in.")
        try:
            file = (PUBLIC / page).resolve()
            if not file.is_relative_to(PUBLIC) or not file.is_file():
                raise Problem(404, "Not found")
        except (ValueError, OSError):
            raise Problem(404, "Not found")
        self.send(200, TYPES.get(file.suffix.lower(), "application/octet-stream"), file.read_bytes())

    def post(self):
        path, ip, token = urlsplit(self.path).path, self.client_address[0], self.token()
        self.close_connection = True
        if path == "/api/setup":
            return self.send_json(200, {}, accounts.setup(ip, self.body()))
        if path == "/api/login":
            return self.send_json(200, {}, accounts.sign_in(ip, self.body()))
        if path == "/api/signup":
            return self.send_json(200, accounts.sign_up(ip, self.body()))
        if path == "/api/signup/again":
            return self.send_json(200, accounts.send_again(ip, self.body()))
        if path == "/api/signup/code":
            return self.send_json(200, {}, accounts.confirm(self.body()))
        if path == "/api/logout":
            self.body()
            accounts.sign_out(token)
            return self.send_json(200, {}, "")
        if path == "/api/password":
            me = self.member(new_password=True)
            return self.send_json(200, {}, accounts.change_password(ip, me, self.body()))
        me = self.member()
        memory.fresh()
        if path == "/api/project":
            return self.send_json(200, self.homes().save(me, self.body()))
        if path == "/api/users":
            return self.send_json(200, accounts.create(me, self.body()))
        if path == "/api/users/reset":
            return self.send_json(200, accounts.reset(me, self.body()))
        if path == "/api/users/active":
            return self.send_json(200, accounts.set_active(me, self.body()))
        if path == "/api/memory":
            return self.send_json(200, memory.add(me, self.body()))
        if path == "/api/memory/used":
            return self.send_json(200, memory.used(self.body()))
        if path == "/api/memory/remove":
            return self.send_json(200, memory.remove(me, self.body()))
        if path == "/api/settings":
            return self.send_json(200, memory.set(me, self.body()))
        engine = {"analyze": ("patch", "analyze"), "layout": ("layout", "analyze_layout"), "orient": ("orient", "orient_layout")}.get(path[18:]) if path.startswith("/api/video-engine/") else None
        if engine:
            if not engine_status()["videoEngine"]:
                raise Problem(404, "Video engine is disabled.")
            if not memory.settings["autoFix"]:
                return self.send_json(200, {"source": "local-fallback", "reason": "admin_disabled", engine[0]: None})
            data = self.body()
            if not allowed(ip, "scan"):
                raise Problem(429, "Too many AI requests this hour.")
            return self.send_json(200, getattr(video_engine, engine[1])(data))
        if path in ("/api/ai/fix", "/api/ai/chat", "/api/ai/photos", "/api/ai/layout", "/api/ai/rooms", "/api/ai/step", "/api/ai/scan", "/api/ai/listen", "/api/ai/look"):
            task, data = path[8:], self.body()
            if not os.environ.get("GEMINI_API_KEY"):
                raise Problem(503, "AI is not set up on this server.")
            if not memory.settings["autoFix"] and (task in ("fix", "photos", "layout") or data.get("audio") or data.get("pictures")):
                raise Problem(403, OFF)
            parts = parts_of(data)
            if not allowed(ip, task):
                raise Problem(429, "Too many AI requests this hour.")
            return self.send_json(200, ask(task, parts, data["vote"] if data.get("vote") in (1, 2) else 0))
        if path != "/api/read-plan":
            raise Problem(404, "Not found")
        if not os.environ.get("GEMINI_API_KEY"):
            raise Problem(503, "AI reading is not set up on this server.")
        if not memory.settings["autoFix"]:
            raise Problem(403, OFF)
        if not allowed(ip):
            raise Problem(429, "Too many AI readings this hour.")
        data = self.body()
        image, mime_type = data.get("image"), data.get("mimeType")
        if not isinstance(image, str) or not is_picture(mime_type):
            raise Problem(400, "Send a PNG, JPEG or WebP image.")
        self.send_json(200, ask("read", [{"type": "image", "data": image, "mime_type": mime_type}]))

    def homes(self):
        if homes is None:
            raise Problem(404, "Homes are kept in the browser on this server.")
        return homes

    def token(self):
        found = re.search(r"(?:^|;\s*)planwalk=([0-9a-f]{64})", self.headers.get("Cookie") or "")
        return found and found.group(1)

    def member(self, new_password=False):
        me = accounts.who(self.token())
        if not me:
            raise Problem(401, "Please sign in again.")
        if me["mustChange"] and not new_password:
            raise Problem(403, "Choose a new password first.")
        return me

    def body(self):
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            raise Problem(415, "Bad request.")  # other sites cannot send this type
        length = self.headers.get("Content-Length") or ""
        if not length.isdigit():
            raise Problem(411, "Bad request.")
        if int(length) > MAX_BODY:
            raise Problem(413, "That image is too large.")
        try:
            data = json.loads(self.rfile.read(int(length)))
        except ValueError:
            data = None
        if not isinstance(data, dict):
            raise Problem(400, "Bad request.")
        return data

    def send_json(self, status, data, cookie=None):
        self.send(status, "application/json", json.dumps(data).encode(), cookie)

    def send(self, status, content_type, data, cookie=None):
        self.send_response(status)
        keep = "no-cache" if content_type.startswith(("text/javascript", "text/css", "image/", "application/octet")) else "no-store"
        for name, value in {"Content-Type": content_type, "Content-Length": len(data), "Cache-Control": keep, "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "same-origin"}.items():
            self.send_header(name, str(value))
        if cookie is not None:
            secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
            self.send_header("Set-Cookie", f"planwalk={cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age={43200 if cookie else 0}{secure}")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    request_queue_size = 128  # a page asks for many files at once; the usual 5 are refused on a busy computer
    daemon_threads = True
    allow_reuse_address = os.name != "nt"  # on Windows this would let two apps share one port


def port_in_use(port):
    import socket
    for host in ("127.0.0.1", "::1"):
        try:
            socket.create_connection((host, port), timeout=0.5).close()
            return True
        except OSError:
            pass
    return False


def main():
    parser = argparse.ArgumentParser(description="Start SpaceWalk.")
    parser.add_argument("--port", type=int)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--test-email", metavar="ADDRESS")
    args = parser.parse_args()
    load_env()
    if args.test_email:
        if not mail_ready():
            sys.exit("Email is not set up. Fill in BREVO_EMAIL and BREVO_API_KEY in the .env file and save it.")
        try:
            send_mail(args.test_email, "SpaceWalk test email", "It works. SpaceWalk can send sign-up codes.\n")
        except Exception as e:
            sys.exit(f"The test email could not be sent. {e}")
        return print(f"Sent to {args.test_email}. Check the inbox and the spam folder.")
    open_accounts()
    first = args.port or int(os.environ.get("PORT") or 5173)
    host = os.environ.get("HOST") or "127.0.0.1"  # only this computer, unless HOST is set
    server = None
    for port in range(first, first + 1 if args.port else first + 10):
        if port_in_use(port):
            continue
        try:
            server = Server((host, port), Handler)
            break
        except OSError:
            continue
    if server is None:
        sys.exit(f"Port {first} is already in use. Try: py run.py --port {first + 20}")
    url = f"http://127.0.0.1:{server.server_port}"  # Windows is slow to look up "localhost"
    if accounts.needs_admin:
        print(f"First start: create the administrator account in the browser. Setup code: {accounts.setup_code}")
    if not args.port and server.server_port != first:
        print(f"NOTE: another copy of the app is already running at http://127.0.0.1:{first}, so this one uses {url}.\n      Stop the other copy with Ctrl+C in its window if you do not need it.")
    print(f"SpaceWalk is running at {url}\nFolder: {HERE}\nAI reading is {'on' if os.environ.get('GEMINI_API_KEY') else 'off'}. Sign-up emails are {'on' if mail_ready() else 'off'}. Accounts are kept {'in Supabase' if homes else 'on this computer'}. Press Ctrl+C to stop.", flush=True)
    if not args.no_browser:
        threading.Timer(0.5, webbrowser.open, [f"{url}/#setup={accounts.setup_code}" if accounts.needs_admin else url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

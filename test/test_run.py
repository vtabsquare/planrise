"""Run with:  py -m unittest discover test"""
import http.client, io, json, os, re, smtplib, sys, shutil, subprocess, tempfile, threading, unittest, urllib.error
from pathlib import Path
from unittest import mock
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import run
from video_engine import apply_orientation, expand_layout


PASS = "correct horse 1"


class Launcher(unittest.TestCase):
    def setUp(self):
        self.cookies = {}
        run.hits.clear()
        env = mock.patch.dict(os.environ); env.start(); self.addCleanup(env.stop)
        os.environ.pop("GEMINI_API_KEY", None)
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup); self.folder = Path(folder.name)
        self.accounts = run.open_accounts(self.folder)
        self.server = run.Server(("127.0.0.1", 0), run.Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close); self.addCleanup(self.server.shutdown)

    def ask(self, method, path, body=None, who="boss", kind="application/json"):
        c = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        headers = {"Cookie": self.cookies.get(who, "")}
        if body is not None:
            headers["Content-Type"] = kind
            body = body if isinstance(body, str) else json.dumps(body)
        c.request(method, path, body, headers); r = c.getresponse(); data = r.read(); c.close()
        if r.headers["Set-Cookie"]:
            self.assertIn("HttpOnly; SameSite=Lax", r.headers["Set-Cookie"]); self.cookies[who] = r.headers["Set-Cookie"].split(";")[0]
        return r.status, r.headers["Content-Type"], data

    def post(self, path, body, who="boss", **k):
        status, _, data = self.ask("POST", path, body, who, **k)
        return status, json.loads(data)

    def set_up(self):
        return self.post("/api/setup", {"code": self.accounts.setup_code, "name": "Boss@Example.com", "password": PASS})[0]

    def test_accounts(self):
        self.assertIn(b'id="signIn"', self.ask("GET", "/", who="out")[2])
        for f in ("/js/app.js", "/samples/home.svg", "/js/%2e%2e/index.html", "/api/users"):
            self.assertEqual(self.ask("GET", f, who="out")[0], 401, f)
        self.assertEqual(self.ask("GET", "/js/login.js", who="out")[0], 200)
        self.assertEqual(self.post("/api/read-plan", {}, "out")[0], 401)
        self.assertEqual(json.loads(self.ask("GET", "/api/status", who="out")[2]), {"ai": False, "setup": True, "user": None})
        self.assertEqual(self.post("/api/setup", {"code": "wrong", "name": "x@y.z", "password": PASS}, "out")[0], 403)
        self.assertEqual(self.post("/api/setup", {"code": self.accounts.setup_code, "name": "x@y.z", "password": "short"}, "out")[0], 400)
        self.assertEqual(self.set_up(), 200)
        self.assertEqual(self.set_up(), 409)
        self.assertIn(b'id="plan"', self.ask("GET", "/")[2])
        self.assertNotIn(PASS, (self.folder / "users.json").read_text())
        self.assertEqual(self.post("/api/login", {"name": "boss@example.com", "password": PASS}, "out", kind="text/plain")[0], 415)
        status, made = self.post("/api/users", {"name": "client01", "role": "member"})
        self.assertRegex(made["password"], r"^\w{4}-\w{4}-\w{4}$")
        self.assertEqual(self.post("/api/users", {"name": "CLIENT01"})[0], 409)
        self.assertEqual(self.post("/api/login", {"name": "client01", "password": made["password"]}, "client")[0], 200)
        self.assertIn(b'id="signIn"', self.ask("GET", "/", who="client")[2])
        self.assertEqual(self.ask("GET", "/js/app.js", who="client")[0], 401)
        self.assertEqual(self.post("/api/password", {"current": "nope", "password": "my own words 2"}, "client")[0], 403)
        self.assertEqual(self.post("/api/password", {"current": made["password"], "password": "my own words 2"}, "client")[0], 200)
        self.assertIn(b'id="plan"', self.ask("GET", "/", who="client")[2])
        self.assertEqual(self.ask("GET", "/api/users", who="client")[0], 403)
        users = json.loads(self.ask("GET", "/api/users")[2])["users"]
        self.assertEqual(len(users), 2); self.assertNotIn("hash", users[0])
        self.assertEqual(self.post("/api/users/active", {"id": users[0]["id"], "active": False})[0], 400)
        self.post("/api/users/active", {"id": made["user"]["id"], "active": False})
        self.assertIsNone(json.loads(self.ask("GET", "/api/status", who="client")[2])["user"])
        self.assertEqual(self.post("/api/login", {"name": "client01", "password": "my own words 2"}, "client")[0], 401)
        self.post("/api/users/active", {"id": made["user"]["id"], "active": True})
        again = self.post("/api/users/reset", {"id": made["user"]["id"]})[1]["password"]
        self.assertEqual(self.post("/api/login", {"name": "client01", "password": "my own words 2"}, "client")[0], 401)
        self.assertEqual(self.post("/api/login", {"name": "client01", "password": again}, "client")[0], 200)
        self.post("/api/logout", {}, "client")
        self.assertIsNone(json.loads(self.ask("GET", "/api/status", who="client")[2])["user"])
        self.assertEqual([self.post("/api/login", {"name": "nobody", "password": "x"}, "out")[0] for _ in range(9)][-1], 429)

    def test_same_file_as_node(self):
        """An account made by server.js must work here, and the other way round."""
        script = "import{openAccounts as o}from'./accounts.js';const a=o(process.argv[1]);if(a.needsSetup)await a.setup('x',{code:a.setupCode,name:'boss',password:process.argv[2]});else await a.signIn('x',{name:'boss@example.com',password:process.argv[2]});console.log('ok')"
        node = lambda folder: subprocess.run(["node", "--input-type=module", "-e", script, str(folder), PASS], cwd=run.HERE, capture_output=True, text=True, timeout=60).stdout.strip()
        if not shutil.which("node"):
            self.skipTest("Node is not installed")
        self.set_up(); self.assertEqual(node(self.folder), "ok")
        self.assertEqual(node(self.folder / "other"), "ok")
        self.assertTrue(run.Accounts(self.folder / "other").sign_in("x", {"name": "boss", "password": PASS}))

    def test_sign_up(self):
        """The rules are the same as in server.js; here the mail library is replaced, so nothing is sent."""
        self.set_up(); pw, sent = "a long new word 3", []
        for k in ("MAIL_USER", "MAIL_PASSWORD", "MAIL_HOST", "MAIL_PORT", "MAIL_FROM"):
            os.environ.pop(k, None)
        self.assertEqual(self.post("/api/signup", {"name": "new@example.com", "password": pw}, "new")[0], 503)
        os.environ.update(MAIL_USER="app@example.com", MAIL_PASSWORD="abcd efgh")
        code = lambda: re.search(r"\d{6}", sent[-1].get_content()).group()
        with mock.patch("accounts.smtplib.SMTP_SSL") as smtp:
            server = smtp.return_value.__enter__.return_value
            server.send_message.side_effect = lambda m, *_: sent.append(m)
            for bad in ("client", "a@b", "a b@example.com", "x@example.com\r\nBcc: y@example.com", "x@example.com\n", "", None, 5):
                if bad != "x@example.com\n":
                    self.assertEqual(self.post("/api/signup", {"name": bad, "password": pw}, "new")[0], 400, bad)
            self.assertEqual(self.post("/api/signup", {"name": "new@example.com", "password": "short"}, "new")[0], 400)
            status, made = self.post("/api/signup", {"name": " New@Example.com ", "password": pw}, "new")
            self.assertEqual((status, list(made)), (200, ["ticket"])); server.login.assert_called_with("app@example.com", "abcdefgh")
            self.assertEqual(sent[0]["To"], "new@example.com"); self.assertRegex(sent[0]["Subject"], r"^\d{6} is your")
            self.assertEqual(len(self.accounts.users), 1); self.assertEqual(self.post("/api/login", {"name": "new@example.com", "password": pw}, "new")[0], 401)
            first = code(); self.assertEqual(self.post("/api/signup/again", made, "new")[0], 200)
            if first != code():
                self.assertEqual(self.post("/api/signup/code", {**made, "code": first}, "new")[0], 403)
            self.assertEqual(self.post("/api/signup/code", {**made, "code": code()}, "new")[0], 200)
            me = json.loads(self.ask("GET", "/api/status", who="new")[2])["user"]
            self.assertEqual((me["name"], me["role"], me["mustChange"]), ("new@example.com", "member", False))
            self.assertEqual(self.post("/api/signup/code", {**made, "code": code()}, "new")[0], 410)
            self.assertEqual(self.post("/api/login", {"name": "new@example.com", "password": pw}, "new2")[0], 200)
            self.assertEqual(self.post("/api/signup", {"name": "boss@example.com", "password": pw}, "x")[0], 200); self.assertIn("already have", sent[-1]["Subject"])
            other = self.post("/api/signup", {"name": "guess@example.com", "password": pw}, "x")[1]; wrong = "222222" if code() == "111111" else "111111"
            self.assertEqual([self.post("/api/signup/code", {**other, "code": wrong}, "x")[0] for _ in range(5)], [403] * 5)
            self.assertEqual(self.post("/api/signup/code", {**other, "code": code()}, "x")[0], 410)
            late = self.post("/api/signup", {"name": "late@example.com", "password": pw}, "x")[1]; self.accounts.waiting[late["ticket"]]["until"] = 0
            self.assertEqual(self.post("/api/signup/code", {**late, "code": code()}, "x")[0], 410)
            self.assertEqual([self.post("/api/signup", {"name": "many@example.com", "password": pw}, "x")[0] for _ in range(6)][-1], 429)
            server.send_message.side_effect = smtplib.SMTPRecipientsRefused({"no@example.com": (550, b"no")})
            self.assertIn("refused", self.post("/api/signup", {"name": "no@example.com", "password": pw}, "x")[1]["error"])
            server.login.side_effect = smtplib.SMTPAuthenticationError(535, b"bad")
            self.assertEqual(self.post("/api/signup", {"name": "down@example.com", "password": pw}, "x")[0], 502)

    def test_google_script(self):
        self.set_up(); os.environ["GOOGLE_SCRIPT_URL"] = "https://script.example/secret/exec"
        body = {"name": "new@example.com", "password": "a long new word 3"}
        with mock.patch("accounts.urllib.request.urlopen", return_value=io.BytesIO(b'{"result":"OK"}')) as call:
            made = self.post("/api/signup", body, "new")[1]
        sent = json.loads(call.call_args[0][0].data); self.assertEqual((sent["do"], sent["to"]), ("mail", "new@example.com"))
        self.assertEqual(self.post("/api/signup/code", {**made, "code": re.search(r"\d{6}", sent["text"]).group()}, "new")[0], 200)
        with mock.patch("accounts.urllib.request.urlopen", return_value=io.BytesIO(b"<html>")):
            self.assertEqual(self.post("/api/signup", {**body, "name": "two@example.com"}, "x")[0], 502)

    def test_files(self):
        self.set_up()
        self.assertEqual(self.ask("GET", "/")[0], 200)
        self.assertIn("text/javascript", self.ask("GET", "/js/app.js")[1])
        for bad in ("/../run.py", "/..%2frun.py", "/..%5c.env", "/..%2fdata%2fusers.json", "/C:/Windows/win.ini", "//server/x", "/js", "/%00", "/nope"):
            self.assertEqual(self.ask("GET", bad)[0], 404, bad)

    def test_ai(self):
        good = json.dumps({"image": "AAAA", "mimeType": "image/png"})
        self.set_up()
        self.assertEqual(self.ask("POST", "/api/read-plan", good)[0], 503)
        os.environ["GEMINI_API_KEY"] = "test-only"
        self.assertEqual(self.ask("POST", "/api/read-plan", "[]")[0], 400)
        self.assertEqual(self.ask("POST", "/api/read-plan", '{"image":"x","mimeType":"text/html"}')[0], 400)
        reply = {"steps": [{"type": "thought", "content": [{"text": "no"}]}, {"type": "model_output", "content": [{"text": '{"rooms":[]}'}]}]}
        with mock.patch("run.urllib.request.urlopen", return_value=io.BytesIO(json.dumps(reply).encode())) as call:
            self.assertEqual(json.loads(self.ask("POST", "/api/read-plan", good)[2]), {"rooms": []})
        sent = json.loads(call.call_args[0][0].data)
        self.assertIs(sent["store"], False); self.assertIn("floor plan", sent["input"][0]["text"])
        with mock.patch("run.urllib.request.urlopen", side_effect=urllib.error.HTTPError("", 429, "", {}, io.BytesIO(b"{}"))):
            status, _, data = self.ask("POST", "/api/read-plan", good)
        self.assertEqual(status, 502); self.assertIn(b"limit", data)
        # A busy model hands over to the next one; quick thinking is asked for.
        fail = lambda code: urllib.error.HTTPError("", code, "", {}, io.BytesIO(b"{}"))
        with mock.patch("run.urllib.request.urlopen", side_effect=[fail(503), io.BytesIO(json.dumps(reply).encode())]) as call:
            self.assertEqual(json.loads(self.ask("POST", "/api/read-plan", good)[2]), {"rooms": []})
        first, second = (json.loads(c[0][0].data) for c in call.call_args_list)
        self.assertNotEqual(first["model"], second["model"]); self.assertEqual(second["generation_config"], {"thinking_level": "low"})
        with mock.patch("run.urllib.request.urlopen", side_effect=lambda *a, **k: (_ for _ in ()).throw(fail(503))):
            self.assertIn(b"busy", self.ask("POST", "/api/read-plan", good)[2])
        with mock.patch("run.urllib.request.urlopen", side_effect=fail(403)) as call:
            self.assertIn(b"key", self.ask("POST", "/api/read-plan", good)[2]); self.assertEqual(call.call_count, 1)
        run.hits["read 127.0.0.1"] = [run.time.time()] * run.PER_HOUR["read"]
        self.assertEqual(self.ask("POST", "/api/read-plan", good)[0], 429)

    def test_memory_and_chat(self):
        self.set_up(); os.environ["GEMINI_API_KEY"] = "test-only"
        picture = {"data": "AAAA", "mimeType": "image/png", "caption": "Picture 1"}
        say = lambda text: mock.patch("run.urllib.request.urlopen", return_value=io.BytesIO(json.dumps({"output_text": text}).encode()))
        with say('{"changes":[]}') as call:
            self.assertEqual(self.post("/api/ai/fix", {"text": "plan", "pictures": [picture]}), (200, {"changes": []}))
        sent = json.loads(call.call_args[0][0].data)
        self.assertEqual([q["type"] for q in sent["input"]], ["text", "text", "text", "image"]); self.assertIs(sent["store"], False)
        self.assertEqual(self.post("/api/ai/fix", {"text": "plan", "pictures": [{**picture, "mimeType": "text/html"}]})[0], 400)
        # A video: its sound is written down, its pictures are looked at.
        audio = {"data": "AAAA", "mimeType": "audio/wav"}
        with say('{"rooms":[]}') as call:
            self.assertEqual(self.post("/api/ai/listen", {"text": "sound", "audio": audio})[0], 200)
        sent = json.loads(call.call_args[0][0].data)
        self.assertIn("audio", [q["type"] for q in sent["input"]]); self.assertIn("lines", sent["response_format"]["schema"]["properties"])
        self.assertEqual(self.post("/api/ai/listen", {"text": "sound", "audio": {**audio, "mimeType": "text/html"}})[0], 400)
        # Every model has its own daily limit: a video goes on to the next one, also when one gives no answer at all.
        full = lambda: urllib.error.HTTPError("", 429, "", {}, io.BytesIO(b"{}"))
        with mock.patch("run.urllib.request.urlopen", side_effect=[full(), full(), TimeoutError(), io.BytesIO(b'{"output_text": "{}"}')]) as call:
            self.assertEqual(self.post("/api/ai/listen", {"text": "sound", "audio": audio})[0], 200)
        self.assertEqual(len({json.loads(c[0][0].data)["model"] for c in call.call_args_list}), 4)
        with say('{"rooms":[]}'):
            self.assertEqual(self.post("/api/ai/look", {"text": "pictures", "pictures": [picture]})[0], 200)
        with say("not json"):
            self.assertEqual(self.post("/api/ai/chat", {"text": "hi"})[0], 502)
        entry = {"image": "data:image/png;base64," + "A" * 60, "value": "sofa", "w": 2, "d": 0.9}
        for bad in ({"image": "javascript:x"}, {"value": "<b>"}, {"w": 99}, {"w": True}):
            self.assertEqual(self.post("/api/memory", {**entry, **bad})[0], 400)
        made = self.post("/api/memory", entry)[1]["id"]
        self.assertEqual(self.post("/api/memory", {**entry, "value": "bed"})[1]["id"], made)
        self.post("/api/memory/used", {"ids": [made, 5]})
        kept = json.loads(self.ask("GET", "/api/memory")[2])["entries"]
        self.assertEqual((len(kept), kept[0]["value"], kept[0]["uses"]), (1, "bed", 1))
        self.assertEqual(run.Memory(self.folder).data, run.memory.data, "it survives a restart")
        self.assertEqual(self.post("/api/settings", {"autoFix": False, "learn": False}), (200, {"autoFix": False, "learn": False}))
        self.assertEqual(self.post("/api/ai/fix", {"text": "plan", "pictures": [picture]})[0], 403)
        self.assertEqual(self.post("/api/ai/listen", {"text": "sound", "audio": audio})[0], 403)
        self.assertEqual(self.post("/api/memory", entry)[0], 403)
        self.assertEqual(self.post("/api/memory/remove", {"id": made})[0], 200)
        self.assertEqual(self.post("/api/memory/remove", {"id": made})[0], 404)

    def test_video_engine(self):
        ask = lambda image="AAAA", **more: self.post("/api/video-engine/analyze", {"hash": "ab" * 32, "image": image, "mimeType": "image/jpeg", "meta": {"type": "other", "candidates": [{"type": "door", "side": 2, "fraction": 0.2, "conf": 0.5}]}, **more})
        self.assertEqual(ask()[0], 401)
        self.set_up()
        self.assertEqual(ask()[0], 404)
        status = json.loads(self.ask("GET", "/api/status")[2]); self.assertFalse(status["videoEngine"])
        os.environ.update(VIDEO_ENGINE="on"); self.assertEqual(ask()[1]["reason"], "ai_disabled")
        status = json.loads(self.ask("GET", "/api/status")[2]); self.assertEqual((status["videoEngine"], status["videoThreshold"]), (True, 0.8))
        os.environ["GEMINI_API_KEY"] = "test"; sent = []; answer = {"t": "living", "sh": "r", "f": "wood", "width": 9, "o": [{"k": "door", "s": 2, "p": 0.2, "m": 0.9, "c": 0.9}, {"k": "door", "s": 9, "p": 0.2, "m": 0.9, "c": 0.9}], "n": "<b>ok"}
        reply = lambda body, seconds: (sent.append(body), (200, {"output_text": json.dumps(answer), "usage": {"total_tokens": 700}}))[1]
        engine = run.video_engine; engine.call = reply
        good = ask()[1]; self.assertEqual((good["source"], good["budget"]["tokensToday"]), ("ai", 700))
        self.assertEqual(good["patch"], {"type": "living", "floor": "oak", "tags": [{"type": "door", "side": 2, "fraction": 0.2, "size": 0.9, "conf": 0.9}]})
        self.assertEqual(ask()[1]["source"], "cache"); self.assertEqual(ask("BBBB")[1]["source"], "ai"); self.assertEqual(len(sent), 2); self.assertEqual(sent[0]["generation_config"]["max_output_tokens"], 320)
        engine.call = lambda *a: (_ for _ in ()).throw(TimeoutError()); self.assertEqual(ask("CCCC")[1]["reason"], "provider_unavailable")
        engine.call = lambda *a: (200, {"output_text": '{"t":'}); self.assertEqual(ask("DDDD")[1]["reason"], "unreadable_answer")
        engine.call = lambda body, s: (503, None) if "lite" in body["model"] else reply(body, s); self.assertEqual(ask("EEEE")[1]["modelUsed"], "gemini-3.8-flash")
        self.assertEqual(ask("")[0], 400); self.assertEqual(ask(mimeType="image/svg+xml")[0], 400); self.assertEqual(ask("A" * 1_200_000)[0], 413)
        engine.caps["rpmCap"] = 0; self.assertEqual(ask("FFFF")[1]["reason"], "rpm_cap")
        stats = json.loads(self.ask("GET", "/api/video-engine/stats")[2]); self.assertEqual(stats["cache"]["size"], 3)
        again = run.VideoEngine(self.folder, run.extract_text); self.assertEqual((len(again.answers), again.counts["requestsToday"]), (3, stats["budget"]["requestsToday"]))
        self.post("/api/settings", {"autoFix": False}); self.assertEqual(ask()[1]["reason"], "admin_disabled")


    def test_whole_home_video(self):
        ask = lambda what, **more: self.post("/api/video-engine/" + what, {"hash": "ab" * 32, "image": "AAAA", "mimeType": "image/jpeg", **more})
        self.set_up(); self.assertEqual([ask(w)[0] for w in ("layout", "orient")], [404, 404])
        os.environ.update(VIDEO_ENGINE="on", GEMINI_API_KEY="test"); engine, sent = run.video_engine, []; engine.pause = 0
        rooms = [{"i": 0, "t": "bedroom", "n": "Bedroom", "wm": 4.88, "dm": 3.05, "p": -1, "s": 1}, {"i": 1, "t": "living", "n": "Hall", "p": 0, "s": 1}]
        answers = {"layout": {"rooms": rooms, "u": "ft", "tx": "Bedroom 10 by 16. Hall 16 by 12."}, "orient": {"links": [{"i": 1, "from": 0, "turn": "left"}]}}
        def reply(body, seconds):
            sent.append(body); return 200, {"output_text": json.dumps(answers["orient" if "links" in body["response_format"]["schema"]["properties"] else "layout"]), "usage": {"total_tokens": 900}}
        engine.call = reply
        wav = {"data": "UklG", "mimeType": "audio/wav"}; got = ask("layout", audio=wav, meta={"durationSec": 40})[1]; home = got["layout"]["rooms"]
        self.assertEqual([(r["name"], r["width"], r["depth"]) for r in home], [("Bedroom", 3.05, 4.88), ("Hall", 4.88, 3.66)])
        self.assertEqual(sent[0]["input"][-1], {"type": "audio", "data": "UklG", "mime_type": "audio/wav"}); self.assertEqual(ask("layout", audio=wav, meta={"durationSec": 40})[1]["source"], "cache")
        turned = ask("orient", rooms=home)[1]; self.assertEqual((turned["source"], turned["rooms"][1]["side"]), ("ai", 0))
        home[1]["width"] = 5; turned = ask("orient", rooms=home)[1]; self.assertEqual((turned["source"], turned["rooms"][1]["width"]), ("cache", 5))
        for wrong in ([], [1, 2], [{}, {"parent": 3, "side": 1}], [{}, {"parent": 0, "side": 1, "tags": [1]}]): self.assertEqual(ask("orient", rooms=wrong)[0], 400)
        self.assertEqual(ask("layout", audio={"data": "x y", "mimeType": "audio/wav"})[0], 400); self.assertEqual(ask("layout", audio={"data": "A" * 4_100_000, "mimeType": "audio/wav"})[0], 413)
        tries = []; engine.call = lambda body, s: (tries.append(body["model"]), (503, None) if len(tries) < 3 else reply(body, s))[1]
        self.assertEqual(ask("layout", meta={"durationSec": 9})[1]["modelUsed"], "gemini-3.5-flash-lite")
        engine.caps["rpmCap"] = 0; self.assertEqual(ask("layout", meta={"durationSec": 8})[1]["reason"], "rpm_cap")
        self.post("/api/settings", {"autoFix": False}); self.assertIsNone(ask("layout")[1]["layout"])

    def test_same_home_as_node(self):
        for case in json.loads((Path(__file__).parent / "bank" / "video-layout.json").read_text(encoding="utf-8")):
            layout = expand_layout(case["a"], case["count"]); self.assertEqual(layout, case["l"])
            if case["t"]: self.assertEqual(apply_orientation(layout["rooms"], case["q"]), case["t"])


if __name__ == "__main__":
    unittest.main()

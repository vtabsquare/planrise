"""What the app has learned: pictures of drawn symbols with their meaning, shared by all users, and the AI settings.

Kept in data/memory.json. Same behaviour as memory.js."""
import json
import math
import os
import re
import secrets
import sys
import threading
import time
from pathlib import Path

from accounts import Problem

MOST, PER_HOUR = 400, 60


def real(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and 0.05 <= v <= 10


class Memory:
    def __init__(self, folder, load=True):
        self.folder, self.lock, self.added = Path(folder), threading.RLock(), {}
        self.file, self.data = self.folder / "memory.json", {"settings": {}, "entries": []}
        if not load:  # database.py keeps it online
            return
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("entries"), list):
                self.data = {"settings": data.get("settings") or {}, "entries": data["entries"]}
        except FileNotFoundError:
            pass
        except (OSError, ValueError):
            print("The memory file could not be read; it is kept as memory-damaged.json.", file=sys.stderr)
            try:
                os.replace(self.file, self.folder / "memory-damaged.json")
            except OSError:
                pass

    def fresh(self, now=False):
        pass

    def save(self, how=None, what=None):
        self.folder.mkdir(parents=True, exist_ok=True)
        new = self.folder / "memory.json.new"
        new.write_text(json.dumps(self.data), encoding="utf-8")
        os.replace(new, self.file)

    @staticmethod
    def admin(me):
        if me["role"] != "admin":
            raise Problem(403, "Only an administrator can do this.")

    @property
    def settings(self):
        return {k: self.data["settings"].get(k) is not False for k in ("autoFix", "learn")}

    def list(self, me):
        with self.lock:
            self.fresh(True)
            hide = () if me["role"] == "admin" else ("by",)
            return {"entries": [{k: v for k, v in e.items() if k not in hide} for e in self.data["entries"]], "settings": self.settings}

    def add(self, me, b):
        with self.lock:
            self.fresh()
            if not self.settings["learn"]:
                raise Problem(403, "Learning is turned off.")
            image, value = b.get("image"), b.get("value")
            if (not isinstance(image, str) or not re.fullmatch(r"data:image/png;base64,[A-Za-z0-9+/]{40,16000}={0,2}", image)
                    or not isinstance(value, str) or not re.fullmatch(r"[A-Za-z]{2,20}", value) or not real(b.get("w")) or not real(b.get("d"))):
                raise Problem(400, "Bad request.")
            entries = self.data["entries"]
            same = next((e for e in entries if e["image"] == image), None)
            if same:
                same.update(value=value, w=b["w"], d=b["d"])
                self.save("edit", same)
                return {"id": same["id"]}
            now = time.time()
            recent = [t for t in self.added.get(me["id"], []) if now - t < 3600]
            if len(recent) >= PER_HOUR:
                raise Problem(429, "Too many new entries this hour.")
            self.added[me["id"]] = recent + [now]
            if len(entries) >= MOST:  # the least used makes room
                gone = min(entries, key=lambda e: e["uses"])
                entries.remove(gone)
                self.save("drop", gone["id"])
            entry = {"id": secrets.token_hex(8), "image": image, "value": value, "w": b["w"], "d": b["d"], "from": "ai" if b.get("from") == "ai" else "user",
                     "by": me["name"], "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)), "uses": 0}
            entries.append(entry)
            self.save("add", entry)
            same = next((e for e in self.data["entries"] if e["image"] == image), entry)
            if same["id"] != entry["id"]:  # another server learned it a moment ago
                same.update(value=value, w=b["w"], d=b["d"])
                self.save("edit", same)
            return {"id": same["id"]}

    def used(self, b):
        with self.lock:
            self.fresh()
            ids = b.get("ids")
            ids = [i for i in ids[:100] if isinstance(i, str)] if isinstance(ids, list) else []
            hits = [e for e in self.data["entries"] if e["id"] in ids]
            for e in hits:
                e["uses"] += 1
            if hits:
                self.save("uses", hits)
            return {}

    def remove(self, me, b):
        self.admin(me)
        with self.lock:
            self.fresh(True)
            keep = [e for e in self.data["entries"] if e["id"] != b.get("id")]
            if len(keep) == len(self.data["entries"]):
                raise Problem(404, "That entry is not there any more.")
            self.data["entries"] = keep
            self.save("drop", b.get("id"))
            return {}

    def set(self, me, b):
        self.admin(me)
        with self.lock:
            self.fresh(True)
            for k in ("autoFix", "learn"):
                if isinstance(b.get(k), bool):
                    self.data["settings"][k] = b[k]
            self.save("settings", self.data["settings"])
            return self.settings

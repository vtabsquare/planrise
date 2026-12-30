"""The video engine for run.py: the same rules and files as video-engine/*.js.

One room sheet in, one checked suggestion out: remembered answer, then budget, then Gemini, one request at a time.
Whatever goes wrong with the AI, the caller gets a plain "local-fallback".
"""
import hashlib
import json
import math
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from accounts import Problem

REQUEST = json.loads((Path(__file__).resolve().parent / "video-engine" / "request.json").read_text(encoding="utf-8"))
HOME = json.loads((Path(__file__).resolve().parent / "video-engine" / "layout-request.json").read_text(encoding="utf-8"))
TYPES = REQUEST["schema"]["properties"]["t"]["enum"]
SHAPES = {"r": "rect", "l": "l", "c": "corridor"}
FLOORS = {"wood": "oak", "oak": "oak", "laminate": "oak", "tile": "tile", "marble": "marble", "carpet": "carpet", "concrete": "concrete", "stone": "stone"}
COUNTS = ("requestsToday", "tokensToday", "cacheHitsToday", "fallbacksToday")
HASH, MOST, SECONDS, WAITING = re.compile(r"[0-9a-fA-F]{16,128}"), 500, 20, 20


def number(v, lo=-math.inf, hi=math.inf):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and lo <= v <= hi


def side(v):
    return number(v, 0, 3) and v == int(v)


def clean(v, most):
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f<>]", " ", v)).strip()[:most] if isinstance(v, str) else ""


def cap(env, name, otherwise):
    try:
        n = float(env.get(name) or "")
        return n if n >= 0 else otherwise
    except ValueError:
        return otherwise


def expand(a):
    """Only known keys are read, so a room size that the AI makes up never gets through."""
    a, patch = a if isinstance(a, dict) else {}, {}
    if a.get("t") in TYPES and a["t"] != "other":
        patch["type"] = a["t"]
    if isinstance(a.get("f"), str) and a["f"] in FLOORS:
        patch["floor"] = FLOORS[a["f"]]
    if isinstance(a.get("w"), str) and re.fullmatch(r"#[0-9a-fA-F]{6}", a["w"]):
        patch["wall"] = a["w"].lower()
    if isinstance(a.get("o"), list):
        good = [o for o in a["o"][:40] if isinstance(o, dict) and o.get("k") in ("window", "door", "opening") and side(o.get("s")) and number(o.get("p"), 0, 1) and number(o.get("m"), 0.45, 6) and number(o.get("c"), 0.4)]
        patch["tags"] = [{"type": o["k"], "side": int(o["s"]), "fraction": o["p"], "size": round(o["m"], 2), "conf": min(1, o["c"])} for o in good[:16]]
    near = [r for r in (a.get("adj") if isinstance(a.get("adj"), list) else [])[:8] if isinstance(r, dict) and side(r.get("s")) and r.get("to") in TYPES]
    shape = a.get("sh") if isinstance(a.get("sh"), str) else ""
    return {"patch": patch, "meta": {"shape": SHAPES.get(shape, "rect"), "adjacent": [{"side": int(r["s"]), "to": r["to"], "fraction": r["p"] if number(r.get("p"), 0, 1) else 0.5} for r in near]}, "reply": clean(a.get("n"), 140)}


# The whole-home answers: the same rules as expandLayoutReply and applyOrientationReply in video-engine/schema.js.
SPOKEN_TYPES = [(kind, re.compile(words, re.I)) for kind, words in (
    ("bathroom", r"\b(?:bath(?:room)?|en[\s-]*suite|washroom|toilet|restroom|wc|powder\s*room|cloakroom|lavatory|shower\s*room|wet\s*room|attached\s*bath|common\s*bath)\b"),
    ("bedroom", r"\b(?:master\s*bed(?:room)?|bed(?:room)?|guest\s*(?:bed)?room|kids?\s*room|children'?s?\s*room|nursery|maid'?s?\s*room|servant'?s?\s*room|bunk\s*room|sleeping\s*room)\b"),
    ("kitchen", r"\b(?:(?:modular|wet|dry)\s*kitchen|kitchen(?:ette)?|scullery|cook\s*house)\b"),
    ("dining", r"\b(?:dining(?:\s*(?:room|area|hall))?|breakfast\s*(?:nook|area|room))\b"),
    ("open", r"\b(?:open[\s-]*(?:plan|kitchen|living)|great\s*room|living[\s,&]+(?:and\s+)?dining(?:\s+kitchen)?|kitchen[\s,&]+living(?:\s+dining)?)\b"),
    ("hallway", r"\b(?:hall(?:way)?|corridor|passage(?:way)?|landing|foyer|lobby|entry(?:way)?|entrance(?:\s*hall)?|mud\s*room|vestibule|gallery|atrium|reception)\b"),
    ("living", r"\b(?:living(?:\s*(?:room|area))?|lounge|drawing(?:\s*room)?|family\s*room|sitting\s*room|tv\s*room|den|parlou?r|sun\s*room|conservatory)\b"),
    ("office", r"\b(?:(?:home\s*)?office|study(?:\s*room)?|library|work\s*(?:space|room)|studio|craft\s*room|hobby\s*room|sewing\s*room|computer\s*room)\b"),
    ("garage", r"\b(?:garage|parking|car\s*(?:port|park|porch)|bike\s*parking|workshop|shed)\b"),
    ("outdoor", r"\b(?:balcony|patio|(?:roof\s*)?terrace|rooftop|(?:sun\s*)?deck|(?:front\s*|back\s*)?porch|verandah?|sit[\s-]*out|portico|court\s*yard|garden|lawn|(?:back|front)?\s*yard|gazebo|pergola|loggia|lanai)\b"),
    ("storage", r"\b(?:stor(?:age|e\s*room)|(?:walk[\s-]*in\s*)?(?:closet|wardrobe)|dressing\s*(?:room|area)|utility(?:\s*room)?|laundry(?:\s*room)?|wash\s*area|pantry|larder|linen\s*closet|box\s*room|boiler\s*room|mechanical\s*room|electrical\s*room|server\s*room|(?:wine\s*)?cellar|loft|attic)\b"),
    ("other", r"\b(?:pooja|puja|prayer|temple|mandir|altar|meditation|yoga|(?:home\s*)?gym|fitness|sauna|spa|salon|(?:home\s*)?(?:theatre|theater|cinema|media\s*room)|entertainment\s*room|rec(?:reation)?\s*room|games?\s*room|play\s*room|(?:home\s*)?bar|music\s*room|basement|annex|outbuilding|security\s*room|guard\s*room|staff\s*room|clinic|shop)\b"))]
UNIT = r"(?:ft|feet|foot|m|met(?:er|re)s?)"
SPOKEN_SIZE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:" + UNIT + r"\s*)?(?:by|x|×)\s*(\d+(?:\.\d+)?)(?:\s*(" + UNIT + r")\b)?", re.I)
IN_METRES = {"m": 1, "ft": 0.3048, "cm": 0.01, "in": 0.0254}
OPENINGS, STAIRS = ("window", "door", "opening"), ("straight", "l", "u")


def whole(v, lo=-math.inf, hi=math.inf):
    return number(v, lo, hi) and v == int(v)


def tidy(v, most):
    return re.sub(r"[<>\x00-\x1f\x7f]", " ", v).strip()[:most] if isinstance(v, str) else ""


def half_up(v, places=2):
    """Rounds as JavaScript does, so that both servers give the same home."""
    return math.floor(v * 10 ** places + 0.5) / 10 ** places


def dicts(v):
    return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []


def digits(text):
    names = ("one", "two", "three", "four", "five", "six")
    return re.sub(r"\b(" + "|".join(names) + r")\b", lambda m: str(names.index(m[0]) + 1), text.lower())


def spoken_type(text):
    best, at = None, -1
    for kind, words in SPOKEN_TYPES:
        for m in words.finditer(text):
            if m.start() > at:
                best, at = kind, m.start()
    return best


def spoken_sizes(transcript):
    out = []
    for line in re.split(r"[;!?\n]|\.(?!\d)", transcript):
        sizes, start = list(SPOKEN_SIZE.finditer(line)), 0
        for n, m in enumerate(sizes):
            label = line[start:m.start()].strip()[-60:]
            kind, start = spoken_type(label), m.end()
            if not kind:
                label = re.split(r",|\band\b", line[m.end():sizes[n + 1].start() if n + 1 < len(sizes) else len(line)], flags=re.I)[0]
                kind = spoken_type(label)
                if kind:
                    start = m.end() + len(label)
            w, d = float(m[1]), float(m[2])
            if kind and 1 <= w <= 90 and 1 <= d <= 90:
                out.append({"type": kind, "label": digits(label), "w": w, "d": d, "unit": ("m" if m[3][0] in "mM" else "ft") if m[3] else "", "used": False})
    return out


def spoken_stairs(text):
    if re.search(r"\b(?:u[\s-]*shap(?:e|ed)|dog[\s-]*leg(?:ged)?|switch[\s-]*back|180[\s-]*(?:deg(?:ree)?s?|°)|turns?\s+back)\b", text, re.I):
        return "u"
    if re.search(r"\b(?:l[\s-]*shap(?:e|ed)|quarter[\s-]*turn|90[\s-]*(?:deg(?:ree)?s?|°))\b", text, re.I):
        return "l"
    return "straight" if re.search(r"\bstraight[\s-]*(?:stair|flight|run)\b", text, re.I) else None


def said_sizes(rooms, transcript, unit):
    """What was said is the size: first number across, second down the plan. Room number -> size in metres."""
    metres, feet = re.search(r"\bmet(?:er|re)s?\b", transcript, re.I), re.search(r"\b(?:ft|feet|foot)\b", transcript, re.I)
    sizes = [] if unit in ("cm", "in") else spoken_sizes(transcript)
    all_feet = feet or (not metres and unit != "m" and (unit == "ft" or any(max(d["w"], d["d"]) > 9 for d in sizes)))
    for d in sizes:
        k = IN_METRES[d["unit"] or ("ft" if all_feet else "m")]
        d["wm"], d["dm"] = d["w"] * k, d["d"] * k
    near = lambda a, b: abs(a - b) <= max(0.06, b * 0.03)
    pair = lambda r, w, d: near(r["wm"], w) and near(r["dm"], d)
    halls, shared = ("living", "hallway"), ("living", "dining", "kitchen")
    fits = lambda kind, d: d["type"] == kind or (kind in halls and d["type"] in halls) or (kind == "open" and d["type"] in shared) or (d["type"] == "open" and kind in shared)
    sized = lambda r: number(r.get("wm"), 1, 90) and number(r.get("dm"), 1, 90)
    asked = [(i, r, r["t"] if r.get("t") in TYPES else "other", digits(r["n"].strip()) if isinstance(r.get("n"), str) else "") for i, r in sorted(rooms.items()) if not re.search(r"\bstair", str(r.get("n") or ""), re.I)]

    def by_label(r, kind, name):
        named = [d for d in sizes if name and name in d["label"]]
        return named if len(named) == 1 and sum(q[3] == name for q in asked) == 1 else []

    free = lambda kind: [d for d in sizes if not d["used"] and fits(kind, d)]
    rules = (
        by_label,
        lambda r, kind, name: [d for d in free(kind) if pair(r, d["w"], d["d"]) or pair(r, d["wm"], d["dm"])] if sized(r) else [],
        lambda r, kind, name: [d for d in free(kind) if pair(r, d["d"], d["w"]) or pair(r, d["dm"], d["wm"])] if sized(r) else [],
        lambda r, kind, name: [] if sized(r) else free(kind))
    said = {}
    for rule in rules:
        for i, r, kind, name in asked:
            d = next(iter(rule(r, kind, name)), None) if i not in said else None
            if d and not d["used"] and 1 <= d["wm"] <= 30 and 1 <= d["dm"] <= 30:
                d["used"], said[i] = True, d
    return said


def keep_openings(rooms, tags_of):
    """Windows never stay on a wall between two rooms, and no window is drawn twice."""
    shared = [set() for _ in rooms]
    for i, room in enumerate(rooms[1:], 1):
        if room["parent"] >= 0 and side(room["side"]):
            shared[room["parent"]].add(room["side"])
            shared[i].add((room["side"] + 2) % 4)
    for i, room in enumerate(rooms):
        kept = []
        for tag in tags_of(i):
            at = tag["side"]
            if at in shared[i]:
                if tag["type"] != "window":
                    continue
                at = next((s for s in ((at + 2) % 4, 0, 2, 1, 3) if s not in shared[i] and not any(k["side"] == s and k["type"] == "window" for k in kept)), None)
                if at is None:
                    continue
            if tag["type"] == "window" and any(k["type"] == "window" and k["side"] == at and abs(k["fraction"] - tag["fraction"]) < 0.35 for k in kept):
                continue
            kept.append({**tag, "side": at})
        room["tags"] = kept


def openings(found, wall):
    good = [o for o in dicts(found) if o.get("k") in OPENINGS and side(o.get(wall)) and number(o.get("p"), 0.1, 0.9)]
    return [{"type": o["k"], "side": int(o[wall]), "fraction": o["p"], "size": 0.9 if o["k"] == "door" else 1.2, "suggested": True} for o in good[:8]]


def expand_layout(a, room_count=0):
    a = a if isinstance(a, dict) else {}
    raw = a["rooms"] if isinstance(a.get("rooms"), list) else []
    count, given = min(12, room_count or len(raw)), {}
    if room_count:
        for r in dicts(raw):
            if whole(r.get("i"), 0, count - 1):
                given.setdefault(int(r["i"]), r)
    else:
        given = {i: r for i, r in enumerate(raw[:count]) if isinstance(r, dict)}
    transcript, stair_check = tidy(a.get("tx"), 1500), tidy(a.get("stairCheck"), 240)
    stair_words = bool(re.search(r"\b(?:stair(?:case|way|well|s)?|steps?\s+(?:up|down)|upstairs|downstairs|first\s+floor|second\s+floor|upper\s+floor|ground\s+floor|mezzanine|duplex|two[\s-]*(?:storey|story)|multi[\s-]*(?:storey|story))\b", transcript, re.I))
    has_floors = isinstance(a.get("floors"), int) and not isinstance(a.get("floors"), bool)
    force_single = a.get("floors") == 1 or (has_floors and bool(re.match(r"^\s*none\b", stair_check, re.I)) and not stair_words)
    floors = [0 if force_single else (int(given[i]["fl"]) if i in given and whole(given[i].get("fl"), 0, 5) else 0) for i in range(count)]
    levels = sorted(set(floors))
    floors, many = [levels.index(f) for f in floors], len(levels) > 1
    order = sorted(range(count), key=lambda i: (floors[i], i)) if many else list(range(count))
    new = {old: i for i, old in enumerate(order)}
    unit = str(a.get("u")).lower() if str(a.get("u")).lower() in IN_METRES else ""
    said = said_sizes(given, transcript, unit)
    # The AI sometimes gives feet as if they were metres.
    measured = [r for i, r in given.items() if i not in said and number(r.get("wm"), 1, 30) and number(r.get("dm"), 1, 30)]
    huge_bath = any(r.get("t") == "bathroom" and min(r["wm"], r["dm"]) >= 5.5 for r in measured)
    average = sum(r["wm"] * r["dm"] for r in measured) / len(measured) if measured else 0
    scale = IN_METRES[unit] if unit else 1
    if unit == "ft" and 0 < average < 35 and not huge_bath:
        scale = 1
    if scale == 1 and measured and not re.search(r"\bmet(?:er|re)s?\b", transcript, re.I) and (huge_bath or average > 60 or (average > 35 and re.search(r"\b(?:ft|feet|foot)\b", transcript, re.I))):
        scale = IN_METRES["ft"]
    most = {0.01: 3000, 0.0254: 1200}.get(scale, 90)
    walls, on_floor, rooms = {}, {}, []
    for i, old in enumerate(order):
        r, floor = given.get(old, {}), floors[old]
        kind = r["t"] if r.get("t") in TYPES else "other"
        size_class = r["sz"] if isinstance(r.get("sz"), str) and r["sz"] in HOME["sizes"] else HOME["defaultSize"].get(kind, "m")
        usual = HOME["sizes"][size_class].get(kind) or HOME["sizes"][size_class]["default"]
        spoken = said.get(old)
        across, down = (half_up(spoken[k] if spoken else r[k] * scale if number(r.get(k), 1, most) else 0) for k in ("wm", "dm"))
        has_across, has_down = 1 <= across <= 30, 1 <= down <= 30
        mapped = new.get(int(r["p"])) if whole(r.get("p")) else None
        parent, wall = -1, 1
        if i:
            here = on_floor.get(floor, [])
            if many and not here and floor > 0:
                below = on_floor.get(floor - 1) or [0]
                parent = mapped if mapped in below else next((k for k in below if rooms[k].get("hasStairs")), next((k for k in below if rooms[k]["type"] in ("hallway", "living")), below[-1]))
                wall = 4
            else:
                allowed = here if many else list(range(i))
                parent = mapped if mapped is not None and 0 <= mapped < i and mapped in allowed else (allowed[0] if allowed else 0)
                taken = walls.setdefault(parent, set())
                if parent > 0 and rooms[parent]["side"] < 4:
                    taken.add((rooms[parent]["side"] + 2) % 4)
                wanted = int(r["s"]) if side(r.get("s")) else (1 if i % 2 else 2)
                wall = next((s for s in (wanted, 1, 2, 0, 3) if s not in taken), wanted)
                taken.add(wall)
        on_floor.setdefault(floor, []).append(i)
        closed = ("bedroom", "bathroom", "garage")
        room = {"index": i, "type": kind, "name": tidy(r.get("n"), 32) or HOME["labels"].get(kind) or f"Room {i + 1}",
                "width": across if has_across else usual[0], "depth": down if has_down else usual[1], "measured": has_across and has_down, "sizeClass": size_class}
        if many or floor > 0:
            room["floorLevel"] = floor
        if not force_single and r.get("stair"):
            room["hasStairs"] = True
            shape = spoken_stairs(transcript) or (r["stairShape"] if r.get("stairShape") in STAIRS else None) or spoken_stairs(stair_check)
            if shape:
                room["stairShape"] = shape
        for key, name in (("from", "startSec"), ("to", "endSec")):
            if number(r.get(key), 0, 3600):
                room[name] = half_up(r[key], 1)
        if isinstance(r.get("f"), str) and r["f"] in FLOORS:
            room["floor"] = FLOORS[r["f"]]
        if isinstance(r.get("w"), str) and re.fullmatch(r"#[0-9a-fA-F]{6}", r["w"]):
            room["wall"] = r["w"].lower()
        room.update(parent=parent, side=wall, offset=0, passage=wall < 4 and bool(r.get("pass")) and kind not in closed and not (parent >= 0 and rooms[parent]["type"] in closed), tags=openings(r.get("o"), "s"))
        rooms.append(room)
    keep_openings(rooms, lambda i: rooms[i]["tags"])
    return {"rooms": rooms, "transcript": transcript, "note": tidy(a.get("note"), 160)}


OPPOSITE_REF = re.compile(r"\b(?:opposite(?:\s+to)?|across\s+from)\s+(?:the\s+|that\s+|this\s+|our\s+|my\s+)?([^,.;\n]{2,40})", re.I)


def opposite_side(rooms, i, parent, text):
    if not text:
        return None
    s, level = str(text), rooms[i].get("floorLevel") or 0
    cands = []
    for k in range(i):
        if k == parent or (rooms[k].get("floorLevel") or 0) != level:
            continue
        sibling = rooms[k]["parent"] == parent and 0 <= rooms[k]["side"] < 4
        entry = rooms[parent]["parent"] == k and 0 <= rooms[parent]["side"] < 4
        if sibling or entry:
            cands.append((k, sibling, re.sub(r"\s+", " ", digits(str(rooms[k].get("name") or ""))).strip()))
    if not cands:
        return None
    for m in OPPOSITE_REF.finditer(s):
        if re.search(r"\b(?:not|never)\s+$", s[max(0, m.start() - 8):m.start()], re.I):
            continue
        phrase = re.split(r"\b(?:we|there|you|is|are|has|have|was|lies|sits|leads|opens)\b", m[1], flags=re.I)[0].strip()
        norm = re.sub(r"\s+", " ", digits(phrase)).strip()
        if not norm:
            continue
        pick = next((c for c in reversed(cands) if c[2] and c[2] == norm), None)
        if not pick and len(norm) >= 4:
            hits = [c for c in cands if c[2] and norm in c[2]]
            if len(hits) == 1:
                pick = hits[0]
        if not pick:
            kind = spoken_type(phrase)
            if kind:
                pick = next((c for c in reversed(cands) if c[1] and rooms[c[0]].get("type") == kind), None) or next((c for c in reversed(cands) if rooms[c[0]].get("type") == kind), None)
        if pick:
            return (rooms[pick[0]]["side"] + 2) % 4 if pick[1] else rooms[parent]["side"]
    return None


def apply_orientation(base, orient):
    """Turns taken while walking ("left", "straight" ...) become walls of the plan."""
    if not isinstance(orient, dict):
        return {"rooms": base, "orientNote": ""}
    rooms, links, meta = [{**r, "tags": [dict(t) for t in dicts(r.get("tags"))]} for r in base], {}, {}
    for l in dicts(orient.get("links")):
        if whole(l.get("i"), 1, len(rooms) - 1):
            links.setdefault(int(l["i"]), l)
    for m in dicts(orient.get("rooms")):
        if whole(m.get("i"), 0, len(rooms) - 1):
            meta.setdefault(int(m["i"]), m)
    collapse = orient.get("verifiedFloors") == 1 and not isinstance(orient.get("verifiedFloors"), bool) and any((r.get("floorLevel") or 0) > 0 or r.get("hasStairs") for r in rooms)
    if collapse:
        for r in rooms:
            r["floorLevel"] = 0
            r.pop("hasStairs", None)
            r.pop("stairShape", None)
    heading, walls, closed = [1] * len(rooms), {}, ("bedroom", "bathroom", "garage")
    turns = {"straight": 0, "right": 1, "back": 2, "left": 3}
    for i, room in enumerate(rooms[1:], 1):
        if room["side"] == 4 and not collapse:
            continue
        if i not in links and room["side"] < 4:
            continue
        link, level = links.get(i), room.get("floorLevel") or 0
        parent = int(link["from"]) if link and whole(link.get("from"), 0, i - 1) and (rooms[int(link["from"])].get("floorLevel") or 0) == level else room["parent"]
        turn = link.get("turn") if link and isinstance(link.get("turn"), str) else ""
        taken = walls.setdefault(parent, set())
        if parent > 0 and rooms[parent]["side"] < 4:
            taken.add((rooms[parent]["side"] + 2) % 4)
        opp = opposite_side(rooms, i, parent, link.get("transcriptCheck")) if link else None
        wanted = opp if opp is not None and opp not in taken else (heading[parent] + turns.get(turn, 0)) % 4
        wall = next((s for s in (wanted, 1, 0, 2, 3) if s not in taken), wanted)
        taken.add(wall)
        room["parent"], room["side"], heading[i] = parent, wall, wall
        private = room.get("type") in closed or rooms[parent].get("type") in closed
        seen = link["exitCheck"] if link and isinstance(link.get("exitCheck"), str) else ""
        door = re.search(r"\bdoor(?:way)?\b", seen, re.I) and not re.search(r"\bno\s+door\b", seen, re.I)
        if link and isinstance(link.get("pass"), bool):
            room["passage"] = link["pass"] and not private and not (door and room.get("passage") is False)
        elif private:
            room["passage"] = False
    keep_openings(rooms, lambda i: openings(meta[i]["o"], "side") if i in meta and isinstance(meta[i].get("o"), list) and meta[i]["o"] else rooms[i]["tags"])
    for i, m in meta.items():
        if side(m.get("facing")):
            rooms[i]["facing"] = int(m["facing"])
    return {"rooms": rooms, "orientNote": tidy(orient.get("orientNote"), 200)}


def expand_questions(orient, room_count=0):
    limit = room_count if isinstance(room_count, int) and room_count > 0 else 12
    kinds, out = ("storeys", "stairs", "connect", "side", "door"), []
    for item in dicts(orient.get("questions") if isinstance(orient, dict) else []):
        kind, q = item.get("kind"), tidy(item.get("q"), 140)
        if kind not in kinds or not q:
            continue
        row = {"kind": kind}
        if whole(item.get("room"), 0, limit - 1):
            row["room"] = int(item["room"])
        if whole(item.get("target"), 0, limit - 1):
            row["target"] = int(item["target"])
        row["q"] = q
        why = tidy(item.get("why"), 160)
        if why:
            row["why"] = why
        out.append(row)
        if len(out) >= 4:
            break
    return out


def meta_text(meta):
    m = meta if isinstance(meta, dict) else {}
    boxes = [c for c in (m.get("candidates") if isinstance(m.get("candidates"), list) else [])[:16] if isinstance(c, dict)]
    two = lambda v: round(v, 2) if number(v) else None
    short = lambda d: {k: v for k, v in d.items() if v not in (None, "", [])}
    return json.dumps(short({"guess": clean(m.get("type"), 12), "ratio": two(m.get("ratio")), "boxes": [short({"n": i + 1, "k": clean(c.get("type"), 8), "s": two(c.get("side")), "p": two(c.get("fraction")), "c": two(c.get("conf"))}) for i, c in enumerate(boxes)], "said": clean(m.get("voice"), 300)}), separators=(",", ":"), ensure_ascii=False)


class VideoEngine:
    def __init__(self, folder, extract_text, env=os.environ, call=None, now=time.time):
        self.folder, self.extract, self.env, self.now, self.call = Path(folder), extract_text, env, now, call or self.gemini
        self.lock, self.turn, self.waiting = threading.RLock(), threading.Lock(), 0
        self.hits = self.misses = 0
        self.skip, self.pause = {}, 1.6  # models that have used up their day, and the wait when Google is busy
        self.caps = {"dailyRequestCap": cap(env, "AI_DAILY_REQUEST_CAP", 200), "rpmCap": cap(env, "AI_RPM_CAP", 10), "dailyTokenCap": cap(env, "AI_DAILY_TOKEN_CAP", 150_000)}
        saved, answers = self.load("ai-budget.json"), self.load("video-cache.json")
        saved = saved if isinstance(saved, dict) else {}
        self.day, self.counts = self.today(), dict.fromkeys(COUNTS, 0)
        if saved.get("day") == self.day:
            self.counts.update({k: saved[k] for k in COUNTS if number(saved.get(k), 0)})
        self.recent = [t for t in saved.get("recentRequests") or [] if number(t)]
        self.answers = {e[0]: e[1] for e in (answers if isinstance(answers, list) else [])[-MOST:] if isinstance(e, list) and len(e) == 2 and isinstance(e[0], str) and HASH.fullmatch(e[0]) and isinstance(e[1], dict)}

    def load(self, name):
        try:
            return json.loads((self.folder / name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def keep(self, name, data):
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            new = self.folder / (name + ".tmp")
            new.write_text(json.dumps(data), encoding="utf-8")
            new.replace(self.folder / name)
        except OSError as e:
            print("Video engine could not save", name, e, file=sys.stderr)

    def today(self):
        return datetime.fromtimestamp(self.now(), timezone.utc).strftime("%Y-%m-%d")

    def save(self):
        self.keep("ai-budget.json", {"day": self.day, **self.counts, "recentRequests": self.recent})

    def fresh(self):
        if self.day != self.today():
            self.day, self.counts = self.today(), dict.fromkeys(COUNTS, 0)
        self.recent = [t for t in self.recent if 0 <= self.now() * 1000 - t < 60_000]

    def blocked(self, tokens):
        self.fresh()
        tomorrow = (datetime.strptime(self.day, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%dT00:00:00Z")
        if self.counts["requestsToday"] >= self.caps["dailyRequestCap"]:
            return "daily_request_cap", tomorrow
        if self.counts["tokensToday"] + tokens > self.caps["dailyTokenCap"]:
            return "daily_token_cap", tomorrow
        if len(self.recent) >= self.caps["rpmCap"]:
            return "rpm_cap", datetime.fromtimestamp((self.recent[0] if self.recent else self.now() * 1000) / 1000 + 60, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return None

    def reserve(self, tokens):
        with self.lock:
            self.fresh()
            self.counts["requestsToday"] += 1
            self.counts["tokensToday"] += tokens
            self.recent.append(int(self.now() * 1000))
            self.save()

    def reconcile(self, actual, reserved):
        with self.lock:
            self.fresh()
            self.counts["tokensToday"] = max(0, self.counts["tokensToday"] + actual - reserved)
            self.save()

    def budget(self):
        with self.lock:
            self.fresh()
            return {"day": self.day, **self.counts, "requestsLastMinute": len(self.recent), "caps": self.caps}

    def note(self, name):
        with self.lock:
            self.fresh()
            self.counts[name] += 1
            self.save()

    def local(self, reason, **more):
        self.note("fallbacksToday")
        return {"source": "local-fallback", "reason": reason, "patch": None, **more, "budget": self.budget()}

    def gemini(self, body, seconds):
        request = urllib.request.Request(self.env.get("GEMINI_URL") or "https://generativelanguage.googleapis.com/v1beta/interactions", json.dumps(body).encode(), {
            "x-goog-api-key": self.env["GEMINI_API_KEY"], "Content-Type": "application/json", "Api-Revision": "2026-05-20"})
        try:
            with urllib.request.urlopen(request, timeout=seconds) as response:
                return 200, json.loads(response.read())
        except urllib.error.HTTPError as e:
            return e.code, None

    def models(self):
        backup = self.env.get("GEMINI_BACKUP") if self.env.get("GEMINI_BACKUP") is not None else "gemini-3.8-flash,gemini-3.5-flash-lite"
        return [self.env.get("AI_VIDEO_MODEL") or "gemini-3.5-flash-lite", *(m.strip() for m in backup.split(",") if m.strip())]

    def layout_models(self):
        first = [m.strip() for m in (self.env.get("AI_LAYOUT_MODEL") or "").split(",") if m.strip()]
        return [m for m in (*first, "gemini-3.8-flash", self.env.get("GEMINI_MODEL"), *self.models(), "gemini-3.5-flash-lite") if m]

    def ask(self, image, mime_type, text, request=REQUEST, models=None, most=0, seconds=SECONDS, per_try=35, thinking=("low", "minimal"), audio=None, patient=False):
        most, end, busy, tries = most or int(cap(self.env, "AI_VIDEO_MAX_OUTPUT_TOKENS", 320)) or 320, time.monotonic() + seconds, False, 0
        parts = [{"type": "text", "text": request["prompt"]}, {"type": "text", "text": text}, {"type": "image", "data": image, "mime_type": mime_type}]
        if audio:
            parts.append({"type": "audio", "data": audio["data"], "mime_type": audio["mimeType"]})
        names = list(dict.fromkeys(models or self.models()))
        names = [m for m in names if self.skip.get(m, 0) <= self.now()] or names
        for turn in range(3 if patient else 1):
            if turn:  # Google was busy: wait a little and try the small model again
                if not busy or end - time.monotonic() < 5:
                    break
                time.sleep(turn * self.pause)
                names = ["gemini-3.5-flash-lite"]
            for model in names:
                left = end - time.monotonic()
                if left < 1:
                    return None
                if tries:  # every try counts as a request at Google
                    with self.lock:
                        if self.blocked(0):
                            return None
                        self.reserve(0)
                tries += 1
                try:
                    status, data = self.call({
                        "model": model, "store": False, "input": parts,
                        # Thinking counts towards the limit on the answer. The small models allow "minimal"; "low" could use up all of it.
                        "generation_config": {"thinking_level": thinking["flash-lite" in model], "max_output_tokens": most},
                        "response_format": {"type": "text", "mime_type": "application/json", "schema": request["schema"]}}, min(left, per_try))
                except (OSError, ValueError) as e:  # also a timeout
                    print("Video engine:", model, type(e).__name__, file=sys.stderr)
                    continue
                if data is not None:
                    return model, data
                print("Video engine: Gemini error", model, status, file=sys.stderr)
                if status == 429 and patient:
                    self.skip[model] = self.now() + 300
                if status not in (404, 429, 500, 502, 503, 504):
                    return None
                busy = busy or status == 503
        return None

    def check(self, b, most):
        image, mime_type = b.get("image"), b.get("mimeType")
        if not isinstance(b.get("hash"), str) or not HASH.fullmatch(b["hash"]):
            raise Problem(400, "Bad request.")
        if not isinstance(mime_type, str) or not re.fullmatch(r"image/(jpeg|png|webp)", mime_type) or not isinstance(image, str) or not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", image):
            raise Problem(400, "Send a PNG, JPEG or WebP image.")
        if len(image) * 0.75 > most:
            raise Problem(413, "That image is too large.")
        return image, mime_type

    def answer(self, key, est, ask, use, show=lambda kept: kept, **empty):
        """A remembered answer, or a new one within the limits. `use` makes what is remembered, `show` what is sent back."""
        key = hashlib.sha256(key.encode()).hexdigest()
        with self.lock:
            known = self.answers.pop(key, None)
            if known:
                self.answers[key], self.hits = known, self.hits + 1
            else:
                self.misses += 1
        if known:
            self.note("cacheHitsToday")
            return {"source": "cache", **show(known), "budget": self.budget()}
        if not self.env.get("GEMINI_API_KEY"):
            return self.local("ai_disabled", **empty)
        with self.lock:
            stop = self.blocked(est) or (("queue_busy", None) if self.waiting >= WAITING else None)
            if not stop:
                self.reserve(est)
                self.waiting += 1
        if stop:
            return self.local(stop[0], resetsAt=stop[1], **empty)
        try:
            with self.turn:
                got = ask()
        finally:
            with self.lock:
                self.waiting -= 1
        if not got:
            self.reconcile(0, est)
            return self.local("provider_unavailable", **empty)
        model, data = got
        spent = (data.get("usage") or {}).get("total_tokens") if isinstance(data, dict) else None
        if number(spent, 0):
            self.reconcile(spent, est)
        try:
            compact = json.loads(self.extract(data))
            if not isinstance(compact, dict):
                raise ValueError
        except (ValueError, AttributeError, TypeError):
            return self.local("unreadable_answer", **empty)
        kept = use(compact)
        if kept is None:
            return self.local("empty_layout", **empty)
        result = {"modelUsed": model, **kept}
        with self.lock:
            self.answers[key] = result
            while len(self.answers) > MOST:
                self.answers.pop(next(iter(self.answers)))
            self.keep("video-cache.json", list(self.answers.items()))
        return {"source": "ai", **show(result), "budget": self.budget()}

    # The answers are kept under a number made here from the picture itself. A number sent by a browser could point to someone else's room.
    def analyze(self, b):
        image, mime_type = self.check(b, 800_000)
        text = meta_text(b.get("meta"))
        return self.answer(image + text, math.ceil((len(text) + 1200) / 4) + 260, lambda: self.ask(image, mime_type, text), expand)

    def analyze_layout(self, b):
        image, mime_type = self.check(b, 1_200_000)
        audio, m = b.get("audio"), b.get("meta") if isinstance(b.get("meta"), dict) else {}
        if audio is not None:
            if not isinstance(audio, dict) or not isinstance(audio.get("mimeType"), str) or not re.fullmatch(r"audio/(wav|mp3|mpeg|ogg|webm|mp4|aac)", audio["mimeType"]) or not isinstance(audio.get("data"), str) or not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", audio["data"]):
                raise Problem(400, "Bad audio clip.")
            if len(audio["data"]) * 0.75 > 3_000_000:
                raise Problem(413, "That audio clip is too large.")
        two = lambda v: round(v, 2) if number(v) else None
        short = lambda d: {k: v for k, v in d.items() if v not in (None, "")}
        count = int(m["roomCount"]) if whole(m.get("roomCount"), 2, 12) else 0
        parts = m["segments"][:12] if isinstance(m.get("segments"), list) else []
        text = json.dumps(short({"durationSec": two(m.get("durationSec")), "roomsHint": count or None, "hasAudio": bool(audio),
                                 "segments": [short({"i": i, "from": two(s.get("from")), "to": two(s.get("to")), "said": clean(s.get("voice"), 120)}) for i, s in enumerate(parts) if isinstance(s, dict)],
                                 "said": clean(m.get("voice"), 240)}), separators=(",", ":"), ensure_ascii=False)
        long = min(m["durationSec"], 600) if number(m.get("durationSec"), 1) else 60
        est = math.ceil((len(text) + 3200) / 4) + (math.ceil(long * 28) if audio else 0) + 900

        def use(compact):
            layout = expand_layout(compact, count)
            return {"layout": layout} if layout["rooms"] else None

        return self.answer("layout:v7:" + image + text + (audio["data"] if audio else ""), est, lambda: self.ask(
            image, mime_type, text, HOME["layout"], self.layout_models(), 3200, 95, 40, ("medium", "medium"), audio, True), use, layout=None)

    def orient_layout(self, b):
        image, mime_type = self.check(b, 1_200_000)
        rooms = b.get("rooms")
        if not isinstance(rooms, list) or not 2 <= len(rooms) <= 12:
            raise Problem(400, "Expected 2 to 12 rooms.")
        good = lambda i, r: isinstance(r, dict) and (not i or (whole(r.get("parent"), 0, i - 1) and whole(r.get("side"), 0, 4))) and (r.get("tags") is None or isinstance(r["tags"], list) and all(isinstance(t, dict) and side(t.get("side")) and number(t.get("fraction")) and isinstance(t.get("type"), str) for t in r["tags"]))
        if not all(good(i, r) for i, r in enumerate(rooms)):
            raise Problem(400, "Bad request.")
        # The first guess of the connections is not sent along, or the second look would only repeat it.
        rooms = [{"side": 1, "parent": -1, **r} for r in rooms]
        rooms[0].update(side=1, parent=-1)
        level = lambda r: int(r["floorLevel"]) if whole(r.get("floorLevel"), 0, 5) else 0
        many = any(level(r) for r in rooms)
        short = lambda d: {k: v for k, v in d.items() if v is not None}
        two = lambda v: round(v, 2) if number(v) else None
        text = json.dumps(short({"rooms": [short({"i": i, "name": clean(r.get("name"), 32) or f"Room {i + 1}", "type": clean(r.get("type"), 16) or "other", "fl": level(r) if many else None, "stair": True if r.get("hasStairs") else None, "from": two(r.get("startSec")), "to": two(r.get("endSec"))}) for i, r in enumerate(rooms)],
                                 "transcript": clean(b.get("transcript"), 1500) or None}), separators=(",", ":"), ensure_ascii=False)
        # Only the turns are remembered: the rooms come from the browser, and their sizes may differ the next time.
        models = [*([m.strip() for m in (self.env.get("AI_ORIENT_MODEL") or "").split(",") if m.strip()]), *self.layout_models()]
        return self.answer("orient:v7:" + image + text, math.ceil((len(text) + 2800) / 4) + 1500, lambda: self.ask(
            image, mime_type, text, HOME["orient"], models, 3200, 85, 38, ("medium", "medium"), None, True),
            lambda compact: {"orient": compact}, lambda kept: {**kept, **apply_orientation(rooms, kept["orient"]), "questions": expand_questions(kept["orient"], len(rooms))}, orient=None)

    def stats(self):
        with self.lock:
            return {"budget": self.budget(), "cache": {"hits": self.hits, "misses": self.misses, "size": len(self.answers)}, "queue": {"running": int(self.turn.locked()), "pending": max(0, self.waiting - 1)}}

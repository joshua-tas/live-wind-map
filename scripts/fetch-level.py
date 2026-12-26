#!/usr/bin/env python3
"""Bureau of Meteorology water level gauges (config/site.json -> levels) -> data/level.json (latest + 24 h).
Reads the river height bulletin from the Bureau's anonymous FTP server, its channel for automated access (its web pages refuse scripts).
The bulletin gives only each gauge's latest reading (metres, local time), so the 24 h history builds up run by run.
Measured only: there is no predicted tide. A gauge that cannot be read keeps what it has."""
import datetime as dt, html, json, os, re, urllib.request
from zoneinfo import ZoneInfo
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
path = lambda p: os.path.join(ROOT, p)
cfg = json.load(open(path("config/site.json")))
levels = cfg.get("levels") or {}
if not levels.get("stations"): raise SystemExit(0)
TZ = ZoneInfo(cfg["tz"])
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
ISO = "%Y-%m-%dT%H:%M:%SZ"
try: old = {s["id"]: s for s in json.load(open(path("data/level.json")))["stations"]}
except Exception: old = {}

def when(s, now):   # "10.45PM Sat" -> the latest such moment that is not in the future
    m = re.match(r"(\d{1,2})\.(\d\d)\s*([AP]M)\s+(\w{3})", s)
    if not m: return None
    h, mi, day = int(m[1]) % 12 + (12 if m[3] == "PM" else 0), int(m[2]), DAYS.index(m[4])
    local = now.astimezone(TZ)
    for back in range(8):
        d = local.date() - dt.timedelta(days=back)
        t = dt.datetime(d.year, d.month, d.day, h, mi, tzinfo=TZ)
        if d.weekday() == day and t <= now + dt.timedelta(minutes=10): return t.astimezone(dt.timezone.utc)

now = dt.datetime.now(dt.timezone.utc)
found = {}
try:
    page = urllib.request.urlopen(levels["bulletin"], timeout=30).read().decode("utf-8", "replace")
    for row in re.findall(r"<tr.*?</tr>", page, re.S):
        c = [html.unescape(re.sub(r"<[^>]+>", "", x)).strip() for x in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(c) > 3: found[c[0]] = (c[2], c[3])
except Exception as e:
    print("level bulletin failed:", e)
out = []
for st in levels["stations"]:
    h = dict(old.get(st["id"], {}).get("h", []))
    try:
        t, v = found[st["row"]]
        h[when(t, now).strftime(ISO)] = float(v)
    except Exception:
        if found: print("level %s: no reading in the bulletin" % st["id"])
    h = sorted([k, v] for k, v in h.items() if k >= (now - dt.timedelta(hours=25)).strftime(ISO))
    if h: out.append({"id": st["id"], "name": st["name"], "lat": st["lat"], "lon": st["lon"], "h": h})
    elif st["id"] in old: out.append(old[st["id"]])
if out:
    json.dump({"updated": now.strftime(ISO), "stations": out}, open(path("data/level.json"), "w"), separators=(",", ":"))
    print("level.json:", "; ".join("%s %.2f m at %s" % (s["name"], s["h"][-1][1], s["h"][-1][0]) for s in out))

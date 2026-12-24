#!/usr/bin/env python3
"""Single Hill wind station (FreeFlight Wx, near Hobart Airport) -> merged into data/lw.json with the other club stations.
Reads the station's own 24 h CSV (mph, Hobart local time) and keeps 10-minute averages. Run after fetch-livewind.sh.
The site states no reuse terms; the map credits and links it. If the fetch fails, the last good copy is kept."""
import csv, datetime as dt, io, json, math, os, urllib.request
from zoneinfo import ZoneInfo
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
path = lambda p: os.path.join(ROOT, p)
st = next((s for s in json.load(open(path("config/site.json"))).get("lw", {}).get("stations", []) if s.get("type") == "freeflightwx"), None)
if not st: raise SystemExit(0)
KN, TZ = 0.868976, ZoneInfo("Australia/Hobart")
entry = None
try:
    req = urllib.request.Request(st["csv"], headers={"User-Agent": "live-wind-map (github.com/joshua-tas/live-wind-map)"})
    bins = {}
    for r in csv.DictReader(io.StringIO(urllib.request.urlopen(req, timeout=10).read().decode("utf-8", "replace"))):
        try:
            t = dt.datetime.strptime(r["Date_Time"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=TZ).timestamp()
            v = (float(r["Windspeedmph"]), float(r["WindspeedmphMax"]), float(r["Winddir"]))
        except (ValueError, KeyError, TypeError): continue
        bins.setdefault(int(t // 600) * 600, []).append(v)
    h = []
    for t, v in sorted(bins.items()):
        x = sum(math.sin(math.radians(d)) for _, _, d in v); y = sum(math.cos(math.radians(d)) for _, _, d in v)
        h.append([dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), round(sum(a for a, _, _ in v) / len(v) * KN, 1),
                  round(max(g for _, g, _ in v) * KN, 1), round(math.degrees(math.atan2(x, y))) % 360])
    if h:
        entry = {"id": st["id"], "name": st["name"], "lat": st["lat"], "lon": st["lon"], "h": h, "kn": h[-1][1], "gust": h[-1][2], "dir": h[-1][3], "time": h[-1][0]}
        json.dump(entry, open(path("data/singlehill.json"), "w"))
except Exception as e:
    print("Single Hill failed:", e)
if entry is None and os.path.exists(path("data/singlehill.json")):
    entry = json.load(open(path("data/singlehill.json")))
if entry:
    lw = json.load(open(path("data/lw.json"))) if os.path.exists(path("data/lw.json")) else {"updated": entry["time"], "stations": []}
    lw["stations"] = [s for s in lw["stations"] if s["id"] != st["id"]] + [entry]
    json.dump(lw, open(path("data/lw.json"), "w"), separators=(",", ":"))
    print("Single Hill: %s kn at %s" % (entry["kn"], entry["time"]))

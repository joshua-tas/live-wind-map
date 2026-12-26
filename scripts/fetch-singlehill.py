#!/usr/bin/env python3
"""FreeFlight Wx wind stations (config/site.json -> lw.stations with type "freeflightwx") -> merged into data/lw.json with the other club stations.
Reads each station's own 24 h CSV (mph, the station's local time: its "tz", default Hobart) and keeps 10-minute averages. Run after fetch-livewind.sh.
The site states no reuse terms; the map credits and links it. If a fetch fails, that station's last good copy is kept."""
import csv, datetime as dt, io, json, math, os, urllib.request
from zoneinfo import ZoneInfo
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
path = lambda p: os.path.join(ROOT, p)
KN = 0.868976

def station(st):
    TZ = ZoneInfo(st.get("tz", "Australia/Hobart"))
    keep = path("data/singlehill.json" if st["id"] == "sh_singlehill" else "data/%s.json" % st["id"])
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
            json.dump(entry, open(keep, "w"))
    except Exception as e:
        print(st["name"], "failed:", e)
    if entry is None and os.path.exists(keep):
        entry = json.load(open(keep))
    if entry:
        lw = json.load(open(path("data/lw.json"))) if os.path.exists(path("data/lw.json")) else {"updated": entry["time"], "stations": []}
        lw["stations"] = [s for s in lw["stations"] if s["id"] != st["id"]] + [entry]
        json.dump(lw, open(path("data/lw.json"), "w"), separators=(",", ":"))
        print("%s: %s kn at %s" % (st["name"], entry["kn"], entry["time"]))

for st in json.load(open(path("config/site.json"))).get("lw", {}).get("stations", []):
    if st.get("type") == "freeflightwx": station(st)

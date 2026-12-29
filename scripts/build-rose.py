#!/usr/bin/env python3
"""Wind-rose summaries from the daily logs (data/log/*.csv) -> the site reads these instead of the raw CSVs.
  data/recent.json        last 7 days of readings per station: {"s": {name: [[minute_since_epoch, kn, dir], ...]}}
  data/rose/YYYY-MM.json  one file per local month: {name: {"bins": [16 directions x 5 speed bands], "calm": n}}
  data/rose/index.json    {"months": [...]}
Past months are only rebuilt when missing; the current and previous month are rebuilt every run.
Wind sources only (not model rows, currents or tide). Direction is where the wind blows FROM.
"""
import csv, glob, json, os, sys, time, datetime
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
LOG = os.path.join(ROOT, "data", "log"); OUT = os.path.join(ROOT, "data", "rose")
WIND = {"bom", "pv", "lw", "cwop", "rems_wind", "rgyc", "holfuy"}
BANDS = [(0, 7), (7, 14), (14, 21), (21, 28), (28, 999)]
os.makedirs(OUT, exist_ok=True)

def rows(path):
    with open(path, encoding="utf-8") as f:
        next(f, None)
        for line in f:
            line = line.rstrip("\n")
            try:
                t, src, id_, rest = line.split(",", 3)
                if src not in WIND: continue
                name, lat, lon, kn, gust, d = rest.rsplit(",", 5)
                if kn == "" or d == "": continue
                yield t, name, float(kn), float(d)
            except ValueError:
                continue

FIX = json.load(open(os.path.join(ROOT, "config", "site.json"), encoding="utf-8")).get("dirTable", {})
def true_dir(name, d):              # same as trueDir() in index.html; recent.json and the logs stay raw
    T = FIX.get(name)
    if not T: return d
    x = (d % 360) / 45; i = int(x) % 8; f = x - int(x)
    return (d - (T[i] * (1 - f) + T[(i + 1) % 8] * f)) % 360

def month_summary(files):
    out = {}
    for p in files:
        for t, name, kn, d in rows(p):
            o = out.setdefault(name, {"bins": [0] * 80, "calm": 0})
            if kn < 1: o["calm"] += 1; continue
            b = int(round(true_dir(name, d) / 22.5)) % 16
            k = next(i for i, (lo, hi) in enumerate(BANDS) if lo <= kn < hi)
            o["bins"][b * 5 + k] += 1
    return out

files = sorted(glob.glob(os.path.join(LOG, "????-??-??.csv")))
months = {}
for p in files: months.setdefault(os.path.basename(p)[:7], []).append(p)
keys = sorted(months)
for m in keys:
    dest = os.path.join(OUT, m + ".json")
    if os.path.exists(dest) and m not in keys[-2:]: continue
    json.dump(month_summary(months[m]), open(dest + ".tmp", "w"), separators=(",", ":")); os.replace(dest + ".tmp", dest)
json.dump({"months": keys, "updated": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")}, open(os.path.join(OUT, "index.json"), "w"))

cut = time.time() - 7 * 86400
s = {}
for p in files[-9:]:
    for t, name, kn, d in rows(p):
        ts = datetime.datetime.strptime(t, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()
        if ts >= cut: s.setdefault(name, []).append([int(ts // 60), kn, int(round(d))])
for v in s.values(): v.sort()
json.dump({"updated": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"), "s": s}, open(os.path.join(ROOT, "data", "recent.json.tmp"), "w"), separators=(",", ":"))
os.replace(os.path.join(ROOT, "data", "recent.json.tmp"), os.path.join(ROOT, "data", "recent.json"))
print("rose: %d months, recent %d stations" % (len(keys), len(s)))

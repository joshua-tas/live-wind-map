#!/usr/bin/env python3
"""Readings for testing and re-fitting flow-model-own.js: measured wind stations around the Derwent only (never model rows).
  python3 scripts/own-model-data.py OUT.json [--archive DIR]
Reads data/log/*.csv and, if given, the archive (YYYY/*.csv.gz). Output: {"st": {name: [lat, lon, elev|null]}, "r": {name: [[unix_minute, kn, dir], ...]}}"""
import argparse, datetime as dt, glob, gzip, json, os, re
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SKIP = ("openmeteo", "om", "rems_tide")                       # estimates and tide; currents are skipped below
a = argparse.ArgumentParser(); a.add_argument("out"); a.add_argument("--archive", default=""); o = a.parse_args()
T = json.load(open(os.path.join(ROOT, "data/terrain-derwent-own.json"))); st, R = {}, {}
files = glob.glob(os.path.join(ROOT, "data/log/2*.csv")) + (glob.glob(os.path.expanduser(o.archive) + "/*/2*.csv.gz") if o.archive else [])
for f in sorted(files):
    with (gzip.open(f, "rt", encoding="utf-8") if f.endswith(".gz") else open(f, encoding="utf-8")) as fh:
        next(fh, None)
        for ln in fh:
            try:
                t, src, _, rest = ln.rstrip("\n").split(",", 3)
                if src in SKIP or src.startswith("rems_cur"): continue
                name, la, lo, kn, _, d = rest.rsplit(",", 5)
                if not kn or not d: continue
                la, lo = float(la), float(lo)
                if not (T["s"] - .6 < la < T["n"] + .6 and T["w"] - .7 < lo < T["e"] + .7): continue      # same reach as the page
                m = re.search(r"\((\d+) m\)", name); st[name] = [la, lo, int(m[1]) if m else None]
                R.setdefault(name, {})[int(dt.datetime.fromisoformat(t.replace("Z", "+00:00")).timestamp() // 60)] = [float(kn), float(d) % 360]
            except ValueError: continue
out = {"st": st, "r": {}}
for n, r in R.items():                                         # drop a sensor frozen on one non-zero reading for 12 h or more
    ks = sorted(r); run = []; bad = set()
    for k in ks + [None]:
        if run and (k is None or r[k] != r[run[-1]]):
            if r[run[0]][0] > 0 and run[-1] - run[0] >= 720: bad.update(run)
            run = []
        if k is not None: run.append(k)
    out["r"][n] = [[k] + r[k] for k in ks if k not in bad]
json.dump(out, open(o.out, "w"), separators=(",", ":")); print("%d stations, %d readings" % (len(st), sum(map(len, out["r"].values()))))

#!/usr/bin/env python3
"""Pack the files of own-model-year.py into the same format own-model-data.py writes (hourly):  python3 -I scripts/own-model-year-pack.py DIR METAR.csv OUT.json
METAR.csv = Hobart Airport (YMHB) reports from the Iowa Environmental Mesonet: cloud amount and whether it rained (hourly rain amounts are not in the BOM reports)."""
import sys, os, json, csv, glob, re, datetime as dt
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); D, METAR, OUT = sys.argv[1:4]
C = json.load(open(os.path.join(ROOT, "config/site.json"))); B = json.load(open(os.path.join(ROOT, "data/terrain-derwent-own.json"))); NEAR = lambda s: B["s"] - .6 < s["lat"] < B["n"] + .6 and B["w"] - .7 < s["lon"] < B["e"] + .7
S = {{"94619": "94975"}.get(s["id"], s["id"]): s for s in C["bom"]["stations"] if NEAR(s)}      # wind: every station the page feeds to the model; weather: only the ones in data/wx.json
U = dt.timezone.utc; mins = lambda *a: int(dt.datetime(*a, tzinfo=U).timestamp() // 60)
st, R, W = {}, {}, {}; bad = 0
def put(name, lat, lon, t, kn, d):
    m = re.search(r"\((\d+) m\)", name); st[name] = [lat, lon, int(m[1]) if m else None]; R.setdefault(name, {})[t] = [kn, d % 360]
for f in sorted(glob.glob(D + "/syn-*.csv")):
    for l in open(f):
        p = l.rstrip("=\n ").split(",", 6)
        if len(p) < 7 or p[0] not in S or p[5] != "00" or not p[6].startswith("AAXX") or "NIL" in p[6]: continue
        t = mins(*map(int, p[1:6])); s = S[p[0]]; g = p[6].split(" 333")[0].split(); unit = g[1][4]
        if len(g) < 5: bad += 1; continue
        w = g[4]
        if re.fullmatch(r"[/\d]\d{4}", w):
            d, k = int(w[1:3]) * 10, int(w[3:])
            if k == 99 and len(g) > 5 and re.fullmatch(r"00\d{3}", g[5]): k = int(g[5][2:])
            k = k * (1.94384 if unit in "01" else 1)
            if k < 100 and d <= 360 and (d or not k): put(s["name"], s["lat"], s["lon"], t, round(k, 1), d)
        v = [None] * 6
        for q in g[5:]:
            if re.fullmatch(r"1[01]\d{3}", q): v[0] = int(q[2:]) / 10 * (-1 if q[1] == "1" else 1)
            elif re.fullmatch(r"2[01]\d{3}", q): v[1] = int(q[2:]) / 10 * (-1 if q[1] == "1" else 1)
            elif re.fullmatch(r"4\d{4}", q): x = int(q[1:]) / 10; v[3] = x + 1000 if x < 500 else x
        if s.get("area") == "derwent" and (v[0] is not None or v[3] is not None): W.setdefault(s["name"], {})[t] = v
reg = C["rems"] if isinstance(C["rems"], list) else [C["rems"]]
for f in sorted(glob.glob(D + "/rems-*.json")):
    r = reg[int(os.path.basename(f).split("-")[1])]; ks, _, kd = r["wind"].get("keys") or ["WS60s10m", "WS3s10m", "WD60s"]
    for m in json.load(open(f)).get("Models") or []:
        t = m["Timestamp"] // 60000; k = round(t / 60) * 60
        if t != k: continue                                    # on the hour, like the BOM reports
        x = m["FieldsJson"]
        for s in r["wind"]["stations"]:
            try: put(s["name"], s["lat"], s["lon"], k, float(x["%s.%s" % (s["eq"], ks)]), float(x["%s.%s" % (s["eq"], kd)]))
            except (KeyError, TypeError, ValueError): pass
okta = {"NCD": 0, "CLR": 0, "SKC": 0, "FEW": 2, "SCT": 4, "BKN": 6, "OVC": 8, "VV": 8}; AP = next(s for s in S.values() if s["name"] == "Hobart Airport"); ap = AP["name"]; rain = {}
for r in csv.DictReader(open(METAR)):
    q = dt.datetime.strptime(r["valid"], "%Y-%m-%d %H:%M").replace(tzinfo=U); t = int(q.timestamp() // 60); c = [okta[r[k]] for k in ("skyc1", "skyc2", "skyc3", "skyc4") if r[k] in okta]
    k = -(-t // 60) * 60; rain[k] = rain.get(k, 0) or int(bool(re.search("RA|DZ", r["wxcodes"])))
    if t % 60: continue
    n = lambda k: float(r[k]) if r[k] else None; w = W.setdefault(ap, {}).setdefault(t, [None] * 6); w[4] = max(c) if c else None      # the airport's hourly reports are mostly empty: its half-hourly aviation reports have it all
    if w[0] is None and n("tmpf") is not None: w[0] = round((n("tmpf") - 32) / 1.8, 1)
    if w[1] is None and n("dwpf") is not None: w[1] = round((n("dwpf") - 32) / 1.8, 1)
    if w[3] is None and n("alti") is not None: w[3] = round(n("alti") * 33.8639, 1)
    if n("sknt") is not None and n("drct") is not None and t not in R.get(ap, {}): put(ap, AP["lat"], AP["lon"], t, n("sknt"), n("drct"))
tot = 0
for t in sorted(W.get(ap, {})): tot += rain.get(t, 0); W[ap][t][5] = tot                 # hours with rain so far: the difference over an hour is "rained in the last hour"
frozen = 0; r_ = {}
for n, r in R.items():                                          # same rule as own-model-data.py: a sensor stuck on one non-zero reading for 12 h
    ks = sorted(r); run = []; out = set()
    for k in ks + [None]:
        if run and (k is None or r[k] != r[run[-1]]):
            if r[run[0]][0] > 0 and run[-1] - run[0] >= 720: out.update(run)
            run = []
        if k is not None: run.append(k)
    frozen += len(out); r_[n] = [[k] + r[k] for k in ks if k not in out]
sst = []
for f in sorted(glob.glob(D + "/sst-*.txt")):
    v = [int(x) / 100 for ln in re.findall(r"^\[0\]\[\d+\],(.*)$", open(f).read(), re.M) for x in ln.split(",") if -300 <= int(x) <= 4500]
    if len(v) >= 4: y = os.path.basename(f)[4:14].split("-"); sst.append([mins(*map(int, y), 12), round(sum(v) / len(v), 2)])
tide = {}
for f in glob.glob(D + "/tide-*.html"):
    for a, h in re.findall(r'data-time-utc="([^"]+)".*?class="height[^"]*">\s*(-?[\d.]+) m', open(f).read(), re.S): tide[int(dt.datetime.fromisoformat(a.replace("Z", "+00:00")).timestamp() // 60)] = float(h)
pos = {s["name"]: s for s in S.values()}
wx = {"st": {n: {"lat": pos[n]["lat"], "lon": pos[n]["lon"], "h": [[t] + v for t, v in sorted(h.items())]} for n, h in W.items()}, "sst": sst, "tide": [[t, tide[t]] for t in sorted(tide)]}
json.dump({"st": st, "r": r_, "wx": wx}, open(OUT, "w"), separators=(",", ":"))
print("frozen %d, unreadable %d, sea days %d, tide times %d" % (frozen, bad, len(sst), len(tide)))
for n, r in sorted(r_.items()): k = [x[1] for x in r] or [0]; print("%-38s wind %5d (%3.0f%% of year) mean %5.1f max %5.1f | temp %5d pressure %5d" % (n, len(r), len(r) / 87.6, sum(k) / len(k), max(k), sum(v[0] is not None for v in W.get(n, {}).values()), sum(v[3] is not None for v in W.get(n, {}).values())))

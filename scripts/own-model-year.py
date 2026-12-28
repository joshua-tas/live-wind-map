#!/usr/bin/env python3
"""One year of measured readings to train the Derwent look-ahead on (only needed when re-training from scratch).
   python3 scripts/own-model-year.py DIR bom|tasports|sst|tide [FROM TO]     FROM/TO = YYYY-MM-DD, default the last 365 days
BOM's hourly station reports (SYNOP, as BOM sends them out) come from Ogimet's public archive; TasPorts wind from its own server;
sea temperature (RAMSSA) and tide tables from BOM. One request at a time with pauses; files already in DIR are not fetched again."""
import sys, os, json, time, re, urllib.request, urllib.parse, datetime as dt
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); D, what = sys.argv[1], sys.argv[2]; os.makedirs(D, exist_ok=True)
T1 = dt.date.fromisoformat(sys.argv[4]) if len(sys.argv) > 4 else dt.date.today(); T0 = dt.date.fromisoformat(sys.argv[3]) if len(sys.argv) > 3 else T1 - dt.timedelta(365)
C = json.load(open(os.path.join(ROOT, "config/site.json")))
B = json.load(open(os.path.join(ROOT, "data/terrain-derwent-own.json"))); NEAR = lambda s: B["s"] - .6 < s["lat"] < B["n"] + .6 and B["w"] - .7 < s["lon"] < B["e"] + .7      # every station the page feeds to the model
def get(u, tries=4):
    for i in range(tries):
        try: return urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=300).read().decode("utf-8", "replace")
        except Exception as e: err = e; time.sleep(8 * (i + 1))
    print("  failed:", str(err)[:80], flush=True); return None
def save(name, f, pause):
    p = os.path.join(D, name)
    if os.path.exists(p): return
    s = f()
    if s: open(p + ".part", "w").write(s); os.replace(p + ".part", p); print(name, len(s), flush=True)
    time.sleep(pause)
if what == "bom":
    ids = {{"94619": "94975"}.get(s["id"], s["id"]) for s in C["bom"]["stations"] if NEAR(s)}     # Hobart Airport: page number -> number used in the reports
    def pull(pre, a, b):                                      # a number range at once, one calendar month at a time (longer spans come back with days missing); keep ours
        t = get("https://www.ogimet.com/cgi-bin/getsynop?block=%s&begin=%s0000&end=%s2359" % (pre, a.strftime("%Y%m%d"), (b - dt.timedelta(1)).strftime("%Y%m%d")))
        r = "".join(l + "\n" for l in (t or "").splitlines() if l[:5] in ids)
        if not r: print("  %s %s: no reports in the reply: %r; run again later" % (pre, a, (t or "")[:120]), flush=True)
        return r
    for pre in sorted({i[:3] for i in ids} if len(sys.argv) < 6 else {sys.argv[5]}):
        a = T0
        while a < T1: b = min(T1, (a.replace(day=1) + dt.timedelta(32)).replace(day=1)); save("syn-%s-%s.csv" % (pre, a), lambda: pull(pre, a, b), 10); a = b
if what == "tasports":
    for k, r in enumerate(C["rems"] if isinstance(C["rems"], list) else [C["rems"]]):
        if not any(-43.7 < s["lat"] < -42.4 for s in r["wind"]["stations"]): continue
        a = T0
        while a < T1:
            b = min(T1, a + dt.timedelta(7)); P = {"viewid": r["wind"]["view"], "timestamp": b.isoformat() + "T00:00:00.000Z", "duration": (b - a).days * 86400000, "retrieveLatest": False, "timeOffset": 0, "minInterval": "00:10:00", "decimateData": False, "padMissingValues": False}
            save("rems-%d-%s.json" % (k, a), lambda: get(r["api"] + "?" + urllib.parse.urlencode({"Parameters": json.dumps(P)})), 1); a = b
if what == "tide":
    a = T0
    while a < T1:
        save("tide-%s.html" % a, lambda: get("https://www.bom.gov.au/australia/tides/print.php?aac=TAS_TP003&type=tide&date=%s&region=TAS&tz=UTC&days=7" % a.strftime("%d-%m-%Y")), 1.5); a += dt.timedelta(7)
if what == "sst":
    U = "https://thredds.aodn.org.au/thredds/"; S = "IMOS/SRS/SST/ghrsst/L4/RAMSSA/%d/"; files = []
    for y in range(T0.year, T1.year + 1): files += sorted(set(re.findall(r'(\d{14}-ABOM-L4_GHRSST[^"/<>]*?\.nc)', get(U + "catalog/" + S % y + "catalog.html") or "")))
    for f in files:
        d = dt.date(int(f[:4]), int(f[4:6]), int(f[6:8]))
        if T0 <= d < T1 and d.toordinal() % 3 == 0: save("sst-%s.txt" % d, lambda: get(U + "dodsC/" + S % d.year + f + ".ascii?analysed_sst%5B0%5D%5B319:1:322%5D%5B1049:1:1052%5D"), .3)     # every third day: it changes slowly

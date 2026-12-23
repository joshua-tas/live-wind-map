#!/usr/bin/env python3
"""BOM weather for the Derwent look-ahead -> data/wx.json (last 3 days, read by the page) and data/log-wx/YYYY-MM-DD.csv (kept for good).
  python3 scripts/fetch-wx.py [--if-older MINUTES] [--sst-days N]
Air temperature, dew point, humidity, pressure, cloud, rain: BOM station observations (the same pages as the wind). BOM keeps only 72 h, so run it often.
Sea temperature: BOM's daily RAMSSA satellite and buoy analysis, mean of Storm Bay, from the IMOS server. Tide: BOM's Hobart tide table (high and low times).
Only the stations in config/site.json with area "derwent". A source that fails is skipped; what we already have is kept."""
import argparse, csv, datetime as dt, glob, json, os, re, subprocess, sys
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); OUT = os.path.join(ROOT, "data/wx.json"); LOG = os.path.join(ROOT, "data/log-wx")
HEAD = ["time_utc", "kind", "id", "name", "temp_c", "dewpoint_c", "humidity_pct", "pressure_hpa", "cloud_oktas", "rain_since_9am_mm", "sea_temp_c", "tide_m"]
THREDDS = "https://thredds.aodn.org.au/thredds/"; SST = "IMOS/SRS/SST/ghrsst/L4/RAMSSA/%d/"
a = argparse.ArgumentParser(); a.add_argument("--if-older", type=float, default=0); a.add_argument("--sst-days", type=int, default=4); o = a.parse_args()
now = dt.datetime.now(dt.timezone.utc); iso = lambda t: t.strftime("%Y-%m-%dT%H:%M:%SZ"); parse = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
if o.if_older and os.path.exists(OUT):
    if (now - parse(json.load(open(OUT))["updated"])).total_seconds() < o.if_older * 60: sys.exit(0)


def get(url, t=20):
    r = subprocess.run(["curl", "-sfg", "-m", str(t), "-A", "Mozilla/5.0 (wind-dashboard)", url], capture_output=True); return r.stdout.decode("utf-8", "replace") if r.returncode == 0 else ""


num = lambda v: None if v in (None, "", "-") else float(v) if re.fullmatch(r"-?\d+(\.\d+)?", str(v)) else 0.0 if str(v).lower() == "trace" else None
pos = {s["name"]: {"lat": s["lat"], "lon": s["lon"]} for s in json.load(open(os.path.join(ROOT, "config/site.json")))["bom"]["stations"]}
rows = {}                                                     # (time, kind, id) -> row
os.makedirs(LOG, exist_ok=True)
for f in sorted(glob.glob(LOG + "/2*.csv")):                  # every day this run could touch, so a rewritten file never loses rows
    if os.path.basename(f)[:10] < iso(now - dt.timedelta(days=o.sst_days + 14))[:10]: continue
    for r in csv.DictReader(open(f, encoding="utf-8")): rows[(r["time_utc"], r["kind"], r["id"])] = r
had = set(rows); add = lambda t, kind, id_, name, **v: rows.__setitem__((iso(t), kind, id_), dict({h: "" for h in HEAD}, time_utc=iso(t), kind=kind, id=id_, name=name, **{k: "" if x is None else "%g" % x for k, x in v.items()}))
for s in json.load(open(os.path.join(ROOT, "config/site.json")))["bom"]["stations"]:
    if s.get("area") != "derwent": continue
    p = s.get("product") or "IDT60901"
    try: data = json.loads(get("https://www.bom.gov.au/fwo/%s/%s.%s.json" % (p, p, s["id"])))["observations"]["data"]
    except (ValueError, KeyError): print("BOM %s failed" % s["id"], file=sys.stderr); continue
    for r in data:
        t = dt.datetime.strptime(r["aifstime_utc"], "%Y%m%d%H%M%S").replace(tzinfo=dt.timezone.utc)
        if t.minute % 30: continue                            # the half-hourly reports; extra ones come only in changeable weather
        v = dict(temp_c=num(r.get("air_temp")), dewpoint_c=num(r.get("dewpt")), humidity_pct=num(r.get("rel_hum")), pressure_hpa=num(r.get("press_msl")), cloud_oktas=num(r.get("cloud_oktas")), rain_since_9am_mm=num(r.get("rain_trace")))
        if any(x is not None for x in v.values()): add(t, "obs", s["id"], s["name"], **v)
# sea temperature: only days we do not have yet (one small request each)
have = {k[0][:10] for k in rows if k[1] == "sst"}
if any(iso(now - dt.timedelta(days=d))[:10] not in have for d in range(2, 2 + o.sst_days)) or o.sst_days > 4:
    first = now - dt.timedelta(days=o.sst_days + 1); files = []
    for y in {first.year, now.year}: files += re.findall(r'urlPath="([^"]+RAMSSA[^"]+\.nc)"', get(THREDDS + "catalog/" + SST % y + "catalog.xml", 40))
    for f in sorted(set(files)):
        d = dt.datetime.strptime(re.search(r"/(\d{8})\d{6}-ABOM", f)[1], "%Y%m%d").replace(hour=12, tzinfo=dt.timezone.utc)
        if d < first or iso(d)[:10] in have: continue
        body = get(THREDDS + "dodsC/" + f + ".ascii?analysed_sst[0][319:1:322][1049:1:1052]", 30)      # 43.4 to 43.2 S, 147.4 to 147.7 E
        v = [int(x) / 100 for ln in re.findall(r"^\[0\]\[\d+\],(.*)$", body, re.M) for x in ln.split(",") if -300 <= int(x) <= 4500]
        if len(v) >= 4: add(d, "sst", "ramssa", "Storm Bay (BOM RAMSSA)", sea_temp_c=round(sum(v) / len(v), 2))
# tide table: high and low waters from 8 days ago to a day ahead
tide = lambda day: re.findall(r'data-time-utc="([^"]+)".*?class="height[^"]*">\s*(-?[\d.]+) m', get("https://www.bom.gov.au/australia/tides/print.php?aac=TAS_TP003&type=tide&date=%s&region=TAS&tz=UTC&days=7" % day.strftime("%d-%m-%Y")), re.S)
if not any(k[1] == "tide" and parse(k[0]) > now + dt.timedelta(hours=36) for k in rows):
    for d in (now - dt.timedelta(days=9), now - dt.timedelta(days=2)):
        for t, h in tide(d): add(parse(t), "tide", "TAS_TP003", "Hobart (BOM tide table)", tide_m=float(h))
by = {}
for r in rows.values(): by.setdefault((parse(r["time_utc"]) + dt.timedelta(hours=10)).strftime("%Y-%m-%d"), []).append(r)
for day, rs in by.items():
    f = "%s/%s.csv" % (LOG, day)
    with open(f + ".tmp", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, HEAD, lineterminator="\n"); w.writeheader(); w.writerows(sorted(rs, key=lambda r: (r["time_utc"], r["kind"], r["id"])))
    os.replace(f + ".tmp", f)
lo = iso(now - dt.timedelta(hours=78)); m = lambda s: int(parse(s).timestamp() // 60); n = lambda r, k: float(r[k]) if r[k] != "" else None; w = {"updated": iso(now), "st": {}, "sst": [], "tide": []}
for (t, kind, _), r in sorted(rows.items()):
    if kind == "sst": w["sst"].append([m(t), n(r, "sea_temp_c")])
    elif t < lo: continue
    elif kind == "tide": w["tide"].append([m(t), n(r, "tide_m")])
    else: w["st"].setdefault(r["name"], dict(pos[r["name"]], h=[]))["h"].append([m(t)] + [n(r, k) for k in HEAD[4:10]])
w["sst"] = w["sst"][-5:]; json.dump(w, open(OUT + ".tmp", "w"), separators=(",", ":")); os.replace(OUT + ".tmp", OUT)
print("wx.json: %d stations, sea %s, %d tide times; %d new rows logged" % (len(w["st"]), w["sst"][-1:] , len(w["tide"]), len(set(rows) - had)))

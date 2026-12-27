#!/usr/bin/env python3
"""Derwent river height for the current map -> data/river.json
  python3 scripts/fetch-river.py [--if-older MINUTES]

Source: BOM river height on the Derwent below Meadowbank Dam (595012), which is above the tide.
(New Norfolk, 095066, is tidal, so its height cannot show how much water the river is carrying.)

ON_HEIGHT, set on 27 Dec 2026:
- TasPorts current meters (Risdon, both Tasman Bridge) against BOM flow at this gauge, Jun 2019 - Dec 2026:
  in the top 4 m the extra down-river flow stands clear of its usual value from about 300 m3/s.
- BOM Water Data Online 715.1 is the same gauge (heights agree exactly), with level and flow since 1974:
  300 m3/s is 3.4 m (3.26 to 3.47 in 8 days of 10), 575 is 5.1 m.
The gauge is above the tributaries; the Tyenna usually adds only 4 to 7% to the dam's flow."""
import argparse, json, os, re, subprocess, sys, datetime as dt

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "data/river.json")
HEIGHTS = "https://www.bom.gov.au/fwo/IDT60252/IDT60252.595012.tbl.shtml"
ON_HEIGHT = 3.4  # metres, 24 h mean
AEDT = dt.timezone(dt.timedelta(hours=11))  # the BOM table gives local time; an hour's error in winter does not matter here

ap = argparse.ArgumentParser()
ap.add_argument("--if-older", type=float, default=0)
o = ap.parse_args()
now = dt.datetime.now(dt.timezone.utc)
if o.if_older and os.path.exists(OUT):
    try:
        prev = json.load(open(OUT))
        if (now - dt.datetime.fromisoformat(prev["updated"].replace("Z", "+00:00"))).total_seconds() < o.if_older * 60:
            sys.exit(0)
    except (ValueError, KeyError):
        pass

r = subprocess.run(["curl", "-sfL", "-m", "40", "-A", "live-wind-map", HEIGHTS], capture_output=True)
page = r.stdout.decode("utf-8", "replace") if r.returncode == 0 else ""
rows = [(dt.datetime.strptime(d, "%d/%m/%Y %H:%M").replace(tzinfo=AEDT), float(v))
        for d, v in re.findall(r"(\d\d/\d\d/\d{4} \d\d:\d\d)\s*(?:<[^>]*>\s*)+(-?\d+\.\d+)", page)]
if not rows:
    print("river.json: no river heights, keeping previous", file=sys.stderr)
    sys.exit(0)
last, height = max(rows)
day = [v for t, v in rows if last - t <= dt.timedelta(hours=24)]
height24 = sum(day) / len(day)

result = {"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "height": height, "height24": round(height24, 2),
          "heightTime": last.isoformat(timespec="minutes"), "onHeight": ON_HEIGHT,
          "on": height24 >= ON_HEIGHT and now - last <= dt.timedelta(hours=12)}
json.dump(result, open(OUT + ".tmp", "w"), separators=(",", ":"))
os.replace(OUT + ".tmp", OUT)
print(f"river.json: below Meadowbank {result['height24']} m (24 h), outflow {'on' if result['on'] else 'off'}")

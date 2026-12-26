#!/usr/bin/env python3
"""Fetch Derwent river level/discharge from BOM Water Data Online -> data/river.json
  python3 scripts/fetch-river.py [--if-older MINUTES]

Stations:
  604053  Derwent River at New Norfolk (below Meadowbank Dam)
  604000  Derwent River at Meadowbank

Uses the BOM Water Data Online KIWIS API (public, no auth).
Falls back to BOM fwo product if KIWIS is unavailable."""
import argparse, json, os, re, subprocess, sys, datetime as dt

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "data/river.json")
a = argparse.ArgumentParser()
a.add_argument("--if-older", type=float, default=0)
o = a.parse_args()
now = dt.datetime.now(dt.timezone.utc)

if o.if_older and os.path.exists(OUT):
    try:
        prev = json.load(open(OUT))
        age = (now - dt.datetime.fromisoformat(prev["updated"].replace("Z", "+00:00"))).total_seconds()
        if age < o.if_older * 60:
            sys.exit(0)
    except (ValueError, KeyError):
        pass


def get(url, t=20):
    r = subprocess.run(["curl", "-sfg", "-m", str(t), "-A", "Mozilla/5.0 (wind-dashboard)", url], capture_output=True)
    return r.stdout.decode("utf-8", "replace") if r.returncode == 0 else ""


STATION = "604053"  # Derwent at New Norfolk
KIWIS = "http://www.bom.gov.au/waterdata/services"

result = {"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "station": STATION, "name": "Derwent River at New Norfolk"}

# Try KIWIS API for water level
try:
    # get time series id
    ts_url = f"{KIWIS}?service=kisters&type=queryServices&datasource=0&format=json&request=getTimeseriesList&station_no={STATION}&returnFields=ts_id,ts_name,parametertype_name&parametertype_name=Water%20Level"
    body = get(ts_url, 15)
    if body and body[0] == "[":
        ts = json.loads(body)
        if len(ts) > 1:
            ts_id = ts[1][0]
            # get latest values
            val_url = f"{KIWIS}?service=kisters&type=queryServices&datasource=0&format=json&request=getTimeseriesValues&ts_id={ts_id}&period=P1D&returnFields=Timestamp,Value"
            vbody = get(val_url, 15)
            if vbody and vbody[0] == "[":
                vals = json.loads(vbody)
                if len(vals) > 0 and "data" in vals[0]:
                    readings = vals[0]["data"]
                    if readings:
                        latest = readings[-1]
                        result["level"] = float(latest[1])
                        result["time"] = latest[0]
                        result["source"] = "KIWIS"
                        print(f"river.json: New Norfolk level {result['level']:.2f}m from KIWIS")
except Exception as e:
    print(f"KIWIS failed: {e}", file=sys.stderr)

# If KIWIS didn't work, try BOM waterdata observations page
if "level" not in result:
    try:
        body = get(f"https://www.bom.gov.au/waterdata/services?service=kisters&type=queryServices&datasource=0&format=json&request=getTimeseriesValues&ts_id=1860010&period=P1D&returnFields=Timestamp,Value", 15)
        if body and body[0] == "[":
            vals = json.loads(body)
            if vals and "data" in vals[0] and vals[0]["data"]:
                latest = vals[0]["data"][-1]
                result["level"] = float(latest[1])
                result["time"] = latest[0]
                result["source"] = "KIWIS-fallback"
                print(f"river.json: level {result['level']:.2f}m from KIWIS fallback")
    except Exception as e:
        print(f"KIWIS fallback failed: {e}", file=sys.stderr)

if "level" not in result:
    print("river.json: no data fetched, keeping previous", file=sys.stderr)
    sys.exit(0)

json.dump(result, open(OUT + ".tmp", "w"), separators=(",", ":"))
os.replace(OUT + ".tmp", OUT)

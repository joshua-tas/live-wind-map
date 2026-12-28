#!/usr/bin/env bash
# Fetches wind data from Holfuy stations configured in config/site.json -> holfuy.stations.
# Uses the public graph-data JS file (tdarr<id>.js) which returns ~5 days of history at ~2 min intervals.
# Speed/gust come in km/h and are converted to knots. Writes data/holfuy.json in the standard format:
#   {"updated":"…","stations":[{id,name,lat,lon,kn,gust,dir,time,h:[[time,kn,gust,dir],...]}]}
set -u
cd "$(dirname "$0")/.."
mkdir -p data
CFG=config/site.json
[ "$(jq '.holfuy.stations|length // 0' $CFG)" -gt 0 ] || { echo "no Holfuy stations configured"; exit 0; }
UA="live-wind-map (github.com/joshua-tas/live-wind-map)"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
echo '[]' > /tmp/hf_new.json
while IFS='|' read -r id name lat lon tz; do
  sid="${id#holfuy_}"
  url="https://holfuy.com/dynamic/graphs/tdarr${sid}.js"
  raw=$(curl -sf -m 15 -A "$UA" "$url") || { echo "Holfuy $sid: fetch failed" >&2; continue; }
  echo "$raw" | python3 -I -c "
import sys, re, json, datetime, zoneinfo

content = sys.stdin.read()
sid, name, lat, lon, tz_name = '$sid', '''$name''', $lat, $lon, '$tz'

def parse_array(n):
    m = re.search(rf'var\s+{n}\s*=\s*\[(.*?)\];', content, re.S)
    if not m: return []
    return [v.strip().strip(\"'\") for v in m.group(1).strip().rstrip(',').split(',') if v.strip()]

times   = parse_array('unt')
speeds  = parse_array('gd_speed')
gusts   = parse_array('gd_gust')
dirs    = parse_array('gd_direction')

if not times or not speeds:
    print('[]'); sys.exit(0)

KMH_TO_KN = 1 / 1.852
local_tz = zoneinfo.ZoneInfo(tz_name)
h = []
for i in range(len(times)):
    try:
        local_dt = datetime.datetime.strptime(times[i], '%Y/%m/%d %H:%M:%S').replace(tzinfo=local_tz)
        utc_str = local_dt.astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        spd = round(float(speeds[i]) * KMH_TO_KN, 1) if i < len(speeds) and speeds[i] else None
        gst = round(float(gusts[i]) * KMH_TO_KN, 1) if i < len(gusts) and gusts[i] else None
        d   = int(float(dirs[i])) if i < len(dirs) and dirs[i] else None
        if spd is not None and d is not None:
            h.append([utc_str, spd, gst, d])
    except (ValueError, IndexError):
        continue

if not h:
    print('[]'); sys.exit(0)

# Keep last 24 h (720 entries at 2-min intervals) for the live display, like other sources
h24 = h[-720:]
last = h24[-1]
out = {'id': 'holfuy_' + sid, 'name': name, 'lat': lat, 'lon': lon,
       'kn': last[1], 'gust': last[2], 'dir': last[3], 'time': last[0], 'h': h24}
print(json.dumps(out))
" > /tmp/hf_one.json 2>/dev/null || continue
  [ -s /tmp/hf_one.json ] && [ "$(head -c1 /tmp/hf_one.json)" != "[" ] || { echo "Holfuy $sid: no data" >&2; continue; }
  jq -s --slurpfile acc /tmp/hf_new.json '$acc[0] + .' /tmp/hf_one.json > /tmp/hf_next.json && mv /tmp/hf_next.json /tmp/hf_new.json
  sleep 1
done < <(jq -r '.holfuy.stations[] | "\(.id)|\(.name)|\(.lat)|\(.lon)|\(.tz // "Australia/Hobart")"' $CFG)
if [ "$(jq length /tmp/hf_new.json)" -gt 0 ]; then
  jq -c --arg now "$NOW" '{updated:$now,stations:.}' /tmp/hf_new.json > data/holfuy.json
  echo "holfuy.json: $(jq '.stations|length' data/holfuy.json) stations"
else echo "Holfuy: nothing fetched, keeping previous data/holfuy.json"; fi

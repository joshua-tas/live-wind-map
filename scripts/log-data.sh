#!/usr/bin/env bash
# Appends every reading we have to one CSV per local day: data/log/YYYY-MM-DD.csv   (local day = config tz)
#   time_utc,source,id,name,lat,lon,kn,gust_kn,dir_deg
# sources: bom | rems_wind | rems_cur (kn=speed, dir=flows TOWARDS) | rems_cur1-3 (depth bands) |
#          rems_tide (kn column = measured metres, gust_kn column = predicted metres) | pv | openmeteo (model, hourly)
# Rows are de-duplicated on (time_utc, source, id), so re-running is safe and gaps backfill. Also writes data/log/index.json.
set -u
cd "$(dirname "$0")/.."
CFG=config/site.json
export TZ=$(jq -r .tz $CFG)
mkdir -p data/log
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
: > /tmp/rows.txt
TO_ROWS='.[] | select(.[0] != null and .[6] != null)
  | ((.[0]|fromdateiso8601|strflocaltime("%Y-%m-%d")) + "|" + (map(if . == null then "" else tostring end) | join(",")))'
[ -s data/bom.json ] && jq -r '[.stations[] | . as $s | $s.h[] | [.[0],"bom",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],.[3]]] | '"$TO_ROWS" data/bom.json >> /tmp/rows.txt
[ -s data/pv.json ] && jq -r '[.stations[] | . as $s | $s.h[] | [.[0],"pv",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],.[3]]] | '"$TO_ROWS" data/pv.json >> /tmp/rows.txt
[ -s data/lw.json ] && jq -r '[.stations[] | . as $s | $s.h[] | [.[0],"lw",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],.[3]]] | '"$TO_ROWS" data/lw.json >> /tmp/rows.txt
[ -s data/cwop.json ] && jq -r '[.stations[] | . as $s | $s.h[] | [.[0],"cwop",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],.[3]]] | '"$TO_ROWS" data/cwop.json >> /tmp/rows.txt
[ -s data/rgyc_hist.json ] && jq -r '[.[] | [.t,"rgyc","beacon10","RGYC No.10 Beacon",-38.12328,144.40202,.kn,.gust,.dir]] | '"$TO_ROWS" data/rgyc_hist.json >> /tmp/rows.txt
if [ -s data/rems.json ]; then
  jq -r '[.wind[] | . as $s | $s.h[] | [.[0],"rems_wind",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],.[3]]] | '"$TO_ROWS" data/rems.json >> /tmp/rows.txt
  jq -r '[.cur[] | . as $s | $s.h[] as $p | ([$p[0],"rems_cur",$s.id,$s.name,$s.lat,$s.lon,$p[1],null,$p[2]]),
          ([$p[0],"rems_cur1",$s.id,$s.name,$s.lat,$s.lon,$p[3],null,$p[4]]), ([$p[0],"rems_cur2",$s.id,$s.name,$s.lat,$s.lon,$p[5],null,$p[6]]),
          ([$p[0],"rems_cur3",$s.id,$s.name,$s.lat,$s.lon,$p[7],null,$p[8]])] | '"$TO_ROWS" data/rems.json >> /tmp/rows.txt
  jq -r '[(.tide // [])[] | . as $s | $s.h[] | [.[0],"rems_tide",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],null]] | '"$TO_ROWS" data/rems.json >> /tmp/rows.txt
fi
# Open-Meteo model (hourly, last ~24 h) at the model grid + web-site points from config
POINTS=$(jq -r '[(.om.grid // [])[], ((.web // [])[] | [.[0],.[1],.[2]])] | .[] | "\(.[0])|\(.[1])|\(.[2])"' $CFG)
if [ -n "$POINTS" ]; then
  LATS=$(echo "$POINTS" | cut -d'|' -f2 | paste -sd, -); LONS=$(echo "$POINTS" | cut -d'|' -f3 | paste -sd, -)
  if om=$(curl -sf -m 30 "https://api.open-meteo.com/v1/forecast?latitude=$LATS&longitude=$LONS&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m&past_days=1&forecast_days=1&wind_speed_unit=kn&timezone=UTC"); then
    names=$(echo "$POINTS" | cut -d'|' -f1 | jq -R . | jq -s -c .)
    echo "$om" | jq -r --argjson names "$names" --arg now "$NOW" '
      (if type=="array" then . else [.] end) as $all
      | [range(0; $all|length) as $i | $all[$i] as $o
         | range(0; $o.hourly.time|length) as $j
         | [($o.hourly.time[$j] + ":00Z"), "openmeteo", ("om" + ($i|tostring)), $names[$i], $o.latitude, $o.longitude,
            $o.hourly.wind_speed_10m[$j], $o.hourly.wind_gusts_10m[$j], $o.hourly.wind_direction_10m[$j]]
         | select(.[0] <= $now)] | '"$TO_ROWS" >> /tmp/rows.txt
  else echo "Open-Meteo fetch failed: model rows skipped" >&2; fi
fi
HEADER="time_utc,source,id,name,lat,lon,kn,gust_kn,dir_deg"
for day in $(cut -d'|' -f1 /tmp/rows.txt | sort -u); do
  f="data/log/$day.csv"
  { [ -s "$f" ] && tail -n +2 "$f"; grep "^$day|" /tmp/rows.txt | cut -d'|' -f2-; } | sort -t, -k1,1 -k2,2 -k3,3 -u > /tmp/day.body
  { echo "$HEADER"; cat /tmp/day.body; } > "$f"
  echo "$f: $(wc -l < /tmp/day.body) rows"
done
ls data/log/*.csv 2>/dev/null | sed 's#.*/##; s#\.csv$##' | sort | jq -R . | jq -s -c . > data/log/index.json

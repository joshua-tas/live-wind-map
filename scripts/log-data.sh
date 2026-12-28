#!/usr/bin/env bash
# Appends every reading we have to one CSV per local day: data/log/YYYY-MM-DD.csv   (local day = config tz)
#   time_utc,source,id,name,lat,lon,kn,gust_kn,dir_deg
# sources: bom | rems_wind | rems_cur (kn=speed, dir=flows TOWARDS) | rems_cur1-3 (depth bands) |
#          rems_tide (kn column = measured metres, gust_kn column = predicted metres) | bom_tide (kn = measured metres) | pv | lw | holfuy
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
[ -s data/holfuy.json ] && jq -r '[.stations[] | . as $s | $s.h[] | [.[0],"holfuy",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],.[3]]] | '"$TO_ROWS" data/holfuy.json >> /tmp/rows.txt
[ -s data/rgyc_hist.json ] && jq -r '[.[] | [.t,"rgyc","beacon10","RGYC No.10 Beacon",-38.12328,144.40202,.kn,.gust,.dir]] | '"$TO_ROWS" data/rgyc_hist.json >> /tmp/rows.txt
if [ -s data/rems.json ]; then
  jq -r '[.wind[] | . as $s | $s.h[] | [.[0],"rems_wind",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],.[3]]] | '"$TO_ROWS" data/rems.json >> /tmp/rows.txt
  jq -r '[.cur[] | . as $s | $s.h[] as $p | ([$p[0],"rems_cur",$s.id,$s.name,$s.lat,$s.lon,$p[1],null,$p[2]]),
          ([$p[0],"rems_cur1",$s.id,$s.name,$s.lat,$s.lon,$p[3],null,$p[4]]), ([$p[0],"rems_cur2",$s.id,$s.name,$s.lat,$s.lon,$p[5],null,$p[6]]),
          ([$p[0],"rems_cur3",$s.id,$s.name,$s.lat,$s.lon,$p[7],null,$p[8]])] | '"$TO_ROWS" data/rems.json >> /tmp/rows.txt
  jq -r '[(.tide // [])[] | . as $s | $s.h[] | [.[0],"rems_tide",$s.id,$s.name,$s.lat,$s.lon,.[1],.[2],null]] | '"$TO_ROWS" data/rems.json >> /tmp/rows.txt
fi
[ -s data/level.json ] && jq -r '[.stations[] | . as $s | $s.h[] | [.[0],"bom_tide",$s.id,$s.name,$s.lat,$s.lon,.[1],null,null]] | '"$TO_ROWS" data/level.json >> /tmp/rows.txt
HEADER="time_utc,source,id,name,lat,lon,kn,gust_kn,dir_deg"
for day in $(cut -d'|' -f1 /tmp/rows.txt | sort -u); do
  f="data/log/$day.csv"
  { [ -s "$f" ] && tail -n +2 "$f"; grep "^$day|" /tmp/rows.txt | cut -d'|' -f2-; } | sort -t, -k1,1 -k2,2 -k3,3 -u > /tmp/day.body
  { echo "$HEADER"; cat /tmp/day.body; } > "$f"
  echo "$f: $(wc -l < /tmp/day.body) rows"
done
ls data/log/*.csv 2>/dev/null | sed 's#.*/##; s#\.csv$##' | sort | jq -R . | jq -s -c . > data/log/index.json

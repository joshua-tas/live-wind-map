#!/usr/bin/env bash
# Yacht-club wind stations published through live-wind.com.au's own public JSON (the same feed its web page loads; not an official API,
# so it may change). Configured in config/site.json -> lw.stations: {id,wmoid,state,name,lat,lon}. Writes data/lw.json (latest + 24 h).
# Keeps the previous file if nothing could be fetched. Needs: curl, jq.
set -u
cd "$(dirname "$0")/.."
mkdir -p data
CFG=config/site.json
[ "$(jq '.lw.stations|length // 0' $CFG)" -gt 0 ] || { echo "no Live Wind stations configured"; exit 0; }
UA="live-wind-map (github.com/joshua-tas/live-wind-map)"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
echo '[]' > /tmp/lw_new.json
while IFS='|' read -r id wmoid state name lat lon; do
  r=$(curl -sf -m 30 -A "$UA" "https://live-wind.com.au/hc/query_graph.php?id=$wmoid&num_days=-1&state=$state") || { echo "LW $id failed" >&2; continue; }
  echo "$r" | jq -c --arg id "$id" --arg name "$name" --argjson lat "$lat" --argjson lon "$lon" '
    (.[0]) as $s | (.[1]) as $g | (.[2]) as $d
    | [range(0; ($s|length)) | select($s[.][1] != null and $d[.][1] != null)
       | [($s[.][0]/1000|floor|todate), $s[.][1], ($g[.][1]), ($d[.][1])]] as $h
    | if ($h|length) == 0 then empty else
      {id:$id,name:$name,lat:$lat,lon:$lon,
       h:[range(0; ($h|length)) | select(. % 2 == 0 or . == ($h|length)-1) | $h[.]]}
      | . + {kn:.h[-1][1], gust:.h[-1][2], dir:.h[-1][3], time:.h[-1][0]} end' > /tmp/lw_one.json 2>/dev/null || continue
  [ -s /tmp/lw_one.json ] || { echo "LW $id: no data" >&2; continue; }
  jq -s --slurpfile acc /tmp/lw_new.json '$acc[0] + .' /tmp/lw_one.json > /tmp/lw_next.json && mv /tmp/lw_next.json /tmp/lw_new.json
  sleep 1
done < <(jq -r '.lw.stations[] | select(.type == null) | "\(.id)|\(.wmoid)|\(.state)|\(.name)|\(.lat)|\(.lon)"' $CFG)
if [ "$(jq length /tmp/lw_new.json)" -gt 0 ]; then
  jq -c --arg now "$NOW" '{updated:$now,stations:.}' /tmp/lw_new.json > data/lw.json
  echo "lw.json: $(jq '.stations|length' data/lw.json) stations"
else echo "Live Wind: nothing fetched, keeping previous data/lw.json"; fi

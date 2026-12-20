#!/usr/bin/env bash
# Ports Victoria (OMC International PortWeather public dashboards) wind stations -> data/pv.json (latest + 24 h, ~10-min points).
# Configured in config/site.json -> pv.stations: {id,name,lat,lon,uid,path}. Needs: curl, jq.
set -u
cd "$(dirname "$0")/.."
mkdir -p data
CFG=config/site.json
[ "$(jq '.pv.stations|length // 0' $CFG)" -gt 0 ] || { echo "no Ports Victoria stations configured"; exit 0; }
U=https://portweather-public.omcinternational.com
DS='{"type":"dds-datasource","uid":"c9c33fe3-8233-453d-ab77-813a33fa844b"}'
NOW_MS=$(( $(date +%s) * 1000 )); FROM_MS=$(( NOW_MS - 86400000 )); NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
echo '[]' > /tmp/pv_new.json
q(){ echo "{\"refId\":\"$1\",\"datasource\":$DS,\"name\":\"$1\",\"sourcePath\":\"$2\",\"sourceProperty\":\"$3\",\"transformerType\":\"MeasuredGenericPlot\",\"options\":{\"calculatePacketAge\":false,\"returnLatestOnly\":false},\"pointerDirection\":\"FROM\",\"qastatus\":\"GOOD_DATA\",\"intervalMs\":600000,\"maxDataPoints\":150}"; }
while IFS='|' read -r id name lat lon uid path; do
  body="{\"queries\":[$(q G "$path" gust_kn),$(q S "$path" speed_kn),$(q D "$path" from_deg)],\"from\":\"$FROM_MS\",\"to\":\"$NOW_MS\"}"
  r=$(curl -sf -m 40 -H "Content-Type: application/json" -d "$body" "$U/api/ds/query") || { echo "PV $id failed" >&2; continue; }
  echo "$r" | jq -c --arg id "$id" --arg name "$name" --argjson lat "$lat" --argjson lon "$lon" '
    def col(k): .results[k].frames[0].data.values;
    (col("S")) as $s | (col("G")) as $g | (col("D")) as $d
    | ($s[0]|length) as $n
    | if $n == 0 then empty else
      {id:$id,name:$name,lat:$lat,lon:$lon,
       h:[range(0;$n) | select(. % 3 == 0 or . == $n-1)
          | [($s[0][.]/1000|floor|todate), $s[1][.], ($g[1][.]), ($d[1][.])]]}
      | . + {kn:.h[-1][1], gust:.h[-1][2], dir:.h[-1][3], time:.h[-1][0]} end' > /tmp/pv_one.json || continue
  [ -s /tmp/pv_one.json ] || { echo "PV $id: no data" >&2; continue; }
  jq -s --slurpfile acc /tmp/pv_new.json '$acc[0] + .' /tmp/pv_one.json > /tmp/pv_next.json && mv /tmp/pv_next.json /tmp/pv_new.json
done < <(jq -r '.pv.stations[] | "\(.id)|\(.name)|\(.lat)|\(.lon)|\(.uid)|\(.path)"' $CFG)
if [ "$(jq length /tmp/pv_new.json)" -gt 0 ]; then
  jq -c --arg now "$NOW" '{updated:$now,stations:.}' /tmp/pv_new.json > data/pv.json
  echo "pv.json: $(jq '.stations|length' data/pv.json) stations"
else echo "Ports Victoria: nothing fetched, keeping previous data/pv.json"; fi

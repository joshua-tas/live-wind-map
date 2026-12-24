#!/usr/bin/env bash
# BOM stations (config/site.json -> bom) -> data/bom.json: latest reading + ~24 h of half-hourly readings in h.
# BOM blocks browsers (no CORS), so the GitHub Action fetches it. Needs: curl, jq.
set -u
cd "$(dirname "$0")/.."
mkdir -p data
CFG=config/site.json
PRODUCT=$(jq -r '.bom.product // empty' $CFG)  # default; each station may carry its own "product"
[ -n "$PRODUCT" ] || { echo "no BOM configured"; exit 0; }
UA="Mozilla/5.0 (wind-dashboard)"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
read -r -d '' PROG <<'JQ'
def iso: if (.|length)==14 then "\(.[0:4])-\(.[4:6])-\(.[6:8])T\(.[8:10]):\(.[10:12]):\(.[12:14])Z" else null end;
def deg: ({"N":0,"NNE":22.5,"NE":45,"ENE":67.5,"E":90,"ESE":112.5,"SE":135,"SSE":157.5,"S":180,"SSW":202.5,"SW":225,"WSW":247.5,"W":270,"WNW":292.5,"NW":315,"NNW":337.5}[.] // null);
.observations.data as $all
| ($all | map(select(.wind_spd_kt != null))) as $d
| if ($d|length)==0 then empty else
  $d[0] as $l
  | {id:$id, name:$name, lat:$lat, lon:$lon, product:$prod,
     dir:($l.wind_dir|deg), kn:$l.wind_spd_kt, gust:$l.gust_kt, time:($l.aifstime_utc|iso),
     h:($d[0:48] | reverse | map([(.aifstime_utc|iso), .wind_spd_kt, .gust_kt, (.wind_dir|deg)]))} end
JQ
echo '[]' > /tmp/bom_stations.json
while IFS='|' read -r id name lat lon prod; do
  prod=${prod:-$PRODUCT}
  sleep 1   # BOM refuses bursts of requests
  j=$(curl -sf -m 25 -A "$UA" "https://www.bom.gov.au/fwo/$prod/$prod.$id.json") || { echo "BOM $id failed" >&2; continue; }
  echo "$j" | jq -c --arg id "$id" --arg name "$name" --arg prod "$prod" --argjson lat "$lat" --argjson lon "$lon" "$PROG" > /tmp/bom_one.json || continue
  [ -s /tmp/bom_one.json ] || { echo "BOM $id: no wind data" >&2; continue; }
  jq -s --slurpfile acc /tmp/bom_stations.json '$acc[0] + .' /tmp/bom_one.json > /tmp/bom_next.json && mv /tmp/bom_next.json /tmp/bom_stations.json
done < <(jq -r '.bom.stations[] | [.id, .name, .lat, .lon, (.product // "")] | map(tostring) | join("|")' $CFG)
if [ "$(jq length /tmp/bom_stations.json)" -gt 0 ]; then
  jq -c --arg now "$NOW" '{updated:$now,stations:.}' /tmp/bom_stations.json > data/bom.json
  echo "bom.json: $(jq '.stations|length' data/bom.json) stations"
else echo "BOM: nothing fetched, keeping previous data/bom.json"; fi
# weather for the Derwent look-ahead (temperature, pressure, humidity, cloud, rain, sea temperature, tide), about every 15 minutes
python3 scripts/fetch-wx.py --if-older 14 || true

#!/usr/bin/env bash
# Port-authority REMS API (RPS "metocean" sites, e.g. TasPorts) -> data/rems.json: wind stations, current meters and a
# tide gauge, each with the last 24 h at 10-minute resolution. The website reads the same API live; this file feeds the logs.
# Configured in config/site.json -> rems. Needs: curl, jq.
set -u
cd "$(dirname "$0")/.."
mkdir -p data
CFG=config/site.json
NREG=$(jq '[.rems // empty | (if type=="array" then .[] else . end)] | length' $CFG)
[ "$NREG" -gt 0 ] || { echo "no REMS configured"; exit 0; }
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EMPTY='{"Models":[]}'
echo '[]' > /tmp/rems_all.json
for ri in $(seq 0 $((NREG-1))); do
  jq -c "[.rems | (if type==\"array\" then . else [.] end)][0][$ri]" $CFG > /tmp/rems_cfg.json
  API=$(jq -r '.api' /tmp/rems_cfg.json)
  rems(){ # view duration_ms minInterval
    local P; P=$(jq -nc --argjson v "$1" --arg ts "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" --argjson d "$2" --arg mi "$3" \
      '{viewid:$v,timestamp:$ts,duration:$d,retrieveLatest:false,timeOffset:0,minInterval:$mi,decimateData:false,padMissingValues:false}')
    curl -sf -m 60 -G --data-urlencode "Parameters=$P" "$API"; }
  WV=$(jq -r '.wind.view // empty' /tmp/rems_cfg.json); W=$EMPTY; [ -n "$WV" ] && { W=$(rems "$WV" 86400000 00:10:00) || W=$EMPTY; }
  TV=$(jq -r '.tide.view // empty' /tmp/rems_cfg.json); T=$EMPTY; [ -n "$TV" ] && { T=$(rems "$TV" 86400000 00:10:00) || T=$EMPTY; }
  echo '{}' > /tmp/rems_cur.json
  for v in $(jq -r '[.cur[]?.view]|unique[]' /tmp/rems_cfg.json); do
    c=$(rems "$v" 86400000 00:10:00) || c=$EMPTY
    jq --arg v "$v" --argjson c "$c" '. + {($v):$c}' /tmp/rems_cur.json > /tmp/rems_cur2.json && mv /tmp/rems_cur2.json /tmp/rems_cur.json
  done
  jq -n -c --slurpfile cfg /tmp/rems_cfg.json --argjson W "$W" --argjson T "$T" --slurpfile C /tmp/rems_cur.json '
def num: (try tonumber catch null) | if . != . then null else . end;
def iso: (./1000|floor|todate);
def ser(m; f): [(m // []) | reverse[] | .Timestamp as $t | .FieldsJson as $x | [($t|iso)] + (f|map($x[.]|num))];
($cfg[0]) as $r
| ($r.wind.keys // ["WS60s10m","WS3s10m","WD60s"]) as $wk
| ($r.cur_keys // ["Speed0","Direction0","Speed1","Direction1","Speed2","Direction2","Speed3","Direction3"]) as $ck
| ($r.tide.keys // ["Tide1","PredTide1","ResidTideHt"]) as $tk
| {wind:[($r.wind.stations // [])[] | . as $s | (ser($W.Models; [$wk[]|"\($s.eq).\(.)"]) | map(select(.[1] != null))) as $h
         | {id:("rw"+$s.eq),name:$s.name,lat:$s.lat,lon:$s.lon,h:$h}
         | . + (if ($h|length)>0 then {time:$h[-1][0],kn:$h[-1][1],gust:$h[-1][2],dir:$h[-1][3]} else {} end)] | map(select(.kn != null)),
   cur:[($r.cur // [])[] | . as $s | ser(($C[0][$s.view].Models); [$ck[]|"\($s.eq).\(.)"]) as $h
         | {id:("rc"+$s.eq),name:$s.name,lat:$s.lat,lon:$s.lon,h:$h}
         | . + (if ($h|length)>0 then {time:$h[-1][0],kn:$h[-1][1],dir:$h[-1][2],bands:$h[-1][3:]} else {} end)] | map(select(.kn != null)),
   tide:(if $r.tide then (ser($T.Models; [$tk[]|"\($r.tide.eq).\(.)"]) as $h
         | {id:("rt"+$r.tide.eq),name:$r.tide.name,lat:$r.tide.lat,lon:$r.tide.lon,h:$h}
         | . + (if ($h|length)>0 then {time:$h[-1][0],m:$h[-1][1],p:$h[-1][2],r:$h[-1][3]} else {} end)) else null end)}' > /tmp/rems_reg.json || continue
  jq -s '.[0] + [.[1]]' /tmp/rems_all.json /tmp/rems_reg.json > /tmp/rems_all2.json && mv /tmp/rems_all2.json /tmp/rems_all.json
done
# merge the regions; a region that failed this round simply has no stations (previous file kept if everything is empty)
jq -c --arg now "$NOW" '{updated:$now, wind:([.[].wind]|add), cur:([.[].cur]|add), tide:([.[].tide|select(.!=null and (.h|length)>0)])}' /tmp/rems_all.json > /tmp/rems_new.json \
 && [ "$(jq '(.wind|length)+(.cur|length)+(.tide|length)' /tmp/rems_new.json)" -gt 0 ] && mv /tmp/rems_new.json data/rems.json
echo "rems.json: $(jq -c '[(.wind|length),(.cur|length),(.tide|length)]' data/rems.json 2>/dev/null)"

#!/usr/bin/env bash
# RGYC No.10 Beacon (Corio Bay): reads the wind display image the club publishes on its public web page.
# Writes data/rgyc.json (latest) and data/rgyc_hist.json (rolling 25 h). If the club's server will not serve the image
# the previous good reading is kept and the site shows the live image only. Needs imagemagick + tesseract + awk.
set -u
cd "$(dirname "$0")/.."
mkdir -p data
UA="Mozilla/5.0 (live-wind-map)"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# ---------------- RGYC beacon: read the club's 798x584 display screenshot ----------------
# The "Wind Speed"/"Head (True)" boxes are often blank, so there are two readers:
#  1) the boxes (speed + true heading, exact) when they are filled;
#  2) otherwise the big red knots number in the dial (OCR) and the red wedge angle on the dial ring (about +/-5 deg).
# The 10-min max (gust) and min shown in the dial corners are read as well.
IM=$(command -v magick || command -v convert || true)
if [ -z "$IM" ] || ! command -v tesseract >/dev/null; then
  echo "imagemagick/tesseract missing: skipping beacon OCR"; exit 0
fi
ocr(){ tesseract "$1" - --psm 7 -c tessedit_char_whitelist="$2" 2>/dev/null | tr -d ' \n'; }
box(){ # x y w h whitelist
  $IM /tmp/rg.jpg -crop "$3x$4+$1+$2" +repage -colorspace Gray -resize 500% -threshold 55% -bordercolor white -border 20 /tmp/c.png; ocr /tmp/c.png "$5"; }
ocr_psm(){ tesseract "$1" - --psm "$3" -c tessedit_char_whitelist="$2" 2>/dev/null | tr -d " \n"; }
redtext(){ # x y w h whitelist  (red digits on black); tries several segmentation modes (single digits fail on psm 7)
  $IM /tmp/rg.jpg -crop "$3x$4+$1+$2" +repage -channel R -separate -negate -resize 500% -threshold 60% -trim +repage -bordercolor white -border 30 /tmp/c.png
  local r p; for p in 7 8 10 13; do r=$(ocr_psm /tmp/c.png "$5" $p); [ -n "$r" ] && { # a slanted 7 is often read as 1: check the digit's shape
    $IM /tmp/rg.jpg -crop "$3x$4+$1+$2" +repage -channel R -separate -depth 8 -compress none pgm:- 2>/dev/null | python3 scripts/beacon_sevens.py "$r"; return; }; done; }
wedge(){ # compass degrees of the red wedge on the dial ring (dial centre ~ 206,253); reads an ASCII PGM so parsing is format-proof
  $IM /tmp/rg.jpg -crop 320x320+46+93 +repage -fx 'r>0.78&&g<0.3&&b<0.3?1:0' -colorspace Gray -depth 8 -compress none pgm:- 2>/dev/null | awk -v cx=160 -v cy=160 '
    /^#/ {next}
    { for (i=1;i<=NF;i++) { t++; if (t<=4) continue; p=t-5; x=p%320; y=int(p/320);
        if ($i+0>128) { dx=x-cx; dy=y-cy; r=sqrt(dx*dx+dy*dy); if (r>100 && r<142) { sx+=dx; sy+=dy; n++ } } } }
    END { if (n>20) { a=atan2(sx,-sy)*180/3.14159265; if (a<0) a+=360; printf "%d", a+0.5 } }'; }
okkn(){ echo "$1" | grep -Eq '^[0-9]{1,2}\.[0-9]$'; }
okdir(){ echo "$1" | grep -Eq '^[0-9]{1,3}$' && [ "$((10#$1))" -le 360 ]; }
okint(){ echo "$1" | grep -Eq '^[0-9]{1,2}$'; }

isjpg(){ [ "$(head -c2 "$1" 2>/dev/null | od -An -tx1 | tr -d " \n")" = ffd8 ]; }
get_image(){
  rm -f /tmp/rg.jpg /tmp/rg.h
  curl -sf -m 25 -A "$UA" -D /tmp/rg.h -o /tmp/rg.jpg "https://rgyc.com.au/wind/10_beacon.jpg" && isjpg /tmp/rg.jpg
}

# HARD LIMIT, set by the site owner: the club's server is contacted at most once every 15 minutes, with no retries. The time of the
# last request is kept in data/rgyc_checked.txt (committed), so the limit also holds from one Action run to the next. Do not shorten it.
MIN_GAP=900
CHECKED=data/rgyc_checked.txt
EPOCH=$(date -u +%s)
LAST=$(head -n1 "$CHECKED" 2>/dev/null | cut -d' ' -f1); case "$LAST" in ''|*[!0-9]*) LAST=0;; esac
if [ $((EPOCH - LAST)) -lt $MIN_GAP ]; then echo "beacon: last request $(((EPOCH - LAST) / 60)) min ago, not asking the club again yet"; exit 0; fi
echo "$EPOCH $NOW" > "$CHECKED"

GOT=0; KN=""; DIR=""; SRC=""; GUST=""; MIN=""; TIME="$NOW"; DBG="$NOW image download failed"
if get_image; then
  LM=$(grep -i '^last-modified:' /tmp/rg.h | cut -d' ' -f2- | tr -d '\r')
  TIME=$(date -u -d "$LM" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo "$NOW")
  # 1) dial first: big red 10-min average + wedge angle (the blank/blurry boxes misread digits, e.g. 5.0 -> 9.0)
  KN=$(redtext 142 190 130 60 0123456789.); DIR=$(wedge)
  DBG="$NOW picture from $TIME dial kn=[$KN] wedge=[$DIR]"
  if okkn "$KN" && okdir "$DIR"; then GOT=1; SRC=dial; else
    KN=$(box 612 151 68 25 0123456789.); DIR=$(box 612 180 52 25 0123456789)
    DBG="$DBG boxes kn=[$KN] dir=[$DIR]"
    if okkn "$KN" && okdir "$DIR"; then GOT=1; SRC=boxes; fi
  fi
  if [ "$GOT" = 1 ]; then
    GUST=$(redtext 25 62 95 42 0123456789); MIN=$(redtext 315 62 75 42 0123456789)
    DBG="$DBG gust=[$GUST] min=[$MIN]"
    okint "$GUST" || GUST=""; okint "$MIN" || MIN=""
    # sanity check: the 10-min average must sit between the 10-min min and max shown in the dial corners
    # (e.g. a misread of 7.3 kn as 1.1 kn with min 7 / max 8). Failing that, the previous good reading is kept.
    BAD=$(awk -v k="$KN" -v g="${GUST:-}" -v m="${MIN:-}" 'BEGIN{
      if (g!="" && m!="") { if (k < m-1.5 || k > g+1.5) print 1; else print 0 }
      else if (g!="" && g+0>=6 && k < 0.25*g) print 1; else print 0 }')
    if [ "$BAD" = 1 ]; then GOT=0; DBG="$DBG rejected by sanity check"; fi
  fi
fi
echo "$DBG" > /tmp/rgyc_debug.txt; echo "beacon: $DBG"

[ -s data/rgyc_hist.json ] || echo '[]' > data/rgyc_hist.json
if [ "$GOT" = 1 ]; then
  G=${GUST:-null}; M=${MIN:-null}
  jq -n --argjson kn "$KN" --argjson dir "$((10#$DIR))" --arg t "$TIME" --arg src "$SRC" --argjson g "$G" --argjson m "$M" \
    '{ok:true,kn:$kn,dir:$dir,gust:$g,min:$m,time:$t,source:$src}' > data/rgyc.json
  # append to the rolling 24 h history (dedupe by time, keep last 25 h)
  jq -c --arg now "$NOW" --slurpfile cur data/rgyc.json '
    (. + [{t:$cur[0].time, kn:$cur[0].kn, gust:$cur[0].gust, dir:$cur[0].dir}])
    | unique_by(.t)
    | map(select(.t > (($now|fromdateiso8601) - 90000 | todateiso8601)))' data/rgyc_hist.json > /tmp/hist.json && mv /tmp/hist.json data/rgyc_hist.json
elif [ -s data/rgyc.json ] && jq -e '.ok==true' data/rgyc.json >/dev/null 2>&1; then
  echo "keeping previous good beacon reading"
else
  jq -n --arg t "$NOW" '{ok:false,reason:"unreadable",time:$t}' > data/rgyc.json
fi
cp /tmp/rgyc_debug.txt data/rgyc_debug.txt
cat data/rgyc.json
echo "history points: $(jq length data/rgyc_hist.json)"

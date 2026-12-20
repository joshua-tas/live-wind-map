#!/usr/bin/env bash
# Copies the CWOP listener's state (scripts/cwop_listen.py keeps it in /tmp during the Action run) into data/cwop.json.
cd "$(dirname "$0")/.."
mkdir -p data
if [ -s /tmp/cwop_state.json ] && jq -e '.stations|length>0' /tmp/cwop_state.json >/dev/null 2>&1; then
  cp /tmp/cwop_state.json data/cwop.json
  echo "cwop.json: $(jq -r '[.stations[]|"\(.name) \(.kn) kn at \(.time)"]|join("; ")' data/cwop.json)"
else
  echo "cwop: nothing received yet"
fi

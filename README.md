# Live wind map

**Live site: <https://joshua-tas.github.io/live-wind-map/>**

One live wind map for several Australian waters. Pick an area from the menu at the top (Sydney Harbour, Port Phillip Bay,
Corio Bay, Derwent / Hobart, Port Dalrymple); the map remembers the last area you looked at and you can star a favourite to open
there by default (both saved in a cookie on your device). An arrow per station points downwind with the speed in knots above it,
coloured white → blue (14 kn) → red (28+ kn). Tap a station for the average, gust and direction, a 24-hour and last-hour graph and
**wind roses** (last 48 hours, last 7 days, and one for each month). Forecast-model arrows and link-only sites are in the Layers
panel, off by default.

On an iPhone: open the link in Safari → Share → **Add to Home Screen** for a full-screen app.

## Data sources

| Layer | Source | Access | Update |
|---|---|---|---|
| BOM stations (40: Sydney, Port Phillip / Geelong, Hobart / Bruny, Tamar) | [Bureau of Meteorology](https://www.bom.gov.au/) observations, positions from the Bureau's official station list | fetched by the Action | half-hourly |
| Ports Victoria wind (8) | [Ports Victoria](https://ports.vic.gov.au/boating-and-events/tides-waves-winds-weather/) via OMC PortWeather | fetched by the Action | ~10 min |
| TasPorts wind (9), current meters (3), tide gauges (2) | TasPorts REMS API: [Hobart](https://metocean.tasports.com.au/hobart-standby), [Bell Bay](https://metocean.tasports.com.au/bellbay-standby) | live in the browser | ~1 min |
| CWOP citizen stations (Lovely Banks EW2958, Sydney city DW5330) | [Citizen Weather Observer Program](https://www.wxqa.com/), read-only over the public CWOP APRS-IS servers | fetched by the Action | ~15 min |
| Forecast model arrows (off by default) | [Open-Meteo](https://open-meteo.com/) | live in the browser | hourly (model) |
| Link-only sites (off by default) | Seabreeze, WillyWeather, Windfinder, Holfuy, RGYC beacon, BayWinds … | link only | – |

Not included: Port Authority NSW harbour wind sensors (sold commercially, no open feed); the Holfuy Mary Ann Bay station (needs an
API key from its owner); Weather Underground (personal API key needed); the ariss.net page for DW5330 (forbids use as a data backend).
Readings are the property of the organisations above; this project only displays them. Model layers are estimates, not measurements.

## How it works

- Static site (`index.html`, no server). Everything place-specific is in [`config/site.json`](config/site.json): areas, stations, positions.
- A GitHub Action ([`update-wind.yml`](.github/workflows/update-wind.yml)) samples the sources about every 5 minutes. It runs for ~55 minutes and then starts itself again; the 30-minute cron line is only a safety net.
- Sources that block browsers (BOM, Ports Victoria, CWOP) are fetched by the Action into `data/*.json`; sources with open access are read live in the browser.
- `scripts/build-rose.py` turns the logs into small summary files (`data/recent.json`, `data/rose/YYYY-MM.json`) that the wind roses read.
- `visitor-log/` is an optional private visit counter (Cloudflare Worker, counts by rough location only). See its README.

## Wind flow model (beta, Hobart only)
An optional overlay (Layers, "Wind flow model · Hobart", off by default) that shows animated streamlines and colour shading for the wind between the live stations. It is **modelled, not measured**, and not a forecast.
- `flow-model.js` is the model: each live reading is stripped of its local terrain effect, blended across a 500 m grid (nearer stations and stations at a similar height count more), steered around hills and along valleys by a mass-conservation step, then the terrain effect (sea vs land roughness, ridges, lee shelter) is put back.
- `data/terrain-hobart.json` is a 250 m height grid built by `scripts/build-terrain.py` from the open AWS Terrain Tiles (Terrarium, zoom 11). It is built by hand once, not by the Action.
- `flow-overlay.js` draws it, adds the BETA badge, the hide button, tap-for-modelled-wind and a history slider (previous maps for up to 7 days, built from `data/recent.json`). The slider only exists while the overlay is on.
- Tested by hiding each station in turn over 7 days of logged readings (excluding the Kunanyi summit station): typical error about 2.5 kn and 35 degrees. The terrain terms improved speed error only slightly (RMSE 3.45 to 3.40 kn); the main gain is the shape of the flow. Weak spots: light winds, sea breezes, gusts and the lee of Kunanyi.

## Historical data

Every reading is stored in [`data/log/`](data/log/) as one CSV per local day (`YYYY-MM-DD.csv`, time zone Australia/Sydney for the day boundary):

`time_utc,source,id,name,lat,lon,kn,gust_kn,dir_deg`

Direction is where the wind blows **from**, in degrees (for currents: where the water flows **towards**). Sources: `bom`, `pv`, `cwop`,
`rems_wind`, `rems_cur*` (current meters, depth bands), `rems_tide` (the `kn` column holds the measured height in metres and `gust_kn` the predicted height),
`rgyc` (history only), `openmeteo` (model). Rows are de-duplicated, so gaps fill in when a source catches up.
History from 14 Dec 2026 was merged from the five earlier single-area sites (Corio Bay, Derwent, Port Dalrymple, Port Phillip, Sydney Harbour).

## Run locally

```
python3 -m http.server 8000      # then open http://127.0.0.1:8000
bash scripts/log-data.sh         # fetch + log once (needs curl and jq)
```

# Live wind map

**Live site: <https://joshua-tas.github.io/live-wind-map/>**

One live wind map for several Australian waters. Pick an area from the menu at the top (Sydney Harbour, Port Phillip Bay,
Corio Bay, Derwent / Hobart, Port Dalrymple); the map remembers the last area you looked at and you can star a favourite to open
there by default (both saved in a cookie on your device). An arrow per station points downwind with the speed in knots above it,
coloured white → blue (14 kn) → red (28+ kn). Tap a station for the average, gust and direction, a 24-hour and last-hour graph and
**wind roses** (last 48 hours, last 7 days, and one for each month). Forecast-model arrows and link-only sites are in the Layers
panel, off by default.

On an iPhone: open the link in Safari → Share → **Add to Home Screen** for a full-screen app.

**Area selection** follows the map: pick an area from the menu, or pan and zoom and the name, layers section and address change to match. Each area in `config/site.json` has `bounds`; the smallest one under the middle of the screen wins, unless you are more than 2 zoom levels out from it (then the wider one, or All areas).

## Tasmania (added 24 Dec 2026)
The area picker has a **Tasmania** view. Stations within 50 km of the coast: Bureau of Meteorology, TasPorts (Burnie, Devonport, Stanley, Flinders, King Island as well as Hobart and Bell Bay), one CWOP citizen station at Devonport and the FreeFlight Wx paragliding station at Single Hill (`scripts/fetch-singlehill.py`; its site states no reuse terms). TasPorts publishes only a rounded position for Stanley and Flinders, so those two are placed at the wharf and are approximate, as are King Island (Grassy) and Single Hill. In Layers, every live wind source is now one tick, **Live wind stations**; currents and tide gauges stay separate.

## Data sources

| Layer | Source | Access | Update |
|---|---|---|---|
| BOM stations (40: Sydney, Port Phillip / Geelong, Hobart / Bruny, Tamar) | [Bureau of Meteorology](https://www.bom.gov.au/) observations, positions from the Bureau's official station list | fetched by the Action | half-hourly |
| Ports Victoria wind (8) | [Ports Victoria](https://ports.vic.gov.au/boating-and-events/tides-waves-winds-weather/) via OMC PortWeather | fetched by the Action | ~10 min |
| TasPorts wind (9), current meters (3), tide gauges (2) | TasPorts REMS API: [Hobart](https://metocean.tasports.com.au/hobart-standby), [Bell Bay](https://metocean.tasports.com.au/bellbay-standby) | live in the browser | ~1 min |
| CWOP citizen stations (Lovely Banks EW2958, Sydney city DW5330) | [Citizen Weather Observer Program](https://www.wxqa.com/), read-only over the public CWOP APRS-IS servers | fetched by the Action | ~15 min |
| Link-only sites (off by default) | Seabreeze, WillyWeather, Windfinder, RGYC beacon, BayWinds … | link only | – |

Not included: Port Authority NSW harbour wind sensors (sold commercially, no open feed); Weather Underground (personal API key needed); the ariss.net page for DW5330 (forbids use as a data backend).
Readings are the property of the organisations above; this project only displays them. Model layers are estimates, not measurements.

## How it works

- Static site (`index.html`, no server). Everything place-specific is in [`config/site.json`](config/site.json): areas, stations, positions.
- A GitHub Action ([`update-wind.yml`](.github/workflows/update-wind.yml)) samples the sources about every 5 minutes. It runs for ~55 minutes and then starts itself again; the 30-minute cron line is only a safety net.
- Sources that block browsers (BOM, Ports Victoria, CWOP) are fetched by the Action into `data/*.json`; sources with open access are read live in the browser.
- `scripts/build-rose.py` turns the logs into small summary files (`data/recent.json`, `data/rose/YYYY-MM.json`) that the wind roses read.
- `visitor-log/` is an optional private visit counter (Cloudflare Worker, counts by rough location only). See its README.

## Wind flow models (beta, Hobart only)
**Layers menu.** One tick, "3D airflow 50 m, everywhere", switches on the 50 m airflow maps of the Derwent, Sydney, Lake Macquarie and Corio Bay together (each file is read only when the map is at that place). Below it, a fold-out list per place holds its models; the list for the area being viewed is open. Landfall and Valley still switch on in both the Derwent and Port Phillip. Only one model is on at a time. When a model is on in two areas, the control bar shown is the one for the area nearest the middle of the screen.

Two separately built models, each named after the AI model that built it, then a name for its method: **Sonnet 5.5: Landfall** and **Opus 5.6: Valley**. Both are off by default and only one shows at a time.

### Sonnet 5.5: Landfall
An optional overlay (Layers, "Wind flow · Sonnet 5.5: Landfall (beta)", off by default) that shows animated streamlines and colour shading for the wind between the live stations. It is **modelled, not measured**, and not a forecast.
- `flow-model.js` is the model: each live reading is stripped of its local terrain effect and blended across a 500 m grid (nearer stations, and stations at a similar height and on the same surface, count more). Wind speeds are averaged separately from directions, which removes the earlier habit of reading low. The flow is then steered around hills, turned part-way along valleys, and the terrain effect is put back (slower after crossing land, slower in the lee of a hill, faster on ridges).
- `data/terrain-hobart.json` is a 250 m height grid built by `scripts/build-terrain.py` from the open AWS Terrain Tiles (Terrarium, zoom 11). It is built by hand once, not by the Action.
- `flow-overlay.js` draws it, adds the BETA badge, the hide button, tap-for-modelled-wind and a history slider (previous maps for up to 7 days, built from `data/recent.json`). The slider only exists while the overlay is on.
- Test (16 to 23 Dec 2026, each station hidden in turn, Kunanyi excluded). Settings were chosen on the first 4 days; the 3 days after them were not used to choose.

| 8 stations in the Opus corridor | RMSE kn | MAE kn | bias kn | direction MAE | RMSE, last 3 days only |
|---|---|---|---|---|---|
| Sonnet 5.5: Landfall, before | 3.43 | 2.57 | -1.40 | 32.6° | 3.16 |
| Sonnet 5.5: Landfall, now | 2.97 | 2.18 | -0.21 | 31.9° | 2.83 |
| Opus 5.6: Valley | 3.05 | 2.25 | -0.17 | 31.9° | 3.06 |

- On all 11 Hobart-area stations (Kunanyi excluded): RMSE 3.51 before, 3.01 now; MAE 2.60 to 2.21; bias -1.31 to -0.09; direction 36.0° to 34.7°.
- Limits: one week and about a dozen stations is a small sample, so the lead over Opus is too small to rely on. Most of the gain is from averaging speeds better, not terrain (with terrain switched off the corridor RMSE is 3.09). Valley turning and the steep-lee slow-down are set by general rules that no station here can test. The Kunanyi summit cannot be predicted from low stations (RMSE 10.5 kn).

### Opus 5.6: Valley
Layers, "Wind flow · Opus 5.6: Valley (beta)". Same map, colours, history slider and tap popup (`flow-overlay.js` draws both), different model and terrain.
- `flow-model-opus.js`: air is treated as a layer under a lid that is low in light wind and high in strong wind. Conserving mass in that layer steers wind around hills when it is light and over them when it is strong, turns it along the Derwent valley, and speeds it up over ridges and through gaps. Cliff edges and crests (ground curvature along the wind) add speed; steep upwind ground removes it, and the popup says where to expect gusts and eddies. Stations are blended by optimal interpolation.
- `data/terrain-derwent-fine.json`: 90 m heights, Bridgewater to Iron Pot and Kunanyi to the airport (226 KB, 95 KB gzipped), built once by `scripts/build-terrain-fine.py` from AWS Terrain Tiles (zoom 12).
- `data/terrain-derwent-45.json`: the same box at 45 m (724 x 940 cells, 0.9 MB, 0.3 MB gzipped, AWS Terrain Tiles zoom 13), used by the page since 26 Dec 2026 for Valley, Local Knowledge and Remarkable. Built with the `build-terrain-fine.py` tool of the `wind-map-creations` skill (SOUTH NORTH WEST EAST = -43.08989 -42.71 147.14 147.539648, cell 45, its 200,000-cell limit raised). The model reads edges and solves steering over the same distances at either cell size, and gives identical output to before on the 90 m grids. Against 90 m, over the water it differs by about 0.1 kn RMS and the hidden-station error is unchanged (3.24 kn RMSE, last 3 of 7 days): sharper, not more accurate. The remarks on 90 m below refer to the tests made then.
- Test (`scripts/validate-flow.js`, 16 to 23 Dec 2026, each station hidden in turn, 8 stations inside the corridor, Kunanyi excluded):

| | RMSE kn | MAE kn | bias kn | direction MAE | RMSE, last 3 days only |
|---|---|---|---|---|---|
| Inverse distance | 3.43 | 2.52 | -1.09 | 31.3° | 3.27 |
| Sonnet 5.5: Landfall | 2.96 | 2.17 | -0.21 | 31.9° | 2.82 |
| Opus 5.6: Valley | 3.03 | 2.24 | -0.17 | 31.9° | 3.03 |

- Settings were tuned on the first 4 days; the last column is the unseen 3 days. Two settings (steering and cliff speed-up) were then set by judgement, stronger than the tuning chose, after seeing both periods.
- Limits: most of the gain comes from averaging speeds better, not from terrain (without any terrain: 3.10 on the last 3 days). Direction is no better than plain inverse distance. No station sits on a cliff edge or in a lee eddy, so those effects are untested. One week and 8 stations is a small sample. The Kunanyi summit cannot be predicted from low stations (RMSE 9.2 kn).

### Opus 5.6: Local Knowledge (Valley plus local knowledge)
Layers, "Wind flow · Opus 5.6: Local Knowledge (beta)". Same terrain, station blending and look-ahead as Valley, plus rules for what is seen on the water. In winds the rules do not cover it is identical to Valley. Along the shadow stretch, in westerlies of any strength, the rule replaces Valley's own lee shelter (which slowed that shore by about 30% even at 11 kn, against what is seen).
- `flow-model-local.js` applies the rules; the rules are data, in `config/site.json` -> `flowLocal.options.rules`. Each has `said` (the observation, dated) and `guess` (what was assumed to draw it). To add knowledge, add or edit a rule; the fields are explained at the top of the file.
- Rules so far (24 Dec 2026, westerly): a wind shadow on the western shore from just south of John Garrow Light past Crayfish Point and the Alum Cliffs, absent up to 12 kn and averaging a fifth of the river width at 25 kn, its shape set by the skyline to the west; funnels out of Sandy Bay, Long Beach and Kingston Beach.
- Guesses: 45% of the open-river wind left in the shadow, funnels at 115%, their width and length, even growth from 12 to 25 kn, the wind sector (full from 245 to 295 degrees, none beyond 220 and 320).
- The height tiles leave a fringe of 0 to 1 m "land" up to 800 m off the western shore; this model treats anything under 1.2 m as water when it looks for the shore.
- Test: John Garrow Light hidden, a year of hourly readings, the 288 westerly hours where Valley expects 12 kn or more: Valley 5.85 kn RMSE, Local Knowledge 5.77 (better in 96% of day resamples). That is a small gain at the edge of the Long Beach funnel only. **No station stands in the shadow, so the shadow itself is not tested by any reading.** On the usual hidden-station test the two models score the same (3.22 kn).

### Opus 5.6: Derwent CFD 50 m
Layers, "Wind flow · Opus 5.6: Derwent CFD 50 m (beta)". `flow-model-cfd50.js` with `data/cfd-derwent-50m.json` (4.5 MB, 3.4 MB zipped, read only when the model is switched on).
- The data come from a 3D airflow calculation written for this map (steady RANS, k-epsilon, Coriolis, stable air above a 700 m mixed layer; 50 m cells, 40 levels, 16 wind directions). Inputs: AWS Terrain Tiles and ESA WorldCover 2021 (CC BY 4.0). No weather model and no station reading went into it. For each direction it holds the speed ratio (2% steps) and the turn.
- The page strips the calculated land effect from each reading, blends between stations (as Valley does), and puts the land effect back. Over land it shows what a mast on open ground would read.
- Checks: every direction settled to within 1.4%; no wind above 2.6 x open water; a smooth test ridge gave the textbook speed-up. **One check failed, grid size: 100 to 50 m still changed the 10 m wind by 12 to 31%, more than 200 to 100 m did (9 to 13% in the four directions compared). It is largest from south-west through north, so westerlies are its least certain directions.**
- **Sensor directions.** John Garrow Light and Hobart Port Tower read too far clockwise, by amounts that depend on the direction. `dirTable` in `config/site.json` gives the degrees to take off at readings of N, NE, E, SE, S, SW, W, NW (straight lines between): Garrow 41, 49, 44, 34, 45, 62, 47, 28; Port Tower 26, 37, 28, 16, 21, 29, 17, 13. It is used for the map arrows, those stations' graphs and wind roses and every model's map; logs and `data/recent.json` keep the raw reading, and the look-ahead still works in raw readings. Measured against agreeing neighbours, Dec 2025 to Dec 2026, 8 kn and more; fitted on days 1-21 and 29-31. Average direction difference from the neighbours on days 22-28: Garrow 16° (17° for a flat 45°, 47° uncorrected), Port Tower 9° (11° for a flat 24°, 24° uncorrected). Some of the difference is the land, not the sensor. If a sensor is re-aligned, remove its entry.

### Opus 5.6: Lake Macquarie CFD 50 m and Corio Bay CFD 50 m
Layers, "Wind flow · Opus 5.6: Lake Macquarie CFD 50 m (beta)" and "… Corio Bay CFD 50 m (beta)". The same model file and the same calculation as Derwent CFD 50 m, with `data/cfd-lake-macquarie-50m.json` (3.9 MB, 3.0 MB zipped; 39 x 45 km) and `data/cfd-corio-50m.json` (2.4 MB, 1.8 MB zipped; 45 x 39 km, Geelong to Portarlington), each read only when switched on. No outside wind model, no sensor corrections, no look-ahead (the look-ahead was trained on the Derwent only).

Hidden-station test, readings to 27 Dec 2026 01:47 UTC, last 3 days, speed RMSE in kn (mean error in brackets):

| | Readings | Inverse distance | CFD 50 m | Valley | Landfall |
|---|---|---|---|---|---|
| Corio, 7 stations | 790 | 3.45 (2.44) | 3.13 (2.46) | 2.78 | 2.95 |
| Corio, water stations only | 298 | 2.23 | 2.07 | 2.18 | 2.05 |
| Corio, 12 kn and over, all 7 days | 1002 | 3.52 | **3.75** | 3.26 | 2.99 |
| Lake Macquarie, 4 stations | 201 | 4.11 (2.90) | 4.18 (3.05) | - | - |

- **Corio is less accurate than Valley and Landfall**, which cover the same water, and reads about 2.3 kn low at 12 kn and over. The land is mostly flat, so finer cells add little.
- **Lake Macquarie is unproven**: under two days of readings, no better than inverse distance, about 3 kn low at Nobbys and Norah Head. Test it again when there are a few weeks.
- Checks: all 16 directions finished and settled to within 1.0% (Lake Macquarie) and 0.7% (Corio); no wind above 1.52 x open water. **Failed: grid size in every direction** (100 to 50 m still changed the 10 m wind by 9 to 26% and 5 to 12%, more than 200 to 100 m did), and the leftover mass error is at or over the 8% limit in one direction for Lake Macquarie (22.5°) and two for Corio (22.5° and 112.5°).

### Opus 5.6: Sydney CFD 50 m
Layers, "Wind flow · Opus 5.6: Sydney CFD 50 m (beta)". The same model file and calculation as Derwent CFD 50 m, with `data/cfd-sydney-50m.json` (3.5 MB, 2.6 MB zipped, read only when switched on): 36 x 42 km, Narrabeen to Cronulla and west to Olympic Park. No outside wind model, no sensor corrections, no look-ahead.
- Built-up land takes its roughness from mean building height (GHSL GHS-BUILT-H AGBH R2023A, 2018, 100 m, European Commission JRC, CC BY 4.0): 0.5 x height^0.7, 0.03 to 2.5 m. In an 8-direction trial this scored 4.10 kn against 4.17 with one value for all built-up land, better on all nine days. Single towers are not modelled.

Hidden-station test, 24 Dec 18:00 to 27 Dec 09:30 UTC 2026 (air type and building heights chosen on 19 to 24 Dec), speed RMSE in kn (mean error in brackets):

| | Readings | Inverse distance | Same blending, no land effect | Sydney CFD 50 m |
|---|---|---|---|---|
| All 10 stations | 1223 | 5.19 (3.85) | 4.85 (3.38) | **4.23 (3.05)** |
| Water and shore stations | 771 | 4.77 | 4.15 | **3.94** |
| Average wind 12 kn and over | 400 | 7.87 | 7.57 | **6.49** |

- Only 8.5 windy days of readings: test again when there are more. Hidden, Wedding Cake West was predicted 4.2 kn too low, Sydney Airport 3.8 and Kurnell 3.4.
- Checks: all 16 directions finished and settled to within 1.1%; no wind above 1.46 x open water. **Failed: grid size in every direction** (100 to 50 m still changed the 10 m wind by 10 to 26%, more than 200 to 100 m did), and the leftover mass error is at or over the 8% limit in two directions (202.5° and 292.5°).

### Opus 5.6: Combined
Layers, "Wind flow · Opus 5.6: Combined (beta)". `flow-model-combined.js`. No outside wind model or CFD data is used: only this site's own models, terrain, land cover and live stations. Sensor corrections as above; land effect = geometric mean of the 50 m CFD (evened out over about 600 m) and Valley, half each; stations count for less across a ridge (Ridgeline) or from water to land (Landfall); 35% of the speed is Landfall's, fading out between 300 and 700 m height; then the Local Knowledge rules, read from `flowLocal.options.rules` so there is one copy.

Hidden-station test of all Derwent models, one year of hourly readings (every 5th hour), scored on days 22-28 of each month, all settings chosen on the other days. Speed excludes the summit; "direction" leaves out the two misaligned sensors as targets.

| Model | Speed RMSE | Mean error | Direction | Speed RMSE, average wind 12 kn+ |
|---|---|---|---|---|
| Inverse distance | 3.87 | 2.96 | 24.4 | 4.88 |
| Sonnet 5.5: Landfall | 3.33 | 2.52 | 23.7 | 4.22 |
| Opus 5.6: Valley | 3.39 | 2.61 | 24.1 | 4.30 |
| Opus 5.6: Ridgeline | 3.36 | 2.57 | 23.9 | 4.27 |
| Opus 5.6: Local Knowledge | 3.39 | 2.61 | 24.1 | 4.31 |
| Opus 4.6: Remarkable | 3.59 | 2.76 | 24.0 | 4.64 |
| CFD Nowcast (smaller area) | 6.07 | 4.52 | 24.8 | 7.38 |
| **Derwent CFD 50 m** | 3.39 | 2.58 | 19.4 | 4.31 |
| **Combined** | **3.16** | **2.41** | **19.3** | **3.96** |

- Combined beat every other model on speed in all 1000 day resamples (84 days). The held-out days have been looked at four times for versions of Combined (3.15 to 3.17 each time); this version's settings were chosen on the other days only.
- Most of the direction gain is the two sensor corrections: Valley with them scores 19.5. The corrections have not been confirmed on the water yet.
- Without one part, Combined scores: no 50 m CFD 3.21, no Valley 3.15, no Landfall 3.20, no local rules 3.16, no sensor corrections 3.19. An earlier version that included Nornir Windfield data scored 3.17, so leaving it out cost nothing.
- In westerlies Combined (4.12) is no better than Valley (4.08), Landfall (4.05) or Ridgeline (4.03), and Derwent CFD 50 m is worse (4.33, reading about 1.5 kn low). No station stands in the shadow, the funnels or a lee, so those are untested.
- Is 16 directions enough? Two in-between directions (11.25 and 281.25) were calculated and compared with the blend of their neighbours: 3 and 5% apart on the water, 7 and 8% on land. Going from 8 to 16 directions improved Combined by 0.01 kn on the practice days. The grid check above is the larger uncertainty.

### Look-ahead, +1 to +3 h (Opus 5.6: Valley, Ridgeline, Local Knowledge, Derwent CFD 50 m and Combined)
Both Opus overlays on the Derwent have **Now, +1 h, +2 h and +3 h** buttons, which also work on past times in the History bar. A look-ahead first works out what each station should read by then, and each overlay draws its own map from those readings. No forecast or model output is read.

**One predictor, two maps.** It lives in `flow-model-own.js`; both overlays use the same expected readings and differ only in how they fill the map between stations. Inputs: every station's reading now, one and three hours ago, its neighbours, what is arriving from upwind, the summit, time of day, time of year and height of the sun, and BOM weather: pressure slope and change over 1 and 3 h, temperature and dew point change, dryness, land against sea temperature, sea breeze, mixing with the summit, cloud, rain, and the tide.

**Trained on a year (21 Dec 2025 to 20 Dec 2026, 20 stations, hourly), all four seasons.** The weights are in `data/ahead-derwent.json` (550 KB, 150 KB compressed, loaded on first use): a straight-line part whose daily rhythm shifts through the year, plus 280 small decision trees per hour ahead and wind component. It learnt from days 1 to 20 and 30 to 31 of each month and was judged on days 22 to 28 of each month. RMSE at the stations, kn:

| Unseen weeks, whole year | +1 h | +2 h | +3 h | +3 h summer / autumn / winter / spring | +3 h direction |
|---|---|---|---|---|---|
| No change | 3.56 | 4.28 | 4.80 | 5.18 / 4.43 / 4.53 / 5.02 | 39° |
| First version (days of data) | 3.27 | 3.89 | 4.34 | 4.33 / 4.24 / 4.36 / 4.43 | 38° |
| Trained, without BOM weather | 3.11 | 3.58 | 3.87 | 3.95 / 3.78 / 3.76 / 3.99 | 34° |
| **Trained, with BOM weather (on the page)** | **3.10** | **3.56** | **3.85** | **3.94 / 3.74 / 3.74 / 3.97** | **33°** |

On 21 to 23 Dec 2026, after the training year: 3.80, 4.67 and 5.13 kn against 3.95, 5.02 and 5.68 for the first version. The weather adds little speed skill (about 0.02 kn over the year), and more in direction (1° over the year, 5° at +3 h on those three days). Most of the gain is from the year of data and the trees. If the weather file or the trained file is missing, it carries on without it.

**New stations, 28 Dec 2026.** The table and the days above are for the first year-trained weights (16 stations, 160 trees). Tunnack, Hartz Mountain, Warra and Tasman Island were then added with their own year of BOM reports. The same unseen weeks, these four included, RMSE at +1, +2, +3 h: no change 3.48, 4.17, 4.70; first year-trained weights 3.09, 3.58, 3.92; **now 3.03, 3.48, 3.79**, better in 100% of day resamples. The gain is mostly at the new stations: at +3 h Tasman Island 5.12 to 4.47 and Hartz Mountain 5.20 to 4.52 (both were worse than "no change" before). The first 16 changed by -0.07 to +0.03 kn. With 160 trees Grove got 0.07 kn worse and that version was dropped; 280 trees was chosen on the learning days only. These weeks have now been used for more than one comparison. Mary Ann Bay and Single Hill have only days of readings, so they are not trained on: the look-ahead treats them by position and neighbours. 24 to 28 Dec at +3 h: Mary Ann Bay 3.02 kn against 4.12 for no change, Single Hill 2.79 against 4.17. On the maps, with each station hidden, the change was under 0.15 kn.

- **Live weather:** `scripts/fetch-wx.py` (run by `fetch-bom.sh`, about every 15 minutes) writes `data/wx.json` (last 3 days) and `data/log-wx/YYYY-MM-DD.csv` (kept for good). Sea temperature is BOM's RAMSSA daily analysis via the IMOS server, made from satellites, ships and buoys (it uses a BOM model's wind only to sort daytime satellite readings), 1 to 2 days behind.
- **Where the year came from:** BOM sells its archive, so the hourly station reports (as sent out by BOM) come from Ogimet's public archive; Hobart Airport from its aviation reports (Iowa Environmental Mesonet); TasPorts from its own server; tides and sea temperature from BOM. Rain is only "rained in the last hour at Hobart Airport"; cloud is Hobart Airport only; Dover reports about once a day.
- **Train again** (about once a year, or when stations change): `scripts/own-model-year.py` for each source (about an hour, slow on purpose), `own-model-year-pack.py`, then `own-model-train.py YEAR.json --apply`, which writes only if it beats the live weights in 90% of day resamples, by 0.1 kn overall or at one station, with no station more than 0.06 kn worse. The monthly `own-model-refit.py` checks the trained look-ahead but never changes it.

### Opus 5.6: Ridgeline
Layers, "Wind flow · Opus 5.6: Ridgeline (beta)", off by default. A separate design from the models above, made only from measured stations.

- `flow-model-own.js`: each reading is turned into the wind it would be on open water (land and hills upwind, height, crests, valley turning), spread by kriging in which stations count as further apart across the valley, across a ridge and up a hill, then the ground of each 150 m cell is put back on. A reading wildly above all its neighbours is nearly ignored.
- `data/terrain-derwent-own.json`: 150 m heights from AWS Terrain Tiles (zoom 12), 127 KB (64 KB compressed), loaded only when the overlay is on. Building it read 2.1 MB of tiles.

Test, 21 to 23 Dec 2026, settings chosen on 16 to 20 Dec; each station hidden in turn (with any twin within 1 km), Kunanyi left out. On its own 10 stations: RMSE 3.29 kn, MAE 2.43, bias 0.00, direction 38°, against 3.79 kn for inverse distance and 4.53 for the nearest station. Both Opus overlays on the same stations, inside the smaller Opus 5.6 map:

| RMSE kn at a hidden station | Now | +1 h | +2 h | +3 h |
|---|---|---|---|---|
| Inverse distance, no change | 3.40 | 4.68 | 5.94 | 7.06 |
| Opus 5.6: Valley | 3.34 | 4.38 | 5.19 | 5.71 |
| Opus 5.6: Ridgeline | 3.12 | 4.21 | 5.06 | 5.63 |

Ridgeline's Now map on the whole year (hourly, each station hidden in turn): RMSE 3.46 kn on Dec 2025 to 20 Nov 2026 and 3.69 on the 30 days after, against 3.95 and 4.22 for inverse distance. Re-tuning it on the year gained only 0.05 kn, so its settings stay.

With the look-ahead trained on a year, 21 to 23 Dec: Valley 4.34, 4.90, 5.15; Ridgeline 4.18, 4.81, 5.11 at +1, +2, +3 h.

Limits: three unseen days is few, and they were scored more than once during building, so small gaps between the two are not settled. Lee, cliff, crest and valley-turning strengths are judgement: no station can test them. Ridgeline reads about 2 kn low at John Garrow Light, and the Kunanyi summit cannot be predicted from below. The look-ahead cannot see a front before a station feels it, and its time-of-day part was learnt in one December week. In light wind the Opus 5.6 map can show about twice the station speed on hilltops.

**Monthly re-fit.** `python3 scripts/own-model-refit.py --archive "~/Documents/Claude/Live Wind Archive"` (a few seconds; add `--apply` to write accepted changes to `config/site.json`; it never commits). It re-fits Ridgeline's settings, its siting corrections (off so far: they did not help yet) and the shared look-ahead on the older days, and judges them on the newest third (at most 30 days). A change needs all of: 0.1 kn lower RMSE on the unseen days, better in 90% of day resamples, direction not 2° worse, at least 21 days, safety check passed. The first look-ahead weights had only to beat "no change", on 8 days. The Opus 5.6 map's own settings are re-tuned by the regular model review.

## Wind flow model, Port Phillip Bay (beta)
Layers, "Wind flow · Port Phillip · Opus 5.6: Valley (beta)", off by default. Same model file as the Derwent one (`flow-model-opus.js`) with its own settings (`flowPpb` in `config/site.json`) and a 240 m height grid (`data/terrain-port-phillip-opus.json`, 183 KB, 56 KB gzipped, AWS Terrain Tiles zoom 11).
- The land here is mostly flat, so what matters is the ground the wind has just crossed: it loses up to 40% after a long run over land and recovers over open water (`fetchF`, `fetchKm`). This is off for the Derwent.
- Test (16 to 23 Dec 2026, 21 stations, each hidden in turn together with any station within 1 km, because Fawkner Beacon is listed twice):

| | RMSE kn | MAE kn | bias kn | direction MAE | RMSE, last 3 days only |
|---|---|---|---|---|---|
| Inverse distance | 4.15 | 3.13 | -0.41 | 17.0° | 4.17 |
| Opus 5.6: Valley | 3.26 | 2.44 | -0.25 | 16.5° | 3.56 |

- Settings were chosen on the first 4 days, from several near-equal sets; those sets scored 3.56 to 3.85 on the last 3 days, so 3.6 to 3.8 is the fairer expectation. Without the land-crossing term it scores 3.79. Hills make no measurable difference.
- Limits: reads low at the Heads (Point Lonsdale by 3.6 kn, South Channel Island by 2.8 kn) and high in the city (Olympic Park by 3.6 kn) and at Ballam Park (3.1 kn). No station tests hilltops or Bass Strait outside the Heads. One week is a small sample.

**Flow drawing** (`flow-overlay.js`): lines use exact screen positions (Leaflet's `latLngToLayerPoint` rounds to whole pixels), are drawn at up to twice the screen resolution with tapered trails, and the colours fade from one map to the next.

## Water flow, Port Phillip and Corio Bay (beta)
`water-cfd-overlay.js` draws `data/water-port-phillip.json` (the bay and the Heads, 100 m cells) and `data/water-corio-bay.json` (Corio Bay to Portarlington, 50 m cells) as two layers, off by default: tide only, and tide plus live wind. The data come from our own depth-averaged flow calculation, tuned on three tide gauges and tested on four others.

- Main tide at the four hidden gauges: height within 6%, 4 to 13 minutes late. Copying a nearby gauge is as good or better at two of them.
- The Rip, against the Bureau of Meteorology's 2022 tidal stream table: slack within about 17 minutes, **peak speed about a quarter too low**.
- Currents elsewhere and the wind-driven part are untested: no open current readings were found.
- Same fields as `data/tidal-derwent.json`, plus `useMean` (keep the first, steady number), `wdir` (current added by a steady 20 kn wind from 8 directions), `lev` (drawing order), `tides` (places for the tide graph) and `box` (area whose stations give the wind).
- Credits: seabed AusBathyTopo Bass Strait 30 m 2022, Geoscience Australia, CC BY 4.0; tides from Bureau of Meteorology gauges through GESLA-4.

## Water flow, Port Dalrymple and the Tamar (beta)
`water-cfd-overlay.js` also draws `data/water-port-dalrymple.json` (Low Head to Launceston, 50 m cells) as two layers, off by default: tide only, and tide plus live wind. The data come from our own depth-averaged flow calculation, tuned on April 2018 water levels.

- Water levels, June to August 2018, five places: typical error 0.10 m, against 0.17 m for delaying and scaling the Low Head tide. This was a second look at those months, after a timing fault was fixed. Main tide height within 3.3%, timing within 8 minutes.
- **Current speeds are not measured or tested**, nor is the wind-driven part. Fastest about 4 to 4.5 kn at Batman Bridge on a spring tide.
- One check narrowly failed: above Batman Bridge, halving the cell size changed speeds by 10.1% on average (pass mark 10%).
- Bed roughness in the lower river is high, and depths near Launceston were increased up to twofold to match the measured tides. River floods are left out.
- `etaPlaces` holds the tide at Bell Bay and Launceston; `eta` is Low Head. `wr` is the current added per m/s of wind.
- Credits: seabed contours from theLIST © State of Tasmania; AusBathyTopo Bass Strait 30 m 2022, Geoscience Australia, and DEA Intertidal, CC BY 4.0; certain material reproduced under licence by permission of the Australian Hydrographic Service; tides from TasPorts, Bureau of Meteorology gauges through GESLA, and University of Tasmania loggers.

## Water flow, Lake Macquarie and Swansea Channel (beta)
`water-cfd-overlay.js` draws `data/water-lake-macquarie.json` (3,480 points, average of the top metre) as one layer, tide only, off by default. The file is fetched when the layer is first ticked. The data come from our own 3D flow calculation: 25 m cells, 8 layers, sandbanks that dry out. No outside flow model.

- Lake levels at two gauges it was not tuned on: about 3 cm typical error over 28 hours (7 cm with no model), after removing an unexplained steady 0.3 m offset.
- The lake's tide runs about 3 h 15 min behind the ocean (NSW tide charts: 3 h 10 min).
- **Currents are untested**: no open current readings were found. The month's peak of 5.3 kn near the Swansea gauge may read high.
- Wind-driven flow, floods and rain are not included. Our wind-driven results narrowly failed their grid check and have nothing to be tested against, so they are not on the map.
- Fields as `data/tidal-derwent.json`, plus `useMean` (keep the first, steady number: a real part of the channel's flow) and `etaLake` (level at Belmont).
- Credits: depths State of New South Wales and Office of Environment and Heritage, through AODN, CC BY 4.0; shoreline NSW Estuaries, CC BY; ocean tide fitted to Fort Denison readings, University of Hawaii Sea Level Center.

## Model accuracy table
The bottom of the Layers panel shows `data/accuracy.json`: each wind model's typical error with every station hidden in turn, beside a plain average of nearby stations on the same readings. The monthly review rewrites it.

## History bar (scroll back 3 days)
The **History** button (top right) opens a bar at the bottom of the page: slider, ◀ ▶ to step between each recorded time point (5-minute steps with at least 3 stations reporting), a play button and a Live button. The station arrows are redrawn from `data/recent.json` for the chosen time. Current meters and the tide gauge are hidden while looking at the past (they are not in the history). The wind-flow overlays use the same bar (it opens by itself while an overlay is on) so both always show the same time.

### Port Phillip · Sonnet 5.5: Landfall
Layers, "Wind flow · Port Phillip · Sonnet 5.5: Landfall (beta)", off by default. It reuses `flow-model.js` (the Hobart Sonnet method) with Port Phillip settings from `config/site.json` (`flowPps.options`), mainly a slow-down that grows with the land the wind has crossed in the last 15 km, on the 250 m grid `data/terrain-port-phillip-sonnet.json` (AWS Terrain Tiles). Test, 16 to 23 Dec 2026, 23 input stations, each hidden in turn together with any twin feed within 500 m; settings chosen on the first 4 days:

| | RMSE kn | MAE kn | bias kn | direction MAE | RMSE, held-out 3 days |
|---|---|---|---|---|---|
| Inverse distance | 4.28 | 3.27 | -0.41 | 16.6° | 4.31 |
| Sonnet 5.5: Landfall | 3.47 | 2.57 | 0.09 | 17.8° | 3.81 |

One week of data; lee effects are untested.

## Yacht-club stations via live-wind.com.au
Sandringham YC and Black Rock YC (Port Phillip) publish only through the Live Wind site's own public JSON (`/hc/query_graph.php`, the feed its web page loads; not an official API, so it may change or stop). `scripts/fetch-livewind.sh` reads them each pass (config: `lw.stations` in `config/site.json`) into `data/lw.json`; logged as source `lw`. Layer: "Yacht clubs (via live-wind.com.au)". Positions are Live Wind's own; Sandringham YC matches OpenStreetMap to about 150 m and the site owner accepted the Black Rock YC position. Both stations feed every wind model (live overlays, history bar, `data/recent.json`, and the monthly tuning and Sonnet-v-Opus tools).

## Historical data

Every reading is stored in [`data/log/`](data/log/) as one CSV per local day (`YYYY-MM-DD.csv`, time zone Australia/Sydney for the day boundary):

`time_utc,source,id,name,lat,lon,kn,gust_kn,dir_deg`

Direction is where the wind blows **from**, in degrees (for currents: where the water flows **towards**). Sources: `bom`, `pv`, `cwop`,
`rems_wind`, `rems_cur*` (current meters, depth bands), `rems_tide` (the `kn` column holds the measured height in metres and `gust_kn` the predicted height),
`rgyc` (history only). Older logs also hold `openmeteo` model rows from before that source was removed; nothing reads them. Rows are de-duplicated, so gaps fill in when a source catches up.
History from 14 Dec 2026 was merged from the five earlier single-area sites (Corio Bay, Derwent, Port Dalrymple, Port Phillip, Sydney Harbour).

## Run locally

```
python3 -m http.server 8000      # then open http://127.0.0.1:8000
bash scripts/log-data.sh         # fetch + log once (needs curl and jq)
```

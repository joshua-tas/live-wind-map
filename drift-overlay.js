/* Drift overlay (BETA): tidal current prediction for the Derwent estuary.
   Uses CSIRO TASSE Storm Bay harmonic model (CC BY 4.0). Personal use only.
   Two overlays: "drift" (tidal only) and "driftwind" (tidal + wind-driven current). */
(function (g) {
  "use strict";

  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const KN = 1.943844; // m/s to knots

  // current colour ramp: the site's wind colours, scaled so that red is 4 kn (the wind's red is 25 kn)
  const WIND = [[0,[150,30,200]],[5,[50,60,255]],[10,[70,190,40]],[15,[225,225,30]],[20,[255,150,20]],[25,[255,25,10]],[30,[185,0,0]],[45,[65,0,0]],[50,[125,125,125]]];
  const CUR_STOPS = WIND.map(([kn, c]) => [kn * 4 / 25, c]);
  function curColour(kn) {
    if (kn <= CUR_STOPS[0][0]) return CUR_STOPS[0][1];
    for (let i = 1; i < CUR_STOPS.length; i++) if (kn <= CUR_STOPS[i][0]) {
      const a = CUR_STOPS[i-1], b = CUR_STOPS[i], t = (kn - a[0]) / (b[0] - a[0]);
      return a[1].map((v, k) => Math.round(v + (b[1][k] - v) * t));
    }
    return CUR_STOPS[CUR_STOPS.length - 1][1];
  }
  const KEY_MAX = 5; // kn at the right end of the colour key
  const KEY_CSS = "linear-gradient(90deg," + [0, 0.8, 1.6, 2.4, 3.2, 4, 5].map((kn) => `rgb(${curColour(kn)}) ${kn / KEY_MAX * 100}%`).join(",") + ")";

  const CSS = `
.drift-bar{background:#ffffffe8;-webkit-backdrop-filter:blur(14px) saturate(1.6);backdrop-filter:blur(14px) saturate(1.6);
  border-radius:14px;box-shadow:0 2px 10px #0004;padding:7px 10px 8px;font:13px -apple-system,system-ui,sans-serif;color:#12355b;display:none;margin-top:6px}
.drift-bar.show{display:block}
.drift-bar.far{display:none!important}
body.sheet-open .drift-bar{display:none}
.drift-bar .r1{display:flex;align-items:center;gap:6px}
.drift-bar .r1 b{flex:1;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.drift-bar button{border:0;background:none;color:#12355b;font:600 13px inherit;padding:4px 8px;cursor:pointer;border-radius:8px;min-width:32px;min-height:30px}
.drift-bar button:hover{background:#12355b14}
.drift-bar .r2{display:flex;align-items:center;gap:6px;margin-top:2px}
.drift-bar input[type=range]{flex:1;min-width:0;accent-color:#116466;height:28px}
.drift-bar .when{font-size:12px;min-width:90px;text-align:right;color:#333;font-variant-numeric:tabular-nums}
.drift-bar .live{font-size:12px;border:1px solid #116466;color:#116466;padding:2px 8px;min-height:0;min-width:0}
.drift-bar .live.on{background:#116466;color:#fff}
.drift-bar .note{font-size:11.5px;color:#444;margin-top:4px;line-height:1.35}
.drift-bar .sub{font-size:11px;color:#666;margin-top:1px}
.drift-bar .fb-ahead{display:flex;gap:4px;margin-top:4px}
.drift-bar .fb-ahead button{flex:1;font-size:12px;border:1px solid #116466;color:#116466;padding:2px 4px;min-width:0;min-height:30px}
.drift-bar .fb-ahead button.on{background:#116466;color:#fff}
.drift-bar .cur-key{margin-top:6px;font-size:10.5px;color:#555}
.drift-bar .cur-key i{display:block;height:8px;border-radius:4px;margin:0 8px}
.drift-bar .cur-key div{position:relative;height:13px;margin:0 8px}
.drift-bar .cur-key div span{position:absolute;transform:translateX(-50%)}
.drift-bar .cur-key p{margin:1px 0 0}
.drift-bar .shrink{border:1px solid #116466;color:#116466;font-size:12px;min-height:30px;white-space:nowrap}
.drift-bar.small>.sub,.drift-bar.small .obs-info,.drift-bar.small .tide-leg,.drift-bar.small .note{display:none}
@media(max-width:600px){.drift-bar.small>.sub{display:block}.drift-bar{max-height:62dvh;overflow-y:auto}}
.drift-bar .tide-graph{margin-top:6px}
.drift-bar .tide-graph svg{display:block;width:100%;height:100px}
.drift-bar .tide-leg{display:flex;gap:8px;font-size:10px;color:#555;flex-wrap:wrap;margin-top:2px}
.drift-bar .tide-leg i{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:3px;border-radius:2px}
.drift-bar .obs-info{font-size:11px;color:#116466;margin-top:3px;font-weight:600}
.drift-cv{position:absolute;left:0;top:0;pointer-events:none}
`;

  let data = null; // loaded tidal harmonic data
  let kdTree = null; // spatial index for nearest-cell lookup

  // compute tidal current at cell j for time ms (unix ms)
  function tidalUV(j, ms) {
    const nc = data.ncoef, w = data.w, epoch = data.epochMs;
    const th = (ms - epoch) / 3.6e6; // hours since epoch
    const o = j * nc;
    // Start at zero: data.u[o] / data.v[o] hold a constant down-river flow that the TasPorts
    // current meters do not show (they average about 0 kn), so only the tidal harmonics are used.
    let u = 0;
    let v = 0;
    for (let i = 0; i < w.length; i++) {
      const x = w[i] * th, cx = Math.cos(x), sx = Math.sin(x);
      u += (data.u[o + 1 + 2*i] * cx + data.u[o + 2 + 2*i] * sx) / data.scale;
      v += (data.v[o + 1 + 2*i] * cx + data.v[o + 2 + 2*i] * sx) / data.scale;
    }
    return [u, v]; // m/s, east and north
  }

  // wind-driven current at cell j given wind anomaly (east, north) in m/s
  function windUV(j, we, wn) {
    const o = j * 4;
    const u = (data.wr[o] * we + data.wr[o+1] * wn) / 1e5;
    const v = (data.wr[o+2] * we + data.wr[o+3] * wn) / 1e5;
    return [u, v];
  }

  // tide height prediction at Hobart from eta harmonics
  function tideHeight(ms) {
    if (!data.eta) return null;
    const th = (ms - data.epochMs) / 3.6e6;
    let h = data.eta[0];
    for (let i = 0; i < data.w.length; i++) {
      const x = data.w[i] * th;
      h += data.eta[1 + 2*i] * Math.cos(x) + data.eta[2 + 2*i] * Math.sin(x);
    }
    return h; // metres above mean
  }

  // --- Environmental corrections ---
  let surgeMetre = 0;
  function updateSurge(measured, predictedH) {
    if (measured != null && predictedH != null) surgeMetre = measured - predictedH;
    else surgeMetre = 0;
  }

  // River outflow counts only when the river below Meadowbank Dam (above the tide) is high: see scripts/fetch-river.py.
  // RIVER_KN is [height m, extra down-river speed kn at the Tasman Bridge], measured in the top 4 m at the three
  // current meters, 2019-2026 (few days above 3 m). Direction and spread follow the model's steady pattern
  // (data.u[o], data.v[o]), which is RIVER_REF kn at the Bridge.
  const RIVER_KN = [[3.4, 0.2], [3.9, 0.35], [5.1, 0.5], [6.7, 0.75]], RIVER_REF = 0.28;
  let riverScale = 0, riverText = "";

  function riverSpeed(h) {
    if (h <= RIVER_KN[0][0]) return RIVER_KN[0][1];
    for (let i = 1; i < RIVER_KN.length; i++) if (h <= RIVER_KN[i][0]) {
      const a = RIVER_KN[i-1], b = RIVER_KN[i];
      return a[1] + (b[1] - a[1]) * (h - a[0]) / (b[0] - a[0]);
    }
    return RIVER_KN[RIVER_KN.length - 1][1];
  }

  function updateRiver(rv) {
    riverScale = 0; riverText = "";
    if (!rv || rv.height24 == null || Date.now() - Date.parse(rv.updated) > 24 * 3600e3) return;
    const at = `River below Meadowbank Dam ${rv.height24.toFixed(2)} m`;
    if (rv.on) {
      const kn = riverSpeed(rv.height24);
      riverScale = kn / RIVER_REF;
      riverText = `River outflow included: ${at}, about ${kn.toFixed(1)} kn extra down-river at the surface`;
    } else riverText = `River outflow not included: ${at} (counts from ${rv.onHeight} m)`;
  }

  const SURGE_CUR_GAIN = 0.5;

  function applyCorrections(u, v, j) {
    const surgeFactor = 1 + surgeMetre * SURGE_CUR_GAIN;
    u *= surgeFactor;
    v *= surgeFactor;

    if (riverScale > 0) {
      u += riverScale * data.u[j * data.ncoef] / data.scale;
      v += riverScale * data.v[j * data.ncoef] / data.scale;
    }
    return [u, v];
  }

  // Live current meter correction: compare observed vs predicted at meter locations
  let currentObsFactor = 1; // multiplier from live readings
  let currentObsInfo = "";  // text summary of correction

  // BOM predicted high/low tides from wx.json
  let bomTideHL = null;

  // build a simple grid-based spatial index for cell lookup
  function buildIndex() {
    const n = data.ncell;
    const latMin = Math.min(...data.lat), latMax = Math.max(...data.lat);
    const lonMin = Math.min(...data.lon), lonMax = Math.max(...data.lon);
    const res = 0.003;
    const nx = Math.ceil((lonMax - lonMin) / res) + 1;
    const ny = Math.ceil((latMax - latMin) / res) + 1;
    const grid = new Array(nx * ny);
    for (let i = 0; i < n; i++) {
      const gx = Math.floor((data.lon[i] - lonMin) / res);
      const gy = Math.floor((data.lat[i] - latMin) / res);
      const k = gy * nx + gx;
      if (!grid[k]) grid[k] = [];
      grid[k].push(i);
    }
    return { grid, nx, ny, lonMin, latMin, res };
  }

  function nearestCell(lat, lon) {
    if (!kdTree) return -1;
    const { grid, nx, ny, lonMin, latMin, res } = kdTree;
    const gx = Math.floor((lon - lonMin) / res);
    const gy = Math.floor((lat - latMin) / res);
    let best = -1, bd = 1e9;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = gx + dx, y = gy + dy;
      if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
      const bucket = grid[y * nx + x];
      if (!bucket) continue;
      for (const i of bucket) {
        const d = (data.lat[i] - lat) ** 2 + (data.lon[i] - lon) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    }
    return best;
  }

  g.DriftOverlay = function (C) {
    const map = C.map, TZ = C.TZ, KEY = C.key;
    const isWind = C.windMode;
    const TITLE = isWind ? "Drift + Wind current" : "Tidal current · Drift";

    if (!document.getElementById("driftcss")) {
      const st = document.createElement("style"); st.id = "driftcss"; st.textContent = CSS;
      document.head.appendChild(st);
    }

    C.addLayer(KEY, `${TITLE} (beta)`, C.note);
    const group = C.layers[KEY].group;

    let canvas = null, ctx = null;
    let aheadH = 0;
    let isLive = true;
    let tideData = null;
    let markers = [];

    // --- control bar (inside the dock) ---
    const dock = C.dock;
    const bar = document.createElement("div");
    bar.className = "drift-bar"; bar.dataset.k = KEY;
    bar.innerHTML = `
      <div class="r1"><b>${TITLE}</b><span class="fl-beta">BETA</span><button type="button" class="shrink"></button></div>
      <div class="sub">${isWind ? "CSIRO Storm Bay tidal harmonics + wind-driven current from live readings" : "CSIRO Storm Bay tidal harmonics (8 constituents) · calibrated with live current meters · not for navigation"}</div>
      <div class="fb-ahead">
        <button data-h="-3">-3 h</button>
        <button data-h="-2">-2 h</button>
        <button data-h="-1">-1 h</button>
        <button class="on" data-h="0">Now</button>
        <button data-h="1">+1 h</button>
        <button data-h="2">+2 h</button>
        <button data-h="3">+3 h</button>
      </div>
      <div class="obs-info"></div>
      <div class="river-info sub"></div>
      <div class="tide-graph"><svg></svg>
        <div class="tide-leg"><span><i style="border-top:1.5px dashed #999;background:none"></i>Predicted (MSL)</span><span><i style="background:#e55;height:1px"></i>Now</span><span style="margin-left:auto">metres above MSL</span></div>
      </div>
      <div class="cur-key"><i style="background:${KEY_CSS}"></i>
        <div>${[0, 1, 2, 3, 4].map((kn) => `<span style="left:${kn / KEY_MAX * 100}%">${kn}</span>`).join("")}<span style="left:100%">kn</span></div>
        <p>Water speed · arrows show the direction it flows</p>
      </div>
      <div class="note">Source: CSIRO TASSE Storm Bay model (CC BY 4.0). Tidal harmonics${isWind ? " + wind response" : ""} with an air-pressure correction. River outflow is added only when the BOM gauge below Meadowbank Dam reaches 3.4 m. The top few metres usually drift down-river a little more than shown.</div>`;
    dock.appendChild(bar);

    // remove any old drift-tray from a previous version
    const oldTray = document.getElementById("drift-tray");
    if (oldTray) oldTray.remove();

    // shrink to the time buttons and tide graph; remembered on this device
    const shrinkBtn = bar.querySelector(".shrink");
    function setSmall(on) {
      bar.classList.toggle("small", on);
      shrinkBtn.textContent = on ? "More ▴" : "Shrink ▾";
      shrinkBtn.setAttribute("aria-expanded", String(!on));
    }
    let small = false;
    try { const v = localStorage.getItem("drift-small"); small = v ? v === "1" : innerWidth <= 600; } catch (e) { small = innerWidth <= 600; }
    setSmall(small);
    shrinkBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      small = !small;
      setSmall(small);
      try { localStorage.setItem("drift-small", small ? "1" : "0"); } catch (err) { /* ignore */ }
      draw();
    });

    // ahead buttons
    const aheadBtns = bar.querySelectorAll(".fb-ahead button");
    for (const btn of aheadBtns) {
      btn.addEventListener("click", () => {
        aheadH = parseInt(btn.dataset.h);
        for (const b of aheadBtns) b.classList.toggle("on", b === btn);
        draw();
      });
    }
    aheadH = 0;
    for (const b of aheadBtns) b.classList.toggle("on", b.dataset.h === "0");

    // --- canvas overlay ---
    function ensureCanvas() {
      if (canvas) return;
      canvas = document.createElement("canvas");
      canvas.className = "drift-cv";
      map.getPane("overlayPane").appendChild(canvas);
      ctx = canvas.getContext("2d");
    }

    function resize() {
      if (!canvas) return;
      const s = map.getSize();
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      canvas.style.left = topLeft.x + "px";
      canvas.style.top = topLeft.y + "px";
      canvas.width = s.x * devicePixelRatio;
      canvas.height = s.y * devicePixelRatio;
      canvas.style.width = s.x + "px";
      canvas.style.height = s.y + "px";
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    }

    // --- draw current arrows ---
    // mean wind of the live Derwent stations, m/s east and north, less the mean already in the tidal data
    function liveWind() {
      if (!isWind || !data.wmean || !C.FLOWOBS) return null;
      let su = 0, sv = 0, w = 0;
      for (const o of C.FLOWOBS() || []) {
        if (o[3] == null || o[4] == null || o[5]) continue;
        if (o[1] < -43.3 || o[1] > -42.6 || o[2] < 147 || o[2] > 147.8) continue;   // Derwent stations only
        if (/kunanyi/i.test(o[0])) continue;   // summit, 1270 m: not the wind on the river
        su -= Math.sin(o[4] * D2R) * o[3] / KN; sv -= Math.cos(o[4] * D2R) * o[3] / KN; w++;
      }
      return w ? [su / w - data.wmean[0], sv / w - data.wmean[1]] : null;
    }
    // the current shown at one place, used by both the arrows and the pop-up
    function shownUV(i, ms, wind) {
      let [u, v] = tidalUV(i, ms);
      if (wind) { const [wu, wv] = windUV(i, wind[0], wind[1]); u += wu; v += wv; }
      [u, v] = applyCorrections(u, v, i);
      const f = aheadH === 0 ? currentObsFactor : 1;   // live meters only correct "Now"
      return [u * f, v * f];
    }

    function draw() {
      if (!data || !canvas || !visible()) return;
      resize();
      const s = map.getSize();
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      ctx.clearRect(0, 0, s.x, s.y);

      const ms = Date.now() + aheadH * 3600000;
      const zoom = map.getZoom();
      const bounds = map.getBounds();

      const skip = zoom >= 15 ? 1 : zoom >= 14 ? 3 : zoom >= 13 ? 5 : zoom >= 12 ? 8 : 12;
      const arrowLen = zoom >= 15 ? 20 : zoom >= 14 ? 18 : zoom >= 13 ? 15 : 12;

      const wind = liveWind();

      let drawn = 0;
      for (let i = 0; i < data.ncell; i += skip) {
        const lat = data.lat[i], lon = data.lon[i];
        if (lat < bounds.getSouth() || lat > bounds.getNorth() || lon < bounds.getWest() || lon > bounds.getEast()) continue;

        const [u, v] = shownUV(i, ms, wind);

        const spd = Math.sqrt(u * u + v * v) * KN;
        if (spd < 0.005) continue;

        const pt = map.latLngToLayerPoint([lat, lon]).subtract(topLeft);
        const dir = Math.atan2(u, v);
        const rgba = curColour(spd); // [r, g, b]

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(dir);

        ctx.strokeStyle = `rgb(${rgba[0]},${rgba[1]},${rgba[2]})`;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = Math.min(2.5, 1.2 + spd * 0.5);

        const len = arrowLen * Math.min(1.5, 0.5 + spd * 0.8);
        ctx.beginPath();
        ctx.moveTo(0, len / 2);
        ctx.lineTo(0, -len / 2);
        ctx.stroke();

        const hs = Math.max(3, len * 0.25);
        ctx.beginPath();
        ctx.moveTo(0, -len / 2);
        ctx.lineTo(-hs * 0.5, -len / 2 + hs);
        ctx.lineTo(hs * 0.5, -len / 2 + hs);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
        drawn++;
      }

      drawTideGraph(ms);
    }

    function drawTideGraph(nowMs) {
      const svg = bar.querySelector(".tide-graph svg");
      if (!svg) return;
      const W = Math.max(280, svg.clientWidth || 0), H = 100, l = 28, r = 8, t = 24, b = 30, iw = W - l - r, ih = H - t - b;
      const t0 = nowMs - 12 * 3600e3, t1 = nowMs + 12 * 3600e3;

      const pts = [];
      for (let ms = t0; ms <= t1; ms += 5 * 60000) {
        const h = tideHeight(ms);
        if (h != null) pts.push({ t: ms, h });
      }
      if (pts.length < 2) { svg.innerHTML = ""; return; }

      const heights = pts.map(p => p.h);
      let lo = Math.floor(Math.min(...heights) * 4) / 4;
      let hi = Math.ceil(Math.max(...heights) * 4) / 4;
      if (hi - lo < 0.5) hi = lo + 0.5;
      lo = Math.floor(lo * 2) / 2;
      hi = Math.ceil(hi * 2) / 2;
      if (hi - lo < 0.5) hi = lo + 0.5;

      const X = d => l + (d - t0) / (t1 - t0) * iw;
      const Y = v => t + ih - ((v - lo) / (hi - lo)) * ih;

      let grid = "";
      for (let v = lo; v <= hi + 1e-9; v += 0.25) {
        const isHalf = Math.abs(v * 2 - Math.round(v * 2)) < 0.01;
        grid += `<line x1="${l}" x2="${W-r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${isHalf ? "#c8cdd6" : "#ebeef3"}"/>`;
        if (isHalf) grid += `<text x="${l-4}" y="${Y(v)+4}" font-size="11" font-weight="600" fill="#556" text-anchor="end">${v.toFixed(1)}</text>`;
      }

      const hhmm = d => new Date(d).toLocaleTimeString("en-AU", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
      for (let x = Math.ceil(t0 / (3600e3)) * 3600e3; x <= t1; x += 3600e3) {
        const hh = new Date(x).toLocaleString("en-AU", { timeZone: TZ, hour: "2-digit", hour12: false });
        const major = hh === "00" || hh === "06" || hh === "12" || hh === "18";
        grid += `<line x1="${X(x)}" x2="${X(x)}" y1="${t}" y2="${t+ih}" stroke="${major ? "#c5cad3" : "#ebeef3"}"/>`;
        if (major)
          grid += `<text x="${X(x)}" y="${H-1}" font-size="10" fill="#667" text-anchor="middle">${hhmm(x)}</text>`;
      }

      const path = pts.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + " " + Y(p.h).toFixed(1)).join(" ");
      const nowLine = `<line x1="${X(nowMs)}" x2="${X(nowMs)}" y1="${t}" y2="${t+ih}" stroke="#e55" stroke-width="1.2" stroke-dasharray="4 2"/>`;

      // measured tide omitted: TasPorts uses chart datum, harmonics use MSL — different vertical references

      // High and Low tide marks
      let hlMarks = "";
      if (bomTideHL && bomTideHL.length) {
        const vis = bomTideHL.filter(p => p.t >= t0 && p.t <= t1);
        for (let i = 0; i < vis.length; i++) {
          const p = vis[i];
          const prev = i > 0 ? vis[i-1] : bomTideHL.find(q => q.t < p.t && p.t - q.t < 12 * 3600e3);
          const next = i < vis.length - 1 ? vis[i+1] : bomTideHL.find(q => q.t > p.t && q.t - p.t < 12 * 3600e3);
          let isHigh = true;
          if (prev && p.h < prev.h) isHigh = false;
          if (next && p.h < next.h) isHigh = false;
          const harmH = tideHeight(p.t);
          if (harmH == null) continue;
          const label = isHigh ? "H" : "L";
          const px = X(p.t), py = Y(harmH);
          hlMarks += `<circle cx="${px}" cy="${py}" r="3" fill="${isHigh ? "#1a5" : "#c44"}" stroke="#fff" stroke-width="0.8"/>`;
          hlMarks += `<text x="${px}" y="${py + (isHigh ? -6 : 13)}" font-size="11" font-weight="600" fill="${isHigh ? "#1a5" : "#c44"}" text-anchor="middle">${label} ${p.h.toFixed(1)}m</text>`;
          hlMarks += `<text x="${px}" y="${py + (isHigh ? -17 : 24)}" font-size="10" fill="#556" text-anchor="middle">${hhmm(p.t)}</text>`;
        }
      } else {
        for (let i = 1; i < pts.length - 1; i++) {
          const prev = pts[i-1].h, cur = pts[i].h, next = pts[i+1].h;
          if ((cur > prev && cur > next) || (cur < prev && cur < next)) {
            const isHigh = cur > prev;
            const px = X(pts[i].t), py = Y(cur);
            const label = isHigh ? "H" : "L";
            hlMarks += `<circle cx="${px}" cy="${py}" r="3" fill="${isHigh ? "#1a5" : "#c44"}" stroke="#fff" stroke-width="0.8"/>`;
            hlMarks += `<text x="${px}" y="${py + (isHigh ? -6 : 13)}" font-size="11" font-weight="600" fill="${isHigh ? "#1a5" : "#c44"}" text-anchor="middle">${label} ${cur.toFixed(1)}m</text>`;
            hlMarks += `<text x="${px}" y="${py + (isHigh ? -17 : 24)}" font-size="10" fill="#556" text-anchor="middle">${hhmm(pts[i].t)}</text>`;
          }
        }
      }

      let surgeText = "";
      if (Math.abs(surgeMetre) > 0.01) {
        const sign = surgeMetre > 0 ? "+" : "";
        surgeText = `<text x="${W-r}" y="10" font-size="10" fill="#966" text-anchor="end">Surge: ${sign}${surgeMetre.toFixed(2)}m</text>`;
      }

      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      svg.innerHTML = grid + nowLine +
        `<path d="${path}" fill="none" stroke="#999" stroke-width="1.2" stroke-dasharray="4 3"/>` +
        hlMarks + surgeText;
    }

    // --- show/hide ---
    function visible() { return C.layers[KEY] && C.layers[KEY].on; }

    function anyDriftVisible() {
      for (const k of ["drift", "driftwind"]) if (C.layers[k] && C.layers[k].on) return true;
      return false;
    }
    function show() {
      bar.classList.add("show");
      ensureCanvas();
      resize();
      draw();
    }

    function hide() {
      bar.classList.remove("show");
      if (canvas) { ctx.clearRect(0, 0, canvas.width, canvas.height); }
    }

    let asked = false, meterSeen = null;   // the data is fetched only when the layer is first switched on
    group.on("add", () => { show(); if (!asked) { asked = true; load().then(() => { if (!data) asked = false; if (meterSeen) setCurrentObs(meterSeen); }); } });
    group.on("remove", hide);

    map.on("moveend zoomend", () => { if (visible()) draw(); });
    map.on("resize", () => { if (visible()) { resize(); draw(); } });

    map.on("click", (e) => {
      if (!visible() || !data) return;
      const j = nearestCell(e.latlng.lat, e.latlng.lng);
      if (j < 0) return;

      const ms = Date.now() + aheadH * 3600e3;
      const wind = liveWind(), [u, v] = shownUV(j, ms, wind);
      const spd = Math.sqrt(u*u + v*v) * KN;
      const dirTo = (Math.atan2(u, v) * R2D + 360) % 360;
      const h = tideHeight(ms);

      const pt = [data.lat[j], data.lon[j]];
      const dist = map.distance(e.latlng, L.latLng(pt[0], pt[1]));
      if (dist > 500) return;

      const hhmm = d => new Date(d).toLocaleTimeString("en-AU", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
      const calNote = aheadH === 0 && currentObsFactor !== 1 ? ` · calibrated ×${currentObsFactor.toFixed(2)}` : "";
      L.popup({ className: "drift-popup" })
        .setLatLng(e.latlng)
        .setContent(`<b>${spd.toFixed(2)} kn</b> toward ${Math.round(dirTo)}°` +
          (h != null ? `<br>Tide: ${h.toFixed(2)} m` : "") +
          `<br><span style="font-size:11px;color:#666">${aheadH === 0 ? "Now" : (aheadH > 0 ? "+" : "") + aheadH + " h"} · ${hhmm(ms)} · ${wind ? "tide + live wind" : "tidal prediction"}${calNote}</span>`)
        .openOn(map);
    });

    // load tidal data
    async function load() {
      try {
        const r = await fetch("data/tidal-derwent.json?" + Date.now());
        if (!r.ok) throw new Error(r.status);
        data = await r.json();
        kdTree = buildIndex();
        if (visible()) draw();
      } catch (e) {
        console.warn("Drift: tidal data not loaded", e);
      }
      // load BOM weather data for surge and tide predictions
      try {
        const r = await fetch("data/wx.json?" + Date.now());
        if (!r.ok) throw 0;
        const wx = await r.json();
        if (wx.tide && wx.tide.length) {
          bomTideHL = wx.tide.map(p => ({ t: p[0] * 60000, h: p[1] }));
        }
        const hobart = wx.st && (wx.st["Hobart (Ellerslie Road)"] || wx.st["Hobart Airport"]);
        if (hobart && hobart.h && hobart.h.length) {
          const latest = hobart.h[hobart.h.length - 1];
          const pressure = latest[4];
          if (pressure != null) {
            const pressureSurge = (1013.25 - pressure) * 0.01;
            updateSurge(pressureSurge, 0);
          }
        }
      } catch (e) { /* wx.json optional */ }
      // river outflow
      try {
        const r = await fetch("data/river.json?" + Date.now());
        if (!r.ok) throw 0;
        updateRiver(await r.json());
        bar.querySelector(".river-info").textContent = riverText;
        if (visible()) draw();
      } catch (e) { /* river.json optional */ }
    }

    function setTideData(td) {
      tideData = td;
      if (visible()) draw();
    }

    // Accept live current meter observations and compute correction factor
    // meters: [{lat, lon, kn, dir}] where dir = direction water flows TOWARD
    function setCurrentObs(meters) {
      if (meters && meters.length) meterSeen = meters;
      if (!data || !meters || !meters.length) { currentObsFactor = 1; currentObsInfo = ""; return; }

      const ms = Date.now();
      let sumObs = 0, sumPred = 0, n = 0;
      for (const m of meters) {
        if (m.kn == null || m.kn < 0.02) continue; // skip near-zero readings
        const j = nearestCell(m.lat, m.lon);
        if (j < 0) continue;

        let [u, v] = tidalUV(j, ms);
        [u, v] = applyCorrections(u, v, j);
        const predKn = Math.sqrt(u*u + v*v) * KN;
        if (predKn < 0.02) continue; // avoid division by tiny numbers

        sumObs += m.kn;
        sumPred += predKn;
        n++;
      }

      if (n > 0 && sumPred > 0.05) {
        const raw = sumObs / sumPred;
        // clamp to reasonable range: 0.5x to 2x
        currentObsFactor = Math.max(0.5, Math.min(2.0, raw));
        const pct = Math.round((currentObsFactor - 1) * 100);
        const sign = pct >= 0 ? "+" : "";
        currentObsInfo = `Live calibration: ${n} meter${n>1?"s":""}, ${sign}${pct}% (observed ${sumObs.toFixed(2)} kn vs predicted ${sumPred.toFixed(2)} kn)`;
      } else {
        currentObsFactor = 1;
        currentObsInfo = "";
      }

      const infoEl = bar.querySelector(".obs-info");
      if (infoEl) infoEl.textContent = currentObsInfo;
      if (visible()) draw();
    }

    return { draw, setTideData, setCurrentObs, group };
  };
})(window);

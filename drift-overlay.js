/* Drift overlay (BETA): tidal current prediction for the Derwent estuary.
   Uses CSIRO TASSE Storm Bay harmonic model (CC BY 4.0). Personal use only.
   Two overlays: "drift" (tidal only) and "driftwind" (tidal + wind-driven current). */
(function (g) {
  "use strict";

  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const KN = 1.943844; // m/s to knots

  // current colour ramp: transparent 0, light teal 0.2, teal 0.5, blue 1, dark blue 2+
  const CUR_STOPS = [[0,[140,200,210,0.4]],[0.1,[100,200,200,0.6]],[0.2,[60,170,180,0.7]],[0.5,[50,160,170,0.8]],[1,[30,100,180,0.9]],[1.5,[20,50,140,0.95]],[2,[60,0,100,0.95]]];
  function curColour(kn) {
    if (kn <= CUR_STOPS[0][0]) return CUR_STOPS[0][1];
    for (let i = 1; i < CUR_STOPS.length; i++) if (kn <= CUR_STOPS[i][0]) {
      const a = CUR_STOPS[i-1], b = CUR_STOPS[i], t = (kn - a[0]) / (b[0] - a[0]);
      return a[1].map((v, k) => Math.round((v + (b[1][k] - v) * t) * 100) / 100);
    }
    return CUR_STOPS[CUR_STOPS.length - 1][1];
  }

  const CSS = `
.drift-bar{background:#ffffffe8;-webkit-backdrop-filter:blur(14px) saturate(1.6);backdrop-filter:blur(14px) saturate(1.6);
  border-radius:14px;box-shadow:0 2px 10px #0004;padding:7px 10px 8px;font:13px -apple-system,system-ui,sans-serif;color:#12355b;display:none;margin-top:6px}
.drift-bar.show{display:block}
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
.drift-bar .tide-graph{margin-top:6px}
.drift-bar .tide-graph svg{display:block;width:100%}
.drift-bar .fb-ahead{display:flex;gap:4px;margin-top:4px}
.drift-bar .fb-ahead button{flex:1;font-size:12px;border:1px solid #116466;color:#116466;padding:2px 4px;min-width:0;min-height:30px}
.drift-bar .fb-ahead button.on{background:#116466;color:#fff}
.drift-bar .leg{display:flex;gap:8px;font-size:10.5px;color:#555;margin-top:4px;flex-wrap:wrap}
.drift-bar .leg i{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:3px;border-radius:2px}
.drift-cv{position:absolute;left:0;top:0;pointer-events:none}
`;

  let data = null; // loaded tidal harmonic data
  let kdTree = null; // spatial index for nearest-cell lookup

  // compute tidal current at cell j for time ms (unix ms)
  function tidalUV(j, ms) {
    const nc = data.ncoef, w = data.w, epoch = data.epochMs;
    const th = (ms - epoch) / 3.6e6; // hours since epoch
    const o = j * nc;
    let u = data.u[o] / data.scale;
    let v = data.v[o] / data.scale;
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
    const u = (data.wr[o] * we + data.wr[o+1] * wn) / data.scale;
    const v = (data.wr[o+2] * we + data.wr[o+3] * wn) / data.scale;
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

  // build a simple grid-based spatial index for cell lookup
  function buildIndex() {
    const n = data.ncell;
    const latMin = Math.min(...data.lat), latMax = Math.max(...data.lat);
    const lonMin = Math.min(...data.lon), lonMax = Math.max(...data.lon);
    const res = 0.003; // ~300m grid cells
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
    const isWind = C.windMode; // true for the tide+wind overlay
    const TITLE = isWind ? "Drift + Wind current" : "Tidal current · Drift";

    if (!document.getElementById("driftcss")) {
      const st = document.createElement("style"); st.id = "driftcss"; st.textContent = CSS;
      document.head.appendChild(st);
    }

    C.addLayer(KEY, `${TITLE} (beta)`, C.note);
    const group = C.layers[KEY].group;

    let canvas = null, ctx = null;
    let aheadH = 0; // hours ahead (0 = now, negative = past)
    let isLive = true;
    let tideData = null; // BOM + TasPorts tide measurements
    let markers = [];

    // --- control bar ---
    const dock = C.dock;
    const bar = document.createElement("div");
    bar.className = "drift-bar";
    bar.innerHTML = `
      <div class="r1"><b>${TITLE}</b><span class="fl-beta">BETA</span></div>
      <div class="sub">${isWind ? "CSIRO Storm Bay tidal harmonics + wind-driven current from live readings" : "CSIRO Storm Bay tidal harmonics (8 constituents) · personal use · not for navigation"}</div>
      <div class="fb-ahead">
        <button class="on" data-h="-3">-3 h</button>
        <button data-h="-2">-2 h</button>
        <button data-h="-1">-1 h</button>
        <button data-h="0">Now</button>
        <button data-h="1">+1 h</button>
        <button data-h="2">+2 h</button>
        <button data-h="3">+3 h</button>
      </div>
      <div class="tide-graph"></div>
      <div class="leg">
        <span><i style="background:#64c8c8"></i>< 0.2 kn</span>
        <span><i style="background:#32a0aa"></i>0.5 kn</span>
        <span><i style="background:#1e648c"></i>1 kn</span>
        <span><i style="background:#3c0064"></i>2+ kn</span>
        <span>Arrows show direction water flows</span>
      </div>
      <div class="note">Source: CSIRO TASSE Storm Bay model (CC BY 4.0). Tidal prediction only${isWind ? " + wind response" : ""}; does not account for river flow, storm surge or baroclinic effects.</div>`;
    dock.appendChild(bar);

    // ahead buttons
    const aheadBtns = bar.querySelectorAll(".fb-ahead button");
    for (const btn of aheadBtns) {
      btn.addEventListener("click", () => {
        aheadH = parseInt(btn.dataset.h);
        for (const b of aheadBtns) b.classList.toggle("on", b === btn);
        draw();
      });
    }
    // default to Now
    aheadH = 0;
    for (const b of aheadBtns) b.classList.toggle("on", b.dataset.h === "0");

    // --- canvas overlay ---
    function ensureCanvas() {
      if (canvas) return;
      canvas = document.createElement("canvas");
      canvas.className = "drift-cv";
      canvas.style.zIndex = "399";
      map.getContainer().appendChild(canvas);
      ctx = canvas.getContext("2d");
    }

    function resize() {
      if (!canvas) return;
      const s = map.getSize();
      canvas.width = s.x * devicePixelRatio;
      canvas.height = s.y * devicePixelRatio;
      canvas.style.width = s.x + "px";
      canvas.style.height = s.y + "px";
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    }

    // --- draw current arrows ---
    function draw() {
      if (!data || !canvas || !visible()) return;
      resize();
      const s = map.getSize();
      ctx.clearRect(0, 0, s.x, s.y);

      const ms = Date.now() + aheadH * 3600000;
      const zoom = map.getZoom();
      const bounds = map.getBounds();

      // determine cell spacing based on zoom
      const skip = zoom >= 15 ? 1 : zoom >= 14 ? 3 : zoom >= 13 ? 5 : zoom >= 12 ? 8 : 12;
      const arrowLen = zoom >= 15 ? 20 : zoom >= 14 ? 18 : zoom >= 13 ? 15 : 12;

      // get current wind for wind-driven overlay
      let windE = 0, windN = 0;
      if (isWind && data.wmean && C.FLOWOBS) {
        const obs = C.FLOWOBS();
        if (obs && obs.length) {
          let su = 0, sv = 0, w = 0;
          for (const o of obs) {
            if (o[3] == null || o[4] == null || o[5]) continue; // kn, dir, stale
            const kn = o[3], dir = o[4] * D2R;
            const ms_to_kn = kn / KN; // approx m/s
            su += -Math.sin(dir) * ms_to_kn; // wind dir is FROM
            sv += -Math.cos(dir) * ms_to_kn;
            w += 1;
          }
          if (w > 0) {
            windE = su / w - data.wmean[0];
            windN = sv / w - data.wmean[1];
          }
        }
      }

      let drawn = 0;
      for (let i = 0; i < data.ncell; i += skip) {
        const lat = data.lat[i], lon = data.lon[i];
        if (lat < bounds.getSouth() || lat > bounds.getNorth() || lon < bounds.getWest() || lon > bounds.getEast()) continue;

        let [u, v] = tidalUV(i, ms);
        if (isWind) {
          const [wu, wv] = windUV(i, windE, windN);
          u += wu; v += wv;
        }

        const spd = Math.sqrt(u * u + v * v) * KN; // knots
        if (spd < 0.005) continue;

        const pt = map.latLngToContainerPoint([lat, lon]);
        const dir = Math.atan2(u, v); // direction water flows TO (east, north frame)
        const rgba = curColour(spd);

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(-dir); // canvas Y is down

        ctx.strokeStyle = `rgba(${rgba[0]},${rgba[1]},${rgba[2]},${rgba[3]})`;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = Math.min(2.5, 1.2 + spd * 0.5);

        // arrow shaft
        const len = arrowLen * Math.min(1.5, 0.5 + spd * 0.8);
        ctx.beginPath();
        ctx.moveTo(0, len / 2);
        ctx.lineTo(0, -len / 2);
        ctx.stroke();

        // arrowhead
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

      // draw tide graph in the bar
      drawTideGraph(ms);
    }

    function drawTideGraph(nowMs) {
      const tg = bar.querySelector(".tide-graph");
      if (!tg) return;
      const W = 280, H = 80, l = 28, r = 4, t = 4, b = 16, iw = W - l - r, ih = H - t - b;
      const t0 = nowMs - 6 * 3600e3, t1 = nowMs + 6 * 3600e3;

      // compute predicted heights
      const pts = [];
      for (let ms = t0; ms <= t1; ms += 10 * 60000) {
        const h = tideHeight(ms);
        if (h != null) pts.push({ t: ms, h });
      }
      if (pts.length < 2) { tg.innerHTML = ""; return; }

      const heights = pts.map(p => p.h);
      const lo = Math.floor(Math.min(...heights) * 4) / 4;
      const hi = Math.ceil(Math.max(...heights) * 4) / 4 || lo + 0.5;
      const X = d => l + (d - t0) / (t1 - t0) * iw;
      const Y = v => t + ih - ((v - lo) / (hi - lo)) * ih;

      let g = "";
      // grid lines
      for (let v = lo; v <= hi + 1e-9; v += 0.25)
        g += `<line x1="${l}" x2="${W-r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e3e8ef"/>` +
             `<text x="${l-3}" y="${Y(v)+3}" font-size="8" fill="#888" text-anchor="end">${v.toFixed(1)}</text>`;

      // time labels
      const hhmm = d => { const dt = new Date(d); return dt.toLocaleTimeString("en-AU", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }); };
      for (let x = Math.ceil(t0 / (3 * 3600e3)) * 3 * 3600e3; x <= t1; x += 3 * 3600e3)
        g += `<line x1="${X(x)}" x2="${X(x)}" y1="${t}" y2="${t+ih}" stroke="#eef1f5"/>` +
             `<text x="${X(x)}" y="${H-3}" font-size="8" fill="#888" text-anchor="middle">${hhmm(x)}</text>`;

      // tide curve
      const path = pts.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + " " + Y(p.h).toFixed(1)).join(" ");

      // now line
      const nowLine = `<line x1="${X(nowMs)}" x2="${X(nowMs)}" y1="${t}" y2="${t+ih}" stroke="#e55" stroke-width="1" stroke-dasharray="3 2"/>`;

      // measured tide overlay from TasPorts
      let measPath = "";
      if (tideData && tideData.length) {
        const mp = tideData.filter(p => p.t >= t0 && p.t <= t1 && p.m != null);
        if (mp.length > 1)
          measPath = `<path d="${mp.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + " " + Y(p.m).toFixed(1)).join(" ")}" fill="none" stroke="#116466" stroke-width="1.5"/>`;
      }

      tg.innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="max-width:${W}px">${g}${nowLine}<path d="${path}" fill="none" stroke="#999" stroke-width="1.2" stroke-dasharray="4 3"/>${measPath}</svg>` +
        `<div class="leg"><span><i style="border-top:1.5px dashed #999;background:none"></i>Predicted</span>${measPath ? '<span><i style="background:#116466"></i>Measured</span>' : ''}<span style="margin-left:auto">metres</span></div>`;
    }

    // --- show/hide ---
    function visible() { return C.layers[KEY] && C.layers[KEY].on; }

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

    // hook into layer toggle
    const origAdd = group.addTo.bind(group);
    const origRemove = group.removeFrom ? group.removeFrom.bind(group) : group.remove.bind(group);
    group.addTo = function (m) { origAdd(m); show(); return group; };
    group.removeFrom = group.remove = function (m) { origRemove(m || map); hide(); return group; };

    map.on("moveend zoomend", () => { if (visible()) draw(); });
    map.on("resize", () => { if (visible()) { resize(); draw(); } });

    // tap on the map to show current at that point
    map.on("click", (e) => {
      if (!visible() || !data) return;
      const j = nearestCell(e.latlng.lat, e.latlng.lng);
      if (j < 0) return;

      const ms = Date.now() + aheadH * 3600e3;
      let [u, v] = tidalUV(j, ms);
      if (isWind) {
        // simplified - would need live wind
      }
      const spd = Math.sqrt(u*u + v*v) * KN;
      const dirTo = (Math.atan2(u, v) * R2D + 360) % 360;
      const h = tideHeight(ms);

      const pt = [data.lat[j], data.lon[j]];
      const dist = map.distance(e.latlng, L.latLng(pt[0], pt[1]));
      if (dist > 500) return; // too far from any cell

      const hhmm = d => new Date(d).toLocaleTimeString("en-AU", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
      L.popup({ className: "drift-popup" })
        .setLatLng(e.latlng)
        .setContent(`<b>${spd.toFixed(2)} kn</b> toward ${Math.round(dirTo)}°` +
          (h != null ? `<br>Tide: ${h.toFixed(2)} m` : "") +
          `<br><span style="font-size:11px;color:#666">${aheadH === 0 ? "Now" : (aheadH > 0 ? "+" : "") + aheadH + " h"} · ${hhmm(ms)} · tidal prediction only</span>`)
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
    }

    // load measured tide for the graph overlay
    function setTideData(td) {
      tideData = td;
      if (visible()) draw();
    }

    load();
    return { draw, setTideData, group };
  };
})(window);

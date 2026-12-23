/* Hobart wind-flow overlay (BETA): animated streamlines + colour shading drawn from flow-model.js.
   Off by default. Shown only while its Layers tick is on. Includes a history slider (past 7 days) that is only
   visible while the overlay is on. Created by index.html:  window.FLOW = FlowOverlay({...}) */
(function (g) {
  "use strict";
  const CSS = `
.fl-beta{display:inline-block;background:#f5a800;color:#3a2a00;font:800 10px -apple-system,system-ui,sans-serif;letter-spacing:.06em;border-radius:5px;padding:1px 5px;margin-left:4px;vertical-align:1px}
.flowbar{position:absolute;z-index:1000;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 54px);width:min(440px,calc(100vw - 20px));
  background:#ffffffe8;-webkit-backdrop-filter:blur(14px) saturate(1.6);backdrop-filter:blur(14px) saturate(1.6);border-radius:14px;box-shadow:0 2px 10px #0004;
  padding:7px 10px 8px;font:13px -apple-system,system-ui,sans-serif;color:#12355b;display:none}
.flowbar.show{display:block}
body.sheet-open .flowbar{display:none}
.flowbar .r1{display:flex;align-items:center;gap:6px}
.flowbar .r1 b{flex:1;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.flowbar button{border:0;background:none;color:#12355b;font:600 15px inherit;padding:4px 8px;cursor:pointer;border-radius:8px;min-width:32px;min-height:30px}
.flowbar button:hover{background:#12355b14}
.flowbar .r2{display:flex;align-items:center;gap:6px;margin-top:2px}
.flowbar input[type=range]{flex:1;min-width:0;accent-color:#1e6fe0;height:28px}
.flowbar .when{font-size:12px;min-width:104px;text-align:right;color:#333;font-variant-numeric:tabular-nums}
.flowbar .live{font-size:12px;border:1px solid #1e6fe0;color:#1e6fe0;padding:2px 8px;min-height:0;min-width:0}
.flowbar .live.on{background:#1e6fe0;color:#fff}
.flowbar .note{font-size:11.5px;color:#444;margin-top:4px;line-height:1.35}
.flowbar .fb-leg{display:grid;grid-template-columns:1fr 1fr 1fr auto;font-size:10.5px;color:#555;margin-top:3px;align-items:end;row-gap:1px}
.flowbar .fb-leg i{grid-column:1/-1;height:8px;border-radius:4px;border:1px solid #8886}
.flowbar .fb-leg span:last-child{text-align:right}
.flowbar .sub{font-size:11px;color:#666;margin-top:1px}
.flow-cv{position:absolute;left:0;top:0;pointer-events:none}
body.flow-past .wm{opacity:.4}
@media(max-width:430px){.flowbar{bottom:calc(env(safe-area-inset-bottom) + 52px)}}`;

  const D2R = Math.PI / 180;
  // warm scale (yellow > orange > red > purple): stands out from blue water, unlike the blue station-arrow scale
  const STOPS = [[0, [255, 250, 200]], [4, [255, 234, 140]], [8, [254, 196, 79]], [12, [253, 141, 60]], [17, [240, 59, 32]], [23, [189, 0, 38]], [30, [110, 0, 120]]];
  const rampRGB = (kn) => {
    if (kn <= STOPS[0][0]) return STOPS[0][1];
    for (let i = 1; i < STOPS.length; i++) if (kn <= STOPS[i][0]) {
      const a = STOPS[i - 1], b = STOPS[i], t = (kn - a[0]) / (b[0] - a[0]);
      return a[1].map((v, k) => Math.round(v + (b[1][k] - v) * t));
    }
    return STOPS[STOPS.length - 1][1];
  };
  const LEG = "linear-gradient(90deg," + STOPS.map((x) => `rgb(${x[1]}) ${Math.round(x[0] / 30 * 100)}%`).join(",") + ")";

  g.FlowOverlay = function (C) {
    const map = C.map, cfg = C.CFG.flow, TZ = C.TZ;
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    C.addLayer("flow", 'Wind flow model · Hobart <span class="fl-beta">BETA</span>', "Animated flow estimated from live stations and terrain · off by default");
    const group = C.layers.flow.group;
    let model = null, modelP = null, F = null, hist = null, histP = null, atMin = null, steps = [], idx = 0, nObs = 0, played = null;
    const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

    // ---------- control bar ----------
    const bar = document.createElement("div"); bar.className = "flowbar"; bar.id = "flowbar";
    bar.innerHTML = `<div class="r1"><span class="fl-beta" style="margin:0">BETA</span><b>Modelled wind flow · Hobart</b>
      <button id="fbInfo" aria-label="About this model" title="About this model">ⓘ</button><button id="fbHide" aria-label="Hide wind flow overlay" title="Hide">✕</button></div>
      <div class="r2"><button id="fbPlay" aria-label="Play history" title="Play">▶</button><input id="fbRange" type="range" min="0" max="0" step="1" value="0" aria-label="Scroll back through previous maps">
      <span class="when" id="fbWhen">Live</span><button class="live on" id="fbLive">Live</button></div>
      <div class="sub" id="fbSub"></div>
      <div class="fb-leg"><i style="background:${LEG}"></i><span>0</span><span>10</span><span>20</span><span>30+ kn flow</span></div>
      <div class="note" id="fbNote" style="display:none">Estimated from the live station readings and the shape of the land (Hobart and the Derwent only). It is a beta model, not a forecast and not a measurement.
      Tested on the last 7 days of readings by hiding each station in turn: typical error about 2.5 kn and 35°. Light winds, sea breezes, gusts and the lee of Kunanyi are the weakest. Tap the map for the modelled wind at that spot.
      Height data: AWS Terrain Tiles. Drag the slider to look back through previous maps (up to 7 days).</div>`;
    document.body.appendChild(bar);
    const $b = (s) => bar.querySelector(s);
    $b("#fbHide").onclick = () => { const cb = document.querySelector('#panel input[data-k="flow"]'); if (cb) { cb.checked = false; cb.dispatchEvent(new Event("change", { bubbles: true })); } };
    $b("#fbInfo").onclick = () => { const n = $b("#fbNote"); n.style.display = n.style.display === "none" ? "block" : "none"; };
    $b("#fbRange").oninput = (e) => { stop(); setIdx(+e.target.value); };
    $b("#fbLive").onclick = () => { stop(); setIdx(steps.length - 1 > 0 ? steps.length - 1 : 0); };
    $b("#fbPlay").onclick = () => {
      if (played) { stop(); return; }
      if (!steps.length) return;
      if (idx >= steps.length - 1) idx = Math.max(0, steps.length - 49);   // replay the last day
      $b("#fbPlay").textContent = "❚❚";
      played = setInterval(() => { if (idx >= steps.length - 1) { stop(); return; } setIdx(idx + 1); }, 350);
    };
    function stop() { if (played) { clearInterval(played); played = null; } $b("#fbPlay").textContent = "▶"; }
    const fmtT = (m) => new Date(m * 60000).toLocaleString("en-AU", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

    // ---------- data ----------
    const elevOf = (n) => { const m = /\((\d+) m\)/.exec(n); return m ? +m[1] : undefined; };
    const inRange = (o) => o.lat > model.T.s - 0.6 && o.lat < model.T.n + 0.6 && o.lon > model.T.w - 0.7 && o.lon < model.T.e + 0.7;
    function liveObs() {
      return Object.values(C.FLOWOBS).filter((o) => !o.stale && o.kn != null && o.dir != null && inRange(o)).map((o) => ({ name: o.name, lat: o.lat, lon: o.lon, kn: o.kn, dir: o.dir, elev: elevOf(o.name) }));
    }
    function pastObs(t) {
      const out = [];
      for (const o of Object.values(C.FLOWOBS)) {
        const a = hist && hist.s[o.name]; if (!a || !inRange(o)) continue;
        let best = null, bd = 1e9; for (const r of a) { const d = Math.abs(r[0] - t); if (d < bd) { bd = d; best = r; } }
        if (best && bd <= 20 && best[1] != null && best[2] != null) out.push({ name: o.name, lat: o.lat, lon: o.lon, kn: best[1], dir: best[2], elev: elevOf(o.name) });
      }
      return out;
    }
    function ensureModel() {
      if (modelP) return modelP;
      modelP = fetch(cfg.terrain).then((r) => r.json()).then((T) => { model = new FlowModel.Model(T, cfg.options); return model; });
      return modelP;
    }
    function ensureHist() {
      if (histP) return histP;
      histP = fetch("data/recent.json?" + Math.floor(Date.now() / 600000)).then((r) => r.json()).then((h) => { hist = h; buildSteps(); return h; }).catch(() => null);
      return histP;
    }
    function buildSteps() {
      const now = Math.floor(Date.now() / 60000);
      let tmin = now; for (const a of Object.values(hist.s)) if (a.length && a[0][0] < tmin) tmin = a[0][0];
      tmin = Math.max(tmin, now - 7 * 1440);
      steps = []; for (let t = Math.ceil(tmin / 30) * 30; t <= now; t += 30) steps.push(t);
      steps.push(null);                                             // last step = live
      const r = $b("#fbRange"); r.max = steps.length - 1; if (idx === 0 || idx >= steps.length) idx = steps.length - 1; r.value = idx;
    }

    // ---------- compute + draw ----------
    function compute() {
      if (!model) return;
      const t = steps.length ? steps[idx] : null;
      const obs = t == null ? liveObs() : pastObs(t);
      nObs = obs.length;
      F = nObs >= 3 ? model.run(obs) : null;
      const live = t == null;
      $b("#fbLive").classList.toggle("on", live);
      $b("#fbWhen").textContent = live ? "Now" : fmtT(t);
      $b("#fbRange").value = idx;
      document.body.classList.toggle("flow-past", !live);
      $b("#fbSub").textContent = F ? (live ? `Live · ${nObs} stations${C.updated ? " · " + C.updated() : ""}` : `Past map · ${nObs} stations · station arrows still show now`) : (live ? "Waiting for live readings…" : "Not enough readings at this time");
      layer._paint();
    }
    function setIdx(i) { idx = Math.max(0, Math.min(steps.length - 1, i)); compute(); }

    // ---------- canvas layer ----------
    const FlowLayer = L.Layer.extend({
      onAdd(m) {
        this._m = m;
        if (!m.getPane("flow")) { const p = m.createPane("flow"); p.style.zIndex = 250; p.style.pointerEvents = "none"; }
        const pane = m.getPane("flow");
        this._cv = L.DomUtil.create("canvas", "flow-cv", pane); this._pc = L.DomUtil.create("canvas", "flow-cv", pane);
        this._img = document.createElement("canvas");
        this._parts = []; this._run = true;
        m.on("move zoom viewreset resize", this._reset, this);
        m.on("click", this._probe, this);
        document.addEventListener("visibilitychange", this._vis = () => { if (!document.hidden) this._loop(); });
        bar.classList.add("show");
        ensureModel().then(() => { if (!this._m) return; return ensureHist(); }).then(() => { if (this._m) { if (!steps.length) buildSteps(); compute(); } });
        this._reset();
      },
      onRemove(m) {
        this._run = false; this._m = null; stop();
        m.off("move zoom viewreset resize", this._reset, this); m.off("click", this._probe, this);
        document.removeEventListener("visibilitychange", this._vis);
        L.DomUtil.remove(this._cv); L.DomUtil.remove(this._pc);
        bar.classList.remove("show"); document.body.classList.remove("flow-past");
        if (this._popup) m.closePopup(this._popup);
      },
      _reset() {
        const m = this._m; if (!m) return;
        const s = m.getSize(), o = m.containerPointToLayerPoint([0, 0]);
        for (const c of [this._cv, this._pc]) { c.width = s.x; c.height = s.y; L.DomUtil.setPosition(c, o); }
        this._o = o;
        this._paint();
      },
      _xy(lat, lon) { const p = this._m.latLngToLayerPoint([lat, lon]); return [p.x - this._o.x, p.y - this._o.y]; },
      _paint() {
        const m = this._m; if (!m || !this._cv) return;
        const ctx = this._cv.getContext("2d"); ctx.clearRect(0, 0, this._cv.width, this._cv.height);
        this._pc.getContext("2d").clearRect(0, 0, this._pc.width, this._pc.height);
        if (!F || !model) { return; }
        // colour image (one pixel per model cell, soft edge)
        const mx = F.mx, my = F.my, im = this._img; im.width = mx; im.height = my;
        const ic = im.getContext("2d"), id = ic.createImageData(mx, my), E = 5;
        for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
          const k = j * mx + i, v = F.spd[k], c = rampRGB(v), e = Math.min(1, Math.min(i, mx - 1 - i, j, my - 1 - j) / E);
          const a = (0.30 + 0.28 * Math.min(1, v / 12)) * e * (v < 0.5 ? v / 0.5 : 1);
          id.data[k * 4] = c[0]; id.data[k * 4 + 1] = c[1]; id.data[k * 4 + 2] = c[2]; id.data[k * 4 + 3] = Math.round(a * 255);
        }
        ic.putImageData(id, 0, 0);
        const a = this._xy(model.T.n, model.T.w), b = this._xy(model.T.n - my * model.dlat, model.T.w + mx * model.dlon);
        ctx.imageSmoothingEnabled = true; ctx.drawImage(im, a[0], a[1], b[0] - a[0], b[1] - a[1]);
        this._seed();
        if (reduce) this._static(); else this._loop();
      },
      _seed() {
        const m = this._m, s = m.getSize(), n = Math.max(500, Math.min(2200, Math.round(s.x * s.y / 480)));
        this._parts = []; for (let i = 0; i < n; i++) this._parts.push(this._spawn({}));
      },
      _spawn(p) {
        const T = model.T, b = this._m.getBounds();
        const s = Math.max(T.s, b.getSouth()), nn = Math.min(T.n, b.getNorth()), w = Math.max(T.w, b.getWest()), e = Math.min(T.e, b.getEast());
        if (s >= nn || w >= e) { p.lat = T.n; p.lon = T.w; p.age = 999; return p; }
        p.lat = s + Math.random() * (nn - s); p.lon = w + Math.random() * (e - w); p.age = Math.floor(Math.random() * 60); p.life = 50 + Math.random() * 50; return p;
      },
      _loop() {
        if (this._anim || reduce) return; this._anim = true; let last = 0;
        const step = (ts) => {
          if (!this._run || !this._m || document.hidden) { this._anim = false; return; }
          if (ts - last >= 33) { last = ts; this._frame(); }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      },
      _frame() {
        if (!F) return;
        const ctx = this._pc.getContext("2d"), m = this._m, tmp = {};
        ctx.globalCompositeOperation = "destination-out"; ctx.fillStyle = "rgba(0,0,0,0.08)"; ctx.fillRect(0, 0, this._pc.width, this._pc.height);
        ctx.globalCompositeOperation = "source-over"; ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(10,24,52,0.78)"; ctx.beginPath();
        for (const p of this._parts) {
          const r = model.sample(F, p.lat, p.lon, tmp);
          if (!r || r.spd < 0.4 || ++p.age > p.life) { this._spawn(p); continue; }
          const a = m.latLngToLayerPoint([p.lat, p.lon]), k = 0.13;
          const bpt = L.point(a.x + r.u * k, a.y - r.v * k), ll = m.layerPointToLatLng(bpt);
          ctx.moveTo(a.x - this._o.x, a.y - this._o.y); ctx.lineTo(bpt.x - this._o.x, bpt.y - this._o.y);
          p.lat = ll.lat; p.lon = ll.lng;
        }
        ctx.stroke();
      },
      _static() {            // reduced motion: draw fixed streamlines once
        const ctx = this._pc.getContext("2d"), m = this._m, tmp = {}; ctx.strokeStyle = "rgba(10,24,52,0.7)"; ctx.lineWidth = 1.4;
        for (const p of this._parts.slice(0, 700)) {
          this._spawn(p); ctx.beginPath(); let a = m.latLngToLayerPoint([p.lat, p.lon]); ctx.moveTo(a.x - this._o.x, a.y - this._o.y);
          for (let s = 0; s < 22; s++) {
            const ll = m.layerPointToLatLng(a), r = model.sample(F, ll.lat, ll.lng, tmp); if (!r || r.spd < 0.4) break;
            a = L.point(a.x + r.u * 0.5, a.y - r.v * 0.5); ctx.lineTo(a.x - this._o.x, a.y - this._o.y);
          }
          ctx.stroke();
        }
      },
      _probe(e) {
        if (!F || !model || !model.inside(e.latlng.lat, e.latlng.lng)) return;
        const r = model.sample(F, e.latlng.lat, e.latlng.lng); if (!r) return;
        const dir = (Math.atan2(-r.u, -r.v) / D2R + 360) % 360, names = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
        const k = model.cellOf(e.latlng.lat, e.latlng.lng), h = Math.max(0, Math.round(model.h[k]));
        this._popup = L.popup({ closeButton: false, className: "flowpop" }).setLatLng(e.latlng)
          .setContent(`<b>${r.spd.toFixed(1)} kn</b> from ${Math.round(dir)}° ${names[Math.round(dir / 22.5) % 16]}<br><small>Modelled (beta) · ground ${model.water[k] ? "sea" : h + " m"}</small>`).openOn(this._m);
      }
    });
    const layer = new FlowLayer(); group.addLayer(layer);

    return {
      refresh() { if (layer._m && model) compute(); },
      isOn() { return !!layer._m; },
      get model() { return model; }, get field() { return F; }, get layer() { return layer; }
    };
  };
})(window);

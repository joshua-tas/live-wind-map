/* Hobart wind-flow overlay (BETA): animated streamlines + colour shading drawn from flow-model.js.
   Off by default. Shown only while its Layers tick is on. Includes a history slider (past 7 days) that is only
   visible while the overlay is on. Created by index.html, once per model:  FlowOverlay({key, name, about, cfg, Model, ...}).
   Optional: ahead:[1,2,3] adds Now / +1 h / ... buttons; needs predict(...) here, or a model with ahead(obs now, obs an hour ago, unix minute, hours) -> expected station readings.
   index.html keeps only one of them switched on at a time. */
(function (g) {
  "use strict";
  const CSS = `
.fl-beta{display:inline-block;background:#f5a800;color:#3a2a00;font:800 10px -apple-system,system-ui,sans-serif;letter-spacing:.06em;border-radius:5px;padding:1px 5px;margin-left:4px;vertical-align:1px}
.flowbar{background:#ffffffe8;-webkit-backdrop-filter:blur(14px) saturate(1.6);backdrop-filter:blur(14px) saturate(1.6);border-radius:14px;box-shadow:0 2px 10px #0004;
  padding:7px 10px 8px;font:13px -apple-system,system-ui,sans-serif;color:#12355b;display:none}
.flowbar.show{display:block}
.flowbar.far{display:none!important}
.flowbar.locked #hbX{display:none}
.flowbar button:disabled{opacity:.3;cursor:default}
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
.flowbar .fb-leg{display:grid;grid-template-columns:repeat(5,1fr) auto;font-size:10.5px;color:#555;margin-top:3px;align-items:end;row-gap:1px}
.flowbar .fb-leg i{grid-column:1/-1;height:8px;border-radius:4px;border:1px solid #8886}
.flowbar .fb-leg span:last-child{text-align:right}
.flowbar .sub{font-size:11px;color:#666;margin-top:1px}
.flowbar .fb-ahead{display:flex;gap:4px;margin-top:4px}
.flowbar .fb-ahead button{flex:1;font-size:12px;border:1px solid #1e6fe0;color:#1e6fe0;padding:2px 4px;min-width:0;min-height:30px}
.flowbar .fb-ahead button.on{background:#1e6fe0;color:#fff}
.flow-cv{position:absolute;left:0;top:0;pointer-events:none}
body.flow-on .leaflet-tile-pane{filter:grayscale(1) contrast(.9) brightness(1.08)}
`;

  const D2R = Math.PI / 180;
  const BIN = 16, TRAIL = 26;                                   // spread bins across the view; trail length in 1/30 s
  const TAIL = [[1.7, 0.85], [1.45, 0.6], [1.15, 0.38], [0.85, 0.18]];   // [width, opacity] from head to tail
  // wind colour scale shared with the station arrows (supplied by index.html)
  let STOPS = [[0, [150, 30, 200]], [50, [125, 125, 125]]], LEG = "";
  const rampRGB = (kn) => {
    if (kn <= STOPS[0][0]) return STOPS[0][1];
    for (let i = 1; i < STOPS.length; i++) if (kn <= STOPS[i][0]) {
      const a = STOPS[i - 1], b = STOPS[i], t = (kn - a[0]) / (b[0] - a[0]);
      return a[1].map((v, k) => Math.round(v + (b[1][k] - v) * t));
    }
    return STOPS[STOPS.length - 1][1];
  };

  g.FlowOverlay = function (C) {
    const map = C.map, cfg = C.cfg, TZ = C.TZ, KEY = C.key;
    if (C.scale) { STOPS = C.scale; LEG = C.css; }
    if (!document.getElementById("flowcss")) { const st = document.createElement("style"); st.id = "flowcss"; st.textContent = CSS; document.head.appendChild(st); }
    const TITLE = `Wind flow · ${C.place ? C.place + " · " : ""}${C.name}`;
    C.addLayer(KEY, `${TITLE} (beta)`, C.note);
    const group = C.layers[KEY].group;
    let model = null, modelP = null, F = null, nObs = 0;
    const TM = C.time;   // shared scroll-back time control (History bar), owned by index.html
    const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

    // ---------- control bar ----------
    const bar = document.createElement("div"); bar.className = "flowbar"; bar.dataset.k = KEY;
    bar.innerHTML = `<div class="r1"><span class="fl-beta" style="margin:0">BETA</span><b>${C.place ? C.place + " · " + C.name : TITLE}</b>
      <button id="fbInfo" aria-label="About this model" title="About this model">ⓘ</button><button id="fbHide" aria-label="Hide wind flow overlay" title="Hide">✕</button></div>
      <div class="sub" id="fbSub"></div>${C.ahead ? `<div class="fb-ahead" role="group" aria-label="Look ahead">${[0, ...C.ahead].map((h) => `<button data-h="${h}" aria-pressed="${!h}" class="${h ? "" : "on"}">${h ? "+" + h + " h" : "Now"}</button>`).join("")}</div>` : ""}
      <div class="fb-leg"><i style="background:${LEG}"></i><span>0</span><span>10</span><span>20</span><span>30</span><span>40</span><span>50+ kn</span></div>
      <div class="note" id="fbNote" style="display:none">${C.about} Tap the map for the modelled wind at that spot.
      Height data: AWS Terrain Tiles. Use the History bar below to look back through previous maps (up to 3 days).</div>`;
    C.dock.insertBefore(bar, C.hbar);
    const $b = (s) => bar.querySelector(s);
    $b("#fbHide").onclick = () => { const cb = document.querySelector(`#panel input[data-k="${KEY}"]`); if (cb) { cb.checked = false; cb.dispatchEvent(new Event("change", { bubbles: true })); } };
    $b("#fbInfo").onclick = () => { const n = $b("#fbNote"); n.style.display = n.style.display === "none" ? "block" : "none"; };
    const fmtT = (m) => new Date(m * 60000).toLocaleString("en-AU", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

    let ahead = 0, shownFor = ""; const seen = [];   // hours looked ahead; live readings kept since the page opened, for the trend
    bar.querySelectorAll(".fb-ahead button").forEach((b) => b.onclick = () => {
      ahead = +b.dataset.h; bar.querySelectorAll(".fb-ahead button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); compute();
    });

    // ---------- data ----------
    const elevOf = (n) => { const m = /\((\d+) m\)/.exec(n); return m ? +m[1] : undefined; };
    const inRange = (o) => o.lat > model.T.s - 0.6 && o.lat < model.T.n + 0.6 && o.lon > model.T.w - 0.7 && o.lon < model.T.e + 0.7;
    function liveObs() {
      return Object.values(C.FLOWOBS).filter((o) => !o.stale && o.kn != null && o.dir != null && inRange(o)).map((o) => ({ name: o.name, lat: o.lat, lon: o.lon, kn: o.kn, dir: o.dir, elev: elevOf(o.name) }));
    }
    function pastObs(t) {
      const out = [], hist = TM.hist;
      for (const o of Object.values(C.FLOWOBS)) {
        const a = hist && hist.s[o.name]; if (!a || !inRange(o)) continue;
        let best = null, bd = 1e9; for (const r of a) { const d = Math.abs(r[0] - t); if (d < bd) { bd = d; best = r; } }
        if (best && bd <= 20 && best[1] != null && best[2] != null) out.push({ name: o.name, lat: o.lat, lon: o.lon, kn: best[1], dir: best[2], elev: elevOf(o.name) });
      }
      return out;
    }
    // expected station readings `ahead` hours after minute t, from the readings then and an hour earlier (no forecast is read)
    const extra = { wx: null, model: null }; let wxAt = 0, modelAt = 0;      // files for the look-ahead, read only when it is first used: BOM weather (again every 10 minutes) and the trained weights (once)
    function loadExtra() {
      const get = (k, u) => fetch(u).then((r) => r.ok ? r.json() : Promise.reject()).then((w) => { extra[k] = w; if (ahead && layer._m && model) compute(); }), n = Date.now();
      if (C.wx && n - wxAt > 600000) { wxAt = n; get("wx", C.wx + "?" + Math.floor(n / 300000)).catch(() => {}); }
      if (C.trained && !extra.model && n - modelAt > 60000) { modelAt = n; get("model", C.trained).catch(() => {}); }
    }
    function lookAhead(obs, t) {
      loadExtra();
      const ago = pastObs(t - 60), have = new Set(ago.map((o) => o.name));
      const old = seen.reduce((a, b) => Math.abs(b.t - t + 60) < Math.abs(a.t - t + 60) ? b : a, { t: 0, obs: [] });
      if (Math.abs(old.t - t + 60) <= 20) for (const o of old.obs) if (!have.has(o.name)) ago.push(o);
      return C.predict(obs, ago, t, ahead, extra, pastObs(t - 180));
    }
    function ensureModel() {
      if (modelP) return modelP;
      // cfg.files = {option: url}: further data a model needs, read only when the overlay is first switched on
      const files = Object.entries(cfg.files || {}), json = (u) => fetch(u).then((r) => r.ok ? r.json() : Promise.reject(new Error(u + " " + r.status)));
      modelP = Promise.all([json(cfg.terrain), ...files.map((f) => json(f[1]))]).then(([T, ...d]) => { model = new C.Model(T, Object.assign({}, cfg.options, Object.fromEntries(files.map((f, i) => [f[0], d[i]])))); return model; });
      modelP.catch((e) => { modelP = null; console.warn("wind flow data did not load:", e); });
      return modelP;
    }
    // ---------- compute + draw ----------
    function compute() {
      if (!model) return;
      const t = TM.t();
      let obs = t == null ? liveObs() : pastObs(t);
      nObs = obs.length;
      const live = t == null, at = live ? Math.floor(Date.now() / 60000) : t;
      if (C.ahead && live && nObs) { if (!seen.length || at - seen[seen.length - 1].t >= 5) seen.push({ t: at, obs }); while (seen[0].t < at - 90) seen.shift(); }
      const next = ahead && nObs >= 3 ? lookAhead(obs, at) : null; if (next && next.length) obs = next;
      shownFor = next && next.length ? `expected ${fmtT(at + ahead * 60)} (+${ahead} h)` : "";
      if (C.fixDir) obs = obs.map((o) => Object.assign({}, o, { dir: C.fixDir(o.name, o.dir) }));   // after the look-ahead, which works in raw readings
      F = nObs >= 3 ? model.run(obs) : null;
      $b("#fbSub").textContent = F ? (shownFor ? `Look-ahead · ${shownFor}, from ${live ? "the latest readings" : "readings at " + fmtT(t)}; arrows still show the readings` : live ? `Live · ${nObs} stations${C.updated ? " · " + C.updated() : ""}` : `Past map · ${fmtT(t)} · ${nObs} stations`) : (live ? "Waiting for live readings…" : "Not enough readings at this time");
      layer._paint();
    }
    TM.on(() => { if (layer._m && model) compute(); });

    // ---------- canvas layer ----------
    const FlowLayer = L.Layer.extend({
      onAdd(m) {
        this._m = m;
        if (!m.getPane("flow")) { const p = m.createPane("flow"); p.style.zIndex = 250; p.style.pointerEvents = "none"; }
        const pane = m.getPane("flow");
        this._cv = L.DomUtil.create("canvas", "flow-cv", pane); this._pc = L.DomUtil.create("canvas", "flow-cv", pane);
        this._img = null; this._imF = null; this._mixT = 0;
        this._parts = []; this._run = true;
        m.on("move zoom viewreset resize", this._reset, this);
        m.on("click", this._probe, this);
        document.addEventListener("visibilitychange", this._vis = () => { if (!document.hidden) this._loop(); });
        bar.classList.add("show"); document.body.classList.add("flow-on"); TM.use(KEY, true);
        const go = this._go = () => {          // C.near: hold the download until the map is at this overlay's area
          if (!this._m || (C.near && !C.near())) return;
          m.off("moveend", go); ensureModel().then(() => { if (!this._m) return; return TM.load(); }).then(() => { if (this._m) compute(); });
        };
        m.on("moveend", go); go();
        this._reset();
      },
      onRemove(m) {
        this._run = false; this._m = null; TM.use(KEY, false); m.off("moveend", this._go);
        m.off("move zoom viewreset resize", this._reset, this); m.off("click", this._probe, this);
        document.removeEventListener("visibilitychange", this._vis);
        L.DomUtil.remove(this._cv); L.DomUtil.remove(this._pc);
        bar.classList.remove("show"); bar.classList.remove("far"); if (!document.querySelector(".flowbar.show[data-k]")) document.body.classList.remove("flow-on");
        if (this._popup) m.closePopup(this._popup);
      },
      _reset() {
        const m = this._m; if (!m) return;
        const s = m.getSize(), o = m.containerPointToLayerPoint([0, 0]), d = Math.min(2, window.devicePixelRatio || 1);
        for (const c of [this._cv, this._pc]) {        // drawn at the screen's own resolution, laid out in map pixels
          c.width = Math.round(s.x * d); c.height = Math.round(s.y * d); c.style.width = s.x + "px"; c.style.height = s.y + "px";
          L.DomUtil.setPosition(c, o); c.getContext("2d").setTransform(d, 0, 0, d, 0, 0);
        }
        this._o = o; this._parts = [];
        this._paint();
      },
      // exact screen positions: Leaflet's latLngToLayerPoint rounds to whole pixels, which made the flow lines jerk and stall
      _exact(lat, lon) { const p = this._m.project([lat, lon]), z = this._m.getPixelOrigin(); return L.point(p.x - z.x, p.y - z.y); },
      _ll(x, y) { const z = this._m.getPixelOrigin(); return this._m.unproject(L.point(x + this._o.x + z.x, y + this._o.y + z.y)); },
      _xy(lat, lon) { const p = this._exact(lat, lon); return [p.x - this._o.x, p.y - this._o.y]; },
      _paint() {
        const m = this._m; if (!m || !this._cv) return;
        if (!F || !model) { this._cv.getContext("2d").clearRect(0, 0, this._cv.width, this._cv.height); this._pc.getContext("2d").clearRect(0, 0, this._pc.width, this._pc.height); this._imF = null; return; }
        // colour image (one pixel per model cell, soft edge)
        const mx = F.mx, my = F.my;
        if (this._imF !== F) {          // recolour only when the field changes, not on every pan
          const had = !!this._imF, im = document.createElement("canvas");
          this._old = had ? this._img : null; this._img = im; this._imF = F; im.width = mx; im.height = my;
          const ic = im.getContext("2d"), id = ic.createImageData(mx, my), E = Math.max(5, Math.round(1200 / (model.dlat * 111320)));
          for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
            const k = j * mx + i, v = F.spd[k], c = rampRGB(v), e = Math.min(1, Math.min(i, mx - 1 - i, j, my - 1 - j) / E);
            const a = 0.55 * e * (v < 0.5 ? v / 0.5 : 1);
            id.data[k * 4] = c[0]; id.data[k * 4 + 1] = c[1]; id.data[k * 4 + 2] = c[2]; id.data[k * 4 + 3] = Math.round(a * 255);
          }
          ic.putImageData(id, 0, 0);
          this._mixT = had && !reduce && !document.hidden ? performance.now() : 0;
        }
        this._colour();
        if (this._parts.length === 0) this._seed();   // a new map keeps the lines moving; they restart only when the view changes
        if (reduce) this._static(); else this._loop();
      },
      _colour(now) {           // colour layer; fades from the previous map to the new one
        const ctx = this._cv.getContext("2d"), s = this._m.getSize();
        const a = this._xy(model.T.n, model.T.w), b = this._xy(model.T.n - F.my * model.dlat, model.T.w + F.mx * model.dlon);
        const t = this._mixT ? Math.min(1, Math.max(0, ((now || performance.now()) - this._mixT) / 600)) : 1;
        ctx.clearRect(0, 0, s.x, s.y); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
        ctx.globalCompositeOperation = "lighter";      // the two shares add up, so the shading does not dim half way
        if (t < 1 && this._old) { ctx.globalAlpha = 1 - t; ctx.drawImage(this._old, a[0], a[1], b[0] - a[0], b[1] - a[1]); }
        ctx.globalAlpha = t; ctx.drawImage(this._img, a[0], a[1], b[0] - a[0], b[1] - a[1]);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
        if (t >= 1) { this._mixT = 0; this._old = null; }
      },
      _seed() {
        const s = this._m.getSize(), n = Math.max(450, Math.min(1500, Math.round(s.x * s.y / 620)));
        const b = this._m.getBounds(), T = model.T;
        this._box = { s: Math.max(T.s, b.getSouth()), n: Math.min(T.n, b.getNorth()), w: Math.max(T.w, b.getWest()), e: Math.min(T.e, b.getEast()) };
        this._bin = new Uint16Array(BIN * BIN);
        this._parts = []; for (let i = 0; i < n; i++) this._parts.push(this._spawn({}, true));
      },
      _spawn(p, fresh) {       // of three random spots take the emptiest, so the lines stay evenly spread
        const B = this._box; if (p.bin != null) this._bin[p.bin]--;
        p.trail = []; p.bin = null;
        if (B.s >= B.n || B.w >= B.e) { p.age = 999; p.life = 0; return p; }
        let best = 1e9, la = 0, lo = 0, bin = 0;
        for (let t = 0; t < 3; t++) {
          const u = Math.random(), v = Math.random(), k = (v * BIN | 0) * BIN + (u * BIN | 0);
          if (this._bin[k] < best) { best = this._bin[k]; bin = k; la = B.s + v * (B.n - B.s); lo = B.w + u * (B.e - B.w); }
        }
        this._bin[bin]++; p.bin = bin;
        const q = this._xy(la, lo); p.x = q[0]; p.y = q[1];
        p.life = 60 + Math.random() * 70; p.age = fresh ? Math.floor(Math.random() * p.life) : 0; return p;
      },
      // one step of a line (px of screen), using the wind half way along the step so curves stay round
      _step(x, y, k, out) {
        let ll = this._ll(x, y), r = model.sample(F, ll.lat, ll.lng, out); if (!r) return null;
        const spd = r.spd; if (spd < 0.4) return null;
        ll = this._ll(x + r.u * k / 2, y - r.v * k / 2); r = model.sample(F, ll.lat, ll.lng, out) || r;
        return { x: x + r.u * k, y: y - r.v * k, spd };
      },
      _loop() {
        if (this._anim || reduce) return; this._anim = true; let last = 0;
        const step = (ts) => {
          if (!this._run || !this._m || document.hidden) { this._anim = false; return; }
          if (F && this._mixT) this._colour(ts);
          const dt = last ? Math.min(3, (ts - last) / 33.3) : 1;       // same speed on any screen refresh rate
          if (dt >= 0.45) { last = ts; this._frame(dt); }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      },
      _frame(dt) {
        if (!F) return;
        const ctx = this._pc.getContext("2d"), s = this._m.getSize(), tmp = {};
        const paths = TAIL.map(() => new Path2D());
        for (const p of this._parts) {
          p.age += dt;
          const r = p.age > p.life || p.bin == null ? null : this._step(p.x, p.y, 0.13 * dt, tmp);
          if (!r || r.x < -20 || r.y < -20 || r.x > s.x + 20 || r.y > s.y + 20) { this._spawn(p); continue; }
          p.x = r.x; p.y = r.y;
          const t = p.trail; t.push(r.x, r.y, p.age); while (t.length > 3 && p.age - t[2] > TRAIL) t.splice(0, 3);
          for (let i = 3; i < t.length; i += 3) {       // older parts are thinner and fainter
            const g = Math.min(TAIL.length - 1, (p.age - t[i + 2]) / TRAIL * TAIL.length | 0);
            paths[g].moveTo(t[i - 3], t[i - 2]); paths[g].lineTo(t[i], t[i + 1]);
          }
        }
        ctx.clearRect(0, 0, s.x, s.y); ctx.lineCap = "round";
        for (let g = TAIL.length - 1; g >= 0; g--) { ctx.lineWidth = TAIL[g][0]; ctx.strokeStyle = `rgba(10,24,52,${TAIL[g][1]})`; ctx.stroke(paths[g]); }
      },
      _static() {            // reduced motion: draw fixed streamlines once
        const ctx = this._pc.getContext("2d"), s = this._m.getSize(), tmp = {}; ctx.clearRect(0, 0, s.x, s.y); ctx.strokeStyle = "rgba(10,24,52,0.7)"; ctx.lineWidth = 1.4;
        for (const p of this._parts.slice(0, 700)) {
          this._spawn(p); if (p.bin == null) continue; let x = p.x, y = p.y; ctx.beginPath(); ctx.moveTo(x, y);
          for (let n = 0; n < 22; n++) { const r = this._step(x, y, 0.5, tmp); if (!r) break; x = r.x; y = r.y; ctx.lineTo(x, y); }
          ctx.stroke();
        }
      },
      _probe(e) {
        if (!F || !model || !model.inside(e.latlng.lat, e.latlng.lng)) return;
        const r = model.sample(F, e.latlng.lat, e.latlng.lng); if (!r) return;
        const dir = (Math.atan2(-r.u, -r.v) / D2R + 360) % 360, names = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
        const why = model.describe ? model.describe(F, e.latlng.lat, e.latlng.lng) : "";
        const k = model.cellOf(e.latlng.lat, e.latlng.lng), h = Math.max(0, Math.round(model.h[k]));
        this._popup = L.popup({ closeButton: false, className: "flowpop" }).setLatLng(e.latlng)
          .setContent(`<b>${r.spd.toFixed(1)} kn</b> from ${Math.round(dir)}° ${names[Math.round(dir / 22.5) % 16]}<br><small>${C.name}${/model$/.test(C.name) ? "" : " model"} (beta) · ground ${model.water[k] ? "sea" : h + " m"}${why ? "<br>" + why : ""}${shownFor ? "<br>" + shownFor : ""}</small>`).openOn(this._m);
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

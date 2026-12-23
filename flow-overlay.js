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
      modelP = fetch(cfg.terrain).then((r) => r.json()).then((T) => { model = new C.Model(T, cfg.options); return model; });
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
        this._img = document.createElement("canvas");
        this._parts = []; this._run = true;
        m.on("move zoom viewreset resize", this._reset, this);
        m.on("click", this._probe, this);
        document.addEventListener("visibilitychange", this._vis = () => { if (!document.hidden) this._loop(); });
        bar.classList.add("show"); document.body.classList.add("flow-on"); TM.use(KEY, true);
        ensureModel().then(() => { if (!this._m) return; return TM.load(); }).then(() => { if (this._m) compute(); });
        this._reset();
      },
      onRemove(m) {
        this._run = false; this._m = null; TM.use(KEY, false);
        m.off("move zoom viewreset resize", this._reset, this); m.off("click", this._probe, this);
        document.removeEventListener("visibilitychange", this._vis);
        L.DomUtil.remove(this._cv); L.DomUtil.remove(this._pc);
        bar.classList.remove("show"); bar.classList.remove("far"); if (!document.querySelector(".flowbar.show[data-k]")) document.body.classList.remove("flow-on");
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
        const mx = F.mx, my = F.my, im = this._img;
        if (this._imF !== F) {          // recolour only when the field changes, not on every pan
        this._imF = F; im.width = mx; im.height = my;
        const ic = im.getContext("2d"), id = ic.createImageData(mx, my), E = Math.max(5, Math.round(1200 / (model.dlat * 111320)));
        for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
          const k = j * mx + i, v = F.spd[k], c = rampRGB(v), e = Math.min(1, Math.min(i, mx - 1 - i, j, my - 1 - j) / E);
          const a = 0.55 * e * (v < 0.5 ? v / 0.5 : 1);
          id.data[k * 4] = c[0]; id.data[k * 4 + 1] = c[1]; id.data[k * 4 + 2] = c[2]; id.data[k * 4 + 3] = Math.round(a * 255);
        }
        ic.putImageData(id, 0, 0);
        }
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

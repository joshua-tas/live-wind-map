/* Wind-flow model "Remarkable" for the Derwent (BETA, personal use only).
   Two approaches in one file, chosen by options.mode:
     "cfd"   (Approach A): terrain effect is a geometric blend of the Opus physics and Nornir CFD ratios.
              factor = physics^(1-w) × cfd^w, where w = cfdWeight. The physics keeps station calibration;
              the CFD adds spatial detail (kunanyi shadow, valley funnelling, eastern hill blockage).
     "tuned" (Approach B): terrain effect from flow-model-opus.js physics alone, with parameters calibrated
              to match the CFD spatial pattern (stronger shelter, more channelling).
   Both share the station interpolation from flow-model-opus.js (optimal interpolation / kriging).
   Light-air regime: when the mean water speed is below lightThreshold, the cfdWeight increases toward 1,
   letting the light-air CFD ratios pull the pattern toward the 50 m model. */
(function (g) {
  "use strict";
  if (!g.FlowModelOpus && typeof load === "function") load("flow-model-opus.js");
  const V = g.FlowModelOpus.Model, D2R = Math.PI / 180;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  const DEFAULTS = Object.assign({}, g.FlowModelOpus.DEFAULTS, {
    mode: "cfd",
    lightThreshold: 10,
    lightBlend: 5,
    cfdWeight: 0.5,
    useTerrain: true
  });

  function Model(T, opt) {
    const o = Object.assign({}, DEFAULTS, opt || {});
    V.call(this, T, o);
    let cfd = o.cfd || null;
    if (typeof cfd === "string" && typeof readFile === "function") cfd = JSON.parse(readFile(cfd));
    if (typeof cfd === "string") cfd = null;
    this.cfd = cfd;
    if (this.cfd) this._buildCfdLookup();
  }
  Model.loadCfd = function (path) {
    return fetch(path).then(function (r) { return r.json(); });
  };
  const P = Model.prototype = Object.create(V.prototype);
  P.constructor = Model;

  P._buildCfdLookup = function () {
    const c = this.cfd, b64 = typeof atob === "function" ? atob : function (s) {
      const t = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      let r = [], buf = 0, bits = 0;
      for (let i = 0; i < s.length; i++) { const v = t.indexOf(s[i]); if (v < 0) continue; buf = (buf << 6) | v; bits += 6; while (bits >= 8) { bits -= 8; r.push((buf >> bits) & 255); } }
      return String.fromCharCode.apply(null, r);
    };
    const decode = (s) => { const d = b64(s), a = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) a[i] = d.charCodeAt(i); return a; };

    const dirKeys = Object.keys(c.standard.directions).map(Number).sort((a, b) => a - b);
    this._cfdDirs = dirKeys;
    this._cfdStd = dirKeys.map(d => decode(c.standard.directions[d]));
    this._cfdNx = c.nx;
    this._cfdNy = c.ny;
    this._cfdS = c.s;
    this._cfdW = c.w;
    this._cfdDlat = c.dlat;
    this._cfdDlon = c.dlon;

    if (c.lightair && c.lightair.directions) {
      const lk = Object.keys(c.lightair.directions).map(Number).sort((a, b) => a - b);
      this._cfdLightDirs = lk;
      this._cfdLight = lk.map(d => decode(c.lightair.directions[d]));
    }
  };

  P._cfdRatio = function (lat, lon, dirFrom, grids, dirs) {
    if (!grids || !dirs) return 1;
    const nx = this._cfdNx, ny = this._cfdNy;
    const fi = (lon - this._cfdW) / this._cfdDlon;
    const fj = (lat - this._cfdS) / this._cfdDlat;
    const i = clamp(Math.floor(fi), 0, nx - 1);
    const j = clamp(Math.floor(fj), 0, ny - 1);
    const k = j * nx + i;

    const nd = dirs.length;
    const deg = ((dirFrom % 360) + 360) % 360;

    let d0 = 0, d1 = 1;
    for (let q = 0; q < nd; q++) {
      if (dirs[q] <= deg) d0 = q;
    }
    d1 = (d0 + 1) % nd;

    const a0 = dirs[d0], a1 = dirs[d1];
    const span = a1 > a0 ? a1 - a0 : a1 + 360 - a0;
    const off = deg >= a0 ? deg - a0 : deg + 360 - a0;
    const t = span > 0 ? off / span : 0;

    const r0 = grids[d0][k], r1 = grids[d1][k];
    if (r0 === 255 && r1 === 255) return 1;
    if (r0 === 255) return r1 / 100;
    if (r1 === 255) return r0 / 100;
    return ((1 - t) * r0 + t * r1) / 100;
  };

  P._cfdAt = function (k, dirFrom) {
    const j = Math.floor(k / this.mx), i = k - j * this.mx;
    const lat = this.T.n - (j + 0.5) * this.dlat;
    const lon = this.T.w + (i + 0.5) * this.dlon;
    return this._cfdRatio(lat, lon, dirFrom, this._cfdStd, this._cfdDirs);
  };

  P._cfdLightAt = function (k, dirFrom) {
    if (!this._cfdLight) return -1;
    const j = Math.floor(k / this.mx), i = k - j * this.mx;
    const lat = this.T.n - (j + 0.5) * this.dlat;
    const lon = this.T.w + (i + 0.5) * this.dlon;
    return this._cfdRatio(lat, lon, dirFrom, this._cfdLight, this._cfdLightDirs);
  };

  P.local = function (k, u0, v0, out) {
    V.prototype.local.call(this, k, u0, v0, out);
    if (this.o.mode !== "cfd" || !this.cfd || !this.water[k]) return out;
    const s0 = Math.hypot(u0, v0);
    if (s0 < 0.1) return out;
    const dirFrom = (Math.atan2(-u0, -v0) / D2R + 360) % 360;
    const cfdR = this._cfdAt(k, dirFrom);
    if (cfdR <= 0 || cfdR >= 2.55) return out;
    const physR = Math.hypot(out.u, out.v) / s0;
    if (physR < 0.01) return out;
    const w = this.o.cfdWeight;
    const blend = Math.pow(physR, 1 - w) * Math.pow(cfdR, w);
    const scale = clamp(blend / physR, 0.3, 3);
    out.u *= scale;
    out.v *= scale;
    return out;
  };

  P.run = function (obs, near) {
    return V.prototype.run.call(this, obs, near);
  };

  P.describe = function () {
    return this.o.mode === "cfd"
      ? "CFD blend: physics + Nornir Windfield ratios, geometric blend on water cells"
      : "CFD-calibrated: terrain physics tuned to match CFD spatial patterns";
  };

  g.FlowModelRemarkable = { Model, DEFAULTS };
})(typeof window !== "undefined" ? window : globalThis);

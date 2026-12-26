/* Wind-flow model "Combined" for the Derwent (BETA), built by Claude Opus 5.6, Dec 2026: everything the other models taught, in one.
   1. SENSORS (new): known direction errors are corrected first (options.fix), then, if given, a table of how each station's own spot
      reads by wind direction (options.site, the idea of Ridgeline). Tested Dec 2026: no gain, so no table is supplied.
   2. LAND EFFECT: the average of two separate estimates, weighted by options.wCfd and wVal: the 50 m airflow calculation made for this map
      (flow-model-cfd50.js, evened out over about 600 m because its finest detail is its least certain) and Valley's physics
      (flow-model-opus.js). Speeds are averaged as ratios (geometric mean). No outside model or CFD data is used.
   3. BETWEEN STATIONS: Valley's optimal interpolation, where stations count as further apart across a ridge (Ridgeline) and
      from water to land (Landfall). Speeds are averaged apart from directions (Landfall, Valley).
   4. LANDFALL: a share (options.wLand) of the finished speed is that of flow-model.js, fading to none from 300 to 700 m height.
   5. LOCAL KNOWLEDGE: the sailors' rules of flow-model-local.js (western shore shadow, bay funnels) are applied last and win.
   Nothing here reads a forecast. The rules and the lee behind hills have no station to test them. */
(function (g) {
  "use strict";
  if (!g.FlowModel && typeof load === "function") load("flow-model.js");
  if (!g.FlowModelLocal && typeof load === "function") load("flow-model-local.js");
  if (!g.FlowModelCfd50 && typeof load === "function") load("flow-model-cfd50.js");
  const V = g.FlowModelOpus.Model, L = g.FlowModelLocal.Model, H = g.FlowModelCfd50, D2R = Math.PI / 180, MLAT = 111320, clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const DEFAULTS = Object.assign({}, g.FlowModelLocal.DEFAULTS, { corr: 12, nug: 0.3, wCfd: 0.5, wVal: 0.5, cSm: 3, wLand: 0.35, ridge: 1500, surf: 0.85, siteUse: 1, fix: {}, site: {} });

  function Model(T, opt) {
    const o = Object.assign({}, DEFAULTS, opt || {}); L.call(this, T, o); Object.assign(this.o, o); this.on = [];
    if (o.cfd) this.cfd = new g.DerwentCfd(o.cfd); if (o.landfall && o.wLand) this.lfm = new g.FlowModel.Model(o.landfall);
    this._net = {}; this._pr = {};
    const S = 2 * this.F, h = this.h4; this.hr = h;                       // about 360 m heights, for ridges between stations
  }
  const P = Model.prototype = Object.create(L.prototype); P.constructor = Model;
  // the CFD's speed ratio and turn on this grid; cSm > 0 averages the ratio over that many cells each way
  P._cfd = function (d) {
    const c = this._c || (this._c = {}); if (c[d]) return c[d]; const o = this.o, A = this.cfd.on(d, this.T), R = o.cSm, X = this.mx, Y = this.my; let r = A.r;
    if (R) { r = Float32Array.from(r, (x) => Math.log(Math.max(x, .08))); for (const [n, m, p, q] of [[Y, X, X, 1], [X, Y, 1, X]]) { const z = new Float32Array(r.length); for (let j = 0; j < n; j++) { let s = 0, w = 0; for (let i = -R; i < m; i++) { if (i + R < m) { s += r[j * p + (i + R) * q]; w++; } if (i - R - 1 >= 0) { s -= r[j * p + (i - R - 1) * q]; w--; } if (i >= 0) z[j * p + i * q] = s / w; } } r = z; } r = r.map(Math.exp); }
    return c[d] = { r, t: A.t };
  };
  // the land effect at cell k on an undisturbed wind (u0, v0): weighted mean of the estimates
  P.land = function (k, u0, v0, out) {
    const o = this.o, s0 = Math.sqrt(u0 * u0 + v0 * v0); let W = 0, L = 0, x = 0, y = 0; out.u = u0; out.v = v0; if (s0 < 1e-3) return out;   // y: clockwise turn
    if (o.wVal) { V.prototype.local.call(this, k, u0, v0, out); const s1 = Math.sqrt(out.u * out.u + out.v * out.v) || 1e-6; W = o.wVal; L = W * Math.log(s1 / s0); x = W * (u0 * out.u + v0 * out.v) / (s0 * s1); y = W * (v0 * out.u - u0 * out.v) / (s0 * s1); }
    if (this.cfd && o.wCfd) { const n = this.cfd.n, w = o.wCfd, d = H.bearing(u0, v0, n), i = d | 0, f = d - i, A = this._cfd(i % n), B = this._cfd((i + 1) % n), r = A.r[k] * (1 - f) + B.r[k] * f; W += w; L += w * Math.log(Math.max(r, .08)); x += w * (Math.cos(A.t[k]) * (1 - f) + Math.cos(B.t[k]) * f); y += w * (Math.sin(A.t[k]) * (1 - f) + Math.sin(B.t[k]) * f); }
    const m = Math.sqrt(x * x + y * y); if (m < 1e-3 || !W) return out; const r = clamp(Math.exp(L / W), .15, 2) / m;
    out.u = (u0 * x + v0 * y) * r; out.v = (v0 * x - u0 * y) * r; return out;
  };
  // then the sailors' rules, exactly as in flow-model-local.js
  P.local = function (k, u0, v0, out) {
    this.land(k, u0, v0, out);
    if (this.mix) {                                                       // share of Landfall's speed, none on high ground, where it is weak
      const S = 1 / 400, w = this.o.wLand * clamp((700 - this.h[k]) * S, 0, 1), i = k % this.mx, j = (k - i) / this.mx, s = w ? this.lfm.sample(this.mix, this.T.n - (j + .5) * this.dlat, this.T.w + (i + .5) * this.dlon, this._s || (this._s = {})) : null;
      if (s) { const a = Math.sqrt(out.u * out.u + out.v * out.v), f = a > 1e-3 ? 1 + w * (s.spd / a - 1) : 1; out.u *= f; out.v *= f; }
    }
    if (!this.active || !this.hit[k]) return out;
    const e = this.effect(k); if (!e.shadow && !e.funnel && !e.lift) return out; if (this.mark) this.mark[k] = e.funnel > e.shadow ? -e.funnel : e.shadow;
    const a = Math.hypot(out.u, out.v) || 1e-6; let s = a; if (e.lift) s += e.lift * (Math.max(s, e.open) - s); s += e.shadow * (Math.min(s, e.low) - s); s += e.funnel * (Math.max(s, e.high) - s);
    out.u *= s / a; out.v *= s / a; return out;
  };
  P.strip = function (k, u, v) {                                          // the undisturbed wind behind a reading
    let f = 1; if (this.active && this.hit[k]) { const e = this.effect(k); if (e.lift > .5) k = this.cellOf(e.at[0], e.at[1]); f = (1 + e.shadow * (e.keep - 1)) * (1 + e.funnel * (e.gain - 1)); }
    const on = this.active, mix = this.mix; this.active = false; this.mix = null; const r = H.Model.prototype.strip.call(this, k, u / f, v / f); this.active = on; this.mix = mix; return r;
  };
  P._ridge = function (x0, y0, x1, y1) {                                  // ground between two points (km from the NW corner) above the higher end
    const S = 2 * this.F, cx = S * this.dlon * this.mlon / 1000, cy = S * this.dlat * MLAT / 1000, at = (x, y) => { const i = Math.floor(x / cx), j = Math.floor(y / cy); return i < 0 || j < 0 || i >= this.qx || j >= this.qy ? 0 : this.h4[j * this.qx + i]; };
    let m = 0; for (let n = 1; n < 24; n++) m = Math.max(m, at(x0 + (x1 - x0) * n / 24, y0 + (y1 - y0) * n / 24)); return Math.max(0, m - Math.max(at(x0, y0), at(x1, y1)));
  };
  P._site = function (name, dir) { const t = this.o.siteUse && this.o.site[name]; if (!t) return null; const x = (dir % 360 + 360) % 360 / 45, i = Math.floor(x) % 8, f = x - Math.floor(x), j = (i + 1) % 8; return [Math.exp(this.o.siteUse * (t.s[i] * (1 - f) + t.s[j] * f)), this.o.siteUse * (t.d[i] * (1 - f) + t.d[j] * f)]; };
  // called by L.run and V.run through "run" below: same steps as Valley, with ridges, surfaces and siting added
  P._field = function (obs, near) {
    const o = this.o, T = this.T, mx = this.mx, my = this.my, N = this.N, st = [];
    for (const s of obs) {
      if (s.kn == null || s.dir == null || !isFinite(s.kn) || !isFinite(s.dir)) continue;
      let kn = s.kn, dir = s.dir; const q = this._site(s.name, dir); if (q) { kn /= q[0]; dir -= q[1]; }
      const r = dir * D2R, u = -kn * Math.sin(r), v = -kn * Math.cos(r), in_ = this.inside(s.lat, s.lon), k = this.cellOf(s.lat, s.lon), w = in_ ? this.strip(k, u, v) : [u, v];
      st.push({ id: s.lat + "," + s.lon, x: (s.lon - T.w) * this.mlon / 1000, y: (T.n - s.lat) * MLAT / 1000, h: s.elev != null ? s.elev : in_ ? this.h[k] : 0, wet: in_ && this._sea(k) ? 1 : 0, in_, z: [w[0], w[1], Math.hypot(w[0], w[1])] });
    }
    const F = { u: new Float32Array(N), v: new Float32Array(N), spd: new Float32Array(N), mx, my, model: this, n: st.length }, n = st.length; if (!n) return F;
    const cov = (dx, dy, dh, rg, wet) => Math.exp(-Math.sqrt(dx * dx + dy * dy) / o.corr - dh * dh / (o.elevScale * o.elevScale) - rg / o.ridge) * (wet ? 1 : o.surf);
    const pr = (p, q) => { const id = p.id + "|" + q.id; return id in this._pr ? this._pr[id] : (this._pr[id] = this._ridge(p.x, p.y, q.x, q.y)); };
    const A = st.map((p, i) => st.map((q, j) => i === j ? 1 + o.nug : cov(p.x - q.x, p.y - q.y, p.h - q.h, pr(p, q), p.wet === q.wet)).concat([1], p.z));
    for (let c = 0; c < n; c++) for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; if (f) for (let m = c; m < n + 4; m++) A[r][m] -= f * A[c][m]; }
    for (let c = n - 1; c >= 0; c--) for (let m = n; m < n + 4; m++) { let s = A[c][m]; for (let r = c + 1; r < n; r++) s -= A[c][r] * A[r][m]; A[c][m] = s / A[c][c]; }
    const sum = (m) => { let s = 0; for (let i = 0; i < n; i++) s += A[i][m]; return s; }, S1 = sum(n), mean = [1, 2, 3].map((m) => sum(n + m) / S1), co = st.map((_, i) => mean.map((m, q) => A[i][n + 1 + q] - m * A[i][n]));
    const qx = this.qx, qy = this.qy, S = 2 * this.F, cx = S * this.dlon * this.mlon / 1000, cy = S * this.dlat * MLAT / 1000, G = [0, 1, 2].map(() => new Float32Array(qx * qy));
    let i0 = 0, i1 = mx - 1, j0 = 0, j1 = my - 1; if (near) { i0 = clamp(Math.floor((near.lon - T.w) / this.dlon - .5), 0, mx - 2); i1 = i0 + 1; j0 = clamp(Math.floor((T.n - near.lat) / this.dlat - .5), 0, my - 2); j1 = j0 + 1; }
    const q4 = (i, m) => clamp((i - (S - 1) / 2) / S, 0, m - 1.001);
    if (!this.wet4) { this.wet4 = new Float32Array(qx * qy); for (let j = 0; j < qy; j++) for (let i = 0; i < qx; i++) { let s = 0; for (let b = 0; b < S; b++) for (let a = 0; a < S; a++) s += this._sea((j * S + b) * mx + i * S + a) ? 1 : 0; this.wet4[j * qx + i] = s / S / S; } }
    const nets = near ? null : st.map((s) => this._net[s.id] || (this._net[s.id] = (() => { const a = new Float32Array(qx * qy); for (let j = 0; j < qy; j += 1) for (let i = 0; i < qx; i++) a[j * qx + i] = i % 2 ? 0 : this._ridge((i + .5) * cx, (j + .5) * cy, s.x, s.y); for (let j = 0; j < qy; j++) for (let i = 1; i < qx; i += 2) a[j * qx + i] = i + 1 < qx ? (a[j * qx + i - 1] + a[j * qx + i + 1]) / 2 : a[j * qx + i - 1]; return a; })()));
    for (let j = q4(j0, qy) | 0, je = (q4(j1, qy) | 0) + 1; j <= je; j++) for (let i = q4(i0, qx) | 0, ie = (q4(i1, qx) | 0) + 1; i <= ie; i++) {
      const k = j * qx + i, x = (i + .5) * cx, y = (j + .5) * cy, z = this.h4[k], w4 = this.wet4[k]; let a = mean[0], b = mean[1], c = mean[2];
      for (let p = 0; p < n; p++) { const s = st[p], w = cov(x - s.x, y - s.y, z - s.h, nets ? nets[p][k] : this._ridge(x, y, s.x, s.y), true) * (o.surf + (1 - o.surf) * (s.wet ? w4 : 1 - w4)); a += w * co[p][0]; b += w * co[p][1]; c += w * co[p][2]; }
      const vec = Math.hypot(a, b), f = vec > 0.05 ? Math.max(0, vec + o.scal * (Math.max(c, vec) - vec)) / vec : 1; G[0][k] = a * f; G[1][k] = b * f;
    }
    const r = {}, bi = (g, k, tx, ty) => (g[k] * (1 - tx) + g[k + 1] * tx) * (1 - ty) + (g[k + qx] * (1 - tx) + g[k + qx + 1] * tx) * ty;
    for (let j = j0; j <= j1; j++) { const fy = q4(j, qy), b = fy | 0; for (let i = i0; i <= i1; i++) { const fx = q4(i, qx), a = fx | 0, q = b * qx + a, k = j * mx + i; this.local(k, bi(G[0], q, fx - a, fy - b), bi(G[1], q, fx - a, fy - b), r); F.u[k] = r.u; F.v[k] = r.v; F.spd[k] = Math.sqrt(r.u * r.u + r.v * r.v); } }
    return F;
  };
  P.run = function (obs, near) {
    obs = H.mend(obs, this.o.fix); this.active = false; this.mix = null; if (this.lfm) { const m = this.lfm.run(obs); if (m.n) this.mix = m; } const seen = {};
    if (this.o.useRules) for (const z of this.zones) { const [lat, lon] = z.r.open, id = lat + "," + lon; let w = seen[id]; if (!w) { const r = this.sample(this._field(obs, { lat, lon }), lat, lon), s = Math.hypot(r.u, r.v) || 1e-6; w = seen[id] = { s, e: r.u / s, n: r.v / s, dir: (Math.atan2(-r.u, -r.v) / D2R + 360) % 360 }; } z.ref = w; }
    this.active = this.o.useRules && this.zones.length > 0; const mark = this.mark = new Float32Array(this.N), F = this._field(obs, near); this.mark = this.mix = null; this.active = false; F.mark = mark; return F;
  };
  g.FlowModelCombined = { Model, DEFAULTS };
})(typeof window !== "undefined" ? window : globalThis);

/* Derwent wind model, "Opus 5.6: Ridgeline" (BETA). Designed from the river's geography; wind comes ONLY from station readings, never from a forecast.
   1. Every reading is turned into "open wind": what the station would read on open water, by dividing out its ground (land and hills upwind, height,
      crest) and a learnt siting correction, and by undoing the turn the valley gives the wind.
   2. Open wind is spread by kriging. Stations count as "far" from each other across the valley, across a ridge (Kunanyi, Meehan Range) and up a hill.
   3. The ground of each 150 m cell is put back on: slower behind hills and over land, faster on crests and cliff edges, turned along the valley.
   4. Look-ahead (1 to 3 h): each station is moved on from its own recent readings and its neighbours', with damping learnt from the log.
   Step 4 also serves the "Opus 5.6" overlay, which draws its own map (flow-model-opus.js) from the same expected readings.
   Settings come from config/site.json (flowOwn.options), re-fitted by scripts/own-model-refit.py. */
(function (g) {
  "use strict";
  const D = Math.PI / 180, KM = 111.32;
  const DEF = {
    La: 20, Lc: 10, axis: 145,        // reach of a reading along and across the valley (km); valley axis (degrees)
    Hs: 600, Hb: 1800,                // height difference and ridge height that count as one full "reach" (m)
    nugS: 0.8, nugD: 0.6,             // how much single readings are trusted: speed, direction
    aR: 0.25, Lf: 3,                  // slow-down over land, and the distance (km) over which land upwind counts
    aS: 0.35,                         // slow-down behind hills
    aH: 0.12, aE: 0.12, aZ: 0.5,      // crest, cliff edge, height above the sea (per km)
    steer: 0.35,                      // turning along the valley
    siteR: 0.8,                       // how far around a station its own siting still shows (km)
    site: {}                          // learnt per station: {name: [8 log speed ratios, wind from N, NE, ... NW]}
  };
  const R_UP = [300, 600, 1000, 1600, 2500, 4000, 6500, 10000];
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  function Model(T, opts) {
    this.T = T; this.o = Object.assign({}, DEF, opts || {});
    this.nx = T.nx; this.ny = T.ny; this.N = T.nx * T.ny; this.dlat = T.dlat; this.dlon = T.dlon;
    const cos = this.cos = Math.cos((T.n + T.s) / 2 * D); this.cell = T.dlat * KM * 1000;
    const b = atob(T.q), N = this.N, nx = this.nx, h = this.h = new Float32Array(N); this.water = new Uint8Array(N);
    for (let k = 0, q = 0; k < N; k++) { q = k % nx ? (q + b.charCodeAt(k)) & 255 : b.charCodeAt(k); h[k] = q * q / 50; this.water[k] = h[k] > 1 ? 0 : 1; }     // the height tiles give parts of the river a few centimetres: up to 1 m counts as water
    this.h5 = this._blur(h, 2); this.h1 = this._blur(h, 5);       // about 0.5 and 1 km means
    this._valley(); this._pair = {}; this._node = {};
  }
  const P = Model.prototype;

  P._blur = function (a, r) {           // three box passes: close to a Gaussian
    const nx = this.nx, ny = this.ny; let src = a;
    for (let p = 0; p < 3; p++) {
      const t = new Float32Array(this.N), out = new Float32Array(this.N);
      for (let j = 0; j < ny; j++) { let s = 0; const o = j * nx; for (let i = -r; i <= r; i++) s += src[o + clamp(i, 0, nx - 1)]; for (let i = 0; i < nx; i++) { t[o + i] = s / (2 * r + 1); s += src[o + Math.min(nx - 1, i + r + 1)] - src[o + Math.max(0, i - r)]; } }
      for (let i = 0; i < nx; i++) { let s = 0; for (let j = -r; j <= r; j++) s += t[clamp(j, 0, ny - 1) * nx + i]; for (let j = 0; j < ny; j++) { out[j * nx + i] = s / (2 * r + 1); s += t[Math.min(ny - 1, j + r + 1) * nx + i] - t[Math.max(0, j - r) * nx + i]; } }
      src = out;
    }
    return src;
  };
  // which way the hills on both sides line up (structure tensor of the 1 km terrain), and how strongly
  P._valley = function () {
    const { nx, ny, N } = this, s = this.h1, xx = new Float32Array(N), yy = new Float32Array(N), xy = new Float32Array(N), c2 = 2 * this.cell;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, gx = (s[j * nx + Math.min(nx - 1, i + 1)] - s[j * nx + Math.max(0, i - 1)]) / c2, gy = (s[Math.max(0, j - 1) * nx + i] - s[Math.min(ny - 1, j + 1) * nx + i]) / c2;
      xx[k] = gx * gx; yy[k] = gy * gy; xy[k] = gx * gy;
    }
    const X = this._blur(xx, 8), Y = this._blur(yy, 8), Z = this._blur(xy, 8); this.va = new Float32Array(N); this.vs = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      const q = Math.hypot(X[k] - Y[k], 2 * Z[k]), tr = X[k] + Y[k];
      this.va[k] = Math.atan2(2 * Z[k], X[k] - Y[k]) / 2 + Math.PI / 2;                       // along the valley (math angle, east = 0)
      this.vs[k] = tr > 0 ? q / tr * Math.min(1, Math.sqrt(tr) / 0.15) : 0;
    }
  };
  P.inside = function (lat, lon) { const T = this.T; return lat <= T.n && lat >= T.s && lon >= T.w && lon <= T.e; };
  P.cellOf = function (lat, lon) { return clamp(Math.floor((this.T.n - lat) / this.dlat), 0, this.ny - 1) * this.nx + clamp(Math.floor((lon - this.T.w) / this.dlon), 0, this.nx - 1); };

  // what the ground does to a wind blowing TOWARDS the unit vector (cx east, cy north) at cell k: speed factor against open water
  P.ground = function (k, cx, cy, parts) {
    const o = this.o, nx = this.nx, ny = this.ny, i0 = k % nx, j0 = (k - i0) / nx, h0 = this.h[k], c = this.cell, land0 = this.water[k] ? 0 : 1;
    let ang = 0, L = 0, W = 0, prev = 0, up = h0;
    for (let n = 0; n < R_UP.length; n++) {
      const r = R_UP[n], i = clamp(Math.round(i0 - cx * r / c), 0, nx - 1), j = clamp(Math.round(j0 + cy * r / c), 0, ny - 1), q = j * nx + i, H = r < 500 ? this.h[q] : this.h5[q];
      if (!n) up = this.h[q];
      const a = (H - h0 - 10) / r; if (a > ang) ang = a;
      const w = Math.exp(-prev / 1000 / o.Lf) - Math.exp(-r / 1000 / o.Lf); L += w * (H > 1 ? 1 : 0); W += w; prev = r;
    }
    L = 0.8 * L / W + 0.2 * land0;
    const lee = o.aS * Math.min(1, ang / 0.3), crest = o.aH * clamp((h0 - this.h1[k]) / 60, -1, 1.5), edge = o.aE * clamp((h0 - up) / R_UP[0] / 0.35, 0, 1);
    if (parts) { parts.land = L; parts.lee = lee; parts.crest = crest + edge; }
    return clamp((1 - o.aR * L) * (1 - lee) * (1 + crest + edge) * (1 + o.aZ * h0 / 1000), 0.3, 1.9);
  };
  P._turn = function (k, th) { return this.o.steer * 0.5 * this.vs[k] * Math.sin(2 * (this.va[k] - th)); };      // valley turn (radians) for a wind towards th

  // highest ground between two points above the higher end (m), and the ends' heights; terrain outside the grid is unknown and counts as none
  P._ridge = function (a, b) {
    const n = 40, at = (la, lo) => this.inside(la, lo) ? this.h5[this.cellOf(la, lo)] : 0, ha = at(a.lat, a.lon), hb = at(b.lat, b.lon); let m = 0;
    for (let i = 1; i < n; i++) { const v = at(a.lat + (b.lat - a.lat) * i / n, a.lon + (b.lon - a.lon) * i / n); if (v > m) m = v; }
    return [Math.max(0, m - Math.max(ha, hb)), Math.abs(ha - hb)];
  };
  P._cov = function (a, b, rg) {
    const o = this.o, dx = (a.lon - b.lon) * KM * this.cos, dy = (a.lat - b.lat) * KM, s = Math.sin(o.axis * D), c = Math.cos(o.axis * D);
    return Math.exp(-Math.hypot((dx * s + dy * c) / o.La, (dx * c - dy * s) / o.Lc) - rg[0] / o.Hb - rg[1] / o.Hs);
  };
  const id = (s) => s.lat + "," + s.lon;
  P._pairRidge = function (a, b) { const k = id(a) + "|" + id(b); return this._pair[k] || (this._pair[k] = this._ridge(a, b)); };
  P._site = function (name, dirFrom) {            // learnt log speed ratio of a station for this wind direction
    const t = this.o.site[name]; if (!t) return 0;
    const x = ((dirFrom % 360) + 360) % 360 / 45, i = Math.floor(x) % 8, f = x - Math.floor(x); return t[i] * (1 - f) + t[(i + 1) % 8] * f;
  };

  // kriging system for one set of stations: returns the factorised matrix with noise nug (+ extra per station)
  function lu(A, n) {
    const p = Array.from({ length: n }, (_, i) => i);
    for (let c = 0; c < n; c++) {
      let m = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[m][c])) m = r;
      [A[c], A[m]] = [A[m], A[c]];[p[c], p[m]] = [p[m], p[c]]; const d = A[c][c] || 1e-9;
      for (let r = c + 1; r < n; r++) { const f = A[r][c] /= d; if (f) for (let q = c + 1; q < n; q++) A[r][q] -= f * A[c][q]; }
    }
    return { A, p, n };
  }
  function solve({ A, p, n }, b) {
    const x = p.map((i) => b[i]);
    for (let r = 1; r < n; r++) for (let q = 0; q < r; q++) x[r] -= A[r][q] * x[q];
    for (let r = n - 1; r >= 0; r--) { for (let q = r + 1; q < n; q++) x[r] -= A[r][q] * x[q]; x[r] /= A[r][r] || 1e-9; }
    return x;
  }

  P.run = function (obs, near) {
    const o = this.o, S = [];
    for (const s of obs || []) if (s.kn != null && s.dir != null && isFinite(s.kn) && isFinite(s.dir) && s.kn >= 0 && s.kn < 120) S.push(s);
    const { nx, ny, N } = this, F = { mx: nx, my: ny, u: new Float32Array(near ? 0 : N), v: new Float32Array(near ? 0 : N), spd: new Float32Array(near ? 0 : N), near: null, n: S.length };
    if (near) F.u = {}, F.v = {}, F.spd = {};
    if (!S.length) return F;
    const n = S.length, q = [], ex = [], ey = [], loc = [];
    for (const s of S) {
      const th = Math.atan2(-Math.cos(s.dir * D), -Math.sin(s.dir * D)); let t0 = th, e = 1;
      if (this.inside(s.lat, s.lon)) { const k = this.cellOf(s.lat, s.lon); t0 = th - this._turn(k, th); t0 = th - this._turn(k, t0); e = this.ground(k, Math.cos(th), Math.sin(th)); }
      const st = this._site(s.name, s.dir); loc.push(st); q.push(s.kn / (e * Math.exp(st))); ex.push(Math.cos(t0)); ey.push(Math.sin(t0));
    }
    // ordinary kriging in dual form: value(x) = mean + sum c_i cov(x, i)
    const K = S.map((a, i) => S.map((b, j) => i === j ? 1 : this._cov(a, b, this._pairRidge(a, b))));
    const dual = (noise, vals) => {
      const A = lu(K.map((r, i) => r.map((v, j) => i === j ? v + noise(i) : v)), n), w1 = solve(A, new Array(n).fill(1)), s1 = w1.reduce((a, b) => a + b, 0);
      return vals.map((y) => { const wy = solve(A, y), m = wy.reduce((a, b) => a + b, 0) / s1; return { m, c: wy.map((v, i) => v - m * w1[i]) }; });
    };
    // a reading wildly above everything around it (stuck or broken sensor) is nearly ignored; summits are left alone, they really do differ
    const wild = q.map((v, i) => { if (S[i].elev > 500 || n < 4) return 0; let w = 0, m = 0; for (let j = 0; j < n; j++) if (j !== i) { w += K[i][j]; m += K[i][j] * q[j]; } m /= w || 1; return v > 15 + 2 * m ? 30 : 0; });
    const [Q] = dual((i) => o.nugS + wild[i], [q]), [X, Y] = dual((i) => o.nugD * (1 + 3 / (S[i].kn + 0.5)) + wild[i], [ex, ey]), top = Math.max(...q.filter((_, i) => !wild[i])) * 1.25;
    const base = (cv, out) => { let a = Q.m, x = X.m, y = Y.m; for (let i = 0; i < n; i++) { const c = cv[i]; a += Q.c[i] * c; x += X.c[i] * c; y += Y.c[i] * c; } out[0] = clamp(a, 0, top); out[1] = x; out[2] = y; };
    const put = (k, a, x, y) => {
      const th0 = Math.atan2(y, x), th = th0 + this._turn(k, th0), cx = Math.cos(th), cy = Math.sin(th);
      let f = this.ground(k, cx, cy), lat = this.T.n - (Math.floor(k / nx) + 0.5) * this.dlat, lon = this.T.w + (k % nx + 0.5) * this.dlon, add = 0, wt = 0;
      for (let i = 0; i < n; i++) if (loc[i]) {        // the learnt siting shows close to its own station only
        const dx = (lon - S[i].lon) * KM * this.cos, dy = (lat - S[i].lat) * KM, d2 = (dx * dx + dy * dy) / (o.siteR * o.siteR); if (d2 < 9) { const w = Math.exp(-d2); add += w * loc[i]; wt += w; }
      }
      if (wt) f *= Math.exp(add / Math.max(1, wt));
      const sp = a * Math.min(f, 2); F.spd[k] = sp; F.u[k] = sp * cx; F.v[k] = sp * cy;
    };
    const b = [0, 0, 0];
    if (near) {
      base(S.map((s) => this._cov(near, s, this._pairRidge(near, s))), b);
      const x = clamp((near.lon - this.T.w) / this.dlon - 0.5, 0, nx - 1.001), y = clamp((this.T.n - near.lat) / this.dlat - 0.5, 0, ny - 1.001), i = Math.floor(x), j = Math.floor(y);
      for (const k of [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1]) put(k, b[0], b[1], b[2]);
      return F;
    }
    // smooth part on a 900 m net, then bilinear; the ground is put back on every 150 m cell
    const st = 6, gx = Math.ceil(nx / st) + 1, gy = Math.ceil(ny / st) + 1, G = new Float32Array(gx * gy * 3), cv = new Array(n);
    const nets = S.map((s) => this._node[id(s)] || (this._node[id(s)] = (() => {
      const a = new Float32Array(gx * gy * 2); for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) { const r = this._ridge({ lat: Math.max(this.T.s, this.T.n - j * st * this.dlat), lon: Math.min(this.T.e, this.T.w + i * st * this.dlon) }, s); a[(j * gx + i) * 2] = r[0]; a[(j * gx + i) * 2 + 1] = r[1]; } return a;
    })()));
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
      const m = j * gx + i, p = { lat: this.T.n - j * st * this.dlat, lon: this.T.w + i * st * this.dlon };
      for (let a = 0; a < n; a++) cv[a] = this._cov(p, S[a], [nets[a][m * 2], nets[a][m * 2 + 1]]);
      base(cv, b); G[m * 3] = b[0]; G[m * 3 + 1] = b[1]; G[m * 3 + 2] = b[2];
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) / st, y = (j + 0.5) / st, a = Math.floor(x), c = Math.floor(y), fx = x - a, fy = y - c, m = (c * gx + a) * 3, r = m + gx * 3;
      const w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy, z = (t) => G[m + t] * w0 + G[m + 3 + t] * w1 + G[r + t] * w2 + G[r + 3 + t] * w3;
      put(j * nx + i, z(0), z(1), z(2));
    }
    return F;
  };

  P.sample = function (F, lat, lon, out) {
    if (!F || !this.inside(lat, lon)) return null;
    const nx = this.nx, x = clamp((lon - this.T.w) / this.dlon - 0.5, 0, nx - 1.001), y = clamp((this.T.n - lat) / this.dlat - 0.5, 0, this.ny - 1.001), i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, k = j * nx + i;
    const f = (a) => (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) + (a[k + nx] * (1 - fx) + a[k + nx + 1] * fx) * fy;
    const r = out || {}; r.u = f(F.u); r.v = f(F.v); r.spd = f(F.spd); return isFinite(r.spd) && r.spd >= 0 ? r : null;
  };

  P.describe = function (F, lat, lon) {
    const k = this.cellOf(lat, lon), s = F.spd[k]; if (!(s > 0.3)) return "";
    const p = {}; this.ground(k, F.u[k] / s, F.v[k] / s, p); const w = [];
    if (p.lee > 0.08) w.push("in the lee of higher ground"); if (p.crest > 0.08) w.push("sped up over a crest or edge");
    if (p.land > 0.6) w.push("slowed by land upwind"); else if (p.land < 0.15) w.push("open water upwind");
    return w.join(", ");
  };

  /* ---------- look-ahead: made only from the stations' own readings now and one hour ago ----------
     Each station's change over the next h hours = learnt weights x (how far it is from the others now, the network's wind, the network's trend,
     its own trend, what is arriving from upwind, the summit against the lowland, time of day). A missing hour-ago reading counts as "no trend". */
  // angle of the year (0 = 1 January) and height of the sun over Hobart (sine; 0 when it is down): midsummer noon 0.93, midwinter noon 0.40
  const season = (minute) => 2 * Math.PI * (((minute / 1440 - 20454) / 365.2422) % 1);
  const sunUp = (minute) => { const dec = -23.44 * D * Math.cos(season(minute) + 2 * Math.PI * 10 / 365.24), la = -42.9 * D; return Math.max(0, Math.sin(la) * Math.sin(dec) - Math.cos(la) * Math.cos(dec) * Math.cos(2 * Math.PI * (minute / 1440 + 147.3 / 360))); };
  P.clues = function (now, ago, minute, h) {
    const lowS = (s) => !(s.elev > 500), V = (s) => [-s.kn * Math.sin(s.dir * D), -s.kn * Math.cos(s.dir * D), s.kn], was = {};
    now = now.filter((s) => s.kn != null && s.dir != null); (ago || []).forEach((s) => { if (s.kn != null && s.dir != null) was[s.name] = V(s); });
    const low = now.filter(lowS), mean = (a) => { const m = [0, 0, 0]; a.forEach((v) => v.forEach((x, i) => m[i] += x / a.length)); return m; }; if (low.length < 3) return [];
    const A = mean(low.map(V)), both = low.filter((s) => was[s.name]), A1 = both.length >= 3 ? mean(both.map((s) => V(s).map((x, i) => x - was[s.name][i]))) : [0, 0, 0];
    const top = now.find((s) => !lowS(s)), Z = top ? V(top) : null, w = 2 * Math.PI * (minute / 1440 + 147.3 / 360), c = Math.cos(w), sn = Math.sin(w), q1 = season(minute), Y = [Math.cos(q1), Math.sin(q1)], sp = Math.hypot(A[0], A[1]) || 1, ax = A[0] / sp, ay = A[1] / sp, go = sp * 1.852 * h;
    return now.map((s) => {
      const z = V(s), p = was[s.name], U = [0, 0, 0]; let W = 0.5;
      for (const q of low) { if (q === s) continue; const dx = (s.lon - q.lon) * KM * this.cos, dy = (s.lat - q.lat) * KM, al = dx * ax + dy * ay, cr = dx * ay - dy * ax; if (al < 4) continue; const g2 = Math.exp(-(((al - go) / 25) ** 2) - (cr / 25) ** 2); W += g2; V(q).forEach((x, i) => U[i] += g2 * (x - A[i])); }
      const own = (i) => z[i] - A[i], tr = (i) => p ? z[i] - p[i] - A1[i] : 0, f = (i) => [own(i), A[i], A1[i], tr(i), U[i] / W, Z ? Z[i] - A[i] : 0];
      const yr = Y.flatMap((y) => [y, y * c, y * sn]), no = [0, 0, 0, 0, 0, 0], m = (i) => [Y[0] * own(i), Y[0] * A[i], Y[0] * A1[i]];      // the daily rhythm, and how long a wind lasts, both drift through the year
      return { s, z, u: f(0).concat([1, c, sn, 0, 0, 0], yr, no, m(0)), v: f(1).concat([0, 0, 0, 1, c, sn], no, yr, m(1)), k: f(2).concat([1, c, sn], yr, m(2)) };
    });
  };
  /* ---------- weather clues (BOM: scripts/fetch-wx.py -> data/wx.json), whole river at once ----------
     Only what was already measured at minute t, plus the tide table and the latest daily sea temperature. null when too little is known. */
  P.weather = function (wx, t, h) {
    if (!wx || !wx.st) return null;
    const at = (a, m) => { let b = null; for (const r of a) if (r[0] <= m && r[0] > m - 50) b = r; return b; }, L = [], avg = (f) => { let s = 0, n = 0; for (const q of L) { const v = f(q); if (v != null && isFinite(v)) { s += v; n++; } } return n ? s / n : null; };
    let nw = 0; for (const n in wx.st) for (const r of wx.st[n].h) if (r[0] <= t && r[0] > nw) nw = r[0]; if (t - nw > 100) return null; const real = t; t = nw;      // the newest reports before now: they come out half an hour or so late
    let top = null; for (const name in wx.st) { const s = wx.st[name], q = { lat: s.lat, lon: s.lon, n: at(s.h, t), a: at(s.h, t - 60), b: at(s.h, t - 180) }; if (!q.n) continue; if (/\(\d{3,} m\)/.test(name)) top = q; else L.push(q); }
    if (L.length < 3) return null; const tW = t;
    const ch = (k, w) => avg((q) => q[w] && q.n[k] != null && q[w][k] != null ? q.n[k] - q[w][k] : null) || 0, T = avg((q) => q.n[1]), P4 = L.filter((q) => q.n[4] != null), g = [0, 0];
    if (P4.length >= 4) {      // pressure slope across the stations -> the wind that slope drives (southern hemisphere), knots
      const m = (f) => P4.reduce((s, q) => s + f(q), 0) / P4.length, X = (q) => q.lon * KM * this.cos / 100, Y = (q) => q.lat * KM / 100, mx = m(X), my = m(Y), mp = m((q) => q.n[4]); let xx = .02, yy = .02, xy = 0, xp = 0, yp = 0;
      for (const q of P4) { const x = X(q) - mx, y = Y(q) - my, p = q.n[4] - mp; xx += x * x; yy += y * y; xy += x * y; xp += x * p; yp += y * p; }
      const det = xx * yy - xy * xy; g[0] = 16.3 * (xx * yp - xy * xp) / det; g[1] = -16.3 * (yy * xp - xy * yp) / det; const s = Math.hypot(g[0], g[1]); if (s > 60) { g[0] *= 60 / s; g[1] *= 60 / s; }
    }
    t = real; const last = (a) => { let b = null; for (const r of a || []) if (r[0] <= t) b = r; return b; }, sea = last(wx.sst), tide = (m) => { const a = wx.tide || []; for (let i = 1; i < a.length; i++) if (a[i - 1][0] <= m && m <= a[i][0]) { const f = (m - a[i - 1][0]) / (a[i][0] - a[i - 1][0]); return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * (1 - Math.cos(Math.PI * f)) / 2; } return null; };
    const t0 = tide(t), t1 = tide(t + h * 60), ok = avg((q) => q.n[5]), sun = sunUp(t + h * 60), warm = sea && T != null && t - sea[0] < 7200 ? (T - sea[1]) / 5 : 0, ap = wx.st["Hobart Airport"], r0 = ap && at(ap.h, tW), r1 = ap && at(ap.h, tW - 60);
    return { geo: g, press1: ch(4, "a"), press3: ch(4, "b") / 3, warm, breeze: warm * sun, sun, temp1: ch(1, "a"), dew1: ch(2, "a"), dry: (avg((q) => q.n[1] != null && q.n[2] != null ? q.n[1] - q.n[2] : null) || 0) / 5 - 1,
      mix: top && top.n[1] != null && T != null ? (T - top.n[1] - 9) / 5 : 0, cloud: ok == null ? 0 : (ok - 4) / 4 * sun, rain: r0 && r1 && r0[6] != null && r1[6] != null && (r0[6] > r1[6] || (r0[6] < r1[6] && r0[6] > 0)) ? 1 : 0, tide: t0 != null && t1 != null ? (t1 - t0) / h : 0 };
  };
  // the same clues as columns: x = [names, per-direction rows, speed row]; A = mean wind of the low stations, Z = summit
  const WX = ["geo", "press1", "press3", "warm", "breeze", "sun", "temp1", "dew1", "dry", "mix", "cloud", "rain", "tide"];
  P.wxRows = function (w, A, Z) {
    const u = [], v = [], k = [], tag = [], ktag = [], gs = Math.hypot(w.geo[0], w.geo[1]);
    u.push(w.geo[0] - A[0], -w.geo[1]); v.push(w.geo[1] - A[1], w.geo[0]); tag.push("geo", "geo"); k.push(gs - A[2]); ktag.push("geo");
    if (Z) { u.push(w.mix * (Z[0] - A[0])); v.push(w.mix * (Z[1] - A[1])); k.push(w.mix * (Z[2] - A[2])); } else { u.push(0); v.push(0); k.push(0); } tag.push("mix"); ktag.push("mix");
    for (const n of WX.slice(1)) { if (n !== "mix") { u.push(w[n], 0); v.push(0, w[n]); tag.push(n, n); } k.push(w[n]); ktag.push(n); }
    return { u, v, k, tag, ktag };
  };
  // expected station readings h hours from now. wx = data/wx.json, W = weights {d, k, wx?, t?} (default: options.ahead[h]), ago3 = readings three hours ago; whatever is missing is left out
  P.ahead = function (now, ago, minute, h, wx, W, ago3) {
    W = W || this.o.ahead && this.o.ahead[h]; if (!W) return null;
    const dot = (a, b) => a.reduce((t, x, i) => t + x * (b[i] || 0), 0), C = this.clues(now, ago, minute, h), e = [0, 0, 0];
    if (W.wx && C.length) { const r = this.wxNow(now, wx, minute, h); if (r) { e[0] = dot(W.wx.d, r.u); e[1] = dot(W.wx.d, r.v); e[2] = dot(W.wx.k, r.k); for (let i = 0; i < 3; i++) e[i] = clamp(e[i], -12, 12); } }
    const w = W.t && C.length ? this.weather(wx, minute, h) : null, was = {}; if (W.t) (ago3 || []).forEach((s) => { if (s.kn != null && s.dir != null) was[s.name] = s; });
    return C.map((c) => { const { s, z, u, v, k } = c, b = [z[0] + dot(W.d, u) + e[0], z[1] + dot(W.d, v) + e[1], Math.max(0, z[2] + dot(W.k, k) + e[2])];
      if (W.t && !(s.elev > 500)) { const r = this.treeRow(c, b, w, was[s.name]); for (let i = 0; i < 3; i++) b[i] += treeSum(W.t[i], r); }
      return Object.assign({}, s, { kn: Math.max(0, b[2]), dir: (Math.atan2(-b[0], -b[1]) / D + 360) % 360 }); });
  };
  // decision trees on top of the straight-line part: they learn which clues matter together. A tree is [clue, limit, below, above], a leaf is a number (knots)
  const treeSum = (T, r) => { let t = 0; for (let q of T) { while (typeof q !== "number") q = r[q[0]] < q[1] ? q[2] : q[3]; t += q; } return t; };
  const NOWX = new Array(WX.length + 1).fill(0);
  P.treeRow = function ({ s, z, u, v, k }, b, w, old) {
    const r = [z[0], z[1], z[2], b[0], b[1], b[2]]; for (let i = 0; i < 6; i++) r.push(u[i], v[i], k[i]); r.push(k[7], k[8], k[9], k[12], s.lat, s.lon);
    if (old) r.push(z[2] - old.kn, z[0] + old.kn * Math.sin(old.dir * D), z[1] + old.kn * Math.cos(old.dir * D)); else r.push(0, 0, 0);
    return r.concat(w ? [w.geo[0], w.geo[1]].concat(WX.slice(1).map((n) => w[n])) : NOWX);
  };
  P.wxNow = function (now, wx, minute, h) {
    const w = this.weather(wx, minute, h); if (!w) return null;
    const V = (s) => [-s.kn * Math.sin(s.dir * D), -s.kn * Math.cos(s.dir * D), s.kn], ok = now.filter((s) => s.kn != null && s.dir != null), low = ok.filter((s) => !(s.elev > 500)), top = ok.find((s) => s.elev > 500), A = [0, 0, 0];
    low.forEach((s) => V(s).forEach((x, i) => A[i] += x / low.length)); return this.wxRows(w, A, top ? V(top) : null);
  };

  // the look-ahead on its own, for use with another map: predictor(options)(obs now, obs an hour ago, unix minute, hours, {wx: weather, model: trained weights per hour}, obs three hours ago) -> expected station readings. Without the trained file it uses the options
  const predictor = (opts) => { const p = Object.create(P); p.o = opts || {}; p.cos = Math.cos(-42.889 * D); return (now, ago, minute, h, x, ago3) => p.ahead(now, ago, minute, h, x && x.wx, x && x.model && x.model[h], ago3); };

  g.FlowModelOwn = { Model, DEF, predictor };
})(typeof window !== "undefined" ? window : globalThis);

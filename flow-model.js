/* Wind-flow model for Hobart (BETA). A diagnostic model: it does not predict the weather, it estimates the wind
   between the live stations, using the shape of the land.
   Steps: (1) each station reading is converted to an "open-water equivalent" by removing the local terrain effect;
   (2) those are blended across a 500 m grid (nearer stations, and stations at a similar height and on the same
       surface, water or land, count more); wind speeds are averaged separately from directions;
   (3) a mass-conservation step steers the air around hills, and the flow is turned part-way along valleys;
   (4) the local terrain effect is put back: slower after crossing land, slower in the lee of a hill, faster on ridges.
   Units: wind in knots, "dir" = degrees the wind blows FROM, u/v = east/north components of where it blows TO. */
(function (g) {
  "use strict";
  const D2R = Math.PI / 180, MLAT = 111320;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  // Speed settings were chosen on the first 4 of 7 days of readings (16-23 Dec 2026) and checked on the last 3.
  const DEFAULTS = {
    d0km: 0.5,        // IDW softening distance (km)
    pw: 0.5,          // distance weighting power (0.5 = weight falls as 1/distance, so far stations still count)
    elevScale: 700,   // station/cell height difference that cuts a station's weight to 1/e
    surf: 0.5,        // weight for a station on a different surface (water/land) from the cell
    sBlend: 0.95,     // 0 = speed of the averaged vectors (reads low when directions differ), 1 = average of the speeds
    landF: 1,         // flat slow-down over land (the upwind-land term below does this job)
    fetchF: 0.25,     // slow-down when the wind has crossed land, not water, in the last few km
    fetchN: 12,       // cells (500 m each) searched upwind for that land
    aTpi: 0.2,        // speed-up on ridges / slow-down in valleys
    bShel: 0.15,      // reduction in the lee of upwind terrain
    bLee: 0.25,       // further slow-down where the upwind hill stands more than leeDeg above the cell (judgement:
                      // no station sits in such a lee, and station scores are unchanged by it)
    leeDeg: 8,
    shelRange: 12,    // cells searched upwind for sheltering terrain
    chan: 0.5,        // turn flow along valleys (no measurable effect at the stations; set by judgement)
    divH: 3000,       // depth of air (m) forced over terrain in the continuity step
    divLam: 0.3,      // strength of the steering step (0 = off)
    iter: 60, omega: 1.75,
    useTerrain: true
  };

  function Model(T, opt) {
    const o = Object.assign({}, DEFAULTS, opt || {});
    this.o = o; this.T = T;
    const nx = T.nx, ny = T.ny, mx = (nx / 2) | 0, my = (ny / 2) | 0, N = mx * my;
    this.mx = mx; this.my = my; this.N = N;
    this.dlon = 2 * T.dlon; this.dlat = 2 * T.dlat;
    this.mlon = MLAT * Math.cos(((T.n + T.s) / 2) * D2R);
    this.cx = this.dlon * this.mlon; this.cy = this.dlat * MLAT; this.cs = (this.cx + this.cy) / 2;
    const h = new Float32Array(N);
    for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
      const a = (2 * j) * nx + 2 * i;
      h[j * mx + i] = (T.z[a] + T.z[a + 1] + T.z[a + nx] + T.z[a + nx + 1]) / 4;
    }
    this.h = h;
    const water = new Uint8Array(N); for (let k = 0; k < N; k++) water[k] = h[k] <= 1 ? 1 : 0;
    this.water = water;
    // smoothed height and its gradient (metres per metre; gy positive towards north)
    let hs = h;
    for (let p = 0; p < 2; p++) {
      const t = new Float32Array(N);
      for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
        let s = 0, c = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const jj = j + dj, ii = i + di; if (jj < 0 || jj >= my || ii < 0 || ii >= mx) continue; s += hs[jj * mx + ii]; c++;
        }
        t[j * mx + i] = s / c;
      }
      hs = t;
    }
    const gx = new Float32Array(N), gy = new Float32Array(N), tpi = new Float32Array(N);
    for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
      const k = j * mx + i, i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, mx - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, my - 1);
      gx[k] = (hs[j * mx + i1] - hs[j * mx + i0]) / ((i1 - i0) * this.cx);
      gy[k] = (hs[j0 * mx + i] - hs[j1 * mx + i]) / ((j1 - j0) * this.cy);
      let s = 0, c = 0;
      for (let dj = -4; dj <= 4; dj++) for (let di = -4; di <= 4; di++) {
        if (di * di + dj * dj > 16) continue;
        const jj = j + dj, ii = i + di; if (jj < 0 || jj >= my || ii < 0 || ii >= mx) continue; s += h[jj * mx + ii]; c++;
      }
      tpi[k] = h[k] - s / c;
    }
    this.gx = gx; this.gy = gy; this.tpi = tpi;
    // shelter angle (degrees) for 16 directions the wind can come FROM
    const sh = [];
    for (let d = 0; d < 16; d++) {
      const a = d * 22.5 * D2R, ex = Math.sin(a), ey = Math.cos(a), arr = new Float32Array(N);
      for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
        const k = j * mx + i; let best = -90;
        for (let s = 1; s <= o.shelRange; s++) {
          const ii = Math.round(i + s * ex), jj = Math.round(j - s * ey);
          if (ii < 0 || ii >= mx || jj < 0 || jj >= my) break;
          const ang = Math.atan2(h[jj * mx + ii] - h[k], s * this.cs) / D2R;
          if (ang > best) best = ang;
        }
        arr[k] = best;
      }
      sh.push(arr);
    }
    this.sh = sh;
    // share of land in the last few km upwind (nearer cells count more), 16 directions
    const lf = [];
    for (let d = 0; d < 16; d++) {
      const a = d * 22.5 * D2R, ex = Math.sin(a), ey = Math.cos(a), arr = new Float32Array(N);
      for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
        let sum = 0, wt = 0;
        for (let s = 0; s <= o.fetchN; s++) {
          const ii = Math.round(i + s * ex), jj = Math.round(j - s * ey);
          if (ii < 0 || ii >= mx || jj < 0 || jj >= my) break;
          const w = 1 / (1 + s); sum += w * (water[jj * mx + ii] ? 0 : 1); wt += w;
        }
        arr[j * mx + i] = sum / wt;
      }
      lf.push(arr);
    }
    this.lf = lf;
    // valley axis: the direction of least slope in the hills within about 2 km (structure tensor of the gradient)
    const ax = new Float32Array(N), ay = new Float32Array(N), av = new Float32Array(N);
    for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
      const k = j * mx + i; let a = 0, b = 0, c = 0, rim = 0, n = 0;
      for (let dj = -4; dj <= 4; dj++) for (let di = -4; di <= 4; di++) {
        const jj = j + dj, ii = i + di; if (jj < 0 || jj >= my || ii < 0 || ii >= mx) continue;
        const q = jj * mx + ii; a += gx[q] * gx[q]; b += gx[q] * gy[q]; c += gy[q] * gy[q]; rim += Math.max(h[q] - h[k], 0); n++;
      }
      const th = 0.5 * Math.atan2(2 * b, a - c) + Math.PI / 2, tr = a + c;
      ax[k] = Math.cos(th); ay[k] = Math.sin(th);
      av[k] = tr > 0 ? Math.sqrt((a - c) * (a - c) + 4 * b * b) / tr * clamp(rim / n / 80, 0, 1) : 0;
    }
    this.ax = ax; this.ay = ay; this.av = av;
  }

  Model.prototype.cellOf = function (lat, lon) {
    const i = clamp(Math.floor((lon - this.T.w) / this.dlon), 0, this.mx - 1);
    const j = clamp(Math.floor((this.T.n - lat) / this.dlat), 0, this.my - 1);
    return j * this.mx + i;
  };
  Model.prototype.cellLat = function (j) { return this.T.n - (j + 0.5) * this.dlat; };
  Model.prototype.cellLon = function (i) { return this.T.w + (i + 0.5) * this.dlon; };
  Model.prototype.inside = function (lat, lon) { return lat <= this.T.n && lat >= this.T.s && lon >= this.T.w && lon <= this.T.e; };

  // terrain effect on the 10 m wind at a cell for wind coming from dirFrom (degrees)
  Model.prototype.factor = function (k, dirFrom) {
    const o = this.o; if (!o.useTerrain) return 1;
    const d = (((dirFrom % 360) + 360) % 360) / 22.5, d0 = Math.floor(d) % 16, d1 = (d0 + 1) % 16, t = d - Math.floor(d);
    const sx = this.sh[d0][k] * (1 - t) + this.sh[d1][k] * t;
    const rough = this.water[k] ? 1 : o.landF;
    const tpiF = 1 + o.aTpi * clamp(this.tpi[k] / 120, -1, 1);
    const shelF = 1 - o.bShel * clamp(sx / 10, 0, 1) - o.bLee * clamp((sx - o.leeDeg) / 6, 0, 1);
    const land = this.lf[d0][k] * (1 - t) + this.lf[d1][k] * t;
    return rough * tpiF * shelF * (1 - o.fetchF * land);
  };

  /* obs: [{lat, lon, kn, dir, elev?}]  ->  field {u, v, spd (kn), ...}. Pass `only` = a cell index to get a single-cell
     answer cheaply (used for leave-one-out tests; skips the steering step if useDiv false). */
  Model.prototype.run = function (obs, opts) {
    const o = this.o, mx = this.mx, my = this.my, N = this.N, h = this.h;
    const st = [];
    for (const s of obs) {
      if (s.kn == null || s.dir == null) continue;
      const k = this.cellOf(s.lat, s.lon);
      const f = clamp(this.factor(k, s.dir), 0.45, 1.6), r = s.dir * D2R;
      st.push({ x: s.lon, y: s.lat, u: -s.kn * Math.sin(r) / f, v: -s.kn * Math.cos(r) / f, h: s.elev != null ? s.elev : h[k], s: s.kn / f, wet: this.water[k] });
    }
    const u0 = new Float32Array(N), v0 = new Float32Array(N), s0 = new Float32Array(N);
    if (!st.length) return { u: u0, v: v0, spd: u0, mx, my, model: this, n: 0 };
    const d02 = (o.d0km * 1000) * (o.d0km * 1000), es2 = o.elevScale * o.elevScale, ml = this.mlon;
    for (let j = 0; j < my; j++) {
      const lat = this.cellLat(j);
      for (let i = 0; i < mx; i++) {
        const k = j * mx + i, lon = this.cellLon(i), hc = h[k];
        let sw = 0, su = 0, sv = 0, ss = 0;
        for (let q = 0; q < st.length; q++) {
          const s = st[q], dx = (lon - s.x) * ml, dy = (lat - s.y) * MLAT, dh = hc - s.h;
          const r2 = dx * dx + dy * dy + d02;
          const w = Math.exp(-(dh * dh) / es2) * (s.wet === this.water[k] ? 1 : o.surf) / (o.pw === 0.5 ? Math.sqrt(r2) : Math.pow(r2, o.pw));
          sw += w; su += w * s.u; sv += w * s.v; ss += w * s.s;
        }
        if (sw > 0) { u0[k] = su / sw; v0[k] = sv / sw; s0[k] = ss / sw; }
      }
    }
    // steering: find phi with  laplace(phi) = D_terrain - div(u0)  and add its gradient
    let u = u0, v = v0;
    if (o.useTerrain && o.divLam > 0) {
      const hh = this.cs, phi = new Float32Array(N), rhs = new Float32Array(N);
      for (let j = 1; j < my - 1; j++) for (let i = 1; i < mx - 1; i++) {
        const k = j * mx + i;
        const div = (u0[k + 1] - u0[k - 1]) / (2 * hh) + (v0[k - mx] - v0[k + mx]) / (2 * hh);
        const dT = (u0[k] * this.gx[k] + v0[k] * this.gy[k]) / o.divH;
        rhs[k] = dT - div;
      }
      for (let it = 0; it < o.iter; it++) {
        for (let j = 1; j < my - 1; j++) for (let i = 1; i < mx - 1; i++) {
          const k = j * mx + i;
          const nv = (phi[k + 1] + phi[k - 1] + phi[k + mx] + phi[k - mx] - hh * hh * rhs[k]) / 4;
          phi[k] += o.omega * (nv - phi[k]);
        }
      }
      u = new Float32Array(u0); v = new Float32Array(v0);
      for (let j = 1; j < my - 1; j++) for (let i = 1; i < mx - 1; i++) {
        const k = j * mx + i;
        u[k] += o.divLam * (phi[k + 1] - phi[k - 1]) / (2 * hh);
        v[k] += o.divLam * (phi[k - mx] - phi[k + mx]) / (2 * hh);
      }
    }
    const spd = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      let m = Math.hypot(u[k], v[k]);
      if (o.chan > 0 && o.useTerrain && m > 0) {
        const c = o.chan * this.av[k], al = u[k] * this.ax[k] + v[k] * this.ay[k];
        const nu = u[k] * (1 - c) + c * al * this.ax[k], nv = v[k] * (1 - c) + c * al * this.ay[k], nm = Math.hypot(nu, nv);
        if (nm > 1e-6) { u[k] = nu * m / nm; v[k] = nv * m / nm; }
      }
      const dirFrom = Math.atan2(-u[k], -v[k]) / D2R, f = this.factor(k, dirFrom);
      // vector averaging loses speed where stations disagree in direction, so mix in the average of the speeds
      const g = m > 1e-6 ? 1 - o.sBlend + o.sBlend * s0[k] / m : 1;
      u[k] *= f * g; v[k] *= f * g; spd[k] = Math.hypot(u[k], v[k]);
    }
    return { u, v, spd, mx, my, model: this, n: st.length };
  };

  // bilinear sample at lat/lon -> {u, v, spd} (knots) or null outside the grid
  Model.prototype.sample = function (F, lat, lon, out) {
    const fx = (lon - this.T.w) / this.dlon - 0.5, fy = (this.T.n - lat) / this.dlat - 0.5;
    if (fx < 0 || fy < 0 || fx > this.mx - 1 || fy > this.my - 1) return null;
    const i = Math.min(Math.floor(fx), this.mx - 2), j = Math.min(Math.floor(fy), this.my - 2), tx = fx - i, ty = fy - j, k = j * this.mx + i, m = this.mx;
    const b = (a) => (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - ty) + (a[k + m] * (1 - tx) + a[k + m + 1] * tx) * ty;
    const r = out || {}; r.u = b(F.u); r.v = b(F.v); r.spd = Math.hypot(r.u, r.v); return r;
  };

  // leave-one-out test: predict each station from the others; returns per-station {pred, obs}
  Model.prototype.loo = function (obs) {
    const res = [];
    for (let q = 0; q < obs.length; q++) {
      const s = obs[q]; if (!this.inside(s.lat, s.lon)) continue;
      const F = this.run(obs.filter((_, i) => i !== q)), r = this.sample(F, s.lat, s.lon); if (!r) continue;
      res.push({ name: s.name, kn: s.kn, dir: s.dir, pkn: r.spd, pdir: (Math.atan2(-r.u, -r.v) / D2R + 360) % 360 });
    }
    return res;
  };

  g.FlowModel = { Model, DEFAULTS };
})(typeof window !== "undefined" ? window : globalThis);

/* Wind-flow model for the Derwent and Port Phillip Bay, built by Claude Opus 5.6 (BETA). Separate from flow-model.js (Sonnet 5.5).
   Diagnostic: it estimates the wind between live stations from the shape of the land. It is not a forecast.
   1. TERRAIN RESPONSE (once, at load). The low-level air is a layer under a lid, H = 150 m + U/N (N = 0.01 /s): light
      wind has a low lid and must go around high ground, strong wind has a high lid and goes over it (a Froude-type
      blocked-flow rule). Conserving mass in that layer, div(D (V0 + grad phi)) = 0 with D = lid minus ground, gives
      valley channelling, flow around hills, and speed-up through gaps and over ridges. Solved for unit east and north
      winds and three lids; every later map is a cheap combination of those answers.
   2. SURFACE EFFECTS for the local wind direction: speed-up over cliff edges and crests and slow-down at their foot
      (curvature of the ground along the wind, 90 m and 360 m scales), lee shelter and wake, rougher land, and (where
      switched on) speed lost after a long run over land and regained over open water.
   3. STATIONS: each reading has its own terrain effect removed, the results are blended by optimal interpolation (so
      two stations side by side do not count double), and the terrain effect is put back in every 90 m cell.
   Wind in knots, dir = degrees it blows FROM, u/v = east/north parts of where it blows TO. */
(function (g) {
  "use strict";
  const D2R = Math.PI / 180, MLAT = 111320, ND = 16, LIDS = [350, 700, 1500];
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const DEFAULTS = {
    corr: 8,          // km over which stations stay related
    nug: 0.1,         // share of a reading that is purely local (gusts, exposure)
    elevScale: 500,   // m of height difference that separates stations
    scal: 1,          // 0 = speed of the averaged vector, 1 = averaged speed (vectors that disagree cancel out)
    steer: 1,         // strength of the terrain response (0 = none)
    landF: 0.95,      // wind over land relative to water
    aEdge: 0.2,       // cliff-edge and crest speed-up
    bShel: 0.5,       // largest speed loss in the lee
    fetchF: 0,        // speed lost after a long run over land (0 = off; matters around a wide bay, see Port Phillip).
                      // Fades out from 150 to 350 m height: hilltops stand above the slowed air (judgement, no station there)
    fetchKm: 3,       // distance over which the wind forgets the surface it crossed
    useTerrain: true
  };
  const ROTOR = 0.27; // upwind ground steeper than about 15 degrees: separated flow is likely

  function halve(a, nx, ny) {
    const mx = nx >> 1, my = ny >> 1, r = new Float32Array(mx * my);
    for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) { const k = 2 * j * nx + 2 * i; r[j * mx + i] = (a[k] + a[k + 1] + a[k + nx] + a[k + nx + 1]) / 4; }
    return r;
  }
  function blur(a, nx, ny) {
    const t = new Float32Array(a.length), r = new Float32Array(a.length);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; t[k] = (a[i ? k - 1 : k] + 2 * a[k] + a[i < nx - 1 ? k + 1 : k]) / 4; }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; r[k] = (t[j ? k - nx : k] + 2 * t[k] + t[j < ny - 1 ? k + nx : k]) / 4; }
    return r;
  }
  // over-relaxation for div(D grad phi) = -div(D V0), phi = 0 on the border
  function relax(phi, D, dx, dy, ex, ey, nx, ny, iters, om) {
    const ax = 1 / (dx * dx), ay = 1 / (dy * dy);
    for (let it = 0; it < iters; it++) for (let j = 1; j < ny - 1; j++) for (let k = j * nx + 1, e = k + nx - 2; k < e; k++) {
      const d = D[k], de = (d + D[k + 1]) / 2, dw = (d + D[k - 1]) / 2, dn = (d + D[k - nx]) / 2, ds = (d + D[k + nx]) / 2;
      const b = ex * (de - dw) / dx + ey * (dn - ds) / dy;
      const p = (ax * (de * phi[k + 1] + dw * phi[k - 1]) + ay * (dn * phi[k - nx] + ds * phi[k + nx]) + b) / (ax * (de + dw) + ay * (dn + ds));
      phi[k] += om * (p - phi[k]);
    }
  }

  function Model(T, opt) {
    const o = this.o = Object.assign({}, DEFAULTS, opt || {}); this.T = T;
    const mx = this.mx = T.nx, my = this.my = T.ny, N = this.N = mx * my;
    this.dlon = T.dlon; this.dlat = T.dlat; this.mlon = MLAT * Math.cos((T.n + T.s) / 2 * D2R);
    const h = this.h = new Float32Array(N), water = this.water = new Uint8Array(N), s = atob(T.q);
    for (let j = 0, k = 0; j < my; j++) for (let i = 0, q = 0; i < mx; i++, k++) { q = (q + s.charCodeAt(k)) & 255; h[k] = q * q / 50; water[k] = q ? 0 : 1; }
    const dx = this.dlon * this.mlon, dy = this.dlat * MLAT;
    // The terrain physics works on grids of about 180 and 360 m, and reads edges and crests over about 90 m, whatever the
    // cell size. f = how many times finer than 90 m the cells are (1 or 2); F = cells per 180 m grid step.
    const f = this.f = Math.max(1, Math.round(90 / dy)), F = this.F = 2 * f;
    let h2 = h, nx = mx, ny = my; for (let n = 1; n < F; n *= 2) { h2 = halve(h2, nx, ny); nx >>= 1; ny >>= 1; }
    this.nx = nx; this.ny = ny; const M = nx * ny, qx = this.qx = nx >> 1, qy = this.qy = ny >> 1, h4 = this.h4 = halve(h2, nx, ny);
    // 1. terrain response: R[lid] = [uu, vu, uv, vv] on the half grid
    this.R = LIDS.map((H) => {
      const layer = (a) => a.map((z) => 90 * Math.log(1 + Math.exp((H - z) / 90)) + 40), D2 = layer(h2), D4 = layer(h4), out = [];
      for (const [ex, ey] of [[1, 0], [0, 1]]) {
        const p4 = new Float32Array(qx * qy), p2 = new Float32Array(M);
        relax(p4, D4, 2 * F * dx, 2 * F * dy, ex, ey, qx, qy, 160, 1.93);
        for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
          const fx = clamp((i - .5) / 2, 0, qx - 1.001), fy = clamp((j - .5) / 2, 0, qy - 1.001), a = fx | 0, b = fy | 0, tx = fx - a, ty = fy - b, k = b * qx + a;
          p2[j * nx + i] = (p4[k] * (1 - tx) + p4[k + 1] * tx) * (1 - ty) + (p4[k + qx] * (1 - tx) + p4[k + qx + 1] * tx) * ty;
        }
        relax(p2, D2, F * dx, F * dy, ex, ey, nx, ny, 40, 1.6);
        const u = new Float32Array(M), v = new Float32Array(M);
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
          const jj = clamp(j, 1, ny - 2), ii = clamp(i, 1, nx - 2), k = jj * nx + ii, q = j * nx + i;
          u[q] = ex + (p2[k + 1] - p2[k - 1]) / (2 * F * dx); v[q] = ey + (p2[k - nx] - p2[k + nx]) / (2 * F * dy);
        }
        out.push(u, v);
      }
      return out;
    });
    // 2. curvature (1/m, times its length scale) at 90 m and 360 m
    const curv = (a, nx, ny, dx, dy, L, g) => {          // differences taken g cells apart
      const c = [0, 1, 2].map(() => new Float32Array(nx * ny)), w = g * nx;
      for (let j = g; j < ny - g; j++) for (let i = g; i < nx - g; i++) {
        const k = j * nx + i;
        c[0][k] = L * (a[k + g] - 2 * a[k] + a[k - g]) / (g * g * dx * dx); c[1][k] = L * (a[k - w] - 2 * a[k] + a[k + w]) / (g * g * dy * dy);
        c[2][k] = L * (a[k - w + g] - a[k - w - g] - a[k + w + g] + a[k + w - g]) / (4 * g * g * dx * dy);
      }
      return c;
    };
    let hs = h; for (let n = 0; n < f * f; n++) hs = blur(hs, mx, my);     // same smoothing distance at any cell size
    this.c1 = curv(hs, mx, my, dx, dy, 150, f); this.c4 = curv(blur(h4, qx, qy), qx, qy, 2 * F * dx, 2 * F * dy, 500, 1);
    // lee shelter: steepest upwind rise (as a slope) for 16 wind directions, looking up to 9 km upwind
    const steps = []; for (let r = 1; r * F * dx < 9000; r = Math.max(r + 1, Math.round(r * 1.18))) steps.push(r);
    this.sh = []; const c2 = F * (dx + dy) / 2;
    for (let d = 0; d < ND; d++) {
      const a = d * 360 / ND * D2R, ex = Math.sin(a), ey = Math.cos(a), arr = new Float32Array(M);
      const di = steps.map((r) => Math.round(r * ex)), dj = steps.map((r) => Math.round(-r * ey)), inv = steps.map((r) => 1 / (r * c2));
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const z = h2[j * nx + i]; let best = 0;
        for (let q = 0; q < steps.length; q++) {
          const ii = i + di[q], jj = j + dj[q]; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) break;
          const t = (h2[jj * nx + ii] - z) * inv[q]; if (t > best) best = t;
        }
        arr[j * nx + i] = best;
      }
      this.sh.push(blur(arr, nx, ny));
    }
  }
  const P = Model.prototype;
  // share of land (0..1) the wind has just crossed, nearest ground counting most, for 16 wind directions
  P._landUp = function () {
    const nx = this.nx, ny = this.ny, c = this.F * this.dlat * MLAT;
    let w = this.water, wx = this.mx, wy = this.my; for (let n = 1; n < this.F; n *= 2) { w = halve(w, wx, wy); wx >>= 1; wy >>= 1; }
    const out = [], n = Math.ceil(3 * this.o.fetchKm * 1000 / c);
    for (let d = 0; d < ND; d++) {
      const a = d * 360 / ND * D2R, ex = Math.sin(a), ey = Math.cos(a), arr = new Float32Array(nx * ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        let s = 0, t = 0;
        for (let r = 0; r <= n; r++) { const ii = Math.round(i + r * ex), jj = Math.round(j - r * ey); if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) break; const q = Math.exp(-r * c / (this.o.fetchKm * 1000)); s += q * (1 - w[jj * nx + ii]); t += q; }
        arr[j * nx + i] = s / t;
      }
      out.push(arr);
    }
    return out;
  };
  P.inside = function (lat, lon) { return lat <= this.T.n && lat >= this.T.s && lon >= this.T.w && lon <= this.T.e; };
  P.cellOf = function (lat, lon) { return clamp(Math.floor((this.T.n - lat) / this.dlat), 0, this.my - 1) * this.mx + clamp(Math.floor((lon - this.T.w) / this.dlon), 0, this.mx - 1); };

  // upwind slope sheltering cell k for a wind blowing towards (u, v)
  P.upSlope = function (k, u, v) {
    const j = k / this.mx | 0, i = k - j * this.mx, F = this.F, fx = clamp((i - (F - 1) / 2) / F, 0, this.nx - 1.001), fy = clamp((j - (F - 1) / 2) / F, 0, this.ny - 1.001), a = fx | 0, b = fy | 0;
    return this._sh(this.sh, b * this.nx + a, fx - a, fy - b, u, v);
  };
  P._sh = function (S, q, tx, ty, u, v) {
    // bearing the wind comes from, 0..16 (atan by polynomial, good to 0.3 degrees)
    const x = Math.abs(u), y = Math.abs(v), m = x > y ? y / (x + 1e-9) : x / (y + 1e-9);
    let a = m * (0.7854 + 0.273 * (1 - m)); if (x > y) a = Math.PI / 2 - a; if (v > 0) a = Math.PI - a; if (u > 0) a = 2 * Math.PI - a;
    const d = a * (ND / (2 * Math.PI)), n = d | 0, t = d - n, A = S[n % ND], B = S[(n + 1) % ND], r = q + this.nx;
    const w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
    return (1 - t) * (w0 * A[q] + w1 * A[q + 1] + w2 * A[r] + w3 * A[r + 1]) + t * (w0 * B[q] + w1 * B[q + 1] + w2 * B[r] + w3 * B[r + 1]);
  };
  /* wind at cell k when the undisturbed wind is (u0, v0) knots */
  P.local = function (k, u0, v0, out) {
    const o = this.o, s0 = Math.sqrt(u0 * u0 + v0 * v0); out.u = u0; out.v = v0; if (!o.useTerrain || s0 < 1e-3) return out;
    const mx = this.mx, j = k / mx | 0, i = k - j * mx, nx = this.nx;
    // lid from wind speed, then blend the two nearest lids
    const H = clamp(150 + s0 * 51.44, LIDS[0], LIDS[2]), l = H < LIDS[1] ? 0 : 1, t = (H - LIDS[l]) / (LIDS[l + 1] - LIDS[l]);
    const A = this.R[l], B = this.R[l + 1];
    const F = this.F, fx = clamp((i - (F - 1) / 2) / F, 0, nx - 1.001), fy = clamp((j - (F - 1) / 2) / F, 0, this.ny - 1.001), a = fx | 0, b = fy | 0, tx = fx - a, ty = fy - b, q = b * nx + a, r = q + nx;
    const w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
    const a0 = (1 - t) * u0, a1 = (1 - t) * v0, b0 = t * u0, b1 = t * v0;
    let u = 0, v = 0;
    { const x = A[0], y = A[2]; u += a0 * (w0 * x[q] + w1 * x[q + 1] + w2 * x[r] + w3 * x[r + 1]) + a1 * (w0 * y[q] + w1 * y[q + 1] + w2 * y[r] + w3 * y[r + 1]); }
    { const x = A[1], y = A[3]; v += a0 * (w0 * x[q] + w1 * x[q + 1] + w2 * x[r] + w3 * x[r + 1]) + a1 * (w0 * y[q] + w1 * y[q + 1] + w2 * y[r] + w3 * y[r + 1]); }
    { const x = B[0], y = B[2]; u += b0 * (w0 * x[q] + w1 * x[q + 1] + w2 * x[r] + w3 * x[r + 1]) + b1 * (w0 * y[q] + w1 * y[q + 1] + w2 * y[r] + w3 * y[r + 1]); }
    { const x = B[1], y = B[3]; v += b0 * (w0 * x[q] + w1 * x[q + 1] + w2 * x[r] + w3 * x[r + 1]) + b1 * (w0 * y[q] + w1 * y[q + 1] + w2 * y[r] + w3 * y[r + 1]); }
    u = u0 + o.steer * (u - u0); v = v0 + o.steer * (v - v0);
    const s = Math.sqrt(u * u + v * v) || 1e-6, ee = u * u / (s * s), nn = v * v / (s * s), en = 2 * u * v / (s * s), c = this.c1, c4 = this.c4;
    const m = Math.min(j / (2 * F) | 0, this.qy - 1) * this.qx + Math.min(i / (2 * F) | 0, this.qx - 1);
    const edge = 1 - o.aEdge * clamp(c[0][k] * ee + c[1][k] * nn + c[2][k] * en + c4[0][m] * ee + c4[1][m] * nn + c4[2][m] * en, -1, 1);
    const shel = 1 - o.bShel * clamp((this._sh(this.sh, q, tx, ty, u, v) - 0.05) / (ROTOR - 0.05), 0, 1);
    const fet = o.fetchF && this.h[k] < 350 ? 1 - o.fetchF * clamp((350 - this.h[k]) / 200, 0, 1) * this._sh(this.lu || (this.lu = this._landUp()), q, tx, ty, u, v) : 1;
    const f = clamp(clamp(s / s0, 0.4, 1.6) * edge * shel * fet * (this.water[k] ? 1 : o.landF), 0.2, 1.8) * s0 / s;
    out.u = u * f; out.v = v * f; return out;
  };
  // undisturbed wind that would give this reading at cell k
  P.strip = function (k, u, v) {
    let a = u, b = v; const r = {}, s = Math.hypot(u, v);
    for (let n = 0; n < 4 && s > 0.1; n++) {
      this.local(k, a, b, r); const f = clamp(Math.hypot(r.u, r.v) / Math.hypot(a, b), 0.5, 1.6);
      const rot = Math.atan2(v, u) - Math.atan2(r.v, r.u), c = Math.cos(rot), d = Math.sin(rot), x = a * c - b * d, y = a * d + b * c, m = s / f / Math.hypot(x, y);
      a = x * m; b = y * m;
    }
    return [a, b];
  };

  /* obs: [{lat, lon, kn, dir, elev?}] -> {u, v, spd, mx, my, n}. near = {lat, lon} computes only the cells around that
     point (leave-one-out tests); sample() there gives exactly the full-map answer. */
  P.run = function (obs, near) {
    const o = this.o, T = this.T, mx = this.mx, my = this.my, N = this.N, st = [];
    for (const s of obs) {
      if (s.kn == null || s.dir == null) continue;
      const r = s.dir * D2R, u = -s.kn * Math.sin(r), v = -s.kn * Math.cos(r), in_ = this.inside(s.lat, s.lon), k = this.cellOf(s.lat, s.lon), w = in_ ? this.strip(k, u, v) : [u, v];
      st.push({ x: (s.lon - T.w) * this.mlon / 1000, y: (T.n - s.lat) * MLAT / 1000, h: s.elev != null ? s.elev : in_ ? this.h[k] : 0, z: [w[0], w[1], Math.hypot(w[0], w[1])] });
    }
    const F = { u: new Float32Array(N), v: new Float32Array(N), spd: new Float32Array(N), mx, my, model: this, n: st.length }, n = st.length;
    if (!n) return F;
    // optimal interpolation: solve (C + nugget) c = z - mean, with the generalised-least-squares mean
    const cov = (dx, dy, dh) => Math.exp(-Math.sqrt(dx * dx + dy * dy) / o.corr - dh * dh / (o.elevScale * o.elevScale));
    const A = st.map((p, i) => st.map((q, j) => cov(p.x - q.x, p.y - q.y, p.h - q.h) + (i === j ? o.nug : 0)).concat([1], p.z));
    for (let c = 0; c < n; c++) for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; if (f) for (let m = c; m < n + 4; m++) A[r][m] -= f * A[c][m]; }
    for (let c = n - 1; c >= 0; c--) for (let m = n; m < n + 4; m++) { let s = A[c][m]; for (let r = c + 1; r < n; r++) s -= A[c][r] * A[r][m]; A[c][m] = s / A[c][c]; }
    const sum = (m) => { let s = 0; for (let i = 0; i < n; i++) s += A[i][m]; return s; }, S1 = sum(n), mean = [1, 2, 3].map((m) => sum(n + m) / S1);
    const co = st.map((_, i) => mean.map((m, q) => A[i][n + 1 + q] - m * A[i][n]));
    // background wind on the quarter grid, stretched to the map cells
    const qx = this.qx, qy = this.qy, G = [0, 1, 2].map(() => new Float32Array(qx * qy)), S = 2 * this.F, d4x = S * this.dlon * this.mlon / 1000, d4y = S * this.dlat * MLAT / 1000;
    let i0 = 0, i1 = mx - 1, j0 = 0, j1 = my - 1;
    if (near) { i0 = clamp(Math.floor((near.lon - T.w) / this.dlon - .5), 0, mx - 2); i1 = i0 + 1; j0 = clamp(Math.floor((T.n - near.lat) / this.dlat - .5), 0, my - 2); j1 = j0 + 1; }
    const q4 = (i, m) => clamp((i - (S - 1) / 2) / S, 0, m - 1.001);
    for (let j = q4(j0, qy) | 0, je = (q4(j1, qy) | 0) + 1; j <= je; j++) for (let i = q4(i0, qx) | 0, ie = (q4(i1, qx) | 0) + 1; i <= ie; i++) {
      const k = j * qx + i, x = (i + .5) * d4x, y = (j + .5) * d4y, z = this.h4[k]; let a = mean[0], b = mean[1], c = mean[2];
      for (let p = 0; p < n; p++) { const s = st[p], w = cov(x - s.x, y - s.y, z - s.h); a += w * co[p][0]; b += w * co[p][1]; c += w * co[p][2]; }
      const vec = Math.hypot(a, b), f = vec > 0.05 ? Math.max(0, vec + o.scal * (Math.max(c, vec) - vec)) / vec : 1;
      G[0][k] = a * f; G[1][k] = b * f;
    }
    const r = {}, bi = (g, k, tx, ty) => (g[k] * (1 - tx) + g[k + 1] * tx) * (1 - ty) + (g[k + qx] * (1 - tx) + g[k + qx + 1] * tx) * ty;
    for (let j = j0; j <= j1; j++) {
      const fy = q4(j, qy), b = fy | 0;
      for (let i = i0; i <= i1; i++) {
        const fx = q4(i, qx), a = fx | 0, q = b * qx + a, k = j * mx + i;
        this.local(k, bi(G[0], q, fx - a, fy - b), bi(G[1], q, fx - a, fy - b), r); F.u[k] = r.u; F.v[k] = r.v; F.spd[k] = Math.sqrt(r.u * r.u + r.v * r.v);
      }
    }
    return F;
  };
  P.sample = function (F, lat, lon, out) {
    const fx = (lon - this.T.w) / this.dlon - .5, fy = (this.T.n - lat) / this.dlat - .5, m = this.mx;
    if (!(fx >= 0 && fy >= 0 && fx <= m - 1 && fy <= this.my - 1)) return null;
    const i = Math.min(fx | 0, m - 2), j = Math.min(fy | 0, this.my - 2), tx = fx - i, ty = fy - j, k = j * m + i, a = (1 - tx) * (1 - ty), b = tx * (1 - ty), c = (1 - tx) * ty, d = tx * ty, r = out || {};
    r.u = a * F.u[k] + b * F.u[k + 1] + c * F.u[k + m] + d * F.u[k + m + 1]; r.v = a * F.v[k] + b * F.v[k + 1] + c * F.v[k + m] + d * F.v[k + m + 1];
    r.spd = Math.hypot(r.u, r.v); return r;
  };
  // plain-words terrain note for the tap popup
  P.describe = function (F, lat, lon) {
    const k = this.cellOf(lat, lon); if (F.spd[k] < 3) return "";
    const s = this.upSlope(k, F.u[k], F.v[k]); if (s > ROTOR) return "steep ground upwind: expect gusts and eddies";
    if (s > 0.12) return "sheltered by higher ground upwind";
    const e2 = F.spd[k] * F.spd[k], c = this.c1, u = F.u[k], v = F.v[k];
    return (c[0][k] * u * u + c[1][k] * v * v + 2 * c[2][k] * u * v) / e2 < -0.25 ? "speeds up over the edge or crest here" : "";
  };
  g.FlowModelOpus = { Model, DEFAULTS };
})(typeof window !== "undefined" ? window : globalThis);

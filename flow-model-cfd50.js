/* Wind-flow model "Derwent CFD 50 m" (BETA), built by Claude Opus 5.6, Dec 2026.
   WHERE THE LAND EFFECT COMES FROM: a 3D airflow calculation made for this map (steady RANS, k-epsilon, 50 m cells, 40 levels, 16 wind
   directions, stable air above a 700 m mixed layer; terrain from AWS Terrain Tiles, land cover from ESA WorldCover). No forecast is read.
   HOW IT IS USED: each station reading has the CFD's effect at that spot taken off, the results are blended between stations (the optimal
   interpolation of flow-model-opus.js), and the CFD's effect is put back on every 50 m cell.
   Over water the map is the wind 10 m up; over land it is what a mast on open ground would read, so it can be compared with the stations.
   options.fix = known direction errors of sensors, degrees to add to the reading.
   Also here: DerwentCfd, which unpacks the CFD file for this model and for flow-model-combined.js. */
(function (g) {
  "use strict";
  if (!g.FlowModelOpus && typeof load === "function") load("flow-model-opus.js");
  const V = g.FlowModelOpus.Model, D2R = Math.PI / 180, MLAT = 111320, clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  // zlib unpacking in plain JavaScript (works in every browser and in the test shell)
  function inflate(src, size) {
    const out = new Uint8Array(size); let ip = 2, op = 0, buf = 0, cnt = 0;
    const bits = (n) => { while (cnt < n) { buf |= src[ip++] << cnt; cnt += 8; } const v = buf & (1 << n) - 1; buf >>>= n; cnt -= n; return v; };
    const table = (len) => { const c = new Uint16Array(16), s = new Uint16Array(len.length), o = new Uint16Array(16); for (const l of len) c[l]++; c[0] = 0; for (let i = 1; i < 16; i++) o[i] = o[i - 1] + c[i - 1]; len.forEach((l, i) => { if (l) s[o[l]++] = i; }); return { c, s }; };
    const sym = (t) => { let code = 0, first = 0, idx = 0; for (let l = 1; l < 16; l++) { if (!cnt) { buf = src[ip++]; cnt = 8; } code |= buf & 1; buf >>>= 1; cnt--; const n = t.c[l]; if (code - n < first) return t.s[idx + code - first]; idx += n; first = first + n << 1; code <<= 1; } throw new Error("bad data"); };
    const LB = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258], LE = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    const DB = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577], DE = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    for (let last = 0; !last;) {
      last = bits(1); const type = bits(2);
      if (type === 0) { buf = cnt = 0; const n = src[ip] | src[ip + 1] << 8; ip += 4; out.set(src.subarray(ip, ip + n), op); ip += n; op += n; continue; }
      let lt, dt;
      if (type === 1) { const l = []; for (let i = 0; i < 288; i++) l.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8); lt = table(l); dt = table(new Array(30).fill(5)); }
      else {
        const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Array(19).fill(0); for (let i = 0; i < nc; i++) cl[[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15][i]] = bits(3);
        const ct = table(cl), l = []; while (l.length < nl + nd) { const s = sym(ct); if (s < 16) l.push(s); else { const p = s === 16 ? l[l.length - 1] : 0; let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); while (n--) l.push(p); } }
        lt = table(l.slice(0, nl)); dt = table(l.slice(nl));
      }
      for (;;) { const s = sym(lt); if (s < 256) out[op++] = s; else if (s === 256) break; else { const n = LB[s - 257] + bits(LE[s - 257]), d = sym(dt), f = DB[d] + bits(DE[d]); for (let i = 0; i < n; i++, op++) out[op] = out[op - f]; } }
    }
    return out;
  }
  const bytes = (s) => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
  const rows = (s, nx, ny) => { const a = inflate(bytes(s), nx * ny); for (let k = 1; k < a.length; k++) if (k % nx) a[k] += a[k - 1]; return a; };   // each byte adds to the one to its west

  // the CFD file: speed ratio (against the 10 m wind over open sea) at 50 m and turn of the wind at 100 m, one pair per wind direction
  function DerwentCfd(D) { this.D = D; this.dirs = Object.keys(D.dirs).map(Number).sort((a, b) => a - b); this.n = this.dirs.length; this.step = 360 / this.n; this.got = {}; }
  // speed ratio and turn (radians, clockwise) for direction number d on any grid (default: its own), unpacked when first needed
  DerwentCfd.prototype.on = function (d, G) {
    G = G || this.D; const id = d + "/" + G.nx; if (this.got[id]) return this.got[id];
    const D = this.D, e = D.dirs[this.dirs[d]], r0 = rows(e.r, D.nx, D.ny), hx = D.nx >> 1, hy = D.ny >> 1, t0 = rows(e.t, hx, hy), N = G.nx * G.ny, r = new Float32Array(N), t = new Float32Array(N);
    const same = G === D;
    for (let j = 0; j < G.ny; j++) {
      const la = G.n - (j + .5) * G.dlat, fy = clamp((D.n - la) / D.dlat - .5, 0, D.ny - 1.001), b = fy | 0, y = fy - b, gy = clamp((D.n - la) / (2 * D.dlat) - .5, 0, hy - 1.001), q = gy | 0, v = gy - q;
      for (let i = 0; i < G.nx; i++) {
        const lo = G.w + (i + .5) * G.dlon, k = j * G.nx + i; let p, m;
        if (same) r[k] = r0[k] * .01; else { const fx = clamp((lo - D.w) / D.dlon - .5, 0, D.nx - 1.001), a = fx | 0, x = fx - a; p = b * D.nx + a; r[k] = .01 * ((r0[p] * (1 - x) + r0[p + 1] * x) * (1 - y) + (r0[p + D.nx] * (1 - x) + r0[p + D.nx + 1] * x) * y); }
        const gx = clamp((lo - D.w) / (2 * D.dlon) - .5, 0, hx - 1.001), c = gx | 0, u = gx - c; m = q * hx + c;
        const z = t0[m], dd = (n) => { let s = t0[n] - z; return s > 120 ? s - 240 : s < -120 ? s + 240 : s; };                 // turns are stored in 1.5 degree steps around 128
        t[k] = (z - 128 + (dd(m + 1) * u) * (1 - v) + (dd(m + hx) * (1 - u) + dd(m + hx + 1) * u) * v) * 1.5 * D2R;
      }
    }
    return this.got[id] = { r, t };
  };
  // the ground: height and water on the CFD's own grid
  DerwentCfd.prototype.ground = function () { const D = this.D, q = rows(D.h, D.nx, D.ny), w = rows(D.wat, D.nx, D.ny), h = new Float32Array(q.length); for (let k = 0; k < h.length; k++) h[k] = q[k] * q[k] / 50; return { h, water: w }; };
  // bearing the wind comes FROM in units of direction steps (atan by polynomial, good to 0.3 degrees)
  function bearing(u, v, n) { const x = Math.abs(u), y = Math.abs(v), m = x > y ? y / (x + 1e-9) : x / (y + 1e-9); let a = m * (0.7854 + 0.273 * (1 - m)); if (x > y) a = Math.PI / 2 - a; if (v > 0) a = Math.PI - a; if (u > 0) a = 2 * Math.PI - a; return a * n / (2 * Math.PI); }

  const DEFAULTS = Object.assign({}, g.FlowModelOpus.DEFAULTS, { corr: 8, nug: 0.1, power: 1, turn: 1, fix: {} });
  function Model(D, opt) {
    const o = this.o = Object.assign({}, DEFAULTS, opt || {}), T = this.T = D; this.cfd = new DerwentCfd(D);
    const mx = this.mx = T.nx, my = this.my = T.ny; this.N = mx * my; this.dlat = T.dlat; this.dlon = T.dlon; this.mlon = MLAT * Math.cos((T.n + T.s) / 2 * D2R);
    const G = this.cfd.ground(); this.h = G.h; this.water = G.water; const F = this.F = 4, S = 2 * F, qx = this.qx = Math.ceil(mx / S), qy = this.qy = Math.ceil(my / S), h4 = this.h4 = new Float32Array(qx * qy);
    for (let j = 0; j < qy; j++) for (let i = 0; i < qx; i++) { let s = 0, n = 0; for (let b = j * S; b < Math.min(my, j * S + S); b++) for (let a = i * S; a < Math.min(mx, i * S + S); a++) { s += this.h[b * mx + a]; n++; } h4[j * qx + i] = s / n; }
  }
  const P = Model.prototype = Object.create(V.prototype); P.constructor = Model;
  P.local = function (k, u0, v0, out) {
    const o = this.o, c = this.cfd, n = c.n; out.u = u0; out.v = v0; if (Math.abs(u0) + Math.abs(v0) < 1e-3) return out;
    const d = bearing(u0, v0, n), i = d | 0, f = d - i, A = c.on(i % n), B = c.on((i + 1) % n);
    let r = A.r[k] * (1 - f) + B.r[k] * f, x = Math.cos(A.t[k]) * (1 - f) + Math.cos(B.t[k]) * f, y = Math.sin(A.t[k]) * (1 - f) + Math.sin(B.t[k]) * f;
    if (o.turn !== 1) y *= o.turn; const m = Math.sqrt(x * x + y * y) || 1e-6; if (o.power !== 1) r = Math.pow(r + 1e-3, o.power); r = clamp(r, 0.12, 2) / m;
    out.u = (u0 * x + v0 * y) * r; out.v = (v0 * x - u0 * y) * r; return out;                                                          // turned clockwise
  };
  // wind over open water that would give this reading at cell k
  P.strip = function (k, u, v) {
    let a = u, b = v; const r = {}, s = Math.hypot(u, v);
    for (let n = 0; n < 5 && s > 0.1; n++) { this.local(k, a, b, r); const f = clamp(Math.hypot(r.u, r.v) / Math.hypot(a, b), 0.4, 2), t = Math.atan2(v, u) - Math.atan2(r.v, r.u), c = Math.cos(t), d = Math.sin(t), x = a * c - b * d, y = a * d + b * c, m = s / f / Math.hypot(x, y); a = x * m; b = y * m; }
    return [a, b];
  };
  const mend = (obs, fix) => obs.map((s) => s.name in fix && s.dir != null ? Object.assign({}, s, { dir: (s.dir + fix[s.name] + 360) % 360 }) : s);
  P.run = function (obs, near) { return V.prototype.run.call(this, mend(obs, this.o.fix), near); };
  P.describe = function (F, lat, lon) {
    const k = this.cellOf(lat, lon), s = F.spd[k]; if (s < 3) return ""; const r = {}; this.local(k, F.u[k], F.v[k], r); const f = Math.hypot(r.u, r.v) / s;
    return f < .45 ? "strongly sheltered here, by the 50 m airflow calculation" : f < .7 && this.water[k] ? "sheltered water, by the 50 m airflow calculation" : f > 1.12 ? "speeds up here, by the 50 m airflow calculation" : "";
  };
  g.DerwentCfd = DerwentCfd; g.FlowModelCfd50 = { Model, DEFAULTS, bearing, rows, bytes, mend };
})(typeof window !== "undefined" ? window : globalThis);

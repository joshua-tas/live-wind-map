/* Wind-flow model for the Derwent with LOCAL KNOWLEDGE, built by Claude Opus 5.6 (BETA).
   It is flow-model-opus.js (Valley) plus a list of rules that say what people who sail here see. The rules live in
   config/site.json -> flowLocal.options.rules, so new knowledge is a new or changed rule, not new code.
   Each rule keeps "said" (the observation, in plain words) apart from "guess" (what had to be assumed to draw it).

   Every rule: "sector" [a, b, c, d] = wind directions (FROM, degrees): fades in a..b, full b..c, fades out c..d;
               "open" [lat, lon] = a spot in the open river; the wind there is the one every speed and share below refers to;
               "from", "full" = that wind in knots when the effect starts and when it is fully there.
   type "shadow": lee of high ground along a stretch of shore, "lat" [north, south] and "shoreLon" [west, east] of that shore. How far it reaches at each
               point follows the skyline (steepest angle up to the land within 3 km upwind). One skyline angle is chosen so that
               the average reach at the "full" speed is "reach" x the typical river width there (shore to "farLon" at most). Reach grows evenly from 0 at "from".
               "keep" = wind left inside it, as a share of the open-river wind. Along that stretch the rule replaces Valley's own
               (untested) lee shelter, so below "from" there is no shadow at all, and beyond the reach the wind is the open river's.
   type "funnel": wind pouring out of a bay or valley: from the point "lat", "lon" downwind, "width" and "length" in metres,
               "gain" = speed as a share of the open-river wind.
   A station that ever stands in a shadow or funnel has that effect removed from its reading too (strip). */
(function (g) {
  "use strict";
  if (!g.FlowModelOpus && typeof load === "function") load("flow-model-opus.js");   // test tools load one file; the page loads both
  const V = g.FlowModelOpus.Model, D2R = Math.PI / 180, MLAT = 111320, SEA = 1.2;   // the height tiles leave a fringe of 0-1 m "land" up to 800 m off the western shore: treat it as water
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x, ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const DEFAULTS = Object.assign({}, g.FlowModelOpus.DEFAULTS, { rules: [], useRules: true });

  function Model(T, opt) {
    V.call(this, T, Object.assign({ rules: [], useRules: true }, opt || {}));
    this.zones = this.o.rules.map((r) => r.type === "shadow" ? this._shadow(r) : this._funnel(r));
    const hit = this.hit = new Uint8Array(this.N); for (const z of this.zones) for (const k of z.cells.keys()) hit[k] = 1;
  }
  const P = Model.prototype = Object.create(V.prototype); P.constructor = Model;
  P._sea = function (k) { return this.water[k] || this.h[k] < SEA; };
  P._at = function (j, i) { return i < 0 || j < 0 || i >= this.mx || j >= this.my ? -1 : j * this.mx + i; };

  // for each water cell and wind direction: q = distance from the shore upwind / reach of the shadow at full strength
  P._shadow = function (r) {
    const dy = this.dlat * MLAT, dx = this.dlon * this.mlon, my = this.my, mx = this.mx, j0 = Math.floor((this.T.n - r.lat[0]) / this.dlat), j1 = Math.floor((this.T.n - r.lat[1]) / this.dlat);
    const dirs = [], cells = new Map(), FAR = 3500, pad = Math.ceil(FAR / dy);
    for (let d = r.sector[0]; d <= r.sector[3] + 1e-6; d += (r.sector[3] - r.sector[0]) / Math.ceil((r.sector[3] - r.sector[0]) / 15)) dirs.push(d);
    const look = (dir) => {                                   // skyline angle and distance to shore, by cell
      const s = Math.sin(dir * D2R), c = Math.cos(dir * D2R), out = new Map();
      for (let j = Math.max(1, j0 - pad); j < Math.min(my - 1, j1 + pad); j++) for (let i = 1; i < mx - 1; i++) {
        const k = j * mx + i; if (!this._sea(k)) continue;
        let x = -1, sky = 0, dry = 0;
        for (let m = 60; m <= FAR + 3000; m += 60) {
          const q = this._at(Math.round(j - c * m / dy), Math.round(i + s * m / dx)); if (q < 0) break;
          if (this._sea(q)) { if (x < 0) { dry = 0; if (m > FAR) break; } continue; }
          if (x < 0 && ++dry >= 2) { x = m - 60; }            // two land cells in a row = shore
          if (m <= 3000) sky = Math.max(sky, this.h[q] / m);
        }
        if (x < 0) continue;
        const la = this.T.n - (j + .5) * this.dlat + c * x / MLAT; const lon = this.T.w + (i + .5) * this.dlon + s * x / this.mlon;
        if (la > r.lat[0] + .004 || la < r.lat[1] - .004 || lon < r.shoreLon[0] || lon > r.shoreLon[1]) continue;
        out.set(k, [x, sky, la]);
      }
      return out;
    };
    // reach along the shore for one wind direction and skyline threshold, smoothed over about 600 m of shore (bins of 0.001 degrees)
    const bin = (la) => Math.round((r.lat[0] + .004 - la) / .001), nb = bin(r.lat[1] - .004) + 1;
    const reach = (L, th) => {
      const m = new Float32Array(nb), seen = new Uint8Array(nb), out = new Float32Array(nb);
      for (const [x, sky, la] of L.values()) { const b = bin(la); seen[b] = 1; if (sky > th && x > m[b]) m[b] = x; }
      for (let b = 0; b < nb; b++) { let t = 0, n = 0; for (let e = Math.max(0, b - 3); e <= Math.min(nb - 1, b + 3); e++) if (seen[e]) { t += m[e]; n++; } out[b] = n ? t / n : 0; }
      return out;
    };
    // typical width of the river along the stretch, and the skyline angle that gives the wanted average reach in the main direction
    const W = []; for (let j = j0; j <= j1; j++) { let best = 0, run = 0; for (let i = Math.floor((r.shoreLon[0] - this.T.w) / this.dlon); i < Math.floor((r.farLon - this.T.w) / this.dlon); i++) { run = this._sea(j * mx + i) ? run + dx : 0; if (run > best) best = run; } W.push(best); }
    W.sort((a, b) => a - b); const want = r.reach * W[W.length >> 1];
    const main = look((r.sector[1] + r.sector[2]) / 2), inner = (R) => { let t = 0, n = 0; for (let b = bin(r.lat[0]); b <= bin(r.lat[1]); b++) { t += R[b]; n++; } return t / n; };
    let lo = .002, hi = 1; for (let n = 0; n < 24; n++) { const m = (lo + hi) / 2; if (inner(reach(main, m)) > want) lo = m; else hi = m; }
    const z = { r, dirs, cells, th: hi, width: W[W.length >> 1], R: reach(main, hi), bin };
    dirs.forEach((dir, d) => {
      const L = look(dir), R = reach(L, z.th);
      for (const [k, [x, , la]] of L) {
        const rr = R[bin(la)], end = ease((r.lat[0] + .002 - la) / .004) * ease((la - r.lat[1] + .002) / .004);
        if (rr < 60 || end <= 0 || x > 1.5 * rr) continue;
        let a = cells.get(k); if (!a) cells.set(k, a = new Float32Array(2 * dirs.length)); a[2 * d] = rr; a[2 * d + 1] = end; a.x = a.x || []; a.x[d] = x;
      }
    });
    return z;
  };
  P._funnel = function (r) {
    const cells = new Map(), y0 = (this.T.n - r.lat) * MLAT, x0 = (r.lon - this.T.w) * this.mlon, dy = this.dlat * MLAT, dx = this.dlon * this.mlon, far = r.length + 2 * r.width;
    for (let j = 0; j < this.my; j++) for (let i = 0; i < this.mx; i++) { const x = (i + .5) * dx - x0, y = (j + .5) * dy - y0, k = j * this.mx + i; if (x * x + y * y < far * far && this._sea(k)) cells.set(k, [x, y]); }
    return { r, cells };
  };
  // strength (0..1) of a rule at cell k for an open-river wind of s knots from dir, blowing towards the unit vector (e, n)
  // for a shadow, out.lift = how far Valley's own shelter is to be replaced here
  P._strength = function (z, k, s, dir, e, n, out) {
    const r = z.r, S = r.sector, grow = clamp((s - r.from) / (r.full - r.from), 0, 1.2); if (!grow && r.type === "funnel") return 0;
    const sec = ease((dir - S[0]) / (S[1] - S[0])) * ease((S[3] - dir) / (S[3] - S[2])); if (!sec) return 0;
    const c = z.cells.get(k); if (!c) return 0;
    if (r.type === "funnel") {
      const along = c[0] * e - c[1] * n, across = c[0] * n + c[1] * e;
      return sec * Math.min(1, grow) * Math.exp(-across * across / (r.width * r.width)) * ease((along + r.width) / r.width) * ease((r.length - along) / (.4 * r.length));
    }
    const step = z.dirs[1] - z.dirs[0], a = clamp((dir - z.dirs[0]) / step, 0, z.dirs.length - 1.001), d = a | 0, t = a - d;
    const one = (q) => { const R = c[2 * q] * grow; return R > 30 ? c[2 * q + 1] * ease((1.15 * R - c.x[q]) / (.3 * R)) * clamp((R - 30) / 90, 0, 1) : 0; };
    const up = (q) => c[2 * q] ? c[2 * q + 1] * ease((1.5 * c[2 * q] - c.x[q]) / (.5 * c[2 * q])) : 0;
    out.lift = sec * ((1 - t) * up(d) + t * up(d + 1)); return sec * ((1 - t) * one(d) + t * one(d + 1));
  };
  // what the rules do at cell k, given the open-river wind found at the start of run(): shares 0..1 and the speeds they pull towards
  const tmp = { lift: 0 };
  P.effect = function (k) {
    const e = { shadow: 0, low: 0, keep: 1, funnel: 0, high: 0, gain: 1, lift: 0, open: 0, at: null }; if (!this.hit[k]) return e;
    for (const z of this.zones) {
      const w = z.ref; if (!w || !z.cells.has(k)) continue; tmp.lift = 0;
      const q = this._strength(z, k, w.s, w.dir, w.e, w.n, tmp), t = z.r.type; if (tmp.lift > e.lift) { e.lift = tmp.lift; e.open = w.s; e.at = z.r.open; } if (q <= e[t]) continue;
      e[t] = q; if (t === "shadow") { e.keep = z.r.keep; e.low = z.r.keep * w.s; } else { e.gain = z.r.gain; e.high = z.r.gain * w.s; }
    }
    e.shadow *= 1 - e.funnel; return e;
  };
  P.local = function (k, u0, v0, out) {
    V.prototype.local.call(this, k, u0, v0, out); if (!this.active || !this.hit[k]) return out;
    const e = this.effect(k); if (!e.shadow && !e.funnel && !e.lift) return out;
    if (this.mark) this.mark[k] = e.funnel > e.shadow ? -e.funnel : e.shadow;
    const a = Math.hypot(out.u, out.v) || 1e-6; let s = a; if (e.lift) s += e.lift * (Math.max(s, e.open) - s);
    s += e.shadow * (Math.min(s, e.low) - s); s += e.funnel * (Math.max(s, e.high) - s);
    out.u *= s / a; out.v *= s / a; return out;
  };
  // a station inside a shadow or funnel: take the rule's effect off its reading, then Valley's terrain effect
  P.strip = function (k, u, v) {
    let f = 1; if (this.active && this.hit[k]) { const e = this.effect(k); if (e.lift > .5) k = this.cellOf(e.at[0], e.at[1]); f = (1 + e.shadow * (e.keep - 1)) * (1 + e.funnel * (e.gain - 1)); }
    const on = this.active; this.active = false; const r = V.prototype.strip.call(this, k, u / f, v / f); this.active = on; return r;
  };
  P.run = function (obs, near) {
    this.active = false; const seen = {};
    if (this.o.useRules) for (const z of this.zones) {        // the open-river wind, as Valley estimates it
      const [lat, lon] = z.r.open, id = lat + "," + lon; let w = seen[id];
      if (!w) { const r = this.sample(V.prototype.run.call(this, obs, { lat, lon }), lat, lon), s = Math.hypot(r.u, r.v) || 1e-6; w = seen[id] = { s, e: r.u / s, n: r.v / s, dir: (Math.atan2(-r.u, -r.v) / D2R + 360) % 360 }; }
      z.ref = w;
    }
    this.active = this.o.useRules && this.zones.length > 0;
    const mark = this.mark = new Float32Array(this.N), F = V.prototype.run.call(this, obs, near);   // mark: where a rule acted, for the tap popup
    this.mark = null; this.active = false; F.mark = mark; return F;
  };
  P.describe = function (F, lat, lon) {
    const m = F.mark ? F.mark[this.cellOf(lat, lon)] : 0;
    return m > .4 ? "local knowledge: wind shadow, with gusts reaching the water as cat's-paws" : m < -.3 ? "local knowledge: wind funnels out here" : V.prototype.describe.call(this, F, lat, lon);
  };
  g.FlowModelLocal = { Model, DEFAULTS };
})(typeof window !== "undefined" ? window : globalThis);

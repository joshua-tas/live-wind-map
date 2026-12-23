/* Test bench for flow-model-own.js (JavaScriptCore, run from the repo root). Loaded by own-model-refit.js; also usable alone:
     jsc scripts/own-model-lab.js -- OBS.json      (OBS.json from own-model-data.py)
   Hides each station in turn (with any twin within 1 km) and predicts it from the others. */
if (typeof atob === "undefined") globalThis.atob = (s) => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", r = []; let b = 0, n = 0; for (const c of s) { const v = A.indexOf(c); if (v < 0) break; b = (b << 6 | v) & 0xffffff; n += 6; if (n >= 8) { n -= 8; r.push(String.fromCharCode(b >> n & 255)); } } return r.join(""); };
load("flow-model-own.js");
const D = Math.PI / 180, T = JSON.parse(readFile("data/terrain-derwent-own.json")), CFG = JSON.parse(readFile("config/site.json"));
const LAB = {};
(function () {
  const km = LAB.km = (a, b) => Math.hypot((a.lon - b.lon) * 111.32 * Math.cos(a.lat * D), (a.lat - b.lat) * 111.32);
  LAB.day = (m) => new Date((m + 600) * 60000).toISOString().slice(0, 10);          // local standard day
  LAB.read = (file) => JSON.parse(readFile(file));
  // whole network every `step` minutes, nearest reading within 20 min (what the page's history bar does)
  LAB.snaps = (O, step) => {
    const G = new Map();
    for (const n in O.r) { const [lat, lon, elev] = O.st[n], best = new Map(); for (const [t, kn, dir] of O.r[n]) { const k = Math.round(t / step) * step, d = Math.abs(t - k); if (d <= 20 && (!best.has(k) || d < best.get(k)[0])) best.set(k, [d, kn, dir]); } for (const [k, v] of best) { if (!G.has(k)) G.set(k, []); G.get(k).push({ name: n, lat, lon, elev: elev == null ? undefined : elev, kn: v[1], dir: v[2] }); } }
    return [...G].sort((a, b) => a[0] - b[0]).filter((x) => x[1].length >= 6).map(([t, obs]) => ({ t, day: LAB.day(t), obs }));
  };
  LAB.angle = (r, dir) => { let d = Math.abs((Math.atan2(-r.u, -r.v) / D - dir + 720) % 360); return d > 180 ? 360 - d : d; };
  const mk = () => [0, 0, 0, 0, 0, 0];
  LAB.add = (box, key, r, s) => { const a = box[key] = box[key] || mk(), e = (r.spd != null ? r.spd : Math.hypot(r.u, r.v)) - s.kn; a[0]++; a[1] += e * e; a[2] += Math.abs(e); a[3] += e; if (s.kn >= 3) { a[4]++; a[5] += LAB.angle(r, s.dir); } };
  LAB.sum = (box, keys) => { const t = mk(); for (const k of keys || Object.keys(box)) (box[k] || []).forEach((v, i) => t[i] += v); return LAB.stat(t); };
  LAB.stat = (t) => ({ n: t[0], rmse: Math.sqrt(t[1] / t[0]), mae: t[2] / t[0], bias: t[3] / t[0], dir: t[5] / Math.max(1, t[4]) });
  LAB.J = (s) => s.rmse + s.dir / 30;
  LAB.line = (s) => `n ${String(s.n).padStart(5)}  RMSE ${s.rmse.toFixed(2)}  MAE ${s.mae.toFixed(2)}  bias ${(s.bias < 0 ? "" : "+") + s.bias.toFixed(2)}  dir ${s.dir.toFixed(1)}`;
  const vec = (o) => [-o.kn * Math.sin(o.dir * D), -o.kn * Math.cos(o.dir * D)];
  LAB.idw = (o, s) => { let w = 0, u = 0, v = 0; for (const p of o) { const q = 1 / (km(s, p) ** 2 + .01), [a, b] = vec(p); w += q; u += q * a; v += q * b; } return { u: u / w, v: v / w }; };
  LAB.idws = (o, s) => { const r = LAB.idw(o, s); let w = 0, k = 0; for (const p of o) { const q = 1 / (km(s, p) ** 2 + .01); w += q; k += q * p.kn; } r.spd = k / w; return r; };   // fairer: speed averaged as speed
  LAB.nearest = (o, s) => { let b = null, d = 1e9; for (const p of o) { const q = km(s, p); if (q < d && !(p.elev > 500)) { d = q; b = p; } } const [u, v] = vec(b); return { u, v }; };
  LAB.model = (M) => (o, s) => M.sample(M.run(o, s), s.lat, s.lon);
  // hide-one-station test. Returns sums per day, per station and for the summit
  const box = { inside: (p) => p.lat <= T.n && p.lat >= T.s && p.lon >= T.w && p.lon <= T.e };
  LAB.loo = (snaps, pred) => { const out = { days: {}, st: {}, top: {} };
    for (const { day, obs } of snaps) for (const s of obs) { if (!box.inside(s)) continue; const o = obs.filter((p) => p !== s && km(p, s) > 1); if (o.length < 3) continue; const r = pred(o, s); if (!r) continue; if (s.elev > 500) { LAB.add(out.top, day, r, s); continue; } LAB.add(out.days, day, r, s); LAB.add(out.st, s.name, r, s); }
    return out; };
  // learnt siting: per station and wind octant, log(measured / predicted from the others), shrunk to zero when there are few readings
  LAB.learnSite = (snaps, opts, shrink, rounds) => { let site = {};
    for (let q = 0; q < rounds; q++) { const M = new FlowModelOwn.Model(T, Object.assign({}, opts, { site })), P = LAB.model(M), A = {};
      for (const { obs } of snaps) for (const s of obs) { if (!box.inside(s) || s.elev > 500 || s.kn < 1) continue; const o = obs.filter((p) => p !== s && km(p, s) > 1), r = P(o, s); if (!r || r.spd < 1) continue;
        // weighted by speed, so a 2 kn puff does not count like a 20 kn wind; spread over the two nearest octants
        const x = s.dir / 45, i = Math.floor(x) % 8, f = x - Math.floor(x), a = A[s.name] = A[s.name] || { w: new Array(8).fill(0), p: new Array(8).fill(0), m: new Array(8).fill(0) };
        for (const [j, w] of [[i, 1 - f], [(i + 1) % 8, f]]) { a.w[j] += w; a.m[j] += w * s.kn; a.p[j] += w * r.spd; } }
      const next = {}; for (const n in A) { const a = A[n], W = a.w.reduce((x, y) => x + y), all = Math.log(a.m.reduce((x, y) => x + y) / a.p.reduce((x, y) => x + y)) * W / (W + shrink);
        next[n] = a.w.map((w, j) => { const l = w > 0 && a.p[j] > 0 ? Math.log(a.m[j] / a.p[j]) : 0; return +Math.max(-.7, Math.min(.7, (w * l + shrink * all) / (w + shrink))).toFixed(3); }); }
      site = next; }
    return site; };

  // ---------- look-ahead ----------
  LAB.agoOf = (snaps) => { const G = new Map(snaps.map((x) => [x.t, x])); return (x) => { const y = G.get(x.t - 60); return y ? y.obs : []; }; };
  const ridge = (X, y, lam) => { const n = X[0].length, A = Array.from({ length: n }, () => new Array(n + 1).fill(0)), sd = new Array(n).fill(0);   // least squares pulled towards "no change"
    X.forEach((r) => r.forEach((v, i) => sd[i] += v * v / X.length));
    X.forEach((r, m) => { for (let i = 0; i < n; i++) if (r[i]) { for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j]; A[i][n] += r[i] * y[m]; } });
    for (let i = 0; i < n; i++) A[i][i] += lam * X.length * sd[i] + 1e-9;
    for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; [A[c], A[p]] = [A[p], A[c]]; for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let q = c; q <= n; q++) A[r][q] -= f * A[c][q]; } }
    return A.map((r, i) => +(r[n] / r[i]).toFixed(4)); };
  const M0 = new FlowModelOwn.Model(T, {});
  // train/test pairs: clues at t, measured wind at t + h
  LAB.pairs = (snaps, h) => { const G = new Map(snaps.map((x) => [x.t, x])), ago = LAB.agoOf(snaps), out = []; for (const x of snaps) { const y = G.get(x.t + h * 60); if (!y) continue; const to = new Map(y.obs.map((s) => [s.name, s])); for (const c of M0.clues(x.obs, ago(x), x.t, h)) { const s = to.get(c.s.name); if (s) out.push({ day: x.day, c, s, high: c.s.elev > 500 }); } } return out; };
  LAB.fitAhead = (pairs, lam, off) => { const X = [], y = [], K = [], z = [], zero = (r, o) => o ? r.map((v, i) => o.includes(i) ? 0 : v) : r; off = off || {};
    for (const { c, s, high } of pairs) { if (high) continue; X.push(zero(c.u, off.d), zero(c.v, off.d)); y.push(-s.kn * Math.sin(s.dir * D) - c.z[0], -s.kn * Math.cos(s.dir * D) - c.z[1]); K.push(zero(c.k, off.k)); z.push(s.kn - c.z[2]); }
    return { d: ridge(X, y, lam), k: ridge(K, z, lam) }; };
  LAB.scoreAhead = (pairs, W) => { const dot = (a, b) => a.reduce((t, x, i) => t + x * (b[i] || 0), 0), m = {}, p = {}; for (const { day, c, s, high } of pairs) { if (high) continue; LAB.add(p, day, { u: c.z[0], v: c.z[1], spd: c.z[2] }, s); if (W) LAB.add(m, day, { u: c.z[0] + dot(W.d, c.u), v: c.z[1] + dot(W.d, c.v), spd: Math.max(0, c.z[2] + dot(W.k, c.k)) }, s); } return { model: m, persist: p }; };

  // ---------- weather on top of the look-ahead: what it adds to the part the wind readings leave unexplained ----------
  LAB.wxPairs = (snaps, wx, h, W, every) => { const M = new FlowModelOwn.Model(T, {}), G = new Map(snaps.map((x) => [x.t, x])), ago = LAB.agoOf(snaps), out = [], dot = (a, b) => a.reduce((t, x, i) => t + x * (b[i] || 0), 0), seen = {};
    for (const n in wx.st) seen[n] = new Map(wx.st[n].h.map((r) => [r[0], r])); const ix = { st: {}, sst: wx.sst, tide: wx.tide };
    for (let i = 0; i < snaps.length; i += every || 1) { const x = snaps[i], y = G.get(x.t + h * 60); if (!y) continue; for (const n in seen) { const a = []; for (let t = x.t - 240; t <= x.t; t += 30) if (seen[n].has(t)) a.push(seen[n].get(t)); ix.st[n] = { lat: wx.st[n].lat, lon: wx.st[n].lon, h: a }; } if (!Object.values(ix.st).filter((s) => s.h.length > 3).length) continue;
      const r = M.wxNow(x.obs, ix, x.t, h); if (!r) continue; const to = new Map(y.obs.map((s) => [s.name, s]));
      for (const c of M.clues(x.obs, ago(x), x.t, h)) { const s = to.get(c.s.name); if (s && !(c.s.elev > 500)) out.push({ day: x.day, s, r, b: [c.z[0] + dot(W.d, c.u), c.z[1] + dot(W.d, c.v), Math.max(0, c.z[2] + dot(W.k, c.k))] }); } } return out; };
  LAB.fitWx = (P, use, lam) => { if (!P.length || !use.length) return null; const { tag, ktag } = P[0].r, z = (r, t) => r.map((v, i) => use.includes(t[i]) ? v : 0), X = [], y = [], K = [], q = [];
    for (const { s, r, b } of P) { X.push(z(r.u, tag), z(r.v, tag)); y.push(-s.kn * Math.sin(s.dir * D) - b[0], -s.kn * Math.cos(s.dir * D) - b[1]); K.push(z(r.k, ktag)); q.push(s.kn - b[2]); } return { d: ridge(X, y, lam), k: ridge(K, q, lam) }; };
  LAB.scoreWx = (P, w, box) => { const dot = (a, b) => a.reduce((t, x, i) => t + x * (b[i] || 0), 0), o = box || {}, c = (v) => Math.max(-12, Math.min(12, v)); for (const { day, s, r, b } of P) LAB.add(o, day, w ? { u: b[0] + c(dot(w.d, r.u)), v: b[1] + c(dot(w.d, r.v)), spd: Math.max(0, b[2] + c(dot(w.k, r.k))) } : { u: b[0], v: b[1], spd: b[2] }, s); return o; };
})();

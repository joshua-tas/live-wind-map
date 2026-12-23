/* Leave-one-out test of the Hobart wind-flow models on data/recent.json (last 7 days, half-hourly).
   Runs the same files the browser runs. macOS: from the repo root,
   /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc scripts/validate-flow.js            */
if (typeof atob === "undefined") globalThis.atob = (s) => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; let r = [], b = 0, n = 0; for (const c of s) { const v = A.indexOf(c); if (v < 0) break; b = (b << 6 | v) & 0xffffff; n += 6; if (n >= 8) { n -= 8; r.push(String.fromCharCode(b >> n & 255)); } } return r.join(""); };
load("flow-model.js"); try { load("flow-model-opus.js"); } catch (e) { print("no opus model: " + e); }
const cfg = JSON.parse(readFile("config/site.json")), hist = JSON.parse(readFile("data/recent.json"));
const T1 = JSON.parse(readFile("data/terrain-hobart.json")), T2 = JSON.parse(readFile("data/terrain-derwent-fine.json"));
const pos = {}; (function walk(o) { if (o && typeof o === "object") { if (o.name && o.lat != null && o.lon != null && !pos[o.name]) pos[o.name] = o; for (const k in o) walk(o[k]); } })(cfg);
const elev = (n) => { const m = /\((\d+) m\)/.exec(n); return m ? +m[1] : undefined; }, D = Math.PI / 180;
const names = Object.keys(hist.s).filter((n) => pos[n] && pos[n].lat > T1.s - .6 && pos[n].lat < T1.n + .6 && pos[n].lon > T1.w - .7 && pos[n].lon < T1.e + .7);
let t1 = Math.floor(Date.parse(hist.updated) / 60000), t0 = 1e12; for (const n of names) if (hist.s[n].length) t0 = Math.min(t0, hist.s[n][0][0]);
t0 = Math.max(t0, t1 - 7 * 1440);
const snaps = [];
for (let t = Math.ceil(t0 / 30) * 30; t <= t1; t += 30) {
  const obs = [];
  for (const n of names) { let b = null, bd = 21; for (const r of hist.s[n]) { const d = Math.abs(r[0] - t); if (d < bd) { bd = d; b = r; } }
    if (b && b[1] != null && b[2] != null) obs.push({ name: n, lat: pos[n].lat, lon: pos[n].lon, kn: b[1], dir: b[2], elev: elev(n) }); }
  if (obs.length >= 4) snaps.push(obs);
}
const inT = (T) => (s) => s.lat <= T.n && s.lat >= T.s && s.lon >= T.w && s.lon <= T.e;
const idw = (obs, s) => { let w = 0, u = 0, v = 0; for (const o of obs) { const dx = (o.lon - s.lon) * 111.32 * Math.cos(s.lat * D), dy = (o.lat - s.lat) * 111.32, q = 1 / (dx * dx + dy * dy + 0.01); w += q; u -= q * o.kn * Math.sin(o.dir * D); v -= q * o.kn * Math.cos(o.dir * D); } return { u: u / w, v: v / w }; };
function score(label, pred, inside, step, from) {
  const by = {}, all = { n: 0, se: 0, ae: 0, b: 0, nd: 0, de: 0 }, kun = { n: 0, se: 0, ae: 0, b: 0, nd: 0, de: 0 };
  for (let i = from || 0; i < snaps.length; i += step || 1) for (const s of snaps[i]) { if (!inside(s)) continue;
    const r = pred(snaps[i].filter((o) => o !== s), s); if (!r) continue;
    const e = Math.hypot(r.u, r.v) - s.kn, a = by[s.name] = by[s.name] || { n: 0, se: 0, ae: 0, b: 0, nd: 0, de: 0 };
    let dd = Math.abs((Math.atan2(-r.u, -r.v) / D - s.dir + 720) % 360); if (dd > 180) dd = 360 - dd;
    for (const x of [a, /Kunanyi/.test(s.name) ? kun : all]) { x.n++; x.se += e * e; x.ae += Math.abs(e); x.b += e; if (s.kn >= 3) { x.nd++; x.de += dd; } } }
  const f = (x) => `n ${x.n} RMSE ${Math.sqrt(x.se / x.n).toFixed(2)} MAE ${(x.ae / x.n).toFixed(2)} bias ${(x.b / x.n).toFixed(2)} dirMAE ${(x.de / x.nd).toFixed(1)}`;
  return { rmse: Math.sqrt(all.se / all.n), dir: all.de / all.nd, text: label.padEnd(26) + f(all), detail: Object.keys(by).map((k) => "    " + k.slice(0, 26).padEnd(28) + f(by[k])).join("\n") };
}
const viaModel = (m) => (o, s) => m.sample(m.run(o, s), s.lat, s.lon);
/* usage: jsc scripts/validate-flow.js -- [idw|sonnet|opus] [own]   (own = Sonnet's wider station set) ; run them side by side */
if (typeof LIB === "undefined") {
  const a = typeof arguments !== "undefined" ? arguments : [], which = a[0] || "opus", inside = inT(a[1] === "own" ? T1 : T2);
  const pred = which === "idw" ? idw : viaModel(which === "sonnet" ? new FlowModel.Model(T1) : new FlowModelOpus.Model(T2)), r = score(which, pred, inside);
  print(`${snaps.length} snapshots\n${r.text}\n${r.detail}`);
}

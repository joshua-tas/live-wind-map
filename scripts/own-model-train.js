/* Train the shared Derwent look-ahead (Valley and Ridgeline) on a year of hourly readings, one horizon per run, from the repo root:
     jsc scripts/own-model-train.js -- YEAR.json HOURS [TREES] [cv|exam] [nowx]        YEAR.json from own-model-year-pack.py
   exam: learns from days 1-20 and 30-31 of every month, judged on days 22-28 of every month (never used to choose anything). cv: for choosing settings, inside the learning days only.
   Prints a report, then "WEIGHTS {json}" for data/ahead-derwent.json (own-model-train.py puts the three together). */
load("scripts/own-model-lab.js");
const O = LAB.read(arguments[0]), h = +arguments[1], NT = +(arguments[2] || 280), mode = arguments[3] || "exam", noWx = arguments[4] === "nowx", S = LAB.snaps(O, 60), M = new FlowModelOwn.Model(T, {}), cur = JSON.parse(readFile(arguments[5] || CFG.flowOwn.trained))[h];      // the weights now live
const dom = (d) => +d.slice(8), season = (d) => ["summer", "autumn", "winter", "spring"][Math.floor((+d.slice(5, 7) % 12) / 3)], learn = (d) => dom(d) < 21 || dom(d) > 29, fold = (d) => Math.floor(Date.parse(d) / 6048e5) % 4;
const isT = (d) => learn(d) && (mode === "exam" || fold(d) !== 0), isV = (d) => mode === "exam" ? dom(d) >= 22 && dom(d) <= 28 : learn(d) && fold(d) === 0;
let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, dot = (a, b) => a.reduce((t, x, i) => t + x * (b[i] || 0), 0);
const W = LAB.fitAhead(LAB.pairs(S, h).filter((p) => isT(p.day)), .01, { d: [18, 19, 20], k: [12, 13, 14] });       // straight-line part, with a daily rhythm that shifts through the year
const walk = (T, r) => { let t = 0; for (let q of T) { while (typeof q !== "number") q = r[q[0]] < q[1] ? q[2] : q[3]; t += q; } return t; };
// ---------- one row of clues per station and hour ----------
const G = new Map(S.map((x) => [x.t, x])), ago = LAB.agoOf(S), seen = {}, F = [], Y = [[], [], []], B = [], NOW = [], day = [], to = [], hot = [];
for (const n in O.wx.st) seen[n] = new Map(O.wx.st[n].h.map((r) => [r[0], r]));
LAB.wxAt = (t) => { const ix = { st: {}, sst: O.wx.sst, tide: O.wx.tide }; for (const n in seen) { const a = []; for (let q = t - 180; q <= t; q += 60) if (seen[n].has(q)) a.push(seen[n].get(q)); if (a.length) ix.st[n] = { lat: O.wx.st[n].lat, lon: O.wx.st[n].lon, h: a }; } return ix; };
for (const x of S) { const y = G.get(x.t + h * 60); if (!y || !(isT(x.day) || isV(x.day))) continue;
  const w = noWx || (isT(x.day) && rnd() < .1) ? null : M.weather(LAB.wxAt(x.t), x.t, h);                 // a tenth of the hours without weather, so it copes when BOM is down
  const old = new Map((G.get(x.t - 180) || { obs: [] }).obs.map((s) => [s.name, s])), next = new Map(y.obs.map((s) => [s.name, s]));
  for (const c of M.clues(x.obs, ago(x), x.t, h)) { const s = next.get(c.s.name); if (!s || c.s.elev > 500) continue; const b = [c.z[0] + dot(W.d, c.u), c.z[1] + dot(W.d, c.v), Math.max(0, c.z[2] + dot(W.k, c.k))];
    F.push(M.treeRow(c, b, w, old.get(c.s.name)));
    if (isV(x.day)) { const l = [c.z[0] + dot(cur.d, c.u), c.z[1] + dot(cur.d, c.v), Math.max(0, c.z[2] + dot(cur.k, c.k))], q = M.treeRow(c, l, w, old.get(c.s.name)); NOW.push(l.map((v, i) => v + (cur.t ? walk(cur.t[i], q) : 0))); } else NOW.push(null); [-s.kn * Math.sin(s.dir * D), -s.kn * Math.cos(s.dir * D), s.kn].forEach((v, i) => Y[i].push(v - b[i])); B.push(b); day.push(x.day); to.push(s); hot.push(c); } }
// ---------- small trees, each one correcting what the ones before got wrong ----------
const n = F.length, nf = F[0].length, NB = 32, X = [], E = [], use = day.map(isT), DEEP = 4, RATE = .06, LEAF = 400, HOLD = 200, tr = [];
for (let f = 0; f < nf; f++) { const v = []; for (let i = 0; i < n; i += Math.ceil(n / 5000)) v.push(F[i][f]); v.sort((a, b) => a - b); const e = []; for (let q = 1; q < NB; q++) { const z = +v[Math.floor(q * v.length / NB)].toPrecision(5); if (!e.length || z > e[e.length - 1]) e.push(z); } const c = new Uint8Array(n); for (let i = 0; i < n; i++) { let k = 0; while (k < e.length && F[i][f] >= e[k]) k++; c[i] = k; } E.push(e); X.push(c); }
for (let i = 0; i < n; i++) if (use[i]) tr.push(i);
const P = [0, 1, 2].map(() => new Float64Array(n)), trees = [[], [], []];
const row = (name, f) => { const o = {}; for (let i = 0; i < n; i++) if (isV(day[i])) { const r = f(i); LAB.add(o, day[i], { u: r[0], v: r[1], spd: Math.max(0, r[2]) }, to[i]); } print(`+${h}h ${name.padEnd(30)}` + LAB.line(LAB.sum(o)) + "  " + ["summer", "autumn", "winter", "spring"].map((s) => s + " " + LAB.sum(o, Object.keys(o).filter((d) => season(d) === s)).rmse.toFixed(2)).join(" ")); return o; };
const full = (i) => [0, 1, 2].map((c) => B[i][c] + P[c][i]);
print(`+${h}h ${mode}: ${new Set(day.filter((d) => isT(d))).size} days to learn from, ${new Set(day.filter((d) => isV(d))).size} unseen days`);
const still = row("no change (persistence)", (i) => hot[i].z), live = row("live now", (i) => NOW[i]); row("year, straight-line part", (i) => B[i]);
for (let k = 1; k <= NT; k++) { for (let c = 0; c < 3; c++) { const y = Y[c], p = P[c], pick = tr.filter(() => rnd() < .35), fs = E.map((_, f) => f).filter(() => rnd() < .5);
    const grow = (ix, d) => { let g = 0; for (const i of ix) g += y[i] - p[i]; const leaf = () => +(RATE * g / (ix.length + HOLD)).toFixed(3); if (d === DEEP || ix.length < 2 * LEAF) return leaf();
      let bg = 1e-6, bf = -1, bk = 0; const base = g * g / (ix.length + HOLD), hs = new Float64Array(NB), hn = new Float64Array(NB);
      for (const f of fs) { hs.fill(0); hn.fill(0); const q = X[f]; for (const i of ix) { hs[q[i]] += y[i] - p[i]; hn[q[i]]++; } let a = 0, m = 0; for (let b = 0; b < E[f].length; b++) { a += hs[b]; m += hn[b]; if (m < LEAF || ix.length - m < LEAF) continue; const z = a * a / (m + HOLD) + (g - a) ** 2 / (ix.length - m + HOLD) - base; if (z > bg) { bg = z; bf = f; bk = b; } } }
      if (bf < 0) return leaf(); const lo = [], hi = []; for (const i of ix) (X[bf][i] <= bk ? lo : hi).push(i); return [bf, E[bf][bk], grow(lo, d + 1), grow(hi, d + 1)]; };
    const t = grow(pick, 0); trees[c].push(t); for (let i = 0; i < n; i++) { let q = t; const r = F[i]; while (typeof q !== "number") q = r[q[0]] < q[1] ? q[2] : q[3]; p[i] += q; } }
  if (mode === "cv" && k % 40 === 0) row("trees " + k, full); }
if (mode === "exam") { const new_ = row(noWx ? "year + trees, no BOM weather" : "year + trees + BOM weather", full), ds = Object.keys(new_).filter((d) => live[d]);
  for (const [nm, o] of [["live now", live], ["persistence", still]]) { let w = 0; for (let i = 0; i < 1000; i++) { const q = ds.map(() => ds[Math.floor(rnd() * ds.length)]); if (LAB.sum(new_, q).rmse < LAB.sum(o, q).rmse) w++; } print(`+${h}h better than ${nm} in ${(w / 10).toFixed(1)}% of day resamples`); }
  const by = {}; for (let i = 0; i < n; i++) if (isV(day[i])) [["no change", hot[i].z], ["live now", NOW[i]], ["new", full(i)]].forEach(([k, r]) => LAB.add(by[to[i].name] = by[to[i].name] || {}, k, { u: r[0], v: r[1], spd: Math.max(0, r[2]) }, to[i]));
  for (const s in by) print(`+${h}h   ${s.padEnd(32)}` + Object.keys(by[s]).map((k) => `${k} ${LAB.stat(by[s][k]).rmse.toFixed(2)}`).join("  "));
  print("WEIGHTS " + JSON.stringify(Object.assign(W, { t: trees }))); }

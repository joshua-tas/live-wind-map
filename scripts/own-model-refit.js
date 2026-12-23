/* Re-fit and exam for the look-ahead in flow-model-own.js, drawn on the original Opus map. Called by own-model-refit.py:  jsc scripts/own-model-refit.js -- OBS.json MIN_DAYS
   Everything is chosen on the older days and judged on the newest third (at most 30 days). Prints a report, then one line "RESULT {json}". */
load("scripts/own-model-lab.js"); load("flow-model-opus.js");
const O = LAB.read(arguments[0]), MIN = +arguments[1] || 21, cur = (CFG.flowOwn && CFG.flowOwn.options) || {}, S = LAB.snaps(O, 30), cnt = {};
S.forEach((x) => cnt[x.day] = (cnt[x.day] || 0) + 1);
const days = Object.keys(cnt).filter((d) => cnt[d] >= 14).sort(), nx = Math.min(30, Math.max(1, Math.round(days.length / 3))), old = days.slice(0, -nx), exam = days.slice(-nx), enough = days.length >= MIN;
const OLD = S.filter((x) => old.includes(x.day)), NEW = S.filter((x) => exam.includes(x.day)), low = (o) => o.filter((p) => !(p.elev > 500));
const thin = (a, n) => { let q = Math.max(1, Math.round(a.length / n)); while (q > 1 && [2, 3].some((f) => q % f === 0)) q++; return a.filter((_, i) => i % q === 0); };   // every hour of the day stays in
print(`${days.length} usable days: chosen on ${old[0]} to ${old[old.length - 1]}, judged on ${exam[0]} to ${exam[exam.length - 1]}`); if (!enough) print(`under ${MIN} days: settings are reported, not changed`);
const M = (o) => LAB.model(new FlowModelOwn.Model(T, o)), row = (n, s) => print("   " + n.padEnd(34) + LAB.line(s)), res = { config: null, why: {} };
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const wins = (a, b) => { let w = 0; for (let i = 0; i < 1000; i++) { const p = exam.map(() => exam[Math.floor(rnd() * exam.length)]); if (LAB.sum(a, p).rmse < LAB.sum(b, p).rmse) w++; } return w / 10; };   // % of day resamples in which a beats b
const verdict = (a, b) => { const x = LAB.sum(a, exam), y = LAB.sum(b, exam), no = [], w = wins(a, b); if (y.rmse - x.rmse < 0.1) no.push(`gain ${(y.rmse - x.rmse).toFixed(2)} kn, needs 0.10`); if (w < 90) no.push(`better in ${w.toFixed(0)}% of resamples, needs 90%`); if (x.dir > y.dir + 2) no.push("direction worse"); return no; };

const orig = new FlowModelOpus.Model(JSON.parse(readFile(CFG.flowOpus.terrain)), CFG.flowOpus.options), own = new FlowModelOwn.Model(T, cur);   // the map on the page, and this file's own map as a yardstick
const LATE = thin(NEW, 160);        // the map tests are the slow part: spread evenly over the exam days, every hour of the day
print("\nNOW (hidden station, unseen days, stations inside the page's map)");
{ const on = (p) => (o, s) => orig.inside(s.lat, s.lon) ? p(o, s) : null; row("inverse distance", LAB.sum(LAB.loo(LATE, on((o, s) => LAB.idws(low(o), s))).days)); row("original Opus map (on the page)", LAB.sum(LAB.loo(LATE, on(LAB.model(orig))).days)); row("own map (yardstick, not shown)", LAB.sum(LAB.loo(LATE, on(LAB.model(own))).days)); }

print("\nLOOK-AHEAD (at the stations, unseen days)"); const ahead = Object.assign({}, cur.ahead); let changed = false;
const recent = OLD.filter((x) => old.slice(-60).includes(x.day));        // the daily sea-breeze rhythm moves with the season: learn it from the last 60 older days
for (const h of [1, 2, 3]) { const W = LAB.fitAhead(LAB.pairs(recent, h), .1), P = LAB.pairs(NEW, h), a = LAB.scoreAhead(P, W), have = cur.ahead && cur.ahead[h], c = have ? LAB.scoreAhead(P, have).model : a.persist;
  row(`+${h} h persistence`, LAB.sum(a.persist)); if (have) row(`+${h} h current`, LAB.sum(c)); row(`+${h} h new fit`, LAB.sum(a.model)); const no = verdict(a.model, c); if (have && !enough) no.unshift(`only ${days.length} days`);
  if (!no.length) { ahead[h] = W; changed = true; } res.why["ahead" + h] = no.length ? "KEEP: " + no.join("; ") : "CHANGE"; print(`   -> +${h} h ${res.why["ahead" + h]}; skill against persistence ${(100 * (1 - LAB.sum(no.length ? c : a.model).rmse / LAB.sum(a.persist).rmse)).toFixed(0)}%, better in ${wins(no.length ? c : a.model, a.persist).toFixed(0)}% of resamples`); }
const fin = Object.assign({}, cur, { ahead });

print("\nLOOK-AHEAD MAP (hidden station: its place is predicted h hours ahead from the other stations only)");
{ const next = FlowModelOwn.predictor(fin), ago = LAB.agoOf(NEW), G = new Map(NEW.map((x) => [x.t, x]));
  for (const h of [1, 2, 3]) { const box = { idw: {}, still: {}, page: {}, own: {} }; for (const x of LATE) { const y = G.get(x.t + h * 60); if (!y) continue; const was = ago(x); for (const s of y.obs) { if (!orig.inside(s.lat, s.lon) || s.elev > 500) continue; const far = (p) => LAB.km(p, s) > 1, o = x.obs.filter(far), f = fin.ahead[h] && next(o, was.filter(far), x.t, h), put = (n, m, q) => LAB.add(box[n], x.day, m.sample(m.run(q, s), s.lat, s.lon), s);
      if (f) { put("page", orig, f); put("own", own, f); } put("still", orig, o); LAB.add(box.idw, x.day, LAB.idws(low(o), s), s); } }
    row(`+${h} h inverse distance, held still`, LAB.sum(box.idw)); row(`+${h} h original map, held still`, LAB.sum(box.still)); if (Object.keys(box.page).length) { row(`+${h} h original map, looked ahead`, LAB.sum(box.page)); row(`+${h} h own map, looked ahead`, LAB.sum(box.own)); } } }

print("\nSAFETY (same wind at every station, 4 speeds, 8 directions, day and night)");   // judges what this script changes: the expected readings. The map's own peaks belong to the original model
{ const next = FlowModelOwn.predictor(fin), full = S.reduce((a, b) => b.obs.length > a.obs.length ? b : a).obs; let bad = 0, wild = 0, peak = 0, base = 0;
  for (const kn of [0, 5, 25, 45]) for (let d = 0; d < 360; d += 45) { const o = full.map((s) => Object.assign({}, s, { kn, dir: d })); if (kn) for (const v of orig.run(o).spd) base = Math.max(base, v / kn);
    for (const h of [1, 2, 3]) { if (!fin.ahead[h]) continue; for (const t of [S[0].t, S[0].t + 720]) { const f = next(o, o, t, h), top = Math.max(...f.map((s) => s.kn)); if (f.some((s) => !(s.kn >= 0) || !isFinite(s.dir) || s.kn > 1.25 * kn + 5)) wild++; if (t === S[0].t) for (const v of orig.run(f).spd) if (!(v >= 0)) bad++; else if (top >= 3) peak = Math.max(peak, v / top); } } }
  res.safe = !bad && !wild; print(`   invalid cells ${bad}, expected readings out of bounds ${wild} -> ${res.safe ? "ok" : "FAIL"}   (hilltop peak of the original map: ${base.toFixed(2)} x now, ${peak.toFixed(2)} x looking ahead)`); }
if (changed && res.safe) res.config = fin; print("RESULT " + JSON.stringify(res));

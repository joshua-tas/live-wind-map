/* Re-fit and exam for flow-model-own.js. Called by own-model-refit.py:  jsc scripts/own-model-refit.js -- OBS.json MIN_DAYS
   Everything is chosen on the older days and judged on the newest third (at most 30 days). Prints a report, then one line "RESULT {json}". */
load("scripts/own-model-lab.js"); load("flow-model-opus.js");
const O = LAB.read(arguments[0]), MIN = +arguments[1] || 21, cur = (CFG.flowOwn && CFG.flowOwn.options) || {}, S = LAB.snaps(O, 30), cnt = {};
S.forEach((x) => cnt[x.day] = (cnt[x.day] || 0) + 1);
const days = Object.keys(cnt).filter((d) => cnt[d] >= 14).sort(), nx = Math.min(30, Math.max(1, Math.round(days.length / 3))), old = days.slice(0, -nx), exam = days.slice(-nx), enough = days.length >= MIN;
const OLD = S.filter((x) => old.includes(x.day)), NEW = S.filter((x) => exam.includes(x.day)), low = (o) => o.filter((p) => !(p.elev > 500));
const thin = (a, n) => { let q = Math.max(1, Math.round(a.length / n)); while (q > 1 && [2, 3].some((f) => q % f === 0)) q++; return a.filter((_, i) => i % q === 0); };   // every hour of the day stays in
print(`${days.length} usable days: chosen on ${old[0]} to ${old[old.length - 1]}, judged on ${exam[0]} to ${exam[exam.length - 1]}`); if (!enough) print(`under ${MIN} days: settings are reported, not changed`);
const orig = new FlowModelOpus.Model(JSON.parse(readFile(CFG.flowOpus.terrain)), CFG.flowOpus.options), LATE = thin(NEW, 160);   // the other Opus overlay; it shares the look-ahead
const M = (o) => LAB.model(new FlowModelOwn.Model(T, o)), row = (n, s) => print("   " + n.padEnd(34) + LAB.line(s)), res = { config: null, why: {} };
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const wins = (a, b) => { let w = 0; for (let i = 0; i < 1000; i++) { const p = exam.map(() => exam[Math.floor(rnd() * exam.length)]); if (LAB.sum(a, p).rmse < LAB.sum(b, p).rmse) w++; } return w / 10; };   // % of day resamples in which a beats b
const verdict = (a, b) => { const x = LAB.sum(a, exam), y = LAB.sum(b, exam), no = [], w = wins(a, b); if (y.rmse - x.rmse < 0.1) no.push(`gain ${(y.rmse - x.rmse).toFixed(2)} kn, needs 0.10`); if (w < 90) no.push(`better in ${w.toFixed(0)}% of resamples, needs 90%`); if (x.dir > y.dir + 2) no.push("direction worse"); return no; };

print("\nNOW-CAST (hidden station, unseen days)");
const I = LAB.loo(NEW, (o, s) => LAB.idws(low(o), s)), base = LAB.loo(NEW, M(cur));
row("inverse distance, vectors", LAB.sum(LAB.loo(NEW, (o, s) => LAB.idw(low(o), s)).days)); row("inverse distance, speed apart", LAB.sum(I.days)); row("nearest station", LAB.sum(LAB.loo(NEW, LAB.nearest).days)); row("this model, current settings", LAB.sum(base.days));
print("   better than inverse distance in " + wins(base.days, I.days).toFixed(0) + "% of day resamples"); row("older days, current settings", LAB.sum(LAB.loo(OLD, M(cur)).days)); row("older days, inverse distance", LAB.sum(LAB.loo(OLD, (o, s) => LAB.idws(low(o), s)).days));
print("   each station, unseen days"); for (const n in base.st) row("  " + n, LAB.stat(base.st[n])); row("  Kunanyi summit (apart)", LAB.sum(base.top));

// settings the stations can judge; hills, crests and valley turning are judgement and stay
const R = { La: [8, 100], Lc: [5, 60], Hs: [200, 3000], Hb: [300, 3000], nugS: [.05, 2], nugD: [.05, 2], aR: [0, .5], Lf: [1, 12] }, SE = thin(OLD, 400), ev = (o) => LAB.J(LAB.sum(LAB.loo(SE, M(o)).days));
let best = Object.assign({}, cur), sc = ev(best); for (const k in R) if (best[k] == null) best[k] = FlowModelOwn.DEF[k];
for (let q = 0; q < 6; q++) { let g = sc, w = null; const both = Object.assign({}, best); for (const k in R) { let b = sc - .005; for (const f of [.5, .75, 1.35, 2]) { const v = +Math.min(R[k][1], Math.max(R[k][0], best[k] * f)).toFixed(3); if (v === best[k]) continue; const c = Object.assign({}, best, { [k]: v }), j = ev(c); if (j < g) { g = j; w = c; } if (j < b) { b = j; both[k] = v; } } } const j = ev(both); if (j < g) { g = j; w = both; } if (g > sc - .01) break; sc = g; best = w; }
// siting: kept only if it helps on left-out blocks of the older days, before the exam sees it
const blocks = Array.from({ length: Math.min(6, old.length) }, (_, i, n) => old.filter((_, j) => j % Math.min(6, old.length) === i)), cv = {};
for (const b of blocks) Object.assign(cv, LAB.loo(thin(OLD.filter((x) => b.includes(x.day)), 200), M(Object.assign({}, best, { site: LAB.learnSite(thin(OLD.filter((x) => !b.includes(x.day)), 400), best, 80, 2) }))).days);
const plain = LAB.sum(LAB.loo(blocks.flatMap((b) => thin(OLD.filter((x) => b.includes(x.day)), 200)), M(best)).days), sited = LAB.sum(cv), useSite = plain.rmse - sited.rmse >= 0.05;
row("siting off, older days", plain); row("siting learnt on other days", sited); print("   siting corrections: " + (useSite ? "tried in the exam" : "no use yet (needs 0.05 kn)"));
const cand = Object.assign({}, best); if (useSite) cand.site = LAB.learnSite(thin(OLD, 600), best, 80, 2);
const diff = Object.keys(cand).filter((k) => k !== "ahead" && JSON.stringify(cand[k]) !== JSON.stringify(cur[k] != null ? cur[k] : FlowModelOwn.DEF[k])); let take = cur;
if (!diff.length) res.why.nowcast = "KEEP: nothing better on the older days"; else { const t = LAB.loo(NEW, M(cand)); row("candidate", LAB.sum(t.days)); print("   candidate changes: " + JSON.stringify(Object.fromEntries(diff.map((k) => [k, cand[k]])))); const no = verdict(t.days, base.days); if (!enough) no.unshift(`only ${days.length} days`); res.why.nowcast = no.length ? "KEEP: " + no.join("; ") : "CHANGE"; if (!no.length) take = cand; }
print("   -> " + res.why.nowcast);

print("\nLOOK-AHEAD (at the stations, unseen days)"); const ahead = Object.assign({}, cur.ahead); let changed = take !== cur;
const recent = OLD.filter((x) => old.slice(-60).includes(x.day));        // the daily sea-breeze rhythm moves with the season: learn it from the last 60 older days
for (const h of [1, 2, 3]) { const W = LAB.fitAhead(LAB.pairs(recent, h), .1), P = LAB.pairs(NEW, h), a = LAB.scoreAhead(P, W), have = cur.ahead && cur.ahead[h], c = have ? LAB.scoreAhead(P, have).model : a.persist;
  row(`+${h} h persistence`, LAB.sum(a.persist)); if (have) row(`+${h} h current`, LAB.sum(c)); row(`+${h} h new fit`, LAB.sum(a.model)); const no = verdict(a.model, c); if (have && !enough) no.unshift(`only ${days.length} days`);
  if (!no.length) { ahead[h] = W; changed = true; } res.why["ahead" + h] = no.length ? "KEEP: " + no.join("; ") : "CHANGE"; print(`   -> +${h} h ${res.why["ahead" + h]}; skill against persistence ${(100 * (1 - LAB.sum(no.length ? c : a.model).rmse / LAB.sum(a.persist).rmse)).toFixed(0)}%, better in ${wins(no.length ? c : a.model, a.persist).toFixed(0)}% of resamples`); }
const fin = Object.assign({}, take, { ahead });

print("\nLOOK-AHEAD MAP (hidden station: its place is predicted h hours ahead from the other stations only)");
{ const m = new FlowModelOwn.Model(T, fin), ago = LAB.agoOf(NEW), G = new Map(NEW.map((x) => [x.t, x]));
  for (const h of [1, 2, 3]) { const box = { a: {}, b: {}, c: {} }; for (const x of NEW) { const y = G.get(x.t + h * 60); if (!y) continue; const was = ago(x); for (const s of y.obs) { if (!m.inside(s.lat, s.lon) || s.elev > 500) continue; const o = x.obs.filter((p) => LAB.km(p, s) > 1), w = was.filter((p) => LAB.km(p, s) > 1), f = fin.ahead[h] && m.ahead(o, w, x.t, h); if (f) LAB.add(box.a, x.day, m.sample(m.run(f, s), s.lat, s.lon), s); LAB.add(box.b, x.day, m.sample(m.run(o, s), s.lat, s.lon), s); LAB.add(box.c, x.day, LAB.idws(low(o), s), s); } }
    row(`+${h} h inverse distance, held still`, LAB.sum(box.c)); row(`+${h} h this model, held still`, LAB.sum(box.b)); if (Object.keys(box.a).length) row(`+${h} h this model, looked ahead`, LAB.sum(box.a)); } }

print("\nBOTH OVERLAYS, same hidden stations (inside the smaller Opus 5.6 map)");
{ const own = new FlowModelOwn.Model(T, fin), next = FlowModelOwn.predictor(fin), ago = LAB.agoOf(NEW), G = new Map(NEW.map((x) => [x.t, x]));
  for (const h of [0, 1, 2, 3]) { const box = { idw: {}, page: {}, own: {} }; for (const x of LATE) { const y = G.get(x.t + h * 60); if (!y) continue; const was = ago(x); for (const s of y.obs) { if (!orig.inside(s.lat, s.lon) || s.elev > 500) continue; const far = (p) => LAB.km(p, s) > 1, o = x.obs.filter(far), f = !h ? o : fin.ahead[h] && next(o, was.filter(far), x.t, h), put = (n, m, q) => LAB.add(box[n], x.day, m.sample(m.run(q, s), s.lat, s.lon), s);
      if (f) { put("page", orig, f); put("own", own, f); }  LAB.add(box.idw, x.day, LAB.idws(low(o), s), s); } }
    row(`+${h} h inverse distance, held still`, LAB.sum(box.idw)); if (Object.keys(box.page).length) { row(`+${h} h Opus 5.6`, LAB.sum(box.page)); row(`+${h} h Ridgeline`, LAB.sum(box.own)); } } }

print("\nSAFETY of the expected readings (same wind at every station, 4 speeds, 8 directions, day and night)");   // judges what this script changes: the expected readings. The map's own peaks belong to the original model
{ const next = FlowModelOwn.predictor(fin), full = S.reduce((a, b) => b.obs.length > a.obs.length ? b : a).obs; let bad = 0, wild = 0, peak = 0, base = 0;
  for (const kn of [0, 5, 25, 45]) for (let d = 0; d < 360; d += 45) { const o = full.map((s) => Object.assign({}, s, { kn, dir: d })); if (kn) for (const v of orig.run(o).spd) base = Math.max(base, v / kn);
    for (const h of [1, 2, 3]) { if (!fin.ahead[h]) continue; for (const t of [S[0].t, S[0].t + 720]) { const f = next(o, o, t, h), top = Math.max(...f.map((s) => s.kn)); if (f.some((s) => !(s.kn >= 0) || !isFinite(s.dir) || s.kn > 1.25 * kn + 5)) wild++; if (t === S[0].t) for (const v of orig.run(f).spd) if (!(v >= 0)) bad++; else if (top >= 3) peak = Math.max(peak, v / top); } } }
  res.safe = !bad && !wild; print(`   invalid cells ${bad}, expected readings out of bounds ${wild} -> ${res.safe ? "ok" : "FAIL"}   (hilltop peak of the original map: ${base.toFixed(2)} x now, ${peak.toFixed(2)} x looking ahead)`); }
{ const m = new FlowModelOwn.Model(T, fin), full = S.reduce((a, b) => b.obs.length > a.obs.length ? b : a).obs; let bad = 0, max = 0; for (const kn of [5, 25]) for (let d = 0; d < 360; d += 45) { const F = m.run(full.map((s) => Object.assign({}, s, { kn, dir: d }))); for (const v of F.spd) if (!(v >= 0)) bad++; else max = Math.max(max, v / kn); } const ok = bad === 0 && max <= 2.01; res.safe = res.safe && ok; print(`   Ridgeline map: invalid cells ${bad}, highest speed ${max.toFixed(2)} x the input -> ${ok ? "ok" : "FAIL"}`); }
if (changed && res.safe) res.config = fin; print("RESULT " + JSON.stringify(res));

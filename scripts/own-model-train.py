#!/usr/bin/env python3
"""Train the look-ahead that Valley and Ridgeline share on a year of measured readings, season included, and write data/ahead-derwent.json.
  python3 scripts/own-model-train.py YEAR.json [--trees 280] [--apply]        YEAR.json: see own-model-year.py and own-model-year-pack.py
Prints the exam on one unseen week from every month, with and without the BOM weather. Writes only with --apply, and only if every hour passes:
better than the weights now live in 90% of day resamples, by 0.1 kn over all stations or (for new stations) at one of them, and no station more than 0.06 kn worse. Nothing is committed or pushed."""
import argparse, json, os, re, subprocess, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); a.add_argument("year"); a.add_argument("--trees", default="280"); a.add_argument("--apply", action="store_true"); a.add_argument("--out", default=os.path.join(ROOT, "data/ahead-derwent.json")); o = a.parse_args()
run = lambda h, *x: subprocess.Popen([JSC, "scripts/own-model-train.js", "--", os.path.abspath(o.year), str(h), o.trees, "exam", *x], cwd=ROOT, stdout=subprocess.PIPE, text=True)
jobs = {(h, x): run(h, *([x] if x else [])) for h in (1, 2, 3) for x in ("", "nowx")}; W, ok = {}, True
for (h, x), p in jobs.items():
    t, _, w = p.communicate()[0].partition("WEIGHTS ")
    if not w: sys.exit("training failed: " + t[-600:])
    if x: print("".join(l + "\n" for l in t.splitlines() if "no BOM" in l)); continue
    print(t, end=""); W[h] = json.loads(w); r = [float(re.search(n + r".*?RMSE ([\d.]+)", t)[1]) for n in ("live now", r"year \+ trees")]; s = float(re.search(r"better than live now in ([\d.]+)", t)[1])
    gain = [float(x) - float(y) for x, y in re.findall(r"live now ([\d.]+)  new ([\d.]+)", t)]
    good = s >= 90 and max(gain + [r[0] - r[1]]) >= .0999 and min(gain) >= -.0601; ok = ok and good; print("   -> +%d h %s" % (h, "PASS" if good else "KEEP the old weights"))
if o.apply and ok: json.dump(W, open(o.out, "w"), separators=(",", ":")); print("written", o.out, os.path.getsize(o.out) // 1024, "KB")
else: print("nothing written")

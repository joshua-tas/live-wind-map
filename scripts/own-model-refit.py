#!/usr/bin/env python3
"""Re-fit the "Opus 5.6: Ridgeline" model (flow-model-own.js) and the look-ahead it shares with the "Opus 5.6" overlay from the logged station readings. Run about once a month, from anywhere:
  python3 scripts/own-model-refit.py [--archive "~/Documents/Claude/Live Wind Archive"] [--apply] [--min-days 21]
Settings, siting corrections and look-ahead weights are chosen on the older days and judged on the newest third (at most 30 days) they never saw.
A change needs ALL of: 0.1 kn lower RMSE on the unseen days, better in 90% of day resamples, direction not 2 degrees worse, 21 or more days, safety check passed.
(With no look-ahead weights yet, the rival is persistence and fewer days are allowed.) --apply writes accepted settings to config/site.json. Nothing is committed or pushed."""
import argparse, json, os, subprocess, sys, tempfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
a.add_argument("--archive", default=""); a.add_argument("--apply", action="store_true"); a.add_argument("--min-days", type=int, default=21); o = a.parse_args()
with tempfile.TemporaryDirectory() as tmp:
    obs = os.path.join(tmp, "obs.json")
    subprocess.run([sys.executable, os.path.join(ROOT, "scripts/own-model-data.py"), obs, "--archive", o.archive], check=True)
    r = subprocess.run([JSC, "scripts/own-model-refit.js", "--", obs, str(o.min_days)], cwd=ROOT, capture_output=True, text=True)
text, _, res = r.stdout.partition("RESULT "); print(text)
if not res: sys.exit("re-fit failed: " + r.stdout[-500:] + r.stderr[-500:])
new = json.loads(res)["config"]
if not new: print("No change to make.")
elif not o.apply: print("Changes found; run again with --apply to write them to config/site.json.")
else:
    p = os.path.join(ROOT, "config/site.json"); t = open(p, encoding="utf-8").read(); want = json.loads(t); want["flowOwn"]["options"] = new
    i = t.index('"flowOwn"'); j = t.index("{", i); _, e = json.JSONDecoder().raw_decode(t[j:]); t = t[:j] + json.dumps(want["flowOwn"]) + t[j + e:]
    assert json.loads(t) == want; open(p, "w", encoding="utf-8").write(t); print("Written to config/site.json (flowOwn).")

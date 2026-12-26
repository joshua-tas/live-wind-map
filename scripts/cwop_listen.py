#!/usr/bin/env python3
"""CWOP (Citizen Weather Observer Program) stations -> data/cwop.json, via the public APRS-IS network.

Read-only APRS-IS login on the CWOP servers (cwop.aprs.net) (user WINDMAP, passcode -1; the generic N0CALL is refused by the servers) with a callsign filter: the open way CWOP/APRS data is meant to be read.
Stations report every ~5-15 minutes, so this stays connected for the whole Action run (argument: seconds) and keeps its
state in /tmp/cwop_state.json; scripts/fetch-cwop.sh copies that into data/cwop.json each sampling round.
Stations come from config/site.json (.cwop.stations[].id/name) or scripts/cwop-stations.txt (id|name).
Usage: cwop_listen.py [seconds]
"""
import json, os, re, socket, sys, time, datetime as dt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE = "/tmp/cwop_state.json"
DATA = os.path.join(ROOT, "data", "cwop.json")
KEEP_S = 25 * 3600
MPH_KN = 0.868976
# CWOP stations report to the CWOP servers (the general APRS-IS network does not carry these unverified CWOP packets)
HOSTS = ["cwop.aprs.net", "cwop5.aprs.net"]

def stations():
    out = {}
    cfg = os.path.join(ROOT, "config", "site.json")
    if os.path.exists(cfg):
        for s in (json.load(open(cfg)).get("cwop") or {}).get("stations", []):
            out[s["id"].upper()] = s.get("name", s["id"])
    txt = os.path.join(ROOT, "scripts", "cwop-stations.txt")
    if os.path.exists(txt):
        for line in open(txt):
            line = line.strip()
            if line and not line.startswith("#"):
                p = line.split("|")
                out[p[0].upper()] = p[1] if len(p) > 1 else p[0]
    return out

NAMES = stations()
PKT = re.compile(r"^([A-Za-z0-9-]+)>[^:]*:[@/](\d{2})(\d{2})(\d{2})z(\d{4}\.\d{2})([NS])[/\\](\d{5}\.\d{2})([EW])_(\d{3}|\.{3})/(\d{3}|\.{3})(?:g(\d{3}|\.{3}))?")

def parse(line, now):
    m = PKT.match(line)
    if not m:
        return None
    call, d, hh, mm, lat, ns, lon, ew, wd, ws, wg = m.groups()
    call = call.split("-")[0].upper()
    if call not in NAMES or ws == "..." or wd == "...":
        return None
    t = now.replace(hour=int(hh), minute=int(mm), second=0, microsecond=0, day=1)
    # the packet carries day-of-month only: pick the latest month where that day is not in the future
    for back in range(0, 3):
        y, mo = now.year, now.month - back
        while mo < 1:
            y, mo = y - 1, mo + 12
        try:
            cand = dt.datetime(y, mo, int(d), int(hh), int(mm), tzinfo=dt.timezone.utc)
        except ValueError:
            continue
        if cand <= now + dt.timedelta(minutes=5):
            t = cand
            break
    la = int(lat[:2]) + float(lat[2:]) / 60
    lo = int(lon[:3]) + float(lon[3:]) / 60
    la = -la if ns == "S" else la
    lo = -lo if ew == "W" else lo
    kn = round(int(ws) * MPH_KN, 1)
    gust = round(int(wg) * MPH_KN, 1) if wg and wg != "..." else None
    return dict(id=call, name=NAMES[call], lat=round(la, 5), lon=round(lo, 5), kn=kn, gust=gust, dir=int(wd),
                time=t.strftime("%Y-%m-%dT%H:%M:%SZ"))

def load_state():
    try:
        return {s["id"]: s for s in json.load(open(DATA)).get("stations", [])}
    except Exception:
        return {}

def save(state):
    now = dt.datetime.now(dt.timezone.utc)
    cut = (now - dt.timedelta(seconds=KEEP_S)).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = []
    for s in state.values():
        s["h"] = [h for h in s.get("h", []) if h[0] > cut]
        out.append(s)
    tmp = STATE + ".tmp"
    json.dump({"updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "stations": out}, open(tmp, "w"), separators=(",", ":"))
    os.replace(tmp, STATE)

def main():
    secs = int(sys.argv[1]) if len(sys.argv) > 1 else 3300
    if not NAMES:
        print("cwop: no stations configured"); return
    state = load_state()
    end = time.time() + secs
    filt = "b/" + "/".join(x for n in NAMES for x in (n, n.lower()))   # the server matches case, and some stations send lower case
    print("cwop: listening for", ", ".join(NAMES), "for", secs, "s", flush=True)
    tries = 0
    while time.time() < end:
        tries += 1
        try:
            s = socket.create_connection((HOSTS[tries % len(HOSTS)], 14580), timeout=20)
            s.settimeout(90)
            s.sendall(f"user WINDMAP pass -1 vers live-wind-map 1.0 filter {filt}\r\n".encode())
            buf = b""
            while time.time() < end:
                data = s.recv(4096)
                if not data:
                    break
                buf += data
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    line = line.decode("latin-1").strip()
                    if line.startswith("# Login") and "not allowed" in line:
                        raise RuntimeError(line)
                    if not line or line.startswith("#"):
                        continue
                    p = parse(line, dt.datetime.now(dt.timezone.utc))
                    if p:
                        cur = state.get(p["id"], {})
                        h = cur.get("h", [])
                        h = [x for x in h if x[0] != p["time"]] + [[p["time"], p["kn"], p["gust"], p["dir"]]]
                        h.sort()
                        newest = h[-1][0] == p["time"] or p["time"] >= cur.get("time", "")
                        rec = dict(p) if newest else cur
                        rec["h"] = h
                        state[p["id"]] = rec
                        save(state)
                        print("cwop:", p["id"], p["time"], p["kn"], "kn gust", p["gust"], "dir", p["dir"], flush=True)
            s.close()
        except Exception as e:
            print("cwop: connection problem:", e, flush=True)
            time.sleep(15)
    save(state)

if __name__ == "__main__":
    main()

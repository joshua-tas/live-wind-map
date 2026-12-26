#!/usr/bin/env python3
"""Extract Derwent crop at 100m from Nornir CFD model d50457055327."""
import json, math, base64, time, urllib.request, sys

WFBASE = "https://getnornir.com/windfield/orders/"
MODEL = "d50457055327"
VERSION = "2026-12-21+20:03+UTC"
FILES = [
    (0, "000"), (22.5, "022"), (45, "045"), (67.5, "068"),
    (90, "090"), (112.5, "112"), (135, "135"), (157.5, "158"),
    (180, "180"), (202.5, "202"), (225, "225"), (247.5, "248"),
    (270, "270"), (292.5, "292"), (315, "315"), (337.5, "338"),
]

# Derwent crop bounds — covers Risdon to past Iron Pot
S, N = -43.02, -42.78
W, E = 147.22, 147.48
DX = 100  # metres

# Output grid: north-up lat/lon at ~100m spacing
DEG_LAT = 111320  # m per degree lat
DEG_LON = DEG_LAT * math.cos(math.radians((S + N) / 2))  # ~81400 at -42.9
DLAT = DX / DEG_LAT   # ~0.000898
DLON = DX / DEG_LON    # ~0.001229
NY = int(round((N - S) / DLAT))
NX = int(round((E - W) / DLON))
print(f"Output grid: {NX}x{NY} = {NX*NY} cells, dlat={DLAT:.6f} dlon={DLON:.6f}")

def fetch_direction(direction, fname):
    url = f"{WFBASE}{MODEL}/{fname}.json?v={VERSION}"
    req = urllib.request.Request(url)
    req.add_header("User-Agent", "Mozilla/5.0")
    print(f"  Fetching dir {direction}° ({fname}.json)...", end=" ", flush=True)
    resp = urllib.request.urlopen(req, timeout=60)
    data = json.loads(resp.read())
    resp.close()
    print(f"OK ({data['nx']}x{data['ny']})")
    return data

def resample(src_data, height_idx=0):
    """Resample one direction onto our north-up Derwent grid.
    Returns (ratio_grid, dir_grid) as flat lists of uint8."""
    frame = src_data["frame"]
    lat0, lon0 = frame["lat0"], frame["lon0"]
    xh = frame["xh"]  # [east, north] components of grid X axis
    yh = frame["yh"]  # [east, north] components of grid Y axis
    Xc, Yc = frame["Xc"], frame["Yc"]
    X0, Y1 = frame["X0"], frame["Y1"]
    snx, sny = src_data["nx"], src_data["ny"]
    dx = src_data["dx"]

    # Decode source grids (base64 → bytes)
    ratio_src = base64.b64decode(src_data["ratio"][height_idx])
    dir_src = base64.b64decode(src_data["dir"][height_idx])

    ratio_out = bytearray(NX * NY)
    dir_out = bytearray(NX * NY)

    for row in range(NY):
        lat = N - (row + 0.5) * DLAT  # row 0 = north
        for col in range(NX):
            lon = W + (col + 0.5) * DLON

            # Convert to easting/northing from frame center
            n_m = (lat - lat0) * DEG_LAT
            e_m = (lon - lon0) * DEG_LON

            # Rotate into grid frame
            x = e_m * xh[0] + n_m * xh[1] + Xc
            y = e_m * yh[0] + n_m * yh[1] + Yc

            # Grid indices (nearest neighbour)
            si = int(round((x - X0) / dx))
            sj = int(round((Y1 - y) / dx))

            idx = row * NX + col
            if 0 <= si < snx and 0 <= sj < sny:
                src_idx = sj * snx + si
                ratio_out[idx] = ratio_src[src_idx]
                dir_out[idx] = dir_src[src_idx]
            else:
                ratio_out[idx] = 255  # no data
                dir_out[idx] = 0

    return bytes(ratio_out), bytes(dir_out)

# Build the output
result = {
    "model": MODEL,
    "version": VERSION,
    "s": S, "n": N, "w": W, "e": E,
    "nx": NX, "ny": NY,
    "dlat": round(DLAT, 6),
    "dlon": round(DLON, 6),
    "dx": DX,
    "u10": 8,
    "directions": {},
}

# Also extract water mask from first direction
water_done = False

for direction, fname in FILES:
    data = fetch_direction(direction, fname)
    ratio_bytes, dir_bytes = resample(data)

    # Count valid cells
    valid = sum(1 for b in ratio_bytes if b != 255)
    total = NX * NY
    print(f"    → {valid}/{total} valid cells ({100*valid/total:.0f}%)")

    key = str(int(direction)) if direction == int(direction) else str(direction)
    result["directions"][key] = {
        "ratio": base64.b64encode(ratio_bytes).decode(),
        "dir": base64.b64encode(dir_bytes).decode(),
    }

    if not water_done:
        water_src = base64.b64decode(data["water"])
        _, water_grid = bytearray(NX * NY), bytearray(NX * NY)
        frame = data["frame"]
        lat0, lon0 = frame["lat0"], frame["lon0"]
        xh, yh = frame["xh"], frame["yh"]
        Xc, Yc = frame["Xc"], frame["Yc"]
        X0, Y1 = frame["X0"], frame["Y1"]
        snx, sny = data["nx"], data["ny"]
        dx_s = data["dx"]
        for row in range(NY):
            lat = N - (row + 0.5) * DLAT
            for col in range(NX):
                lon = W + (col + 0.5) * DLON
                n_m = (lat - lat0) * DEG_LAT
                e_m = (lon - lon0) * DEG_LON
                x = e_m * xh[0] + n_m * xh[1] + Xc
                y = e_m * yh[0] + n_m * yh[1] + Yc
                si = int(round((x - X0) / dx_s))
                sj = int(round((Y1 - y) / dx_s))
                if 0 <= si < snx and 0 <= sj < sny:
                    water_grid[row * NX + col] = water_src[sj * snx + si]
        result["water"] = base64.b64encode(bytes(water_grid)).decode()
        water_done = True

    # Be polite — don't hammer the server
    time.sleep(1)

out_path = "data/cfd-derwent-100m.json"
with open(out_path, "w") as f:
    json.dump(result, f)
print(f"\nWrote {out_path} ({len(json.dumps(result))//1024} KB)")
print(f"Grid: {NX}x{NY}, {len(result['directions'])} directions")

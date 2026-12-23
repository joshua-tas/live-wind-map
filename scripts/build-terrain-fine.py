#!/usr/bin/env python3
"""Builds data/terrain-derwent-fine.json: ground height on a ~90 m grid along the Derwent (Bridgewater to Iron Pot,
Kunanyi to Hobart Airport). Used by flow-model-opus.js. Run once by hand: python3 scripts/build-terrain-fine.py [tile-cache-dir]

Source: AWS Open Data "Terrain Tiles" (Terrarium PNG, zoom 12, ~28 m per pixel here), averaged into each cell.
Heights are stored one byte per cell as q = sqrt(50 h): steps of about 1 m near sea level and 10 m at 1270 m.
Each row is stored as differences from the cell to the west (mod 256), base64. q = 0 is sea.
"""
import base64, gzip, importlib.util, json, math, os, subprocess, sys

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("bt", os.path.join(here, "build-terrain.py"))
bt = importlib.util.module_from_spec(spec); spec.loader.exec_module(bt)     # reuse the PNG decoder and tile maths
bt.Z = 12
S, N, W, E = -43.09, -42.71, 147.14, 147.54
DLAT, DLON = 0.00081, 0.001104        # ~90 m
SUB = 4                               # samples per cell side


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else "/tmp/terrain-tiles"
    os.makedirs(cache, exist_ok=True)
    x0, y1 = bt.tile_xy(S, W); x1, y0 = bt.tile_xy(N, E)
    tiles, size = {}, 0
    for ty in range(int(y0), int(y1) + 1):
        for tx in range(int(x0), int(x1) + 1):
            p = os.path.join(cache, "%d_%d_%d.png" % (bt.Z, tx, ty))
            if not os.path.exists(p):
                subprocess.run(["curl", "-sSf", "-o", p, bt.URL % (bt.Z, tx, ty)], check=True)
            d = open(p, "rb").read(); size += len(d)
            tiles[(tx, ty)] = bt.read_png(d)[2]
    print("%d tiles, %.1f MB" % (len(tiles), size / 1e6), file=sys.stderr)

    def px(lat, lon):
        x, y = bt.tile_xy(lat, lon); i, j = int(x * 256), int(y * 256)
        return tiles[(i // 256, j // 256)][j % 256][i % 256]
    ny, nx = round((N - S) / DLAT), round((E - W) / DLON)
    z = []
    for j in range(ny):
        for i in range(nx):
            v = sorted(px(N - (j + (b + .5) / SUB) * DLAT, W + (i + (a + .5) / SUB) * DLON) for a in range(SUB) for b in range(SUB))
            v = v[2:-2]                                   # trim corrupt spike pixels
            m = sum(v) / len(v)
            z.append(0 if sum(x <= 0 for x in v) * 2 > len(v) else max(m, 0.03))
    fixed = 0
    for j in range(1, ny - 1):
        for i in range(1, nx - 1):
            k = j * nx + i
            nb = sorted(z[k + a * nx + b] for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b)
            if abs(z[k] - nb[4]) > 150: z[k] = nb[4]; fixed += 1
    q = [0 if h <= 0 else max(1, min(255, round(math.sqrt(50 * h)))) for h in z]
    enc = bytes((q[k] - (q[k - 1] if k % nx else 0)) & 255 for k in range(nx * ny))
    out = {"n": N, "s": N - ny * DLAT, "w": W, "e": W + nx * DLON, "dlat": DLAT, "dlon": DLON, "nx": nx, "ny": ny,
           "note": "h = q*q/50 m, q = running sum of bytes along each row (mod 256), row 0 = north, q 0 = sea; AWS Terrain Tiles z12",
           "q": base64.b64encode(enc).decode()}
    s = json.dumps(out, separators=(",", ":"))
    open(os.path.join(here, "..", "data", "terrain-derwent-fine.json"), "w").write(s)
    print("grid %dx%d land %d%% max %d m spikes %d; %d KB, gz %d KB" % (nx, ny, 100 * sum(v > 0 for v in q) / len(q), max(z), fixed, len(s) / 1e3, len(gzip.compress(s.encode())) / 1e3), file=sys.stderr)
    # quick text map: '.' sea, then height bands
    for j in range(0, ny, 14):
        print("".join(". -+*#@"[0 if z[j*nx+i] <= 0 else 1 + sum(z[j*nx+i] > t for t in (50, 150, 300, 600, 1000))] for i in range(0, nx, 6)))


if __name__ == "__main__":
    main()

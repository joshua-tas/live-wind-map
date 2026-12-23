#!/usr/bin/env python3
"""Builds data/terrain-hobart.json: ground height (m) on a ~250 m grid over Hobart and the Derwent.

Source: AWS Open Data "Terrain Tiles" (Terrarium PNG, zoom 11, about 56 m per pixel at this latitude), which
is public, open-CORS elevation data compiled from SRTM and national DEMs, with bathymetry below sea level.
Run once by hand (no dependencies beyond Python 3): python3 scripts/build-terrain.py
The overlay reads the JSON file; nothing here runs in the Action.
"""
import json, math, struct, sys, urllib.request, zlib

S, N, W, E = -43.12, -42.64, 146.92, 147.72     # domain (lat south/north, lon west/east)
Z = 11
DLAT = 0.00225                                   # ~250 m
DLON = 0.003066                                  # ~250 m at 42.9 S
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png"


def tile_xy(lat, lon):
    n = 2 ** Z
    x = (lon + 180.0) / 360.0 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def read_png(data):
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    pos, idat, hdr = 8, b"", None
    while pos < len(data):
        ln, typ = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if typ == b"IHDR":
            hdr = struct.unpack(">IIBBBBB", body)
        elif typ == b"IDAT":
            idat += body
    w, h, depth, ctype, _, _, interlace = hdr
    assert depth == 8 and ctype in (2, 6) and interlace == 0, hdr
    bpp = 3 if ctype == 2 else 4
    raw = zlib.decompress(idat)
    stride = w * bpp
    out, prev = [], bytearray(stride)
    i = 0
    for _ in range(h):
        f = raw[i]
        line = bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        if f == 1:
            for k in range(bpp, stride):
                line[k] = (line[k] + line[k - bpp]) & 255
        elif f == 2:
            for k in range(stride):
                line[k] = (line[k] + prev[k]) & 255
        elif f == 3:
            for k in range(stride):
                a = line[k - bpp] if k >= bpp else 0
                line[k] = (line[k] + ((a + prev[k]) >> 1)) & 255
        elif f == 4:
            for k in range(stride):
                a = line[k - bpp] if k >= bpp else 0
                b = prev[k]
                c = prev[k - bpp] if k >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[k] = (line[k] + pr) & 255
        out.append(line)
        prev = line
    # Terrarium: height = (R * 256 + G + B / 256) - 32768
    return w, h, [[(row[x * bpp] * 256 + row[x * bpp + 1] + row[x * bpp + 2] / 256.0) - 32768 for x in range(w)] for row in out]


def main():
    x0, y1 = tile_xy(S, W)          # south-west corner -> larger y
    x1, y0 = tile_xy(N, E)
    tiles = {}
    for ty in range(int(y0), int(y1) + 1):
        for tx in range(int(x0), int(x1) + 1):
            with urllib.request.urlopen(URL % (Z, tx, ty), timeout=60) as r:
                tiles[(tx, ty)] = read_png(r.read())
            print("tile", tx, ty, file=sys.stderr)

    def height(lat, lon):
        x, y = tile_xy(lat, lon)
        px, py = x * 256, y * 256
        fx, fy = px - 0.5, py - 0.5
        ix, iy = math.floor(fx), math.floor(fy)
        tx = fx - ix
        ty = fy - iy
        def px_at(i, j):
            t = tiles[(i // 256, j // 256)]
            return t[2][j % 256][i % 256]
        a = px_at(ix, iy); b = px_at(ix + 1, iy); c = px_at(ix, iy + 1); d = px_at(ix + 1, iy + 1)
        return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty

    ny = int(round((N - S) / DLAT))
    nx = int(round((E - W) / DLON))
    z = []
    for j in range(ny):                   # row 0 = north edge
        lat = N - (j + 0.5) * DLAT
        for i in range(nx):
            lon = W + (i + 0.5) * DLON
            z.append(int(round(height(lat, lon))))
    # a couple of source pixels are corrupt spikes (hundreds of metres out): replace them with the neighbour median
    for j in range(ny):
        for i in range(nx):
            nb = sorted(z[jj * nx + ii] for jj in range(max(j - 1, 0), min(j + 2, ny)) for ii in range(max(i - 1, 0), min(i + 2, nx)) if (jj, ii) != (j, i))
            med = nb[len(nb) // 2]
            if abs(z[j * nx + i] - med) > 300:
                z[j * nx + i] = med
    out = {"n": N, "s": S, "w": W, "e": E, "dlat": DLAT, "dlon": DLON, "nx": nx, "ny": ny,
           "note": "ground height in metres, row 0 = north, values <= 0 are sea; source AWS Terrain Tiles (Terrarium z11)",
           "z": z}
    with open("data/terrain-hobart.json", "w") as f:
        json.dump(out, f, separators=(",", ":"))
    land = [v for v in z if v > 0]
    print("grid %d x %d, land %d%%, max %d m" % (nx, ny, 100 * len(land) // len(z), max(z)), file=sys.stderr)


if __name__ == "__main__":
    main()

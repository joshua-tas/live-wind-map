#!/usr/bin/env python3
"""Puts back sevens that OCR read as ones on the RGYC beacon display.  usage: beacon_sevens.py TEXT < plain PGM (bright digits on black)
The display's slanted 7 is often read as 1. A 7 has a bar across the top about as wide as the digit; a 1 has not. Only a "1" whose
shape has that bar is changed. If the shapes do not line up with the text, the text is returned as it came."""
import sys


def digits(px, w, h):
    """bounding box and pixels of each digit-sized shape, left to right (the decimal point is too short to count)"""
    on = {i for i, v in enumerate(px) if v > 128}; out = []
    while on:
        todo = [on.pop()]; got = []
        while todo:
            i = todo.pop(); got.append(i); x, y = i % w, i // w
            for a in (x - 1, x, x + 1):
                for b in (y - 1, y, y + 1):
                    k = b * w + a
                    if 0 <= a < w and 0 <= b < h and k in on: on.remove(k); todo.append(k)
        out.append(got)
    rows = lambda g: (min(i // w for i in g), max(i // w for i in g))
    tall = max([rows(g)[1] - rows(g)[0] + 1 for g in out] or [0])
    return sorted((g for g in out if tall >= 12 and rows(g)[1] - rows(g)[0] + 1 > .7 * tall), key=lambda g: min(i % w for i in g))


def bar(g, w):
    """widest unbroken run of ink in the top sixth of a digit, as a share of its height"""
    top = min(i // w for i in g); high = max(i // w for i in g) - top + 1; have = set(g); best = 0
    for i in g:
        if i // w - top < high / 6 and (i % w == 0 or i - 1 not in have):
            n = 1
            while (i + n) % w and i + n in have: n += 1
            best = max(best, n)
    return best / high


def fix(text, px, w, h):
    g = digits(px, w, h); at = [i for i, c in enumerate(text) if c.isdigit()]
    if len(g) != len(at): return text
    t = list(text)
    for i, s in zip(at, g):
        if t[i] == "1" and bar(s, w) > .45: t[i] = "7"
    return "".join(t)


if __name__ == "__main__":
    text = sys.argv[1]
    try:
        v = [x for line in sys.stdin for x in line.split("#")[0].split()]
        w, h, top = int(v[1]), int(v[2]), int(v[3]); px = [int(x) * 255 // top for x in v[4:]]
        if v[0] == "P2" and len(px) == w * h: text = fix(text, px, w, h)
    except Exception: pass
    print(text, end="")

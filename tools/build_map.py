"""Compact City of Vienna OGD layers (data.wien.gv.at WFS, EPSG:4326 GeoJSON) into data/map.json.

Usage: python3 -I build_map.py <dir with realnut.json streets.json districts.json bld.json> <out.json>
Coordinates become metres east (x) / south (z) of Stephansplatz, matching build_gtfs.py.
"""
import json, math, sys

src, out = sys.argv[1], sys.argv[2]
LAT0, LON0 = 48.2085, 16.3731
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110574

def xy(c):
    return ((c[0] - LON0) * KX, (LAT0 - c[1]) * KY)

def simplify(p, eps):
    if len(p) < 4:
        return p
    keep = [False] * len(p); keep[0] = keep[-1] = True
    stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, az), (bx, bz) = p[a], p[b]
        dx, dz = bx - ax, bz - az; L = math.hypot(dx, dz)
        best, bi = -1, -1
        for i in range(a + 1, b):
            x, z = p[i]
            d = abs(dx * (az - z) - dz * (ax - x)) / L if L > 1e-9 else math.hypot(x - ax, z - az)
            if d > best:
                best, bi = d, i
        if best > eps:
            keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [q for q, k in zip(p, keep) if k]

def area(p):
    return abs(sum(p[i][0] * p[i - 1][1] - p[i - 1][0] * p[i][1] for i in range(len(p)))) / 2

def rings(geom):
    if geom["type"] == "Polygon":
        yield geom["coordinates"][0]
    elif geom["type"] == "MultiPolygon":
        for poly in geom["coordinates"]:
            yield poly[0]

def flat(p, nd=1):
    o = []
    for x, z in p:
        o += [round(x, nd), round(z, nd)]
    return o

def load(name):
    return json.load(open(f"{src}/{name}.json", encoding="utf-8"))["features"]

# land use classes
CLS = {"water": {241}, "forest": {211}, "green": {212, 231, 232, 233, 222, 223}, "field": {221},
       "rail": {322}, "built": {111, 112, 113, 114, 121, 122, 123, 131, 141, 142, 143, 144, 151, 152, 153, 154, 155, 323, 321}}
land = {k: [] for k in CLS}
for f in load("realnut"):
    code = f["properties"]["CODE"]
    for k, s in CLS.items():
        if code in s:
            for r in rings(f["geometry"]):
                p = simplify([xy(c) for c in r[:-1]], 3.0)
                if len(p) >= 3 and area(p) > 400:
                    land[k].append(flat(p, 0))

# streets: major (FRC <= 4) and minor
major, minor = [], []
for f in load("streets"):
    g = f["geometry"]
    lines = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
    for l in lines:
        p = simplify([xy(c) for c in l], 2.0)
        (major if (f["properties"]["FRC"] or 9) <= 4 else minor).append(flat(p, 0))

# districts: outline + label point
districts = []
for f in load("districts"):
    pr = f["properties"]
    for r in rings(f["geometry"]):
        p = simplify([xy(c) for c in r[:-1]], 6.0)
        if area(p) < 1e5:
            continue
        cx = sum(x for x, _ in p) / len(p); cz = sum(z for _, z in p) / len(p)
        districts.append({"n": pr["NAMEK"], "nr": pr["BEZNR"], "c": [round(cx), round(cz)], "p": flat(p, 0)})

# buildings (inner city): height = O_KOTE - T_KOTE
blds = []
R = 3300
for f in load("bld"):
    pr = f["properties"]
    if pr["LAYER"] not in ("Gebäude", "Überbauung"):
        continue
    h = (pr["O_KOTE"] or 0) - (pr["T_KOTE"] or pr["HOEHE_DGM"] or 0)
    if h < 2.5:
        continue
    h = min(h, 260)
    for r in rings(f["geometry"]):
        p = [xy(c) for c in r[:-1]]
        if not p:
            continue
        cx = sum(x for x, _ in p) / len(p); cz = sum(z for _, z in p) / len(p)
        if math.hypot(cx, cz) > R:
            continue
        p = simplify(p, 0.9)
        a = area(p) if len(p) >= 3 else 0
        if a < 45:
            continue
        blds.append([round(h, 1)] + flat(p, 1))

json.dump({"land": land, "roads": major, "minor": minor, "districts": districts, "buildings": blds},
          open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print({k: len(v) for k, v in land.items()}, "major", len(major), "minor", len(minor), "districts", len(districts), "buildings", len(blds), file=sys.stderr)

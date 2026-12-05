"""Cut City of Vienna building bodies (WFS FMZKBKMOGD, EPSG:4326 GeoJSON) into 1 km tiles.

Usage: python3 -I build_buildings.py <out dir data/b> <geojson> [<geojson> ...]
Each tile data/b/<ix>_<iz>.json is a list of buildings [height, x0, z0, x1, z1, ...] in the local metre frame
(x east, z south of Stephansplatz); data/b/index.json lists the tiles. Height = O_KOTE - T_KOTE.
Several input files (e.g. bbox chunks) may overlap; duplicates are removed by FMZK_ID.
"""
import json, math, os, sys
import ijson

out, srcs = sys.argv[1], sys.argv[2:]
LAT0, LON0 = 48.2085, 16.3731
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110574
TILE = 1000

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

tiles, seen = {}, set()
for src in srcs:
    with open(src, "rb") as f:
        for feat in ijson.items(f, "features.item", use_float=True):
            pr = feat["properties"]
            fid = pr.get("FMZK_ID") or feat.get("id")
            if fid in seen:
                continue
            seen.add(fid)
            if pr.get("LAYER") not in ("Gebäude", "Überbauung"):
                continue
            h = (pr.get("O_KOTE") or 0) - (pr.get("T_KOTE") or pr.get("HOEHE_DGM") or 0)
            if h < 2.5:
                continue
            h = min(h, 260)
            g = feat["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            for poly in polys:
                p = [xy(c) for c in poly[0][:-1]]
                if len(p) < 3:
                    continue
                p = simplify(p, 0.9)
                if len(p) < 3 or area(p) < 40:
                    continue
                cx = sum(x for x, _ in p) / len(p); cz = sum(z for _, z in p) / len(p)
                key = f"{math.floor(cx / TILE)}_{math.floor(cz / TILE)}"
                b = [round(h, 1)]
                for x, z in p:
                    b += [round(x, 1), round(z, 1)]
                tiles.setdefault(key, []).append(b)

os.makedirs(out, exist_ok=True)
for name in os.listdir(out):
    if name.endswith(".json"):
        os.remove(os.path.join(out, name))
for key, bl in tiles.items():
    json.dump(bl, open(f"{out}/{key}.json", "w"), separators=(",", ":"))
json.dump({"tile": TILE, "tiles": sorted(tiles)}, open(f"{out}/index.json", "w"), separators=(",", ":"))
print("tiles", len(tiles), "buildings", sum(len(v) for v in tiles.values()), file=sys.stderr)

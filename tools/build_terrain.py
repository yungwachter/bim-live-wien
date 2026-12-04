"""Build a terrain height grid of Vienna from the city's 1 m contour lines (data.wien.gv.at, HOEHENLINIEOGD).

Usage: python3 -I build_terrain.py <contours.json> <out terrain.json>
Output: {"x0","z0","cell","nx","nz","base","h": base64 of little-endian uint16 decimetres above "base"}
in the same local metre frame as build_gtfs.py (x east, z south of Stephansplatz). Heights are metres above Adriatic.
"""
import base64, json, math, struct, sys
import ijson

src, out = sys.argv[1], sys.argv[2]
LAT0, LON0 = 48.2085, 16.3731
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110574
CELL = 50
X0, X1, Z0, Z1 = -15000, 17000, -15500, 12500
nx, nz = (X1 - X0) // CELL, (Z1 - Z0) // CELL
sm = [0.0] * (nx * nz); cnt = [0] * (nx * nz)

with open(src, "rb") as f:
    for feat in ijson.items(f, "features.item", use_float=True):
        h = feat["properties"].get("HOEHE_ADRIA")
        if h is None or not 140 < h < 600:
            continue
        g = feat["geometry"]
        lines = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
        for l in lines:
            for i in range(len(l)):
                # densify so every crossed cell gets a sample
                a = l[i]; b = l[i + 1] if i + 1 < len(l) else l[i]
                ax, az = (a[0] - LON0) * KX, (LAT0 - a[1]) * KY
                bx, bz = (b[0] - LON0) * KX, (LAT0 - b[1]) * KY
                steps = max(1, int(math.hypot(bx - ax, bz - az) / (CELL / 2)))
                for s in range(steps):
                    x = ax + (bx - ax) * s / steps; z = az + (bz - az) * s / steps
                    ix, iz = int((x - X0) // CELL), int((z - Z0) // CELL)
                    if 0 <= ix < nx and 0 <= iz < nz:
                        k = iz * nx + ix; sm[k] += h; cnt[k] += 1

H = [sm[k] / cnt[k] if cnt[k] else None for k in range(nx * nz)]
known = [c > 0 for c in cnt]
print("cells", nx * nz, "with contours", sum(known), file=sys.stderr)
# fill gaps: start from nearest-known (BFS), then relax with Laplace smoothing on unknown cells
from collections import deque
q = deque(k for k in range(nx * nz) if known[k])
while q:
    k = q.popleft(); iz, ix = divmod(k, nx)
    for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        x, z = ix + dx, iz + dz
        if 0 <= x < nx and 0 <= z < nz and H[z * nx + x] is None:
            H[z * nx + x] = H[k]; q.append(z * nx + x)
for it in range(60):
    for iz in range(1, nz - 1):
        for ix in range(1, nx - 1):
            k = iz * nx + ix
            if not known[k]:
                H[k] = (H[k - 1] + H[k + 1] + H[k - nx] + H[k + nx]) / 4
base = math.floor(min(H))
raw = b"".join(struct.pack("<H", max(0, min(65535, round((v - base) * 10)))) for v in H)
json.dump({"x0": X0, "z0": Z0, "cell": CELL, "nx": nx, "nz": nz, "base": base, "h": base64.b64encode(raw).decode()},
          open(out, "w"), separators=(",", ":"))
k0 = ((0 - Z0) // CELL) * nx + (0 - X0) // CELL
print("base", base, "max", max(H), "Stephansplatz", H[k0], file=sys.stderr)

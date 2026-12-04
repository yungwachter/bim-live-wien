"""Compact the Wiener Linien GTFS feed into data/transit.json for the tram tracker.

Usage: python3 -I build_gtfs.py <gtfs_dir> <out.json> <start YYYYMMDD> <days>
Keeps only Wiener Linien trams (agency 04, route_type 0) running in the date window.
"""
import csv, json, math, sys, datetime as dt

src, out, start, ndays = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
d0 = dt.date(int(start[:4]), int(start[4:6]), int(start[6:]))
days = [d0 + dt.timedelta(i) for i in range(ndays)]
dstr = [d.strftime("%Y%m%d") for d in days]

def rows(name):
    with open(f"{src}/{name}", encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)

# --- routes
routes = {}
for r in rows("routes.txt"):
    if r["agency_id"] == "04" and r["route_type"] == "0":
        routes[r["route_id"]] = r["route_short_name"]
line_names = sorted(set(routes.values()), key=lambda s: (not s.isdigit(), int(s) if s.isdigit() else 0, s))
line_idx = {n: i for i, n in enumerate(line_names)}

# --- services active per day
active = {}
for c in rows("calendar.txt"):
    wd = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    mask = 0
    for i, d in enumerate(days):
        if c["start_date"] <= dstr[i] <= c["end_date"] and c[wd[d.weekday()]] == "1":
            mask |= 1 << i
    active[c["service_id"]] = mask
for c in rows("calendar_dates.txt"):
    if c["date"] in dstr:
        i = dstr.index(c["date"])
        m = active.get(c["service_id"], 0)
        active[c["service_id"]] = (m | (1 << i)) if c["exception_type"] == "1" else (m & ~(1 << i))

# --- trips
trips = {}
for t in rows("trips.txt"):
    if t["route_id"] in routes and active.get(t["service_id"], 0):
        trips[t["trip_id"]] = t
print("tram trips in window:", len(trips), file=sys.stderr)

# --- stop times (big file, stream)
st = {}
with open(f"{src}/stop_times.txt", encoding="utf-8-sig", newline="") as f:
    rd = csv.reader(f)
    head = next(rd)
    ix = {k: i for i, k in enumerate(head)}
    for row in rd:
        tid = row[0]
        if tid not in trips:
            continue
        def sec(s):
            h, m, x = s.split(":")
            return int(h) * 3600 + int(m) * 60 + int(x)
        st.setdefault(tid, []).append((int(row[ix["stop_sequence"]]), row[ix["stop_id"]], sec(row[ix["arrival_time"]]),
                                       sec(row[ix["departure_time"]]), float(row[ix["shape_dist_traveled"]] or 0)))

# --- stops
LAT0, LON0 = 48.2085, 16.3731  # Stephansplatz
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110574
def xy(lat, lon):
    return round((lon - LON0) * KX, 1), round((LAT0 - lat) * KY, 1)  # x east, z south

used_stops = {s[1] for v in st.values() for s in v}
stops, stop_idx = [], {}
for s in rows("stops.txt"):
    if s["stop_id"] in used_stops:
        stop_idx[s["stop_id"]] = len(stops)
        x, z = xy(float(s["stop_lat"]), float(s["stop_lon"]))
        stops.append([s["stop_name"], x, z])

# --- shapes (only used ones), simplified
used_shapes = {trips[t]["shape_id"] for t in st}
pts = {}
for s in rows("shapes.txt"):
    if s["shape_id"] in used_shapes:
        pts.setdefault(s["shape_id"], []).append((int(s["shape_pt_sequence"]), float(s["shape_pt_lat"]), float(s["shape_pt_lon"]), float(s["shape_dist_traveled"] or 0)))

def simplify(p, eps=1.5):
    if len(p) < 3:
        return p
    keep = [False] * len(p); keep[0] = keep[-1] = True
    stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        ax, az, bx, bz = p[a][0], p[a][1], p[b][0], p[b][1]
        dx, dz = bx - ax, bz - az; L = math.hypot(dx, dz) or 1e-9
        best, bi = -1, -1
        for i in range(a + 1, b):
            d = abs(dx * (az - p[i][1]) - dz * (ax - p[i][0])) / L
            if d > best:
                best, bi = d, i
        if best > eps:
            keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [q for q, k in zip(p, keep) if k]

shapes, shape_idx = [], {}
for sid in sorted(pts):
    p = sorted(pts[sid])
    p = [(*xy(la, lo), d) for _, la, lo, d in p]
    p = simplify(p)
    shape_idx[sid] = len(shapes)
    flat = []
    for x, z, d in p:
        flat += [x, z, round(d, 1)]
    shapes.append(flat)

# --- patterns + trips
patterns, pat_idx, out_trips, services, svc_idx = [], {}, [], [], {}
for tid, seq in st.items():
    seq.sort()
    t = trips[tid]
    base = seq[0][3]
    key = (routes[t["route_id"]], t["trip_headsign"], t["shape_id"],
           tuple(stop_idx[s[1]] for s in seq), tuple(round(s[4]) for s in seq),
           tuple(s[2] - base for s in seq), tuple(s[3] - base for s in seq))
    if key not in pat_idx:
        pat_idx[key] = len(patterns)
        patterns.append([line_idx[key[0]], key[1], shape_idx[key[2]], list(key[3]), list(key[4]), list(key[5]), list(key[6])])
    m = active[t["service_id"]]
    if m not in svc_idx:
        svc_idx[m] = len(services); services.append(m)
    out_trips.append([pat_idx[key], base, svc_idx[m]])
out_trips.sort(key=lambda x: x[1])

json.dump({"start": start, "days": ndays, "origin": [LAT0, LON0], "lines": line_names, "stops": stops,
           "shapes": shapes, "patterns": patterns, "services": [format(m, "b") for m in services], "trips": out_trips},
          open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("stops", len(stops), "shapes", len(shapes), "patterns", len(patterns), "trips", len(out_trips), file=sys.stderr)

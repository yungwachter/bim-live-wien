"""Find all tram platforms (RBL numbers) of Wiener Linien and write them into worker/worker.js.

Usage: python3 -I build_rbl.py <wienerlinien-ogd-haltepunkte.csv> <data/transit.json> <worker/worker.js>
The CSV comes from https://www.wienerlinien.at/ogd_realtime/doku/ogd/wienerlinien-ogd-haltepunkte.csv
Every platform within 90 m of a GTFS tram stop is asked once at the realtime monitor API (200 per request,
2 s apart); platforms that report at least one tram line are kept.
"""
import csv, json, math, re, sys, time, urllib.request

hp_csv, transit, worker = sys.argv[1:4]
LAT0, LON0 = 48.2085, 16.3731
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110574

pts = []
for r in csv.DictReader(open(hp_csv, encoding="utf-8-sig"), delimiter=";"):
    try:
        pts.append((int(r["StopID"]), (float(r["Longitude"]) - LON0) * KX, (LAT0 - float(r["Latitude"])) * KY))
    except (ValueError, KeyError):
        pass
grid = {}
for p in pts:
    grid.setdefault((int(p[1] // 100), int(p[2] // 100)), []).append(p)
cand = set()
for _, x, z in json.load(open(transit, encoding="utf-8"))["stops"]:
    for dx in (-1, 0, 1):
        for dz in (-1, 0, 1):
            for p in grid.get((int(x // 100) + dx, int(z // 100) + dz), []):
                if math.hypot(p[1] - x, p[2] - z) < 90:
                    cand.add(p[0])
cand = sorted(cand)
print("candidates", len(cand), file=sys.stderr)

tram = set()
for i in range(0, len(cand), 200):
    url = "https://www.wienerlinien.at/ogd_realtime/monitor?" + "&".join(f"stopId={s}" for s in cand[i:i + 200])
    d = json.load(urllib.request.urlopen(url, timeout=60))
    for m in d["data"]["monitors"]:
        rbl = m["locationStop"]["properties"]["attributes"]["rbl"]
        for l in m["lines"]:
            deps = l["departures"]["departure"]
            if l.get("type") == "ptTram" or any(x.get("vehicle", {}).get("type") == "ptTram" for x in deps):
                tram.add(rbl)
    print(i, len(tram), file=sys.stderr)
    time.sleep(2)

src = open(worker, encoding="utf-8").read()
new = re.sub(r"(// RBL-START\n).*?(\n// RBL-END)", lambda m: m.group(1) + "const RBL = " + json.dumps(sorted(tram), separators=(",", ":")) + ";" + m.group(2), src, flags=re.S)
open(worker, "w", encoding="utf-8").write(new)
print("tram platforms", len(tram), file=sys.stderr)

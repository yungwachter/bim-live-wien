// Bim Live Wien – Echtzeit-Vermittler (Cloudflare Worker)
//
// Holt die Echtzeit-Abfahrten aller Wiener Straßenbahn-Bahnsteige von der offenen Schnittstelle der
// Wiener Linien (ogd_realtime/monitor), fasst sie kompakt zusammen und gibt sie mit CORS-Freigabe an
// die Webseite weiter. Ergebnis wird 30 s zwischengespeichert, damit alle Besucher dieselbe Abfrage teilen.
//
// GET /network  →  { t: Serverzeit (Unix-Sekunden), s: [[rbl, lon, lat, [[linie, richtung, [[soll, verspätungSek|null], …]], …]], …] }

// Erlaubte Seiten (Origin). Eigene Adresse hier eintragen.
const ALLOWED_ORIGINS = ['https://yungwachter.github.io', 'http://localhost:8000'];
const TTL = 30; // Sekunden
const CHUNK = 180; // Bahnsteige pro Anfrage an die Wiener Linien
const PER_LINE = 6; // Abfahrten pro Linie und Bahnsteig

// Liste der Straßenbahn-Bahnsteige (RBL-Nummern), erzeugt mit tools/build_rbl.py
// RBL-START
const RBL = [9,10,11,12,13,14,15,17,18,19,20,21,22,23,36,41,42,43,44,45,46,47,49,50,51,52,53,54,55,57,58,71,79,81,84,90,91,92,93,94,95,96,97,98,99,100,101,102,103,105,106,107,108,109,111,112,113,114,115,116,117,118,119,120,121,122,123,124,125,126,127,128,130,131,132,133,134,135,136,141,142,143,144,145,146,147,148,149,150,160,161,162,163,164,165,166,167,169,170,171,172,173,174,175,176,177,187,188,189,190,191,192,193,194,195,196,197,198,199,200,201,202,203,204,205,206,207,208,209,210,211,212,213,214,215,216,217,218,219,220,221,222,223,224,225,230,231,232,233,234,235,236,237,238,240,241,242,243,244,245,246,247,248,249,250,251,252,269,270,271,272,273,274,275,276,277,278,279,284,293,299,300,301,302,303,304,305,306,307,308,310,311,314,315,316,317,318,319,320,321,322,323,324,325,326,327,328,332,333,334,335,336,337,339,340,341,342,343,345,346,347,348,349,350,351,352,353,354,355,356,357,358,359,360,361,362,363,364,365,366,367,370,373,374,375,376,377,378,379,380,381,382,383,384,385,386,387,388,389,390,391,392,396,397,398,399,400,401,402,403,404,405,406,407,408,409,410,411,415,416,418,420,421,422,423,424,425,426,427,428,429,430,455,458,461,462,464,470,471,476,477,481,482,483,484,485,493,508,516,521,522,524,525,526,528,530,531,532,533,535,541,543,544,545,546,547,548,549,550,551,552,553,554,555,556,559,560,561,562,563,564,565,566,567,568,569,570,571,572,574,575,576,577,578,579,580,581,582,583,584,585,586,587,588,831,832,833,834,835,836,837,843,844,845,846,847,848,849,851,880,881,883,885,893,894,966,1001,1002,1003,1005,1006,1007,1008,1009,1010,1011,1012,1013,1015,1016,1017,1018,1019,1020,1021,1022,1212,1213,1214,1215,1216,1217,1218,1219,1221,1222,1223,1224,1225,1226,1227,1299,1310,1311,1312,1313,1315,1316,1317,1318,1336,1338,1339,1340,1342,1345,1346,1348,1349,1350,1351,1353,1354,1355,1356,1357,1360,1361,1362,1363,1364,1365,1366,1367,1368,1370,1371,1372,1373,1375,1376,1377,1378,1379,1380,1381,1382,1383,1384,1385,1386,1387,1388,1389,1390,1391,1392,1393,1394,1395,1440,1441,1442,1443,1444,1445,1446,1447,1448,1449,1450,1452,1453,1454,1455,1456,1457,1458,1459,1462,1463,1464,1465,1466,1467,1468,1469,1470,1471,1472,1473,1474,1475,1476,1477,1478,1479,1480,1481,1482,1486,1487,1531,1532,1533,1534,1535,1536,1537,1538,1539,1540,1541,1542,1543,1544,1545,1548,1549,1551,1552,1553,1554,1555,1556,1557,1558,1559,1560,1561,1562,1597,1598,1599,1600,1601,1602,1603,1604,1605,1606,1607,1610,1611,1612,1613,1614,1615,1616,1617,1618,1619,1620,1621,1622,1623,1624,1625,1626,1627,1628,1629,1630,1631,1632,1633,1634,1635,1636,1637,1638,1639,1709,1711,1712,1713,1714,1715,1716,1717,1718,1720,1721,1723,1724,1725,1726,1727,1728,1730,1731,1735,1736,1737,1738,1739,1740,1741,1742,1743,1744,1745,1746,1748,1749,1750,1751,1752,1753,1754,1756,1924,1925,1926,1928,1930,1931,1932,1933,2009,2012,2013,2014,2015,2016,2018,2019,2020,2021,2023,2024,2025,2026,2027,2028,2030,2031,2032,2033,2034,2035,2036,2038,2039,2040,2041,2043,2044,2045,2046,2047,2157,2158,2159,2160,2161,2162,2163,2164,2165,2166,2167,2168,2169,2170,2171,2172,2173,2174,2175,2176,2177,2178,2179,2182,2183,2184,2185,2186,2187,2188,2189,2190,2191,2192,2193,2194,2195,2196,2197,2198,2199,2200,2201,2203,2204,2205,2206,2207,2208,2209,2210,2211,2212,2213,2216,2217,2218,2219,2220,2221,2222,2223,2224,2226,2227,2228,2231,2232,2243,2244,2252,2253,2254,2255,2256,2257,2258,2259,2260,2261,2297,2298,2299,2300,2311,2312,2313,2314,2370,2371,2373,2374,2375,2376,2377,2420,2422,2454,2455,2556,2558,2566,2584,2590,2591,2593,2594,2595,2596,2601,2619,2620,2632,2634,2635,2640,2641,2645,2679,2680,2703,2736,2737,2750,2861,2862,2863,2864,2865,2866,2867,2868,2869,2870,2874,2964,2974,2985,3005,3009,3068,3069,3113,3115,3183,3184,3185,3186,3187,3191,3192,3193,3196,3197,3375,3376,3433,3434,3435,3437,3438,3439,3442,3445,3446,3447,3448,3449,3450,3468,3472,3473,3568,3569,3570,3571,3572,3573,3574,3575,3576,3577,3602,3603,3604,3605,3606,3607,3608,3609,3713,3715,3875,3876,3877,3878,4708,4717,4730,4732,4733,4735,4737,4843,5611,5728,7436,7486,7487,7551];
// RBL-END

const API = 'https://www.wienerlinien.at/ogd_realtime/monitor?';

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    Vary: 'Origin',
  };
}

const sec = (s) => (s ? Math.round(Date.parse(s.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) / 1000) : null);

async function snapshot() {
  const chunks = [];
  for (let i = 0; i < RBL.length; i += CHUNK) chunks.push(RBL.slice(i, i + CHUNK));
  const out = [];
  let t = Math.round(Date.now() / 1000);
  const results = await Promise.all(chunks.map(async (c) => {
    const r = await fetch(API + c.map((n) => 'stopId=' + n).join('&'), { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('Wiener Linien ' + r.status);
    return r.json();
  }));
  for (const d of results) {
    if (d.message && d.message.serverTime) t = sec(d.message.serverTime) || t;
    for (const m of (d.data && d.data.monitors) || []) {
      const p = m.locationStop.properties, [lon, lat] = (m.locationStop.geometry && m.locationStop.geometry.coordinates) || [];
      const lines = [];
      for (const l of m.lines || []) {
        const deps = (l.departures && l.departures.departure) || [];
        const tram = l.type === 'ptTram' || deps.some((x) => x.vehicle && x.vehicle.type === 'ptTram');
        if (!tram) continue;
        const list = [];
        for (const x of deps.slice(0, PER_LINE)) {
          const plan = sec(x.departureTime.timePlanned), real = sec(x.departureTime.timeReal);
          if (plan) list.push([plan, real == null ? null : real - plan]);
        }
        if (list.length) lines.push([l.name, l.towards, list]);
      }
      const r6 = (v) => (typeof v === 'number' ? +v.toFixed(6) : null);
      if (lines.length) out.push([p.attributes.rbl, r6(lon), r6(lat), lines]);
    }
  }
  return { t, s: out };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });
    if (url.pathname !== '/network') return new Response('Bim Live Wien – Echtzeit. Endpunkt: /network', { headers: cors(origin) });

    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const key = new Request(url.origin + '/network');
    let res = cache && (await cache.match(key));
    if (!res) {
      try {
        res = new Response(JSON.stringify(await snapshot()), {
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${TTL}` },
        });
        if (cache) ctx.waitUntil(cache.put(key, res.clone()));
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: { 'Content-Type': 'application/json', ...cors(origin) } });
      }
    }
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors(origin))) h.set(k, v);
    h.set('Cache-Control', 'no-store');
    return new Response(res.body, { status: res.status, headers: h });
  },
};

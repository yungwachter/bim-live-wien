import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { GoogleCloudAuthPlugin, ReorientationPlugin, TileCompressionPlugin, UnloadTilesPlugin, TilesFadePlugin } from '3d-tiles-renderer/plugins';

// ---------- map source: Google Photorealistic 3D Tiles (needs key) or built-in city model ----------
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
const CFG = window.BIM_CONFIG || {};
const GKEY = (store.get('bim.gkey') || CFG.googleMapsApiKey || '').trim();
const GOOGLE = !!GKEY && store.get('bim.map') !== 'model';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- loading ----------
async function getJSON(url, onBytes) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  const rd = r.body.getReader(); const parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(all));
}

// ---------- time (Europe/Vienna) ----------
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function vienna(ms) {
  const p = {}; for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, sec: +p.hour * 3600 + +p.minute * 60 + +p.second + (ms % 1000) / 1000 };
}
const dayNum = (y, m, d) => Date.UTC(y, m - 1, d) / 864e5;
const hhmm = (s) => { s = Math.round(s / 60) % 1440; return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

let speed = 1, simBase = Date.now(), realBase = performance.now();
const simNow = () => simBase + (performance.now() - realBase) * speed;
function setSpeed(s) { simBase = simNow(); realBase = performance.now(); speed = s; }

// ---------- main ----------
(async function main() {
  let got = [0, 0];
  const msg = () => { $('loadmsg').textContent = `Lade Fahrplan und Stadtmodell… ${((got[0] + got[1]) / 1048576).toFixed(1)} MB`; };
  const [T, M, TER, DIS] = await Promise.all([
    getJSON('data/transit.json', (n) => { got[0] = n; msg(); }),
    GOOGLE ? null : getJSON('data/map.json', (n) => { got[1] = n; msg(); }).catch(() => null),
    GOOGLE ? getJSON('data/terrain.json', (n) => { got[1] = n; msg(); }) : null,
    getJSON('data/districts.json', () => {}).catch(() => []),
  ]);

  // ---- ground height (Google mode): terrain grid from Vienna contour lines + live calibration against the tiles ----
  const H0 = 171.5; // Stephansplatz, m above Adriatic = y 0
  let terr = null, calib = 0;
  if (TER) { const b = atob(TER.h), u = new Uint16Array(b.length / 2); for (let i = 0; i < u.length; i++) u[i] = b.charCodeAt(2 * i) | (b.charCodeAt(2 * i + 1) << 8); terr = { ...TER, u }; }
  function terrain(x, z) {
    if (!terr) return H0;
    const { x0, z0, cell, nx, nz, u, base } = terr;
    let fx = (x - x0) / cell - 0.5, fz = (z - z0) / cell - 0.5;
    fx = Math.min(nx - 1.001, Math.max(0, fx)); fz = Math.min(nz - 1.001, Math.max(0, fz));
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, k = iz * nx + ix;
    const h = (u[k] * (1 - tx) + u[k + 1] * tx) * (1 - tz) + (u[k + nx] * (1 - tx) + u[k + nx + 1] * tx) * tz;
    return base + h / 10;
  }
  const gy = GOOGLE ? (x, z) => terrain(x, z) - H0 + calib : () => 0;

  // ---- timetable prep ----
  const d0 = dayNum(+T.start.slice(0, 4), +T.start.slice(4, 6), +T.start.slice(6));
  const svcOn = T.services.map((b) => (i) => i >= 0 && i < b.length && b[b.length - 1 - i] === '1');
  const pats = T.patterns.map(([line, head, shape, stops, dist, arr, dep]) => {
    const n = stops.length, a = [], b = [];
    // timetable is minute-rounded: spread stops that share a minute by distance between minute changes
    const sm = arr.slice(), anchors = [0];
    for (let i = 1; i < n; i++) if (arr[i] !== arr[i - 1] || dep[i] > arr[i]) anchors.push(i);
    if (anchors[anchors.length - 1] !== n - 1) anchors.push(n - 1);
    for (let k = 0; k + 1 < anchors.length; k++) {
      const i0 = anchors[k], i1 = anchors[k + 1], t0 = dep[i0], t1 = arr[i1], D = dist[i1] - dist[i0];
      for (let i = i0 + 1; i < i1; i++) sm[i] = t0 + (t1 - t0) * (D > 0 ? (dist[i] - dist[i0]) / D : (i - i0) / (i1 - i0));
    }
    for (let i = 0; i < n; i++) {
      if (dep[i] > arr[i]) { a.push(arr[i]); b.push(dep[i]); continue; }
      const prev = i ? sm[i] - b[i - 1] : 120, next = i < n - 1 ? sm[i + 1] - sm[i] : 60;
      const w = Math.max(0, Math.min(12, prev / 3, next / 3));
      a.push(i ? sm[i] - w : sm[i] - 60); b.push(i < n - 1 ? sm[i] + w : sm[i] + 30);
    }
    return { line, head, shape, stops, dist, arr, dep, a, b };
  });
  const trips = T.trips.map(([p, start, svc], id) => ({ id, p: pats[p], pi: p, start, svc, jit: ((id * 2654435761) >>> 0) % 31 - 15, s0: start + pats[p].a[0], s1: start + pats[p].b[pats[p].stops.length - 1] }));
  const tripsByPat = pats.map(() => []); for (const t of trips) tripsByPat[t.pi].push(t);
  const dayHasTrips = Array.from({ length: T.days }, (_, i) => trips.some((t) => svcOn[t.svc](i)));
  function resolveDay(i) {
    if (i >= 0 && i < T.days && dayHasTrips[i]) return { i, fake: false };
    const wd = (((d0 + i) % 7) + 7 + 4) % 7; // 1970-01-01 was Thursday
    for (let k = T.days - 1; k >= 0; k--) if (dayHasTrips[k] && ((d0 + k + 4) % 7) === wd) return { i: k, fake: true };
    return { i: 0, fake: true };
  }
  const shapes = T.shapes;
  function onShape(si, d) {
    const s = shapes[si], n = s.length / 3;
    let lo = 0, hi = n - 1;
    if (d <= s[2]) hi = 1; else if (d >= s[(n - 1) * 3 + 2]) lo = n - 2;
    else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m * 3 + 2] <= d) lo = m; else hi = m; }
    const ax = s[lo * 3], az = s[lo * 3 + 1], ad = s[lo * 3 + 2], bx = s[hi * 3], bz = s[hi * 3 + 1], bd = s[hi * 3 + 2];
    const f = bd > ad ? Math.min(1, Math.max(0, (d - ad) / (bd - ad))) : 0;
    return [ax + (bx - ax) * f, az + (bz - az) * f, Math.atan2(bx - ax, bz - az)];
  }
  // state of trip at service-day second t
  function tripState(tr, t) {
    const p = tr.p, n = p.stops.length;
    let tau = t - tr.start; const o = tr.jit;
    if (tau > p.b[0] + Math.abs(o) && tau < p.a[n - 1] - Math.abs(o)) tau -= o; // de-synchronise minute-rounded times
    if (tau < p.a[0] || tau > p.b[n - 1]) return null;
    for (let i = 0; i < n; i++) {
      if (tau <= p.b[i]) {
        if (tau >= p.a[i] || i === 0) return { at: i, dist: p.dist[i] };
        if (p.a[i] - p.b[i - 1] <= 0) return { at: i, dist: p.dist[i] };
        let f = (tau - p.b[i - 1]) / (p.a[i] - p.b[i - 1]);
        const e = f < 0.5 ? 2 * f * f : 1 - 2 * (1 - f) * (1 - f); f = 0.45 * f + 0.55 * e;
        return { from: i - 1, to: i, dist: p.dist[i - 1] + (p.dist[i] - p.dist[i - 1]) * f };
      }
    }
    return { at: n - 1, dist: p.dist[n - 1] };
  }

  // ---- stations (platforms grouped by name) ----
  const stations = [], stopSt = [];
  const byName = new Map();
  T.stops.forEach(([name, x, z], i) => {
    let list = byName.get(name); if (!list) byName.set(name, list = []);
    let st = list.find((s) => Math.hypot(s.x - x, s.z - z) < 450);
    if (!st) { st = { id: stations.length, name, x, z, stops: [], sx: 0, sz: 0 }; stations.push(st); list.push(st); }
    st.stops.push(i); st.sx += x; st.sz += z; st.x = st.sx / st.stops.length; st.z = st.sz / st.stops.length; stopSt[i] = st.id;
  });
  const stPats = stations.map(() => []);
  pats.forEach((p, pi) => p.stops.forEach((s, k) => stPats[stopSt[s]].push([pi, k])));
  stations.forEach((s) => { s.lines = [...new Set(stPats[s.id].map(([pi]) => pats[pi].line))].sort((a, b) => a - b); });
  const visibleStations = stations.filter((s) => stPats[s.id].length);

  // ---------- three.js scene ----------
  const stage = $('stage');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  stage.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 5, 120000);
  if (GOOGLE) camera.position.set(700, 1500, 2100); else camera.position.set(1800, 5200, 6400);
  const controls = new MapControls(camera, renderer.domElement);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true; controls.dampingFactor = 0.12;
  controls.maxPolarAngle = 1.32; controls.minDistance = 60; controls.maxDistance = GOOGLE ? 16000 : 40000;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = false;

  // ---- Google tiles ----
  let tiles = null;
  const attrEl = $('attr');
  if (GOOGLE) {
    tiles = new TilesRenderer();
    tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: GKEY, autoRefreshToken: true }));
    tiles.registerPlugin(new ReorientationPlugin({ lat: 48.2085 * Math.PI / 180, lon: 16.3731 * Math.PI / 180, height: H0 + 47.5 }));
    tiles.registerPlugin(new TileCompressionPlugin());
    tiles.registerPlugin(new UnloadTilesPlugin());
    tiles.registerPlugin(new TilesFadePlugin());
    tiles.addEventListener('load-error', (e) => {
      if (tiles.root) return;
      attrEl.hidden = false;
      attrEl.textContent = 'Google 3D konnte nicht geladen werden. Schlüssel und „Map Tiles API“ prüfen.';
      $('hint')?.remove();
      console.error(e.error || e);
    });
    // tiles come with X west / Z north; our frame is X east / Z south
    const holder = new THREE.Group(); holder.rotation.y = Math.PI; holder.add(tiles.group); scene.add(holder);
    tiles.setCamera(camera);
  }

  const hemi = new THREE.HemisphereLight(0xffffff, 0x334455, 1.6); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-3000, 6000, 2000); scene.add(sun);

  const PAL = {
    dark: { bg: 0x0b1113, ground: 0x0e1618, built: 0x141f22, water: 0x0e3446, green: 0x11261b, forest: 0x0f2117, field: 0x172019, rail: 0x1a1d20, road: 0x34484f, minor: 0x223035, dist: 0x3b5058, bld: 0x324750, track: 0x8a2029, trackHi: 0xff3b45, stn: 0xdfe8e6, fog: 0x0b1113 },
    light: { bg: 0xe4e9e6, ground: 0xeceeea, built: 0xe2e4df, water: 0x97c3dc, green: 0xc6e0bc, forest: 0xadd0a2, field: 0xe6e8d2, rail: 0xd9d6d0, road: 0xffffff, minor: 0xfafaf8, dist: 0xa8b3af, bld: 0xf4f3ef, track: 0xe79aa0, trackHi: 0xe3000f, stn: 0x1b2426, fog: 0xe4e9e6 },
  };
  const mat = {
    ground: new THREE.MeshLambertMaterial(), water: new THREE.MeshLambertMaterial(), green: new THREE.MeshLambertMaterial(),
    forest: new THREE.MeshLambertMaterial(), field: new THREE.MeshLambertMaterial(), rail: new THREE.MeshLambertMaterial(), built: new THREE.MeshLambertMaterial(),
    bld: new THREE.MeshLambertMaterial(), road: new THREE.LineBasicMaterial(), minor: new THREE.LineBasicMaterial(), dist: new THREE.LineBasicMaterial({ transparent: true, opacity: 0.8 }),
    stn: new THREE.MeshBasicMaterial(),
  };
  scene.fog = GOOGLE ? null : new THREE.Fog(0, 18000, 60000);

  if (!GOOGLE) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200000, 200000), mat.ground);
    ground.rotation.x = -Math.PI / 2; ground.position.y = -2; scene.add(ground);
  }

  // ---- map layers ----
  let flatOrder = 0;
  for (const k of ['ground', 'water', 'green', 'forest', 'field', 'rail', 'built', 'road', 'minor', 'dist']) { mat[k].depthWrite = false; mat[k].side = THREE.DoubleSide; }
  function polyMesh(polys, material, y) {
    const pos = [];
    for (const f of polys) {
      const pts = []; for (let i = 0; i < f.length; i += 2) pts.push(new THREE.Vector2(f[i], f[i + 1]));
      if (pts.length < 3) continue;
      let tri; try { tri = THREE.ShapeUtils.triangulateShape(pts, []); } catch { continue; }
      for (const t of tri) for (const k of t) pos.push(pts[k].x, y, pts[k].y);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, material); m.renderOrder = ++flatOrder; scene.add(m); return m;
  }
  function lineMesh(lines, material, y) {
    const pos = [];
    for (const l of lines) for (let i = 0; i + 3 < l.length; i += 2) pos.push(l[i], y, l[i + 1], l[i + 2], y, l[i + 3]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.LineSegments(g, material); m.renderOrder = ++flatOrder; scene.add(m); return m;
  }
  function buildings(list) {
    const pos = [], nor = [];
    for (const b of list) {
      const h = b[0], pts = [];
      for (let i = 1; i < b.length; i += 2) pts.push(new THREE.Vector2(b[i], b[i + 1]));
      if (pts.length < 3) continue;
      if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
      let tri; try { tri = THREE.ShapeUtils.triangulateShape(pts, []); } catch { continue; }
      for (const t of tri) for (const k of [t[0], t[2], t[1]]) { pos.push(pts[k].x, h, pts[k].y); nor.push(0, 1, 0); }
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length];
        const nx = c.y - a.y, nz = -(c.x - a.x), L = Math.hypot(nx, nz) || 1;
        const v = [[a.x, 0, a.y], [c.x, 0, c.y], [c.x, h, c.y], [a.x, 0, a.y], [c.x, h, c.y], [a.x, h, a.y]];
        for (const q of v) { pos.push(...q); nor.push(-nx / L, 0, -nz / L); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    mat.bld.side = THREE.DoubleSide;
    const bm = new THREE.Mesh(g, mat.bld); bm.renderOrder = 20; scene.add(bm);
    return bm;
  }
  if (M) {
    const L = M.land || {};
    [['built', -1.6], ['field', -1.5], ['rail', -1.4], ['forest', -1.3], ['green', -1.2], ['water', -0.9]].forEach(([k, y]) => polyMesh(L[k] || [], mat[k], y));
    lineMesh(M.minor || [], mat.minor, -0.5);
    lineMesh(M.roads || [], mat.road, -0.4);
    const outl = (M.districts || []).map((d) => d.p.concat(d.p.slice(0, 2)));
    lineMesh(outl, mat.dist, -0.3);
  }
  // ---- buildings: 1 km tiles, loaded around the view and dropped when far away ----
  const bTiles = new Map(); // key -> {mesh|null, cx, cz}
  let bIndex = null, bBusy = 0;
  if (!GOOGLE) getJSON('data/b/index.json', () => {}).then((ix) => { bIndex = ix; }).catch(() => {});
  function updateBuildings() {
    if (!bIndex) return;
    const T0 = bIndex.tile, tx = controls.target.x, tz = controls.target.z;
    const d = camera.position.distanceTo(controls.target);
    const R = d > 14000 ? 0 : Math.min(3600, Math.max(1300, d * 0.5));
    const want = [];
    for (const key of bIndex.tiles) {
      const [ix, iz] = key.split('_').map(Number), cx = (ix + 0.5) * T0, cz = (iz + 0.5) * T0;
      const dist = Math.hypot(cx - tx, cz - tz);
      const have = bTiles.get(key);
      if (dist < R + T0 * 0.7) { if (!have) want.push([dist, key, cx, cz]); }
      else if (have && have.mesh && dist > R * 1.6 + T0 * 1.5) { scene.remove(have.mesh); have.mesh.geometry.dispose(); bTiles.delete(key); }
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, key, cx, cz] of want) {
      if (bBusy >= 3) break;
      const rec = { mesh: null, cx, cz }; bTiles.set(key, rec); bBusy++;
      getJSON('data/b/' + key + '.json', () => {}).then((list) => {
        if (bTiles.get(key) === rec) rec.mesh = buildings(list);
      }).catch(() => bTiles.delete(key)).finally(() => { bBusy--; });
    }
  }

  // ---- tracks per line ----
  const lineTracks = T.lines.map(() => []);
  const seenShape = new Set();
  pats.forEach((p) => {
    const key = p.line + ':' + p.shape; if (seenShape.has(key)) return; seenShape.add(key);
    const s = shapes[p.shape]; const arr = lineTracks[p.line];
    for (let i = 0; i + 5 < s.length; i += 3) {
      // in Google mode split long segments so the line can follow the terrain
      const n = GOOGLE ? Math.max(1, Math.ceil(Math.hypot(s[i + 3] - s[i], s[i + 4] - s[i + 1]) / 40)) : 1;
      for (let k = 0; k < n; k++) arr.push(s[i] + (s[i + 3] - s[i]) * k / n, 0, s[i + 1] + (s[i + 4] - s[i + 1]) * k / n, s[i] + (s[i + 3] - s[i]) * (k + 1) / n, 0, s[i + 1] + (s[i + 4] - s[i + 1]) * (k + 1) / n);
    }
  });
  const trackMats = [], trackObjs = [], trackGeos = [];
  function setTrackHeights() {
    lineTracks.forEach((arr, li) => {
      const a = arr.slice(); for (let i = 0; i < a.length; i += 3) a[i + 1] = gy(a[i], a[i + 2]) + (GOOGLE ? 1.5 : 0.6);
      trackGeos[li].setPositions(a);
    });
  }
  lineTracks.forEach((arr, li) => {
    const g = new LineSegmentsGeometry(); trackGeos[li] = g;
    // over photo tiles (trees, cars) the track is drawn on top so it never disappears
    const m = new LineMaterial({ linewidth: 2.2, transparent: true, depthWrite: false, depthTest: !GOOGLE });
    const o = new LineSegments2(g, m); o.renderOrder = 30; scene.add(o); trackMats[li] = m; trackObjs[li] = o;
  });
  setTrackHeights();

  // ---- stations ----
  const stGeo = new THREE.CylinderGeometry(1, 1, 1, 14);
  const stMesh = new THREE.InstancedMesh(stGeo, mat.stn, visibleStations.length);
  stMesh.renderOrder = 32; scene.add(stMesh);

  // ---- trams ----
  const MAXT = 900;
  const tramGeo = new THREE.BoxGeometry(2.65, 3.4, 34); tramGeo.translate(0, 1.7, 0);
  const tramMat = new THREE.MeshLambertMaterial({ emissive: 0x330000 });
  const trams = new THREE.InstancedMesh(tramGeo, tramMat, MAXT);
  trams.instanceMatrix.setUsage(THREE.DynamicDrawUsage); trams.frustumCulled = false; scene.add(trams);
  const cMove = new THREE.Color(0xe3000f), cHalt = new THREE.Color(0xffa31a), cSel = new THREE.Color(0xffffff);
  for (let i = 0; i < MAXT; i++) trams.setColorAt(i, cMove);

  // line label textures
  const labelMats = T.lines.map((name) => {
    const c = document.createElement('canvas'); const w = name.length > 2 ? 112 : 84; c.width = w; c.height = 60;
    const g = c.getContext('2d'); g.fillStyle = '#e3000f'; g.beginPath(); g.roundRect(3, 3, w - 6, 54, 12); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke();
    g.fillStyle = '#fff'; g.font = '800 36px "Inter Tight", Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(name, w / 2, 32);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const m = new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true }); m.userData.w = w / 60;
    return m;
  });
  const sprites = [];
  function sprite(i) {
    if (!sprites[i]) { const s = new THREE.Sprite(labelMats[0]); s.renderOrder = 5; s.center.set(0.5, -0.25); scene.add(s); sprites[i] = s; }
    return sprites[i];
  }

  // ---- theme ----
  function applyTheme() {
    const attr = document.documentElement.dataset.theme;
    const dark = attr ? attr === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    const P = dark ? PAL.dark : PAL.light;
    renderer.setClearColor(GOOGLE ? (dark ? 0x1d2a33 : 0xb9cfdd) : P.bg); if (scene.fog) scene.fog.color.set(P.fog);
    for (const k of ['ground', 'water', 'green', 'forest', 'field', 'rail', 'built', 'dist']) mat[k].color.set(P[k]);
    mat.bld.color.set(P.bld); mat.road.color.set(P.road); mat.minor.color.set(P.minor); mat.stn.color.set(P.stn);
    hemi.intensity = dark ? 1.1 : 2.2; sun.intensity = dark ? 0.9 : 1.6;
    PAL.cur = P; styleTracks();
  }
  new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

  // ---- filters / selection ----
  const filter = new Set();
  let sel = null; // {type:'tram', trip} | {type:'station', st}
  let follow = false;
  function styleTracks() {
    const P = PAL.cur; if (!P) return;
    trackMats.forEach((m, li) => {
      const hi = filter.has(li) || (sel && sel.type === 'tram' && sel.trip.p.line === li);
      const dim = filter.size && !filter.has(li);
      m.color.set(hi ? P.trackHi : P.track); m.linewidth = hi ? 4 : 2.2; m.opacity = dim ? 0.18 : 1;
      trackObjs[li].renderOrder = hi ? 31 : 30;
    });
  }
  applyTheme();

  const linesEl = $('lines');
  linesEl.innerHTML = '<button class="btn" id="all" type="button">Alle</button>' + T.lines.map((n, i) => `<button class="ln" data-li="${i}" aria-pressed="false" type="button">${esc(n)}</button>`).join('');
  function syncChips() {
    linesEl.querySelectorAll('.ln').forEach((b) => { const on = filter.has(+b.dataset.li); b.setAttribute('aria-pressed', on); b.classList.toggle('off', filter.size > 0 && !on); });
    styleTracks();
  }
  linesEl.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'all') filter.clear(); else { const li = +b.dataset.li; filter.has(li) ? filter.delete(li) : filter.add(li); }
    syncChips();
  });

  // ---- UI controls ----
  document.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => {
    setSpeed(+b.dataset.speed); document.querySelectorAll('[data-speed]').forEach((x) => x.setAttribute('aria-pressed', x === b));
  }));
  $('now').addEventListener('click', () => { simBase = Date.now(); realBase = performance.now(); setSpeed(1); document.querySelectorAll('[data-speed]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.speed === '1')); });
  let is3D = true;
  $('view').addEventListener('click', () => {
    is3D = !is3D; $('view').textContent = is3D ? '3D' : '2D'; $('view').setAttribute('aria-pressed', is3D);
    const off = camera.position.clone().sub(controls.target); const r = off.length();
    controls.maxPolarAngle = is3D ? 1.32 : 0.001;
    const az = Math.atan2(off.x, off.z), pol = is3D ? 0.95 : 0.001;
    flyTo(controls.target.clone(), new THREE.Vector3(Math.sin(pol) * Math.sin(az), Math.cos(pol), Math.sin(pol) * Math.cos(az)).multiplyScalar(r));
  });
  const dlg = $('mapdlg');
  $('mapsrc').textContent = GOOGLE ? 'Karte: Google 3D' : 'Karte: Stadtmodell';
  $('mapsrc').addEventListener('click', () => { dlg.hidden = !dlg.hidden; if (!dlg.hidden) $('gkey').focus(); });
  $('gkey').value = store.get('bim.gkey') || '';
  dlg.querySelector(`input[name=src][value=${GOOGLE ? 'google' : 'model'}]`).checked = true;
  dlg.addEventListener('submit', (e) => {
    e.preventDefault();
    const k = $('gkey').value.trim(), src = dlg.querySelector('input[name=src]:checked').value;
    if (src === 'google' && !k && !CFG.googleMapsApiKey) { $('gmsg').textContent = 'Für Google 3D wird ein API-Schlüssel gebraucht.'; return; }
    store.set('bim.gkey', k || null); store.set('bim.map', src === 'model' ? 'model' : null);
    location.reload();
  });
  const more = $('more');
  $('toggle').addEventListener('click', () => { more.hidden = !more.hidden; $('toggle').textContent = more.hidden ? 'Mehr' : 'Weniger'; $('toggle').setAttribute('aria-expanded', !more.hidden); });
  if (innerWidth < 700) $('toggle').click();

  // search
  const results = $('results');
  $('search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (q.length < 2) { results.innerHTML = ''; return; }
    const hits = visibleStations.filter((s) => s.name.toLowerCase().includes(q)).sort((a, b) => a.name.toLowerCase().indexOf(q) - b.name.toLowerCase().indexOf(q) || a.name.localeCompare(b.name)).slice(0, 8);
    results.innerHTML = hits.length ? hits.map((s) => `<li><button type="button" data-st="${s.id}">${esc(s.name)} <span class="muted">${s.lines.map((l) => esc(T.lines[l])).join(' · ')}</span></button></li>`).join('') : '<li class="muted" style="padding:8px">Keine Haltestelle gefunden</li>';
  });
  results.addEventListener('click', (e) => {
    const b = e.target.closest('[data-st]'); if (!b) return;
    results.innerHTML = ''; $('search').value = '';
    selectStation(stations[+b.dataset.st], true);
  });

  // ---- camera flights ----
  let flight = null;
  function flyTo(target, offset, ms = 1100) {
    flight = { t0: performance.now(), ms, a: controls.target.clone(), b: target, oa: camera.position.clone().sub(controls.target), ob: offset };
  }
  function focusOn(x, z, r = 1400) {
    const off = camera.position.clone().sub(controls.target).normalize().multiplyScalar(r);
    flyTo(new THREE.Vector3(x, 0, z), off);
  }

  // ---- panel ----
  const panel = $('panel'), pbody = $('pbody'), ptitle = $('ptitle');
  $('pclose').addEventListener('click', () => { sel = null; follow = false; panel.classList.remove('open'); styleTracks(); });
  function selectTram(trip) { sel = { type: 'tram', trip }; follow = false; panel.classList.add('open'); styleTracks(); renderPanel(true); }
  function selectStation(st, fly) { sel = { type: 'station', st }; follow = false; panel.classList.add('open'); styleTracks(); renderPanel(true); if (fly) focusOn(st.x, st.z, 1100); }
  pbody.addEventListener('click', (e) => {
    const f = e.target.closest('#follow'); if (f) { follow = !follow; renderPanel(); return; }
    const fl = e.target.closest('#showline'); if (fl) { filter.clear(); filter.add(sel.trip.p.line); syncChips(); return; }
    const s = e.target.closest('[data-st]'); if (s) { selectStation(stations[+s.dataset.st], true); return; }
    const t = e.target.closest('[data-trip]'); if (t) {
      const tr = trips[+t.dataset.trip]; selectTram(tr); const k = curTramPos.get(tr.id); if (k) focusOn(k[0], k[1], 900);
    }
  });

  let ctx = null; // current time context
  // ---------- realtime (Wiener Linien monitor via worker) ----------
  const RT_URL = (CFG.realtimeUrl || '').trim().replace(/\/+$/, '');
  const rt = { on: !!RT_URL, ok: false, err: false, t: 0, idx: new Map(), matched: 0 };
  const LAT0 = 48.2085, LON0 = 16.3731, KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KY = 110574;
  const norm = (x) => x.toLowerCase().replace(/^wien\s+/, '').replace(/[^a-zäöüß0-9]+/g, ' ').trim();
  function dayEpoch(dn) { // Unix seconds of Vienna midnight for day number dn (days since 1970-01-01)
    const noon = dn * 86400000 + 43200000, off = vienna(noon).sec - 43200;
    return dn * 86400 - off;
  }
  async function loadRT() {
    if (!RT_URL || document.hidden) return;
    try {
      const r = await fetch(RT_URL + '/network', { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || r.status);
      const idx = new Map();
      for (const [, lon, lat, lines] of d.s) {
        if (lon == null) continue;
        const x = (lon - LON0) * KX, z = (LAT0 - lat) * KY;
        for (const [line, towards, deps] of lines) for (const [plan, dl] of deps) {
          if (dl == null) continue;
          const k = line + '|' + plan; let a = idx.get(k); if (!a) idx.set(k, a = []);
          a.push({ x, z, tw: norm(towards), dl });
        }
      }
      Object.assign(rt, { ok: true, err: false, t: d.t, idx });
      matchRT();
    } catch (e) { rt.err = true; console.warn('Echtzeit:', e); }
  }
  // give every running trip the delay reported for one of its next stops
  function matchRT() {
    if (!rt.ok || !ctx) return;
    const nowE = Date.now() / 1000; let n = 0;
    for (const [dI, t, dn] of ctx.days) {
      if (ctx.fake) continue;
      const base = dayEpoch(dn);
      for (const tr of trips) {
        if (t < tr.s0 - 1200 || t > tr.s1 + 1800 || !svcOn[tr.svc](dI)) continue;
        const p = tr.p, ln = T.lines[p.line], hd = norm(p.head), last = p.stops.length - 1;
        let tried = 0;
        for (let k = 0; k <= last && tried < 5; k++) {
          const plan = base + tr.start + p.dep[k];
          if (plan + (tr.delay || 0) < nowE - 90) continue;
          tried++;
          const c = rt.idx.get(ln + '|' + plan); if (!c) continue;
          const [sx, sz] = [T.stops[p.stops[k]][1], T.stops[p.stops[k]][2]];
          const hit = c.filter((o) => Math.hypot(o.x - sx, o.z - sz) < 160).sort((a, b) => (b.tw === hd) - (a.tw === hd) || (hd.includes(b.tw) || b.tw.includes(hd)) - (hd.includes(a.tw) || a.tw.includes(hd)))[0];
          if (hit) { tr.delay = hit.dl; tr.rtAt = nowE; n++; break; }
        }
        if (tr.rtAt && nowE - tr.rtAt > 300) { tr.delay = 0; tr.rtAt = 0; }
      }
    }
    rt.matched = n;
  }
  if (RT_URL) { setInterval(loadRT, 30000); setInterval(matchRT, 10000); document.addEventListener('visibilitychange', loadRT); }
  let rtLive = false;
  const fmtDelay = (d) => { const m = Math.round(d / 60); return m === 0 ? 'pünktlich' : (m > 0 ? '+' + m : '−' + -m) + ' min'; };
  const delayCls = (d) => (d >= 300 ? 'late2' : d >= 120 ? 'late' : '');

  function timeCtx() {
    const v = vienna(simNow());
    const today = dayNum(v.y, v.m, v.d) - d0;
    const A = resolveDay(today), B = resolveDay(today - 1);
    const dn = dayNum(v.y, v.m, v.d);
    return { v, t: v.sec, days: [[A.i, v.sec, dn], [B.i, v.sec + 86400, dn - 1]], fake: A.fake, wd: WD[new Date(Date.UTC(v.y, v.m - 1, v.d)).getUTCDay()] };
  }
  const setHTML = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } };
  function renderPanel(scroll) {
    if (!sel) return;
    if (sel.type === 'tram') {
      const tr = sel.trip, p = tr.p, cur = curState.get(tr.id);
      const off = cur ? cur.off : 0, t = ctx.t + off, D = rtLive && tr.rtAt ? tr.delay : 0;
      const st = cur && cur.s; const n = p.stops.length;
      setHTML(ptitle, `<h2><span class="badge">${esc(T.lines[p.line])}</span> → ${esc(p.head)}</h2><div class="muted">Fahrt ab ${esc(T.stops[p.stops[0]][0])} um ${hhmm(tr.start + p.dep[0])}</div>`);
      let status = 'Nicht im Einsatz.';
      if (st) status = st.at != null ? `<b>Hält</b> bei ${esc(T.stops[p.stops[st.at]][0])}` : `<b>Fährt</b> zu ${esc(T.stops[p.stops[st.to]][0])}, an ${hhmm(tr.start + p.arr[st.to] + D)}`;
      const src = rtLive && tr.rtAt ? `<span class="dl ${delayCls(D)}">Echtzeit: ${fmtDelay(D)}</span>` : rt.ok ? 'Laut Fahrplan · für diesen Zug keine Echtzeitdaten' : 'Laut Fahrplan · keine Echtzeit-Verspätung';
      const nextI = st ? (st.at != null ? st.at : st.to) : n;
      setHTML(pbody, `<div class="status">${status}<div class="muted">${src}</div></div>
        <div class="row" style="margin:0 0 8px"><button id="follow" type="button" aria-pressed="${follow}">${follow ? 'Folgt…' : 'Zug folgen'}</button><button id="showline" type="button">Linie ${esc(T.lines[p.line])} hervorheben</button></div>
        <ul class="stoplist">${p.stops.map((s, i) => {
          const tt = tr.start + p.arr[i] + (i >= nextI ? D : 0), mins = Math.round((tt - t) / 60);
          const cls = i < nextI ? 'past' : (st && st.at === i ? 'here' : '');
          return `<li class="${cls}" data-st="${stopSt[s]}"><span class="pin"></span><span>${esc(T.stops[s][0])}</span><span class="tm">${i >= nextI && Math.abs(D) >= 60 ? `<s class="muted">${hhmm(tt - D)}</s> ` : ''}${hhmm(tt)}${i >= nextI && mins >= 0 ? `<small>${mins === 0 ? 'jetzt' : 'in ' + mins + ' min'}</small>` : ''}</span></li>`;
        }).join('')}</ul>`);
      if (scroll) { const h = pbody.querySelector('li:not(.past)'); pbody.scrollTop = h ? Math.max(0, h.offsetTop - 120) : 0; }
    } else {
      const s = sel.st, deps = [];
      for (const [dI, t] of ctx.days) {
        for (const [pi, k] of stPats[s.id]) {
          const p = pats[pi]; if (k === p.stops.length - 1) continue;
          if (filter.size && !filter.has(p.line)) continue;
          for (const tr of tripsByPat[pi]) {
            if (!svcOn[tr.svc](dI)) continue;
            const D = rtLive && tr.rtAt ? tr.delay : 0, dt = tr.start + p.dep[k] + D - t;
            if (dt >= -30 && dt < 5400) deps.push({ dt, tr, p, D, live: rtLive && !!tr.rtAt });
          }
        }
      }
      deps.sort((a, b) => a.dt - b.dt);
      setHTML(ptitle, `<h2>${esc(s.name)}</h2><div class="row" style="margin-top:6px">${s.lines.map((l) => `<span class="badge">${esc(T.lines[l])}</span>`).join('')}</div>`);
      setHTML(pbody, `<p class="muted" style="margin:8px 0 2px">Abfahrten in den nächsten 90 Minuten${filter.size ? ' (gefilterte Linien)' : ''}${rt.ok ? ', mit Echtzeit wo verfügbar' : ', laut Fahrplan'}</p>` + (deps.length ? deps.slice(0, 40).map((d) => {
        const m = Math.round(d.dt / 60);
        return `<div class="dep" data-trip="${d.tr.id}"><span class="badge">${esc(T.lines[d.p.line])}</span><span class="to">${esc(d.p.head)}</span><span class="tm">${m <= 0 ? 'jetzt' : m + ' min'}<small>${d.live ? `<span class="dl ${delayCls(d.D)}">${Math.abs(d.D) >= 60 ? fmtDelay(d.D) : 'live'}</span> ` : ''}${hhmm(ctx.t + d.dt)}</small></span></div>`;
      }).join('') : '<p class="muted">Derzeit keine Abfahrten laut Fahrplan.</p>'));
    }
  }

  // ---- resize ----
  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    trackMats.forEach((m) => m.resolution.set(w, h));
    if (tiles) tiles.setResolutionFromRenderer(camera, renderer);
  }
  addEventListener('resize', resize); resize();

  // ---- picking (screen space) ----
  const curTramPos = new Map(), curState = new Map();
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const r = renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3();
    const proj = (x, y, z) => { v.set(x, y, z).project(camera); return v.z > 1 ? null : [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height]; };
    let best = null, bd = 30;
    for (const [id, [x, z]] of curTramPos) { const q = proj(x, gy(x, z) + 4, z); if (!q) continue; const d = Math.hypot(q[0] - e.clientX, q[1] - e.clientY); if (d < bd) { bd = d; best = id; } }
    if (best != null) { selectTram(trips[best]); return; }
    let bs = null; bd = 24;
    for (const s of visibleStations) { const q = proj(s.x, gy(s.x, s.z), s.z); if (!q) continue; const d = Math.hypot(q[0] - e.clientX, q[1] - e.clientY); if (d < bd) { bd = d; bs = s; } }
    if (bs) selectStation(bs, false);
  });

  // ---- labels (HTML overlay) ----
  const labelsEl = $('labels');
  const LMS = (DIS || []).map((d) => [d.nr + '. ' + d.n, d.c[0], d.c[1]]);
  const pool = [];
  function labelEl(i) { if (!pool[i]) { const d = document.createElement('div'); labelsEl.appendChild(d); pool[i] = d; } return pool[i]; }

  // ---- calibrate terrain grid against the photo mesh (absorbs geoid offset) ----
  const ray = new THREE.Raycaster(); ray.firstHitOnly = true;
  const samples = []; let lastCal = 0, usedCalib = 0;
  function calibrate(now) {
    if (now - lastCal < 600 || !tiles.root) return; lastCal = now;
    const near = visibleStations.filter((st) => Math.hypot(st.x - controls.target.x, st.z - controls.target.z) < 1500);
    if (!near.length) return;
    const st = near[(Math.random() * near.length) | 0], base = terrain(st.x, st.z) - H0;
    ray.set(new THREE.Vector3(st.x, base + calib + 400, st.z), new THREE.Vector3(0, -1, 0));
    const hit = ray.intersectObject(tiles.group, true)[0];
    if (!hit || Math.abs(hit.point.y - base) > 80) return;
    samples.push(hit.point.y - base); if (samples.length > 31) samples.shift();
    if (samples.length < 5) return;
    calib = [...samples].sort((a, b) => a - b)[samples.length >> 1];
    if (Math.abs(calib - usedCalib) > 0.7) { usedCalib = calib; setTrackHeights(); }
  }

  // ---------- frame loop ----------
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), ps = new THREE.Vector3(), vv = new THREE.Vector3();
  let lastUi = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    ctx = timeCtx();
    if (flight) {
      let f = Math.min(1, (now - flight.t0) / flight.ms); f = f < 0.5 ? 4 * f * f * f : 1 - (-2 * f + 2) ** 3 / 2;
      controls.target.lerpVectors(flight.a, flight.b, f);
      camera.position.copy(controls.target).add(vv.lerpVectors(flight.oa, flight.ob, f));
      if (f >= 1) flight = null;
    }
    const camDist = camera.position.distanceTo(controls.target);
    const scale = Math.min(7, Math.max(1, camDist / 700));

    // trams
    let n = 0, halting = 0, late = 0; rtLive = rt.ok && Math.abs(simNow() - Date.now()) < 120000; curTramPos.clear(); curState.clear();
    for (const [dI, t] of ctx.days) {
      for (const tr of trips) {
        const te = t - (rtLive && tr.rtAt ? tr.delay : 0);
        if (te < tr.s0 || te > tr.s1 || !svcOn[tr.svc](dI)) continue;
        const s = tripState(tr, te); if (!s) continue;
        const visible = !filter.size || filter.has(tr.p.line);
        if (rtLive && tr.rtAt && tr.delay >= 180) late++;
        curState.set(tr.id, { s, off: t - ctx.t });
        if (!visible || n >= MAXT) continue;
        const [x, z, hd] = onShape(tr.p.shape, s.dist);
        curTramPos.set(tr.id, [x, z]);
        q.setFromAxisAngle(up, hd); sc.set(scale, scale, Math.min(scale, 3.2)); ps.set(x, gy(x, z) + 0.8, z);
        mtx.compose(ps, q, sc); trams.setMatrixAt(n, mtx);
        const isSel = sel && sel.type === 'tram' && sel.trip.id === tr.id;
        trams.setColorAt(n, isSel ? cSel : s.at != null ? cHalt : cMove);
        if (s.at != null) halting++;
        const sp = sprite(n); sp.visible = camDist < 5500 || (filter.size > 0 && camDist < 16000) || isSel; sp.material = labelMats[tr.p.line];
        const hh = isSel ? 0.042 : 0.028; sp.scale.set(hh * sp.material.userData.w, hh, 1); sp.position.set(x, gy(x, z) + 3.4 * scale + 2, z);
        if (isSel && follow) { const dx = x - controls.target.x, dz = z - controls.target.z; controls.target.x += dx; controls.target.z += dz; camera.position.x += dx; camera.position.z += dz; }
        n++;
      }
    }
    trams.count = n; trams.instanceMatrix.needsUpdate = true; if (trams.instanceColor) trams.instanceColor.needsUpdate = true;
    for (let i = n; i < sprites.length; i++) if (sprites[i]) sprites[i].visible = false;

    // stations
    const ss = Math.min(5, Math.max(1, camDist / 900));
    visibleStations.forEach((s, i) => { mtx.compose(ps.set(s.x, gy(s.x, s.z) + 0.4, s.z), q.identity(), sc.set(7 * ss, 1.2, 7 * ss)); stMesh.setMatrixAt(i, mtx); });
    stMesh.instanceMatrix.needsUpdate = true;

    if (GOOGLE) {
      // keep the orbit point on the ground while panning over hills
      const ty = gy(controls.target.x, controls.target.z), dy = (ty - controls.target.y) * 0.15;
      controls.target.y += dy; camera.position.y += dy;
    }
    if (!GOOGLE && (frame.bt = (frame.bt || 0) + 1) % 20 === 0) updateBuildings();
    controls.update();
    if (tiles) { camera.updateMatrixWorld(); tiles.update(); calibrate(now); }
    renderer.render(scene, camera);

    // labels + UI every ~250ms
    if (now - lastUi > 250) {
      lastUi = now;
      const w = innerWidth, h = innerHeight, used = new Set(); let li = 0;
      const place = (x, z, text, cls) => {
        vv.set(x, gy(x, z), z).project(camera); if (vv.z > 1 || Math.abs(vv.x) > 1.05 || Math.abs(vv.y) > 1.05) return;
        const sx = (vv.x + 1) / 2 * w, sy = (1 - vv.y) / 2 * h, key = Math.round(sx / 130) + ':' + Math.round(sy / 26);
        if (used.has(key)) return; used.add(key);
        const d = labelEl(li++); d.className = cls; d.textContent = text; d.style.left = sx + 'px'; d.style.top = sy + 'px'; d.style.display = '';
      };
      if (sel && sel.type === 'station') place(sel.st.x, sel.st.z, sel.st.name, 'sl');
      if (camDist < 3200) {
        const cand = visibleStations.map((s) => [s, (s.x - camera.position.x) ** 2 + (s.z - camera.position.z) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, 70);
        for (const [s] of cand) place(s.x, s.z, s.name, 'sl');
      } else for (const [t, x, z] of LMS) place(x, z, t, 'sl lm');
      for (let i = li; i < pool.length; i++) pool[i].style.display = 'none';

      { const c = Math.floor(ctx.t); $('clock').textContent = [c / 3600, (c / 60) % 60, c % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join(':'); }
      $('date').textContent = `${ctx.wd}, ${ctx.v.d}.${ctx.v.m}.${ctx.v.y}${speed > 1 ? ' · ' + speed + '× Zeitraffer' : ''}`;
      if (tiles && tiles.root) {
        const a = tiles.getAttributions().filter((x) => x.type === 'string').map((x) => x.value).join(' · ');
        attrEl.hidden = false; attrEl.textContent = 'Google' + (a ? ' · ' + a : '');
        $('hint')?.remove();
      }
      $('count').textContent = curState.size;
      if (rtLive) { $('halt').textContent = late; $('haltl').textContent = '≥ 3 min verspätet'; } else $('halt').textContent = halting;
      const rtTxt = !rt.on ? '<b>Verspätungen</b> sind nicht enthalten (Echtzeit nicht eingerichtet).'
        : rt.ok && !rtLive ? '<b>Echtzeit</b> pausiert, solange Zeitraffer oder eine andere Uhrzeit aktiv ist.'
        : rt.ok ? `<b class="ok">Echtzeit aktiv</b>: ${rt.matched} Züge mit Verspätungsdaten, Stand ${hhmm(rt.t - dayEpoch(dayNum(ctx.v.y, ctx.v.m, ctx.v.d)))}${rt.err ? ' (Aktualisierung gestört)' : ''}.`
          : rt.err ? '<b>Echtzeit</b> derzeit nicht erreichbar, Positionen laut Fahrplan.' : 'Echtzeit wird geladen…';
      $('note').innerHTML = (ctx.fake
        ? 'Für dieses Datum liegt kein Fahrplan vor – gezeigt wird ein Wochentag mit gleichem Fahrplan. '
        : 'Positionen aus dem Fahrplan, ') + rtTxt;
      if (now - (renderPanel.last || 0) > 1000) { renderPanel.last = now; renderPanel(false); }
    }
  }
  $('load').remove();
  requestAnimationFrame(frame);
  ctx = timeCtx(); loadRT();
})().catch((e) => { $('loadmsg').textContent = 'Fehler beim Laden: ' + e.message; console.error(e); });

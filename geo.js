// Geography, routing and noise helpers.
import { CAPITALS, EDGES, RIVERS, ZONES, BIOMES } from './data.js';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export function hashStr(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// Perlin noise
const PERM = new Uint8Array(512);
{ const r = rng(1337); const p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
const g2 = (h, x, y) => { switch (h & 7) { case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y; case 4: return x; case 5: return -x; case 6: return y; default: return -y; } };
export function noise2(x, y) {
  const fx = Math.floor(x), fy = Math.floor(y); const X = fx & 255, Y = fy & 255; x -= fx; y -= fy;
  const u = fade(x), v = fade(y); const a = PERM[X] + Y, b = PERM[X + 1] + Y;
  return 0.75 * lerp(lerp(g2(PERM[a], x, y), g2(PERM[b], x - 1, y), u), lerp(g2(PERM[a + 1], x, y - 1), g2(PERM[b + 1], x - 1, y - 1), u), v);
}
export function fbm(x, y, oct = 4) { let a = 0, f = 1, amp = 0.5; for (let i = 0; i < oct; i++) { a += amp * noise2(x * f, y * f); f *= 2.03; amp *= 0.5; } return a * 1.6; }

export function pip(lon, lat, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

export function biomeAt(lat, lon) {
  const Z = ZONES;
  if (pip(lon, lat, Z.himalaya) || pip(lon, lat, Z.nehimal) || pip(lon, lat, Z.shivalik)) return 'hill';
  if (pip(lon, lat, Z.wghats)) return 'ghat';
  if (pip(lon, lat, Z.eghats)) return 'eghat';
  if (pip(lon, lat, Z.rann) || pip(lon, lat, Z.thar)) return 'desert';
  if (pip(lon, lat, Z.aravalli)) return 'rocky';
  if (pip(lon, lat, Z.ne)) return 'nehill';
  if ((lat < 13.3 && lon < 77.0) || (lon < 73.4 && lat < 21.5 && lat > 14.5) || (lon < 73.25 && lat < 21.5)) return 'coast';
  if (pip(lon, lat, Z.gangetic)) return 'plain';
  if (pip(lon, lat, Z.deccan)) return 'plateau';
  return 'plain';
}

export function km(a, b) {
  const R = 6371, d2r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * d2r, dLon = (b.lon - a.lon) * d2r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * d2r) * Math.cos(b.lat * d2r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
export function bearing(a, b) { // radians in world space: x = east, z = south
  const dx = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  const dz = -(b.lat - a.lat);
  return Math.atan2(dz, dx);
}

// ---- Rail graph ----
export const EDGE_INFO = EDGES.map(([a, b, vias, gauge], i) => {
  const pts = [{ ...CAPITALS[a], name: a, cap: true }, ...vias.map(x => ({ ...x, cap: false })), { ...CAPITALS[b], name: b, cap: true }];
  let d = 0; for (let k = 1; k < pts.length; k++) d += km(pts[k - 1], pts[k]) * 1.18;
  return { i, a, b, vias, gauge: gauge || 'broad', km: Math.round(d), pts };
});
export const GRAPH = {};
for (const n of Object.keys(CAPITALS)) GRAPH[n] = [];
for (const e of EDGE_INFO) { GRAPH[e.a].push({ to: e.b, e: e.i, rev: false }); GRAPH[e.b].push({ to: e.a, e: e.i, rev: true }); }

export function edgeBetween(a, b) { return GRAPH[a].find(x => x.to === b) || null; }
export function edgePoints(a, b) {
  const l = edgeBetween(a, b); if (!l) return null;
  const pts = EDGE_INFO[l.e].pts; return l.rev ? [...pts].reverse() : pts;
}
export function neighbours(a, gauge) { return (GRAPH[a] || []).filter(l => EDGE_INFO[l.e].gauge === gauge).map(l => l.to); }

export function findRoute(from, to, gauge = 'broad') {
  if (from === to) return null;
  const dist = {}, prev = {}, done = new Set();
  for (const n of Object.keys(GRAPH)) dist[n] = Infinity;
  dist[from] = 0;
  while (true) {
    let u = null, best = Infinity;
    for (const n in dist) if (!done.has(n) && dist[n] < best) { best = dist[n]; u = n; }
    if (u === null || u === to) break;
    done.add(u);
    for (const l of GRAPH[u]) {
      const e = EDGE_INFO[l.e]; if (e.gauge !== gauge) continue;
      const nd = dist[u] + e.km; if (nd < dist[l.to]) { dist[l.to] = nd; prev[l.to] = u; }
    }
  }
  if (dist[to] === Infinity) return null;
  const path = [to]; while (path[0] !== from) path.unshift(prev[path[0]]);
  return { path, km: Math.round(dist[to]) };
}

// river crossings between two lat/lon points; returns [{t, name, big, angle}]
function segInter(p1, p2, p3, p4) {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-12) return null;
  const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  return (t >= 0 && t <= 1 && u >= 0 && u <= 1) ? t : null;
}
export function riverCrossings(A, B) {
  const out = [];
  const a = [A.lon, A.lat], b = [B.lon, B.lat];
  for (const [name, r] of Object.entries(RIVERS)) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const t = segInter(a, b, [r.pts[i][1], r.pts[i][0]], [r.pts[i + 1][1], r.pts[i + 1][0]]);
      if (t !== null) out.push({ t, name, big: !!r.big, fact: r.fact });
    }
  }
  return out.sort((x, y) => x.t - y.t);
}

export function biomeParams(key) { return BIOMES[key] || BIOMES.plain; }

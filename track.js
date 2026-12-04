// The journey's track: geometry samples, stations, signals, bridges, tunnels and terrain height.
import { CAPITALS } from './data.js';
import { BIOMES } from './data.js';
import { clamp, lerp, smooth, noise2, fbm, rng, hashStr, biomeAt, km, bearing, riverCrossings } from './geo.js';

const BKEYS = Object.keys(BIOMES);
export const LOOP = 5.5, DOWN = -5.0;
const ALT = { coast: 15, plain: 200, desert: 230, rocky: 420, plateau: 560, ghat: 640, eghat: 320, nehill: 300, hill: 1500 };

export class Track {
  constructor(train, opts) {
    this.ds = 4;
    this.train = train;
    this.narrow = train.gauge === 'narrow';
    this.gauge = this.narrow ? 0.762 : 1.676;
    this.opts = opts;
    this.X = []; this.Z = []; this.Y = []; this.H = []; this.B = []; this.LAT = []; this.LON = []; this.LIMR = [];
    this.stations = []; this.signals = []; this.bridges = []; this.tunnels = []; this.crossings = []; this.boards = []; this.regions = [];
    this.finished = false;
    this.seed = hashStr(opts.seedKey || 'rail');
    this.r = rng(this.seed);
    this.segBase = (opts.long ? 4500 : 1700) * clamp(train.max / 130, this.narrow ? 0.6 : 0.7, 1.1);
    this.paramCache = new Map();
    this.legs = [];
  }
  get length() { return (this.X.length - 1) * this.ds; }

  // ---------- building ----------
  start(capName, firstNext) {
    const A = CAPITALS[capName];
    const B = CAPITALS[firstNext];
    let h = bearing(A, B);
    this.X.push(0); this.Z.push(0); this.Y.push(ALT[biomeAt(A.lat, A.lon)] || 200); this.H.push(h);
    this.LAT.push(A.lat); this.LON.push(A.lon); this.B.push(BKEYS.indexOf(biomeAt(A.lat, A.lon)));
    const lead = 700;
    this._run(lead, () => ({ lat: A.lat, lon: A.lon, k: 0, g: 0 }));
    this.addStation({ ...A, name: A.st, hi: A.hi, cap: capName, lat: A.lat, lon: A.lon }, this.length, true);
  }

  _run(len, f) { // append samples for len metres; f(i, n) gives {lat, lon, k, g}
    const n = Math.round(len / this.ds);
    for (let i = 1; i <= n; i++) {
      const p = f(i, n);
      const j = this.X.length - 1;
      const h = this.H[j] + p.k * this.ds;
      this.H.push(h);
      this.X.push(this.X[j] + Math.cos(h) * this.ds);
      this.Z.push(this.Z[j] + Math.sin(h) * this.ds);
      this.Y.push(this.Y[j] + p.g * this.ds);
      this.LAT.push(p.lat); this.LON.push(p.lon);
      const b = biomeAt(p.lat, p.lon);
      this.B.push(BKEYS.indexOf(b));
    }
  }

  addStation(pt, s, isCapital, capName) {
    const big = isCapital;
    const L = this.narrow ? 120 : (big ? 420 : 300);
    const st = { name: pt.name, hi: pt.hi, s, cap: isCapital ? (capName || pt.cap) : null, lat: pt.lat, lon: pt.lon, L, idx: this.stations.length, msl: 0 };
    st.biome = biomeAt(pt.lat, pt.lon);
    st.stopS = s + L / 2 - (this.narrow ? 18 : 60);
    this.stations.push(st);
    return st;
  }

  // Append the line between two capitals (with the real stations between them).
  appendEdge(pts, fromCap, toCap) {
    const s0 = this.length;
    for (let k = 1; k < pts.length; k++) {
      const A = pts[k - 1], B = pts[k];
      const realKm = km(A, B);
      const L = Math.round(Math.max(this.narrow ? 800 : 1300, this.segBase * (0.7 + 0.6 * clamp(realKm / 160, 0, 1))) / this.ds) * this.ds;
      this._segment(A, B, L, k === pts.length - 1 ? toCap : null);
    }
    this.legs.push({ from: fromCap, to: toCap, s0, s1: this.length });
  }

  _segment(A, B, L, capName) {
    const sA = this.length;
    const r = this.r;
    const tgt = bearing(A, B);
    const midBiome = biomeAt((A.lat + B.lat) / 2, (A.lon + B.lon) / 2);
    const P = BIOMES[midBiome];
    // bridges
    const br = [];
    for (const c of riverCrossings(A, B)) {
      let s = sA + c.t * L; const half = c.big ? 190 : 75;
      const mg = Math.min(520, (L - 2 * half) / 2 - 60);
      s = mg > 0 ? clamp(s, sA + mg + half, sA + L - mg - half) : sA + L / 2;
      if (br.some(b => Math.abs(b.mid - s) < 500)) continue;
      br.push({ mid: s, s0: s - half, s1: s + half, name: c.name, big: c.big, kind: 'river', fact: c.fact, depth: c.big ? 14 : 9 });
    }
    // small nalas and viaducts
    const nNala = Math.max(1, Math.floor(L / 1500));
    for (let i = 0; i < nNala; i++) {
      if (L < 1250) break;
      const s = sA + 560 + r() * (L - 1120);
      if (br.some(b => Math.abs(b.mid - s) < 450)) continue;
      const hilly = P.cliff > 0;
      if (hilly && r() < 0.6) br.push({ mid: s, s0: s - 70, s1: s + 70, name: 'Viaduct', kind: 'viaduct', depth: 28 + r() * 20 });
      else if (!hilly && r() < 0.55 && P.water > 0.1) br.push({ mid: s, s0: s - 22, s1: s + 22, name: 'Nala', kind: 'nala', depth: 4 });
    }
    br.sort((a, b) => a.mid - b.mid);
    br.forEach(b => { b.angle = 0; this.bridges.push(b); });
    // tunnels
    if (P.tunnels) {
      let s = sA + 520;
      while (s < sA + L - 640) {
        const len = 120 + r() * 300;
        const ok = !br.some(b => s + len > b.s0 - 250 && s < b.s1 + 250);
        if (ok && s + len < sA + L - 520 && r() < P.tunnels * 0.7) { this.tunnels.push({ s0: Math.round(s / 10) * 10, s1: Math.round((s + len) / 10) * 10 }); s += len + 250 + r() * 400; }
        else s += 300 + r() * 500;
      }
    }
    // level crossings
    if (!P.cliff && !this.narrow) {
      let s = sA + 470 + r() * 100;
      while (s < sA + L - 470) {
        if (r() < 0.65 && !br.some(b => Math.abs(b.mid - s) < 260) && !this.tunnels.some(t => s > t.s0 - 200 && s < t.s1 + 200)) this.crossings.push({ s, angle: (r() - 0.5) * 0.6, seed: Math.floor(r() * 1e6) });
        s += 600 + r() * 700;
      }
    }
    const R = this.narrow ? 240 : P.radius;
    const gMax = this.narrow ? 0.03 : P.grade;
    const ph = r() * 100;
    this._run(L, (i, n) => {
      const s = sA + i * this.ds; const t = i / n;
      const lat = lerp(A.lat, B.lat, t), lon = lerp(A.lon, B.lon, t);
      const dSt = Math.min(s - sA, sA + L - s);
      let straight = smooth(this.narrow ? 120 : 420, this.narrow ? 260 : 720, dSt);
      for (const b of br) straight = Math.min(straight, smooth(150, 450, Math.abs(s - b.mid) - (b.s1 - b.s0) / 2));
      const j = this.X.length - 1;
      let dh = tgt - this.H[j]; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
      const k = straight * (clamp(noise2(s / (R * 2.2) + ph, 3.7) * 1.6, -1, 1) / R + clamp(dh, -0.6, 0.6) / 1800);
      const bk = biomeAt(lat, lon);
      const alt = ALT[bk] || 200;
      let gs = smooth(120, 380, dSt);
      for (const b of br) gs = Math.min(gs, smooth(60, 260, Math.abs(s - b.mid) - (b.s1 - b.s0) / 2));
      const g = gs * clamp(clamp((alt - this.Y[j]) / 700, -1, 1) * gMax + noise2(s / 600 + ph, 9.1) * 0.35 * gMax, -gMax, gMax);
      return { lat, lon, k, g };
    });
    // the station at B
    const st = this.addStation({ name: B.cap ? CAPITALS[capName || B.name]?.st || B.name : B.name, hi: B.hi, lat: B.lat, lon: B.lon, cap: B.cap ? (capName || B.name) : null }, this.length, !!B.cap, capName || (B.cap ? B.name : null));
    // signals for this segment
    if (!this.narrow) {
      const prev = this.stations[st.idx - 1];
      const starterPrev = prev.s + prev.L / 2 + 30;
      const home = st.s - st.L / 2 - 270, distant = home - 900;
      const sigs = [];
      for (let s = starterPrev + 900; s < distant - 600; s += 1200 + r() * 400) sigs.push({ s, type: 'auto' });
      if (distant > starterPrev + 250) sigs.push({ s: distant, type: 'distant', st });
      sigs.push({ s: home, type: 'home', st });
      for (const sg of sigs) {
        if (this.tunnels.some(t => sg.s > t.s0 - 30 && sg.s < t.s1 + 30)) sg.s = this.tunnels.find(t => sg.s > t.s0 - 30 && sg.s < t.s1 + 30).s0 - 60;
        if (this.bridges.some(b => sg.s > b.s0 - 20 && sg.s < b.s1 + 20)) continue;
        sg.block = sg.type === 'auto' && r() < 0.18; // a train ahead may hold this one at red
        this.signals.push(sg);
      }
      this.signals.push({ s: st.s + st.L / 2 + 30, type: 'starter', st });
      this.signals.sort((a, b) => a.s - b.s);
    }
    return st;
  }

  finish() {
    if (this.finished) return;
    const j = this.X.length - 1;
    const lat = this.LAT[j], lon = this.LON[j];
    this._run(1200, () => ({ lat, lon, k: 0, g: 0 }));
    this.finished = true;
  }

  computeLimits(trainMax) {
    const n = this.X.length; const ds = this.ds;
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = Math.min(trainMax, this.narrow ? 30 : BIOMES[BKEYS[this.B[i]]].limit);
    for (const b of this.bridges) if (b.big) { for (let i = Math.floor(b.s0 / ds) - 10; i <= b.s1 / ds + 10; i++) if (i >= 0 && i < n) raw[i] = Math.min(raw[i], 75); }
    const LIM = new Float32Array(n);
    const back = Math.round(150 / ds), fwd = Math.round(450 / ds);
    for (let i = 0; i < n; i++) { let m = 999; for (let k = Math.max(0, i - back); k <= Math.min(n - 1, i + fwd); k += 2) m = Math.min(m, raw[k]); LIM[i] = m; }
    this.LIM = LIM;
    // boards where the limit changes
    this.boards = [];
    for (let i = 1; i < n; i++) if (LIM[i] !== LIM[i - 1]) this.boards.push({ s: i * ds, v: LIM[i] });
  }
  limitAt(s) {
    const i = clamp(Math.round(s / this.ds), 0, this.X.length - 1); let l = this.LIM ? this.LIM[i] : 100;
    if (!this.narrow) for (const st of this.stations) { if (!st.halt || Math.abs(s - st.s) > st.L / 2 + 300) continue; const a0 = st.s - st.L / 2 - 300, b1 = st.s + st.L / 2 + 190; if (s > a0 && s < st.s - st.L / 2 - 80) l = Math.min(l, 50); if (s > st.s + st.L / 2 + 20 && s < b1) l = Math.min(l, 50); }
    return l;
  }

  // ---------- queries ----------
  pose(s) {
    const n = this.X.length - 1;
    const f = clamp(s / this.ds, 0, n - 0.0001); const i = Math.floor(f), t = f - i;
    return {
      x: lerp(this.X[i], this.X[i + 1], t), z: lerp(this.Z[i], this.Z[i + 1], t), y: lerp(this.Y[i], this.Y[i + 1], t),
      h: lerp(this.H[i], this.H[i + 1], t), grade: (this.Y[i + 1] - this.Y[i]) / this.ds,
    };
  }
  biomeAt(s) { const i = clamp(Math.round(s / this.ds), 0, this.B.length - 1); return BKEYS[this.B[i]]; }
  latLon(s) { const i = clamp(Math.round(s / this.ds), 0, this.B.length - 1); return [this.LAT[i], this.LON[i]]; }

  // smoothed centre line for far terrain
  farPose(s) {
    if (this._fpS === s) return this._fpV;
    let x = 0, z = 0, y = 0, cx = 0, cz = 0, n = 0;
    for (let d = -320; d <= 320; d += 40) { const p = this.pose(s + d); x += p.x; z += p.z; y += p.y; cx += Math.cos(p.h); cz += Math.sin(p.h); n++; }
    const l = Math.hypot(cx, cz) || 1;
    this._fpS = s; this._fpV = { x: x / n, z: z / n, y: y / n, dx: cx / l, dz: cz / l };
    return this._fpV;
  }

  params(s) { // smoothed biome parameters
    const key = Math.round(s / 20);
    const c = this.paramCache.get(key); if (c) return c;
    const acc = { hill: 0, scale: 0, dune: 0, cliff: 0, valley: 0, water: 0, fields: 0, snow: 0, rocks: 0, grass: [0, 0, 0], soil: [0, 0, 0], far: [0, 0, 0] };
    let n = 0;
    for (let d = -500; d <= 500; d += 50) {
      const P = BIOMES[this.biomeAt(s + d)];
      acc.hill += P.hill; acc.scale += P.scale; acc.dune += P.dune; acc.cliff += P.cliff; acc.valley += P.valley; acc.water += P.water; acc.fields += P.fields || 0; acc.snow += P.snow || 0; acc.rocks += P.rocks || 0;
      for (let k = 0; k < 3; k++) { acc.grass[k] += P.grass[k]; acc.soil[k] += P.soil[k]; acc.far[k] += P.far[k]; }
      n++;
    }
    for (const k of ['hill', 'scale', 'dune', 'cliff', 'valley', 'water', 'fields', 'snow', 'rocks']) acc[k] /= n;
    for (const k of ['grass', 'soil', 'far']) acc[k] = acc[k].map(v => v / n);
    if (this.narrow) { acc.hill *= 0.8; acc.cliff *= 0.6; acc.valley *= 0.7; }
    acc.side = noise2(s / 1600, 42.5) >= 0 ? 1 : -1;
    if (this.paramCache.size > 6000) this.paramCache.clear();
    this.paramCache.set(key, acc);
    return acc;
  }

  // terrain point: returns {x, y, z, h(relative), P}
  ground(s, o) {
    const p = this.pose(s); const P = this.params(s);
    const w = smooth(25, 220, Math.abs(o));
    let x, z, base;
    const nx = Math.sin(p.h), nz = -Math.cos(p.h);
    if (w > 0) {
      const f = this.farPose(s);
      const fnx = f.dz, fnz = -f.dx;
      x = lerp(p.x + nx * o, f.x + fnx * o, w); z = lerp(p.z + nz * o, f.z + fnz * o, w); base = lerp(p.y, f.y, w) - 0.9;
    } else { x = p.x + nx * o; z = p.z + nz * o; base = p.y - 0.9; }
    const h = this.relHeight(s, o, x, z, P);
    return { x, y: base + h, z, h, P };
  }

  relHeight(s, o, x, z, P) {
    const ao = Math.abs(o), side = o >= 0 ? 1 : -1;
    const n = fbm(x / P.scale, z / P.scale, 4);
    let h = P.hill * Math.max(0, 0.45 + n) * smooth(16, 260, ao);
    if (P.dune > 0.2) h += P.dune * Math.pow(1 - Math.abs(noise2(x / 75, z / 58)), 2) * smooth(9, 40, ao);
    h += 0.7 * noise2(x / 22, z / 22) * smooth(6, 20, ao);
    if (P.cliff > 1) {
      if (side === P.side) h += P.cliff * smooth(7, 60, ao) * (0.65 + 0.35 * n);
      else h -= P.valley * smooth(12, 190, ao) * (0.75 + 0.25 * n);
    }
    if (P.water > 0.05) { const pond = Math.min(0, 0.42 - noise2(x / 95 + 5.3, z / 95 - 2.1)); h += pond * P.water * 10 * smooth(22, 60, ao); }
    { const [eL, eR] = this.bed(s); const db = o >= 0 ? o - eL : eR - o; h *= smooth(0.7, 8, db); }
    // stations: flat yards
    for (const st of this.stations) {
      const d = Math.abs(s - st.s); if (d > st.L / 2 + 700) continue;
      const f = Math.max(smooth(st.L / 2 + 60, st.L / 2 + 500, d), smooth(60, 260, ao));
      h *= f;
    }
    for (const c of this.crossings) { const d = Math.abs(s - c.s); if (d < 80) h *= smooth(6, 60, d); }
    // rivers and valleys under bridges
    for (const b of this.bridges) {
      if (s < b.s0 - 400 || s > b.s1 + 400) continue;
      const W = (b.s1 - b.s0) / 2 - (b.kind === 'nala' ? 6 : 14);
      const along = (s - b.mid) * Math.cos(b.angle) + o * Math.sin(b.angle);
      const d = Math.abs(along);
      const bed = -b.depth;
      h = lerp(bed, h, smooth(W * 0.75, W + (b.kind === 'viaduct' ? 30 : 50), d));
    }
    // tunnels: mountain over the line
    for (const t of this.tunnels) {
      if (s < t.s0 - 120 || s > t.s1 + 120) continue;
      const inS = Math.min(s - (t.s0 - 15), (t.s1 + 15) - s);
      const wT = (o < 4.7 && o > (this.narrow ? -4.7 : -9.6)) ? 0 : smooth(-30, 25, inS) * (1 - smooth(30, 110, Math.abs(o + (this.narrow ? 0 : 2.5))));
      const top = 15 + 9 * (0.5 + n * 0.5) + 10 * smooth(0, 120, Math.min(s - t.s0, t.s1 - s));
      h = Math.max(h, top * wT + h * (1 - wT));
    }
    return h;
  }

  // loops at stations: 0 outside, 1 alongside the platforms
  loopRamp(s) {
    if (this.narrow) return 0;
    let m = 0;
    for (const st of this.stations) {
      const d = s - st.s; if (Math.abs(d) > st.L / 2 + 240) continue;
      const a0 = st.s - st.L / 2 - 210, b0 = st.s + st.L / 2 + 70;
      m = Math.max(m, smooth(a0, a0 + 120, s) * (1 - smooth(b0, b0 + 120, s)));
    }
    return m;
  }
  lane(s) { // lateral offset of our train
    if (this.narrow) return 0;
    for (const st of this.stations) {
      if (!st.halt || Math.abs(s - st.s) > st.L / 2 + 240) continue;
      const a0 = st.s - st.L / 2 - 210, b0 = st.s + st.L / 2 + 70;
      return LOOP * smooth(a0, a0 + 120, s) * (1 - smooth(b0, b0 + 120, s));
    }
    return 0;
  }
  bed(s) { const r = this.loopRamp(s); return this.narrow ? [2.3, -2.3] : [3.7 + LOOP * r, DOWN - 3.7 - LOOP * r]; }
  inTunnel(s) { return this.tunnels.some(t => s > t.s0 && s < t.s1); }
  bridgeAt(s) { return this.bridges.find(b => s > b.s0 && s < b.s1) || null; }
}

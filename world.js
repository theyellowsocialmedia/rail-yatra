// Builds and streams the 3D world around the train in 400 m chunks.
import * as THREE from 'three';
import { clamp, lerp, smooth, noise2, rng } from './geo.js';
import { BIOMES } from './data.js';
import { LOOP, DOWN } from './track.js';

const CH = 400;
const OFFS = [-1500, -1050, -760, -560, -420, -310, -230, -170, -125, -92, -68, -50, -37, -27, -20, -14.5, -10.5, -7.5, -5.2, -3.8, 3.8, 5.2, 7.5, 10.5, 14.5, 20, 27, 37, 50, 68, 92, 125, 170, 230, 310, 420, 560, 760, 1050, 1500];

// ---------- shared resources ----------
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}
export function boardTexture(name, hi, sub) {
  return canvasTex(1024, 300, (g, w, h) => {
    g.fillStyle = '#F5C518'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#161616'; g.lineWidth = 18; g.strokeRect(9, 9, w - 18, h - 18);
    g.fillStyle = '#161616'; g.textAlign = 'center';
    g.font = '700 74px Mukta, sans-serif'; g.fillText(hi || '', w / 2, 100);
    let size = 120; const en = name.toUpperCase();
    do { g.font = `800 ${size}px "Barlow Condensed", sans-serif`; size -= 4; } while (g.measureText(en).width > w - 70 && size > 40);
    g.fillText(en, w / 2, 210);
    if (sub) { g.font = '600 30px Barlow, sans-serif'; g.fillText(sub, w / 2, 268); }
  });
}
function numberTex(v) {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#F5C518'; g.fillRect(0, 0, w, h); g.strokeStyle = '#161616'; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = '#161616'; g.font = '800 72px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(v), w / 2, h / 2 + 4);
  });
}

export class World {
  constructor(scene, track, train, opts) {
    this.scene = scene; this.track = track; this.train = train; this.opts = opts;
    this.chunks = new Map();
    this.root = new THREE.Group(); scene.add(this.root);
    this.signalMeshes = new Map();
    this.night = opts.time === 'Night';
    this._initMaterials();
    this._initGeometries();
  }

  _initMaterials() {
    const L = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, ...o });
    this.M = {
      terrain: new THREE.MeshLambertMaterial({ vertexColors: true }),
      ballast: new THREE.MeshLambertMaterial({ vertexColors: true }),
      rail: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.38 }),
      sleeper: L('#8d8a84'),
      water: new THREE.MeshStandardMaterial({ color: '#3f6f86', roughness: 0.08, metalness: 0.35, transparent: true, opacity: 0.93 }),
      mast: L('#6b7480'), wire: new THREE.LineBasicMaterial({ color: '#23272d' }),
      concrete: L('#9b9a95'), platformTop: L('#a8a49b'), edge: L('#F5C518'),
      roofGreen: L('#2f5a3e'), roofRed: L('#8e3b2c'), roofGrey: L('#6f757c'), post: L('#3c4148'),
      trunk: L('#5a4330'), crown: L('#ffffff'), people: L('#ffffff'), skin: L('#8a5a3c'),
      steel: L('#7d8a86'), stone: L('#8a7f72'), darkStone: new THREE.MeshLambertMaterial({ color: '#3a3430', side: THREE.DoubleSide }),
      building: L('#ffffff'), hut: L('#ffffff'), road: L('#4b4d50'), white: L('#f2f2f2'), red: L('#c0392b'), black: L('#1a1a1a'),
      lamp: new THREE.MeshBasicMaterial({ color: this.night ? '#fff2c4' : '#d9d6cc' }),
      sigOff: new THREE.MeshBasicMaterial({ color: '#1b1d20' }),
      rock: new THREE.MeshLambertMaterial({ vertexColors: false, color: '#8c8072' }),
      snow: new THREE.MeshLambertMaterial({ vertexColors: true }),
      bench: L('#5d6d7e'), wood: L('#8b5a2b'), steelBright: new THREE.MeshStandardMaterial({ color: '#d0d5da', metalness: 0.8, roughness: 0.3 }), copper: new THREE.MeshStandardMaterial({ color: '#b5651d', metalness: 0.7, roughness: 0.35 }),
      samosa: L('#d79b3e'), biryani: L('#e0a43a'), bottle: new THREE.MeshLambertMaterial({ color: '#9fd3f5', transparent: true, opacity: 0.85 }), crate: L('#2e86de'), blue: L('#1e6fa8'),
      boom: L('#e8e8e8'), glass: new THREE.MeshStandardMaterial({ color: '#1b2836', roughness: 0.2, metalness: 0.5 }), autoGreen: L('#2e8b57'), autoYellow: L('#f1c40f'), cow: L('#e9e4dc'),
    };
    this.boardTexCache = new Map();
    this.numTexCache = new Map();
    this.facadeTex = {};
    const facade = (wall, win, arch) => canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = wall; g.fillRect(0, 0, w, h);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        g.fillStyle = win;
        if (arch) { g.beginPath(); g.moveTo(x * 64 + 16, y * 64 + 54); g.lineTo(x * 64 + 16, y * 64 + 22); g.arc(x * 64 + 32, y * 64 + 22, 16, Math.PI, 0); g.lineTo(x * 64 + 48, y * 64 + 54); g.fill(); }
        else g.fillRect(x * 64 + 14, y * 64 + 16, 36, 34);
      }
      g.fillStyle = 'rgba(0,0,0,0.18)'; for (let y = 0; y < 4; y++) g.fillRect(0, y * 64 + 60, w, 4);
    }, true);
    this.facadeTex.cream = facade('#e8dcc2', '#3a3f48', true);
    this.facadeTex.pink = facade('#d99a7a', '#5a2e22', true);
    this.facadeTex.white = facade('#f1efe8', '#2f3a44', false);
    this.facadeTex.brick = facade('#a5543b', '#2b2f36', false);
    this.facadeTex.grey = facade('#b9bcc0', '#253040', false);
    this.facadeMats = {};
    for (const k in this.facadeTex) this.facadeMats[k] = new THREE.MeshLambertMaterial({ map: this.facadeTex[k], emissive: this.night ? '#ffd58a' : '#000000', emissiveMap: this.night ? this.facadeTex[k] : null, emissiveIntensity: this.night ? 0.35 : 0 });
    this.cityTex = canvasTex(64, 128, (g, w, h) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
      for (let y = 6; y < h; y += 14) for (let x = 5; x < w; x += 15) { g.fillStyle = Math.random() < 0.55 ? '#2a323c' : '#53606e'; g.fillRect(x, y, 9, 8); }
    }, true);
    this.M.city = new THREE.MeshLambertMaterial({ map: this.cityTex, vertexColors: false, emissive: this.night ? '#ffcf80' : '#000', emissiveMap: this.night ? this.cityTex : null, emissiveIntensity: this.night ? 0.5 : 0 });
  }

  _initGeometries() {
    const G = {};
    G.box = new THREE.BoxGeometry(1, 1, 1);
    G.sleeper = new THREE.BoxGeometry(this.track.narrow ? 1.6 : 2.75, 0.2, 0.26);
    G.cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
    G.trunk = new THREE.CylinderGeometry(0.18, 0.28, 1, 6); G.trunk.translate(0, 0.5, 0);
    G.ico = new THREE.IcosahedronGeometry(1, 1);
    G.cone = new THREE.ConeGeometry(1, 1, 8); G.cone.translate(0, 0.5, 0);
    G.cone4 = new THREE.ConeGeometry(0.75, 0.6, 4); G.cone4.rotateY(Math.PI / 4); G.cone4.translate(0, 0.3, 0);
    G.sphere = new THREE.SphereGeometry(1, 10, 8);
    G.dodec = new THREE.DodecahedronGeometry(1, 0);
    G.person = new THREE.CylinderGeometry(0.22, 0.26, 1.15, 6); G.person.translate(0, 0.58, 0);
    G.head = new THREE.SphereGeometry(0.15, 6, 5); G.head.translate(0, 1.32, 0);
    // palm crown: drooping fronds
    G.palm = mergeGeos(Array.from({ length: 7 }, (_, i) => { const g = new THREE.BoxGeometry(0.5, 0.05, 3.2); g.translate(0, 0, 1.6); g.rotateX(0.45); g.rotateY(i / 7 * Math.PI * 2); return g; }));
    // deodar: stacked cones
    G.deodar = mergeGeos([0, 1, 2].map(i => { const g = new THREE.ConeGeometry(1 - i * 0.25, 1.1, 8); g.translate(0, 0.55 + i * 0.55, 0); return g; }));
    G.bamboo = mergeGeos(Array.from({ length: 7 }, (_, i) => { const g = new THREE.CylinderGeometry(0.05, 0.06, 1, 4); g.translate(0, 0.5, 0); g.rotateZ((i - 3) * 0.06); g.translate((i - 3) * 0.18, 0, ((i * 7) % 5 - 2) * 0.15); return g; }));
    G.pLegs = new THREE.CylinderGeometry(0.13, 0.15, 0.82, 6); G.pLegs.translate(0, 0.41, 0);
    G.pBody = new THREE.CylinderGeometry(0.2, 0.25, 0.64, 7); G.pBody.translate(0, 1.14, 0);
    G.pHead = new THREE.SphereGeometry(0.13, 8, 6); G.pHead.translate(0, 1.6, 0);
    G.pHair = new THREE.SphereGeometry(0.135, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2); G.pHair.translate(0, 1.63, 0);
    this.G = G;
  }

  // ---------- streaming ----------
  update(sTrain) {
    const T = this.track;
    const kMin = Math.floor((sTrain - 500) / CH), kMax = Math.floor((sTrain + 2600) / CH);
    for (const [k, c] of this.chunks) if (k < kMin - 1 || k > kMax + 1) { this._dispose(c); this.chunks.delete(k); }
    let built = 0;
    for (let k = Math.max(0, kMin); k <= kMax; k++) {
      if (this.chunks.has(k)) continue;
      const end = (k + 1) * CH;
      if (!T.finished && end > T.length - 700) break;
      if (end > T.length) break;
      this.chunks.set(k, this._build(k));
      if (++built >= 1) break; // one chunk per frame keeps frames smooth
    }
  }
  ready(sTrain) { // all chunks near the train exist
    for (let k = Math.max(0, Math.floor((sTrain - 400) / CH)); k <= Math.floor((sTrain + 1200) / CH); k++) if (!this.chunks.has(k) && (k + 1) * CH <= this.track.length - (this.track.finished ? 0 : 700)) return false;
    return true;
  }
  _dispose(c) {
    this.root.remove(c.group);
    c.group.traverse(o => { if (o.isInstancedMesh) o.dispose(); if (o.geometry && !o.userData.shared) o.geometry.dispose(); });
    for (const m of c.mats) m.dispose();
    for (const s of c.signals) this.signalMeshes.delete(s);
    for (const lc of c.crossings) lc.booms.length = 0;
  }

  _build(k) {
    const T = this.track; const s0 = k * CH, s1 = s0 + CH;
    const group = new THREE.Group(); group.name = 'chunk' + k;
    const c = { group, mats: [], signals: [], crowds: [], crossings: [] };
    const r = rng(T.seed + k * 7919);
    this._terrain(group, s0, s1);
    this._trackbed(group, s0, s1, r);
    this._water(group, s0, s1);
    for (const st of T.stations) if (st.s >= s0 && st.s < s1) this._station(group, st, c, r);
    for (const b of T.bridges) if (b.mid >= s0 && b.mid < s1) this._bridge(group, b);
    for (const t of T.tunnels) { if (t.s0 >= s0 && t.s0 < s1) this._portal(group, t.s0, 1); if (t.s1 >= s0 && t.s1 < s1) this._portal(group, t.s1, -1); }
    this._tunnelTubes(group, s0, s1);
    for (const sg of T.signals) if (sg.s >= s0 && sg.s < s1) this._signal(group, sg, c);
    for (const b of T.boards) if (b.s >= s0 && b.s < s1) this._limitBoard(group, b, c);
    for (const x of T.crossings) if (x.s >= s0 && x.s < s1) this._crossing(group, x, r, c);
    this._scatter(group, s0, s1, r);
    this.root.add(group);
    return c;
  }

  // place an object on the track frame: s, offset, height above rail, yaw offset
  _frame(s, o, up = 0) {
    const p = this.track.pose(s);
    const nx = Math.sin(p.h), nz = -Math.cos(p.h);
    return { x: p.x + nx * o, y: p.y + up, z: p.z + nz * o, h: p.h, p };
  }
  _place(obj, s, o, up = 0, yaw = 0) {
    const f = this._frame(s, o, up); obj.position.set(f.x, f.y, f.z); obj.rotation.y = -f.h + yaw; return obj;
  }

  _terrain(group, s0, s1) {
    const T = this.track; const step = 10; const rows = Math.round(CH / step) + 1; const cols = OFFS.length;
    const pos = new Float32Array(rows * cols * 3), col = new Float32Array(rows * cols * 3), rel = new Float32Array(rows * cols);
    const prm = [];
    for (let i = 0; i < rows; i++) {
      const s = s0 + i * step; const P = T.params(s); prm.push(P);
      for (let j = 0; j < cols; j++) {
        const g = T.ground(s, OFFS[j]); const v = (i * cols + j) * 3;
        pos[v] = g.x; pos[v + 1] = g.y; pos[v + 2] = g.z; rel[i * cols + j] = g.h;
      }
    }
    const idx = [];
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols - 1; j++) {
      if (OFFS[j] >= (T.narrow ? -3.8 : -10.5) && OFFS[j] < 3.8) { const sa = s0 + i * step, sb = sa + step; if (T.tunnels.some(t => sb > t.s0 - 1 && sa < t.s1 + 1)) continue; }
      const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const nrm = geo.attributes.normal.array;
    const fogMustard = this.opts.weather === 'Fog';
    for (let i = 0; i < rows; i++) {
      const P = prm[i];
      for (let j = 0; j < cols; j++) {
        const q = i * cols + j, v = q * 3, o = OFFS[j], ao = Math.abs(o), h = rel[q];
        const x = pos[v], z = pos[v + 2];
        let cr = P.grass[0], cg = P.grass[1], cb = P.grass[2];
        const nv = noise2(x / 40, z / 40) * 0.08; cr += nv; cg += nv; cb += nv * 0.5;
        // fields
        if (P.fields > 0.2 && ao > 14 && ao < 700) {
          const cell = Math.abs(Math.floor(x / 70) * 73856093 ^ Math.floor(z / 55) * 19349663) % 7;
          const f = smooth(0.2, 0.8, P.fields);
          const pal = [[0.36, 0.5, 0.18], [0.45, 0.55, 0.2], [0.55, 0.45, 0.3], fogMustard ? [0.85, 0.75, 0.15] : [0.5, 0.58, 0.22], [0.3, 0.45, 0.16], [0.62, 0.55, 0.32], fogMustard ? [0.8, 0.7, 0.18] : [0.4, 0.52, 0.2]][cell];
          cr = lerp(cr, pal[0], f * 0.8); cg = lerp(cg, pal[1], f * 0.8); cb = lerp(cb, pal[2], f * 0.8);
        }
        const slope = 1 - nrm[v + 1];
        const rock = smooth(0.22, 0.5, slope);
        cr = lerp(cr, P.soil[0] * 0.85, rock); cg = lerp(cg, P.soil[1] * 0.85, rock); cb = lerp(cb, P.soil[2] * 0.85, rock);
        if (h < -1.2) { const m = smooth(-1.2, -4, h); cr = lerp(cr, 0.32, m); cg = lerp(cg, 0.3, m); cb = lerp(cb, 0.24, m); }
        if (ao < 9) { const m = 1 - smooth(4, 9, ao); cr = lerp(cr, 0.42, m); cg = lerp(cg, 0.36, m); cb = lerp(cb, 0.3, m); }
        if (P.snow > 0.3 && h > 110) { const m = smooth(110, 200, h) * smooth(0.3, 0.8, P.snow); cr = lerp(cr, 0.93, m); cg = lerp(cg, 0.95, m); cb = lerp(cb, 0.98, m); }
        const far = smooth(500, 1400, ao);
        cr = lerp(cr, P.far[0], far * 0.6); cg = lerp(cg, P.far[1], far * 0.6); cb = lerp(cb, P.far[2], far * 0.6);
        col[v] = cr; col[v + 1] = cg; col[v + 2] = cb;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, this.M.terrain); mesh.receiveShadow = true; group.add(mesh);
  }

  _trackbed(group, s0, s1, r) {
    const T = this.track; const narrow = T.narrow;
    const step = 4; const rows = Math.round(CH / step) + 1;
    // ballast (one wide bed for all the tracks)
    const bp = [], bc = [], bi = [];
    for (let i = 0; i < rows; i++) {
      const s = s0 + i * step; const f = T.pose(s); const nx = Math.sin(f.h), nz = -Math.cos(f.h);
      const [eL, eR] = T.bed(s);
      const prof = [[eR - 0.95, -0.95], [eR + 0.05, -0.28], [eL - 0.05, -0.28], [eL + 0.95, -0.95]];
      for (const [o, y] of prof) { bp.push(f.x + nx * o, f.y + y, f.z + nz * o); const n = 0.34 + noise2(s / 3, o) * 0.05; bc.push(n, n * 0.94, n * 0.88); }
    }
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < 3; j++) { const a = i * 4 + j, b = a + 1, c = a + 4, d = c + 1; bi.push(a, c, b, b, c, d); }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3)); bg.setIndex(bi); bg.computeVertexNormals();
    const bm = new THREE.Mesh(bg, this.M.ballast); bm.receiveShadow = true; group.add(bm);
    // tracks: each is a lateral offset function of s, with an active range
    const lanes = [{ f: () => 0 }];
    if (!narrow) {
      lanes.push({ f: () => DOWN });
      for (const st of T.stations) {
        if (Math.abs(st.s - (s0 + s1) / 2) > CH / 2 + st.L / 2 + 260) continue;
        const a = st.s - st.L / 2 - 215, b = st.s + st.L / 2 + 195;
        const ramp = s => smooth(a + 5, a + 125, s) * (1 - smooth(b - 125, b - 5, s));
        lanes.push({ f: s => LOOP * ramp(s), a, b });
        lanes.push({ f: s => DOWN - LOOP * ramp(s), a, b });
      }
    }
    const half = T.gauge / 2 + 0.036;
    const rp = [], rc = [], ri = [];
    const profR = [[-0.05, -0.17], [-0.036, 0], [0.036, 0], [0.05, -0.17]];
    const cols = [[0.36, 0.3, 0.26], [0.78, 0.8, 0.82], [0.78, 0.8, 0.82], [0.36, 0.3, 0.26]];
    const sleepers = [];
    for (const ln of lanes) {
      const a = Math.max(s0, ln.a ?? s0), b = Math.min(s1, ln.b ?? s1); if (b - a < 2) continue;
      const rr = Math.max(2, Math.round((b - a) / 2) + 1);
      for (const side of [-1, 1]) {
        const base = rp.length / 3;
        for (let i = 0; i < rr; i++) {
          const s = a + ((b - a) * i) / (rr - 1); const f = T.pose(s); const nx = Math.sin(f.h), nz = -Math.cos(f.h); const lo = ln.f(s);
          profR.forEach(([o, y], q) => { const oo = lo + side * half + o; rp.push(f.x + nx * oo, f.y + y, f.z + nz * oo); rc.push(...cols[q]); });
        }
        for (let i = 0; i < rr - 1; i++) for (let j = 0; j < 3; j++) { const q = base + i * 4 + j; ri.push(q, q + 4, q + 1, q + 1, q + 4, q + 5); }
      }
      for (let s = Math.ceil(a / 0.65) * 0.65; s < b; s += 0.65) sleepers.push([s, ln.f(s)]);
    }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3)); rg.setIndex(ri); rg.computeVertexNormals();
    group.add(new THREE.Mesh(rg, this.M.rail));
    const sl = new THREE.InstancedMesh(this.G.sleeper, this.M.sleeper, sleepers.length); sl.userData.shared = true;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
    sleepers.forEach(([s, o], i) => { const f = this._frame(s, o, -0.27); e.set(0, -f.h + Math.PI / 2, 0); q.setFromEuler(e); v.set(f.x, f.y, f.z); m.compose(v, q, sc); sl.setMatrixAt(i, m); });
    sl.receiveShadow = true; group.add(sl);
    // overhead electric line
    if (!narrow) {
      const items = [];
      for (let s = Math.ceil(s0 / 55) * 55; s < s1; s += 55) {
        if (T.inTunnel(s)) continue;
        const rmp = T.loopRamp(s);
        const L = 3.4 + LOOP * rmp, R = DOWN - 3.4 - LOOP * rmp;
        items.push([s, L, 2.6, 0.32, 7.2, 0.32, 0]); items.push([s, R, 2.6, 0.32, 7.2, 0.32, 0]);
        if (rmp > 0.5) { // portal boom over all tracks
          items.push([s, (L + R) / 2, 6.6, L - R, 0.35, 0.35, 0]);
        } else {
          items.push([s, L / 2, 6.0, L + 0.4, 0.14, 0.14, 0]); items.push([s, (R + DOWN) / 2, 6.0, Math.abs(R - DOWN) + 0.4, 0.14, 0.14, 0]);
        }
      }
      const mm = new THREE.InstancedMesh(this.G.box, this.M.mast, items.length); mm.userData.shared = true;
      items.forEach(([s, o, up, w, h, l], i) => { const f = this._frame(s, o, up); e.set(0, -f.h, 0); q.setFromEuler(e); v.set(f.x, f.y, f.z); sc.set(l, h, w); m.compose(v, q, sc); mm.setMatrixAt(i, m); });
      mm.castShadow = true; group.add(mm);
      for (const ln of lanes) {
        if (ln.siding) continue;
        const a = Math.max(s0, ln.a ?? s0), b = Math.min(s1, ln.b ?? s1); if (b - a < 5) continue;
        const wp = [], cp = [];
        for (let s = a; s <= b; s += 5) { const lo = ln.f(s); const f = this._frame(s, lo, 5.55); wp.push(f.x, f.y, f.z); const sag = 0.45 * Math.sin(((s % 55) / 55) * Math.PI); const g = this._frame(s, lo, 6.7 - sag); cp.push(g.x, g.y, g.z); }
        for (const pts of [wp, cp]) { const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); group.add(new THREE.Line(lg, this.M.wire)); }
      }
    }
  }

  _water(group, s0, s1) {
    const T = this.track; const P = T.params((s0 + s1) / 2);
    if (P.water < 0.08) return;
    const f = T.farPose((s0 + s1) / 2); const p = T.pose((s0 + s1) / 2);
    const g = new THREE.PlaneGeometry(CH + 40, 2800); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, this.M.water);
    m.position.set(f.x, Math.min(p.y, f.y) - 2.1, f.z); m.rotation.y = -Math.atan2(f.dz, f.dx);
    group.add(m);
  }

  _box(group, mat, s, o, up, w, h, l, yaw = 0, shadow = true) { // w along offset, l along track
    const b = new THREE.Mesh(this.G.box, mat); b.userData.shared = true; b.scale.set(l, h, w);
    this._place(b, s, o, up + h / 2, yaw); if (shadow) { b.castShadow = true; b.receiveShadow = true; } group.add(b); return b;
  }

  _station(group, st, c, r) {
    const T = this.track; const narrow = T.narrow;
    const L = st.L; const big = !!st.cap; const ph = narrow ? 0.45 : 0.76;
    const region = st.biome;
    const style = region === 'rocky' || region === 'desert' ? 'pink' : region === 'coast' ? 'white' : region === 'hill' ? 'brick' : big ? 'cream' : (r() < 0.5 ? 'cream' : 'brick');
    const plats = narrow ? [{ inner: 1.15, dir: 1, w: 4.5, n: 1 }, { inner: -1.15, dir: -1, w: 3.5, n: 2 }]
      : [{ inner: LOOP + 1.75, dir: 1, w: 9, n: 1 }, { inner: DOWN - LOOP - 1.75, dir: -1, w: 8, n: 2 }];
    const crowd = new Crowd(this, group, big ? 420 : 230); c.crowds.push(crowd); crowd.st = st;
    const P = (pl, t) => pl.inner + pl.dir * t * pl.w; // offset across a platform, t = 0 at the edge
    const skins = ['#8a5a3c', '#6e4a32', '#a06a46', '#5c3d2a', '#b07a52'];
    const shirts = ['#e74c3c', '#f39c12', '#27ae60', '#2980b9', '#8e44ad', '#f1c40f', '#ecf0f1', '#d35400', '#16a085', '#ffffff', '#34495e', '#e84393', '#00b894', '#fdcb6e', '#6c5ce7'];
    const pants = ['#2d3436', '#34495e', '#636e72', '#4b3b2a', '#1e272e', '#dfe6e9', '#2c3e50'];
    const sarees = ['#e84393', '#d63031', '#fd79a8', '#00b894', '#fdcb6e', '#6c5ce7', '#e17055', '#0984e3'];
    const person = (o) => {
      const woman = r() < 0.4; const sh = woman ? sarees[Math.floor(r() * sarees.length)] : shirts[Math.floor(r() * shirts.length)];
      const p = { skin: skins[Math.floor(r() * skins.length)], shirt: sh, pants: woman ? sh : pants[Math.floor(r() * pants.length)], hair: '#1a1614', scale: woman ? 0.92 : 0.95 + r() * 0.12, yaw: r() * 6.28 };
      for (const k in o) if (o[k] !== undefined) p[k] = o[k];
      return p;
    };
    const signMat = (key) => { const m = new THREE.MeshBasicMaterial({ map: this._signTex(key), side: THREE.DoubleSide }); c.mats.push(m); return m; };
    plats.forEach((pl, pi) => {
      const mid = (pl.inner + P(pl, 1)) / 2;
      this._box(group, this.M.concrete, st.s, mid, -0.9, pl.w, ph + 0.9 - 0.08, L);
      this._box(group, this.M.platformTop, st.s, mid, ph - 0.08, pl.w, 0.08, L, 0, false).receiveShadow = true;
      this._box(group, this.M.edge, st.s, P(pl, 0.03), ph - 0.07, 0.45, 0.085, L, 0, false);
      this._box(group, this.M.white, st.s, P(pl, 0.1), ph - 0.075, 0.3, 0.08, L, 0, false);
      // shelters with benches
      const roofMat = region === 'hill' ? this.M.roofRed : big ? this.M.roofGreen : this.M.roofGrey;
      const shLen = L * (big ? 0.8 : 0.55);
      for (let s = st.s - shLen / 2; s < st.s + shLen / 2; s += 24) {
        this._box(group, roofMat, s + 12, P(pl, 0.55), ph + 4.2, pl.w * 0.95, 0.25, 23.2);
        for (const d of [2, 22]) this._box(group, this.M.post, s + d, P(pl, 0.55), ph, 0.22, 4.2, 0.22);
        for (const d of [6, 16]) {
          this._box(group, this.M.bench, s + d, P(pl, 0.62), ph + 0.42, 0.5, 0.08, 2.4, 0, false);
          this._box(group, this.M.bench, s + d, P(pl, 0.62) + pl.dir * 0.22, ph + 0.5, 0.06, 0.45, 2.4, 0, false);
          for (let k = 0; k < 3; k++) if (r() < 0.7) crowd.add(person({ s: s + d - 0.8 + k * 0.8, o: P(pl, 0.58), up: ph + 0.05, sit: true, yaw: pl.dir > 0 ? Math.PI / 2 : -Math.PI / 2 }));
        }
        // fans
        if (r() < 0.6) this._box(group, this.M.white, s + 12, P(pl, 0.55), ph + 3.7, 1.2, 0.05, 1.2, 0.6, false);
      }
      // name boards
      const tex = this._boardTex(st);
      for (const d of [-L * 0.44, -L * 0.15, L * 0.15, L * 0.44]) {
        const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }); c.mats.push(mat);
        const b = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.23), mat); this._place(b, st.s + d, P(pl, 0.5), ph + 2.6, pl.dir > 0 ? 0 : Math.PI); group.add(b);
        for (const pp of [-1.6, 1.6]) this._box(group, this.M.post, st.s + d + pp, P(pl, 0.5), ph, 0.12, 2.0, 0.12, 0, false);
      }
      // platform number boards hanging under the roof
      for (const d of [-L * 0.3, L * 0.3]) { const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), signMat('pf' + pl.n)); this._place(pm, st.s + d, P(pl, 0.3), ph + 3.5, -Math.PI / 2); group.add(pm); const pm2 = pm.clone(); pm2.rotateY(Math.PI); pm2.position.copy(pm.position); group.add(pm2); }
      // lamps
      for (let s = st.s - L / 2 + 10; s < st.s + L / 2; s += 30) {
        this._box(group, this.M.post, s, P(pl, 0.85), ph, 0.12, 5, 0.12, 0, false);
        this._box(group, this.M.lamp, s, P(pl, 0.82), ph + 4.9, 1.0, 0.15, 0.4, 0, false);
      }
      // stalls
      const kinds = pi === 0 ? (narrow ? ['chai', 'samosa'] : big ? ['chai', 'samosa', 'bhel', 'biryani', 'water', 'books', 'chai', 'water'] : ['chai', 'samosa', 'water', 'bhel', 'biryani']) : (narrow ? ['chai'] : ['chai', 'water', 'samosa']);
      kinds.forEach((kind, i) => {
        const s = st.s - L * 0.42 + (L * 0.84 * (i + 0.5)) / kinds.length + (r() - 0.5) * 8;
        this._stall(group, crowd, kind, s, pl, P, ph, person, signMat, r);
      });
      // passengers standing and walking
      const nStand = narrow ? 10 : big ? (pi === 0 ? 90 : 50) : (pi === 0 ? 45 : 22);
      for (let i = 0; i < nStand; i++) {
        const s = st.s + (r() - 0.5) * L * 0.9; const t = 0.12 + r() * 0.5;
        const pp = person({ s, o: P(pl, t), up: ph });
        if (r() < 0.35) pp.prop = { kind: 'bag', color: ['#2d3436', '#c0392b', '#2980b9', '#6c5ce7', '#8e5a2b'][Math.floor(r() * 5)] };
        if (r() < 0.25) { pp.walk = { v: 0.8 + r() * 0.7, a: st.s - L * 0.45, b: st.s + L * 0.45, dir: r() < 0.5 ? 1 : -1 }; }
        crowd.add(pp);
      }
      // people near the engine end, where the cab stops
      if (pl.n === 1) for (let i = 0; i < (narrow ? 6 : big ? 26 : 16); i++) { const pp = person({ s: st.stopS - 70 + r() * 110, o: P(pl, 0.1 + r() * 0.55), up: ph }); if (r() < 0.3) pp.prop = { kind: 'bag', color: '#2d3436' }; if (r() < 0.3) pp.walk = { v: 0.8 + r() * 0.6, a: st.stopS - 90, b: st.stopS + 40, dir: r() < 0.5 ? 1 : -1 }; crowd.add(pp); }
      // groups waiting at the edge facing the track
      for (let i = 0; i < (big ? 14 : 7); i++) { const s = st.s + (r() - 0.5) * L * 0.7; for (let k = 0; k < 3; k++) crowd.add(person({ s: s + k * 0.7, o: P(pl, 0.1 + r() * 0.05), up: ph, yaw: -pl.dir * Math.PI / 2 - Math.PI / 2 })); }
      // coolies in red with a box on the head
      for (let i = 0; i < (narrow ? 1 : big ? 6 : 3); i++) {
        const pp = { skin: skins[0], shirt: '#c0392b', pants: '#f1f2f6', hair: '#1a1614', scale: 1, yaw: 0, s: st.s + (r() - 0.5) * L * 0.8, o: P(pl, 0.25 + r() * 0.3), up: ph, prop: { kind: 'head', color: ['#2d3436', '#8e5a2b', '#2980b9'][i % 3] } };
        pp.walk = { v: 1.1 + r() * 0.4, a: st.s - L * 0.45, b: st.s + L * 0.45, dir: r() < 0.5 ? 1 : -1 }; crowd.add(pp);
      }
      // chaiwala walking with a kettle, calling out
      for (let i = 0; i < (narrow ? 1 : 2); i++) { const pp = person({ s: st.s + (r() - 0.5) * L * 0.6, o: P(pl, 0.2 + r() * 0.2), up: ph, shirt: '#ecf0f1', pants: '#ecf0f1', prop: { kind: 'kettle', color: '#c7ccd1' } }); pp.walk = { v: 0.7, a: st.s - L * 0.4, b: st.s + L * 0.4, dir: 1 }; crowd.add(pp); }
      // police
      const police = { skin: skins[1], shirt: '#8b7d4b', pants: '#8b7d4b', hair: '#5b1a1a', scale: 1.04, cap: true };
      for (let i = 0; i < (narrow ? 1 : big ? 4 : 2); i++) crowd.add({ ...police, s: st.s + (r() - 0.5) * L * 0.6, o: P(pl, 0.3 + r() * 0.3), up: ph, yaw: r() * 6.28, prop: { kind: 'lathi', color: '#6b4a2b' } });
      if (pl.n === 1) { // police patrolling
        const pp = { ...police, s: st.s, o: P(pl, 0.35), up: ph, yaw: 0, prop: { kind: 'lathi', color: '#6b4a2b' }, walk: { v: 0.6, a: st.s - L * 0.35, b: st.s + L * 0.35, dir: 1 } }; crowd.add(pp);
        // RPF help desk
        const s = st.s - L * 0.05;
        this._box(group, this.M.wood, s, P(pl, 0.85), ph, 1.0, 0.8, 2.2);
        const sg = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), signMat('rpf')); this._place(sg, s, P(pl, 0.92), ph + 2.2, Math.PI); group.add(sg);
        this._box(group, this.M.post, s, P(pl, 0.95), ph, 0.1, 2.5, 0.1, 0, false);
        crowd.add({ ...police, s, o: P(pl, 0.93), up: ph + 0.05, sit: true, yaw: -Math.PI / 2 });
        // train indicator board
        for (const d of [-L * 0.08, L * 0.22]) { const ib = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.3), signMat('ind:' + st.name)); this._place(ib, st.s + d, P(pl, 0.35), ph + 3.3, -Math.PI / 2); group.add(ib); const ib2 = ib.clone(); ib2.rotateY(Math.PI); ib2.position.copy(ib.position); group.add(ib2); }
        // clock
        const ck = new THREE.Mesh(new THREE.CircleGeometry(0.45, 24), signMat('clock')); this._place(ck, st.s + L * 0.08, P(pl, 0.55), ph + 3.6, -Math.PI / 2); group.add(ck);
      }
    });
    crowd.finish();
    // station building behind platform 1
    const pl1 = plats[0];
    const bw = big ? 26 : 14, bh = big ? 16 : 8, bl = big ? L * 0.55 : 60;
    const bmat = this.facadeMats[style];
    const bo = P(pl1, 1) + 1 + bw / 2;
    const b = this._box(group, bmat, st.s, bo, ph - 0.5, bw, bh, bl);
    b.geometry = new THREE.BoxGeometry(1, 1, 1); b.userData.shared = false;
    setBoxUV(b.geometry, bl / 12, bh / 6, bw / 12);
    if (big) {
      const tw = this._box(group, bmat, st.s, bo - 2, ph - 0.5, 12, bh + 12, 14); tw.geometry = new THREE.BoxGeometry(1, 1, 1); tw.userData.shared = false; setBoxUV(tw.geometry, 1.2, 2.4, 1);
      const dome = new THREE.Mesh(this.G.sphere, style === 'white' ? this.M.roofRed : this.M.roofGreen); dome.userData.shared = true; dome.scale.set(6, 6, 6);
      this._place(dome, st.s, bo - 2, ph + bh + 11.5); group.add(dome);
      for (const d of [-bl / 2 + 4, bl / 2 - 4]) { const t = this._box(group, bmat, st.s + d, bo, ph - 0.5, 8, bh + 6, 8); t.geometry = new THREE.BoxGeometry(1, 1, 1); t.userData.shared = false; setBoxUV(t.geometry, 0.7, 1.8, 0.7); }
    } else {
      const roof = new THREE.Mesh(this.G.cone4, style === 'brick' ? this.M.roofGrey : this.M.roofRed); roof.userData.shared = true; roof.scale.set(bl * 0.75, bh * 0.6, bw * 0.75);
      this._place(roof, st.s, bo, ph - 0.5 + bh); group.add(roof);
    }
    // name board on the building
    { const mat = new THREE.MeshBasicMaterial({ map: this._boardTex(st) }); c.mats.push(mat); const nb = new THREE.Mesh(new THREE.PlaneGeometry(big ? 14 : 8, big ? 4.1 : 2.35), mat); this._place(nb, st.s, bo - bw / 2 - 0.1, ph + bh - (big ? 3 : 1.6), Math.PI); group.add(nb); }
    // boards at both platform ends, facing the driver
    const tex = this._boardTex(st);
    for (const [ss, oo, yaw] of [[st.s - L / 2 - 30, (narrow ? 1.15 : LOOP + 1.75) + 6, -Math.PI / 2 + 0.35], [st.s + L / 2 - 12, P(pl1, 0.75), -Math.PI / 2 + 0.25]]) {
      const fm = new THREE.MeshBasicMaterial({ map: tex }); c.mats.push(fm);
      const fb = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.76), fm);
      this._place(fb, ss, oo, (ss > st.s ? ph : 0) + 3.0, 0); fb.rotateY(yaw); group.add(fb);
      for (const pp of [-2.4, 2.4]) { const f = this._box(group, this.M.post, ss, oo, ss > st.s ? ph : 0, 0.16, 3.0, 0.16, 0, false); f.translateZ(pp * Math.sin(yaw + Math.PI / 2) * 0); }
    }
    // loop speed board and stop marker for the platform line
    if (st.halt && !narrow) this._limitBoard(group, { s: st.s - L / 2 - 300, v: 50 }, c);
    const lo = narrow ? 0 : LOOP;
    const sm = new THREE.MeshBasicMaterial({ map: this._numTex('STOP') }); c.mats.push(sm);
    const sb = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), sm); this._place(sb, st.stopS, (narrow ? 1.15 : LOOP + 1.75) + 0.8, ph + 1.6); sb.rotateY(-Math.PI / 2); group.add(sb);
    this._box(group, this.M.post, st.stopS, (narrow ? 1.15 : LOOP + 1.75) + 0.8, ph, 0.08, 1.6, 0.08, 0, false);
    // foot over bridge across every track
    if (!narrow) {
      const s = st.s + L * 0.3; const oL = P(plats[0], 0.7), oR = P(plats[1], 0.7);
      this._box(group, this.M.steel, s, (oL + oR) / 2, 7, oL - oR + 2, 2.4, 3.2);
      for (const [pl, oo] of [[plats[0], oL], [plats[1], oR]]) this._box(group, this.M.steel, s - 8, oo, ph, 2.2, 7, 14);
    }
    // water tank
    const wto = narrow ? -20 : DOWN - LOOP - 30;
    const wt = new THREE.Mesh(this.G.cyl, this.M.concrete); wt.userData.shared = true; wt.scale.set(9, 5, 9);
    this._place(wt, st.s + L / 2 + 60, wto, 12.5); wt.castShadow = true; group.add(wt);
    for (const a of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) this._box(group, this.M.concrete, st.s + L / 2 + 60 + a[0], wto + a[1], 0, 0.6, 10, 0.6);
    this._town(group, st, r);
  }

  _stall(group, crowd, kind, s, pl, P, ph, person, signMat, r) {
    const o = P(pl, 0.78); const dir = pl.dir;
    const col = { chai: '#7a4a2a', samosa: '#b5651d', bhel: '#2e86de', biryani: '#8e2b2b', water: '#1e6fa8', books: '#2d6a4f' }[kind];
    const mat = this.M['stall_' + kind] ||= new THREE.MeshLambertMaterial({ color: col });
    if (kind === 'bhel') { // a hand cart
      this._box(group, mat, s, P(pl, 0.55), ph + 0.55, 1.0, 0.25, 2.0);
      for (const d of [-0.7, 0.7]) { const w = new THREE.Mesh(this.G.cyl, this.M.black); w.userData.shared = true; w.scale.set(0.6, 0.08, 0.6); this._place(w, s + d, P(pl, 0.55) + dir * 0.55, ph + 0.3); w.rotateX(Math.PI / 2); group.add(w); }
      for (const d of [-0.5, 0, 0.5]) { const pan = new THREE.Mesh(this.G.cyl, this.M.steelBright); pan.userData.shared = true; pan.scale.set(0.45, 0.15, 0.45); this._place(pan, s + d, P(pl, 0.55), ph + 0.75); group.add(pan); }
      this._box(group, this.M.edge, s, P(pl, 0.55), ph + 1.9, 1.1, 0.06, 2.2, 0, false);
      for (const d of [-0.9, 0.9]) this._box(group, this.M.post, s + d, P(pl, 0.55), ph + 0.7, 0.05, 1.2, 0.05, 0, false);
      const sg = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.55), signMat(kind)); this._place(sg, s, P(pl, 0.55) - dir * 0.56, ph + 1.55, dir > 0 ? Math.PI : 0); group.add(sg);
      crowd.add(person({ s: s + 1.3, o: P(pl, 0.6), up: ph, yaw: Math.PI }));
      for (let k = 0; k < 3; k++) crowd.add(person({ s: s - 0.8 + k * 0.8, o: P(pl, 0.38), up: ph, yaw: dir > 0 ? -Math.PI / 2 : Math.PI / 2 }));
      return;
    }
    // kiosk
    this._box(group, mat, s, o, ph, 2.2, 1.05, 3.4);
    this._box(group, this.M.wood, s, o + dir * 0.2, ph + 1.05, 1.8, 0.06, 3.4, 0, false);
    this._box(group, mat, s, o + dir * 1.0, ph, 0.2, 2.6, 3.4);
    const aw = this._box(group, this.M.red, s, o - dir * 0.2, ph + 2.55, 2.8, 0.1, 3.8, 0, false); aw.material = { chai: this.M.edge, samosa: this.M.red, biryani: this.M.roofGreen, water: this.M.blue, books: this.M.roofGreen }[kind];
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 0.85), signMat(kind)); this._place(sg, s, o - dir * 1.5, ph + 3.05, dir > 0 ? Math.PI : 0); group.add(sg);
    if (kind === 'chai') {
      const urn = new THREE.Mesh(this.G.cyl, this.M.copper); urn.userData.shared = true; urn.scale.set(0.5, 0.6, 0.5); this._place(urn, s - 1, o, ph + 1.4); group.add(urn);
      for (let k = 0; k < 6; k++) { const cup = new THREE.Mesh(this.G.cyl, this.M.white); cup.userData.shared = true; cup.scale.set(0.08, 0.1, 0.08); this._place(cup, s + 0.2 + k * 0.18, o - dir * 0.6, ph + 1.13); group.add(cup); }
    } else if (kind === 'samosa') {
      for (let k = 0; k < 10; k++) { const sm = new THREE.Mesh(this.G.cone4, this.M.samosa); sm.userData.shared = true; sm.scale.set(0.22, 0.22, 0.22); this._place(sm, s - 1 + (k % 5) * 0.4, o - dir * (0.5 + Math.floor(k / 5) * 0.3), ph + 1.1); group.add(sm); }
      const kd = new THREE.Mesh(this.G.cyl, this.M.black); kd.userData.shared = true; kd.scale.set(0.7, 0.18, 0.7); this._place(kd, s + 1, o, ph + 1.15); group.add(kd);
    } else if (kind === 'biryani') {
      const h = new THREE.Mesh(this.G.sphere, this.M.copper); h.userData.shared = true; h.scale.set(0.55, 0.45, 0.55); this._place(h, s - 0.5, o, ph + 1.45); group.add(h);
      const cl = new THREE.Mesh(this.G.cyl, this.M.red); cl.userData.shared = true; cl.scale.set(0.6, 0.05, 0.6); this._place(cl, s - 0.5, o, ph + 1.85); group.add(cl);
      for (let k = 0; k < 4; k++) { const pl2 = new THREE.Mesh(this.G.cyl, this.M.biryani); pl2.userData.shared = true; pl2.scale.set(0.22, 0.06, 0.22); this._place(pl2, s + 0.4 + k * 0.32, o - dir * 0.6, ph + 1.12); group.add(pl2); }
    } else if (kind === 'water') {
      const n = 40; const im = new THREE.InstancedMesh(this.G.cyl, this.M.bottle, n); im.userData.shared = true; const m = new THREE.Matrix4();
      for (let k = 0; k < n; k++) { const f = this._frame(s - 1.4 + (k % 10) * 0.3, o - dir * (0.2 + Math.floor(k / 10) * 0.15) + dir * (Math.floor(k / 10) > 1 ? 0.9 : 0), ph + 1.24 + (Math.floor(k / 10) > 1 ? 0.6 : 0)); m.makeScale(0.07, 0.3, 0.07); m.setPosition(f.x, f.y, f.z); im.setMatrixAt(k, m); }
      group.add(im);
      for (let k = 0; k < 3; k++) this._box(group, this.M.crate, s - 1 + k * 0.9, o - dir * 1.4, ph, 0.5, 0.35, 0.7, 0, false);
    } else if (kind === 'books') {
      for (let k = 0; k < 14; k++) { const bk = this._box(group, this.M.white, s - 1.3 + (k % 7) * 0.38, o - dir * (0.4 + Math.floor(k / 7) * 0.3), ph + 1.06, 0.25, 0.04, 0.3, 0, false); bk.material = [this.M.red, this.M.blue, this.M.edge, this.M.roofGreen, this.M.white][k % 5]; }
    }
    crowd.add(person({ s, o: o + dir * 0.6, up: ph, yaw: dir > 0 ? Math.PI / 2 : -Math.PI / 2, shirt: kind === 'chai' ? '#ecf0f1' : undefined }));
    const nb = 1 + Math.floor(r() * 3);
    for (let k = 0; k < nb; k++) crowd.add(person({ s: s - 1 + k * 0.9, o: o - dir * 1.7, up: ph, yaw: dir > 0 ? -Math.PI / 2 : Math.PI / 2, prop: r() < 0.5 ? { kind: 'cup', color: '#f5f6fa' } : undefined }));
  }

  _boardTex(st) {
    if (!this.boardTexCache.has(st.name)) {
      const msl = Math.round(st.alt ?? (this.track.pose(st.s).y));
      this.boardTexCache.set(st.name, boardTexture(st.name, st.hi, `समुद्र तल से ऊँचाई ${msl} मी.   Height above MSL ${msl} m`));
    }
    return this.boardTexCache.get(st.name);
  }
  _signTex(key) { this._stc ||= new Map(); if (!this._stc.has(key)) this._stc.set(key, signTexture(key)); return this._stc.get(key); }
  _numTex(v) { if (!this.numTexCache.has(v)) this.numTexCache.set(v, numberTex(v)); return this.numTexCache.get(v); }

  _town(group, st, r) {
    const T = this.track; const big = !!st.cap; const reach = big ? 700 : 300; const n = big ? 260 : 70;
    const style = st.biome;
    const im = new THREE.InstancedMesh(this.G.box, this.M.city, n); im.userData.shared = true;
    const roofs = new THREE.InstancedMesh(this.G.cone4, this.M.hut, n); roofs.userData.shared = true;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    const pal = style === 'rocky' || style === 'desert' ? ['#d9a37f', '#e3b98f', '#c98b6b', '#efd3b0'] : style === 'coast' ? ['#f2efe6', '#e9e2c9', '#f3d9b1', '#cfe3e0'] : style === 'hill' ? ['#e6dccb', '#c9b79c', '#d9d2c0', '#b98e6e'] : ['#e8e0cf', '#d8c3a5', '#cfd5da', '#e9d6b9', '#c3a98c', '#f0e6d2'];
    let k = 0, kr = 0;
    for (let i = 0; i < n * 2 && k < n; i++) {
      const s = st.s + (r() - 0.5) * 2 * reach; const side = r() < 0.5 ? 1 : -1;
      const o = side * (32 + Math.pow(r(), 1.3) * (big ? 520 : 220));
      if (Math.abs(s - st.s) < st.L / 2 + 20 && Math.abs(o) < 50) continue;
      if (side > 0 && Math.abs(s - st.s) < st.L * 0.35 && Math.abs(o) < 70) continue;
      const g = T.ground(s, o); if (g.h < -1.5 || g.h > 25) continue;
      const near = 1 - Math.min(1, Math.abs(s - st.s) / reach);
      const ht = big ? 5 + Math.pow(r(), 2.2) * 38 * (0.4 + near) : 3.5 + r() * 7;
      const w = 7 + r() * 12, l = 8 + r() * 16;
      const f = T.pose(s);
      e.set(0, -f.h + (r() < 0.2 ? r() : 0), 0); q.setFromEuler(e); v.set(g.x, g.y + ht / 2 - 0.5, g.z); sc.set(l, ht, w); m.compose(v, q, sc);
      im.setMatrixAt(k, m); im.setColorAt(k, col.set(pal[Math.floor(r() * pal.length)]));
      if (!big || ht < 9) { v.set(g.x, g.y + ht - 0.5, g.z); sc.set(l * 0.9, 2.5 + r() * 2, w * 0.9); m.compose(v, q, sc); roofs.setMatrixAt(kr, m); roofs.setColorAt(kr, col.set(style === 'coast' || style === 'hill' ? '#9b3d2b' : r() < 0.5 ? '#7d6a58' : '#8f4b37')); kr++; }
      k++;
    }
    im.count = k; roofs.count = kr; im.castShadow = true; im.receiveShadow = true;
    group.add(im); if (kr) group.add(roofs);
  }

  _bridge(group, b) {
    const T = this.track; const L = b.s1 - b.s0; const p = T.pose(b.mid);
    if (b.kind === 'viaduct') {
      const spans = Math.max(2, Math.round(L / 22)); const sp = L / spans;
      for (let i = 0; i < spans; i++) {
        const s = b.s0 + sp * (i + 0.5);
        const shape = new THREE.Shape(); const H = b.depth + 2;
        shape.moveTo(-sp / 2, -H); shape.lineTo(sp / 2, -H); shape.lineTo(sp / 2, 0); shape.lineTo(-sp / 2, 0); shape.lineTo(-sp / 2, -H);
        const hole = new THREE.Path(); const aw = sp * 0.36; hole.moveTo(-aw, -H); hole.lineTo(-aw, -H * 0.35); hole.absarc(0, -H * 0.35, aw, Math.PI, 0, true); hole.lineTo(aw, -H); hole.lineTo(-aw, -H);
        shape.holes.push(hole);
        const dw = this.track.narrow ? 6.2 : 12; const g = new THREE.ExtrudeGeometry(shape, { depth: dw, bevelEnabled: false }); g.translate(0, -0.3, -dw / 2);
        const m = new THREE.Mesh(g, this.M.stone); this._place(m, s, this.track.narrow ? 0 : DOWN / 2, 0); m.castShadow = true; m.receiveShadow = true; group.add(m);
      }
      return;
    }
    // deck
    const bc = this.track.narrow ? 0 : DOWN / 2, bw = this.track.narrow ? 6.4 : 12;
    this._box(group, this.M.steel, b.mid, bc, -2.2, bw, 1.6, L);
    const pierN = Math.max(1, Math.round(L / 45));
    for (let i = 0; i <= pierN; i++) {
      const s = b.s0 + (L * i) / pierN;
      this._box(group, this.M.concrete, s, bc, -b.depth - 4, bw - 1.5, b.depth + 2, 3.2);
    }
    if (b.big) { // through truss
      const spans = Math.max(1, Math.round(L / 45)); const sp = L / spans;
      for (const side of [bc - bw / 2 + 0.3, bc + bw / 2 - 0.3]) {
        this._box(group, this.M.steel, b.mid, side, 7.2, 0.45, 0.6, L - 2);
        this._box(group, this.M.steel, b.mid, side, -0.6, 0.45, 0.7, L);
        for (let i = 0; i < spans; i++) {
          const a = b.s0 + i * sp;
          for (let j = 0; j <= 4; j++) this._box(group, this.M.steel, a + (sp * j) / 4, side, -0.4, 0.35, 7.8, 0.35);
          for (let j = 0; j < 4; j++) {
            const d = this._box(group, this.M.steel, a + sp * (j + 0.5) / 4, side, -0.4, 0.28, Math.hypot(sp / 4, 7.8), 0.28);
            d.rotation.z = 0; d.rotateX(0); d.rotateZ((j % 2 ? 1 : -1) * Math.atan2(sp / 4, 7.8));
          }
        }
      }
      for (let s = b.s0 + 3; s < b.s1; s += 6) this._box(group, this.M.steel, s, bc, 7.6, bw + 0.2, 0.3, 0.3, 0, false);
    } else {
      for (const side of [bc - bw / 2, bc + bw / 2]) this._box(group, this.M.steel, b.mid, side, -0.2, 0.15, 1.1, L, 0, false);
    }
    // river water
    const g = new THREE.PlaneGeometry(3200, L - 14); g.rotateX(-Math.PI / 2);
    const w = new THREE.Mesh(g, this.M.water);
    w.position.set(p.x, p.y - b.depth + 2.2, p.z); w.rotation.y = -p.h + Math.PI / 2 - b.angle; group.add(w);
  }

  _portal(group, s, dir) {
    const shape = new THREE.Shape(); const W = this.track.narrow ? 22 : 32, H = 16;
    shape.moveTo(-W / 2, -1); shape.lineTo(W / 2, -1); shape.lineTo(W / 2, H); shape.lineTo(-W / 2, H); shape.lineTo(-W / 2, -1);
    const hole = new THREE.Path(); const hw = this.track.narrow ? 2.4 : 6.4, hh = this.track.narrow ? 3.8 : 4.4;
    hole.moveTo(-hw, -1); hole.lineTo(-hw, hh); hole.absarc(0, hh, hw, Math.PI, 0, true); hole.lineTo(hw, -1); hole.lineTo(-hw, -1);
    shape.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 2.5, bevelEnabled: false }); g.translate(0, -0.9, dir > 0 ? -2.5 : 0);
    const m = new THREE.Mesh(g, this.M.stone);
    const f = this._frame(s, this.track.narrow ? 0 : DOWN / 2, 0); m.position.set(f.x, f.y, f.z); m.rotation.y = -f.h + Math.PI / 2; m.castShadow = true; group.add(m);
  }

  _tunnelTubes(group, s0, s1) {
    const T = this.track;
    for (const t of T.tunnels) {
      const a = Math.max(s0, t.s0), b = Math.min(s1, t.s1); if (a >= b) continue;
      const hw = T.narrow ? 2.4 : 6.4, hh = T.narrow ? 3.8 : 4.4; const seg = 14; const co = T.narrow ? 0 : DOWN / 2;
      const prof = []; prof.push([-hw, -0.9]); for (let i = 0; i <= seg; i++) { const an = Math.PI - (i / seg) * Math.PI; prof.push([Math.cos(an) * hw, hh + Math.sin(an) * hw]); } prof.push([hw, -0.9]);
      const pos = [], idx = []; const rows = Math.max(2, Math.ceil((b - a) / 4) + 1);
      for (let i = 0; i < rows; i++) { const s = a + ((b - a) * i) / (rows - 1); const f = T.pose(s); const nx = Math.sin(f.h), nz = -Math.cos(f.h); for (const [o, y] of prof) pos.push(f.x + nx * (o + co), f.y + y, f.z + nz * (o + co)); }
      const P = prof.length; for (let i = 0; i < rows - 1; i++) for (let j = 0; j < P - 1; j++) { const q = i * P + j; idx.push(q, q + 1, q + P, q + 1, q + P + 1, q + P); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      group.add(new THREE.Mesh(g, this.M.darkStone));
    }
  }

  _signal(group, sg, c) {
    const o = (!this.track.narrow && sg.type === 'starter' && sg.st && sg.st.halt) ? LOOP + 2.9 : 2.9;
    this._box(group, this.M.post, sg.s, o, -0.9, 0.22, 6.6, 0.22, 0, true);
    const head = this._box(group, this.M.black, sg.s, o, 4.1, 0.55, 2.0, 0.35, 0, true);
    const lamps = [];
    const colors = ['#ffc83d', '#2bd46b', '#ffc83d', '#ff3b30'];
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#1b1d20' }); c.mats.push(mat);
      const l = new THREE.Mesh(this.G.sphere, mat); l.userData.shared = true; l.scale.setScalar(0.17);
      this._place(l, sg.s - 0.2, o, 5.75 - i * 0.45); group.add(l);
      lamps.push({ mat, on: new THREE.Color(colors[i]), off: new THREE.Color('#1b1d20') });
    }
    // marker plate
    if (sg.type !== 'auto') { const pl = this._box(group, this.M.white, sg.s, o, 3.5, 0.5, 0.35, 0.05, 0, false); pl.material = sg.type === 'home' || sg.type === 'starter' ? this.M.white : this.M.edge; }
    this.signalMeshes.set(sg, lamps); c.signals.push(sg);
    sg._painted = null;
  }
  paintSignal(sg, aspect) {
    const lamps = this.signalMeshes.get(sg); if (!lamps) return;
    if (sg._painted === aspect) return; sg._painted = aspect;
    const on = { G: [1], Y: [2], YY: [0, 2], R: [3] }[aspect] || [3];
    lamps.forEach((l, i) => l.mat.color.copy(on.includes(i) ? l.on : l.off));
  }

  _limitBoard(group, b, c) {
    const mat = new THREE.MeshBasicMaterial({ map: this._numTex(b.v) }); c.mats.push(mat);
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), mat); this._place(pl, b.s, 3.2, 2.2); pl.rotateY(-Math.PI / 2); group.add(pl);
    this._box(group, this.M.post, b.s, 3.2, -0.9, 0.1, 2.7, 0.1, 0, false);
  }

  _crossing(group, x, r, c) {
    const T = this.track; const f = T.pose(x.s);
    const [eL, eR] = T.bed(x.s);
    { // road ribbon that follows the ground and rises onto the track bed
      const pos = [], idx = []; let n = 0;
      for (let o = -160; o <= 160; o += 4) {
        const inBed = o < eL + 1.5 && o > eR - 1.5;
        for (const d of [-3.5, 3.5]) { const g = T.ground(x.s + d, o); const fr = this._frame(x.s + d, o, 0); pos.push(g.x, inBed ? fr.y - 0.18 : g.y + 0.06, g.z); }
        if (n) { const q = (n - 1) * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); } n++;
      }
      const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setIndex(idx); rg.computeVertexNormals();
      const road = new THREE.Mesh(rg, this.M.road2 ||= new THREE.MeshLambertMaterial({ color: '#4b4d50', side: THREE.DoubleSide })); road.receiveShadow = true; group.add(road);
    }
    const booms = [];
    for (const [o, side] of [[eL + 2.2, 1], [eR - 2.2, -1]]) {
      this._box(group, this.M.post, x.s - 4.2, o, -0.9, 0.35, 1.7, 0.35, 0, false);
      const piv = new THREE.Group(); this._place(piv, x.s - 4.2, o, 0.7); group.add(piv);
      const boom = new THREE.Mesh(this.G.box, this.M.boom); boom.userData.shared = true; boom.scale.set(8, 0.16, 0.16); boom.position.set(4, 0, 0); piv.add(boom);
      booms.push(piv);
    }
    this._box(group, this.M.building, x.s - 10, eL + 5, -0.6, 3, 2.6, 3);
    const veh = [];
    const kinds = ['car', 'truck', 'auto', 'bike', 'bike', 'car', 'cycle', 'auto', 'cow'];
    for (const side of [1, -1]) {
      let along = (side > 0 ? eL : -eR) + 7;
      const lanePos = side > 0 ? -1.8 : 1.8; // drive on the left of the road
      for (let i = 0; i < 4 + Math.floor(r() * 3); i++) {
        const kind = kinds[Math.floor(r() * kinds.length)];
        const g = this._vehicle(kind, r);
        const o = side * along;
        const fr = this._frame(x.s + lanePos, o, 0); const gh = T.ground(x.s + lanePos, o);
        g.position.set(fr.x, Math.max(gh.y, fr.y - 0.9) + 0.0, fr.z); g.rotation.y = -f.h + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
        group.add(g);
        veh.push({ g, side, speed: kind === 'cow' ? 0.6 : kind === 'cycle' ? 4 : 7 + r() * 4, delay: i * 0.9 + r() * 0.6 });
        along += (kind === 'truck' ? 9 : kind === 'bike' || kind === 'cycle' ? 2.6 : 5.6) + r() * 1.5;
      }
      // people waiting on foot
      for (let k = 0; k < 3; k++) { const g = this._vehicle('walker', r); const o = side * ((side > 0 ? eL : -eR) + 5 + r() * 3); const fr = this._frame(x.s + 4 + r() * 2, o, 0); g.position.set(fr.x, fr.y - 0.9, fr.z); g.rotation.y = -f.h + (side > 0 ? -Math.PI / 2 : Math.PI / 2); group.add(g); veh.push({ g, side, speed: 1.3, delay: 1 + k }); }
    }
    c.crossings.push({ x, booms, veh, open: false, t: 0, dirN: new THREE.Vector3(Math.sin(f.h), 0, -Math.cos(f.h)) });
  }

  _vehicle(kind, r) {
    const g = new THREE.Group(); const M = this.M;
    const col = c => this._colMat(c);
    const add = (geo, mat, sx, sy, sz, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.userData.shared = true; m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    const wheel = (x, z, rad = 0.33) => { const w = add(this.G.cyl, M.black, rad * 2, 0.22, rad * 2, x, rad, z); w.rotation.x = Math.PI / 2; };
    const rider = (x, y, shirt) => { add(this.G.pBody, col(shirt), 1, 1, 1, x, y - 0.8, 0); add(this.G.pHead, col('#8a5a3c'), 1, 1, 1, x, y - 0.8, 0); add(this.G.pHair, col(r() < 0.5 ? '#1a1614' : '#c0392b'), 1.1, 1.1, 1.1, x, y - 0.8, 0); };
    if (kind === 'car') {
      const c = ['#e6e6e6', '#c0392b', '#2c3e50', '#7f8c8d', '#2980b9', '#f5f6fa'][Math.floor(r() * 6)];
      add(this.G.box, col(c), 4.2, 0.75, 1.75, 0, 0.7, 0); add(this.G.box, col(c), 2.3, 0.6, 1.6, -0.2, 1.35, 0); add(this.G.box, M.glass, 2.32, 0.42, 1.62, -0.2, 1.38, 0);
      wheel(1.3, 0.85); wheel(1.3, -0.85); wheel(-1.3, 0.85); wheel(-1.3, -0.85);
    } else if (kind === 'truck') {
      const c = ['#e67e22', '#c0392b', '#16a085', '#f1c40f'][Math.floor(r() * 4)];
      add(this.G.box, col(c), 1.9, 2.1, 2.3, 2.6, 1.45, 0); add(this.G.box, M.glass, 0.05, 0.7, 2.0, 3.56, 1.9, 0);
      add(this.G.box, col(['#2e86de', '#27ae60', '#8e44ad'][Math.floor(r() * 3)]), 5.6, 2.3, 2.4, -1.4, 1.6, 0);
      add(this.G.box, M.edge, 5.62, 0.25, 2.42, -1.4, 2.6, 0);
      for (const x of [2.6, -0.6, -3.0]) { wheel(x, 1.05, 0.48); wheel(x, -1.05, 0.48); }
    } else if (kind === 'auto') {
      add(this.G.box, M.autoGreen, 2.4, 0.9, 1.3, 0, 0.75, 0); add(this.G.box, M.black, 1.9, 0.12, 1.35, -0.1, 1.85, 0); add(this.G.box, M.edge, 2.3, 0.85, 1.2, -0.1, 1.45, 0).material = M.autoYellow;
      wheel(1.0, 0); wheel(-0.7, 0.6, 0.28); wheel(-0.7, -0.6, 0.28);
    } else if (kind === 'bike' || kind === 'cycle') {
      add(this.G.box, kind === 'bike' ? col(['#c0392b', '#2c3e50', '#2980b9'][Math.floor(r() * 3)]) : M.black, 1.6, 0.35, 0.25, 0, 0.6, 0);
      wheel(0.65, 0, 0.32); wheel(-0.65, 0, 0.32);
      rider(-0.1, 1.55, ['#ecf0f1', '#2980b9', '#e67e22', '#27ae60'][Math.floor(r() * 4)]);
      if (kind === 'bike' && r() < 0.5) rider(-0.6, 1.5, '#e84393');
    } else if (kind === 'cow') {
      add(this.G.box, M.cow, 2.0, 1.0, 0.8, 0, 1.2, 0); add(this.G.box, M.cow, 0.6, 0.5, 0.45, 1.2, 1.5, 0);
      for (const [x, z] of [[0.7, 0.3], [0.7, -0.3], [-0.7, 0.3], [-0.7, -0.3]]) add(this.G.box, M.cow, 0.18, 0.75, 0.18, x, 0.37, z);
    } else {
      add(this.G.pLegs, col('#34495e'), 1, 1, 1, 0, 0, 0); add(this.G.pBody, col(['#e74c3c', '#f1c40f', '#ecf0f1', '#27ae60'][Math.floor(r() * 4)]), 1, 1, 1, 0, 0, 0); add(this.G.pHead, col('#8a5a3c'), 1, 1, 1, 0, 0, 0); add(this.G.pHair, col('#1a1614'), 1, 1, 1, 0, 0, 0);
    }
    return g;
  }
  _colMat(c) { this._cm ||= new Map(); if (!this._cm.has(c)) this._cm.set(c, new THREE.MeshLambertMaterial({ color: c })); return this._cm.get(c); }

  // moving parts: people on platforms and traffic at level crossings
  animate(dt, sFront, sTail) {
    for (const [, c] of this.chunks) {
      for (const cr of c.crowds) if (Math.abs(cr.st.s - sFront) < 1200) cr.animate(dt);
      for (const lc of c.crossings) {
        if (!lc.open && sTail > lc.x.s + 25 && sFront > lc.x.s) { lc.open = true; lc.t = 0; }
        if (lc.open) {
          lc.t += dt;
          for (const b of lc.booms) b.rotation.z = Math.min(1.35, lc.t * 0.6);
          if (lc.t > 2.5) for (const v of lc.veh) { if (lc.t - 2.5 < v.delay) continue; v.g.position.addScaledVector(lc.dirN, -v.side * v.speed * dt); }
        }
      }
    }
  }
  _scatter(group, s0, s1, r) {
    const T = this.track; const P = T.params((s0 + s1) / 2);
    const bk = T.biomeAt((s0 + s1) / 2); const B = BIOMES[bk];
    const types = B.trees; const count = Math.round(B.density * 340);
    const bins = {};
    const tooClose = (s, o) => {
      for (const st of T.stations) if (Math.abs(s - st.s) < st.L / 2 + 120 && Math.abs(o) < 90) return true;
      for (const x of T.crossings) if (Math.abs(s - x.s) < 40 && Math.abs(o) < 140) return true;
      return false;
    };
    for (let i = 0; i < count; i++) {
      const s = s0 + r() * CH; const side = r() < 0.5 ? -1 : 1;
      const o = side * (11 + Math.pow(r(), 1.6) * 900);
      if (tooClose(s, o)) continue;
      const g = T.ground(s, o); if (g.h < -0.6 && P.water > 0.05) continue; if (T.bridgeAt(s) && Math.abs(o) < 60) continue;
      if (P.snow > 0.3 && g.h > 140) continue;
      const t = types[Math.floor(r() * types.length)];
      (bins[t] ||= []).push([g.x, g.y, g.z, 0.75 + r() * 0.6, r() * 6.28]);
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    const addInst = (geo, mat, list, f, colorFn) => {
      if (!list.length) return; const im = new THREE.InstancedMesh(geo, mat, list.length); im.userData.shared = true;
      list.forEach((it, i) => { f(it, v, sc, e); q.setFromEuler(e); m.compose(v, q, sc); im.setMatrixAt(i, m); if (colorFn) im.setColorAt(i, colorFn(it, col)); });
      im.castShadow = true; group.add(im);
    };
    const greenC = (base) => (it, c) => c.setRGB(base[0] * (0.8 + (it[3] % 0.3)), base[1] * (0.85 + (it[4] % 0.3)), base[2] * (0.8 + (it[3] % 0.2)));
    for (const [t, list] of Object.entries(bins)) {
      if (t === 'palm') {
        addInst(this.G.trunk, this.M.trunk, list, (it, v, sc, e) => { v.set(it[0], it[1], it[2]); sc.set(0.7, 11 * it[3], 0.7); e.set((it[4] % 0.3) - 0.15, 0, (it[3] % 0.2) - 0.1); });
        addInst(this.G.palm, this.M.crown, list, (it, v, sc, e) => { v.set(it[0], it[1] + 11 * it[3], it[2]); sc.set(1.3 * it[3], 1.3 * it[3], 1.3 * it[3]); e.set(0, it[4], 0); }, greenC([0.24, 0.5, 0.16]));
      } else if (t === 'deodar' || t === 'pine') {
        addInst(this.G.trunk, this.M.trunk, list, (it, v, sc, e) => { v.set(it[0], it[1], it[2]); sc.set(1, 4 * it[3], 1); e.set(0, 0, 0); });
        addInst(this.G.deodar, this.M.crown, list, (it, v, sc, e) => { v.set(it[0], it[1] + 2.5 * it[3], it[2]); sc.set(3.6 * it[3], 9 * it[3], 3.6 * it[3]); e.set(0, it[4], 0); }, greenC(t === 'pine' ? [0.2, 0.36, 0.2] : [0.13, 0.3, 0.17]));
      } else if (t === 'bamboo') {
        addInst(this.G.bamboo, this.M.crown, list, (it, v, sc, e) => { v.set(it[0], it[1], it[2]); sc.set(4 * it[3], 12 * it[3], 4 * it[3]); e.set(0, it[4], 0); }, greenC([0.45, 0.6, 0.22]));
      } else {
        const big = t === 'mango' || t === 'round'; const dry = t === 'khejri' || t === 'babool';
        addInst(this.G.trunk, this.M.trunk, list, (it, v, sc, e) => { v.set(it[0], it[1], it[2]); sc.set(1.3, (dry ? 2.6 : 3.2) * it[3], 1.3); e.set(0, 0, 0); });
        addInst(this.G.ico, this.M.crown, list, (it, v, sc, e) => { const r = (big ? 4.2 : dry ? 2.6 : 3.4) * it[3]; v.set(it[0], it[1] + (dry ? 2.8 : 3.6) * it[3] + r * 0.5, it[2]); sc.set(r, r * (dry ? 0.5 : 0.8), r); e.set(0, it[4], 0); },
          greenC(dry ? [0.45, 0.48, 0.25] : t === 'round' ? [0.16, 0.36, 0.14] : t === 'neem' ? [0.28, 0.44, 0.17] : [0.2, 0.4, 0.15]));
      }
    }
    // rocks
    if (P.rocks > 0.2) {
      const list = []; for (let i = 0; i < 40 * P.rocks; i++) { const s = s0 + r() * CH; const o = (r() < 0.5 ? -1 : 1) * (10 + r() * 260); if (tooClose(s, o)) continue; const g = T.ground(s, o); list.push([g.x, g.y, g.z, 0.6 + r() * 2.8, r() * 6]); }
      addInst(this.G.dodec, this.M.rock, list, (it, v, sc, e) => { v.set(it[0], it[1] + it[3] * 0.3, it[2]); sc.set(it[3] * 1.4, it[3], it[3] * 1.2); e.set(it[4], it[4] * 2, 0); });
    }
    // villages
    if (B.village && r() < B.village) {
      const vs = s0 + r() * CH; const vo = (r() < 0.5 ? -1 : 1) * (60 + r() * 300); const list = [];
      for (let i = 0; i < 14; i++) { const s = vs + (r() - 0.5) * 70, o = vo + (r() - 0.5) * 70; if (tooClose(s, o)) continue; const g = T.ground(s, o); if (g.h < -0.8 || Math.abs(o) < 16) continue; list.push([g.x, g.y, g.z, 0.8 + r() * 0.6, r() * 6.28]); }
      const wallC = bk === 'desert' || bk === 'rocky' ? [0.85, 0.7, 0.52] : bk === 'coast' ? [0.93, 0.92, 0.88] : [0.72, 0.58, 0.44];
      addInst(this.G.box, this.M.hut, list, (it, v, sc, e) => { v.set(it[0], it[1] + 1.4 * it[3], it[2]); sc.set(5 * it[3], 2.8 * it[3], 4 * it[3]); e.set(0, it[4], 0); }, (it, c) => c.setRGB(wallC[0], wallC[1], wallC[2]));
      addInst(this.G.cone4, this.M.hut, list, (it, v, sc, e) => { v.set(it[0], it[1] + 2.8 * it[3], it[2]); sc.set(6 * it[3], 3 * it[3], 5 * it[3]); e.set(0, it[4], 0); }, (it, c) => bk === 'coast' || bk === 'hill' ? c.setRGB(0.6, 0.24, 0.17) : c.setRGB(0.55, 0.45, 0.3));
    }
    // forts on Aravalli ridges
    if (BIOMES[bk].forts && r() < 0.35) {
      const s = s0 + r() * CH; const o = (r() < 0.5 ? -1 : 1) * (250 + r() * 250); const g = T.ground(s, o);
      const fort = new THREE.Group(); const sand = new THREE.MeshLambertMaterial({ color: '#c99a68' }); const C = { group: fort };
      const add = (x, y, z, w, h, d) => { const b = new THREE.Mesh(this.G.box, sand); b.userData.shared = true; b.scale.set(w, h, d); b.position.set(x, y + h / 2, z); b.castShadow = true; fort.add(b); };
      add(0, 0, 0, 60, 9, 40); add(-18, 0, -10, 18, 22, 16); for (const [x, z] of [[-30, -20], [30, -20], [-30, 20], [30, 20]]) { const t = new THREE.Mesh(this.G.cyl, sand); t.userData.shared = true; t.scale.set(7, 14, 7); t.position.set(x, 7, z); fort.add(t); }
      fort.position.set(g.x, g.y, g.z); fort.rotation.y = r() * 6; group.add(fort);
      group.userData.mats = (group.userData.mats || []).concat([sand]);
    }
    // distant snow peaks
    if (P.snow > 0.4 && r() < 0.8) {
      for (let i = 0; i < 3; i++) {
        const f = T.farPose(s0 + r() * CH); const side = r() < 0.5 ? -1 : 1; const o = side * (2200 + r() * 1800);
        const x = f.x + f.dz * o, z = f.z - f.dx * o; const H = 600 + r() * 1100, R = 500 + r() * 700;
        const geo = new THREE.ConeGeometry(R, H, 7 + Math.floor(r() * 4), 4);
        { const pa0 = geo.attributes.position; for (let j = 0; j < pa0.count; j++) { const yy = pa0.getY(j); if (yy > -H / 2 + 1 && yy < H / 2 - 1) { const k = 1 + (noise2(pa0.getX(j) / 300 + i, pa0.getZ(j) / 300) * 0.35); pa0.setX(j, pa0.getX(j) * k); pa0.setZ(j, pa0.getZ(j) * k); } } geo.computeVertexNormals(); } const colA = []; const pa = geo.attributes.position;
        for (let j = 0; j < pa.count; j++) { const y = pa.getY(j) / H + 0.5; const snow = y > 0.6; colA.push(snow ? 0.95 : 0.42, snow ? 0.96 : 0.47, snow ? 0.99 : 0.55); }
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colA, 3));
        const m = new THREE.Mesh(geo, this.M.snow); m.position.set(x, f.y + H / 2 + 150, z); m.rotation.y = r() * 3; group.add(m);
      }
    }
  }
}

function setBoxUV(geo, u, v, w) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const face = Math.floor(i / 4); // px, nx, py, ny, pz, nz
    const su = face < 2 ? w : u, sv = face === 2 || face === 3 ? w : v;
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  uv.needsUpdate = true;
}

export function mergeGeos(list) {
  const pos = [], nor = [];
  for (const g0 of list) { const g = g0.index ? g0.toNonIndexed() : g0; pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

// People drawn as instanced legs, body, head and hair, with an optional prop.
class Crowd {
  constructor(world, group, max) {
    this.w = world; this.list = []; this.max = max;
    const G = world.G;
    this.legs = new THREE.InstancedMesh(G.pLegs, world.M.people, max);
    this.body = new THREE.InstancedMesh(G.pBody, world.M.people, max);
    this.head = new THREE.InstancedMesh(G.pHead, world.M.people, max);
    this.hair = new THREE.InstancedMesh(G.pHair, world.M.people, max);
    this.prop = new THREE.InstancedMesh(G.box, world.M.people, max);
    for (const m of [this.legs, this.body, this.head, this.hair, this.prop]) { m.userData.shared = true; m.count = 0; m.castShadow = true; m.frustumCulled = false; group.add(m); }
    this.legs.castShadow = this.hair.castShadow = this.prop.castShadow = false;
    this.nProp = 0; this._m = new THREE.Matrix4(); this._m2 = new THREE.Matrix4(); this._c = new THREE.Color();
  }
  add(p) {
    if (this.list.length >= this.max) return;
    const i = this.list.length; this.list.push(p); p.phase = Math.random() * 6;
    const c = this._c;
    this.legs.setColorAt(i, c.set(p.pants)); this.body.setColorAt(i, c.set(p.shirt)); this.head.setColorAt(i, c.set(p.skin)); this.hair.setColorAt(i, c.set(p.hair));
    if (p.prop) { p.pi = this.nProp++; this.prop.setColorAt(p.pi, c.set(p.prop.color)); }
    this.place(i);
  }
  place(i) {
    const p = this.list[i]; const f = this.w._frame(p.s, p.o, p.up);
    const bob = p.walk ? Math.abs(Math.sin(p.phase * 2)) * 0.05 : 0;
    const sy = p.sit ? 0.72 : 1;
    const yaw = p.walk ? -f.h + (p.walk.dir > 0 ? 0 : Math.PI) : -f.h + p.yaw;
    const m = this._m; m.makeRotationY(yaw); m.scale(new THREE.Vector3(p.scale, p.scale * sy, p.scale)); m.setPosition(f.x, f.y + bob, f.z);
    this.legs.setMatrixAt(i, m); this.body.setMatrixAt(i, m); this.head.setMatrixAt(i, m); this.hair.setMatrixAt(i, m);
    if (p.prop) {
      const k = p.prop.kind; const m2 = this._m2;
      const off = { head: [0, 1.95, 0, 0.62, 0.32, 0.45], bag: [0, 0.3, 0.45, 0.5, 0.42, 0.25], kettle: [0.12, 0.95, 0.34, 0.22, 0.3, 0.22], lathi: [0.1, 0.65, 0.3, 0.05, 1.2, 0.05], cup: [0.25, 1.15, 0.22, 0.07, 0.1, 0.07] }[k];
      m2.makeTranslation(off[0], off[1] * sy, off[2]); m2.scale(new THREE.Vector3(off[3], off[4], off[5]));
      m2.premultiply(m); this.prop.setMatrixAt(p.pi, m2);
    }
  }
  finish() {
    const n = this.list.length;
    for (const m of [this.legs, this.body, this.head, this.hair]) { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    this.prop.count = this.nProp; this.prop.instanceMatrix.needsUpdate = true; if (this.prop.instanceColor) this.prop.instanceColor.needsUpdate = true;
    this.walkers = this.list.map((p, i) => p.walk ? i : -1).filter(i => i >= 0);
  }
  animate(dt) {
    if (!this.walkers.length) return;
    for (const i of this.walkers) {
      const p = this.list[i]; const w = p.walk;
      p.s += w.v * w.dir * dt; p.phase += dt * w.v * 2.2;
      if (p.s > w.b) { p.s = w.b; w.dir = -1; } if (p.s < w.a) { p.s = w.a; w.dir = 1; }
      this.place(i);
    }
    for (const m of [this.legs, this.body, this.head, this.hair, this.prop]) m.instanceMatrix.needsUpdate = true;
  }
}

function signTexture(key, stName) {
  const c = document.createElement('canvas');
  const S = {
    chai: ['चाय गरम', 'HOT CHAI  ₹10', '#7a4a2a', '#fff3c4'], samosa: ['समोसा कचौरी', 'SAMOSA  ₹15', '#c0392b', '#ffffff'], bhel: ['भेल पुरी', 'BHEL PURI', '#f5c518', '#161616'],
    biryani: ['बिरयानी', 'BIRYANI  ₹120', '#1e5631', '#ffffff'], water: ['रेल नीर', 'RAIL NEER WATER  ₹15', '#1e6fa8', '#ffffff'], books: ['पुस्तकें, समाचार पत्र', 'BOOKS & NEWSPAPERS', '#2d6a4f', '#ffffff'],
    rpf: ['आरपीएफ सहायता', 'RPF HELP DESK  139', '#7a1f1f', '#ffffff'],
  }[key];
  if (key.startsWith('pf')) {
    c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#F5C518'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#161616'; g.lineWidth = 8; g.strokeRect(4, 4, 120, 120);
    g.fillStyle = '#161616'; g.textAlign = 'center'; g.font = '800 76px "Barlow Condensed", sans-serif'; g.fillText(key.slice(2), 64, 92); g.font = '600 16px Barlow, sans-serif'; g.fillText('PLATFORM', 64, 24);
  } else if (key === 'clock') {
    c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#f5f6fa'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill(); g.strokeStyle = '#161616'; g.lineWidth = 6; g.stroke();
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; g.fillRect(64 + Math.cos(a) * 50 - 2, 64 + Math.sin(a) * 50 - 2, 4, 4); }
    g.lineWidth = 5; g.beginPath(); g.moveTo(64, 64); g.lineTo(64, 28); g.stroke(); g.lineWidth = 4; g.beginPath(); g.moveTo(64, 64); g.lineTo(92, 74); g.stroke();
  } else if (key.startsWith('ind:')) {
    c.width = 1024; c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, 1024, 256);
    g.fillStyle = '#ffb02e'; g.font = '700 34px "Barlow Condensed", monospace';
    const rows = [['TRAIN', 'NAME', 'TIME', 'PF'], ['12301', 'RAJDHANI EXP', '17:15', '1'], ['22691', 'VANDE BHARAT', '17:40', '2'], ['12951', 'SHATABDI EXP', '18:05', '1'], ['19019', 'DEHRADUN EXP', '18:30', '2']];
    rows.forEach((rw, i) => { g.fillStyle = i ? '#ffb02e' : '#ff6b3d'; [20, 170, 720, 900].forEach((x, k) => g.fillText(rw[k], x, 46 + i * 48)); });
  } else {
    c.width = 512; c.height = 140; const g = c.getContext('2d'); g.fillStyle = S[2]; g.fillRect(0, 0, 512, 140); g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 6; g.strokeRect(5, 5, 502, 130);
    g.fillStyle = S[3]; g.textAlign = 'center'; g.font = '700 50px Mukta, sans-serif'; g.fillText(S[0], 256, 62); g.font = '700 38px "Barlow Condensed", sans-serif'; g.fillText(S[1], 256, 118);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

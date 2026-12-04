// Train models: locomotives, coaches and wagons with Indian Railways liveries.
import * as THREE from 'three';

function tex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function coachSide(def, kind, idx) {
  return tex(1024, 192, (g, w, h) => {
    if (kind === 'wagon') {
      g.fillStyle = def.main; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(0,0,0,0.25)'; for (let x = 20; x < w; x += 64) g.fillRect(x, 0, 10, h);
      g.fillStyle = '#e8e2d0'; g.font = '600 26px Barlow, sans-serif'; g.fillText('BOXN  ' + (31120 + idx * 17), 60, h - 30);
      return;
    }
    g.fillStyle = def.main; g.fillRect(0, 0, w, h);
    g.fillStyle = def.band; g.fillRect(0, h * 0.68, w, h * 0.2);
    if (def.stripe) { g.fillStyle = def.stripe; g.fillRect(0, h * 0.64, w, h * 0.04); }
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 0, w, 8);
    const doorW = 54; const rows = def.tall ? [0.12, 0.42] : [0.24];
    // doors
    g.fillStyle = 'rgba(0,0,0,0.28)'; for (const x of [40, w - 40 - doorW]) g.fillRect(x, h * 0.12, doorW, h * 0.76);
    g.fillStyle = 'rgba(255,255,255,0.35)'; for (const x of [40, w - 40 - doorW]) g.fillRect(x + 14, h * 0.2, doorW - 28, h * 0.18);
    // windows
    for (const ry of rows) {
      const wh = def.tall ? h * 0.22 : h * 0.3;
      if (def.loco === 'emu' && def.nose === 'aero') {
        g.fillStyle = '#1b2533'; g.fillRect(120, h * ry, w - 240, wh);
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(120, h * ry, w - 240, wh * 0.25);
      } else {
        for (let x = 120; x < w - 150; x += 58) { g.fillStyle = '#1c2632'; g.fillRect(x, h * ry, 44, wh); g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(x, h * ry, 44, wh * 0.3); }
      }
    }
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = '700 20px Barlow, sans-serif';
    g.fillText(['A1', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'S1', 'S2', 'S3', 'GS', 'SLR'][idx % 14], w * 0.47, h * 0.62);
  });
}

function locoSide(def) {
  return tex(1024, 192, (g, w, h) => {
    const c = def.locoColor || def.main;
    g.fillStyle = c; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f3f1ea'; g.fillRect(0, h * 0.58, w, h * 0.07); g.fillRect(0, h * 0.72, w, h * 0.03);
    g.fillStyle = 'rgba(0,0,0,0.25)'; for (let x = 260; x < w - 260; x += 36) g.fillRect(x, h * 0.18, 22, h * 0.3);
    g.fillStyle = '#1c2632'; g.fillRect(40, h * 0.14, 90, h * 0.32); g.fillRect(w - 130, h * 0.14, 90, h * 0.32);
    g.fillStyle = '#ffffff'; g.font = '800 34px "Barlow Condensed", sans-serif'; g.fillText(def.freight ? 'WAG-12B 60012' : def.loco === 'diesel' ? 'WDP-4D 40071' : 'WAP-7 30421', w / 2 - 90, h * 0.9);
  });
}

const BOX = new THREE.BoxGeometry(1, 1, 1);
const WHEEL = new THREE.CylinderGeometry(0.5, 0.5, 0.18, 14); WHEEL.rotateX(Math.PI / 2);

export function buildTrain(def, narrow) {
  const S = narrow ? 0.62 : 1;
  const W = narrow ? 2.1 : 3.15;
  const floor = narrow ? 0.7 : 1.25;
  const cars = [];
  const lambert = c => new THREE.MeshLambertMaterial({ color: c });
  const dark = lambert('#1d2024'), roof = lambert('#5c6269'), under = lambert('#2a2d31');
  const glass = new THREE.MeshStandardMaterial({ color: '#0d141c', roughness: 0.15, metalness: 0.6 });
  const head = new THREE.MeshBasicMaterial({ color: '#fff6d0' });

  const bogies = (g, len, w) => {
    for (const x of [-len * 0.34, len * 0.34]) {
      const b = new THREE.Mesh(BOX, under); b.scale.set(3.2 * S, 0.7 * S, w * 0.85); b.position.set(x, floor - 0.55 * S, 0); g.add(b);
      for (const dx of [-1, 1]) for (const dz of [-1, 1]) { const wh = new THREE.Mesh(WHEEL, dark); wh.scale.setScalar(narrow ? 0.65 : 1); wh.position.set(x + dx * 1.1 * S, 0.5 * S, dz * (narrow ? 0.42 : 0.82)); g.add(wh); }
    }
    const u = new THREE.Mesh(BOX, under); u.scale.set(len * 0.6, 0.5 * S, w * 0.7); u.position.set(0, floor - 0.35, 0); g.add(u);
  };

  const sideBox = (len, h, w, sideTex, endMat, roofMat) => {
    const sm = new THREE.MeshLambertMaterial({ map: sideTex });
    const m = new THREE.Mesh(BOX, [endMat, endMat, roofMat, under, sm, sm]); m.scale.set(len, h, w); m.castShadow = true; return m;
  };

  // ---- locomotive / power car ----
  const front = new THREE.Group(); let flen;
  if (def.loco === 'emu') {
    flen = (def.nose === 'aero' ? 24 : 21) * S;
    const H = 3.0 * S;
    const st = coachSide(def, 'coach', 0);
    const body = sideBox(flen - 6 * S, H, W, st, lambert(def.main), roof); body.position.set(-3 * S, floor + H / 2, 0); front.add(body);
    // nose
    const g = new THREE.BoxGeometry(6 * S, H, W, 8, 5, 4); const p = g.attributes.position; const colors = [];
    const main = new THREE.Color(def.main), band = new THREE.Color(def.band), stripe = new THREE.Color(def.stripe || def.band), blk = new THREE.Color('#10161e');
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const t = (x + 3 * S) / (6 * S);
      const yb = -H / 2; const k = def.nose === 'aero' ? 0.62 : 0.12;
      y = yb + (y - yb) * (1 - k * Math.pow(t, 1.5)); z *= 1 - (def.nose === 'aero' ? 0.3 : 0.05) * t * t;
      p.setXYZ(i, x, y, z);
      const yr = (y - yb) / H;
      let c = main; if (yr < 0.35) c = band; if (yr > 0.32 && yr < 0.38) c = stripe; if (yr > 0.5 && t > 0.1 && t < 0.85 && Math.abs(z) < W * 0.42) c = blk;
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); g.computeVertexNormals();
    const nose = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.2 })); nose.position.set(flen / 2 - 3 * S, floor + H / 2, 0); nose.castShadow = true; front.add(nose);
    for (const z of [-0.9, 0.9]) { const l = new THREE.Mesh(BOX, head); l.scale.set(0.1, 0.18, 0.45); l.position.set(flen / 2 - 0.05, floor + 0.55, z * S); front.add(l); }
    bogies(front, flen, W);
  } else if (def.loco === 'steam') {
    flen = 10 * S; const c = lambert(def.locoColor);
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 5.2, 16), c); boiler.rotation.z = Math.PI / 2; boiler.position.set(1.2, floor + 1.1, 0); boiler.castShadow = true; front.add(boiler);
    const sb = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.78, 0.9, 16), dark); sb.rotation.z = Math.PI / 2; sb.position.set(3.7, floor + 1.1, 0); front.add(sb);
    const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 1.1, 10), dark); ch.position.set(3.7, floor + 2.3, 0); front.add(ch);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), lambert('#c9a227')); dome.position.set(1.3, floor + 1.9, 0); front.add(dome);
    const cab = new THREE.Mesh(BOX, c); cab.scale.set(2.4, 2.4, 2.0); cab.position.set(-2.4, floor + 1.4, 0); cab.castShadow = true; front.add(cab);
    const cr = new THREE.Mesh(BOX, dark); cr.scale.set(2.7, 0.12, 2.2); cr.position.set(-2.4, floor + 2.65, 0); front.add(cr);
    const tank = new THREE.Mesh(BOX, c); tank.scale.set(3.6, 0.9, 1.9); tank.position.set(1.0, floor + 0.55, 0); front.add(tank);
    const l = new THREE.Mesh(BOX, head); l.scale.set(0.1, 0.25, 0.25); l.position.set(4.2, floor + 1.9, 0); front.add(l);
    bogies(front, flen, 2.0);
  } else {
    flen = (def.loco === 'diesel' ? 21 : 20) * S * (def.freight ? 1.1 : 1);
    const H = 2.95 * S;
    const body = sideBox(flen, H, W, locoSide(def), lambert(def.locoColor || def.main), roof); body.position.set(0, floor + H / 2, 0); front.add(body);
    // cab face with windscreens
    const face = new THREE.Mesh(BOX, lambert(def.locoColor || def.main)); face.scale.set(0.3, H * 0.95, W * 0.98); face.position.set(flen / 2 + 0.05, floor + H / 2, 0); front.add(face);
    for (const z of [-0.62, 0.62]) { const ws = new THREE.Mesh(BOX, glass); ws.scale.set(0.12, H * 0.32, W * 0.36); ws.position.set(flen / 2 + 0.22, floor + H * 0.72, z * S); front.add(ws); }
    const sp = new THREE.Mesh(BOX, lambert('#f3f1ea')); sp.scale.set(0.12, 0.18, W); sp.position.set(flen / 2 + 0.22, floor + H * 0.35, 0); front.add(sp);
    for (const z of [-0.95, 0.95]) { const l = new THREE.Mesh(BOX, head); l.scale.set(0.1, 0.2, 0.3); l.position.set(flen / 2 + 0.23, floor + H * 0.2, z * S); front.add(l); }
    const hl = new THREE.Mesh(BOX, head); hl.scale.set(0.12, 0.25, 0.5); hl.position.set(flen / 2 + 0.23, floor + H + 0.05, 0); front.add(hl);
    if (def.loco === 'electric') {
      for (const x of [-flen * 0.3, flen * 0.3]) {
        const base = new THREE.Mesh(BOX, dark); base.scale.set(1.6, 0.15, 1.6); base.position.set(x, floor + H + 0.1, 0); front.add(base);
        const arm = new THREE.Mesh(BOX, dark); arm.scale.set(1.9, 0.06, 0.06); arm.rotation.z = 0.75; arm.position.set(x, floor + H + 0.75, 0); front.add(arm);
        const arm2 = new THREE.Mesh(BOX, dark); arm2.scale.set(1.9, 0.06, 0.06); arm2.rotation.z = -0.75; arm2.position.set(x + 0.3, floor + H + 1.75, 0); front.add(arm2);
        const shoe = new THREE.Mesh(BOX, dark); shoe.scale.set(0.12, 0.06, 1.7); shoe.position.set(x, floor + H + 2.5, 0); front.add(shoe);
      }
    } else {
      const ex = new THREE.Mesh(BOX, dark); ex.scale.set(1.2, 0.3, 0.7); ex.position.set(-flen * 0.1, floor + H + 0.15, 0); front.add(ex);
    }
    bogies(front, flen, W);
  }
  cars.push({ group: front, len: flen, loco: true });

  // ---- rake ----
  const n = def.cars;
  for (let i = 0; i < n; i++) {
    const g = new THREE.Group();
    const wagon = def.freight;
    const len = (wagon ? 10.7 : narrow ? 10 : def.loco === 'emu' ? 22 : 23.5) * (narrow ? 1 : 1);
    const H = (wagon ? 2.3 : def.tall ? 3.25 : 2.95) * S;
    const last = i === n - 1;
    if (last && def.loco === 'emu') {
      // driving trailer facing backwards
      const st = coachSide(def, 'coach', i);
      const body = sideBox(len - 6 * S, H, W, st, lambert(def.main), roof); body.position.set(3 * S, floor + H / 2, 0); g.add(body);
      const nose = front.children.find(c => c.geometry && c.geometry.attributes && c.geometry.attributes.color);
      if (nose) { const nn = nose.clone(); nn.position.set(-len / 2 + 3 * S, floor + H / 2, 0); nn.rotation.y = Math.PI; g.add(nn); }
    } else {
      const body = sideBox(len, H, W, coachSide(def, wagon ? 'wagon' : 'coach', i), wagon ? lambert(def.band) : dark, wagon ? lambert('#3a2a22') : roof);
      body.position.set(0, floor + H / 2 + (def.tall ? 0.15 : 0), 0); g.add(body);
      if (!wagon) { const gw = new THREE.Mesh(BOX, dark); gw.scale.set(len + 0.8, H * 0.8, W * 0.6); gw.position.set(0, floor + H * 0.45, 0); g.add(gw); }
    }
    bogies(g, len, W);
    cars.push({ group: g, len });
  }
  return cars;
}

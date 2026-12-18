import * as THREE from 'three';
import { TRAINS, CAPITALS, BIOMES, DEPART, OUTLINE, RIVERS, ZONES } from './data.js';
import { findRoute, edgePoints, neighbours, EDGE_INFO, clamp, lerp, smooth, rng } from './geo.js';
import { Track, LOOP, DOWN } from './track.js';
import { World } from './world.js';
import { buildTrain } from './train.js';
import { MISSIONS, getCareer, getRank, missionConfig, missionUnlocked, recordRun, getLeaderboard, saveJourneySnapshot, loadJourneySnapshot, clearJourneySnapshot, makeJourneySnapshot, buildConsistProfile } from './progression.js';

const $ = id => document.getElementById(id);
const fmtMoney = v => (v < 0 ? '−₹ ' : '₹ ') + Math.abs(Math.round(v)).toLocaleString('en-IN');
const fmtClock = sec => { sec = ((sec % 86400) + 86400) % 86400; const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); };
const fmtDur = sec => { const s = Math.max(0, Math.round(Math.abs(sec))); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const store = { get(k, d) { try { const v = localStorage.getItem('ry_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('ry_' + k, JSON.stringify(v)); } catch { } } };

// ===================== RENDERER =====================
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
const lowEnd = /Mobi|Android/i.test(navigator.userAgent);
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, lowEnd ? 1.25 : 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = !lowEnd;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 9500);
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, bot: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, haze: { value: 0 } },
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform vec3 top,hor,bot,sunCol,sunDir; uniform float haze; varying vec3 vP;
    void main(){ float y = vP.y; vec3 c = y > 0.0 ? mix(hor, top, pow(clamp(y,0.0,1.0), 0.55)) : mix(hor, bot, clamp(-y*6.0,0.0,1.0));
      float sd = max(dot(normalize(vP), normalize(sunDir)), 0.0); c += sunCol * (pow(sd, 900.0) * 3.0 + pow(sd, 12.0) * 0.35 * (1.0-haze));
      c = mix(c, hor, haze * (1.0 - clamp(y*2.5,0.0,1.0))); gl_FragColor = vec4(c,1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(8500, 32, 16), skyMat); sky.renderOrder = -1; scene.add(sky);
const hemi = new THREE.HemisphereLight('#bcd3ff', '#5a5040', 0.9); scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffffff', 2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 600 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const headlight = new THREE.SpotLight('#fff3d6', 0, 520, 0.32, 0.5, 1.2); scene.add(headlight, headlight.target);
scene.fog = new THREE.Fog('#a9bcd0', 300, 4200);

const ENV = {
  Morning: { top: '#3d78c4', hor: '#f3c99a', bot: '#7a7468', sun: '#ffd7a0', sunI: 2.6, elev: 14, az: 105, hemiS: '#cfe0ff', hemiG: '#6b5a44', hemiI: 1.0, fog: '#d9c6ae', exp: 1.05 },
  Evening: { top: '#2e4f8a', hor: '#f29a5a', bot: '#5e5048', sun: '#ffb070', sunI: 2.4, elev: 9, az: 260, hemiS: '#ffc9a0', hemiG: '#4a3c30', hemiI: 0.9, fog: '#d79a72', exp: 1.05 },
  Night: { top: '#050b18', hor: '#1b2740', bot: '#06090f', sun: '#9fb4e0', sunI: 0.4, elev: 35, az: 200, hemiS: '#4a6496', hemiG: '#15181f', hemiI: 0.5, fog: '#141c2b', exp: 1.25 },
};
function applyEnv(time, weather) {
  const e = { ...ENV[time] };
  let near = 400, far = 4200, haze = 0.1;
  if (weather === 'Fog') { near = 15; far = time === 'Night' ? 160 : 260; haze = 1; e.fog = time === 'Night' ? '#1d2330' : '#c9ccc8'; e.hor = e.fog; e.top = time === 'Night' ? '#141a26' : '#aeb6bd'; e.sunI *= 0.35; e.hemiI *= 1.1; }
  if (weather === 'Monsoon') { near = 60; far = 1300; haze = 0.8; e.fog = time === 'Night' ? '#1a2029' : '#8b949c'; e.hor = e.fog; e.top = time === 'Night' ? '#0e131b' : '#5f6b76'; e.sunI *= 0.3; e.hemiI *= 1.05; }
  scene.fog.color.set(e.fog); scene.fog.near = near; scene.fog.far = far;
  skyMat.uniforms.top.value.set(e.top); skyMat.uniforms.hor.value.set(e.hor); skyMat.uniforms.bot.value.set(e.bot); skyMat.uniforms.sunCol.value.set(e.sun).multiplyScalar(weather === 'Clear' ? 1 : 0.15); skyMat.uniforms.haze.value = haze;
  const el = e.elev * Math.PI / 180, az = e.az * Math.PI / 180;
  const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), -Math.cos(el) * Math.sin(az));
  skyMat.uniforms.sunDir.value.copy(dir); sunDirV.copy(dir);
  sun.color.set(e.sun); sun.intensity = e.sunI; hemi.color.set(e.hemiS); hemi.groundColor.set(e.hemiG); hemi.intensity = e.hemiI;
  renderer.toneMappingExposure = e.exp;
}
const sunDirV = new THREE.Vector3(0, 1, 0);

// ===================== AUDIO =====================
class Sound {
  constructor() { this.on = store.get('sound', true); this.ready = false; }
  init() {
    if (this.ready) return; this.ready = true;
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    const c = this.ctx = new A(); const m = this.master = c.createGain(); m.gain.value = this.on ? 0.7 : 0; m.connect(c.destination);
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = buf;
    const src = () => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
    const gain = (v = 0) => { const g = c.createGain(); g.gain.value = v; g.connect(m); return g; };
    this.gE = gain(); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380; lp.connect(this.gE);
    this.o1 = c.createOscillator(); this.o1.type = 'sawtooth'; this.o1.frequency.value = 48; this.o1.connect(lp); this.o1.start();
    this.o2 = c.createOscillator(); this.o2.type = 'square'; this.o2.frequency.value = 96; const g2 = c.createGain(); g2.gain.value = 0.25; this.o2.connect(g2); g2.connect(lp); this.o2.start();
    this.gW = gain(); this.ow = c.createOscillator(); this.ow.type = 'sine'; this.ow.frequency.value = 200; this.ow.connect(this.gW); this.ow.start();
    this.gR = gain(); const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 320; bp.Q.value = 0.6; src().connect(bp); bp.connect(this.gR);
    this.gWind = gain(); const lp2 = c.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 700; src().connect(lp2); lp2.connect(this.gWind);
    this.gRain = gain(); const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400; src().connect(hp); hp.connect(this.gRain);
    this.gB = gain(); const hp2 = c.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 2500; src().connect(hp2); hp2.connect(this.gB);
    this.gCrowd = gain(); const bp2 = c.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 600; bp2.Q.value = 1.2; src().connect(bp2); bp2.connect(this.gCrowd);
    this.gAI = gain(); const lpA = c.createBiquadFilter(); lpA.type = 'lowpass'; lpA.frequency.value = 500; src().connect(lpA); lpA.connect(this.gAI);
    this.aiO = c.createOscillator(); this.aiO.type = 'sawtooth'; this.aiO.frequency.value = 60; const aiG = c.createGain(); aiG.gain.value = 0.3; this.aiO.connect(aiG); aiG.connect(lpA); this.aiO.start();
    this.gAH = gain(); const ahl = c.createBiquadFilter(); ahl.type = 'lowpass'; ahl.frequency.value = 1800; ahl.connect(this.gAH);
    for (const f of [277, 349]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const g = c.createGain(); g.gain.value = 0.25; o.connect(g); g.connect(ahl); o.start(); }
    this.loadFiles();
    this.gH = gain(); const hl = c.createBiquadFilter(); hl.type = 'lowpass'; hl.frequency.value = 2200; hl.connect(this.gH);
    for (const f of [311, 370, 466]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const g = c.createGain(); g.gain.value = 0.22; o.connect(g); g.connect(hl); o.start(); }
  }
  set(g, v, t = 0.15) { if (g && this.ctx) g.gain.setTargetAtTime(v, this.ctx.currentTime, t); }
  toggle() { this.on = !this.on; store.set('sound', this.on); if (this.master) this.master.gain.value = this.on ? 0.7 : 0; }
  update(st) {
    if (!this.ctx) return;
    const kmh = st.v * 3.6; const p = Math.max(0, st.lever) / 8;
    this.o1.frequency.setTargetAtTime(42 + p * 30 + kmh * 0.12, this.ctx.currentTime, 0.4);
    this.o2.frequency.setTargetAtTime(84 + p * 60 + kmh * 0.24, this.ctx.currentTime, 0.4);
    this.ow.frequency.setTargetAtTime(160 + kmh * 7, this.ctx.currentTime, 0.2);
    const cab = st.cam === 0 ? 1 : 0.55;
    this.set(this.gE, (0.06 + p * 0.16) * cab * (st.electric ? 0.5 : 1));
    this.set(this.gW, st.electric ? Math.min(0.03, kmh / 4000) * (0.4 + p) : 0);
    this.set(this.gR, Math.min(0.35, kmh / 300) * (st.tunnel ? 2 : 1));
    this.set(this.gWind, Math.min(0.2, kmh / 700));
    this.set(this.gRain, st.rain ? 0.12 : 0);
    this.set(this.gB, st.brakeHiss ? 0.06 : 0, 0.05);
    this.set(this.gCrowd, st.crowd ? 0.06 : 0, 0.5);
    this.set(this.gH, st.horn && !this.buf.horn ? 0.28 : 0, 0.03);
    if (st.horn && this.buf.horn && !this.hornSrc) { this.hornSrc = this.play('horn', 0.9, true); }
    if (!st.horn && this.hornSrc) { try { this.hornSrc.stop(); } catch { } this.hornSrc = null; }
    const ad = st.ai ?? 1e9; const near = clamp(1 - ad / 450, 0, 1);
    this.set(this.gAI, near * near * 0.45 * (this.buf.train_passby ? 0.3 : 1), 0.1);
    if (this.aiO) this.aiO.frequency.setTargetAtTime(50 + (st.aiRel || 0) * 1.2, this.ctx.currentTime, 0.3);
    if (ad < 120 && !this.pbPlayed && this.buf.train_passby) { this.pbPlayed = true; this.play('train_passby', 0.9); }
    if (ad > 600) this.pbPlayed = false;
    // looping recordings, if they were provided
    this.loop('station_ambience', st.station < 450 ? 0.5 * (1 - st.station / 450) + (st.crowd ? 0.2 : 0) : 0);
    this.loop('train_cab_loop', kmh > 1 ? Math.min(0.6, 0.15 + kmh / 200) : 0.05, 0.6 + kmh / 160);
    this.loop('rain', st.rain ? 0.4 : 0);
    const nearSt = st.station < 450 ? 1 - st.station / 450 : 0;
    this.loop('crowd_chatter', nearSt * (st.crowd ? 0.9 : 0.5) * (this.buf.station_ambience ? 0.6 : 1));
    // platform vendors calling out, from random spots along the platform
    const now = this.ctx.currentTime; if (this.vendorAt == null) this.vendorAt = now + 3;
    if (nearSt > 0.6 && now >= this.vendorAt) {
      const v = ['vendor_chai', 'vendor_samosa', 'vendor_bhel', 'vendor_biryani', 'vendor_water'].filter(n => this.buf[n]);
      if (v.length) { const n = v[Math.floor(Math.random() * v.length)]; if (n !== this.lastVendor || v.length === 1) { this.lastVendor = n; this.play(n, (0.25 + Math.random() * 0.25) * nearSt * (st.cam === 0 ? 0.6 : 1), false, (Math.random() - 0.5) * 1.6); } }
      this.vendorAt = now + 5 + Math.random() * 7;
    }
  }
  aiHorn() { if (!this.ctx) return; if (this.buf.horn_far) { this.play('horn_far', 0.6); return; } const t = this.ctx.currentTime; this.gAH.gain.cancelScheduledValues(t); this.gAH.gain.setValueAtTime(0, t); this.gAH.gain.linearRampToValueAtTime(0.12, t + 0.05); this.gAH.gain.setValueAtTime(0.12, t + 1.2); this.gAH.gain.linearRampToValueAtTime(0, t + 1.5); }
  async loadFiles() {
    this.buf = {}; this.loops = {};
    try {
      const r = await fetch('sounds/manifest.json'); if (!r.ok) return; const list = await r.json();
      // fetch several at a time so the station sounds are ready quickly
      let i = 0; const one = async () => { while (i < list.length) { const name = list[i++]; try { const a = await fetch('sounds/' + name + '.mp3'); if (!a.ok) continue; this.buf[name] = await this.ctx.decodeAudioData(await a.arrayBuffer()); } catch { } } };
      await Promise.all([one(), one(), one(), one(), one(), one()]);
    } catch { }
  }
  play(name, vol = 1, loop = false, pan = 0, when = 0) {
    const b = this.buf && this.buf[name]; if (!b || !this.ctx) return null;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = loop; const g = this.ctx.createGain(); g.gain.value = vol; s.connect(g);
    if (pan && this.ctx.createStereoPanner) { const P = this.ctx.createStereoPanner(); P.pan.value = clamp(pan, -1, 1); g.connect(P); P.connect(this.master); } else g.connect(this.master);
    s.start(this.ctx.currentTime + when); return s;
  }
  loop(name, vol, rate = 1) {
    if (!this.buf || !this.buf[name]) return;
    let L = this.loops[name];
    if (!L) { const s = this.ctx.createBufferSource(); s.buffer = this.buf[name]; s.loop = true; const g = this.ctx.createGain(); g.gain.value = 0; s.connect(g); g.connect(this.master); s.start(); L = this.loops[name] = { s, g }; }
    L.g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.4); L.s.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.4);
  }
  // Indian Railways style: chime, then English, Hindi and the station's own language, one after another
  announce(st, kind) {
    if (!this.ctx || !this.buf) return;
    const now = this.ctx.currentTime;
    if (kind !== 'standing' && this.annSrcs) for (const x of this.annSrcs) { try { x.stop(); } catch { } } // a new event cuts the old one
    const slug = st.name.toLowerCase().replace(/\(.*\)/, '').trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const lang = LANG[CAPITALS[st.cap]?.state || stateOf(st)] || 'hi';
    const order = [...new Set(['en', 'hi', lang])];
    const seq = [];
    for (const l of order) { const n = [`ann_${kind}_${slug}_${l}`, `ann_${kind}_${l}`].find(k => this.buf[k]); if (n) seq.push(n); }
    if (!seq.length) return;
    this.annSrcs = []; let t = 0;
    const c = this.buf.ann_chime; if (c) { this.annSrcs.push(this.play('ann_chime', 0.5)); t = Math.min(c.duration, 3.5) + 0.2; }
    for (const n of seq) { this.annSrcs.push(this.play(n, 0.95, false, 0, t)); t += this.buf[n].duration + 0.9; }
    this.annBusyUntil = now + t;
  }
  // while the train stands at a platform the announcement repeats every so often
  standingTick(st) {
    if (!this.ctx || !st) return;
    const now = this.ctx.currentTime;
    if (this.standSt !== st) { this.standSt = st; this.nextStand = Math.max(now, this.annBusyUntil || 0) + 4; return; }
    if (now >= this.nextStand && now >= (this.annBusyUntil || 0)) { this.announce(st, 'standing'); this.nextStand = (this.annBusyUntil || now) + 14 + Math.random() * 8; }
  }
  clack(vol) {
    if (!this.ctx) return; const c = this.ctx; const s = c.createBufferSource(); s.buffer = this.noise; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 2;
    const g = c.createGain(); g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.07);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(c.currentTime, Math.random()); s.stop(c.currentTime + 0.1);
  }
  chime() {
    if (!this.ctx) return; const c = this.ctx;
    [[784, 0], [659, 0.35], [523, 0.7]].forEach(([f, t]) => { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = c.createGain(); g.gain.setValueAtTime(0, c.currentTime + t); g.gain.linearRampToValueAtTime(0.18, c.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + t + 0.9); o.connect(g); g.connect(this.master); o.start(c.currentTime + t); o.stop(c.currentTime + t + 1); });
  }
}
const sound = new Sound(); sound.buf = {}; sound.loops = {};
const LANG = { 'Maharashtra': 'mr', 'West Bengal': 'bn', 'Tripura': 'bn', 'Odisha': 'or', 'Tamil Nadu': 'ta', 'Puducherry': 'ta', 'Andhra Pradesh': 'te', 'Telangana': 'te', 'Karnataka': 'kn', 'Kerala': 'ml', 'Gujarat': 'gu', 'Dadra and Nagar Haveli and Daman and Diu': 'gu', 'Assam': 'as', 'Punjab and Haryana': 'pa', 'Goa': 'kok', 'Jammu and Kashmir': 'ur', 'Sikkim': 'ne', 'Manipur': 'mni', 'Meghalaya': 'en', 'Nagaland': 'en', 'Mizoram': 'en', 'Arunachal Pradesh': 'hi', 'Chhattisgarh': 'hne' };
function stateOf(st) { let best = null, bd = 1e9; for (const c of Object.values(CAPITALS)) { const d = (c.lat - st.lat) ** 2 + (c.lon - st.lon) ** 2; if (d < bd) { bd = d; best = c.state; } } return best; }

// ===================== RAIN =====================
const rainGeo = new THREE.BufferGeometry(); const RN = 2400; const rainPos = new Float32Array(RN * 6);
for (let i = 0; i < RN; i++) { const x = (Math.random() - 0.5) * 120, y = Math.random() * 60, z = (Math.random() - 0.5) * 120; rainPos.set([x, y, z, x + 0.15, y - 1.1, z], i * 6); }
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: '#c9d6e2', transparent: true, opacity: 0.45 })); rain.frustumCulled = false; rain.visible = false; scene.add(rain);

// ===================== SESSION =====================
const CAPFACT = {
  'Mumbai': 'Chhatrapati Shivaji Maharaj Terminus was built in 1888 in Victorian Gothic style. It is a UNESCO World Heritage Site.',
  'Kolkata': 'Howrah is one of the oldest and busiest stations in India, across the Hooghly from Kolkata.',
  'New Delhi': 'The national capital, and the hub of the Rajdhani trains to every state capital.',
  'Jaipur': 'The Pink City, painted pink to welcome the Prince of Wales in 1876.',
  'Chennai': 'Chennai Central’s red-brick clock tower has been a landmark since 1873.',
  'Shimla': 'The old summer capital of British India, at the top of the Kalka–Shimla line.',
  'Dispur': 'Assam’s capital sits within Guwahati, the gateway to the Northeast on the Brahmaputra.',
  'Bengaluru': 'The Garden City on the Deccan plateau, about 900 m above the sea.',
  'Thiruvananthapuram': 'Kerala’s capital, a short way from India’s southern tip.',
  'Srinagar': 'Reached by the line through the Pir Panjal and over the Chenab, one of the highest rail bridges in the world.',
};

class Session {
  constructor(cfg) {
    const baseDef = TRAINS.find(t => t.id === cfg.train) || TRAINS[1];
    const consist = buildConsistProfile(baseDef, cfg.coachCount);
    this.cfg = { ...cfg, coachCount: consist.coachCount, engineCount: consist.engineCount }; this.def = { ...baseDef, cars: consist.coachCount, acc: consist.acc, brake: consist.brake };
    this.gauge = this.def.gauge === 'narrow' ? 'narrow' : 'broad';
    this.attract = !!cfg.attract;
    this.dest = cfg.free ? null : cfg.to;
    let plan;
    if (this.gauge === 'narrow') { cfg.from = 'Chandigarh'; this.dest = 'Shimla'; plan = ['Shimla']; }
    else if (cfg.free) { const n = neighbours(cfg.from, 'broad'); plan = [n[Math.floor(Math.random() * n.length)]]; }
    else { const r = findRoute(cfg.from, cfg.to, 'broad'); plan = r ? r.path.slice(1) : [neighbours(cfg.from, 'broad')[0]]; }
    this.plan = plan; this.from = cfg.from;
    this.track = new Track(this.def, { long: cfg.long, seedKey: cfg.from + (this.dest || 'free') + this.def.id + (cfg.seed || '') });
    this.track.start(cfg.from, plan[0]);
    this.appendNext();
    while (this.track.length < 5200 && this.plan.length && !this.needsDecision(this.lastCap())) this.appendNext();
    this.world = new World(scene, this.track, this.def, { time: cfg.time, weather: cfg.weather });
    // train
    this.cars = buildTrain(this.def, this.gauge === 'narrow');
    if (consist.engineCount === 2) { const rear = buildTrain({ ...this.def, cars: 0 }, this.gauge === 'narrow')[0]; rear.flip = true; this.cars.push(rear); }
    this.trainGroup = new THREE.Group(); for (const c of this.cars) { c.group.rotation.order = 'YZX'; this.trainGroup.add(c.group); c.group.traverse(o => { if (o.isMesh) o.castShadow = true; }); }
    scene.add(this.trainGroup);
    // state
    const st0 = this.track.stations[0];
    this.s = st0.stopS; this.v = 0; this.lever = 0; this.brake = 0.4; this.emg = false; this.t = 0;
    this.clock0 = (DEPART[cfg.time] || 6.5) * 3600;
    this.phase = 'dwell'; this.dwell = this.attract ? 0 : 7; this.doors = !this.attract; this.st = st0; st0.served = true; st0.arrived = true;
    this.earn = 0; this.spent = 0; this.energy = 100; this.vcdAt = 0; this.vcdDue = 0; this.tiredMsg = 0; this.ended = false; this.happy = 100; this.spads = 0; this.onTime = 0; this.halts = 0; this.perfect = 0; this.overT = 0; this.maxOver = 0; this.emgCount = 0;
    this.cam = this.attract ? 1 : 0; this.look = { yaw: 0, pitch: -0.06 }; this.light = cfg.time === 'Night' || cfg.weather === 'Fog'; this.wipers = cfg.weather === 'Monsoon'; this.sand = 0; this.slip = false;
    this.horn = false; this.lastClack = 0; this.sigIdx = 0; this.stIdx = 1; this.lmQueue = []; this.lmUntil = 0; this.lastBiome = this.track.biomeAt(this.s); this.announced = new Set();
    this.decision = null; this.prevCaps = [cfg.from]; this.msgUntil = 0; this.kavachAct = 0; this.passengers = 300 + Math.floor(Math.random() * 400);
    this.ts = null; this.attractCamT = 0; this.decHist = [];
    this.ai = []; this.nextOnc = 20 + Math.random() * 20; this.auto = false; this.mul = 1; this.prec = null;
    this.computeDue();
  }
  lastCap() { return this.track.legs[this.track.legs.length - 1].to; }
  needsDecision(X) {
    if (this.attract) return false;
    if (X === this.dest && !this.plan.length) return false;
    const prev = this.track.legs[this.track.legs.length - 1].from;
    const opts = neighbours(X, this.gauge).filter(n => n !== prev);
    return (this.cfg.junctions || this.cfg.free) && opts.length >= 2;
  }
  appendNext() {
    const X = this.lastCap ? (this.track.legs.length ? this.lastCap() : this.from) : this.from;
    const next = this.plan.shift(); if (!next) return;
    const pts = edgePoints(X, next); if (!pts) return;
    this.track.appendEdge(pts, X, next);
    this.afterAppend();
  }
  afterAppend() {
    this.track.computeLimits(this.def.max);
    for (const st of this.track.stations) {
      if (st.haltSet) continue;
      const isDest = this.dest && st.cap === this.dest && this.plan.length === 0 && st === this.track.stations[this.track.stations.length - 1];
      st.halt = st.idx === 0 || isDest || this.def.halts === 'all' || this.cfg.stopAll || (this.def.halts === 'capitals' && !!st.cap) || (this.def.halts === 'ends' && this.cfg.free && !!st.cap);
      const ov = (this.cfg.stops || {})[st.name];
      if (ov === true) st.halt = true; else if (ov === false && st.idx !== 0 && !isDest) st.halt = false;
      if (this.attract) st.halt = st.idx === 0;
      st.isDest = !!isDest; st.haltSet = true;
    }
    if (this.computeDue) this.computeDue();
    this.progressDirty = true;
  }
  computeDue() {
    const T = this.track; let lastT = 0, lastS = T.stations[0].stopS;
    for (const st of T.stations) {
      if (st.idx === 0) { st.due = 0; continue; }
      if (st.due !== undefined) { lastT = st.due + (st.halt ? 40 : 0); lastS = st.stopS; continue; }
      let tt = 0; for (let s = lastS; s < st.stopS; s += 20) tt += 20 / Math.max(8, (T.limitAt(s) / 3.6) * 0.82);
      st.due = lastT + tt + (st.halt ? 35 : 0);
      lastT = st.due + (st.halt ? 40 : 0); lastS = st.stopS;
    }
  }
  dispose() {
    for (const a of this.ai) releaseAI(a); this.ai = [];
    scene.remove(this.trainGroup); this.world._disposeAll?.();
    for (const [k, c] of this.world.chunks) this.world._dispose(c);
    scene.remove(this.world.root);
    this.trainGroup.traverse(o => { if (o.geometry && o.geometry.attributes.color) o.geometry.dispose(); });
  }

  // ---------------- per frame ----------------
  update(dt) {
    const T = this.track, def = this.def;
    this.t += dt;
    // ----- track extension and junctions -----
    if (!T.finished && T.length - this.s < 4500) {
      const X = this.lastCap();
      if (!this.decision) {
        if (this.dest && X === this.dest && !this.plan.length) { T.finish(); this.afterAppend(); }
        else if (this.needsDecision(X)) this.openDecision(X);
        else if (this.plan.length) this.appendNext();
        else if (this.attract) { const prev = T.legs[T.legs.length - 1].from; const n = neighbours(X, 'broad').filter(x => x !== prev); this.plan.push(n[0] || prev); this.appendNext(); }
        else { T.finish(); this.afterAppend(); }
      } else if (T.length - this.s < 3100 || this.t > this.decision.until) this.choose(this.decision.def);
    }
    this.world.update(this.s);
    // ----- input to lever -----
    if (this.attract) this.autopilot(dt);
    else if (this.auto) this.playerAuto();
    this.traffic(dt);
    // ----- physics -----
    const vmax = def.max / 3.6; const pose = T.pose(this.s); const grade = pose.grade;
    const kmh = this.v * 3.6; const limit = T.limitAt(this.s);
    let traction = 0;
    if (this.lever > 0 && !this.doors && !this.emg) {
      traction = def.acc * (this.lever / 8) * Math.min(1, (0.33 * vmax) / Math.max(this.v, 0.5));
      if (this.v > vmax) traction = 0;
    }
    // adhesion
    const biome = T.biomeAt(this.s);
    const wet = this.cfg.weather === 'Monsoon' || this.cfg.weather === 'Fog';
    const risk = (wet ? 1 : 0) + (biome === 'desert' ? 0.6 : 0) + (grade > 0.012 ? 1 : 0) + (this.lever >= 7 ? 0.5 : 0);
    this.slip = risk >= 1.5 && this.lever >= 6 && this.v < 14 && this.v > 0.3 && this.sand <= 0 && !this.attract;
    if (this.slip) traction *= 0.45;
    // brakes
    let bTarget = this.lever < 0 ? -this.lever / 6 : 0;
    if (this.emg) bTarget = 1.5;
    // Kavach
    this.kavachAct = 0;
    if (this.cfg.kavach && !this.attract) {
      const red = this.nextRed;
      if (red && this.v > 0.5) {
        const d = red.s - this.s - 25; const need = (this.v * this.v) / (2 * 0.7 * def.brake) + this.v * 2.5;
        if (d < need) { bTarget = Math.max(bTarget, d < 30 ? 1.2 : 0.9); this.kavachAct = 1; traction = 0; }
      }
      if (kmh > limit + 6) { bTarget = Math.max(bTarget, 0.6); traction = 0; this.kavachAct = 2; }
    }
    const rate = bTarget > this.brake ? 0.55 : 0.4;
    this.brake += clamp(bTarget - this.brake, -rate * dt, rate * dt);
    if (this.emg) this.brake = Math.max(this.brake, Math.min(1.5, this.brake + 1.5 * dt));
    const resist = this.v > 0.01 ? 0.006 + 0.00007 * this.v * this.v : 0;
    let a = traction - this.brake * def.brake - resist - 9.81 * grade;
    if (this.v <= 0.01 && a < 0) { a = 0; this.v = 0; if (grade < -0.012 && this.brake < 0.1) a = -9.81 * grade - 0.02; }
    this.v = Math.max(0, this.v + a * dt);
    this.acc = a;
    if (this.s + this.v * dt > T.length - 40) this.v = 0;
    const prevS = this.s; this.s += this.v * dt;
    if (this.v < 0.05 && this.emg && this.lever >= 0) this.emg = false;
    if (this.sand > 0) this.sand -= dt;
    // clack
    if (this.v > 1.5 && Math.floor(this.s / 26) !== Math.floor(prevS / 26)) { sound.clack(0.25); setTimeout(() => sound.clack(0.2), Math.max(40, 2600 / this.v)); }
    // ----- signals -----
    this.signalLogic(prevS);
    // ----- stations -----
    this.stationLogic(dt, prevS);
    if (!this.attract && this.phase === 'stopped' && this.st && this._lastCheckpoint !== this.st.idx) {
      const checkpoint = makeJourneySnapshot(this);
      if (checkpoint && saveJourneySnapshot(checkpoint)) this._lastCheckpoint = this.st.idx;
    }
    this.pilotLogic(dt);
    // ----- scoring -----
    if (!this.attract) {
      if (kmh > limit + 3) { this.overT += dt; this.maxOver = Math.max(this.maxOver, kmh - limit); if (this.overT > 1.5) { if (!this._metaOverspeed) flashMeta('warning'); this._metaOverspeed = true; this.earn -= dt * 8 * (kmh - limit) / 5; this.happy -= dt * 0.4; this.toast(`Over the speed limit of ${limit} km/h`, 'warn', 1.2); } }
      else { this.overT = 0; this._metaOverspeed = false; }
      if (a < -1.25 && !this.emg) this.happy -= dt * 1.2;
      this.happy = clamp(this.happy, 0, 100);
    }
    this.landmarks();
    this.placeTrain();
    this.updateCamera(dt);
  }

  autopilot(dt) {
    const T = this.track; const lim = T.limitAt(this.s); let tgt = lim * 0.92;
    // look ahead for lower limits
    for (let d = 50; d < 1500; d += 50) { const l = T.limitAt(this.s + d) * 0.92; const vAllowed = Math.sqrt(Math.max(0, (l / 3.6) ** 2 + 2 * 0.45 * d)) * 3.6; tgt = Math.min(tgt, vAllowed); }
    const kmh = this.v * 3.6; const e = tgt - kmh;
    this.lever = e > 6 ? 8 : e > 1 ? 4 : e > -2 ? 0 : e > -6 ? -2 : -4;
    if (this.phase !== 'run') { this.phase = 'run'; this.doors = false; }
  }

  signalLogic(prevS) {
    const T = this.track; const sigs = T.signals;
    while (this.sigIdx < sigs.length && sigs[this.sigIdx].s < this.s) {
      const sg = sigs[this.sigIdx];
      if (sg.aspect === 'R' && !this.attract) { this.spads++; this.earn -= 1500; this.happy -= 10; flashMeta('danger'); this.toast('Signal passed at danger. ₹1,500 fine', 'bad', 4); }
      this.sigIdx++;
    }
    const win = sigs.slice(this.sigIdx, this.sigIdx + 6);
    let nextAsp = 'G';
    for (let i = win.length - 1; i >= 0; i--) {
      const sg = win[i]; let a;
      if (this.attract) a = 'G';
      else if (sg.type === 'starter') a = sg.st.halt && !sg.st.departed ? 'R' : (nextAsp === 'R' ? 'Y' : nextAsp === 'Y' ? 'YY' : 'G');
      else if (sg.block && !sg.cleared) {
        a = 'R';
        if (!sg.clearAt && sg.s - this.s < 1100) sg.clearAt = this.t + 9 + Math.random() * 14;
        if (sg.clearAt && this.t > sg.clearAt) { sg.cleared = true; a = 'G'; }
      } else a = nextAsp === 'R' ? 'Y' : nextAsp === 'Y' ? 'YY' : 'G';
      sg.aspect = a; nextAsp = a;
      this.world.paintSignal(sg, a);
    }
    for (let i = Math.max(0, this.sigIdx - 3); i < this.sigIdx; i++) this.world.paintSignal(sigs[i], 'R');
    this.nextSig = win[0] || null;
    this.nextRed = win.find(s => s.aspect === 'R' && s.s - this.s < 2600) || null;
  }

  stationLogic(dt, prevS) {
    const T = this.track; const st = T.stations[this.stIdx];
    if (this.phase === 'dwell') {
      this.dwell -= dt;
      if (this.dwell <= 0 && this.doors) { this.phase = 'boarded'; this.toast('Boarding complete. Press D to close the doors.', 'ok', 6); }
      return;
    }
    if (this.phase === 'closing') {
      this.dwell -= dt;
      if (this.dwell <= 0) {
        if (this.prec && !this.prec.passed) { this.phase = 'held'; this.toast(`Hold at the starter. ${this.prec.def.name} is overtaking on the main line.`, 'warn', 6); return; }
        this.st.departed = true; this.phase = 'run'; this.toast('Guard: all doors closed. Right away.', 'ok', 4);
      }
      return;
    }
    if (this.phase === 'held') { if (!this.prec || this.prec.passed) { this.prec = null; this.st.departed = true; this.phase = 'run'; this.toast('Line clear. The starter is green. Right away.', 'ok', 4); } return; }
    if (this.phase === 'boarded' || this.phase === 'stopped' || this.phase === 'done') {
      if (this.phase === 'stopped' && this.t > this.autoDoor && !this.doors) this.toggleDoors();
      return;
    }
    if (!st) return;
    if (!st.halt) {
      if (this.s > st.s - st.L / 2 && !st.passMsg) { st.passMsg = true; this.toast(`Running through ${st.name}`, 'ok', 3); }
      if (this.s > st.s + st.L / 2 + 40) { st.departed = true; this.stIdx++; }
      return;
    }
    if (st.isDest && this.overshoot) {
      if (this.v < 0.12) { this.phase = 'stopped'; this.st = st; st.arrived = true; this.missionComplete(true); }
      return;
    }
    const lo = st.isDest ? Math.min(st.stopS - 45, st.s - st.L / 2 + 20) : st.stopS - 45;
    if (this.v < 0.12 && this.s > lo && this.s < st.stopS + (st.isDest ? 30 : 16)) {
      this.phase = 'stopped'; this.st = st; st.arrived = true; this.halts++;
      const late = this.t - st.due; const off = this.s - st.stopS;
      let pay = Math.abs(late) <= 60 ? 600 : late <= 180 ? 350 : late < -60 ? 400 : 150;
      if (Math.abs(late) <= 60) this.onTime++;
      let note = Math.abs(late) <= 60 ? 'On time' : late > 0 ? `${fmtDur(late)} late` : `${fmtDur(late)} early`;
      if (Math.abs(off) < 5) { pay += 200; this.perfect++; note += ', perfect stop'; }
      this.earn += pay; st.pay = pay;
      sound.announce(st, 'arrived');
      if (st.isDest) { this.toast(`${st.name}: ${note}. +₹${pay}. You have reached your destination.`, 'ok', 5); this.missionComplete(false); return; }
      this.toast(`${st.name}: ${note}. +₹${pay}. Press D to open the doors.`, 'ok', 5);
      this.autoDoor = this.t + 4;
      if (!st.isDest && st.idx > 0 && this.gauge === 'broad' && !this.cfg.attract && Math.random() < 0.35) this.spawnOvertaker(st);
      return;
    }
    if (this.s > st.stopS + 40 && st.isDest) {
      if (!this.overshoot) { this.overshoot = true; this.emg = true; this.lever = -6; this.earn -= 800; this.happy -= 15; this.toast(`You overshot the ${st.name} platform. −₹800`, 'bad', 5); }
      return;
    }
    if (this.s > st.stopS + 40) {
      st.served = true; st.departed = true; this.stIdx++; this.earn -= 800; this.happy -= 15;
      this.toast(`You ran through ${st.name} without stopping. −₹800`, 'bad', 4);
    }
  }

  // the run ends the moment the train stands at its destination
  missionComplete(overshot) {
    if (this.phase === 'done' || this.ended) return;
    this.phase = 'done'; this.doors = true; this.lever = 0; this.emg = false; this.vcdDue = 0;
    this.overshotDest = !!overshot; sound.chime();
    this.toast(`Welcome to ${this.st.name}. Mission complete.`, 'ok', 6);
    setTimeout(() => { if (S === this) endJourney(); }, 4000);
  }
  // pilot energy: driving tires the pilot; food from the platform stall restores it
  pilotLogic(dt) {
    if (this.attract || this.phase === 'done') return;
    if (this.phase === 'run' && this.v > 0.5) this.energy = Math.max(0, this.energy - dt * 0.2);
    if (this.energy < 35 && this.t - this.tiredMsg > 90) { this.tiredMsg = this.t; flashMeta(this.energy < 15 ? 'danger' : 'warning'); this.toast(this.energy < 15 ? 'You are exhausted. Answer the vigilance checks, and buy food at the next stop.' : 'You are getting tired. Buy chai or a samosa at the next stop.', 'warn', 6); }
    // vigilance control device: a tired pilot must acknowledge it, or the train brakes itself
    if (this.vcdDue) {
      if (this.t > this.vcdDue) { this.vcdDue = 0; this.vcdAt = this.t + 25; this.emg = true; this.lever = -6; this.earn -= 300; this.happy -= 6; this.toast('No response to the vigilance check. Emergency brakes applied. −₹300', 'bad', 5); }
    } else if (this.energy < 15 && this.phase === 'run' && this.v > 1) {
      if (!this.vcdAt) this.vcdAt = this.t + 8;
      if (this.t > this.vcdAt) { this.vcdDue = this.t + 8; sound.chime(); }
    }
  }
  ackVigilance() { if (this.vcdDue) { this.vcdDue = 0; this.vcdAt = this.t + 20 + Math.random() * 15; this.toast('Vigilance acknowledged', 'ok', 2); } }
  buyFood(item) {
    const wallet = store.get('earn', 1500) + this.earn;
    if (wallet < item.price) { this.toast(`Not enough money for ${item.name}`, 'warn', 3); return; }
    if (this.energy >= 99) { this.toast('You are fresh. Keep it for later.', 'ok', 2); return; }
    this.earn -= item.price; this.spent += item.price; this.energy = Math.min(100, this.energy + item.energy);
    sound.play(item.sound, 0.8);
    this.toast(`${item.name} bought. Energy ${Math.round(this.energy)}%. −₹${item.price}`, 'ok', 3);
  }
  toggleDoors() {
    if (this.attract) return;
    if (this.v > 0.2) { this.toast('Stop the train before opening the doors', 'warn', 2); return; }
    if (!this.doors && this.phase === 'stopped') {
      this.doors = true; this.phase = 'dwell'; this.dwell = this.st.cap ? 12 : 7; sound.chime();
      const off = 20 + Math.floor(Math.random() * 80), on = 20 + Math.floor(Math.random() * 120); this.passengers = Math.max(50, this.passengers - off + on);
      if (this.st.isDest) this.missionComplete(false);
      return;
    }
    if (this.doors && this.phase === 'dwell') { this.toast('Passengers are still boarding', 'warn', 2); return; }
    if (this.doors && this.phase === 'boarded') { this.doors = false; this.phase = 'closing'; this.dwell = 2.5; this.st.served = true; if (this.stIdx === this.st.idx) this.stIdx++; return; }
  }

  openDecision(X) {
    const prev = this.track.legs[this.track.legs.length - 1].from;
    let opts = neighbours(X, this.gauge).filter(n => n !== prev);
    const planned = this.plan[0] || null;
    if (planned && !opts.includes(planned)) opts.unshift(planned);
    opts.sort((a, b) => (b === planned) - (a === planned));
    opts = opts.slice(0, this.cfg.free ? 3 : 4);
    const list = opts.map(o => ({ to: o, planned: o === planned }));
    if (this.cfg.free) list.push({ to: null, end: true });
    const def = planned || opts[0];
    this.decision = { X, list, def, until: this.t + 25 };
    showJunction(this, this.decision);
  }
  choose(to) {
    const d = this.decision; if (!d) return; this.decision = null; hideJunction();
    if (to === null) { this.dest = d.X; this.plan = []; const last = this.track.stations[this.track.stations.length - 1]; last.halt = true; last.isDest = true; this.track.finish(); this.afterAppend(); this.toast(`Journey will end at ${CAPITALS[d.X].st}`, 'ok', 3); return; }
    if (this.dest) {
      if (to !== this.plan[0]) { const r = to === this.dest ? { path: [to] } : findRoute(to, this.dest, this.gauge); this.plan = r ? [to, ...r.path.slice(1)] : [to]; if (!r) this.dest = to; this.toast(`New route via ${to}`, 'ok', 3); }
    } else this.plan = [to];
    this.appendNext();
  }

  landmarks() {
    if (this.attract) return;
    const T = this.track;
    { const nx = T.stations.slice(this.stIdx).find(x => x.halt); if (nx && !nx.annApproach && nx.stopS - this.s < 1300) { nx.annApproach = true; sound.announce(nx, 'approach'); } }
    for (const b of T.bridges) {
      if (b.kind !== 'river' || this.announced.has(b)) continue;
      if (b.s0 - this.s < 900 && b.s0 > this.s) { this.announced.add(b); this.showLm('Ahead, ' + BIOMES[T.biomeAt(b.mid)].name, `${b.name} river`, b.fact); }
    }
    const bk = T.biomeAt(this.s);
    if (bk !== this.lastBiome && T.biomeAt(this.s - 300) === bk) { this.lastBiome = bk; this.showLm('Entering', BIOMES[bk].name, BIOMES[bk].fact); }
    for (const st of T.stations) {
      if (!st.cap || this.announced.has(st) || st.idx === 0) continue;
      if (st.s - this.s < 1800 && st.s > this.s) { this.announced.add(st); const C = CAPITALS[st.cap]; this.showLm('Approaching', st.name, CAPFACT[st.cap] || `${st.cap} is the capital of ${C.state}.`); }
    }
    for (const t of T.tunnels) {
      if (this.announced.has(t)) continue;
      if (t.s0 - this.s < 350 && t.s0 > this.s) { this.announced.add(t); if (!this.light) this.toast('Tunnel ahead. Press H for the headlight.', 'warn', 3); }
    }
  }
  showLm(side, title, text) { this.lmQueue.push({ side, title, text }); if (this.lmQueue.length > 2) this.lmQueue.shift(); }

  playerAuto() {
    const T = this.track; if (this.phase !== 'run') { this.lever = Math.min(this.lever, 0); return; }
    const nx = T.stations.slice(this.stIdx).find(x => x.halt);
    if (nx && nx.stopS - this.s < 1500) { this.auto = false; this.lever = 0; this.toast(`Autopilot off. Bring the train into ${nx.name}.`, 'warn', 5); return; }
    let tgt = T.limitAt(this.s) - 3;
    for (let d = 50; d < 1600; d += 50) { const l = T.limitAt(this.s + d) - 3; tgt = Math.min(tgt, Math.sqrt(Math.max(0, (l / 3.6) ** 2 + 2 * 0.4 * this.def.brake * d)) * 3.6); }
    if (this.nextRed) { const d = this.nextRed.s - this.s - 50; tgt = Math.min(tgt, Math.sqrt(Math.max(0, 2 * 0.45 * this.def.brake * d)) * 3.6); }
    const e = tgt - this.v * 3.6;
    this.lever = e > 8 ? 8 : e > 3 ? 5 : e > 0 ? 2 : e > -3 ? 0 : e > -8 ? -2 : -5;
  }
  spawnOvertaker(st) {
    const opts = TRAINS.filter(t => !t.gauge && t.id !== this.def.id && t.max >= 110 && !t.freight);
    const def = opts[Math.floor(Math.random() * opts.length)];
    const a = acquireAI(def); if (!a) return;
    a.dir = 1; a.lane = () => 0; a.s = this.s - 1100; a.v = Math.min(def.max, 120) / 3.6; a.kind = 'overtake'; a.st = st; a.horned = false;
    this.ai.push(a); this.prec = a; a.passed = false;
  }
  traffic(dt) {
    const T = this.track;
    if (this.gauge === 'broad' && this.t > this.nextOnc && !this.ai.some(a => a.dir < 0) && T.length > this.s + 2800) {
      const opts = TRAINS.filter(t => !t.gauge && t.id !== this.def.id);
      const def = opts[Math.floor(Math.random() * opts.length)];
      const a = acquireAI(def);
      if (a) { a.dir = -1; a.lane = () => DOWN; a.s = this.s + 2200 + Math.random() * 400; a.v = Math.min(def.max, def.freight ? 75 : 115) / 3.6 * (0.8 + Math.random() * 0.2); a.kind = 'oncoming'; a.horned = false; this.ai.push(a); }
      this.nextOnc = this.t + 45 + Math.random() * 60;
    }
    let near = 1e9, rel = 0;
    for (const a of [...this.ai]) {
      if (a.kind === 'overtake' && a.s - a.len - this.s < 200 && a.s < this.s + 400 && this.v * 3.6 > 5 && a.s > this.s) a.v = Math.max(a.v, this.v + 6);
      a.s += a.dir * a.v * dt;
      placeCars(T, a.cars, a.s, a.dir, a.lane);
      const tail = a.s - a.dir * a.len;
      const d = Math.min(Math.abs(a.s - this.s), Math.abs(tail - this.s), (a.dir < 0 ? (this.s < tail && this.s > a.s ? 0 : 1e9) : 1e9));
      if (d < near) { near = d; rel = a.dir < 0 ? this.v + a.v : Math.abs(a.v - this.v); }
      if (!a.horned && Math.abs(a.s - this.s) < 650) { a.horned = true; sound.aiHorn(); }
      if (a.kind === 'overtake' && !a.passed && tail > a.st.stopS + 80) a.passed = true;
      const gone = a.dir < 0 ? tail < this.s - 500 || a.s < 30 : (a.s - this.s > 2600 || a.s > T.length - 30);
      if (gone) { if (a === this.prec) a.passed = true; releaseAI(a); this.ai.splice(this.ai.indexOf(a), 1); }
    }
    this.aiNear = near; this.aiRel = rel;
  }
  placeTrain() {
    this.trainLen = placeCars(this.track, this.cars, this.s, 1, s => this.track.lane(s));
  }
  _oldPlace() {
    const T = this.track; let off = 0;
    for (const c of this.cars) {
      const center = this.s - off - c.len / 2;
      const a = T.pose(center + c.len * 0.34), b = T.pose(center - c.len * 0.34);
      const dx = a.x - b.x, dz = a.z - b.z, dy = a.y - b.y; const hd = Math.hypot(dx, dz);
      c.group.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      c.group.rotation.set(0, -Math.atan2(dz, dx) + (c.flip ? Math.PI : 0), Math.atan2(dy, hd));
      off += c.len + 0.9;
    }
    this.trainLen = off;
  }

  updateCamera(dt) {
    const loco = this.cars[0].group; const def = this.def; const narrow = this.gauge === 'narrow';
    loco.updateMatrixWorld();
    const T = this.track;
    if (this.cam === 0) {
      const L = this.cars[0].len; let eye;
      if (def.loco === 'emu') eye = new THREE.Vector3(L / 2 - (def.nose === 'aero' ? 1.2 : -0.35), def.nose === 'aero' ? 3.7 : 3.45, -0.55);
      else if (def.loco === 'steam') eye = new THREE.Vector3(4.6, 2.5, -0.45);
      else eye = new THREE.Vector3(L / 2 + 0.45, narrow ? 2.3 : 3.45, -0.6);
      const sway = Math.sin(this.t * 1.7) * 0.012 * Math.min(1, this.v / 25);
      camera.position.copy(loco.localToWorld(eye));
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.look.pitch, -Math.PI / 2 + this.look.yaw, sway, 'YXZ'));
      camera.quaternion.copy(loco.getWorldQuaternion(new THREE.Quaternion())).multiply(q);
      camera.fov = 58;
    } else if (this.cam === 1) {
      const p = T.pose(this.s - 36); const nx = Math.sin(p.h), nz = -Math.cos(p.h); const lo = this.gauge === 'narrow' ? 7 : T.lane(this.s) - 6;
      const tgt = new THREE.Vector3(p.x + nx * lo, p.y + 9.5, p.z + nz * lo);
      camera.position.lerp(tgt, 1 - Math.exp(-dt * 4)); if (camera.position.distanceTo(tgt) > 80) camera.position.copy(tgt);
      const f = T.pose(this.s + 12); camera.lookAt(f.x, f.y + 2, f.z); camera.fov = 55;
    } else if (this.cam === 2) {
      if (!this.ts || this.s > this.ts.s + this.trainLen + 40) { const left = Math.random() < 0.5; this.ts = { s: this.s + 260 + this.v * 4, o: this.gauge === 'narrow' ? (left ? 9 : -9) : left ? 10 + Math.random() * 8 : DOWN - 9 - Math.random() * 8 }; }
      const p = T.pose(this.ts.s); const nx = Math.sin(p.h), nz = -Math.cos(p.h); const g = T.ground(this.ts.s, this.ts.o);
      camera.position.set(p.x + nx * this.ts.o, Math.max(g.y, p.y - 0.5) + 2.2, p.z + nz * this.ts.o);
      const lp = loco.position; camera.lookAt(lp.x, lp.y + 2.5, lp.z); camera.fov = 45;
    } else if (this.cam === 3) {
      const p = T.pose(this.s - 60); const lp = loco.position;
      camera.position.lerp(new THREE.Vector3(p.x, p.y + 150, p.z), 1 - Math.exp(-dt * 3)); camera.lookAt(lp.x, lp.y, lp.z); camera.fov = 50;
    } else if (this.cam === 4 || this.cam === 5) {
      const ci = this.cam === 4 ? Math.min(this.cars.length - 1, Math.max(1, Math.floor(this.cars.length * 0.55))) : Math.min(1, this.cars.length - 1);
      const coach = this.cars[ci]; coach.group.updateMatrixWorld(true);
      if (this.cam === 4) {
        camera.position.copy(coach.group.localToWorld(new THREE.Vector3(0, 2.05, -0.62)));
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.02, -Math.PI / 2, 0, 'YXZ'));
        camera.quaternion.copy(coach.group.getWorldQuaternion(new THREE.Quaternion())).multiply(q); camera.fov = 62;
      } else {
        camera.position.copy(coach.group.localToWorld(new THREE.Vector3(0, 1.9, -1.48)));
        camera.quaternion.copy(coach.group.getWorldQuaternion(new THREE.Quaternion())); camera.fov = 68;
      }
    } else {
      if (!this.flybyS || this.s > this.flybyS + this.trainLen + 30) this.flybyS = this.s + 320;
      const p = T.pose(this.flybyS); const side = this.gauge === 'narrow' ? 12 : DOWN - 12; const g = T.ground(this.flybyS, side);
      const nx = Math.sin(p.h), nz = -Math.cos(p.h);
      camera.position.lerp(new THREE.Vector3(p.x + nx * side, g.y + 5, p.z + nz * side), 1 - Math.exp(-dt * 2.8));
      camera.lookAt(loco.position.x, loco.position.y + 2, loco.position.z); camera.fov = 48;
    }
    camera.updateProjectionMatrix();
  }
  get camName() { return ['Cab', 'Chase', 'Trackside', 'Bird', 'Coach seat', 'Door view', 'Flyby'][this.cam] || 'Chase'; }
  toast(text, kind = 'ok', sec = 3) { if (this.attract) return; showMsg(text, kind); this.msgUntil = performance.now() + sec * 1000; }
}

// ===================== CARS AND AI TRAINS =====================
function placeCars(T, cars, sFront, dir, laneFn) {
  let off = 0;
  const P = s => { const p = T.pose(s); const l = laneFn(s); return [p.x + Math.sin(p.h) * l, p.y, p.z - Math.cos(p.h) * l]; };
  for (const c of cars) {
    const center = sFront - dir * (off + c.len / 2);
    const a = P(center + dir * c.len * 0.34), b = P(center - dir * c.len * 0.34);
    const dx = a[0] - b[0], dz = a[2] - b[2], dy = a[1] - b[1]; const hd = Math.hypot(dx, dz);
    c.group.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    c.group.rotation.set(0, -Math.atan2(dz, dx), Math.atan2(dy, hd));
    off += c.len + 0.9;
  }
  return off;
}
const aiPool = new Map();
function acquireAI(def) {
  let list = aiPool.get(def.id); if (!list) aiPool.set(def.id, list = []);
  let a = list.find(x => !x.busy);
  if (!a) {
    const cars = buildTrain({ ...def, cars: Math.min(def.cars, def.freight ? 22 : 12) }, false);
    const group = new THREE.Group(); for (const c of cars) { c.group.rotation.order = 'YZX'; group.add(c.group); c.group.traverse(o => { if (o.isMesh) o.castShadow = true; }); }
    let len = 0; for (const c of cars) len += c.len + 0.9;
    a = { def, cars, group, len }; list.push(a);
  }
  a.busy = true; scene.add(a.group); return a;
}
function releaseAI(a) { a.busy = false; scene.remove(a.group); }

// ===================== HUD =====================
const hud = {
  set(id, v) { const e = $(id); if (e && e.textContent !== v) e.textContent = v; },
};
let msgTimer = 0, metaFlashTimer = 0;
function flashMeta(kind = 'warning') {
  const edge = $('edgeFlash'); if (!edge) return;
  edge.className = 'edge-flash ' + (kind === 'danger' ? 'danger' : 'warning') + ' on';
  clearTimeout(metaFlashTimer); metaFlashTimer = setTimeout(() => edge.classList.remove('on'), 560);
}
function showMsg(t, kind) { const m = $('hMsg'); m.className = 'msg on ' + (kind === 'warn' ? 'warn' : kind === 'bad' ? 'bad' : ''); $('hMsgT').textContent = t; clearTimeout(msgTimer); }
function arc(a0, a1, r = 80) {
  const p = a => { const t = (135 + a * 270) * Math.PI / 180; return [95 + r * Math.cos(t), 95 + r * Math.sin(t)]; };
  const [x0, y0] = p(a0), [x1, y1] = p(Math.max(a0 + 0.001, a1)); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${(a1 - a0) * 270 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}
$('arcBg').setAttribute('d', arc(0, 1));
function buildProgress(S) {
  const box = $('hProg'); box.querySelectorAll('.st,.lb,.me').forEach(e => e.remove());
  const T = S.track; let total = T.length;
  // estimate the remaining planned lines
  let X = S.lastCap(); for (const n of S.plan) { const e = EDGE_INFO.find(e => (e.a === X && e.b === n) || (e.b === X && e.a === n)); total += (e ? e.vias.length + 1 : 2) * T.segBase; X = n; }
  S.progTotal = total;
  const W = box.clientWidth - 36; const pts = [];
  for (const st of T.stations) if (st.cap || st.halt) pts.push({ x: st.s / total, name: st.cap ? st.cap : st.name, cap: !!st.cap, s: st.s });
  let acc = T.length; X = S.lastCap(); for (const n of S.plan) { const e = EDGE_INFO.find(e => (e.a === X && e.b === n) || (e.b === X && e.a === n)); acc += (e ? e.vias.length + 1 : 2) * T.segBase; pts.push({ x: acc / total, name: n, cap: true }); X = n; }
  let lastLb = -999;
  for (const p of pts) {
    const d = document.createElement('div'); d.className = 'st' + (p.cap ? '' : ' via'); d.style.left = (18 + p.x * W) + 'px'; d.dataset.s = p.s ?? 1e12; box.appendChild(d);
    if (p.cap && p.x * W - lastLb > 70) { const l = document.createElement('div'); l.className = 'lb'; l.textContent = p.name; l.style.left = clamp(18 + p.x * W, 30, W - 10) + 'px'; box.appendChild(l); lastLb = p.x * W; }
  }
  const me = document.createElement('div'); me.className = 'me'; me.id = 'hMe'; box.appendChild(me);
}
function showJunction(S, d) {
  const C = CAPITALS[d.X];
  $('hJuncT').textContent = `${C.st}: choose your line`;
  $('hJuncP').textContent = S.dest ? `Your destination is ${S.dest}. Pick a line before the junction.` : 'Free roam. Pick where to go next.';
  $('hJuncO').innerHTML = '';
  d.list.forEach((o, i) => {
    const b = document.createElement('button'); b.className = 'jopt' + (o.planned ? ' on' : '');
    const k = document.createElement('kbd'); k.textContent = String(i + 1); b.appendChild(k);
    const t = document.createElement('div'); const n = document.createElement('b');
    n.textContent = o.end ? 'End the journey here' : `To ${o.to}`; t.appendChild(n);
    const sm = document.createElement('small');
    if (o.end) sm.textContent = `Stop at ${C.st}`;
    else { const e = EDGE_INFO.find(e => (e.a === d.X && e.b === o.to) || (e.b === d.X && e.a === o.to)); sm.textContent = `${CAPITALS[o.to].state}, ${e ? e.km : '?'} km${o.planned ? ', your planned route' : ''}`; }
    t.appendChild(sm); b.appendChild(t); b.onclick = () => S.choose(o.to);
    $('hJuncO').appendChild(b);
  });
  $('hJunc').classList.add('on');
}
function hideJunction() { $('hJunc').classList.remove('on'); }

let lmEl = $('hLm');
const FOOD = [
  { name: 'Chai', hi: 'चाय', price: 10, energy: 20, sound: 'vendor_chai' },
  { name: 'Samosa', hi: 'समोसा', price: 20, energy: 30, sound: 'vendor_samosa' },
  { name: 'Bhel', hi: 'भेल', price: 30, energy: 35, sound: 'vendor_bhel' },
  { name: 'Biryani', hi: 'बिरयानी', price: 120, energy: 70, sound: 'vendor_biryani' },
  { name: 'Water', hi: 'पानी', price: 20, energy: 10, sound: 'vendor_water' },
];
function buildFood() {
  const box = $('hFoodI'); box.innerHTML = '';
  for (const f of FOOD) {
    const b = document.createElement('button'); b.className = 'fbtn';
    const n = document.createElement('b'); n.textContent = f.name; const p = document.createElement('span'); p.textContent = '₹' + f.price; const e = document.createElement('em'); e.textContent = '+' + f.energy + '%';
    b.append(n, p, e); b.onclick = () => { if (S && !S.attract) S.buyFood(f); }; b.dataset.price = f.price; box.appendChild(b);
  }
}
buildFood();
$('hVcd').addEventListener('pointerdown', e => { e.preventDefault(); if (S) S.ackVigilance(); });
addEventListener('contextmenu', e => e.preventDefault());
function updatePilotHUD(S) {
  const en = Math.round(S.energy); hud.set('hEnergy', en + '%');
  $('hEnergyC').className = 'chipx' + (en < 15 ? ' crit' : en < 35 ? ' low' : '');
  const atStall = !S.ended && ['dwell', 'boarded', 'stopped'].includes(S.phase) && S.v < 0.3;
  $('hFood').classList.toggle('on', atStall);
  if (atStall) { const wallet = store.get('earn', 1500) + S.earn; for (const b of $('hFoodI').children) b.disabled = wallet < +b.dataset.price; }
  const v = !!S.vcdDue && !S.ended; $('hVcd').classList.toggle('on', v);
  if (v) hud.set('hVcdT', String(Math.max(0, Math.ceil(S.vcdDue - S.t))));
}
function updateHUD(S) {
  updatePilotHUD(S);
  const T = S.track; const kmh = S.v * 3.6; const lim = T.limitAt(S.s);
  hud.set('hSpeed', String(Math.round(kmh)));
  const vmaxD = S.def.max > 110 ? 160 : S.def.max > 60 ? 120 : 40;
  $('arcV').setAttribute('d', arc(0, clamp(kmh / vmaxD, 0, 1)));
  $('arcV').setAttribute('stroke', kmh > lim + 3 ? '#E23B2E' : '#2BB673');
  const la = clamp(lim / vmaxD, 0, 1); const t = (135 + la * 270) * Math.PI / 180;
  $('arcL').setAttribute('d', `M${(95 + 80 * Math.cos(t)).toFixed(1)} ${(95 + 80 * Math.sin(t)).toFixed(1)} L${(95 + 66 * Math.cos(t)).toFixed(1)} ${(95 + 66 * Math.sin(t)).toFixed(1)}`);
  hud.set('hLim', String(lim));
  let nl = ''; for (let d = 50; d < 1500; d += 50) { const l = T.limitAt(S.s + d); if (l < lim) { nl = `${l} in ${Math.round(d / 50) * 50} m`; break; } }
  hud.set('hNextLim', nl ? 'Limit ' + nl : '');
  // next stop
  const st = S.phase !== 'run' && S.st ? S.st : (T.stations.slice(S.stIdx).find(x => x.halt) || T.stations[T.stations.length - 1]);
  if (st) {
    const atStop = S.phase !== 'run' && S.st === st;
    hud.set('hNextLab', atStop ? (S.phase === 'dwell' || S.phase === 'boarded' ? 'Doors open' : S.phase === 'done' ? 'Arrived' : 'At platform') : st.isDest ? 'Destination' : 'Next stop');
    hud.set('hNextName', st.name); hud.set('hNextHi', st.hi || '');
    const dist = Math.max(0, st.stopS - S.s);
    const dueIn = st.due - S.t;
    hud.set('hNextMeta', atStop ? (S.phase === 'dwell' ? `Boarding, ${Math.ceil(Math.max(0, S.dwell))} s` : S.phase === 'boarded' ? 'Press D to close the doors' : S.phase === 'closing' ? 'Doors closing' : `${S.passengers.toLocaleString('en-IN')} on board`)
      : `${dist >= 1000 ? (dist / 1000).toFixed(1) + ' km' : Math.round(dist) + ' m'}, ${dueIn >= 0 ? 'due in ' + fmtDur(dueIn) : fmtDur(dueIn) + ' late'}`);
  }
  hud.set('hRoute', `${S.def.short}, ${S.from} to ${S.dest || 'anywhere'}`);
  $('hRoute').style.top = ($('hNext').offsetHeight + 26) + 'px';
  // signal
  const lamps = $('hSig').querySelectorAll('i');
  if (S.gauge === 'narrow') {
    lamps.forEach(l => l.style.background = '#2a2d31');
    hud.set('hSigLab', 'Line clear'); hud.set('hSigDist', 'Token'); const nx = T.stations[S.stIdx]; hud.set('hSigTxt', nx ? `To ${nx.name}` : ''); $('hSigTxt').style.color = 'var(--yellow)';
  } else if (S.nextSig) {
    const a = S.nextSig.aspect; const on = { G: [1], Y: [2], YY: [0, 2], R: [3] }[a];
    const col = ['#ffc83d', '#2bd46b', '#ffc83d', '#ff3b30'];
    lamps.forEach((l, i) => l.style.background = on.includes(i) ? col[i] : '#2a2d31');
    const d = S.nextSig.s - S.s; hud.set('hSigLab', { auto: 'Signal', distant: 'Distant signal', home: 'Home signal', starter: 'Starter' }[S.nextSig.type]);
    hud.set('hSigDist', d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m');
    hud.set('hSigTxt', { G: 'Proceed', Y: 'Caution', YY: 'Attention', R: 'Stop' }[a]); $('hSigTxt').style.color = { G: '#2bd46b', Y: '#ffc83d', YY: '#ffc83d', R: '#ff6b5e' }[a];
  }
  hud.set('hClock', fmtClock(S.clock0 + S.t)); hud.set('hEarn', fmtMoney(S.earn)); hud.set('hCamName', S.camName);
  // condition
  let cond = '';
  if (S.slip) cond = 'Wheel slip. Press X for sand';
  else { const g = T.pose(S.s).grade; if (Math.abs(g) > 0.012) cond = `Gradient 1 in ${Math.round(1 / Math.abs(g))}, ${g > 0 ? 'uphill' : 'downhill'}`; else if (S.cfg.weather === 'Fog') cond = 'Dense fog. Fog safety device on'; else if (S.cfg.weather === 'Monsoon') cond = 'Monsoon rain. Wet rail'; else if (T.biomeAt(S.s) === 'desert') cond = 'Heat haze, sand on the rails'; }
  hud.set('hCond', cond); $('hCond').classList.toggle('on', !!cond);
  // lever
  const lv = S.emg ? 'EMG' : S.lever > 0 ? 'P' + S.lever : S.lever < 0 ? 'B' + -S.lever : 'N';
  hud.set('hLv', lv); $('hLv').style.color = S.lever > 0 ? '#2bd46b' : S.lever < 0 || S.emg ? '#ff6b5e' : '#F3F4F1';
  const span = 250 - 14 - 42 - 16; $('hKnob').style.top = (14 + ((8 - clamp(S.lever, -6, 8)) / 14) * span) + 'px';
  // buttons
  document.querySelectorAll('.cb').forEach(b => { const k = b.dataset.k; b.classList.toggle('on', (k === 'light' && S.light) || (k === 'wipers' && S.wipers) || (k === 'sand' && S.sand > 0) || (k === 'doors' && S.doors) || (k === 'horn' && S.horn) || (k === 'auto' && S.auto) || (k === 'time' && S.mul > 1)); if (k === 'time') b.firstChild.textContent = S.mul > 1 ? `Time ×${S.mul}` : 'Time ×1'; });
  updateDash(S);
  $('hKav').classList.toggle('on', !!S.cfg.kavach); $('hKav').classList.toggle('act', S.kavachAct > 0); $('hKav').textContent = S.kavachAct === 1 ? 'Kavach braking for red signal' : S.kavachAct === 2 ? 'Kavach braking for overspeed' : 'Kavach on';
  // landmark
  const now = performance.now();
  if (now > S.lmUntil && S.lmQueue.length) { const l = S.lmQueue.shift(); hud.set('hLmS', l.side); hud.set('hLmT', l.title); hud.set('hLmX', l.text); lmEl.classList.add('on'); S.lmUntil = now + 9000; }
  else if (now > S.lmUntil) lmEl.classList.remove('on');
  if (now > S.msgUntil) $('hMsg').classList.remove('on');
  // progress
  if (S.progressDirty) { S.progressDirty = false; buildProgress(S); }
  const W = $('hProg').clientWidth - 36; const f = clamp(S.s / (S.progTotal || 1), 0, 1);
  $('hProgDone').style.width = f * W + 'px'; const me = $('hMe'); if (me) me.style.left = (18 + f * W) + 'px';
  $('hProg').querySelectorAll('.st').forEach(d => d.classList.toggle('p', +d.dataset.s < S.s));
  $('cabFrame').classList.toggle('on', S.cam === 0);
  $('wipL').classList.toggle('on', S.cam === 0 && S.wipers); $('wipR').classList.toggle('on', S.cam === 0 && S.wipers);
}

// ===================== CAB DASHBOARD =====================
let dashFor = null; const dashEls = [];
function gaugeSVG(g) {
  const A0 = -135, A1 = 135; const ang = v => A0 + (A1 - A0) * (v - g.min) / (g.max - g.min);
  let t = '';
  for (let k = 0; k <= g.ticks; k++) { const v = g.min + (g.max - g.min) * k / g.ticks; const a = (ang(v) - 90) * Math.PI / 180; const r1 = 46, r2 = k % 2 ? 41 : 38;
    t += `<line x1="${62 + r1 * Math.cos(a)}" y1="${62 + r1 * Math.sin(a)}" x2="${62 + r2 * Math.cos(a)}" y2="${62 + r2 * Math.sin(a)}" stroke="#161616" stroke-width="${k % 2 ? 1.5 : 2.5}"/>`;
    if (!(k % 2)) t += `<text x="${62 + 29 * Math.cos(a)}" y="${62 + 29 * Math.sin(a) + 4}" font-size="10" font-family="Barlow Condensed" font-weight="700" text-anchor="middle" fill="#161616">${Math.round(v * 10) / 10}</text>`; }
  if (g.red) { const a0 = (ang(g.red[0]) - 90) * Math.PI / 180, a1 = (ang(g.red[1]) - 90) * Math.PI / 180; t += `<path d="M${62 + 48 * Math.cos(a0)} ${62 + 48 * Math.sin(a0)} A48 48 0 0 1 ${62 + 48 * Math.cos(a1)} ${62 + 48 * Math.sin(a1)}" stroke="#d63031" stroke-width="4" fill="none"/>`; }
  const needles = g.needles.map((c, i) => `<g class="nd${i}" style="transform-origin:62px 62px"><path d="M60 66 L62 ${i ? 24 : 18} L64 66Z" fill="${c}"/></g>`).join('');
  return `<svg viewBox="0 0 124 124"><circle cx="62" cy="62" r="58" fill="#20262e"/><circle cx="62" cy="62" r="52" fill="#eef1f4"/>${t}<text x="62" y="84" font-size="9" text-anchor="middle" font-family="Barlow" font-weight="600" fill="#444">${g.unit}</text>${needles}<circle cx="62" cy="62" r="5" fill="#161616"/></svg>`;
}
function dashSpec(def) {
  const vmax = def.max > 110 ? 160 : def.max > 60 ? 120 : 40;
  const speed = { label: 'Speed', unit: 'km/h', min: 0, max: vmax, ticks: 16, needles: ['#d63031'], v: S => [S.v * 3.6] };
  const brake = { label: 'BP red · BC black', unit: 'kg/cm²', min: 0, max: 10, ticks: 10, needles: ['#d63031', '#161616'], v: S => [S.emg ? 0 : 5 - S.brake * 1.5, S.emg ? 3.8 : S.brake * 2.5] };
  if (def.loco === 'steam') return [{ label: 'Boiler pressure', unit: 'kg/cm²', min: 0, max: 14, ticks: 14, red: [12.5, 14], needles: ['#161616'], v: S => [11.6 + Math.sin(S.t * 0.3) * 0.4 - Math.max(0, S.lever) * 0.08] }, speed, brake];
  if (def.loco === 'emu') return [speed, { label: 'Brake cylinder', unit: 'kg/cm²', min: 0, max: 5, ticks: 10, needles: ['#161616'], v: S => [S.emg ? 4.2 : S.brake * 3] }, { label: 'Power / regen', unit: '%', min: -100, max: 100, ticks: 10, needles: ['#0984e3'], v: S => [S.lever > 0 ? S.lever / 8 * 100 * Math.min(1, 14 / (S.v + 4) + 0.4) : -S.brake * 70 * Math.min(1, S.v / 8)] }];
  if (def.loco === 'diesel') return [speed, brake, { label: 'Load ammeter', unit: 'A', min: 0, max: 1500, ticks: 10, red: [1300, 1500], needles: ['#161616'], v: S => [Math.max(0, S.lever) / 8 * 1350 * Math.min(1, 10 / (S.v + 3) + 0.45)] }];
  return [speed, brake, { label: 'Traction current', unit: 'A', min: 0, max: 1200, ticks: 12, red: [1050, 1200], needles: ['#161616'], v: S => [Math.max(0, S.lever) / 8 * 1000 * Math.min(1, 12 / (S.v + 4) + 0.4)] }];
}
function updateDash(S) {
  if (S.cam !== 0) return;
  if (dashFor !== S) {
    dashFor = S; const spec = dashSpec(S.def); S.dashSpec = spec; const box = $('gauges'); box.innerHTML = ''; dashEls.length = 0;
    for (const g of spec) { const d = document.createElement('div'); d.className = 'gauge'; d.innerHTML = gaugeSVG(g) + '<small></small>'; d.querySelector('small').textContent = g.label; box.appendChild(d); dashEls.push({ g, nd: [...d.querySelectorAll('[class^=nd]')] }); }
    $('dmi').classList.toggle('brass', S.def.loco === 'steam');
  }
  for (const e of dashEls) { const vals = e.g.v(S); e.nd.forEach((n, i) => { const v = clamp(vals[i] ?? 0, e.g.min, e.g.max); n.style.transform = `rotate(${-135 + 270 * (v - e.g.min) / (e.g.max - e.g.min)}deg)`; }); }
  if ((S._dmiT = (S._dmiT || 0) + 1) % 6) return;
  const T = S.track; const kmh = S.v * 3.6; const lim = T.limitAt(S.s); const sig = S.nextSig; const d = S.def;
  const row = (a, b, cls = '') => `<span>${a}</span><b class="${cls}">${b}</b>`;
  const asp = sig ? ({ G: 'GREEN', Y: 'YELLOW', YY: 'DBL YELLOW', R: 'RED' }[sig.aspect] + ' ' + Math.round(sig.s - S.s) + ' m') : 'TOKEN';
  const notch = S.emg ? 'EMERGENCY' : S.lever > 0 ? 'P' + S.lever : S.lever < 0 ? 'B' + -S.lever : 'NEUTRAL';
  const mr = (8.4 + ((S.t * 0.12) % 1.6)).toFixed(1);
  let rows = row('SPEED', Math.round(kmh) + ' / ' + lim, kmh > lim + 3 ? 'r' : '') + row('NEXT SIGNAL', asp, sig && sig.aspect === 'R' ? 'r' : sig && sig.aspect !== 'G' ? 'w' : '') + row('CONTROLLER', notch, S.lever < 0 || S.emg ? 'w' : '');
  if (d.loco === 'electric') rows += row('OHE', (25 + Math.sin(S.t * 0.7) * 0.25).toFixed(1) + ' kV') + row('MR', mr + ' kg/cm²') + row('KAVACH', S.cfg.kavach ? (S.kavachAct ? 'BRAKING' : 'ACTIVE') : 'OFF', S.kavachAct ? 'r' : '');
  else if (d.loco === 'diesel') rows += row('ENGINE', Math.round(400 + Math.max(0, S.lever) * 112) + ' rpm') + row('FUEL', Math.max(5, 86 - S.t / 60).toFixed(0) + ' %') + row('LUBE / WATER', '4.2 / ' + Math.round(68 + Math.max(0, S.lever) * 1.5) + '°C');
  else if (d.loco === 'emu') rows += row('DOORS', S.doors ? 'OPEN' : 'CLOSED', S.doors ? 'w' : '') + row('LINE', (25 + Math.sin(S.t) * 0.2).toFixed(1) + ' kV') + row('REGEN', Math.round(S.brake * Math.min(1, S.v / 8) * 2400) + ' kW');
  else rows += row('WATER GLASS', Math.round(72 - S.t / 30 % 20) + ' %') + row('FIREBOX', '1,080 °C') + row('SANDERS', S.sand > 0 ? 'ON' : 'OFF');
  $('dmi').innerHTML = rows;
}

// ===================== INPUT =====================
const keys = {};
let repeatT = 0, lastRep = 0;
addEventListener('keydown', e => {
  if (!S || S.attract) return;
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.repeat && !['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'].includes(e.code)) return;
  if (e.repeat) { const n = performance.now(); if (n - lastRep < 170) return; lastRep = n; }
  keys[e.code] = true;
  if (e.code === 'Escape' || e.code === 'KeyP') { togglePause(); return; }
  if (paused) return;
  action(e.code);
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'Space' && S) S.horn = false; });
function action(code) {
  if (!S) return;
  switch (code) {
    case 'KeyW': case 'ArrowUp': if (S.emg) break; S.lever = Math.min(8, S.lever + 1); if (S.doors && S.lever > 0) S.toast('Close the doors before taking power', 'warn', 2); break;
    case 'KeyS': case 'ArrowDown': S.lever = Math.max(-6, S.lever - 1); break;
    case 'KeyE': S.emg = true; S.lever = -6; flashMeta('danger'); if (S.v > 5) { S.emgCount++; S.earn -= 300; S.happy -= 8; S.toast('Emergency brake applied', 'bad', 3); } break;
    case 'Space': S.horn = true; break;
    case 'KeyH': S.light = !S.light; break;
    case 'KeyR': S.wipers = !S.wipers; break;
    case 'KeyX': S.sand = 8; break;
    case 'KeyD': S.toggleDoors(); break;
    case 'KeyV': S.ackVigilance(); break;
    case 'KeyC': S.cam = (S.cam + 1) % 7; S.ts = null; S.flybyS = null; break;
    case 'KeyT': S.mul = S.mul === 1 ? 2 : S.mul === 2 ? 4 : 1; S.toast(S.mul === 1 ? 'Normal time' : `Time ×${S.mul}`, 'ok', 2); break;
    case 'KeyZ': if (S.phase !== 'run' && !S.auto) { S.toast('Autopilot works once you are moving', 'warn', 2); break; } S.auto = !S.auto; S.toast(S.auto ? 'Autopilot on. It hands back 1.5 km before your next stop.' : 'Autopilot off', 'ok', 3); break;
    case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': { const i = +code.slice(-1) - 1; if (S.decision && S.decision.list[i]) S.choose(S.decision.list[i].to); break; }
  }
}
document.querySelectorAll('.cb').forEach(b => {
  const k = b.dataset.k; const map = { wipers: 'KeyR', light: 'KeyH', sand: 'KeyX', doors: 'KeyD', emg: 'KeyE', auto: 'KeyZ', time: 'KeyT' };
  if (k === 'horn') { b.addEventListener('pointerdown', () => { if (S) S.horn = true; }); for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { if (S) S.horn = false; }); }
  else b.addEventListener('click', () => action(map[k]));
});
$('hCam').onclick = () => action('KeyC');
$('hPause').onclick = () => togglePause();
// lever drag
{
  const lev = $('hLever'); let drag = false;
  const setFromY = y => { const r = lev.getBoundingClientRect(); const span = r.height - 14 - 42 - 16; const f = clamp((y - r.top - 14 - 8) / span, 0, 1); if (S && !S.attract) { const v = Math.round(8 - f * 14); if (S.emg && v > 0) return; S.lever = v; } };
  lev.addEventListener('pointerdown', e => { drag = true; lev.setPointerCapture(e.pointerId); setFromY(e.clientY); });
  lev.addEventListener('pointermove', e => { if (drag) setFromY(e.clientY); });
  lev.addEventListener('pointerup', () => drag = false);
}
// mouse look in the cab
{
  let down = false, lx = 0, ly = 0;
  canvas.addEventListener('pointerdown', e => { down = true; lx = e.clientX; ly = e.clientY; });
  addEventListener('pointerup', () => down = false);
  addEventListener('pointermove', e => { if (!down || !S || S.attract || S.cam !== 0) return; S.look.yaw = clamp(S.look.yaw - (e.clientX - lx) * 0.004, -1.7, 1.7); S.look.pitch = clamp(S.look.pitch - (e.clientY - ly) * 0.003, -0.6, 0.4); lx = e.clientX; ly = e.clientY; });
  canvas.addEventListener('dblclick', () => { if (S) S.look = { yaw: 0, pitch: -0.06 }; });
}

// ===================== SCREENS =====================
const screens = ['loading', 'home', 'shed', 'plan', 'missions', 'career', 'yard', 'leaderboard', 'help', 'hud', 'pause', 'summary'];
function show(id, keep = []) { for (const s of screens) $(s).classList.toggle('on', s === id || keep.includes(s)); }
document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => { const g = b.dataset.go; show(g); if (g === 'shed') renderShed(); if (g === 'plan') renderPlan(); if (g === 'missions') renderMissions(); if (g === 'career') renderCareer(); if (g === 'yard') renderYard(); if (g === 'leaderboard') renderLeaderboard(); }));

let S = null, paused = false, attract = null;
function togglePause() {
  if (!S || S.attract) return; paused = !paused;
  if (paused) { $('pauseInfo').textContent = `${S.def.name}, ${S.from} to ${S.dest || 'anywhere'}. Earnings so far ${fmtMoney(S.earn)}.`; $('soundBtn').textContent = sound.on ? 'Sound on' : 'Sound off'; show('pause', ['hud']); }
  else show('hud');
}
$('resumeBtn').onclick = () => togglePause();
$('soundBtn').onclick = () => { sound.toggle(); $('soundBtn').textContent = sound.on ? 'Sound on' : 'Sound off'; };
$('restartBtn').onclick = () => { const cfg = { ...S.cfg }; paused = false; startJourney(cfg); };
$('quitBtn').onclick = () => { paused = false; goHome(); };
$('againBtn').onclick = () => { goHome(); show('plan'); renderPlan(); };
$('homeBtn').onclick = () => goHome();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && S && !S.attract && !paused && !S.ended) {
    paused = true; $('pauseInfo').textContent = `${S.def.name}, ${S.from} to ${S.dest || 'anywhere'}. Game paused while the app is in the background.`;
    $('soundBtn').textContent = sound.on ? 'Sound on' : 'Sound off'; show('pause', ['hud']);
  }
});
addEventListener('pagehide', () => { if (S && S.phase === 'stopped') { const checkpoint = makeJourneySnapshot(S); if (checkpoint) saveJourneySnapshot(checkpoint); } });

function endJourney() {
  if (!S || S.attract || S.ended) return;
  S.ended = true; S.lever = 0; S.horn = false; S.vcdDue = 0;
  const stars = 1 + (S.onTime >= Math.max(1, S.halts - 1) ? 1 : 0) + (S.spads === 0 && S.happy > 70 ? 1 : 0);
  const total = Math.max(0, store.get('earn', 1500) + S.earn); store.set('earn', total); store.set('trips', store.get('trips', 0) + 1);
  const st = S.st;
  const result = recordRun({ route: `${S.from} → ${S.dest || st.name}`, train: S.def.name, distanceKm: S.s / 1000, earned: S.earn, happy: S.happy, spads: S.spads, onTime: S.onTime, perfect: S.perfect, emgCount: S.emgCount, maxOver: S.maxOver, overspeedSeconds: S.overT }, S.cfg.missionId || null);
  clearJourneySnapshot();
  $('sumCareer').textContent = `Career +${result.score.toLocaleString('en-IN')} XP · ${result.rank.name}${S.cfg.missionId ? ` · ${result.medal === 'none' ? 'No medal this time' : result.medal.toUpperCase() + ' medal'}` : ''}`;
  $('sumHi').textContent = st.hi || ''; $('sumEn').textContent = st.name.toUpperCase();
  $('sumStars').textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
  const cells = [[fmtMoney(S.earn + S.spent), 'Earned this trip'], [fmtMoney(S.spent), 'Spent at stalls'], [fmtMoney(total), 'Wallet now'], [`${S.onTime} of ${S.halts}`, 'Stops on time'], [String(S.perfect), 'Perfect stops'], [Math.round(S.happy) + '%', 'Passengers happy'], [String(S.spads), 'Signals passed at red'], [Math.round(S.maxOver) + ' km/h', 'Worst overspeed'], [fmtDur(S.t), 'Driving time'], [(S.s / 1000).toFixed(1) + ' km', 'Track driven']];
  const g = $('sumGrid'); g.innerHTML = ''; for (const [v, l] of cells) { const d = document.createElement('div'); const b = document.createElement('b'); b.textContent = v; const s = document.createElement('small'); s.textContent = l; d.append(b, s); g.appendChild(d); }
  show('summary', ['hud']);
}

// ===================== TRAIN SHED =====================
// trains cost money: a few are free, the rest are bought from the wallet
const PRICE = { local: 0, mail: 0, jan: 0, wag: 0, ks: 0, sam: 2500, hum: 3000, gar: 3000, uday: 4000, amb: 4000, ant: 5000, dhr: 5000, nmr: 5000,
  vis: 6000, pow: 6000, raj: 8000, dur: 8000, sha: 10000, tej: 12000, namo: 12000, gat: 15000, vb: 20000 };
const owned = () => new Set(store.get('owned', []));
const isOwned = id => !PRICE[id] || owned().has(id);
const wallet = () => store.get('earn', 1500);
function buyTrain(t) {
  const p = PRICE[t.id] || 0; if (isOwned(t.id)) return true;
  if (wallet() < p) return false;
  store.set('earn', wallet() - p); const o = owned(); o.add(t.id); store.set('owned', [...o]); refreshHome(); return true;
}
let selTrain = store.get('train', 'mail'); if (!isOwned(selTrain)) selTrain = 'mail'; let shedFilter = 'All';
function renderShed() {
  const cats = [['All', TRAINS.length], ...['Premium', 'Express', 'Suburban', 'Regional', 'Mountain', 'Freight'].map(c => [c, TRAINS.filter(t => t.cat === c).length])];
  const ch = $('shedChips'); ch.innerHTML = '';
  for (const [c, n] of cats) { const b = document.createElement('button'); b.className = 'chip' + (c === shedFilter ? ' on' : ''); b.textContent = c; const i = document.createElement('i'); i.textContent = n; b.appendChild(i); b.onclick = () => { shedFilter = c; renderShed(); }; ch.appendChild(b); }
  const g = $('shedGrid'); g.innerHTML = '';
  for (const t of TRAINS.filter(t => shedFilter === 'All' || t.cat === shedFilter)) {
    const b = document.createElement('button'); b.className = 'tcard' + (t.id === selTrain ? ' sel' : '') + (isOwned(t.id) ? '' : ' locked');
    b.innerHTML = `<div class="liv" style="background:linear-gradient(${t.main} 0 70%, ${t.band} 70%)"></div><div class="tb"><b></b><small></small><div class="row"><span class="spd">${t.max} km/h</span><small>${t.cat}</small></div></div>`;
    b.querySelector('b').textContent = t.short; b.querySelector('.tb>small').textContent = t.info;
    if (!isOwned(t.id)) { const l = document.createElement('span'); l.className = 'lockp'; l.textContent = '🔒 ' + fmtMoney(PRICE[t.id]); b.appendChild(l); }
    b.onclick = () => { selTrain = t.id; if (isOwned(t.id)) store.set('train', t.id); renderShed(); };
    g.appendChild(b);
  }
  const t = TRAINS.find(x => x.id === selTrain) || TRAINS[1];
  const d = $('shedDetail');
  const cars = [0, 1, 2].map(i => `<div class="car" style="left:${8 + i * 112}px;width:${i === 0 ? 104 : 104}px;background:${i === 0 ? (t.locoColor || t.main) : t.main};--band:${i === 0 ? '#f3f1ea' : t.band};${i === 0 && t.loco === 'emu' ? 'border-top-left-radius:40px' : ''}"></div>`).join('');
  d.innerHTML = `<div class="side"><div class="wire"></div>${cars}<div class="gr"></div></div><div><h2></h2><div class="hi"></div></div><p style="margin:0;color:#c9d4e4"></p>
  <table class="specs"><tr><td>Engine</td><td>${t.info}</td></tr><tr><td>Top speed</td><td>${t.max} km/h</td></tr><tr><td>Coaches</td><td>${t.cars}${t.freight ? ' wagons' : ''}</td></tr><tr><td>Stops at</td><td>${t.halts === 'all' ? 'Every station' : t.halts === 'capitals' ? 'State capitals' : 'Start and end only'}</td></tr><tr><td>Gauge</td><td>${t.gauge === 'narrow' ? 'Narrow, 762 mm' : 'Broad, 1,676 mm'}</td></tr></table>
  <button class="bigbtn" id="chooseBtn"></button><button class="ghost" id="driveNow">Drive it now</button>`;
  d.querySelector('h2').textContent = t.name; d.querySelector('.hi').textContent = t.hi; d.querySelector('p').textContent = t.desc + (t.gauge === 'narrow' ? ' Mountain trains run on the Kalka–Shimla line, the narrow gauge line between Chandigarh and Shimla.' : '');
  const wl = document.createElement('p'); wl.className = 'walletline'; wl.innerHTML = 'Wallet <b></b>'; wl.querySelector('b').textContent = fmtMoney(wallet()); d.insertBefore(wl, $('chooseBtn'));
  if (!isOwned(t.id)) {
    const p = PRICE[t.id], ok = wallet() >= p;
    $('chooseBtn').textContent = ok ? `Buy ${t.short} for ${fmtMoney(p)}` : `Need ${fmtMoney(p - wallet())} more`;
    $('chooseBtn').disabled = !ok; $('chooseBtn').style.opacity = ok ? 1 : .5;
    $('chooseBtn').onclick = () => { if (buyTrain(t)) { store.set('train', t.id); renderShed(); } };
    $('driveNow').textContent = 'Earn money on journeys to buy it'; $('driveNow').disabled = true;
    return;
  }
  $('chooseBtn').textContent = 'Choose ' + t.short; $('chooseBtn').onclick = () => { store.set('train', t.id); show('plan'); renderPlan(); };
  $('driveNow').onclick = () => startJourney({ train: t.id, from: t.gauge === 'narrow' ? 'Chandigarh' : t.cat === 'Suburban' ? 'Mumbai' : 'New Delhi', to: t.gauge === 'narrow' ? 'Shimla' : t.cat === 'Suburban' ? 'Daman' : 'Jaipur', time: 'Morning', weather: 'Clear', long: false, junctions: true, kavach: true });
}

// ===================== PLANNER =====================
const plan = store.get('plan', { from: 'New Delhi', to: 'Mumbai', time: 'Evening', weather: 'Clear', long: false, junctions: true, kavach: true });
const MX = l => (l - 67.5) * 30 + 20, MY = l => (37.6 - l) * 31 + 20;
function renderPlan() {
  if (!isOwned(selTrain)) selTrain = store.get('train', 'mail');
  const t = TRAINS.find(x => x.id === selTrain) || TRAINS[1]; const narrow = t.gauge === 'narrow';
  plan.coachCount = Math.round(clamp(Number(plan.coachCount) || t.cars, 3, narrow ? 8 : 20));
  plan.engineCount = narrow || t.loco === 'emu' ? 1 : Math.round(clamp(Number(plan.engineCount) || 1, 1, 2));
  $('pickName').textContent = t.name; $('pickInfo').textContent = `${t.info}, up to ${t.max} km/h · ${plan.engineCount} ${plan.engineCount === 1 ? 'loco' : 'locos'} · ${plan.coachCount} ${t.freight ? 'wagons' : 'coaches'}`; $('pickSw').style.background = `linear-gradient(${t.main} 0 65%, ${t.band} 65%)`;
  const caps = Object.keys(CAPITALS).filter(c => CAPITALS[c].kind !== 'X').sort();
  for (const [id, key] of [['fromSel', 'from'], ['toSel', 'to']]) {
    const s = $(id); s.innerHTML = ''; for (const c of caps) { const o = document.createElement('option'); o.value = c; o.textContent = `${c}, ${CAPITALS[c].state}`; s.appendChild(o); } s.value = plan[key];
    s.onchange = () => { plan[key] = s.value; renderPlan(); };
  }
  if (narrow) { plan.from = 'Chandigarh'; plan.to = 'Shimla'; $('fromSel').value = 'Chandigarh'; $('toSel').value = 'Shimla'; }
  $('fromSel').disabled = $('toSel').disabled = narrow;
  $('swapBtn').onclick = () => { [plan.from, plan.to] = [plan.to, plan.from]; renderPlan(); };
  const r = plan.from !== plan.to ? findRoute(plan.from, plan.to, narrow ? 'narrow' : 'broad') : null;
  const note = $('planNote'); note.hidden = !(narrow || !r);
  note.textContent = narrow ? 'Mountain trains run only on the Kalka–Shimla line.' : plan.from === plan.to ? 'Pick two different capitals.' : 'No rail line joins these two capitals yet.';
  // stops
  const list = $('stopList'); list.innerHTML = ''; let total = 0, halts = 0, segs = 0;
  if (r) {
    let cum = 0; let n = 1;
    plan.stops ||= {};
    const addRow = (name, sub, kmv, cap, base, end) => {
      const d = document.createElement('div'); d.className = 'stop' + (end ? '' : ' tg');
      const on = end || (plan.stops[name] ?? (plan.stopAll || base));
      d.innerHTML = `<span class="n ${cap ? '' : 'via'}">${cap ? n++ : ''}</span><div><b></b><small></small></div><span class="km">${Math.round(kmv)} km<span class="pill ${on ? 'on' : ''}">${on ? 'Stops' : 'Runs through'}</span></span>`;
      d.querySelector('b').textContent = name; d.querySelector('small').textContent = sub + (end ? '' : ', tap to change');
      if (!end) d.onclick = () => { plan.stops[name] = !on; renderPlan(); };
      list.appendChild(d); return on;
    };
    if (plan._key !== plan.from + plan.to) { plan.stops = {}; plan._key = plan.from + plan.to; }
    addRow(CAPITALS[r.path[0]].st, CAPITALS[r.path[0]].state, 0, true, true, true); halts++;
    for (let i = 1; i < r.path.length; i++) {
      const pts = edgePoints(r.path[i - 1], r.path[i]); const e = EDGE_INFO.find(e => (e.a === r.path[i - 1] && e.b === r.path[i]) || (e.b === r.path[i - 1] && e.a === r.path[i]));
      const per = e.km / (pts.length - 1);
      for (let k = 1; k < pts.length; k++) {
        cum += per; segs++; const p = pts[k]; const cap = !!p.cap; const end = cap && i === r.path.length - 1 && k === pts.length - 1;
        const base = t.halts === 'all' || (cap && t.halts === 'capitals');
        const nm = cap ? CAPITALS[p.name].st : p.name;
        if (addRow(nm, cap ? CAPITALS[p.name].state : 'Station on the line', cum, cap, base, end)) halts++;
      }
    }
    total = r.km;
  }
  const segLen = Math.max(narrow ? 800 : 1300, (plan.long ? 4500 : 1700) * clamp(t.max / 130, narrow ? 0.6 : 0.7, 1.1));
  const gameKm = segs * segLen / 1000; const mins = gameKm / (t.max * 0.62) * 60 + halts * 0.8;
  $('tripStats').innerHTML = [[total.toLocaleString('en-IN') + ' km', 'Real distance'], [Math.round(gameKm) + ' km', 'You drive'], ['~' + Math.max(1, Math.round(mins)) + ' min', 'Play time'], [String(halts), 'Stops']].map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join('');
  const seg = (id, key, opts) => { const el = $(id); el.innerHTML = ''; for (const o of opts) { const b = document.createElement('button'); b.textContent = o[1]; b.className = plan[key] === o[0] ? 'on' : ''; b.onclick = () => { plan[key] = o[0]; renderPlan(); }; el.appendChild(b); } };
  seg('segTime', 'time', [['Morning', 'Morning'], ['Evening', 'Evening'], ['Night', 'Night']]);
  seg('segWeather', 'weather', [['Clear', 'Clear'], ['Fog', 'Fog'], ['Monsoon', 'Monsoon']]);
  seg('segLen', 'long', [[false, 'Quick'], [true, 'Long']]);
  seg('segStops', 'stopAll', [[false, 'Train’s own'], [true, 'Every station']]);
  for (const [id, key] of [['togJ', 'junctions'], ['togK', 'kavach']]) { const b = $(id); b.setAttribute('aria-pressed', String(!!plan[key])); b.onclick = () => { plan[key] = !plan[key]; renderPlan(); }; }
  $('startBtn').disabled = !r; $('startBtn').style.opacity = r ? 1 : 0.5;
  $('startBtn').onclick = () => { if (!r) return; store.set('plan', plan); startJourney({ train: t.id, ...plan, stops: { ...plan.stops } }); };
  drawMap(r ? r.path : [], narrow);
}
function renderMissions() {
  const career = getCareer(), root = $('missionGrid'); root.innerHTML = '';
  $('missionProgress').textContent = `${MISSIONS.filter(m => career.medals?.[m.id] && career.medals[m.id] !== 'none').length} / ${MISSIONS.length} missions earned a medal`;
  for (const m of MISSIONS) {
    const unlocked = missionUnlocked(m.id, career), medal = career.medals?.[m.id] || '—';
    const b = document.createElement('button'); b.className = 'mission-card' + (unlocked ? '' : ' locked'); b.disabled = !unlocked;
    const h = document.createElement('div'); h.className = 'mission-art'; h.textContent = m.subtitle;
    const title = document.createElement('b'); title.textContent = m.title;
    const desc = document.createElement('p'); desc.textContent = m.description;
    const meta = document.createElement('small'); meta.textContent = `${m.from} → ${m.to} · ${m.weather} · ${medal === '—' ? (unlocked ? 'Ready to drive' : 'Locked · earn a medal in the previous mission') : medal.toUpperCase() + ' medal'}`;
    b.append(h,title,desc,meta); b.addEventListener('click', () => { const cfg = missionConfig(m.id); if (cfg) startJourney(cfg); }); root.appendChild(b);
  }
}
function renderCareer() {
  const c = getCareer(), r = getRank(c.xp); $('careerRank').textContent = r.name; $('careerGrade').textContent = r.grade;
  $('careerXp').textContent = c.xp.toLocaleString('en-IN'); $('careerTrips').textContent = c.trips.toLocaleString('en-IN');
  $('careerKm').textContent = c.distanceKm.toFixed(1) + ' km'; $('careerStops').textContent = c.perfectStops.toLocaleString('en-IN');
  $('careerNext').textContent = r.next ? `${Math.max(0, r.next - c.xp).toLocaleString('en-IN')} XP to next rank` : 'Highest rank achieved';
  const medals = MISSIONS.filter(m => c.medals?.[m.id] && c.medals[m.id] !== 'none').length; $('careerMedals').textContent = `${medals} / ${MISSIONS.length}`;
  const recent = $('careerRecent'); recent.innerHTML = '';
  for (const run of c.runs.slice(0, 6)) { const row = document.createElement('div'); row.className = 'career-row'; const name = document.createElement('b'); name.textContent = run.route; const detail = document.createElement('small'); detail.textContent = `${run.train} · ${run.score.toLocaleString('en-IN')} XP · ${run.medal === 'none' ? 'Free run' : run.medal + ' medal'}`; row.append(name,detail); recent.appendChild(row); }
  if (!c.runs.length) recent.textContent = 'Complete a journey to start your career record.';
}
function renderLeaderboard() {
  const rows = getLeaderboard(), root = $('leaderRows'); root.innerHTML = '';
  if (!rows.length) { root.textContent = 'No scores yet. Complete a journey to set the first record.'; return; }
  rows.forEach((entry, i) => { const row = document.createElement('div'); row.className = 'leader-row'; const rank = document.createElement('b'); rank.textContent = '#' + (i + 1); const name = document.createElement('span'); name.textContent = entry.route; const score = document.createElement('strong'); score.textContent = entry.score.toLocaleString('en-IN'); row.append(rank,name,score); root.appendChild(row); });
}
function renderYard() {
  const t = TRAINS.find(x => x.id === selTrain) || TRAINS[1], narrow = t.gauge === 'narrow';
  const input = $('coachCount'), count = Math.round(clamp(Number(plan.coachCount) || t.cars, 3, narrow ? 8 : 20));
  const engineInput = $('engineCount'), enginesAllowed = !narrow && t.loco !== 'emu';
  const engines = enginesAllowed ? Math.round(clamp(Number(plan.engineCount) || 1, 1, 2)) : 1;
  input.max = String(narrow ? 8 : 20); input.value = String(count); $('coachValue').textContent = count + ' ' + (t.freight ? 'wagons' : 'coaches');
  engineInput.value = String(engines); engineInput.disabled = !enginesAllowed;
  $('yardTrainName').textContent = t.name; $('yardTrainInfo').textContent = t.info + ' · ' + t.max + ' km/h';
  const updateNote = () => { const n = Number(engineInput.value); $('yardCoachNote').textContent = n + ' locomotive' + (n === 1 ? '' : 's') + ' + ' + input.value + ' ' + (t.freight ? 'freight wagons' : 'coaches') + '. A second locomotive adds power and weight; longer rakes reduce acceleration and braking.'; };
  updateNote();
  input.oninput = () => { $('coachValue').textContent = input.value + ' ' + (t.freight ? 'wagons' : 'coaches'); updateNote(); };
  engineInput.onchange = () => { plan.engineCount = Number(engineInput.value); updateNote(); };
  $('yardApply').onclick = () => { plan.coachCount = Number(input.value); plan.engineCount = enginesAllowed ? Number(engineInput.value) : 1; store.set('plan', plan); $('yardSaved').textContent = 'Rake saved. It will be used for your next journey.'; };
}
$('careerRefresh').onclick = renderCareer;
$('leaderRefresh').onclick = renderLeaderboard;

function drawMap(path, narrow) {
  const svg = $('map'); const P = a => `${MX(a[0]).toFixed(1)},${MY(a[1]).toFixed(1)}`;
  const poly = pts => 'M' + pts.map(P).join('L') + 'Z';
  let h = `<defs><clipPath id="ind"><path d="${poly(OUTLINE)}"/></clipPath></defs><path d="${poly(OUTLINE)}" fill="#3A5235"/>`;
  const zc = { deccan: '#5E5438', gangetic: '#3F6236', thar: '#8C6F3F', rann: '#8E9AA3', ne: '#2E5A3C', aravalli: '#6b5f45', himalaya: '#64758A', nehimal: '#64758A', shivalik: '#4E6150', wghats: '#2E5F3C', eghats: '#4D5F3A' };
  h += '<g clip-path="url(#ind)">' + Object.entries(zc).map(([k, c]) => `<path d="${poly(ZONES[k])}" fill="${c}"/>`).join('') + '</g>';
  h += `<path d="${poly(OUTLINE)}" fill="none" stroke="#7FA7CF" stroke-opacity=".5" stroke-width="1.5"/>`;
  h += Object.values(RIVERS).map(r => `<path d="M${r.pts.map(p => P([p[1], p[0]])).join('L')}" fill="none" stroke="#5DB0EA" stroke-width="${r.big ? 3 : 2}" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
  for (const e of EDGE_INFO) { const d = 'M' + e.pts.map(p => P([p.lon, p.lat])).join('L'); h += `<path d="${d}" stroke="#0A1628" stroke-width="5" fill="none"/><path d="${d}" stroke="#F3F4F1" stroke-width="2" fill="none" ${e.gauge === 'narrow' ? 'stroke-dasharray="4 3"' : ''}/>`; }
  if (path.length > 1) { let d = ''; for (let i = 1; i < path.length; i++) { const pts = edgePoints(path[i - 1], path[i]); d += (i === 1 ? 'M' : 'L') + pts.map(p => P([p.lon, p.lat])).join('L'); } h += `<path d="${d}" stroke="#F5C518" stroke-width="6" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`; }
  for (const [n, c] of Object.entries(CAPITALS)) {
    const x = MX(c.lon), y = MY(c.lat); const on = path.includes(n); const end = n === plan.from || n === plan.to; const dis = c.kind === 'X' || (narrow && !['Chandigarh', 'Shimla'].includes(n));
    const lab = n.length > 14 ? n.slice(0, 13) + '.' : n;
    h += `<g class="cap" data-c="${n}" ${dis ? 'style="cursor:default;opacity:.55"' : ''}><circle cx="${x}" cy="${y}" r="${end ? 9 : on ? 6.5 : 5}" fill="${end || on ? '#F5C518' : c.kind === 'U' ? '#0A1628' : '#F3F4F1'}" stroke="${c.kind === 'U' && !(end || on) ? '#F3F4F1' : '#0A1628'}" stroke-width="2.2" ${c.kind === 'X' ? 'stroke-dasharray="3 2"' : ''}/><text x="${x + 10}" y="${y + 4}" font-family="Barlow" font-weight="${end ? 700 : 500}" font-size="${end ? 16 : 12.5}" fill="${end ? '#F5C518' : '#F3F4F1'}" stroke="#0A1628" stroke-width="3" paint-order="stroke">${lab}</text><circle cx="${x}" cy="${y}" r="16" fill="transparent"/></g>`;
  }
  svg.innerHTML = h;
  let pickTo = false;
  svg.querySelectorAll('.cap').forEach(g => g.addEventListener('click', () => {
    const c = g.dataset.c; if (CAPITALS[c].kind === 'X') { $('mapHint').textContent = `${c} has no rail line yet. Pick another capital.`; return; }
    if (narrow) return;
    if (!svg.dataset.pick || svg.dataset.pick === 'from') { plan.from = c; svg.dataset.pick = 'to'; $('mapHint').textContent = `Starting at ${c}. Now tap where you want to go.`; }
    else { plan.to = c; svg.dataset.pick = 'from'; $('mapHint').textContent = `${plan.from} to ${c}. Tap again to change the start.`; }
    const keep = svg.dataset.pick; renderPlan(); $('map').dataset.pick = keep;
  }));
}

// ===================== FLOW =====================
async function startJourney(cfg, resumeData = null) {
  sound.init();
  if (sound.ctx && sound.ctx.state === 'suspended') sound.ctx.resume();
  show('loading'); $('loadText').textContent = 'Laying the track'; $('loadBar').style.width = '5%';
  await new Promise(r => setTimeout(r, 30));
  if (attract) { attract.dispose(); attract = null; }
  if (S) { S.dispose(); S = null; }
  hideJunction(); paused = false;
  let sess;
  try { sess = new Session(cfg); } catch (error) {
    console.error('Rail Yatra could not start this journey:', error);
    $('loadText').textContent = 'This route could not be prepared. Please choose another route or train.';
    show('home'); refreshHome(); return;
  }
  if (!resumeData) clearJourneySnapshot();
  if (resumeData) {
    while (!sess.track.finished && sess.track.length < resumeData.s + 5000 && sess.plan.length) sess.appendNext();
    if (sess.dest && !sess.plan.length && sess.lastCap() === sess.dest && !sess.track.finished) { sess.track.finish(); sess.afterAppend(); }
    sess.s = resumeData.s; sess.t = resumeData.t || 0; sess.v = 0; sess.lever = 0; sess.brake = 0.4;
    sess.earn = resumeData.earn || 0; sess.spent = resumeData.spent || 0; sess.energy = resumeData.energy ?? 100; sess.happy = resumeData.happy ?? 100;
    sess.spads = resumeData.spads || 0; sess.onTime = resumeData.onTime || 0; sess.halts = resumeData.halts || 0; sess.perfect = resumeData.perfect || 0;
    sess.maxOver = resumeData.maxOver || 0; sess.emgCount = resumeData.emgCount || 0; sess.passengers = resumeData.passengers || sess.passengers;
    sess.stIdx = Math.min(resumeData.stIdx ?? resumeData.stationIndex, sess.track.stations.length - 1);
    sess.sigIdx = sess.track.signals.findIndex(signal => signal.s >= sess.s);
    if (sess.sigIdx < 0) sess.sigIdx = sess.track.signals.length;
    sess.st = sess.track.stations[resumeData.stationIndex] || sess.track.stations[sess.stIdx];
    if (sess.st) { sess.st.arrived = true; sess.st.served = true; }
    sess.phase = 'stopped'; sess.doors = false; sess.dwell = 0; sess.computeDue();
    sess.world.update(sess.s);
  }
  applyEnv(cfg.time, cfg.weather); rain.visible = cfg.weather === 'Monsoon';
  // build the chunks around the start
  let i = 0; const need = 6;
  while (!sess.world.ready(sess.s) && i < 40) { sess.world.update(sess.s); i++; $('loadBar').style.width = Math.min(95, 5 + i * 15) + '%'; $('loadText').textContent = ['Laying the track', 'Raising the hills', 'Filling the rivers', 'Opening the stations', 'Painting the signals', 'Waking the passengers'][Math.min(5, i - 1)]; await new Promise(r => requestAnimationFrame(r)); }
  S = sess; S.placeTrain(); S.updateCamera(1);
  if (resumeData) S.toast(`Journey resumed at ${S.st?.name || 'the last checkpoint'}. Press D to board and continue.`, 'ok', 6);
  buildProgress(S);
  show('hud');
  S.toast(`${S.track.stations[0].name}. Doors open, boarding.`, 'ok', 5);
  if (S.def.halts !== 'all' && !cfg.free) setTimeout(() => S && S.toast(S.def.halts === 'capitals' ? 'This train stops only at state capitals.' : 'Non-stop to your destination.', 'ok', 4), 5500);
}
function goHome() {
  if (S) { S.dispose(); S = null; } hideJunction(); paused = false;
  startAttract(); show('home'); refreshHome();
}
function refreshHome() {
  const e = store.get('earn', 1500), career = getCareer(), rank = getRank(career.xp);
  $('homeEarn').textContent = fmtMoney(e); $('homeLevel').textContent = rank.grade === 'Trainee' ? 'Trainee' : rank.name;
  const checkpoint = loadJourneySnapshot(); $('continueBtn').hidden = !checkpoint;
  if (checkpoint) $('continueMeta').textContent = `${checkpoint.cfg.from} → ${checkpoint.cfg.to} · saved at ${checkpoint.cfg.time || 'last stop'}`;
}
function startAttract() {
  if (attract) { attract.dispose(); attract = null; }
  const routes = [['Mumbai', 'Hyderabad', 'vb', 'Morning'], ['New Delhi', 'Jaipur', 'raj', 'Evening'], ['Bengaluru', 'Thiruvananthapuram', 'jan', 'Morning'], ['Chandigarh', 'Shimla', 'ks', 'Morning']];
  const r = routes[Math.floor(Math.random() * routes.length)];
  attract = new Session({ train: r[2], from: r[0], to: r[1], time: r[3], weather: 'Clear', long: false, attract: true, junctions: false, seed: 'demo' });
  attract.s += 40; attract.v = 18;
  applyEnv(r[3], 'Clear'); rain.visible = false;
  for (let i = 0; i < 8; i++) attract.world.update(attract.s);
}
$('continueBtn').onclick = () => { const checkpoint = loadJourneySnapshot(); if (checkpoint) startJourney(checkpoint.cfg, checkpoint); };
$('quickRide').onclick = () => startJourney({ train: 'vb', from: 'Mumbai', to: 'Hyderabad', time: 'Morning', weather: 'Monsoon', long: false, junctions: true, kavach: true });
$('freeRoam').onclick = () => startJourney({ train: !isOwned(selTrain) ? 'mail' : selTrain === 'ks' || selTrain === 'dhr' || selTrain === 'nmr' ? 'raj' : selTrain, from: 'New Delhi', to: null, free: true, time: 'Morning', weather: 'Clear', long: false, junctions: true, kavach: true });

function nearStation(S) { let d = 1e9; for (const st of S.track.stations) d = Math.min(d, Math.abs(st.s - S.s)); return d; }
// ===================== LOOP =====================
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const cur = S || attract;
  if (cur && !paused) {
    if (cur.attract) {
      cur.update(dt);
      cur.attractCamT += dt; if (cur.attractCamT > 11) { cur.attractCamT = 0; cur.cam = cur.cam === 1 ? 2 : 1; cur.ts = null; }
      if (cur.track.finished && cur.s > cur.track.length - 120) startAttract();
    } else {
      // held keys repeat the lever
      repeatT -= dt; if (repeatT <= 0 && (keys.KeyW || keys.KeyS || keys.ArrowUp || keys.ArrowDown)) { repeatT = 0.18; }
      if (!cur.ended) for (let i = 0; i < (cur.mul || 1); i++) cur.update(dt);
      updateHUD(cur);
      const kmh = cur.v * 3.6;
      if (!cur.attract && !cur.ended && ['stopped', 'dwell', 'boarded', 'held'].includes(cur.phase) && cur.st && cur.v < 0.3) sound.standingTick(cur.st); else sound.standSt = null;
      sound.update({ dt, v: cur.ended ? 0 : cur.v, lever: cur.lever, cam: cur.cam, electric: cur.def.loco !== 'diesel' && cur.def.loco !== 'steam', tunnel: cur.track.inTunnel(cur.s), rain: cur.cfg.weather === 'Monsoon', brakeHiss: cur.brake > 0.05 && Math.abs(cur.brake - (cur._lb || 0)) > 0.002 && kmh > 1, horn: cur.horn, crowd: cur.phase !== 'run' || nearStation(cur) < 400, ai: cur.aiNear, aiRel: cur.aiRel, station: nearStation(cur) });
      cur._lb = cur.brake;
    }
    // lights follow the train
    const lp = cur.cars[0].group.position;
    sun.position.set(lp.x + sunDirV.x * 300, lp.y + sunDirV.y * 300, lp.z + sunDirV.z * 300); sun.target.position.copy(lp);
    const loco = cur.cars[0].group; const fw = new THREE.Vector3(1, 0, 0).applyQuaternion(loco.quaternion);
    headlight.position.copy(lp).addScaledVector(fw, cur.cars[0].len / 2 + 0.5).y += 3.2;
    headlight.target.position.copy(headlight.position).addScaledVector(fw, 50).y -= 3;
    const dark = cur.cfg.time === 'Night' || cur.cfg.weather !== 'Clear' || cur.track.inTunnel(cur.s);
    headlight.intensity = cur.light && dark ? 900 : cur.light ? 120 : 0;
    sky.position.copy(camera.position);
    cur.world.animate(dt * (cur.mul || 1), cur.s, cur.s - (cur.trainLen || 0));
    if (rain.visible) { rain.position.copy(camera.position); const p = rainGeo.attributes.position.array; for (let i = 0; i < p.length; i += 6) { p[i + 1] -= 30 * dt; p[i + 4] -= 30 * dt; if (p[i + 1] < -20) { p[i + 1] += 60; p[i + 4] += 60; } } rainGeo.attributes.position.needsUpdate = true; }
  }
  renderer.render(scene, camera);
}

// ===================== BOOT =====================
(async function boot() {
  $('loadText').textContent = 'Loading fonts';
  try { await Promise.race([Promise.all(['700 40px Mukta', '800 40px "Barlow Condensed"', '600 20px Barlow'].map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 2500))]); } catch { }
  $('loadBar').style.width = '40%'; $('loadText').textContent = 'Warming up the engine';
  await new Promise(r => setTimeout(r, 20));
  startAttract();
  requestAnimationFrame(frame);
  show('home'); refreshHome();
  window.__ry = { get S() { return S; }, get attract() { return attract; }, startJourney, show, action, sound };
})();

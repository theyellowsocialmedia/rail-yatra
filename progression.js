// Offline-first progression, missions, career, local leaderboard and journey checkpoints.
export const MISSIONS = [
  { id: 'right-time', title: 'Right-time Rajdhani', subtitle: 'Timetable discipline', description: 'Take the Rajdhani to Jaipur. Keep the timetable and stop accurately.', train: 'raj', from: 'New Delhi', to: 'Jaipur', time: 'Evening', weather: 'Clear', long: false, stopAll: false },
  { id: 'monsoon-ghats', title: 'Monsoon on the Ghats', subtitle: 'Wet-rail handling', description: 'Take Vande Bharat through monsoon conditions. Respect limits and brake early.', train: 'vb', from: 'Mumbai', to: 'Hyderabad', time: 'Morning', weather: 'Monsoon', long: true, stopAll: true },
  { id: 'blind-fog', title: 'Signal in the Fog', subtitle: 'Low visibility', description: 'Drive the Mail through dense fog at night. Let signals and speed limits guide you.', train: 'mail', from: 'New Delhi', to: 'Jaipur', time: 'Night', weather: 'Fog', long: false, stopAll: true },
  { id: 'hill-climb', title: 'Kalka–Shimla Climb', subtitle: 'Mountain railway', description: 'Climb the heritage line with careful power and braking.', train: 'ks', from: 'Chandigarh', to: 'Shimla', time: 'Morning', weather: 'Clear', long: true, stopAll: true },
  { id: 'heavy-haul', title: 'Heavy Haul', subtitle: 'Freight handling', description: 'Bring the WAG-12B freight train safely to Jaipur. Plan your braking well ahead.', train: 'wag', from: 'New Delhi', to: 'Jaipur', time: 'Morning', weather: 'Clear', long: true, stopAll: false },
  { id: 'rush-hour', title: 'Rush-hour Local', subtitle: 'Frequent station stops', description: 'Keep the Mumbai Local moving smoothly and serve every station.', train: 'local', from: 'Mumbai', to: 'Hyderabad', time: 'Evening', weather: 'Clear', long: false, stopAll: true },
  { id: 'platform-perfect', title: 'The Perfect Stop', subtitle: 'Precision driving', description: 'Run the Jan Shatabdi and aim for exact platform stops without overspeed.', train: 'jan', from: 'Bengaluru', to: 'Chennai', time: 'Morning', weather: 'Clear', long: false, stopAll: true },
  { id: 'safety-first', title: 'Safety First', subtitle: 'Signals and passenger comfort', description: 'Drive the Rajdhani with zero red-signal violations and keep passengers comfortable.', train: 'raj', from: 'New Delhi', to: 'Bhopal', time: 'Night', weather: 'Fog', long: true, stopAll: true }
];

const DEFAULT_CAREER = { version: 1, xp: 0, trips: 0, distanceKm: 0, perfectStops: 0, onTimeStops: 0, bestScore: 0, medals: {}, runs: [] };
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(n)) ? Number(n) : lo));
const safeParse = (raw, fallback) => { try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; } };
const read = (storage, key, fallback) => { try { return storage?.getItem(key) == null ? fallback : safeParse(storage.getItem(key), fallback); } catch { return fallback; } };
const write = (storage, key, value) => { try { storage?.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

export function getCareer(storage = globalThis.localStorage) {
  const raw = read(storage, 'ry_career_v1', {});
  return { ...DEFAULT_CAREER, ...raw, medals: raw.medals && typeof raw.medals === 'object' ? raw.medals : {}, runs: Array.isArray(raw.runs) ? raw.runs : [] };
}
export function getRank(xp = 0) {
  const n = Math.max(0, Number(xp) || 0);
  if (n >= 18000) return { name: 'Senior Loco Pilot', grade: 'Special', next: null };
  if (n >= 10000) return { name: 'Chief Loco Pilot', grade: 'I', next: 18000 };
  if (n >= 5000) return { name: 'Loco Pilot', grade: 'II', next: 10000 };
  if (n >= 1800) return { name: 'Assistant Loco Pilot', grade: 'III', next: 5000 };
  return { name: 'Trainee', grade: 'Trainee', next: 1800 };
}
export function scoreRun(run = {}) {
  const km = clamp(run.distanceKm, 0, 100000);
  const happy = clamp(run.happy, 0, 100);
  const score = 400 + clamp(run.onTime, 0, 100) * 150 + clamp(run.perfect, 0, 100) * 130
    + happy * 3 + Math.min(250, Math.max(0, Number(run.earned) || 0) / 8) + km * 4
    - clamp(run.spads, 0, 100) * 500 - clamp(run.emgCount, 0, 100) * 70
    - clamp(run.maxOver, 0, 500) * 2 - clamp(run.overspeedSeconds, 0, 10000) * 2;
  return Math.max(0, Math.round(score));
}
export function medalFor(score, thresholds = { bronze: 600, silver: 1050, gold: 1500 }) {
  const n = Math.max(0, Number(score) || 0);
  return n >= thresholds.gold ? 'gold' : n >= thresholds.silver ? 'silver' : n >= thresholds.bronze ? 'bronze' : 'none';
}
export function missionConfig(id) {
  const m = MISSIONS.find(x => x.id === id);
  if (!m) return null;
  return { train: m.train, from: m.from, to: m.to, time: m.time, weather: m.weather, long: m.long, stopAll: m.stopAll, junctions: false, kavach: true, missionId: m.id, coachCount: null };
}
export function missionUnlocked(id, career) {
  const index = MISSIONS.findIndex(x => x.id === id);
  if (index <= 0) return index === 0;
  return !!career.medals?.[MISSIONS[index - 1].id] && career.medals[MISSIONS[index - 1].id] !== 'none';
}
export function recordRun(run, missionId = null, storage = globalThis.localStorage) {
  const career = getCareer(storage);
  const score = scoreRun(run);
  const mission = MISSIONS.find(x => x.id === missionId);
  const medal = mission ? medalFor(score, mission.thresholds) : 'none';
  career.xp += score;
  career.trips += 1;
  career.distanceKm = Math.round((career.distanceKm + clamp(run.distanceKm, 0, 100000)) * 10) / 10;
  career.perfectStops += clamp(run.perfect, 0, 100000);
  career.onTimeStops += clamp(run.onTime, 0, 100000);
  career.bestScore = Math.max(career.bestScore, score);
  if (mission && medal !== 'none') {
    const order = { none: 0, bronze: 1, silver: 2, gold: 3 };
    if (order[medal] > order[career.medals[missionId] || 'none']) career.medals[missionId] = medal;
  } else if (mission && !career.medals[missionId]) career.medals[missionId] = 'none';
  const entry = { score, missionId, route: String(run.route || 'Free run'), train: String(run.train || 'Train'), date: new Date().toISOString(), medal };
  career.runs = [entry, ...career.runs].slice(0, 40);
  write(storage, 'ry_career_v1', career);
  const board = read(storage, 'ry_local_leaderboard_v1', []);
  board.push(entry);
  board.sort((a, b) => b.score - a.score);
  write(storage, 'ry_local_leaderboard_v1', board.slice(0, 10));
  return { career, score, medal, rank: getRank(career.xp) };
}
export function getLeaderboard(storage = globalThis.localStorage) {
  const rows = read(storage, 'ry_local_leaderboard_v1', []);
  return Array.isArray(rows) ? rows.filter(x => x && Number.isFinite(Number(x.score))).sort((a, b) => b.score - a.score).slice(0, 10) : [];
}
export function saveJourneySnapshot(snapshot, storage = globalThis.localStorage) {
  if (!snapshot || !snapshot.cfg || snapshot.cfg.free || snapshot.cfg.junctions) return false;
  const safe = { version: 1, savedAt: new Date().toISOString(), ...snapshot };
  return write(storage, 'ry_journey_resume_v1', safe);
}
export function loadJourneySnapshot(storage = globalThis.localStorage) {
  const s = read(storage, 'ry_journey_resume_v1', null);
  if (!s || s.version !== 1 || !s.cfg || s.cfg.free || s.cfg.junctions || !Number.isFinite(s.s) || s.s < 0 || !Number.isInteger(s.stationIndex) || s.stationIndex < 0) return null;
  return s;
}
export function clearJourneySnapshot(storage = globalThis.localStorage) {
  try { storage?.removeItem('ry_journey_resume_v1'); return true; } catch { return false; }
}
export function makeJourneySnapshot(session) {
  if (!session || session.attract || session.cfg.free || session.cfg.junctions || !session.st) return null;
  return {
    cfg: { ...session.cfg, junctions: false, free: false },
    s: session.s, t: session.t, stationIndex: session.st.idx, stIdx: session.stIdx,
    earn: session.earn, spent: session.spent, energy: session.energy, happy: session.happy,
    spads: session.spads, onTime: session.onTime, halts: session.halts, perfect: session.perfect,
    maxOver: session.maxOver, emgCount: session.emgCount, passengers: session.passengers
  };
}

export function buildConsistProfile(baseDef, requestedCount, requestedEngines = 1) {
  const max = baseDef.gauge === 'narrow' ? 8 : 20;
  const coachCount = Math.round(clamp(Number(requestedCount) || baseDef.cars || 3, 3, max));
  const engineCount = baseDef.gauge === 'narrow' || baseDef.loco === 'emu' ? 1 : Math.round(clamp(requestedEngines, 1, 2));
  const massRatio = (Number(baseDef.cars) || coachCount) / coachCount;
  return { coachCount, engineCount, acc: (Number(baseDef.acc) || 0) * clamp(massRatio * Math.sqrt(engineCount), 0.45, 1.55), brake: (Number(baseDef.brake) || 0) * clamp(massRatio * (1 + 0.12 * (engineCount - 1)), 0.5, 1.4) };
}

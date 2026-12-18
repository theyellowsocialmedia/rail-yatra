import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MISSIONS, getCareer, getRank, scoreRun, medalFor, missionConfig,
  missionUnlocked, recordRun, getLeaderboard, saveJourneySnapshot,
  loadJourneySnapshot, clearJourneySnapshot, makeJourneySnapshot
} from '../progression.js';

class MemoryStorage {
  data = new Map();
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}

test('mission catalogue is unique and every mission has a complete route config', () => {
  assert.equal(new Set(MISSIONS.map(m => m.id)).size, MISSIONS.length);
  assert.ok(MISSIONS.length >= 8);
  for (const m of MISSIONS) {
    const cfg = missionConfig(m.id);
    assert.equal(cfg.from, m.from);
    assert.equal(cfg.to, m.to);
    assert.equal(cfg.junctions, false);
    assert.equal(cfg.kavach, true);
  }
  assert.equal(missionConfig('missing'), null);
});

test('career rank thresholds are stable and monotonic', () => {
  assert.equal(getRank(0).grade, 'Trainee');
  assert.equal(getRank(1800).name, 'Assistant Loco Pilot');
  assert.equal(getRank(5000).name, 'Loco Pilot');
  assert.equal(getRank(10000).name, 'Chief Loco Pilot');
  assert.equal(getRank(18000).name, 'Senior Loco Pilot');
});

test('score and medal calculation reward safe, precise driving', () => {
  const clean = scoreRun({ distanceKm: 90, happy: 100, onTime: 4, perfect: 3, earned: 2400 });
  const unsafe = scoreRun({ distanceKm: 90, happy: 25, onTime: 0, perfect: 0, spads: 2, emgCount: 3, maxOver: 90 });
  assert.ok(clean > unsafe);
  assert.ok(clean >= 0);
  assert.equal(medalFor(700), 'bronze');
  assert.equal(medalFor(1100), 'silver');
  assert.equal(medalFor(1600), 'gold');
  assert.equal(medalFor(-1), 'none');
});

test('missions unlock in sequence after a medal, not just after opening a mission', () => {
  const career = getCareer(new MemoryStorage());
  assert.equal(missionUnlocked(MISSIONS[0].id, career), true);
  assert.equal(missionUnlocked(MISSIONS[1].id, career), false);
  career.medals[MISSIONS[0].id] = 'bronze';
  assert.equal(missionUnlocked(MISSIONS[1].id, career), true);
});

test('completed journeys update career totals and a bounded local leaderboard', () => {
  const storage = new MemoryStorage();
  const result = recordRun({ route: 'New Delhi → Jaipur', train: 'Rajdhani', distanceKm: 80, happy: 90, onTime: 2, perfect: 1, earned: 1200 }, MISSIONS[0].id, storage);
  assert.ok(result.score > 0);
  assert.equal(result.career.trips, 1);
  assert.equal(result.career.distanceKm, 80);
  assert.equal(getCareer(storage).runs.length, 1);
  assert.equal(getLeaderboard(storage).length, 1);
  assert.equal(getCareer(storage).medals[MISSIONS[0].id], result.medal);
});

test('journey checkpoint is validated, versioned and cleared safely', () => {
  const storage = new MemoryStorage();
  const snapshot = { cfg: { train: 'raj', from: 'New Delhi', to: 'Jaipur', junctions: false }, s: 4200, t: 80, stationIndex: 2, stIdx: 2 };
  assert.equal(saveJourneySnapshot(snapshot, storage), true);
  assert.equal(loadJourneySnapshot(storage).s, 4200);
  assert.equal(saveJourneySnapshot({ ...snapshot, cfg: { ...snapshot.cfg, junctions: true } }, storage), false);
  assert.equal(clearJourneySnapshot(storage), true);
  assert.equal(loadJourneySnapshot(storage), null);
});

test('snapshot builder excludes free-roam and junction-diversion sessions', () => {
  assert.equal(makeJourneySnapshot({ attract: false, cfg: { free: true }, st: {} }), null);
  assert.equal(makeJourneySnapshot({ attract: false, cfg: { junctions: true }, st: {} }), null);
});

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, progressAt, CHECKPOINT_COUNT, type TrackData } from '../src/world/track';
import { createCheckpoints } from '../src/world/checkpoints';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../src/vehicle/Vehicle';
import { RaceState } from '../src/core/raceState';
import { measureBrakeDecel } from '../src/ai/braking';
import { AiDriver, type AiStyle, type Difficulty } from '../src/ai/AiDriver';
import { computeRaceDistance, rubberBandFactor } from '../src/ai/standings';

const DT = 1 / 60;
const LAPS = 3;
const RACES_PER_DIFFICULTY = 2;
const MAX_SIM_SECONDS = 300;

interface TierResult {
  difficulty: Difficulty;
  race: number;
  finished: number;
  nitroUses: number;
  nitroTime: number;
  driftUses: number;
  driftTime: number;
  resets: number;
  resetReasons: { stuck: number; flipped: number; missedCheckpoint: number };
  avgBestLap: number | null;
  avgTotal: number | null;
}

async function runTierRace(difficulty: Difficulty, raceIndex: number, brake: number): Promise<TierResult> {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  const track: TrackData = buildTrackData();
  addTrackColliders(world, track, surfaces);
  const cps = createCheckpoints(track);

  const styles: AiStyle[] = ['aggressive', 'stable', 'cautious'];
  const base = 7000 + raceIndex * 131 + difficulties.indexOf(difficulty) * 977;
  const racers = styles.map((style, slotIndex) => {
    const slot = track.grid[slotIndex];
    const vehicle = new Vehicle(world, { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw }, undefined, (h) => surfaces.get(h));
    const race = new RaceState({ totalLaps: LAPS, checkpointCount: CHECKPOINT_COUNT });
    const ai = new AiDriver(vehicle, track, race, { style, difficulty, seed: base + slotIndex + 1 }, brake);
    return { vehicle, race, ai, hint: -1, distance: 0 };
  });

  let steps = 0;
  const maxSteps = 60 * MAX_SIM_SECONDS;
  while (!racers.every((r) => r.race.finished) && steps < maxSteps) {
    const before = racers.map((r) => {
      const t = r.vehicle.body.translation();
      return { x: t.x, y: t.y, z: t.z };
    });
    const snap = before.map((b, i) => ({ x: b.x, z: b.z, speed: racers[i].vehicle.telemetry.signedSpeed }));
    const inputs: VehicleInput[] = [];
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      const v = r.vehicle.body.linvel();
      const prog = progressAt(track, before[i].x, before[i].z, r.hint);
      r.hint = prog.index;
      r.race.fixedUpdate(DT, v.x * prog.tangent.x + v.z * prog.tangent.z);
      if (r.race.locked) inputs.push(NEUTRAL_INPUT);
      else {
        const others = snap.filter((_, j) => j !== i);
        const rb = rubberBandFactor(0, track.length, 0.05);
        inputs.push(r.ai.update(DT, others, rb));
      }
    }
    for (let i = 0; i < racers.length; i++) racers[i].vehicle.step(DT, inputs[i]);
    world.step();
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      const after = r.vehicle.body.translation();
      if (Math.hypot(after.x - before[i].x, after.z - before[i].z) <= 12) {
        const crossed = cps.crossing(new THREE.Vector3(before[i].x, before[i].y, before[i].z), new THREE.Vector3(after.x, after.y, after.z));
        if (crossed >= 0) {
          const cp = track.checkpoints[crossed];
          const vel = r.vehicle.body.linvel();
          r.race.passCheckpoint(crossed, vel.x * cp.tangent.x + vel.z * cp.tangent.z);
        }
      }
      const p2 = progressAt(track, after.x, after.z, r.hint);
      r.hint = p2.index;
      r.distance = computeRaceDistance(track, r.race, p2.s);
    }
    steps++;
  }

  const finished = racers.filter((r) => r.race.finished);
  const laps = finished.map((r) => r.race.bestLap).filter((v): v is number => v !== null && v > 0);
  const totals = finished.map((r) => r.race.totalTime);
  const result: TierResult = {
    difficulty,
    race: raceIndex,
    finished: finished.length,
    nitroUses: racers.reduce((s, r) => s + r.ai.nitroUses, 0),
    nitroTime: racers.reduce((s, r) => s + r.ai.nitroTime, 0),
    driftUses: racers.reduce((s, r) => s + r.ai.driftUses, 0),
    driftTime: racers.reduce((s, r) => s + r.ai.driftTime, 0),
    resets: racers.reduce((s, r) => s + r.ai.resets, 0),
    resetReasons: racers.reduce((a, r) => ({ stuck: a.stuck + r.ai.resetReasons.stuck, flipped: a.flipped + r.ai.resetReasons.flipped, missedCheckpoint: a.missedCheckpoint + r.ai.resetReasons.missedCheckpoint }), { stuck: 0, flipped: 0, missedCheckpoint: 0 }),
    avgBestLap: laps.length ? laps.reduce((a, b) => a + b, 0) / laps.length : null,
    avgTotal: totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : null,
  };
  world.free();
  return result;
}

const difficulties: Difficulty[] = ['easy', 'normal', 'hard'];

async function main() {
  await RAPIER.init();
  const brake = measureBrakeDecel();
  const results: TierResult[] = [];
  for (const difficulty of difficulties) {
    for (let k = 0; k < RACES_PER_DIFFICULTY; k++) results.push(await runTierRace(difficulty, k, brake));
  }

  const summary: Record<Difficulty, { nitroPerLap: number; driftPerLap: number; nitroTimePerLap: number; driftTimePerLap: number; bestLap: number; total: number; resets: number; finished: number }> = {} as never;
  for (const difficulty of difficulties) {
    const rs = results.filter((r) => r.difficulty === difficulty);
    const n = rs.length * 3 * LAPS;
    const bestLaps = rs.map((r) => r.avgBestLap).filter((v): v is number => v !== null);
    const totals = rs.map((r) => r.avgTotal).filter((v): v is number => v !== null);
    summary[difficulty] = {
      nitroPerLap: rs.reduce((s, r) => s + r.nitroUses, 0) / n,
      driftPerLap: rs.reduce((s, r) => s + r.driftUses, 0) / n,
      nitroTimePerLap: rs.reduce((s, r) => s + r.nitroTime, 0) / n,
      driftTimePerLap: rs.reduce((s, r) => s + r.driftTime, 0) / n,
      bestLap: bestLaps.reduce((a, b) => a + b, 0) / Math.max(1, bestLaps.length),
      total: totals.reduce((a, b) => a + b, 0) / Math.max(1, totals.length),
      resets: rs.reduce((s, r) => s + r.resets, 0),
      finished: rs.reduce((s, r) => s + r.finished, 0),
    };
  }

  console.log('=== AI nitro/drift per lap (3 AI, 3 laps, avg over races) ===');
  for (const difficulty of difficulties) {
    const s = summary[difficulty];
    console.log(
      `  ${difficulty.padEnd(6)} nitro ${s.nitroPerLap.toFixed(2)}/lap (${s.nitroTimePerLap.toFixed(2)}s/lap) | drift ${s.driftPerLap.toFixed(2)}/lap (${s.driftTimePerLap.toFixed(2)}s/lap) | best lap ${s.bestLap.toFixed(2)}s, avg total ${s.total.toFixed(2)}s, resets ${s.resets} ${JSON.stringify(results.filter((r) => r.difficulty === difficulty).reduce((a,r)=>({stuck:a.stuck+r.resetReasons.stuck,flipped:a.flipped+r.resetReasons.flipped,missed:a.missed+r.resetReasons.missedCheckpoint}),{stuck:0,flipped:0,missed:0}))}, finished ${s.finished}/${RACES_PER_DIFFICULTY * 3}`,
    );
  }

  const { easy, normal, hard } = summary;
  const checks: [string, boolean][] = [
    ['easy uses no nitro and no drift', easy.nitroPerLap === 0 && easy.driftPerLap === 0],
    ['normal uses nitro and drift every race/lap', normal.nitroPerLap > 0.2 && normal.driftPerLap > 0.2],
    ['hard uses nitro and drift every race/lap', hard.nitroPerLap > 0.5 && hard.driftPerLap > 0.5],
    ['nitro usage hard > normal > easy', hard.nitroPerLap > normal.nitroPerLap && normal.nitroPerLap > easy.nitroPerLap],
    ['drift usage hard > normal > easy', hard.driftPerLap > normal.driftPerLap && normal.driftPerLap > easy.driftPerLap],
    ['hard faster than normal, normal faster than easy (best lap)', hard.bestLap < normal.bestLap && normal.bestLap < easy.bestLap],
    ['hard lap times stay reasonable (avg total within 5% of normal)', hard.total <= normal.total * 1.05],
    ['no runaway resets (<= 2 per car-race)', hard.resets <= 2 * RACES_PER_DIFFICULTY * 3 && normal.resets <= 2 * RACES_PER_DIFFICULTY * 3],
    ['all races finish', results.every((r) => r.finished === 3)],
  ];
  console.log('\n=== checks ===');
  let pass = true;
  for (const [name, ok] of checks) {
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}`);
    pass = pass && ok;
  }
  console.log(JSON.stringify({ pass, summary }, null, 2));
  if (!pass) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

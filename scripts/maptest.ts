import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, progressAt, CHECKPOINT_COUNT, type TrackData } from '../src/world/track';
import { GLB_MAP_ORDER } from '../src/world/glbMaps';
import { createCheckpoints } from '../src/world/checkpoints';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../src/vehicle/Vehicle';
import { RaceState, formatRaceTime } from '../src/core/raceState';
import { AiDriver, type AiStyle, type Difficulty } from '../src/ai/AiDriver';
import { measureBrakeDecel } from '../src/ai/braking';
import { computeRaceDistance, rubberBandFactor } from '../src/ai/standings';
import { VEHICLE_CONFIG } from '../src/vehicle/config';
import { HazardManager } from '../src/world/hazardPhysics';

const DT = 1 / 60;
const BASE_SIM_SECONDS = 300;

interface Racer {
  vehicle: Vehicle;
  race: RaceState;
  ai: AiDriver;
  hint: number;
  distance: number;
}

async function runMap(mapId: string, brake: number) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  const track = buildTrackData(mapId);
  addTrackColliders(world, track, surfaces);
  const hazards = new HazardManager(world, track.hazards, null);
  const cps = createCheckpoints(track);

  const specs: Array<{ style: AiStyle; difficulty: Difficulty; seed: number; slot: number }> = [
    { style: 'aggressive', difficulty: 'normal', seed: 1101, slot: 0 },
    { style: 'stable', difficulty: 'normal', seed: 2202, slot: 1 },
    { style: 'cautious', difficulty: 'normal', seed: 3303, slot: 2 },
    { style: 'stable', difficulty: 'hard', seed: 4404, slot: 3 },
  ];
  const racers: Racer[] = specs.map((s) => {
    const slot = track.grid[s.slot];
    const vehicle = new Vehicle(world, { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw }, undefined, (h) => surfaces.get(h));
    const race = new RaceState({ totalLaps: 3, checkpointCount: CHECKPOINT_COUNT });
    const ai = new AiDriver(vehicle, track, race, { style: s.style, difficulty: s.difficulty, seed: s.seed }, brake);
    return { vehicle, race, ai, hint: -1, distance: 0 };
  });

  let steps = 0;
  const laps = 3;
  const maxSteps = 60 * (BASE_SIM_SECONDS + Math.ceil((track.length * laps) / 13));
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
      const vAlong = v.x * prog.tangent.x + v.z * prog.tangent.z;
      r.race.fixedUpdate(DT, vAlong);
      if (r.race.locked) {
        inputs.push(NEUTRAL_INPUT);
      } else {
        const others = snap.filter((_, j) => j !== i);
        const rb = rubberBandFactor(racers[3].distance - r.distance, track.length, 0.05);
        inputs.push(r.ai.update(DT, others, rb));
      }
    }
    const hazardTime = steps * DT;
    for (let i = 0; i < racers.length; i++) hazards.applyZones(racers[i].vehicle, hazardTime, DT);
    for (let i = 0; i < racers.length; i++) racers[i].vehicle.step(DT, inputs[i]);
    world.step();
    hazards.updateRamps(racers, hazardTime);
    hazards.syncVisuals();
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      const after = r.vehicle.body.translation();
      const jumped = Math.hypot(after.x - before[i].x, after.z - before[i].z) > 12;
      if (!jumped) {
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

  if (!racers.every((r) => r.race.finished)) {
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      const t = r.vehicle.body.translation();
      console.log(`  [${mapId}] racer${i} lap=${r.race.lap} nextCp=${r.race.nextCheckpoint} resets=${r.race.resets} s=${r.hint} pos=(${t.x.toFixed(0)},${t.y.toFixed(1)},${t.z.toFixed(0)}) dist=${r.distance.toFixed(0)}`);
    }
  }
  return {
    mapId,
    length: Math.round(track.length),
    finished: racers.filter((r) => r.race.finished).length,
    totalRacers: racers.length,
    resets: racers.map((r) => r.race.resets),
    bestLaps: racers.map((r) => (r.race.bestLap == null ? null : formatRaceTime(r.race.bestLap))),
    simSeconds: Math.round(steps * DT),
  };
}

async function main() {
  await RAPIER.init();
  const brake = measureBrakeDecel(VEHICLE_CONFIG);
  const results = [];
  const ids = process.argv.slice(2);
  for (const id of ids.length ? ids : GLB_MAP_ORDER) results.push(await runMap(id, brake));
  for (const r of results) {
    console.log(`${r.mapId.padEnd(9)} len=${r.length}m finished=${r.finished}/${r.totalRacers} resets=${r.resets.join('/')} bestLaps=${r.bestLaps.join(' ')} sim=${r.simSeconds}s`);
  }
  const failed = results.filter((r) => r.finished < r.totalRacers);
  if (failed.length) {
    console.error('FAIL: AI did not finish on', failed.map((f) => f.mapId).join(', '));
    process.exit(1);
  }
  console.log('OK: all maps completed 3 laps with AI racers');
}

void main();

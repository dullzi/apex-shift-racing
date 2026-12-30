import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  buildTrackData,
  addTrackColliders,
  progressAt,
  sampleAtDistance,
  nearestSampleIndex,
  CHECKPOINT_COUNT,
  type TrackData,
} from '../src/world/track';
import { createCheckpoints } from '../src/world/checkpoints';
import { SurfaceRegistry, SURFACES } from '../src/world/surfaces';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../src/vehicle/Vehicle';
import { RaceState, formatRaceTime } from '../src/core/raceState';

const DT = 1 / 60;
const norm = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function makeWorld() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  const track = buildTrackData();
  addTrackColliders(world, track, surfaces);
  const cps = createCheckpoints(track);
  const slot = track.grid[0];
  const car = new Vehicle(world, { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw }, undefined, (h) => surfaces.get(h));
  return { world, track, cps, car };
}

function precomputeSafeSpeed(track: TrackData): number[] {
  return track.samples.map((sm) => {
    const k = Math.abs(sm.curvature);
    return k < 1e-4 ? 90 : Math.min(90, Math.sqrt(12.5 / k));
  });
}

function autopilot(sim: ReturnType<typeof makeWorld>, hint: { index: number }, vSafe: number[]): { input: VehicleInput; hint: number } {
  const { car, track } = sim;
  const pos = car.body.translation();
  const fwd = car.forward;
  const heading = Math.atan2(fwd.x, fwd.z);
  const prog = progressAt(track, pos.x, pos.z, hint.index);
  hint.index = prog.index;
  const speed = Math.max(0, car.telemetry.signedSpeed);

  const lookahead = 9 + speed * 0.42;
  const target = sampleAtDistance(track, prog.s + lookahead).pos;
  const desired = Math.atan2(target.x - pos.x, target.z - pos.z);
  const steerDiff = norm(desired - heading);
  const steer = Math.max(-1, Math.min(1, -steerDiff * 2.0));

  const n = track.samples.length;
  let allowed = 78;
  for (let d = 0; d <= 40 + speed * 2.2; d += 4) {
    const sm = track.samples[(prog.index + Math.round(d / track.ds)) % n];
    const vs = vSafe[sm.index];
    allowed = Math.min(allowed, Math.sqrt(vs * vs + 2 * 11 * d));
  }

  let throttle = 1;
  let brake = 0;
  if (speed > allowed + 1.5) {
    throttle = 0;
    brake = Math.min(1, (speed - allowed) / 4);
  }
  return { input: { throttle, brake, steer, handbrake: false, nitro: false }, hint: hint.index };
}

async function main() {
  await RAPIER.init();

  // ---------------------------------------------------------------------
  // 1. Unit tests of lap / checkpoint / wrong-way logic (no physics).
  // ---------------------------------------------------------------------
  {
    const race = new RaceState({ totalLaps: 3, checkpointCount: CHECKPOINT_COUNT });
    const step = (n: number, v: number | null) => {
      for (let i = 0; i < n; i++) race.fixedUpdate(DT, v);
    };
    step(200, null);
    console.log('[logic] after countdown: phase =', race.phase, `after ${(200 * DT).toFixed(2)}s`);

    const outOfOrder = race.passCheckpoint(3, 20);
    console.log('[logic] skip to cp3 -> accepted?', outOfOrder, '| next still', race.nextCheckpoint);

    // pass checkpoints 1..N-1 in order
    let ok = true;
    for (let i = 1; i < CHECKPOINT_COUNT; i++) ok = race.passCheckpoint(i, 20) && ok;
    console.log('[logic] cp1..cpN-1 accepted?', ok, '| next =', race.nextCheckpoint);

    const reverseFinish = race.passCheckpoint(0, -8);
    console.log('[logic] reverse over finish -> accepted?', reverseFinish, '| lap =', race.lap);

    const forwardFinish = race.passCheckpoint(0, 12);
    console.log('[logic] forward over finish -> accepted?', forwardFinish, '| lap =', race.lap, '| lapTimes =', race.lapTimes.length);

    // complete remaining laps
    let lapsDone = 1;
    while (!race.finished && lapsDone < 10) {
      for (let i = 1; i < CHECKPOINT_COUNT && !race.finished; i++) race.passCheckpoint(i, 20);
      race.passCheckpoint(0, 12);
      lapsDone++;
    }
    step(30, 5);
    console.log('[logic] finished =', race.finished, '| lapTimes =', race.lapTimes.map((t) => formatRaceTime(t)).join(' '), '| total =', formatRaceTime(race.totalTime));

    // wrong way: hold opposite direction for > 2s
    const race2 = new RaceState({ totalLaps: 3, checkpointCount: CHECKPOINT_COUNT });
    for (let i = 0; i < 190; i++) race2.fixedUpdate(DT, null);
    for (let i = 0; i < 114; i++) race2.fixedUpdate(DT, -6); // 1.9 s
    const at190 = race2.wrongWay;
    for (let i = 0; i < 15; i++) race2.fixedUpdate(DT, -6); // +0.25 s
    const at215 = race2.wrongWay;
    for (let i = 0; i < 10; i++) race2.fixedUpdate(DT, 5);
    console.log(`[logic] wrongWay at 1.9s = ${at190}, at 2.15s = ${at215}, cleared when forward = ${!race2.wrongWay}`);
  }

  // ---------------------------------------------------------------------
  // 2. Autopilot drives 3 full laps on the real physics track.
  // ---------------------------------------------------------------------
  {
    const sim = makeWorld();
    const { world, track, cps, car } = sim;
    const race = new RaceState({ totalLaps: 3, checkpointCount: CHECKPOINT_COUNT });
    const hint = { index: -1 };
    const vSafe = precomputeSafeSpeed(track);

    let maxLateral = 0;
    let maxSpeed = 0;
    let steps = 0;
    let wallHits = 0;
    let prevLap = race.lap;
    let prevLapCount = 0;
    let stallTime = 0;
    let recover = 0;

    while (!race.finished && steps < 60 * 330) {
      let inp: VehicleInput = NEUTRAL_INPUT;
      if (!race.locked) {
        const auto = autopilot(sim, hint, vSafe);
        inp = auto.input;
        // The bot has no reverse pedal: if it ever gets wedged against a wall,
        // back out for a moment before carrying on.
        if (car.telemetry.speedKmh < 2) stallTime += DT;
        else if (stallTime > 0 && car.telemetry.speedKmh > 12) stallTime = 0;
        if (stallTime > 1) recover = 1.4;
        if (recover > 0) {
          recover -= DT;
          inp = { throttle: 0, brake: 1, steer: -Math.sign(inp.steer || 1), handbrake: false, nitro: false };
          if (recover <= 0) stallTime = 0;
        }
      } else {
        // still refresh the hint during countdown
        const pos = car.body.translation();
        hint.index = nearestSampleIndex(track, pos.x, pos.z, hint.index);
      }

      const pos = car.body.translation();
      const prog = progressAt(track, pos.x, pos.z, hint.index);
      hint.index = prog.index;
      const sm = track.samples[prog.index];
      const lat = (pos.x - sm.pos.x) * sm.right.x + (pos.z - sm.pos.z) * sm.right.z;
      if (Math.abs(lat) > maxLateral) maxLateral = Math.abs(lat);
      if (Math.abs(lat) > track.halfWidth + 0.2) wallHits++;

      const v = car.body.linvel();
      const vAlong = v.x * prog.tangent.x + v.z * prog.tangent.z;
      race.fixedUpdate(DT, vAlong);

      const prevX = pos.x;
      const prevY = pos.y;
      const prevZ = pos.z;
      car.step(DT, inp);
      world.step();
      const now = car.body.translation();
      const crossed = cps.crossing(new THREE.Vector3(prevX, prevY, prevZ), new THREE.Vector3(now.x, now.y, now.z));
      if (crossed >= 0) {
        const cp = track.checkpoints[crossed];
        const vel = car.body.linvel();
        race.passCheckpoint(crossed, vel.x * cp.tangent.x + vel.z * cp.tangent.z);
      }

      maxSpeed = Math.max(maxSpeed, car.telemetry.speedKmh);
      if (race.lap !== prevLap || race.phase === 'finished') {
        if (race.lapTimes.length > prevLapCount) {
          console.log(`[autopilot] lap ${race.lapTimes.length} done at t=${race.totalTime.toFixed(2)}s, lap=${formatRaceTime(race.lapTimes[race.lapTimes.length - 1])}, v=${car.telemetry.speedKmh.toFixed(0)} km/h`);
          prevLapCount = race.lapTimes.length;
        }
        prevLap = race.lap;
      }
      steps++;
    }

    console.log(`[autopilot] finished=${race.finished} simTime=${(steps * DT).toFixed(1)}s total=${formatRaceTime(race.totalTime)} best=${formatRaceTime(race.bestLap ?? 0)} maxSpeed=${maxSpeed.toFixed(0)} km/h`);
    console.log(`[autopilot] maxLateralOffset=${maxLateral.toFixed(2)}m (road half-width ${track.halfWidth}m), barrierContactFrames=${wallHits}`);
    console.log(`[autopilot] final phase=${race.phase}, lap=${race.lap}/${race.totalLaps}`);
  }

  // ---------------------------------------------------------------------
  // 3. Reset at every checkpoint puts the car safely on the road.
  // ---------------------------------------------------------------------
  {
    const sim = makeWorld();
    const { world, track, car } = sim;
    let worstDrift = 0;
    let worstSpeed = 0;
    for (const cp of track.checkpoints) {
      const yaw = Math.atan2(cp.tangent.x, cp.tangent.z);
      car.reset(cp.pos.x, cp.pos.y + 0.75, cp.pos.z, yaw);
      for (let i = 0; i < 90; i++) {
        car.step(DT, NEUTRAL_INPUT);
        world.step();
      }
      const p = car.body.translation();
      const drift = Math.hypot(p.x - cp.pos.x, p.z - cp.pos.z);
      worstDrift = Math.max(worstDrift, drift);
      worstSpeed = Math.max(worstSpeed, car.telemetry.speedKmh);
    }
    console.log(`[reset] all ${track.checkpoints.length} checkpoints: max drift after 1.5s idle = ${worstDrift.toFixed(2)}m, max speed = ${worstSpeed.toFixed(2)} km/h`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

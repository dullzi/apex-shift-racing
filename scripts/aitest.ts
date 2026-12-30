import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, progressAt, CHECKPOINT_COUNT, type TrackData } from '../src/world/track';
import { createCheckpoints } from '../src/world/checkpoints';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../src/vehicle/Vehicle';
import { RaceState, formatRaceTime } from '../src/core/raceState';
import { measureBrakeDecel } from '../src/ai/braking';
import { AiDriver, type AiStyle, type Difficulty } from '../src/ai/AiDriver';
import { computeRaceDistance, rankRacers, rubberBandFactor } from '../src/ai/standings';

const DT = 1 / 60;
const RACES = 20;
const WORKERS = 5;
const MAX_SIM_SECONDS = 360;

interface Racer {
  label: string;
  style: AiStyle;
  difficulty: Difficulty;
  isTidyPlayer: boolean;
  vehicle: Vehicle;
  race: RaceState;
  ai: AiDriver;
  hint: number;
  s: number;
  distance: number;
}

interface RaceResult {
  race: number;
  allFinished: boolean;
  aiFinished: number;
  aiResets: number;
  resetsByReason: { stuck: number; flipped: number; missedCheckpoint: number };
  resetsByStyle: Record<string, number>;
  tidyPosition: number;
  tidyFinished: boolean;
  bestLapByStyle: Record<string, number | null>;
  maxVy: number;
  maxY: number;
  maxSpeedAfterContact: number;
  simSeconds: number;
  order: string[];
}

function makeRacer(world: RAPIER.World, track: TrackData, surfaces: SurfaceRegistry, brake: number, label: string, style: AiStyle, difficulty: Difficulty, isTidyPlayer: boolean, seed: number, slotIndex: number): Racer {
  const slot = track.grid[slotIndex];
  const vehicle = new Vehicle(world, { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw }, undefined, (h) => surfaces.get(h));
  const race = new RaceState({ totalLaps: 3, checkpointCount: CHECKPOINT_COUNT });
  const ai = new AiDriver(vehicle, track, race, { style, difficulty, seed }, brake);
  return { label, style, difficulty, isTidyPlayer, vehicle, race, ai, hint: -1, s: 0, distance: 0 };
}

async function runRace(raceIndex: number, brake: number): Promise<RaceResult> {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  const track = buildTrackData();
  addTrackColliders(world, track, surfaces);
  const cps = createCheckpoints(track);

  const base = 1000 + raceIndex * 97;
  const racers: Racer[] = [
    makeRacer(world, track, surfaces, brake, 'aggressive', 'aggressive', 'normal', false, base + 1, 0),
    makeRacer(world, track, surfaces, brake, 'stable', 'stable', 'normal', false, base + 2, 1),
    makeRacer(world, track, surfaces, brake, 'cautious', 'cautious', 'normal', false, base + 3, 2),
    makeRacer(world, track, surfaces, brake, 'tidy', 'stable', 'hard', true, base + 4, 3),
  ];

  let maxVy = 0;
  let maxY = 0;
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
      const vAlong = v.x * prog.tangent.x + v.z * prog.tangent.z;
      r.race.fixedUpdate(DT, vAlong);
      const locked = r.race.locked;
      if (locked) {
        inputs.push(NEUTRAL_INPUT);
      } else {
        const others = snap.filter((_, j) => j !== i);
        const player = racers[3];
        const rb = r.isTidyPlayer ? 1 : rubberBandFactor(player.distance - r.distance, track.length, 0.05);
        inputs.push(r.ai.update(DT, others, rb));
      }
    }
    for (let i = 0; i < racers.length; i++) racers[i].vehicle.step(DT, inputs[i]);
    world.step();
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
      r.s = p2.s;
      r.distance = computeRaceDistance(track, r.race, p2.s);
      const vel = r.vehicle.body.linvel();
      if (steps > 60 * 3 && !r.race.finished) {
        maxVy = Math.max(maxVy, Math.abs(vel.y));
        maxY = Math.max(maxY, after.y - 0.75);
      }
    }
    steps++;
  }

  const orderIdx = rankRacers(racers.map((r) => ({ finished: r.race.finished, totalTime: r.race.totalTime, distance: r.distance })));
  const aiRacers = racers.slice(0, 3);
  const resetsByReason = { stuck: 0, flipped: 0, missedCheckpoint: 0 };
  const resetsByStyle: Record<string, number> = {};
  const bestLapByStyle: Record<string, number | null> = {};
  for (const r of racers) {
    if (!r.isTidyPlayer) {
      resetsByReason.stuck += r.ai.resetReasons.stuck;
      resetsByReason.flipped += r.ai.resetReasons.flipped;
      resetsByReason.missedCheckpoint += r.ai.resetReasons.missedCheckpoint;
    }
    resetsByStyle[r.label] = (resetsByStyle[r.label] ?? 0) + r.ai.resets;
    bestLapByStyle[r.label] = r.race.bestLap;
  }
  world.free();
  return {
    race: raceIndex,
    allFinished: racers.every((r) => r.race.finished),
    aiFinished: aiRacers.filter((r) => r.race.finished).length,
    aiResets: aiRacers.reduce((sum, r) => sum + r.ai.resets, 0),
    resetsByReason,
    resetsByStyle,
    tidyPosition: orderIdx.indexOf(3) + 1,
    tidyFinished: racers[3].race.finished,
    bestLapByStyle,
    maxVy,
    maxY,
    maxSpeedAfterContact: 0,
    simSeconds: steps * DT,
    order: orderIdx.map((i) => racers[i].label),
  };
}

/** Two-car impact probe on the start straight: measures how violent a collision is. */
async function collisionProbe(brake: number) {
  const scenarios: { name: string; vRear: number; vFront: number; gap: number }[] = [
    { name: 'rear-end 100 km/h into 40 km/h', vRear: 28, vFront: 11, gap: 10 },
    { name: 'side-swipe 28 m/s', vRear: 28, vFront: 24, gap: 1.5 },
    { name: 'head-on 80 km/h each', vRear: 22, vFront: -22, gap: 24 },
  ];
  const results: { name: string; maxVy: number; maxY: number; maxSpeed: number; separationAfter: number }[] = [];
  for (const sc of scenarios) {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = DT;
    const surfaces = new SurfaceRegistry();
    const track = buildTrackData();
    addTrackColliders(world, track, surfaces);
    const sample = track.start;
    const yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
    const mk = (offset: number, lateral: number) => {
      const v = new Vehicle(world, { x: sample.pos.x + sample.tangent.x * offset + sample.right.x * lateral, y: 0.75, z: sample.pos.z + sample.tangent.z * offset + sample.right.z * lateral, yaw }, undefined, (h) => surfaces.get(h));
      return v;
    };
    const a = mk(-40, -1.2);
    const b = mk(-40 + sc.gap, sc.name === 'side-swipe 28 m/s' ? 0.9 : 1.2);
    if (sc.name === 'side-swipe 28 m/s') {
      a.body.setLinvel({ x: sample.tangent.x * sc.vRear, y: 0, z: sample.tangent.z * sc.vRear }, true);
      b.body.setLinvel({ x: sample.tangent.x * sc.vFront - sample.right.x * 2.5, y: 0, z: sample.tangent.z * sc.vFront - sample.right.z * 2.5 }, true);
    } else {
      a.body.setLinvel({ x: sample.tangent.x * sc.vRear, y: 0, z: sample.tangent.z * sc.vRear }, true);
      b.body.setLinvel({ x: sample.tangent.x * sc.vFront, y: 0, z: sample.tangent.z * sc.vFront }, true);
    }
    let maxVy = 0;
    let maxY = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 150; i++) {
      a.step(DT, NEUTRAL_INPUT);
      b.step(DT, NEUTRAL_INPUT);
      world.step();
      for (const v of [a, b]) {
        const vel = v.body.linvel();
        const t = v.body.translation();
        maxVy = Math.max(maxVy, Math.abs(vel.y));
        maxY = Math.max(maxY, t.y - 0.75);
        maxSpeed = Math.max(maxSpeed, Math.hypot(vel.x, vel.z));
      }
    }
    const ta = a.body.translation();
    const tb = b.body.translation();
    const separationAfter = Math.hypot(ta.x - tb.x, ta.z - tb.z);
    results.push({ name: sc.name, maxVy, maxY, maxSpeed, separationAfter });
    world.free();
  }
  void brake;
  return results;
}

function unitChecks(): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  const track = buildTrackData();

  // Ranking across different laps.
  const mk = (lap: number, next: number, last: number, finished: boolean, totalTime: number): RaceState => {
    const r = new RaceState({ totalLaps: 3, checkpointCount: CHECKPOINT_COUNT });
    r.phase = finished ? 'finished' : 'racing';
    r.lap = lap;
    r.nextCheckpoint = next;
    r.lastCheckpoint = last;
    r.totalTime = totalTime;
    return r;
  };
  const cpS = (i: number) => track.checkpoints[i].s;
  const a = mk(2, 4, 3, false, 0);
  const b = mk(1, 11, 10, false, 0);
  const dA = computeRaceDistance(track, a, cpS(3) + 20);
  const dB = computeRaceDistance(track, b, cpS(10) + 20);
  lines.push(`[pos] lap2-cp3 distance ${dA.toFixed(0)} vs lap1-cp11 distance ${dB.toFixed(0)} -> lap ahead ranks higher: ${dA > dB}`);
  ok = ok && dA > dB;

  const c = mk(3, 0, 11, false, 0);
  const dFar = computeRaceDistance(track, c, cpS(11) + 15);
  const e = mk(2, 1, 0, false, 0);
  const dEarly = computeRaceDistance(track, e, 10);
  lines.push(`[pos] lap3 start ${dFar.toFixed(0)} vs lap2 start ${dEarly.toFixed(0)} -> higher: ${dFar > dEarly}`);
  ok = ok && dFar > dEarly;

  const f1 = mk(3, 0, 11, true, 210.5);
  const f2 = mk(3, 0, 11, true, 205.2);
  const g = mk(3, 11, 10, false, 0);
  const order = rankRacers([
    { finished: false, totalTime: 0, distance: computeRaceDistance(track, g, cpS(10) + 30) },
    { finished: true, totalTime: 210.5, distance: computeRaceDistance(track, f1, 0) },
    { finished: true, totalTime: 205.2, distance: computeRaceDistance(track, f2, 0) },
  ]);
  lines.push(`[pos] finished order (faster first) + unfinished last: [${order.join(',')}] expected [2,1,0] -> ${order.join(',') === '2,1,0'}`);
  ok = ok && order.join(',') === '2,1,0';

  // Grid pre-start ordering: grid slot 0 (s = -8) is ahead of slot 3 (s = -15).
  const gridState = () => mk(1, 1, 0, false, 0);
  const s0 = track.length - 8;
  const s3 = track.length - 15;
  const g0 = computeRaceDistance(track, gridState(), s0);
  const g3 = computeRaceDistance(track, gridState(), s3);
  lines.push(`[pos] grid slot 0 (${g0.toFixed(1)}) ahead of slot 3 (${g3.toFixed(1)}): ${g0 > g3}`);
  ok = ok && g0 > g3;

  // Rubber band clamp.
  const rbMax = rubberBandFactor(99999, track.length, 0.05);
  const rbMin = rubberBandFactor(-99999, track.length, 0.05);
  lines.push(`[rb] clamp max=${rbMax.toFixed(3)} min=${rbMin.toFixed(3)} -> within +-5%: ${rbMax <= 1.05 + 1e-9 && rbMin >= 0.95 - 1e-9}`);
  ok = ok && rbMax <= 1.05 + 1e-9 && rbMin >= 0.95 - 1e-9;
  return { ok, lines };
}

async function workerMain(shard: number, count: number) {
  await RAPIER.init();
  const brake = measureBrakeDecel();
  const results: RaceResult[] = [];
  for (let k = 0; k < count; k++) {
    const raceIndex = shard + k * WORKERS;
    if (raceIndex >= RACES) break;
    results.push(await runRace(raceIndex, brake));
  }
  process.stdout.write(`RESULT ${JSON.stringify({ shard, brake, results })}\n`);
}

async function orchestratorMain() {
  await RAPIER.init();
  const unit = unitChecks();
  for (const line of unit.lines) console.log(line);
  const brake = measureBrakeDecel();
  console.log(`[brake] measured full-brake decel on asphalt: ${brake.toFixed(2)} m/s^2`);

  const scriptPath = fileURLToPath(import.meta.url);
  const childResults = await Promise.all(
    Array.from({ length: WORKERS }, (_, shard) => new Promise<RaceResult[]>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', scriptPath, '--worker', String(shard)], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      child.stdout.on('data', (chunk) => (out += chunk));
      child.on('close', (code) => {
        if (code !== 0) return reject(new Error(`worker ${shard} exited ${code}`));
        const line = out.split('\n').find((l) => l.startsWith('RESULT '));
        if (!line) return reject(new Error(`worker ${shard} produced no result`));
        resolve(JSON.parse(line.slice(7)).results as RaceResult[]);
      });
    })),
  );
  const results = childResults.flat().sort((x, y) => x.race - y.race);

  console.log(`\n=== ${results.length} balapan simulasi (3 AI Normal + pemain rapi di belakang) ===`);
  const totalAiResets = results.reduce((s, r) => s + r.aiResets, 0);
  const allAiFinished = results.every((r) => r.aiFinished === 3);
  const allFinished = results.every((r) => r.allFinished);
  const reasons = results.reduce(
    (acc, r) => ({ stuck: acc.stuck + r.resetsByReason.stuck, flipped: acc.flipped + r.resetsByReason.flipped, missed: acc.missed + r.resetsByReason.missedCheckpoint }),
    { stuck: 0, flipped: 0, missed: 0 },
  );
  const styleResets: Record<string, number> = {};
  const styleWins: Record<string, number> = {};
  const styleLaps: Record<string, number[]> = { aggressive: [], stable: [], cautious: [], tidy: [] };
  for (const r of results) {
    for (const [k, v] of Object.entries(r.resetsByStyle)) styleResets[k] = (styleResets[k] ?? 0) + v;
    styleWins[r.order[0]] = (styleWins[r.order[0]] ?? 0) + 1;
    for (const [k, v] of Object.entries(r.bestLapByStyle)) if (v !== null) styleLaps[k].push(v);
  }
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  console.log(`semua AI finish di ${results.filter((r) => r.aiFinished === 3).length}/${results.length} balapan; semua 4 mobil finish: ${results.filter((r) => r.allFinished).length}/${results.length}`);
  console.log(`total reset AI: ${totalAiResets} (macet ${reasons.stuck}, terbalik ${reasons.flipped}, lewat checkpoint ${reasons.missed})`);
  console.log(`reset per gaya: ${JSON.stringify(styleResets)}`);
  console.log(`menang: ${JSON.stringify(styleWins)}`);
  for (const k of ['aggressive', 'stable', 'cautious', 'tidy']) {
    console.log(`  lap terbaik ${k.padEnd(10)} rata-rata ${formatRaceTime(avg(styleLaps[k]))} (${styleLaps[k].length} lap)`);
  }
  console.log(`pemain rapi (tidy) finish posisi: ${results.map((r) => r.tidyPosition).join(',')} | menang ${results.filter((r) => r.tidyPosition === 1).length}/${results.length} | rata-rata posisi ${avg(results.map((r) => r.tidyPosition)).toFixed(2)}`);
  const maxVy = Math.max(...results.map((r) => r.maxVy));
  const maxY = Math.max(...results.map((r) => r.maxY));
  console.log(`balapan: max |vy| ${maxVy.toFixed(2)} m/s, max ketinggian di atas normal ${maxY.toFixed(2)} m`);

  console.log('\n=== probe tabrakan (2 mobil) ===');
  const collisions = await collisionProbe(brake);
  for (const c of collisions) {
    console.log(`  ${c.name}: max |vy| ${c.maxVy.toFixed(2)} m/s, max naik ${c.maxY.toFixed(2)} m, max laju ${c.maxSpeed.toFixed(1)} m/s, jarak akhir ${c.separationAfter.toFixed(1)} m`);
  }
  const collisionOk = collisions.every((c) => c.maxVy < 8 && c.maxY < 2.5 && c.maxSpeed < 70);

  console.log('\n=== ringkasan kriteria ===');
  const checks: [string, boolean][] = [
    ['20 balapan: semua AI finish', allAiFinished && results.length === RACES],
    ['pemain rapi bisa mengalahkan AI Normal', results.filter((r) => r.tidyPosition === 1).length >= 10],
    ['posisi lintas lap benar (unit)', unit.ok],
    ['tabrakan tidak melempar mobil tidak wajar', collisionOk && maxVy < 8 && maxY < 2.5],
  ];
  let pass = true;
  for (const [name, good] of checks) {
    console.log(`  [${good ? 'LOLOS' : 'GAGAL'}] ${name}`);
    pass = pass && good;
  }
  console.log(JSON.stringify({ pass, allFinished, totalAiResets, reasons, styleResets, styleWins, tidyWins: results.filter((r) => r.tidyPosition === 1).length, collisions, maxVy, maxY }, null, 2));
  if (!pass) process.exitCode = 1;
}

const args = process.argv.slice(2);
if (args[0] === '--worker') {
  const shard = Number(args[1] ?? 0);
  workerMain(shard, RACES).catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  orchestratorMain().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

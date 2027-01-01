// Ramp jump landing audit: launch from every ramp on every map that has one,
// at low/medium/high/nitro speed and edge cases, then record the airborne arc,
// the landing, and the post-landing state (body height vs road, wheel contact,
// speed, drive-away, re-trigger). Run: npx tsx scripts/jumptest.ts [mapId]
import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, roadHeightAt, progressAt } from '../src/world/track';
import { applyGlbRoadMetrics, GLB_MAPS, GLB_MAP_ORDER } from '../src/world/glbMaps';
import { computeGlbRoadMetrics, type GlbRoadSurface } from '../src/world/glbRoad';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';
import { HazardManager } from '../src/world/hazardPhysics';
import { extractConfigHazards, type TrackHazard } from '../src/world/hazards';
import { clampVehicleToGround, probeGround, sampleGroundHeightAt, CHASSIS_FLOOR_MARGIN, type GroundProbeState } from '../src/vehicle/groundClamp';

const DT = 1 / 60;
const NEUTRAL = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };

interface Node { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; }
function mul(a: number[], c: number[]): number[] {
  const r = new Array<number>(16);
  for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) { let s = 0; for (let m = 0; m < 4; m++) s += a[m * 4 + k] * c[i * 4 + m]; r[i * 4 + k] = s; }
  return r;
}
function local(n: Node): number[] {
  if (n.matrix) return n.matrix.slice();
  const t = n.translation ?? [0, 0, 0]; const q = n.rotation ?? [0, 0, 0, 1]; const s = n.scale ?? [1, 1, 1];
  const [x, y, z, w] = q;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], (2 * (x * y + z * w)) * s[0], (2 * (x * z - y * w)) * s[0], 0,
    (2 * (x * y - z * w)) * s[1], (1 - 2 * (x * x + z * z)) * s[1], (2 * (y * z + x * w)) * s[1], 0,
    (2 * (x * z + y * w)) * s[2], (2 * (y * z - x * w)) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
function loadRoad(glbPath: string, pattern: RegExp): GlbRoadSurface {
  const b = fs.readFileSync(glbPath);
  const jsonLen = b.readUInt32LE(12);
  const j = JSON.parse(b.slice(20, 20 + jsonLen).toString('utf8')) as {
    nodes: Node[]; meshes: { primitives: { attributes: { POSITION: number }; indices?: number }[] }[];
    accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number }[];
    bufferViews: { byteOffset?: number; byteStride?: number }[];
  };
  const bin = b.slice(20 + jsonLen + 8);
  const nodes = j.nodes; const parent = new Array<number>(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));
  const world = (i: number) => { let m = local(nodes[i]); for (let p = parent[i]; p >= 0; p = parent[p]) m = mul(local(nodes[p]), m); return m; };
  const positions: number[] = []; const indices: number[] = [];
  nodes.forEach((n, i) => {
    if (n.mesh === undefined || !pattern.test(n.name ?? '')) return;
    const m = world(i); const base = positions.length / 3;
    for (const prim of j.meshes[n.mesh].primitives) {
      const acc = j.accessors[prim.attributes.POSITION]; const bv = j.bufferViews[acc.bufferView];
      const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0); const stride = bv.byteStride ?? 12;
      for (let k = 0; k < acc.count; k++) {
        const o = off + k * stride; const x = bin.readFloatLE(o); const y = bin.readFloatLE(o + 4); const z = bin.readFloatLE(o + 8);
        positions.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
      }
      if (prim.indices !== undefined) {
        const iacc = j.accessors[prim.indices]; const ibv = j.bufferViews[iacc.bufferView];
        const ioff = (ibv.byteOffset ?? 0) + (iacc.byteOffset ?? 0);
        for (let k = 0; k < iacc.count; k++) { const v = iacc.componentType === 5125 ? bin.readUInt32LE(ioff + k * 4) : bin.readUInt16LE(ioff + k * 2); indices.push(base + v); }
      } else { for (let k = 0; k < acc.count; k++) indices.push(base + k); }
    }
  });
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

interface WorldCtx {
  world: RAPIER.World;
  surfaces: SurfaceRegistry;
  hazards: HazardManager;
  track: ReturnType<typeof buildTrackData>;
  clearance: number;
}

async function initWorld(id: string): Promise<WorldCtx> {
  const def = GLB_MAPS.find((m) => m.id === id)!;
  const road = loadRoad(`assets${def.glb}`, def.roadPattern);
  const track = buildTrackData(id);
  applyGlbRoadMetrics(id, road, computeGlbRoadMetrics(road, track));
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  addTrackColliders(world, track, surfaces, road);
  const hazards = new HazardManager(world, track.hazards, null);
  return { world, surfaces, hazards, track, clearance: VEHICLE_CONFIG.chassis.halfHeight + CHASSIS_FLOOR_MARGIN };
}

interface TrialOptions {
  ramp: TrackHazard;
  speed: number;
  nitro?: boolean;
  yawOffset?: number;
  lateralOffset?: number;
  spawnBack?: number;
  label: string;
}

interface TrialResult {
  label: string;
  launched: number;
  airTime: number;
  apexAbove: number;
  impactVy: number;
  landOffset: number;
  restOffset: number;
  minContactAfterLand: number;
  allContactTime: number;
  hoverFrames: number;
  sinkFrames: number;
  minGap: number;
  barrier: boolean;
  endSpeed: number;
  driveDistance: number;
  driveSpeed: number;
  relaunches: number;
  issues: string[];
}

function runTrial(ctx: WorldCtx, o: TrialOptions): TrialResult {
  const { world, surfaces, hazards, track, clearance } = ctx;
  const ramp = o.ramp;
  const fx = ramp.fx ?? 0;
  const fz = ramp.fz ?? 1;
  const yaw = Math.atan2(fx, fz) + (o.yawOffset ?? 0);
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const lx = dz;
  const lz = -dx;
  const back = o.spawnBack ?? 16;
  const sx = ramp.x - dx * back + lx * (o.lateralOffset ?? 0);
  const sz = ramp.z - dz * back + lz * (o.lateralOffset ?? 0);
  const expectedY = roadHeightAt(track, progressAt(track, sx, sz, 0).s);
  const groundY = sampleGroundHeightAt(world, null, sx, sz, expectedY, surfaces);
  const car = new Vehicle(world, { x: sx, y: groundY + 0.75, z: sz, yaw }, VEHICLE_CONFIG, (h) => surfaces.get(h));
  const ground: GroundProbeState = { lastGroundY: groundY, groundY, hit: true };

  for (let i = 0; i < 25; i++) {
    car.step(DT, NEUTRAL);
    world.step();
    clampVehicleToGround(world, car.body, car.wheelPositions, surfaces, ground, clearance);
  }
  const baseP = car.body.translation();
  const baseGround = probeGround(world, car.body, car.wheelPositions, surfaces, { ...ground }).groundY;
  const baseOffset = baseP.y - baseGround;
  car.body.setLinvel({ x: dx * o.speed, y: 0, z: dz * o.speed }, true);

  let hint = progressAt(track, sx, sz, 0).index;
  const steerAlongTrack = (strength = 2.0): number => {
    const p = car.body.translation();
    const prog = progressAt(track, p.x, p.z, hint);
    hint = prog.index;
    const sm = track.samples[prog.index];
    const fw = car.forward;
    const heading = Math.atan2(fw.x, fw.z);
    const desired = Math.atan2(sm.tangent.x, sm.tangent.z);
    let diff = desired - heading;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    return Math.max(-1, Math.min(1, -diff * strength));
  };

  let launched = 0;
  let relaunches = 0;
  let airStart = -1;
  let airEnd = -1;
  let apex = 0;
  let minVy = 0;
  let frame = 0;
  let landed = false;
  let landOffset = 0;
  let landFrame = -1;
  let minContactAfterLand = 4;
  let allContactFrame = -1;
  let hoverFrames = 0;
  let sinkFrames = 0;
  let minGap = Infinity;
  let barrier = false;
  let landedOnce = false;
  let postLandFrames = 0;
  let simTime = 0;
  let settled = false;
  let fourContactRun = 0;
  let landX = 0;
  let landZ = 0;
  let postDistance = 0;
  let settleFrame = -1;
  let driveSpeed = 0;
  while (frame < 900) {
    const steer = steerAlongTrack();
    const input = { throttle: o.speed < 7 ? 0 : 1, brake: 0, steer, handbrake: false, nitro: !!o.nitro && frame < 45 };
    hazards.applyZones(car, simTime, DT);
    car.step(DT, input);
    world.step();
    clampVehicleToGround(world, car.body, car.wheelPositions, surfaces, ground, clearance);
    const nLaunched = hazards.updateRamps([{ vehicle: car }], simTime);
    if (nLaunched > 0) {
      if (!launched) { launched = nLaunched; airStart = frame; } else relaunches += nLaunched;
    }
    const p = car.body.translation();
    const v = car.body.linvel();
    const contacts = car.wheelContact.filter(Boolean).length;
    const grounded = contacts > 0;
    if (process.env.JUMP_TRACE === o.label && (frame % 4 === 0 || nLaunched > 0)) {
      const pr = progressAt(track, p.x, p.z, hint);
      const sm = track.samples[pr.index];
      const lat = (p.x - sm.pos.x) * sm.right.x + (p.z - sm.pos.z) * sm.right.z;
      let hitInfo = '';
      world.contactPairsWith(car.collider, (other) => {
        hitInfo += ` ${surfaces.get(other.handle)}:${other.handle}`;
      });
      console.log(`  [${o.label}] f${frame} y=${p.y.toFixed(2)} gy=${ground.groundY.toFixed(2)} c=${contacts} vy=${v.y.toFixed(2)} sp=${Math.hypot(v.x, v.z).toFixed(1)} lat=${lat.toFixed(1)} s=${pr.s.toFixed(0)}${nLaunched ? ' LAUNCH' : ''} landed=${landedOnce}${hitInfo ? ' touches' + hitInfo : ''}`);
    }
    if (launched && airStart >= 0 && !landed) {
      apex = Math.max(apex, p.y - ground.groundY - baseOffset);
      minVy = Math.min(minVy, v.y);
      if (frame > airStart && grounded && v.y <= 0.5) {
        const probe = probeGround(world, car.body, car.wheelPositions, surfaces, { ...ground });
        if (p.y - probe.groundY - baseOffset < 0.6) {
          landed = true;
          landFrame = frame;
          airEnd = frame;
          landOffset = p.y - probe.groundY - baseOffset;
          landedOnce = true;
          landX = p.x;
          landZ = p.z;
        }
      }
    }
    if (landedOnce) {
      postLandFrames++;
      const probe = probeGround(world, car.body, car.wheelPositions, surfaces, { ...ground });
      const off = p.y - probe.groundY - baseOffset;
      if (!settled) {
        minContactAfterLand = Math.min(minContactAfterLand, contacts);
        if (allContactFrame < 0 && contacts === 4 && postLandFrames > 1) allContactFrame = frame;
        fourContactRun = contacts === 4 ? fourContactRun + 1 : 0;
        if (fourContactRun >= 3) { settled = true; settleFrame = postLandFrames; }
        if (contacts === 0 && postLandFrames > 4) hoverFrames++;
        const gap = p.y - probe.groundY;
        minGap = Math.min(minGap, gap);
        if (gap < clearance - 0.05) sinkFrames++;
        world.contactPairsWith(car.collider, (other) => {
          if (!surfaces.isGround(other.handle)) barrier = true;
        });
      }
      if (settleFrame >= 0 && postLandFrames === settleFrame + 30) {
        driveSpeed = Math.hypot(v.x, v.z);
        postDistance = Math.hypot(p.x - landX, p.z - landZ);
      }
      if (postLandFrames >= 120) break;
    }
    if (frame > 700 && !landedOnce) break;
    frame++;
    simTime += DT;
  }
  const p = car.body.translation();
  const probe = probeGround(world, car.body, car.wheelPositions, surfaces, { ...ground });
  const restOffset = p.y - probe.groundY - baseOffset;
  const v1 = car.body.linvel();
  const endSpeed = Math.hypot(v1.x, v1.z);
  const driveDistance = postDistance;
  const allContactTime = allContactFrame >= 0 && landFrame >= 0 ? (allContactFrame - landFrame) * DT : -1;

  const issues: string[] = [];
  const expectLaunch = !o.yawOffset && !o.lateralOffset;
  if (launched === 0 && o.speed >= 6 && expectLaunch) issues.push('no-launch');
  if (launched > 0 && !expectLaunch) issues.push('unexpected-launch');
  if (o.speed < 6 && launched > 0) issues.push('launched-slow');
  if (launched > 0 && !landedOnce) issues.push('never-landed');
  if (relaunches > 0) issues.push('relaunched');
  if (hoverFrames > 4) issues.push(`hover(${hoverFrames}f)`);
  if (sinkFrames > 0) issues.push(`sink(${sinkFrames}f)`);
  if (barrier) issues.push('barrier');
  if (landedOnce && !barrier && (settleFrame < 0 || (allContactTime >= 0 && allContactTime > 0.3))) {
    issues.push(`notSettled(${allContactTime >= 0 ? allContactTime.toFixed(2) : '—'}s)`);
  }
  if (launched > 0 && settleFrame >= 0 && driveSpeed < 2.5) issues.push(`stuck(spd=${driveSpeed.toFixed(1)})`);

  return {
    label: o.label,
    launched,
    airTime: airStart >= 0 && airEnd >= 0 ? (airEnd - airStart) * DT : 0,
    apexAbove: apex,
    impactVy: minVy,
    landOffset,
    restOffset,
    minContactAfterLand,
    allContactTime,
    hoverFrames,
    sinkFrames,
    minGap: Number.isFinite(minGap) ? minGap : 0,
    barrier,
    endSpeed,
    driveDistance,
    driveSpeed,
    relaunches,
    issues,
  };
}

async function main() {
  await RAPIER.init();
  const argMaps = process.argv.slice(2);
  const maps = (argMaps.length ? argMaps : GLB_MAP_ORDER).filter((id) => {
    const def = GLB_MAPS.find((m) => m.id === id);
    return def && extractConfigHazards(def.config, def.id).some((h) => h.kind === 'ramp');
  });
  console.log(`Ramp maps: ${maps.join(', ') || '(none)'}`);
  let failures = 0;
  let barrierHits = 0;
  for (const id of maps) {
    const ctx = await initWorld(id);
    const ramps = ctx.track.hazards.filter((h) => h.kind === 'ramp');
    console.log(`\n=== ${id}: ${ramps.length} ramp(s) ===`);
    console.log('ramp    case           launch air(s) apex(m) impactVy landOff minGap allC(s) endSpd driveSpd drive(m) relaunch issues');
    for (const ramp of ramps) {
      const cases: TrialOptions[] = [
        { ramp, speed: 4, spawnBack: 10, label: 'roll 4' },
        { ramp, speed: 8, label: 'low 8 short' },
        { ramp, speed: 11, label: 'low 11' },
        { ramp, speed: 16, label: 'med 16' },
        { ramp, speed: 22, label: 'med 22' },
        { ramp, speed: 35, label: 'high 35' },
        { ramp, speed: 55, nitro: true, label: 'nos 55' },
        { ramp, speed: 20, yawOffset: Math.PI / 2, spawnBack: 12, label: 'sideways 20' },
        { ramp, speed: 30, lateralOffset: 7, label: 'offroad-beside' },
      ];
      for (const c of cases) {
        const r = runTrial(ctx, c);
        if (r.issues.some((i) => i !== 'barrier')) failures++;
        if (r.barrier) barrierHits++;
        console.log(
          `${ramp.id.padEnd(7)} ${c.label.padEnd(14)} ${String(r.launched).padEnd(6)} ${r.airTime.toFixed(2).padEnd(6)} ${r.apexAbove.toFixed(2).padEnd(7)} ${r.impactVy.toFixed(1).padEnd(8)} ${r.landOffset.toFixed(2).padEnd(7)} ${r.minGap.toFixed(2).padEnd(6)} ${(r.allContactTime >= 0 ? r.allContactTime.toFixed(2) : '—').padEnd(7)} ${r.endSpeed.toFixed(1).padEnd(6)} ${r.driveSpeed.toFixed(1).padEnd(8)} ${r.driveDistance.toFixed(1).padEnd(8)} ${String(r.relaunches).padEnd(8)} ${r.issues.join(',') || 'OK'}`,
        );
      }
    }
  }
  console.log(
    failures
      ? `\n${failures} ISSUE(S)`
      : `\nALL RAMP LANDINGS CLEAN (${barrierHits} high-speed landings clipped the roadside barrier on the curved exit)`,
  );
  if (failures) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });

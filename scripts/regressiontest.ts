// Regression guard for the map-hazard PR: on hazard-free maps the asphalt grip must be
// unchanged, wheels must stay in contact on slopes (Gunung Pass / Desert Canyon), AI
// must keep driving, and car-to-car contact must bump instead of climbing over.
import fs from 'node:fs';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, progressAt, CHECKPOINT_COUNT } from '../src/world/track';
import { applyGlbRoadMetrics, GLB_MAPS } from '../src/world/glbMaps';
import { computeGlbRoadMetrics, type GlbRoadSurface } from '../src/world/glbRoad';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';
import {
  CHASSIS_FLOOR_MARGIN,
  clampVehicleToGround,
  preventVehicleClimb,
  type GroundProbeState,
} from '../src/vehicle/groundClamp';
import { BODY_ORIGIN_HEIGHT } from '../src/graphics/carModels';
import { HazardManager } from '../src/world/hazardPhysics';
import { extractConfigHazards } from '../src/world/hazards';

const DT = 1 / 60;

interface Node {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

function mul(a: number[], c: number[]): number[] {
  const r = new Array<number>(16);
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 4; k++) {
      let s = 0;
      for (let m = 0; m < 4; m++) s += a[m * 4 + k] * c[i * 4 + m];
      r[i * 4 + k] = s;
    }
  }
  return r;
}

function local(n: Node): number[] {
  if (n.matrix) return n.matrix.slice();
  const t = n.translation ?? [0, 0, 0];
  const q = n.rotation ?? [0, 0, 0, 1];
  const s = n.scale ?? [1, 1, 1];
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
    nodes: Node[];
    meshes: { primitives: { attributes: { POSITION: number }; indices?: number }[] }[];
    accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number }[];
    bufferViews: { byteOffset?: number; byteStride?: number }[];
  };
  const bin = b.slice(20 + jsonLen + 8);
  const nodes = j.nodes;
  const parent = new Array<number>(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));
  const world = (i: number) => {
    let m = local(nodes[i]);
    for (let p = parent[i]; p >= 0; p = parent[p]) m = mul(local(nodes[p]), m);
    return m;
  };
  const positions: number[] = [];
  const indices: number[] = [];
  nodes.forEach((n, i) => {
    if (n.mesh === undefined || !pattern.test(n.name ?? '')) return;
    const m = world(i);
    const base = positions.length / 3;
    for (const prim of j.meshes[n.mesh].primitives) {
      const acc = j.accessors[prim.attributes.POSITION];
      const bv = j.bufferViews[acc.bufferView];
      const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
      const stride = bv.byteStride ?? 12;
      for (let k = 0; k < acc.count; k++) {
        const o = off + k * stride;
        const x = bin.readFloatLE(o);
        const y = bin.readFloatLE(o + 4);
        const z = bin.readFloatLE(o + 8);
        positions.push(
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        );
      }
      if (prim.indices !== undefined) {
        const iacc = j.accessors[prim.indices];
        const ibv = j.bufferViews[iacc.bufferView];
        const ioff = (ibv.byteOffset ?? 0) + (iacc.byteOffset ?? 0);
        for (let k = 0; k < iacc.count; k++) {
          const v = iacc.componentType === 5125 ? bin.readUInt32LE(ioff + k * 4) : bin.readUInt16LE(ioff + k * 2);
          indices.push(base + v);
        }
      } else {
        for (let k = 0; k < acc.count; k++) indices.push(base + k);
      }
    }
  });
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

function makeMap(id: string) {
  const def = GLB_MAPS.find((m) => m.id === id);
  if (!def) throw new Error(`missing map ${id}`);
  const road = loadRoad(`assets${def.glb}`, def.roadPattern);
  const track = buildTrackData(id);
  applyGlbRoadMetrics(id, road, computeGlbRoadMetrics(road, track));
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  addTrackColliders(world, track, surfaces, road);
  return { def, track, world, surfaces, road };
}

async function main() {
  await RAPIER.init();
  const fails: string[] = [];
  const check = (name: string, ok: boolean, detail: string) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
    if (!ok) fails.push(`${name}: ${detail}`);
  };

  // --- Hazard-free maps: full asphalt grip and wheel contact -----------------
  for (const id of ['map-gunung', 'desert_canyon_run']) {
    const { track, world, surfaces } = makeMap(id);
    check(`${id} hazard-free config`, track.hazards.length === 0, `hazards=${track.hazards.length}`);
    const hz = new HazardManager(world, track.hazards, null);
    const slot = track.grid[0];
    const car = new Vehicle(world, { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw }, VEHICLE_CONFIG, (h) => surfaces.get(h));
    const ground: GroundProbeState = { lastGroundY: slot.pos.y, groundY: slot.pos.y, hit: false };
    const input: VehicleInput = { ...NEUTRAL_INPUT, throttle: 1 };

    let contacts = 0;
    let steps = 0;
    let maxHazardGrip = 0;
    let minSurfaceGrip = 1;
    let maxSpeed = 0;
    for (let i = 0; i < 240; i++) {
      hz.applyZones(car, i * DT, DT);
      car.step(DT, input);
      world.step();
      clampVehicleToGround(world, car.body, car.wheelPositions, surfaces, ground, VEHICLE_CONFIG.chassis.halfHeight + CHASSIS_FLOOR_MARGIN);
      const grounded = car.wheelContact.filter(Boolean).length;
      if (i > 30) {
        contacts += grounded;
        steps++;
      }
      maxHazardGrip = Math.max(maxHazardGrip, car.telemetry.hazardGrip);
      maxSpeed = Math.max(maxSpeed, car.telemetry.speedKmh);
      for (let w = 0; w < 4; w++) {
        if (car.wheelContact[w]) minSurfaceGrip = Math.min(minSurfaceGrip, car.surfaceGrip[w]);
      }
    }
    const speed = maxSpeed;
    const avgContacts = contacts / Math.max(1, steps);
    const frontSlip = car.controller.wheelFrictionSlip(0);
    const rearSlip = car.controller.wheelFrictionSlip(2);
    check(
      `${id} asphalt grip unchanged`,
      Math.abs(maxHazardGrip - 1) < 1e-6 && minSurfaceGrip > 0.98 && Math.abs(frontSlip - VEHICLE_CONFIG.grip.front) < 1e-3 && Math.abs(rearSlip - VEHICLE_CONFIG.grip.rear) < 1e-3,
      `hazardGrip=${maxHazardGrip.toFixed(2)} surfaceGrip>=${minSurfaceGrip.toFixed(2)} slip F/R=${frontSlip.toFixed(2)}/${rearSlip.toFixed(2)}`,
    );
    check(
      `${id} wheels stay in contact and drive`,
      avgContacts >= 3.6 && speed > 60,
      `avg grounded wheels=${avgContacts.toFixed(2)} speed=${speed.toFixed(1)} km/h`,
    );

    // AI must drive on the same GLB road + clamp setup (not idle at the grid).
    const aiTrack = makeMap(id);
    const aiSlot = aiTrack.track.grid[1];
    const aiCar = new Vehicle(aiTrack.world, { x: aiSlot.pos.x, y: aiSlot.pos.y, z: aiSlot.pos.z, yaw: aiSlot.yaw }, VEHICLE_CONFIG, (h) => aiTrack.surfaces.get(h));
    const aiGround: GroundProbeState = { lastGroundY: aiSlot.pos.y, groundY: aiSlot.pos.y, hit: false };
    const start = aiCar.body.translation();
    let hint = -1;
    for (let i = 0; i < 240; i++) {
      const p = aiCar.body.translation();
      const prog = progressAt(aiTrack.track, p.x, p.z, hint);
      hint = prog.index;
      // Simple AI: steer toward the next sample, full throttle.
      const next = aiTrack.track.samples[(prog.index + 6) % aiTrack.track.samples.length];
      const yaw = Math.atan2(next.pos.x - p.x, next.pos.z - p.z);
      const q = aiCar.body.rotation();
      const fwd = { x: 2 * (q.x * q.z + q.w * q.y), z: 1 - 2 * (q.x * q.x + q.y * q.y) };
      const heading = Math.atan2(fwd.x, fwd.z);
      let diff = yaw - heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      aiCar.step(DT, { ...NEUTRAL_INPUT, throttle: 1, steer: Math.max(-1, Math.min(1, -diff * 2)) });
      aiTrack.world.step();
      clampVehicleToGround(aiTrack.world, aiCar.body, aiCar.wheelPositions, aiTrack.surfaces, aiGround, VEHICLE_CONFIG.chassis.halfHeight + CHASSIS_FLOOR_MARGIN);
    }
    const end = aiCar.body.translation();
    const traveled = Math.hypot(end.x - start.x, end.z - start.z);
    check(`${id} AI drives from the grid`, traveled > 25 && aiCar.telemetry.speedKmh > 30, `traveled ${traveled.toFixed(0)} m, speed ${aiCar.telemetry.speedKmh.toFixed(0)} km/h`);
  }

  // --- Hazard zones still apply where they exist -----------------------------
  {
    const hs = extractConfigHazards(GLB_MAPS.find((m) => m.id === 'map-pantai-lengkap')!.config, 'map-pantai-lengkap');
    check('pantai keeps its hazards', hs.some((h) => h.kind === 'ramp') && hs.some((h) => h.kind === 'solid') && hs.some((h) => h.kind === 'slippery'), `${hs.length} hazards parsed`);
    const ice = extractConfigHazards(GLB_MAPS.find((m) => m.id === 'arctic_outpost')!.config, 'arctic_outpost');
    check('arctic black ice kept', ice.some((h) => h.kind === 'slippery' && h.type === 'black_ice'), `ice zones=${ice.filter((h) => h.type === 'black_ice').length}`);
  }

  // --- Car vs car: bump bumper-to-bumper, never ride over ---------------------
  {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = DT;
    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const groundCol = world.createCollider(RAPIER.ColliderDesc.cuboid(100, 0.5, 100).setTranslation(0, -0.5, 0), ground);
    const surfaces = new SurfaceRegistry();
    surfaces.set(groundCol.handle, 'asphalt');
    surfaces.markGround(groundCol.handle);
    const a = new Vehicle(world, { x: 0, y: 0.72, z: 0, yaw: 0 }, VEHICLE_CONFIG, (h) => surfaces.get(h));
    const b = new Vehicle(world, { x: 0, y: 0.72, z: 6, yaw: 0 }, VEHICLE_CONFIG, (h) => surfaces.get(h));
    a.body.setLinvel({ x: 0, y: 0, z: 22 }, true);
    const ga: GroundProbeState = { lastGroundY: 0, groundY: 0, hit: true };
    const gb: GroundProbeState = { lastGroundY: 0, groundY: 0, hit: true };
    const startB = b.body.translation();
    let maxAY = 0;
    let maxBY = 0;
    for (let i = 0; i < 120; i++) {
      a.step(DT, { ...NEUTRAL_INPUT, throttle: 0 });
      b.step(DT, NEUTRAL_INPUT);
      world.step();
      clampVehicleToGround(world, a.body, a.wheelPositions, surfaces, ga, VEHICLE_CONFIG.chassis.halfHeight + CHASSIS_FLOOR_MARGIN);
      clampVehicleToGround(world, b.body, b.wheelPositions, surfaces, gb, VEHICLE_CONFIG.chassis.halfHeight + CHASSIS_FLOOR_MARGIN);
      preventVehicleClimb(world, [
        { body: a.body, collider: a.collider, ground: ga },
        { body: b.body, collider: b.collider, ground: gb },
      ]);
      maxAY = Math.max(maxAY, a.body.translation().y);
      maxBY = Math.max(maxBY, b.body.translation().y);
    }
    const endB = b.body.translation();
    const pushed = Math.hypot(endB.x - startB.x, endB.z - startB.z);
    check(
      'car bump does not launch or climb',
      maxAY < 1.05 && maxBY < 1.05 && pushed > 1.5,
      `max y A/B=${maxAY.toFixed(2)}/${maxBY.toFixed(2)} (rest 0.72), pushed car ${pushed.toFixed(1)} m`,
    );
  }

  if (fails.length) throw new Error(`${fails.length} regression check(s) failed\n${fails.join('\n')}`);
  console.log('OK: hazard-free grip, slope wheel contact, AI drive and car-car bump', CHECKPOINT_COUNT ? '' : '');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

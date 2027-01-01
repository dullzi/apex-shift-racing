// Regression for the hard ground clamp on real GLB roads: drop each car from height,
// hit crests while driving, and verify the bottom of the tyres never passes the road
// mesh surface (and that a failed raycast falls back to the last valid ground height).
import fs from 'node:fs';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, sampleAtDistance, progressAt } from '../src/world/track';
import { applyGlbRoadMetrics, GLB_MAPS } from '../src/world/glbMaps';
import { computeGlbRoadMetrics, type GlbRoadSurface } from '../src/world/glbRoad';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';
import { clampVehicleToGround, probeGround, type GroundProbeState } from '../src/vehicle/groundClamp';
import { BODY_ORIGIN_HEIGHT } from '../src/graphics/carModels';

const DT = 1 / 60;
const MAPS = ['harbor_terminal', 'kyoto_track', 'alpine_village_track', 'desert_canyon_run', 'dragon_hoard'];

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

/** Independent downward rays at all four wheel spots; returns the highest hit. */
function groundUnder(world: RAPIER.World, body: RAPIER.RigidBody, wheels: ReadonlyArray<{ x: number; y: number; z: number }>): number | null {
  const p = body.translation();
  const q = body.rotation();
  const f = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  f.y = 0;
  if (f.lengthSq() < 1e-8) f.set(0, 0, 1);
  f.normalize();
  const r = new THREE.Vector3(f.z, 0, -f.x);
  let maxY = -Infinity;
  for (const w of wheels) {
    const hit = world.castRay(
      new RAPIER.Ray(
        { x: p.x + r.x * w.x + f.x * w.z, y: p.y + 5, z: p.z + r.z * w.x + f.z * w.z },
        { x: 0, y: -1, z: 0 },
      ),
      20,
      true,
      undefined,
      undefined,
      undefined,
      body,
    );
    if (hit) maxY = Math.max(maxY, p.y + 5 - hit.timeOfImpact);
  }
  return Number.isFinite(maxY) ? maxY : null;
}

async function main() {
  await RAPIER.init();
  let failures = 0;
  for (const id of MAPS) {
    const def = GLB_MAPS.find((m) => m.id === id);
    if (!def) throw new Error(`missing map ${id}`);
    const road = loadRoad(`assets${def.glb}`, def.roadPattern);
    const track = buildTrackData(id);
    applyGlbRoadMetrics(id, road, computeGlbRoadMetrics(road, track));

    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = DT;
    const surfaces = new SurfaceRegistry();
    addTrackColliders(world, track, surfaces, road);

    const s0 = sampleAtDistance(track, 0);
    const car = new Vehicle(world, { x: s0.pos.x, y: s0.pos.y + 1, z: s0.pos.z, yaw: 0 }, VEHICLE_CONFIG, (h) => surfaces.get(h));
    let state: GroundProbeState = { lastGroundY: s0.pos.y, groundY: s0.pos.y, hit: false };

    let minPenetration = Infinity;
    let clampedCount = 0;
    let drops = 0;
    const stepS = Math.max(40, Math.round(track.length / 10 / 20) * 20);
    for (let s = 0; s < track.length; s += stepS) {
      const sm = sampleAtDistance(track, s);
      const yaw = Math.atan2(sm.tangent.x, sm.tangent.z);
      const ground = (track.roadY?.[sm.index] ?? sm.pos.y);
      // Drop from 3 m above the road with a hard downward speed.
      car.reset(sm.pos.x, ground + 3, sm.pos.z, yaw);
      car.body.setLinvel({ x: 0, y: -25, z: 0 }, true);
      state = { lastGroundY: ground, groundY: ground, hit: false };
      drops++;
      for (let i = 0; i < 90; i++) {
        car.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false });
        world.step();
        if (clampVehicleToGround(world, car.body, car.wheelPositions, surfaces, state, BODY_ORIGIN_HEIGHT)) clampedCount++;
        const p = car.body.translation();
        const g = groundUnder(world, car.body, car.wheelPositions);
        if (g === null) continue;
        const penetration = p.y - BODY_ORIGIN_HEIGHT - g;
        if (penetration < minPenetration) minPenetration = penetration;
      }
    }

    // Fallback: no ground hits must reuse the last valid ground height, not fall.
    state = { lastGroundY: s0.pos.y + 0.4, groundY: s0.pos.y + 0.4, hit: true };
    const dropY = s0.pos.y + 0.4 - 0.05;
    car.reset(s0.pos.x, dropY, s0.pos.z, 0);
    car.body.setLinvel({ x: 0, y: -10, z: 0 }, true);
    clampVehicleToGround(world, car.body, car.wheelPositions, { isGround: () => false }, state, BODY_ORIGIN_HEIGHT);
    const fallbackY = car.body.translation().y;
    const fallbackOk = Math.abs(fallbackY - (s0.pos.y + 0.4 + BODY_ORIGIN_HEIGHT)) < 1e-4;

    const ok = minPenetration >= -0.002 && clampedCount > 0 && fallbackOk;
    if (!ok) failures++;
    console.log(
      `${id.padEnd(22)} drops=${drops} clamps=${clampedCount} minTyreGap=${minPenetration.toFixed(4)}m fallback=${fallbackOk ? 'OK' : 'FAIL'} ${ok ? 'OK' : 'FAIL'}`,
    );
  }
  // Overpass regression: an upper road level above the car must never shadow the ground under it.
  {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const surfaces = new SurfaceRegistry();
    const lower = world.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, -0.5, 0));
    const upper = world.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.5, 20).setTranslation(0, 4.5, 0));
    surfaces.set(lower.handle, 'asphalt');
    surfaces.markGround(lower.handle);
    surfaces.set(upper.handle, 'asphalt');
    surfaces.markGround(upper.handle);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.75, 0));
    const wheels = [{ x: -0.8, y: 0, z: 1.3 }, { x: 0.8, y: 0, z: 1.3 }, { x: -0.8, y: 0, z: -1.3 }, { x: 0.8, y: 0, z: -1.3 }];
    const state: GroundProbeState = { lastGroundY: -10, groundY: -10, hit: false };
    world.step();
    probeGround(world, body, wheels, surfaces, state);
    const ok = Math.abs(state.groundY) < 0.05 && state.hit;
    if (!ok) failures++;
    console.log(`overpass probe: groundY=${state.groundY.toFixed(4)} hit=${state.hit} (expected 0.00) ${ok ? 'OK' : 'FAIL'}`);
  }

  if (failures) throw new Error(`${failures} map(s) failed the ground clamp`);
  console.log('OK: tyres never sink below the GLB road; raycast misses reuse last valid ground');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

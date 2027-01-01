// Regression for checkpoint respawn on every GLB map: after a reset from a high part
// of the circuit to a lower checkpoint the car must sit on the actual road, keep its
// wheels grounded, not get lifted by the stale ground clamp, and drive away cleanly.
import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, roadHeightAt, progressAt } from '../src/world/track';
import { applyGlbRoadMetrics, GLB_MAPS, GLB_MAP_ORDER } from '../src/world/glbMaps';
import { computeGlbRoadMetrics, type GlbRoadSurface } from '../src/world/glbRoad';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';
import { clampVehicleToGround, sampleGroundHeightAt, CHASSIS_FLOOR_MARGIN, type GroundProbeState } from '../src/vehicle/groundClamp';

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

async function main() {
  await RAPIER.init();
  const ids = process.argv.slice(2).length ? process.argv.slice(2) : GLB_MAP_ORDER;
  let failures = 0;
  for (const id of ids) {
    const def = GLB_MAPS.find((m) => m.id === id)!;
    const road = loadRoad(`assets${def.glb}`, def.roadPattern);
    const track = buildTrackData(id);
    applyGlbRoadMetrics(id, road, computeGlbRoadMetrics(road, track));
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = DT;
    const surfaces = new SurfaceRegistry();
    addTrackColliders(world, track, surfaces, road);

    const cp0 = track.checkpoints[0];
    const startY = roadHeightAt(track, cp0.s);
    const car = new Vehicle(world, { x: cp0.pos.x, y: startY + 0.75, z: cp0.pos.z, yaw: 0 }, VEHICLE_CONFIG, (h) => surfaces.get(h));
    const clearance = car.config.chassis.halfHeight + CHASSIS_FLOOR_MARGIN;
    const ground: GroundProbeState = { lastGroundY: startY, groundY: startY, hit: false };
    for (let i = 0; i < 10; i++) {
      car.step(DT, NEUTRAL);
      world.step();
      clampVehicleToGround(world, car.body, car.wheelPositions, surfaces, ground, clearance);
    }

    let worstHover = 0;
    let worstDrift = 0;
    let worstLaunch = 0;
    let driveFail = 0;
    for (const cp of track.checkpoints) {
      const expectedY = roadHeightAt(track, cp.s);
      const groundY = sampleGroundHeightAt(world, car.body, cp.pos.x, cp.pos.z, expectedY, surfaces);
      const yaw = Math.atan2(cp.tangent.x, cp.tangent.z);
      car.reset(cp.pos.x, groundY + 0.75, cp.pos.z, yaw);
      ground.lastGroundY = groundY;
      ground.groundY = groundY;
      ground.hit = true;
      let maxGap = 0;
      for (let i = 0; i < 45; i++) {
        car.step(DT, NEUTRAL);
        world.step();
        clampVehicleToGround(world, car.body, car.wheelPositions, surfaces, ground, clearance);
        const p = car.body.translation();
        const gap = p.y - expectedY;
        if (gap > maxGap) maxGap = gap;
      }
      const p = car.body.translation();
      const drift = Math.hypot(p.x - cp.pos.x, p.z - cp.pos.z);
      worstHover = Math.max(worstHover, maxGap);
      worstDrift = Math.max(worstDrift, drift);
      worstLaunch = Math.max(worstLaunch, Math.max(0, car.body.linvel().y));

      // Drive away from the reset spot: should gain speed and stay on the road.
      let moved = 0;
      for (let i = 0; i < 60; i++) {
        car.step(DT, { throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
        world.step();
        clampVehicleToGround(world, car.body, car.wheelPositions, surfaces, ground, clearance);
        moved = Math.hypot(car.body.translation().x - cp.pos.x, car.body.translation().z - cp.pos.z);
      }
      if (moved < 0.1) driveFail++;
    }
    const ok = worstHover <= 1.4 && worstDrift <= 0.5 && worstLaunch <= 0.3 && driveFail === 0;
    if (!ok) failures++;
    console.log(
      `${id.padEnd(22)} maxHover=${worstHover.toFixed(2)}m drift=${worstDrift.toFixed(2)}m maxVy=${worstLaunch.toFixed(2)} driveFails=${driveFail} ${ok ? 'OK' : 'FAIL'}`,
    );
  }
  if (failures) throw new Error(`${failures} map(s) failed checkpoint respawn`);
  console.log('OK: checkpoint reset lands every car on the road');
}

main().catch((e) => { console.error(e); process.exit(1); });

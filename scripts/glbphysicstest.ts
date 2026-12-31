// Offline physics regression on real GLB roads: loads each GLB's Road mesh, builds the same
// colliders the game uses (GLB road trimesh + measured barrier lines), and slams the car into
// both barriers at NOS speed from many points. Fails on pass-through, launch, or wheel sink.
import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, barrierOffsetAt, progressAt, sampleAtDistance } from '../src/world/track';
import { applyGlbRoadMetrics, GLB_MAPS } from '../src/world/glbMaps';
import { computeGlbRoadMetrics, type GlbRoadSurface } from '../src/world/glbRoad';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';

const DT = 1 / 60;
const SPEED = 68;
const MAPS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['harbor_terminal', 'kyoto_track', 'alpine_village_track', 'desert_canyon_run', 'sunken_dam', 'dragon_hoard'];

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
    const prims = j.meshes[n.mesh].primitives;
    for (const prim of prims) {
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
    const car = new Vehicle(world, { x: s0.pos.x, y: s0.pos.y + 0.75, z: s0.pos.z, yaw: 0 }, VEHICLE_CONFIG, (h) => surfaces.get(h));

    let tests = 0;
    let overshoot = -Infinity;
    let maxAlt = 0;
    let minGap = Infinity;
    const airReported = new Set<string>();
    const stepS = Math.max(40, Math.round(track.length / 12 / 20) * 20);
    for (let s = 0; s < track.length; s += stepS) {
      for (const side of [-1, 1]) {
        tests++;
        const sm = sampleAtDistance(track, s);
        const yaw = Math.atan2(sm.right.x * side, sm.right.z * side);
        car.reset(sm.pos.x, (track.roadY?.[sm.index] ?? sm.pos.y) + 0.75, sm.pos.z, yaw);
        // Let the suspension settle on the road first, like a car already driving on it.
        for (let i = 0; i < 25; i++) {
          car.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false });
          world.step();
        }
        car.body.setLinvel({ x: Math.sin(yaw) * SPEED, y: 0, z: Math.cos(yaw) * SPEED }, true);
        let hint = -1;
        for (let i = 0; i < 150; i++) {
          car.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false });
          world.step();
          const p = car.body.translation();
          const prog = progressAt(track, p.x, p.z, hint);
          hint = prog.index;
          const cur = track.samples[hint];
          const lat = Math.abs((p.x - cur.pos.x) * cur.right.x + (p.z - cur.pos.z) * cur.right.z);
          const over = lat - barrierOffsetAt(track, prog.s);
          if (i > 2 && over > overshoot) overshoot = over;
          // Height above the drivable surface actually under the car (road trimesh raycast).
          const hit = world.castRay(
            new RAPIER.Ray({ x: p.x, y: p.y + 6, z: p.z }, { x: 0, y: -1, z: 0 }),
            20,
            true,
            undefined,
            undefined,
            undefined,
            car.body,
          );
          const groundY = hit ? p.y + 6 - hit.timeOfImpact : cur.pos.y;
          const gap = p.y - groundY;
          if (gap > maxAlt) maxAlt = gap;
          if (gap < minGap) minGap = gap;
          if (gap > 2.5 && !airReported.has(`${s}:${side}`)) {
            airReported.add(`${s}:${side}`);
            console.log(`  airborne s=${s} side=${side} i=${i} gap=${gap.toFixed(2)} sNow=${prog.s.toFixed(0)} lat=${lat.toFixed(1)}`);
          }
        }
      }
    }
    const ok = overshoot <= 0.6 && maxAlt <= 2.5 && minGap >= 0.15;
    if (!ok) failures++;
    console.log(
      `${id.padEnd(22)} tests=${tests} barrierOvershoot=${overshoot.toFixed(2)}m maxAlt=${maxAlt.toFixed(2)}m minBodyGap=${minGap.toFixed(2)}m ${ok ? 'OK' : 'FAIL'}`,
    );
  }
  if (failures) throw new Error(`${failures} GLB map(s) failed barrier containment`);
  console.log('OK: GLB road colliders contain NOS-speed barrier hits without launching');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

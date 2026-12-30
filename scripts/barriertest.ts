import RAPIER from '@dimforge/rapier3d-compat';
import {
  buildTrackData,
  addTrackColliders,
  progressAt,
  barrierOffsetAt,
  sampleAtDistance,
  distanceToShortcut,
} from '../src/world/track';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle } from '../src/vehicle/Vehicle';

await RAPIER.init();
const DT = 1 / 60;
const track = buildTrackData();

function run(startS: number, lateral: number, speed: number, headingOffset: number, seconds: number) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  addTrackColliders(world, track, surfaces);
  const sm = sampleAtDistance(track, startS);
  const x = sm.pos.x + sm.right.x * lateral;
  const z = sm.pos.z + sm.right.z * lateral;
  const yaw = Math.atan2(sm.tangent.x, sm.tangent.z) + headingOffset;
  const car = new Vehicle(world, { x, y: sm.pos.y + 0.75, z, yaw }, undefined, (h) => surfaces.get(h));
  // rotate tangent by headingOffset
  const hx = Math.sin(yaw);
  const hz = Math.cos(yaw);
  car.body.setLinvel({ x: hx * speed, y: 0, z: hz * speed }, true);
  let hint = -1;
  let outsideTime = 0;
  let outAt: string | null = null;
  for (let i = 0; i < seconds * 60; i++) {
    car.step(DT, { throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false });
    world.step();
    const p = car.body.translation();
    const prog = progressAt(track, p.x, p.z, hint);
    hint = prog.index;
    const s0 = track.samples[prog.index];
    const lat = (p.x - s0.pos.x) * s0.right.x + (p.z - s0.pos.z) * s0.right.z;
    const mainOk = Math.abs(lat) <= barrierOffsetAt(track, prog.s) + 1.6;
    const shortcutOk = distanceToShortcut(track, p.x, p.z) <= track.shortcut.halfWidth + 1.6;
    if (mainOk || shortcutOk) outsideTime = 0;
    else {
      outsideTime += DT;
      if (outsideTime > 0.35 && outAt === null) {
        outAt = `t=${(i * DT).toFixed(2)} s=${prog.s.toFixed(0)} lat=${lat.toFixed(1)} dShort=${distanceToShortcut(track, p.x, p.z).toFixed(1)} y=${p.y.toFixed(2)}`;
      }
    }
  }
  return outAt;
}

const headings = [-2.6, -1.9, -1.2, -0.6, 0.6, 1.2, 1.9, 2.6];
let escapes = 0;
let tests = 0;
let firstOut: string | null = null;
for (let s = 0; s < track.length; s += 24) {
  for (const h of headings) {
    tests++;
    const out = run(s, 0, 42, h, 2.4);
    if (out) {
      escapes++;
      if (!firstOut) firstOut = `s=${s} heading=${h} -> ${out}`;
      if (escapes <= 12) console.log(`ESCAPE s=${s} heading=${h}: ${out}`);
    }
  }
}
console.log(`tests=${tests} escapes=${escapes}`, firstOut ? `first: ${firstOut}` : '');

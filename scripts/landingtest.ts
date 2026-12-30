import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders, sampleAtDistance } from '../src/world/track';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';
import { createCarMesh, updateCarVisual } from '../src/graphics/carMesh';

const DT = 1 / 60;
const SPEED = 68;

async function main() {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  const track = buildTrackData();
  addTrackColliders(world, track, surfaces);

  const start = sampleAtDistance(track, 210);
  const yaw = Math.atan2(start.tangent.x, start.tangent.z);
  const car = new Vehicle(world, { x: start.pos.x, y: start.pos.y + 0.7, z: start.pos.z, yaw }, VEHICLE_CONFIG, (h) => surfaces.get(h));
  car.body.setLinvel({ x: start.tangent.x * SPEED, y: 0, z: start.tangent.z * SPEED }, true);

  const visual = createCarMesh('hypercar');
  const bodyPos = new THREE.Vector3();
  const bodyQuat = new THREE.Quaternion();
  const wheelWorld = new THREE.Vector3();
  let airFrames = 0;
  let airRun = 0;
  let maxAirRun = 0;
  let maxAltitude = 0;
  let maxPenetration = 0;
  let crestSpeed = 0;

  for (let i = 0; i < 60 * 5; i++) {
    const p = car.body.translation();
    const f = car.forward;
    const heading = Math.atan2(f.x, f.z);
    const yawErr = Math.atan2(Math.sin(yaw - heading), Math.cos(yaw - heading));
    const steer = Math.max(-1, Math.min(1, -yawErr * 2));
    car.step(DT, { throttle: car.telemetry.speedKmh < SPEED * 3.6 ? 1 : 0, brake: 0, steer, handbrake: false, nitro: false });
    world.step();

    const pos = car.body.translation();
    const q = car.body.rotation();
    bodyPos.set(pos.x, pos.y, pos.z);
    bodyQuat.set(q.x, q.y, q.z, q.w);
    updateCarVisual(visual, car, bodyPos, bodyQuat, false);

    const sNow = 210 + (i + 1) * DT * SPEED;
    if (sNow > 235 && sNow < 315) crestSpeed = Math.max(crestSpeed, car.telemetry.speedKmh);
    const roadY = sampleAtDistance(track, sNow).pos.y;
    maxAltitude = Math.max(maxAltitude, pos.y - roadY);
    if (car.telemetry.airborne) {
      airFrames++;
      airRun++;
      maxAirRun = Math.max(maxAirRun, airRun);
    } else airRun = 0;

    for (let w = 0; w < 4; w++) {
      if (!car.controller.wheelIsInContact(w)) continue;
      const contact = car.controller.wheelContactPoint(w);
      if (!contact) continue;
      wheelWorld.copy(visual.wheels[w].position).applyQuaternion(bodyQuat).add(bodyPos);
      const penetration = contact.y - (wheelWorld.y - VEHICLE_CONFIG.wheels.radius);
      maxPenetration = Math.max(maxPenetration, penetration);
    }
  }

  const maxAirTime = maxAirRun * DT;
  console.log(`[landing] crest speed ${crestSpeed.toFixed(0)} km/h:`);
  console.log(`  airborne frames=${airFrames} maxAirTime=${maxAirTime.toFixed(3)}s maxAltitude=${maxAltitude.toFixed(2)}m`);
  console.log(`  maxWheelPenetration=${Math.max(0, maxPenetration).toFixed(4)}m`);

  if (maxAirTime > 0.1) throw new Error(`Car launched too long over crest: ${maxAirTime.toFixed(3)}s`);
  if (maxPenetration > 0.001) throw new Error(`Wheel sank into road by ${maxPenetration.toFixed(4)}m`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

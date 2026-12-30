import RAPIER from '@dimforge/rapier3d-compat';
import { Vehicle, NEUTRAL_INPUT } from '../vehicle/Vehicle';
import { VEHICLE_CONFIG, type VehicleConfig } from '../vehicle/config';

const DT = 1 / 60;

/**
 * Measures how hard this car really brakes on dry asphalt: accelerate in a straight line on a
 * flat test pad, then apply full brake and derive the average deceleration from the actual
 * physics simulation (v^2 = 2 * a * d). The AI uses this number instead of a magic constant.
 */
export function measureBrakeDecel(config: VehicleConfig = VEHICLE_CONFIG): number {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000).setTranslation(0, -0.5, 0).setFriction(1.0));
  const car = new Vehicle(world, { x: 0, y: 0.75, z: 0, yaw: 0 }, config, () => 'asphalt');

  let steps = 0;
  while (car.telemetry.signedSpeed < 30 && steps < 900) {
    car.step(DT, { ...NEUTRAL_INPUT, throttle: 1 });
    world.step();
    steps++;
  }

  const v0 = car.telemetry.signedSpeed;
  const z0 = car.body.translation().z;
  let t = 0;
  steps = 0;
  while (car.telemetry.signedSpeed > 1 && steps < 900) {
    car.step(DT, { ...NEUTRAL_INPUT, brake: 1 });
    world.step();
    steps++;
    t += DT;
  }
  const v1 = Math.max(0, car.telemetry.signedSpeed);
  const dist = car.body.translation().z - z0;
  world.free();

  if (dist < 0.5) return 0;
  const measured = (v0 * v0 - v1 * v1) / (2 * dist);
  return measured > 0 ? measured : 0;
}

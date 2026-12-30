import { CAR_CONFIG_BY_ID } from '../graphics/glbCars';
import type { VehicleConfig } from '../vehicle/config';

/**
 * Turn a garage car's display stats (0-100) into real physics parameters:
 * top speed, engine force, grip, steering and nitro all scale with the car.
 */
export function vehicleConfigForCar(carId: string, base: VehicleConfig): VehicleConfig {
  const stats = (CAR_CONFIG_BY_ID as Record<string, { stats: { topSpeed: number; accel: number; handling: number; nitro: number } }>)[carId]?.stats ?? {
    topSpeed: 70,
    accel: 70,
    handling: 70,
    nitro: 70,
  };
  const scale = (v: number, lo: number, hi: number) => lo + (v / 100) * (hi - lo);
  const topFactor = scale(stats.topSpeed, 0.68, 1.16);
  const accelFactor = scale(stats.accel, 0.62, 1.32);
  const gripFactor = scale(stats.handling, 0.78, 1.12);
  const steerFactor = scale(stats.handling, 0.86, 1.1);
  const nitroFactor = scale(stats.nitro, 0.5, 1.4);
  const massFactor = scale(stats.accel, 1.1, 0.9);

  return {
    ...base,
    chassis: { ...base.chassis, mass: base.chassis.mass * massFactor },
    engine: {
      ...base.engine,
      topSpeed: base.engine.topSpeed * topFactor,
      maxForce: base.engine.maxForce * accelFactor,
      reverseForce: base.engine.reverseForce * accelFactor,
    },
    grip: { ...base.grip, front: base.grip.front * gripFactor, rear: base.grip.rear * gripFactor },
    steering: {
      ...base.steering,
      maxAngle: base.steering.maxAngle * steerFactor,
      highSpeedAngle: base.steering.highSpeedAngle * steerFactor,
    },
    nitro: {
      ...base.nitro,
      force: base.nitro.force * nitroFactor,
      drainPerSecond: base.nitro.drainPerSecond * scale(stats.nitro, 1.18, 0.78),
    },
    gear: { ...base.gear, topSpeedsKmh: base.gear.topSpeedsKmh.map((v) => v * topFactor) },
  };
}

import RAPIER from '@dimforge/rapier3d-compat';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';

const DT = 1 / 60;

async function main() {
  await RAPIER.init();

  function makeWorld() {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = DT;
    world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0).setFriction(1.0));
    const car = new Vehicle(world, { x: 0, y: 0.72, z: 0 });
    for (let i = 0; i < 45; i++) {
      car.step(DT, NEUTRAL_INPUT);
      world.step();
    }
    return { world, car };
  }

  type Sim = ReturnType<typeof makeWorld>;
  function run(sim: Sim, seconds: number, input: Partial<VehicleInput>, each?: (t: number) => void) {
    const steps = Math.round(seconds / DT);
    for (let i = 0; i < steps; i++) {
      const full: VehicleInput = { ...NEUTRAL_INPUT, ...input };
      sim.car.step(DT, full);
      sim.world.step();
      each?.(i * DT);
    }
  }
  const yawOf = (car: Vehicle) => {
    const q = car.body.rotation();
    return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
  };
  const posOf = (car: Vehicle) => car.body.translation();
  const kmh = (car: Vehicle) => car.telemetry.speedKmh;

  // 1. Sign convention check: steer right (+1) should turn heading toward +x (for +Z forward, yaw decreases... just report)
  {
    const sim = makeWorld();
    run(sim, 3, { throttle: 1 });
    const p0 = posOf(sim.car);
    run(sim, 1.2, { throttle: 1, steer: 1 });
    const p1 = posOf(sim.car);
    console.log(`[steer +1 @ ~${kmh(sim.car).toFixed(0)} km/h] dx=${(p1.x - p0.x).toFixed(2)} dz=${(p1.z - p0.z).toFixed(2)} yaw=${(yawOf(sim.car) * 57.3).toFixed(1)}deg`);
  }

  // 2. Acceleration & top speed
  {
    const sim = makeWorld();
    const marks: Record<string, number> = {};
    let t100 = -1;
    let t200 = -1;
    let peak = 0;
    run(sim, 40, { throttle: 1 }, (t) => {
      const v = kmh(sim.car);
      if (t100 < 0 && v >= 100) t100 = t;
      if (t200 < 0 && v >= 200) t200 = t;
      peak = Math.max(peak, v);
      for (const s of [1, 2, 3, 5, 8, 12, 20]) if (!(s in marks) && t >= s) marks[s] = v;
    });
    console.log(`[accel] 0-100=${t100.toFixed(2)}s 0-200=${t200.toFixed(2)}s top=${peak.toFixed(1)} km/h v@1,2,3,5,8,12,20=${[1, 2, 3, 5, 8, 12, 20].map((s) => marks[s].toFixed(0)).join(',')}`);
  }

  // 3. Braking 100 -> 0
  {
    const sim = makeWorld();
    run(sim, 6, { throttle: 1 });
    const v0 = kmh(sim.car);
    const p0 = posOf(sim.car);
    run(sim, 1.6, { brake: 1 });
    const p1 = posOf(sim.car);
    console.log(`[brake] from ${v0.toFixed(0)} km/h -> ${kmh(sim.car).toFixed(0)} km/h in 1.6s, dist=${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(1)}m`);
  }

  // 4. Steady cornering at speed (steer full for 2s) - check roll & grip
  {
    const sim = makeWorld();
    run(sim, 3.5, { throttle: 1 });
    const v0 = kmh(sim.car);
    const yaw0 = yawOf(sim.car);
    let maxYawRate = 0;
    let minUpY = 1;
    run(sim, 1.5, { throttle: 1, steer: 1 }, () => {
      minUpY = Math.min(minUpY, sim.car.up.y);
    });
    const yawRate = Math.abs(yawOf(sim.car) - yaw0) / 1.5;
    console.log(`[corner] entry ${v0.toFixed(0)} km/h -> exit ${kmh(sim.car).toFixed(0)} km/h, yawRate=${(yawRate * 57.3).toFixed(0)} deg/s, minUpY=${minUpY.toFixed(3)}`);
  }

  // 5. Handbrake drift test
  {
    const sim = makeWorld();
    run(sim, 4.2, { throttle: 1 });
    console.log(`[drift] entry ${kmh(sim.car).toFixed(0)} km/h`);
    const log = (label: string) =>
      console.log(`  ${label}: v=${kmh(sim.car).toFixed(0)} slip=${(sim.car.telemetry.slipAngle * 57.3).toFixed(0)}deg yawRate=${(sim.car.body.angvel().y * 57.3).toFixed(0)}deg/s yaw=${(yawOf(sim.car) * 57.3).toFixed(0)}`);
    run(sim, 0.35, { throttle: 1, steer: 1, handbrake: true });
    log('hb 0.35s');
    run(sim, 0.7, { throttle: 1, steer: 0.55 });
    log('hold 0.7s');
    run(sim, 0.5, { throttle: 1, steer: -0.6 });
    log('counter 0.5s');
    run(sim, 0.8, { throttle: 1 });
    log('straight 0.8s');
    console.log(`  upY=${sim.car.up.y.toFixed(2)}`);
  }

  // 6. High speed lane change stability
  {
    const sim = makeWorld();
    run(sim, 8, { throttle: 1 });
    console.log(`[stability] at ${kmh(sim.car).toFixed(0)} km/h`);
    let minUp = 1;
    run(sim, 0.5, { throttle: 1, steer: 1 }, () => (minUp = Math.min(minUp, sim.car.up.y)));
    run(sim, 0.5, { throttle: 1, steer: -1 }, () => (minUp = Math.min(minUp, sim.car.up.y)));
    run(sim, 1, { throttle: 1 }, () => (minUp = Math.min(minUp, sim.car.up.y)));
    console.log(`  after flick: v=${kmh(sim.car).toFixed(0)} minUp=${minUp.toFixed(3)} slip=${(sim.car.telemetry.slipAngle * 57.3).toFixed(1)} yawRate=${(sim.car.body.angvel().y * 57.3).toFixed(0)}`);
  }

  // 7. Reverse & nitro
  {
    const sim = makeWorld();
    run(sim, 2.5, { brake: 1 });
    const p = posOf(sim.car);
    console.log(`[reverse] 2.5s: v=${kmh(sim.car).toFixed(0)} km/h z=${p.z.toFixed(1)} gear=${sim.car.telemetry.gear}`);
    const sim2 = makeWorld();
    run(sim2, 5, { throttle: 1 });
    const vBefore = kmh(sim2.car);
    run(sim2, 2.5, { throttle: 1, nitro: true });
    console.log(`[nitro] ${vBefore.toFixed(0)} -> ${kmh(sim2.car).toFixed(0)} km/h, meter=${sim2.car.nitro.toFixed(2)}`);
    const sim3 = makeWorld();
    run(sim3, 4.2, { throttle: 1 });
    const n0 = sim3.car.nitro;
    run(sim3, 0.35, { throttle: 1, steer: 1, handbrake: true });
    run(sim3, 0.6, { throttle: 1, steer: 0.55 });
    console.log(`[nitro fill by drift] ${n0.toFixed(2)} -> ${sim3.car.nitro.toFixed(2)}`);
  }

  console.log(`config topSpeedsKmh=${VEHICLE_CONFIG.gear.topSpeedsKmh.join('/')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import RAPIER from '@dimforge/rapier3d-compat';
import { Vehicle, NEUTRAL_INPUT } from '../src/vehicle/Vehicle';
import { SurfaceRegistry, SURFACES, SURFACE_ORDER, type SurfaceKind, type SurfaceChangeEvent } from '../src/world/surfaces';

const DT = 1 / 60;

type Registry = SurfaceRegistry;

function makeFlatWorld(kind: SurfaceKind | 'split') {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const registry = new SurfaceRegistry();
  if (kind === 'split') {
    // x < 0: asphalt (car's right side), x >= 0: grass (car's left side)
    const left = world.createCollider(RAPIER.ColliderDesc.cuboid(1000, 1, 1000).setTranslation(-1000, -1, 0).setFriction(1));
    const right = world.createCollider(RAPIER.ColliderDesc.cuboid(1000, 1, 1000).setTranslation(1000, -1, 0).setFriction(1));
    registry.set(left.handle, 'asphalt');
    registry.set(right.handle, 'grass');
  } else {
    const ground = world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(1));
    registry.set(ground.handle, kind);
  }
  const car = new Vehicle(world, { x: 0, y: 0.72, z: 0 }, undefined, (h) => registry.get(h));
  const events: SurfaceChangeEvent[] = [];
  car.addSurfaceListener((e) => events.push(e));
  for (let i = 0; i < 45; i++) {
    car.step(DT, NEUTRAL_INPUT);
    world.step();
  }
  return { world, car, events, registry };
}

type Sim = ReturnType<typeof makeFlatWorld>;

function step(sim: Sim, n: number, input: Partial<Parameters<Vehicle['step']>[1]> = {}, onStep?: (i: number) => void) {
  for (let i = 0; i < n; i++) {
    sim.car.step(DT, { ...NEUTRAL_INPUT, ...input });
    sim.world.step();
    onStep?.(i);
  }
}

async function main() {
  await RAPIER.init();

  // sanity: surfaces table
  console.log('SURFACES:', SURFACE_ORDER.map((k) => `${SURFACES[k].label} grip=${SURFACES[k].grip} rolling=${SURFACES[k].rolling} shake=${SURFACES[k].shake}`).join(' | '));

  console.log('\nsurface   | 0-100 km/h | brake 100->0 dist | brake time | speed after 12s throttle');
  for (const kind of SURFACE_ORDER) {
    const sim = makeFlatWorld(kind);
    const { car } = sim;

    // acceleration to 100 km/h (or 20 s max)
    let t = 0;
    let t100: number | null = null;
    while (t < 20 && t100 === null) {
      step(sim, 1, { throttle: 1 });
      t += DT;
      if (car.telemetry.speedKmh >= 100) t100 = t;
    }
    const vAtBrake = car.telemetry.speedKmh;
    const p0 = car.body.translation();
    // brake to a stop or 12 s
    let bt = 0;
    while (bt < 12 && car.telemetry.speedKmh > 0.8) {
      step(sim, 1, { brake: 1 });
      bt += DT;
    }
    const p1 = car.body.translation();
    const dist = Math.hypot(p1.x - p0.x, p1.z - p0.z);

    // top speed after 12 s of full throttle from rest
    const sim2 = makeFlatWorld(kind);
    step(sim2, Math.round(12 / DT), { throttle: 1 });
    const v12 = sim2.car.telemetry.speedKmh;

    console.log(
      `${SURFACES[kind].label.padEnd(9)} | ${t100 !== null ? `${t100.toFixed(2)}s`.padEnd(10) : `>20s (v=${vAtBrake.toFixed(0)})`.padEnd(10)} | ${dist.toFixed(1).padStart(2)} m (from ${vAtBrake.toFixed(0)} km/h) | ${bt.toFixed(2)}s | ${v12.toFixed(0)} km/h`,
    );
  }

  // coasting deceleration from 100 km/h (no throttle, no brake)
  console.log('\ncoasting from 100 km/h for 3 s (no throttle/brake):');
  for (const kind of SURFACE_ORDER) {
    const sim = makeFlatWorld(kind);
    let t = 0;
    while (t < 20 && sim.car.telemetry.speedKmh < 100) {
      step(sim, 1, { throttle: 1 });
      t += DT;
    }
    const v0 = sim.car.telemetry.speedKmh;
    step(sim, Math.round(3 / DT), {});
    console.log(`  ${SURFACES[kind].label.padEnd(9)} ${v0.toFixed(0)} -> ${sim.car.telemetry.speedKmh.toFixed(0)} km/h in 3 s`);
  }

  // split surface: left wheels grass, right wheels asphalt while driving straight
  {
    const sim = makeFlatWorld('split');
    const { car } = sim;
    let maxUpDev = 1;
    let maxYaw = 0;
    let sawMixed = false;
    const t0 = performance.now();
    for (let i = 0; i < Math.round(4 / DT); i++) {
      car.step(DT, { ...NEUTRAL_INPUT, throttle: 1 });
      sim.world.step();
      const s = car.telemetry.surfaces;
      if (s[0] === 'asphalt' && s[1] === 'grass' && s[2] === 'asphalt' && s[3] === 'grass') sawMixed = true;
      maxUpDev = Math.min(maxUpDev, car.up.y);
      maxYaw = Math.max(maxYaw, Math.abs(car.body.angvel().y));
    }
    const p = car.body.translation();
    console.log(`\nsplit (grass left, asphalt right): sawEachWheelOnItsSurface=${sawMixed}, yawRate<=${(maxYaw * 57.3).toFixed(0)} deg/s, minUp=${maxUpDev.toFixed(3)}, v=${car.telemetry.speedKmh.toFixed(0)} km/h, pos=(${p.x.toFixed(1)}, ${p.z.toFixed(1)}), grips=[${car.telemetry.surfaceGrips.map((g) => g.toFixed(2)).join(', ')}], surfaces=[${car.telemetry.surfaces.join(', ')}]`);
    console.log(`surface change events: ${sim.events.length}`);
    void t0;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

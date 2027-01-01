// Offline verification of the map hazard system:
//  - per-map hazard table parsed from configs,
//  - slippery zones override wheel grip (player and AI use the same vehicle),
//  - barrels/logs are solid dynamic bodies that slow the car and get knocked,
//  - ramps launch the car airborne.
import RAPIER from '@dimforge/rapier3d-compat';
import { buildTrackData, addTrackColliders } from '../src/world/track';
import { GLB_MAPS, registerGlbHazardMeshes } from '../src/world/glbMaps';
import { SurfaceRegistry } from '../src/world/surfaces';
import { Vehicle } from '../src/vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../src/vehicle/config';
import { HazardManager } from '../src/world/hazardPhysics';
import { extractConfigHazards, hazardSummary, hazardsFromGlbMeshes, insideHazard } from '../src/world/hazards';

const DT = 1 / 60;
const NEUTRAL = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };

async function initWorld(mapId: string) {
  const track = buildTrackData(mapId);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const surfaces = new SurfaceRegistry();
  addTrackColliders(world, track, surfaces);
  const hazards = new HazardManager(world, track.hazards, null);
  return { track, world, surfaces, hazards };
}

function makeCar(world: RAPIER.World, surfaces: SurfaceRegistry, x: number, y: number, z: number, yaw: number) {
  return new Vehicle(world, { x, y, z, yaw }, VEHICLE_CONFIG, (h) => surfaces.get(h));
}

async function main() {
  await RAPIER.init();
  const fails: string[] = [];
  const check = (name: string, ok: boolean, detail: string) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
    if (!ok) fails.push(`${name}: ${detail}`);
  };

  // --- Per-map hazard table ------------------------------------------------
  console.log('\n=== Per-map hazards (config) ===');
  for (const def of GLB_MAPS) {
    const hs = extractConfigHazards(def.config, def.id);
    const rows = hazardSummary(hs);
    const line = rows.length
      ? rows.map((r) => `${r.type} x${r.count} [${r.kind}]`).join(', ')
      : '— none in config';
    console.log(`${def.id.padEnd(22)} ${line}`);
  }

  // --- Slippery zone: grip override on every map that has one ------------
  console.log('\n=== Slippery zone grip override ===');
  for (const def of GLB_MAPS) {
    const hs = extractConfigHazards(def.config, def.id);
    const slip = hs.find((h) => h.kind === 'slippery');
    if (!slip) continue;
    const { world, surfaces, hazards } = await initWorld(def.id);
    const car = makeCar(world, surfaces, slip.x, slip.y + 0.8, slip.z, 0);
    for (let i = 0; i < 10; i++) {
      hazards.applyZones(car, 1, DT);
      car.step(DT, NEUTRAL);
      world.step();
    }
    const g = car.telemetry.hazardGrip;
    check(`${def.id} / ${slip.type}`, g < 0.95, `hazardGrip=${g.toFixed(2)} drag=${car.telemetry.hazardDrag.toFixed(2)}`);
  }

  // --- GLB-detected hazards: merged with config and usable footprints -----
  console.log('');
  console.log('=== GLB hazard registration ===');
  {
    const glbRamp = hazardsFromGlbMeshes([{ name: 'Ramp_1', x: 10, y: 2, z: 20, sizeX: 5, sizeY: 1.2, sizeZ: 7 }])[0];
    check('GLB ramp footprint triggers', insideHazard(glbRamp, 10.5, 20.5), `fx=${glbRamp.fx} radius=${glbRamp.radius}`);
    const quarryTrack = buildTrackData('quarry_labyrinth');
    const before = quarryTrack.hazards.length;
    registerGlbHazardMeshes('quarry_labyrinth', [
      { name: 'Detail_oil_0', x: 153.38, y: -9.17, z: -327.66, sizeX: 4, sizeY: 0.1, sizeZ: 4 },
      { name: 'INST_barrel_5_205', x: 200, y: -16, z: -512, sizeX: 1, sizeY: 1.1, sizeZ: 1 },
      { name: 'Detail2_oil_-2', x: 260, y: -15, z: -512, sizeX: 4, sizeY: 0.1, sizeZ: 4 },
    ]);
    const after = buildTrackData('quarry_labyrinth');
    const barrel = after.hazards.find((h) => h.node === 'INST_barrel_5_205');
    const oil = after.hazards.find((h) => h.node === 'Detail2_oil_-2');
    check(
      'quarry merges GLB hazards without duplicating config',
      !!barrel && barrel.kind === 'solid' && !!oil && oil.kind === 'slippery' && after.hazards.filter((h) => Math.abs(h.x - 153.38) < 0.01 && Math.abs(h.z + 327.66) < 0.01).length === 1,
      `hazards ${before} -> ${after.hazards.length}, barrel=${!!barrel}, oil=${!!oil}`,
    );
  }

  // --- Pantai: barrel collision -------------------------------------------
  console.log('\n=== Pantai barrel collision ===');
  {
    const { world, surfaces, hazards, track } = await initWorld('map-pantai-lengkap');
    const barrel = track.hazards.find((h) => h.type === 'barrel')!;
    const f = { x: barrel.fx ?? 0, z: barrel.fz ?? 1 };
    const yaw = Math.atan2(f.x, f.z);
    const startX = barrel.x - f.x * 9;
    const startZ = barrel.z - f.z * 9;
    const car = makeCar(world, surfaces, startX, barrel.y + 0.85, startZ, yaw);
    // settle briefly
    for (let i = 0; i < 20; i++) {
      car.step(DT, NEUTRAL);
      world.step();
    }
    const before = hazards.solidStates().find((s) => s.type === 'barrel')!;
    car.body.setLinvel({ x: f.x * 16, y: 0, z: f.z * 16 }, true);
    let minSpeed = Infinity;
    let maxSpeedBeforeHit = 16;
    let maxDisp = 0;
    for (let i = 0; i < 90; i++) {
      hazards.applyZones(car, 1, DT);
      car.step(DT, { ...NEUTRAL, throttle: 0 });
      world.step();
      hazards.syncVisuals();
      const v = car.body.linvel();
      const sp = Math.hypot(v.x, v.z);
      if (i > 2) {
        minSpeed = Math.min(minSpeed, sp);
        maxSpeedBeforeHit = Math.max(maxSpeedBeforeHit, sp);
      }
      const st = hazards.solidStates().find((s) => s.type === 'barrel')!;
      maxDisp = Math.max(maxDisp, Math.hypot(st.x - before.x, st.z - before.z));
    }
    const finalV = car.body.linvel();
    const finalSp = Math.hypot(finalV.x, finalV.z);
    check(
      'pantai barrel solid + knockable',
      finalSp < 15.5 && maxDisp > 0.3,
      `car speed 16→min ${minSpeed.toFixed(1)}/final ${finalSp.toFixed(1)} m/s, barrel moved ${maxDisp.toFixed(2)} m`,
    );
  }

  // --- Pantai: jump ramp ---------------------------------------------------
  console.log('\n=== Pantai jump ramp ===');
  {
    const { world, surfaces, hazards, track } = await initWorld('map-pantai-lengkap');
    const ramp = track.hazards.find((h) => h.kind === 'ramp')!;
    const f = { x: ramp.fx ?? 0, z: ramp.fz ?? 1 };
    const yaw = Math.atan2(f.x, f.z);
    const car = makeCar(world, surfaces, ramp.x - f.x * 18, ramp.y + 0.85, ramp.z - f.z * 18, yaw);
    for (let i = 0; i < 25; i++) {
      car.step(DT, NEUTRAL);
      world.step();
    }
    car.body.setLinvel({ x: f.x * 20, y: 0, z: f.z * 20 }, true);
    let maxAbove = 0;
    let maxVy = 0;
    let launched = 0;
    let landY = 0;
    for (let i = 0; i < 150; i++) {
      hazards.applyZones(car, 1, DT);
      car.step(DT, NEUTRAL);
      world.step();
      launched += hazards.updateRamps([{ vehicle: car }], 1 + i * DT);
      const p = car.body.translation();
      const v = car.body.linvel();
      maxAbove = Math.max(maxAbove, p.y - (ramp.y + 0.85));
      maxVy = Math.max(maxVy, v.y);
      if (i === 149) landY = p.y;
    }
    check(
      `pantai ramp ${ramp.id}`,
      maxAbove > 1.5 && maxVy > 3 && launched > 0,
      `launches=${launched}, max height +${maxAbove.toFixed(2)} m, max vy=${maxVy.toFixed(2)} m/s, landed y=${landY.toFixed(2)}`,
    );
  }

  console.log(fails.length ? `\n${fails.length} FAILURE(S)` : '\nALL HAZARD CHECKS PASSED');
  if (fails.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

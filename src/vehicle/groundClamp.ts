import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { SurfaceRegistry } from '../world/surfaces';

export interface GroundProbeState {
  /** Last ground height confirmed by a real road/ground raycast. */
  lastGroundY: number;
  /** Latest probed ground height (or the last valid one when all rays miss). */
  groundY: number;
  hit: boolean;
}

/** Small safety gap between the chassis bottom and the road for the hard floor clamp. */
export const CHASSIS_FLOOR_MARGIN = 0.04;

/** Bumper-height ceiling (tyre clearance 0.72 + 0.10) when a car is pressed against another car. */
const CLIMB_CAP_ABOVE_GROUND = 0.82;

const _quat = new THREE.Quaternion();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

/**
 * Probe the road/terrain directly under all four wheel positions. Only colliders
 * registered as ground are considered, so bodies, barriers and props can never lift
 * or block the probe.
 */
export function probeGround(
  world: RAPIER.World,
  body: RAPIER.RigidBody,
  wheelPositions: ReadonlyArray<{ x: number; y: number; z: number }>,
  surfaces: Pick<SurfaceRegistry, 'isGround'>,
  state: GroundProbeState,
): GroundProbeState {
  const p = body.translation();
  const q = body.rotation();
  _forward.set(0, 0, 1).applyQuaternion(_quat.set(q.x, q.y, q.z, q.w));
  _forward.y = 0;
  if (_forward.lengthSq() < 1e-8) _forward.set(0, 0, 1);
  _forward.normalize();
  _right.set(_forward.z, 0, -_forward.x);

  let maxGroundY = -Infinity;
  for (const wheel of wheelPositions) {
    _ray.origin.x = p.x + _right.x * wheel.x + _forward.x * wheel.z;
    // Start just above the chassis, never 5 m up: a nearby overpass/bridge level above
    // the car must not shadow the actual road underneath it.
    _ray.origin.y = p.y + 0.35;
    _ray.origin.z = p.z + _right.z * wheel.x + _forward.z * wheel.z;
    _ray.dir.x = 0;
    _ray.dir.y = -1;
    _ray.dir.z = 0;
    const hit = world.castRay(
      _ray,
      30,
      true,
      undefined,
      undefined,
      undefined,
      body,
      (collider) => surfaces.isGround(collider.handle),
    );
    if (!hit) continue;
    const hitY = _ray.origin.y - hit.timeOfImpact;
    // Ground above the chassis is an overpass, tunnel roof or the flat terrain slab that
    // sits above a sunken road (quarry), never the surface the wheels stand on.
    if (hitY > p.y + 0.5) continue;
    // A seam/hole that only reaches the far terrain plane is a miss, not ground. Judge
    // that against the car's current height, not the last cached ground: after a
    // teleport/reset to a lower checkpoint the cached height is stale and would make
    // every real road hit look like a miss, leaving the floor clamp at the old height.
    if (hitY < p.y - 6) continue;
    if (hitY > maxGroundY) maxGroundY = hitY;
  }

  if (Number.isFinite(maxGroundY)) {
    state.groundY = maxGroundY;
    state.lastGroundY = maxGroundY;
    state.hit = true;
  } else {
    state.groundY = state.lastGroundY;
    state.hit = false;
  }
  return state;
}

/**
 * Sample the drivable surface height at (x, z) near the expected road height (e.g. a
 * checkpoint's roadY). The ray starts just above the expected height and only accepts
 * a ground hit within 2.5 m of it, so a tunnel roof, an overpass above or the far
 * terrain plane can never be chosen instead of the checkpoint's road.
 */
export function sampleGroundHeightAt(
  world: RAPIER.World,
  body: RAPIER.RigidBody | null,
  x: number,
  z: number,
  expectedY: number,
  surfaces: Pick<SurfaceRegistry, 'isGround'>,
): number {
  const originY = expectedY + 1.5;
  _ray.origin.x = x;
  _ray.origin.y = originY;
  _ray.origin.z = z;
  _ray.dir.x = 0;
  _ray.dir.y = -1;
  _ray.dir.z = 0;
  const hit = world.castRay(
    _ray,
    4.5,
    true,
    undefined,
    undefined,
    undefined,
    body ?? undefined,
    (collider) => surfaces.isGround(collider.handle),
  );
  if (!hit) return expectedY;
  const hitY = originY - hit.timeOfImpact;
  // The road can sit a little above the expected height (banked/crest), but a ground
  // surface well above it is an overpass or the flat terrain slab over a sunken road.
  return hitY >= expectedY - 2.5 && hitY <= expectedY + 0.75 ? hitY : expectedY;
}

/**
 * Keep the chassis above the highest ground point under its wheels. The body origin
 * sits `clearance` metres above the bottom of the tyres, so the hard floor is
 * groundY + clearance. When the car is already above it, nothing changes; when it
 * penetrates (hard landing, crest, missing seam), it snaps up and drops downward
 * velocity immediately instead of easing through the surface.
 */
export function clampVehicleToGround(
  world: RAPIER.World,
  body: RAPIER.RigidBody,
  wheelPositions: ReadonlyArray<{ x: number; y: number; z: number }>,
  surfaces: Pick<SurfaceRegistry, 'isGround'>,
  state: GroundProbeState,
  clearance: number,
): boolean {
  probeGround(world, body, wheelPositions, surfaces, state);
  const p = body.translation();
  const floorY = state.groundY + clearance;
  if (p.y > floorY) return false;
  // A huge upward jump means the probe found the wrong surface; never teleport the car up.
  if (floorY - p.y > 1.0) return false;
  body.setTranslation({ x: p.x, y: floorY, z: p.z }, true);
  const lv = body.linvel();
  if (lv.y < 0) body.setLinvel({ x: lv.x, y: 0, z: lv.z }, true);
  return true;
}


/**
 * Cars must bump each other bumper-to-bumper instead of riding up and over. A box-box
 * contact between a pitched chassis and another car can impart an upward kick, so when
 * a car touches another car its upward speed is capped and its body stays at bumper
 * height above the road.
 */
export function preventVehicleClimb(
  world: RAPIER.World,
  entries: ReadonlyArray<{ body: RAPIER.RigidBody; collider: RAPIER.Collider; ground: GroundProbeState }>,
): void {
  if (entries.length < 2) return;
  const handles = new Set(entries.map((e) => e.collider.handle));
  for (const e of entries) {
    let touchingCar = false;
    world.contactPairsWith(e.collider, (other) => {
      if (handles.has(other.handle)) touchingCar = true;
    });
    if (!touchingCar) continue;
    const v = e.body.linvel();
    if (v.y > 0.4) e.body.setLinvel({ x: v.x, y: 0.4, z: v.z }, true);
    if (!e.ground.hit) continue;
    const capY = e.ground.groundY + CLIMB_CAP_ABOVE_GROUND;
    const p = e.body.translation();
    if (p.y > capY) e.body.setTranslation({ x: p.x, y: capY, z: p.z }, true);
  }
}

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
    _ray.origin.y = p.y + 5.0;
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
    // A seam/hole that only reaches the far terrain plane is a miss, not ground.
    if (hitY < state.lastGroundY - 3) continue;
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
  body.setTranslation({ x: p.x, y: floorY, z: p.z }, true);
  const lv = body.linvel();
  if (lv.y < 0) body.setLinvel({ x: lv.x, y: 0, z: lv.z }, true);
  return true;
}

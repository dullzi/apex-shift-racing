import * as THREE from 'three';
import type { Vehicle } from '../vehicle/Vehicle';
import { buildCarModel, BODY_ORIGIN_HEIGHT, CAR_MODELS, type CarType } from './carModels';

export interface CarVisual {
  id: string;
  /** Legacy procedural model type (only set by createCarMesh). */
  type?: CarType;
  group: THREE.Group;
  wheels: THREE.Group[];
  brakeLightMat: THREE.MeshStandardMaterial;
  headLightMat: THREE.MeshStandardMaterial;
  headlight: THREE.SpotLight;
  underglow: THREE.PointLight;
  /** Exhaust tip positions in car-local (physics body) coordinates. */
  exhausts: THREE.Vector3[];
  /** Meshes share geometry/materials with a cached template, so they must not be disposed. */
  sharedResources?: boolean;
  carCacheId?: string;
  /** GLB cars keep their modelled wheels as pivots inside the model, in FL, FR, RL, RR order. */
  glbWheels?: GlbWheelPivot[];
  /** Procedural stand-in shown only if the real GLB model fails to load. */
  placeholder?: boolean;
  /** Set when a placeholder is deliberately revealed as the last-resort fallback. */
  fallback?: boolean;
}

export interface GlbWheelPivot {
  node: THREE.Object3D;
  base: THREE.Quaternion;
  front: boolean;
  /** Visual rolling radius after normalization (metres) for speed-matched spin. */
  radius: number;
}

export function createCarMesh(type: CarType = 'hypercar', paintColor?: number): CarVisual {
  const group = new THREE.Group();
  group.visible = false;
  const model = buildCarModel(type, paintColor);
  group.add(model.body);
  for (const w of model.wheels) group.add(w);
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
  });

  // Headlight beam (spotlights the road ahead)
  const headlight = new THREE.SpotLight(0xcfe6ff, 120, 70, 0.42, 0.7, 1.5);
  headlight.position.set(0, 0.02, 1.95);
  headlight.target.position.set(0, -1.1, 22);
  group.add(headlight);
  group.add(headlight.target);

  // Neon underglow (light only)
  const underglow = new THREE.PointLight(0x4a8cff, 2.0, 6, 2);
  underglow.position.set(0, -0.3, 0);
  group.add(underglow);

  return {
    id: type,
    type,
    group,
    wheels: model.wheels,
    brakeLightMat: model.brakeLightMat,
    headLightMat: model.headLightMat,
    headlight,
    underglow,
    exhausts: model.exhausts,
    placeholder: true,
  };
}

/** Physics wheel anchors (car-local): x ±0.84, z ±1.32, rest centre 0.36 m above the ground. */
const WHEEL_X = 0.84;
const WHEEL_Z = 1.32;
const WHEEL_REST_Y = 0.36 - BODY_ORIGIN_HEIGHT;
const _qSteer = new THREE.Quaternion();
const _qSpin = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
const _up = new THREE.Vector3(0, 1, 0);
const _wheelPos = new THREE.Vector3();
const _wheelWorld = new THREE.Vector3();
const _down = new THREE.Vector3();
const _upVec = new THREE.Vector3();

export function updateCarVisual(
  visual: CarVisual,
  vehicle: Vehicle,
  bodyPos: THREE.Vector3,
  bodyQuat: THREE.Quaternion,
  braking: boolean,
) {
  visual.group.position.copy(bodyPos);
  visual.group.quaternion.copy(bodyQuat);
  _qInv.copy(bodyQuat).invert();

  _upVec.set(0, 1, 0).applyQuaternion(bodyQuat);
  _down.copy(_upVec).multiplyScalar(-1);

  if (visual.glbWheels?.length) {
    for (let i = 0; i < visual.glbWheels.length; i++) {
      const w = visual.glbWheels[i];
      // Keep the visual steering lock inside the wheel arch so tyres never clip the fender.
      const steer = w.front ? Math.max(-0.32, Math.min(0.32, vehicle.steerAngle)) : 0;
      _qSteer.setFromAxisAngle(_up, steer);
      const radius = w.radius > 0 ? w.radius : vehicle.config.wheels.radius;
      _qSpin.setFromAxisAngle(_xAxis, vehicle.wheelSpin[i] * (vehicle.config.wheels.radius / radius));
      w.node.quaternion.copy(w.base).multiply(_qSteer).multiply(_qSpin);
    }
  }

  const ctrl = vehicle.controller;
  for (let i = 0; i < Math.min(4, visual.wheels.length); i++) {
    const hard = ctrl.wheelHardPoint(i);
    const len = ctrl.wheelSuspensionLength(i) ?? 0.3;
    if (hard) {
      // World-space wheel centre from the suspension raycast, converted to car-local space.
      _wheelWorld.set(hard.x, hard.y, hard.z).addScaledVector(_down, len);
      // On contact, never let the tyre bottom dip below the road surface.
      const contact = ctrl.wheelContactPoint(i);
      if (contact) {
        const radius = vehicle.config.wheels.radius;
        _wheelWorld.y = Math.max(_wheelWorld.y, contact.y + radius);
      }
      _wheelPos.copy(_wheelWorld).sub(bodyPos).applyQuaternion(_qInv);
    } else {
      // Fallback: the wheel's rest position so a missed ray never drops it inside the body.
      _wheelPos.set(i % 2 === 0 ? -WHEEL_X : WHEEL_X, WHEEL_REST_Y, i < 2 ? WHEEL_Z : -WHEEL_Z);
    }
    _qSteer.setFromAxisAngle(_up, i < 2 ? vehicle.steerAngle : 0);
    _qSpin.setFromAxisAngle(_xAxis, vehicle.wheelSpin[i]);
    const w = visual.wheels[i];
    w.position.copy(_wheelPos);
    // The group already carries the body rotation, so the wheel only adds steer * spin.
    w.quaternion.copy(_qSteer).multiply(_qSpin);
  }

  visual.brakeLightMat.emissiveIntensity = braking ? 4.2 : 1.1;
  visual.headLightMat.emissiveIntensity = 1.9 + (vehicle.telemetry.nitroActive ? 0.8 : 0);
}

export function disposeCarMesh(visual: CarVisual) {
  if (visual.sharedResources) return;
  visual.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[];
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
  });
}

export function carLabel(type: CarType): string {
  return CAR_MODELS[type].label;
}

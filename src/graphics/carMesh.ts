import * as THREE from 'three';
import type { Vehicle } from '../vehicle/Vehicle';
import { buildCarModel, BODY_ORIGIN_HEIGHT, CAR_MODELS, type CarType } from './carModels';
import { cloneGlbCar, GLB_CARS, loadGlbCar } from './glbCars';

export interface CarVisual {
  type: CarType;
  group: THREE.Group;
  wheels: THREE.Group[];
  brakeLightMat: THREE.MeshStandardMaterial;
  headLightMat: THREE.MeshStandardMaterial;
  headlight: THREE.SpotLight;
  underglow: THREE.PointLight;
  /** Exhaust tip positions in car-local (physics body) coordinates. */
  exhausts: THREE.Vector3[];
  disposed?: boolean;
}

export function createCarMesh(type: CarType = 'hypercar', paintColor?: number): CarVisual {
  const group = new THREE.Group();
  const model = buildCarModel(type, paintColor);
  group.add(model.body);
  for (const w of model.wheels) group.add(w);

  // Headlight beam (spotlights the road ahead)
  const headlight = new THREE.SpotLight(0xcfe6ff, 220, 70, 0.42, 0.65, 1.5);
  headlight.position.set(0, 0.02, 1.95);
  headlight.target.position.set(0, -1.1, 22);
  group.add(headlight);
  group.add(headlight.target);

  // Neon underglow (light only)
  const underglow = new THREE.PointLight(0x4a8cff, 3.5, 6, 2);
  underglow.position.set(0, -0.3, 0);
  group.add(underglow);

  const visual: CarVisual = {
    type,
    group,
    wheels: model.wheels,
    brakeLightMat: model.brakeLightMat,
    headLightMat: model.headLightMat,
    headlight,
    underglow,
    exhausts: model.exhausts,
  };

  // Swap the procedural placeholder for the downloaded GLB as soon as it arrives.
  if (GLB_CARS[type]) {
    loadGlbCar(type)
      .then((glb) => {
        if (visual.disposed) return;
        visual.wheels = applyGlbModel(visual, glb);
      })
      .catch((err) => console.warn('[carMesh] GLB gagal dimuat, tetap pakai model prosedural:', err));
  }

  return visual;
}

/** Replaces the placeholder body + wheels with the normalised GLB (shared geometry). */
export function applyGlbModel(visual: CarVisual, glb: ReturnType<typeof cloneGlbCar>): THREE.Group[] {
  for (const child of [...visual.group.children]) {
    if (child === visual.headlight || child === visual.headlight.target || child === visual.underglow) continue;
    visual.group.remove(child);
  }
  const car = cloneGlbCar(glb);
  car.body.position.y = -BODY_ORIGIN_HEIGHT;
  visual.group.add(car.body);
  for (const w of car.wheels) visual.group.add(w);
  visual.wheels = car.wheels;
  return car.wheels;
}

/** Physics wheel anchors (car-local): x ±0.84, z ±1.32, rest centre 0.36 m above the ground. */
const WHEEL_X = 0.84;
const WHEEL_Z = 1.32;
const WHEEL_REST_Y = 0.36 - BODY_ORIGIN_HEIGHT;
/** How far the wheel may visually rise into its arch before the clamp kicks in. */
const WHEEL_COMPRESSION_LIMIT = 0.05;

const _qSteer = new THREE.Quaternion();
const _qSpin = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
const _up = new THREE.Vector3(0, 1, 0);
const _wheelPos = new THREE.Vector3();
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

  const ctrl = vehicle.controller;
  for (let i = 0; i < 4; i++) {
    const hard = ctrl.wheelHardPoint(i);
    const len = ctrl.wheelSuspensionLength(i) ?? 0.3;
    if (hard) {
      // World-space wheel centre from the suspension raycast, converted to car-local space.
      _wheelPos.set(hard.x, hard.y, hard.z).addScaledVector(_down, len).sub(bodyPos).applyQuaternion(_qInv);
    } else {
      // Fallback: the wheel's rest position so a missed ray never drops it inside the body.
      _wheelPos.set(i % 2 === 0 ? -WHEEL_X : WHEEL_X, WHEEL_REST_Y, i < 2 ? WHEEL_Z : -WHEEL_Z);
    }
    // Never let the tyre climb past the wheel arch when the suspension bottoms out.
    _wheelPos.y = Math.min(_wheelPos.y, WHEEL_REST_Y + WHEEL_COMPRESSION_LIMIT);
    _qSteer.setFromAxisAngle(_up, i < 2 ? vehicle.steerAngle : 0);
    _qSpin.setFromAxisAngle(_xAxis, vehicle.wheelSpin[i]);
    const w = visual.wheels[i];
    w.position.copy(_wheelPos);
    // The group already carries the body rotation, so the wheel only adds steer * spin.
    w.quaternion.copy(_qSteer).multiply(_qSpin);
  }

  visual.brakeLightMat.emissiveIntensity = braking ? 6.5 : 1.4;
  visual.headLightMat.emissiveIntensity = 3.6 + (vehicle.telemetry.nitroActive ? 2.2 : 0);
}

export function disposeCarMesh(visual: CarVisual) {
  visual.disposed = true;
  visual.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    // GLB geometry/materials are shared between clones - never dispose them here.
    if (mesh.isMesh && !mesh.userData.sharedGlb) {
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

import * as THREE from 'three';
import type { Vehicle } from '../vehicle/Vehicle';
import { Cockpit } from './cockpit';

export type CameraMode = 'chase' | 'chaseClose' | 'hood' | 'cockpit';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  chaseClose: 'Chase Dekat',
  hood: 'Kap Mesin',
  cockpit: 'Kokpit Pengendara',
};

const MODE_ORDER: CameraMode[] = ['chase', 'chaseClose', 'hood', 'cockpit'];

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly cockpit: Cockpit;
  mode: CameraMode = 'chase';

  private smoothedPos = new THREE.Vector3();
  private smoothedLook = new THREE.Vector3();
  private smoothedFov = 62;
  private initialized = false;
  private shakeTime = 0;
  private nitroShakeTime = 0;
  private nitroShakeBlend = 0;
  private lookBack = false;
  private lookBackBlend = 0;

  private forward = new THREE.Vector3();
  private up = new THREE.Vector3();
  private right = new THREE.Vector3();
  private targetPos = new THREE.Vector3();
  private targetLook = new THREE.Vector3();
  private rearPos = new THREE.Vector3();
  private rearLook = new THREE.Vector3();
  private lookDir = new THREE.Vector3();
  private flatForward = new THREE.Vector3();
  private carPos = new THREE.Vector3();
  private prevCarPos = new THREE.Vector3();
  private hasPrevCarPos = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.25, 3000);
    this.camera.position.set(0, 6, -12);
    this.cockpit = new Cockpit();
    this.camera.add(this.cockpit.group);
    this.camera.add(this.cockpit.cabinLight);
  }

  cycle() {
    const i = MODE_ORDER.indexOf(this.mode);
    this.mode = MODE_ORDER[(i + 1) % MODE_ORDER.length];
    this.snap();
  }

  snap() {
    this.initialized = false;
  }

  /** Hold-to-look-back: swings the camera round to watch the road behind. */
  setLookBack(active: boolean) {
    this.lookBack = active;
  }

  get lookingBack() {
    return this.lookBackBlend > 0.5;
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dtRaw: number, vehicle: Vehicle, pos?: THREE.Vector3, quat?: THREE.Quaternion, speedFeel = 0) {
    const dt = Math.min(dtRaw, 0.05);
    // Follow the render interpolated transform when supplied so the camera never
    // alternates between two physics steps while the car visual interpolates.
    if (pos) this.carPos.copy(pos);
    else {
      const t = vehicle.body.translation();
      this.carPos.set(t.x, t.y, t.z);
    }
    if (quat) {
      this.forward.set(0, 0, 1).applyQuaternion(quat);
      this.up.set(0, 1, 0).applyQuaternion(quat);
    } else {
      const q = vehicle.body.rotation();
      this.forward.set(0, 0, 1).applyQuaternion(q as unknown as THREE.Quaternion);
      this.up.set(0, 1, 0).applyQuaternion(q as unknown as THREE.Quaternion);
    }
    this.right.crossVectors(this.up, this.forward).normalize();

    const speed = Math.abs(vehicle.telemetry.signedSpeed);
    const nitro = vehicle.telemetry.nitroActive ? 1 : 0;
    const isChase = this.mode === 'chase' || this.mode === 'chaseClose';
    const speedBlend = Math.min(1, speed / 70);
    // Default chase widens with speed and nitro (pairs with the 200+ km/h blur);
    // chaseClose keeps the tight fixed framing; hood/cockpit keep their own kick.
    const baseFov = isChase ? 62 : this.mode === 'hood' ? 70 : 74;
    const targetFov = this.mode === 'chaseClose'
      ? baseFov
      : this.mode === 'chase'
        ? baseFov + speedBlend * 8 + nitro * 10
        : baseFov + speedBlend * 8 + speedFeel * 5 + nitro * 12;
    const fovLambda = nitro ? 4.5 : 1.8;

    const lookTarget = this.lookBack ? 1 : 0;
    const blendRate = this.lookBack ? 16 : 10;
    this.lookBackBlend += (lookTarget - this.lookBackBlend) * (1 - Math.exp(-blendRate * dt));
    if (this.lookBackBlend < 0.002) this.lookBackBlend = 0;
    else if (this.lookBackBlend > 0.998) this.lookBackBlend = 1;
    const b = this.lookBackBlend * this.lookBackBlend * (3 - 2 * this.lookBackBlend);

    this.cockpit.group.visible = this.mode === 'cockpit' && b < 0.5;

    if (isChase) {
      this.flatForward.set(this.forward.x, 0, this.forward.z);
      if (this.flatForward.lengthSq() < 1e-5) this.flatForward.set(0, 0, 1);
      this.flatForward.normalize();

      this.camera.up.set(0, 1, 0);
      const dist = this.mode === 'chase' ? 7.4 + speedBlend * 1.6 : 7.4;
      const height = 2.9;
      this.targetPos.copy(this.carPos).addScaledVector(this.flatForward, -dist);
      this.targetPos.y = this.carPos.y + height;
      this.targetLook.copy(this.carPos).addScaledVector(this.flatForward, 4.5);
      this.targetLook.y = this.carPos.y + 1.05;

      if (b > 0.001) {
        this.rearPos.copy(this.carPos).addScaledVector(this.flatForward, dist + 0.8);
        this.rearPos.y = this.carPos.y + 2.45 + Math.sin(Math.PI * b) * 1.4;
        this.rearLook.copy(this.carPos).addScaledVector(this.flatForward, -6.5);
        this.rearLook.y = this.carPos.y + 0.95;
        this.targetPos.lerp(this.rearPos, b);
        this.targetLook.lerp(this.rearLook, b);
      }

      if (!this.initialized) {
        this.smoothedPos.copy(this.targetPos);
        this.smoothedLook.copy(this.targetLook);
        this.smoothedFov = targetFov;
        this.initialized = true;
        this.hasPrevCarPos = false;
      }
      const posLambda = 6.5 + b * 5;
      const lookLambda = 9 + b * 7;
      // Carry the rig along with the car's frame displacement so smoothing only
      // absorbs turns/acceleration and never lets the car pull away at speed.
      if (this.hasPrevCarPos) {
        this.smoothedPos.x += this.carPos.x - this.prevCarPos.x;
        this.smoothedPos.y += this.carPos.y - this.prevCarPos.y;
        this.smoothedPos.z += this.carPos.z - this.prevCarPos.z;
        this.smoothedLook.x += this.carPos.x - this.prevCarPos.x;
        this.smoothedLook.y += this.carPos.y - this.prevCarPos.y;
        this.smoothedLook.z += this.carPos.z - this.prevCarPos.z;
      }
      this.prevCarPos.copy(this.carPos);
      this.hasPrevCarPos = true;
      this.smoothedPos.lerp(this.targetPos, 1 - Math.exp(-posLambda * dt));
      this.smoothedLook.lerp(this.targetLook, 1 - Math.exp(-lookLambda * dt));

      this.camera.position.copy(this.smoothedPos);
      this.camera.lookAt(this.smoothedLook);
    } else {
      // Turntable rotation around the car's up axis: 0 = forward, PI = looking back.
      this.lookDir.copy(this.forward).applyAxisAngle(this.up, Math.PI * b);
      if (this.mode === 'hood') {
        this.camera.up.set(0, 1, 0);
        this.targetPos
          .copy(this.carPos)
          .addScaledVector(this.forward, 0.55)
          .addScaledVector(this.up, 0.44);
        this.camera.position.copy(this.targetPos);
        this.targetLook
          .copy(this.carPos)
          .addScaledVector(this.lookDir, 24)
          .addScaledVector(this.up, 0.3);
        this.camera.lookAt(this.targetLook);
      } else {
        // Driver's eye point: left-hand seat inside the cabin, rigid to the body.
        this.camera.up.copy(this.up);
        this.targetPos
          .copy(this.carPos)
          .addScaledVector(this.right, -0.34)
          .addScaledVector(this.up, 0.22)
          .addScaledVector(this.forward, -0.34);
        this.camera.position.copy(this.targetPos);
        this.targetLook
          .copy(this.carPos)
          .addScaledVector(this.lookDir, 30)
          .addScaledVector(this.up, 0.28);
        this.camera.lookAt(this.targetLook);
        this.cockpit.update({
          speedKmh: vehicle.telemetry.speedKmh,
          rpm: vehicle.telemetry.rpm,
          gear: vehicle.telemetry.gear,
          nitro: vehicle.telemetry.nitro,
          nitroActive: vehicle.telemetry.nitroActive,
          steerAngle: vehicle.steerAngle,
        });
      }
    }

    this.smoothedFov += (targetFov - this.smoothedFov) * (1 - Math.exp(-fovLambda * dt));
    if (Math.abs(this.camera.fov - this.smoothedFov) > 0.01) {
      this.camera.fov = this.smoothedFov;
      this.camera.updateProjectionMatrix();
    }

    // Surface shake (concrete rattle, gravel/grass rumble): scales with speed.
    const shake = vehicle.telemetry.shake * Math.min(1, speed / 45);
    if (shake > 0.001) {
      this.shakeTime += dt * (16 + speed * 0.55);
      const t = this.shakeTime;
      const amp = (this.mode === 'cockpit' ? 0.03 : 0.12) * shake;
      const ox = Math.sin(t * 1.31) * 0.6 + Math.sin(t * 2.17 + 1.3) * 0.4;
      const oy = Math.sin(t * 1.73 + 0.7) * 0.6 + Math.sin(t * 2.61 + 2.1) * 0.4;
      const oz = Math.sin(t * 1.53 + 2.2) * 0.5;
      this.camera.position.x += ox * amp;
      this.camera.position.y += oy * amp * 0.8;
      this.camera.position.z += oz * amp;
      this.camera.rotateZ(Math.sin(t * 0.9) * amp * (this.mode === 'cockpit' ? 0.4 : 0.05));
    }

    // Subtle high-frequency NOS micro-shake: tiny amplitude, never nauseating.
    const nitroTarget = nitro && !this.lookBack ? 1 : 0;
    this.nitroShakeBlend += (nitroTarget - this.nitroShakeBlend) * (1 - Math.exp(-10 * dt));
    if (this.nitroShakeBlend > 0.002) {
      this.nitroShakeTime += dt;
      const nt = this.nitroShakeTime;
      const amp = (this.mode === 'cockpit' ? 0.0035 : 0.009) * this.nitroShakeBlend;
      const sx = Math.sin(nt * 61.0) * 0.55 + Math.sin(nt * 97.3 + 1.1) * 0.45;
      const sy = Math.sin(nt * 73.0 + 0.6) * 0.55 + Math.sin(nt * 113.7 + 2.3) * 0.45;
      this.camera.position.x += sx * amp;
      this.camera.position.y += sy * amp;
    }
  }
}

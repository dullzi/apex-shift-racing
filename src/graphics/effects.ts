import * as THREE from 'three';
import type { Vehicle } from '../vehicle/Vehicle';
import type { CarVisual } from './carMesh';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  s0: number;
  s1: number;
  a0: number;
  r: number;
  g: number;
  b: number;
  drag: number;
  gravity: number;
}

function makeSoftTexture(inner = 'rgba(255,255,255,0.9)', outer = 'rgba(255,255,255,0)'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, inner);
  g.addColorStop(0.55, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class ParticlePool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private color: Float32Array;
  private items: Particle[] = [];
  private cursor = 0;

  constructor(scene: THREE.Scene, capacity: number, additive: boolean) {
    this.pos = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.color = new Float32Array(capacity * 3);
    for (let i = 0; i < capacity; i++) {
      this.items.push({ x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, s0: 0, s1: 0, a0: 0, r: 1, g: 1, b: 1, drag: 0, gravity: 0 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: makeSoftTexture() } },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        varying float vAlpha;
        varying vec3 vColor;
        uniform float uPixelRatio;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (420.0 / max(0.5, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    mat.uniforms.uPixelRatio = { value: Math.min(1.5, window.devicePixelRatio || 1) };
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 4 : 3;
    scene.add(this.points);
  }

  emit(p: Partial<Particle> & { x: number; y: number; z: number }) {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    it.x = p.x; it.y = p.y; it.z = p.z;
    it.vx = p.vx ?? 0; it.vy = p.vy ?? 0; it.vz = p.vz ?? 0;
    it.life = 0; it.maxLife = p.maxLife ?? 1;
    it.s0 = p.s0 ?? 0.4; it.s1 = p.s1 ?? 1.2; it.a0 = p.a0 ?? 0.5;
    it.r = p.r ?? 1; it.g = p.g ?? 1; it.b = p.b ?? 1;
    it.drag = p.drag ?? 2; it.gravity = p.gravity ?? 0;
  }

  update(dt: number) {
    const n = this.items.length;
    for (let i = 0; i < n; i++) {
      const it = this.items[i];
      if (it.life >= it.maxLife) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      it.life += dt;
      const k = Math.min(1, it.life / it.maxLife);
      it.vx *= 1 - it.drag * dt;
      it.vy = it.vy * (1 - it.drag * dt) + it.gravity * dt;
      it.vz *= 1 - it.drag * dt;
      it.x += it.vx * dt;
      it.y += it.vy * dt;
      it.z += it.vz * dt;
      this.pos[i * 3] = it.x;
      this.pos[i * 3 + 1] = it.y;
      this.pos[i * 3 + 2] = it.z;
      this.size[i] = it.s0 + (it.s1 - it.s0) * k;
      this.alpha[i] = it.a0 * (1 - k) * Math.min(1, k * 8);
      this.color[i * 3] = it.r;
      this.color[i * 3 + 1] = it.g;
      this.color[i * 3 + 2] = it.b;
    }
    const geo = this.points.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
  }
}

const SKID_COUNT = 360;

export class DriveEffects {
  private smoke: ParticlePool;
  private flames: ParticlePool;
  private skidMesh: THREE.InstancedMesh;
  private skidCursor = 0;
  private smokeAccum = 0;
  private flameAccum = 0;

  private forward = new THREE.Vector3();
  private right = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private dummy = new THREE.Object3D();

  constructor(private scene: THREE.Scene) {
    this.smoke = new ParticlePool(scene, 180, false);
    this.flames = new ParticlePool(scene, 90, true);

    const skidGeo = new THREE.PlaneGeometry(0.24, 0.42);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x050508,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, SKID_COUNT);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    this.tmp.set(0, -200, 0);
    this.dummy.position.copy(this.tmp);
    this.dummy.scale.setScalar(0.0001);
    this.dummy.updateMatrix();
    for (let i = 0; i < SKID_COUNT; i++) this.skidMesh.setMatrixAt(i, this.dummy.matrix);
    this.skidMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.skidMesh);
  }

  reset() {
    this.smokeAccum = 0;
    this.flameAccum = 0;
  }

  update(dt: number, vehicle: Vehicle, bodyPos: THREE.Vector3, bodyQuat: THREE.Quaternion, visual: CarVisual, braking: boolean) {
    const t = vehicle.telemetry;
    const ctrl = vehicle.controller;
    this.forward.set(0, 0, 1).applyQuaternion(bodyQuat);
    this.right.set(1, 0, 0).applyQuaternion(bodyQuat);

    const speed = Math.abs(t.signedSpeed);
    const rearLeftGround = t.surfaces[2];
    const rearRightGround = t.surfaces[3];
    const roughSurface = [rearLeftGround, rearRightGround].find((s) => s === 'gravel' || s === 'grass') ?? null;

    const slip = Math.abs(t.slipAngle);
    const sliding = t.sliding;
    const skidding = vehicle.wheelContact[2] && vehicle.wheelContact[3] && (sliding || (speed > 10 && slip > 0.14) || (braking && speed > 16));

    // --- Tyre smoke / surface dust from the rear wheels -----------------------
    if (skidding || (roughSurface && speed > 8)) {
      const rate = sliding ? 55 : roughSurface ? 30 : 24;
      this.smokeAccum += dt * rate;
      while (this.smokeAccum >= 1) {
        this.smokeAccum -= 1;
        const side = Math.random() < 0.5 ? 2 : 3;
        const pt = ctrl.wheelContactPoint(side);
        if (!pt) continue;
        const dustColor = roughSurface === 'gravel' ? [0.55, 0.46, 0.36] : roughSurface === 'grass' ? [0.3, 0.42, 0.28] : [0.82, 0.85, 0.9];
        const jx = (Math.random() - 0.5) * 0.3;
        const jz = (Math.random() - 0.5) * 0.3;
        this.smoke.emit({
          x: pt.x + jx,
          y: pt.y + 0.12,
          z: pt.z + jz,
          vx: this.right.x * jx * 4 + this.forward.x * speed * 0.12 + (Math.random() - 0.5),
          vy: 0.5 + Math.random() * 0.7,
          vz: this.right.z * jx * 4 + this.forward.z * speed * 0.12 + (Math.random() - 0.5),
          maxLife: roughSurface ? 0.75 : 1.15,
          s0: roughSurface ? 0.5 : 0.6,
          s1: roughSurface ? 2.4 : 3.0,
          a0: roughSurface ? 0.42 : 0.34,
          r: dustColor[0], g: dustColor[1], b: dustColor[2],
          drag: 1.8,
          gravity: 0.25,
        });
      }
    }

    // --- Skid marks on the road under each slipping rear wheel -----------------
    if (skidding && !roughSurface) {
      for (const side of [2, 3]) {
        const pt = ctrl.wheelContactPoint(side);
        if (!pt) continue;
        this.dummy.position.set(pt.x, pt.y + 0.022, pt.z);
        this.dummy.rotation.set(0, Math.atan2(this.forward.x, this.forward.z), 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.skidMesh.setMatrixAt(this.skidCursor, this.dummy.matrix);
        this.skidCursor = (this.skidCursor + 1) % SKID_COUNT;
      }
      this.skidMesh.instanceMatrix.needsUpdate = true;
    }

    // --- Nitro flames from the exhaust tips --------------------------------------
    if (t.nitroActive) {
      this.flameAccum += dt * 150;
      while (this.flameAccum >= 1) {
        this.flameAccum -= 1;
        for (const local of visual.exhausts) {
          this.tmp.copy(local).applyQuaternion(bodyQuat).add(bodyPos);
          const hot = Math.random();
          this.flames.emit({
            x: this.tmp.x, y: this.tmp.y, z: this.tmp.z,
            vx: -this.forward.x * (5 + Math.random() * 5) + (Math.random() - 0.5) * 1.1,
            vy: 0.3 + Math.random() * 0.8,
            vz: -this.forward.z * (5 + Math.random() * 5) + (Math.random() - 0.5) * 1.1,
            maxLife: 0.16 + Math.random() * 0.12,
            s0: 0.5, s1: 0.14,
            a0: 0.95,
            r: 1, g: 0.55 + hot * 0.35, b: 0.18 + (1 - hot) * 0.5,
            drag: 3,
            gravity: 0,
          });
        }
      }
    } else {
      this.flameAccum = 0;
    }

    this.smoke.update(dt);
    this.flames.update(dt);
  }

  dispose() {
    this.scene.remove(this.smoke.points);
    this.scene.remove(this.flames.points);
    this.scene.remove(this.skidMesh);
  }
}

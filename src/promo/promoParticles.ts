import * as THREE from 'three';

function makeSoftTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  s0: number; s1: number; a0: number;
  r: number; g: number; b: number;
  drag: number; gravity: number;
}

class ParticlePool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private color: Float32Array;
  private items: Particle[] = [];
  private cursor = 0;

  constructor(scene: THREE.Scene, capacity: number, additive: boolean, renderOrder: number) {
    this.pos = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.color = new Float32Array(capacity * 3);
    for (let i = 0; i < capacity; i++) {
      this.items.push({ x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, s0: 0, s1: 0, a0: 0, r: 1, g: 1, b: 1, drag: 0, gravity: 0 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: makeSoftTexture() }, uPixelRatio: { value: Math.min(1.6, window.devicePixelRatio || 1) } },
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
          if (a < 0.008) discard;
          gl_FragColor = vec4(vColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = renderOrder;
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

  clear() {
    for (const it of this.items) it.life = it.maxLife;
    this.alpha.fill(0);
    this.size.fill(0);
    (this.points.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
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
      const damp = Math.max(0, 1 - it.drag * dt);
      it.vx *= damp;
      it.vy = it.vy * damp + it.gravity * dt;
      it.vz *= damp;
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

const SKID_COUNT = 900;
const RAIN_COUNT = 1100;

/** Cinematic-only effects: tyre smoke, sparks, NOS flames, skid marks, rain. */
export class PromoFx {
  private smoke: ParticlePool;
  private sparks: ParticlePool;
  private flames: ParticlePool;
  private skid: THREE.InstancedMesh;
  private skidCursor = 0;
  private dummy = new THREE.Object3D();
  private rain: THREE.Points | null = null;
  private rainPos: Float32Array | null = null;
  private rainVel: Float32Array | null = null;
  private rainActive = false;

  constructor(private scene: THREE.Scene) {
    this.smoke = new ParticlePool(scene, 320, false, 6);
    this.sparks = new ParticlePool(scene, 140, true, 8);
    this.flames = new ParticlePool(scene, 260, true, 7);

    const skidGeo = new THREE.PlaneGeometry(0.26, 0.5);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x050508,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.skid = new THREE.InstancedMesh(skidGeo, skidMat, SKID_COUNT);
    this.skid.frustumCulled = false;
    this.skid.renderOrder = 2;
    this.dummy.position.set(0, -500, 0);
    this.dummy.scale.setScalar(0.0001);
    this.dummy.updateMatrix();
    for (let i = 0; i < SKID_COUNT; i++) this.skid.setMatrixAt(i, this.dummy.matrix);
    this.skid.instanceMatrix.needsUpdate = true;
    scene.add(this.skid);
  }

  emitSmoke(x: number, y: number, z: number, vx: number, vy: number, vz: number, focus = 1) {
    this.smoke.emit({
      x, y, z, vx, vy, vz,
      maxLife: 0.9 + Math.random() * 0.6,
      s0: 0.7 * focus, s1: 3.6 * focus, a0: 0.36,
      r: 0.8, g: 0.82, b: 0.88,
      drag: 1.7, gravity: 0.2,
    });
  }

  emitSpark(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    this.sparks.emit({
      x, y, z, vx, vy, vz,
      maxLife: 0.22 + Math.random() * 0.22,
      s0: 0.16, s1: 0.03, a0: 1,
      r: 1, g: 0.62 + Math.random() * 0.25, b: 0.2,
      drag: 1.4, gravity: -3.5,
    });
  }

  emitFlame(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const hot = Math.random();
    this.flames.emit({
      x, y, z, vx, vy, vz,
      maxLife: 0.16 + Math.random() * 0.16,
      s0: 0.62, s1: 0.12, a0: 0.95,
      r: 0.32 + hot * 0.68, g: 0.5 + hot * 0.4, b: 1 - hot * 0.72,
      drag: 2.6, gravity: 0,
    });
  }

  addSkid(x: number, y: number, z: number, yaw: number, scale = 1) {
    this.dummy.position.set(x, y + 0.025, z);
    this.dummy.rotation.set(0, yaw, 0);
    this.dummy.scale.setScalar(scale);
    this.dummy.updateMatrix();
    this.skid.setMatrixAt(this.skidCursor, this.dummy.matrix);
    this.skidCursor = (this.skidCursor + 1) % SKID_COUNT;
    this.skid.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.smoke.clear();
    this.sparks.clear();
    this.flames.clear();
    this.skidCursor = 0;
    this.dummy.position.set(0, -500, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(0.0001);
    this.dummy.updateMatrix();
    for (let i = 0; i < SKID_COUNT; i++) this.skid.setMatrixAt(i, this.dummy.matrix);
    this.skid.instanceMatrix.needsUpdate = true;
  }

  setRain(active: boolean, camera: THREE.Camera) {
    if (active && !this.rain) {
      const geo = new THREE.BufferGeometry();
      this.rainPos = new Float32Array(RAIN_COUNT * 3);
      this.rainVel = new Float32Array(RAIN_COUNT * 3);
      const sizes = new Float32Array(RAIN_COUNT);
      for (let i = 0; i < RAIN_COUNT; i++) {
        this.rainPos[i * 3] = (Math.random() - 0.5) * 46;
        this.rainPos[i * 3 + 1] = Math.random() * 22 - 4;
        this.rainPos[i * 3 + 2] = (Math.random() - 0.5) * 46;
        this.rainVel[i * 3] = (Math.random() - 0.5) * 1.6;
        this.rainVel[i * 3 + 1] = -(18 + Math.random() * 12);
        this.rainVel[i * 3 + 2] = (Math.random() - 0.5) * 1.6;
        sizes[i] = 0.055 + Math.random() * 0.055;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      const mat = new THREE.PointsMaterial({
        color: 0xbfd4ff,
        size: 0.09,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.rain = new THREE.Points(geo, mat);
      this.rain.frustumCulled = false;
      this.rain.renderOrder = 9;
      this.scene.add(this.rain);
    }
    if (this.rain) this.rain.visible = active;
    this.rainActive = active && !!this.rain;
    if (this.rainActive && this.rain && this.rainPos) {
      // Re-centre the rain box on the active camera so it always surrounds the lens.
      for (let i = 0; i < RAIN_COUNT; i++) {
        this.rainPos[i * 3] += camera.position.x;
        this.rainPos[i * 3 + 1] += camera.position.y;
        this.rainPos[i * 3 + 2] += camera.position.z;
      }
      (this.rain.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  updateRain(dt: number) {
    if (!this.rainActive || !this.rain || !this.rainPos || !this.rainVel) return;
    for (let i = 0; i < RAIN_COUNT; i++) {
      const j = i * 3;
      this.rainPos[j] += this.rainVel[j] * dt;
      this.rainPos[j + 1] += this.rainVel[j + 1] * dt;
      this.rainPos[j + 2] += this.rainVel[j + 2] * dt;
      if (this.rainPos[j + 1] < -6) this.rainPos[j + 1] += 24;
    }
    (this.rain.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dt: number) {
    this.smoke.update(dt);
    this.sparks.update(dt);
    this.flames.update(dt);
    this.updateRain(dt);
  }
}

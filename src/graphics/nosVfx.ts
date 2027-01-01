import * as THREE from 'three';
import type { CarVisual } from './carMesh';
import type { VehicleTelemetry } from '../vehicle/Vehicle';
import type { QualityLevel } from '../core/Game';

const MAX_DT = 0.05;

function makeFlameGeometry(): THREE.BufferGeometry {
  // Tapered cone from the pipe mouth (z = 0) back to a sharp tip (z = -1).
  const g = new THREE.CylinderGeometry(0.05, 1, 1, 12, 8, true);
  g.translate(0, 0.5, 0);
  g.rotateX(-Math.PI / 2);
  return g;
}

function makeSoftTexture(inner: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, inner);
  g.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const FLAME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vFres;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    vFres = pow(1.0 - abs(dot(n, normalize(-mv.xyz))), 1.6);
    gl_Position = projectionMatrix * mv;
  }
`;

const FLAME_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uPop;
  uniform float uOpacity;
  uniform float uSeed;
  uniform vec3 uInner;
  uniform vec3 uOuter;
  varying vec2 vUv;
  varying float vFres;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    float along = vUv.y;
    vec2 q = vec2(vUv.x * 6.0 + uSeed, along * 3.2 - uTime * 8.0);
    float n1 = vnoise(q);
    float n2 = vnoise(q * 2.3 + vec2(3.1, -uTime * 4.5));
    float turb = n1 * 0.65 + n2 * 0.35;

    float head = smoothstep(0.0, 0.07, along);
    float taper = 1.0 - smoothstep(0.32, 1.0, along + (turb - 0.5) * 0.42);
    float erosion = smoothstep(0.2, 0.72, turb + (1.0 - along) * 0.35 + 0.15 * uIntensity);
    float rim = 0.55 + 0.45 * vFres;
    float a = taper * head * (0.4 + 0.6 * erosion) * rim;
    a += vFres * head * taper * 0.28;
    a *= uOpacity * uIntensity;
    a = clamp(a * (1.0 + uPop * 1.9), 0.0, 1.0);

    vec3 col = mix(uInner, uOuter, smoothstep(0.08, 0.95, along + (turb - 0.5) * 0.32));
    col = mix(col, vec3(1.0), clamp(uPop * 0.7 + smoothstep(0.72, 1.0, a) * 0.28, 0.0, 1.0));
    gl_FragColor = vec4(col * (1.04 + uPop * 1.1), a);
  }
`;

interface FlameLayer {
  radius: number;
  length: number;
  opacity: number;
  seed: number;
  inner: number;
  outer: number;
}

const LAYERS: FlameLayer[] = [
  // White-blue core
  { radius: 0.085, length: 0.78, opacity: 1.0, seed: 1.7, inner: 0xffffff, outer: 0x4fc3f7 },
  // Electric cyan mid flame
  { radius: 0.135, length: 1.22, opacity: 0.82, seed: 4.3, inner: 0x9fe8ff, outer: 0x00b0ff },
  // Thin orange/purple tail that flickers
  { radius: 0.175, length: 1.75, opacity: 0.55, seed: 7.9, inner: 0x0090ff, outer: 0xff6a1f },
];

interface RacerState {
  group: THREE.Group;
  exhaustGroups: THREE.Group[];
  meshes: THREE.Mesh[];
  mats: THREE.ShaderMaterial[];
  light: THREE.PointLight;
  time: number;
  intensity: number;
  pop: number;
  prevNitro: boolean;
  prevThrottle: number;
  puffAccum: number;
  sparkAccum: number;
}

export interface NosUpdateInput {
  visual: CarVisual;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  telemetry: VehicleTelemetry;
  throttle: number;
  isHuman: boolean;
}

class QuadPool {
  readonly mesh: THREE.InstancedMesh;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private s0: Float32Array;
  private s1: Float32Array;
  private a0: Float32Array;
  private alphaAttr: THREE.InstancedBufferAttribute;
  private colorAttr: THREE.InstancedBufferAttribute;
  private cursor = 0;
  private dummy = new THREE.Object3D();
  private scratch = new THREE.Vector3();

  constructor(scene: THREE.Scene, private capacity: number, additive: boolean, renderOrder: number) {
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.s0 = new Float32Array(capacity);
    this.s1 = new Float32Array(capacity);
    this.a0 = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) {
      this.life[i] = 1;
      this.maxLife[i] = 1;
      this.pos[i * 3 + 1] = -500;
    }
    const geo = new THREE.PlaneGeometry(1, 1);
    const alpha = new Float32Array(capacity);
    const color = new Float32Array(capacity * 3);
    this.alphaAttr = new THREE.InstancedBufferAttribute(alpha, 1);
    this.colorAttr = new THREE.InstancedBufferAttribute(color, 3);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aColor', this.colorAttr);

    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: makeSoftTexture('rgba(255,255,255,0.95)', 'rgba(255,255,255,0)') } },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        attribute vec3 aColor;
        varying vec2 vUv;
        varying float vA;
        varying vec3 vC;
        void main() {
          vUv = uv;
          vA = aAlpha;
          vC = aColor;
          vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying float vA;
        varying vec3 vC;
        void main() {
          float soft = texture2D(uMap, vUv).a;
          float a = soft * vA;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vC, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.dummy.position.set(0, -500, 0);
    this.dummy.scale.setScalar(0.0001);
    this.dummy.updateMatrix();
    for (let i = 0; i < capacity; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
    scene.add(this.mesh);
  }

  emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    maxLife: number, s0: number, s1: number, a0: number,
    r: number, g: number, b: number,
  ) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = 0;
    this.maxLife[i] = maxLife;
    this.s0[i] = s0;
    this.s1[i] = s1;
    this.a0[i] = a0;
    this.colorAttr.setXYZ(i, r, g, b);
  }

  update(dt: number, camQuat: THREE.Quaternion) {
    const alpha = this.alphaAttr;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] >= this.maxLife[i]) {
        alpha.setX(i, 0);
        continue;
      }
      this.life[i] += dt;
      const k = Math.min(1, this.life[i] / this.maxLife[i]);
      this.scratch.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
      const drag = 1 - 2.4 * dt;
      this.vel[i * 3] *= drag;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag + 0.35 * dt;
      this.vel[i * 3 + 2] *= drag;
      this.scratch.x += this.vel[i * 3] * dt;
      this.scratch.y += this.vel[i * 3 + 1] * dt;
      this.scratch.z += this.vel[i * 3 + 2] * dt;
      this.pos[i * 3] = this.scratch.x;
      this.pos[i * 3 + 1] = this.scratch.y;
      this.pos[i * 3 + 2] = this.scratch.z;

      const size = this.s0[i] + (this.s1[i] - this.s0[i]) * k;
      this.dummy.position.copy(this.scratch);
      this.dummy.quaternion.copy(camQuat);
      this.dummy.scale.setScalar(size);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      alpha.setX(i, this.a0[i] * (1 - k) * Math.min(1, k * 10));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    alpha.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  reset() {
    for (let i = 0; i < this.capacity; i++) {
      this.life[i] = 1;
      this.maxLife[i] = 1;
      this.alphaAttr.setX(i, 0);
    }
    this.alphaAttr.needsUpdate = true;
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export class NosVfx {
  private states = new Map<CarVisual, RacerState>();
  private flameGeo = makeFlameGeometry();
  private smoke: QuadPool;
  private sparks: QuadPool;
  private camQuat = new THREE.Quaternion();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private lightColorA = new THREE.Color(0x4fc3f7);
  private lightColorB = new THREE.Color(0xff8a3c);

  constructor(private scene: THREE.Scene) {
    this.smoke = new QuadPool(scene, 70, false, 5);
    this.sparks = new QuadPool(scene, 70, true, 6);
  }

  private createState(visual: CarVisual): RacerState {
    const group = new THREE.Group();
    group.visible = false;
    group.frustumCulled = false;
    const exhausts = visual.exhausts.length
      ? visual.exhausts
      : [new THREE.Vector3(-0.28, 0.0, -2.1), new THREE.Vector3(0.28, 0.0, -2.1)];
    const exhaustGroups: THREE.Group[] = [];
    const meshes: THREE.Mesh[] = [];
    const mats: THREE.ShaderMaterial[] = [];
    for (let li = 0; li < LAYERS.length; li++) {
      const layer = LAYERS[li];
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uPop: { value: 0 },
          uOpacity: { value: layer.opacity },
          uSeed: { value: layer.seed },
          uInner: { value: new THREE.Color(layer.inner) },
          uOuter: { value: new THREE.Color(layer.outer) },
        },
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      mats.push(mat);
    }
    for (const local of exhausts) {
      const eg = new THREE.Group();
      eg.position.copy(local);
      for (let li = 0; li < LAYERS.length; li++) {
        const layer = LAYERS[li];
        const mesh = new THREE.Mesh(this.flameGeo, mats[li]);
        mesh.scale.set(layer.radius, layer.radius, layer.length);
        mesh.frustumCulled = false;
        mesh.renderOrder = 4;
        eg.add(mesh);
        meshes.push(mesh);
      }
      exhaustGroups.push(eg);
      group.add(eg);
    }

    // Stay visible (intensity 0 when idle): toggling `visible` changes the scene's
    // light count, which makes three.js recompile every material on the track.
    const light = new THREE.PointLight(0x4fc3f7, 0, 7, 2);
    this.scene.add(group);
    this.scene.add(light);

    const state: RacerState = {
      group,
      exhaustGroups,
      meshes,
      mats,
      light,
      time: 0,
      intensity: 0,
      pop: 0,
      prevNitro: false,
      prevThrottle: 0,
      puffAccum: 0,
      sparkAccum: 0,
    };
    this.states.set(visual, state);
    return state;
  }

  /** Create a car's NOS light/state up front so the scene light count never changes mid-race. */
  ensure(visual: CarVisual) {
    if (!this.states.has(visual)) this.createState(visual);
  }

  /** Tear down a car's NOS state once its visual leaves the scene. */
  release(visual: CarVisual) {
    const st = this.states.get(visual);
    if (!st) return;
    this.scene.remove(st.group);
    this.scene.remove(st.light);
    for (const m of st.mats) m.dispose();
    this.states.delete(visual);
  }

  reset() {
    for (const st of this.states.values()) {
      st.intensity = 0;
      st.pop = 0;
      st.prevNitro = false;
      st.prevThrottle = 0;
      st.group.visible = false;
      st.light.intensity = 0;
    }
    this.smoke.reset();
    this.sparks.reset();
  }

  /**
   * Update one car's NOS exhaust fire, backfire pop, point light and heat
   * smoke/sparks. `allowAiLight` toggles the optional light on AI cars.
   */
  update(dtRaw: number, input: NosUpdateInput, quality: QualityLevel) {
    const dt = Math.min(dtRaw, MAX_DT);
    let st = this.states.get(input.visual);
    if (!st) st = this.createState(input.visual);

    const tel = input.telemetry;
    const nitro = tel.nitroActive;
    const rising = nitro && !st.prevNitro;
    const lift = st.prevThrottle > 0.5 && input.throttle < 0.2 && tel.rpm > 0.55;
    if (rising || lift) st.pop = 0.12;
    st.pop = Math.max(0, st.pop - dt);
    st.prevNitro = nitro;
    st.prevThrottle = input.throttle;

    const target = nitro ? 1 : 0;
    const lambda = nitro ? 14 : 9;
    st.intensity += (target - st.intensity) * (1 - Math.exp(-lambda * dt));
    if (st.intensity < 0.005) st.intensity = 0;
    st.time += dt;

    const popK = st.pop / 0.12;
    const flick = 0.78 + 0.22 * (0.5 + 0.5 * Math.sin(st.time * 47.0 + 1.3))
      + 0.1 * Math.sin(st.time * 31.7 + 2.1);
    const vis = Math.max(st.intensity * flick, popK);

    if (vis <= 0.01) {
      st.group.visible = false;
      st.light.intensity = 0;
      return;
    }

    st.group.visible = true;
    st.group.position.copy(input.pos);
    st.group.quaternion.copy(input.quat);

    const popScale = 1 + popK * 1.05;
    for (let i = 0; i < st.mats.length; i++) {
      const u = st.mats[i].uniforms;
      u.uTime.value = st.time;
      u.uIntensity.value = vis *
        (i === 2 ? 0.7 + 0.6 * (0.5 + 0.5 * Math.sin(st.time * 23.0 + 0.7)) : 1);
      u.uPop.value = popK;
    }
    for (let ei = 0; ei < st.exhaustGroups.length; ei++) {
      const eg = st.exhaustGroups[ei];
      for (let li = 0; li < LAYERS.length; li++) {
        const layer = LAYERS[li];
        const mesh = eg.children[li] as THREE.Mesh;
        const lenFlick = li === 2 ? 0.82 + 0.3 * flick : li === 1 ? 0.9 + 0.16 * flick : 1;
        const r = layer.radius * popScale * (0.85 + 0.15 * vis);
        mesh.scale.set(r, r, layer.length * lenFlick * popScale);
      }
    }

    // Dynamic exhaust bounce light: player always, AI only on high quality.
    const lightOn = input.isHuman || quality === 'high';
    if (lightOn) {
      const ex = st.exhaustGroups.length
        ? st.exhaustGroups[0].position
        : this.tmp.set(0, 0.05, -2.2);
      this.tmp2.copy(ex).add(this.tmp.set(0, 0.12, -0.4)).applyQuaternion(input.quat).add(input.pos);
      st.light.position.copy(this.tmp2);
      const mixK = 0.5 + 0.5 * Math.sin(st.time * 53.0 + 0.4);
      st.light.color.copy(this.lightColorA).lerp(this.lightColorB, mixK * 0.55);
      st.light.intensity = (12 + 9 * flick + popK * 22) * Math.min(1, vis);
      st.light.distance = 7;
      st.light.decay = 2;
    } else {
      st.light.intensity = 0;
    }

    if (vis > 0.05) {
      this.emitPuffs(dt, st, input, tel);
    }
  }

  private emitPuffs(dt: number, st: RacerState, input: NosUpdateInput, tel: VehicleTelemetry) {
    const egCount = st.exhaustGroups.length;
    const backZ = input.quat;
    // heat smoke
    st.puffAccum += dt * 34;
    while (st.puffAccum >= 1) {
      st.puffAccum -= 1;
      const eg = st.exhaustGroups[(Math.random() * egCount) | 0];
      this.tmp.copy(eg.position).applyQuaternion(backZ).add(input.pos);
      const speedK = Math.min(1, Math.abs(tel.signedSpeed) / 60);
      const vx = -input.quat.x * 0 + (Math.random() - 0.5) * 1.2 + this.tmp2.set(0, 0, -1).applyQuaternion(input.quat).x * (3 + speedK * 4);
      const vy = 0.4 + Math.random() * 0.8;
      const vz = (Math.random() - 0.5) * 1.2 + this.tmp2.set(0, 0, -1).applyQuaternion(input.quat).z * (3 + speedK * 4);
      this.smoke.emit(
        this.tmp.x, this.tmp.y + 0.04, this.tmp.z,
        vx, vy, vz,
        0.35 + Math.random() * 0.25, 0.16, 0.72, 0.16,
        0.68, 0.74, 0.86,
      );
    }
    // thin bright sparks
    st.sparkAccum += dt * 52;
    while (st.sparkAccum >= 1) {
      st.sparkAccum -= 1;
      const eg = st.exhaustGroups[(Math.random() * egCount) | 0];
      this.tmp.copy(eg.position).applyQuaternion(backZ).add(input.pos);
      this.tmp2.set(0, 0, -1).applyQuaternion(input.quat);
      const sp = 6 + Math.random() * 10;
      const cyan = Math.random() < 0.5;
      this.sparks.emit(
        this.tmp.x, this.tmp.y, this.tmp.z,
        this.tmp2.x * sp + (Math.random() - 0.5) * 2,
        0.3 + Math.random() * 1.4,
        this.tmp2.z * sp + (Math.random() - 0.5) * 2,
        0.14 + Math.random() * 0.16, 0.09, 0.01, 0.9,
        cyan ? 0.45 : 1.0, cyan ? 0.82 : 0.55, cyan ? 1.0 : 0.18,
      );
    }
  }

  updatePools(dtRaw: number, camQuat: THREE.Quaternion) {
    const dt = Math.min(dtRaw, MAX_DT);
    this.camQuat.copy(camQuat);
    this.smoke.update(dt, this.camQuat);
    this.sparks.update(dt, this.camQuat);
  }

  dispose() {
    for (const st of this.states.values()) {
      this.scene.remove(st.group);
      this.scene.remove(st.light);
      for (const m of st.mats) m.dispose();
    }
    this.states.clear();
    this.flameGeo.dispose();
    this.smoke.dispose(this.scene);
    this.sparks.dispose(this.scene);
  }
}

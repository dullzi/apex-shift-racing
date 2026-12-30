import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createSurfaceTextures, type SurfaceTextures } from './textures';

export type CarType = 'jdm' | 'hypercar' | 'muscle' | 'rally';

export interface CarModelDef {
  type: CarType;
  label: string;
  defaultPaint: number;
}

export const CAR_MODELS: Record<CarType, CarModelDef> = {
  jdm: { type: 'jdm', label: 'JDM Drift Coupe', defaultPaint: 0x1aa7e8 },
  hypercar: { type: 'hypercar', label: 'Modern Hypercar', defaultPaint: 0xe23b3b },
  muscle: { type: 'muscle', label: 'Classic Muscle', defaultPaint: 0xf2a11c },
  rally: { type: 'rally', label: 'Rally Hatch', defaultPaint: 0x2f62e0 },
};

export const CAR_TYPE_ORDER: CarType[] = ['jdm', 'hypercar', 'muscle', 'rally'];

/** Height of the physics body origin above the ground when the car is at rest. */
export const BODY_ORIGIN_HEIGHT = 0.72;
export const WHEEL_RADIUS = 0.36;

export interface BuiltCarModel {
  /** Body group in physics-body-local coordinates (origin at the collider centre). */
  body: THREE.Group;
  /** Four wheel groups in order FL, FR, RL, RR (driven by the vehicle controller). */
  wheels: THREE.Group[];
  brakeLightMat: THREE.MeshStandardMaterial;
  headLightMat: THREE.MeshStandardMaterial;
  /** Exhaust tip positions in physics-body-local coordinates. */
  exhausts: THREE.Vector3[];
  /** Local backward direction for exhaust particles. */
  exhaustDir: THREE.Vector3;
}

interface Station {
  z: number;
  w: number;
  yb: number;
  yt: number;
  n?: number;
  low?: number;
}

/** Wheel centres (z, y) in ground coordinates; the body is cut away around them. */
const WHEEL_Z = 1.32;
const WHEEL_Y = 0.36;
const ARCH_RADIUS = 0.44;

function subdivideStations(stations: Station[], maxGap = 0.22): Station[] {
  const out: Station[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const an = a.n ?? 3.4;
    const bn = b.n ?? 3.4;
    const al = a.low ?? 0.74;
    const bl = b.low ?? 0.74;
    const steps = Math.max(1, Math.ceil(Math.abs(b.z - a.z) / maxGap));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      out.push({
        z: a.z + (b.z - a.z) * t,
        w: a.w + (b.w - a.w) * t,
        yb: a.yb + (b.yb - a.yb) * t,
        yt: a.yt + (b.yt - a.yt) * t,
        n: an + (bn - an) * t,
        low: al + (bl - al) * t,
      });
    }
  }
  out.push(stations[stations.length - 1]);
  return out;
}

function loftHull(source: Station[], radial = 26, archCut = false): THREE.BufferGeometry {
  const stations = archCut ? subdivideStations(source) : source;
  const M = stations.length;
  const K = radial;
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i < M; i++) {
    const st = stations[i];
    const n = st.n ?? 3.4;
    const low = st.low ?? 0.74;
    const cy = (st.yt + st.yb) / 2;
    const hh = (st.yt - st.yb) / 2;
    for (let k = 0; k < K; k++) {
      const th = (k / K) * Math.PI * 2;
      const s = Math.sin(th);
      const c = Math.cos(th);
      const y = cy + hh * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
      const x = st.w * Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
      const t = (y - st.yb) / (st.yt - st.yb);
      const wf = t < 0.55 ? low + (1 - low) * (t / 0.55) : 1;
      positions.push(x * wf, y, st.z);
      uvs.push(k / K, i / (M - 1));
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < M - 1; i++) {
    for (let k = 0; k < K; k++) {
      const a = i * K + k;
      const b = i * K + ((k + 1) % K);
      const c2 = (i + 1) * K + ((k + 1) % K);
      const d = (i + 1) * K + k;
      indices.push(a, c2, d, a, b, c2);
    }
  }
  const cyOf = (st: Station) => (st.yt + st.yb) / 2;
  const cap = (stationIndex: number, flip: boolean) => {
    const st = stations[stationIndex];
    const base = stationIndex * K;
    positions.push(0, cyOf(st), st.z);
    uvs.push(0.5, flip ? 0 : 1);
    const ci = M * K + (flip ? 1 : 0);
    for (let k = 0; k < K; k++) {
      const a = base + k;
      const b = base + ((k + 1) % K);
      if (flip) indices.push(ci, b, a);
      else indices.push(ci, a, b);
    }
  };
  cap(0, true);
  cap(M - 1, false);

  let finalIndices = indices;
  if (archCut) {
    finalIndices = [];
    const inArch = (x: number, y: number, z: number) => {
      if (Math.abs(x) < 0.5) return false;
      for (const az of [-WHEEL_Z, WHEEL_Z]) {
        const dz = z - az;
        const dy = y - WHEEL_Y;
        if (dz * dz + dy * dy < ARCH_RADIUS * ARCH_RADIUS) return true;
      }
      return false;
    };
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t] * 3;
      const b = indices[t + 1] * 3;
      const c = indices[t + 2] * 3;
      const cx = (positions[a] + positions[b] + positions[c]) / 3;
      const cy = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3;
      const cz = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3;
      if (inArch(cx, cy, cz)) continue;
      finalIndices.push(indices[t], indices[t + 1], indices[t + 2]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(finalIndices);
  geo.computeVertexNormals();
  return geo;
}

function extrudeSideProfile(points: ReadonlyArray<readonly [number, number]>, thickness: number, bevel = 0.012): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => {
    if (i === 0) shape.moveTo(-z, y);
    else shape.lineTo(-z, y);
  });
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, thickness - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    steps: 1,
  });
  geo.translate(0, 0, -(thickness - bevel * 2) / 2);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildWheel(radius: number, rimColor: number, spokes: number, caliperColor: number): THREE.Group {
  const wheel = new THREE.Group();
  const halfW = 0.135;

  const profile: THREE.Vector2[] = [
    new THREE.Vector2(radius * 0.62, -halfW * 0.86),
    new THREE.Vector2(radius * 0.84, -halfW),
    new THREE.Vector2(radius * 0.955, -halfW * 0.9),
    new THREE.Vector2(radius, -halfW * 0.55),
    new THREE.Vector2(radius, halfW * 0.55),
    new THREE.Vector2(radius * 0.955, halfW * 0.9),
    new THREE.Vector2(radius * 0.84, halfW),
    new THREE.Vector2(radius * 0.62, halfW * 0.86),
  ];
  const tireGeo = new THREE.LatheGeometry(profile, 36);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, new THREE.MeshStandardMaterial({ color: 0x121216, roughness: 0.92, metalness: 0.02 }));
  tire.castShadow = true;
  wheel.add(tire);

  const rimMat = new THREE.MeshStandardMaterial({ color: rimColor, metalness: 1.0, roughness: 0.22 });
  const parts: THREE.BufferGeometry[] = [];
  const barrel = new THREE.CylinderGeometry(radius * 0.63, radius * 0.63, halfW * 1.7, 24, 1, true);
  barrel.rotateZ(Math.PI / 2);
  parts.push(barrel);
  for (const side of [-1, 1]) {
    const lip = new THREE.TorusGeometry(radius * 0.6, 0.014, 8, 28);
    lip.rotateY(Math.PI / 2);
    lip.translate(side * halfW * 0.84, 0, 0);
    parts.push(lip);
    for (let i = 0; i < spokes; i++) {
      const spoke = new THREE.BoxGeometry(0.026, radius * 0.56, 0.034);
      spoke.translate(0, radius * 0.31, 0);
      spoke.rotateX((i / spokes) * Math.PI * 2 + (side > 0 ? 0 : Math.PI / spokes));
      spoke.translate(side * halfW * 0.72, 0, 0);
      parts.push(spoke);
    }
    const hub = new THREE.CylinderGeometry(radius * 0.17, radius * 0.17, 0.03, 14);
    hub.rotateZ(Math.PI / 2);
    hub.translate(side * halfW * 0.78, 0, 0);
    parts.push(hub);
  }
  const rimGeo = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (rimGeo) {
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.castShadow = true;
    wheel.add(rim);
  }

  const discGeo = new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, 0.026, 24);
  discGeo.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(discGeo, new THREE.MeshStandardMaterial({ color: 0x8f97a8, metalness: 1.0, roughness: 0.34 })));

  // Brake caliper sits on the inboard side (does not spin with the wheel visually if hidden inside the rim).
  const caliper = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.05, 0.12, 3, 8),
    new THREE.MeshStandardMaterial({ color: caliperColor, roughness: 0.4, metalness: 0.5, emissive: caliperColor, emissiveIntensity: 0.25 }),
  );
  caliper.rotation.x = Math.PI / 2;
  caliper.rotation.z = 0.5;
  caliper.position.set(0, radius * 0.36, 0);
  wheel.add(caliper);

  return wheel;
}

interface SharedMats {
  carbon: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  chrome: THREE.MeshStandardMaterial;
  neon: THREE.MeshStandardMaterial;
  headLight: THREE.MeshStandardMaterial;
  brakeLight: THREE.MeshStandardMaterial;
}

let surfaceTextures: SurfaceTextures | null = null;
function carTextures() {
  if (!surfaceTextures) surfaceTextures = createSurfaceTextures();
  const tiled = (tex: THREE.Texture, rx: number, ry: number) => {
    const t = tex.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    return t;
  };
  return { tiled, src: surfaceTextures };
}

function makeMats(paintColor: number): { paint: THREE.MeshPhysicalMaterial; mats: SharedMats } {
  const { tiled, src } = carTextures();
  const paint = new THREE.MeshPhysicalMaterial({
    color: paintColor,
    metalness: 0.62,
    roughness: 0.36,
    roughnessMap: tiled(src.panelRough, 5, 8),
    normalMap: tiled(src.panelNormal, 5, 8),
    normalScale: new THREE.Vector2(0.35, 0.35),
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    envMapIntensity: 1.15,
    side: THREE.DoubleSide,
  });
  const mats: SharedMats = {
    carbon: new THREE.MeshStandardMaterial({
      color: 0x0c0e14,
      metalness: 0.55,
      roughness: 0.62,
      roughnessMap: tiled(src.panelRough, 8, 8),
      normalMap: tiled(src.panelNormal, 8, 8),
      normalScale: new THREE.Vector2(0.7, 0.7),
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x04070d,
      metalness: 0.9,
      roughness: 0.06,
      clearcoat: 1,
      envMapIntensity: 1.5,
      transparent: true,
      opacity: 0.9,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xcfd8e6,
      metalness: 1.0,
      roughness: 0.22,
      normalMap: tiled(src.curbNormal, 4, 4),
      normalScale: new THREE.Vector2(0.18, 0.18),
    }),
    neon: new THREE.MeshStandardMaterial({ color: 0x0a1420, emissive: 0x4a8cff, emissiveIntensity: 1.3, roughness: 0.4 }),
    headLight: new THREE.MeshStandardMaterial({ color: 0x0a2024, emissive: 0xa8f0ff, emissiveIntensity: 3.6, roughness: 0.2 }),
    brakeLight: new THREE.MeshStandardMaterial({ color: 0x2a0208, emissive: 0xff1f3c, emissiveIntensity: 1.4, roughness: 0.3 }),
  };
  return { paint, mats };
}

/** Wheel arch flares + dark wheel well liners around the four wheel positions. */
function addArches(root: THREE.Group, mat: THREE.Material) {
  const flareGeo = new THREE.TorusGeometry(ARCH_RADIUS - 0.02, 0.032, 8, 26, Math.PI);
  flareGeo.rotateY(Math.PI / 2);
  const linerMat = (mat as THREE.MeshStandardMaterial).clone();
  linerMat.side = THREE.DoubleSide;
  linerMat.color = new THREE.Color(0x08090d);
  const linerGeo = new THREE.CylinderGeometry(ARCH_RADIUS - 0.012, ARCH_RADIUS - 0.012, 0.36, 20, 1, true, 0, Math.PI);
  linerGeo.rotateZ(Math.PI / 2);
  for (const sx of [-1, 1]) {
    for (const wz of [-WHEEL_Z, WHEEL_Z]) {
      const flare = new THREE.Mesh(flareGeo, mat);
      flare.position.set(sx * 0.865, WHEEL_Y, wz);
      root.add(flare);
      const liner = new THREE.Mesh(linerGeo, linerMat);
      liner.position.set(sx * 0.84, WHEEL_Y, wz);
      root.add(liner);
    }
  }
}

function addNeonSkirt(root: THREE.Group, mat: THREE.Material, halfLen: number, x: number, y: number) {
  for (const sx of [-1, 1]) {
    const accent = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, halfLen, 3, 8), mat);
    accent.rotation.x = Math.PI / 2;
    accent.position.set(sx * x, y, 0);
    root.add(accent);
  }
}

function addExhaustPipe(
  root: THREE.Group,
  x: number,
  y: number,
  z: number,
  radius: number,
  length: number,
  chrome: THREE.Material,
  dark: THREE.Material,
  tilt = 0,
) {
  const pipeGeo = new THREE.CylinderGeometry(radius, radius * 1.12, length, 16, 1, true);
  pipeGeo.rotateX(Math.PI / 2);
  const pipe = new THREE.Mesh(pipeGeo, chrome);
  pipe.position.set(x, y, z);
  pipe.rotation.x = tilt;
  root.add(pipe);
  const inner = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.82, 14), dark);
  inner.position.set(x, y - Math.sin(tilt) * length * 0.5, z - Math.cos(tilt) * length * 0.5);
  inner.rotation.y = Math.PI;
  inner.rotation.x = -tilt;
  root.add(inner);
}

function addMirrors(root: THREE.Group, paint: THREE.Material, carbon: THREE.Material, x: number, y: number, z: number) {
  const geo = new THREE.SphereGeometry(0.06, 12, 9);
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(geo, paint);
    m.scale.set(1.2, 0.58, 0.7);
    m.position.set(sx * x, y, z);
    root.add(m);
    const stalk = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.1, 3, 6), carbon);
    stalk.rotation.z = sx * 1.15;
    stalk.position.set(sx * (x - 0.07), y - 0.035, z);
    root.add(stalk);
  }
}

// ============================================================================
// 1. JDM DRIFT COUPE — low widebody coupe, tall GT wing, round quad tail lights
// ============================================================================
function buildJdm(root: THREE.Group, paint: THREE.Material, mats: SharedMats): THREE.Group[] {
  const hull = new THREE.Mesh(
    loftHull([
      { z: -2.22, w: 0.6, yb: 0.32, yt: 0.78, n: 3.1 },
      { z: -2.06, w: 0.87, yb: 0.25, yt: 0.88, n: 3.2 },
      { z: -1.5, w: 0.92, yb: 0.22, yt: 0.92, n: 3.4 },
      { z: -0.7, w: 0.86, yb: 0.22, yt: 0.87, n: 3.4 },
      { z: 0.2, w: 0.85, yb: 0.22, yt: 0.83, n: 3.4 },
      { z: 0.95, w: 0.89, yb: 0.22, yt: 0.78, n: 3.4 },
      { z: 1.55, w: 0.88, yb: 0.24, yt: 0.72, n: 3.4 },
      { z: 1.98, w: 0.8, yb: 0.29, yt: 0.62, n: 3.2 },
      { z: 2.2, w: 0.56, yb: 0.35, yt: 0.52, n: 3.0 },
    ], 28, true),
    paint,
  );
  hull.castShadow = true;
  root.add(hull);

  const canopy = new THREE.Mesh(
    loftHull([
      { z: -1.32, w: 0.57, yb: 0.8, yt: 0.9, n: 2.6, low: 0.95 },
      { z: -0.85, w: 0.65, yb: 0.78, yt: 1.14, n: 2.6, low: 0.95 },
      { z: -0.15, w: 0.67, yb: 0.76, yt: 1.23, n: 2.6, low: 0.95 },
      { z: 0.45, w: 0.64, yb: 0.74, yt: 1.1, n: 2.6, low: 0.95 },
      { z: 0.98, w: 0.53, yb: 0.72, yt: 0.8, n: 2.6, low: 0.95 },
    ], 24),
    mats.glass,
  );
  root.add(canopy);

  // Tall GT wing + struts
  const wing = new THREE.Mesh(
    extrudeSideProfile([
      [-1.78, 1.43],
      [-1.92, 1.45],
      [-2.2, 1.47],
      [-2.3, 1.44],
      [-2.24, 1.41],
      [-1.96, 1.4],
    ], 1.72, 0.018),
    mats.carbon,
  );
  wing.castShadow = true;
  root.add(wing);
  const plate = extrudeSideProfile([
    [-1.76, 1.36],
    [-1.8, 1.5],
    [-2.33, 1.5],
    [-2.36, 1.4],
    [-2.26, 1.34],
    [-1.94, 1.35],
  ], 0.03, 0.008);
  for (const sx of [-1, 1]) {
    const p = new THREE.Mesh(plate, mats.carbon);
    p.position.x = sx * 0.87;
    root.add(p);
    const strut = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.42, 4, 8), mats.carbon);
    strut.position.set(sx * 0.5, 1.2, -2.0);
    strut.rotation.x = 0.22;
    root.add(strut);
  }

  // Quad round tail lights
  for (const x of [-0.68, -0.44, 0.44, 0.68]) {
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 16), mats.brakeLight);
    tail.rotation.x = Math.PI / 2;
    tail.position.set(x, 0.72, -2.2);
    root.add(tail);
  }

  // Slim headlights
  for (const sx of [-1, 1]) {
    const lamp = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.32, 5, 10), mats.headLight);
    lamp.rotation.z = Math.PI / 2 - sx * 0.14;
    lamp.rotation.y = sx * 0.24;
    lamp.scale.set(0.6, 1, 0.55);
    lamp.position.set(sx * 0.5, 0.6, 2.08);
    root.add(lamp);
  }

  // Big angled cannon exhaust (right side)
  addExhaustPipe(root, 0.52, 0.34, -2.2, 0.075, 0.36, mats.chrome, mats.carbon, 0.18);

  // Front splitter + skirts
  root.add(
    new THREE.Mesh(
      loftHull([
        { z: 1.86, w: 0.9, yb: 0.215, yt: 0.25, n: 2.6, low: 0.98 },
        { z: 2.14, w: 0.96, yb: 0.2, yt: 0.24, n: 2.6, low: 0.98 },
        { z: 2.32, w: 0.76, yb: 0.21, yt: 0.25, n: 2.6, low: 0.98 },
      ], 18),
      mats.carbon,
    ),
  );
  addNeonSkirt(root, mats.neon, 1.9, 0.9, 0.245);
  addArches(root, mats.carbon);
  addMirrors(root, paint, mats.carbon, 0.9, 0.88, 0.42);

  return [
    buildWheel(WHEEL_RADIUS, 0xd4a34a, 6, 0x0ea5e9),
    buildWheel(WHEEL_RADIUS, 0xd4a34a, 6, 0x0ea5e9),
    buildWheel(WHEEL_RADIUS, 0xd4a34a, 6, 0x0ea5e9),
    buildWheel(WHEEL_RADIUS, 0xd4a34a, 6, 0x0ea5e9),
  ];
}

// ============================================================================
// 2. MODERN HYPERCAR — very low wedge, side intakes, teardrop canopy, centre twin exhausts
// ============================================================================
function buildHypercar(root: THREE.Group, paint: THREE.Material, mats: SharedMats): THREE.Group[] {
  const hull = new THREE.Mesh(
    loftHull([
      { z: -2.28, w: 0.64, yb: 0.32, yt: 0.66, n: 3.0 },
      { z: -2.08, w: 0.9, yb: 0.25, yt: 0.78, n: 3.2 },
      { z: -1.45, w: 0.95, yb: 0.21, yt: 0.85, n: 3.4 },
      { z: -0.55, w: 0.9, yb: 0.21, yt: 0.74, n: 3.4 },
      { z: 0.4, w: 0.9, yb: 0.21, yt: 0.62, n: 3.4 },
      { z: 1.2, w: 0.92, yb: 0.23, yt: 0.5, n: 3.4 },
      { z: 1.85, w: 0.86, yb: 0.27, yt: 0.42, n: 3.2 },
      { z: 2.22, w: 0.64, yb: 0.33, yt: 0.38, n: 3.0 },
    ], 28, true),
    paint,
  );
  hull.castShadow = true;
  root.add(hull);

  const canopy = new THREE.Mesh(
    loftHull([
      { z: -1.35, w: 0.5, yb: 0.62, yt: 0.72, n: 2.5, low: 0.95 },
      { z: -0.8, w: 0.62, yb: 0.6, yt: 0.93, n: 2.5, low: 0.95 },
      { z: -0.1, w: 0.64, yb: 0.59, yt: 1.02, n: 2.5, low: 0.95 },
      { z: 0.42, w: 0.58, yb: 0.58, yt: 0.9, n: 2.5, low: 0.95 },
      { z: 0.92, w: 0.44, yb: 0.58, yt: 0.64, n: 2.5, low: 0.95 },
    ], 24),
    mats.glass,
  );
  root.add(canopy);

  // Side air intakes (dark scoops on the rear haunches)
  const intakeProfile: ReadonlyArray<readonly [number, number]> = [
    [-0.95, 0.42],
    [-0.28, 0.56],
    [-0.34, 0.78],
    [-1.0, 0.8],
  ];
  const intakeGeo = extrudeSideProfile(intakeProfile, 0.06, 0.01);
  for (const sx of [-1, 1]) {
    const intake = new THREE.Mesh(intakeGeo, mats.carbon);
    intake.position.x = sx * 0.905;
    root.add(intake);
  }

  // Wide diffuser + integrated low wing
  root.add(
    new THREE.Mesh(
      loftHull([
        { z: -1.95, w: 0.84, yb: 0.22, yt: 0.32, n: 2.6, low: 1 },
        { z: -2.32, w: 0.8, yb: 0.26, yt: 0.46, n: 2.6, low: 1 },
      ], 18),
      mats.carbon,
    ),
  );
  const finGeo = extrudeSideProfile([
    [-1.96, 0.23],
    [-2.3, 0.26],
    [-2.3, 0.44],
    [-2.0, 0.34],
  ], 0.03, 0.005);
  for (const fx of [-0.5, -0.18, 0.18, 0.5]) {
    const fin = new THREE.Mesh(finGeo, mats.carbon);
    fin.position.x = fx;
    root.add(fin);
  }
  const wing = new THREE.Mesh(
    extrudeSideProfile([
      [-1.86, 0.8],
      [-2.0, 0.84],
      [-2.26, 0.88],
      [-2.34, 0.85],
      [-2.24, 0.8],
      [-2.0, 0.77],
    ], 1.78, 0.018),
    mats.carbon,
  );
  root.add(wing);

  // Full-width LED tail bar + sharp headlight slashes
  const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 1.3, 5, 12), mats.brakeLight);
  tail.rotation.z = Math.PI / 2;
  tail.position.set(0, 0.68, -2.24);
  root.add(tail);
  for (const sx of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.36, 5, 10), mats.headLight);
    hl.rotation.z = Math.PI / 2 - sx * 0.35;
    hl.rotation.y = sx * 0.3;
    hl.position.set(sx * 0.56, 0.4, 2.1);
    root.add(hl);
  }

  // Twin centre exhausts above the diffuser
  addExhaustPipe(root, -0.13, 0.46, -2.3, 0.058, 0.24, mats.chrome, mats.carbon);
  addExhaustPipe(root, 0.13, 0.46, -2.3, 0.058, 0.24, mats.chrome, mats.carbon);

  addNeonSkirt(root, mats.neon, 1.8, 0.91, 0.235);
  addArches(root, mats.carbon);
  addMirrors(root, paint, mats.carbon, 0.93, 0.7, 0.55);

  return [
    buildWheel(WHEEL_RADIUS, 0x2a2d36, 7, 0xfacc15),
    buildWheel(WHEEL_RADIUS, 0x2a2d36, 7, 0xfacc15),
    buildWheel(WHEEL_RADIUS, 0x2a2d36, 7, 0xfacc15),
    buildWheel(WHEEL_RADIUS, 0x2a2d36, 7, 0xfacc15),
  ];
}

// ============================================================================
// 3. CLASSIC MUSCLE CAR — long muscular hood with scoop, fastback roof, chrome bumpers
// ============================================================================
function buildMuscle(root: THREE.Group, paint: THREE.Material, mats: SharedMats): THREE.Group[] {
  const hull = new THREE.Mesh(
    loftHull([
      { z: -2.3, w: 0.66, yb: 0.36, yt: 0.86, n: 3.2 },
      { z: -2.1, w: 0.92, yb: 0.3, yt: 0.93, n: 3.4 },
      { z: -1.4, w: 0.96, yb: 0.28, yt: 0.96, n: 3.5 },
      { z: -0.4, w: 0.92, yb: 0.28, yt: 0.93, n: 3.5 },
      { z: 0.7, w: 0.93, yb: 0.28, yt: 0.91, n: 3.5 },
      { z: 1.6, w: 0.94, yb: 0.3, yt: 0.88, n: 3.5 },
      { z: 2.15, w: 0.88, yb: 0.34, yt: 0.82, n: 3.3 },
      { z: 2.34, w: 0.64, yb: 0.4, yt: 0.75, n: 3.1 },
    ], 28, true),
    paint,
  );
  hull.castShadow = true;
  root.add(hull);

  // Fastback greenhouse: glass canopy + painted roof
  const canopy = new THREE.Mesh(
    loftHull([
      { z: -1.55, w: 0.5, yb: 0.9, yt: 0.98, n: 2.6, low: 0.95 },
      { z: -1.05, w: 0.6, yb: 0.88, yt: 1.22, n: 2.6, low: 0.95 },
      { z: -0.35, w: 0.65, yb: 0.86, yt: 1.33, n: 2.6, low: 0.95 },
      { z: 0.32, w: 0.63, yb: 0.85, yt: 1.28, n: 2.6, low: 0.95 },
      { z: 0.82, w: 0.55, yb: 0.85, yt: 1.04, n: 2.6, low: 0.95 },
      { z: 1.0, w: 0.48, yb: 0.85, yt: 0.92, n: 2.6, low: 0.95 },
    ], 24),
    mats.glass,
  );
  root.add(canopy);
  root.add(
    new THREE.Mesh(
      loftHull([
        { z: -1.0, w: 0.42, yb: 1.2, yt: 1.25, n: 2.4, low: 0.96 },
        { z: -0.35, w: 0.46, yb: 1.28, yt: 1.35, n: 2.4, low: 0.96 },
        { z: 0.25, w: 0.44, yb: 1.24, yt: 1.31, n: 2.4, low: 0.96 },
      ], 20),
      paint,
    ),
  );

  // Hood scoop
  root.add(
    new THREE.Mesh(
      loftHull([
        { z: 0.95, w: 0.3, yb: 0.9, yt: 1.0, n: 2.6, low: 0.9 },
        { z: 1.35, w: 0.32, yb: 0.89, yt: 1.05, n: 2.6, low: 0.9 },
        { z: 1.75, w: 0.26, yb: 0.9, yt: 0.96, n: 2.6, low: 0.9 },
      ], 18),
      mats.carbon,
    ),
  );

  // Twin racing stripes on the hood
  for (const sx of [-1, 1]) {
    const stripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 1.15, 3, 8), mats.carbon);
    stripe.rotation.x = Math.PI / 2 - 0.06;
    stripe.scale.set(1, 1, 0.28);
    stripe.position.set(sx * 0.16, 0.925, 1.62);
    root.add(stripe);
  }

  // Chrome bumpers
  for (const [z, y] of [[2.36, 0.52], [-2.32, 0.56]] as const) {
    const bumper = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 1.5, 4, 10), mats.chrome);
    bumper.rotation.z = Math.PI / 2;
    bumper.position.set(0, y, z);
    root.add(bumper);
  }

  // Tail lights (two clusters of 3)
  for (const x of [-0.74, -0.52, -0.3, 0.3, 0.52, 0.74]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.16, 0.05), mats.brakeLight);
    tl.position.set(x, 0.8, -2.3);
    root.add(tl);
  }
  // Headlights (round, chrome ring)
  for (const sx of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.06, 16), mats.chrome);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(sx * 0.58, 0.68, 2.28);
    root.add(ring);
    const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.085, 16), mats.headLight);
    lamp.position.set(sx * 0.58, 0.68, 2.315);
    root.add(lamp);
  }

  // Twin exhausts left/right
  addExhaustPipe(root, -0.58, 0.34, -2.32, 0.062, 0.3, mats.chrome, mats.carbon);
  addExhaustPipe(root, 0.58, 0.34, -2.32, 0.062, 0.3, mats.chrome, mats.carbon);

  addNeonSkirt(root, mats.neon, 1.9, 0.9, 0.295);
  addArches(root, mats.carbon);
  addMirrors(root, paint, mats.carbon, 0.9, 0.98, 0.62);

  return [
    buildWheel(WHEEL_RADIUS, 0xe5e7eb, 5, 0xef4444),
    buildWheel(WHEEL_RADIUS, 0xe5e7eb, 5, 0xef4444),
    buildWheel(WHEEL_RADIUS, 0xe5e7eb, 5, 0xef4444),
    buildWheel(WHEEL_RADIUS, 0xe5e7eb, 5, 0xef4444),
  ];
}

// ============================================================================
// 4. RALLY HATCHBACK — tall compact hatch, roof scoop, mud flaps, roll bar, rally pods
// ============================================================================
function buildRally(root: THREE.Group, paint: THREE.Material, mats: SharedMats): THREE.Group[] {
  const hull = new THREE.Mesh(
    loftHull([
      { z: -2.06, w: 0.64, yb: 0.42, yt: 0.94, n: 3.2 },
      { z: -1.9, w: 0.88, yb: 0.36, yt: 1.0, n: 3.4 },
      { z: -1.3, w: 0.91, yb: 0.34, yt: 1.02, n: 3.5 },
      { z: -0.4, w: 0.9, yb: 0.34, yt: 1.0, n: 3.5 },
      { z: 0.5, w: 0.9, yb: 0.34, yt: 0.98, n: 3.5 },
      { z: 1.3, w: 0.9, yb: 0.36, yt: 0.92, n: 3.5 },
      { z: 1.86, w: 0.84, yb: 0.42, yt: 0.84, n: 3.3 },
      { z: 2.06, w: 0.62, yb: 0.48, yt: 0.76, n: 3.1 },
    ], 28, true),
    paint,
  );
  hull.castShadow = true;
  root.add(hull);

  // Tall hatchback cabin
  const cabin = new THREE.Mesh(
    loftHull([
      { z: -1.82, w: 0.56, yb: 0.96, yt: 1.08, n: 2.6, low: 0.95 },
      { z: -1.55, w: 0.66, yb: 0.94, yt: 1.34, n: 2.6, low: 0.95 },
      { z: -0.7, w: 0.69, yb: 0.93, yt: 1.4, n: 2.6, low: 0.95 },
      { z: 0.05, w: 0.67, yb: 0.92, yt: 1.38, n: 2.6, low: 0.95 },
      { z: 0.55, w: 0.6, yb: 0.92, yt: 1.18, n: 2.6, low: 0.95 },
      { z: 0.95, w: 0.5, yb: 0.92, yt: 0.94, n: 2.6, low: 0.95 },
    ], 24),
    mats.glass,
  );
  root.add(cabin);

  // Roof scoop + roof wing
  root.add(
    new THREE.Mesh(
      loftHull([
        { z: -0.28, w: 0.19, yb: 1.36, yt: 1.45, n: 2.4, low: 0.9 },
        { z: 0.12, w: 0.21, yb: 1.36, yt: 1.5, n: 2.4, low: 0.9 },
        { z: 0.32, w: 0.17, yb: 1.37, yt: 1.42, n: 2.4, low: 0.9 },
      ], 14),
      mats.carbon,
    ),
  );
  const roofWing = new THREE.Mesh(
    extrudeSideProfile([
      [-1.62, 1.6],
      [-1.78, 1.62],
      [-1.92, 1.58],
      [-1.86, 1.54],
      [-1.7, 1.55],
    ], 1.56, 0.014),
    mats.carbon,
  );
  root.add(roofWing);

  // Mud flaps behind the rear wheels
  const flapMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.7 });
  for (const sx of [-1, 1]) {
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.03), flapMat);
    flap.position.set(sx * 0.86, 0.3, -1.72);
    root.add(flap);
  }

  // Roll bar visible through the glass
  const barMat = new THREE.MeshStandardMaterial({ color: 0xd7dde8, metalness: 0.9, roughness: 0.3 });
  for (const z of [-0.85, -0.45]) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.032, 8, 20, Math.PI), barMat);
    hoop.rotation.y = Math.PI / 2;
    hoop.position.set(0, 0.94, z);
    root.add(hoop);
  }
  for (const sx of [-0.47, 0.47]) {
    const strut = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.75, 3, 8), barMat);
    strut.rotation.x = 1.15;
    strut.position.set(sx, 1.02, -1.35);
    root.add(strut);
  }

  // Rally light pod: 4 round lamps on the front bumper
  for (const x of [-0.36, -0.12, 0.12, 0.36]) {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.09, 14), mats.headLight);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(x, 0.78, 2.02);
    root.add(pod);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.03, 14), mats.carbon);
    cap.rotation.x = Math.PI / 2;
    cap.position.set(x, 0.78, 1.965);
    root.add(cap);
  }
  // Standard headlights
  for (const sx of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.22, 5, 10), mats.headLight);
    hl.rotation.z = Math.PI / 2;
    hl.position.set(sx * 0.62, 0.7, 2.04);
    root.add(hl);
  }

  // Tail lights
  for (const sx of [-1, 1]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, 0.05), mats.brakeLight);
    tl.position.set(sx * 0.68, 0.9, -2.04);
    root.add(tl);
  }

  addExhaustPipe(root, -0.48, 0.38, -2.08, 0.058, 0.24, mats.chrome, mats.carbon);

  addNeonSkirt(root, mats.neon, 1.7, 0.89, 0.36);
  addArches(root, mats.carbon);
  addMirrors(root, paint, mats.carbon, 0.9, 1.06, 0.5);

  return [
    buildWheel(WHEEL_RADIUS, 0xf4f6fb, 6, 0xfacc15),
    buildWheel(WHEEL_RADIUS, 0xf4f6fb, 6, 0xfacc15),
    buildWheel(WHEEL_RADIUS, 0xf4f6fb, 6, 0xfacc15),
    buildWheel(WHEEL_RADIUS, 0xf4f6fb, 6, 0xfacc15),
  ];
}

export function buildCarModel(type: CarType, paintColor?: number): BuiltCarModel {
  const def = CAR_MODELS[type];
  const { paint, mats } = makeMats(paintColor ?? def.defaultPaint);

  const body = new THREE.Group();
  const parts = new THREE.Group();
  // Parts are authored with y = 0 at the road surface; shift so the group origin is the physics body origin.
  parts.position.y = -BODY_ORIGIN_HEIGHT;
  body.add(parts);

  let wheels: THREE.Group[];
  let exhausts: THREE.Vector3[];
  switch (type) {
    case 'jdm':
      wheels = buildJdm(parts, paint, mats);
      exhausts = [new THREE.Vector3(0.52, 0.34, -2.38)];
      break;
    case 'muscle':
      wheels = buildMuscle(parts, paint, mats);
      exhausts = [new THREE.Vector3(-0.58, 0.34, -2.47), new THREE.Vector3(0.58, 0.34, -2.47)];
      break;
    case 'rally':
      wheels = buildRally(parts, paint, mats);
      exhausts = [new THREE.Vector3(-0.48, 0.38, -2.2)];
      break;
    case 'hypercar':
    default:
      wheels = buildHypercar(parts, paint, mats);
      exhausts = [new THREE.Vector3(-0.13, 0.46, -2.42), new THREE.Vector3(0.13, 0.46, -2.42)];
      break;
  }

  for (const e of exhausts) e.y -= BODY_ORIGIN_HEIGHT;

  return {
    body,
    wheels,
    brakeLightMat: mats.brakeLight,
    headLightMat: mats.headLight,
    exhausts,
    exhaustDir: new THREE.Vector3(0, 0, -1),
  };
}

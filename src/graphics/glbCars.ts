import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarType } from './carModels';

export interface GlbCarDef {
  /** GLB path under the site root. */
  url: string;
  /** Yaw applied first so the model faces +Z (physics forward). */
  yaw?: number;
}

export const GLB_CARS: Record<CarType, GlbCarDef> = {
  jdm: { url: '/2017_mercedes-benz_c_63_amg_dtm.glb' },
  hypercar: { url: '/2021_mercedes-benz_amg_gt_black_series.glb' },
  muscle: { url: '/2020_mercedes-benz_amg_gt3.glb' },
  rally: { url: '/2011_mercedes-benz_silver_lightning_concept.glb' },
};

export interface GlbCarModel {
  /** Body (everything except the wheels) in "parts" space: ground y = 0, +Z forward. */
  body: THREE.Group;
  /** FL, FR, RL, RR — pivot at each wheel centre, same space as `body`. */
  wheels: THREE.Group[];
  info: { wheelbase: number; track: number; radius: number };
}

const WHEEL_RE = /wheel|tyre|tire|rim/i;
const IGNORE_RE = /steering|interior|door|seat|brake|calliper|caliper|badge|mirror/i;

const _v = new THREE.Vector3();

/**
 * Keeps only the deepest matching nodes: Sketchfab rigs often wrap the four
 * wheels in a shared node whose name also contains "wheel".
 */
function leafMost(nodes: THREE.Object3D[]): THREE.Object3D[] {
  const set = new Set(nodes);
  return nodes.filter((n) => {
    let hasHitChild = false;
    n.traverse((c) => {
      if (c !== n && set.has(c)) hasHitChild = true;
    });
    return !hasHitChild;
  });
}

function collectWheelNodes(root: THREE.Object3D): THREE.Object3D[] {
  const hits: THREE.Object3D[] = [];
  root.traverse((o) => {
    const name = o.name || '';
    if (!name || IGNORE_RE.test(name)) return;
    if (WHEEL_RE.test(name)) hits.push(o);
  });
  return leafMost(hits);
}

function boxOf(nodes: THREE.Object3D[]): THREE.Box3 {
  const box = new THREE.Box3();
  for (const n of nodes) box.union(new THREE.Box3().setFromObject(n));
  return box;
}

async function buildFromGltf(def: GlbCarDef): Promise<GlbCarModel> {
  const loader = new GLTFLoader();
  let gltf;
  try {
    gltf = await loader.loadAsync(def.url);
  } catch (err) {
    throw new Error(`gagal memuat ${def.url}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const source = gltf.scene;
  source.rotation.y = def.yaw ?? 0;
  source.updateMatrixWorld(true);

  // The cockpit view uses its own overlay, so the modelled interior is dead weight.
  const INTERIOR_RE = /interior|_int_|seat|steering|dashboard|pedal|dash_/i;
  source.traverse((o) => {
    if (INTERIOR_RE.test(o.name || '')) o.visible = false;
  });

  // Transmission materials force an extra full-scene render pass per frame;
  // swap the glass for plain transparency - visually the same at night, far cheaper.
  source.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const phys = m as THREE.MeshPhysicalMaterial;
      if (phys.transmission && phys.transmission > 0) {
        phys.transmission = 0;
        phys.transparent = true;
        phys.opacity = Math.min(phys.opacity, 0.55);
        phys.depthWrite = false;
      }
    }
  });

  const wheelNodes = collectWheelNodes(source);
  if (wheelNodes.length < 4) throw new Error(`node roda tidak lengkap di ${def.url} (${wheelNodes.length})`);

  const whole = new THREE.Box3().setFromObject(source);
  const centre = whole.getCenter(new THREE.Vector3());

  const corners: Record<'FL' | 'FR' | 'RL' | 'RR', THREE.Object3D[]> = { FL: [], FR: [], RL: [], RR: [] };
  for (const n of wheelNodes) {
    const c = new THREE.Box3().setFromObject(n).getCenter(_v).clone();
    const key = `${c.z >= centre.z ? 'F' : 'R'}${c.x <= centre.x ? 'L' : 'R'}` as keyof typeof corners;
    corners[key].push(n);
  }
  if (!corners.FL.length || !corners.FR.length || !corners.RL.length || !corners.RR.length) {
    throw new Error(`roda tidak bisa dipetakan ke 4 sudut di ${def.url}`);
  }

  const boxes = {
    FL: boxOf(corners.FL),
    FR: boxOf(corners.FR),
    RL: boxOf(corners.RL),
    RR: boxOf(corners.RR),
  };
  const cOf = (b: THREE.Box3) => b.getCenter(new THREE.Vector3());
  const frontZ = (cOf(boxes.FL).z + cOf(boxes.FR).z) / 2;
  const rearZ = (cOf(boxes.RL).z + cOf(boxes.RR).z) / 2;
  const leftX = (cOf(boxes.FL).x + cOf(boxes.RL).x) / 2;
  const rightX = (cOf(boxes.FR).x + cOf(boxes.RR).x) / 2;
  const wheelbase = Math.abs(frontZ - rearZ);
  const track = Math.abs(rightX - leftX);
  const radius = (boxes.FL.getSize(new THREE.Vector3()).y + boxes.FR.getSize(new THREE.Vector3()).y) / 4;
  if (!(wheelbase > 1e-6) || !(track > 1e-6) || !(radius > 1e-6)) throw new Error(`layout roda aneh di ${def.url}`);

  // Physics rig: wheelbase 2.64 m (z ±1.32), track 1.68 m (x ±0.84), radius 0.36 m.
  const sx = 1.68 / track;
  const sz = 2.64 / wheelbase;
  const sy = (sx + sz) / 2;

  const parts = new THREE.Group();
  parts.name = 'glb-parts';
  const inner = new THREE.Group();
  inner.add(source);
  parts.add(inner);
  inner.scale.set(sx, sy, sz);
  inner.position.set(-((leftX + rightX) / 2) * sx, -whole.min.y * sy, -((frontZ + rearZ) / 2) * sz);
  parts.updateMatrixWorld(true);

  const hub = new THREE.Group();
  hub.name = 'glb-wheels';
  parts.add(hub);
  parts.updateMatrixWorld(true);

  const wheels: THREE.Group[] = [];
  for (const key of ['FL', 'FR', 'RL', 'RR'] as const) {
    const c = cOf(boxes[key]);
    const pivot = new THREE.Group();
    pivot.name = `wheel-${key}`;
    pivot.position.set(c.x * sx + inner.position.x, c.y * sy + inner.position.y, c.z * sz + inner.position.z);
    hub.add(pivot);
    hub.updateMatrixWorld(true);
    for (const n of corners[key]) pivot.attach(n);
    wheels.push(pivot);
  }
  parts.updateMatrixWorld(true);
  mergeBodyByMaterial(parts);

  return {
    body: parts,
    wheels,
    info: { wheelbase: wheelbase * sz, track: track * sx, radius: radius * sy },
  };
}


/** Collapses the body's many small meshes into one mesh per material (draw-call win). */
function mergeBodyByMaterial(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (!p.visible) return;
    if (Array.isArray(mesh.material)) return;
    const src = mesh.geometry;
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv'] as const) {
      const attr = src.getAttribute(name);
      if (attr) g.setAttribute(name, attr.clone());
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    g.applyMatrix4(mesh.matrixWorld);
    if (src.index) {
      g.setIndex(src.index.clone());
    } else {
      const count = g.getAttribute('position').count;
      const idx = new Uint32Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      g.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    const list = groups.get(mesh.material as THREE.Material) ?? [];
    list.push(g);
    groups.set(mesh.material as THREE.Material, list);
    meshes.push(mesh);
  });
  if (meshes.length < 2) {
    groups.forEach((list) => list.forEach((g) => g.dispose()));
    return;
  }
  const holder = new THREE.Group();
  holder.name = 'merged-body';
  root.add(holder);
  groups.forEach((list, mat) => {
    const merged = mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    holder.add(mesh);
  });
  for (const m of meshes) {
    m.visible = false;
  }
}

const cache = new Map<CarType, Promise<GlbCarModel>>();

export function loadGlbCar(type: CarType): Promise<GlbCarModel> {
  const def = GLB_CARS[type];
  if (!def) return Promise.reject(new Error(`tidak ada glb untuk ${type}`));
  let p = cache.get(type);
  if (!p) {
    p = buildFromGltf(def);
    cache.set(type, p);
    p.catch(() => cache.delete(type));
  }
  return p;
}

/** Clone sharing geometry & materials (safe per AI car). */
export function cloneGlbCar(model: GlbCarModel): GlbCarModel {
  const body = model.body.clone(true);
  const hub = body.getObjectByName('glb-wheels');
  const wheels: THREE.Group[] = [];
  for (const key of ['FL', 'FR', 'RL', 'RR']) {
    const w = hub?.getObjectByName(`wheel-${key}`) as THREE.Group | undefined;
    if (!w) throw new Error('pivot roda glb hilang');
    wheels.push(w);
  }
  body.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.userData.sharedGlb = true;
    }
  });
  return { body, wheels, info: model.info };
}


import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { BODY_ORIGIN_HEIGHT } from './carModels';
import type { CarVisual, GlbWheelPivot } from './carMesh';
import { CAR_CONFIGS, CAR_CONFIG_BY_ID, CAR_IDS, type CarConfig } from './carsConfig';
import { loadCachedBinary } from '../core/assetCache';
import { finishAsset, startAsset, updateAsset } from '../core/assetProgress';

export type { CarConfig };
export { CAR_CONFIGS, CAR_CONFIG_BY_ID, CAR_IDS };

const loader = new GLTFLoader();
interface CarEntry {
  promise: Promise<THREE.Group>;
  users: number;
  lastUsed: number;
  scene?: THREE.Group;
}
const cache = new Map<string, CarEntry>();
/** Decoded car scenes cached at once; unreferenced ones are evicted oldest-first beyond this. */
const CAR_CACHE_LIMIT = 8;

function disposeCarScene(root: THREE.Object3D) {
  const mats = new Set<THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const m = mesh.material;
    if (Array.isArray(m)) m.forEach((x) => mats.add(x));
    else if (m) mats.add(m);
  });
  for (const mat of mats) {
    for (const value of Object.values(mat)) {
      const tex = value as THREE.Texture;
      if (tex && (tex as any).isTexture) tex.dispose();
    }
    mat.dispose();
  }
}

function trimCarCache() {
  if (cache.size <= CAR_CACHE_LIMIT) return;
  const evictable = [...cache.entries()]
    .filter(([, e]) => e.users <= 0 && e.scene)
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  while (cache.size > CAR_CACHE_LIMIT && evictable.length) {
    const [id, entry] = evictable.shift()!;
    cache.delete(id);
    if (entry.scene) disposeCarScene(entry.scene);
  }
}

function isMeshVisible(mesh: THREE.Mesh): boolean {
  for (let o: THREE.Object3D | null = mesh; o; o = o.parent) {
    if (!o.visible) return false;
  }
  return true;
}

function meshBox(mesh: THREE.Mesh): THREE.Box3 {
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const box = new THREE.Box3();
  if (!geo.boundingBox) return box;
  box.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
  return box;
}

function skinnedBox(mesh: THREE.SkinnedMesh): THREE.Box3 {
  // Bind-pose geometry bounds are wrong for rigged cars (their vertices are
  // posed by the skeleton), so measure the actual skinned vertices instead.
  mesh.skeleton?.update();
  mesh.computeBoundingBox();
  return mesh.boundingBox ? mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld) : new THREE.Box3();
}

function meshVisualBox(mesh: THREE.Mesh, matrix?: THREE.Matrix4): THREE.Box3 {
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
    const box = skinnedBox(mesh as THREE.SkinnedMesh);
    return matrix ? box.applyMatrix4(matrix) : box;
  }
  if (!matrix) return meshBox(mesh);
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  if (!geo.boundingBox) return new THREE.Box3();
  const m = new THREE.Matrix4().multiplyMatrices(matrix, mesh.matrixWorld);
  return new THREE.Box3().copy(geo.boundingBox).applyMatrix4(m);
}

/** World-space (or `matrix`-relative) bounds of all visible meshes, skinned ones included. */
export function visualBox(root: THREE.Object3D, matrix?: THREE.Matrix4): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && isMeshVisible(mesh)) box.union(meshVisualBox(mesh, matrix));
  });
  return box;
}

function visibleBox(root: THREE.Object3D): THREE.Box3 {
  return visualBox(root);
}

/** Hide ground / shadow-catcher planes baked into a few of the source models. */
function hideGroundPlanes(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const full = new THREE.Box3();
  for (const mesh of meshes) full.union(meshBox(mesh));
  const fullSize = full.getSize(new THREE.Vector3());
  const fullArea = Math.max(1e-9, fullSize.x * fullSize.z);
  for (const mesh of meshes) {
    const size = meshBox(mesh).getSize(new THREE.Vector3());
    const footprint = size.x * size.z;
    const flat = size.y <= Math.max(fullSize.y, 1e-6) * 0.01;
    const nameLooksGround = /ground|plane00?1/i.test(mesh.name);
    if (flat && (footprint >= fullArea * 0.5 || nameLooksGround)) mesh.visible = false;
  }
}

function convertMaterial(
  material: THREE.Material,
  meshName: string,
  config: CarConfig,
): THREE.Material {
  if (material instanceof THREE.MeshBasicMaterial) {
    const fallback = config.materialColors
      ? /wheel/i.test(meshName)
        ? config.materialColors.wheels
        : config.materialColors.body
      : undefined;
    const isBlack = !material.map && material.color.getHex() === 0x000000;
    const std = new THREE.MeshStandardMaterial({
      name: material.name,
      color: isBlack && fallback !== undefined ? fallback : material.color.clone(),
      map: material.map ?? null,
      vertexColors: material.vertexColors,
      transparent: material.transparent,
      opacity: material.opacity,
      side: material.side,
      metalness: 0.5,
      roughness: 0.35,
      envMapIntensity: 1.0,
    });
    material.dispose();
    return std;
  }
  const phys = material as THREE.MeshPhysicalMaterial;
  if (phys.transmission && phys.transmission > 0) {
    phys.transmission = 0;
    phys.transparent = true;
    phys.opacity = Math.min(phys.opacity, 0.55);
    phys.depthWrite = false;
  }
  // Glass and translucent decals sit flush on the body; never write depth for them
  // so they cannot z-fight the panels or each other across frames.
  if (material.transparent && material.depthWrite) material.depthWrite = false;
  const pbr = material as THREE.MeshStandardMaterial;
  if ('envMapIntensity' in material) pbr.envMapIntensity = 1.0;
  return material;
}

function setupMeshes(root: THREE.Object3D, config: CarConfig) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Skinned cars (SLK 55, AMG GT3, Black Series) keep bind-pose bounds that can
    // drop the whole body at the screen edge; cars are cheap, so never cull them.
    mesh.frustumCulled = false;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => convertMaterial(m, mesh.name, config));
    } else if (mesh.material) {
      mesh.material = convertMaterial(mesh.material, mesh.name, config);
    }
  });
}

const WHEEL_PART_RE = /(?:wheel|rim[_ ]|tyre|tire|rotor)/i;
const WHEEL_SKIP_RE = /steering|caliper|brake|spare/i;
const WHEEL_ORDER: readonly (readonly [string, boolean])[] = [
  ['LF', true],
  ['RF', true],
  ['LB', false],
  ['RB', false],
];

/**
 * Group the modelled wheel meshes of a normalized GLB car under four pivots so they
 * can spin/steer independently of the body. Models with fused or missing wheel
 * geometry (e.g. stylized wheels merged per side) are left untouched.
 */
function buildWheelPivots(road: THREE.Group): void {
  road.updateMatrixWorld(true);
  const inv = road.matrixWorld.clone().invert();
  const items: { mesh: THREE.Mesh; center: THREE.Vector3; box: THREE.Box3 }[] = [];
  const bodyBoxes: THREE.Box3[] = [];
  road.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    let matched = false;
    for (let n: THREE.Object3D | null = o; n && n !== road; n = n.parent) {
      const name = n.name || '';
      if (WHEEL_SKIP_RE.test(name)) return;
      if (WHEEL_PART_RE.test(name)) matched = true;
    }
    const box = new THREE.Box3().setFromObject(mesh).applyMatrix4(inv);
    if (!matched) {
      bodyBoxes.push(box);
      return;
    }
    items.push({ mesh, center: box.getCenter(new THREE.Vector3()), box });
  });
  if (items.length < 4) return;
  const groups = new Map<string, { center: THREE.Vector3; nodes: THREE.Mesh[]; box: THREE.Box3 }>();
  for (const it of items) {
    const key = (it.center.x < 0 ? 'L' : 'R') + (it.center.z >= 0 ? 'F' : 'B');
    let g = groups.get(key);
    if (!g) {
      g = { center: new THREE.Vector3(), nodes: [], box: new THREE.Box3() };
      groups.set(key, g);
    }
    g.center.add(it.center);
    g.box.union(it.box);
    g.nodes.push(it.mesh);
  }
  if (groups.size !== 4 || !WHEEL_ORDER.every(([key]) => groups.has(key))) return;
  road.updateMatrixWorld(true);
  // Source models often model wheels slightly too wide/large for their arches; fit each
  // wheel inside the body's side envelope so tyres never poke through a fender.
  const WHEEL_FIT_SCALE = 0.93;
  for (const [key, front] of WHEEL_ORDER) {
    const g = groups.get(key)!;
    const center = g.center.clone().multiplyScalar(1 / g.nodes.length);
    const size = g.box.getSize(new THREE.Vector3());
    const radius = Math.max(size.y, size.z) / 2;
    let sideX = 0;
    for (const bb of bodyBoxes) {
      if (bb.max.z < g.box.min.z - radius * 0.5 || bb.min.z > g.box.max.z + radius * 0.5) continue;
      if (bb.max.y < g.box.min.y || bb.min.y > g.box.max.y) continue;
      sideX = Math.max(sideX, Math.abs(bb.min.x), Math.abs(bb.max.x));
    }
    const halfWidth = (size.x / 2) * WHEEL_FIT_SCALE;
    const sign = center.x < 0 ? -1 : 1;
    if (sideX > 0.1) center.x = sign * Math.min(Math.abs(center.x), Math.max(0.1, sideX - halfWidth - 0.015));
    const pivot = new THREE.Group();
    pivot.name = `WheelPivot_${key}`;
    pivot.userData.wheelPivot = true;
    pivot.userData.frontWheel = front;
    pivot.position.copy(center);
    pivot.scale.setScalar(WHEEL_FIT_SCALE);
    road.add(pivot);
    pivot.updateMatrixWorld(true);
    for (const node of g.nodes) pivot.attach(node);
  }
}

function collectWheelPivots(road: THREE.Object3D): GlbWheelPivot[] {
  const found = new Map<string, GlbWheelPivot>();
  road.traverse((o) => {
    if (!o.userData?.wheelPivot) return;
    const key = o.name.replace(/^WheelPivot_/, '');
    found.set(key, { node: o, base: o.quaternion.clone(), front: !!o.userData.frontWheel });
  });
  const out: GlbWheelPivot[] = [];
  for (const [key] of WHEEL_ORDER) {
    const w = found.get(key);
    if (w) out.push(w);
  }
  return out;
}

function buildVisual(config: CarConfig, scene: THREE.Group, glbWheels: GlbWheelPivot[] = []): CarVisual {
  const group = new THREE.Group();
  group.name = `Car_${config.id}`;
  group.add(scene);

  const halfLen = config.targetLength / 2;

  const headlight = new THREE.SpotLight(0xcfe6ff, 120, 70, 0.42, 0.7, 1.5);
  headlight.position.set(0, 0.02, halfLen - 0.3);
  headlight.target.position.set(0, -1.1, 22);
  group.add(headlight);
  group.add(headlight.target);

  const underglow = new THREE.PointLight(0x4a8cff, 2.0, 6, 2);
  underglow.position.set(0, -0.3, 0);
  group.add(underglow);

  const exhaustZ = -(halfLen - 0.08);
  const exhausts = [new THREE.Vector3(-0.3, -0.3, exhaustZ), new THREE.Vector3(0.3, -0.3, exhaustZ)];

  return {
    id: config.id,
    group,
    wheels: [],
    brakeLightMat: new THREE.MeshStandardMaterial(),
    headLightMat: new THREE.MeshStandardMaterial(),
    headlight,
    underglow,
    exhausts,
    glbWheels,
  };
}

function carAssetKey(id: string): string {
  return `car:${id}`;
}

async function loadCarSceneUncached(config: CarConfig): Promise<THREE.Group> {
  const key = carAssetKey(config.id);
  startAsset(key, `model ${config.name}`, 1);
  let buffer: ArrayBuffer;
  try {
    buffer = await loadCachedBinary(config.filePath, (f) => updateAsset(key, f * 0.88));
  } catch (err) {
    finishAsset(key);
    throw err;
  }
  let gltf: Awaited<ReturnType<typeof loader.parseAsync>>;
  try {
    // Parsing the GLB (geometry + embedded textures) is CPU work after the download.
    updateAsset(key, 0.9);
    gltf = await loader.parseAsync(buffer, '');
    updateAsset(key, 0.97);
  } catch (err) {
    finishAsset(key);
    throw err;
  }
  const root = gltf.scene;
  // The cockpit camera uses its own overlay, so the modelled interior is dead weight.
  const INTERIOR_RE = /interior|_int_|seat|steering|dashboard|pedal|dash_/i;
  root.traverse((o) => {
    if (INTERIOR_RE.test(o.name || '')) o.visible = false;
  });
  hideGroundPlanes(root);
  setupMeshes(root, config);

  // Spin the model so its nose points to +Z, then normalise scale and ground contact.
  const spin = new THREE.Group();
  spin.name = 'Normalized';
  spin.rotation.y = config.rotationOffset;
  spin.add(root);

  const initialBox = visibleBox(spin);
  const initialSize = initialBox.getSize(new THREE.Vector3());
  const length = Math.max(initialSize.x, initialSize.z);
  const lengthScale = config.targetLength / Math.max(length, 1e-6);
  const heightScale = config.targetHeight
    ? config.targetHeight / Math.max(initialSize.y, 1e-6)
    : lengthScale;
  // Uniform scale only: squash/stretch would distort the real model. When the
  // source proportions are flatter than a street car, height wins so it reads
  // at a believable height instead of looking flattened.
  const scale = Math.min(lengthScale, heightScale);
  spin.scale.setScalar(scale);

  const scaledBox = visibleBox(spin);
  const center = scaledBox.getCenter(new THREE.Vector3());
  spin.position.set(-center.x, -scaledBox.min.y, -center.z);

  // Wrapper puts the model's tyres at the road surface while the visual group origin
  // stays at the physics body centre (matches the procedural car convention).
  const road = new THREE.Group();
  road.name = 'RoadOffset';
  road.position.y = -BODY_ORIGIN_HEIGHT;
  road.add(spin);
  buildWheelPivots(road);
  finishAsset(key);

  return road;
}

/** Start parsing a car GLB into the shared cache without cloning it. */
export function preloadCar(id: string): Promise<void> {
  const config = (CAR_CONFIG_BY_ID as Record<string, CarConfig>)[id];
  if (!config) return Promise.resolve();
  let entry = cache.get(id);
  if (!entry) {
    const promise = loadCarSceneUncached(config);
    entry = { promise, users: 0, lastUsed: performance.now() };
    cache.set(id, entry);
    promise.then((scene) => { entry!.scene = scene; }).catch(() => {
      // A failed load should not poison the cache.
      if (cache.get(id) === entry) cache.delete(id);
    });
  }
  return entry.promise.then(() => undefined);
}

export async function getCarVisual(id: string): Promise<CarVisual> {
  const config = (CAR_CONFIG_BY_ID as Record<string, CarConfig>)[id];
  if (!config) throw new Error(`Unknown car id: ${id}`);
  await preloadCar(id);
  const entry = cache.get(id);
  if (!entry) throw new Error(`Car failed to load: ${id}`);
  // Each consumer gets its own group so the player and rivals sharing a model
  // can move and show/hide independently.
  // SkeletonUtils keeps skinned models (e.g. SLK 55) bound to their cloned bones.
  const road = cloneSkinned(await entry.promise) as THREE.Group;
  const visual = buildVisual(config, road, collectWheelPivots(road));
  visual.sharedResources = true;
  visual.carCacheId = id;
  entry.users++;
  entry.lastUsed = performance.now();
  trimCarCache();
  return visual;
}

/** Drop a consumer's reference to a cached car scene; unreferenced scenes may then be evicted. */
export function releaseCarVisual(visual: CarVisual): void {
  const id = visual.carCacheId;
  if (!id) return;
  visual.carCacheId = undefined;
  releaseCarById(id);
}

export function releaseCarById(id: string): void {
  const entry = cache.get(id);
  if (!entry) return;
  entry.users = Math.max(0, entry.users - 1);
  entry.lastUsed = performance.now();
  trimCarCache();
}

/** Kick off the network fetch + parse for every car in the roster. */
export function preloadAllCars(): Promise<void> {
  return Promise.all(CAR_CONFIGS.map((c) => preloadCar(c.id))).then(() => undefined);
}

export function isCarCached(id: string): boolean {
  return cache.has(id);
}

export function getCarCacheSize(): number {
  return cache.size;
}

/** Measure the normalized IRL-sized model in car-local space (road at y = 0). */
export async function measureCar(id: string): Promise<{
  id: string;
  length: number;
  width: number;
  height: number;
  minY: number;
  groupMinY: number;
  rotationOffset: number;
}> {
  const visual = await getCarVisual(id);
  const config = (CAR_CONFIG_BY_ID as Record<string, CarConfig>)[id];
  visual.group.updateMatrixWorld(true);
  const inv = visual.group.matrixWorld.clone().invert();
  const box = visualBox(visual.group, inv);
  const size = box.getSize(new THREE.Vector3());
  return {
    id,
    length: size.z,
    width: size.x,
    height: size.y,
    minY: box.min.y + BODY_ORIGIN_HEIGHT,
    groupMinY: box.min.y,
    rotationOffset: config.rotationOffset,
  };
}

/** Empty visual used while the first GLB is still streaming in. */
export function createPendingCarVisual(): CarVisual {
  const group = new THREE.Group();
  const headlight = new THREE.SpotLight(0xcfe6ff, 120, 70, 0.42, 0.7, 1.5);
  headlight.position.set(0, 0.02, 2);
  headlight.target.position.set(0, -1.1, 22);
  group.add(headlight, headlight.target);
  const underglow = new THREE.PointLight(0x4a8cff, 2.0, 6, 2);
  underglow.position.set(0, -0.3, 0);
  group.add(underglow);
  return {
    id: '',
    group,
    wheels: [],
    brakeLightMat: new THREE.MeshStandardMaterial(),
    headLightMat: new THREE.MeshStandardMaterial(),
    headlight,
    underglow,
    exhausts: [],
  };
}

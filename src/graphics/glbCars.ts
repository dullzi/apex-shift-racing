import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { BODY_ORIGIN_HEIGHT } from './carModels';
import type { CarVisual } from './carMesh';
import { CAR_CONFIGS, CAR_CONFIG_BY_ID, CAR_IDS, type CarConfig } from './carsConfig';

export type { CarConfig };
export { CAR_CONFIGS, CAR_CONFIG_BY_ID, CAR_IDS };

const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Group>>();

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
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => convertMaterial(m, mesh.name, config));
    } else if (mesh.material) {
      mesh.material = convertMaterial(mesh.material, mesh.name, config);
    }
  });
}

function buildVisual(config: CarConfig, scene: THREE.Group): CarVisual {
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
  };
}

async function loadCarSceneUncached(config: CarConfig): Promise<THREE.Group> {
  const gltf = await loader.loadAsync(config.filePath);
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

  return road;
}

/** Start parsing a car GLB into the shared cache without cloning it. */
export function preloadCar(id: string): Promise<void> {
  const config = (CAR_CONFIG_BY_ID as Record<string, CarConfig>)[id];
  if (!config) return Promise.resolve();
  let pending = cache.get(id);
  if (!pending) {
    pending = loadCarSceneUncached(config);
    cache.set(id, pending);
    // A failed load should not poison the cache.
    pending.catch(() => {
      if (cache.get(id) === pending) cache.delete(id);
    });
  }
  return pending.then(() => undefined);
}

export async function getCarVisual(id: string): Promise<CarVisual> {
  const config = (CAR_CONFIG_BY_ID as Record<string, CarConfig>)[id];
  if (!config) throw new Error(`Unknown car id: ${id}`);
  await preloadCar(id);
  const pending = cache.get(id);
  if (!pending) throw new Error(`Car failed to load: ${id}`);
  // Each consumer gets its own group so the player and rivals sharing a model
  // can move and show/hide independently.
  // SkeletonUtils keeps skinned models (e.g. SLK 55) bound to their cloned bones.
  const road = cloneSkinned(await pending) as THREE.Group;
  const visual = buildVisual(config, road);
  visual.sharedResources = true;
  return visual;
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

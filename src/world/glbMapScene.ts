import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GlbMapDef } from './glbMaps';
import type { GlbRoadSurface } from './glbRoad';
import { loadCachedBinary } from '../core/assetCache';
import { finishAsset, startAsset, updateAsset } from '../core/assetProgress';
import type { GlbHazardMesh } from './hazards';

const loader = new GLTFLoader();

const FOLIAGE_RE = /foliage|leaf|leaves|plant|grass|tree|bush|ivy/i;
/** Mesh/node names that mark a real hazard prop or surface (used for collision/zone detection). */
const HAZARD_NODE_RE = /^(WET_Puddle\d*|Puddle_\d+|Puddle\d+|Oil_\d+|WET_Oil|Detail\d*_oil_?-?\d*|.*slick.*|Ramp_\d+|Barrel_\d+|INST_barrel_[\d_-]+|Log_\d+)$/i;

interface AmbientAnim {
  nodes: THREE.Object3D[];
  base: Array<{ pos: THREE.Vector3; rot: THREE.Euler }>;
  spec: Record<string, any>;
  phase: number;
}

export interface LoadedGlbMap {
  id: string;
  group: THREE.Group;
  /** World-space triangulation of the drivable road, when the map's road meshes were found. */
  road: GlbRoadSurface | null;
  /** Hazard meshes detected in the GLB by name (puddles, oil, ramps, barrels, logs). */
  hazards: GlbHazardMesh[];
  /** Resolve a named hazard node so dynamic props can be moved by physics. */
  getHazardNode(name: string): THREE.Object3D | null;
  update(dt: number, elapsed: number, target?: THREE.Vector3): void;
  /** Cap how many pooled street lights stay lit (0 disables them). */
  setLightBudget(count: number): void;
  dispose(): void;
  stats: { instances: number; meshesCollapsed: number; lights: number };
}

function extractRoadMesh(root: THREE.Object3D, pattern: RegExp): GlbRoadSurface | null {
  const positions: number[] = [];
  const indices: number[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !pattern.test(mesh.name || '')) return;
    const geo = mesh.geometry;
    if (!geo || !geo.getAttribute('position')) return;
    const pos = geo.getAttribute('position');
    const base = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, v.y, v.z);
    }
    const idx = geo.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(base + idx.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(base + i);
    }
  });
  if (!indices.length) return null;
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

function disposeObject(root: THREE.Object3D) {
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

function buildAmbient(root: THREE.Object3D, animations: unknown): AmbientAnim[] {
  if (!Array.isArray(animations)) return [];
  const byPrefix = new Map<string, THREE.Object3D[]>();
  root.traverse((o) => {
    const name = o.name || '';
    if (!name) return;
    byPrefix.set(name, [...(byPrefix.get(name) ?? []), o]);
  });
  const result: AmbientAnim[] = [];
  for (const raw of animations) {
    if (!raw || typeof raw !== 'object') continue;
    const spec = raw as Record<string, any>;
    const prefix = typeof spec.prefix === 'string' ? spec.prefix : '';
    if (!prefix) continue;
    const nodes: THREE.Object3D[] = [];
    for (const [name, list] of byPrefix) {
      if (name.startsWith(prefix)) nodes.push(...list);
    }
    if (!nodes.length) continue;
    result.push({
      nodes,
      base: nodes.map((n) => ({ pos: n.position.clone(), rot: n.rotation.clone() })),
      spec,
      phase: 0,
    });
  }
  return result;
}

interface LightSite {
  pos: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  distance: number;
}

function collectLightSites(raw: unknown): LightSite[] {
  if (!Array.isArray(raw)) return [];
  const sites: LightSite[] = [];
  for (const entry of raw) {
    const o = entry as Record<string, any>;
    const p = Array.isArray(o?.position) ? o.position : null;
    if (!p || p.length < 3) continue;
    sites.push({
      pos: new THREE.Vector3(Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0),
      color: new THREE.Color(typeof o.color === 'string' ? o.color : 0xffb454),
      intensity: Math.min(60, (Number(o.intensity) || 40) * 0.35),
      distance: Math.min(38, Number(o.distance) || 28),
    });
  }
  return sites;
}

/** Grid cell size (metres) for splitting instanced props so frustum culling can drop far ones. */
const INSTANCE_CELL = 96;

function cellKey(x: number, z: number): string {
  return `${Math.floor(x / INSTANCE_CELL)},${Math.floor(z / INSTANCE_CELL)}`;
}

function nodeAnimated(root: THREE.Object3D, o: THREE.Object3D, animatedPrefixes: string[]): boolean {
  for (let n: THREE.Object3D | null = o; n && n !== root.parent; n = n.parent) {
    if (n.name) for (const prefix of animatedPrefixes) if (n.name.startsWith(prefix)) return true;
  }
  return false;
}

/** Split one InstancedMesh's instances into spatial cells (world-space matrices). */
function splitInstanced(
  root: THREE.Object3D,
  im: THREE.InstancedMesh,
  animatedPrefixes: string[],
): number {
  im.updateMatrixWorld(true);
  // An animated instanced node moves as a whole; keep it intact and recalculate its matrix every frame.
  if (nodeAnimated(root, im, animatedPrefixes) || im.count <= 12) {
    im.frustumCulled = true;
    return 0;
  }
  const mat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const pos = new THREE.Vector3();
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < im.count; i++) {
    im.getMatrixAt(i, mat);
    worldMat.multiplyMatrices(im.matrixWorld, mat);
    pos.setFromMatrixPosition(worldMat);
    const key = cellKey(pos.x, pos.z);
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  }
  if (buckets.size <= 1) {
    im.frustumCulled = true;
    return 0;
  }
  const geometry = im.geometry;
  const material = im.material as THREE.Material;
  let chunks = 0;
  for (const indices of buckets.values()) {
    const chunk = new THREE.InstancedMesh(geometry, material, indices.length);
    chunk.name = im.name;
    for (let k = 0; k < indices.length; k++) {
      im.getMatrixAt(indices[k], mat);
      worldMat.multiplyMatrices(im.matrixWorld, mat).premultiply(rootInv);
      chunk.setMatrixAt(k, worldMat);
    }
    chunk.instanceMatrix.needsUpdate = true;
    chunk.castShadow = im.castShadow && indices.length <= 24;
    chunk.receiveShadow = im.receiveShadow;
    chunk.frustumCulled = true;
    root.add(chunk);
    chunks++;
  }
  im.removeFromParent();
  return chunks;
}

function chunkGpuInstances(root: THREE.Object3D, animatedPrefixes: string[]): number {
  const instanced: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) instanced.push(o as THREE.InstancedMesh);
  });
  let chunks = 0;
  for (const im of instanced) chunks += splitInstanced(root, im, animatedPrefixes);
  return chunks;
}

/**
 * Drop node-tree branches left empty after instancing. The renderer walks every
 * node each frame, so pruning tens of thousands of empty empties saves CPU time.
 */
function pruneEmptyBranches(root: THREE.Object3D, animatedPrefixes: string[], animatedNames: Set<string>) {
  const visit = (o: THREE.Object3D): boolean => {
    let hasChild = false;
    for (let i = o.children.length - 1; i >= 0; i--) {
      if (visit(o.children[i])) hasChild = true;
      else o.remove(o.children[i]);
    }
    if ((o as THREE.Mesh).isMesh) return true;
    if (o.name && (animatedNames.has(o.name) || animatedPrefixes.some((prefix) => o.name.startsWith(prefix)))) return true;
    return hasChild;
  };
  for (let i = root.children.length - 1; i >= 0; i--) {
    if (!visit(root.children[i])) root.remove(root.children[i]);
  }
}

/**
 * Collapse repeated static props that share the exact same geometry + material
 * into InstancedMeshes to cut draw calls on the huge GLB node trees. Groups are
 * split per world cell so off-screen clusters are frustum-culled.
 */
function collapseInstances(root: THREE.Object3D, animatedPrefixes: string[]): { instances: number; meshesCollapsed: number } {
  const groups = new Map<string, THREE.Mesh[]>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as any).isSkinnedMesh || (mesh as any).isInstancedMesh) return;
    if (!mesh.geometry || !mesh.material) return;
    if (HAZARD_NODE_RE.test(mesh.name || '')) return;
    if (Array.isArray(mesh.material) || mesh.geometry.morphAttributes?.position?.length) return;
    if (nodeAnimated(root, mesh, animatedPrefixes)) return;
    const p = mesh.matrixWorld.elements;
    const key = `${mesh.geometry.uuid}|${(mesh.material as THREE.Material).uuid}|${cellKey(p[12], p[14])}|${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}`;
    const list = groups.get(key);
    if (list) list.push(mesh);
    else groups.set(key, [mesh]);
  });
  let instances = 0;
  let meshesCollapsed = 0;
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const first = list[0];
    const inst = new THREE.InstancedMesh(first.geometry, first.material as THREE.Material, list.length);
    inst.castShadow = first.castShadow && list.length <= 24;
    inst.receiveShadow = first.receiveShadow;
    inst.frustumCulled = true;
    for (let i = 0; i < list.length; i++) {
      inst.setMatrixAt(i, list[i].matrixWorld);
      list[i].removeFromParent();
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
    instances++;
    meshesCollapsed += list.length;
  }
  return { instances, meshesCollapsed };
}

const preloadCache = new Map<string, Promise<LoadedGlbMap>>();

/** Fetch and build a map ahead of time (e.g. while the player browses tracks). */
export function preloadGlbMap(def: GlbMapDef, envIntensity: number, lampScale = 1, anisotropy = 1): Promise<LoadedGlbMap> {
  let pending = preloadCache.get(def.id);
  if (!pending) {
    pending = buildGlbMap(def, envIntensity, lampScale, anisotropy);
    preloadCache.set(def.id, pending);
    pending.catch(() => {
      if (preloadCache.get(def.id) === pending) preloadCache.delete(def.id);
    });
    // Keep a small LRU of prebuilt scenes so hopping between track cards never
    // reparses the same GLB repeatedly.
    for (const [id, queued] of [...preloadCache]) {
      if (preloadCache.size <= 6) break;
      if (id === def.id) continue;
      preloadCache.delete(id);
      queued.then((visual) => visual.dispose()).catch(() => {});
    }
  }
  return pending;
}

/** Drop preloaded maps the player did not pick so their GPU memory is freed. */
export function releasePreloadedGlbMaps(keepId?: string) {
  for (const [id, pending] of [...preloadCache]) {
    if (id === keepId) continue;
    preloadCache.delete(id);
    pending.then((visual) => visual.dispose()).catch(() => {});
  }
}

export async function loadGlbMap(def: GlbMapDef, envIntensity: number, lampScale = 1, anisotropy = 1): Promise<LoadedGlbMap> {
  const pending = preloadCache.get(def.id);
  if (pending) {
    preloadCache.delete(def.id);
    return pending;
  }
  return buildGlbMap(def, envIntensity, lampScale, anisotropy);
}

async function buildGlbMap(def: GlbMapDef, envIntensity: number, lampScale = 1, anisotropy = 1): Promise<LoadedGlbMap> {
  const key = `map:${def.id}`;
  startAsset(key, `lintasan ${def.name ?? def.id}`, 2);
  let gltf: Awaited<ReturnType<typeof loader.parseAsync>>;
  try {
    const buffer = await loadCachedBinary(def.glb, (f) => updateAsset(key, f * 0.85));
    updateAsset(key, 0.88);
    gltf = await loader.parseAsync(buffer, '');
    updateAsset(key, 0.96);
  } catch (err) {
    finishAsset(key);
    throw err;
  }
  const group = new THREE.Group();
  group.name = `GlbMap_${def.id}`;
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    // Static world: freeze local matrices so huge GLB node trees (40k+ nodes) cost nothing per frame.
    o.matrixAutoUpdate = false;
    if (!mesh.isMesh) return;
    // Only small props cast real-time shadows; giant terrain/road meshes would double the
    // draw calls in the shadow pass for almost no visible gain.
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    const r = mesh.geometry.boundingSphere ? mesh.geometry.boundingSphere.radius : 0;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    // Huge terrain/road shells add little visible shadow but double their vertex cost.
    mesh.castShadow = r < 10 && !mats.some((m) => m && m.transparent && m.opacity < 0.99);
    mesh.receiveShadow = true;
    for (const mat of mats) {
      if (!mat) continue;
      const std = mat as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        std.envMapIntensity = envIntensity;
        std.needsUpdate = true;
      }
      // Alpha-blended foliage cards are sorted and depth-write-off per frame; an alpha
      // cutout is cheaper, z-correct and lets the early-z test reject occluded pixels.
      if (mat.transparent && mat.opacity < 0.999 && mat.alphaTest === 0 && FOLIAGE_RE.test(mat.name || '')) {
        mat.transparent = false;
        mat.alphaTest = 0.5;
        mat.depthWrite = true;
        mat.needsUpdate = true;
      }
      for (const value of Object.values(mat)) {
        const tex = value as THREE.Texture;
        if (tex && (tex as any).isTexture && anisotropy > 1) {
          tex.anisotropy = anisotropy;
          tex.needsUpdate = true;
        }
      }
    }
  });
  const cfg = def.config as Record<string, any>;
  const animatedPrefixes: string[] = [];
  if (Array.isArray(cfg.animations)) {
    for (const a of cfg.animations) if (typeof a?.prefix === 'string') animatedPrefixes.push(a.prefix);
  }
  if (Array.isArray(cfg.ambient?.spin)) {
    for (const s of cfg.ambient.spin) if (typeof s === 'string') animatedPrefixes.push(s);
  }
  // Extract the road triangulation before instance collapsing renames/merges mesh nodes.
  const road = extractRoadMesh(root, def.roadPattern);
  // Capture named hazard meshes and their world-space bounds before collapsing instances.
  const hazardNodes = new Map<string, THREE.Object3D>();
  const hazards: GlbHazardMesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.name || !HAZARD_NODE_RE.test(mesh.name)) return;
    hazardNodes.set(mesh.name, mesh);
    const box = new THREE.Box3().setFromObject(mesh);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    hazards.push({ name: mesh.name, x: c.x, y: c.y, z: c.z, sizeX: s.x, sizeY: s.y, sizeZ: s.z });
  });
  // Animated instanced nodes must stay whole; split the rest per world cell for culling.
  const gpuChunks = chunkGpuInstances(root, animatedPrefixes);
  const collapsed = collapseInstances(root, animatedPrefixes);
  const animatedNames = new Set<string>();
  for (const clip of gltf.animations ?? []) {
    for (const track of clip.tracks) animatedNames.add(track.name.split('.')[0]);
  }
  pruneEmptyBranches(root, animatedPrefixes, animatedNames);
  group.add(root);

  let mixer: THREE.AnimationMixer | null = null;
  if (gltf.animations && gltf.animations.length) {
    mixer = new THREE.AnimationMixer(root);
    for (const clip of gltf.animations) mixer.clipAction(clip).play();
  }

  const ambient = buildAmbient(root, cfg.animations);
  for (const a of ambient) for (const n of a.nodes) n.matrixAutoUpdate = true;
  if (!ambient.length && Array.isArray((cfg as any).ambient?.spin)) {
    // configs without a node animation list still describe spinning hazards
    const spins = (cfg as any).ambient.spin as unknown[];
    if (spins.some((_, i) => typeof spins[i] === 'string')) {
      buildAmbient(root, spins.map((prefix) => ({ prefix, type: 'spin', axis: 'y', rpm: 20 })));
    }
  }

  // Pooled street/billboard point lights: only the lamps nearest the car are live.
  const LIGHT_POOL = 6;
  const lightSites = collectLightSites(cfg.lights);
  const pool: THREE.PointLight[] = [];
  for (let i = 0; i < Math.min(LIGHT_POOL, lightSites.length); i++) {
    const l = new THREE.PointLight(0xffffff, 0, 28, 2);
    group.add(l);
    pool.push(l);
  }
  let lightTimer = 0;
  let lightBudget = pool.length;

  let time = 0;
  finishAsset(key);
  return {
    id: def.id,
    group,
    road,
    hazards,
    getHazardNode(name: string) {
      return hazardNodes.get(name) ?? null;
    },
    stats: { instances: collapsed.instances + gpuChunks, meshesCollapsed: collapsed.meshesCollapsed, lights: pool.length },
    setLightBudget(count: number) {
      lightBudget = Math.max(0, Math.min(pool.length, count));
    },
    update(dt: number, _elapsed: number, target?: THREE.Vector3) {
      time += dt;
      if (pool.length && target) {
        lightTimer -= dt;
        if (lightTimer <= 0) {
          lightTimer = 0.15;
          const nearest = lightSites
            .map((s, i) => ({ i, d: (s.pos.x - target.x) ** 2 + (s.pos.z - target.z) ** 2 }))
            .sort((a, b) => a.d - b.d)
            .slice(0, pool.length);
          for (let k = 0; k < pool.length; k++) {
            const hit = nearest[k];
            const light = pool[k];
            // Keep lights visible and dim them to 0 instead: changing the scene's
            // visible light count forces three.js to recompile every material.
            if (!hit || k >= lightBudget || lampScale <= 0.01) {
              light.intensity = 0;
              continue;
            }
            const site = lightSites[hit.i];
            light.position.copy(site.pos);
            light.color.copy(site.color);
            light.distance = site.distance;
            light.intensity = site.intensity * lampScale;
          }
        }
      }
      if (mixer) mixer.update(dt);
      for (const a of ambient) {
        const { spec, nodes, base } = a;
        const period = typeof spec.period === 'number' && spec.period > 0 ? spec.period : 1;
        const w = (Math.PI * 2) / period;
        const s = Math.sin(time * w);
        if (spec.type === 'spin') {
          const rpm = typeof spec.rpm === 'number' ? spec.rpm : 10;
          for (let i = 0; i < nodes.length; i++) nodes[i].rotation.y += (rpm / 60) * Math.PI * 2 * dt;
        } else if (spec.type === 'bob') {
          const h = typeof spec.height === 'number' ? spec.height : 0.3;
          for (let i = 0; i < nodes.length; i++) {
            nodes[i].position.y = base[i].pos.y + s * h;
            nodes[i].rotation.z = base[i].rot.z + Math.sin(time * w * 0.6 + i) * 0.03;
          }
        } else if (spec.type === 'swing' || spec.type === 'flutter') {
          const angle = typeof spec.angle === 'number' ? spec.angle : 0.1;
          const axis = spec.axis === 'x' ? 'x' : spec.axis === 'z' ? 'z' : 'y';
          for (let i = 0; i < nodes.length; i++) {
            nodes[i].rotation[axis] = base[i].rot[axis] + s * angle;
          }
        }
      }
    },
    dispose() {
      mixer?.stopAllAction();
      mixer = null;
      disposeObject(group);
      group.removeFromParent();
    },
  };
}

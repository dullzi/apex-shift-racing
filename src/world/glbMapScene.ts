import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GlbMapDef } from './glbMaps';
import type { GlbRoadSurface } from './glbRoad';

const loader = new GLTFLoader();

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
  update(dt: number, elapsed: number, target?: THREE.Vector3): void;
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

/**
 * Collapse repeated static props that share the exact same geometry + material
 * into a single InstancedMesh to cut draw calls on the huge GLB node trees.
 */
function collapseInstances(root: THREE.Object3D, animatedPrefixes: string[]): { instances: number; meshesCollapsed: number } {
  const groups = new Map<string, THREE.Mesh[]>();
  const animated = (o: THREE.Object3D | null): boolean => {
    for (let n: THREE.Object3D | null = o; n && n !== root.parent; n = n.parent) {
      if (n.name) for (const prefix of animatedPrefixes) if (n.name.startsWith(prefix)) return true;
    }
    return false;
  };
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as any).isSkinnedMesh || !mesh.geometry || !mesh.material) return;
    if (Array.isArray(mesh.material) || mesh.geometry.morphAttributes?.position?.length) return;
    if (animated(mesh)) return;
    const key = `${mesh.geometry.uuid}|${mesh.material.uuid}|${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}`;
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
    inst.castShadow = first.castShadow;
    inst.receiveShadow = first.receiveShadow;
    inst.frustumCulled = false;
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

export async function loadGlbMap(def: GlbMapDef, envIntensity: number, lampScale = 1, anisotropy = 1): Promise<LoadedGlbMap> {
  const gltf = await loader.loadAsync(def.glb);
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
    mesh.castShadow = r < 16;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const std = mat as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        std.envMapIntensity = envIntensity;
        std.needsUpdate = true;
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
  const collapsed = collapseInstances(root, animatedPrefixes);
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
    l.visible = false;
    group.add(l);
    pool.push(l);
  }
  let lightTimer = 0;

  let time = 0;
  return {
    id: def.id,
    group,
    road,
    stats: { instances: collapsed.instances, meshesCollapsed: collapsed.meshesCollapsed, lights: pool.length },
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
            if (!hit || lampScale <= 0.01) {
              light.visible = false;
              continue;
            }
            const site = lightSites[hit.i];
            light.visible = true;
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

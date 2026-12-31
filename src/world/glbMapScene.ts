import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GlbMapDef } from './glbMaps';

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
  update(dt: number, elapsed: number): void;
  dispose(): void;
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

export async function loadGlbMap(def: GlbMapDef, envIntensity: number): Promise<LoadedGlbMap> {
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
    }
  });
  group.add(root);

  let mixer: THREE.AnimationMixer | null = null;
  if (gltf.animations && gltf.animations.length) {
    mixer = new THREE.AnimationMixer(root);
    for (const clip of gltf.animations) mixer.clipAction(clip).play();
  }

  const cfg = def.config as Record<string, any>;
  const ambient = buildAmbient(root, cfg.animations);
  for (const a of ambient) for (const n of a.nodes) n.matrixAutoUpdate = true;
  if (!ambient.length && Array.isArray((cfg as any).ambient?.spin)) {
    // configs without a node animation list still describe spinning hazards
    const spins = (cfg as any).ambient.spin as unknown[];
    if (spins.some((_, i) => typeof spins[i] === 'string')) {
      buildAmbient(root, spins.map((prefix) => ({ prefix, type: 'spin', axis: 'y', rpm: 20 })));
    }
  }

  let time = 0;
  return {
    id: def.id,
    group,
    update(dt: number) {
      time += dt;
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

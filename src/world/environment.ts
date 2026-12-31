import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createSurfaceTextures } from '../graphics/textures';
import {
  barrierOffsetAt,
  distanceToShortcut,
  sampleAtDistance,
  type TrackData,
} from './track';
import { MAP_THEMES, type MapTheme } from './mapThemes';

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

function makeKerbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#7d2526';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#b3aea1';
  ctx.fillRect(0, 64, 64, 64);
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = `rgba(${22 + Math.random() * 30},${20 + Math.random() * 24},${16 + Math.random() * 20},${0.14 + Math.random() * 0.34})`;
    ctx.fillRect(Math.random() * 64, Math.random() * 128, 2 + Math.random() * 7, 2 + Math.random() * 5);
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(0, 62, 64, 4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeChevronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#f59e0b';
  for (const dx of [-36, 0, 36]) {
    ctx.beginPath();
    ctx.moveTo(52 + dx, 4);
    ctx.lineTo(92 + dx, 32);
    ctx.lineTo(52 + dx, 60);
    ctx.lineTo(74 + dx, 60);
    ctx.lineTo(114 + dx, 32);
    ctx.lineTo(74 + dx, 4);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWindowTexture(hue: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = `hsl(${hue}, 22%, 8%)`;
  ctx.fillRect(0, 0, 256, 512);

  const cols = 14;
  const rows = 32;
  const padX = 5;
  const padY = 4;
  const winW = 256 / cols - padX;
  const winH = 512 / rows - padY;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const roll = Math.random();
      if (roll > 0.88) {
        const warm = Math.random() > 0.36;
        ctx.fillStyle = warm
          ? `rgba(255, 204, 140, ${0.3 + Math.random() * 0.35})`
          : `rgba(176, 206, 236, ${0.28 + Math.random() * 0.32})`;
      } else if (roll > 0.855) {
        ctx.fillStyle = `rgba(120, 140, 176, ${0.25 + Math.random() * 0.15})`;
      } else {
        ctx.fillStyle = `rgba(${14 + Math.random() * 8},${18 + Math.random() * 8},${28 + Math.random() * 10},0.96)`;
      }
      ctx.fillRect(c * (winW + padX) + padX / 2, r * (winH + padY) + padY / 2, winW, winH);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/** Ribbon between two lateral offsets along the whole circuit, with stripe UVs. */
function buildStripeRibbon(
  track: TrackData,
  innerOffset: number,
  outerOffset: number,
  yOffset: number,
  metresPerStripe: number,
  side: 1 | -1,
): THREE.BufferGeometry {
  const n = track.samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];
  for (let k = 0; k <= n; k++) {
    const sm = track.samples[k % n];
    const ai = innerOffset * side;
    const bi = outerOffset * side;
    const ax = sm.pos.x + sm.right.x * ai;
    const az = sm.pos.z + sm.right.z * ai;
    const bx = sm.pos.x + sm.right.x * bi;
    const bz = sm.pos.z + sm.right.z * bi;
    const y = sm.pos.y + yOffset;
    positions.set([ax, y, az, bx, y, bz], k * 6);
    const v = (k === n ? track.length : sm.s) / metresPerStripe;
    uvs.set([0, v, 1, v], k * 4);
    if (k < n) {
      const i = k * 2;
      indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Thin metal band following the barrier line (the guardrail rail). */
function buildRailRibbon(track: TrackData, side: 1 | -1, yLow: number, yHigh: number, inset: number): THREE.BufferGeometry {
  const n = track.samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const indices: number[] = [];
  for (let k = 0; k <= n; k++) {
    const sm = track.samples[k % n];
    const off = (barrierOffsetAt(track, sm.s) - inset) * side;
    const x = sm.pos.x + sm.right.x * off;
    const z = sm.pos.z + sm.right.z * off;
    positions.set([x, sm.pos.y + yLow, z, x, sm.pos.y + yHigh, z], k * 6);
    if (k < n) {
      const i = k * 2;
      // skip the rail where the barrier is opened for the shortcut
      const next = track.samples[(k + 1) % n];
      const nx = next.pos.x + next.right.x * (barrierOffsetAt(track, next.s) - inset) * side;
      const nz = next.pos.z + next.right.z * (barrierOffsetAt(track, next.s) - inset) * side;
      const gap = distanceToShortcut(track, x, z) <= (track.shortcut?.halfWidth ?? -1) + 1.2 || distanceToShortcut(track, nx, nz) <= (track.shortcut?.halfWidth ?? -1) + 1.2;
      if (!gap) indices.push(i, i + 1, i + 3, i, i + 3, i + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildingGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z (4 verts each).
  const uSpan = [d, d, w, w, w, w];
  for (let f = 0; f < 6; f++) {
    const uRepeat = Math.max(1, Math.round(uSpan[f] / 22));
    const vRepeat = f === 2 || f === 3 ? 1 : Math.max(1, Math.round(h / 56));
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * uRepeat, uv.getY(idx) * vRepeat);
    }
  }
  return g;
}

/** Night-city equirectangular sky used as the PBR reflection environment. */
export function createNightEnvironmentTexture(theme: MapTheme = MAP_THEMES.downtown): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  const [top, upper, horizon, below] = theme.sky;
  sky.addColorStop(0, top);
  sky.addColorStop(0.42, upper);
  sky.addColorStop(0.52, horizon);
  sky.addColorStop(0.58, below);
  sky.addColorStop(1, top);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  // horizon glow bands (city haze)
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * W;
    const w = 20 + Math.random() * 70;
    const warm = Math.random() > 0.5;
    const grad = ctx.createRadialGradient(x, H * 0.5, 2, x, H * 0.5, w);
    grad.addColorStop(0, warm ? 'rgba(255, 186, 120, 0.55)' : 'rgba(110, 200, 255, 0.5)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - w, H * 0.5 - w, w * 2, w * 2);
  }
  // a few bright points for specular highlights in puddles
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * W;
    const y = H * (0.44 + Math.random() * 0.12);
    const r = 0.6 + Math.random() * 1.8;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255, 226, 180, 0.95)' : 'rgba(190, 232, 255, 0.95)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface LampSite {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

// ---------------------------------------------------------------------------
// City: buildings, billboards, streetlights, guardrails, kerbs, overpasses
// ---------------------------------------------------------------------------

export interface CityEnvironment {
  group: THREE.Group;
  /** Re-assign the small pool of real point lights to the lamps nearest the car. */
  update(target: THREE.Vector3, time?: number): void;
  dispose(): void;
}

const TEXTURE_COUNT = 3;

export function createCityEnvironment(
  track: TrackData,
  renderer: THREE.WebGLRenderer,
  theme: MapTheme = MAP_THEMES.downtown,
): CityEnvironment {
  const group = new THREE.Group();
  group.name = 'City_Environment';
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // --- Kerbs (red/white) on both road edges ---------------------------------
  const kerbTex = makeKerbTexture();
  kerbTex.anisotropy = maxAniso;
  const facadeTex = createSurfaceTextures();
  const facadeNormal = facadeTex.facadeNormal.clone();
  facadeNormal.needsUpdate = true;
  const kerbMat = new THREE.MeshLambertMaterial({
    map: kerbTex,
    normalMap: facadeTex.curbNormal.clone(),
    normalScale: new THREE.Vector2(0.5, 0.5),
  });
  kerbMat.normalMap!.needsUpdate = true;
  for (const side of [-1, 1] as const) {
    const inner = track.halfWidth - 0.15;
    const outer = track.halfWidth + 0.62;
    const geo = buildStripeRibbon(track, Math.min(inner, outer), Math.max(inner, outer), 0.035, 1.3, side);
    const mesh = new THREE.Mesh(geo, kerbMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // --- Guardrail rails + posts along the barrier line ------------------------
  const railMat = new THREE.MeshStandardMaterial({ color: 0xa9b4c6, metalness: 0.9, roughness: 0.3 });
  for (const side of [-1, 1] as const) {
    group.add(new THREE.Mesh(buildRailRibbon(track, side, 0.5, 0.72, 0.02), railMat));
    group.add(new THREE.Mesh(buildRailRibbon(track, side, 0.84, 1.02, 0.02), railMat));
  }

  const postSites: { x: number; y: number; z: number; yaw: number }[] = [];
  for (let s = 0; s < track.length; s += 9) {
    const sm = sampleAtDistance(track, s);
    for (const side of [-1, 1] as const) {
      const off = barrierOffsetAt(track, s) + 0.28;
      const x = sm.pos.x + sm.right.x * side * off;
      const z = sm.pos.z + sm.right.z * side * off;
      if (distanceToShortcut(track, x, z) < (track.shortcut?.halfWidth ?? -1) + 0.6) continue;
      postSites.push({ x, y: sm.pos.y, z, yaw: Math.atan2(sm.tangent.x, sm.tangent.z) });
    }
  }
  const postGeo = new THREE.BoxGeometry(0.14, 1.12, 0.14);
  postGeo.translate(0, 0.56, 0);
  const postMat = new THREE.MeshLambertMaterial({ color: 0x39404f });
  const posts = new THREE.InstancedMesh(postGeo, postMat, postSites.length);
  const dummy = new THREE.Object3D();
  postSites.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);
  });
  posts.instanceMatrix.needsUpdate = true;
  posts.castShadow = false;
  group.add(posts);

  // --- Chevron signs on the outside of the corners ---------------------------
  const chevronTex = makeChevronTexture();
  const chevronMat = new THREE.MeshLambertMaterial({
    map: chevronTex,
    emissiveMap: chevronTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.45,
    side: THREE.DoubleSide,
  });
  const chevronSites: { x: number; y: number; z: number; lookX: number; lookZ: number }[] = [];
  for (let s = 0; s < track.length; s += 14) {
    const sm = sampleAtDistance(track, s);
    if (Math.abs(sm.curvature) < 0.0075) continue;
    const outerSide = sm.curvature > 0 ? -1 : 1;
    const off = barrierOffsetAt(track, s) + 0.7;
    const x = sm.pos.x + sm.right.x * outerSide * off;
    const z = sm.pos.z + sm.right.z * outerSide * off;
    if (distanceToShortcut(track, x, z) < (track.shortcut?.halfWidth ?? -1) + 1) continue;
    chevronSites.push({ x, y: sm.pos.y + 1.65, z, lookX: x - sm.tangent.x * 10, lookZ: z - sm.tangent.z * 10 });
  }
  if (chevronSites.length) {
    const chevGeo = new THREE.PlaneGeometry(1.5, 0.75);
    const chevrons = new THREE.InstancedMesh(chevGeo, chevronMat, chevronSites.length);
    chevronSites.forEach((c, i) => {
      dummy.position.set(c.x, c.y, c.z);
      dummy.scale.setScalar(1);
      dummy.lookAt(c.lookX, c.y, c.lookZ);
      dummy.updateMatrix();
      chevrons.setMatrixAt(i, dummy.matrix);
    });
    chevrons.instanceMatrix.needsUpdate = true;
    group.add(chevrons);
  }

  // --- Buildings with lit windows, scattered along and around the circuit ------
  const windowTextures = [makeWindowTexture(215), makeWindowTexture(226), makeWindowTexture(202)];
  for (const tex of windowTextures) tex.anisotropy = maxAniso;
  const buckets: THREE.BufferGeometry[][] = Array.from({ length: TEXTURE_COUNT }, () => []);
  const farBuckets: THREE.BufferGeometry[][] = Array.from({ length: TEXTURE_COUNT }, () => []);
  const storefronts: THREE.BufferGeometry[][] = [];
  const billboardParts: { x: number; y: number; z: number; yaw: number; color: number }[] = [];
  const neonColors = theme.billboards;

  const clearOfTrack = (x: number, z: number, radius: number) => {
    for (let i = 0; i < track.samples.length; i += 6) {
      const p = track.samples[i].pos;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < radius * radius) return false;
    }
    return distanceToShortcut(track, x, z) > radius * 0.7;
  };

  const addBuilding = (x: number, z: number, w: number, h: number, d: number, yaw: number, faceX: number, faceZ: number, far = false) => {
    const bucket = Math.floor(Math.random() * TEXTURE_COUNT);
    const place = (geo: THREE.BufferGeometry, ox: number, oy: number, oz: number) => {
      geo.translate(ox, oy, oz);
      const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z);
      geo.applyMatrix4(m);
      (far ? farBuckets : buckets)[bucket].push(geo);
    };
    if (far) {
      place(buildingGeometry(w, h, d), 0, 0, 0);
    } else {
      // Podium + stepped tower + rooftop plant gives the skyline a realistic silhouette.
      const podiumH = Math.min(6.5, Math.max(3.6, h * 0.16));
      place(buildingGeometry(w * 1.14, podiumH, d * 1.14), 0, 0, 0);
      const shaftH = Math.max(6, h - podiumH);
      place(buildingGeometry(w, shaftH, d), 0, podiumH, 0);
      const tiers = h > 34 ? 2 : 1;
      let topY = podiumH + shaftH;
      for (let t = 0; t < tiers; t++) {
        const tw = w * (0.72 - t * 0.22);
        const td = d * (0.72 - t * 0.22);
        const th = Math.max(3, h * (t === 0 ? 0.12 : 0.07));
        place(buildingGeometry(tw, th, td), 0, topY, 0);
        topY += th;
      }
      const plant = buildingGeometry(w * 0.26, 2.4 + Math.random() * 1.8, d * 0.22);
      place(plant, (Math.random() - 0.5) * w * 0.2, topY, (Math.random() - 0.5) * d * 0.2);
      if (Math.random() > 0.55) {
        const mast = new THREE.BoxGeometry(0.18, 5 + Math.random() * 7, 0.18);
        mast.translate(0, 2.5, 0);
        place(mast, 0, topY + 4, 0);
      }
      // Ground-floor storefront band (warm shop lighting).
      const shopH = 3.2;
      const shopGeo = buildingGeometry(w * 1.2, shopH, d * 1.2);
      (storefronts[bucket] ??= []).push(shopGeo);
      place(shopGeo, 0, 0, 0);
    }
    if (!far && Math.random() > 0.7) {
      // neon billboard on whichever wall faces the track
      const len = Math.hypot(faceX, faceZ) || 1;
      const dx = faceX / len;
      const dz = faceZ / len;
      // half-extent of the rotated box along (dx, dz)
      const half = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)) * (w / 2) + Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw)) * (d / 2);
      billboardParts.push({
        x: x + dx * (half + 0.15),
        y: 5 + Math.random() * Math.min(14, h * 0.5),
        z: z + dz * (half + 0.15),
        yaw: Math.atan2(dx, dz),
        color: neonColors[Math.floor(Math.random() * neonColors.length)],
      });
    }
  };

  const nearDensity = Math.min(1, theme.buildings.near / 40);
  const nearSkip = 1 - nearDensity * 0.78;
  for (let s = 0; s < track.length; s += 17) {
    const sm = sampleAtDistance(track, s + Math.random() * 10);
    for (const side of [-1, 1] as const) {
      if (Math.random() < nearSkip) continue;
      const w = 10 + Math.random() * 14;
      const d = 12 + Math.random() * 12;
      const dist = barrierOffsetAt(track, s) + 17 + Math.random() * 22 + Math.max(w, d) * 0.5;
      const x = sm.pos.x + sm.right.x * side * dist;
      const z = sm.pos.z + sm.right.z * side * dist;
      const h = theme.buildings.minH + Math.random() * (theme.buildings.maxH - theme.buildings.minH);
      if (!clearOfTrack(x, z, 15 + Math.max(w, d) * 0.75)) continue;
      addBuilding(x, z, w, h, d, Math.random() * Math.PI, sm.pos.x - x, sm.pos.z - z);
    }
  }

  // Distant skyline so the horizon reads as a city from any angle.
  const b = track.bounds;
  const farCount = Math.round((110 * theme.buildings.far) / 120);
  for (let i = 0; i < farCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const rx = (b.maxX - b.minX) / 2 + 90 + Math.random() * 260;
    const rz = (b.maxZ - b.minZ) / 2 + 90 + Math.random() * 260;
    const x = (b.maxX + b.minX) / 2 + Math.cos(ang) * rx;
    const z = (b.maxZ + b.minZ) / 2 + Math.sin(ang) * rz;
    if (!clearOfTrack(x, z, 60)) continue;
    const farH = theme.buildings.minH * 1.3 + Math.random() * (theme.buildings.maxH - theme.buildings.minH) * 1.25;
    addBuilding(x, z, 16 + Math.random() * 18, farH, 16 + Math.random() * 18, Math.random() * Math.PI, 0, 0, true);
  }

  // Lambert for the blocks beside the track (cheap, still lit by the sun/lights),
  // unlit basic for the distant skyline: at night their windows do the work.
  const buildingMaterials = windowTextures.map(
    (tex) =>
      new THREE.MeshLambertMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.4,
        color: 0x8e99ad,
        normalMap: facadeNormal,
        normalScale: new THREE.Vector2(0.8, 0.8),
      }),
  );
  const skylineMaterials = windowTextures.map(
    (tex) => new THREE.MeshBasicMaterial({ map: tex, color: 0x8792a8 }),
  );
  for (const [list, mats] of [
    [buckets, buildingMaterials],
    [farBuckets, skylineMaterials],
  ] as [THREE.BufferGeometry[][], THREE.Material[]][]) {
    list.forEach((geos, i) => {
      if (!geos.length) return;
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, mats[i]);
      mesh.frustumCulled = false;
      group.add(mesh);
    });
  }

  // Warm ground-floor shopfronts on the near buildings.
  const shopCanvas = document.createElement('canvas');
  shopCanvas.width = 256;
  shopCanvas.height = 64;
  {
    const c = shopCanvas.getContext('2d')!;
    c.fillStyle = '#15151c';
    c.fillRect(0, 0, 256, 64);
    for (let i = 0; i < 8; i++) {
      const x = i * 32;
      c.fillStyle = i % 3 === 0 ? '#ffd28a' : i % 3 === 1 ? '#ffe9c4' : '#9fdcff';
      c.fillRect(x + 4, 12, 24, 40);
      c.fillStyle = 'rgba(10,10,14,0.7)';
      c.fillRect(x + 15, 12, 2, 40);
    }
    c.fillStyle = '#0c0c12';
    c.fillRect(0, 52, 256, 12);
  }
  const shopTex = new THREE.CanvasTexture(shopCanvas);
  shopTex.wrapS = THREE.RepeatWrapping;
  shopTex.wrapT = THREE.ClampToEdgeWrapping;
  shopTex.colorSpace = THREE.SRGBColorSpace;
  const shopMat = new THREE.MeshBasicMaterial({ map: shopTex });
  storefronts.forEach((geos) => {
    if (!geos?.length) return;
    for (const g of geos) {
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 2);
    }
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, shopMat);
    mesh.frustumCulled = false;
    group.add(mesh);
  });

  // --- Neon billboards --------------------------------------------------------
  if (billboardParts.length) {
    const billGeo = new THREE.PlaneGeometry(5.6, 2.8);
    const billMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const bills = new THREE.InstancedMesh(billGeo, billMat, billboardParts.length);
    const col = new THREE.Color();
    billboardParts.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bills.setMatrixAt(i, dummy.matrix);
      bills.setColorAt(i, col.setHex(p.color).multiplyScalar(1.0));
    });
    bills.instanceMatrix.needsUpdate = true;
    if (bills.instanceColor) bills.instanceColor.needsUpdate = true;
    group.add(bills);
  }

  // --- Streetlights -----------------------------------------------------------
  const lampSites: LampSite[] = [];
  for (let s = 12; s < track.length; s += 44) {
    const sm = sampleAtDistance(track, s);
    for (const side of [-1, 1] as const) {
      const off = barrierOffsetAt(track, s) + 1.9;
      const x = sm.pos.x + sm.right.x * side * off;
      const z = sm.pos.z + sm.right.z * side * off;
      if (distanceToShortcut(track, x, z) < (track.shortcut?.halfWidth ?? -1) + 2) continue;
      // arm points back toward the road
      const dx = -sm.right.x * side;
      const dz = -sm.right.z * side;
      lampSites.push({ x, y: sm.pos.y, z, yaw: Math.atan2(-dz, dx) });
    }
  }
  const poleMat = new THREE.MeshLambertMaterial({ color: 0x24262e });
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 7.6, 6);
  poleGeo.translate(0, 3.8, 0);
  const armGeo = new THREE.BoxGeometry(2.3, 0.1, 0.1);
  armGeo.translate(1.05, 7.45, 0);
  const bulbGeo = new THREE.BoxGeometry(0.62, 0.1, 0.28);
  bulbGeo.translate(2.0, 7.36, 0);
  const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.lamps).multiplyScalar(1.9) });

  const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampSites.length);
  const arms = new THREE.InstancedMesh(armGeo, poleMat, lampSites.length);
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lampSites.length);
  lampSites.forEach((l, i) => {
    dummy.position.set(l.x, l.y, l.z);
    dummy.rotation.set(0, l.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);
    arms.setMatrixAt(i, dummy.matrix);
    bulbs.setMatrixAt(i, dummy.matrix);
  });
  for (const m of [poles, arms, bulbs]) {
    m.instanceMatrix.needsUpdate = true;
    m.frustumCulled = false;
    group.add(m);
  }

  // Pool of real point lights, re-assigned to whichever lamps are nearest the car.
  const LIGHT_POOL = 4;
  const lights: THREE.PointLight[] = [];
  for (let i = 0; i < LIGHT_POOL; i++) {
    const light = new THREE.PointLight(theme.lamps, 1, 24, 1.9);
    light.visible = false;
    group.add(light);
    lights.push(light);
  }
  const lampHeads = lampSites.map((l) => {
    const dx = Math.cos(l.yaw);
    const dz = -Math.sin(l.yaw);
    return new THREE.Vector3(l.x + dx * 2.0, l.y + 6.9, l.z + dz * 2.0);
  });

  // --- Theme trees (leafy / palm / pine / scrub) --------------------------------
  if (theme.trees > 0) {
    const sites: { x: number; y: number; z: number; yaw: number; scale: number }[] = [];
    const spacing = Math.max(12, track.length / theme.trees);
    for (let s = 0; s < track.length; s += spacing) {
      for (const side of [-1, 1] as const) {
        if (Math.random() < 0.3) continue;
        const sm = sampleAtDistance(track, s + Math.random() * spacing * 0.8);
        const off = barrierOffsetAt(track, s) + 13 + Math.random() * 34;
        const x = sm.pos.x + sm.right.x * side * off;
        const z = sm.pos.z + sm.right.z * side * off;
        if (distanceToShortcut(track, x, z) < (track.shortcut?.halfWidth ?? -1) + 9) continue;
        sites.push({ x, y: sm.pos.y, z, yaw: Math.random() * Math.PI * 2, scale: 0.8 + Math.random() * 0.55 });
      }
    }
    if (sites.length) {
      const kind = theme.treeKind;
      const trunkH = kind === 'scrub' ? 0.6 : kind === 'palm' ? 4.6 : 2.8;
      const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, trunkH, 5);
      trunkGeo.translate(0, trunkH / 2, 0);
      let foliageGeo: THREE.BufferGeometry;
      let foliageY: number;
      if (kind === 'pine') {
        foliageGeo = new THREE.ConeGeometry(1.6, 4.8, 6);
        foliageY = 4.6;
      } else if (kind === 'palm') {
        foliageGeo = new THREE.SphereGeometry(1.9, 6, 4);
        foliageGeo.scale(1, 0.45, 1);
        foliageY = trunkH + 0.2;
      } else if (kind === 'scrub') {
        foliageGeo = new THREE.IcosahedronGeometry(1.0, 0);
        foliageY = 0.7;
      } else {
        foliageGeo = new THREE.SphereGeometry(1.8, 7, 5);
        foliageY = 4.2;
      }
      foliageGeo.translate(0, foliageY, 0);
      const trunkMat = new THREE.MeshLambertMaterial({ color: 0x2a2218 });
      const foliageMat = new THREE.MeshLambertMaterial({
        color: kind === 'scrub' ? 0x3a3524 : kind === 'pine' ? 0x12241a : 0x1a2c1c,
      });
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, sites.length);
      const foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, sites.length);
      sites.forEach((t, i) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.yaw, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        foliage.setMatrixAt(i, dummy.matrix);
      });
      for (const m of [trunks, foliage]) {
        m.instanceMatrix.needsUpdate = true;
        m.frustumCulled = false;
        group.add(m);
      }
    }
  }

  // --- Overpass bridges over the start straight -------------------------------
  for (const s of [66, 182]) {
    const sm = sampleAtDistance(track, s);
    const yaw = Math.atan2(sm.tangent.x, sm.tangent.z);
    const bridge = new THREE.Group();
    bridge.position.set(sm.pos.x, sm.pos.y, sm.pos.z);
    bridge.rotation.y = yaw;
    const span = (track.halfWidth + 8) * 2;
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(span, 1.5, 8.4),
      new THREE.MeshLambertMaterial({ color: 0x333c53 }),
    );
    deck.position.y = 7.9;
    bridge.add(deck);
    const fenceMat = new THREE.MeshLambertMaterial({ color: 0x515d75 });
    for (const dz of [-4.0, 4.0]) {
      const fence = new THREE.Mesh(new THREE.BoxGeometry(span, 1.15, 0.2), fenceMat);
      fence.position.set(0, 9.2, dz);
      bridge.add(fence);
    }
    const pillarMat = new THREE.MeshLambertMaterial({ color: 0x2a3145 });
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.6, 7.2, 6.2), pillarMat);
      pillar.position.set(side * (track.halfWidth + 2.6), 3.6, 0);
      bridge.add(pillar);
    }
    const signMat = new THREE.MeshLambertMaterial({ color: 0x065f46, emissive: 0x0b8f6b, emissiveIntensity: 0.9 });
    const gantry = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.5, 0.18), signMat);
    gantry.position.set(0, 8.0, 4.3);
    bridge.add(gantry);
    group.add(bridge);
  }

  // --- Biome terrain & scenery per map ----------------------------------------
  let waterTex: THREE.CanvasTexture | null = null;
  const center = new THREE.Vector3((track.bounds.minX + track.bounds.maxX) / 2, 0, (track.bounds.minZ + track.bounds.maxZ) / 2);
  const halfSpan = Math.max(track.bounds.maxX - track.bounds.minX, track.bounds.maxZ - track.bounds.minZ) / 2;
  const scatter = (count: number, minR: number, maxR: number, clearR: number) => {
    const out: { x: number; z: number; r: number }[] = [];
    for (let i = 0; i < count * 4 && out.length < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = halfSpan + minR + Math.random() * (maxR - minR);
      const x = center.x + Math.cos(ang) * dist;
      const z = center.z + Math.sin(ang) * dist;
      if (!clearOfTrack(x, z, clearR)) continue;
      out.push({ x, z, r: Math.random() });
    }
    return out;
  };

  if (theme.id === 'desert') {
    // Sand dunes: flattened hemispherical mounds rising far outside the barriers.
    const duneMat = new THREE.MeshStandardMaterial({ color: 0x8a6236, roughness: 1, metalness: 0 });
    const duneGeo = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    const dunes = scatter(42, 20, 340, 45);
    const duneMesh = new THREE.InstancedMesh(duneGeo, duneMat, dunes.length);
    dunes.forEach((d, i) => {
      const rx = 26 + d.r * 42;
      dummy.position.set(d.x, -0.05, d.z);
      dummy.rotation.set(0, d.r * Math.PI * 2, 0);
      dummy.scale.set(rx, 4 + d.r * 9, rx * (0.7 + d.r * 0.6));
      dummy.updateMatrix();
      duneMesh.setMatrixAt(i, dummy.matrix);
    });
    duneMesh.instanceMatrix.needsUpdate = true;
    duneMesh.receiveShadow = true;
    group.add(duneMesh);

    // Rocky mesas and buttes on the horizon.
    const mesaMat = new THREE.MeshStandardMaterial({ color: 0x5a3a2a, roughness: 0.95, metalness: 0.02 });
    const capMat2 = new THREE.MeshStandardMaterial({ color: 0x7a4a30, roughness: 0.9 });
    const mesas = scatter(13, 80, 420, 60);
    mesas.forEach((m) => {
      const rad = 16 + m.r * 26;
      const hgt = 22 + m.r * 34;
      const mesa = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.72, rad, hgt, 7, 1), mesaMat);
      mesa.position.set(m.x, hgt / 2 - 2, m.z);
      mesa.rotation.y = m.r * 6;
      group.add(mesa);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.5, rad * 0.74, 3, 7, 1), capMat2);
      cap.position.set(m.x, hgt - 0.5, m.z);
      group.add(cap);
    });

    // Cacti (instanced trunk + arms) and scattered boulders.
    const cacti = scatter(60, 6, 150, 11);
    const cactusMat = new THREE.MeshLambertMaterial({ color: 0x2f5a3a });
    const trunkGeo = new THREE.CylinderGeometry(0.34, 0.42, 3.6, 7);
    trunkGeo.translate(0, 1.8, 0);
    const armGeo = new THREE.CylinderGeometry(0.2, 0.24, 1.5, 6);
    armGeo.translate(0, 0.75, 0);
    const armGeoH = armGeo.clone();
    armGeoH.rotateZ(Math.PI / 2);
    const cactus = new THREE.InstancedMesh(trunkGeo, cactusMat, cacti.length);
    const armA = new THREE.InstancedMesh(armGeo, cactusMat, cacti.length);
    const armB = new THREE.InstancedMesh(armGeo, cactusMat, cacti.length);
    const armC = new THREE.InstancedMesh(armGeoH, cactusMat, cacti.length);
    const armD = new THREE.InstancedMesh(armGeoH, cactusMat, cacti.length);
    cacti.forEach((c, i) => {
      const sc = 0.8 + c.r * 0.7;
      dummy.position.set(c.x, 0, c.z);
      dummy.rotation.set(0, c.r * 6.28, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      cactus.setMatrixAt(i, dummy.matrix);
      const rot = c.r * 6.28;
      const cx = Math.cos(rot);
      const cz = Math.sin(rot);
      dummy.position.set(c.x + cx * 0.55 * sc, 1.45 * sc, c.z + cz * 0.55 * sc);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      armA.setMatrixAt(i, dummy.matrix);
      dummy.position.set(c.x - cx * 0.55 * sc, 1.05 * sc, c.z - cz * 0.55 * sc);
      dummy.updateMatrix();
      armB.setMatrixAt(i, dummy.matrix);
      dummy.position.set(c.x + cx * 0.78 * sc, 1.45 * sc, c.z + cz * 0.78 * sc);
      dummy.rotation.set(0, rot, 0);
      dummy.updateMatrix();
      armC.setMatrixAt(i, dummy.matrix);
      dummy.position.set(c.x - cx * 0.78 * sc, 1.05 * sc, c.z - cz * 0.78 * sc);
      dummy.updateMatrix();
      armD.setMatrixAt(i, dummy.matrix);
    });
    for (const m of [cactus, armA, armB, armC, armD]) {
      m.instanceMatrix.needsUpdate = true;
      group.add(m);
    }
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x4e3a2a });
    const rocks = scatter(70, 4, 120, 9);
    const rockMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), rockMat, rocks.length);
    rocks.forEach((r, i) => {
      dummy.position.set(r.x, 0.2, r.z);
      dummy.rotation.set(r.r * 3, r.r * 6, 0);
      dummy.scale.set(0.7 + r.r * 1.8, 0.4 + r.r * 0.9, 0.7 + r.r * 1.4);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
    });
    rockMesh.instanceMatrix.needsUpdate = true;
    group.add(rockMesh);
  } else if (theme.id === 'mountain') {
    // Snow-dusted peaks ringing the pass.
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x39424c, roughness: 0.95, metalness: 0.03 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xdbe6f2, roughness: 0.7, emissive: 0x1a2434, emissiveIntensity: 0.5 });
    const peaks = scatter(26, 120, 460, 90);
    peaks.forEach((pk) => {
      const rad = 55 + pk.r * 75;
      const hgt = 90 + pk.r * 150;
      const peak = new THREE.Mesh(new THREE.ConeGeometry(rad, hgt, 7), rockMat);
      peak.position.set(pk.x, hgt / 2 - 4, pk.z);
      peak.rotation.y = pk.r * 6;
      group.add(peak);
      const snow = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.34, hgt * 0.34, 7), snowMat);
      snow.position.set(pk.x, hgt - 4 - hgt * 0.17 + 0.6, pk.z);
      snow.rotation.y = pk.r * 6;
      group.add(snow);
    });
    // Rocky cliff outcrops closer to the road.
    const outcropMat = new THREE.MeshLambertMaterial({ color: 0x2c343a });
    const outcrops = scatter(54, 8, 130, 16);
    const outcropMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), outcropMat, outcrops.length);
    outcrops.forEach((o, i) => {
      dummy.position.set(o.x, 0.4, o.z);
      dummy.rotation.set(o.r, o.r * 7, o.r * 2);
      dummy.scale.set(1.2 + o.r * 2.4, 1.0 + o.r * 3.6, 1.1 + o.r * 2.0);
      dummy.updateMatrix();
      outcropMesh.setMatrixAt(i, dummy.matrix);
    });
    outcropMesh.instanceMatrix.needsUpdate = true;
    group.add(outcropMesh);
  } else if (theme.id === 'coastal') {
    // Sea with a scrolling wave texture, a sandy beach apron, and shore rocks.
    const wc = document.createElement('canvas');
    wc.width = 256;
    wc.height = 256;
    {
      const c = wc.getContext('2d')!;
      c.fillStyle = '#0a2233';
      c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 70; i++) {
        const y = Math.random() * 256;
        const x = Math.random() * 256;
        const len = 30 + Math.random() * 90;
        c.strokeStyle = `rgba(${120 + Math.random() * 60},${190 + Math.random() * 40},${220 + Math.random() * 30},${0.06 + Math.random() * 0.16})`;
        c.lineWidth = 1 + Math.random() * 2;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x + len / 2, y + (Math.random() - 0.5) * 10, x + len, y);
        c.stroke();
      }
    }
    waterTex = new THREE.CanvasTexture(wc);
    waterTex.wrapS = THREE.RepeatWrapping;
    waterTex.wrapT = THREE.RepeatWrapping;
    waterTex.repeat.set(26, 26);
    waterTex.colorSpace = THREE.SRGBColorSpace;
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(2600, 2600),
      new THREE.MeshStandardMaterial({
        map: waterTex,
        color: 0x86c6e6,
        roughness: 0.18,
        metalness: 0.45,
        envMapIntensity: 1.3,
      }),
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(center.x, -0.045, center.z);
    group.add(sea);

    // Sand island apron beneath the circuit.
    const sand = new THREE.Mesh(
      new THREE.CircleGeometry(1, 48),
      new THREE.MeshStandardMaterial({ color: 0x7d6a48, roughness: 1, metalness: 0 }),
    );
    sand.rotation.x = -Math.PI / 2;
    sand.scale.set(halfSpan + 130, halfSpan * 0.92 + 130, 1);
    sand.position.set(center.x, -0.03, center.z);
    group.add(sand);

    // Shoreline rocks and a small wooden pier.
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x3b3c38 });
    const rocks = scatter(46, 18, 190, 14);
    const rockMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), rockMat, rocks.length);
    rocks.forEach((r, i) => {
      dummy.position.set(r.x, 0.25, r.z);
      dummy.rotation.set(r.r * 2, r.r * 5, 0);
      dummy.scale.set(1 + r.r * 2.2, 0.6 + r.r * 1.2, 0.9 + r.r * 1.8);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
    });
    rockMesh.instanceMatrix.needsUpdate = true;
    group.add(rockMesh);
  }

  return {
    group,
    update(target: THREE.Vector3, time = 0) {
      if (waterTex) {
        waterTex.offset.x = (time * 0.012) % 1;
        waterTex.offset.y = (time * 0.008) % 1;
      }
      const nearest = lampHeads
        .map((p, i) => ({ i, d: (p.x - target.x) * (p.x - target.x) + (p.z - target.z) * (p.z - target.z) }))
        .sort((u, v) => u.d - v.d)
        .slice(0, LIGHT_POOL);
      for (let k = 0; k < LIGHT_POOL; k++) {
        const hit = nearest[k];
        const light = lights[k];
        if (!hit) {
          light.visible = false;
          continue;
        }
        const p = lampHeads[hit.i];
        light.visible = true;
        light.position.copy(p);
        light.intensity = 22;
      }
    },
    dispose() {
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
    },
  };
}

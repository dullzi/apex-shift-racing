import * as THREE from 'three';
import type { TrackHazard } from './hazards';
import RAPIER from '@dimforge/rapier3d-compat';
import { SurfaceRegistry, type SurfaceKind } from './surfaces';
import { createSurfaceTextures } from '../graphics/textures';
import { MAP_THEMES, type MapId, type MapTheme } from './mapThemes';
import { GLB_MAP_ORDER, buildGlbTrackData } from './glbMaps';

export const TRACK_HALF_WIDTH = 6.5;
export const CHECKPOINT_COUNT = 12;

const SAMPLE_COUNT = 900;
const BARRIER_OFFSET = 0.4;
const BARRIER_HEIGHT = 1.15;
const TUNNEL_HEIGHT = 6;
const GROUND_Y = -0.08;

/** Wet zone on the start straight, right before the first braking zone. */
export const WET_RANGE = { from: 340, to: 442 };
export const GRASS_WIDTH = 4.5;
export const GRASS_RANGES: ReadonlyArray<{ from: number; to: number }> = [
  { from: 560, to: 730 },
  { from: 1950, to: 2100 },
];

const DOWNTOWN_SHORTCUT: ReadonlyArray<readonly [number, number]> = [
  [322, -146], [318, -158], [295, -161], [262, -149], [233, -131], [212, -110], [202, -89], [199, -72],
];
const COASTAL_SHORTCUT: ReadonlyArray<readonly [number, number]> = [];
const MOUNTAIN_SHORTCUT: ReadonlyArray<readonly [number, number]> = [
  [20, 158], [-45, 195], [-110, 205], [-172, 186],
];
const DESERT_SHORTCUT: ReadonlyArray<readonly [number, number]> = [
  [-316, 92], [-262, 140], [-198, 196], [-152, 238],
];
const SHORTCUT_HALF_WIDTH = 3.5;
const SHORTCUT_Y = 0.03;

// Closed circuit, clockwise, start/finish line at s = 0 on the west straight.
const DOWNTOWN_POINTS: ReadonlyArray<readonly [number, number]> = [
  [-262, -250], [-262, -120], [-262, 0], [-262, 120],
  [-250, 195], [-210, 255], [-145, 292], [-65, 302],
  [0, 298], [45, 280], [95, 276], [140, 290], [200, 304], [250, 300],
  [300, 276], [322, 230], [328, 170],
  [328, 100], [328, 20], [328, -60], [325, -120],
  [315, -168], [285, -198], [250, -203], [216, -182], [203, -145],
  [200, -95], [193, -58],
  [168, -24], [122, -4], [68, 0], [10, 0],
  [-45, -10], [-80, -45], [-92, -95],
  [-95, -150], [-100, -208],
  [-112, -268], [-150, -312], [-205, -332],
  [-248, -320], [-262, -278],
];

// Neon Harbor: wide, flowing waterfront sweepers around a big open harbour basin.
const COASTAL_POINTS: ReadonlyArray<readonly [number, number]> = [
  [270, 0], [241, 59], [189, 100], [141, 129], [102, 162], [59, 203], [0, 236], [-69, 236],
  [-123, 196], [-146, 135], [-147, 78], [-152, 37], [-180, 0], [-221, -54], [-243, -129],
  [-217, -200], [-147, -235], [-64, -221], [0, -178], [41, -139], [78, -124], [132, -122],
  [201, -107], [256, -63],
];

// Midnight Mountain: tight switchback climbs and hairpins forming a jagged ridge loop.
const MOUNTAIN_POINTS: ReadonlyArray<readonly [number, number]> = [
  [246, 0], [271, 72], [217, 125], [122, 127], [59, 117], [25, 157], [-36, 225],
  [-123, 242], [-176, 183], [-182, 105], [-196, 52], [-246, 0], [-271, -72],
  [-217, -125], [-122, -127], [-59, -117], [-25, -157], [36, -225], [123, -242],
  [176, -183], [182, -105], [196, -52],
];

// Crimson Desert: long high-speed perimeter with a kinked chicane on the north straight.
const DESERT_POINTS: ReadonlyArray<readonly [number, number]> = [
  [-320, -200], [-320, -60], [-320, 80], [-300, 185], [-235, 240], [-150, 240], [-80, 215],
  [-10, 230], [45, 265], [120, 268], [200, 245], [285, 215], [335, 150], [350, 60],
  [350, -50], [345, -150], [300, -215], [220, -240], [120, -235], [20, -220], [-70, -235],
  [-150, -265], [-235, -285], [-295, -270],
];

interface TrackLayout {
  points: ReadonlyArray<readonly [number, number]>;
  shortcut: ReadonlyArray<readonly [number, number]>;
  metrics?: {
    jump: { from: number; to: number; height: number };
    tunnel: { from: number; to: number };
    wet: { from: number; to: number };
    grassRanges: ReadonlyArray<{ from: number; to: number }>;
  };
}

const TRACK_LAYOUTS: Record<MapId, TrackLayout> = {
  downtown: {
    points: DOWNTOWN_POINTS,
    shortcut: DOWNTOWN_SHORTCUT,
    metrics: {
      jump: { from: 246, to: 302, height: 0.75 },
      tunnel: { from: 1262, to: 1470 },
      wet: { from: 340, to: 442 },
      grassRanges: [
        { from: 560, to: 730 },
        { from: 1950, to: 2100 },
      ],
    },
  },
  coastal: { points: COASTAL_POINTS, shortcut: COASTAL_SHORTCUT },
  mountain: {
    points: MOUNTAIN_POINTS,
    shortcut: MOUNTAIN_SHORTCUT,
    metrics: {
      jump: { from: 150, to: 200, height: 0.75 },
      tunnel: { from: 400, to: 560 },
      wet: { from: 250, to: 330 },
      grassRanges: [
        { from: 600, to: 720 },
        { from: 1560, to: 1680 },
      ],
    },
  },
  desert: { points: DESERT_POINTS, shortcut: DESERT_SHORTCUT },
};

export interface TrackSample {
  index: number;
  s: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  curvature: number;
}

export interface TrackCheckpointDef {
  index: number;
  s: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
}

export interface TrackGridSlot {
  pos: THREE.Vector3;
  yaw: number;
}

export interface RoadRange {
  fromIndex: number;
  toIndex: number;
  surface: SurfaceKind;
}

export interface TrackData {
  samples: TrackSample[];
  length: number;
  ds: number;
  halfWidth: number;
  start: TrackSample;
  grid: TrackGridSlot[];
  checkpoints: TrackCheckpointDef[];
  tunnel: { from: number; to: number };
  jump: { from: number; to: number; height: number };
  wet: { from: number; to: number };
  grassRanges: ReadonlyArray<{ from: number; to: number }>;
  roadRanges: RoadRange[];
  shortcut: {
    entryS: number;
    exitS: number;
    length: number;
    curve: THREE.CatmullRomCurve3;
    points: THREE.Vector3[];
    halfWidth: number;
  } | null;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Optional shorter barrier collider segments for tight GLB circuits. */
  barrierStep?: number;
  /** Per-sample barrier lateral offset measured from the GLB road edge (GLB circuits only). */
  barrierOffsets?: number[];
  /** Per-sample visible road height measured from the GLB road mesh (GLB circuits only). */
  roadY?: number[];
  /** Map hazards/traps parsed from config and/or GLB meshes. */
  hazards: TrackHazard[];
}

function jumpElevation(jump: { from: number; to: number; height: number }, s: number): number {
  if (s <= jump.from || s >= jump.to) return 0;
  const t = (s - jump.from) / (jump.to - jump.from);
  const k = Math.sin(Math.PI * t);
  return jump.height * k * k;
}

export function buildTrackData(mapId: string = 'downtown'): TrackData {
  if (GLB_MAP_ORDER.includes(mapId)) return buildGlbTrackData(mapId);
  return buildProceduralTrackData(mapId as MapId);
}

function buildProceduralTrackData(mapId: MapId = 'downtown'): TrackData {
  const layout = TRACK_LAYOUTS[mapId] ?? TRACK_LAYOUTS.downtown;
  const curve = new THREE.CatmullRomCurve3(
    layout.points.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    'centripetal',
    0.5,
  );
  const length = curve.getLength();
  const ds = length / SAMPLE_COUNT;
  // Gentle crest: only launches the car when it is really fast, and never more than a small hop.
  const jump = layout.metrics?.jump ?? {
    from: Math.round(length * 0.08),
    to: Math.round(length * 0.105),
    height: 0.75,
  };
  const tunnel = layout.metrics?.tunnel ?? {
    from: Math.round(length * 0.5),
    to: Math.round(length * 0.58),
  };
  const wet = layout.metrics?.wet ?? {
    from: Math.round(length * 0.135),
    to: Math.round(length * 0.175),
  };
  const grassRanges = layout.metrics?.grassRanges ?? [
    { from: Math.round(length * 0.22), to: Math.round(length * 0.29) },
    { from: Math.round(length * 0.78), to: Math.round(length * 0.84) },
  ];

  const positions: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const u = i / SAMPLE_COUNT;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const tangent = new THREE.Vector3(t.x, 0, t.z).normalize();
    positions.push(new THREE.Vector3(p.x, jumpElevation(jump, i * ds), p.z));
    tangents.push(tangent);
  }

  const samples: TrackSample[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const s = i * ds;
    const pos = positions[i];
    const tangent = tangents[i];
    const next = tangents[(i + 1) % SAMPLE_COUNT];
    const cross = tangent.z * next.x - tangent.x * next.z;
    const dot = tangent.x * next.x + tangent.z * next.z;
    const curvature = Math.atan2(cross, dot) / ds;
    samples.push({
      index: i,
      s,
      pos,
      tangent,
      right: new THREE.Vector3(-tangent.z, 0, tangent.x),
      curvature,
    });
    minX = Math.min(minX, pos.x);
    maxX = Math.max(maxX, pos.x);
    minZ = Math.min(minZ, pos.z);
    maxZ = Math.max(maxZ, pos.z);
  }

  const hasShortcut = layout.shortcut.length >= 2;
  const shortcutCurve = hasShortcut
    ? new THREE.CatmullRomCurve3(
        layout.shortcut.map(([x, z]) => new THREE.Vector3(x, 0, z)),
        false,
        'centripetal',
        0.5,
      )
    : null;
  const nearestS = (point: THREE.Vector3) => {
    let best = 0;
    let bestD = Infinity;
    for (const sm of samples) {
      const d = (sm.pos.x - point.x) ** 2 + (sm.pos.z - point.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = sm.s;
      }
    }
    return best;
  };
  const scPoints = shortcutCurve ? shortcutCurve.getSpacedPoints(64) : [];
  const entryS = hasShortcut ? (mapId === 'downtown' ? 1483 : nearestS(scPoints[0])) : 0;
  const exitS = hasShortcut ? (mapId === 'downtown' ? 1740 : nearestS(scPoints[scPoints.length - 1])) : 0;

  const data: TrackData = {
    samples,
    length,
    ds,
    halfWidth: TRACK_HALF_WIDTH,
    start: samples[0],
    grid: [],
    checkpoints: [],
    tunnel,
    jump,
    wet,
    grassRanges,
    roadRanges: [],
    shortcut:
      shortcutCurve && hasShortcut
        ? {
            entryS,
            exitS,
            length: shortcutCurve.getLength(),
            curve: shortcutCurve,
            points: scPoints,
            halfWidth: SHORTCUT_HALF_WIDTH,
          }
        : null,
    bounds: { minX, maxX, minZ, maxZ },
    hazards: [],
  };

  const n = samples.length;
  const iWetFrom = Math.floor(wet.from / ds);
  const iWetTo = Math.floor(wet.to / ds);
  const iTunFrom = Math.floor(tunnel.from / ds);
  const iTunTo = Math.floor(tunnel.to / ds);
  data.roadRanges = [
    { fromIndex: 0, toIndex: iWetFrom, surface: 'asphalt' },
    { fromIndex: iWetFrom, toIndex: iWetTo, surface: 'wet' },
    { fromIndex: iWetTo, toIndex: iTunFrom, surface: 'asphalt' },
    { fromIndex: iTunFrom, toIndex: iTunTo, surface: 'concrete' },
    { fromIndex: iTunTo, toIndex: n, surface: 'asphalt' },
  ];

  for (let i = 0; i < 4; i++) {
    const row = Math.floor(i / 2);
    const s = -(8 + row * 7);
    const lateral = i % 2 === 0 ? -2.6 : 2.6;
    const sample = sampleAtDistance(data, s);
    data.grid.push({
      pos: sample.pos.clone().addScaledVector(sample.right, lateral).add(new THREE.Vector3(0, 0.75, 0)),
      yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
    });
  }

  const shortcutSpan = hasShortcut && exitS > entryS ? exitS - entryS : 0;
  const virtualLength = length - shortcutSpan;
  for (let i = 0; i < CHECKPOINT_COUNT; i++) {
    let s: number;
    if (mapId === 'downtown') {
      // Downtown keeps its hand-tuned checkpoint layout (cp8 sits past the shortcut exit).
      const defaultS = Math.round((i * length) / CHECKPOINT_COUNT);
      s = i === 8 ? Math.max(defaultS, Math.round(exitS + 40)) : defaultS;
    } else {
      // Other maps: collapse the shortcut span so no checkpoint falls inside it.
      const virtualS = (i * virtualLength) / CHECKPOINT_COUNT;
      s = Math.round(virtualS < entryS ? virtualS : virtualS + shortcutSpan);
    }
    const sample = sampleAtDistance(data, s);
    data.checkpoints.push({
      index: i,
      s,
      pos: sample.pos.clone(),
      tangent: sample.tangent.clone(),
    });
  }

  return data;
}

export function wrapS(track: TrackData, s: number): number {
  const l = track.length;
  return ((s % l) + l) % l;
}

export function sampleAtDistance(track: TrackData, s: number): TrackSample {
  const wrapped = wrapS(track, s);
  const f = wrapped / track.ds;
  const i0 = Math.floor(f) % track.samples.length;
  const i1 = (i0 + 1) % track.samples.length;
  const t = f - Math.floor(f);
  const a = track.samples[i0];
  const b = track.samples[i1];
  const pos = a.pos.clone().lerp(b.pos, t);
  const tangent = a.tangent.clone().lerp(b.tangent, t).normalize();
  return {
    index: t < 0.5 ? i0 : i1,
    s: wrapped,
    pos,
    tangent,
    right: new THREE.Vector3(-tangent.z, 0, tangent.x),
    curvature: t < 0.5 ? a.curvature : b.curvature,
  };
}

export function nearestSampleIndex(track: TrackData, x: number, z: number, hint = -1, window = 60): number {
  const samples = track.samples;
  let best = -1;
  let bestDist = Infinity;
  if (hint >= 0) {
    for (let k = -window; k <= window; k++) {
      const i = ((hint + k) % samples.length + samples.length) % samples.length;
      const p = samples[i].pos;
      const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (bestDist < 80 * 80) return best;
  }
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].pos;
    const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

/** Signed progress along the track relative to the start line, in meters (0..length). */
export function progressAt(track: TrackData, x: number, z: number, hint = -1): { index: number; s: number; tangent: THREE.Vector3 } {
  const index = nearestSampleIndex(track, x, z, hint);
  const sample = track.samples[index];
  const dx = x - sample.pos.x;
  const dz = z - sample.pos.z;
  const along = dx * sample.tangent.x + dz * sample.tangent.z;
  return { index, s: wrapS(track, sample.s + along), tangent: sample.tangent };
}

export function inRange(s: number, ranges: ReadonlyArray<{ from: number; to: number }>): boolean {
  for (const r of ranges) if (s >= r.from && s <= r.to) return true;
  return false;
}

/** Extra clearance left in the barrier line where the shortcut ribbon crosses it. */
const SHORTCUT_GAP_MARGIN = 0.9;

/** True where the main barrier line is opened for the gravel shortcut junction. */
export function isBarrierGap(track: TrackData, x: number, z: number): boolean {
  return track.shortcut !== null && distanceToShortcut(track, x, z) <= track.shortcut.halfWidth + SHORTCUT_GAP_MARGIN;
}

const GRASS_RAMP = 24;

/** 0..1 blend that flares the barrier out into the grass run-off bays. */
function grassBay(track: TrackData, s: number): number {
  let bay = 0;
  for (const r of track.grassRanges) {
    const t = Math.min(s - r.from, r.to - s);
    if (t <= -GRASS_RAMP) continue;
    if (t >= 0) {
      bay = 1;
      continue;
    }
    const k = (t + GRASS_RAMP) / GRASS_RAMP;
    bay = Math.max(bay, k * k * (3 - 2 * k));
  }
  return bay;
}

export function barrierOffsetAt(track: TrackData, s: number): number {
  if (track.barrierOffsets) {
    const n = track.barrierOffsets.length;
    const i = ((Math.round(wrapS(track, s) / track.ds) % n) + n) % n;
    return track.barrierOffsets[i] + GRASS_WIDTH * grassBay(track, s);
  }
  return track.halfWidth + BARRIER_OFFSET + GRASS_WIDTH * grassBay(track, s);
}

/** Height of the drivable surface at arc-length s (GLB-measured when available). */
export function roadHeightAt(track: TrackData, s: number): number {
  const sample = sampleAtDistance(track, s);
  return track.roadY ? track.roadY[sample.index] ?? sample.pos.y : sample.pos.y;
}

export interface RoadMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

/** Distance from a world point to the gravel shortcut centreline (meters). */
export function distanceToShortcut(track: TrackData, x: number, z: number): number {
  if (!track.shortcut) return Infinity;
  const pts = track.shortcut.points;
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i].x;
    const az = pts[i].z;
    const dx = pts[i + 1].x - ax;
    const dz = pts[i + 1].z - az;
    const l2 = dx * dx + dz * dz || 1;
    let t = ((x - ax) * dx + (z - az) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t;
    const pz = az + dz * t;
    const d = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// ---------------------------------------------------------------------------
// Geometry builders
// ---------------------------------------------------------------------------

function buildRoadStrip(track: TrackData, fromIndex: number, toIndex: number, uvScale = 12): THREE.BufferGeometry {
  const n = track.samples.length;
  const w = track.halfWidth;
  const count = toIndex - fromIndex + 1;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];
  for (let k = 0; k < count; k++) {
    const sm = track.samples[(fromIndex + k) % n];
    const lx = sm.pos.x - sm.right.x * w;
    const lz = sm.pos.z - sm.right.z * w;
    const rx = sm.pos.x + sm.right.x * w;
    const rz = sm.pos.z + sm.right.z * w;
    positions.set([lx, sm.pos.y, lz, rx, sm.pos.y, rz], k * 6);
    const v = sm.s / uvScale;
    uvs.set([0, v, 1, v], k * 4);
    if (k < count - 1) {
      const a = k * 2;
      const b = a + 1;
      const c = (k + 1) * 2 + 1;
      const d = (k + 1) * 2;
      indices.push(a, b, c, a, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildRibbon(
  track: TrackData,
  fromIndex: number,
  toIndex: number,
  edge: (sm: TrackSample) => { a: THREE.Vector3; b: THREE.Vector3 },
  skip?: (sm: TrackSample) => boolean,
): THREE.BufferGeometry {
  const n = track.samples.length;
  const count = toIndex - fromIndex + 1;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];
  const skipped: boolean[] = [];
  for (let k = 0; k < count; k++) {
    const sm = track.samples[(fromIndex + k) % n];
    const { a, b } = edge(sm);
    positions.set([a.x, a.y, a.z, b.x, b.y, b.z], k * 6);
    const u = sm.s / 2;
    uvs.set([u, 0, u, 1], k * 4);
    skipped.push(skip ? skip(sm) : false);
    if (k < count - 1 && !skipped[k] && !(skip && skip(track.samples[(fromIndex + k + 1) % n]))) {
      const i = k * 2;
      indices.push(i, i + 1, i + 3, i, i + 3, i + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildShortcutRibbon(track: TrackData, samplesCount = 90): THREE.BufferGeometry {
  if (!track.shortcut) return new THREE.BufferGeometry();
  const curve = track.shortcut.curve;
  const hw = track.shortcut.halfWidth;
  const positions = new Float32Array((samplesCount + 1) * 2 * 3);
  const uvs = new Float32Array((samplesCount + 1) * 2 * 2);
  const indices: number[] = [];
  let prev = curve.getPointAt(0);
  let acc = 0;
  for (let k = 0; k <= samplesCount; k++) {
    const u = k / samplesCount;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const tx = t.x;
    const tz = t.z;
    const tl = Math.hypot(tx, tz) || 1;
    const rx = -tz / tl;
    const rz = tx / tl;
    if (k > 0) acc += p.distanceTo(prev);
    prev = p;
    positions.set([p.x - rx * hw, SHORTCUT_Y, p.z - rz * hw, p.x + rx * hw, SHORTCUT_Y, p.z + rz * hw], k * 6);
    uvs.set([0, acc / 5, 1, acc / 5], k * 4);
    if (k < samplesCount) {
      const a = k * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const colliderQuatYaw = (yaw: number) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });

export function addTrackColliders(
  world: RAPIER.World,
  track: TrackData,
  surfaces: SurfaceRegistry,
  roadMesh?: RoadMesh,
): void {
  const n = track.samples.length;

  // --- Road surface ------------------------------------------------------
  // GLB circuits collide with the visible road mesh itself, so wheels touch exactly the
  // asphalt the player sees; the centerline ribbon stays as the procedural fallback.
  if (roadMesh) {
    const collider = world.createCollider(
      RAPIER.ColliderDesc.trimesh(roadMesh.positions, roadMesh.indices).setFriction(1.0).setRestitution(0.02),
    );
    surfaces.set(collider.handle, 'asphalt');
    surfaces.markGround(collider.handle);
  } else {
    for (const range of track.roadRanges) {
      const geo = buildRoadStrip(track, range.fromIndex, range.toIndex, 12);
      const pos = geo.getAttribute('position').array as Float32Array;
      const idx = geo.getIndex()!.array as ArrayLike<number>;
      const collider = world.createCollider(
        RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx)).setFriction(1.0).setRestitution(0.02),
      );
      surfaces.set(collider.handle, range.surface);
      surfaces.markGround(collider.handle);
      geo.dispose();
    }
  }

  // --- Ground (grass) under and around the whole circuit -----------------
  const b = track.bounds;
  const groundHalfX = (b.maxX - b.minX) / 2 + 220;
  const groundHalfZ = (b.maxZ - b.minZ) / 2 + 220;
  const groundCx = (b.maxX + b.minX) / 2;
  const groundCz = (b.maxZ + b.minZ) / 2;
  const groundCollider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(groundHalfX, 0.5, groundHalfZ)
      .setTranslation(groundCx, GROUND_Y - 0.5, groundCz)
      .setFriction(1.0),
  );
  surfaces.set(groundCollider.handle, 'grass');
  surfaces.markGround(groundCollider.handle);

  // --- Gravel shortcut ----------------------------------------------------
  if (track.shortcut) {
    const geo = buildShortcutRibbon(track);
    const pos = geo.getAttribute('position').array as Float32Array;
    const idx = geo.getIndex()!.array as ArrayLike<number>;
    const collider = world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx)).setFriction(1.0).setRestitution(0.02),
    );
    surfaces.set(collider.handle, 'gravel');
    surfaces.markGround(collider.handle);
    geo.dispose();
  }

  // --- Side barriers as overlapping boxes ---------------------------------
  // GLB circuits use short barrier segments so they follow tight hairpins without cutting
  // into the road; the procedural layouts keep their original longer spans.
  const tightBarriers = track.barrierStep !== undefined;
  const stepSamples = Math.max(1, Math.round((track.barrierStep ?? 6) / track.ds));
  for (let i = 0; i < n; i += stepSamples) {
    const a = track.samples[i];
    const bsm = track.samples[(i + stepSamples) % n];
    const midS = a.s;
    const mid = a.pos.clone().add(bsm.pos).multiplyScalar(0.5);
    const dir = bsm.pos.clone().sub(a.pos);
    const len = Math.hypot(dir.x, dir.z);
    if (len < 0.01) continue;
    const yaw = Math.atan2(dir.x, dir.z);
    const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    const inTunnel = midS >= track.tunnel.from && midS <= track.tunnel.to;
    // GLB circuits can bank by over a metre across the road, so the wall starts below the
    // centreline surface and rises well above the raised edge instead of ending at rim height.
    const halfH = inTunnel ? 3.0 : track.roadY ? 2.6 : 0.7;
    const offset = barrierOffsetAt(track, midS) + 0.3;
    const baseY = track.roadY ? (track.roadY[i] ?? mid.y) : mid.y;
    const cy = track.roadY ? baseY + (inTunnel ? 3.3 : 1.0) : baseY + 0.7;
    for (const side of [-1, 1]) {
      const cx = mid.x + right.x * side * offset;
      const cz = mid.z + right.z * side * offset;
      if (isBarrierGap(track, cx, cz)) continue;
      const collider = world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.34, halfH, len / 2 + (tightBarriers ? 0.25 : 0.7))
          .setTranslation(cx, cy, cz)
          .setRotation(colliderQuatYaw(yaw))
          .setFriction(0.35),
      );
      surfaces.set(collider.handle, 'concrete');
    }
  }

  // --- Outer safety wall ---------------------------------------------------
  // A continuous second wall just outside the visual barriers: even if a corner
  // segment leaves a seam, the car cannot leave the track corridor.
  const safetyMargin = 2.2;
  for (let i = 0; i < n; i++) {
    const a = track.samples[i];
    const next = track.samples[(i + 1) % n];
    const dir = next.pos.clone().sub(a.pos);
    const len = Math.hypot(dir.x, dir.z);
    if (len < 0.01) continue;
    const yaw = Math.atan2(dir.x, dir.z);
    const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    const offset = barrierOffsetAt(track, a.s) + safetyMargin;
    const baseY = track.roadY ? (track.roadY[i] ?? a.pos.y) : a.pos.y;
    for (const side of [-1, 1]) {
      const cx = a.pos.x + right.x * side * offset;
      const cz = a.pos.z + right.z * side * offset;
      if (isBarrierGap(track, cx, cz)) continue;
      const collider = world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.45, 2.6, len / 2 + 0.6)
          .setTranslation(cx, baseY + 2.0, cz)
          .setRotation(colliderQuatYaw(yaw))
          .setFriction(0.3),
      );
      surfaces.set(collider.handle, 'concrete');
    }
  }

  // --- Shortcut side barriers: run the whole gravel strip and trim the
  //     parts that lie inside the road, so both worlds' walls meet up. ----
  if (track.shortcut) {
    const hw = track.shortcut.halfWidth;
    const roadEdge = track.halfWidth + BARRIER_OFFSET;
    const curve = track.shortcut.curve;
    const onRoad = (x: number, z: number) => {
      const prog = progressAt(track, x, z);
      const sm = track.samples[prog.index];
      const lat = (x - sm.pos.x) * sm.right.x + (z - sm.pos.z) * sm.right.z;
      return Math.abs(lat) < roadEdge + 0.15;
    };
    const segs = 44;
    for (let k = 0; k < segs; k++) {
      const a = curve.getPointAt(k / segs);
      const b = curve.getPointAt((k + 1) / segs);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const yaw = Math.atan2(dx, dz);
      const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
      for (const side of [-1, 1]) {
        const ax = a.x + right.x * side * (hw + 0.35);
        const az = a.z + right.z * side * (hw + 0.35);
        const bx = b.x + right.x * side * (hw + 0.35);
        const bz = b.z + right.z * side * (hw + 0.35);
        if (onRoad(ax, az) || onRoad(bx, bz)) continue;
        const collider = world.createCollider(
          RAPIER.ColliderDesc.cuboid(0.32, 0.7, len / 2 + 0.45)
            .setTranslation((ax + bx) * 0.5, SHORTCUT_Y + 0.7, (az + bz) * 0.5)
            .setRotation(colliderQuatYaw(yaw))
            .setFriction(0.35),
        );
        surfaces.set(collider.handle, 'concrete');
      }
    }
  }

  // --- Tunnel roof ---------------------------------------------------------
  const startIdx = Math.floor(track.tunnel.from / track.ds);
  const endIdx = Math.floor(track.tunnel.to / track.ds);
  for (let i = startIdx; i < endIdx; i += stepSamples) {
    const a = track.samples[i % n];
    const bsm = track.samples[(i + stepSamples) % n];
    const mid = a.pos.clone().add(bsm.pos).multiplyScalar(0.5);
    const dir = bsm.pos.clone().sub(a.pos);
    const len = Math.hypot(dir.x, dir.z);
    const yaw = Math.atan2(dir.x, dir.z);
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(track.halfWidth + 1.2, 0.3, len / 2 + 0.4)
        .setTranslation(mid.x, mid.y + TUNNEL_HEIGHT + 0.3, mid.z)
        .setRotation(colliderQuatYaw(yaw))
        .setFriction(0.3),
    );
    surfaces.set(collider.handle, 'concrete');
  }
}

// ---------------------------------------------------------------------------
// Visuals
// ---------------------------------------------------------------------------

function makeNoiseTexture(
  renderer: THREE.WebGLRenderer,
  base: string,
  specks: number,
  palette: [number, number][],
  size = 512,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < specks; i++) {
    const c = palette[Math.floor(Math.random() * palette.length)];
    const v = c[0] + Math.random() * c[1];
    ctx.fillStyle = `rgba(${Math.round(v)}, ${Math.round(v * 0.98)}, ${Math.round(v * 1.04)}, ${0.2 + Math.random() * 0.4})`;
    ctx.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2.4, 1 + Math.random() * 2.4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAsphaltMaps(renderer: THREE.WebGLRenderer): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const W = 512;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#191b22';
  ctx.fillRect(0, 0, W, H);
  // asphalt grain
  for (let i = 0; i < 16000; i++) {
    const v = 20 + Math.random() * 30;
    ctx.fillStyle = `rgba(${v + 10}, ${v + 12}, ${v + 24}, ${0.22 + Math.random() * 0.35})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2.4, 1 + Math.random() * 2.4);
  }
  // subtle tyre streaks along the racing line
  ctx.fillStyle = 'rgba(8, 9, 12, 0.22)';
  for (const u of [0.24, 0.37, 0.63, 0.76]) {
    ctx.fillRect(W * u, 0, W * 0.055, H);
  }
  // solid edge lines
  ctx.fillStyle = 'rgba(226, 236, 255, 0.8)';
  ctx.fillRect(W * 0.032, 0, W * 0.022, H);
  ctx.fillRect(W * 0.946, 0, W * 0.022, H);
  // dashed centre line: 2 dashes per tile
  ctx.fillStyle = 'rgba(226, 236, 255, 0.62)';
  for (let y = 0; y < H; y += H / 2) {
    ctx.fillRect(W * 0.489, y + H * 0.06, W * 0.022, H * 0.2);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  map.colorSpace = THREE.SRGBColorSpace;

  // roughness map: mid-grey asphalt with darker (glossier) wet patches
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = W;
  roughCanvas.height = H;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.fillStyle = '#c2c2c2';
  rctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 140; i++) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    const r = 30 + Math.random() * 110;
    const grad = rctx.createRadialGradient(x, y, 3, x, y, r);
    grad.addColorStop(0, 'rgba(92, 92, 92, 0.85)');
    grad.addColorStop(1, 'rgba(194, 194, 194, 0)');
    rctx.fillStyle = grad;
    rctx.beginPath();
    rctx.arc(x, y, r, 0, Math.PI * 2);
    rctx.fill();
  }
  for (let i = 0; i < 4000; i++) {
    const v = 150 + Math.random() * 90;
    rctx.fillStyle = `rgba(${v}, ${v}, ${v}, 0.25)`;
    rctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = map.anisotropy;

  return { map, roughnessMap };
}

function makeConcreteTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#565c6c';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 3000; i++) {
    const v = 70 + Math.random() * 50;
    ctx.fillStyle = `rgba(${v}, ${v + 4}, ${v + 14}, ${0.15 + Math.random() * 0.25})`;
    ctx.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  // Expansion joints: a slab seam across the lane and along the edges.
  ctx.fillStyle = 'rgba(18, 22, 32, 0.85)';
  ctx.fillRect(0, 0, size, 5);
  ctx.fillRect(0, size / 2 - 2, size, 4);
  ctx.fillStyle = 'rgba(230, 238, 255, 0.5)';
  ctx.fillRect(size * 0.05, 0, size * 0.015, size);
  ctx.fillRect(size * 0.935, 0, size * 0.015, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCheckerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const cell = 32;
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 8; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f2f5ff' : '#12131a';
      ctx.fillRect(x * cell, y * 16, cell, 16);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

function makeSignTexture(text: string, bg: string, fg: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, 244, 84);
  ctx.fillStyle = fg;
  ctx.font = 'bold 56px Segoe UI, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 52);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTrackVisuals(
  track: TrackData,
  renderer: THREE.WebGLRenderer,
  mapId: MapId = 'downtown',
): THREE.Group {
  const group = new THREE.Group();
  const n = track.samples.length;
  const w = track.halfWidth;
  const theme: MapTheme = MAP_THEMES[mapId] ?? MAP_THEMES.downtown;

  // --- Biome ground --------------------------------------------------------
  const b = track.bounds;
  const groundBase = '#' + theme.ground.toString(16).padStart(6, '0');
  const groundShift = mapId === 'desert' ? 0.95 : mapId === 'coastal' ? 0.9 : 1.0;
  const grassTex = makeNoiseTexture(renderer, groundBase, 9000, [[20, 22], [30, 26], [12, 18]]);
  grassTex.repeat.set(70, 70);
  const groundMesh = new THREE.Mesh(
    new THREE.PlaneGeometry((b.maxX - b.minX) + 440, (b.maxZ - b.minZ) + 440),
    new THREE.MeshStandardMaterial({ map: grassTex, color: new THREE.Color().setScalar(groundShift), roughness: 0.98, metalness: 0.0 }),
  );
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set((b.maxX + b.minX) / 2, GROUND_Y, (b.maxZ + b.minZ) / 2);
  groundMesh.receiveShadow = true;
  group.add(groundMesh);

  // --- Road by surface ------------------------------------------------------
  const surfaceTex = createSurfaceTextures();
  const tiled = (tex: THREE.Texture, rx: number, ry: number) => {
    const t = tex.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    return t;
  };
  const roadMaps = makeAsphaltMaps(renderer);
  const concreteTex = makeConcreteTexture(renderer);
  const roadNormal = tiled(surfaceTex.asphaltNormal, 2, 10);
  roadNormal.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const concreteRoadNormal = tiled(surfaceTex.concreteNormal, 2, 6);
  const roadMaterials: Record<SurfaceKind, THREE.MeshStandardMaterial> = {
    asphalt: new THREE.MeshStandardMaterial({
      map: roadMaps.map,
      roughnessMap: roadMaps.roughnessMap,
      normalMap: roadNormal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughness: 0.82,
      metalness: 0.15,
      envMapIntensity: 0.5,
    }),
    wet: new THREE.MeshStandardMaterial({
      map: roadMaps.map,
      roughnessMap: roadMaps.roughnessMap,
      normalMap: roadNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      color: 0x8fa6c4,
      roughness: 0.55,
      metalness: 0.22,
      envMapIntensity: 0.85,
    }),
    concrete: new THREE.MeshStandardMaterial({
      map: concreteTex,
      normalMap: concreteRoadNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: tiled(surfaceTex.concreteRough, 2, 6),
      roughness: 0.85,
      metalness: 0.05,
    }),
    gravel: new THREE.MeshStandardMaterial({
      color: 0x6b5a48,
      normalMap: tiled(surfaceTex.asphaltNormal, 4, 8),
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.95,
    }),
    grass: new THREE.MeshStandardMaterial({ color: 0x1f3a2a, roughness: 1 }),
  };
  for (const range of track.roadRanges) {
    const mesh = new THREE.Mesh(buildRoadStrip(track, range.fromIndex, range.toIndex, 12), roadMaterials[range.surface]);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // --- Gravel shortcut ------------------------------------------------------
  if (track.shortcut) {
    const gravelTex = makeNoiseTexture(renderer, '#5e4d3b', 12000, [[90, 70], [130, 70], [50, 40]], 256);
    const gravelMat = new THREE.MeshStandardMaterial({
      map: gravelTex,
      normalMap: tiled(surfaceTex.asphaltNormal, 2, 4),
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughness: 0.95,
      metalness: 0.02,
    });
    const shortcutMesh = new THREE.Mesh(buildShortcutRibbon(track), gravelMat);
    shortcutMesh.receiveShadow = true;
    group.add(shortcutMesh);
  }

  // --- Barriers (wall ribbon + neon cap), skipping shortcut gaps -----------
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x6b6e74,
    roughness: 1.0,
    normalMap: tiled(surfaceTex.concreteNormal, 1, 1),
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: tiled(surfaceTex.concreteRough, 1, 1),
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: 0x8c9096,
    roughness: 0.4,
    metalness: 0.8,
    normalMap: tiled(surfaceTex.curbNormal, 1, 1),
    normalScale: new THREE.Vector2(0.4, 0.4),
    side: THREE.DoubleSide,
  });
  for (const side of [-1, 1]) {
    const skip = (sm: TrackSample) => {
      const off = barrierOffsetAt(track, sm.s);
      return isBarrierGap(track, sm.pos.x + sm.right.x * side * off, sm.pos.z + sm.right.z * side * off);
    };
    group.add(
      new THREE.Mesh(
        buildRibbon(
          track,
          0,
          n,
          (sm) => {
            const off = barrierOffsetAt(track, sm.s);
            const ox = sm.pos.x + sm.right.x * side * off;
            const oz = sm.pos.z + sm.right.z * side * off;
            return {
              a: new THREE.Vector3(ox, sm.pos.y, oz),
              b: new THREE.Vector3(ox, sm.pos.y + BARRIER_HEIGHT, oz),
            };
          },
          skip,
        ),
        wallMat,
      ),
    );
    group.add(
      new THREE.Mesh(
        buildRibbon(
          track,
          0,
          n,
          (sm) => {
            const off = barrierOffsetAt(track, sm.s);
            const ox = sm.pos.x + sm.right.x * side * off;
            const oz = sm.pos.z + sm.right.z * side * off;
            return {
              a: new THREE.Vector3(ox, sm.pos.y + BARRIER_HEIGHT, oz),
              b: new THREE.Vector3(ox, sm.pos.y + BARRIER_HEIGHT + 0.12, oz),
            };
          },
          skip,
        ),
        capMat,
      ),
    );
  }

  // --- Wet zone markers: blue pylons + "BASAH" signs -------------------------
  const pylonMat = new THREE.MeshStandardMaterial({
    color: 0x3a3222,
    emissive: 0xffb454,
    emissiveIntensity: 0.45,
    roughness: 0.55,
  });
  for (const sMark of [track.wet.from, track.wet.to]) {
    const sm = sampleAtDistance(track, sMark);
    for (const side of [-1, 1]) {
      const off = barrierOffsetAt(track, sMark) + 1.3;
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.4, 0.22), pylonMat);
      pylon.position.set(sm.pos.x + sm.right.x * side * off, sm.pos.y + 1.7, sm.pos.z + sm.right.z * side * off);
      group.add(pylon);
    }
  }
  const wetSign = sampleAtDistance(track, track.wet.from);
  const wetSignTex = makeSignTexture('BASAH', '#0b2144', '#8fd0ff');
  for (const side of [-1, 1]) {
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(3.0, 1.15),
      new THREE.MeshStandardMaterial({ map: wetSignTex, emissive: 0xffc98a, emissiveIntensity: 0.35, emissiveMap: wetSignTex, side: THREE.DoubleSide }),
    );
    const off = barrierOffsetAt(track, track.wet.from) + 0.9;
    sign.position.set(
      wetSign.pos.x + wetSign.right.x * side * off,
      wetSign.pos.y + 2.4,
      wetSign.pos.z + wetSign.right.z * side * off,
    );
    sign.lookAt(sign.position.x - wetSign.tangent.x * 10, sign.position.y, sign.position.z - wetSign.tangent.z * 10);
    group.add(sign);
  }

  // --- Tunnel shell ---------------------------------------------------------
  const tStart = Math.floor(track.tunnel.from / track.ds);
  const tEnd = Math.ceil(track.tunnel.to / track.ds);
  const tunnelMat = new THREE.MeshStandardMaterial({
    color: 0x222a40,
    roughness: 0.78,
    metalness: 0.15,
    side: THREE.DoubleSide,
  });
  const tunnelGlowMat = new THREE.MeshStandardMaterial({
    color: 0x4a463a,
    emissive: 0xffd6a0,
    emissiveIntensity: 0.75,
    roughness: 0.5,
    side: THREE.DoubleSide,
  });
  for (const side of [-1, 1]) {
    group.add(
      new THREE.Mesh(
        buildRibbon(track, tStart, tEnd, (sm) => {
          const ox = sm.pos.x + sm.right.x * side * (w + 0.8);
          const oz = sm.pos.z + sm.right.z * side * (w + 0.8);
          return {
            a: new THREE.Vector3(ox, sm.pos.y, oz),
            b: new THREE.Vector3(ox, sm.pos.y + TUNNEL_HEIGHT, oz),
          };
        }),
        tunnelMat,
      ),
    );
    group.add(
      new THREE.Mesh(
        buildRibbon(track, tStart, tEnd, (sm) => {
          const ox = sm.pos.x + sm.right.x * side * (w - 0.4);
          const oz = sm.pos.z + sm.right.z * side * (w - 0.4);
          return {
            a: new THREE.Vector3(ox, sm.pos.y + TUNNEL_HEIGHT - 0.5, oz),
            b: new THREE.Vector3(ox, sm.pos.y + TUNNEL_HEIGHT - 0.25, oz),
          };
        }),
        tunnelGlowMat,
      ),
    );
  }
  group.add(
    new THREE.Mesh(
      buildRibbon(track, tStart, tEnd, (sm) => ({
        a: new THREE.Vector3(
          sm.pos.x - sm.right.x * (w + 1.2),
          sm.pos.y + TUNNEL_HEIGHT,
          sm.pos.z - sm.right.z * (w + 1.2),
        ),
        b: new THREE.Vector3(
          sm.pos.x + sm.right.x * (w + 1.2),
          sm.pos.y + TUNNEL_HEIGHT,
          sm.pos.z + sm.right.z * (w + 1.2),
        ),
      })),
      tunnelMat,
    ),
  );

  // --- Start / finish line + grid markers ------------------------------------
  const start = track.start;
  const startYaw = Math.atan2(start.tangent.x, start.tangent.z);
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(w * 2, 2.4),
    new THREE.MeshStandardMaterial({ map: makeCheckerTexture(), roughness: 0.6, metalness: 0.1 }),
  );
  line.rotation.order = 'YXZ';
  line.rotation.y = startYaw;
  line.rotation.x = -Math.PI / 2;
  line.position.set(start.pos.x, start.pos.y + 0.03, start.pos.z);
  group.add(line);

  const gateMat = new THREE.MeshStandardMaterial({ color: 0x28304d, roughness: 0.5, metalness: 0.5 });
  const gateGlow = new THREE.MeshStandardMaterial({
    color: 0x3a3324,
    emissive: 0xffc074,
    emissiveIntensity: 0.85,
    roughness: 0.5,
  });
  const sideVec = new THREE.Vector3(-Math.cos(startYaw), 0, Math.sin(startYaw));
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7, 0.5), gateMat);
    post.position.set(start.pos.x + sideVec.x * side * (w + 0.9), 3.5, start.pos.z + sideVec.z * side * (w + 0.9));
    post.castShadow = true;
    group.add(post);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 6.6, 0.12), gateGlow);
    strip.position.set(
      start.pos.x + sideVec.x * side * (w + 0.9),
      3.5,
      start.pos.z + sideVec.z * side * (w + 0.9) + 0.28,
    );
    strip.rotation.y = startYaw;
    group.add(strip);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(w * 2 + 2.6, 0.6, 0.6), gateMat);
  beam.position.set(start.pos.x, 6.7, start.pos.z);
  beam.rotation.y = startYaw;
  group.add(beam);
  const beamGlow = new THREE.Mesh(new THREE.BoxGeometry(w * 2 + 2.4, 0.14, 0.62), gateGlow);
  beamGlow.position.set(start.pos.x, 6.35, start.pos.z);
  beamGlow.rotation.y = startYaw;
  group.add(beamGlow);

  const gridPadMat = new THREE.MeshStandardMaterial({
    color: 0xc9c9c2,
    roughness: 0.75,
    metalness: 0.05,
  });
  for (const slot of track.grid) {
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.22), gridPadMat);
    pad.rotation.x = -Math.PI / 2;
    pad.rotation.z = -slot.yaw;
    pad.position.set(slot.pos.x, slot.pos.y - 0.72, slot.pos.z + 2.0);
    group.add(pad);
  }

  return group;
}

export interface SceneLights {
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  follow(target: THREE.Vector3): void;
  setSunDirection(x: number, y: number, z: number): void;
}

export function createSceneLights(scene: THREE.Scene): SceneLights {
  const hemi = new THREE.HemisphereLight(0x9aa8ff, 0x14141f, 0.8);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xc6d2ff, 2.1);
  sun.position.set(45, 80, 35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -60;
  sun.shadow.camera.right = 60;
  sun.shadow.camera.top = 60;
  sun.shadow.camera.bottom = -60;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 220;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.035;
  scene.add(sun);
  scene.add(sun.target);

  const fill = new THREE.DirectionalLight(0xff7ad9, 0.55);
  fill.position.set(-55, 35, -70);
  scene.add(fill);
  scene.add(fill.target);

  const offset = new THREE.Vector3(45, 80, 35);
  return {
    hemi,
    sun,
    fill,
    follow(target: THREE.Vector3) {
      sun.position.copy(target).add(offset);
      sun.target.position.copy(target);
      sun.target.updateMatrixWorld();
    },
    setSunDirection(x: number, y: number, z: number) {
      const len = Math.hypot(x, y, z) || 1;
      offset.set((x / len) * 100, Math.max(12, (y / len) * 100), (z / len) * 100);
    },
  };
}

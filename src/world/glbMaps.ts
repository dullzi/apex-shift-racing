import * as THREE from 'three';
import type { MapTheme } from './mapThemes';
import { lightingPresetFor, type TimeOfDay } from './tracksConfig';
import {
  CHECKPOINT_COUNT,
  type RoadRange,
  type TrackData,
  type TrackSample,
} from './track';
import { extractConfigHazards, hazardsFromGlbMeshes, type GlbHazardMesh, type TrackHazard } from './hazards';

import alpineCfg from '../config/mapConfigs/alpine_track_config.json';
import arcticCfg from '../config/mapConfigs/arctic_outpost_config.json';
import coastalCfg from '../config/mapConfigs/coastal_track_config.json';
import desertCfg from '../config/mapConfigs/desert_canyon_run.json';
import dragonCitadelCfg from '../config/mapConfigs/dragon_citadel_config.json';
import dragonHoardCfg from '../config/mapConfigs/dragon_hoard_config.json';
import harborCfg from '../config/mapConfigs/harbor_track_config.json';
import isekaiCfg from '../config/mapConfigs/isekai_battlefield_config.json';
import kyotoCfg from '../config/mapConfigs/kyoto_track_config.json';
import gunungCfg from '../config/mapConfigs/map-gunung-jalur.json';
import pantaiCfg from '../config/mapConfigs/map-pantai-lengkap.json';
import quarryCfg from '../config/mapConfigs/quarry_labyrinth_config.json';
import rainforestCfg from '../config/mapConfigs/rainforest_track_config.json';
import skyreachCfg from '../config/mapConfigs/skyreach_track_config.json';
import sunkenDamCfg from '../config/mapConfigs/sunken_dam_config.json';
import timesSquareCfg from '../config/mapConfigs/times-square.json';

export interface MapAtmosphere extends MapTheme {
  timeOfDay: TimeOfDay;
  lampScale: number;
  exposure: number;
  sunIntensity: number;
  sunDirection: [number, number, number];
  envIntensity: number;
  bloom: { strength: number; radius: number; threshold: number };
}

export interface GlbMapDef {
  id: string;
  name: string;
  subtitle: string;
  difficulty: string;
  laps: number;
  glb: string;
  accent: string;
  accent2: string;
  config: unknown;
  theme: MapAtmosphere;
  /** Mesh-node name pattern of the drivable road inside the GLB. */
  roadPattern: RegExp;
}

type Vec3 = [number, number, number];

interface RawSample {
  x: number;
  y: number;
  z: number;
  w: number;
  rawS?: number;
}

interface NormalizedConfig {
  name?: string;
  points: RawSample[];
  closed: boolean;
  startS: number;
  width: number;
  fogColor?: string;
  fogDensity?: number;
  exposure?: number;
  sunColor?: string;
  sunIntensity?: number;
  sunDirection?: Vec3;
  hemiSky?: string;
  hemiGround?: string;
  hemiIntensity?: number;
  sky?: [string, string, string];
  envIntensity?: number;
  bloom?: { strength: number; radius: number; threshold: number };
  timeOfDay?: string;
}

function hexColor(value: unknown, fallback: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) return '#' + value.toString(16).padStart(6, '0');
  if (typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value)) return value;
  return fallback;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function toRawSample(entry: unknown): RawSample | null {
  if (Array.isArray(entry)) {
    const x = num(entry[0]);
    const y = num(entry[1]) ?? 0;
    const z = num(entry[2]);
    if (x === undefined || z === undefined) return null;
    return { x, y, z, w: num(entry[3]) ?? 0 };
  }
  if (!entry || typeof entry !== 'object') return null;
  const o = entry as Record<string, unknown>;
  const p = (Array.isArray(o.p) ? o.p : Array.isArray(o.position) ? o.position : null) as unknown[] | null;
  if (!p) return null;
  const x = num(p[0]);
  const y = num(p[1]) ?? 0;
  const z = num(p[2]);
  if (x === undefined || z === undefined) return null;
  return {
    x,
    y,
    z,
    w: num(o.w) ?? num(o.width) ?? num(o.half_width) ?? num(o.half_width_m) ?? 0,
    rawS: num(o.s) ?? num(o.s_m) ?? num(o.distance),
  };
}

function pickWidth(cfg: Record<string, any>, samples: RawSample[]): number {
  const ws = samples.map((s) => s.w).filter((v) => v > 0.5);
  if (ws.length) return ws.reduce((a, b) => a + b, 0) / ws.length;
  const cpHalf = Array.isArray(cfg.checkpoints)
    ? (num(cfg.checkpoints[0]?.half_width) ?? num(cfg.checkpoints[0]?.half_width_m))
    : undefined;
  const cpWidth = cpHalf !== undefined ? cpHalf * 2 : undefined;
  const range = cfg.track?.width_range_m;
  const rangeWidth = Array.isArray(range) ? ((num(range[0]) ?? 16) + (num(range[1]) ?? 16)) / 2 : undefined;
  return (
    num(cfg.width) ??
    num(cfg.track?.road_width_m) ??
    rangeWidth ??
    num(cfg.meta?.roadWidth) ??
    num(cfg.road?.widthMain) ??
    num(cfg.road?.width) ??
    num(cfg.spawnPoint?.width) ??
    cpWidth ??
    16
  );
}

function normalizeConfig(rawInput: unknown): NormalizedConfig {
  const cfg = rawInput as Record<string, any>;
  const list: unknown[] = cfg.centerline ?? cfg.points ?? cfg.road?.centerline ?? [];
  const points: RawSample[] = [];
  for (const e of list) {
    const s = toRawSample(e);
    if (s) points.push(s);
  }
  const rendering = cfg.rendering ?? {};
  const lighting = cfg.lighting ?? {};
  const post = cfg.postProcessing ?? {};
  const fog = cfg.fog ?? rendering.fog ?? post.fog;
  const atmo = cfg.atmosphere ?? {};
  const sun = lighting.sun ?? cfg.sun ?? rendering.moon ?? lighting.moon;
  const hemi = lighting.hemisphere ?? cfg.hemisphere ?? rendering.hemisphere;
  const bloom = post.bloom ?? cfg.bloom ?? rendering.bloom ?? (cfg.toneMapping ? undefined : cfg.bloom);
  const skyRaw = cfg.sky ?? rendering.sky;
  let sky: [string, string, string] | undefined;
  if (skyRaw && typeof skyRaw === 'object') {
    const top = hexColor(skyRaw.top ?? skyRaw.zenith, '');
    const horizon = hexColor(skyRaw.horizon, '');
    const mid = hexColor(skyRaw.middle ?? skyRaw.upper, horizon);
    if (top && horizon) sky = [top, mid, horizon];
  }
  const dir = sun?.direction_to_sun ?? sun?.direction;
  const startS = num(cfg.finishLine?.s) ?? num(cfg.start_finish?.s) ?? 0;
  return {
    name: typeof cfg.name === 'string' ? cfg.name : typeof cfg.meta?.name === 'string' ? cfg.meta.name : undefined,
    points,
    closed: cfg.closed ?? cfg.loop ?? cfg.track?.closed_loop ?? true,
    startS,
    width: pickWidth(cfg, points),
    fogColor: fog?.color ?? atmo.fogColor,
    fogDensity: num(fog?.density) ?? num(atmo.fogDensity),
    exposure:
      num(cfg.exposure) ??
      num(lighting.exposure) ??
      num(rendering.exposure) ??
      num(cfg.toneMapping?.exposure) ??
      num(atmo.exposure),
    sunColor: sun?.color ?? (atmo.moonColor as string | undefined),
    sunIntensity: num(sun?.intensity) ?? num(atmo.moonIntensity),
    sunDirection: Array.isArray(dir) && dir.length >= 3 ? [num(dir[0]) ?? 0, num(dir[1]) ?? 1, num(dir[2]) ?? 0] : undefined,
    hemiSky: hemi?.sky,
    hemiGround: hemi?.ground,
    hemiIntensity: num(hemi?.intensity),
    sky,
    envIntensity: num(rendering.environmentIntensity) ?? num(cfg.environment?.intensity) ?? num(lighting.envIntensity),
    timeOfDay: typeof cfg.timeOfDay === 'string' ? cfg.timeOfDay : undefined,
    bloom:
      bloom && (num(bloom.strength) !== undefined || num(bloom.radius) !== undefined)
        ? {
            strength: num(bloom.strength) ?? 0.3,
            radius: num(bloom.radius) ?? 0.4,
            threshold: num(bloom.threshold) ?? 0.9,
          }
        : undefined,
  };
}

function deriveTheme(id: string, name: string, cfg: NormalizedConfig, accent: string, accent2: string): MapAtmosphere {
  const preset = lightingPresetFor(id, cfg.timeOfDay);
  const fogColor = hexColor(cfg.fogColor, preset.timeOfDay === 'day' ? '#8fa8c4' : '#10131f');
  const hemiSky = hexColor(cfg.hemiSky, preset.hemiSky);
  const hemiGround = hexColor(cfg.hemiGround, preset.hemiGround);
  const sun = hexColor(cfg.sunColor, preset.sunColor);
  const skyTop = cfg.sky?.[0] ?? hemiSky;
  const skyUpper = cfg.sky?.[1] ?? hemiSky;
  const skyHorizon = cfg.sky?.[2] ?? fogColor;
  const skyBelow = fogColor;
  return {
    id,
    label: name,
    sky: [skyTop, skyUpper, skyHorizon, skyBelow],
    fog: new THREE.Color(fogColor).getHex(),
    fogDensity: cfg.fogDensity ?? 0.0035,
    ground: new THREE.Color(fogColor).getHex(),
    buildings: { near: 0, far: 0, minH: 10, maxH: 20 },
    trees: 0,
    treeKind: 'leafy',
    lamps: 0xffb454,
    hemi: [new THREE.Color(hemiSky).getHex(), new THREE.Color(hemiGround).getHex(), preset.hemiIntensity],
    moon: new THREE.Color(sun).getHex(),
    billboards: [],
    timeOfDay: preset.timeOfDay,
    lampScale: preset.lampScale,
    exposure: preset.exposure,
    sunIntensity: preset.sunIntensity,
    sunDirection: preset.sunDirection,
    envIntensity: preset.envIntensity,
    bloom: { ...preset.bloom },
    accent,
    accent2,
  } as MapAtmosphere & { accent: string; accent2: string };
}

interface MapEntry {
  id: string;
  name: string;
  subtitle: string;
  difficulty: string;
  laps: number;
  glb: string;
  accent: string;
  accent2: string;
  config: unknown;
  roadPattern: RegExp;
}

const ENTRIES: MapEntry[] = [
  { id: 'alpine_village_track', name: 'Alpine Village', subtitle: 'Desa pegunungan · danau & salju', difficulty: 'Sedang', laps: 3, glb: 'alpine_village_track.glb', accent: '#7fd8ff', accent2: '#3a7bff', config: alpineCfg, roadPattern: /^Static_road_asphalt$/ },
  { id: 'arctic_outpost', name: 'Arctic Outpost', subtitle: 'Pos glasial · es & angin salju', difficulty: 'Sulit', laps: 3, glb: 'arctic_outpost.glb', accent: '#8fe8ff', accent2: '#4a6cff', config: arcticCfg, roadPattern: /^(MainTrack|Shortcuts)_packed_snow$/ },
  { id: 'coastal_highway', name: 'Coastal Highway', subtitle: 'Jalan pesisir · tebing & pasar', difficulty: 'Mudah', laps: 2, glb: 'coastal_highway.glb', accent: '#ffc36a', accent2: '#ff6a3d', config: coastalCfg, roadPattern: /^Road_road_asphalt$/ },
  { id: 'desert_canyon_run', name: 'Desert Canyon', subtitle: 'Ngarai merah · tikungan cepat', difficulty: 'Sedang', laps: 3, glb: 'desert_canyon_run.glb', accent: '#ffb04a', accent2: '#ff5a3c', config: desertCfg, roadPattern: /^Road_Asphalt$/ },
  { id: 'dragon_citadel', name: 'Dragon Citadel', subtitle: 'Benteng naga · koloseum runtuh', difficulty: 'Sulit', laps: 3, glb: 'dragon_citadel.glb', accent: '#ff7a4a', accent2: '#c22b2b', config: dragonCitadelCfg, roadPattern: /^Road(__0)?$/ },
  { id: 'dragon_hoard', name: "Dragon's Hoard", subtitle: 'Lembah obsidian · sarang naga', difficulty: 'Sulit', laps: 2, glb: 'dragon_hoard.glb', accent: '#ff9a4a', accent2: '#ff3b6b', config: dragonHoardCfg, roadPattern: /^COL_Road(__0)?$/ },
  { id: 'harbor_terminal', name: 'Harbor Terminal', subtitle: 'Pelabuhan malam · dermaga basah', difficulty: 'Sedang', laps: 3, glb: 'harbor_terminal.glb', accent: '#5ad8ff', accent2: '#2a6bff', config: harborCfg, roadPattern: /^Road__0$/ },
  { id: 'isekai_battlefield', name: 'Isekai Battlefield', subtitle: 'Medan perang fantasi · desa & benteng', difficulty: 'Sedang', laps: 3, glb: 'isekai_battlefield.glb', accent: '#ffd36a', accent2: '#ff5a8a', config: isekaiCfg, roadPattern: /^COL_Road(__0)?$/ },
  { id: 'kyoto_track', name: 'Kyoto Old Town', subtitle: 'Kota tua · kuil & lentera', difficulty: 'Sulit', laps: 4, glb: 'kyoto_track.glb', accent: '#ff8a5a', accent2: '#ff3b7a', config: kyotoCfg, roadPattern: /^ROAD_(asphalt|cobble|bridge)_\d+$/ },
  { id: 'map-gunung', name: 'Gunung Pass', subtitle: 'Jalur gunung · gua & tebing', difficulty: 'Sulit', laps: 2, glb: 'map-gunung.glb', accent: '#9dff8a', accent2: '#2fbf8f', config: gunungCfg, roadPattern: /^Road$/ },
  { id: 'map-pantai-lengkap', name: 'Pantai Lengkap', subtitle: 'Sirkuit pantai · jembatan & tikungan', difficulty: 'Mudah', laps: 2, glb: 'map-pantai-lengkap.glb', accent: '#6fe8ff', accent2: '#2e97ff', config: pantaiCfg, roadPattern: /^(Road|Bridge)(__0)?$/ },
  { id: 'quarry_labyrinth', name: 'Quarry Labyrinth', subtitle: 'Tambang terbengkalai · labirin batu', difficulty: 'Sulit', laps: 2, glb: 'quarry_labyrinth.glb', accent: '#d8a86a', accent2: '#8a5a3a', config: quarryCfg, roadPattern: /^COL_Road(__0)?$/ },
  { id: 'rainforest_track', name: 'Rainforest Circuit', subtitle: 'Hutan tropis · pura kuno', difficulty: 'Sedang', laps: 3, glb: 'rainforest_track.glb', accent: '#8dff8a', accent2: '#2fa86a', config: rainforestCfg, roadPattern: /^COL_Road(__0)?$/ },
  { id: 'skyreach_sanctum', name: 'Skyreach Sanctum', subtitle: 'Sanctum melayang · kristal & awan', difficulty: 'Sulit', laps: 3, glb: 'skyreach_sanctum.glb', accent: '#b8d8ff', accent2: '#8a7aff', config: skyreachCfg, roadPattern: /^COL_Road(__0)?$/ },
  { id: 'sunken_dam', name: 'Sunken Dam', subtitle: 'Metro terendam · bendungan banjir', difficulty: 'Sedang', laps: 2, glb: 'sunken_dam.glb', accent: '#6ad8e8', accent2: '#2a7abf', config: sunkenDamCfg, roadPattern: /^Road_\d+__0$/ },
  { id: 'times-square', name: 'Times Square', subtitle: 'Kota neon · lampu & papan reklame', difficulty: 'Mudah', laps: 3, glb: 'times-square.glb', accent: '#ffcf6a', accent2: '#ff3b8a', config: timesSquareCfg, roadPattern: /^Road$/ },
];

export const GLB_MAPS: GlbMapDef[] = ENTRIES.map((e) => {
  const cfg = normalizeConfig(e.config);
  return {
    id: e.id,
    name: e.name,
    subtitle: e.subtitle,
    difficulty: e.difficulty,
    laps: e.laps,
    glb: `/cars/maps/${e.glb}`,
    accent: e.accent,
    accent2: e.accent2,
    config: e.config,
    roadPattern: e.roadPattern,
    theme: deriveTheme(e.id, e.name, cfg, e.accent, e.accent2),
  };
});

export const GLB_MAP_ORDER: string[] = GLB_MAPS.map((m) => m.id);
const BY_ID = new Map(GLB_MAPS.map((m) => [m.id, m]));

export function glbMapDef(id: string): GlbMapDef | undefined {
  return BY_ID.get(id);
}

export function glbMapTheme(id: string): MapAtmosphere {
  return (BY_ID.get(id) ?? GLB_MAPS[0]).theme;
}

export function glbMapAtmosphere(id: string): MapAtmosphere {
  return glbMapTheme(id);
}

function resample(points: RawSample[], count: number, closed: boolean, startOffset: number): RawSample[] {
  const n = points.length;
  const segCount = closed ? n : n - 1;
  const cum: number[] = [0];
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    cum.push(cum[i] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const total = cum[segCount] || 1;
  const offset = closed ? ((startOffset % total) + total) % total : 0;
  const out: RawSample[] = [];
  let seg = 0;
  for (let i = 0; i < count; i++) {
    const target = ((i / count) * total + offset) % total;
    while (seg < segCount - 1 && cum[seg + 1] < target) seg++;
    while (seg > 0 && cum[seg] > target) seg--;
    const a = points[seg];
    const b = points[(seg + 1) % n];
    const span = cum[seg + 1] - cum[seg] || 1;
    const t = Math.max(0, Math.min(1, (target - cum[seg]) / span));
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, w: a.w });
  }
  return out;
}

const CURVATURE_SCALE = 1.5;
const trackCache = new Map<string, TrackData>();

/** Geometry measured from the GLB road meshes once the map has loaded. */
export interface GlbRoadMetrics {
  /** Barrier line lateral offset (m) per centerline sample, flush with the visible road edge. */
  barrierOffsets: number[];
  /** Visible road height (m) per centerline sample. */
  roadY: number[];
  /** Median road half-width (m), used by AI / checkpoints / HUD. */
  halfWidth: number;
}

const roadOverrides = new Map<string, GlbRoadMetrics>();
const roadSurfaces = new Map<string, { positions: Float32Array; indices: Uint32Array }>();
const glbHazards = new Map<string, TrackHazard[]>();
const configHazards = new Map<string, TrackHazard[]>();

/** Register hazard meshes detected in a loaded GLB (used for maps whose config has none). */
export function registerGlbHazardMeshes(id: string, meshes: GlbHazardMesh[]): TrackHazard[] {
  const configured = configHazards.get(id) ?? extractConfigHazards(glbMapDef(id)?.config, id);
  configHazards.set(id, configured);
  const seen = new Set<string>();
  const list: TrackHazard[] = [];
  for (const h of hazardsFromGlbMeshes(meshes)) {
    h.source = 'glb';
    const key = `${h.type}|${h.x.toFixed(1)}|${h.z.toFixed(1)}`;
    if (seen.has(key)) continue;
    const duplicate = configured.some((c) => {
      if (Math.abs(c.x - h.x) > 4 || Math.abs(c.z - h.z) > 4) return false;
      return c.kind === h.kind;
    });
    if (duplicate) continue;
    seen.add(key);
    list.push(h);
  }
  glbHazards.set(id, list);
  const cached = trackCache.get(id);
  if (cached) cached.hazards = [...configured, ...list];
  return list;
}

export function getMapHazards(id: string): TrackHazard[] {
  return [...(configHazards.get(id) ?? []), ...(glbHazards.get(id) ?? [])];
}

export function getGlbRoadMetrics(id: string): GlbRoadMetrics | undefined {
  return roadOverrides.get(id);
}

export function getGlbRoadSurface(id: string): { positions: Float32Array; indices: Uint32Array } | undefined {
  return roadSurfaces.get(id);
}

/** Store the measured GLB road metrics; updates the cached TrackData in place. */
export function applyGlbRoadMetrics(
  id: string,
  road: { positions: Float32Array; indices: Uint32Array },
  metrics: GlbRoadMetrics,
): void {
  roadSurfaces.set(id, road);
  roadOverrides.set(id, metrics);
  const cached = trackCache.get(id);
  if (cached) {
    cached.halfWidth = metrics.halfWidth;
    cached.barrierOffsets = metrics.barrierOffsets;
    cached.roadY = metrics.roadY;
    const near = (x: number, z: number) => {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < cached.samples.length; i++) {
        const p = cached.samples[i].pos;
        const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    };
    for (const g of cached.grid) g.pos.y = metrics.roadY[near(g.pos.x, g.pos.z)] + 0.75;
    for (const cp of cached.checkpoints) cp.pos.y = metrics.roadY[near(cp.pos.x, cp.pos.z)];
  }
}

export function buildGlbTrackData(id: string): TrackData {
  const cached = trackCache.get(id);
  if (cached) return cached;
  const def = BY_ID.get(id);
  if (!def) throw new Error(`Unknown GLB map: ${id}`);
  const cfg = normalizeConfig(def.config);
  if (cfg.points.length < 3) throw new Error(`Map ${id} has no usable centerline`);
  const parsedHazards = extractConfigHazards(def.config, id);
  configHazards.set(id, parsedHazards);
  const raw = cfg.points;
  const n0 = raw.length;
  const segCount = cfg.closed ? n0 : n0 - 1;
  let rawLength = 0;
  for (let i = 0; i < segCount; i++) {
    const a = raw[i];
    const b = raw[(i + 1) % n0];
    rawLength += Math.hypot(b.x - a.x, b.z - a.z);
  }
  const SAMPLE_COUNT = Math.max(600, Math.min(1600, Math.round(rawLength / 3)));
  const pts = resample(raw, SAMPLE_COUNT, cfg.closed, cfg.startS);
  // Densify if the source is coarse; resample already does linear interpolation.
  const length = rawLength;
  const ds = length / SAMPLE_COUNT;
  // Until the GLB road mesh has been measured, fall back to the config width with a shoulder;
  // once loaded, applyGlbRoadMetrics replaces this with the real road edge per sample.
  const configuredHalfWidth = Math.max(5.0, (cfg.width / 2) * 1.22);
  const override = roadOverrides.get(id);
  const halfWidth = override?.halfWidth ?? configuredHalfWidth;

  const samples: TrackSample[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const p = pts[i];
    const prev = pts[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const next = pts[(i + 1) % SAMPLE_COUNT];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    const tangent = new THREE.Vector3(tx / tl, 0, tz / tl);
    const pos = new THREE.Vector3(p.x, p.y, p.z);
    samples.push({
      index: i,
      s: i * ds,
      pos,
      tangent,
      right: new THREE.Vector3(-tangent.z, 0, tangent.x),
      curvature: 0,
    });
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  // Measure curvature over a ~2-sample span so abrupt 90-degree village/hairpin corners are
  // not averaged away into a harmless-looking spike; the AI relies on this for braking.
  const span = Math.max(1, Math.round(2.5 / ds));
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const a = samples[i].tangent;
    const b = samples[(i + span) % SAMPLE_COUNT].tangent;
    const cross = a.z * b.x - a.x * b.z;
    const dot = a.x * b.x + a.z * b.z;
    let k = Math.atan2(cross, dot) / (span * ds);
    // Scale curvature up slightly: GLB centerlines have abrupt hairpins where the arcade
    // grip limit is reached at the sample's own curvature; the AI needs to brake earlier.
    k *= CURVATURE_SCALE;
    for (let j = 0; j <= span; j++) {
      const idx = (i + j) % SAMPLE_COUNT;
      if (Math.abs(k) > Math.abs(samples[idx].curvature)) samples[idx].curvature = k;
    }
  }

  const roadRanges: RoadRange[] = [{ fromIndex: 0, toIndex: SAMPLE_COUNT, surface: 'asphalt' }];
  const data: TrackData = {
    samples,
    length,
    ds,
    halfWidth,
    start: samples[0],
    grid: [],
    checkpoints: [],
    tunnel: { from: -1, to: -1 },
    jump: { from: -1, to: -1, height: 0 },
    wet: { from: -1, to: -1 },
    grassRanges: [],
    roadRanges,
    shortcut: null,
    bounds: { minX, maxX, minZ, maxZ },
    barrierStep: 1.6,
    barrierOffsets: override?.barrierOffsets,
    roadY: override?.roadY,
    hazards: [...parsedHazards, ...(glbHazards.get(id) ?? [])],
  };

  const lateral = Math.max(1.6, Math.min(2.6, halfWidth * 0.45));
  for (let i = 0; i < 4; i++) {
    const row = Math.floor(i / 2);
    const s = -(8 + row * 7);
    const sample = sampleAt(data, s);
    const side = i % 2 === 0 ? -1 : 1;
    data.grid.push({
      pos: sample.pos.clone().addScaledVector(sample.right, side * lateral).add(new THREE.Vector3(0, 0.75, 0)),
      yaw: Math.atan2(sample.tangent.x, sample.tangent.z),
    });
  }
  for (let i = 0; i < CHECKPOINT_COUNT; i++) {
    const s = (i * length) / CHECKPOINT_COUNT;
    const sample = sampleAt(data, s);
    data.checkpoints.push({
      index: i,
      s,
      pos: sample.pos.clone(),
      tangent: sample.tangent.clone(),
    });
  }
  trackCache.set(id, data);
  return data;
}

function sampleAt(track: TrackData, s: number): TrackSample {
  const l = track.length;
  const wrapped = ((s % l) + l) % l;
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

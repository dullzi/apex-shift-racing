import * as THREE from 'three';

export type HazardKind = 'slippery' | 'solid' | 'ramp' | 'slow' | 'force' | 'scenic';

export interface TrackHazard {
  id: string;
  type: string;
  kind: HazardKind;
  x: number;
  y: number;
  z: number;
  radius?: number;
  halfWidth?: number;
  halfLength?: number;
  /** Unit forward vector (x,z) for oriented box footprints and ramps. */
  fx?: number;
  fz?: number;
  gripMultiplier?: number;
  speedMultiplier?: number;
  period?: number;
  activeSec?: number;
  phase?: number;
  height?: number;
  node?: string;
  dynamic?: boolean;
  forceX?: number;
  forceZ?: number;
  forceStrength?: number;
  /** Human-readable description of how the runtime handles this hazard. */
  handled: string;
  source: 'config' | 'glb';
}

export interface GlbHazardMesh {
  name: string;
  x: number;
  y: number;
  z: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
}

const SLIP_TYPES = new Set([
  'black_ice',
  'ice',
  'oil',
  'oil_slick',
  'puddle',
  'wet',
  'water',
  'wet_puddle',
  'electric_puddle',
  'flooded_asphalt',
  'slick',
]);
const SOLID_TYPES = new Set([
  'barrel',
  'log',
  'rolling_log',
  'spike',
  'spikes',
  'cone',
  'rock',
  'pillar',
  'crumbling_pillar',
  'breakable_gate',
  'retractable_pylon',
  'pendulum',
  'flood_gate',
  'breakable',
  'breakables',
]);
const FORCE_TYPES = new Set(['crosswind_gust', 'water_jet', 'steam_vent']);
const SCENIC_TYPES = new Set(['snore_heatwave']);

function n(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function pos3(raw: unknown): { x: number; y: number; z: number } | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const x = n(raw[0]);
  const y = n(raw[1]) ?? 0;
  const z = n(raw[2]);
  if (x === undefined || z === undefined) return null;
  return { x, y, z };
}

function fwd2(raw: unknown): { x: number; z: number } | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = n(raw[0]);
  const z = n(raw[2] ?? raw[1]);
  if (x === undefined || z === undefined) return null;
  const l = Math.hypot(x, z);
  if (l < 1e-5) return null;
  return { x: x / l, z: z / l };
}

/**
 * Distance from a hazard footprint test. Returns true when (x,z) lies inside.
 * Circular hazards use `radius`; oriented ones use `halfLength` forward and `halfWidth` right.
 */
export function insideHazard(h: TrackHazard, x: number, z: number, margin = 0): boolean {
  const dx = x - h.x;
  const dz = z - h.z;
  if (h.fx !== undefined && h.fz !== undefined && h.halfLength !== undefined && h.halfWidth !== undefined) {
    const along = dx * h.fx + dz * h.fz;
    const lat = dx * -h.fz + dz * h.fx;
    return Math.abs(along) <= h.halfLength + margin && Math.abs(lat) <= h.halfWidth + margin;
  }
  if (h.halfLength !== undefined && h.halfWidth !== undefined) {
    // Meshes without a known forward vector (e.g. GLB ramps) still need a usable footprint.
    return Math.abs(dx) <= Math.max(h.halfLength, h.halfWidth) + margin && Math.abs(dz) <= Math.max(h.halfLength, h.halfWidth) + margin;
  }
  const r = (h.radius ?? 0) + margin;
  return dx * dx + dz * dz <= r * r;
}

function makeHazard(partial: Omit<TrackHazard, 'kind' | 'handled' | 'source'> & { kind?: HazardKind; handled?: string }): TrackHazard {
  return {
    ...partial,
    kind: partial.kind ?? 'slow',
    handled: partial.handled ?? '',
    source: 'config',
  };
}

function fromHazardEntry(raw: Record<string, any>, index: number): TrackHazard | null {
  const p = pos3(raw.position) ?? pos3(raw.source) ?? pos3(raw.center);
  if (!p) return null;
  const type = String(raw.type ?? raw.kind ?? 'hazard');
  const key = type.toLowerCase();
  const f = fwd2(raw.forward);
  const id = String(raw.id ?? raw.node ?? `${type}_${index}`);
  const grip = n(raw.gripMultiplier) ?? n(raw.penalty?.gripMultiplier);
  const speedMult =
    n(raw.penalty?.speedMultiplier) ?? n(raw.speed_factor) ?? n(raw.effect?.speedPenalty) ?? undefined;
  const period = n(raw.periodSec) ?? n(raw.period_s) ?? n(raw.period);
  const activeSec =
    n(raw.activeSec) ??
    n(raw.durationSec) ??
    (period !== undefined && n(raw.activeFraction) !== undefined ? period * Number(raw.activeFraction) : undefined) ??
    (period !== undefined && n(raw.duty) !== undefined ? period * Number(raw.duty) : undefined);
  const phase = n(raw.phaseSec) ?? n(raw.phase);
  const radius = n(raw.radius);

  if (SCENIC_TYPES.has(key)) {
    return makeHazard({
      id,
      type,
      kind: 'scenic',
      x: p.x,
      y: p.y,
      z: p.z,
      radius: radius ?? 10,
      handled: 'dekoratif (view/obscure) — tidak mempengaruhi fisika',
    });
  }

  if (key.includes('ramp') || key.includes('jump')) {
    return makeHazard({
      id,
      type,
      kind: 'ramp',
      x: p.x,
      y: p.y,
      z: p.z,
      halfLength: n(raw.halfLength) ?? 5,
      halfWidth: n(raw.halfWidth) ?? 3,
      fx: f?.x,
      fz: f?.z,
      height: n(raw.height),
      handled: 'trigger lompat (launch vertikal proporsional kecepatan)',
    });
  }

  if (FORCE_TYPES.has(key)) {
    let fx: number | undefined;
    let fz: number | undefined;
    let strength = 0;
    if (key === 'crosswind_gust') {
      const d = fwd2(raw.direction);
      fx = d?.x;
      fz = d?.z;
      strength = n(raw.force_mps2) ?? 3;
    } else if (key === 'water_jet') {
      const d = fwd2(raw.effect?.lateralImpulse);
      fx = d?.x;
      fz = d?.z;
      strength = n(raw.effect?.strength) ?? 5;
    } else {
      const lat = n(raw.penalty?.lateralImpulse) ?? 2.5;
      fx = f ? -f.z : 1;
      fz = f ? f.x : 0;
      strength = lat;
    }
    return makeHazard({
      id,
      type,
      kind: 'force',
      x: p.x,
      y: p.y,
      z: p.z,
      radius: radius ?? 5,
      halfWidth: n(raw.width) !== undefined ? Number(raw.width) / 2 : undefined,
      halfLength: f ? radius ?? 5 : undefined,
      fx: f?.x,
      fz: f?.z,
      period,
      activeSec,
      phase,
      forceX: fx,
      forceZ: fz,
      forceStrength: strength,
      handled: 'impuls lateral periodik saat aktif',
    });
  }

  if (SOLID_TYPES.has(key)) {
    const dynamic = key === 'barrel' || key === 'log' || key === 'rolling_log';
    const isLog = key === 'log' || key === 'rolling_log';
    const handled = dynamic
      ? `benda dinamis (Rapier) — tertabrak, tergelincir & memperlambat mobil`
      : 'zona perlambat/obstacle non-blokir (tidak memblokir lintasan)';
    return makeHazard({
      id,
      type,
      kind: dynamic ? 'solid' : 'slow',
      x: p.x,
      y: p.y,
      z: p.z,
      radius: radius ?? (dynamic ? 0.55 : undefined),
      halfWidth: n(raw.halfWidth) ?? (isLog ? 0.55 : dynamic ? 0.55 : undefined),
      halfLength: n(raw.halfLength) ?? (isLog ? 1.5 : dynamic ? 0.55 : undefined),
      fx: f?.x,
      fz: f?.z,
      speedMultiplier: speedMult,
      dynamic,
      node: typeof raw.node === 'string' ? raw.node : undefined,
      height: isLog ? 0.45 : 1.1,
      handled,
    });
  }

  if (SLIP_TYPES.has(key) || grip !== undefined || raw.effect === 'low_grip') {
    const periodic = period !== undefined && activeSec !== undefined;
    const g = grip ?? (key === 'black_ice' || key === 'ice' ? 0.35 : key === 'oil_slick' || key === 'oil' ? 0.42 : 0.62);
    return makeHazard({
      id,
      type,
      kind: 'slippery',
      x: p.x,
      y: p.y,
      z: p.z,
      radius: radius ?? 4,
      gripMultiplier: g,
      period: periodic ? period : undefined,
      activeSec: periodic ? activeSec : undefined,
      phase,
      handled: `grip x${g.toFixed(2)}${periodic ? ' (periodik)' : ''} + hambatan ringan`,
    });
  }

  // Remaining: lava_fissure, falling_icicles, snowbank_collapse, meteor_ring, breakables, etc.
  const sm = speedMult ?? 0.9;
  return makeHazard({
    id,
    type,
    kind: 'slow',
    x: p.x,
    y: p.y,
    z: p.z,
    radius: radius ?? 4,
    speedMultiplier: sm,
    period,
    activeSec,
    phase,
    handled: `zona perlambat x${sm.toFixed(2)}${period ? ' (periodik)' : ''}`,
  });
}

function slipperyFromRect(
  id: string,
  type: string,
  center: { x: number; y: number; z: number },
  forward: { x: number; z: number } | null,
  halfLength: number,
  halfWidth: number,
  grip: number,
  handled: string,
): TrackHazard {
  return makeHazard({
    id,
    type,
    kind: 'slippery',
    x: center.x,
    y: center.y,
    z: center.z,
    fx: forward?.x,
    fz: forward?.z,
    halfLength,
    halfWidth,
    gripMultiplier: grip,
    handled,
  });
}

/** Parse every hazard-ish section of a map config (hazards, items, zones, surfaces, puddles). */
export function extractConfigHazards(cfgRaw: unknown, _mapId?: string): TrackHazard[] {
  const cfg = (cfgRaw ?? {}) as Record<string, any>;
  const out: TrackHazard[] = [];
  const seen = new Set<string>();
  const push = (h: TrackHazard | null) => {
    if (!h) return;
    const key = `${h.type}|${h.x.toFixed(2)}|${h.z.toFixed(2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(h);
  };

  if (Array.isArray(cfg.hazards)) {
    cfg.hazards.forEach((raw: Record<string, any>, i: number) => {
      if (raw && typeof raw === 'object') push(fromHazardEntry(raw, i));
    });
  }

  if (Array.isArray(cfg.items)) {
    cfg.items.forEach((raw: Record<string, any>, i: number) => {
      if (!raw || typeof raw !== 'object') return;
      const p = pos3(raw.position);
      if (!p) return;
      const type = String(raw.type ?? 'item').toLowerCase();
      const f = fwd2(raw.forward);
      const id = String(raw.node ?? `${type}_${i}`);
      if (type === 'ramp') {
        push(
          makeHazard({
            id,
            type,
            kind: 'ramp',
            x: p.x,
            y: p.y,
            z: p.z,
            fx: f?.x,
            fz: f?.z,
            halfWidth: n(raw.halfWidth) ?? 3.5,
            halfLength: n(raw.halfLength) ?? 5,
            height: n(raw.height) ?? 1.5,
            handled: 'trigger lompat (launch vertikal proporsional kecepatan)',
          }),
        );
      } else if (type === 'barrel') {
        push(
          makeHazard({
            id,
            type,
            kind: 'solid',
            x: p.x,
            y: p.y,
            z: p.z,
            radius: 0.55,
            halfWidth: 0.55,
            halfLength: 0.55,
            height: 1.1,
            dynamic: true,
            node: typeof raw.node === 'string' ? raw.node : undefined,
            handled: 'benda dinamis (Rapier) — tertabrak & memperlambat mobil',
          }),
        );
      } else if (type === 'rolling_log' || type === 'log') {
        push(
          makeHazard({
            id,
            type,
            kind: 'solid',
            x: p.x,
            y: p.y,
            z: p.z,
            radius: 0.55,
            halfWidth: 0.55,
            halfLength: 1.5,
            fx: f?.x,
            fz: f?.z,
            height: 0.45,
            dynamic: true,
            node: typeof raw.node === 'string' ? raw.node : undefined,
            handled: 'benda dinamis (Rapier) — tertabrak & memperlambat mobil',
          }),
        );
      } else if (type === 'oil' || type === 'puddle' || type === 'water') {
        push(
          makeHazard({
            id,
            type,
            kind: 'slippery',
            x: p.x,
            y: p.y,
            z: p.z,
            radius: n(raw.radius) ?? 3,
            gripMultiplier: n(raw.gripMultiplier) ?? (type === 'oil' ? 0.45 : 0.65),
            handled: 'grip di-override + hambatan ringan',
          }),
        );
      }
      // Decorative items (surf/bar/shelter) are intentionally skipped.
    });
  }

  if (Array.isArray(cfg.zones)) {
    cfg.zones.forEach((raw: Record<string, any>, i: number) => {
      if (!raw || typeof raw !== 'object') return;
      const c = pos3(raw.center) ?? pos3(raw.position);
      if (!c) return;
      const type = String(raw.type ?? 'zone').toLowerCase();
      const f = fwd2(raw.forward);
      const id = String(raw.id ?? `${type}_${i}`);
      if (type === 'puddle' || type === 'oil' || type === 'water' || type === 'ice') {
        push(
          slipperyFromRect(
            id,
            type,
            c,
            f,
            n(raw.halfLength) ?? 5,
            n(raw.halfWidth) ?? 2,
            n(raw.gripMultiplier) ?? (type === 'puddle' ? 0.62 : 0.45),
            'grip di-override + hambatan ringan (kotak orientasi)',
          ),
        );
      } else if (type === 'sand' || type === 'mud') {
        push(
          makeHazard({
            id,
            type,
            kind: 'slow',
            x: c.x,
            y: c.y,
            z: c.z,
            fx: f?.x,
            fz: f?.z,
            halfLength: n(raw.halfLength) ?? 5,
            halfWidth: n(raw.halfWidth) ?? 2,
            speedMultiplier: n(raw.speedMultiplier) ?? 0.72,
            handled: 'zona perlambat (pasir/lumpur)',
          }),
        );
      }
    });
  }

  if (Array.isArray(cfg.puddles)) {
    cfg.puddles.forEach((raw: Record<string, any>, i: number) => {
      if (!raw || typeof raw !== 'object') return;
      const p = pos3(raw.position);
      if (!p) return;
      const yaw = n(raw.yaw) ?? 0;
      const f = { x: Math.sin(yaw), z: Math.cos(yaw) };
      push(
        slipperyFromRect(
          `puddle_${i}`,
          'puddle',
          p,
          f,
          n(raw.halfLength) ?? 4,
          n(raw.halfWidth) ?? 1.5,
          n(raw.gripMultiplier) ?? 0.62,
          'grip di-override + hambatan ringan (kotak orientasi)',
        ),
      );
    });
  }

  if (Array.isArray(cfg.surfaces)) {
    cfg.surfaces.forEach((raw: Record<string, any>, i: number) => {
      if (!raw || typeof raw !== 'object') return;
      if (raw.type !== 'puddle' && raw.type !== 'oil' && raw.type !== 'water') return;
      const c = pos3(raw.center) ?? pos3(raw.position);
      if (!c) return;
      const f = fwd2(raw.forward);
      push(
        slipperyFromRect(
          `${raw.type}_${i}`,
          String(raw.type),
          c,
          f,
          n(raw.halfLength) ?? 4,
          n(raw.halfWidth) ?? 1.5,
          n(raw.gripMultiplier) ?? 0.62,
          'grip di-override + hambatan ringan (kotak orientasi)',
        ),
      );
    });
  }

  return out;
}

/** Convert GLB-detected hazard meshes (puddles/oil/ramps/props) into hazards. */
export function hazardsFromGlbMeshes(meshes: GlbHazardMesh[]): TrackHazard[] {
  const out: TrackHazard[] = [];
  for (const m of meshes) {
    const name = m.name || '';
    const lower = name.toLowerCase();
    if (/ramp|jump/.test(lower)) {
      out.push(
        makeHazard({
          id: `glb:${name}`,
          type: 'ramp',
          kind: 'ramp',
          x: m.x,
          y: m.y,
          z: m.z,
          radius: Math.max(2.5, Math.min(5, Math.max(m.sizeX, m.sizeZ) / 2)),
          halfWidth: Math.max(2.5, Math.min(4.5, m.sizeX / 2)),
          halfLength: Math.max(3, Math.min(7, m.sizeZ / 2)),
          node: name,
          height: m.sizeY,
          handled: 'trigger lompat (launch vertikal proporsional kecepatan)',
        }),
      );
    } else if (/barrel|log/.test(lower)) {
      out.push(
        makeHazard({
          id: `glb:${name}`,
          type: /log/.test(lower) ? 'log' : 'barrel',
          kind: 'solid',
          x: m.x,
          y: m.y,
          z: m.z,
          radius: Math.max(0.35, Math.min(1.2, Math.max(m.sizeX, m.sizeZ) / 2)),
          halfWidth: Math.max(0.35, Math.min(0.9, m.sizeX / 2)),
          halfLength: Math.max(0.35, Math.min(1.8, m.sizeZ / 2)),
          height: m.sizeY,
          dynamic: true,
          node: name,
          handled: 'benda dinamis (Rapier) — tertabrak & memperlambat mobil',
        }),
      );
    } else if (/oil/.test(lower)) {
      out.push(
        makeHazard({
          id: `glb:${name}`,
          type: 'oil_slick',
          kind: 'slippery',
          x: m.x,
          y: m.y,
          z: m.z,
          radius: Math.max(1.5, Math.max(m.sizeX, m.sizeZ) / 2),
          gripMultiplier: 0.42,
          node: name,
          handled: 'grip x0.42 + hambatan ringan (mesh GLB)',
        }),
      );
    } else if (/puddle|slick/.test(lower)) {
      out.push(
        makeHazard({
          id: `glb:${name}`,
          type: 'puddle',
          kind: 'slippery',
          x: m.x,
          y: m.y,
          z: m.z,
          radius: Math.max(1.2, Math.max(m.sizeX, m.sizeZ) / 2),
          gripMultiplier: 0.62,
          node: name,
          handled: 'grip x0.62 + hambatan ringan (mesh GLB)',
        }),
      );
    }
  }
  return out;
}

/** Debug/report table row for one map's hazards. */
export function hazardSummary(hazards: TrackHazard[]): Array<{ type: string; kind: HazardKind; count: number; handled: string }> {
  const map = new Map<string, { type: string; kind: HazardKind; count: number; handled: string }>();
  for (const h of hazards) {
    const e = map.get(h.type);
    if (e) e.count++;
    else map.set(h.type, { type: h.type, kind: h.kind, count: 1, handled: h.handled });
  }
  return [...map.values()];
}

export function hazardWorldToLocalOffset(
  parent: THREE.Object3D,
  dx: number,
  dy: number,
  dz: number,
): THREE.Vector3 {
  parent.updateWorldMatrix(true, false);
  const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  const q = new THREE.Quaternion().setFromRotationMatrix(inv);
  return new THREE.Vector3(dx, dy, dz).applyQuaternion(q);
}

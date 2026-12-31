export type SurfaceKind = 'asphalt' | 'concrete' | 'wet' | 'gravel' | 'grass';

export interface SurfaceDef {
  kind: SurfaceKind;
  label: string;
  /** Multiplier for tyre grip (1 = reference asphalt). */
  grip: number;
  /** Rolling resistance multiplier (1 = reference asphalt, no extra drag). */
  rolling: number;
  /** Base camera shake amount 0..1. */
  shake: number;
  /** Representative colour, used by debug and future particle/audio work. */
  color: number;
}

/** Single source of truth for every surface value in the game. */
export const SURFACES: Record<SurfaceKind, SurfaceDef> = {
  asphalt: { kind: 'asphalt', label: 'Aspal', grip: 1.0, rolling: 1.0, shake: 0, color: 0x323646 },
  concrete: { kind: 'concrete', label: 'Beton', grip: 0.95, rolling: 1.0, shake: 0.12, color: 0x4c5261 },
  wet: { kind: 'wet', label: 'Basah', grip: 0.65, rolling: 1.1, shake: 0, color: 0x33465e },
  gravel: { kind: 'gravel', label: 'Kerikil', grip: 0.55, rolling: 2.0, shake: 0.45, color: 0x6b5a48 },
  grass: { kind: 'grass', label: 'Rumput', grip: 0.45, rolling: 2.5, shake: 0.6, color: 0x1f3a2a },
};

export const SURFACE_ORDER: readonly SurfaceKind[] = ['asphalt', 'concrete', 'wet', 'gravel', 'grass'];

export const DEFAULT_SURFACE: SurfaceKind = 'asphalt';

/** Maps Rapier collider handles to the surface they represent. Unknown colliders count as asphalt. */
export class SurfaceRegistry {
  private kinds = new Map<number, SurfaceKind>();
  private ground = new Set<number>();

  set(handle: number, kind: SurfaceKind): void {
    this.kinds.set(handle, kind);
  }

  /** Mark a collider as drivable ground (road / terrain), used by the suspension ground probe. */
  markGround(handle: number): void {
    this.ground.add(handle);
  }

  isGround(handle: number): boolean {
    return this.ground.has(handle);
  }

  get(handle: number): SurfaceKind {
    return this.kinds.get(handle) ?? DEFAULT_SURFACE;
  }

  get size(): number {
    return this.kinds.size;
  }
}

/** Emitted by the vehicle whenever a grounded wheel rolls onto a different surface. */
export interface SurfaceChangeEvent {
  wheel: number;
  previous: SurfaceKind | null;
  current: SurfaceKind | null;
  position: { x: number; y: number; z: number };
  speedKmh: number;
}

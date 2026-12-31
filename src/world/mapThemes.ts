/**
 * Four realistic night map themes shared with the maps.js module
 * (same ids, palettes and building/tree budgets as the Midnight Overdrive maps).
 * Only the visual atmosphere changes — physics and colliders stay identical.
 */
export type MapId = 'downtown' | 'coastal' | 'mountain' | 'desert';
export type TreeKind = 'leafy' | 'palm' | 'pine' | 'scrub';

export interface MapTheme {
  id: MapId;
  label: string;
  sky: [string, string, string, string];
  fog: number;
  fogDensity: number;
  ground: number;
  buildings: { near: number; far: number; minH: number; maxH: number };
  trees: number;
  treeKind: TreeKind;
  lamps: number;
  hemi: [number, number, number];
  moon: number;
  billboards: number[];
}

export const MAP_THEMES: Record<MapId, MapTheme> = {
  downtown: {
    id: 'downtown',
    label: 'Downtown',
    sky: ['#0a0d1c', '#171a30', '#2b2438', '#0a0c16'],
    fog: 0x151627,
    fogDensity: 0.0082,
    ground: 0x17191f,
    buildings: { near: 40, far: 120, minH: 22, maxH: 82 },
    trees: 26,
    treeKind: 'leafy',
    lamps: 0xffb454,
    hemi: [0x4a5a8c, 0x1c1814, 0.95],
    moon: 0x9db8ff,
    billboards: [0xb8773a, 0x8a6a7a, 0x5a6a8a, 0x9a7a3a, 0x4a6a9a],
  },
  coastal: {
    id: 'coastal',
    label: 'Coastal',
    sky: ['#08101c', '#101d33', '#1d2a44', '#080e18'],
    fog: 0x0f1a2c,
    fogDensity: 0.0076,
    ground: 0x6b5a3e,
    buildings: { near: 20, far: 46, minH: 12, maxH: 44 },
    trees: 60,
    treeKind: 'palm',
    lamps: 0xffb454,
    hemi: [0x3d5688, 0x161c22, 0.95],
    moon: 0x9ec6ff,
    billboards: [0x3a7aa8, 0x8a6a4a, 0x4a8a9a, 0x9a7a3a, 0x4a6a9a],
  },
  mountain: {
    id: 'mountain',
    label: 'Mountain',
    sky: ['#080c14', '#111a28', '#1b2636', '#070a10'],
    fog: 0x101720,
    fogDensity: 0.0088,
    ground: 0x232a22,
    buildings: { near: 6, far: 14, minH: 9, maxH: 18 },
    trees: 120,
    treeKind: 'pine',
    lamps: 0xffb454,
    hemi: [0x3a4f76, 0x141a1e, 0.9],
    moon: 0x9db8ff,
    billboards: [0x6a7a5a, 0x7a6a4a, 0x5a6a7a, 0x8a7a3a],
  },
  desert: {
    id: 'desert',
    label: 'Desert',
    sky: ['#0c0b14', '#181627', '#2a2030', '#0b0910'],
    fog: 0x1a1522,
    fogDensity: 0.0078,
    ground: 0x5a3f24,
    buildings: { near: 8, far: 18, minH: 8, maxH: 20 },
    trees: 30,
    treeKind: 'scrub',
    lamps: 0xffb454,
    hemi: [0x4a4168, 0x221a14, 0.92],
    moon: 0xb0b8ff,
    billboards: [0xa86a3a, 0x8a5a4a, 0x9a7a3a, 0x6a5a7a],
  },
};

export const MAP_ORDER: MapId[] = ['downtown', 'coastal', 'mountain', 'desert'];

export function mapTheme(id: string): MapTheme {
  return MAP_THEMES[id as MapId] ?? MAP_THEMES.downtown;
}

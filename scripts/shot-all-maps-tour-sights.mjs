/**
 * Camera sights for 3 content shots per map across all 16 GLB maps.
 * Used by scripts/shot-all-maps-tour.mjs. Positions are world-space metres.
 * road/action shots derive their pose from the track samples.
 */
const action = (map, name, at, extra = {}) => ({
  map,
  name: `${map}--3-action`,
  action: {
    at,
    back: 9.5,
    up: 3.4,
    side: 2.6,
    ahead: 14,
    fov: 55,
    hud: false,
    others: [{ df: 0.0035, lat: 2.4 }, { df: 0.007, lat: -2.4 }],
    ...extra,
  },
});
const road = (map, at, extra = {}) => ({
  map,
  name: `${map}--2-road`,
  road: { at, up: 3, ahead: 12 },
  fov: 60,
  ...extra,
});
const hero = (map, pos, look, fov = 55) => ({
  map,
  name: `${map}--1-hero`,
  pos,
  look,
  fov,
});

export const SHOTS = [
  // alpine_village_track
  hero('alpine_village_track', [193.2, 162.2, 351.8], [-34.1, 10.2, 124.5]),
  road('alpine_village_track', 0.37),
  action('alpine_village_track', null, 0.33),

  // arctic_outpost
  hero('arctic_outpost', [-496.5, 331.8, 498.4], [-47.4, 27.0, 49.3]),
  road('arctic_outpost', 0.12),
  action('arctic_outpost', null, 0.45),

  // coastal_highway
  hero('coastal_highway', [-124, 32, 10], [-6, 8, 3], 52),
  road('coastal_highway', 0.62),
  action('coastal_highway', null, 0.62),

  // desert_canyon_run
  hero('desert_canyon_run', [169, 15, 337], [104, 14, 330]),
  road('desert_canyon_run', 0.62),
  action('desert_canyon_run', null, 0.36),

  // dragon_citadel
  hero('dragon_citadel', [-429, 6, -221], [-453, 2, -112]),
  road('dragon_citadel', 0.62),
  action('dragon_citadel', null, 0.62),

  // dragon_hoard
  hero('dragon_hoard', [432.8, 282.5, -463.3], [6.3, 6.1, -36.8]),
  road('dragon_hoard', 0.37),
  action('dragon_hoard', null, 0.37),

  // harbor_terminal
  hero('harbor_terminal', [-303, 26, -388], [-193, 1, -399], 52),
  road('harbor_terminal', 0.62),
  action('harbor_terminal', null, 0.62),

  // isekai_battlefield
  hero('isekai_battlefield', [429.7, 288.7, 398.6], [-6.5, 6.1, -37.6]),
  road('isekai_battlefield', 0.37),
  action('isekai_battlefield', null, 0.40),

  // kyoto_track
  road('kyoto_track', 0.12, { name: 'kyoto_track--1-hero' }),
  road('kyoto_track', 0.87),
  action('kyoto_track', null, 0.87),

  // map-gunung
  hero('map-gunung', [30, 55, 332], [-130, 44, 315], 58),
  road('map-gunung', 0.87),
  action('map-gunung', null, 0.87),

  // map-pantai-lengkap
  road('map-pantai-lengkap', 0.87, { name: 'map-pantai-lengkap--1-hero' }),
  road('map-pantai-lengkap', 0.62),
  action('map-pantai-lengkap', null, 0.87),

  // quarry_labyrinth
  road('quarry_labyrinth', 0.37, { name: 'quarry_labyrinth--1-hero', road: { at: 0.37, up: 3.2, ahead: 12 }, fov: 58 }),
  road('quarry_labyrinth', 0.62),
  action('quarry_labyrinth', null, 0.62),

  // rainforest_track
  hero('rainforest_track', [212, 8, 0], [318, 4, 1]),
  road('rainforest_track', 0.87),
  action('rainforest_track', null, 0.87),

  // skyreach_sanctum
  hero('skyreach_sanctum', [-474.2, 315.8, 524.1], [0.0, 7.8, 49.9]),
  road('skyreach_sanctum', 0.12),
  action('skyreach_sanctum', null, 0.12),

  // sunken_dam
  road('sunken_dam', 0.87, { name: 'sunken_dam--1-hero' }),
  road('sunken_dam', 0.12),
  action('sunken_dam', null, 0.12),

  // times-square
  road('times-square', 0.12, { name: 'times-square--1-hero' }),
  road('times-square', 0.87),
  action('times-square', null, 0.12),
];

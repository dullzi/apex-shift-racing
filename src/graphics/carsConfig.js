/**
 * Garage configuration for the 8 GLB car models.
 * Stats are display/configuration only — they are not wired into physics.
 *
 * @typedef {Object} CarStats
 * @property {number} topSpeed 0-100 display rating
 * @property {number} accel 0-100 display rating
 * @property {number} handling 0-100 display rating
 * @property {number} nitro 0-100 display rating
 *
 * @typedef {Object} CarConfig
 * @property {string} id
 * @property {string} name
 * @property {string} modelName
 * @property {string} filePath
 * @property {string} class
 * @property {string} classLabel
 * @property {number} year
 * @property {CarStats} stats
 * @property {number} rotationOffset Y rotation (radians) so the model faces +Z (track forward)
 * @property {number} targetLength Normalized overall length in world units
 * @property {number} targetHeight Normalized overall height in world units (uniformly scaled)
 * @property {Record<string, number>} [materialColors] fallback colours for untextured meshes
 */

/** @type {CarConfig[]} */
export const CAR_CONFIGS = [
  {
    id: 'silver-lightning',
    name: 'Silver Lightning',
    modelName: 'Mercedes-Benz Silver Lightning Concept',
    filePath: '/cars/cars/2011_mercedes-benz_silver_lightning_concept.glb',
    class: 'S',
    classLabel: 'Concept Hypercar',
    year: 2011,
    stats: { topSpeed: 92, accel: 88, handling: 78, nitro: 85 },
    rotationOffset: 0,
    targetLength: 5.59,
    targetHeight: 1.15,
  },
  {
    id: 'c63-dtm',
    name: 'C 63 AMG DTM',
    modelName: 'Mercedes-Benz C 63 AMG DTM',
    filePath: '/cars/cars/2017_mercedes-benz_c_63_amg_dtm.glb',
    class: 'S',
    classLabel: 'DTM Touring Race Car',
    year: 2017,
    stats: { topSpeed: 84, accel: 86, handling: 90, nitro: 80 },
    rotationOffset: 0,
    targetLength: 5.03,
    targetHeight: 1.25,
  },
  {
    id: 'amg-gt3',
    name: 'AMG GT3',
    modelName: 'Mercedes-AMG GT3',
    filePath: '/cars/cars/2020_mercedes-benz_amg_gt3.glb',
    class: 'S',
    classLabel: 'GT3 Race Car',
    year: 2020,
    stats: { topSpeed: 86, accel: 82, handling: 88, nitro: 82 },
    rotationOffset: 0,
    targetLength: 4.76,
    targetHeight: 1.28,
  },
  {
    id: 'amg-gt-black-series',
    name: 'AMG GT Black Series',
    modelName: 'Mercedes-AMG GT Black Series',
    filePath: '/cars/cars/2021_mercedes-benz_amg_gt_black_series.glb',
    class: 'A',
    classLabel: 'Supercar',
    year: 2021,
    stats: { topSpeed: 88, accel: 84, handling: 76, nitro: 78 },
    rotationOffset: 0,
    targetLength: 4.70,
    targetHeight: 1.32,
  },
  {
    id: 'w17',
    name: 'Mercedes W17',
    modelName: 'Mercedes-AMG F1 W17',
    filePath: '/cars/cars/2026_mercedes_w17.glb',
    class: 'S+',
    classLabel: 'Formula 1 Car',
    year: 2026,
    stats: { topSpeed: 100, accel: 100, handling: 96, nitro: 92 },
    rotationOffset: 0,
    targetLength: 4.40,
    targetHeight: 0.98,
  },
  {
    id: 'slk55',
    name: 'SLK 55 AMG',
    modelName: 'Mercedes-Benz SLK 55 AMG',
    filePath: '/cars/cars/mercedes-benz_slk_55_amg_2012.glb',
    class: 'B',
    classLabel: 'Sport Roadster',
    year: 2012,
    stats: { topSpeed: 66, accel: 68, handling: 70, nitro: 60 },
    rotationOffset: 0,
    targetLength: 4.10,
    targetHeight: 1.30,
  },
  {
    id: 'old-rusty',
    name: 'Old Rusty',
    modelName: 'Old Rusty Classic',
    filePath: '/cars/cars/old_rusty_car.glb',
    class: 'C',
    classLabel: 'Classic Starter Car',
    year: 1957,
    stats: { topSpeed: 42, accel: 38, handling: 44, nitro: 35 },
    rotationOffset: 0,
    targetLength: 5.11,
    targetHeight: 1.30,
  },
  {
    id: 'stylized',
    name: 'Stylized Street',
    modelName: 'Stylized Street Car',
    filePath: '/cars/cars/stylized_car.glb',
    class: 'B',
    classLabel: 'Street Car',
    year: 2024,
    stats: { topSpeed: 60, accel: 58, handling: 64, nitro: 55 },
    rotationOffset: Math.PI / 2,
    targetLength: 3.95,
    targetHeight: 1.55,
    materialColors: { body: 0x4f8ef7, wheels: 0x181a21 },
  },
];

/** @type {Record<string, CarConfig>} */
export const CAR_CONFIG_BY_ID = Object.fromEntries(CAR_CONFIGS.map((car) => [car.id, car]));

export const CAR_IDS = CAR_CONFIGS.map((car) => car.id);

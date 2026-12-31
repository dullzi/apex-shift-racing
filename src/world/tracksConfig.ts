import tracksConfig from '../config/tracksConfig.json';

/**
 * Standardized lighting & exposure configuration for every track.
 * src/config/tracksConfig.json declares a timeOfDay per map/theme; each
 * timeOfDay maps to one shared preset so exposure, sun strength, environment
 * reflections, bloom and street-light level stay consistent across all maps.
 */
export type TimeOfDay = 'day' | 'dusk' | 'night';

export interface LightingPreset {
  timeOfDay: TimeOfDay;
  exposure: number;
  sunIntensity: number;
  sunDirection: [number, number, number];
  sunColor: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  envIntensity: number;
  bloom: { strength: number; radius: number; threshold: number };
  /** Multiplier for pooled street/billboard lights (0 = lamps off). */
  lampScale: number;
}

export const LIGHTING_PRESETS: Record<TimeOfDay, LightingPreset> = {
  day: {
    timeOfDay: 'day',
    exposure: 0.9,
    sunIntensity: 2.6,
    sunDirection: [0.45, 0.55, 0.4],
    sunColor: '#fff0d4',
    hemiSky: '#a9c8ff',
    hemiGround: '#6a6055',
    hemiIntensity: 0.95,
    envIntensity: 0.85,
    bloom: { strength: 0.2, radius: 0.45, threshold: 0.9 },
    lampScale: 0.1,
  },
  dusk: {
    timeOfDay: 'dusk',
    exposure: 0.92,
    sunIntensity: 2.2,
    sunDirection: [0.78, 0.32, 0.3],
    sunColor: '#ffb066',
    hemiSky: '#ff9d7a',
    hemiGround: '#2a2030',
    hemiIntensity: 0.85,
    envIntensity: 0.7,
    bloom: { strength: 0.32, radius: 0.48, threshold: 0.85 },
    lampScale: 0.8,
  },
  night: {
    timeOfDay: 'night',
    exposure: 0.95,
    sunIntensity: 1.5,
    sunDirection: [0.45, 0.8, 0.35],
    sunColor: '#9db8ff',
    hemiSky: '#3d4f80',
    hemiGround: '#15151a',
    hemiIntensity: 0.85,
    envIntensity: 0.6,
    bloom: { strength: 0.38, radius: 0.5, threshold: 0.85 },
    lampScale: 1.0,
  },
};

export interface TrackLightingConfig {
  timeOfDay: TimeOfDay;
}

const CONFIG = tracksConfig as {
  maps: Record<string, TrackLightingConfig>;
  themes: Record<string, TrackLightingConfig>;
};

export const TRACKS_CONFIG: Record<string, TrackLightingConfig> = CONFIG.maps;

function isTimeOfDay(v: unknown): v is TimeOfDay {
  return v === 'day' || v === 'dusk' || v === 'night';
}

export function timeOfDayFor(id: string): TimeOfDay {
  const tod = CONFIG.maps[id]?.timeOfDay ?? CONFIG.themes[id]?.timeOfDay;
  return isTimeOfDay(tod) ? tod : 'night';
}

export function lightingPresetFor(id: string, override?: unknown): LightingPreset {
  const tod = isTimeOfDay(override) ? override : timeOfDayFor(id);
  return LIGHTING_PRESETS[tod];
}

/**
 * Pure math, validation, rasterization and picking for the Noise Map heatmap layer.
 * Zero DOM / Three.js imports so it can be unit-tested in Node.
 *
 * Data contract (cities/<city>/static/city/noise/data.json):
 *   Dense 200 m grid (row 0 = north/minZ, col 0 = west/minX):
 *   day / night = integer band midpoint dB (0 = no data), flags = bitmask
 *   (bit 1 = airport noise zone, bit 2 = quiet area).
 */

import {
  HEATMAP_ALPHA,
  HEATMAP_SIZE,
  gridCellAt,
  parseHexRamp,
  sampleBilinearGrid,
  sampleBilinearGridWithCoverage,
  sampleRamp,
  sampleWaterCoverage,
  smoothEdge,
  validWaterMask,
  type Bounds,
  type HeatmapWater,
} from './heatmap-common.ts';

export interface NoiseData {
  v: 1;
  bounds: Bounds;
  cols: number;
  rows: number;
  cellM: number;
  source?: string;
  period?: string;
  day: number[];
  night: number[];
  flags: number[];
  water?: HeatmapWater;
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Strict runtime validation of a baked noise payload; invalid data silently disables the layer. */
export function validNoiseData(d: unknown): d is NoiseData {
  if (!d || typeof d !== 'object') return false;
  const x = d as any;
  if (x.v !== 1) return false;
  if (!Array.isArray(x.bounds) || x.bounds.length !== 4 || !x.bounds.every(isFiniteNum)) return false;
  if (!(x.bounds[2] > x.bounds[0]) || !(x.bounds[3] > x.bounds[1])) return false;
  if (!Number.isInteger(x.cols) || x.cols <= 0 || !Number.isInteger(x.rows) || x.rows <= 0) return false;
  if (!isFiniteNum(x.cellM) || x.cellM <= 0) return false;
  if (x.source !== undefined && (typeof x.source !== 'string' || !x.source)) return false;
  if (x.period !== undefined && (typeof x.period !== 'string' || !x.period)) return false;
  const n = x.cols * x.rows;
  for (const key of ['day', 'night'] as const) {
    if (!Array.isArray(x[key]) || x[key].length !== n) return false;
    for (const v of x[key]) if (!isFiniteNum(v) || v < 0) return false;
  }
  if (!Array.isArray(x.flags) || x.flags.length !== n) return false;
  for (const v of x.flags) if (!Number.isInteger(v) || v < 0) return false;
  if (x.water !== undefined && !validWaterMask(x.water)) return false;
  return true;
}

/** 4-stop palette: calm teal → yellow → orange → crimson. */
export const NOISE_RAMP: readonly [string, string, string, string] = ['#2ba89e', '#e5c95c', '#ee7a2d', '#d9343a'];
export const NOISE_RGB = parseHexRamp(NOISE_RAMP);
const AIRPORT_RGB = parseHexRamp(['#7c5ce6'])[0];
const QUIET_RGB = parseHexRamp(['#34c785'])[0];

export const NOISE_MODES = ['day', 'night', 'peak'] as const;
export type NoiseMode = (typeof NOISE_MODES)[number];
export type NoiseLevel = 'quiet' | 'moderate' | 'elevated' | 'loud' | 'very-loud';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Fixed WHO/EU thresholds: day 45–75 dB, night 40–65 dB. */
export function normalizeNoiseDay(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return clamp01((db - 45) / 30);
}
export function normalizeNoiseNight(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return clamp01((db - 40) / 25);
}

export function noiseNormalized(day: number, night: number, mode: NoiseMode): number {
  const dn = day > 0 ? normalizeNoiseDay(day) : 0;
  const nn = night > 0 ? normalizeNoiseNight(night) : 0;
  if (mode === 'night') return nn;
  if (mode === 'peak') return Math.max(dn, nn);
  return dn;
}

export function noiseLevel(t: number): NoiseLevel {
  if (!Number.isFinite(t) || t < 0.25) return 'quiet';
  if (t < 0.5) return 'moderate';
  if (t < 0.75) return 'elevated';
  if (t < 0.9) return 'loud';
  return 'very-loud';
}

/**
 * Qualitative noise level for the active mode, or null when that mode has no dB reading
 * (day-only cell in Night mode, night-only cell in Day mode, or flags-only cells in any mode).
 */
export function noiseLevelForMode(day: number, night: number, mode: NoiseMode): NoiseLevel | null {
  const has = mode === 'day' ? day > 0 : mode === 'night' ? night > 0 : day > 0 || night > 0;
  if (!has) return null;
  return noiseLevel(noiseNormalized(day, night, mode));
}

/** Positive comfort in [0,1] from day and night dB; NaN when both are missing (0). */
export function noiseComfort(dayDb: number, nightDb: number): number {
  const hasDay = Number.isFinite(dayDb) && dayDb > 0;
  const hasNight = Number.isFinite(nightDb) && nightDb > 0;
  if (!hasDay && !hasNight) return Number.NaN;
  const dn = hasDay ? normalizeNoiseDay(dayDb) : 0;
  const nn = hasNight ? normalizeNoiseNight(nightDb) : 0;
  if (hasDay && hasNight) return 1 - 0.5 * (dn + nn);
  return 1 - (hasDay ? dn : nn);
}

function overlayStrength(
  flags: number[],
  cols: number,
  rows: number,
  idx: number,
  bit: number,
  interior: number,
): number {
  if (idx < 0 || idx >= flags.length || !(flags[idx] & bit)) return 0;
  const col = idx % cols,
    row = (idx / cols) | 0;
  const lacks = (c: number, r: number) => c < 0 || c >= cols || r < 0 || r >= rows || !(flags[r * cols + c] & bit);
  const border = lacks(col - 1, row) || lacks(col + 1, row) || lacks(col, row - 1) || lacks(col, row + 1);
  return border ? 0.65 : interior;
}

/**
 * Rasterize the 512×512 RGBA noise texture in place. Pixel (0, 0) is the north-west corner
 * (minX, minZ), matching UV (0, 0) with DataTexture.flipY = false. Water pixels fade out via the water mask.
 */
export function rasterizeNoise(
  data: NoiseData,
  mode: NoiseMode,
  showAirport: boolean,
  showQuiet: boolean,
  out: Uint8Array = new Uint8Array(HEATMAP_SIZE * HEATMAP_SIZE * 4),
): Uint8Array {
  const W = HEATMAP_SIZE,
    H = HEATMAP_SIZE;
  out.fill(0);
  const [minX, minZ, maxX, maxZ] = data.bounds;
  const spanX = maxX - minX,
    spanZ = maxZ - minZ;
  if (!(spanX > 0) || !(spanZ > 0)) return out;
  const water = data.water;
  for (let py = 0; py < H; py++) {
    const wz = minZ + ((py + 0.5) / H) * spanZ;
    for (let px = 0; px < W; px++) {
      const wx = minX + ((px + 0.5) / W) * spanX;
      const ds = sampleBilinearGridWithCoverage(data.day, data.bounds, data.cols, data.rows, wx, wz);
      const ns = sampleBilinearGridWithCoverage(data.night, data.bounds, data.cols, data.rows, wx, wz);
      const d = ds.value,
        n = ns.value;
      const valid = mode === 'day' ? d > 0 : mode === 'night' ? n > 0 : d > 0 || n > 0;
      let r = 0,
        g = 0,
        b = 0,
        alpha = 0;
      if (valid) {
        const cov = mode === 'day' ? ds.coverage : mode === 'night' ? ns.coverage : Math.max(ds.coverage, ns.coverage);
        [r, g, b] = sampleRamp(NOISE_RGB, noiseNormalized(d, n, mode));
        alpha = HEATMAP_ALPHA * smoothEdge(cov);
      }
      const idx = gridCellAt(data.bounds, data.cols, data.rows, wx, wz);
      if (idx >= 0) {
        const air = showAirport ? overlayStrength(data.flags, data.cols, data.rows, idx, 1, 0.25) : 0;
        if (air > 0) {
          const ovAlpha = HEATMAP_ALPHA * (0.55 + 0.45 * air);
          if (!(alpha > 0)) {
            r = AIRPORT_RGB[0];
            g = AIRPORT_RGB[1];
            b = AIRPORT_RGB[2];
            alpha = ovAlpha;
          } else {
            const blend = Math.max(air, 1 - alpha / HEATMAP_ALPHA);
            r = Math.round(r + (AIRPORT_RGB[0] - r) * blend);
            g = Math.round(g + (AIRPORT_RGB[1] - g) * blend);
            b = Math.round(b + (AIRPORT_RGB[2] - b) * blend);
            alpha = Math.max(alpha, ovAlpha);
          }
        }
        const quiet = showQuiet ? overlayStrength(data.flags, data.cols, data.rows, idx, 2, 0.22) : 0;
        if (quiet > 0) {
          const ovAlpha = HEATMAP_ALPHA * (0.55 + 0.45 * quiet);
          if (!(alpha > 0)) {
            r = QUIET_RGB[0];
            g = QUIET_RGB[1];
            b = QUIET_RGB[2];
            alpha = ovAlpha;
          } else {
            const blend = Math.max(quiet, 1 - alpha / HEATMAP_ALPHA);
            r = Math.round(r + (QUIET_RGB[0] - r) * blend);
            g = Math.round(g + (QUIET_RGB[1] - g) * blend);
            b = Math.round(b + (QUIET_RGB[2] - b) * blend);
            alpha = Math.max(alpha, ovAlpha);
          }
        }
      }
      if (!(alpha > 0.002)) continue;
      if (water) {
        alpha *= Math.max(0, 1 - sampleWaterCoverage(water, wx, wz));
        if (!(alpha > 0.002)) continue;
      }
      const o = (py * W + px) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = Math.round(Math.min(1, alpha) * 255);
    }
  }
  return out;
}

/**
 * Noise comfort in [0,1] for Livability, mapped onto `targetBounds` (512×512): ignores overlay flags,
 * outputs 1 - 0.5 * (dayNorm + nightNorm) (or 1 - singleNorm), NaN where both are missing.
 */
export function rasterizeNoiseComfort(
  data: NoiseData,
  targetBounds: Bounds = data.bounds,
  out: Float32Array = new Float32Array(HEATMAP_SIZE * HEATMAP_SIZE),
): Float32Array {
  const W = HEATMAP_SIZE,
    H = HEATMAP_SIZE;
  const [minX, minZ, maxX, maxZ] = targetBounds;
  const spanX = maxX - minX,
    spanZ = maxZ - minZ;
  if (!(spanX > 0) || !(spanZ > 0)) {
    out.fill(Number.NaN);
    return out;
  }
  for (let py = 0; py < H; py++) {
    const wz = minZ + ((py + 0.5) / H) * spanZ;
    for (let px = 0; px < W; px++) {
      const wx = minX + ((px + 0.5) / W) * spanX;
      const d = sampleBilinearGrid(data.day, data.bounds, data.cols, data.rows, wx, wz);
      const n = sampleBilinearGrid(data.night, data.bounds, data.cols, data.rows, wx, wz);
      out[py * W + px] = noiseComfort(d, n);
    }
  }
  return out;
}

export interface NoisePick {
  cellIdx: number;
  x: number;
  z: number;
  day: number;
  night: number;
  airport: boolean;
  quiet: boolean;
}

/** Grid cell at a local-metre point; null when outside bounds or the cell has neither dB nor flags. */
export function pickNoise(data: NoiseData, x: number, z: number): NoisePick | null {
  const idx = gridCellAt(data.bounds, data.cols, data.rows, x, z);
  if (idx < 0) return null;
  const day = data.day[idx] ?? 0,
    night = data.night[idx] ?? 0,
    flags = data.flags[idx] ?? 0;
  if (!(day > 0) && !(night > 0) && flags === 0) return null;
  const col = idx % data.cols,
    row = Math.floor(idx / data.cols);
  const cellW = (data.bounds[2] - data.bounds[0]) / data.cols,
    cellH = (data.bounds[3] - data.bounds[1]) / data.rows;
  return {
    cellIdx: idx,
    x: data.bounds[0] + (col + 0.5) * cellW,
    z: data.bounds[1] + (row + 0.5) * cellH,
    day,
    night,
    airport: !!(flags & 1),
    quiet: !!(flags & 2),
  };
}

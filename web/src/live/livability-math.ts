/**
 * Pure math for the composite Livability index: Safety (canonical serious/per-capita crime comfort),
 * Quietness (noise comfort), and Affordability (inverse log price). Each base layer is cached once as a
 * 512×512 Float32Array of comfort scores in [0,1] (NaN where uncovered) on the union bounds, then blended
 * with live weights and per-pixel renormalization over the finite factors.
 */

import {
  HEATMAP_ALPHA,
  HEATMAP_SIZE,
  parseHexRamp,
  sampleRamp,
  sampleWaterCoverage,
  worldToPixel,
  type Bounds,
  type HeatmapWater,
} from './heatmap-common.ts';
import { presetMask, rasterizeCrimeField, type CrimeData } from './crime-math.ts';
import { rasterizeNoiseComfort, type NoiseData } from './noise-math.ts';
import { rasterizePriceComfort, type PriceData } from './prices-math.ts';

/** 4-stop palette: lower terracotta-red → amber → green → emerald-teal. */
export const LIVABILITY_RAMP: readonly [string, string, string, string] = ['#c95248', '#e5a94c', '#7bc47f', '#26a68d'];
export const LIVABILITY_RGB = parseHexRamp(LIVABILITY_RAMP);

export const LIVABILITY_FACTORS = ['safety', 'quiet', 'affordability'] as const;
export type LivabilityFactor = (typeof LIVABILITY_FACTORS)[number];

export interface LivabilityWeights {
  safety: number;
  quiet: number;
  affordability: number;
}

export interface LivabilityPreset {
  safety: number;
  quiet: number;
  affordability: number;
}

export const LIVABILITY_PRESETS = {
  balanced: { safety: 35, quiet: 35, affordability: 30 },
  'quiet-safe': { safety: 45, quiet: 45, affordability: 10 },
  value: { safety: 25, quiet: 25, affordability: 50 },
} as const satisfies Record<string, LivabilityPreset>;
export type LivabilityPresetId = keyof typeof LIVABILITY_PRESETS;

export const DEFAULT_LIVABILITY_WEIGHTS: LivabilityWeights = { ...LIVABILITY_PRESETS.balanced };

export function detectLivabilityPreset(w: LivabilityWeights): LivabilityPresetId | 'custom' {
  for (const id of Object.keys(LIVABILITY_PRESETS) as LivabilityPresetId[]) {
    const p = LIVABILITY_PRESETS[id];
    if (w.safety === p.safety && w.quiet === p.quiet && w.affordability === p.affordability) return id;
  }
  return 'custom';
}

/** Union of available base-layer bounds; null when fewer than two layers are available. */
export function livabilityBounds(list: (Bounds | null | undefined)[]): Bounds | null {
  const bs = list.filter((b): b is Bounds => Array.isArray(b) && b.length === 4 && b[2] > b[0] && b[3] > b[1]);
  if (bs.length < 2) return null;
  let minX = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity;
  for (const [x0, z0, x1, z1] of bs) {
    if (x0 < minX) minX = x0;
    if (z0 < minZ) minZ = z0;
    if (x1 > maxX) maxX = x1;
    if (z1 > maxZ) maxZ = z1;
  }
  return [minX, minZ, maxX, maxZ];
}

export interface LivabilityCache {
  bounds: Bounds;
  water?: HeatmapWater;
  safety: Float32Array | null;
  quiet: Float32Array | null;
  affordability: Float32Array | null;
}

/** Build the per-factor comfort grids once per session on `bounds` (512×512 each). */
export function buildLivabilityCache(
  crime: CrimeData | null,
  noise: NoiseData | null,
  prices: PriceData | null,
  bounds: Bounds,
): LivabilityCache {
  let safety: Float32Array | null = null;
  if (crime) {
    const field = rasterizeCrimeField(crime, presetMask('serious'), 'perCapita', bounds);
    safety = new Float32Array(HEATMAP_SIZE * HEATMAP_SIZE);
    for (let i = 0; i < safety.length; i++) {
      const v = field[i];
      safety[i] = Number.isFinite(v) ? Math.min(1, Math.max(0, 1 - v)) : Number.NaN;
    }
  }
  return {
    bounds,
    water: crime?.water ?? noise?.water ?? prices?.water,
    safety,
    quiet: noise ? rasterizeNoiseComfort(noise, bounds) : null,
    affordability: prices ? rasterizePriceComfort(prices, bounds) : null,
  };
}

/** Normalized weight fractions across the present factors (sum = 1 when any positive weight is present). */
export function normalizedWeights(
  weights: LivabilityWeights,
  present: Partial<Record<LivabilityFactor, boolean>>,
): LivabilityWeights {
  let sum = 0;
  const raw: LivabilityWeights = { safety: 0, quiet: 0, affordability: 0 };
  for (const f of LIVABILITY_FACTORS) {
    if (!present[f]) continue;
    const w = Number.isFinite(weights[f]) && weights[f] > 0 ? weights[f] : 0;
    raw[f] = w;
    sum += w;
  }
  if (!(sum > 0)) return { safety: 0, quiet: 0, affordability: 0 };
  return { safety: raw.safety / sum, quiet: raw.quiet / sum, affordability: raw.affordability / sum };
}

/**
 * Blend the cached comfort factors into the 512×512 RGBA texture using live weights. Pixels with no finite
 * factor (or all-zero weights) stay transparent; water banks feather out via the embedded Vltava mask.
 */
export function blendLivability(
  cache: LivabilityCache,
  weights: LivabilityWeights,
  out: Uint8Array = new Uint8Array(HEATMAP_SIZE * HEATMAP_SIZE * 4),
): Uint8Array {
  const W = HEATMAP_SIZE,
    H = HEATMAP_SIZE;
  out.fill(0);
  const [minX, minZ, maxX, maxZ] = cache.bounds;
  const spanX = maxX - minX,
    spanZ = maxZ - minZ;
  if (!(spanX > 0) || !(spanZ > 0)) return out;
  const ws = [
    Math.max(0, Number.isFinite(weights.safety) ? weights.safety : 0),
    Math.max(0, Number.isFinite(weights.quiet) ? weights.quiet : 0),
    Math.max(0, Number.isFinite(weights.affordability) ? weights.affordability : 0),
  ];
  if (!(ws[0] > 0 || ws[1] > 0 || ws[2] > 0)) return out;
  const grids = [cache.safety, cache.quiet, cache.affordability];
  const water = cache.water;
  for (let py = 0; py < H; py++) {
    const wz = minZ + ((py + 0.5) / H) * spanZ;
    for (let px = 0; px < W; px++) {
      const idx = py * W + px;
      let sum = 0,
        wsum = 0;
      for (let k = 0; k < 3; k++) {
        const w = ws[k];
        if (!(w > 0)) continue;
        const g = grids[k];
        if (!g) continue;
        const v = g[idx];
        if (!Number.isFinite(v)) continue;
        sum += v * w;
        wsum += w;
      }
      if (!(wsum > 0)) continue;
      const t = Math.min(1, Math.max(0, sum / wsum));
      const [r, g, b] = sampleRamp(LIVABILITY_RGB, t);
      let alpha = HEATMAP_ALPHA;
      if (water) {
        const wx = minX + ((px + 0.5) / W) * spanX;
        alpha *= Math.max(0, 1 - sampleWaterCoverage(water, wx, wz));
        if (!(alpha > 0.002)) continue;
      }
      const o = idx * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}

export interface LivabilityPointPick {
  x: number;
  z: number;
  /** Overall weighted score 0–100 (renormalized over finite factors with weight > 0), null if none. */
  score: number | null;
  safety: number | null;
  quiet: number | null;
  affordability: number | null;
}

/** Read per-factor 0–100 scores from the cache so card numbers match the rendered color. */
export function pickLivabilityPoint(
  cache: LivabilityCache,
  weights: LivabilityWeights,
  x: number,
  z: number,
): LivabilityPointPick | null {
  const [minX, minZ, maxX, maxZ] = cache.bounds;
  if (!(maxX > minX) || !(maxZ > minZ)) return null;
  if (!(x >= minX && x <= maxX && z >= minZ && z <= maxZ)) return null;
  const [px, py] = worldToPixel(cache.bounds, x, z);
  const idx = py * HEATMAP_SIZE + px;
  const read = (g: Float32Array | null): number | null => {
    if (!g) return null;
    const v = g[idx];
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) * 100 : null;
  };
  const safety = read(cache.safety),
    quiet = read(cache.quiet),
    affordability = read(cache.affordability);
  const vals: [number | null, number][] = [
    [safety, Math.max(0, Number.isFinite(weights.safety) ? weights.safety : 0)],
    [quiet, Math.max(0, Number.isFinite(weights.quiet) ? weights.quiet : 0)],
    [affordability, Math.max(0, Number.isFinite(weights.affordability) ? weights.affordability : 0)],
  ];
  let sum = 0,
    wsum = 0;
  for (const [v, w] of vals) {
    if (v == null || !(w > 0)) continue;
    sum += v * w;
    wsum += w;
  }
  return { x, z, score: wsum > 0 ? sum / wsum : null, safety, quiet, affordability };
}

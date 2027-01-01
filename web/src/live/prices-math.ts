/**
 * Pure math, validation, rasterization and picking for the Land Prices heatmap layer.
 * Zero DOM / Three.js imports so it can be unit-tested in Node.
 *
 * Data contract (cities/<city>/static/city/prices/data.json):
 *   Dense 200 m grid (row 0 = north/minZ, col 0 = west/minX) of integer CZK/m² building-plot
 *   valuations (0 = unvalued/park/water/outside city) plus p05..p98 percentiles over valued cells.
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

export interface PriceData {
  v: 1;
  bounds: Bounds;
  cols: number;
  rows: number;
  cellM: number;
  source?: string;
  year: number;
  currency: string;
  p05: number;
  p10: number;
  p50: number;
  p90: number;
  p98: number;
  price: number[];
  water?: HeatmapWater;
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Strict runtime validation of a baked price payload; invalid data silently disables the layer. */
export function validPriceData(d: unknown): d is PriceData {
  if (!d || typeof d !== 'object') return false;
  const x = d as any;
  if (x.v !== 1) return false;
  if (!Array.isArray(x.bounds) || x.bounds.length !== 4 || !x.bounds.every(isFiniteNum)) return false;
  if (!(x.bounds[2] > x.bounds[0]) || !(x.bounds[3] > x.bounds[1])) return false;
  if (!Number.isInteger(x.cols) || x.cols <= 0 || !Number.isInteger(x.rows) || x.rows <= 0) return false;
  if (!isFiniteNum(x.cellM) || x.cellM <= 0) return false;
  if (x.source !== undefined && (typeof x.source !== 'string' || !x.source)) return false;
  if (!isFiniteNum(x.year) || x.year <= 0) return false;
  if (typeof x.currency !== 'string' || !x.currency) return false;
  const pcts = [x.p05, x.p10, x.p50, x.p90, x.p98];
  if (!pcts.every((v: unknown) => isFiniteNum(v) && v > 0)) return false;
  if (!(x.p05 <= x.p10 && x.p10 <= x.p50 && x.p50 <= x.p90 && x.p90 <= x.p98)) return false;
  const n = x.cols * x.rows;
  if (!Array.isArray(x.price) || x.price.length !== n) return false;
  for (const v of x.price) if (!isFiniteNum(v) || v < 0) return false;
  if (x.water !== undefined && !validWaterMask(x.water)) return false;
  return true;
}

/** 4-stop palette: affordable blue-green → sage → amber → terracotta-gold. */
export const PRICE_RAMP: readonly [string, string, string, string] = ['#2c9e8f', '#6eb878', '#e5b84b', '#d96b38'];
export const PRICE_RGB = parseHexRamp(PRICE_RAMP);

export const PRICE_METRICS = ['log', 'vsMedian'] as const;
export type PriceMetric = (typeof PRICE_METRICS)[number];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Log-scaled price position between p05 and p98 (0.5 when the percentiles are degenerate). */
export function normalizePriceLog(p: number, d: Pick<PriceData, 'p05' | 'p98'>): number {
  if (!Number.isFinite(p) || p <= 0) return 0;
  if (!(d.p05 > 0) || !(d.p98 > 0)) return 0.5;
  const lo = Math.log(d.p05),
    hi = Math.log(d.p98);
  if (!(hi > lo)) return 0.5;
  return clamp01((Math.log(p) - lo) / (hi - lo));
}

/** Price relative to the city median: 0.5 = median, 0 = half the median (−50%), 1 = double (+100%). */
export function normalizePriceVsMedian(p: number, d: Pick<PriceData, 'p50'>): number {
  if (!Number.isFinite(p) || p <= 0 || !(d.p50 > 0)) return 0.5;
  return clamp01(0.5 + Math.log2(p / d.p50) * 0.5);
}

/** Percentage difference from a median value (positive above the median, NaN for missing values). */
export function priceDeltaPct(price: number, median: number): number {
  if (!(price > 0) || !(median > 0) || !Number.isFinite(price) || !Number.isFinite(median)) return Number.NaN;
  return (price / median - 1) * 100;
}

/** Signed percent label for a delta; rounds first so +0.39% renders as "0%", never "+0%" or "−0%". */
export function priceDeltaLabel(delta: number): string {
  if (!Number.isFinite(delta)) return '—';
  const v = Math.round(delta);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}%`;
}

/**
 * Rasterize the 512×512 RGBA land-price texture in place. Pixel (0, 0) is the north-west corner
 * (minX, minZ), matching UV (0, 0) with DataTexture.flipY = false.
 */
export function rasterizePrices(
  data: PriceData,
  metric: PriceMetric,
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
      const { value: p, coverage } = sampleBilinearGridWithCoverage(
        data.price,
        data.bounds,
        data.cols,
        data.rows,
        wx,
        wz,
      );
      if (!(p > 0)) continue;
      const t = metric === 'vsMedian' ? normalizePriceVsMedian(p, data) : normalizePriceLog(p, data);
      const [r, g, b] = sampleRamp(PRICE_RGB, t);
      let alpha = HEATMAP_ALPHA * smoothEdge(coverage);
      if (!(alpha > 0.002)) continue;
      if (water) {
        alpha *= Math.max(0, 1 - sampleWaterCoverage(water, wx, wz));
        if (!(alpha > 0.002)) continue;
      }
      const o = (py * W + px) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}

/**
 * Affordability comfort in [0,1] for Livability, mapped onto `targetBounds` (512×512):
 * 1 - normalizePriceLog(p) where valued, NaN where unvalued (p = 0).
 */
export function rasterizePriceComfort(
  data: PriceData,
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
      const p = sampleBilinearGrid(data.price, data.bounds, data.cols, data.rows, wx, wz);
      out[py * W + px] = p > 0 ? 1 - normalizePriceLog(p, data) : Number.NaN;
    }
  }
  return out;
}

export interface PricePick {
  cellIdx: number;
  x: number;
  z: number;
  price: number;
}

/**
 * Grid cell at a local-metre point; null outside bounds (or on unvalued cells unless `includeUnvalued` is true,
 * in which case non-water cells inside bounds return `price: 0` so the UI can explain non-building land).
 */
export function pickPrice(data: PriceData, x: number, z: number, includeUnvalued = false): PricePick | null {
  const idx = gridCellAt(data.bounds, data.cols, data.rows, x, z);
  if (idx < 0) return null;
  const price = data.price[idx] ?? 0;
  if (!(price > 0)) {
    if (!includeUnvalued) return null;
    if (data.water && sampleWaterCoverage(data.water, x, z) > 0.5) return null;
  }
  const col = idx % data.cols,
    row = Math.floor(idx / data.cols);
  const cellW = (data.bounds[2] - data.bounds[0]) / data.cols,
    cellH = (data.bounds[3] - data.bounds[1]) / data.rows;
  return {
    cellIdx: idx,
    x: data.bounds[0] + (col + 0.5) * cellW,
    z: data.bounds[1] + (row + 0.5) * cellH,
    price,
  };
}

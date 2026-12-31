/**
 * Pure math and rasterization for the Safety Heatmap layer. Zero DOM / Three.js imports so it can be
 * unit-tested in Node and reused by both the Three.js layer and the HUD/card.
 *
 * Data contract (cities/<city>/static/city/crime/data.json):
 *   cells: [x, z, total, pop, trendPct | null, c0..c11] in local city metres (x east, z south).
 */

export type CrimeCell = [number, number, number, number, number | null, ...number[]];
/** Compact run-length river/lake mask: each run is [rowY, x0, x1] on a size×size grid over box. */
export interface CrimeWater {
  v: 1;
  box: [number, number, number, number];
  size: number;
  runs: [number, number, number][];
}
export interface CrimeData {
  v: 1;
  period: [string, string];
  /** [minX, minZ, maxX, maxZ] in local metres */
  bounds: [number, number, number, number];
  cellRadiusM: number;
  popSource: string;
  /** Optional display name of the incident data publisher (city-agnostic UI). */
  source?: string;
  bayesK: number;
  weights: number[];
  classes: string[];
  cells: CrimeCell[];
  /** Optional river/lake mask so the heatmap never blankets the Vltava. */
  water?: CrimeWater;
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Strict runtime validation of a baked crime payload; invalid data silently disables the layer. */
export function validCrimeData(d: unknown): d is CrimeData {
  if (!d || typeof d !== 'object') return false;
  const x = d as any;
  if (x.v !== 1) return false;
  if (
    !Array.isArray(x.period) ||
    x.period.length !== 2 ||
    !x.period.every((s: unknown) => typeof s === 'string' && s.length > 0)
  )
    return false;
  if (x.source !== undefined && (typeof x.source !== 'string' || !x.source)) return false;
  if (typeof x.popSource !== 'string') return false;
  if (
    !Array.isArray(x.classes) ||
    x.classes.length === 0 ||
    !x.classes.every((s: unknown) => typeof s === 'string' && s.length > 0)
  )
    return false;
  const n = x.classes.length;
  if (!Array.isArray(x.weights) || x.weights.length < n || !x.weights.every(isFiniteNum)) return false;
  if (!Array.isArray(x.bounds) || x.bounds.length !== 4 || !x.bounds.every(isFiniteNum)) return false;
  if (!(x.bounds[2] > x.bounds[0]) || !(x.bounds[3] > x.bounds[1])) return false;
  if (!isFiniteNum(x.cellRadiusM) || x.cellRadiusM <= 0) return false;
  if (!isFiniteNum(x.bayesK) || x.bayesK <= 0) return false;
  if (!Array.isArray(x.cells) || x.cells.length === 0) return false;
  for (const c of x.cells) {
    if (!Array.isArray(c) || c.length < 5 + n) return false;
    for (let i = 0; i < 4; i++) if (!isFiniteNum(c[i])) return false;
    if (c[4] !== null && !isFiniteNum(c[4])) return false;
    for (let i = 0; i < n; i++) if (!isFiniteNum(c[5 + i])) return false;
  }
  if (x.water !== undefined) {
    const w = x.water;
    if (!w || typeof w !== 'object') return false;
    if (!Array.isArray(w.box) || w.box.length !== 4 || !w.box.every(isFiniteNum)) return false;
    if (!(w.box[2] > w.box[0]) || !(w.box[3] > w.box[1])) return false;
    if (!Number.isInteger(w.size) || w.size < 8 || w.size > 2048) return false;
    if (!Array.isArray(w.runs)) return false;
    for (const r of w.runs) {
      if (!Array.isArray(r) || r.length !== 3 || !r.every((v: unknown) => Number.isInteger(v))) return false;
      if (r[0] < 0 || r[0] >= w.size || r[1] < 0 || r[2] < r[1] || r[2] >= w.size) return false;
    }
  }
  return true;
}

export type CrimeMetric = 'harm' | 'perCapita' | 'raw';
export const CRIME_PRESETS = ['serious', 'all', 'property', 'violent', 'minor'] as const;
export type CrimePresetName = (typeof CRIME_PRESETS)[number];
export type CrimePresetId = CrimePresetName | 'custom';
export interface CrimePick {
  cellIdx: number;
  x: number;
  z: number;
  dist: number;
}

export const HEATMAP_SIZE = 512;
/** 4-stop palette: teal → muted yellow → warm amber/orange → coral-red (sRGB). */
export const CRIME_RAMP: readonly [string, string, string, string] = ['#2ba89e', '#e5c95c', '#ee7a2d', '#d9343a'];
export const CRIME_SPLAT_RADIUS = 1.8;
export const CRIME_SPLAT_SIGMA = 0.65;
export const CRIME_ALPHA_FLOOR = 0.05;
export const CRIME_ALPHA_MAX = 0.72;
/** Post-splat normalization percentile across painted pixels (floored at 1 so sparse fields stay soft). */
export const CRIME_SPATIAL_PERCENTILE = 0.995;
/** Below this many non-zero cells, peak weight is dampened logarithmically (e.g. Zbraně: 2 incidents city-wide). */
export const CRIME_SPARSE_SUPPORT = 16;

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const RAMP_RGB = CRIME_RAMP.map(hexRgb);

// Preset class indices (fixed order of the 12 offense classes):
// 0 Přestupky, 1 Jiná majetková, 2 Krádeže, 3 Krádeže vloupáním, 4 Podvody,
// 5 Obecně nebezpečná, 6 Násilná, 7 Toxikománie, 8 Dopravní nehody,
// 9 Požáry výbuchy, 10 Extremismus, 11 Zbraně
const PRESET_ON: Record<CrimePresetName, number[]> = {
  serious: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  all: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  property: [1, 2, 3, 4],
  violent: [5, 6, 9, 10, 11],
  minor: [0],
};

export function presetMask(id: CrimePresetName, n = 12): boolean[] {
  const on = new Set(PRESET_ON[id] ?? []);
  return Array.from({ length: n }, (_, i) => on.has(i));
}

export function detectPreset(mask: boolean[]): CrimePresetId {
  for (const id of CRIME_PRESETS) {
    const m = presetMask(id, Math.max(12, mask.length));
    if (mask.length === m.length && mask.every((v, i) => !!v === m[i])) return id;
  }
  if (mask.length === 12)
    for (const id of CRIME_PRESETS) {
      const m = presetMask(id);
      if (mask.every((v, i) => !!v === m[i])) return id;
    }
  return 'custom';
}

export interface CellMetricValues {
  raw: number;
  harm: number;
  perCapita: number;
  score: number;
}

export function cellMetrics(data: CrimeData, cell: CrimeCell, mask: boolean[], metric: CrimeMetric): CellMetricValues {
  let raw = 0,
    harm = 0;
  const n = data.classes.length;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const c = cell[5 + i] ?? 0;
    if (!c) continue;
    raw += c;
    harm += c * (data.weights[i] ?? 0);
  }
  const pop = Math.max(0, cell[3] ?? 0),
    k = data.bayesK > 0 ? data.bayesK : 500;
  const perCapita = (1000 * harm) / (pop + k);
  const score = metric === 'raw' ? raw : metric === 'harm' ? harm : perCapita;
  return { raw, harm, perCapita, score };
}

export function computeScores(data: CrimeData, mask: boolean[], metric: CrimeMetric): number[] {
  // oxlint-disable-next-line unicorn/no-new-array -- preallocating the fixed-length numeric output array
  const out = new Array<number>(data.cells.length);
  for (let i = 0; i < data.cells.length; i++) {
    const m = cellMetrics(data, data.cells[i], mask, metric);
    out[i] = Number.isFinite(m.score) ? m.score : 0;
  }
  return out;
}

/** log1p(p98) of non-zero scores, clamped to >= 1 so sparse classes never blow out. */
export function normalizationCeiling(scores: number[]): number {
  const logs: number[] = [];
  for (const s of scores) if (Number.isFinite(s) && s > 0) logs.push(Math.log1p(s));
  if (!logs.length) return 1;
  logs.sort((a, b) => a - b);
  const idx = Math.min(logs.length - 1, Math.max(0, Math.ceil(0.98 * logs.length) - 1));
  return Math.max(logs[idx], 1);
}

export function worldToUv(bounds: [number, number, number, number], x: number, z: number): [number, number] {
  const [minX, minZ, maxX, maxZ] = bounds;
  return [(x - minX) / (maxX - minX), (z - minZ) / (maxZ - minZ)];
}

export function worldToPixel(
  bounds: [number, number, number, number],
  x: number,
  z: number,
  size = HEATMAP_SIZE,
): [number, number] {
  const [minX, minZ, maxX, maxZ] = bounds;
  const u = (x - minX) / (maxX - minX),
    v = (z - minZ) / (maxZ - minZ);
  const px = Math.min(size - 1, Math.max(0, Math.floor(u * size)));
  const py = Math.min(size - 1, Math.max(0, Math.floor(v * size)));
  return [px, py];
}

/** Map normalized intensity t ∈ [0, 1] to the 4-stop palette (returns sRGB bytes). */
export function heatmapColor(t: number): [number, number, number] {
  if (!Number.isFinite(t) || t <= CRIME_ALPHA_FLOOR) return [0, 0, 0];
  const u = Math.min(1, Math.max(CRIME_ALPHA_FLOOR, t));
  let a: number, b: number, f: number;
  if (u <= 0.35) {
    a = 0;
    b = 1;
    f = (u - 0.05) / 0.3;
  } else if (u <= 0.7) {
    a = 1;
    b = 2;
    f = (u - 0.35) / 0.35;
  } else {
    a = 2;
    b = 3;
    f = (u - 0.7) / 0.3;
  }
  const c0 = RAMP_RGB[a],
    c1 = RAMP_RGB[b];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * f),
    Math.round(c0[1] + (c1[1] - c0[1]) * f),
    Math.round(c0[2] + (c1[2] - c0[2]) * f),
  ];
}

const WATER_CACHE = new WeakMap<CrimeWater, Float32Array | null>();

/** Decode a run-length water mask once into a softly blurred coverage grid (0..1). */
function waterCoverageGrid(w: CrimeWater): Float32Array | null {
  if (WATER_CACHE.has(w)) return WATER_CACHE.get(w) ?? null;
  let cov: Float32Array | null = null;
  try {
    const size = w.size;
    if (!Number.isInteger(size) || size < 8 || size > 2048) {
      WATER_CACHE.set(w, null);
      return null;
    }
    const bits = new Uint8Array(size * size);
    let any = false;
    for (const r of w.runs) {
      const y = r[0] | 0,
        x0 = Math.max(0, r[1] | 0),
        x1 = Math.min(size - 1, r[2] | 0);
      if (y < 0 || y >= size || x1 < x0) continue;
      const row = y * size;
      for (let x = x0; x <= x1; x++) bits[row + x] = 1;
      any = true;
    }
    if (!any) {
      WATER_CACHE.set(w, null);
      return null;
    }
    cov = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= size) continue;
          const row = yy * size;
          if (x > 0) s += bits[row + x - 1];
          s += bits[row + x];
          if (x + 1 < size) s += bits[row + x + 1];
        }
        cov[y * size + x] = s / 9;
      }
    }
  } catch {
    cov = null;
  }
  WATER_CACHE.set(w, cov);
  return cov;
}

/**
 * Rasterize the 512×512 RGBA heatmap texture in place. Pixel (0, 0) is the north-west corner
 * (minX, minZ), matching UV (0, 0) with DataTexture.flipY = false.
 *
 * Normalization: per-cell weights are log1p-normalized by the cell p98 and dampened for very sparse
 * selections; Gaussian splats are then normalized by the 99.5th percentile of the accumulated field
 * (floored at 1) so overlapping downtown splats keep a teal→yellow→orange→red gradient instead of
 * clipping to solid red. Water pixels from the baked mask cut a soft hole so the river stays visible.
 */
export function rasterizeHeatmap(
  data: CrimeData,
  mask: boolean[],
  metric: CrimeMetric,
  out: Uint8Array = new Uint8Array(HEATMAP_SIZE * HEATMAP_SIZE * 4),
): Uint8Array {
  const W = HEATMAP_SIZE,
    H = HEATMAP_SIZE;
  out.fill(0);
  const scores = computeScores(data, mask, metric);
  const ceiling = normalizationCeiling(scores);
  const [minX, minZ, maxX, maxZ] = data.bounds;
  const spanX = maxX - minX,
    spanZ = maxZ - minZ;
  const radius = data.cellRadiusM * CRIME_SPLAT_RADIUS,
    sigma = data.cellRadiusM * CRIME_SPLAT_SIGMA;
  if (!(spanX > 0) || !(spanZ > 0) || !(sigma > 0)) return out;
  let nPos = 0;
  for (const s of scores) if (Number.isFinite(s) && s > 0) nPos++;
  if (!nPos) return out;
  const support = Math.min(1, Math.log1p(nPos) / Math.log1p(CRIME_SPARSE_SUPPORT));
  const inv2s2 = 1 / (2 * sigma * sigma);
  const radius2 = radius * radius;
  const rxPx = (radius / spanX) * W,
    ryPx = (radius / spanZ) * H;
  const acc = new Float32Array(W * H);
  let any = false;

  for (let i = 0; i < data.cells.length; i++) {
    const s = scores[i];
    if (!(s > 0) || !Number.isFinite(s)) continue;
    const log = Math.log1p(s);
    if (!(log > 0)) continue;
    const weight = Math.min(1, log / ceiling) * support;
    const cell = data.cells[i];
    const cx = ((cell[0] - minX) / spanX) * W - 0.5;
    const cy = ((cell[1] - minZ) / spanZ) * H - 0.5;
    const x0 = Math.max(0, Math.floor(cx - rxPx)),
      x1 = Math.min(W - 1, Math.ceil(cx + rxPx));
    const y0 = Math.max(0, Math.floor(cy - ryPx)),
      y1 = Math.min(H - 1, Math.ceil(cy + ryPx));
    if (x1 < x0 || y1 < y0) continue;
    any = true;
    for (let py = y0; py <= y1; py++) {
      const dz = minZ + ((py + 0.5) / H) * spanZ - cell[1];
      const dz2 = dz * dz;
      if (dz2 > radius2) continue;
      const row = py * W;
      for (let px = x0; px <= x1; px++) {
        const dx = minX + ((px + 0.5) / W) * spanX - cell[0];
        const d2 = dx * dx + dz2;
        if (d2 > radius2) continue;
        acc[row + px] += weight * Math.exp(-d2 * inv2s2);
      }
    }
  }
  if (!any) return out;

  // Accumulated-field ceiling: 99.5th percentile over painted pixels, floored at 1 so sparse
  // selections (max field < 1) keep their pre-normalized soft weights.
  let painted = 0,
    maxAcc = 0;
  for (let i = 0; i < acc.length; i++) {
    const v = acc[i];
    if (v > CRIME_ALPHA_FLOOR) {
      painted++;
      if (v > maxAcc) maxAcc = v;
    }
  }
  if (!painted) return out;
  let fieldCeiling = 1;
  if (maxAcc > 1) {
    const BINS = 4096,
      hist = new Uint32Array(BINS),
      scale = (BINS - 1) / maxAcc;
    for (let i = 0; i < acc.length; i++) {
      const v = acc[i];
      if (v > CRIME_ALPHA_FLOOR) hist[Math.min(BINS - 1, Math.floor(v * scale))]++;
    }
    const target = Math.ceil(CRIME_SPATIAL_PERCENTILE * painted);
    let cum = 0,
      bin = BINS - 1;
    for (let b = 0; b < BINS; b++) {
      cum += hist[b];
      if (cum >= target) {
        bin = b;
        break;
      }
    }
    fieldCeiling = Math.max(1, ((bin + 1) / BINS) * maxAcc);
  }

  const water = data.water ? { box: data.water.box, size: data.water.size, cov: waterCoverageGrid(data.water) } : null;
  const wcov = water?.cov,
    wSize = water?.size ?? 0,
    wBox = water?.box;
  const wSpanX = wBox ? wBox[2] - wBox[0] : 0,
    wSpanZ = wBox ? wBox[3] - wBox[1] : 0;
  const waterOn = !!(wcov && wBox && wSize > 0 && wSpanX > 0 && wSpanZ > 0);

  for (let i = 0; i < acc.length; i++) {
    const a = acc[i];
    if (!(a > CRIME_ALPHA_FLOOR)) continue;
    const t = a / fieldCeiling;
    if (!(t > CRIME_ALPHA_FLOOR)) continue;
    const u = t > 1 ? 1 : t;
    let alpha = Math.min(1, (u - CRIME_ALPHA_FLOOR) / 0.15) * CRIME_ALPHA_MAX;
    if (!(alpha > 0)) continue;
    if (waterOn) {
      const px = i % W,
        py = (i / W) | 0;
      const wx = minX + ((px + 0.5) / W) * spanX,
        wz = minZ + ((py + 0.5) / H) * spanZ;
      const ux = ((wx - wBox![0]) / wSpanX) * wSize - 0.5,
        uy = ((wz - wBox![1]) / wSpanZ) * wSize - 0.5;
      if (ux > -1 && uy > -1 && ux < wSize && uy < wSize) {
        const ix = Math.floor(ux),
          iy = Math.floor(uy),
          fx = ux - ix,
          fy = uy - iy;
        const at = (x: number, y: number) => (x < 0 || y < 0 || x >= wSize || y >= wSize ? 0 : wcov![y * wSize + x]);
        const c00 = at(ix, iy),
          c10 = at(ix + 1, iy),
          c01 = at(ix, iy + 1),
          c11 = at(ix + 1, iy + 1);
        const c = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;
        alpha *= Math.max(0, 1 - c);
        if (!(alpha > 0.002)) continue;
      }
    }
    const [r, g, b] = heatmapColor(u);
    const o = i * 4;
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = b;
    out[o + 3] = Math.round(Math.min(1, alpha) * 255);
  }
  return out;
}

export function pickNearestCell(data: CrimeData, x: number, z: number): CrimePick | null {
  let best = -1,
    bd2 = Infinity,
    bx = 0,
    bz = 0;
  for (let i = 0; i < data.cells.length; i++) {
    const c = data.cells[i];
    const dx = c[0] - x,
      dz = c[1] - z,
      d2 = dx * dx + dz * dz;
    if (d2 < bd2) {
      bd2 = d2;
      best = i;
      bx = c[0];
      bz = c[1];
    }
  }
  if (best < 0) return null;
  const dist = Math.sqrt(bd2),
    limit = 1.5 * data.cellRadiusM;
  if (dist > limit) return null;
  return { cellIdx: best, x: bx, z: bz, dist };
}

/** Percentile rank (0..100) of a cell's score among all cells for the active mask & metric. */
export function cellPercentile(data: CrimeData, cellIdx: number, mask: boolean[], metric: CrimeMetric): number {
  const scores = computeScores(data, mask, metric);
  const s = scores[cellIdx];
  if (!(s > 0) || !scores.length) return 0;
  let n = 0;
  for (const v of scores) if (v <= s) n++;
  return Math.round((n / scores.length) * 100);
}

/** "10/2025–10/2026" from ["2025-10", "2026-10"]; empty string for malformed input. */
export function crimePeriod(period: [string, string] | null | undefined): string {
  if (!Array.isArray(period) || period.length < 2) return '';
  const f = (s: unknown) => {
    const parts = String(s ?? '').split('-');
    return parts.length >= 2 && parts[0] && parts[1] ? `${parts[1]}/${parts[0]}` : '';
  };
  const a = f(period[0]),
    b = f(period[1]);
  return a && b ? `${a}–${b}` : '';
}

/** 6-month trend badge: down/up arrows for negative/positive, neutral arrow for flat 0%, null hidden. */
export function crimeTrend(trendPct: number | null | undefined): { cls: 'up' | 'down' | 'flat'; text: string } | null {
  if (trendPct == null || !Number.isFinite(trendPct)) return null;
  const v = Math.round(trendPct);
  if (v < 0) return { cls: 'down', text: `▼ −${Math.abs(v)}%` };
  if (v > 0) return { cls: 'up', text: `▲ +${v}%` };
  return { cls: 'flat', text: '→ 0%' };
}

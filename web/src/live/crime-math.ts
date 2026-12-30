/**
 * Pure math and rasterization for the Safety Heatmap layer. Zero DOM / Three.js imports so it can be
 * unit-tested in Node and reused by both the Three.js layer and the HUD/card.
 *
 * Data contract (cities/<city>/static/city/crime/data.json):
 *   cells: [x, z, total, pop, trendPct | null, c0..c11] in local city metres (x east, z south).
 */

export type CrimeCell = [number, number, number, number, number | null, ...number[]];
export interface CrimeData {
  v: 1;
  period: [string, string];
  /** [minX, minZ, maxX, maxZ] in local metres */
  bounds: [number, number, number, number];
  cellRadiusM: number;
  popSource: string;
  bayesK: number;
  weights: number[];
  classes: string[];
  cells: CrimeCell[];
}

export type CrimeMetric = 'harm' | 'perCapita' | 'raw';
export const CRIME_PRESETS = ['serious', 'all', 'property', 'violent', 'minor'] as const;
export type CrimePresetName = (typeof CRIME_PRESETS)[number];
export type CrimePresetId = CrimePresetName | 'custom';
export interface CrimePick { cellIdx: number; x: number; z: number; dist: number }

export const HEATMAP_SIZE = 512;
/** 4-stop palette: teal → muted yellow → warm amber/orange → coral-red (sRGB). */
export const CRIME_RAMP: readonly [string, string, string, string] = ['#2ba89e', '#e5c95c', '#ee7a2d', '#d9343a'];
export const CRIME_SPLAT_RADIUS = 1.8;
export const CRIME_SPLAT_SIGMA = 0.65;
export const CRIME_ALPHA_FLOOR = 0.05;
export const CRIME_ALPHA_MAX = 0.85;

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const RAMP_RGB = CRIME_RAMP.map(hexRgb);

// Preset class indices (fixed order of the 12 Policie ČR classes):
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
  if (mask.length === 12) for (const id of CRIME_PRESETS) {
    const m = presetMask(id);
    if (mask.every((v, i) => !!v === m[i])) return id;
  }
  return 'custom';
}

export interface CellMetricValues { raw: number; harm: number; perCapita: number; score: number }

export function cellMetrics(data: CrimeData, cell: CrimeCell, mask: boolean[], metric: CrimeMetric): CellMetricValues {
  let raw = 0, harm = 0;
  const n = data.classes.length;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const c = cell[5 + i] ?? 0;
    if (!c) continue;
    raw += c;
    harm += c * (data.weights[i] ?? 0);
  }
  const pop = Math.max(0, cell[3] ?? 0), k = data.bayesK > 0 ? data.bayesK : 500;
  const perCapita = (1000 * harm) / (pop + k);
  const score = metric === 'raw' ? raw : metric === 'harm' ? harm : perCapita;
  return { raw, harm, perCapita, score };
}

export function computeScores(data: CrimeData, mask: boolean[], metric: CrimeMetric): number[] {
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

export function worldToPixel(bounds: [number, number, number, number], x: number, z: number, size = HEATMAP_SIZE): [number, number] {
  const [minX, minZ, maxX, maxZ] = bounds;
  const u = (x - minX) / (maxX - minX), v = (z - minZ) / (maxZ - minZ);
  const px = Math.min(size - 1, Math.max(0, Math.floor(u * size)));
  const py = Math.min(size - 1, Math.max(0, Math.floor(v * size)));
  return [px, py];
}

/** Map normalized intensity t ∈ [0, 1] to the 4-stop palette (returns sRGB bytes). */
export function heatmapColor(t: number): [number, number, number] {
  if (!Number.isFinite(t) || t <= CRIME_ALPHA_FLOOR) return [0, 0, 0];
  const u = Math.min(1, Math.max(CRIME_ALPHA_FLOOR, t));
  let a: number, b: number, f: number;
  if (u <= 0.35) { a = 0; b = 1; f = (u - 0.05) / 0.30; }
  else if (u <= 0.70) { a = 1; b = 2; f = (u - 0.35) / 0.35; }
  else { a = 2; b = 3; f = (u - 0.70) / 0.30; }
  const c0 = RAMP_RGB[a], c1 = RAMP_RGB[b];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * f),
    Math.round(c0[1] + (c1[1] - c0[1]) * f),
    Math.round(c0[2] + (c1[2] - c0[2]) * f),
  ];
}

/**
 * Rasterize the 512×512 RGBA heatmap texture in place. Pixel (0, 0) is the north-west corner
 * (minX, minZ), matching UV (0, 0) with DataTexture.flipY = false.
 */
export function rasterizeHeatmap(data: CrimeData, mask: boolean[], metric: CrimeMetric, out: Uint8Array = new Uint8Array(HEATMAP_SIZE * HEATMAP_SIZE * 4)): Uint8Array {
  const W = HEATMAP_SIZE, H = HEATMAP_SIZE;
  out.fill(0);
  const scores = computeScores(data, mask, metric);
  const ceiling = normalizationCeiling(scores);
  const [minX, minZ, maxX, maxZ] = data.bounds;
  const spanX = maxX - minX, spanZ = maxZ - minZ;
  const radius = data.cellRadiusM * CRIME_SPLAT_RADIUS, sigma = data.cellRadiusM * CRIME_SPLAT_SIGMA;
  if (!(spanX > 0) || !(spanZ > 0) || !(sigma > 0)) return out;
  const inv2s2 = 1 / (2 * sigma * sigma);
  const radius2 = radius * radius;
  const rxPx = (radius / spanX) * W, ryPx = (radius / spanZ) * H;
  const acc = new Float32Array(W * H);
  let any = false;

  for (let i = 0; i < data.cells.length; i++) {
    const s = scores[i];
    if (!(s > 0) || !Number.isFinite(s)) continue;
    const log = Math.log1p(s);
    if (!(log > 0)) continue;
    const weight = Math.min(1, log / ceiling);
    const cell = data.cells[i];
    const cx = ((cell[0] - minX) / spanX) * W - 0.5;
    const cy = ((cell[1] - minZ) / spanZ) * H - 0.5;
    const x0 = Math.max(0, Math.floor(cx - rxPx)), x1 = Math.min(W - 1, Math.ceil(cx + rxPx));
    const y0 = Math.max(0, Math.floor(cy - ryPx)), y1 = Math.min(H - 1, Math.ceil(cy + ryPx));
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

  for (let i = 0; i < acc.length; i++) {
    const t = acc[i];
    if (!(t > CRIME_ALPHA_FLOOR)) continue;
    const u = t > 1 ? 1 : t;
    const alpha = Math.min(1, (u - CRIME_ALPHA_FLOOR) / 0.15) * CRIME_ALPHA_MAX;
    if (!(alpha > 0)) continue;
    const [r, g, b] = heatmapColor(u);
    const o = i * 4;
    out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = Math.round(Math.min(1, alpha) * 255);
  }
  return out;
}

export function pickNearestCell(data: CrimeData, x: number, z: number): CrimePick | null {
  let best = -1, bd2 = Infinity, bx = 0, bz = 0;
  for (let i = 0; i < data.cells.length; i++) {
    const c = data.cells[i];
    const dx = c[0] - x, dz = c[1] - z, d2 = dx * dx + dz * dz;
    if (d2 < bd2) { bd2 = d2; best = i; bx = c[0]; bz = c[1]; }
  }
  if (best < 0) return null;
  const dist = Math.sqrt(bd2), limit = 1.5 * data.cellRadiusM;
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

/** "10/2025–10/2026" from ["2025-10", "2026-10"]. */
export function crimePeriod(period: [string, string]): string {
  const f = (s: string) => { const [y, m] = s.split('-'); return `${m}/${y}`; };
  return `${f(period[0])}–${f(period[1])}`;
}

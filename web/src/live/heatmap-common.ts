/**
 * Shared pure math for the terrain-draped heatmap layers (Safety, Noise, Land prices, Livability).
 * Zero DOM / Three.js imports so it can be unit-tested in Node and reused by the WebGL surface and the HUD/card.
 */

export const HEATMAP_SIZE = 512;
/** Mutually exclusive terrain heatmap layers (shared by layers.ts, HeatmapManager and the HUD). */
export const HEATMAP_LAYER_IDS = ['crime-heatmap', 'noise-heatmap', 'price-heatmap', 'livability-heatmap'] as const;
export type HeatmapLayerId = (typeof HEATMAP_LAYER_IDS)[number];
/** Max RGBA alpha used by the continuous-grid heatmaps (Noise, Land prices, Livability). */
export const HEATMAP_ALPHA = 0.68;

/** [minX, minZ, maxX, maxZ] in local city metres (x east, z south). */
export type Bounds = [number, number, number, number];

/** Compact run-length water mask: each run is [rowY, x0, x1] on a size×size grid over box. */
export interface HeatmapWater {
  v: 1;
  box: Bounds;
  size: number;
  runs: [number, number, number][];
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Strict validation of an optional RLE river/lake mask. */
export function validWaterMask(w: unknown): w is HeatmapWater {
  if (!w || typeof w !== 'object') return false;
  const x = w as any;
  if (x.v !== 1) return false;
  if (!Array.isArray(x.box) || x.box.length !== 4 || !x.box.every(isFiniteNum)) return false;
  if (!(x.box[2] > x.box[0]) || !(x.box[3] > x.box[1])) return false;
  if (!Number.isInteger(x.size) || x.size < 8 || x.size > 2048) return false;
  if (!Array.isArray(x.runs)) return false;
  for (const r of x.runs) {
    if (!Array.isArray(r) || r.length !== 3 || !r.every((v: unknown) => Number.isInteger(v))) return false;
    if (r[0] < 0 || r[0] >= x.size || r[1] < 0 || r[2] < r[1] || r[2] >= x.size) return false;
  }
  return true;
}

const WATER_CACHE = new WeakMap<HeatmapWater, Float32Array | null>();

/** Decode a run-length water mask once into a softly blurred coverage grid (0..1). */
export function waterCoverageGrid(w: HeatmapWater): Float32Array | null {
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

/** Bilinear water coverage (0..1) at a local-metre point; 0 when outside the water box or mask is absent. */
export function sampleWaterCoverage(water: HeatmapWater | undefined, wx: number, wz: number): number {
  if (!water) return 0;
  const cov = waterCoverageGrid(water);
  if (!cov) return 0;
  const box = water.box,
    size = water.size;
  const spanX = box[2] - box[0],
    spanZ = box[3] - box[1];
  if (!(spanX > 0) || !(spanZ > 0)) return 0;
  const ux = ((wx - box[0]) / spanX) * size - 0.5,
    uy = ((wz - box[1]) / spanZ) * size - 0.5;
  if (!(ux > -1 && uy > -1 && ux < size && uy < size)) return 0;
  const ix = Math.floor(ux),
    iy = Math.floor(uy),
    fx = ux - ix,
    fy = uy - iy;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= size || y >= size ? 0 : cov[y * size + x]);
  const c00 = at(ix, iy),
    c10 = at(ix + 1, iy),
    c01 = at(ix, iy + 1),
    c11 = at(ix + 1, iy + 1);
  return (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;
}

export function worldToUv(bounds: Bounds, x: number, z: number): [number, number] {
  const [minX, minZ, maxX, maxZ] = bounds;
  return [(x - minX) / (maxX - minX), (z - minZ) / (maxZ - minZ)];
}

export function worldToPixel(bounds: Bounds, x: number, z: number, size = HEATMAP_SIZE): [number, number] {
  const [minX, minZ, maxX, maxZ] = bounds;
  const u = (x - minX) / (maxX - minX),
    v = (z - minZ) / (maxZ - minZ);
  const px = Math.min(size - 1, Math.max(0, Math.floor(u * size)));
  const py = Math.min(size - 1, Math.max(0, Math.floor(v * size)));
  return [px, py];
}

/** Parse sRGB hex strings (`#rrggbb`) into byte triples. */
export function parseHexRamp(ramp: readonly string[]): [number, number, number][] {
  return ramp.map((hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
}

/** Piecewise-linear interpolation across a parsed color ramp (sRGB bytes). */
export function sampleRamp(
  rgb: readonly [number, number, number][],
  t: number,
  stops?: readonly number[],
): [number, number, number] {
  const n = rgb.length;
  if (!n) return [0, 0, 0];
  if (n === 1) return [rgb[0][0], rgb[0][1], rgb[0][2]];
  const pos = stops && stops.length === n ? stops : rgb.map((_, i) => i / (n - 1));
  const u = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  if (u <= pos[0]) return [rgb[0][0], rgb[0][1], rgb[0][2]];
  if (u >= pos[n - 1]) return [rgb[n - 1][0], rgb[n - 1][1], rgb[n - 1][2]];
  let a = 0;
  for (let i = 0; i < n - 1; i++) {
    if (u >= pos[i] && u <= pos[i + 1]) {
      a = i;
      break;
    }
  }
  const span = pos[a + 1] - pos[a];
  const f = span > 0 ? (u - pos[a]) / span : 0;
  const c0 = rgb[a],
    c1 = rgb[a + 1];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * f),
    Math.round(c0[1] + (c1[1] - c0[1]) * f),
    Math.round(c0[2] + (c1[2] - c0[2]) * f),
  ];
}

/** Linear grid index (row * cols + col, row 0 = north/minZ) containing a local-metre point, or -1 outside. */
export function gridCellAt(bounds: Bounds, cols: number, rows: number, x: number, z: number): number {
  const [minX, minZ, maxX, maxZ] = bounds;
  const spanX = maxX - minX,
    spanZ = maxZ - minZ;
  if (!(spanX > 0) || !(spanZ > 0) || !(cols > 0) || !(rows > 0)) return -1;
  const fx = (x - minX) / spanX,
    fz = (z - minZ) / spanZ;
  if (!(fx >= 0 && fx < 1 && fz >= 0 && fz < 1)) return -1;
  const col = Math.min(cols - 1, Math.floor(fx * cols));
  const row = Math.min(rows - 1, Math.floor(fz * rows));
  return row * cols + col;
}

/**
 * Zero-ignoring weighted bilinear sample of a dense grid over `bounds`.
 * Cells with value <= 0 (no data) contribute nothing and the remaining weights are renormalized, so edges and
 * parks never smear toward zero. Also returns `coverage` in [0, 1] (sum of weights of non-zero neighbours)
 * so renderers can feather opacity smoothly at unvalued boundaries instead of drawing sharp grid squares.
 */
export function sampleBilinearGridWithCoverage(
  grid: ArrayLike<number>,
  bounds: Bounds,
  cols: number,
  rows: number,
  x: number,
  z: number,
): { value: number; coverage: number } {
  if (!(cols > 0) || !(rows > 0) || grid.length < cols * rows) return { value: 0, coverage: 0 };
  const [minX, minZ, maxX, maxZ] = bounds;
  const spanX = maxX - minX,
    spanZ = maxZ - minZ;
  if (!(spanX > 0) || !(spanZ > 0)) return { value: 0, coverage: 0 };
  if (x < minX || x > maxX || z < minZ || z > maxZ) return { value: 0, coverage: 0 };
  const fx = ((x - minX) / spanX) * cols - 0.5,
    fz = ((z - minZ) / spanZ) * rows - 0.5;
  const c0 = Math.floor(fx),
    r0 = Math.floor(fz);
  const tx = fx - c0,
    tz = fz - r0;
  let sum = 0,
    wsum = 0;
  for (let dz = 0; dz <= 1; dz++) {
    const r = r0 + dz;
    if (r < 0 || r >= rows) continue;
    const wz = dz === 0 ? 1 - tz : tz;
    if (wz <= 0) continue;
    for (let dx = 0; dx <= 1; dx++) {
      const c = c0 + dx;
      if (c < 0 || c >= cols) continue;
      const wx = dx === 0 ? 1 - tx : tx;
      if (wx <= 0) continue;
      const v = grid[r * cols + c];
      if (!(v > 0) || !Number.isFinite(v)) continue;
      const w = wx * wz;
      sum += v * w;
      wsum += w;
    }
  }
  return wsum > 0 ? { value: sum / wsum, coverage: Math.min(1, wsum) } : { value: 0, coverage: 0 };
}

/** Zero-ignoring weighted bilinear sample value (0 outside bounds or when all neighbours are <= 0). */
export function sampleBilinearGrid(
  grid: ArrayLike<number>,
  bounds: Bounds,
  cols: number,
  rows: number,
  x: number,
  z: number,
): number {
  return sampleBilinearGridWithCoverage(grid, bounds, cols, rows, x, z).value;
}

/** Smoothstep [0, 1] -> [0, 1] for soft boundary feathering. */
export function smoothEdge(coverage: number): number {
  const c = coverage <= 0 ? 0 : coverage >= 1 ? 1 : coverage;
  return c * c * (3 - 2 * c);
}

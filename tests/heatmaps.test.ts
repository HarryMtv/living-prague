import { afterEach, describe, expect, it } from 'vite-plus/test';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { HEATMAP_LAYER_IDS, HeatmapManager } from '../web/src/live/heatmaps.ts';
import { layer, setAllVisibleLayers, type Layer } from '../web/src/live/layers.ts';
import {
  HEATMAP_SIZE,
  gridCellAt,
  parseHexRamp,
  sampleBilinearGrid,
  sampleRamp,
  sampleWaterCoverage,
  validWaterMask,
  worldToPixel,
  worldToUv,
  type Bounds,
  type HeatmapWater,
} from '../web/src/live/heatmap-common.ts';
import {
  presetMask,
  rasterizeCrimeField,
  rasterizeHeatmap,
  type CrimeCell,
  type CrimeData,
} from '../web/src/live/crime-math.ts';
import {
  NOISE_RAMP,
  noiseComfort,
  noiseLevel,
  noiseLevelForMode,
  noiseNormalized,
  normalizeNoiseDay,
  normalizeNoiseNight,
  pickNoise,
  rasterizeNoise,
  rasterizeNoiseComfort,
  validNoiseData,
  type NoiseData,
} from '../web/src/live/noise-math.ts';
import {
  PRICE_RAMP,
  normalizePriceLog,
  normalizePriceVsMedian,
  pickPrice,
  priceDeltaLabel,
  priceDeltaPct,
  rasterizePriceComfort,
  rasterizePrices,
  validPriceData,
  type PriceData,
} from '../web/src/live/prices-math.ts';
import {
  DEFAULT_LIVABILITY_WEIGHTS,
  LIVABILITY_PRESETS,
  LIVABILITY_RAMP,
  blendLivability,
  buildLivabilityCache,
  detectLivabilityPreset,
  livabilityBounds,
  normalizedWeights,
  pickLivabilityPoint,
  type LivabilityCache,
} from '../web/src/live/livability-math.ts';
import { getLang, priceUnit, setLang, t } from '../web/src/ui/i18n.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const NOISE: NoiseData = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'cities/prague/static/city/noise/data.json'), 'utf8'),
);
const PRICES: PriceData = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'cities/prague/static/city/prices/data.json'), 'utf8'),
);
const CRIME: CrimeData = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'cities/prague/static/city/crime/data.json'), 'utf8'),
);

const B: Bounds = [0, 0, 1000, 1000];
const FULL = HEATMAP_SIZE * HEATMAP_SIZE;

afterEach(() => setLang('en'));

function waterMask(box: Bounds, half: 'north' | 'south' = 'north'): HeatmapWater {
  const runs: [number, number, number][] = [];
  const size = 512;
  for (let y = 0; y < size; y++) {
    if (half === 'north' && y < size / 2) runs.push([y, 0, size - 1]);
    if (half === 'south' && y >= size / 2) runs.push([y, 0, size - 1]);
  }
  return { v: 1, box, size, runs };
}

function pixel(rgba: Uint8Array | Float32Array, bounds: Bounds, x: number, z: number, stride = 4) {
  const [px, py] = worldToPixel(bounds, x, z);
  const i = (py * HEATMAP_SIZE + px) * stride;
  return {
    r: rgba[i],
    g: rgba[i + 1],
    b: rgba[i + 2],
    a: rgba[i + 3],
    i,
    v: rgba[i],
  };
}

// 4×4 helper grids keep every non-zero cell isolated (zero neighbours) so bilinear sampling returns exact values.
const G4 = { cols: 4, rows: 4, cellM: 250 } as const;
const G5 = { cols: 5, rows: 5, cellM: 200 } as const;
function cellCenter(col: number, row: number, cols: number, rows: number, b: Bounds = B): [number, number] {
  return [b[0] + ((col + 0.5) * (b[2] - b[0])) / cols, b[1] + ((row + 0.5) * (b[3] - b[1])) / rows];
}

function noiseFixture(over: Partial<NoiseData> = {}): NoiseData {
  return {
    v: 1,
    bounds: B,
    ...G4,
    source: 'Test',
    period: '2011 (ZÚR)',
    day: Array(16).fill(0),
    night: Array(16).fill(0),
    flags: Array(16).fill(0),
    ...over,
  };
}

function priceFixture(over: Partial<PriceData> = {}): PriceData {
  return {
    v: 1,
    bounds: B,
    ...G4,
    source: 'Test',
    year: 2021,
    currency: 'CZK',
    p05: 1000,
    p10: 2000,
    p50: 4000,
    p90: 8000,
    p98: 16000,
    price: Array(16).fill(0),
    ...over,
  };
}

function crimeFixture(cells: CrimeCell[], over: Partial<CrimeData> = {}): CrimeData {
  return {
    v: 1,
    period: ['2025-10', '2026-10'],
    bounds: [-1000, -1000, 1000, 1000],
    cellRadiusM: 150,
    popSource: 'test',
    bayesK: 500,
    weights: [0.2, 2, 2, 4, 2, 6, 10, 4, 1.5, 6, 10, 10],
    classes: CRIME.classes.slice(),
    cells,
    ...over,
  };
}
function crimeCell(x: number, z: number, counts: Record<number, number>, pop = 1000): CrimeCell {
  const c = Array(12).fill(0) as number[];
  for (const [k, v] of Object.entries(counts)) c[+k] = v;
  return [x, z, c.reduce((a, b) => a + b, 0), pop, null, ...c] as CrimeCell;
}

describe('heatmap-common', () => {
  it('projects world coordinates north-up to UV and pixels', () => {
    expect(worldToUv(B, 0, 0)).toEqual([0, 0]);
    expect(worldToUv(B, 1000, 1000)).toEqual([1, 1]);
    expect(worldToPixel(B, 0, 0)).toEqual([0, 0]);
    expect(worldToPixel(B, 1000, 1000)).toEqual([511, 511]);
    const [nx, ny] = worldToPixel(B, 250, 250),
      [sx, sy] = worldToPixel(B, 250, 750);
    expect(nx).toBe(sx);
    expect(ny).toBeLessThan(sy); // north (minZ) maps to a smaller pixel row
  });

  it('parses hex ramps and interpolates piecewise-linearly', () => {
    const rgb = parseHexRamp(['#000000', '#ffffff']);
    expect(rgb).toEqual([
      [0, 0, 0],
      [255, 255, 255],
    ]);
    expect(sampleRamp(rgb, 0)).toEqual([0, 0, 0]);
    expect(sampleRamp(rgb, 0.5)).toEqual([128, 128, 128]);
    expect(sampleRamp(rgb, 1)).toEqual([255, 255, 255]);
    expect(sampleRamp(rgb, -1)).toEqual([0, 0, 0]);
    expect(sampleRamp(rgb, 2)).toEqual([255, 255, 255]);
    const four = parseHexRamp(['#ff0000', '#00ff00', '#0000ff', '#ffffff']);
    expect(sampleRamp(four, 1 / 3)).toEqual([0, 255, 0]);
    expect(sampleRamp(four, 1 / 6)).toEqual([128, 128, 0]);
    expect(sampleRamp(four, 0.5, [0, 0.5, 0.75, 1])).toEqual([0, 255, 0]);
  });

  it('indexes grid cells with row 0 = north and returns -1 outside bounds', () => {
    expect(gridCellAt(B, 2, 2, 250, 250)).toBe(0);
    expect(gridCellAt(B, 2, 2, 750, 250)).toBe(1);
    expect(gridCellAt(B, 2, 2, 250, 750)).toBe(2);
    expect(gridCellAt(B, 2, 2, 750, 750)).toBe(3);
    expect(gridCellAt(B, 2, 2, -1, 500)).toBe(-1);
    expect(gridCellAt(B, 2, 2, 1000, 500)).toBe(-1);
    expect(gridCellAt([0, 0, 0, 0], 2, 2, 0, 0)).toBe(-1);
  });

  it('bilinear samples ignore zero/no-data neighbours instead of smearing to zero', () => {
    const grid = [0, 100, 0, 100];
    expect(sampleBilinearGrid(grid, B, 2, 2, 250, 250)).toBe(0);
    expect(sampleBilinearGrid(grid, B, 2, 2, 750, 250)).toBe(100);
    // exactly halfway between col 0 (0) and col 1 (100): only the non-zero cell contributes
    expect(sampleBilinearGrid(grid, B, 2, 2, 500, 250)).toBe(100);
    // two positive neighbours average normally
    expect(sampleBilinearGrid([50, 150, 0, 0], B, 2, 2, 500, 250)).toBe(100);
    expect(sampleBilinearGrid([50, 150, 0, 0], B, 2, 2, 250, 250)).toBe(50);
    expect(sampleBilinearGrid(grid, B, 2, 2, -500, 250)).toBe(0);
    expect(sampleBilinearGrid(grid, B, 2, 2, 5000, 250)).toBe(0);
    expect(sampleBilinearGrid(grid, B, 0, 2, 500, 250)).toBe(0);
    // points even slightly outside bounds must not extrapolate border values
    const solid = [45, 45, 45, 45];
    expect(sampleBilinearGrid(solid, B, 2, 2, -100, 500)).toBe(0);
    expect(sampleBilinearGrid(solid, B, 2, 2, 1100, 500)).toBe(0);
    expect(sampleBilinearGrid(solid, B, 2, 2, 500, -100)).toBe(0);
    expect(sampleBilinearGrid(solid, B, 2, 2, 500, 1100)).toBe(0);
    expect(sampleBilinearGrid(solid, B, 2, 2, 0, 500)).toBe(45);
    expect(sampleBilinearGrid(solid, B, 2, 2, 1000, 500)).toBe(45);
  });

  it('validates water masks and samples softly feathered coverage', () => {
    const w = waterMask(B, 'north');
    expect(validWaterMask(w)).toBe(true);
    expect(validWaterMask({ ...w, v: 2 })).toBe(false);
    expect(validWaterMask({ ...w, box: [0, 0, 0, 0] })).toBe(false);
    expect(validWaterMask({ ...w, size: 4 })).toBe(false);
    expect(validWaterMask({ ...w, runs: [[0, 'a', 2]] })).toBe(false);
    expect(validWaterMask({ ...w, runs: [[512, 0, 2]] })).toBe(false);
    expect(validWaterMask(null)).toBe(false);
    expect(sampleWaterCoverage(undefined, 500, 500)).toBe(0);
    expect(sampleWaterCoverage(w, 500, 250)).toBeCloseTo(1, 4);
    expect(sampleWaterCoverage(w, 500, 750)).toBe(0);
    expect(sampleWaterCoverage(w, 500, 499)).toBeGreaterThan(0.2);
    expect(sampleWaterCoverage(w, 500, 499)).toBeLessThan(0.8);
  });
});

describe('noise-math', () => {
  it('applies fixed WHO/EU dB thresholds and level bands', () => {
    expect(normalizeNoiseDay(45)).toBe(0);
    expect(normalizeNoiseDay(75)).toBe(1);
    expect(normalizeNoiseDay(60)).toBeCloseTo(0.5);
    expect(normalizeNoiseDay(30)).toBe(0);
    expect(normalizeNoiseDay(95)).toBe(1);
    expect(normalizeNoiseNight(40)).toBe(0);
    expect(normalizeNoiseNight(65)).toBe(1);
    expect(normalizeNoiseNight(52.5)).toBeCloseTo(0.5);
    expect(normalizeNoiseNight(20)).toBe(0);
    expect(noiseNormalized(75, 65, 'day')).toBe(1);
    expect(noiseNormalized(75, 65, 'night')).toBe(1);
    expect(noiseNormalized(45, 65, 'peak')).toBe(1);
    expect(noiseNormalized(75, 40, 'peak')).toBe(1);
    expect(noiseNormalized(45, 40, 'peak')).toBe(0);
    expect(noiseLevel(0)).toBe('quiet');
    expect(noiseLevel(0.249)).toBe('quiet');
    expect(noiseLevel(0.25)).toBe('moderate');
    expect(noiseLevel(0.5)).toBe('elevated');
    expect(noiseLevel(0.75)).toBe('loud');
    expect(noiseLevel(0.9)).toBe('very-loud');
    expect(noiseLevel(1)).toBe('very-loud');
    expect(noiseLevel(-0.5)).toBe('quiet');
    expect(noiseLevel(1.5)).toBe('very-loud');
    expect(noiseLevel(Number.NaN)).toBe('quiet');
  });

  it('returns null from noiseLevelForMode when the active mode has no dB reading', () => {
    // flags-only cell (no day or night dB) is No data in every mode
    expect(noiseLevelForMode(0, 0, 'day')).toBeNull();
    expect(noiseLevelForMode(0, 0, 'night')).toBeNull();
    expect(noiseLevelForMode(0, 0, 'peak')).toBeNull();
    // day-only cell is unavailable at night, available by day / peak
    expect(noiseLevelForMode(58, 0, 'night')).toBeNull();
    expect(noiseLevelForMode(58, 0, 'day')).toBe('moderate');
    expect(noiseLevelForMode(58, 0, 'peak')).toBe('moderate');
    // night-only cell is unavailable by day, available at night / peak
    expect(noiseLevelForMode(0, 45, 'day')).toBeNull();
    expect(noiseLevelForMode(0, 45, 'night')).toBe('quiet');
    expect(noiseLevelForMode(0, 45, 'peak')).toBe('quiet');
    // both readings present
    expect(noiseLevelForMode(75, 65, 'day')).toBe('very-loud');
    expect(noiseLevelForMode(75, 65, 'night')).toBe('very-loud');
    expect(noiseLevelForMode(45, 40, 'peak')).toBe('quiet');
    expect(noiseLevelForMode(58, 55, 'night')).toBe('elevated');
  });

  it('computes comfort from both bands or a single band and NaN when missing', () => {
    expect(noiseComfort(75, 65)).toBeCloseTo(0);
    expect(noiseComfort(45, 40)).toBeCloseTo(1);
    expect(noiseComfort(60, 0)).toBeCloseTo(0.5);
    expect(noiseComfort(0, 52.5)).toBeCloseTo(0.5);
    expect(noiseComfort(0, 0)).toBeNaN();
    expect(Number.isNaN(noiseComfort(0, 0))).toBe(true);
  });

  it('rasterizes day/night/peak colours north-up and leaves uncovered cells transparent', () => {
    expect(NOISE_RAMP).toEqual(['#2ba89e', '#e5c95c', '#ee7a2d', '#d9343a']);
    // row 0 = north: (0,0) NW day 75, (3,3) SE day 45, (3,0) SW night 65, rest empty
    const day = Array(16).fill(0);
    const night = Array(16).fill(0);
    day[0] = 75;
    day[15] = 45;
    night[12] = 65;
    const d = noiseFixture({ day, night });
    const [nwX, nwZ] = cellCenter(0, 0, 4, 4);
    const [seX, seZ] = cellCenter(3, 3, 4, 4);
    const [swX, swZ] = cellCenter(0, 3, 4, 4);
    const [midX, midZ] = cellCenter(1, 1, 4, 4);
    const dayRgba = rasterizeNoise(d, 'day', false, false);
    const nw = pixel(dayRgba, B, nwX, nwZ);
    expect(nw.a).toBe(Math.round(0.68 * 255));
    expect([nw.r, nw.g, nw.b]).toEqual([217, 52, 58]);
    const se = pixel(dayRgba, B, seX, seZ);
    expect([se.r, se.g, se.b]).toEqual([43, 168, 158]);
    expect(pixel(dayRgba, B, swX, swZ).a).toBe(0);
    expect(pixel(dayRgba, B, midX, midZ).a).toBe(0);
    const nightRgba = rasterizeNoise(d, 'night', false, false);
    const sw = pixel(nightRgba, B, swX, swZ);
    expect(sw.a).toBe(Math.round(0.68 * 255));
    expect([sw.r, sw.g, sw.b]).toEqual([217, 52, 58]);
    expect(pixel(nightRgba, B, nwX, nwZ).a).toBe(0);
    const peak = rasterizeNoise(d, 'peak', false, false);
    expect([pixel(peak, B, nwX, nwZ).r, pixel(peak, B, swX, swZ).g]).toEqual([217, 52]);
    expect(pixel(peak, B, midX, midZ).a).toBe(0);
  });

  it('blends airport and quiet overlays with border emphasis and ignores them when off', () => {
    const base = noiseFixture({ ...G5, day: Array(25).fill(45), night: Array(25).fill(40) });
    const air = noiseFixture({ ...base, flags: Array(25).fill(1) });
    const off = rasterizeNoise(air, 'day', false, false);
    const on = rasterizeNoise(air, 'day', true, false);
    const [cx, cz] = cellCenter(2, 2, 5, 5);
    const [bx, bz] = cellCenter(0, 0, 5, 5);
    const center = pixel(on, B, cx, cz);
    const corner = pixel(on, B, bx, bz);
    // base at 45 dB is teal [43,168,158]; interior blend 0.25, border blend 0.65 toward #7c5ce6 [124,92,230]
    expect(center.r).toBe(Math.round(43 + (124 - 43) * 0.25));
    expect(center.g).toBe(Math.round(168 + (92 - 168) * 0.25));
    expect(center.b).toBe(Math.round(158 + (230 - 158) * 0.25));
    expect(corner.r).toBe(Math.round(43 + (124 - 43) * 0.65));
    expect(pixel(off, B, cx, cz).r).toBe(43);
    const quiet = noiseFixture({ ...base, flags: Array(25).fill(2) });
    const qOn = rasterizeNoise(quiet, 'day', false, true);
    const qc = pixel(qOn, B, cx, cz);
    expect(qc.r).toBe(Math.round(43 + (52 - 43) * 0.22));
    expect(qc.g).toBe(Math.round(168 + (199 - 168) * 0.22));
    expect(qc.b).toBe(Math.round(158 + (133 - 158) * 0.22));
    // an overlay without base dB still renders translucent zone colour
    const zoneOnly = noiseFixture({
      ...G5,
      day: Array(25).fill(0),
      night: Array(25).fill(0),
      flags: Array(25).fill(1),
    });
    const z = pixel(rasterizeNoise(zoneOnly, 'day', true, false), B, cx, cz);
    expect(z.a).toBe(Math.round(0.68 * (0.55 + 0.45 * 0.25) * 255));
    expect(z.r).toBe(124);
  });

  it('cuts out water with the feathered mask', () => {
    const d = noiseFixture({
      day: Array(16).fill(60),
      night: Array(16).fill(55),
      water: waterMask(B, 'north'),
    });
    const rgba = rasterizeNoise(d, 'day', false, false);
    expect(pixel(rgba, B, 250, 250).a).toBe(0);
    expect(pixel(rgba, B, 250, 750).a).toBeGreaterThan(100);
  });

  it('builds comfort arrays on target bounds ignoring overlays', () => {
    const day = Array(16).fill(0);
    const night = Array(16).fill(0);
    day[0] = 75; // NW corner: day + night both max -> 0 comfort
    night[0] = 65;
    day[3] = 45; // NE corner: both min -> 1 comfort
    night[3] = 40;
    day[12] = 60; // SW corner: day only -> 0.5
    day[15] = 50; // SE corner: day + night -> 1 - 0.5*(1/6 + 1/25)
    night[15] = 41;
    const d = noiseFixture({ day, night, flags: Array(16).fill(3) });
    const c = rasterizeNoiseComfort(d);
    const at = (col: number, row: number, b: Bounds = B, arr: Float32Array = c) => {
      const [x, z] = cellCenter(col, row, 4, 4);
      const [px, py] = worldToPixel(b, x, z);
      return arr[py * HEATMAP_SIZE + px];
    };
    expect(at(0, 0)).toBeCloseTo(0);
    expect(at(3, 0)).toBeCloseTo(1);
    expect(at(0, 3)).toBeCloseTo(0.5);
    expect(at(3, 3)).toBeCloseTo(1 - 0.5 * (1 / 6 + 1 / 25));
    expect(at(1, 1)).toBeNaN();
    expect(at(2, 1)).toBeNaN();
    const wide: Bounds = [-800, -800, 2400, 2400];
    const wc = rasterizeNoiseComfort(d, wide);
    expect(at(3, 0, wide, wc)).toBeCloseTo(1);
    expect(at(0, 0, wide, wc)).toBeCloseTo(0);
    expect(wc[0]).toBeNaN();
  });

  it('picks cells with snapped centres, flags and null outside coverage', () => {
    const day = Array(16).fill(0);
    day[0] = 45;
    day[15] = 60;
    const flags = Array(16).fill(0);
    flags[0] = 1;
    flags[12] = 2;
    const night = Array(16).fill(0);
    night[0] = 40;
    const d = noiseFixture({ day, night, flags });
    const p = pickNoise(d, 210, 190);
    expect(p).toMatchObject({ cellIdx: 0, x: 125, z: 125, day: 45, night: 40, airport: true, quiet: false });
    const q = pickNoise(d, 900, 900);
    expect(q).toMatchObject({ cellIdx: 15, day: 60, night: 0, airport: false, quiet: false });
    const sw = pickNoise(d, 100, 900);
    expect(sw).toMatchObject({ cellIdx: 12, day: 0, night: 0, quiet: true, airport: false });
    expect(pickNoise(d, -50, 100)).toBeNull();
    expect(pickNoise(d, 600, 600)).toBeNull(); // empty cell
  });

  it('rejects malformed noise payloads', () => {
    expect(validNoiseData(NOISE)).toBe(true);
    const clone = () => JSON.parse(JSON.stringify(NOISE));
    const bad: any[] = [];
    const v2 = clone();
    v2.v = 2;
    bad.push(v2);
    const shortDay = clone();
    shortDay.day.pop();
    bad.push(shortDay);
    const negative = clone();
    negative.night[0] = -1;
    bad.push(negative);
    const floatFlag = clone();
    floatFlag.flags[0] = 1.5;
    bad.push(floatFlag);
    const missingFlags = clone();
    delete missingFlags.flags;
    bad.push(missingFlags);
    const badBounds = clone();
    badBounds.bounds = [0, 0, 0, 10];
    bad.push(badBounds);
    const zeroCols = clone();
    zeroCols.cols = 0;
    bad.push(zeroCols);
    const badWater = clone();
    badWater.water = { v: 1, box: [0, 0, 0, 0], size: 512, runs: [] };
    bad.push(badWater);
    const badPeriod = clone();
    badPeriod.period = 5;
    bad.push(badPeriod);
    for (const p of bad) expect(validNoiseData(p)).toBe(false);
    expect(validNoiseData(null)).toBe(false);
    expect(validNoiseData({})).toBe(false);
  });
});

describe('prices-math', () => {
  it('computes log and vs-median normalizations and deltas', () => {
    const d = priceFixture();
    expect(normalizePriceLog(1000, d)).toBe(0);
    expect(normalizePriceLog(16000, d)).toBe(1);
    expect(normalizePriceLog(4000, d)).toBeCloseTo(0.5);
    expect(normalizePriceLog(500, d)).toBe(0);
    expect(normalizePriceLog(100000, d)).toBe(1);
    expect(normalizePriceLog(0, d)).toBe(0);
    expect(normalizePriceLog(4000, { p05: 100, p98: 100 })).toBe(0.5);
    expect(normalizePriceVsMedian(4000, d)).toBe(0.5);
    expect(normalizePriceVsMedian(8000, d)).toBe(1);
    expect(normalizePriceVsMedian(2000, d)).toBe(0);
    expect(normalizePriceVsMedian(16000, d)).toBe(1);
    expect(normalizePriceVsMedian(0, d)).toBe(0.5);
    expect(priceDeltaPct(8000, 4000)).toBeCloseTo(100);
    expect(priceDeltaPct(2000, 4000)).toBeCloseTo(-50);
    expect(Number.isNaN(priceDeltaPct(0, 4000))).toBe(true);
  });

  it('formats price deltas with the sign taken from the rounded value', () => {
    expect(priceDeltaLabel(0.39)).toBe('0%');
    expect(priceDeltaLabel(-0.39)).toBe('0%');
    expect(priceDeltaLabel(0)).toBe('0%');
    expect(priceDeltaLabel(0.5)).toBe('+1%');
    expect(priceDeltaLabel(-0.5)).toBe('0%');
    expect(priceDeltaLabel(-0.6)).toBe('−1%');
    expect(priceDeltaLabel(3.6)).toBe('+4%');
    expect(priceDeltaLabel(-3.6)).toBe('−4%');
    expect(priceDeltaLabel(100)).toBe('+100%');
    expect(priceDeltaLabel(-50)).toBe('−50%');
    expect(priceDeltaLabel(Number.NaN)).toBe('—');
    // baked Prague cell at +0.39% above p50 must not render "+0%"
    expect(priceDeltaLabel(priceDeltaPct(7750, 7720))).toBe('0%');
  });

  it('rasterizes both price metrics north-up with water cutout and zero-ignoring edges', () => {
    expect(PRICE_RAMP).toEqual(['#2c9e8f', '#6eb878', '#e5b84b', '#d96b38']);
    // row 0 = north: (0,0) NW 1000, (3,0) NE 16000, (1,2) row2 col1 4000; rest unvalued
    const price = Array(16).fill(0);
    price[0] = 1000;
    price[3] = 16000;
    price[9] = 4000;
    const d = priceFixture({ price });
    const log = rasterizePrices(d, 'log');
    const [lx, lz] = cellCenter(0, 0, 4, 4);
    const [hx, hz] = cellCenter(3, 0, 4, 4);
    const [mx, mz] = cellCenter(1, 2, 4, 4);
    const [ux, uz] = cellCenter(2, 1, 4, 4);
    const nw = pixel(log, B, lx, lz);
    expect(nw.a).toBe(Math.round(0.68 * 255));
    expect([nw.r, nw.g, nw.b]).toEqual([44, 158, 143]); // t = 0
    const ne = pixel(log, B, hx, hz);
    expect([ne.r, ne.g, ne.b]).toEqual([217, 107, 56]); // t = 1
    expect(pixel(log, B, ux, uz).a).toBe(0);
    const mid = pixel(log, B, mx, mz);
    expect([mid.r, mid.g, mid.b]).toEqual(sampleRamp(parseHexRamp(PRICE_RAMP), 0.5));
    // boundary next to an unvalued cell must not pull the value toward zero
    const edge = pixel(log, B, 500, mz);
    expect(edge.a).toBeGreaterThan(150);
    expect([edge.r, edge.g, edge.b]).toEqual([mid.r, mid.g, mid.b]);
    const vs = rasterizePrices(d, 'vsMedian');
    expect([pixel(vs, B, lx, lz).r, pixel(vs, B, lx, lz).g, pixel(vs, B, lx, lz).b]).toEqual([nw.r, nw.g, nw.b]);
    const vmid = pixel(vs, B, mx, mz);
    expect([vmid.r, vmid.g, vmid.b]).toEqual([mid.r, mid.g, mid.b]); // p50 -> t=0.5 in both scales
    expect(pixel(vs, B, hx, hz).r).toBe(217);
  });

  it('cuts out water and builds affordability comfort (1 - log norm, NaN unvalued)', () => {
    const water = priceFixture({
      price: Array(16).fill(4000),
      water: waterMask(B, 'north'),
    });
    const rgba = rasterizePrices(water, 'log');
    expect(pixel(rgba, B, 250, 250).a).toBe(0);
    expect(pixel(rgba, B, 250, 750).a).toBeGreaterThan(100);
    const price = Array(16).fill(0);
    price[0] = 1000;
    price[3] = 16000;
    price[9] = 4000;
    const c = rasterizePriceComfort(priceFixture({ price }));
    const at = (col: number, row: number, b: Bounds = B, arr: Float32Array = c) => {
      const [x, z] = cellCenter(col, row, 4, 4);
      const [px, py] = worldToPixel(b, x, z);
      return arr[py * HEATMAP_SIZE + px];
    };
    expect(at(0, 0)).toBeCloseTo(1);
    expect(at(3, 0)).toBeCloseTo(0);
    expect(at(1, 2)).toBeCloseTo(0.5);
    expect(at(2, 1)).toBeNaN();
    const wide: Bounds = [-800, -800, 2400, 2400];
    const uniform = rasterizePriceComfort(priceFixture({ price: Array(16).fill(4000) }), wide);
    const [ux, uz] = cellCenter(1, 2, 4, 4);
    const [px, py] = worldToPixel(wide, ux, uz);
    expect(uniform[py * HEATMAP_SIZE + px]).toBeCloseTo(0.5);
    expect(uniform[0]).toBeNaN();
  });

  it('picks valued cells only and rejects outside/unvalued points', () => {
    const price = Array(16).fill(0);
    price[0] = 1000;
    price[9] = 4000;
    const d = priceFixture({ price });
    const hit = pickPrice(d, 200, 100);
    expect(hit).toMatchObject({ cellIdx: 0, x: 125, z: 125, price: 1000 });
    const mid = pickPrice(d, 300, 700);
    expect(mid).toMatchObject({ cellIdx: 9, price: 4000 });
    expect(pickPrice(d, 600, 400)).toBeNull();
    expect(pickPrice(d, -10, 500)).toBeNull();
    expect(pickPrice(d, 2000, 500)).toBeNull();
  });

  it('rejects malformed price payloads', () => {
    expect(validPriceData(PRICES)).toBe(true);
    const clone = () => JSON.parse(JSON.stringify(PRICES));
    const bad: any[] = [];
    const v2 = clone();
    v2.v = 0;
    bad.push(v2);
    const badPct = clone();
    badPct.p50 = badPct.p90 + 1;
    bad.push(badPct);
    const zeroPct = clone();
    zeroPct.p05 = 0;
    bad.push(zeroPct);
    const shortPrice = clone();
    shortPrice.price.pop();
    bad.push(shortPrice);
    const neg = clone();
    neg.price[0] = -5;
    bad.push(neg);
    const badCur = clone();
    badCur.currency = '';
    bad.push(badCur);
    const badYear = clone();
    badYear.year = 0;
    bad.push(badYear);
    const badWater = clone();
    badWater.water = { v: 1, box: [0, 0, 1, 1], size: 2, runs: [] };
    bad.push(badWater);
    for (const p of bad) expect(validPriceData(p)).toBe(false);
    expect(validPriceData(null)).toBe(false);
  });
});

describe('crime field & livability-math', () => {
  it('rasterizeCrimeField gives safe covered cells 0 and uncovered cells NaN', () => {
    const safe = crimeCell(-400, 0, { 0: 3 }); // only minor offenses (index 0 excluded from serious)
    const hot = crimeCell(400, 0, { 6: 40, 2: 10 });
    const d = crimeFixture([safe, hot]);
    const field = rasterizeCrimeField(d, presetMask('serious'), 'perCapita');
    const at = (x: number, z: number, b: Bounds = d.bounds, arr: Float32Array = field) => {
      const [px, py] = worldToPixel(b, x, z);
      return arr[py * HEATMAP_SIZE + px];
    };
    expect(at(-400, 0)).toBe(0);
    expect(at(400, 0)).toBeGreaterThan(0);
    expect(at(400, 0)).toBeLessThanOrEqual(1);
    expect(at(0, 900)).toBeNaN();
    const wide: Bounds = [-1800, -1800, 1800, 1800];
    const wf = rasterizeCrimeField(d, presetMask('serious'), 'perCapita', wide);
    expect(at(-400, 0, wide, wf)).toBe(0);
    expect(at(400, 0, wide, wf)).toBeGreaterThan(0);
    expect(wf[0]).toBeNaN();
    // all-zero serious totals still cover cells with 0 (safe = 1.0 comfort)
    const allSafe = crimeFixture([crimeCell(-400, 0, { 0: 1 }), crimeCell(400, 0, { 0: 1 })]);
    const f2 = rasterizeCrimeField(allSafe, presetMask('serious'), 'perCapita');
    expect(at(-400, 0, allSafe.bounds, f2)).toBe(0);
    // reusable output buffer
    const out = new Float32Array(FULL).fill(9);
    expect(rasterizeCrimeField(d, presetMask('serious'), 'perCapita', d.bounds, out)).toBe(out);
    expect(out[0]).toBeNaN();
    // original rasterizer stays untouched
    expect(rasterizeHeatmap(d, presetMask('serious'), 'perCapita').length).toBe(FULL * 4);
  });

  it('livabilityBounds unions available bounds and requires at least two layers', () => {
    expect(livabilityBounds([])).toBeNull();
    expect(livabilityBounds([[0, 0, 10, 10]])).toBeNull();
    expect(livabilityBounds([[0, 0, 10, 10], null])).toBeNull();
    expect(
      livabilityBounds([
        [0, 0, 10, 10],
        [-5, 2, 8, 20],
      ]),
    ).toEqual([-5, 0, 10, 20]);
    expect(livabilityBounds([null, [0, 0, 5, 5], undefined, [10, 10, 20, 30]])).toEqual([0, 0, 20, 30]);
  });

  it('defines the three weight presets and detects them', () => {
    expect(LIVABILITY_PRESETS.balanced).toEqual({ safety: 35, quiet: 35, affordability: 30 });
    expect(LIVABILITY_PRESETS['quiet-safe']).toEqual({ safety: 45, quiet: 45, affordability: 10 });
    expect(LIVABILITY_PRESETS.value).toEqual({ safety: 25, quiet: 25, affordability: 50 });
    expect(DEFAULT_LIVABILITY_WEIGHTS).toEqual({ safety: 35, quiet: 35, affordability: 30 });
    expect(detectLivabilityPreset({ safety: 35, quiet: 35, affordability: 30 })).toBe('balanced');
    expect(detectLivabilityPreset({ safety: 45, quiet: 45, affordability: 10 })).toBe('quiet-safe');
    expect(detectLivabilityPreset({ safety: 25, quiet: 25, affordability: 50 })).toBe('value');
    expect(detectLivabilityPreset({ safety: 40, quiet: 40, affordability: 20 })).toBe('custom');
  });

  it('renormalizes weights over present factors', () => {
    const w = { safety: 30, quiet: 10, affordability: 60 };
    expect(normalizedWeights(w, { safety: true, quiet: true, affordability: true })).toEqual({
      safety: 0.3,
      quiet: 0.1,
      affordability: 0.6,
    });
    const two = normalizedWeights(w, { safety: true, quiet: true, affordability: false });
    expect(two.safety).toBeCloseTo(0.75);
    expect(two.quiet).toBeCloseTo(0.25);
    expect(two.affordability).toBe(0);
    expect(normalizedWeights({ safety: 0, quiet: 0, affordability: 0 }, { safety: true, quiet: true })).toEqual({
      safety: 0,
      quiet: 0,
      affordability: 0,
    });
  });

  it('blends per-pixel with dynamic renormalization and all-zero transparency', () => {
    expect(LIVABILITY_RAMP).toEqual(['#c95248', '#e5a94c', '#7bc47f', '#26a68d']);
    const safety = new Float32Array(FULL).fill(0.2);
    const quiet = new Float32Array(FULL).fill(0.8);
    const affordability = new Float32Array(FULL).fill(0.5);
    const cache: LivabilityCache = { bounds: B, safety, quiet, affordability };
    const weights = { safety: 30, quiet: 10, affordability: 60 };
    const rgb = parseHexRamp(LIVABILITY_RAMP);
    const out = blendLivability(cache, weights);
    const got = pixel(out, B, 500, 500);
    // t = (30*.2 + 10*.8 + 60*.5) / 100 = 0.44
    expect([got.r, got.g, got.b]).toEqual(sampleRamp(rgb, 0.44));
    expect(got.a).toBe(Math.round(0.68 * 255));
    // missing affordability renormalizes over safety+quiet: t = (6 + 8) / 40 = 0.35
    const two = blendLivability({ bounds: B, safety, quiet, affordability: null }, weights);
    expect(pixel(two, B, 500, 500)).toMatchObject({
      r: sampleRamp(rgb, 0.35)[0],
      g: sampleRamp(rgb, 0.35)[1],
      b: sampleRamp(rgb, 0.35)[2],
    });
    const one = blendLivability({ bounds: B, safety: null, quiet: null, affordability }, weights);
    expect(pixel(one, B, 500, 500).b).toBe(sampleRamp(rgb, 0.5)[2]);
    // all-zero weights leave the texture fully transparent
    const zero = blendLivability(cache, { safety: 0, quiet: 0, affordability: 0 });
    expect(Array.from(zero).every((v) => v === 0)).toBe(true);
    // reusable buffer is cleared between blends (stale pixels dropped)
    const buf = new Uint8Array(FULL * 4).fill(255);
    blendLivability(cache, weights, buf);
    blendLivability(cache, { safety: 0, quiet: 0, affordability: 0 }, buf);
    expect(buf.every((v) => v === 0)).toBe(true);
  });

  it('feathers livability output over the Vltava water mask', () => {
    const cache: LivabilityCache = {
      bounds: B,
      water: waterMask(B, 'north'),
      safety: new Float32Array(FULL).fill(1),
      quiet: null,
      affordability: null,
    };
    const rgba = blendLivability(cache, { safety: 1, quiet: 0, affordability: 0 });
    expect(pixel(rgba, B, 250, 250).a).toBe(0);
    const south = pixel(rgba, B, 250, 750);
    expect(south.a).toBe(Math.round(0.68 * 255));
    expect([south.r, south.g, south.b]).toEqual([38, 166, 141]);
  });

  it('builds a two-layer cache (crime + noise) with safe cells scoring 1.0 comfort', () => {
    const safe = crimeCell(-400, 0, { 0: 2 });
    const hot = crimeCell(400, 0, { 6: 40 });
    const crime = crimeFixture([safe, hot]);
    const noise = noiseFixture({
      bounds: [-1000, -1000, 1000, 1000],
      cols: 2,
      rows: 2,
      cellM: 1000,
      day: [45, 45, 45, 45],
      night: [40, 40, 40, 40],
      flags: [0, 0, 0, 0],
    });
    const bounds = livabilityBounds([crime.bounds, noise.bounds]);
    expect(bounds).toEqual([-1000, -1000, 1000, 1000]);
    const cache = buildLivabilityCache(crime, noise, null, bounds!);
    expect(cache.safety).not.toBeNull();
    expect(cache.quiet).not.toBeNull();
    expect(cache.affordability).toBeNull();
    const idx = (x: number, z: number) => {
      const [px, py] = worldToPixel(bounds!, x, z);
      return py * HEATMAP_SIZE + px;
    };
    expect(cache.safety![idx(-400, 0)]).toBeCloseTo(1);
    expect(cache.safety![idx(400, 0)]).toBeLessThan(1);
    expect(cache.safety![idx(400, 0)]).toBeGreaterThan(0);
    expect(cache.quiet![idx(0, 0)]).toBeCloseTo(1);
    const rgba = blendLivability(cache, DEFAULT_LIVABILITY_WEIGHTS);
    expect(pixel(rgba, bounds!, -400, 0).a).toBeGreaterThan(100);
    expect(pixel(rgba, bounds!, 400, 0).a).toBeGreaterThan(100);
  });

  it('pickLivabilityPoint reads 0-100 scores from cache and renormalizes overall', () => {
    const safety = new Float32Array(FULL).fill(0.2);
    const quiet = new Float32Array(FULL).fill(0.8);
    const affordability = new Float32Array(FULL).fill(0.5);
    const cache: LivabilityCache = { bounds: B, safety, quiet, affordability };
    const pt = pickLivabilityPoint(cache, { safety: 30, quiet: 10, affordability: 60 }, 500, 500);
    expect(pt).toMatchObject({ x: 500, z: 500 });
    expect(pt?.safety).toBeCloseTo(20, 5);
    expect(pt?.quiet).toBeCloseTo(80, 5);
    expect(pt?.affordability).toBeCloseTo(50, 5);
    expect(pt?.score).toBeCloseTo(44);
    const two = pickLivabilityPoint(
      { ...cache, affordability: null },
      { safety: 30, quiet: 10, affordability: 60 },
      500,
      500,
    );
    expect(two).toMatchObject({ affordability: null });
    expect(two?.score).toBeCloseTo(35);
    const zero = pickLivabilityPoint(cache, { safety: 0, quiet: 0, affordability: 0 }, 500, 500);
    expect(zero?.score).toBeNull();
    expect(pickLivabilityPoint(cache, { safety: 1, quiet: 1, affordability: 1 }, -50, 500)).toBeNull();
    const nan = new Float32Array(FULL).fill(Number.NaN);
    const empty = pickLivabilityPoint(
      { bounds: B, safety: nan, quiet: nan.slice(), affordability: null },
      { safety: 1, quiet: 1, affordability: 1 },
      500,
      500,
    );
    expect(empty?.score).toBeNull();
  });
});

describe('baked Prague heatmap datasets', () => {
  it('noise/data.json satisfies the v1 contract with airport zones, quiet areas and water mask', () => {
    expect(validNoiseData(NOISE)).toBe(true);
    expect(NOISE.v).toBe(1);
    expect(NOISE.cellM).toBe(200);
    expect(NOISE.source).toBe('IPR Praha');
    expect(NOISE.period).toBe('2011 (ZÚR)');
    expect(NOISE.cols).toBeGreaterThan(100);
    expect(NOISE.rows).toBeGreaterThan(100);
    expect(NOISE.day).toHaveLength(NOISE.cols * NOISE.rows);
    expect(NOISE.night).toHaveLength(NOISE.cols * NOISE.rows);
    expect(NOISE.flags).toHaveLength(NOISE.cols * NOISE.rows);
    expect(NOISE.water?.v).toBe(1);
    expect(NOISE.water?.size).toBe(512);
    expect(NOISE.water?.runs.length).toBeGreaterThan(100);
    expect(NOISE.day.filter((v) => v > 0).length).toBeGreaterThan(5000);
    expect(NOISE.night.filter((v) => v > 0).length).toBeGreaterThan(5000);
    expect(Math.max(...NOISE.day)).toBeGreaterThan(70);
    expect(Math.max(...NOISE.day)).toBeLessThanOrEqual(95);
    expect(Math.min(...NOISE.day)).toBeGreaterThanOrEqual(0);
    expect(NOISE.flags.some((f) => f & 1)).toBe(true);
    expect(NOISE.flags.some((f) => f & 2)).toBe(true);
    // Ruzyně airport noise zone (local metres near Václav Havel Airport) carries the airport flag and dB
    const airport = pickNoise(NOISE, -12700, -2900);
    expect(airport).not.toBeNull();
    expect(airport?.airport).toBe(true);
    expect((airport?.day ?? 0) > 0 || (airport?.night ?? 0) > 0).toBe(true);
    // Letná (road/rail corridor) is louder than the quiet Old Town cell
    const letna = pickNoise(NOISE, -700, -2700);
    expect(letna?.day ?? 0).toBeGreaterThan(55);
    // quiet-area cells can be picked by snapped centre
    const idx = NOISE.flags.findIndex((f) => f & 2);
    expect(idx).toBeGreaterThanOrEqual(0);
    const col = idx % NOISE.cols,
      row = Math.floor(idx / NOISE.cols);
    const cw = (NOISE.bounds[2] - NOISE.bounds[0]) / NOISE.cols,
      ch = (NOISE.bounds[3] - NOISE.bounds[1]) / NOISE.rows;
    const quietPick = pickNoise(NOISE, NOISE.bounds[0] + (col + 0.5) * cw, NOISE.bounds[1] + (row + 0.5) * ch);
    expect(quietPick?.quiet).toBe(true);
  });

  it('prices/data.json satisfies the v1 contract with ordered percentiles and a centre/suburb gradient', () => {
    expect(validPriceData(PRICES)).toBe(true);
    expect(PRICES.v).toBe(1);
    expect(PRICES.cellM).toBe(200);
    expect(PRICES.year).toBe(2021);
    expect(PRICES.currency).toBe('CZK');
    expect(PRICES.source).toContain('IPR Praha');
    expect(PRICES.p05).toBeGreaterThan(0);
    expect(PRICES.p05).toBeLessThan(PRICES.p10);
    expect(PRICES.p10).toBeLessThan(PRICES.p50);
    expect(PRICES.p50).toBeLessThan(PRICES.p90);
    expect(PRICES.p90).toBeLessThan(PRICES.p98);
    expect(PRICES.price).toHaveLength(PRICES.cols * PRICES.rows);
    expect(PRICES.water?.size).toBe(512);
    expect(PRICES.water?.runs.length).toBeGreaterThan(100);
    expect(PRICES.price.filter((v) => v > 0).length).toBeGreaterThan(2000);
    expect(PRICES.price.filter((v) => v === 0).length).toBeGreaterThan(1000);
    const oldTown = pickPrice(PRICES, -1200, -1300);
    expect(oldTown).not.toBeNull();
    expect(oldTown!.price).toBeGreaterThan(PRICES.p90);
    const outer = pickPrice(PRICES, -9000, -1000);
    expect(outer).not.toBeNull();
    expect(outer!.price).toBeLessThan(PRICES.p50);
    expect(priceDeltaPct(oldTown!.price, PRICES.p50)).toBeGreaterThan(100);
  });

  it('rasterizes the baked datasets without NaN bytes and with water cutouts', () => {
    const noise = rasterizeNoise(NOISE, 'day', true, true);
    expect(Array.from(noise).every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    const prices = rasterizePrices(PRICES, 'log');
    expect(Array.from(prices).every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    // Vltava at Charles Bridge (~ -1811, -779) is cut out by the baked water mask
    expect(pixel(noise, NOISE.bounds, -1811, -779).a).toBeLessThan(pixel(noise, NOISE.bounds, -700, -2700).a);
    const bounds = livabilityBounds([CRIME.bounds, NOISE.bounds, PRICES.bounds]);
    expect(bounds).not.toBeNull();
    const cache = buildLivabilityCache(CRIME, NOISE, PRICES, bounds!);
    expect(cache.safety && cache.quiet && cache.affordability).toBeTruthy();
    const liv = blendLivability(cache, DEFAULT_LIVABILITY_WEIGHTS);
    expect(Array.from(liv).every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    let painted = 0;
    for (let i = 3; i < liv.length; i += 4) if (liv[i] > 0) painted++;
    expect(painted).toBeGreaterThan(10000);
  });
});

describe('HeatmapManager', () => {
  function resetLayers() {
    for (const id of HEATMAP_LAYER_IDS) layer(id).on = false;
  }
  function mockFetch(handler: (url: string) => Promise<any>) {
    const orig = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      calls.push(url);
      return await handler(url);
    }) as any;
    return {
      calls,
      restore: () => {
        globalThis.fetch = orig;
      },
    };
  }
  const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as any;
  const fail = (status: number) => ({ ok: false, status, json: async () => ({}) }) as any;

  it('does zero work until enabled, lazily fetches once and dedupes concurrent syncs', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const mf = mockFetch(async () => {
      await gate;
      return ok(CRIME);
    });
    const m = new HeatmapManager(scene, () => 0);
    try {
      expect(mf.calls).toEqual([]);
      expect(m.surfaceAllocated).toBe(false);
      expect(m.shown).toBe(false);
      layer('crime-heatmap').on = true;
      const p1 = m.sync();
      const p2 = m.sync();
      expect(mf.calls).toEqual(['/city/crime/data.json']);
      expect(m.surfaceAllocated).toBe(false);
      expect(m.shown).toBe(false);
      release();
      await Promise.all([p1, p2]);
      expect(m.shown).toBe(true);
      expect(m.active).toBe('crime-heatmap');
      expect(m.surfaceAllocated).toBe(true);
      expect(m.crimeData?.cells.length).toBe(CRIME.cells.length);
      await m.sync();
      expect(mf.calls).toHaveLength(1);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });

  it('never renders a stale layer when toggled off or switched mid-fetch', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const gates: Record<string, () => void> = {};
    const mf = mockFetch(
      (url) =>
        new Promise((res) => {
          gates[url] = () => res(ok(url.includes('noise') ? NOISE : url.includes('price') ? PRICES : CRIME));
        }),
    );
    const m = new HeatmapManager(scene, () => 0);
    try {
      layer('crime-heatmap').on = true;
      const p1 = m.sync();
      layer('crime-heatmap').on = false;
      await m.sync(); // token bumped; hides immediately
      gates['/city/crime/data.json']();
      await p1;
      expect(m.shown).toBe(false);
      expect(m.active).toBeNull();
      expect(m.surfaceAllocated).toBe(false);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
    // switching noise -> price while both are in flight: the latest layer wins, stale fetch is ignored
    const gates2: Record<string, () => void> = {};
    const mf2 = mockFetch(
      (url) =>
        new Promise((res) => {
          gates2[url] = () => res(ok(url.includes('noise') ? NOISE : PRICES));
        }),
    );
    const m2 = new HeatmapManager(scene, () => 0);
    try {
      layer('noise-heatmap').on = true;
      const pNoise = m2.sync();
      layer('noise-heatmap').on = false;
      layer('price-heatmap').on = true;
      const pPrice = m2.sync();
      gates2['/city/noise/data.json']();
      await pNoise;
      expect(m2.shown).toBe(false);
      expect(m2.active).toBeNull();
      gates2['/city/prices/data.json']();
      await pPrice;
      expect(m2.shown).toBe(true);
      expect(m2.active).toBe('price-heatmap');
      expect(m2.noiseData).not.toBeNull(); // cached for reuse, but never drawn
      // highlight + turn off clears everything synchronously
      const pk = m2.pick(-1200, -1300);
      expect(pk?.layer).toBe('price-heatmap');
      m2.highlight(pk);
      m2.toggle('price-heatmap', false);
      await m2.sync();
      expect(m2.shown).toBe(false);
      expect(m2.active).toBeNull();
      expect(layer('price-heatmap').on).toBe(false);
    } finally {
      m2.dispose();
      resetLayers();
      mf2.restore();
    }
  });

  it('enforces mutual exclusion, deterministic priority and livability >= 2 datasets', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const mf = mockFetch(async (url) => ok(url.includes('crime') ? CRIME : url.includes('noise') ? NOISE : PRICES));
    const m = new HeatmapManager(scene, () => 0);
    try {
      for (const id of HEATMAP_LAYER_IDS) layer(id).on = true;
      await m.sync();
      expect(m.shown).toBe(true);
      expect(m.active).toBe('livability-heatmap');
      expect(layer('livability-heatmap').on).toBe(true);
      for (const id of ['crime-heatmap', 'noise-heatmap', 'price-heatmap'] as const) expect(layer(id).on).toBe(false);
      expect(new Set(mf.calls)).toEqual(
        new Set(['/city/crime/data.json', '/city/noise/data.json', '/city/prices/data.json']),
      );
      m.toggle('noise-heatmap', true);
      await m.sync();
      expect(m.active).toBe('noise-heatmap');
      expect(layer('noise-heatmap').on).toBe(true);
      expect(layer('livability-heatmap').on).toBe(false);
      const pk = m.pick(-12700, -2900);
      expect(pk?.layer).toBe('noise-heatmap');
      if (pk?.layer === 'noise-heatmap') expect(pk.airport).toBe(true);
      m.highlight(pk);
      const before = mf.calls.length;
      m.setNoiseMode('night');
      m.setNoiseAirport(false);
      m.setNoiseQuiet(false);
      expect(mf.calls.length).toBe(before);
      m.toggle('price-heatmap', true);
      await m.sync();
      expect(m.active).toBe('price-heatmap');
      const pp = m.pick(-1200, -1300);
      expect(pp?.layer).toBe('price-heatmap');
      if (pp?.layer === 'price-heatmap') expect(pp.price).toBeGreaterThan(0);
      m.setPriceMetric('vsMedian');
      expect(mf.calls.length).toBe(before);
      m.toggle('livability-heatmap', true);
      await m.sync();
      expect(m.active).toBe('livability-heatmap');
      expect(m.isUnavailable('livability-heatmap')).toBe(false);
      expect(m.livabilityAvailable).toEqual({ safety: true, quiet: true, affordability: true });
      const lv = m.pick(-1200, -1300);
      expect(lv?.layer).toBe('livability-heatmap');
      if (lv?.layer === 'livability-heatmap') {
        expect(lv.score).not.toBeNull();
        expect(lv.safety).not.toBeNull();
        expect(lv.quiet).not.toBeNull();
        expect(lv.affordability).not.toBeNull();
      }
      expect(mf.calls.length).toBe(before);
      const prev = m.pick(-1200, -1300);
      m.setLivabilityWeights({ safety: 100, quiet: 0, affordability: 0 });
      const next = m.pick(-1200, -1300);
      expect(next?.layer).toBe('livability-heatmap');
      if (prev?.layer === 'livability-heatmap' && next?.layer === 'livability-heatmap')
        expect(next.score).not.toBeCloseTo(prev.score!, 1);
      expect(mf.calls.length).toBe(before);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });

  it('fails silently on missing or malformed data and when livability has fewer than two datasets', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const mf = mockFetch(async (url) => {
      if (url.includes('price')) return ok(PRICES);
      if (url.includes('noise')) return ok({ v: 1 });
      return fail(404);
    });
    const m = new HeatmapManager(scene, () => 0);
    try {
      layer('price-heatmap').on = true;
      await m.sync();
      expect(m.shown).toBe(true);
      m.toggle('noise-heatmap', true);
      await m.sync();
      expect(m.shown).toBe(false);
      expect(m.isUnavailable('noise-heatmap')).toBe(true);
      expect(layer('noise-heatmap').on).toBe(false);
      m.toggle('livability-heatmap', true);
      await m.sync();
      expect(m.shown).toBe(false);
      expect(m.isUnavailable('livability-heatmap')).toBe(true);
      expect(layer('livability-heatmap').on).toBe(false);
      expect(m.isUnavailable('crime-heatmap')).toBe(true);
      expect(m.isUnavailable('price-heatmap')).toBe(false);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
    // livability renders with exactly two available datasets and disables the missing factor's slider state
    const mf2 = mockFetch(async (url) => {
      if (url.includes('price')) return fail(404);
      return ok(url.includes('crime') ? CRIME : NOISE);
    });
    const m2 = new HeatmapManager(scene, () => 0);
    try {
      m2.toggle('livability-heatmap', true);
      await m2.sync();
      expect(m2.shown).toBe(true);
      expect(m2.active).toBe('livability-heatmap');
      expect(m2.isUnavailable('livability-heatmap')).toBe(false);
      expect(m2.livabilityAvailable).toEqual({ safety: true, quiet: true, affordability: false });
      expect(m2.isUnavailable('price-heatmap')).toBe(true);
    } finally {
      m2.dispose();
      resetLayers();
      mf2.restore();
    }
  });

  it('persists settings and sanitizes malformed stored values', () => {
    resetLayers();
    const store = new Map<string, string>();
    const g = globalThis as any;
    const origDesc = Object.getOwnPropertyDescriptor(g, 'localStorage');
    Object.defineProperty(g, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    try {
      const scene = new THREE.Scene();
      const m = new HeatmapManager(scene, () => 0);
      try {
        m.setNoiseMode('night');
        m.setNoiseAirport(false);
        m.setPriceMetric('vsMedian');
        m.setCrimeMetric('raw');
        m.setLivabilityWeights({ safety: 10, quiet: 20, affordability: 70 });
        expect(JSON.parse(store.get('lb.noise.mode')!)).toBe('night');
        expect(JSON.parse(store.get('lb.noise.airport')!)).toBe(false);
        expect(JSON.parse(store.get('lb.prices.metric')!)).toBe('vsMedian');
        expect(JSON.parse(store.get('lb.crime.metric')!)).toBe('raw');
        expect(JSON.parse(store.get('lb.livability.weights')!)).toEqual({ safety: 10, quiet: 20, affordability: 70 });
        const m2 = new HeatmapManager(scene, () => 0);
        try {
          expect(m2.noiseMode).toBe('night');
          expect(m2.noiseAirport).toBe(false);
          expect(m2.priceMetric).toBe('vsMedian');
          expect(m2.crimeMetric).toBe('raw');
          expect(m2.livabilityWeights).toEqual({ safety: 10, quiet: 20, affordability: 70 });
          expect(m2.livabilityPreset).toBe('custom');
        } finally {
          m2.dispose();
        }
        store.set('lb.livability.weights', JSON.stringify({ safety: 999, quiet: -5, affordability: 'x' }));
        const m3 = new HeatmapManager(scene, () => 0);
        try {
          expect(m3.livabilityWeights).toEqual({ safety: 100, quiet: 0, affordability: 30 });
        } finally {
          m3.dispose();
        }
      } finally {
        m.dispose();
      }
    } finally {
      if (origDesc) Object.defineProperty(g, 'localStorage', origDesc);
      else delete g.localStorage;
      resetLayers();
    }
  });

  it('aborts in-flight fetch on dispose and ignores its resolution', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    let seenSignal: AbortSignal | undefined;
    let release!: () => void;
    const orig = globalThis.fetch;
    globalThis.fetch = (async (_input: any, init?: RequestInit) => {
      seenSignal = init?.signal ?? undefined;
      await new Promise<void>((r) => (release = r));
      return ok(NOISE);
    }) as any;
    const m = new HeatmapManager(scene, () => 0);
    try {
      layer('noise-heatmap').on = true;
      const p = m.sync();
      expect(seenSignal).toBeDefined();
      expect(seenSignal?.aborted).toBe(false);
      m.dispose();
      expect(seenSignal?.aborted).toBe(true);
      release();
      await p;
      expect(m.shown).toBe(false);
      expect(m.active).toBeNull();
      expect(m.noiseData).toBeNull();
    } finally {
      globalThis.fetch = orig;
      resetLayers();
    }
  });

  it('picks crime-heatmap over noise/price when livability is off and returns null pick for all-zero weights', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const mf = mockFetch(async (url) => ok(url.includes('crime') ? CRIME : url.includes('noise') ? NOISE : PRICES));
    const m = new HeatmapManager(scene, () => 0);
    try {
      layer('crime-heatmap').on = true;
      layer('noise-heatmap').on = true;
      layer('price-heatmap').on = true;
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      expect(layer('noise-heatmap').on).toBe(false);
      expect(layer('price-heatmap').on).toBe(false);
      m.toggle('livability-heatmap', true);
      await m.sync();
      m.setLivabilityWeights({ safety: 0, quiet: 0, affordability: 0 });
      expect(m.pick(-1200, -1300)).toBeNull();
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });

  it('does not turn off the active heatmap when toggling an unavailable heatmap on', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const mf = mockFetch(async (url) => (url.includes('noise') ? fail(404) : ok(CRIME)));
    const m = new HeatmapManager(scene, () => 0);
    try {
      m.toggle('crime-heatmap', true);
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      m.toggle('noise-heatmap', true);
      await m.sync();
      expect(m.isUnavailable('noise-heatmap')).toBe(true);
      m.toggle('crime-heatmap', true);
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      // toggling the already-unavailable noise layer should not disable active crime
      m.toggle('noise-heatmap', true);
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      expect(layer('crime-heatmap').on).toBe(true);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });
});

describe('HeatmapManager surface & unavailability guards', () => {
  function resetLayers() {
    for (const id of HEATMAP_LAYER_IDS) layer(id).on = false;
  }
  function mockFetch(handler: (url: string) => Promise<any>) {
    const orig = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      calls.push(url);
      return await handler(url);
    }) as any;
    return {
      calls,
      restore: () => {
        globalThis.fetch = orig;
      },
    };
  }
  const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as any;
  const fail = (status: number) => ({ ok: false, status, json: async () => ({}) }) as any;

  it('derives livability unavailability from two failed bases and guards its toggle', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const mf = mockFetch(async (url) => (url.includes('crime') ? ok(CRIME) : fail(404)));
    const m = new HeatmapManager(scene, () => 0);
    try {
      m.toggle('crime-heatmap', true);
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      m.toggle('noise-heatmap', true);
      await m.sync();
      expect(m.isUnavailable('noise-heatmap')).toBe(true);
      expect(m.isUnavailable('livability-heatmap')).toBe(false);
      m.toggle('crime-heatmap', true);
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      m.toggle('price-heatmap', true);
      await m.sync();
      expect(m.isUnavailable('price-heatmap')).toBe(true);
      expect(m.isUnavailable('livability-heatmap')).toBe(true);
      m.toggle('crime-heatmap', true);
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      // guarding: livability is derived-unavailable, so toggling it must not switch off crime
      m.toggle('livability-heatmap', true);
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      expect(layer('crime-heatmap').on).toBe(true);
      expect(layer('livability-heatmap').on).toBe(false);
      expect(m.shown).toBe(true);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });

  it('sizes the crime class mask to the loaded class count instead of hard-coding 12', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const classes = [...CRIME.classes, 'Extra class A', 'Extra class B'];
    const weights = [...CRIME.weights, 3, 4];
    const row = Array(14).fill(0) as number[];
    row[13] = 2;
    const cells: CrimeCell[] = [[0, 0, 2, 1000, null, ...row]];
    const big: CrimeData = { ...CRIME, classes, weights, cells, bounds: [-500, -500, 500, 500], cellRadiusM: 100 };
    const mf = mockFetch(async () => ok(big));
    const m = new HeatmapManager(scene, () => 0);
    try {
      expect(m.crimeMask).toHaveLength(12);
      m.toggle('crime-heatmap', true);
      await m.sync();
      expect(m.crimeData?.classes.length).toBe(14);
      expect(m.crimeMask).toHaveLength(14);
      expect(m.crimeMask[13]).toBe(false);
      m.toggleCrimeClass(13);
      expect(m.crimeMask).toHaveLength(14);
      expect(m.crimeMask[13]).toBe(true);
      m.setCrimeMask(Array(14).fill(true));
      expect(m.crimeMask).toHaveLength(14);
      expect(m.crimeMask.every(Boolean)).toBe(true);
      m.setCrimePreset('all');
      expect(m.crimeMask).toHaveLength(14);
      expect(m.crimeMask.every(Boolean)).toBe(true);
      expect(m.crimePreset).toBe('all');
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });

  it('emits onChange when a stale background fetch fails and when toggling an unavailable layer', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const gates: Record<string, () => void> = {};
    const mf = mockFetch(
      (url) =>
        new Promise((res) => {
          if (url.includes('price')) gates['price'] = () => res(fail(404));
          else gates['crime'] = () => res(ok(CRIME));
        }),
    );
    const m = new HeatmapManager(scene, () => 0);
    try {
      let changes = 0;
      m.onChange = () => {
        changes++;
      };
      // slow failing price fetch starts, then the visitor switches to crime before it rejects
      m.toggle('price-heatmap', true);
      m.toggle('crime-heatmap', true);
      gates['crime']();
      await m.sync();
      expect(m.active).toBe('crime-heatmap');
      const beforeFailure = changes;
      gates['price']();
      await new Promise((r) => setTimeout(r, 0));
      expect(m.isUnavailable('price-heatmap')).toBe(true);
      expect(changes).toBeGreaterThan(beforeFailure);
      // toggling an already-unavailable layer must notify listeners so the drawer checkbox resyncs
      const beforeToggle = changes;
      m.toggle('price-heatmap', true);
      expect(changes).toBeGreaterThan(beforeToggle);
      expect(m.active).toBe('crime-heatmap');
      expect(layer('crime-heatmap').on).toBe(true);
      expect(layer('price-heatmap').on).toBe(false);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });

  it('drapes the shared surface mesh over layer bounds, reuses texture/ring and hides cleanly', async () => {
    resetLayers();
    const scene = new THREE.Scene();
    const mf = mockFetch(async (url) => ok(url.includes('crime') ? CRIME : url.includes('noise') ? NOISE : PRICES));
    const m = new HeatmapManager(scene, () => 0);
    try {
      const group = scene.children.find((c): c is THREE.Group => (c as THREE.Group).isGroup)!;
      expect(group).toBeTruthy();
      expect(group.visible).toBe(false);
      expect(group.children).toHaveLength(0);
      expect(scene.children.some((c) => (c as THREE.LineLoop).isLineLoop)).toBe(false);

      m.toggle('crime-heatmap', true);
      await m.sync();
      expect(group.visible).toBe(true);
      const meshes = group.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);
      expect(meshes).toHaveLength(1);
      const mesh = meshes[0];
      expect(mesh.renderOrder).toBe(3);
      const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
      expect(pos.count).toBe(257 * 257);
      const checkBounds = (b: Bounds) => {
        let minX = Infinity,
          maxX = -Infinity,
          minZ = Infinity,
          maxZ = -Infinity,
          minY = Infinity,
          maxY = -Infinity,
          minU = Infinity,
          maxU = -Infinity,
          minV = Infinity,
          maxV = -Infinity;
        const pa = pos.array as Float32Array,
          ua = uv.array as Float32Array;
        for (let i = 0; i < pos.count; i++) {
          const x = pa[i * 3],
            y = pa[i * 3 + 1],
            z = pa[i * 3 + 2];
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
          minZ = Math.min(minZ, z);
          maxZ = Math.max(maxZ, z);
          const tu = ua[i * 2],
            tv = ua[i * 2 + 1];
          minU = Math.min(minU, tu);
          maxU = Math.max(maxU, tu);
          minV = Math.min(minV, tv);
          maxV = Math.max(maxV, tv);
        }
        expect(minX).toBeCloseTo(b[0], 3);
        expect(maxX).toBeCloseTo(b[2], 3);
        expect(minZ).toBeCloseTo(b[1], 3);
        expect(maxZ).toBeCloseTo(b[3], 3);
        expect(minY).toBeCloseTo(1, 5);
        expect(maxY).toBeCloseTo(1, 5);
        expect(minU).toBeCloseTo(0, 5);
        expect(maxU).toBeCloseTo(1, 5);
        expect(minV).toBeCloseTo(0, 5);
        expect(maxV).toBeCloseTo(1, 5);
      };
      checkBounds(CRIME.bounds);
      const mat = mesh.material as THREE.ShaderMaterial;
      const tex = mat.uniforms.uMap.value as THREE.DataTexture;
      expect(tex.flipY).toBe(false);
      expect(tex.colorSpace).toBe(THREE.NoColorSpace);
      expect(tex.image.width).toBe(HEATMAP_SIZE);
      const crimeBytes = rasterizeHeatmap(CRIME, m.crimeMask, m.crimeMetric);
      const texData = tex.image.data as Uint8Array;
      expect(texData.length).toBe(crimeBytes.length);
      let mismatch = 0;
      for (let i = 0; i < crimeBytes.length; i += 97) if (texData[i] !== crimeBytes[i]) mismatch++;
      expect(mismatch).toBe(0);

      const pk = m.pick(-1200, -1300);
      expect(pk?.layer).toBe('crime-heatmap');
      m.highlight(pk);
      const ring = scene.children.find((c): c is THREE.LineLoop => (c as THREE.LineLoop).isLineLoop)!;
      expect(ring).toBeTruthy();
      expect(ring.renderOrder).toBe(44);
      expect(ring.visible).toBe(true);
      expect(ring.geometry.getAttribute('position').count).toBe(48);

      // switching layers rebuilds bounds/UVs on the same mesh, reuses the DataTexture and hides the ring
      m.toggle('noise-heatmap', true);
      await m.sync();
      expect(group.children.filter((c) => (c as THREE.Mesh).isMesh)).toHaveLength(1);
      checkBounds(NOISE.bounds);
      const tex2 = (mesh.material as THREE.ShaderMaterial).uniforms.uMap.value as THREE.DataTexture;
      expect(tex2).toBe(tex);
      const noiseBytes = rasterizeNoise(NOISE, m.noiseMode, m.noiseAirport, m.noiseQuiet);
      const td2 = tex2.image.data as Uint8Array;
      let mismatch2 = 0;
      for (let i = 0; i < noiseBytes.length; i += 97) if (td2[i] !== noiseBytes[i]) mismatch2++;
      expect(mismatch2).toBe(0);
      expect(ring.visible).toBe(false);

      const npk = m.pick(-12700, -2900);
      expect(npk?.layer).toBe('noise-heatmap');
      m.highlight(npk);
      expect(ring.visible).toBe(true);
      m.toggle('noise-heatmap', false);
      await m.sync();
      expect(group.visible).toBe(false);
      expect(ring.visible).toBe(false);
      expect(m.shown).toBe(false);
    } finally {
      m.dispose();
      resetLayers();
      mf.restore();
    }
  });
});

describe('layers All/Clear helper', () => {
  const mk = (id: string, on = false): Layer => ({
    id,
    name: id,
    group: 'City life',
    on,
    icon: 'dot',
    color: '#000',
    far: 99,
  });

  it('All enables live layers but skips the four heatmap layers; Clear turns every visible layer off', () => {
    const visible = [
      mk('rail'),
      mk('crime-heatmap'),
      mk('noise-heatmap'),
      mk('price-heatmap'),
      mk('livability-heatmap'),
      mk('venues'),
    ];
    const hidden = mk('roads', true);
    setAllVisibleLayers(visible, false);
    expect(visible.map((l) => [l.id, l.on])).toEqual([
      ['rail', true],
      ['crime-heatmap', false],
      ['noise-heatmap', false],
      ['price-heatmap', false],
      ['livability-heatmap', false],
      ['venues', true],
    ]);
    expect(hidden.on).toBe(true);
    visible[1].on = true; // an active heatmap is cleared too
    setAllVisibleLayers(visible, true);
    expect(visible.every((l) => !l.on)).toBe(true);
    expect(hidden.on).toBe(true);
  });
});

describe('heatmap i18n coverage', () => {
  const keys = [
    'Noise map',
    'Land prices',
    'Livability index',
    'Noise map filters',
    'Land price filters',
    'Livability filters',
    'Noise mode',
    'Overlays',
    'Day (6–22)',
    'Night (22–6)',
    'Peak',
    'Airport noise zones',
    'Quiet areas',
    'Low noise',
    'Very loud',
    'Strategic noise map, not live measurements.',
    'Noise data',
    'Land price data',
    'Price / m² (log)',
    'vs. city median',
    'CZK',
    'Building-plot valuations, not asking prices or appraisals.',
    'Adjust weights',
    'Balanced',
    'Quiet & safe',
    'Value for money',
    'Safety',
    'Quietness',
    'Affordability',
    'Unavailable',
    'Less livable',
    'More livable',
    'Composite of available layers',
    'Weighted local index for comparison only; missing factors are renormalized.',
    'Noise overview',
    'Day',
    'Night',
    'Noise level',
    'Quiet',
    'Moderate',
    'Elevated',
    'Loud',
    'Airport noise zone',
    'Quiet area',
    'Land value',
    'Price',
    'City median',
    'Valuation year',
    'No data',
    'Livability score',
  ];

  it('translates every new Noise, Land prices and Livability string in CS', () => {
    setLang('cs');
    expect(getLang()).toBe('cs');
    for (const k of keys) {
      const v = t(k);
      expect(v, k).not.toBe(k);
      expect(v.length, k).toBeGreaterThan(0);
    }
    expect(t('CZK')).toBe('Kč');
    expect(t('Noise map')).toContain('Hluk');
    setLang('en');
    for (const k of keys) expect(t(k)).toBe(k);
  });

  it('derives the price unit from PriceData.currency and keeps generic source fallbacks', () => {
    setLang('en');
    expect(priceUnit('CZK')).toBe('CZK/m²');
    expect(priceUnit('USD')).toBe('USD/m²');
    expect(priceUnit('EUR')).toBe('EUR/m²');
    expect(priceUnit('')).toBe('');
    expect(priceUnit(undefined)).toBe('');
    expect(t('Noise data')).toBe('Noise data');
    expect(t('Land price data')).toBe('Land price data');
    setLang('cs');
    expect(priceUnit('CZK')).toBe('Kč/m²');
    expect(priceUnit('USD')).toBe('USD/m²');
    expect(t('Noise data')).toBe('Hluková data');
    expect(t('Land price data')).toBe('Data o cenách pozemků');
  });

  it('keeps homonym-prone meanings distinct in Czech', () => {
    setLang('cs');
    const pairs: [string, string][] = [
      ['Quietness', 'Quiet'],
      ['Quietness', 'Low noise'],
      ['Quietness', 'Quiet areas'],
      ['Quietness', 'Quiet area'],
      ['Noise map', 'Noise mode'],
      ['Noise map', 'Noise level'],
      ['Unavailable', 'No data'],
      ['Safety', 'Safety heatmap'],
      ['Land prices', 'Price'],
      ['Land prices', 'Land value'],
      ['Day (6–22)', 'Day'],
      ['Night (22–6)', 'Night'],
      ['Airport noise zones', 'Airport noise zone'],
      ['Quiet areas', 'Quiet area'],
      ['Peak', 'Elevated'],
    ];
    for (const [a, b] of pairs) expect(t(a), `${a} vs ${b}`).not.toBe(t(b));
    expect(t('Crimes (excl. minor)')).not.toBe(t('Clear all'));
    expect(t('All incidents')).not.toBe(t('Stop'));
    expect(t('Harm Index')).not.toBe(t('Underground'));
  });
});

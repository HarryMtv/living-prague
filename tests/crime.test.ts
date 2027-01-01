import { describe, expect, it } from 'vite-plus/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  CRIME_RAMP,
  HEATMAP_SIZE,
  cellMetrics,
  cellPercentile,
  computeScores,
  crimePeriod,
  crimeTrend,
  detectPreset,
  normalizationCeiling,
  pickNearestCell,
  presetMask,
  rasterizeHeatmap,
  validCrimeData,
  worldToPixel,
  worldToUv,
  type CrimeData,
  type CrimeCell,
} from '../web/src/live/crime-math.ts';
import { crimeClassLabel, getLang, setLang, t } from '../web/src/ui/i18n.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA: CrimeData = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'cities/prague/static/city/crime/data.json'), 'utf8'),
);

function fixture(cells: CrimeCell[], extra: Partial<CrimeData> = {}): CrimeData {
  return {
    v: 1,
    period: ['2025-10', '2026-10'],
    bounds: [-1000, -1000, 1000, 1000],
    cellRadiusM: 100,
    popSource: 'test',
    bayesK: 500,
    weights: [0.2, 2, 2, 4, 2, 6, 10, 4, 1.5, 6, 10, 10],
    classes: DATA.classes.slice(),
    cells,
    ...extra,
  };
}
const cell = (
  x: number,
  z: number,
  counts: Partial<Record<number, number>>,
  total?: number,
  pop = 100,
  trend: number | null = null,
): CrimeCell => {
  const c = Array(12).fill(0) as number[];
  for (const [i, v] of Object.entries(counts)) c[+i] = v as number;
  const sum = total ?? c.reduce((a, b) => a + b, 0);
  return [x, z, sum, pop, trend, ...c] as CrimeCell;
};

describe('crime presets & masks', () => {
  it('defines the five presets and detects them', () => {
    const serious = presetMask('serious'),
      all = presetMask('all'),
      prop = presetMask('property'),
      violent = presetMask('violent'),
      minor = presetMask('minor');
    expect(serious[0]).toBe(false);
    expect(serious.slice(1).every(Boolean)).toBe(true);
    expect(all.every(Boolean)).toBe(true);
    expect(prop.map((v, i) => (v ? i : -1)).filter((i) => i >= 0)).toEqual([1, 2, 3, 4]);
    expect(violent.map((v, i) => (v ? i : -1)).filter((i) => i >= 0)).toEqual([5, 6, 9, 10, 11]);
    expect(minor.map((v, i) => (v ? i : -1)).filter((i) => i >= 0)).toEqual([0]);
    for (const id of ['serious', 'all', 'property', 'violent', 'minor'] as const)
      expect(detectPreset(presetMask(id))).toBe(id);
  });
  it('falls back to custom for any other combination', () => {
    const m = presetMask('serious');
    m[2] = false;
    expect(detectPreset(m)).toBe('custom');
    expect(detectPreset(Array(12).fill(false))).toBe('custom');
    expect(
      detectPreset(
        Array(12)
          .fill(true)
          .map((_, i) => i % 2 === 0),
      ),
    ).toBe('custom');
    expect(detectPreset([])).toBe('custom');
    expect(detectPreset([true, false])).toBe('minor');
    expect(detectPreset([false, true])).toBe('serious');
    expect(detectPreset([false, false, true])).toBe('custom');
    expect(detectPreset(Array(14).fill(true))).toBe('all');
    expect(presetMask('all', 14).every(Boolean)).toBe(true);
    expect(detectPreset(presetMask('serious', 8))).toBe('serious');
    expect(detectPreset(presetMask('all', 5))).toBe('all');
  });
});

describe('crime metric formulas', () => {
  const data = fixture([cell(0, 0, { 0: 10, 2: 3, 6: 2 }, undefined, 1000)]);
  it('computes raw, harm and per-capita scores for a mask', () => {
    const mask = presetMask('serious');
    const m = cellMetrics(data, data.cells[0], mask, 'harm');
    expect(m.raw).toBe(5);
    expect(m.harm).toBeCloseTo(3 * 2 + 2 * 10);
    expect(m.perCapita).toBeCloseTo((1000 * 26) / (1000 + 500));
    expect(m.score).toBe(m.harm);
    expect(cellMetrics(data, data.cells[0], mask, 'raw').score).toBe(5);
    expect(cellMetrics(data, data.cells[0], mask, 'perCapita').score).toBeCloseTo(m.perCapita);
    expect(cellMetrics(data, data.cells[0], presetMask('minor'), 'harm').score).toBeCloseTo(10 * 0.2);
  });
  it('clamps negative population, handles zero bayesK, and ignores missing mask entries', () => {
    const bad = fixture([cell(0, 0, { 6: 1 }, undefined, -250)], { bayesK: 0 });
    const m = cellMetrics(bad, bad.cells[0], [false, false, false, false, false, false, true], 'perCapita');
    expect(m.raw).toBe(1);
    expect(m.harm).toBe(10);
    expect(m.perCapita).toBeCloseTo((1000 * 10) / 500);
    expect(Number.isFinite(m.score)).toBe(true);
  });
  it('keeps Empirical Bayes finite for pop = 0 and zero counts', () => {
    const zeroPop = fixture([cell(0, 0, { 6: 1 }, undefined, 0)]);
    const m = cellMetrics(zeroPop, zeroPop.cells[0], presetMask('serious'), 'perCapita');
    expect(Number.isFinite(m.perCapita)).toBe(true);
    expect(m.perCapita).toBeCloseTo((1000 * 10) / 500);
    const empty = cellMetrics(zeroPop, cell(0, 0, {}, 0, 0), presetMask('serious'), 'perCapita');
    expect(empty.perCapita).toBe(0);
    expect(Number.isNaN(empty.score)).toBe(false);
  });
  it('computeScores returns one score per cell', () => {
    const d = fixture([cell(0, 0, { 6: 1 }), cell(200, 0, { 2: 4 })]);
    expect(computeScores(d, presetMask('serious'), 'raw')).toEqual([1, 4]);
    expect(computeScores(d, presetMask('property'), 'raw')).toEqual([0, 4]);
    expect(computeScores(d, presetMask('violent'), 'harm')).toEqual([10, 0]);
  });
});

describe('crime heatmap rasterizer & orientation', () => {
  it('maps world coordinates to UV and pixels with z south = v down', () => {
    const b: [number, number, number, number] = [-1000, -1000, 1000, 1000];
    expect(worldToUv(b, -1000, -1000)).toEqual([0, 0]);
    expect(worldToUv(b, 1000, 1000)).toEqual([1, 1]);
    expect(worldToPixel(b, -1000, -1000, 512)).toEqual([0, 0]);
    expect(worldToPixel(b, 1000, 1000, 512)).toEqual([511, 511]);
    const [nx, ny] = worldToPixel(b, -1000, -1000, 512),
      [sx, sy] = worldToPixel(b, -1000, 1000, 512);
    expect(ny).toBeLessThan(sy);
    expect(nx).toBe(sx);
  });
  it('writes a transparent texture for an empty mask or zero scores', () => {
    const d = fixture([cell(0, 0, { 6: 2 })]);
    const empty = rasterizeHeatmap(d, Array(12).fill(false), 'harm');
    expect(empty.length).toBe(HEATMAP_SIZE * HEATMAP_SIZE * 4);
    expect(empty.every((v) => v === 0)).toBe(true);
    const zero = rasterizeHeatmap(fixture([cell(0, 0, {}, 0, 0)]), presetMask('serious'), 'raw');
    expect(zero.every((v) => v === 0)).toBe(true);
  });
  it('drapes a north cell at the north (low py) edge and a south cell at high py', () => {
    const b: [number, number, number, number] = [-1000, -1000, 1000, 1000];
    const north = fixture([cell(-800, -800, { 6: 10 })], { bounds: b });
    const south = fixture([cell(-800, 800, { 6: 10 })], { bounds: b });
    const rgbaN = rasterizeHeatmap(north, presetMask('serious'), 'harm');
    const rgbaS = rasterizeHeatmap(south, presetMask('serious'), 'harm');
    const alphaAt = (buf: Uint8Array, px: number, py: number) => buf[(py * HEATMAP_SIZE + px) * 4 + 3];
    const [nx, ny] = worldToPixel(b, -800, -800),
      [sx, sy] = worldToPixel(b, -800, 800);
    expect(alphaAt(rgbaN, nx, ny)).toBeGreaterThan(100);
    expect(alphaAt(rgbaS, sx, sy)).toBeGreaterThan(100);
    expect(alphaAt(rgbaN, sx, sy)).toBe(0);
    expect(alphaAt(rgbaS, nx, ny)).toBe(0);
    expect(ny).toBeLessThan(HEATMAP_SIZE / 2);
    expect(sy).toBeGreaterThan(HEATMAP_SIZE / 2);
  });
  it('uses a 4-stop palette and fades below the alpha floor', () => {
    expect(CRIME_RAMP).toEqual(['#2ba89e', '#e5c95c', '#ee7a2d', '#d9343a']);
    const d = fixture([cell(0, 0, { 6: 100 })], { bounds: [-500, -500, 500, 500], cellRadiusM: 80 });
    const rgba = rasterizeHeatmap(d, presetMask('serious'), 'harm');
    const [px, py] = worldToPixel(d.bounds, 0, 0);
    const i = (py * HEATMAP_SIZE + px) * 4;
    expect(rgba[i + 3]).toBeGreaterThan(150);
    expect(rgba[i] + rgba[i + 1] + rgba[i + 2]).toBeGreaterThan(100);
    // far corner is outside the splat radius
    expect(rgba[(511 * HEATMAP_SIZE + 511) * 4 + 3]).toBe(0);
  });
  it('clamps the p98 normalization to at least 1 for sparse counts (e.g. Zbraně)', () => {
    expect(normalizationCeiling([])).toBe(1);
    expect(normalizationCeiling([0, 0])).toBe(1);
    expect(normalizationCeiling([1, 1])).toBe(1);
    expect(normalizationCeiling([10, 10])).toBeCloseTo(Math.log1p(10));
    // one incident in two cells must not saturate the top colour
    const d = fixture([cell(-800, 0, { 11: 1 }, 1, 0), cell(800, 0, { 11: 1 }, 1, 0)]);
    const rgba = rasterizeHeatmap(d, presetMask('violent'), 'raw');
    const [px, py] = worldToPixel(d.bounds, -800, 0);
    const i = (py * HEATMAP_SIZE + px) * 4;
    expect(rgba[i + 3]).toBeGreaterThan(50);
    // t = log1p(1)/1 ≈ 0.693 -> orange, not the saturated top red (d9343a = 217,52,58)
    expect(Math.abs(rgba[i] - 217) + Math.abs(rgba[i + 1] - 52) + Math.abs(rgba[i + 2] - 58)).toBeGreaterThan(30);
  });
  it('compresses outliers via the 98th percentile and never produces NaN', () => {
    const many: CrimeCell[] = [];
    for (let i = 0; i < 100; i++) many.push(cell(-900 + i * 18, 0, { 2: 1 }));
    many.push(cell(0, 500, { 2: 100000 }));
    const d = fixture(many);
    const rgba = rasterizeHeatmap(d, presetMask('property'), 'raw');
    expect(rgba.length).toBe(HEATMAP_SIZE * HEATMAP_SIZE * 4);
    expect(Array.from(rgba).every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    const [ox, oy] = worldToPixel(d.bounds, 0, 500);
    expect(rgba[(oy * HEATMAP_SIZE + ox) * 4 + 3]).toBeGreaterThan(100);
    const [bx, by] = worldToPixel(d.bounds, -900, 0);
    expect(rgba[(by * HEATMAP_SIZE + bx) * 4 + 3]).toBeGreaterThan(50);
  });
  it('reuses the provided output buffer in place', () => {
    const d = fixture([cell(0, 0, { 6: 5 })]);
    const out = new Uint8Array(HEATMAP_SIZE * HEATMAP_SIZE * 4).fill(7);
    expect(rasterizeHeatmap(d, presetMask('serious'), 'harm', out)).toBe(out);
    expect(out[0]).toBe(0);
  });
});

describe('crime picking & percentile', () => {
  const d = fixture([cell(0, 0, { 6: 1 }), cell(400, 0, { 6: 3 }), cell(0, 400, {}, 0), cell(-400, 0, { 6: 2 })]);
  it('picks the nearest cell within 1.5 × cellRadiusM and rejects farther clicks', () => {
    const hit = pickNearestCell(d, 10, 5);
    expect(hit?.cellIdx).toBe(0);
    expect(pickNearestCell(d, 149.9, 0)?.cellIdx).toBe(0);
    expect(pickNearestCell(d, 150, 0)?.cellIdx).toBe(0);
    expect(pickNearestCell(d, 150.1, 0)).toBeNull();
    expect(pickNearestCell(d, 210, 0)).toBeNull(); // nearest cell is 190 m away — beyond 1.5 × radius
    expect(pickNearestCell(d, 390, 0)?.cellIdx).toBe(1);
    expect(pickNearestCell(d, 10_000, 10_000)).toBeNull();
  });
  it('computes percentile rank for the active metric and mask', () => {
    const mask = presetMask('serious');
    expect(cellPercentile(d, 2, mask, 'raw')).toBe(0); // zero score
    expect(cellPercentile(d, 0, mask, 'raw')).toBe(50);
    expect(cellPercentile(d, 3, mask, 'raw')).toBe(75);
    expect(cellPercentile(d, 1, mask, 'raw')).toBe(100);
    expect(cellPercentile(d, 0, presetMask('minor'), 'raw')).toBe(0);
    const p1 = cellPercentile(d, 1, mask, 'harm'),
      p2 = cellPercentile(d, 3, mask, 'harm');
    expect(p1).toBeGreaterThanOrEqual(p2);
  });
  it('handles empty datasets and out-of-range percentile indices safely', () => {
    const empty = fixture([]);
    expect(pickNearestCell(empty, 0, 0)).toBeNull();
    expect(cellPercentile(empty, 0, presetMask('serious'), 'harm')).toBe(0);
    expect(cellPercentile(d, -1, presetMask('serious'), 'harm')).toBe(0);
    expect(cellPercentile(d, 999, presetMask('serious'), 'harm')).toBe(0);
  });
  it('handles empty or degenerate bounds in rasterizeHeatmap without NaN', () => {
    const empty = rasterizeHeatmap(fixture([]), presetMask('serious'), 'harm');
    expect(empty.every((v) => v === 0)).toBe(true);
    const flat = rasterizeHeatmap(
      fixture([cell(0, 0, { 6: 5 })], { bounds: [0, 0, 0, 0] }),
      presetMask('serious'),
      'harm',
    );
    expect(flat.every((v) => v === 0)).toBe(true);
  });
  it('central Prague heatmap preserves gradient contrast instead of clipping >90% to solid red', () => {
    const rgba = rasterizeHeatmap(DATA, presetMask('serious'), 'harm');
    const [x0, y0] = worldToPixel(DATA.bounds, -3200, -3300);
    const [x1, y1] = worldToPixel(DATA.bounds, 800, 700);
    let tot = 0,
      satRed = 0;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = (y * HEATMAP_SIZE + x) * 4;
        if (rgba[i + 3] === 0) continue;
        tot++;
        if (rgba[i] >= 216 && rgba[i + 1] <= 53 && rgba[i + 2] <= 59) satRed++;
      }
    expect(satRed / tot).toBeLessThan(0.5);
  });
  it('keeps the sparse Zbraně class soft on Harm Index instead of saturating to warning red', () => {
    const mask = Array(12).fill(false);
    mask[11] = true;
    const rgba = rasterizeHeatmap(DATA, mask, 'harm');
    let painted = 0,
      maxAlpha = 0,
      nearRed = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (!rgba[i + 3]) continue;
      painted++;
      maxAlpha = Math.max(maxAlpha, rgba[i + 3]);
      if (rgba[i] > 210 && rgba[i + 1] < 70 && rgba[i + 2] < 70) nearRed++;
    }
    expect(painted).toBeGreaterThan(0);
    expect(maxAlpha).toBeGreaterThan(40);
    expect(nearRed).toBe(0);
  });
  it('masks water pixels using the baked water grid runs', () => {
    const runs: [number, number, number][] = [];
    for (let y = 0; y < 256; y++) runs.push([y, 0, 255]); // north-west quadrant is water
    const b: [number, number, number, number] = [-1000, -1000, 1000, 1000];
    const d = fixture([cell(-700, -700, { 6: 10 }), cell(700, 700, { 6: 10 })], {
      bounds: b,
      cellRadiusM: 80,
      water: { v: 1, box: b, size: 512, runs },
    });
    const rgba = rasterizeHeatmap(d, presetMask('serious'), 'harm');
    const alphaAt = (x: number, z: number) => {
      const [px, py] = worldToPixel(b, x, z);
      return rgba[(py * HEATMAP_SIZE + px) * 4 + 3];
    };
    expect(alphaAt(-700, -700)).toBe(0);
    expect(alphaAt(700, 700)).toBeGreaterThan(50);
  });
  it('validCrimeData accepts the baked payload and rejects malformed shapes before rasterization', () => {
    expect(validCrimeData(DATA)).toBe(true);
    const clone = () => JSON.parse(JSON.stringify(DATA));
    const bad: any[] = [];
    const noPeriod = clone();
    delete noPeriod.period;
    bad.push(noPeriod);
    const shortPeriod = clone();
    shortPeriod.period = ['2025-10'];
    bad.push(shortPeriod);
    const badPeriodPart = clone();
    badPeriodPart.period = ['2025-10', 123];
    bad.push(badPeriodPart);
    const nullCell = clone();
    nullCell.cells = [null];
    bad.push(nullCell);
    const shortCell = clone();
    shortCell.cells = [[0, 0, 1, 0, null]];
    bad.push(shortCell);
    const badX = clone();
    badX.cells[0][0] = 'x';
    bad.push(badX);
    const badTrend = clone();
    badTrend.cells[0][4] = 'x';
    bad.push(badTrend);
    const badCount = clone();
    badCount.cells[0][5] = 'x';
    bad.push(badCount);
    const missingCount = clone();
    missingCount.cells[0].length = 8;
    bad.push(missingCount);
    const badWeight = clone();
    badWeight.weights[0] = 'x';
    bad.push(badWeight);
    const shortWeights = clone();
    shortWeights.weights = [1];
    bad.push(shortWeights);
    const badClass = clone();
    badClass.classes[0] = 5;
    bad.push(badClass);
    const badWaterBox = clone();
    badWaterBox.water = { v: 1, box: [0, 0, 0, 0], size: 512, runs: [] };
    bad.push(badWaterBox);
    const badWaterRun = clone();
    badWaterRun.water.runs = [[0, 'a', 2]];
    bad.push(badWaterRun);
    for (const payload of bad) expect(validCrimeData(payload), JSON.stringify(payload).slice(0, 80)).toBe(false);
    expect(crimePeriod(undefined as any)).toBe('');
    expect(crimePeriod(['bad'] as any)).toBe('');
  });
  it('formats positive, negative, flat and null trends', () => {
    expect(crimeTrend(-14)).toEqual({ cls: 'down', text: '▼ −14%' });
    expect(crimeTrend(18)).toEqual({ cls: 'up', text: '▲ +18%' });
    expect(crimeTrend(0)).toEqual({ cls: 'flat', text: '→ 0%' });
    expect(crimeTrend(null)).toBeNull();
    expect(crimeTrend(Number.NaN)).toBeNull();
  });
});

describe('crime i18n & localization', () => {
  it('translates the 12 offense classes in EN and returns Czech raw names in CS', () => {
    setLang('en');
    expect(crimeClassLabel('Přestupky')).toBe('Minor offenses');
    expect(crimeClassLabel('Krádeže vloupáním')).toBe('Burglary');
    expect(crimeClassLabel('Zbraně')).toBe('Weapons');
    expect(crimeClassLabel('Unknown')).toBe('Unknown');
    setLang('cs');
    expect(getLang()).toBe('cs');
    for (const c of DATA.classes) expect(crimeClassLabel(c)).toBe(c);
    expect(t('Harm Index')).not.toBe('Harm Index');
    expect(t('Safety heatmap')).not.toBe('Safety heatmap');
    setLang('en');
    expect(getLang()).toBe('en');
    expect(t('Harm Index')).toBe('Harm Index');
  });
  it('keeps UI labels localized without reusing homonym keys', () => {
    setLang('cs');
    const keys = [
      'Harm Index',
      'Per 1,000',
      'Raw count',
      'Crimes (excl. minor)',
      'All incidents',
      'Property & theft',
      'Violent & safety',
      'Minor offenses',
      'Categories',
      'Lower',
      'Higher',
      'Safety heatmap',
      'Uninhabited or outside city',
      'Reported incidents',
    ];
    for (const k of keys) {
      const v = t(k);
      expect(v, k).not.toBe(k);
      expect(v.length).toBeGreaterThan(0);
    }
    const clear = t('Clear all'),
      stop = t('Stop'),
      underground = t('Underground');
    expect(t('Crimes (excl. minor)')).not.toBe(clear);
    expect(t('All incidents')).not.toBe(stop);
    expect(t('Harm Index')).not.toBe(underground);
    setLang('en');
  });
  it('formats the baked period', () => {
    expect(crimePeriod(['2025-10', '2026-10'])).toBe('10/2025–10/2026');
  });
});

describe('baked Prague crime data.json', () => {
  it('has the v1 contract, 2,616 cells, 12 classes and consistent totals', () => {
    expect(DATA.v).toBe(1);
    expect(DATA.period).toEqual(['2025-10', '2026-10']);
    expect(DATA.classes).toHaveLength(12);
    expect(DATA.classes[11]).toBe('Zbraně');
    expect(DATA.weights).toEqual([0.2, 2, 2, 4, 2, 6, 10, 4, 1.5, 6, 10, 10]);
    expect(DATA.bayesK).toBe(500);
    expect(DATA.cellRadiusM).toBeGreaterThanOrEqual(150);
    expect(DATA.cellRadiusM).toBeLessThanOrEqual(350);
    expect(DATA.bounds[0]).toBeLessThan(DATA.bounds[2]);
    expect(DATA.bounds[1]).toBeLessThan(DATA.bounds[3]);
    expect(DATA.popSource).toContain('ČSÚ');
    expect(DATA.source).toBe('Policie ČR');
    expect(DATA.water?.runs.length).toBeGreaterThan(100);
    expect(DATA.water?.size).toBe(512);
    expect(DATA.cells).toHaveLength(2616);
    let total = 0,
      withPop = 0,
      zeroPop = 0,
      trends = 0;
    const classTotals = Array(12).fill(0) as number[];
    for (const c of DATA.cells) {
      expect(c).toHaveLength(17);
      expect(Number.isFinite(c[0]) && Number.isFinite(c[1])).toBe(true);
      expect(c[2]).toBeGreaterThan(0);
      expect(c[3]).toBeGreaterThanOrEqual(0);
      if (c[3] > 0) withPop++;
      else zeroPop++;
      if (c[4] !== null) {
        trends++;
        expect(Number.isInteger(c[4])).toBe(true);
        expect(c[4]).toBeGreaterThanOrEqual(-99);
        expect(c[4]).toBeLessThanOrEqual(999);
      }
      let sum = 0;
      for (let i = 0; i < 12; i++) {
        const v = c[5 + i] as number;
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        sum += v;
        classTotals[i] += v;
      }
      expect(sum).toBe(c[2]);
      expect(c[2]).toBeGreaterThanOrEqual(c[5] as number); // includes Přestupky count (index 0)
      total += c[2];
    }
    expect(total).toBeGreaterThan(200000);
    expect(withPop).toBeGreaterThan(1000);
    expect(zeroPop).toBeGreaterThan(50);
    expect(trends).toBeGreaterThan(1000);
    expect(classTotals[11]).toBe(2); // Zbraně — sparse class
    expect(classTotals[0]).toBeGreaterThan(150000); // Přestupky dominate raw counts
  });
  it('has realistic population and count hotspots in Prague', () => {
    // Old Town / Wenceslas Square should have both incidents and residents
    const nearOldTown = DATA.cells.filter((c) => Math.abs(c[0] + 1200) < 600 && Math.abs(c[1] + 1300) < 600);
    expect(nearOldTown.length).toBeGreaterThan(3);
    expect(Math.max(...nearOldTown.map((c) => c[2]))).toBeGreaterThan(100);
    expect(nearOldTown.some((c) => c[3] > 0)).toBe(true);
  });
});

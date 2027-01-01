import type * as THREE from 'three';
import { layer, saveLayers } from './layers.ts';
import { HeatmapSurface } from './heatmap-surface.ts';
import { HEATMAP_LAYER_IDS, type HeatmapLayerId } from './heatmap-common.ts';
import {
  detectPreset,
  pickNearestCell,
  presetMask,
  rasterizeHeatmap,
  validCrimeData,
  type CrimeData,
  type CrimeMetric,
  type CrimePick,
  type CrimePresetId,
  type CrimePresetName,
} from './crime-math.ts';
import {
  pickNoise,
  rasterizeNoise,
  validNoiseData,
  type NoiseData,
  type NoiseMode,
  type NoisePick,
} from './noise-math.ts';
import {
  pickPrice,
  rasterizePrices,
  validPriceData,
  type PriceData,
  type PriceMetric,
  type PricePick,
} from './prices-math.ts';
import {
  DEFAULT_LIVABILITY_WEIGHTS,
  LIVABILITY_PRESETS,
  blendLivability,
  buildLivabilityCache,
  detectLivabilityPreset,
  livabilityBounds,
  pickLivabilityPoint,
  type LivabilityCache,
  type LivabilityPresetId,
  type LivabilityWeights,
} from './livability-math.ts';

export { HEATMAP_LAYER_IDS, type HeatmapLayerId };
/** Deterministic winner when several heatmap layers are on (e.g. from edited localStorage). */
export const HEATMAP_PRIORITY: readonly HeatmapLayerId[] = [
  'livability-heatmap',
  'crime-heatmap',
  'noise-heatmap',
  'price-heatmap',
];

export type BaseLayerKind = 'crime' | 'noise' | 'prices';

export type HeatmapPick =
  | { layer: 'crime-heatmap'; cellIdx: number; x: number; z: number }
  | {
      layer: 'noise-heatmap';
      cellIdx: number;
      x: number;
      z: number;
      day: number;
      night: number;
      airport: boolean;
      quiet: boolean;
    }
  | { layer: 'price-heatmap'; cellIdx: number; x: number; z: number; price: number }
  | {
      layer: 'livability-heatmap';
      x: number;
      z: number;
      score: number | null;
      safety: number | null;
      quiet: number | null;
      affordability: number | null;
      crime: CrimePick | null;
      noise: NoisePick | null;
      price: PricePick | null;
    };

const DATA_URL: Record<BaseLayerKind, string> = {
  crime: '/city/crime/data.json',
  noise: '/city/noise/data.json',
  prices: '/city/prices/data.json',
};
const BASE_KIND: Record<Exclude<HeatmapLayerId, 'livability-heatmap'>, BaseLayerKind> = {
  'crime-heatmap': 'crime',
  'noise-heatmap': 'noise',
  'price-heatmap': 'prices',
};

function readSetting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem('lb.' + key);
    if (raw == null) return fallback;
    return (JSON.parse(raw) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
function writeSetting(key: string, value: unknown) {
  try {
    localStorage.setItem('lb.' + key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}
function clampWeight(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;
}
function sanitizeWeights(w: unknown): LivabilityWeights {
  const d = DEFAULT_LIVABILITY_WEIGHTS;
  if (!w || typeof w !== 'object') return { ...d };
  const x = w as Partial<Record<keyof LivabilityWeights, unknown>>;
  return {
    safety: clampWeight(x.safety, d.safety),
    quiet: clampWeight(x.quiet, d.quiet),
    affordability: clampWeight(x.affordability, d.affordability),
  };
}

/**
 * Coordinator for all terrain-draped heatmap layers (Safety, Noise, Land prices, Livability).
 * Lazy per-base fetches (promise dedupe + AbortController), mutual exclusion, silent unavailability,
 * and one shared HeatmapSurface for rendering.
 */
export class HeatmapManager {
  crimeMetric: CrimeMetric;
  crimeMask: boolean[];
  noiseMode: NoiseMode;
  noiseAirport: boolean;
  noiseQuiet: boolean;
  priceMetric: PriceMetric;
  livabilityWeights: LivabilityWeights;
  /** Called whenever the active layer, its data, or any setting changes. */
  onChange: () => void = () => {};

  private surface: HeatmapSurface;
  private activeLayer: HeatmapLayerId | null = null;
  private bases: { crime: CrimeData | null; noise: NoiseData | null; prices: PriceData | null } = {
    crime: null,
    noise: null,
    prices: null,
  };
  private loads: Partial<Record<BaseLayerKind, Promise<unknown>>> = {};
  private aborts: Partial<Record<BaseLayerKind, AbortController>> = {};
  private unavail = { crime: false, noise: false, prices: false, livability: false };
  private livCache: LivabilityCache | null = null;
  private token = 0;
  private disposed = false;

  constructor(scene: THREE.Scene, height: (x: number, z: number) => number) {
    this.surface = new HeatmapSurface(scene, height);
    const m = readSetting<CrimeMetric>('crime.metric', 'harm');
    this.crimeMetric = m === 'perCapita' || m === 'raw' ? m : 'harm';
    const savedMask = readSetting<unknown>('crime.mask', null);
    this.crimeMask =
      Array.isArray(savedMask) && savedMask.length > 0 && savedMask.every((v) => typeof v === 'boolean')
        ? savedMask.map(Boolean)
        : presetMask('serious');
    const nm = readSetting<NoiseMode>('noise.mode', 'day');
    this.noiseMode = nm === 'night' || nm === 'peak' ? nm : 'day';
    this.noiseAirport = readSetting<boolean>('noise.airport', true) !== false;
    this.noiseQuiet = readSetting<boolean>('noise.quiet', true) !== false;
    const pm = readSetting<PriceMetric>('prices.metric', 'log');
    this.priceMetric = pm === 'vsMedian' ? 'vsMedian' : 'log';
    this.livabilityWeights = sanitizeWeights(readSetting<unknown>('livability.weights', null));
  }

  get crimeData(): CrimeData | null {
    return this.bases.crime;
  }
  get noiseData(): NoiseData | null {
    return this.bases.noise;
  }
  get priceData(): PriceData | null {
    return this.bases.prices;
  }
  get crimePreset(): CrimePresetId {
    return detectPreset(this.crimeMask);
  }
  get livabilityPreset(): LivabilityPresetId | 'custom' {
    return detectLivabilityPreset(this.livabilityWeights);
  }
  get livabilityAvailable(): { safety: boolean; quiet: boolean; affordability: boolean } {
    return { safety: !!this.bases.crime, quiet: !!this.bases.noise, affordability: !!this.bases.prices };
  }
  /** Intermediate/runtime state of the shared surface (handy for diagnostics). */
  get surfaceAllocated(): boolean {
    return this.surface.allocated;
  }

  /** The heatmap layer currently drawn on the terrain, or null. */
  get active(): HeatmapLayerId | null {
    return this.activeLayer;
  }
  /** True when a heatmap is drawn and inspectable (HUD + picking only then). */
  get shown(): boolean {
    return this.activeLayer !== null;
  }

  isUnavailable(id: string): boolean {
    switch (id) {
      case 'crime-heatmap':
        return this.unavail.crime;
      case 'noise-heatmap':
        return this.unavail.noise;
      case 'price-heatmap':
        return this.unavail.prices;
      case 'livability-heatmap': {
        if (this.unavail.livability) return true;
        const missing = (this.unavail.crime ? 1 : 0) + (this.unavail.noise ? 1 : 0) + (this.unavail.prices ? 1 : 0);
        return missing >= 2;
      }
      default:
        return false;
    }
  }

  /** Notify listeners unless the manager was disposed (background failures may arrive after a switch). */
  private emit() {
    if (!this.disposed) this.onChange();
  }

  /** Mutually exclusive switch: enabling one heatmap layer switches the other three off. */
  toggle(id: HeatmapLayerId, on: boolean) {
    if (this.disposed) return;
    if (on) {
      // an unavailable layer must never replace a working active heatmap; resync the drawer UI in case
      // a background fetch marked it unavailable without an earlier state change event
      if (this.isUnavailable(id)) {
        this.emit();
        return;
      }
      for (const other of HEATMAP_LAYER_IDS) layer(other).on = other === id;
    } else {
      layer(id).on = false;
    }
    saveLayers();
    void this.sync();
  }

  /** Enforce the deterministic winner among enabled heatmap layers. */
  private reconcileActive(): HeatmapLayerId | null {
    let winner: HeatmapLayerId | null = null;
    for (const id of HEATMAP_PRIORITY)
      if (layer(id).on) {
        winner = id;
        break;
      }
    let changed = false;
    for (const id of HEATMAP_LAYER_IDS) {
      if (id !== winner && layer(id).on) {
        layer(id).on = false;
        changed = true;
      }
    }
    if (changed) saveLayers();
    return winner;
  }

  private hide() {
    this.activeLayer = null;
    this.surface.show(false);
    this.surface.clearHighlight();
  }

  private failUnavailable(id: HeatmapLayerId, kind?: BaseLayerKind) {
    if (kind) this.unavail[kind] = true;
    else this.unavail.livability = true;
    if (layer(id).on) {
      layer(id).on = false;
      saveLayers();
    }
    this.hide();
    this.onChange();
  }

  private ensureBase(kind: BaseLayerKind): Promise<CrimeData | NoiseData | PriceData | null> {
    const existing = this.bases[kind];
    if (existing) return Promise.resolve(existing);
    if (this.unavail[kind]) return Promise.resolve(null);
    const inFlight = this.loads[kind];
    if (inFlight) return inFlight as Promise<CrimeData | NoiseData | PriceData | null>;
    const p = this.fetchBase(kind).finally(() => {
      if (this.loads[kind] === p) delete this.loads[kind];
    });
    this.loads[kind] = p;
    return p;
  }

  private async fetchBase(kind: BaseLayerKind): Promise<CrimeData | NoiseData | PriceData | null> {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ac) this.aborts[kind] = ac;
    try {
      const init: RequestInit = { priority: 'low' } as RequestInit;
      if (ac) init.signal = ac.signal;
      const r = await fetch(DATA_URL[kind], init);
      if (this.disposed) return null;
      if (!r.ok) throw new Error(String(r.status));
      const d: unknown = await r.json();
      if (this.disposed) return null;
      const ok = kind === 'crime' ? validCrimeData(d) : kind === 'noise' ? validNoiseData(d) : validPriceData(d);
      if (!ok) throw new Error('invalid ' + kind + ' data');
      if (kind === 'crime') {
        const crime = d as CrimeData;
        this.bases.crime = crime;
        this.crimeMask = this.fitCrimeMask(this.crimeMask, crime.classes.length);
      } else if (kind === 'noise') this.bases.noise = d as NoiseData;
      else this.bases.prices = d as PriceData;
      return this.bases[kind];
    } catch {
      if (this.disposed) return null;
      this.unavail[kind] = true;
      // a stale/background failure (switched away or toggled off mid-fetch) still dims the drawer row
      this.emit();
      return null;
    } finally {
      if (ac && this.aborts[kind] === ac) delete this.aborts[kind];
    }
  }

  /** Render a base layer into the shared surface texture. */
  private drawBase(kind: BaseLayerKind): boolean {
    if (kind === 'crime') {
      const d = this.bases.crime;
      if (!d) return false;
      this.surface.setBounds(d.bounds);
      return this.surface.upload((out) => rasterizeHeatmap(d, this.crimeMask, this.crimeMetric, out));
    }
    if (kind === 'noise') {
      const d = this.bases.noise;
      if (!d) return false;
      this.surface.setBounds(d.bounds);
      return this.surface.upload((out) => rasterizeNoise(d, this.noiseMode, this.noiseAirport, this.noiseQuiet, out));
    }
    const d = this.bases.prices;
    if (!d) return false;
    this.surface.setBounds(d.bounds);
    return this.surface.upload((out) => rasterizePrices(d, this.priceMetric, out));
  }

  private drawLivability(): boolean {
    const c = this.livCache;
    if (!c) return false;
    this.surface.setBounds(c.bounds);
    return this.surface.upload((out) => blendLivability(c, this.livabilityWeights, out));
  }

  /** Reconcile with the layer switches: lazy-load on enable, hide everything on disable or switch. */
  async sync(): Promise<void> {
    if (this.disposed) return;
    const token = ++this.token;
    const id = this.reconcileActive();
    if (!id) {
      this.hide();
      this.onChange();
      return;
    }
    const kind = id === 'livability-heatmap' ? null : BASE_KIND[id];
    const cached = kind ? this.bases[kind] : this.livCache;
    if (this.activeLayer === id && cached) {
      this.onChange();
      return;
    }
    // hide the old layer immediately so switching/rapid toggling never shows a stale texture
    if (this.activeLayer !== id) {
      this.hide();
      this.onChange();
    }
    if (kind) {
      if (this.unavail[kind]) {
        this.failUnavailable(id, kind);
        return;
      }
      const data = await this.ensureBase(kind);
      if (this.disposed || token !== this.token) return;
      if (!data) {
        this.failUnavailable(id, kind);
        return;
      }
      if (layer(id).on === false) {
        this.hide();
        this.onChange();
        return;
      }
      try {
        if (!this.drawBase(kind)) throw new Error('no data');
        this.activeLayer = id;
        this.surface.show(true);
      } catch {
        this.failUnavailable(id, kind);
        return;
      }
      this.onChange();
      return;
    }
    // Livability: fetch all three base datasets in parallel and require at least two
    if (this.isUnavailable('livability-heatmap')) {
      this.failUnavailable('livability-heatmap');
      return;
    }
    if (!this.livCache) {
      await Promise.allSettled([this.ensureBase('crime'), this.ensureBase('noise'), this.ensureBase('prices')]);
      if (this.disposed || token !== this.token) return;
      const present = (this.bases.crime ? 1 : 0) + (this.bases.noise ? 1 : 0) + (this.bases.prices ? 1 : 0);
      const bounds = livabilityBounds([this.bases.crime?.bounds, this.bases.noise?.bounds, this.bases.prices?.bounds]);
      if (present < 2 || !bounds) {
        this.failUnavailable('livability-heatmap');
        return;
      }
      this.livCache = buildLivabilityCache(this.bases.crime, this.bases.noise, this.bases.prices, bounds);
    }
    if (this.disposed || token !== this.token) return;
    if (!layer('livability-heatmap').on) {
      this.hide();
      this.onChange();
      return;
    }
    try {
      if (!this.drawLivability()) throw new Error('no cache');
      this.activeLayer = 'livability-heatmap';
      this.surface.show(true);
    } catch {
      this.failUnavailable('livability-heatmap');
      return;
    }
    this.onChange();
  }

  /** Re-rasterize the active layer after a control/slider change (client-side, zero network). */
  private rerender() {
    if (this.disposed) return;
    if (this.activeLayer) {
      try {
        const kind = this.activeLayer === 'livability-heatmap' ? null : BASE_KIND[this.activeLayer];
        const ok = kind ? this.drawBase(kind) : this.drawLivability();
        if (ok) this.surface.show(true);
        else this.hide();
      } catch {
        this.hide();
      }
    }
    this.onChange();
  }

  setCrimeMetric(metric: CrimeMetric) {
    if (this.crimeMetric === metric) return;
    this.crimeMetric = metric;
    writeSetting('crime.metric', metric);
    this.rerender();
  }
  /** Resize a class mask to match the loaded city's offense-class count. */
  private fitCrimeMask(mask: boolean[], n: number): boolean[] {
    if (n <= 0 || mask.length === n) return mask;
    if (mask.length > n) return mask.slice(0, n);
    return [...mask, ...Array.from({ length: n - mask.length }, () => false)];
  }
  setCrimeMask(mask: boolean[]) {
    const n = this.bases.crime?.classes.length ?? Math.max(mask.length, 12);
    const m = mask.slice(0, n).map(Boolean);
    while (m.length < n) m.push(false);
    this.crimeMask = m;
    writeSetting('crime.mask', m);
    this.rerender();
  }
  setCrimePreset(id: CrimePresetName) {
    this.setCrimeMask(presetMask(id, this.bases.crime?.classes.length ?? 12));
  }
  toggleCrimeClass(i: number) {
    const m = this.crimeMask.slice();
    m[i] = !m[i];
    this.setCrimeMask(m);
  }
  setNoiseMode(mode: NoiseMode) {
    if (this.noiseMode === mode) return;
    this.noiseMode = mode;
    writeSetting('noise.mode', mode);
    this.rerender();
  }
  setNoiseAirport(on: boolean) {
    if (this.noiseAirport === on) return;
    this.noiseAirport = on;
    writeSetting('noise.airport', on);
    this.rerender();
  }
  setNoiseQuiet(on: boolean) {
    if (this.noiseQuiet === on) return;
    this.noiseQuiet = on;
    writeSetting('noise.quiet', on);
    this.rerender();
  }
  setPriceMetric(metric: PriceMetric) {
    if (this.priceMetric === metric) return;
    this.priceMetric = metric;
    writeSetting('prices.metric', metric);
    this.rerender();
  }
  setLivabilityWeights(w: LivabilityWeights) {
    this.livabilityWeights = sanitizeWeights(w);
    writeSetting('livability.weights', this.livabilityWeights);
    this.rerender();
  }
  setLivabilityPreset(id: LivabilityPresetId) {
    this.setLivabilityWeights({ ...LIVABILITY_PRESETS[id] });
  }

  /** Inspect the active heatmap at a terrain point (world metres); null outside coverage. */
  pick(x: number, z: number): HeatmapPick | null {
    const id = this.activeLayer;
    if (!id) return null;
    if (id === 'crime-heatmap') {
      const d = this.bases.crime;
      if (!d) return null;
      const p = pickNearestCell(d, x, z);
      return p ? { layer: 'crime-heatmap', cellIdx: p.cellIdx, x: p.x, z: p.z } : null;
    }
    if (id === 'noise-heatmap') {
      const d = this.bases.noise;
      if (!d) return null;
      const p = pickNoise(d, x, z);
      return p
        ? {
            layer: 'noise-heatmap',
            cellIdx: p.cellIdx,
            x: p.x,
            z: p.z,
            day: p.day,
            night: p.night,
            airport: p.airport,
            quiet: p.quiet,
          }
        : null;
    }
    if (id === 'price-heatmap') {
      const d = this.bases.prices;
      if (!d) return null;
      const p = pickPrice(d, x, z, true);
      return p ? { layer: 'price-heatmap', cellIdx: p.cellIdx, x: p.x, z: p.z, price: p.price } : null;
    }
    const c = this.livCache;
    if (!c) return null;
    const pt = pickLivabilityPoint(c, this.livabilityWeights, x, z);
    if (!pt || pt.score == null) return null;
    return {
      layer: 'livability-heatmap',
      x,
      z,
      score: pt.score,
      safety: pt.safety,
      quiet: pt.quiet,
      affordability: pt.affordability,
      crime: this.bases.crime ? pickNearestCell(this.bases.crime, x, z) : null,
      noise: this.bases.noise ? pickNoise(this.bases.noise, x, z) : null,
      price: this.bases.prices ? pickPrice(this.bases.prices, x, z) : null,
    };
  }

  /** Draw/hide the terrain-following selection ring for a pick (different radii per layer). */
  highlight(pick: HeatmapPick | null) {
    if (this.disposed || !pick || !this.activeLayer || pick.layer !== this.activeLayer) {
      this.surface.clearHighlight();
      return;
    }
    let radius = 140;
    if (pick.layer === 'crime-heatmap') {
      const d = this.bases.crime;
      if (!d) {
        this.surface.clearHighlight();
        return;
      }
      radius = Math.min(d.cellRadiusM * 0.75, 260);
    } else if (pick.layer === 'noise-heatmap') {
      radius = (this.bases.noise?.cellM ?? 200) * 0.65;
    } else if (pick.layer === 'price-heatmap') {
      radius = (this.bases.prices?.cellM ?? 200) * 0.65;
    }
    this.surface.highlightCircle(pick.x, pick.z, radius);
  }

  /** Release every GPU resource and abort any in-flight fetch. */
  dispose() {
    this.disposed = true;
    this.token++;
    for (const kind of ['crime', 'noise', 'prices'] as BaseLayerKind[]) {
      const ac = this.aborts[kind];
      if (!ac) continue;
      try {
        ac.abort();
      } catch {
        /* ignore */
      }
    }
    this.aborts = {};
    this.loads = {};
    this.bases = { crime: null, noise: null, prices: null };
    this.livCache = null;
    this.activeLayer = null;
    this.surface.dispose();
    this.onChange = () => {};
  }
}

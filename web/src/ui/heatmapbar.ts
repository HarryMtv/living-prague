import { h, svg } from './dom.ts';
import { crimeClassLabel, onLang, t as tr, uiLocale } from './i18n.ts';
import { CRIME_RAMP, crimePeriod, type CrimeMetric, type CrimePresetName } from '../live/crime-math.ts';
import { NOISE_RAMP, type NoiseMode } from '../live/noise-math.ts';
import { PRICE_RAMP, type PriceMetric } from '../live/prices-math.ts';
import {
  LIVABILITY_RAMP,
  normalizedWeights,
  type LivabilityFactor,
  type LivabilityPresetId,
} from '../live/livability-math.ts';
import { iconPath } from '../live/world.ts';
import type { HeatmapLayerId, HeatmapManager } from '../live/heatmaps.ts';

const CRIME_METRICS: [CrimeMetric, string, string][] = [
  ['harm', 'Harm Index', 'Severity-weighted score'],
  ['perCapita', 'Per 1,000', 'Harm Index per 1,000 residents (smoothed)'],
  ['raw', 'Raw count', 'Unweighted incident count'],
];
const CRIME_PRESETS: [CrimePresetName, string][] = [
  ['serious', 'Crimes (excl. minor)'],
  ['all', 'All incidents'],
  ['property', 'Property & theft'],
  ['violent', 'Violent & safety'],
  ['minor', 'Minor offenses'],
];
const NOISE_MODE_LIST: [NoiseMode, string][] = [
  ['day', 'Day (6–22)'],
  ['night', 'Night (22–6)'],
  ['peak', 'Peak'],
];
const PRICE_METRIC_LIST: [PriceMetric, string][] = [
  ['log', 'Price / m² (log)'],
  ['vsMedian', 'vs. city median'],
];
const LIVABILITY_PRESETS: [LivabilityPresetId, string][] = [
  ['balanced', 'Balanced'],
  ['quiet-safe', 'Quiet & safe'],
  ['value', 'Value for money'],
];
const FACTORS: [LivabilityFactor, string][] = [
  ['safety', 'Safety'],
  ['quiet', 'Quietness'],
  ['affordability', 'Affordability'],
];

const LAYER_TITLE: Record<HeatmapLayerId, string> = {
  'crime-heatmap': 'Safety heatmap',
  'noise-heatmap': 'Noise map',
  'price-heatmap': 'Land prices',
  'livability-heatmap': 'Livability index',
};
const LAYER_ARIA: Record<HeatmapLayerId, string> = {
  'crime-heatmap': 'Safety heatmap filters',
  'noise-heatmap': 'Noise map filters',
  'price-heatmap': 'Land price filters',
  'livability-heatmap': 'Livability filters',
};
const LAYER_ICON: Record<HeatmapLayerId, string> = {
  'crime-heatmap': 'shield',
  'noise-heatmap': 'sound',
  'price-heatmap': 'coins',
  'livability-heatmap': 'spark',
};

interface PillBtn<K extends string> {
  key: K;
  el: HTMLButtonElement;
  label: HTMLElement;
  textKey: string;
  hintKey?: string;
}
interface PillGroup<K extends string> {
  el: HTMLElement;
  label: HTMLElement;
  ariaKey: string;
  items: PillBtn<K>[];
}
function buildPills<K extends string>(
  ariaKey: string,
  list: [K, string, string?][],
  onPick: (k: K) => void,
): PillGroup<K> {
  const label = h('span', {}, tr(ariaKey));
  const el = h('div', { class: 'hm-pills', role: 'group', 'aria-label': tr(ariaKey) });
  const items: PillBtn<K>[] = list.map(([key, textKey, hintKey]) => {
    const lbl = h('span', {}, tr(textKey));
    const btn = h(
      'button',
      {
        type: 'button',
        'aria-pressed': 'false',
        title: hintKey ? tr(hintKey) : undefined,
        onclick: () => onPick(key),
      },
      lbl,
    ) as HTMLButtonElement;
    el.append(btn);
    return { key, el: btn, label: lbl, textKey, hintKey };
  });
  return { el, label, ariaKey, items };
}
function relabelPills<K extends string>(g: PillGroup<K>) {
  g.label.textContent = tr(g.ariaKey);
  g.el.setAttribute('aria-label', tr(g.ariaKey));
  for (const b of g.items) {
    b.label.textContent = tr(b.textKey);
    if (b.hintKey) b.el.title = tr(b.hintKey);
  }
}
function setPill(g: PillGroup<string>, key: string, on: boolean) {
  for (const b of g.items) {
    const active = on && b.key === key;
    b.el.classList.toggle('on', active);
    b.el.setAttribute('aria-pressed', String(active));
  }
}
function rampBar(colors: readonly string[]): HTMLElement {
  return h('span', {
    class: 'hm-ramp',
    'aria-hidden': 'true',
    style: `background:linear-gradient(90deg,${colors.join(',')})`,
  });
}
const fmtNum = (v: number, d = 0) => v.toLocaleString(uiLocale(), { maximumFractionDigits: d });
const priceUnit = () => tr('CZK/m²');
const fmtPrice = (v: number) => `${fmtNum(v)} ${priceUnit()}`;

/** Top-left HUD for the active heatmap layer: controls, ramp legend, source/period caption and disclaimer. */
export class HeatmapBar {
  el: HTMLElement;
  private toggleBtn: HTMLButtonElement;
  private iconSlot: HTMLElement;
  private titleEl: HTMLElement;
  private closeBtn: HTMLButtonElement;
  private body: HTMLElement;
  private sections: Record<HeatmapLayerId, HTMLElement>;
  private collapsed = false;
  private catsOpen = false;
  private weightsOpen = false;
  private iconLayer: HeatmapLayerId | null = null;
  private classesKey = '';

  // Safety section
  private crimeMetric: PillGroup<CrimeMetric>;
  private crimePreset: PillGroup<CrimePresetName>;
  private catBtn: HTMLButtonElement;
  private catLabel: HTMLElement;
  private cats: HTMLElement;
  private classRows: { row: HTMLElement; input: HTMLInputElement; label: HTMLElement }[] = [];
  private crimeLow: HTMLElement;
  private crimeHigh: HTMLElement;
  private crimeCap: HTMLElement;
  private crimeNote: HTMLElement;

  // Noise section
  private noiseMode: PillGroup<NoiseMode>;
  private noiseOverlay: PillGroup<'airport' | 'quiet'>;
  private noiseLow: HTMLElement;
  private noiseHigh: HTMLElement;
  private noiseCap: HTMLElement;
  private noiseNote: HTMLElement;

  // Land prices section
  private priceMetric: PillGroup<PriceMetric>;
  private priceLow: HTMLElement;
  private priceHigh: HTMLElement;
  private priceCap: HTMLElement;
  private priceNote: HTMLElement;

  // Livability section
  private livPreset: PillGroup<LivabilityPresetId>;
  private adjustBtn: HTMLButtonElement;
  private adjustLabel: HTMLElement;
  private sliders: HTMLElement;
  private sliderRows: Record<
    LivabilityFactor,
    { row: HTMLElement; label: HTMLElement; input: HTMLInputElement; readout: HTMLElement }
  >;
  private livLow: HTMLElement;
  private livHigh: HTMLElement;
  private livCap: HTMLElement;
  private livNote: HTMLElement;

  constructor(
    private m: HeatmapManager,
    root: HTMLElement | null = document.getElementById('ui'),
  ) {
    this.collapsed = typeof matchMedia === 'function' && matchMedia('(max-width: 760px)').matches;
    this.iconSlot = h('span', { class: 'hm-icon' });
    this.titleEl = h('span', { class: 'hm-title' }, tr('Safety heatmap'));
    this.toggleBtn = h(
      'button',
      {
        class: 'hm-toggle',
        type: 'button',
        'aria-expanded': String(!this.collapsed),
        onclick: () => this.setCollapsed(!this.collapsed),
      },
      this.iconSlot,
      this.titleEl,
    ) as HTMLButtonElement;
    this.closeBtn = h(
      'button',
      {
        class: 'hm-close',
        type: 'button',
        'aria-label': tr('Close'),
        title: tr('Close'),
        onclick: () => this.dismiss(),
      },
      svg('M6 6l12 12M18 6L6 18', 12),
    ) as HTMLButtonElement;

    // ---- Safety heatmap section
    this.crimeMetric = buildPills<CrimeMetric>('Metric', CRIME_METRICS, (k) => {
      this.m.setCrimeMetric(k);
      this.sync();
    });
    this.crimePreset = buildPills<CrimePresetName>('Preset', CRIME_PRESETS, (k) => {
      this.m.setCrimePreset(k);
      this.sync();
    });
    this.catLabel = h('span', {}, tr('Categories'));
    this.catBtn = h(
      'button',
      {
        class: 'hm-catbtn',
        type: 'button',
        'aria-expanded': 'false',
        'aria-label': tr('Show categories'),
        onclick: () => {
          this.catsOpen = !this.catsOpen;
          this.sync();
        },
      },
      this.catLabel,
      h('i'),
    ) as HTMLButtonElement;
    this.cats = h('div', { class: 'hm-classes', hidden: true, 'aria-label': tr('Offense classes') });
    this.crimeLow = h('span', {}, tr('Lower'));
    this.crimeHigh = h('span', {}, tr('Higher'));
    this.crimeCap = h('p', { class: 'hm-cap' });
    this.crimeNote = h('p', { class: 'hm-note' });
    const crimeLegend = h(
      'div',
      { class: 'hm-legend' },
      rampBar(CRIME_RAMP),
      h('div', { class: 'hm-ends' }, this.crimeLow, this.crimeHigh),
      this.crimeCap,
      this.crimeNote,
    );
    const crimeSec = h(
      'div',
      { class: 'hm-sec', 'data-hm': 'crime-heatmap' },
      this.crimeMetric.el,
      this.crimePreset.el,
      h('div', { class: 'hm-cats' }, this.catBtn, this.cats),
      crimeLegend,
    );

    // ---- Noise section
    this.noiseMode = buildPills<NoiseMode>('Noise mode', NOISE_MODE_LIST, (k) => {
      this.m.setNoiseMode(k);
      this.sync();
    });
    this.noiseOverlay = buildPills<'airport' | 'quiet'>(
      'Overlays',
      [
        ['airport', 'Airport noise zones'],
        ['quiet', 'Quiet areas'],
      ],
      (k) => {
        if (k === 'airport') this.m.setNoiseAirport(!this.m.noiseAirport);
        else this.m.setNoiseQuiet(!this.m.noiseQuiet);
        this.sync();
      },
    );
    this.noiseLow = h('span', {});
    this.noiseHigh = h('span', {});
    this.noiseCap = h('p', { class: 'hm-cap' });
    this.noiseNote = h('p', { class: 'hm-note' });
    const noiseSec = h(
      'div',
      { class: 'hm-sec', 'data-hm': 'noise-heatmap' },
      this.noiseMode.el,
      this.noiseOverlay.el,
      h(
        'div',
        { class: 'hm-legend' },
        rampBar(NOISE_RAMP),
        h('div', { class: 'hm-ends' }, this.noiseLow, this.noiseHigh),
        this.noiseCap,
        this.noiseNote,
      ),
    );

    // ---- Land prices section
    this.priceMetric = buildPills<PriceMetric>('Metric', PRICE_METRIC_LIST, (k) => {
      this.m.setPriceMetric(k);
      this.sync();
    });
    this.priceLow = h('span', {});
    this.priceHigh = h('span', {});
    this.priceCap = h('p', { class: 'hm-cap' });
    this.priceNote = h('p', { class: 'hm-note' });
    const priceSec = h(
      'div',
      { class: 'hm-sec', 'data-hm': 'price-heatmap' },
      this.priceMetric.el,
      h(
        'div',
        { class: 'hm-legend' },
        rampBar(PRICE_RAMP),
        h('div', { class: 'hm-ends' }, this.priceLow, this.priceHigh),
        this.priceCap,
        this.priceNote,
      ),
    );

    // ---- Livability section
    this.livPreset = buildPills<LivabilityPresetId>('Preset', LIVABILITY_PRESETS, (k) => {
      this.m.setLivabilityPreset(k);
      this.sync();
    });
    this.adjustLabel = h('span', {}, tr('Adjust weights'));
    this.adjustBtn = h(
      'button',
      {
        class: 'hm-catbtn',
        type: 'button',
        'aria-expanded': 'false',
        onclick: () => {
          this.weightsOpen = !this.weightsOpen;
          this.sync();
        },
      },
      this.adjustLabel,
      h('i'),
    ) as HTMLButtonElement;
    this.sliders = h('div', { class: 'hm-sliders', hidden: true });
    const sliderRows = {} as Record<
      LivabilityFactor,
      { row: HTMLElement; label: HTMLElement; input: HTMLInputElement; readout: HTMLElement }
    >;
    for (const [factor, labelKey] of FACTORS) {
      const label = h('span', {}, tr(labelKey));
      const readout = h('b', { class: 'hm-slider-readout' }, '');
      const input = h('input', {
        type: 'range',
        min: '0',
        max: '100',
        step: '1',
        value: '0',
        'aria-label': tr(labelKey),
        oninput: (e: Event) => {
          const v = +(e.target as HTMLInputElement).value;
          const w = { ...this.m.livabilityWeights, [factor]: Math.min(100, Math.max(0, v)) };
          this.m.setLivabilityWeights(w);
          this.sync();
        },
      }) as HTMLInputElement;
      const row = h('div', { class: 'hm-slider' }, h('div', { class: 'hm-slider-top' }, label, readout), input);
      this.sliders.append(row);
      sliderRows[factor] = { row, label, input, readout };
    }
    this.sliderRows = sliderRows;
    this.livLow = h('span', {}, tr('Less livable'));
    this.livHigh = h('span', {}, tr('More livable'));
    this.livCap = h('p', { class: 'hm-cap' });
    this.livNote = h('p', { class: 'hm-note' });
    const livSec = h(
      'div',
      { class: 'hm-sec', 'data-hm': 'livability-heatmap' },
      this.livPreset.el,
      h('div', { class: 'hm-cats' }, this.adjustBtn, this.sliders),
      h(
        'div',
        { class: 'hm-legend' },
        rampBar(LIVABILITY_RAMP),
        h('div', { class: 'hm-ends' }, this.livLow, this.livHigh),
        this.livCap,
        this.livNote,
      ),
    );

    this.sections = {
      'crime-heatmap': crimeSec,
      'noise-heatmap': noiseSec,
      'price-heatmap': priceSec,
      'livability-heatmap': livSec,
    };
    this.body = h('div', { class: 'hm-body' }, crimeSec, noiseSec, priceSec, livSec);
    this.el = h(
      'section',
      { id: 'heatmapbar', hidden: true, 'aria-label': tr('Safety heatmap filters') },
      h('div', { class: 'hm-head' }, this.toggleBtn, this.closeBtn),
      this.body,
    );
    this.el.classList.toggle('collapsed', this.collapsed);
    root?.append(this.el);
    onLang(() => this.relabel());
    this.sync();
  }

  private setCollapsed(v: boolean) {
    this.collapsed = v;
    this.sync();
  }

  private dismiss() {
    const id = this.m.active;
    if (id) this.m.toggle(id, false);
    this.sync();
  }

  /** Public alias used by the onChange hook. */
  update() {
    this.sync();
  }

  private fillClasses() {
    const classes = this.m.crimeData?.classes ?? [];
    const key = classes.join('|');
    if (key !== this.classesKey) {
      this.classesKey = key;
      this.classRows = classes.map((_, i) => {
        const input = h('input', {
          type: 'checkbox',
          onchange: (e: Event) => {
            const m = this.m.crimeMask.slice();
            m[i] = (e.target as HTMLInputElement).checked;
            this.m.setCrimeMask(m);
            this.sync();
          },
        }) as HTMLInputElement;
        const label = h('span', {}, crimeClassLabel(classes[i] ?? ''));
        const row = h('label', { class: 'hm-cl' }, input, label);
        return { row, input, label };
      });
      this.cats.replaceChildren(...this.classRows.map((c) => c.row));
    }
  }

  private relabel() {
    this.closeBtn.setAttribute('aria-label', tr('Close'));
    this.closeBtn.title = tr('Close');
    relabelPills(this.crimeMetric);
    relabelPills(this.crimePreset);
    this.catLabel.textContent = tr('Categories');
    this.crimeLow.textContent = tr('Lower');
    this.crimeHigh.textContent = tr('Higher');
    this.cats.setAttribute('aria-label', tr('Offense classes'));
    relabelPills(this.noiseMode);
    relabelPills(this.noiseOverlay);
    relabelPills(this.priceMetric);
    relabelPills(this.livPreset);
    this.adjustLabel.textContent = tr('Adjust weights');
    this.livLow.textContent = tr('Less livable');
    this.livHigh.textContent = tr('More livable');
    for (const [factor, labelKey] of FACTORS) {
      const r = this.sliderRows[factor];
      if (!r) continue;
      r.label.textContent = tr(labelKey);
      r.input.setAttribute('aria-label', tr(labelKey));
    }
    const classes = this.m.crimeData?.classes ?? [];
    for (let i = 0; i < this.classRows.length; i++)
      this.classRows[i].label.textContent = crimeClassLabel(classes[i] ?? '');
    this.sync();
  }

  private setPillState(g: PillGroup<string>, state: (key: string) => boolean) {
    for (const b of g.items) {
      const on = state(b.key);
      b.el.classList.toggle('on', on);
      b.el.setAttribute('aria-pressed', String(on));
    }
  }

  sync() {
    const active = this.m.active;
    const show = this.m.shown && !!active;
    this.el.hidden = !show;
    this.el.classList.toggle('collapsed', this.collapsed);
    if (!show || !active) return;

    this.toggleBtn.setAttribute('aria-expanded', String(!this.collapsed));
    this.toggleBtn.setAttribute('aria-label', tr(this.collapsed ? 'Show filters' : 'Hide filters'));
    this.titleEl.textContent = tr(LAYER_TITLE[active]);
    this.el.setAttribute('aria-label', tr(LAYER_ARIA[active]));
    if (this.iconLayer !== active) {
      this.iconLayer = active;
      this.iconSlot.replaceChildren(svg(iconPath(LAYER_ICON[active]), 15));
    }
    for (const id of Object.keys(this.sections) as HeatmapLayerId[]) this.sections[id].hidden = id !== active;

    if (active === 'crime-heatmap') {
      setPill(this.crimeMetric, this.m.crimeMetric, true);
      setPill(this.crimePreset, this.m.crimePreset === 'custom' ? '' : this.m.crimePreset, true);
      this.fillClasses();
      const classes = this.m.crimeData?.classes ?? [];
      for (let i = 0; i < this.classRows.length; i++) {
        const row = this.classRows[i];
        row.input.checked = !!this.m.crimeMask[i];
        row.label.textContent = crimeClassLabel(classes[i] ?? '');
      }
      this.cats.hidden = !this.catsOpen;
      this.catBtn.setAttribute('aria-expanded', String(this.catsOpen));
      this.catBtn.setAttribute('aria-label', tr(this.catsOpen ? 'Hide categories' : 'Show categories'));
      this.crimeNote.textContent = tr('Statistical overview of reported incidents, not live safety guidance.');
      const data = this.m.crimeData;
      const period = data ? crimePeriod(data.period) : '';
      const source = data?.source || tr('Reported incidents');
      this.crimeCap.textContent = `${source}${period ? `, ${period}` : ''} · ${tr('statistical overview')}`;
    } else if (active === 'noise-heatmap') {
      setPill(this.noiseMode, this.m.noiseMode, true);
      this.setPillState(this.noiseOverlay, (k) => (k === 'airport' ? this.m.noiseAirport : this.m.noiseQuiet));
      if (this.m.noiseMode === 'day') {
        this.noiseLow.textContent = '≤ 45 dB';
        this.noiseHigh.textContent = '≥ 75 dB';
      } else if (this.m.noiseMode === 'night') {
        this.noiseLow.textContent = '≤ 40 dB';
        this.noiseHigh.textContent = '≥ 65 dB';
      } else {
        this.noiseLow.textContent = tr('Low noise');
        this.noiseHigh.textContent = tr('Very loud');
      }
      this.noiseNote.textContent = tr('Strategic noise map (ZÚR), not live measurements.');
      const d = this.m.noiseData;
      const source = d?.source || 'IPR Praha';
      const period = d?.period ?? '';
      this.noiseCap.textContent = `${source}${period ? `, ${period}` : ''}`;
    } else if (active === 'price-heatmap') {
      setPill(this.priceMetric, this.m.priceMetric, true);
      const d = this.m.priceData;
      if (this.m.priceMetric === 'log') {
        this.priceLow.textContent = d ? fmtPrice(d.p05) : '—';
        this.priceHigh.textContent = d ? fmtPrice(d.p98) : '—';
      } else {
        this.priceLow.textContent = '−50%';
        this.priceHigh.textContent = '+100%';
      }
      this.priceNote.textContent = tr('Building-plot valuations, not asking prices or appraisals.');
      const source = d?.source || 'IPR Praha';
      this.priceCap.textContent = `${source}${d?.year ? `, ${d.year}` : ''}`;
    } else {
      const preset = this.m.livabilityPreset;
      setPill(this.livPreset, preset === 'custom' ? '' : preset, true);
      this.adjustBtn.setAttribute('aria-expanded', String(this.weightsOpen));
      this.sliders.hidden = !this.weightsOpen;
      this.adjustLabel.textContent = tr('Adjust weights');
      const avail = this.m.livabilityAvailable;
      const weights = this.m.livabilityWeights;
      const norm = normalizedWeights(weights, avail);
      for (const [factor] of FACTORS) {
        const r = this.sliderRows[factor];
        const ok = avail[factor];
        r.row.classList.toggle('hm-disabled', !ok);
        r.input.disabled = !ok;
        r.input.value = String(Math.round(weights[factor]));
        r.readout.textContent = ok ? `${Math.round(norm[factor] * 100)}%` : tr('Unavailable');
      }
      this.livCap.textContent = tr('Composite of available layers');
      this.livNote.textContent = tr('Weighted local index for comparison only; missing factors are renormalized.');
    }
  }
}

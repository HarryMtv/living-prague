import { h, svg } from './dom.ts';
import { crimeClassLabel, onLang, t as tr } from './i18n.ts';
import { CRIME_RAMP, crimePeriod, type CrimeMetric, type CrimePresetName } from '../live/crime-math.ts';
import type { CrimeHeatmap } from '../live/crime.ts';
import { layer, saveLayers } from '../live/layers.ts';
import { iconPath } from '../live/world.ts';

const METRICS: [CrimeMetric, string, string][] = [
  ['harm', 'Harm Index', 'Severity-weighted score'],
  ['perCapita', 'Per 1,000', 'Harm Index per 1,000 residents (smoothed)'],
  ['raw', 'Raw count', 'Unweighted incident count'],
];
const PRESETS: [CrimePresetName, string][] = [
  ['serious', 'Crimes (excl. minor)'],
  ['all', 'All incidents'],
  ['property', 'Property & theft'],
  ['violent', 'Violent & safety'],
  ['minor', 'Minor offenses'],
];

interface ClassRow {
  row: HTMLElement;
  input: HTMLInputElement;
  label: HTMLElement;
}

/** Top-left HUD for the Safety Heatmap layer: metric, presets, class checklist and legend. */
export class CrimeBar {
  el: HTMLElement;
  private toggleBtn: HTMLButtonElement;
  private titleEl: HTMLElement;
  private closeBtn: HTMLButtonElement;
  private body: HTMLElement;
  private metricEl: HTMLElement;
  private presetEl: HTMLElement;
  private metricBtns: { key: CrimeMetric; el: HTMLButtonElement; label: HTMLElement }[] = [];
  private presetBtns: { key: CrimePresetName; el: HTMLButtonElement; label: HTMLElement }[] = [];
  private catBtn: HTMLButtonElement;
  private catLabel: HTMLElement;
  private cats: HTMLElement;
  private classRows: ClassRow[] = [];
  private classesKey = '';
  private lowEl: HTMLElement;
  private highEl: HTMLElement;
  private capEl: HTMLElement;
  private noteEl: HTMLElement;
  private rampEl: HTMLElement;
  private collapsed = false;
  private catsOpen = false;

  constructor(
    private crime: CrimeHeatmap,
    root: HTMLElement | null = document.getElementById('ui'),
  ) {
    this.collapsed = typeof matchMedia === 'function' && matchMedia('(max-width: 760px)').matches;
    this.titleEl = h('span', { class: 'crime-title' }, tr('Safety heatmap'));
    this.toggleBtn = h(
      'button',
      {
        class: 'crime-toggle',
        type: 'button',
        'aria-expanded': String(!this.collapsed),
        onclick: () => this.setCollapsed(!this.collapsed),
      },
      svg(iconPath('shield'), 15),
      this.titleEl,
    );
    this.closeBtn = h(
      'button',
      {
        class: 'crime-close',
        type: 'button',
        'aria-label': tr('Close'),
        title: tr('Close'),
        onclick: () => this.dismiss(),
      },
      svg('M6 6l12 12M18 6L6 18', 12),
    );

    this.metricEl = h('div', { class: 'crime-pills', role: 'group', 'aria-label': tr('Metric') });
    for (const [key, label, hint] of METRICS) {
      const lbl = h('span', {}, tr(label));
      const btn = h(
        'button',
        {
          type: 'button',
          title: tr(hint),
          'aria-pressed': 'false',
          onclick: () => {
            this.crime.setMetric(key);
            this.sync();
          },
        },
        lbl,
      );
      this.metricBtns.push({ key, el: btn, label: lbl });
      this.metricEl.append(btn);
    }
    this.presetEl = h('div', { class: 'crime-pills', role: 'group', 'aria-label': tr('Preset') });
    for (const [key, label] of PRESETS) {
      const lbl = h('span', {}, tr(label));
      const btn = h(
        'button',
        {
          type: 'button',
          'aria-pressed': 'false',
          onclick: () => {
            this.crime.setPreset(key);
            this.sync();
          },
        },
        lbl,
      );
      this.presetBtns.push({ key, el: btn, label: lbl });
      this.presetEl.append(btn);
    }
    this.catLabel = h('span', {}, tr('Categories'));
    this.catBtn = h(
      'button',
      {
        class: 'crime-catbtn',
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
    );
    this.cats = h('div', { class: 'crime-classes', hidden: true });

    this.rampEl = h('span', {
      class: 'crime-ramp',
      'aria-hidden': 'true',
      style: `background:linear-gradient(90deg,${CRIME_RAMP.join(',')})`,
    });
    this.lowEl = h('span', {}, tr('Lower'));
    this.highEl = h('span', {}, tr('Higher'));
    this.capEl = h('p', { class: 'crime-cap' });
    this.noteEl = h(
      'p',
      { class: 'crime-note' },
      tr('Statistical overview of reported incidents, not live safety guidance.'),
    );

    this.body = h(
      'div',
      { class: 'crime-body' },
      this.metricEl,
      this.presetEl,
      h('div', { class: 'crime-cats' }, this.catBtn, this.cats),
      h(
        'div',
        { class: 'crime-legend' },
        this.rampEl,
        h('div', { class: 'crime-ends' }, this.lowEl, this.highEl),
        this.capEl,
        this.noteEl,
      ),
    );
    this.el = h(
      'section',
      { id: 'crimebar', hidden: true, 'aria-label': tr('Safety heatmap filters') },
      h('div', { class: 'crime-head' }, this.toggleBtn, this.closeBtn),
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
    layer('crime-heatmap').on = false;
    saveLayers();
    void this.crime.sync();
  }

  /** Public alias used by the onChange hook. */
  update() {
    this.sync();
  }

  private fillClasses() {
    const classes = this.crime.data?.classes ?? [];
    const key = classes.join('|');
    if (key === this.classesKey) return;
    this.classesKey = key;
    this.classRows = classes.map((raw, i) => {
      const input = h('input', {
        type: 'checkbox',
        onchange: (e: Event) => {
          const m = this.crime.mask.slice();
          m[i] = (e.target as HTMLInputElement).checked;
          this.crime.setMask(m);
          this.sync();
        },
      }) as HTMLInputElement;
      const label = h('span', {}, crimeClassLabel(raw));
      const row = h('label', { class: 'crime-cl' }, input, label);
      return { row, input, label };
    });
    this.cats.replaceChildren(...this.classRows.map((c) => c.row));
  }

  private relabel() {
    this.el.setAttribute('aria-label', tr('Safety heatmap filters'));
    this.titleEl.textContent = tr('Safety heatmap');
    this.closeBtn.setAttribute('aria-label', tr('Close'));
    this.closeBtn.title = tr('Close');
    this.metricEl.setAttribute('aria-label', tr('Metric'));
    for (let i = 0; i < this.metricBtns.length; i++) {
      const b = this.metricBtns[i],
        [key, label, hint] = METRICS[i];
      if (b.key !== key) continue;
      b.label.textContent = tr(label);
      b.el.title = tr(hint);
    }
    this.presetEl.setAttribute('aria-label', tr('Preset'));
    for (let i = 0; i < this.presetBtns.length; i++) {
      const b = this.presetBtns[i],
        [key, label] = PRESETS[i];
      if (b.key !== key) continue;
      b.label.textContent = tr(label);
    }
    this.catLabel.textContent = tr('Categories');
    this.lowEl.textContent = tr('Lower');
    this.highEl.textContent = tr('Higher');
    this.noteEl.textContent = tr('Statistical overview of reported incidents, not live safety guidance.');
    for (const c of this.classRows)
      c.label.textContent = crimeClassLabel(this.crime.data?.classes[this.classRows.indexOf(c)] ?? '');
    this.fillClasses();
    this.sync();
  }

  sync() {
    const c = this.crime;
    const show = c.shown;
    this.el.hidden = !show;
    if (!show) {
      this.el.classList.toggle('collapsed', this.collapsed);
      return;
    }
    this.fillClasses();
    this.el.classList.toggle('collapsed', this.collapsed);
    this.toggleBtn.setAttribute('aria-expanded', String(!this.collapsed));
    this.toggleBtn.setAttribute('aria-label', tr(this.collapsed ? 'Show filters' : 'Hide filters'));
    for (const b of this.metricBtns) {
      const on = c.metric === b.key;
      b.el.classList.toggle('on', on);
      b.el.setAttribute('aria-pressed', String(on));
    }
    const activePreset = c.preset;
    for (const b of this.presetBtns) {
      const on = activePreset === b.key;
      b.el.classList.toggle('on', on);
      b.el.setAttribute('aria-pressed', String(on));
    }
    c.mask.forEach((v, i) => {
      const row = this.classRows[i];
      if (row) row.input.checked = !!v;
    });
    this.cats.hidden = !this.catsOpen;
    this.catBtn.setAttribute('aria-expanded', String(this.catsOpen));
    this.catBtn.setAttribute('aria-label', tr(this.catsOpen ? 'Hide categories' : 'Show categories'));
    const classes = c.data?.classes ?? [];
    for (let i = 0; i < this.classRows.length; i++)
      this.classRows[i].label.textContent = crimeClassLabel(classes[i] ?? '');
    const period = c.data ? crimePeriod(c.data.period) : '';
    const source = c.data?.source || tr('Reported incidents');
    this.capEl.textContent = `${source}${period ? `, ${period}` : ''} · ${tr('statistical overview')}`;
  }
}

import type { CityEvent, Entity, Observation, SourceHealth, SourceRecord } from '../../../shared/model.ts';
import type { Nav } from '../live/nav.ts';
import type { NavBar } from './navbar.ts';
import { MOVING } from '../../../shared/model.ts';
import { toLat, toLon, toX, toZ } from '../../../shared/geo.ts';
import type { Engine } from '../engine/engine.ts';
import type { Live } from '../live/store.ts';
import type { Fleet, Track } from '../live/fleet.ts';
import type { World } from '../live/world.ts';
import { iconPath } from '../live/world.ts';
import {
  LAYERS,
  isLayerVisible,
  layer,
  layerOfEntity,
  layerOfEvent,
  saveLayers,
  setAllVisibleLayers,
} from '../live/layers.ts';
import { airSpeed, altitude, areaSqFt, boatSpeed, height, METRIC, speed, temp } from '../../../shared/units.ts';
import { ago, dayKey, fDay, fTime, fWhen, h, safeUrl, svg } from './dom.ts';
import type { Clock } from './clock.ts';
import type { NavMode, Pose } from '../engine/camera.ts';
import { isEscapeKey, isImeEvent, uiShortcut } from '../keys.ts';
import { DisplayOptions } from './options.ts';
import { CITY, ENGINE } from '../../../shared/city.ts';
import { recordOf, type BuildingRecord, type RecordsMeta } from '../live/records.ts';
import type { PastMaps } from '../live/pastmaps.ts';
import type { Future } from '../live/future.ts';
import type { Tours } from '../live/tours.ts';
import { HEATMAP_LAYER_IDS, type HeatmapLayerId, type HeatmapManager, type HeatmapPick } from '../live/heatmaps.ts';
import { cellMetrics, cellPercentile, crimePeriod, crimeTrend, presetMask } from '../live/crime-math.ts';
import { noiseLevelForMode } from '../live/noise-math.ts';
import { priceDeltaLabel, priceDeltaPct } from '../live/prices-math.ts';
import { normalizedWeights, type LivabilityFactor } from '../live/livability-math.ts';
import {
  aboutFormNote,
  aboutGettingAround,
  aboutLead,
  aboutStandingNote,
  agoPhrase,
  buildingCoreNote,
  buildingRestNote,
  cityTitle,
  crimeClassLabel,
  getLang,
  onLang,
  priceUnit,
  searchHint,
  setLang,
  t as tr,
  uiLocale,
  welcomeLead,
} from './i18n.ts';
const TEXT = CITY.text ?? {};
/** The signup belongs to the city's own address: a copy published somewhere else does not show it. */
const AT_HOME = (() => {
  if (!CITY.home) return true;
  try {
    return [new URL(CITY.home).hostname, 'localhost', '127.0.0.1'].includes(location.hostname);
  } catch {
    return false;
  }
})();

const I = {
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500',
  layers: 'M12 4l8 4.500-8 4.500-8-4.500zM4 13l8 4.500 8-4.500',
  places: 'M12 21c-4-5-6-8-6-11a6 6 0 1 1 12 0c0 3-2 6-6 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  camera:
    'M3 8a2 2 0 0 1 2-2h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  film: 'M4 6h16v12H4zM8 6v12M16 6v12M4 12h16',
  pulse: 'M3 12h4l3-7 4 14 3-7h4',
  x: 'M6 6l12 12M18 6L6 18',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  follow: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 3v4M12 17v4M3 12h4M17 12h4',
  feed: 'M4 6h16M4 12h16M4 18h10',
  moon: 'M19 14a8 8 0 1 1-9-9 6.500 6.500 0 0 0 9 9z',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.500 2h-15zM10 20.500h4',
  info: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 11v5M12 8v.1',
  cog: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM8 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5',
};
export interface Poi {
  n: string;
  k: string;
  x: number;
  z: number;
  w: number;
}
type Sel =
  | { t: 'entity'; id: string }
  | { t: 'event'; id: string }
  | {
      t: 'building';
      id?: string;
      name: string;
      x: number;
      z: number;
      top: number;
      base: number;
      rec?: BuildingRecord;
      recMeta?: RecordsMeta;
      /** said above the name in place of the neighbourhood */ kick?: string;
      /** where this shape comes from, when it is not the city's own model */ prov?: string;
    }
  | {
      t: 'place';
      name: string;
      kind: string;
      x: number;
      z: number;
      /** a tour stop's telling: text, the way on, picture (address, description, credit), a page to read, whose it is */ text?: string;
      next?: string | null;
      img?: [string, string, string] | null;
      more?: string | null;
      credit?: string;
      /** the last stop of a tour */ end?: boolean;
    }
  | { t: 'obs'; id: string }
  | { t: 'heatmap'; pick: HeatmapPick; x: number; z: number };
const BASIS: Record<string, string> = {
  observed: 'Observed',
  estimated: 'Estimated',
  scheduled: 'Scheduled, not confirmed',
  historical: 'Historical record',
  simulated: 'Simulated',
};
const STAT: Record<string, string> = {
  IN_TRANSIT_TO: 'Next stop',
  STOPPED_AT: 'Stopped at',
  INCOMING_AT: 'Arriving at',
};
const OCC: Record<string, string> = {
  EMPTY: 'empty',
  MANY_SEATS_AVAILABLE: 'many seats',
  FEW_SEATS_AVAILABLE: 'few seats',
  STANDING_ROOM_ONLY: 'standing room',
  CRUSHED_STANDING_ROOM_ONLY: 'packed',
  FULL: 'full',
  NOT_ACCEPTING_PASSENGERS: 'not boarding',
};
const COMP = (d: number) =>
  ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][
    Math.round((((d % 360) + 360) % 360) / 45) % 8
  ];
const get = (k: string, d: any) => {
    try {
      return JSON.parse(localStorage.getItem('lb.' + k) ?? 'null') ?? d;
    } catch {
      return d;
    }
  },
  put = (k: string, v: any) => {
    try {
      localStorage.setItem('lb.' + k, JSON.stringify(v));
    } catch {
      /* private mode */
    }
  };
const fmtNumPrice = (v: number, d = 0) => v.toLocaleString(uiLocale(), { maximumFractionDigits: d });

export class App {
  root = document.getElementById('ui')!;
  sel: Sel | null = null;
  private panel = h('aside', { class: 'panel', hidden: true, 'aria-label': tr('Details') });
  private drawer = h('section', { class: 'drawer', hidden: true });
  private open = '';
  private feedEl = h('ol', { class: 'feed' });
  private titleEl = h('h1', {}, cityTitle());
  private feedTitleEl = h('span', {}, tr('City activity'));
  private langBtn!: HTMLButtonElement;
  private clockEl = h('span', { class: 'clock' });
  private dateEl = h('span', { class: 'date' });
  private wxEl = h('span', { class: 'wx' });
  private status = h('button', { class: 'status', title: tr('Data sources'), onclick: () => this.toggle('sources') });
  private bar = h('div', { class: 'tbar' });
  private camHint = h('div', { id: 'camhint', hidden: true, role: 'status' });
  private toast = h('div', { class: 'toast', role: 'status' });
  poi: Poi[] = [];
  streets: [string, number, number][] = [];
  hoods: { n: string; x: number; y: number; a: number; r: [number, number][] }[] = [];
  ambient = false;
  private feedOpen: boolean = get('feed', innerWidth > 760 && innerHeight > 520);
  private panelT = 0;
  private lastPanel = '';
  notify: boolean = get('notify', false);
  hood: string | null = null;
  constructor(
    private en: Engine,
    private live: Live,
    private fleet: Fleet,
    private world: World,
    private clock: Clock,
    private hooks: {
      radar: () => void;
      drawHood: (r: [number, number][] | null) => void;
      plain: (on: boolean) => void;
      overlays?: () => void;
      past?: PastMaps;
      future?: Future;
      tours?: Tours;
      heatmaps?: HeatmapManager;
      walk?: { nav: Nav; bar: NavBar };
    },
  ) {
    this.opts = new DisplayOptions(en, this.panel);
    en.rig.fpsFov = Number(get('fpsFov', 56)) || 56;
    en.rig.fpsSpeed = Number(get('fpsSpeed', 1)) || 1;
    en.rig.fpsSens = Number(get('fpsSens', 1)) || 1;
    en.rig.collisions = get('fpsCol', true) !== false;
    en.rig.headBob = get('fpsBob', true) !== false;
    const btn = (id: string, icon: string, label: string, fn?: () => void) =>
      h(
        'button',
        {
          class: 'ib',
          id: 'b-' + id,
          title: tr(label),
          'aria-label': tr(label),
          onclick: fn ?? (() => this.toggle(id)),
        },
        svg(icon),
      );
    this.langBtn = h(
      'button',
      {
        class: 'ib',
        id: 'b-lang',
        style: 'font:600 11px var(--sans);letter-spacing:.04em',
        title: getLang() === 'cs' ? 'Switch to English' : 'Přepnout do češtiny',
        'aria-label': tr('Language'),
        onclick: () => setLang(getLang() === 'cs' ? 'en' : 'cs'),
      },
      getLang() === 'cs' ? 'EN' : 'CS',
    );
    this.root.append(
      h(
        'header',
        { class: 'mast' },
        this.titleEl,
        this.byline(),
        h('p', {}, this.clockEl, this.dateEl),
        h('p', {}, this.wxEl),
      ),
      h(
        'nav',
        { class: 'rail', 'aria-label': tr('Tools') },
        btn('search', I.search, 'Search  /'),
        btn('layers', I.layers, 'Layers  L'),
        btn('places', I.places, 'Places & saved views  P'),
        btn('camera', I.camera, 'Camera & controls (beta)  F / G'),
        btn('time', I.moon, 'Time of day & playback  T'),
        btn('ambient', I.film, 'Ambient mode  M', () => this.setAmbient(!this.ambient)),
        hooks.walk?.nav.supported
          ? btn('locate', I.follow, 'Show where I am', () => void hooks.walk!.nav.show())
          : null,
        this.langBtn,
        btn('settings', I.cog, 'Settings'),
        btn('about', I.info, 'About  ?'),
      ),
      h(
        'section',
        { class: 'feedbox', 'aria-label': tr('City activity') },
        h(
          'button',
          {
            class: 'feedhead',
            'aria-expanded': String(this.feedOpen),
            onclick: (e: Event) => {
              this.feedOpen = !this.feedOpen;
              put('feed', this.feedOpen);
              (e.currentTarget as HTMLElement).setAttribute('aria-expanded', String(this.feedOpen));
              this.feedEl.hidden = !this.feedOpen;
            },
          },
          this.feedTitleEl,
          h('i'),
        ),
        this.feedEl,
      ),
      this.drawer,
      this.panel,
      this.bar,
      this.camHint,
      this.status,
      this.toast,
    );
    en.rig.onNavMode = (m) => {
      document.body.classList.toggle('freecam', m !== 'orbit');
      document.getElementById('b-camera')?.classList.toggle('on', m !== 'orbit' || this.open === 'camera');
      this.renderCamHint();
      if (this.open === 'camera') this.renderCamera();
    };
    onLang(() => this.applyLang());
    let timeMode = '';
    this.feedEl.hidden = !this.feedOpen;
    live.onObs.push(() => this.renderFeed());
    live.onEvents.push((a, snap) => {
      this.renderFeed();
      if (!snap && this.notify) this.pushNotes(a);
    });
    live.onState.push(() => this.renderStatus());
    setInterval(() => {
      this.renderStatus();
      this.renderFeed();
      if (this.open === 'sources' || this.open === 'places') return;
    }, 15000);
    setInterval(() => this.renderMast(), 1000);
    clock.onChange.push(() => {
      this.renderMast();
      this.renderBar();
      const m = `${clock.isLive}|${clock.preview ?? ''}|${clock.lightOffset == null}`;
      if (m !== timeMode) {
        timeMode = m;
        if (this.open === 'time') this.renderTime();
      }
    });
    live.onEnv.push(() => this.renderMast());
    en.rig.onFollowLost = () => this.refreshPanel(true);
    addEventListener('keydown', (e) => this.key(e));
    let idle: any;
    const wake = () => {
      document.body.classList.remove('idle');
      clearTimeout(idle);
      if (this.ambient)
        idle = setTimeout(() => {
          if (this.ambient && !this.open && !this.sel) document.body.classList.add('idle');
        }, 3500);
      else this.armAutoAmbient();
    };
    addEventListener('pointermove', wake);
    addEventListener('keydown', wake);
    addEventListener('pointerdown', wake);
    addEventListener('wheel', wake, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !this.ambient) this.armAutoAmbient();
    });
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && this.ambient) this.setAmbient(false);
    });
    en.rig.onUser = () => {
      if (this.ambient) this.cineHold = performance.now() + 25000;
    };
    this.renderMast();
    this.renderBar();
    this.renderStatus();
    this.armAutoAmbient();
  }
  private cineHold = 0;
  private opts: DisplayOptions;
  say(s: string) {
    this.toast.textContent = s;
    this.toast.classList.add('on');
    clearTimeout((this.toast as any).t);
    (this.toast as any).t = setTimeout(() => this.toast.classList.remove('on'), 2800);
  }
  private key(e: KeyboardEvent) {
    if (isImeEvent(e)) return;
    if ((e.target as HTMLElement).closest?.('input:not([type=range]):not([type=checkbox]),textarea')) {
      if (isEscapeKey(e)) this.close();
      return;
    }
    const act = uiShortcut(e);
    if (!act) return;
    switch (act) {
      case 'search':
        e.preventDefault();
        this.toggle('search');
        break;
      case 'about':
        this.toggle('about');
        break;
      case 'layers':
        this.toggle('layers');
        break;
      case 'places':
        this.toggle('places');
        break;
      case 'time':
        this.toggle('time');
        break;
      case 'ambient':
        this.setAmbient(!this.ambient);
        break;
      case 'bare':
        document.body.classList.toggle('bare');
        break;
      case 'underground':
        this.underground(!this.fleet.xray);
        break;
      case 'north':
        this.en.rig.flyTo({ az: 0 }, 0.8);
        break;
      case 'fly':
        this.setCamMode(this.en.rig.navMode === 'fly' ? 'orbit' : 'fly');
        break;
      case 'walk':
        this.setCamMode(this.en.rig.navMode === 'walk' ? 'orbit' : 'walk');
        break;
      case 'escape':
        if (this.opts.back()) return;
        if (this.ambient) this.setAmbient(false);
        else if (this.open) this.close();
        else if (this.en.rig.navMode !== 'orbit') this.setCamMode('orbit');
        else this.select(null);
        break;
    }
  }
  private setCamMode(m: NavMode) {
    this.en.rig.setNavMode(m);
    this.say(tr(m === 'fly' ? 'Fly mode' : m === 'walk' ? 'Walk mode' : 'Orbit mode'));
  }
  underground(on: boolean) {
    this.fleet.xray = on ? 1 : 0;
    this.say(tr(on ? 'Underground view' : 'Surface view'));
  }
  private applyLang() {
    this.titleEl.textContent = cityTitle();
    this.byline();
    this.feedTitleEl.textContent = tr('City activity');
    this.status.title = tr('Data sources');
    this.langBtn.textContent = getLang() === 'cs' ? 'EN' : 'CS';
    this.langBtn.title = getLang() === 'cs' ? 'Switch to English' : 'Přepnout do češtiny';
    for (const [id, lbl] of [
      ['search', 'Search  /'],
      ['layers', 'Layers  L'],
      ['places', 'Places & saved views  P'],
      ['camera', 'Camera & controls (beta)  F / G'],
      ['time', 'Time of day & playback  T'],
      ['ambient', 'Ambient mode  M'],
      ['locate', 'Show where I am'],
      ['settings', 'Settings'],
      ['about', 'About  ?'],
    ] as const) {
      const b = document.getElementById('b-' + id);
      if (b) {
        b.title = tr(lbl);
        b.setAttribute('aria-label', tr(lbl));
      }
    }
    this.feedKey = '';
    this.lastPanel = '';
    this.renderMast();
    this.renderStatus();
    this.renderFeed();
    this.renderBar();
    this.renderCamHint();
    this.pastNote();
    if (this.sel) this.refreshPanel(true);
    if (this.open) {
      const id = this.open;
      this.open = '';
      this.toggle(id);
    }
  }
  // ------------------------------------------------------------ masthead
  private renderMast() {
    const t = this.clock.now();
    this.clockEl.textContent = fTime(t);
    this.dateEl.textContent = new Date(t).toLocaleDateString(uiLocale(), {
      timeZone: CITY.tz,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
    const w = this.clock.weather(),
      tide = this.live.get('tide'),
      p: string[] = [];
    if (w?.tempC != null) p.push(temp(w.tempC));
    if (w?.text) p.push(tr(String(w.text)));
    else if (w?.wx) p.push(tr(w.wx));
    if (w?.windMps > 5)
      p.push(
        getLang() === 'cs'
          ? `${tr(COMP(w.windDir ?? 0))} vítr ${speed(w.windMps)}`
          : `${COMP(w.windDir ?? 0)} wind ${speed(w.windMps)}`,
      );
    if (tide?.trend && this.clock.isLive) p.push(`tide ${tide.trend}`);
    this.wxEl.textContent = p.join(' · ').replace(/^(-?\d+°) · (.)/, (_m, a, b) => `${a} · ${b.toUpperCase()}`);
  }
  private renderStatus() {
    const hs = [...this.live.health.values()].filter((x) => x.state !== 'dormant'),
      bad = hs.filter((x) => x.state === 'error' || x.state === 'stale').length,
      s = this.status;
    s.className = 'status ' + (!this.live.connected ? 'off' : bad > hs.length * 0.25 ? 'warn' : 'ok');
    const mv = [...this.fleet.tracks.values()].length,
      okN = hs.filter((x) => x.state === 'ok').length;
    s.replaceChildren(
      h('i'),
      !this.live.connected
        ? tr('Reconnecting…')
        : getLang() === 'cs'
          ? `${mv.toLocaleString('cs-CZ')} v pohybu · ${okN} živých zdrojů${layer('traffic').on ? ' · auta simulována' : ''}`
          : `${mv.toLocaleString()} moving · ${okN} sources live${layer('traffic').on ? ' · street cars simulated' : ''}`,
    );
  }
  // ------------------------------------------------------------ feed
  private feedItems() {
    const now = this.clock.now(),
      out: { t: number; id: string; text: string; sub: string; w: number; act: () => void; c: string; icon: string }[] =
        [];
    const list = this.clock.isLive ? [...this.live.obs.values()] : this.clock.pastObs;
    for (const o of list)
      if (!this.hood || (o.lat != null && this.inHood(o.lon!, o.lat)))
        out.push({
          t: o.t,
          id: o.id,
          text: o.text,
          sub:
            o.certainty === 'observed'
              ? ''
              : tr(o.certainty === 'correlation' ? 'Coincidence in the data' : 'Inferred'),
          w: o.weight,
          act: () => this.select({ t: 'obs', id: o.id }, true),
          c: 'o-' + o.certainty,
          icon: o.kind,
        });
    for (const e of this.live.events.values()) {
      if (e.t > now + 60e3) continue;
      if (
        e.severity < 1 &&
        !(
          this.world.isLive(e, now) &&
          (!e.end || !e.start || e.end - e.start < 5 * 3600e3) &&
          ['sports', 'concert', 'theater', 'festival', 'fireworks', 'parade', 'market', 'satellite-pass'].includes(
            e.kind,
          )
        )
      )
        continue;
      if (e.basis === 'historical' || (e.start && e.start > now + 3 * 3600e3) || (e.end && e.end < now)) continue;
      if (now - Math.max(e.t, e.start ?? 0) > 36 * 3600e3 && e.severity < 2) continue;
      const l = layerOfEvent(e);
      if (!l || (!l.on && e.severity < 2)) continue;
      if (this.hood && (e.lat == null || !this.inHood(e.lon!, e.lat))) continue;
      out.push({
        t: Math.min(now, Math.max(e.t, e.start && e.start <= now ? e.start : 0)),
        id: e.id,
        text: e.title,
        sub: e.place && !e.title.includes(e.place) ? e.place : '',
        w: 0.3 + e.severity * 0.18 + (this.world.isLive(e, now) ? 0.1 : 0),
        act: () => this.select({ t: 'event', id: e.id }, true),
        c: 'sev' + e.severity,
        icon: l.icon,
      });
    }
    const seen = new Set<string>();
    return out
      .sort((a, b) => b.w * 2.4 - (now - b.t) / 7.2e6 - (a.w * 2.4 - (now - a.t) / 7.2e6))
      .filter((x) => {
        const k = x.text.slice(0, 46);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 24)
      .sort((a, b) => b.t - a.t);
  }
  private feedKey = '';
  renderFeed() {
    if (this.feedEl.hidden) return;
    const items = this.feedItems(),
      now = this.clock.now(),
      key = items.map((i) => i.id + i.text).join('|') + this.hood;
    if (key !== this.feedKey) {
      const had = new Set([...this.feedEl.children].map((c) => (c as any).k));
      this.feedKey = key;
      this.feedEl.replaceChildren(
        ...items.map((i) => {
          const li = h(
            'li',
            { class: i.c + (had.size && !had.has(i.id) ? ' new' : '') },
            h(
              'button',
              { onclick: i.act },
              h('time', {}, ago(now - i.t)),
              h('span', {}, i.text, i.sub ? h('em', {}, i.sub) : null),
            ),
          );
          (li as any).k = i.id;
          (li as any).ts = i.t;
          return li;
        }),
      );
      if (!items.length) this.feedEl.append(h('li', { class: 'quiet' }, tr('Nothing notable right now.')));
    } else
      for (const li of this.feedEl.children) {
        const tm = li.querySelector('time');
        if (tm) tm.textContent = ago(now - (li as any).ts);
      }
  }
  // ------------------------------------------------------------ selection
  select(s: Sel | null, fly = false) {
    this.sel = s;
    this.fleet.selected = s?.t === 'entity' ? s.id : null;
    this.world.selected = s && (s.t === 'entity' || s.t === 'event') ? s.id : null;
    this.hooks.heatmaps?.highlight(s?.t === 'heatmap' ? s.pick : null);
    this.world.invalidate();
    this.lastPanel = '';
    if (!s) {
      this.panel.hidden = true;
      if (this.en.rig.follow) this.en.rig.follow = null;
      return;
    }
    const p = this.where(s);
    if (fly && p) {
      const d = this.en.rig.goal.dist;
      this.en.rig.flyTo({
        x: p[0],
        z: p[1],
        dist: Math.min(
          d,
          s.t === 'entity' && MOVING.has((this.live.entities.get(s.id)?.kind ?? 'other') as any) ? 1800 : 2600,
        ),
      });
      if (s.t === 'entity' && this.fleet.tracks.has(s.id)) setTimeout(() => this.follow(), 60);
    }
    this.refreshPanel(true);
  }
  private where(s: Sel): [number, number] | null {
    if (s.t === 'entity') {
      const t = this.fleet.tracks.get(s.id);
      if (t) return [t.x, t.z];
      const e = this.live.entities.get(s.id);
      return e ? [toX(e.lon), toZ(e.lat)] : null;
    }
    if (s.t === 'event') {
      const e = this.live.events.get(s.id);
      if (!e) return null;
      const v = e.props.venue ? this.world.venues.get(String(e.props.venue)) : null;
      return e.lat != null ? [toX(e.lon!), toZ(e.lat)] : v ? [toX(v.lon), toZ(v.lat)] : null;
    }
    if (s.t === 'obs') {
      const o = this.live.obs.get(s.id) ?? this.clock.pastObs.find((x) => x.id === s.id);
      return o?.lat != null ? [toX(o.lon!), toZ(o.lat)] : null;
    }
    return [s.x, s.z];
  }
  /** A way to walk to what is selected, when it stays put. */
  private walkTo(s: Sel): HTMLElement | null {
    const bar = this.hooks.walk?.bar;
    if (!bar) return null;
    let name = '';
    if (s.t === 'entity') {
      const e = this.live.entities.get(s.id);
      if (!e || MOVING.has(e.kind as any)) return null;
      name = e.label;
    } else if (s.t === 'event') name = this.live.events.get(s.id)?.title ?? '';
    else if (s.t === 'obs' || s.t === 'heatmap') return null;
    else name = s.name;
    const p = this.where(s),
      b = p ? bar.button(p[0], p[1], name || tr('Destination ahead')) : null;
    return b ? h('div', { class: 'acts walkto' }, b) : null;
  }
  // ---- ride along: the camera sits low behind a vehicle and turns as it turns, until the visitor takes the camera back
  private riding: string | null = null;
  private rideTimer: ReturnType<typeof setInterval> | null = null;
  private rideOpened = false;
  ride() {
    if (this.sel?.t !== 'entity') return;
    const id = this.sel.id,
      rig = this.en.rig,
      t0 = this.fleet.tracks.get(id);
    if (!t0) return;
    // high enough to see over the roofs beside a street; a plane or a ferry has open air and wants more room
    const air = t0.kind === 'aircraft' || t0.kind === 'helicopter',
      sea = t0.kind === 'ferry' || t0.kind === 'vessel';
    rig.startFollow(() => this.fleet.pos(id));
    rig.goal.dist = air ? 420 : sea ? 260 : 240;
    rig.goal.tilt = air ? 18 : sea ? 24 : 38;
    this.riding = id;
    if (!this.rideTimer) {
      this.en.r.domElement.addEventListener('pointerdown', () => {
        this.riding = null;
      });
      this.rideTimer = setInterval(() => {
        const t = this.riding ? this.fleet.tracks.get(this.riding) : null;
        if (!t || !rig.follow) {
          if (this.riding) {
            this.riding = null;
            this.refreshPanel(true);
          }
          if (this.rideOpened) {
            this.rideOpened = false;
            this.underground(false);
          }
          return;
        }
        rig.goal.az = rig.pose.az + ((((t.hd - rig.pose.az) % 360) + 540) % 360) - 180; // the short way round
        // while the vehicle is in a tunnel the ground is opened up so it can be seen, and closed again when it comes out
        const under = t.u === 1;
        if (under && !this.fleet.xray) {
          this.underground(true);
          this.rideOpened = true;
        } else if (!under && this.rideOpened) {
          this.rideOpened = false;
          this.underground(false);
        }
      }, 120);
    }
    this.refreshPanel(true);
  }
  follow() {
    if (this.sel?.t !== 'entity') return;
    const id = this.sel.id;
    this.en.rig.startFollow(() => this.fleet.pos(id));
    if (this.en.rig.goal.dist > 5200) this.en.rig.goal.dist = 1900;
    this.refreshPanel(true);
  }
  tick(now: number) {
    if (this.sel?.t !== 'heatmap' && now - this.panelT > 900) {
      this.panelT = now;
      this.refreshPanel(false);
    }
    if (this.en.rig.navMode !== 'orbit') {
      const alt = this.camHint.querySelector('.calt');
      if (alt) alt.textContent = `${Math.round(this.en.rig.altitude)} m`;
    }
    if (this.ambient && now > this.cineHold && now > this.cineNext) this.cinematic(now);
  }
  private row(k: string, v: any) {
    return v == null || v === '' ? null : h('div', { class: 'row' }, h('dt', {}, k), h('dd', {}, v));
  }
  private refreshPanel(force: boolean) {
    const s = this.sel;
    if (!s) return;
    let body: (Node | null)[] = [];
    if (s.t === 'entity') {
      const e = this.live.entities.get(s.id) ?? this.fleet.tracks.get(s.id)?.e;
      if (!e) {
        this.panel.replaceChildren(this.xbtn(), h('p', { class: 'gone' }, tr('No longer reporting.')));
        return;
      }
      body = this.entity(e);
    } else if (s.t === 'event') {
      const e = this.live.events.get(s.id);
      if (!e) {
        this.select(null);
        return;
      }
      body = this.event(e);
    } else if (s.t === 'obs') {
      const o = this.live.obs.get(s.id) ?? this.clock.pastObs.find((x) => x.id === s.id);
      if (!o) {
        this.select(null);
        return;
      }
      body = this.obs(o);
    } else if (s.t === 'heatmap') {
      const b = this.heatmapCard(s);
      if (!b) {
        this.select(null);
        return;
      }
      body = b;
    } else body = this.place(s);
    const keep = this.panel.querySelector('.async');
    const key = body.map((b) => b?.textContent ?? '').join('¦') + (this.en.rig.follow ? 1 : 0);
    if (!force && key === this.lastPanel) return;
    this.lastPanel = key;
    this.panel.hidden = false;
    const y = this.panel.scrollTop;
    this.panel.replaceChildren(this.xbtn(), ...(body.filter(Boolean) as Node[]));
    {
      const w = this.walkTo(s);
      if (w) this.panel.append(w);
    }
    if (keep && !force) this.panel.append(keep);
    else if (s.t === 'entity' || s.t === 'event' || s.t === 'place' || s.t === 'building') void this.extra(s);
    this.panel.scrollTop = force ? 0 : y;
    if (s.t === 'building') this.opts.offer(s.id, () => this.sel === s);
  }
  private xbtn() {
    return h('button', { class: 'x', 'aria-label': tr('Close'), onclick: () => this.select(null) }, svg(I.x, 14));
  }
  private prov(source: string, t: number, basis: string) {
    const now = this.clock.now(),
      a = now - t,
      hs = this.live.health.get(source);
    return h(
      'p',
      { class: 'prov' + (basis !== 'observed' ? ' soft' : '') },
      h('b', {}, tr(BASIS[basis] ?? basis)),
      a > -60e3 && a < 400 * 86400e3 ? ` · ${agoPhrase(ago(a))}` : '',
      ` · ${this.srcName(source)}`,
      hs?.state === 'stale' || hs?.state === 'error' ? h('em', {}, ' · ' + tr('source not responding')) : '',
    );
  }
  private names = new Map<string, string>();
  private srcName(id: string) {
    return this.names.get(id) ?? id;
  }
  setNames(l: SourceRecord[]) {
    for (const r of l) this.names.set(r.id, r.name);
  }
  private entity(e: Entity): (Node | null)[] {
    const cs = getLang() === 'cs',
      p = e.props as any,
      air = e.kind === 'aircraft' || e.kind === 'helicopter',
      mv = MOVING.has(e.kind),
      rows: (Node | null)[] = [];
    let title = e.label,
      kick = tr(layerOfEntity(e)?.name ?? e.kind);
    const trk = this.fleet.tracks.get(e.id);
    if (air) {
      kick = p.typeName ?? p.type ?? tr(e.kind === 'helicopter' ? 'Helicopter' : 'Aircraft');
      rows.push(
        p.from || p.to ? this.row(tr('Route'), [p.from, p.to].filter(Boolean).join(' → ')) : null,
        this.row(
          tr('Altitude'),
          p.onGround
            ? tr('On the ground')
            : e.alt != null
              ? `${altitude(e.alt)}${p.vr > 1.5 ? (cs ? ', stoupá' : ', climbing') : p.vr < -1.5 ? (cs ? ', klesá' : ', descending') : ''}`
              : null,
        ),
        this.row(tr('Speed'), e.speed ? airSpeed(e.speed) : null),
        this.row(tr('Heading'), e.heading != null ? tr(COMP(e.heading)) : null),
        this.row(tr('Callsign'), p.callsign !== title ? p.callsign : null),
      );
    } else if (e.kind === 'vessel') {
      kick = p.class ? `${p.class[0].toUpperCase()}${p.class.slice(1)} vessel` : tr('Vessel');
      rows.push(
        this.row(tr('Status'), p.status),
        this.row(tr('Destination'), p.dest),
        this.row(tr('Speed'), e.speed != null ? boatSpeed(e.speed) : null),
        this.row(tr('Length'), p.length ? `${Math.round(p.length)} m` : null),
      );
    } else if (mv) {
      kick = tr(
        (
          {
            subway: 'Subway',
            lightrail: 'Trolley',
            commuter: 'Commuter rail',
            bus: 'Bus',
            silverline: 'Silver Line',
            ferry: 'Ferry',
            shuttle: 'Shuttle',
            amtrak: 'Amtrak',
          } as any
        )[e.kind] ?? e.kind,
      );
      title = ['Red', 'Orange', 'Blue'].includes(p.route)
        ? `${p.route} Line`
        : /^Green/.test(p.route)
          ? `Green Line ${p.route.slice(-1)}`
          : p.route === 'Mattapan'
            ? 'Mattapan trolley'
            : e.label;
      rows.push(
        this.row(tr('Toward'), p.to),
        this.row(tr(STAT[p.status] ?? 'Stop'), p.stop),
        this.row(tr('Crowding'), OCC[p.occupancy] ? tr(OCC[p.occupancy]) : null),
        this.row(tr('Car'), p.vehicle),
        this.row(tr('Train'), p.train),
        this.row(tr('Speed'), e.speed ? speed(e.speed) : null),
        trk?.u === 1 ? this.row(tr('Position'), tr('Underground')) : null,
      );
    } else if (e.kind === 'bikeshare') {
      kick = TEXT.bikeshare ?? tr('Bike share docks');
      rows.push(
        this.row(tr('Bikes'), `${p.bikes ?? 0}${p.ebikes ? `, ${p.ebikes} ${cs ? 'elektro' : 'electric'}` : ''}`),
        this.row(tr('Open docks'), p.docks),
        this.row(tr('Status'), p.status),
      );
    } else if (e.kind === 'station') {
      kick = tr('Station');
      rows.push(
        h(
          'div',
          { class: 'lines' },
          ...(p.names ?? p.lines ?? []).map((n: string, i: number) =>
            h('span', { style: `--c:${/^#[0-9a-f]{3,8}$/i.test(p.colors?.[i] ?? '') ? p.colors[i] : '#777'}` }, n),
          ),
        ),
        this.row(tr('Status'), p.status ? tr(p.status) : null),
        this.row(tr('Accessible'), p.accessible == null ? null : tr(p.accessible ? 'Yes' : 'No')),
      );
    } else {
      for (const r of (p.readings ?? []).slice(0, 10))
        rows.push(this.row(r.name, `${r.value}${r.unit ? ' ' + r.unit : ''}`));
      for (const [k, v] of Object.entries(p))
        if (
          ![
            'readings',
            'color',
            'image',
            'url',
            'layer',
            'venue',
            'colors',
            'lines',
            'names',
            'modes',
            'stopId',
            'path',
            'attribution',
            'lat',
            'lon',
          ].includes(k) &&
          (typeof v === 'string' || typeof v === 'number') &&
          rows.length < 10
        )
          rows.push(
            this.row(
              k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
              String(v),
            ),
          );
      if (e.kind === 'venue') kick = tr('Venue');
    }
    const img = safeUrl(p.image),
      url = safeUrl(p.url);
    return [
      h('p', { class: 'kick' }, kick),
      h('h2', {}, title),
      img
        ? h(
            'figure',
            {},
            h('img', {
              src: '/api/img?u=' + encodeURIComponent(img) + '&t=' + Math.floor(Date.now() / 60000),
              alt: e.label,
              loading: 'lazy',
            }),
            p.attribution ? h('figcaption', {}, p.attribution) : null,
          )
        : null,
      h('dl', {}, ...(rows.filter(Boolean) as Node[])),
      mv
        ? h(
            'div',
            { class: 'acts' },
            this.en.rig.follow
              ? h(
                  'button',
                  {
                    onclick: () => {
                      this.en.rig.follow = null;
                      this.refreshPanel(true);
                    },
                  },
                  tr('Stop following'),
                )
              : h('button', { class: 'pri', onclick: () => this.follow() }, tr('Follow')),
            h(
              'button',
              { onclick: () => this.ride(), title: tr('Follow from just behind, turning as it turns') },
              tr(this.riding === e.id ? 'Riding' : 'Ride along'),
            ),
            url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, tr('More')) : null,
          )
        : h(
            'div',
            { class: 'acts' },
            h('button', { onclick: () => this.fly(e.lon, e.lat) }, tr('Go there')),
            url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, tr('More')) : null,
          ),
      this.prov(e.source, e.t, e.basis),
      air
        ? h(
            'p',
            { class: 'note' },
            cs
              ? 'Výška nad 250 m je ve scéně zkrácena. Trasy vycházejí z komunitních jízdních řádů a mohou být nepřesné.'
              : (METRIC
                  ? 'Altitude is compressed in the scene above 250 m.'
                  : 'Altitude is compressed in the scene above 800 ft.') +
                  ' Routes are community schedules and can be wrong.',
          )
        : null,
    ];
  }
  private event(e: CityEvent): (Node | null)[] {
    const p = e.props as any,
      now = this.clock.now(),
      url = safeUrl(e.url),
      when = e.start
        ? (p.allDay ? fDay(e.start) : fWhen(e.start, now)) +
          (e.end && e.end > e.start + 60e3 && e.end - e.start < 40 * 86400e3 && !p.allDay
            ? ` – ${dayKey(e.end) === dayKey(e.start) ? fTime(e.end) : fWhen(e.end, now)}`
            : '')
        : null;
    const skip = [
      'venue',
      'path',
      'polygon',
      'state',
      'color',
      'layer',
      'home',
      'away',
      'score',
      'allDay',
      'league',
      'period',
      'url',
      'image',
      'approx',
    ];
    const kick = tr(e.kind === '311' ? '311 request' : (e.kind[0].toUpperCase() + e.kind.slice(1)).replace(/-/g, ' '));
    return [
      h(
        'p',
        { class: 'kick' },
        p.league ?? kick,
        this.world.isLive(e, now) ? h('b', { class: 'live' }, tr('now')) : null,
      ),
      h('h2', {}, e.title),
      p.home && p.away && p.score
        ? h('p', { class: 'score' }, String(p.score), p.period ? h('em', {}, String(p.period)) : null)
        : null,
      e.detail ? h('p', { class: 'detail' }, e.detail) : null,
      h(
        'dl',
        {},
        ...([
          this.row(tr('When'), when),
          this.row(tr('Where'), e.place),
          ...Object.entries(p)
            .filter(([k, v]) => !skip.includes(k) && (typeof v === 'string' || typeof v === 'number'))
            .slice(0, 5)
            .map(([k, v]) =>
              this.row(
                k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
                String(v),
              ),
            ),
          p.approx ? this.row(tr('Location'), tr('Approximate by design')) : null,
        ].filter(Boolean) as Node[]),
      ),
      h(
        'div',
        { class: 'acts' },
        this.where({ t: 'event', id: e.id })
          ? h('button', { onclick: () => this.select({ t: 'event', id: e.id }, true) }, tr('Go there'))
          : null,
        url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, tr('Source')) : null,
      ),
      this.prov(e.source, e.t, e.basis),
      e.kind === 'crime-report' || e.kind === 'fire-report' || e.kind === 'crash'
        ? h(
            'p',
            { class: 'note' },
            tr('A published record of the past, delayed and generalized. It is not an active emergency.'),
          )
        : null,
    ];
  }
  private obs(o: Observation): (Node | null)[] {
    const C = {
      observed: 'Observed fact',
      correlation: 'Correlation: these happened together. One may not have caused the other',
      inferred: 'Inferred explanation: a plausible guess, not a reported fact',
    } as const;
    const ev = o.evidence.map((id) => this.live.events.get(id) ?? this.live.entities.get(id)).filter(Boolean) as (
      | CityEvent
      | Entity
    )[];
    return [
      h('p', { class: 'kick' }, tr('City activity')),
      h('h2', { class: 'obs' }, o.text),
      h('p', { class: 'cert ' + o.certainty }, tr(C[o.certainty])),
      ev.length
        ? h(
            'div',
            { class: 'ev' },
            h('h3', {}, tr('Based on')),
            ...ev.slice(0, 8).map((e) =>
              h(
                'button',
                {
                  onclick: () => this.select('title' in e ? { t: 'event', id: e.id } : { t: 'entity', id: e.id }, true),
                },
                'title' in e ? e.title : e.label,
              ),
            ),
          )
        : null,
      h(
        'p',
        { class: 'prov' },
        `${fWhen(o.t, this.clock.now())} · ${o.sources.map((s) => this.srcName(s)).join(', ')}`,
      ),
    ];
  }
  private place(s: Extract<Sel, { t: 'building' | 'place' }>): (Node | null)[] {
    const cs = getLang() === 'cs';
    if (s.t === 'place')
      return [
        h('p', { class: 'kick' }, tr(s.kind)),
        h('h2', {}, s.name),
        s.img
          ? h('img', {
              class: 'stopimg',
              src: s.img[0],
              alt: s.img[1] || '',
              loading: 'lazy',
              onerror: (e: Event) => (e.target as HTMLElement).remove(),
            })
          : null,
        ...(s.text ? s.text.split(/\n\n+/).map((t) => h('p', { class: 'stoptext' }, t)) : []),
        s.next ? h('p', { class: 'prov soft' }, cs ? 'Další zastávka: ' : 'On to the next stop: ', s.next) : null,
        s.more && safeUrl(s.more)
          ? h(
              'p',
              { class: 'credits' },
              h('a', { href: s.more, target: '_blank', rel: 'noopener noreferrer' }, tr('More about this place')),
            )
          : null,
        s.credit
          ? h(
              'p',
              { class: 'prov soft' },
              `${cs ? 'Text' : 'Text'}${s.img ? (cs ? ', foto' : ', picture') : ''} ${cs ? 'a komentář' : 'and narration'}: ${s.credit}${s.img?.[2] ? ` (${cs ? 'foto' : 'picture'}: ${s.img[2]})` : ''}`,
            )
          : null,
        ...(s.end ? this.tourEnd() : []),
      ];
    // some models are named by their address in capitals: the record's spelling of it reads better
    const r = s.rec,
      hood = this.hoodAt(s.x, s.z),
      plain = /^\d/.test(s.name) && s.name === s.name.toUpperCase() ? '' : s.name,
      title = plain || r?.l?.[0] || r?.h?.[0] || r?.a || s.name || tr('Building'),
      n = (v: number) => Math.round(v).toLocaleString(uiLocale());
    const link = (text: string, url?: string | null) =>
      url && safeUrl(url) ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : text;
    const rows: (Node | null)[] = [
      this.row(tr('Height'), height(s.top - s.base)),
      s.base > -2 ? this.row(tr('Ground'), cs ? `${height(s.base)} n. m.` : `${height(s.base)} above sea level`) : null,
    ];
    // a full record is long, so it is told in parts: the building, who holds it, its past, its energy and what is planned
    const parts: [string, (Node | null)[]][] = [];
    if (r) {
      const hid = r.h?.[4],
        hurl = hid && s.recMeta?.links?.h ? s.recMeta.links.h.replace('{id}', encodeURIComponent(hid)) : null,
        e = r.e,
        d = r.d,
        yr = s.recMeta?.year ? ` (${s.recMeta.year})` : '';
      rows.unshift(
        r.a && r.a !== title ? this.row(tr('Address'), r.a) : null,
        this.row(
          tr('Built'),
          r.y
            ? `${r.c ? (cs ? 'kolem ' : 'c. ') : ''}${r.y}${r.m ? (cs ? `, přestavěno ${r.m}` : `, remodelled ${r.m}`) : ''}`
            : r.h?.[1]
              ? `${r.h[1]}`
              : null,
        ),
        this.row(
          tr('Use'),
          r.u ? `${tr(r.u)}${r.n ? `, ${n(r.n)} ${cs ? 'bytů' : `home${r.n === 1 ? '' : 's'}`}` : ''}` : null,
        ),
        this.row(tr('Type'), r.t),
        this.row(tr('Floors'), r.f),
        this.row(tr('Floor area'), r.s ? areaSqFt(r.s) : null),
        r.r
          ? this.row(
              tr('Rooms'),
              [
                r.r[0] ? `${r.r[0]} bedroom${r.r[0] === 1 ? '' : 's'}` : null,
                r.r[1] || r.r[2] ? `${r.r[1] + r.r[2] / 2} bath${r.r[1] + r.r[2] / 2 === 1 ? '' : 's'}` : null,
              ]
                .filter(Boolean)
                .join(', '),
            )
          : null,
        this.row(tr('Walls'), r.w),
        this.row(tr('Heating'), r.q),
      );
      parts.push([
        tr('Ownership'),
        [
          this.row(tr('Owner'), r.o),
          r.v
            ? this.row(
                `Assessed${yr}`,
                `$${n(r.v[0])}${r.v[1] && r.v[2] ? ` · land $${n(r.v[1])}, building $${n(r.v[2])}` : ''}`,
              )
            : null,
          r.x ? this.row(`Tax${yr}`, `$${n(r.x)}`) : null,
        ],
      ]);
      parts.push([
        tr('History'),
        [
          r.l
            ? this.row(
                tr('Landmark'),
                h(
                  'span',
                  {},
                  link(r.l[0], r.l[3]),
                  `${/pending/i.test(r.l[1]) ? ', pending' : ''}${r.l[2] ? `, ${cs ? 'vyhlášeno' : 'designated'} ${r.l[2]}` : ''}`,
                ),
              )
            : null,
          r.h && (r.h[0] || r.h[2] || r.h[3])
            ? this.row(
                tr('Inventory'),
                h(
                  'span',
                  {},
                  link(
                    [
                      r.h[0] && r.h[0] !== title ? r.h[0] : null,
                      r.h[2],
                      r.h[1] && r.h[1] !== r.y ? `${cs ? 'postaveno' : 'built'} ${r.h[1]}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || tr('Inventory record'),
                    hurl,
                  ),
                ),
              )
            : null,
          r.h?.[3] ? this.row(tr('By'), r.h[3]) : null,
          r.h?.[5] ? this.row(tr('Listed'), r.h[5]) : null,
        ],
      ]);
      parts.push([
        tr(e ? 'Energy and plans' : 'Plans'),
        [
          e && (e[3] != null || e[2] != null)
            ? this.row(
                'Energy',
                [
                  e[3] != null ? `${n(e[3])} t CO₂e${e[0] ? ` in ${e[0]}` : ''}` : null,
                  e[2] != null ? `${e[2]} kBtu per sq ft` : null,
                  e[4] ? `Energy Star ${e[4]}` : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
              )
            : null,
          d
            ? this.row(
                /complete/i.test(d[1]) ? 'Project' : 'Planned',
                h(
                  'span',
                  {},
                  link(d[0], d[2]),
                  [
                    d[1] ? `, ${d[1].toLowerCase()}` : '',
                    d[3] ? `, ${n(d[3])} homes` : '',
                    d[4] ? `, ${areaSqFt(d[4])}` : '',
                  ].join(''),
                ),
              )
            : null,
        ],
      ]);
    }
    const src =
      r && s.recMeta?.sources
        ? [
            ...new Set(
              (['y', 'e', 'l', 'd', 'h'] as const)
                .filter((k) => (k === 'y' ? true : r[k]))
                .map((k) => s.recMeta!.sources![k])
                .filter(Boolean),
            ),
          ]
        : [];
    const coreNote = buildingCoreNote();
    return [
      h('p', { class: 'kick' }, s.kick ? tr(s.kick) : (hood ?? tr('Building'))),
      h('h2', {}, title),
      h('dl', {}, ...(rows.filter(Boolean) as Node[])),
      ...parts
        .filter(([, l]) => l.some(Boolean))
        .flatMap(([name, l]) => [h('h3', { class: 'part' }, name), h('dl', {}, ...(l.filter(Boolean) as Node[]))]),
      src.length
        ? h(
            'p',
            { class: 'prov soft' },
            `${cs ? 'Záznam' : 'Record'}: ${src.join('; ')}.${s.recMeta?.by === 'parcel' ? (cs ? ' Vedeno po parcelách.' : ' Kept by lot, so every building on the lot shows the same record.') : ''}`,
          )
        : null,
      s.prov
        ? h('p', { class: 'prov soft' }, s.prov)
        : coreNote && hood
          ? h('p', { class: 'prov soft' }, coreNote)
          : h('p', { class: 'prov soft' }, buildingRestNote()),
    ];
  }
  /** What Wikipedia says about the building on a card, with its picture, each credited as their licences ask. */
  private async wiki(w: NonNullable<BuildingRecord['wk']>, box: HTMLElement, still: () => boolean) {
    try {
      const cs = getLang() === 'cs';
      const r = await fetch(`/city/wiki/${w[0]}.json`);
      if (!r.ok || !still() || !box.isConnected) return;
      const d = (await r.json()) as {
        name: string | null;
        text: string | null;
        about: string | null;
        url: string | null;
        picture: boolean;
        by: string | null;
        licence: string | null;
        page: string | null;
      };
      const a = (text: string, href: string | null) =>
        href && safeUrl(href) ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text) : text;
      box.prepend(
        h(
          'div',
          { class: 'wiki' },
          h('h3', {}, tr(d.text ? 'From Wikipedia' : 'On Wikimedia Commons')),
          d.picture
            ? h(
                'figure',
                {},
                h('img', {
                  src: `/city/wiki/${w[0]}.jpg`,
                  alt: d.name ?? w[1],
                  loading: 'lazy',
                  onerror: (e: Event) => (e.target as HTMLElement).closest('figure')?.remove(),
                }),
                h(
                  'figcaption',
                  {},
                  a([tr('Picture'), d.by ? `: ${d.by}` : '', d.licence ? `, ${d.licence}` : ''].join(''), d.page),
                ),
              )
            : null,
          d.text ? h('p', { class: 'stoptext' }, d.text) : null,
          d.url
            ? h(
                'p',
                { class: 'credits' },
                a(cs ? `Číst „${d.name ?? w[1]}“ na Wikipedii` : `Read “${d.name ?? w[1]}” on Wikipedia`, d.url),
                cs ? ' · text pod licencí CC BY-SA 4.0' : ' · text under CC BY-SA 4.0',
              )
            : null,
        ),
      );
    } catch {
      /* the card stands without it */
    }
  }
  private async extra(s: Sel) {
    const p = this.where(s);
    if (!p || s.t === 'obs' || s.t === 'heatmap') return;
    const box = h('div', { class: 'async' });
    this.panel.append(box);
    if (s.t === 'building' && s.id && !s.rec)
      void recordOf(s.id).then((r) => {
        if (r && this.sel === s) {
          s.rec = r.rec;
          s.recMeta = r.meta;
          this.refreshPanel(false);
          if (r.rec.wk) void this.wiki(r.rec.wk, box, () => this.sel === s);
        }
      });
    const e = s.t === 'entity' ? this.live.entities.get(s.id) : null;
    if (e?.kind === 'station' && e.props.stopId) {
      const draw = async () => {
        if (!box.isConnected) return;
        try {
          const r = await fetch('/api/predictions?stop=' + encodeURIComponent(String(e.props.stopId)));
          if (r.ok) {
            const l = (await r.json()) as any[];
            box.replaceChildren(
              h('h3', {}, tr('Departures')),
              ...(l.length
                ? l.slice(0, 9).map((x) =>
                    h(
                      'div',
                      { class: 'dep' },
                      h('i', { style: `--c:${/^#[0-9a-f]{3,8}$/i.test(x.color ?? '') ? x.color : '#888'}` }),
                      h('span', {}, x.headsign ?? x.route),
                      h(
                        'b',
                        {
                          class: x.basis === 'scheduled' ? 'sch' : '',
                          title: tr(x.basis === 'scheduled' ? 'Timetable only' : 'Predicted'),
                        },
                        x.status ? h('em', {}, x.status) : null,
                        x.minutes == null
                          ? ''
                          : x.minutes <= 0
                            ? tr('now')
                            : x.minutes < 60
                              ? `${x.minutes} min`
                              : fTime(x.t ?? Date.now() + x.minutes * 60000),
                      ),
                    ),
                  )
                : [h('p', { class: 'quiet' }, tr('No departures predicted.'))]),
            );
          }
        } catch {
          /* shown on next refresh */
        }
        setTimeout(draw, 30000);
      };
      void draw();
      return;
    }
    if (e && MOVING.has(e.kind)) return;
    const vk = e?.kind === 'venue' ? String(e.props.venue) : null,
      now = this.clock.now(),
      evs = [...this.live.events.values()]
        .filter((x) => (vk ? x.props.venue === vk : false))
        .sort((a, b) => (a.start ?? a.t) - (b.start ?? b.t))
        .slice(0, 8);
    if (evs.length)
      box.append(
        h('h3', {}, tr('On here')),
        ...evs.map((x) =>
          h(
            'button',
            { class: 'near', onclick: () => this.select({ t: 'event', id: x.id }) },
            h('span', {}, x.title),
            h('em', {}, x.start ? (x.props.allDay ? fDay(x.start) : fWhen(x.start, now)) : ''),
          ),
        ),
      );
    if (!vk && this.clock.isLive) {
      try {
        const r = await (
            await fetch(`/api/near?lat=${toLat(p[1]).toFixed(5)}&lon=${toLon(p[0]).toFixed(5)}&r=320`)
          ).json(),
          self = 'id' in s ? s.id : '';
        const l = [
          ...r.entities
            .filter(
              (x: Entity) =>
                !MOVING.has(x.kind) &&
                x.id !== self &&
                ['station', 'venue', 'camera', 'gauge', 'bikeshare', 'art'].includes(x.kind),
            )
            .slice(0, 4),
          ...r.events
            .filter(
              (x: CityEvent) =>
                x.id !== self &&
                !['311', 'permit', 'construction', 'crash'].includes(x.kind) &&
                (!x.end || x.end > now),
            )
            .slice(0, 5),
        ];
        if (l.length && box.isConnected)
          box.append(
            h('h3', {}, tr('Nearby')),
            ...l.map((x: any) =>
              h(
                'button',
                { class: 'near', onclick: () => this.select({ t: x.title ? 'event' : 'entity', id: x.id }, true) },
                h('span', {}, x.title ?? x.label),
                h('em', {}, `${x.d} m`),
              ),
            ),
          );
      } catch {
        /* optional */
      }
    }
  }
  fly(lon: number, lat: number, dist = 1500) {
    this.en.rig.flyTo({ x: toX(lon), z: toZ(lat), dist: Math.min(this.en.rig.goal.dist, dist) });
  }
  // ------------------------------------------------------------ drawers
  toggle(id: string) {
    if (this.open === id) this.close();
    else {
      this.close();
      this.open = id;
      this.drawer.hidden = false;
      this.drawer.className = 'drawer d-' + id;
      document.getElementById('b-' + id)?.classList.add('on');
      (
        {
          search: () => this.renderSearch(),
          layers: () => this.renderLayers(),
          places: () => this.renderPlaces(),
          camera: () => this.renderCamera(),
          time: () => this.renderTime(),
          sources: () => void this.renderSources(),
          settings: () => this.renderSettings(),
          about: () => this.renderAbout(),
        } as any
      )[id]?.();
    }
  }
  close() {
    this.open = '';
    this.drawer.hidden = true;
    this.drawer.replaceChildren();
    document.querySelectorAll('.ib.on').forEach((b) => b.classList.remove('on'));
    if (this.ambient) document.getElementById('b-ambient')?.classList.add('on');
    if (this.en.rig.navMode !== 'orbit') document.getElementById('b-camera')?.classList.add('on');
    (document.activeElement as HTMLElement)?.blur?.();
  }
  private renderCamHint() {
    const m = this.en.rig.navMode;
    this.camHint.hidden = m === 'orbit';
    if (m === 'orbit') return;
    const alt = h('em', { class: 'calt' }, `${Math.round(this.en.rig.altitude)} m`);
    const other: NavMode = m === 'fly' ? 'walk' : 'fly';
    this.camHint.replaceChildren(
      h('b', {}, tr(m === 'fly' ? 'Fly' : 'Walk')),
      alt,
      h('span', {}, m === 'fly' ? 'WASD · Space/C · Shift' : 'WASD · Space · Shift'),
      h('button', { onclick: () => this.setCamMode(other) }, tr(other === 'fly' ? 'Fly' : 'Walk')),
      h('button', { onclick: () => this.en.rig.requestLock() }, 'Lock'),
      h('button', { class: 'pri', onclick: () => this.setCamMode('orbit') }, `${tr('Orbit')} (Esc)`),
    );
  }
  private renderCamera() {
    const rig = this.en.rig,
      m = rig.navMode;
    const fovVal = h('b', {}, `${Math.round(rig.fpsFov)}°`);
    const spdVal = h('b', {}, `${rig.fpsSpeed.toFixed(1)}×`);
    const sensVal = h('b', {}, `${rig.fpsSens.toFixed(1)}×`);
    const rangeRow = (
      label: string,
      min: number,
      max: number,
      step: number,
      val: number,
      out: HTMLElement,
      fn: (v: number) => void,
    ) =>
      h(
        'div',
        { class: 'camrow' },
        h('div', { class: 'camlbl' }, h('span', {}, label), out),
        h('input', {
          type: 'range',
          min: String(min),
          max: String(max),
          step: String(step),
          value: String(val),
          'aria-label': label,
          oninput: (e: Event) => fn(+(e.target as HTMLInputElement).value),
        }),
      );
    this.drawer.replaceChildren(
      h('div', { class: 'dh' }, h('h2', {}, tr('Camera & controls (beta)'))),
      h('div', { class: 'dh' }, h('h2', {}, tr('Camera mode'))),
      h(
        'div',
        { class: 'chips' },
        ...(
          [
            ['orbit', 'Orbit'],
            ['fly', 'Fly'],
            ['walk', 'Walk'],
          ] as const
        ).map(([id, lbl]) =>
          h(
            'button',
            { class: m === id ? 'on' : '', onclick: () => this.setCamMode(id) },
            tr(lbl) + (id === 'fly' ? ' (F)' : id === 'walk' ? ' (G)' : ''),
          ),
        ),
      ),
      h(
        'div',
        { class: 'acts camacts' },
        m === 'orbit'
          ? h(
              'button',
              {
                class: 'pri',
                onclick: () => {
                  this.setCamMode('walk');
                  this.close();
                },
              },
              tr('Drop to street here'),
            )
          : h(
              'button',
              {
                class: 'pri',
                onclick: () => {
                  this.close();
                  rig.requestLock();
                },
              },
              tr('Mouse look (Pointer Lock)'),
            ),
        m !== 'orbit' ? h('button', { onclick: () => this.setCamMode('orbit') }, tr('Back to orbit')) : null,
      ),
      rangeRow(tr('Field of view'), 40, 75, 1, rig.fpsFov, fovVal, (v) => {
        rig.fpsFov = v;
        put('fpsFov', v);
        fovVal.textContent = `${Math.round(v)}°`;
      }),
      rangeRow(tr('Movement speed'), 0.5, 2.5, 0.1, rig.fpsSpeed, spdVal, (v) => {
        rig.fpsSpeed = v;
        put('fpsSpeed', v);
        spdVal.textContent = `${v.toFixed(1)}×`;
      }),
      rangeRow(tr('Mouse sensitivity'), 0.5, 2.0, 0.1, rig.fpsSens, sensVal, (v) => {
        rig.fpsSens = v;
        put('fpsSens', v);
        sensVal.textContent = `${v.toFixed(1)}×`;
      }),
      this.sw(tr('Building collisions'), rig.collisions, (v) => {
        rig.collisions = v;
        put('fpsCol', v);
      }),
      this.sw(tr('Head bob'), rig.headBob, (v) => {
        rig.headBob = v;
        put('fpsBob', v);
      }),
      h('div', { class: 'dh' }, h('h2', {}, tr('Free-camera controls'))),
      h(
        'dl',
        { class: 'keys' },
        ...([
          ['W A S D', 'Move'],
          ['Drag', 'Look around'],
          ['Shift', 'Sprint / Boost'],
          ['Space / C', 'Up / Down / Jump'],
          ['F / G', 'Fly / Walk mode'],
          ['Esc', 'Back to orbit'],
        ].map(([a, b]) => this.row(tr(a), tr(b))) as Node[]),
      ),
    );
  }
  private renderLayers() {
    const cs = getLang() === 'cs';
    const cnt = new Map<string, number>();
    for (const e of this.live.entities.values()) {
      const l = layerOfEntity(e);
      if (l) cnt.set(l.id, (cnt.get(l.id) ?? 0) + 1);
    }
    for (const e of this.live.events.values()) {
      const l = layerOfEvent(e);
      if (l) cnt.set(l.id, (cnt.get(l.id) ?? 0) + 1);
    }
    const visible = LAYERS.filter((l) => isLayerVisible(l, cnt.get(l.id) ?? 0)),
      gs = [...new Set(visible.map((l) => l.group))];
    this.drawer.replaceChildren(
      h(
        'div',
        { class: 'dh' },
        h('h2', {}, tr('Layers')),
        h(
          'button',
          {
            onclick: () => {
              setAllVisibleLayers(
                visible,
                visible.some((l) => l.on),
              );
              this.layerChange();
              this.renderLayers();
            },
          },
          visible.some((l) => l.on) ? (cs ? 'Vypnout vše' : 'Clear') : tr('All'),
        ),
      ),
      ...gs.map((g) =>
        h(
          'fieldset',
          {},
          h('legend', {}, tr(g)),
          ...visible
            .filter((l) => l.group === g)
            .map((l) => {
              const c = cnt.get(l.id) ?? 0,
                isHeat = (HEATMAP_LAYER_IDS as readonly string[]).includes(l.id),
                avail = isHeat ? !this.hooks.heatmaps?.isUnavailable(l.id) : false,
                dis = !c && !l.overlay && !['traffic', 'clouds', 'radar'].includes(l.id) && !avail;
              return h(
                'label',
                { class: 'ly' + (dis ? ' none' : ''), 'data-layer': l.id },
                h('input', {
                  type: 'checkbox',
                  checked: l.on,
                  disabled: isHeat && !!this.hooks.heatmaps?.isUnavailable(l.id),
                  onchange: (e: Event) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    if (isHeat && this.hooks.heatmaps) {
                      this.hooks.heatmaps.toggle(l.id as HeatmapLayerId, checked);
                      this.world.invalidate();
                      this.hooks.radar();
                      this.hooks.overlays?.();
                      this.renderFeed();
                    } else {
                      l.on = checked;
                      this.layerChange();
                    }
                  },
                }),
                l.overlay ? h('i', { class: 'sw', style: `--c:${l.color}` }) : svg(iconPath(l.icon), 17),
                h('span', {}, tr(l.name), l.note ? h('em', {}, tr(l.note)) : null),
                h('b', {}, c ? c.toLocaleString(uiLocale()) : ''),
              );
            }),
        ),
      ),
      h(
        'fieldset',
        {},
        h('legend', {}, tr('View')),
        this.sw(cs ? 'Podzemí' : 'Underground', !!this.fleet.xray, (v) => this.underground(v)),
        this.sw(tr('Names'), this.labelsOn(), (v) => this.setLabels(v)),
        this.sw(tr('Trails'), this.fleet.trails, (v) => (this.fleet.trails = v)),
        this.sw(tr('Plain model'), !!get('plain', false), (v) => {
          put('plain', v);
          this.hooks.plain(v);
        }),
      ),
    );
  }
  /** Redraw the Layers drawer when baked overlays add new layers while it is open. */
  refreshLayers() {
    if (this.open === 'layers') this.renderLayers();
  }
  labelsOn: () => boolean = () => true;
  setLabels: (v: boolean) => void = () => {};
  private layerChange() {
    saveLayers();
    this.world.invalidate();
    this.hooks.radar();
    this.hooks.overlays?.();
    void this.hooks.heatmaps?.sync();
    this.renderFeed();
  }
  /** Called by the heatmap coordinator whenever the active layer, data or settings change. */
  onHeatmapChange() {
    const h = this.hooks.heatmaps;
    this.syncHeatmapRows();
    if (this.sel?.t !== 'heatmap') return;
    const s = this.sel;
    if (!h || !h.shown || h.active !== s.pick.layer) {
      this.select(null);
      return;
    }
    const np = h.pick(s.x, s.z);
    if (!np) {
      this.select(null);
      return;
    }
    s.pick = np;
    h.highlight(np);
    this.lastPanel = '';
    this.refreshPanel(true);
  }
  private syncHeatmapRows() {
    if (this.open !== 'layers') return;
    for (const id of HEATMAP_LAYER_IDS) {
      const row = this.drawer.querySelector(`label.ly[data-layer="${id}"]`) as HTMLElement | null;
      if (!row) continue;
      const cb = row.querySelector('input') as HTMLInputElement | null;
      const unavailable = !!this.hooks.heatmaps?.isUnavailable(id);
      if (cb) {
        cb.checked = layer(id).on;
        cb.disabled = unavailable;
      }
      row.classList.toggle('none', unavailable);
    }
  }
  /** Side card for the active heatmap pick. */
  private heatmapCard(s: Extract<Sel, { t: 'heatmap' }>): (Node | null)[] | null {
    switch (s.pick.layer) {
      case 'crime-heatmap':
        return this.crimeCard(s.pick);
      case 'noise-heatmap':
        return this.noiseCard(s.pick);
      case 'price-heatmap':
        return this.priceCard(s.pick);
      case 'livability-heatmap':
        return this.livabilityCard(s.pick);
    }
  }
  /** Side card for one clicked crime grid cell: percentile, trend, population, counts & breakdown bars. */
  private crimeCard(p: Extract<HeatmapPick, { layer: 'crime-heatmap' }>): (Node | null)[] | null {
    const c = this.hooks.heatmaps,
      data = c?.crimeData;
    if (!c || !data || !c.shown) return null;
    const cell = data.cells[p.cellIdx];
    if (!cell) return null;
    const [x, z, total, pop, trendPct] = cell;
    const m = cellMetrics(data, cell, c.crimeMask, c.crimeMetric);
    const pct = cellPercentile(data, p.cellIdx, c.crimeMask, c.crimeMetric);
    const num = (v: number, d = 0) => v.toLocaleString(uiLocale(), { maximumFractionDigits: d });
    const hood = this.hoodAt(x, z);
    const trn = crimeTrend(trendPct);
    const trend = trn ? h('span', { class: 'crime-trend ' + trn.cls, title: tr('6-month trend') }, trn.text) : null;
    const rows: (Node | null)[] = [
      this.row(tr('Percentile'), `${Math.round(pct)}%`),
      this.row(tr('Residents (est.)'), pop > 0 ? `≈ ${num(pop)}` : tr('Uninhabited or outside city')),
      pop > 0 ? this.row(tr('Harm Index per 1,000'), num(m.perCapita, 1)) : null,
      this.row(tr('All incidents'), num(total)),
      this.row(tr('In selection'), num(m.raw)),
      this.row(tr('Harm Index'), num(m.harm, 1)),
    ];
    const counts = data.classes
      .map((name, i) => ({ name, i, n: cell[5 + i] ?? 0 }))
      .filter((q) => c.crimeMask[q.i] && q.n > 0)
      .sort((a, b) => b.n - a.n);
    const max = counts.reduce((mx, q) => Math.max(mx, q.n), 0) || 1;
    const bars = counts.length
      ? h(
          'div',
          { class: 'crime-bars' },
          ...counts.map((q) =>
            h(
              'div',
              { class: 'crime-bar' },
              h('div', { class: 'crime-bar-top' }, h('span', {}, crimeClassLabel(q.name)), h('b', {}, num(q.n))),
              h('i', {}, h('em', { style: `width:${Math.max(3, Math.round((q.n / max) * 100))}%` })),
            ),
          ),
        )
      : h('p', { class: 'quiet' }, tr('No incidents in this selection.'));
    const period = crimePeriod(data.period);
    const source = data.source || tr('Reported incidents');
    return [
      h('p', { class: 'kick' }, hood ?? tr('Crime cell')),
      h('h2', {}, tr('Crime & safety overview'), trend),
      h('dl', {}, ...(rows.filter(Boolean) as Node[])),
      h('h3', { class: 'part' }, tr('By offense')),
      bars,
      h('p', { class: 'prov soft' }, `${source}${period ? `, ${period}` : ''} · ${data.popSource}`),
      h('p', { class: 'note' }, tr('Statistical overview of reported incidents, not live safety guidance.')),
    ];
  }
  /** Side card for a clicked noise grid cell: day/night dB, qualitative level and zone badges. */
  private noiseCard(p: Extract<HeatmapPick, { layer: 'noise-heatmap' }>): (Node | null)[] | null {
    const m = this.hooks.heatmaps,
      data = m?.noiseData;
    if (!m || !data || !m.shown) return null;
    const hood = this.hoodAt(p.x, p.z);
    const level = noiseLevelForMode(p.day, p.night, m.noiseMode);
    const LEVELS: Record<string, string> = {
      quiet: 'Quiet',
      moderate: 'Moderate',
      elevated: 'Elevated',
      loud: 'Loud',
      'very-loud': 'Very loud',
    };
    const badges: Node[] = [];
    if (p.airport) badges.push(h('span', { class: 'hm-badge airport' }, tr('Airport noise zone')));
    if (p.quiet) badges.push(h('span', { class: 'hm-badge quiet' }, tr('Quiet area')));
    const source = data.source || tr('Noise data');
    const period = data.period ?? '';
    const rows: (Node | null)[] = [
      this.row(tr('Day'), p.day > 0 ? `${Math.round(p.day)} dB` : tr('No data')),
      this.row(tr('Night'), p.night > 0 ? `${Math.round(p.night)} dB` : tr('No data')),
      this.row(tr('Noise level'), level ? tr(LEVELS[level] ?? level) : tr('No data')),
    ];
    return [
      h('p', { class: 'kick' }, hood ?? tr('Noise map')),
      h('h2', {}, tr('Noise overview')),
      h('dl', {}, ...(rows.filter(Boolean) as Node[])),
      badges.length ? h('div', { class: 'hm-badges' }, ...badges) : null,
      h('p', { class: 'prov soft' }, `${source}${period ? `, ${period}` : ''}`),
      h('p', { class: 'note' }, tr('Strategic noise map, not live measurements.')),
    ];
  }
  /** Side card for a clicked land-price cell: price per m², delta vs city median and valuation year (or unvalued notice). */
  private priceCard(p: Extract<HeatmapPick, { layer: 'price-heatmap' }>): (Node | null)[] | null {
    const m = this.hooks.heatmaps,
      data = m?.priceData;
    if (!m || !data || !m.shown) return null;
    const hood = this.hoodAt(p.x, p.z);
    const unit = priceUnit(data.currency);
    const fmt = (v: number) => `${fmtNumPrice(v)} ${unit}`.trim();
    if (!(p.price > 0)) {
      return [
        h('p', { class: 'kick' }, hood ?? tr('Land prices')),
        h('h2', {}, tr('Unvalued land')),
        h(
          'dl',
          {},
          ...([
            this.row(tr('Status'), tr('Not zoned for building')),
            this.row(tr('City median'), fmt(data.p50)),
            this.row(tr('Valuation year'), String(data.year)),
          ].filter(Boolean) as Node[]),
        ),
        h('p', { class: 'prov soft' }, `${data.source || tr('Land price data')}, ${data.year}`),
        h(
          'p',
          { class: 'note' },
          tr('Parks, forests, roads, railways, or other non-building land are not assigned a building-plot price.'),
        ),
      ];
    }
    const dTxt = priceDeltaLabel(priceDeltaPct(p.price, data.p50));
    return [
      h('p', { class: 'kick' }, hood ?? tr('Land prices')),
      h('h2', {}, tr('Land value')),
      h(
        'dl',
        {},
        ...([
          this.row(tr('Price'), fmt(p.price)),
          this.row(tr('vs. city median'), dTxt),
          this.row(tr('City median'), fmt(data.p50)),
          this.row(tr('Valuation year'), String(data.year)),
        ].filter(Boolean) as Node[]),
      ),
      h('p', { class: 'prov soft' }, `${data.source || tr('Land price data')}, ${data.year}`),
      h('p', { class: 'note' }, tr('Building-plot valuations, not asking prices or appraisals.')),
    ];
  }
  /** Side card for a clicked livability point: overall score and 3-factor breakdown. */
  private livabilityCard(p: Extract<HeatmapPick, { layer: 'livability-heatmap' }>): (Node | null)[] | null {
    const m = this.hooks.heatmaps;
    if (!m || !m.shown) return null;
    const hood = this.hoodAt(p.x, p.z);
    const weights = m.livabilityWeights;
    const present: Partial<Record<LivabilityFactor, boolean>> = {
      safety: p.safety != null,
      quiet: p.quiet != null,
      affordability: p.affordability != null,
    };
    const norm = normalizedWeights(weights, present);
    const crimeData = m.crimeData;
    const crimeCell = crimeData && p.crime ? crimeData.cells[p.crime.cellIdx] : null;
    const crimeRaw =
      crimeData && crimeCell ? cellMetrics(crimeData, crimeCell, presetMask('serious'), 'perCapita').perCapita : null;
    const noiseRaw = p.noise
      ? [
          p.noise.day > 0 ? `${tr('Day')} ${p.noise.day} dB` : null,
          p.noise.night > 0 ? `${tr('Night')} ${p.noise.night} dB` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
    const priceRaw = p.price ? `${fmtNumPrice(p.price.price)} ${priceUnit(m.priceData?.currency)}`.trim() : '';
    const defs: [LivabilityFactor, string, number | null, string][] = [
      [
        'safety',
        'Safety',
        p.safety,
        crimeRaw != null ? `${tr('Harm Index per 1,000')} ${fmtNumPrice(crimeRaw, 1)}` : '',
      ],
      ['quiet', 'Quietness', p.quiet, noiseRaw],
      ['affordability', 'Affordability', p.affordability, priceRaw],
    ];
    const factors = h(
      'div',
      { class: 'hm-factors' },
      ...defs.map(([key, labelKey, score, metric]) => {
        const has = score != null;
        const pct = has ? Math.max(0, Math.min(100, score)) : 0;
        const wPct = present[key] ? `${Math.round(norm[key] * 100)}%` : '';
        return h(
          'div',
          { class: 'hm-factor' + (has ? '' : ' hm-missing') },
          h(
            'div',
            { class: 'hm-factor-top' },
            h('span', {}, tr(labelKey), wPct ? h('em', {}, ` · ${wPct}`) : null),
            h('b', {}, has ? String(Math.round(pct)) : tr('No data')),
          ),
          h('i', {}, h('em', { style: `width:${has ? Math.max(3, Math.round(pct)) : 0}%` })),
          has ? h('p', { class: 'hm-factor-sub' }, metric || '—') : null,
        );
      }),
    );
    return [
      h('p', { class: 'kick' }, hood ?? tr('Livability index')),
      h('h2', {}, tr('Livability score')),
      h(
        'dl',
        {},
        ...([this.row(tr('Livability score'), p.score != null ? `${Math.round(p.score)} / 100` : tr('No data'))].filter(
          Boolean,
        ) as Node[]),
      ),
      factors,
      h('p', { class: 'prov soft' }, tr('Composite of available layers')),
      h('p', { class: 'note' }, tr('Weighted local index for comparison only; missing factors are renormalized.')),
    ];
  }
  private sw(name: string, v: boolean, fn: (v: boolean) => void) {
    return h(
      'label',
      { class: 'ly' },
      h('input', { type: 'checkbox', checked: v, onchange: (e: Event) => fn((e.target as HTMLInputElement).checked) }),
      h('i'),
      h('span', {}, name),
      h('b'),
    );
  }
  private renderSearch() {
    const cs = getLang() === 'cs',
      inp = h('input', {
        type: 'search',
        placeholder: tr('A place, route, flight, vessel or event'),
        'aria-label': tr('Search'),
        autocomplete: 'off',
        spellcheck: false,
      }),
      out = h('ul', { class: 'res' });
    let first: (() => void) | null = null;
    const run = () => {
      const q = inp.value.trim().toLowerCase(),
        hits: { n: string; s: string; w: number; f: () => void }[] = [];
      if (q.length < 1) {
        out.replaceChildren(h('li', { class: 'hint' }, searchHint()));
        first = null;
        return;
      }
      const sc = (s: string) => {
        const t = s.toLowerCase();
        return t === q ? 5 : t.startsWith(q) ? 3 : t.includes(' ' + q) ? 2 : t.includes(q) ? 1 : 0;
      };
      for (const e of this.live.entities.values()) {
        const p = e.props as any,
          mv = MOVING.has(e.kind),
          nm =
            mv && e.kind !== 'aircraft' && e.kind !== 'vessel'
              ? `${['Red', 'Orange', 'Blue'].includes(p.route) ? p.route + ' Line' : /^Green/.test(p.route ?? '') ? 'Green Line ' + p.route.slice(-1) : e.label}${p.to ? (cs ? ' → ' : ' to ') + p.to : ''}`
              : e.label,
          w = Math.max(
            sc(nm),
            sc(String(p.callsign ?? '')),
            sc(String(p.typeName ?? '')) * 0.7,
            e.kind === 'station' ? sc(e.label) * 1.3 : 0,
            e.kind === 'venue' ? sc(e.label) * 1.5 : 0,
          );
        if (w > 0)
          hits.push({
            n: nm,
            s:
              p.typeName ??
              (mv
                ? p.stop
                  ? `${cs ? 'u zastávky' : 'near'} ${p.stop}`
                  : tr(e.kind)
                : tr(layerOfEntity(e)?.name ?? e.kind)),
            w: w * (mv ? 0.95 : 1),
            f: () => this.select({ t: 'entity', id: e.id }, true),
          });
      }
      for (const e of this.live.events.values()) {
        const w = Math.max(sc(e.title), sc(e.place ?? '') * 0.6);
        if (w > 0)
          hits.push({
            n: e.title,
            s: [e.place, e.start ? fWhen(e.start) : ''].filter(Boolean).join(' · '),
            w: w * 0.85,
            f: () => this.select({ t: 'event', id: e.id }, true),
          });
      }
      for (const p of this.poi) {
        const w = sc(p.n);
        if (w > 0)
          hits.push({
            n: p.n,
            s: tr(p.k),
            w: w * (1 + p.w * 0.4),
            f: () => {
              this.select({ t: 'place', name: p.n, kind: p.k, x: p.x, z: p.z }, true);
            },
          });
      }
      for (const s of this.streets) {
        const w = sc(s[0]);
        if (w > 0)
          hits.push({
            n: s[0],
            s: this.hoodAt(s[1], s[2]) ?? tr('Street'),
            w: w * 0.8,
            f: () => {
              this.select({ t: 'place', name: s[0], kind: 'Street', x: s[1], z: s[2] }, true);
            },
          });
      }
      for (const d of this.hoods) {
        const w = sc(d.n);
        if (w > 0) hits.push({ n: d.n, s: tr('Neighborhood'), w: w * 1.8, f: () => this.explore(d.n) });
      }
      const seen = new Map<string, number>();
      hits.sort((a, b) => b.w - a.w);
      const l = hits
        .filter((x) => {
          const k = x.n + x.s,
            n = seen.get(x.n) ?? 0;
          seen.set(x.n, n + 1);
          return n < 2 && !seen.has('#' + k) && seen.set('#' + k, 1);
        })
        .slice(0, 14);
      first = l[0]?.f ?? null;
      out.replaceChildren(
        ...l.map((x) =>
          h(
            'li',
            {},
            h(
              'button',
              {
                onclick: () => {
                  this.close();
                  x.f();
                },
              },
              h('span', {}, x.n),
              h('em', {}, x.s),
            ),
          ),
        ),
      );
      if (!l.length) out.append(h('li', { class: 'hint' }, tr('No match.')));
    };
    inp.addEventListener('input', run);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && first) {
        const f = first;
        this.close();
        f();
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        out.querySelector('button')?.focus();
      }
    });
    this.drawer.replaceChildren(inp, out);
    run();
    inp.focus();
  }
  // ------------------------------------------------------------ places
  private renderPlaces() {
    this.renderViews();
    this.renderTours();
  }
  private renderTours() {
    const T = this.hooks.tours,
      cs = getLang() === 'cs';
    if (!T?.tours.length) return;
    this.drawer.append(
      h('div', { class: 'dh' }, h('h2', {}, tr('Tours'))),
      ...T.tours.map((t) =>
        h(
          'button',
          {
            class: 'near tour' + (T.current === t ? ' on' : ''),
            onclick: () => {
              this.close();
              this.tour(t.id, 0);
            },
          },
          h('span', {}, t.title),
          h(
            'em',
            {},
            cs
              ? `${t.stops.length} zastávek${t.stops.some((q) => q.a) ? ' · s komentářem' : ''}`
              : `${t.stops.length} stops${t.stops.some((q) => q.a) ? ' · narrated' : ''}`,
          ),
        ),
      ),
      h('p', { class: 'quiet' }, [...new Set(T.tours.map((t) => t.credit))].join(', ') + '.'),
    );
  }
  /** Go to a stop of a tour: fly there, show what there is to know, and play its narration. A null id ends the tour. */
  tour(id: string | null, i: number) {
    const T = this.hooks.tours,
      cs = getLang() === 'cs';
    if (!T) return;
    const old = document.getElementById('tourbar');
    if (id == null) {
      T.start(null);
      if (old) document.body.removeChild(old);
      if (this.sel?.t === 'place' && this.sel.text) this.select(null);
      return;
    }
    if (T.current?.id !== id) T.start(id);
    const t = T.current;
    if (!t) return;
    i = Math.max(0, Math.min(t.stops.length - 1, i));
    T.at = i;
    const s = t.stops[i];
    this.en.rig.flyTo({ x: s.x, z: s.z, dist: 520, tilt: 52 });
    this.select(
      {
        t: 'place',
        name: s.n,
        kind: `${t.title} · ${cs ? 'zastávka' : 'stop'} ${i + 1}/${t.stops.length}`,
        x: s.x,
        z: s.z,
        text: s.t,
        next: i + 1 < t.stops.length ? s.d : null,
        img: s.i ? [T.image(t, i)!, s.i[1], s.i[2]] : null,
        more: s.u,
        credit: t.credit,
        end: i + 1 >= t.stops.length,
      },
      true,
    );
    const bar = old ?? h('div', { id: 'tourbar', role: 'region', 'aria-label': tr('Tours') });
    if (!old) document.body.append(bar);
    const src = T.audio(t, i),
      au = src ? (h('audio', { src, controls: true, autoplay: true, preload: 'auto' }) as HTMLAudioElement) : null;
    // when a stop's narration ends, move on by itself after a breath, unless the visitor has taken over
    if (au)
      au.addEventListener('ended', () => {
        if (T.current === t && T.at === i && i + 1 < t.stops.length && this.tourAuto)
          setTimeout(() => {
            if (T.current === t && T.at === i) this.tour(id, i + 1);
          }, 2500);
      });
    bar.replaceChildren(
      h('div', { class: 'tt' }, h('b', {}, t.title), h('span', {}, `${i + 1}/${t.stops.length} · ${s.n}`)),
      h('button', { disabled: i === 0, onclick: () => this.tour(id, i - 1) }, tr('Back')),
      au ?? h('span', { class: 'quiet' }, tr('No narration for this stop')),
      h('button', { disabled: i + 1 >= t.stops.length, onclick: () => this.tour(id, i + 1) }, tr('Next')),
      h(
        'label',
        { class: 'auto', title: tr('Move on when the narration ends') },
        h('input', {
          type: 'checkbox',
          checked: this.tourAuto,
          onchange: (e: Event) => {
            this.tourAuto = (e.target as HTMLInputElement).checked;
          },
        }),
        tr('Auto'),
      ),
      h('button', { onclick: () => this.tour(null, 0) }, tr('End')),
    );
  }
  private tourAuto = true;
  /** Under the last stop of a tour: who made the site, and its signup. */
  private tourEnd(): Node[] {
    const by = CITY.by,
      f = this.signup('bd-email-tour');
    return by && f
      ? [
          h(
            'p',
            { class: 'credits end' },
            'That was the last stop. ',
            cityTitle(),
            ' is by ',
            by.url ? this.a(by.name, by.url) : by.name,
            '.',
          ),
          f,
        ]
      : [];
  }
  private renderViews() {
    const cs = getLang() === 'cs',
      saved: { n: string; p: Pose }[] = get('views', []);
    const go = (p: Partial<Pose>) => this.en.rig.flyTo(p);
    this.drawer.replaceChildren(
      h('div', { class: 'dh' }, h('h2', {}, tr('Views'))),
      h('div', { class: 'chips' }, ...VIEWS.map(([n, p]) => h('button', { onclick: () => go(p) }, tr(n)))),
      h(
        'div',
        { class: 'dh' },
        h('h2', {}, tr('Saved')),
        h(
          'button',
          {
            onclick: () => {
              const n = this.nearName();
              saved.push({ n, p: { ...this.en.rig.goal } });
              put('views', saved.slice(-24));
              this.renderPlaces();
            },
          },
          tr('Save this view'),
        ),
      ),
      saved.length
        ? h(
            'ul',
            { class: 'res' },
            ...saved.map((s, i) =>
              h(
                'li',
                { class: 'sv' },
                h('button', { onclick: () => go(s.p) }, h('span', {}, s.n)),
                h(
                  'button',
                  {
                    class: 'del',
                    'aria-label': (cs ? 'Smazat ' : 'Remove ') + s.n,
                    onclick: () => {
                      saved.splice(i, 1);
                      put('views', saved);
                      this.renderPlaces();
                    },
                  },
                  svg(I.x, 12),
                ),
              ),
            ),
          )
        : h('p', { class: 'quiet' }, tr('None yet.')),
      h(
        'div',
        { class: 'dh' },
        h('h2', {}, tr('Neighborhoods')),
        this.hood ? h('button', { onclick: () => this.explore(null) }, (cs ? 'Opustit ' : 'Leave ') + this.hood) : null,
      ),
      h(
        'div',
        { class: 'chips' },
        ...this.hoods
          .map((d) => d.n)
          .sort()
          .map((n) => h('button', { class: this.hood === n ? 'on' : '', onclick: () => this.explore(n) }, n)),
      ),
    );
  }
  explore(n: string | null) {
    const d = this.hoods.find((x) => x.n === n);
    this.hood = d ? d.n : null;
    this.hooks.drawHood(d ? d.r : null);
    if (d) {
      this.en.rig.flyTo({ x: d.x, z: -d.y, dist: Math.min(14000, Math.max(2200, Math.sqrt(d.a) * 2.6)), tilt: 44 });
      this.say(d.n);
    }
    this.renderFeed();
    if (this.open === 'places') this.renderPlaces();
    this.feedKey = '';
  }
  private poly(r: [number, number][], x: number, n: number) {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if (r[i][1] > n !== r[j][1] > n && x < ((r[j][0] - r[i][0]) * (n - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0])
        c = !c;
    return c;
  }
  hoodAt(x: number, z: number) {
    return this.hoods.find((d) => this.poly(d.r, x, -z))?.n ?? null;
  }
  private inHood(lon: number, lat: number) {
    const d = this.hoods.find((q) => q.n === this.hood);
    return !!d && this.poly(d.r, toX(lon), -toZ(lat));
  }
  private nearName() {
    const p = this.en.rig.goal;
    let b = tr('View'),
      bd = 1e9;
    for (const q of this.poi)
      if (q.w) {
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        if (d < bd) {
          bd = d;
          b = q.n;
        }
      }
    return this.hoodAt(p.x, p.z) && bd > 500 ? this.hoodAt(p.x, p.z)! : b;
  }
  // ------------------------------------------------------------ time
  private renderTime() {
    this.renderClock();
    this.renderYear();
    this.renderPast();
    this.renderFuture();
  }
  // ---- one control for the city in a year: what stood then, on the map of the time; past today, what is to come
  /** null is now; a number is a past year; Infinity is what is approved or rising. */
  private year: number | null = null;
  private span: { from: number; to: number } | null = null;
  private playing: ReturnType<typeof setInterval> | null = null;
  private yearEls: { inp: HTMLInputElement; label: HTMLElement } | null = null;
  private pastReq = 0;
  private yearMap = false;
  private yearText(y: number | null) {
    return y == null ? tr('Today') : y === Infinity ? tr('To come') : String(y);
  }
  private renderYear() {
    const cs = getLang() === 'cs',
      s = this.span;
    if (!s) return;
    const FROM = s.from >= 1750 ? s.from : 1800,
      now = s.to,
      hasFuture = !!this.hooks.future?.models.length,
      max = hasFuture ? now + 1 : now,
      v = this.year == null ? now : this.year === Infinity ? max : this.year;
    const label = h('b', {}, this.yearText(this.year)),
      inp = h('input', {
        type: 'range',
        min: String(FROM),
        max: String(max),
        step: '1',
        value: String(v),
        'aria-label': cs ? 'Rok' : 'Year',
        oninput: (e: Event) => this.setYear(+(e.target as HTMLInputElement).value, false),
        onchange: (e: Event) => this.setYear(+(e.target as HTMLInputElement).value, true),
      }) as HTMLInputElement;
    this.yearEls = { inp, label };
    this.drawer.append(
      h(
        'div',
        { class: 'dh' },
        h('h2', {}, tr('The city in a year')),
        h(
          'button',
          {
            onclick: () => {
              this.playYears(FROM);
              this.renderTime();
            },
          },
          this.playing ? (cs ? 'Zastavit' : 'Stop') : cs ? `Přehrát od ${FROM}` : `Play from ${FROM}`,
        ),
      ),
      h('div', { class: 'yearrow' }, inp, label),
      ...(this.hooks.past?.maps.length
        ? [
            this.sw(tr('Historical map on the ground'), this.yearMap, (on) => {
              this.yearMap = on;
              if (this.year != null && this.year !== Infinity) this.setYear(this.year, true);
              else if (!on) {
                this.hooks.past?.show(null);
                this.pastNote();
              }
            }),
          ]
        : []),
      h(
        'p',
        { class: 'quiet' },
        cs
          ? `Budovy se objevují v roce svého vzniku. Budovy bez známého roku výstavby jsou zobrazeny stále.${hasFuture ? ' Jeden krok za dnešek ukazuje schválené a rozestavěné projekty.' : ''}`
          : `Buildings appear in the year they were built. Buildings whose age is not recorded always show.${hasFuture ? ' One step past today shows what is approved or rising.' : ''}`,
      ),
    );
  }
  /** Show a year. While the slider is being dragged only the buildings change; the map under them is chosen when it settles. */
  private setYear(v: number, settle: boolean) {
    const s = this.span;
    if (!s) return;
    this.year = v > s.to ? Infinity : v >= s.to ? null : v;
    const y = this.year,
      past = y != null && y !== Infinity;
    void this.en.city.showYear(past ? y : null);
    if (this.yearEls?.label.isConnected) {
      this.yearEls.label.textContent = this.yearText(y);
      if (+this.yearEls.inp.value !== v) this.yearEls.inp.value = String(v);
    }
    if (!settle) return;
    const p = this.hooks.past;
    if (p && (!past || !this.yearMap)) {
      this.pastReq++;
      p.show(null);
    } else if (p) {
      const req = ++this.pastReq;
      void p.best(this.en.rig.pose.x, this.en.rig.pose.z, y as number).then((m) => {
        if (req === this.pastReq && this.year != null && this.year !== Infinity) {
          p.show(m?.id ?? null);
          this.pastNote();
        }
      });
    }
    void this.hooks.future?.show(y === Infinity || (y == null && this.wantsFuture()));
    this.pastNote();
  }
  private playYears(from: number) {
    if (this.playing) {
      clearInterval(this.playing);
      this.playing = null;
      return;
    }
    const s = this.span;
    if (!s) return;
    let y = from;
    this.setYear(y, true);
    this.playing = setInterval(() => {
      y++;
      if (y >= s.to) {
        clearInterval(this.playing!);
        this.playing = null;
        this.setYear(s.to, true);
        if (this.open === 'time') this.renderTime();
        return;
      }
      this.setYear(y, y % 5 === 0);
    }, 110);
  }
  /** Whether the visitor asked to see the city to come, kept between visits. */
  wantsFuture() {
    return get('future', false) === true;
  }
  /** Called once the engine is up: learn whether this city can show itself in a year. */
  learnYears() {
    void this.en.city.yearSpan().then((s) => {
      this.span = s;
      if (s && this.open === 'time') this.renderTime();
    });
  }
  private renderFuture() {
    const f = this.hooks.future;
    if (!f?.models.length) return;
    const rising = f.models.filter((m) => m.s).length;
    this.drawer.append(
      h('div', { class: 'dh' }, h('h2', {}, tr('The city to come'))),
      this.sw(tr('Show buildings that are approved or rising'), f.on, (v) => {
        put('future', v);
        void f.show(v);
      }),
      h(
        'p',
        { class: 'quiet' },
        `${f.models.length} buildings: ${f.models.length - rising} approved in blue, ${rising} under construction in amber. They stand among today's buildings, including any they will replace. ${f.credit}.`,
      ),
    );
  }
  /** While a map of the past is on the ground, say which and whose it is, with a way back. */
  private pastNote() {
    const p = this.hooks.past,
      m = p?.current,
      y = this.year,
      old = document.getElementById('pastnote');
    if (!m && y == null) {
      if (old) document.body.removeChild(old);
      return;
    }
    const el = old ?? h('div', { id: 'pastnote', role: 'status' });
    if (!old) document.body.append(el);
    const text =
      y === Infinity
        ? ` ${getLang() === 'cs' ? 'Schválené a rozestavěné budovy' : 'Buildings approved or rising'} · ${this.hooks.future?.credit ?? ''}`
        : m
          ? ` ${m.photo ? tr('Air photograph') : m.name.replace(/\s*\([^)]*\)\s*$/, '')}${y != null && m.year !== y ? ` (${m.year})` : ''} · ${m.credit}`
          : this.yearMap
            ? ' ' + tr('No map of that time for the place in view')
            : ' ' + tr('Buildings standing in this year');
    const today = () => {
      if (this.playing) {
        clearInterval(this.playing);
        this.playing = null;
      }
      this.year = null;
      void this.en.city.showYear(null);
      p?.show(null);
      void this.hooks.future?.show(this.wantsFuture());
      this.pastNote();
      if (this.open === 'time') this.renderTime();
    };
    el.replaceChildren(
      h('b', {}, y != null ? this.yearText(y) : String(m!.year)),
      h('span', {}, text),
      h('button', { title: tr('Back to today'), 'aria-label': tr('Back to today'), onclick: today }, tr('Today')),
    );
  }

  /** The ground as it was mapped or photographed in an earlier year, for the place in view. */
  private renderPast() {
    const cs = getLang() === 'cs',
      p = this.hooks.past;
    if (!p?.maps.length) return;
    const here = p.at(this.en.rig.pose.x, this.en.rig.pose.z),
      cur = p.current,
      l = cur && !here.includes(cur) ? [...here, cur] : here;
    const sel = h(
      'select',
      {
        'aria-label': tr('The ground in the past'),
        onchange: (e: Event) => {
          p.show((e.target as HTMLSelectElement).value || null);
          this.pastNote();
          this.renderTime();
        },
      },
      h('option', { value: '' }, tr('Today')),
      ...l.map((m) =>
        h(
          'option',
          { value: m.id, selected: m === cur },
          `${m.year} · ${m.photo ? tr('Air photograph') : m.name.replace(/\s*\([^)]*\)\s*$/, '')}`.slice(0, 70),
        ),
      ),
    );
    this.drawer.append(
      h('div', { class: 'dh' }, h('h2', {}, tr('The ground in the past'))),
      h('div', { class: 'past' }, sel),
      h(
        'p',
        { class: 'quiet' },
        cur
          ? `${cur.name}. ${cur.credit}.`
          : here.length
            ? cs
              ? `Pro tuto oblast je k dispozici ${here.length} historických map a leteckých snímků od roku ${here[0].year}.`
              : `${here.length} maps and air photographs cover the place in view, from ${here[0].year}. Move the view for other places.`
            : tr('No earlier maps cover the place in view.'),
      ),
    );
  }
  private renderClock() {
    const cs = getLang() === 'cs',
      c = this.clock,
      hr = c.lightHour(),
      hasHistory = c.range.frames > 2 && c.range.to - c.range.from >= 30e3;
    this.drawer.replaceChildren(
      h(
        'div',
        { class: 'dh' },
        h('h2', {}, tr('Light')),
        h(
          'button',
          {
            class: c.lightOffset == null ? 'on' : '',
            onclick: () => {
              c.setLight(null);
              this.renderTime();
            },
          },
          tr('Real time'),
        ),
      ),
      h('input', {
        type: 'range',
        min: 0,
        max: 24,
        step: 0.05,
        value: String(hr),
        'aria-label': tr('Light'),
        oninput: (e: Event) => {
          c.setLight(+(e.target as HTMLInputElement).value);
          (this.drawer.querySelector('.lt') as HTMLElement).textContent = tr(
            'Preview: lighting only. Vehicles and events stay live.',
          );
        },
      }),
      h(
        'p',
        { class: 'quiet lt' },
        c.lightOffset == null
          ? cs
            ? `Sleduje skutečné slunce nad ${CITY.id === 'prague' ? 'Prahou' : CITY.name}.`
            : `Following the real sun over ${CITY.name}.`
          : tr('Preview: lighting only. Vehicles and events stay live.'),
      ),
      h('div', { class: 'dh' }, h('h2', {}, tr('Season & weather preview'))),
      h(
        'div',
        { class: 'chips' },
        ...(
          [
            ['Actual', null],
            ['Spring', 'spring'],
            ['Summer', 'summer'],
            ['Autumn', 'autumn'],
            ['Snow', 'snow'],
            ['Rain', 'rain'],
            ['Fog', 'fog'],
          ] as const
        ).map(([n, k]) =>
          h(
            'button',
            {
              class: c.preview === k ? 'on' : '',
              onclick: () => {
                c.preview = k;
                c.fire();
                this.renderTime();
              },
            },
            tr(n),
          ),
        ),
      ),
      h('div', { class: 'dh' }, h('h2', {}, tr('Playback'))),
      hasHistory
        ? h(
            'p',
            { class: 'quiet' },
            cs ? `Nahráváno od ${fWhen(c.range.from)}.` : `Recorded since ${fWhen(c.range.from)}.`,
          )
        : h('p', { class: 'quiet' }, tr('History is recording; check back in a few minutes.')),
      h(
        'div',
        { class: 'chips' },
        ...(
          [
            ['Live', 0],
            ['30 min ago', 30],
            ['2 h ago', 120],
            ['12 h ago', 720],
            ['Start', -1],
          ] as const
        )
          .filter(([, m]) => m <= 0 || Date.now() - m * 60e3 > c.range.from - 5 * 60e3)
          .map(([n, m]) =>
            h(
              'button',
              {
                class: (m === 0) === c.isLive && m === 0 ? 'on' : '',
                disabled: !hasHistory && m !== 0,
                onclick: () => (m === 0 ? c.goLive() : c.seek(m < 0 ? c.range.from : Date.now() - m * 60e3)),
              },
              tr(n),
            ),
          ),
      ),
    );
    void c.refreshRange();
  }
  private renderBar() {
    const cs = getLang() === 'cs',
      c = this.clock;
    this.bar.hidden = c.isLive && !c.preview && c.lightOffset == null;
    if (this.bar.hidden) return;
    if (c.isLive) {
      this.bar.className = 'tbar mini';
      const pv = c.preview ? tr(c.preview[0].toUpperCase() + c.preview.slice(1)) : '';
      this.bar.replaceChildren(
        h(
          'span',
          {},
          (cs ? 'Náhled: ' : 'Previewing ') +
            [pv, c.lightOffset != null ? (cs ? 'světlo v ' : 'light at ') + fTime(c.lightTime()) : '']
              .filter(Boolean)
              .join(', '),
        ),
        h(
          'button',
          {
            onclick: () => {
              c.preview = null;
              c.setLight(null);
              c.fire();
            },
          },
          tr('Back to now'),
        ),
      );
      return;
    }
    if (this.bar.dataset.m !== 'pb' || !this.bar.querySelector('input')) {
      this.bar.dataset.m = 'pb';
      this.bar.className = 'tbar';
      const rng = h('input', {
        type: 'range',
        min: String(c.range.from),
        max: String(c.range.to),
        step: '1000',
        'aria-label': tr('Playback'),
        oninput: (e: Event) => c.seek(+(e.target as HTMLInputElement).value),
      });
      this.bar.replaceChildren(
        h('button', {
          class: 'pp',
          'aria-label': tr('Playback'),
          onclick: () => {
            c.paused = !c.paused;
            c.fire();
          },
        }),
        rng,
        h('span', { class: 'pt' }),
        ...[1, 10, 60].map((s) =>
          h(
            'button',
            {
              class: 'sp',
              'data-s': String(s),
              onclick: () => {
                c.speed = s;
                c.fire();
              },
            },
            s + '×',
          ),
        ),
        h('button', { class: 'pri', onclick: () => c.goLive() }, tr('Live')),
      );
    }
    const q = (s: string) => this.bar.querySelector(s) as any;
    q('.pp').replaceChildren(svg(c.paused ? I.play : I.pause, 16));
    q('input').value = String(c.now());
    q('.pt').textContent = fWhen(c.now(), Date.now());
    this.bar
      .querySelectorAll('.sp')
      .forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.s === String(c.speed)));
  }
  // ------------------------------------------------------------ sources
  private srcQ = '';
  private async renderSources() {
    const cs = getLang() === 'cs';
    this.drawer.replaceChildren(h('div', { class: 'dh' }, h('h2', {}, tr('Data sources'))));
    let l: (SourceRecord & { health: SourceHealth | null; lastSuccess: number | null; reliability: number | null })[];
    try {
      l = await (await fetch('/api/sources')).json();
    } catch {
      this.drawer.append(h('p', { class: 'quiet' }, tr('The source registry could not be loaded.')));
      return;
    }
    if (this.open !== 'sources') return;
    const now = Date.now(),
      st = (r: (typeof l)[0]) => r.health?.state ?? (r.status === 'baked' ? 'baked' : 'none'),
      ord: Record<string, number> = { error: 0, stale: 1, starting: 2, ok: 3, dormant: 4, baked: 5, none: 6 };
    l.sort((a, b) => ord[st(a)] - ord[st(b)] || a.name.localeCompare(b.name));
    const c = (f: (r: (typeof l)[0]) => boolean) => l.filter(f).length;
    const list = h('div', { class: 'src' }),
      draw = () =>
        list.replaceChildren(
          ...l
            .filter(
              (r) =>
                !this.srcQ ||
                `${r.name} ${r.provider} ${r.category} ${r.status} ${r.class}`.toLowerCase().includes(this.srcQ),
            )
            .slice(0, 400)
            .map((r) =>
              h(
                'details',
                { class: 's-' + st(r) },
                h(
                  'summary',
                  {},
                  h('i'),
                  h('span', {}, r.name),
                  h(
                    'em',
                    {},
                    r.health?.lastSuccess
                      ? ago(now - r.health.lastSuccess)
                      : st(r) === 'dormant'
                        ? tr('needs key')
                        : r.status === 'integrated'
                          ? '–'
                          : tr(r.status),
                  ),
                ),
                h(
                  'dl',
                  {},
                  ...([
                    this.row(tr('Provider'), r.provider),
                    this.row(tr('Class'), r.class),
                    this.row(
                      tr('Status'),
                      r.health?.error ? `${st(r)}: ${r.health.error}` : st(r) === 'none' ? r.status : st(r),
                    ),
                    this.row(
                      tr('Newest data'),
                      r.health?.newestObservation
                        ? cs
                          ? `stáří ${ago(now - r.health.newestObservation)}`
                          : `${ago(now - r.health.newestObservation)} old`
                        : null,
                    ),
                    this.row(tr('Response'), r.health?.latencyMs ? `${r.health.latencyMs} ms` : r.observedLatency),
                    this.row(
                      tr('Reliability'),
                      r.reliability != null
                        ? `${(r.reliability * 100).toFixed(0)}%${cs ? ' úspěšných dotazů' : ' of polls'}`
                        : null,
                    ),
                    this.row(tr('Updates'), r.updateFrequency),
                    this.row(tr('Access'), [r.auth, r.pricing].filter(Boolean).join('; ')),
                    this.row(tr('Limits'), r.rateLimit),
                    this.row(tr('License'), r.license),
                    this.row(tr('Tested'), r.tested ? `${r.tested.at}: ${r.tested.result}` : null),
                    this.row(tr('Caveats'), r.limitations),
                    this.row(tr('To activate'), r.activation),
                  ].filter(Boolean) as Node[]),
                ),
                safeUrl(r.docs)
                  ? h('a', { href: safeUrl(r.docs), target: '_blank', rel: 'noopener noreferrer' }, tr('Documentation'))
                  : null,
              ),
            ),
        );
    this.drawer.append(
      h(
        'p',
        { class: 'quiet' },
        cs
          ? `${c((r) => st(r) === 'ok')} živých, ${c((r) => st(r) === 'stale' || st(r) === 'error')} s chybou, ${c((r) => st(r) === 'dormant')} čeká na klíč, ${c((r) => r.status === 'baked')} zapečeno v modelu. Celkem ${l.length} zdrojů.`
          : `${c((r) => st(r) === 'ok')} live, ${c((r) => st(r) === 'stale' || st(r) === 'error')} failing, ${c((r) => st(r) === 'dormant')} waiting for a key, ${c((r) => r.status === 'baked')} baked into the city. ${l.length} investigated in all.`,
      ),
      h('input', {
        type: 'search',
        placeholder: tr('Filter sources'),
        'aria-label': tr('Filter sources'),
        value: this.srcQ,
        oninput: (e: Event) => {
          this.srcQ = (e.target as HTMLInputElement).value.toLowerCase();
          draw();
        },
      }),
      list,
    );
    draw();
  }
  private renderSettings() {
    const cs = getLang() === 'cs',
      q = get('quality', 'auto');
    this.drawer.replaceChildren(
      h('div', { class: 'dh' }, h('h2', {}, tr('Language'))),
      h(
        'div',
        { class: 'chips' },
        ...(
          [
            ['en', 'English'],
            ['cs', 'Čeština'],
          ] as const
        ).map(([code, label]) =>
          h('button', { class: getLang() === code ? 'on' : '', onclick: () => setLang(code) }, label),
        ),
      ),
      h('div', { class: 'dh' }, h('h2', {}, tr('Auto ambient mode'))),
      h(
        'div',
        { class: 'chips' },
        ...([0, 1, 3, 5, 15] as const).map((m) =>
          h(
            'button',
            {
              class: this.autoAmbient === m ? 'on' : '',
              onclick: () => {
                this.autoAmbient = m;
                put('autoAmbient', m);
                this.armAutoAmbient();
                this.renderSettings();
              },
            },
            m === 0 ? tr('Off') : `${m} min`,
          ),
        ),
      ),
      h('p', { class: 'quiet' }, tr('Automatically enters ambient mode after inactivity.')),
      h('div', { class: 'dh' }, h('h2', {}, tr('Rendering'))),
      h(
        'div',
        { class: 'chips' },
        ...(['auto', 'high', 'medium', 'low', 'mini'] as const).map((k) => {
          const lbl = k === 'mini' ? tr('Lightest') : tr(k[0].toUpperCase() + k.slice(1));
          return h(
            'button',
            {
              class: q === k ? 'on' : '',
              onclick: () => {
                put('quality', k);
                this.en.setQuality(k);
                this.renderSettings();
              },
            },
            lbl + (k === 'auto' ? ` (${this.en.tier})` : ''),
          );
        }),
      ),
      this.sw(tr('Miniature focus'), this.en.post.dof > 0, (v) => {
        this.en.post.dof = v ? 1 : 0;
        put('dof', v);
      }),
      this.sw(tr('Notifications'), this.notify, async (v) => {
        if (v && 'Notification' in window && Notification.permission !== 'granted')
          v = (await Notification.requestPermission()) === 'granted';
        this.notify = v;
        put('notify', v);
        if (this.open === 'settings') this.renderSettings();
      }),
      h('p', { class: 'quiet diag', title: tr('Graphics in use') }, this.en.diag()),
      h(
        'p',
        { class: 'quiet' },
        tr('Notifications cover severe weather, emergency alerts and major disruptions while this tab is open.'),
      ),
      h('div', { class: 'dh' }, h('h2', {}, tr('Controls'))),
      h(
        'dl',
        { class: 'keys' },
        ...([
          ['Drag', 'Pan'],
          ['Right-drag', 'Rotate and tilt'],
          ['Scroll, pinch', 'Zoom'],
          ['W A S D', 'Move'],
          ['Q E, R V', 'Turn, tilt'],
          ['N', 'Face north'],
          ['U', cs ? 'Podzemí' : 'Underground'],
          ['M', 'Ambient mode'],
          ['H', 'Hide interface'],
          ['/', 'Search'],
        ].map(([a, b]) => this.row(tr(a), tr(b))) as Node[]),
      ),
    );
  }
  private legend() {
    return h(
      'ul',
      { class: 'legend' },
      ...(
        [
          ['observed', 'Observed', 'reported by a vehicle, sensor or agency'],
          ['estimated', 'Estimated', 'worked out from observations'],
          ['scheduled', 'Scheduled', 'published, not confirmed'],
          ['historical', 'Historical', 'a record of something over'],
          ['simulated', 'Simulated', 'street cars, lit windows, some street lamps'],
        ] as const
      ).map(([c, n, t]) => h('li', { class: 'lg-' + c }, h('i'), h('b', {}, tr(n)), h('span', {}, tr(t)))),
    );
  }
  private renderAbout() {
    this.drawer.replaceChildren(
      h('div', { class: 'dh' }, h('h2', {}, tr('About'))),
      h('p', {}, aboutLead()),
      h('div', { class: 'dh' }, h('h2', {}, tr('How it knows'))),
      this.legend(),
      h('p', { class: 'quiet' }, `${tr('Click anything to see its source and age.')} ${aboutFormNote()}`),
      ...(TEXT.more?.length
        ? [
            h('div', { class: 'dh' }, h('h2', {}, tr('More to find'))),
            ...TEXT.more.map((t) => h('p', { class: 'credits' }, t)),
          ]
        : []),
      h('div', { class: 'dh' }, h('h2', {}, tr('Getting around'))),
      h('p', { class: 'credits' }, aboutGettingAround(matchMedia('(pointer: coarse)').matches)),
      h('div', { class: 'dh' }, h('h2', {}, tr('Sources'))),
      h(
        'p',
        { class: 'credits' },
        ...(
          TEXT.credits ?? [
            'Map: © ',
            ['OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
            ' and Overture Maps Foundation. ',
          ]
        ).map((c) => (typeof c === 'string' ? c : this.a(c[0], c[1]))),
      ),
      h(
        'p',
        { class: 'credits' },
        h(
          'button',
          {
            class: 'lk',
            onclick: () => {
              this.close();
              this.toggle('sources');
            },
          },
          tr('All sources and their status'),
        ),
      ),
      h('div', { class: 'dh' }, h('h2', {}, tr('Independent experiment'))),
      h('p', { class: 'credits' }, aboutStandingNote()),
      ...this.made(),
    );
  }
  private byEl: HTMLElement | null = null;
  /** Under the title: who made this city's site, and the list of cities it is part of. It is in every picture taken of the page, where About is not. */
  private byline() {
    const cs = getLang() === 'cs',
      by = CITY.by,
      parts = [
        by ? [cs ? 'od ' : 'by ', by.url ? this.a(by.name, by.url) : by.name] : null,
        CITY.credit !== false ? [cs ? 'Součást ' : 'Part of ', this.a(...ENGINE.world)] : null,
      ].filter(Boolean) as (Node | string)[][];
    if (!parts.length) return null;
    const kids = parts.flatMap((x, i) => (i ? [' · ', ...x] : x));
    if (this.byEl) {
      this.byEl.replaceChildren(...kids);
      return this.byEl;
    }
    return (this.byEl = h('p', { class: 'by' }, ...kids));
  }
  /** Who made this city's site, what it is built on and part of, and where the code is. The engine's own credit stays unless the city file says "credit": false. */
  private made(): Node[] {
    const cs = getLang() === 'cs',
      by = CITY.by,
      on = CITY.credit !== false;
    const forCity = cs
      ? CITY.id === 'prague'
        ? 'Pro Prahu vytvořil '
        : `Pro ${CITY.name} vytvořil `
      : `Made for ${CITY.name} by `;
    const line = [
      by ? [forCity, by.url ? this.a(by.name, by.url) : by.name, '. '] : null,
      on && CITY.repo !== ENGINE.repo
        ? [cs ? 'Postaveno na ' : 'Built on ', this.a(ENGINE.title, ENGINE.repo), '. ']
        : null,
      on ? [cs ? 'Součást ' : 'Part of ', this.a(...ENGINE.world), '. '] : null,
      CITY.repo
        ? [
            cs ? 'Otevřený kód: ' : 'The code is open: ',
            this.a(cs ? 'zdroj na GitHubu' : 'source on GitHub', CITY.repo),
            cs ? '. Našli jste chybu? ' : '. Found something wrong? ',
            this.a(cs ? 'Nahlásit' : 'Report it', CITY.repo + '/issues'),
            '.',
          ]
        : null,
    ].filter(Boolean) as (Node | string)[][];
    return line.length
      ? ([
          h('div', { class: 'dh' }, h('h2', {}, tr('Who made this'))),
          h('p', { class: 'credits' }, ...line.flat()),
          this.signup('bd-email'),
        ].filter(Boolean) as Node[])
      : [];
  }
  /** The city's email signup, when it has one: a plain form that posts in a new tab, so the map stays where it is. */
  private signup(id: string) {
    const n = CITY.newsletter;
    if (!n || !AT_HOME) return null;
    return h(
      'form',
      { class: 'nl', action: n.action, method: 'post', target: '_blank' },
      h('label', { for: id }, n.label),
      h(
        'div',
        {},
        h('input', { type: 'email', name: 'email', id, required: true, autocomplete: 'email' }),
        n.tag ? h('input', { type: 'hidden', name: 'tag', value: n.tag }) : null,
        h('input', { type: 'submit', value: tr('Subscribe') }),
      ),
      n.note || n.credit
        ? h('p', { class: 'quiet' }, n.note ? n.note + ' ' : null, n.credit ? this.a(n.credit[0], n.credit[1]) : null)
        : null,
    );
  }
  /** One small card, once. */
  welcome() {
    if (get('met', false) || this.ambient) return;
    const touch = matchMedia('(pointer: coarse)').matches,
      go = () => {
        put('met', true);
        c.remove();
      },
      c = h(
        'section',
        { class: 'card', 'aria-label': tr('Welcome') },
        h('p', {}, welcomeLead(touch)),
        h(
          'p',
          { class: 'quiet' },
          tr(
            touch
              ? 'Drag to move, pinch to zoom, two fingers to turn and tilt.'
              : 'Drag to move, right-drag to turn and tilt, scroll to zoom.',
          ),
          ' ',
          tr('Street cars are simulated.'),
        ),
        h(
          'p',
          { class: 'acts' },
          h('button', { class: 'pri', onclick: go }, tr('Explore')),
          h(
            'button',
            {
              onclick: () => {
                go();
                this.toggle('about');
              },
            },
            tr('About'),
          ),
        ),
      );
    this.root.append(c);
    setTimeout(() => {
      if (c.isConnected) {
        c.classList.add('bye');
        setTimeout(go, 900);
      }
    }, 26000);
  }
  private a(t: string, u: string) {
    return h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, t);
  }
  private pushNotes(a: CityEvent[]) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    for (const e of a
      .filter(
        (x) =>
          x.severity >= 3 ||
          (x.severity === 2 && ['weather-alert', 'emergency-alert', 'transit-alert', 'flood'].includes(x.kind)),
      )
      .slice(0, 3)) {
      const n = new Notification(e.title, { body: e.detail?.slice(0, 160), tag: e.id });
      n.onclick = () => {
        focus();
        this.select({ t: 'event', id: e.id }, true);
      };
    }
  }
  // ------------------------------------------------------------ ambient
  private cineNext = 0;
  private cineLast = '';
  private autoAmbient: number = Number(get('autoAmbient', 0)) || 0;
  private autoAmbientT: ReturnType<typeof setTimeout> | null = null;
  private armAutoAmbient() {
    if (this.autoAmbientT) {
      clearTimeout(this.autoAmbientT);
      this.autoAmbientT = null;
    }
    if (this.autoAmbient <= 0 || this.ambient) return;
    this.autoAmbientT = setTimeout(() => {
      this.autoAmbientT = null;
      if (!this.ambient && !document.hidden && !this.playing && this.hooks.walk?.nav.phase !== 'guiding')
        this.setAmbient(true, true);
      else if (!this.ambient) this.armAutoAmbient();
    }, this.autoAmbient * 60000);
  }
  setAmbient(on: boolean, auto = false) {
    this.ambient = on;
    document.body.classList.toggle('ambient', on);
    document.body.classList.toggle('idle', on && auto);
    this.close();
    document.getElementById('b-ambient')?.classList.toggle('on', on);
    if (on) {
      if (this.autoAmbientT) {
        clearTimeout(this.autoAmbientT);
        this.autoAmbientT = null;
      }
      this.select(null);
      if (!auto) document.documentElement.requestFullscreen?.().catch(() => {});
      this.cineNext = 0;
      this.cineHold = 0;
    } else {
      this.en.rig.drift = 0;
      this.en.rig.follow = null;
      if (document.fullscreenElement) void document.exitFullscreen();
      this.capt.classList.remove('on');
      this.armAutoAmbient();
    }
  }
  private capt = this.root.appendChild(h('p', { class: 'caption' }));
  private caption(s: string) {
    this.capt.classList.remove('on');
    setTimeout(() => {
      this.capt.textContent = s;
      if (this.ambient) this.capt.classList.add('on');
    }, 700);
  }
  private cinematic(now: number) {
    const R = Math.random,
      rig = this.en.rig,
      opts: [string, number][] = [
        ['view', 3],
        ['train', 2],
        ['plane', 2],
        ['boat', 2],
        ['obs', 2],
        ['venue', this.world.activeVenues.size ? 2 : 0],
      ];
    let pick = 'view',
      tot = opts.reduce((s, o) => s + (o[0] === this.cineLast ? 0 : o[1]), 0),
      r = R() * tot;
    for (const [n, w] of opts) {
      if (n === this.cineLast) continue;
      r -= w;
      if (r <= 0) {
        pick = n;
        break;
      }
    }
    this.cineLast = pick;
    rig.follow = null;
    this.cineNext = now + 22000 + R() * 12000;
    const some = <T>(a: T[]) => a[Math.floor(R() * a.length)];
    const trk = (f: (t: Track) => boolean, dist: number, tilt: number) => {
      const t = some([...this.fleet.tracks.values()].filter(f));
      if (!t) return false;
      rig.flyTo({ x: t.x, z: t.z, dist, tilt, az: t.hd + (R() < 0.5 ? 35 : -35) }, 5);
      setTimeout(() => {
        if (this.ambient && this.cineLast === pick && performance.now() > this.cineHold) {
          rig.startFollow(() => this.fleet.pos(t.e.id));
          rig.drift = 1.2;
        }
      }, 5100);
      const p = t.e.props as any;
      this.caption(
        t.kind === 'aircraft'
          ? `${t.e.label}${p.typeName ? ', ' + p.typeName : ''}${p.from && p.to ? `, ${p.from} to ${p.to}` : ''}`
          : `${p.route && ['Red', 'Orange', 'Blue'].includes(p.route) ? p.route + ' Line' : t.e.label}${p.to ? ' to ' + p.to : ''}`,
      );
      return true;
    };
    if (
      pick === 'train' &&
      trk(
        (t) =>
          (t.kind === 'subway' || t.kind === 'lightrail' || t.kind === 'commuter') &&
          t.u !== 1 &&
          Math.hypot(t.x, t.z) < 11000,
        900 + R() * 900,
        28,
      )
    )
      return;
    if (
      pick === 'plane' &&
      trk((t) => t.kind === 'aircraft' && t.y > 8 && t.y < 900 && Math.hypot(t.x, t.z) < 18000, 1500 + R() * 1200, 22)
    )
      return;
    if (
      pick === 'boat' &&
      trk((t) => (t.kind === 'ferry' || t.kind === 'vessel') && Math.hypot(t.x, t.z) < 16000, 900 + R() * 700, 24)
    )
      return;
    if (pick === 'obs') {
      const o = some([...this.live.obs.values()].filter((q) => q.lat != null));
      if (o) {
        rig.flyTo({ x: toX(o.lon!), z: toZ(o.lat!), dist: 2400, tilt: 36, az: R() * 360 }, 6);
        this.caption(o.text);
        rig.drift = 1;
        return;
      }
    }
    if (pick === 'venue') {
      const [k, evs] = some([...this.world.activeVenues]) ?? [];
      const v = k ? this.world.venues.get(k) : null;
      if (v && evs) {
        rig.flyTo({ x: toX(v.lon), z: toZ(v.lat), dist: 1500, tilt: 32, az: R() * 360 }, 6);
        this.caption(`${evs[0].title}, ${v.label}`);
        rig.drift = 1.4;
        return;
      }
    }
    const [n, p] = some(VIEWS);
    rig.flyTo({ ...p, az: p.az! + (R() - 0.5) * 30 }, 7);
    this.caption(tr(n));
    setTimeout(() => {
      if (this.ambient) rig.drift = R() < 0.5 ? 0.9 : -0.9;
    }, 7200);
  }
}
export const VIEWS: [string, Partial<Pose>][] = CITY.places ?? [];

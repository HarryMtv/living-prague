import { describe, expect, it } from 'vite-plus/test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { ROOT, tilesCity, tilesDir } from '../../../server/src/core/load.ts';
import { localTime } from '../../../server/src/core/adapter.ts';
import { sunMoon, phenology } from '../../../web/src/engine/sky.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { decodeHeight, decodeTile } from '../../../web/src/engine/codec.ts';
import { Intelligence } from '../../../server/src/intel/engine.ts';
import { Store } from '../../../server/src/core/store.ts';
import type { CityEvent, Entity } from '../../../shared/model.ts';
import { pidKind, snapAtStop } from '../adapters/transit/pid-vehicles.ts';
import { parseDepartures, routeColor } from '../adapters/transit/_predictions.ts';
import { radarTile, wmo } from '../adapters/env/weather.ts';
import { RULES } from '../rules.ts';
import { agoPhrase, cityTitle, getLang, searchHint, setLang, t as tr, uiLocale } from '../../../web/src/ui/i18n.ts';
import { LAYERS, isLayerVisible, type Layer } from '../../../web/src/live/layers.ts';
import { CITY } from '../../../shared/city.ts';

describe('Prague config & assets', () => {
  it('uses metric units, Europe/Prague timezone and LKPR airport', () => {
    const c = JSON.parse(readFileSync(join(ROOT, 'cities/prague/city.json'), 'utf8'));
    expect(c.id).toBe('prague');
    expect(c.tz).toBe('Europe/Prague');
    expect(c.units).toBe('metric');
    expect(c.airport?.icao).toBe('LKPR');
    expect(c.airport?.geoidM).toBeGreaterThan(35);
  });

  it('has a skyline boot.svg with ghost and ink paths', () => {
    const svg = readFileSync(join(ROOT, 'cities/prague/boot.svg'), 'utf8');
    expect(svg).toContain('class="ghost"');
    expect(svg).toContain('class="ink"');
  });
});

describe('time (Europe/Prague)', () => {
  it('parses local Prague times across CET and CEST', () => {
    expect(localTime('2026-12-15 21:30')).toBe(Date.parse('2026-12-15T21:30:00+01:00'));
    expect(localTime('2026-07-04T21:30:00')).toBe(Date.parse('2026-07-04T21:30:00+02:00'));
  });
});

describe('sky (Prague 50.08° N)', () => {
  it('puts the summer solstice sun near 63.4° altitude at solar noon', () => {
    const noon = sunMoon(Date.parse('2026-06-21T13:04:00+02:00')).sun;
    expect(noon.alt).toBeCloseTo(63.4, 0);
    expect(noon.az).toBeGreaterThan(176);
    expect(noon.az).toBeLessThan(184);
  });

  it('follows northern temperate seasons', () => {
    expect(phenology(Date.UTC(2026, 6, 1)).leaf).toBe(1);
    expect(phenology(Date.UTC(2026, 9, 20)).autumn).toBeGreaterThan(0.8);
    expect(phenology(Date.UTC(2026, 11, 15)).leaf).toBeLessThan(0.05);
  });
});

describe('Prague adapter helpers', () => {
  it('maps PID GTFS route types to renderer vehicle kinds', () => {
    expect(pidKind(1)).toBe('subway');
    expect(pidKind(0)).toBe('lightrail');
    expect(pidKind(7)).toBe('lightrail'); // Petřín funicular
    expect(pidKind(2)).toBe('commuter');
    expect(pidKind(4)).toBe('ferry');
    expect(pidKind(3)).toBe('bus');
    expect(pidKind(11)).toBe('bus'); // trolleybus
  });

  it('snaps at_stop vehicles within 160 m to the exact PID platform coordinate', () => {
    const stop = { name: 'Průběžná', lat: 50.071594, lon: 14.486572 };
    const snapped = snapAtStop(50.07145, 14.48587, 'at_stop', stop); // 52 m before stop
    expect(snapped.snapped).toBe(true);
    expect(snapped.lat).toBe(stop.lat);
    expect(snapped.lon).toBe(stop.lon);
    // Moving vehicles stay on raw coordinates
    expect(snapAtStop(50.07145, 14.48587, 'on_track', stop).snapped).toBe(false);
    // Outliers > 160 m away are not teleported
    expect(snapAtStop(50.08, 14.42, 'at_stop', stop).snapped).toBe(false);
  });

  it('parses Golemio PID departure boards with line colors, platforms and delays', () => {
    const now = Date.parse('2026-12-16T15:00:00+01:00');
    const deps = parseDepartures(
      {
        departures: [
          {
            route: { short_name: 'C', type: 1 },
            trip: { headsign: 'Letňany' },
            stop: { platform_code: '1' },
            departure_timestamp: {
              predicted: '2026-12-16T15:02:00+01:00',
              scheduled: '2026-12-16T15:02:00+01:00',
              minutes: '2',
            },
            delay: { is_available: true, minutes: 0 },
          },
          {
            route: { short_name: 'S9', type: 2 },
            trip: { headsign: 'Praha-Vysočany' },
            stop: { platform_code: '7J' },
            departure_timestamp: {
              predicted: '2026-12-16T15:04:00+01:00',
              scheduled: '2026-12-16T14:59:00+01:00',
              minutes: '4',
            },
            delay: { is_available: true, minutes: 5 },
          },
          {
            route: { short_name: '9', type: 0 },
            trip: { headsign: 'Cancelled', is_canceled: true },
            departure_timestamp: { predicted: '2026-12-16T15:01:00+01:00' },
          },
        ],
      },
      now,
    );
    expect(deps).toHaveLength(2);
    expect(deps[0]).toMatchObject({
      color: '#CF003D',
      headsign: 'C · Letňany (1)',
      minutes: 2,
      status: '',
      basis: 'estimated',
    });
    expect(deps[1]).toMatchObject({
      color: '#251E62',
      headsign: 'S9 · Praha-Vysočany (7J)',
      minutes: 4,
      status: '+5 min',
      basis: 'estimated',
    });
    expect(routeColor('A', 1)).toBe('#00A562');
    expect(routeColor('B', 1)).toBe('#F8B322');
  });

  it('maps WMO weather codes to scene conditions', () => {
    expect(wmo(95, 1)).toBe('thunder');
    expect(wmo(73, 0.9)).toBe('snow');
    expect(wmo(61, 0.8)).toBe('rain');
    expect(wmo(45, 0.5)).toBe('fog');
    expect(wmo(0, 0.1)).toBe('clear');
  });

  it('computes a zoom-7 radar tile whose bounds completely contain Greater Prague', () => {
    const t = radarTile(50.0755, 14.4378, 7);
    expect([t.z, t.x, t.y]).toEqual([7, 69, 43]);
    expect(t.bounds.west).toBeLessThan(14.2138);
    expect(t.bounds.east).toBeGreaterThan(14.6618);
    expect(t.bounds.south).toBeLessThan(49.9316);
    expect(t.bounds.north).toBeGreaterThan(50.2194);
  });
});

const city = tilesDir();
describe.skipIf(!existsSync(city + '/meta.json') || tilesCity() !== 'prague')('baked Prague', () => {
  const meta = existsSync(city + '/meta.json') ? JSON.parse(readFileSync(city + '/meta.json', 'utf8')) : null;

  it('puts Petřín Hill well above the Vltava at Charles Bridge', () => {
    const z = gunzipSync(readFileSync(city + '/height.bin.gz'));
    const h = decodeHeight(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer, meta.gw, meta.gh);
    const at = (lat: number, lon: number) =>
      h[Math.round((-toZ(lat) - meta.gn0) / meta.cell) * meta.gw + Math.round((toX(lon) - meta.gx0) / meta.cell)] / 16;
    const petrin = at(50.0835, 14.3951),
      vltava = at(50.0865, 14.4114);
    expect(petrin).toBeGreaterThan(280);
    expect(vltava).toBeLessThan(210);
    expect(petrin - vltava).toBeGreaterThan(80);
  });

  it('bakes Prague Metro A, B, C and tram routes with PID colours', () => {
    const shapesPath = existsSync(city + '/shapes.json.gz') ? city + '/shapes.json.gz' : city + '/shapes.json';
    const raw = readFileSync(shapesPath);
    const shapes = JSON.parse((shapesPath.endsWith('.gz') ? gunzipSync(raw) : raw).toString());
    expect(shapes.rail.L991?.type).toBe('subway');
    expect(shapes.rail.L991?.color).toBe('#00A562');
    expect(shapes.rail.L992?.color).toBe('#F8B322');
    expect(shapes.rail.L993?.color).toBe('#CF003D');
    expect(Object.keys(shapes.bus).length).toBeGreaterThan(100);
  });

  it('indexes Prague historical plans (1791–1944) and aerial orthophotos (1938–2025)', () => {
    const pastPath = join(city, 'past/maps.json');
    expect(existsSync(pastPath)).toBe(true);
    const past = JSON.parse(readFileSync(pastPath, 'utf8')) as {
      v: string;
      maps: { id: string; year: number; url: string; b: number[]; z: number[]; photo: boolean }[];
    };
    expect(past.maps.length).toBeGreaterThanOrEqual(20);
    expect(past.maps[0].year).toBeLessThanOrEqual(1800);
    expect(past.maps.at(-1)!.year).toBeGreaterThanOrEqual(2024);
    expect(past.maps.some((m) => m.id === 'orto-1938' && m.photo)).toBe(true);
    expect(past.maps.some((m) => m.id === 'orto-1945' && m.photo)).toBe(true);
    expect(past.maps.some((m) => m.id === 'juttner-1816' && !m.photo)).toBe(true);
    for (const m of past.maps) {
      expect(m.url).toMatch(/^https:\/\//);
      expect(m.url).toContain('{bbox}');
      expect(m.b[0]).toBeLessThan(m.b[2]);
      expect(m.b[1]).toBeLessThan(m.b[3]);
    }
  });

  it('bakes Prague building records with OSM/RÚIAN addresses, Czech heritage and Wikipedia links', () => {
    const rMeta = join(city, 'r/meta.json');
    const rWiki = join(city, 'r/wiki.json');
    expect(existsSync(rMeta)).toBe(true);
    expect(existsSync(rWiki)).toBe(true);
    const meta = JSON.parse(readFileSync(rMeta, 'utf8'));
    const wiki = JSON.parse(readFileSync(rWiki, 'utf8')) as Record<string, [string | null, string | null]>;
    expect(meta.links?.h).toContain('pamatkovykatalog.cz');
    expect(Object.keys(wiki).length).toBeGreaterThan(5000);
    expect(wiki.Q244816?.[0]).toBe('Dancing House');
    expect(wiki.Q5949?.[0]).toBe('St. Vitus Cathedral');
    expect(wiki.Q193369?.[0]).toBe('Prague Castle');
  });

  it('aligns baked building records with their true 3D tile and geographic coordinates', () => {
    const check = (tx: number, ty: number, addr: string, lat: number, lon: number) => {
      const bBuf = gunzipSync(readFileSync(join(city, `b/${tx}_${ty}.bin.gz`)));
      const tile = decodeTile(bBuf.buffer.slice(bBuf.byteOffset, bBuf.byteOffset + bBuf.byteLength) as ArrayBuffer);
      const I = tile.s.info as Int16Array;
      const rec = JSON.parse(gunzipSync(readFileSync(join(city, `r/${tx}_${ty}.json.gz`))).toString()) as {
        p: { a?: string }[];
        b: number[];
      };
      expect(rec.b.length).toBe(I.length / 7);
      const bIdx = rec.b.findIndex((ri) => ri >= 0 && rec.p[ri]?.a === addr);
      expect(bIdx).toBeGreaterThanOrEqual(0);
      const cx = tx * 1000 + 500 + (I[bIdx * 7] + I[bIdx * 7 + 2]) / 8;
      const cy = ty * 1000 + 500 + (I[bIdx * 7 + 1] + I[bIdx * 7 + 3]) / 8;
      expect(Math.hypot(cx - toX(lon), cy - -toZ(lat))).toBeLessThan(35);
    };
    check(0, 2, 'Tusarova 1384/25', 50.10206, 14.44829);
    check(-2, 1, 'Staroměstské náměstí 1/3', 50.08696, 14.42028);
    check(-2, -1, 'Rašínovo nábřeží 1981/80', 50.07541, 14.41411);
    const tile03 = JSON.parse(gunzipSync(readFileSync(join(city, 'r/0_3.json.gz'))).toString()) as {
      p: { a?: string }[];
    };
    expect(tile03.p.some((r) => r.a === 'Tusarova 1384/25')).toBe(false);
  });

  it('bakes Vltava flood lines, flood barriers, Blanka road tunnels and Metro tunnels', () => {
    const oMeta = join(city, 'o/meta.json');
    expect(existsSync(oMeta)).toBe(true);
    const meta = JSON.parse(readFileSync(oMeta, 'utf8')) as { overlays: { id: string }[] };
    const ids = meta.overlays.map((o) => o.id);
    for (const id of ['flood-q20', 'flood-q100', 'flood-2002', 'flood-barriers', 'tunnels', 'rail-tunnels']) {
      expect(ids).toContain(id);
      const gz = join(city, `o/${id}.json.gz`);
      expect(existsSync(gz)).toBe(true);
      const data = JSON.parse(gunzipSync(readFileSync(gz)).toString()) as { lines: number[][] };
      expect(data.lines.length).toBeGreaterThan(50);
    }
  });

  it('bakes per-vertex building years across near/mid/far LOD tiles for Prague through the centuries', () => {
    const yMeta = join(city, 'years/meta.json');
    expect(existsSync(yMeta)).toBe(true);
    const meta = JSON.parse(readFileSync(yMeta, 'utf8')) as {
      from: number;
      to: number;
      tiles: Record<string, string[]>;
    };
    expect(meta.from).toBeLessThanOrEqual(1800);
    expect(meta.to).toBeGreaterThanOrEqual(2025);
    expect(meta.tiles.b.length).toBeGreaterThan(500);
    expect(meta.tiles.m.length).toBeGreaterThan(500);
    expect(meta.tiles.l.length).toBeGreaterThan(20);
    expect(existsSync(join(city, 'years/b', meta.tiles.b[0] + '.bin.gz'))).toBe(true);

    // Verify per-vertex years stay aligned with building records (Dancing House in tile -2_-1, built 1994)
    const bBuf = gunzipSync(readFileSync(join(city, 'b/-2_-1.bin.gz')));
    const tile = decodeTile(bBuf.buffer.slice(bBuf.byteOffset, bBuf.byteOffset + bBuf.byteLength) as ArrayBuffer);
    const pos = tile.s.p as Int16Array;
    const I = tile.s.info as Int16Array;
    const rec = JSON.parse(gunzipSync(readFileSync(join(city, 'r/-2_-1.json.gz'))).toString()) as {
      p: { a?: string; y?: number }[];
      b: number[];
    };
    const bIdx = rec.b.findIndex((ri) => ri >= 0 && rec.p[ri]?.a === 'Rašínovo nábřeží 1981/80');
    expect(bIdx).toBeGreaterThanOrEqual(0);
    const expectedYear = rec.p[rec.b[bIdx]].y!;
    expect(expectedYear).toBe(1994);
    const yBuf = gunzipSync(readFileSync(join(city, 'years/b/-2_-1.bin.gz')));
    const runs = new Uint16Array(yBuf.buffer, yBuf.byteOffset, yBuf.byteLength / 2);
    const x0 = I[bIdx * 7] / 4 - 1,
      n0 = I[bIdx * 7 + 1] / 4 - 1,
      x1 = I[bIdx * 7 + 2] / 4 + 1,
      n1 = I[bIdx * 7 + 3] / 4 + 1;
    let v = 0,
      inside = 0,
      matched = 0;
    for (let i = 0; i + 1 < runs.length; i += 2) {
      const cnt = runs[i],
        yr = runs[i + 1];
      for (let end = v + cnt; v < end; v++) {
        const vx = pos[v * 4] / 16,
          vn = -pos[v * 4 + 2] / 16;
        if (vx >= x0 && vx <= x1 && vn >= n0 && vn <= n1) {
          inside++;
          if (yr === expectedYear) matched++;
        }
      }
    }
    expect(inside).toBeGreaterThan(20);
    expect(matched / inside).toBeGreaterThan(0.5);
  });
});

describe('layer visibility (hiddenLayers)', () => {
  const make = (o: Partial<Layer> & { id: string }): Layer => ({
    name: o.id,
    group: 'Streets',
    on: false,
    icon: 'dot',
    color: '#000000',
    far: 0,
    ...o,
  });
  const hidden = new Set(['roads']);

  it('hides a hidden layer when it has no live items', () => {
    expect(isLayerVisible(make({ id: 'roads' }), 0, hidden)).toBe(false);
    expect(isLayerVisible(make({ id: 'roads' }), -1, hidden)).toBe(false);
    expect(isLayerVisible(make({ id: 'roads', overlay: '' }), 0, hidden)).toBe(false);
  });

  it('shows a hidden layer when it has live items', () => {
    expect(isLayerVisible(make({ id: 'roads' }), 1, hidden)).toBe(true);
    expect(isLayerVisible(make({ id: 'roads' }), 3, hidden)).toBe(true);
  });

  it('shows a hidden overlay layer even when it has no live items', () => {
    expect(isLayerVisible(make({ id: 'o:tunnels', overlay: 'tunnels' }), 0, new Set(['o:tunnels']))).toBe(true);
  });

  it('shows a non-hidden layer even when it has no live items', () => {
    expect(isLayerVisible(make({ id: 'rail' }), 0, hidden)).toBe(true);
  });

  it('shows every layer when no hidden list is configured', () => {
    expect(LAYERS.every((l) => isLayerVisible(l, 0, new Set()))).toBe(true);
  });
});

describe('Prague hidden layers', () => {
  const ACTIVE = [
    'rail',
    'commuter',
    'bus',
    'air',
    'sea',
    'traffic',
    'stations',
    'transitalerts',
    'buoys',
    'sky',
    'weatheralerts',
    'clouds',
    'radar',
    'construction',
    'bikes',
    'ev',
    'counters',
    'sports',
    'venues',
    'crime-heatmap',
    'noise-heatmap',
    'price-heatmap',
    'livability-heatmap',
    'wildlife',
    'air-sensors',
    'infra',
  ];

  it('lists 15 unique known ids and hides exactly the unsupported layers', () => {
    const hidden = CITY.hiddenLayers ?? [];
    expect(hidden).toHaveLength(15);
    expect(new Set(hidden).size).toBe(hidden.length);
    const ids = new Set(LAYERS.map((l) => l.id));
    expect(hidden.filter((id) => !ids.has(id))).toEqual([]);
    expect(hidden.filter((id) => ACTIVE.includes(id))).toEqual([]);
    expect(
      LAYERS.filter((l) => isLayerVisible(l, 0))
        .map((l) => l.id)
        .sort(),
    ).toEqual([...ACTIVE].sort());
    expect(LAYERS.every((l) => isLayerVisible(l, 1))).toBe(true);
  });
});

describe('Prague intelligence rules', () => {
  const now = Date.now();
  const ev = (id: string, o: Partial<CityEvent>): CityEvent => ({
    id,
    kind: 'transit-alert',
    source: 'pid-alerts',
    title: 'Tram 22 delayed',
    t: now - 3e5,
    severity: 1,
    basis: 'observed',
    props: {},
    ...o,
  });
  const en = (id: string, o: Partial<Entity>): Entity => ({
    id,
    kind: 'aircraft',
    source: 'aircraft',
    label: 'A',
    lat: 50.1,
    lon: 14.28,
    t: now,
    basis: 'observed',
    props: {},
    ...o,
  });
  const run = (f: (s: Store) => void) => {
    const s = new Store();
    f(s);
    new Intelligence(s, null, RULES).tick(now);
    return [...s.observations.values()];
  };

  it('says nothing about a calm day', () => {
    expect(
      run((s) => {
        s.setEnv({
          key: 'weather',
          value: { gustMps: 4, tempC: 12, windMps: 3, cloud: 0.2 },
          t: now,
          source: 'weather-now',
          basis: 'observed',
        });
        s.setEnv({
          key: 'air',
          value: { aqi: 22, pm10: 12, pm25: 6, category: 'Fair' },
          t: now,
          source: 'air-quality',
          basis: 'observed',
        });
      }),
    ).toEqual([]);
  });

  it('links rough weather with PID disruptions as correlation, never cause', () => {
    const obs = run((s) => {
      s.setEnv({
        key: 'weather',
        value: { gustMps: 20, text: 'Windy' },
        t: now,
        source: 'weather-now',
        basis: 'observed',
      });
      s.putEvent(ev('pid-alerts:1', { title: 'Omezení tramvajového provozu', severity: 2 }));
    }).find((x) => x.id === 'storm');
    expect(obs?.certainty).toBe('correlation');
    expect(obs?.text).not.toMatch(/caus|because/i);
  });

  it('reports Vltava flood stage and correlates with ferry disruption', () => {
    const obs = run((s) => {
      s.putEntity(
        en('chmi-vltava:0-203-1-200100', {
          kind: 'gauge',
          source: 'chmi-vltava',
          label: 'Vltava – Praha - Chuchle',
          lat: 50.0275,
          lon: 14.3969,
          props: { floodStage: 1, status: 'Flood watch (1st degree SPA)' },
        }),
      );
      s.putEvent(ev('pid-alerts:ferry', { title: 'Přívoz P2 mimo provoz', severity: 1 }));
    }).find((x) => x.id === 'vltava-flood');
    expect(obs?.certainty).toBe('correlation');
    expect(obs?.text).toMatch(/Chuchle.*flood degree 1/i);
  });

  it('correlates elevated PM10 with calm wind', () => {
    const obs = run((s) => {
      s.setEnv({ key: 'weather', value: { windMps: 1.1, tempC: 2 }, t: now, source: 'weather-now', basis: 'observed' });
      s.setEnv({
        key: 'air',
        value: { aqi: 75, pm10: 68, pm25: 34, category: 'Poor' },
        t: now,
        source: 'air-quality',
        basis: 'observed',
      });
    }).find((x) => x.id === 'air-elevated');
    expect(obs?.certainty).toBe('correlation');
    expect(obs?.text).toMatch(/PM10 68/);
  });

  it('spots rare heavy aircraft near LKPR and ignores routine narrowbodies', () => {
    const obs = run((s) => {
      s.putEntity(en('a1', { alt: 1200, props: { type: 'A388', typeName: 'Airbus A380' } }));
      s.putEntity(en('a2', { alt: 1200, props: { type: 'A320', typeName: 'Airbus A320' } }));
      s.putEntity(en('a3', { alt: 1200, props: {} }));
    }).filter((x) => x.id.startsWith('rare:'));
    expect(obs.length).toBe(1);
    expect(obs[0].text).toMatch(/A380/);
  });
});

describe('Czech UI localization (i18n)', () => {
  it('switches cleanly between English and Czech for Prague UI', () => {
    const prev = getLang();
    try {
      setLang('cs');
      expect(getLang()).toBe('cs');
      expect(uiLocale()).toBe('cs-CZ');
      expect(cityTitle()).toBe('Živá Praha');
      expect(tr('Layers')).toBe('Vrstvy');
      expect(tr('Subway & trolleys')).toBe('Metro a tramvaje');
      expect(tr('Precipitation radar')).toBe('Radar srážek');
      expect(tr('Vltava flood line (2002 flood · Q2002)')).toBe('Povodeň 2002 (Q2002)');
      expect(agoPhrase('5 min')).toBe('před 5 min');
      expect(searchHint()).toContain('Pražský hrad');

      setLang('en');
      expect(getLang()).toBe('en');
      expect(cityTitle()).toBe('Living Prague');
      expect(tr('Layers')).toBe('Layers');
      expect(agoPhrase('5 min')).toBe('5 min ago');
    } finally {
      setLang(prev);
    }
  });
});

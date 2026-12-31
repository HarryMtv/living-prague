import { defineAdapter, ts, localDate, MPS_PER_KNOT } from '../../../../server/src/core/adapter.ts';
import { CENTER, inBounds, type Entity } from '../../../../shared/model.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';

const OM = `https://api.open-meteo.com/v1/forecast?latitude=${CENTER.lat}&longitude=${CENTER.lon}&wind_speed_unit=ms&timeformat=unixtime&timezone=Europe%2FPrague`;
const AWC = 'https://aviationweather.gov/api/data/metar?ids=LKPR&format=json';
const GOLEMIO_AQ = 'https://api.golemio.cz/v2/airqualitystations?limit=100';

type Wx = 'clear' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'sleet' | 'thunder';

export function wmo(code: number, cloud: number): Wx {
  if (code >= 95) return 'thunder';
  if ([56, 57, 66, 67].includes(code)) return 'sleet';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 65) || (code >= 80 && code <= 82)) return 'rain';
  if (code === 45 || code === 48) return 'fog';
  return cloud >= 0.5 ? 'cloudy' : 'clear';
}

const OKTA: Record<string, number> = {
  CLR: 0,
  SKC: 0,
  NSC: 0,
  CAVOK: 0,
  FEW: 0.19,
  SCT: 0.44,
  BKN: 0.75,
  OVC: 1,
  VV: 1,
};
const WORDS: Record<Wx, string> = {
  clear: 'Clear',
  cloudy: 'Cloudy',
  fog: 'Fog',
  rain: 'Rain',
  snow: 'Snow',
  sleet: 'Sleet',
  thunder: 'Thunderstorm',
};
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const r = (v: number | undefined, n = 1) => (v === undefined ? undefined : Math.round(v * 10 ** n) / 10 ** n);
const clean = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as T;
const rh = (t?: number, d?: number) =>
  t === undefined || d === undefined
    ? undefined
    : Math.min(100, 100 * Math.exp((17.625 * d) / (243.04 + d) - (17.625 * t) / (243.04 + t)));
const feels = (t?: number, windMps?: number) => {
  if (t === undefined) return undefined;
  const kmh = (windMps ?? 0) * 3.6;
  return t <= 10 && kmh > 4.8 ? 13.12 + 0.6215 * t - 11.37 * kmh ** 0.16 + 0.3965 * t * kmh ** 0.16 : t;
};

interface MetarObs {
  t: number;
  tempC?: number;
  dewC?: number;
  windMps?: number;
  windDir?: number;
  gustMps?: number;
  pressureHpa?: number;
  visibilityM?: number;
  wx?: Wx;
  layers: { amount: number; baseM?: number }[];
  raw?: string;
  fltCat?: string;
  lat?: number;
  lon?: number;
}

function fromMetar(m: any): MetarObs | undefined {
  const t = ts(m?.obsTime);
  if (!t) return undefined;
  const w = String(m.wxString ?? '')
    .split(/\s+/)
    .filter((x) => x && !x.startsWith('VC'));
  const has = (re: RegExp) => w.some((x) => re.test(x));
  const wx: Wx | undefined = has(/TS/)
    ? 'thunder'
    : has(/PL|FZRA|FZDZ|GS|GR/) || (has(/RA/) && has(/SN/))
      ? 'sleet'
      : has(/SN|SG/)
        ? 'snow'
        : has(/RA|DZ|UP/)
          ? 'rain'
          : has(/FG|BR/)
            ? 'fog'
            : undefined;
  const vis = /^([\d.]+)/.exec(String(m.visib ?? ''));
  return {
    t,
    tempC: num(m.temp),
    dewC: num(m.dewp),
    windMps: num(m.wspd) !== undefined ? m.wspd * MPS_PER_KNOT : undefined,
    windDir: num(m.wdir),
    gustMps: num(m.wgst) !== undefined ? m.wgst * MPS_PER_KNOT : undefined,
    pressureHpa: num(m.slp) ?? num(m.altim),
    visibilityM: vis ? Math.round(+vis[1] * 1609.344) : undefined,
    wx,
    layers: (m.clouds ?? []).map((l: any) => ({
      amount: OKTA[l.cover] ?? 0,
      baseM: num(l.base) !== undefined ? l.base * 0.3048 : undefined,
    })),
    raw: m.rawOb,
    fltCat: m.fltCat,
    lat: num(m.lat),
    lon: num(m.lon),
  };
}

/** Observed LKPR (Prague Ruzyně) METAR blended with Open-Meteo for upper cloud, precipitation rate and snow depth. */
const weather = defineAdapter({
  id: 'weather-now',
  intervalMs: 5 * 60e3,
  staleAfterMs: 40 * 60e3,
  async poll(ctx) {
    const [a, b] = await Promise.allSettled([
      ctx.json<any[]>(AWC),
      ctx.json<any>(
        OM +
          '&current=temperature_2m,apparent_temperature,dew_point_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,visibility,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,rain,snowfall,snow_depth,weather_code,is_day',
      ),
    ]);
    const obs = a.status === 'fulfilled' ? fromMetar(a.value?.[0]) : undefined;
    const o = obs && Date.now() - obs.t < 100 * 60e3 ? obs : undefined;
    const om = b.status === 'fulfilled' ? b.value?.current : undefined;
    if (!o && !om) throw (b as PromiseRejectedResult).reason ?? new Error('no current weather from LKPR or Open-Meteo');

    const per = om ? 3600 / (om.interval || 900) : 0;
    const pct = (v: unknown) => (num(v) !== undefined ? (v as number) / 100 : undefined);
    const band = (lo: number, hi: number) => {
      const l = o?.layers.filter((x) => x.baseM !== undefined && x.baseM >= lo && x.baseM < hi);
      return l?.length ? Math.max(...l.map((x) => x.amount)) : undefined;
    };
    const sky = !!o?.layers.length;
    const low = band(0, 2000) ?? (sky ? 0 : pct(om?.cloud_cover_low));
    const mid = band(2000, 6000) ?? pct(om?.cloud_cover_mid);
    const high = band(6000, 2e4) ?? pct(om?.cloud_cover_high);
    const cloud = sky ? Math.max(...o!.layers.map((l) => l.amount), mid ?? 0, high ?? 0) : pct(om?.cloud_cover);
    const sn = num(om?.snowfall),
      depth = num(om?.snow_depth);
    const wx: Wx =
      o?.wx ??
      (om ? wmo(num(om.weather_code) ?? 0, cloud ?? 0) : cloud !== undefined && cloud >= 0.5 ? 'cloudy' : 'clear');

    ctx.env(
      'weather',
      clean({
        tempC: r(o?.tempC ?? num(om?.temperature_2m)),
        feelsC: r((o ? feels(o.tempC, o.windMps) : undefined) ?? num(om?.apparent_temperature)),
        dewC: r(o?.dewC ?? num(om?.dew_point_2m)),
        humidity: r(rh(o?.tempC, o?.dewC) ?? num(om?.relative_humidity_2m), 0),
        windMps: r(o?.windMps ?? num(om?.wind_speed_10m)),
        windDir: r(o?.windDir ?? num(om?.wind_direction_10m), 0),
        gustMps: r(o ? o.gustMps : num(om?.wind_gusts_10m)),
        pressureHpa: r(o?.pressureHpa ?? num(om?.pressure_msl)),
        visibilityM: r(o?.visibilityM ?? num(om?.visibility), 0),
        cloud: r(cloud, 2),
        cloudLow: r(low, 2),
        cloudMid: r(mid, 2),
        cloudHigh: r(high, 2),
        precipMmH: r(num(om?.precipitation) !== undefined ? om.precipitation * per : undefined, 2),
        rainMmH: r(num(om?.rain) !== undefined ? om.rain * per : undefined, 2),
        snowMmH: r(sn !== undefined ? sn * 10 * per : undefined, 2),
        snowDepthM: r(depth, 3),
        text: WORDS[wx],
        isDay: om ? om.is_day === 1 : undefined,
        wx,
        sources: [
          o ? 'LKPR METAR (Praha-Ruzyně)' : undefined,
          om ? 'Open-Meteo' + (o ? ' (upper cloud, precip, snow depth)' : '') : undefined,
        ].filter(Boolean),
      }),
      o?.t ?? ts(om.time)!,
      o ? 'observed' : 'estimated',
    );

    if (o && o.lat != null && o.lon != null) {
      ctx.setEntities([
        {
          id: 'weather-now:LKPR',
          kind: 'sensor',
          source: 'weather-now',
          basis: 'observed',
          label: 'Praha-Ruzyně Airport weather (LKPR)',
          lat: o.lat,
          lon: o.lon,
          t: o.t,
          props: {
            readings: readings([
              ['Temperature', o.tempC, '°C'],
              ['Dew point', o.dewC, '°C'],
              ['Wind', o.windMps, 'm/s'],
              ['Gust', o.gustMps, 'm/s'],
              ['Wind from', o.windDir, '°'],
              ['Pressure', o.pressureHpa, 'hPa'],
              ['Visibility', o.visibilityM !== undefined ? o.visibilityM / 1000 : undefined, 'km'],
            ]),
            status: o.fltCat,
            raw: o.raw,
          },
        },
      ]);
    }
  },
});

/** 48-hour forecast and 10-day history for Prague (used by snow/weather context and UI). */
const forecast = defineAdapter({
  id: 'weather-forecast',
  intervalMs: 30 * 60e3,
  async poll(ctx) {
    const d = await ctx.json<any>(
      OM +
        '&forecast_days=4&past_days=10&hourly=temperature_2m,cloud_cover,precipitation,snowfall,wind_speed_10m,wind_direction_10m,weather_code,precipitation_probability&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum',
    );
    const h = d.hourly,
      now = Date.now(),
      hourly: any[] = [];
    for (let i = 0; i < h.time.length && hourly.length < 48; i++) {
      const t = h.time[i] * 1000;
      if (t < now - 3600e3) continue;
      const c = (h.cloud_cover[i] ?? 0) / 100;
      hourly.push(
        clean({
          t,
          tempC: h.temperature_2m[i],
          cloud: c,
          precipMmH: h.precipitation[i],
          snowMmH: h.snowfall[i] == null ? undefined : h.snowfall[i] * 10,
          windMps: h.wind_speed_10m[i],
          windDir: h.wind_direction_10m[i],
          wx: wmo(h.weather_code[i] ?? 0, c),
          pop: h.precipitation_probability[i] == null ? undefined : h.precipitation_probability[i] / 100,
        }),
      );
    }
    if (!hourly.length) throw new Error('forecast has no future hours');
    const days = new Map<string, any>();
    for (let i = 0; i < d.daily.time.length; i++) {
      const date = localDate(d.daily.time[i] * 1000 + 6 * 3600e3);
      if (date >= localDate(now)) continue;
      days.set(date, {
        date,
        minC: d.daily.temperature_2m_min[i],
        maxC: d.daily.temperature_2m_max[i],
        precipMm: d.daily.precipitation_sum[i],
        snowMm: r((d.daily.snowfall_sum[i] ?? 0) * 10),
        source: 'Open-Meteo',
      });
    }
    ctx.env(
      'forecast',
      {
        hourly,
        historyDays: [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-10),
        sources: ['Open-Meteo'],
      },
      now,
      'estimated',
    );
  },
});

const CZ_AQ_CAT: Record<string, string> = {
  '1A': 'Very good',
  '1B': 'Good',
  '2A': 'Satisfactory',
  '2B': 'Acceptable',
  '3A': 'Poor',
  '3B': 'Very poor',
};

/** City air quality & UV from Open-Meteo CAMS, enriched with observed Prague CHMI/Golemio stations when GOLEMIO_API_KEY is set. */
const air = defineAdapter({
  id: 'air-quality',
  intervalMs: 20 * 60e3,
  optional: ['GOLEMIO_API_KEY'],
  async poll(ctx) {
    const token = ctx.secret('GOLEMIO_API_KEY');
    const [omRes, golRes] = await Promise.allSettled([
      ctx.json<any>(
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${CENTER.lat}&longitude=${CENTER.lon}&timeformat=unixtime&current=european_aqi,us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,aerosol_optical_depth,dust,uv_index,uv_index_clear_sky&hourly=uv_index&forecast_days=1&timezone=Europe%2FPrague`,
      ),
      token
        ? ctx.json<any>(GOLEMIO_AQ, { headers: { 'X-Access-Token': token }, timeoutMs: 15e3 })
        : Promise.resolve(null),
    ]);
    if (omRes.status === 'rejected' && golRes.status === 'rejected') throw omRes.reason;
    const c = omRes.status === 'fulfilled' ? omRes.value?.current : undefined;
    const cat = (a: number) =>
      ['Good', 'Fair', 'Moderate', 'Poor', 'Very poor', 'Extremely poor'][
        a <= 20 ? 0 : a <= 40 ? 1 : a <= 60 ? 2 : a <= 80 ? 3 : a <= 100 ? 4 : 5
      ];

    const entities: Entity[] = [];
    let obsPm10: number[] = [],
      obsPm25: number[] = [],
      obsNo2: number[] = [],
      obsO3: number[] = [],
      newestObs = 0;
    const gol = golRes.status === 'fulfilled' ? golRes.value : null;
    for (const f of gol?.features ?? []) {
      const p = f.properties,
        [lon, lat] = f.geometry?.coordinates ?? [];
      if (!p?.active || lat == null || lon == null || !inBounds(lat, lon)) continue;
      const t = ts(p.updated_at) ?? Date.now();
      if (Date.now() - t > 6 * 3600e3) continue;
      const m = p.measurement ?? {},
        comps: any[] = m.components ?? [];
      const val = (type: string) => {
        const hit = comps.find((x) => x.type === type);
        const v = hit?.averaged_time?.value;
        return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
      };
      const pm10 = val('PM10'),
        pm25 = val('PM2_5') ?? val('PM2.5'),
        no2 = val('NO2'),
        o3 = val('O3'),
        so2 = val('SO2');
      if (pm10 !== undefined) obsPm10.push(pm10);
      if (pm25 !== undefined) obsPm25.push(pm25);
      if (no2 !== undefined) obsNo2.push(no2);
      if (o3 !== undefined) obsO3.push(o3);
      newestObs = Math.max(newestObs, t);
      const idx = String(m.AQ_hourly_index ?? '');
      const status = CZ_AQ_CAT[idx] ? `${CZ_AQ_CAT[idx]} (index ${idx})` : undefined;
      entities.push({
        id: 'air-quality:' + p.id,
        kind: 'sensor',
        source: 'air-quality',
        basis: 'observed',
        label: `${p.name} air station`,
        lat,
        lon,
        t,
        props: {
          readings: readings([
            ['PM10', pm10, 'µg/m³'],
            ['PM2.5', pm25, 'µg/m³'],
            ['NO₂', no2, 'µg/m³'],
            ['Ozone', o3, 'µg/m³'],
            ['SO₂', so2, 'µg/m³'],
          ]),
          status,
          url: 'https://www.chmi.cz/aktualni-situace/stav-ovzdusi/prehled-stavu-ovzdusi',
        },
      });
    }
    ctx.setEntities(entities);

    const avg = (arr: number[]) => (arr.length ? r(arr.reduce((a, b) => a + b, 0) / arr.length, 1) : undefined);
    const hasObs = entities.length > 0;
    const aqi = num(c?.european_aqi) ?? num(c?.us_aqi);
    ctx.env(
      'air',
      clean({
        aqi,
        category: aqi !== undefined ? cat(aqi) : undefined,
        pm25: avg(obsPm25) ?? num(c?.pm2_5),
        pm10: avg(obsPm10) ?? num(c?.pm10),
        ozone: avg(obsO3) ?? num(c?.ozone),
        no2: avg(obsNo2) ?? num(c?.nitrogen_dioxide),
        dust: num(c?.dust),
        aod: num(c?.aerosol_optical_depth),
        unit: 'µg/m³',
        stationCount: entities.length || undefined,
        sources: [
          hasObs ? `Golemio / ČHMÚ (${entities.length} Prague stations)` : undefined,
          c ? 'CAMS model via Open-Meteo' : undefined,
        ].filter(Boolean),
      }),
      hasObs ? newestObs : (ts(c?.time) ?? Date.now()),
      hasObs ? 'observed' : 'estimated',
    );

    if (c) {
      const max = Math.max(
        ...(omRes.status === 'fulfilled' ? (omRes.value?.hourly?.uv_index ?? []) : []).filter((v: any) => v != null),
      );
      ctx.env(
        'uv',
        clean({
          uv: num(c.uv_index),
          clearSky: num(c.uv_index_clear_sky),
          maxToday: Number.isFinite(max) ? max : undefined,
          source: 'CAMS model via Open-Meteo',
        }),
        ts(c.time) ?? Date.now(),
        'estimated',
      );
    }
  },
});

const RAINVIEWER_MAPS = 'https://api.rainviewer.com/public/weather-maps.json';

/** Web Mercator XYZ tile and exact WGS84 bounds covering a coordinate at zoom z. */
export function radarTile(lat: number, lon: number, z = 7) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  const latOf = (yy: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / n))) * 180) / Math.PI;
  return {
    z,
    x,
    y,
    bounds: {
      west: (x / n) * 360 - 180,
      south: latOf(y + 1),
      east: ((x + 1) / n) * 360 - 180,
      north: latOf(y),
    },
  };
}

/** Live precipitation radar over Prague & Central Bohemia (RainViewer / ČHMÚ CZRAD & OPERA mosaic, keyless). */
const radar = defineAdapter({
  id: 'radar',
  intervalMs: 5 * 60e3,
  staleAfterMs: 30 * 60e3,
  async poll(ctx) {
    const d = await ctx.json<any>(RAINVIEWER_MAPS, { timeoutMs: 15e3 });
    const host =
      typeof d?.host === 'string' && d.host.startsWith('https://') ? d.host : 'https://tilecache.rainviewer.com';
    const past: { time: number; path: string }[] = d?.radar?.past ?? [];
    const latest = past.at(-1);
    if (!latest?.path || !latest?.time) throw new Error('no RainViewer radar frames');
    const t = latest.time * 1000;
    if (Date.now() - t > 45 * 60e3)
      throw new Error(`radar composite is ${Math.round((Date.now() - t) / 60e3)} min old`);
    const tile = radarTile(CENTER.lat, CENTER.lon, 7);
    const imgOf = (path: string) => `${host}${path}/512/${tile.z}/${tile.x}/${tile.y}/2/1_1.png`;
    const tilesOf = (path: string) => `${host}${path}/512/{z}/{x}/{y}/2/1_1.png`;
    const frames = past.map((f) => ({ t: f.time * 1000, url: imgOf(f.path), tiles: tilesOf(f.path) }));
    ctx.env(
      'radar',
      {
        provider: 'RainViewer / ČHMÚ CZRAD & OPERA radar mosaic',
        url: imgOf(latest.path),
        tiles: tilesOf(latest.path),
        tileScheme: 'xyz',
        tileZoom: [1, 7],
        bounds: tile.bounds,
        width: 512,
        height: 512,
        frames,
        units: 'dBZ (Universal Blue)',
        attribution: 'Radar: RainViewer / ČHMÚ CZRAD & EUMETNET OPERA',
      },
      t,
      'observed',
    );
  },
});

export default [weather, forecast, air, radar];

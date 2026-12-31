import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent, type Entity } from '../../../../shared/model.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';

const META_URL = 'https://opendata.chmi.cz/hydrology/now/metadata/meta1.json';
const DATA_BASE = 'https://opendata.chmi.cz/hydrology/now/data/';

interface StationMeta {
  id: string;
  name: string;
  stream: string;
  lat: number;
  lon: number;
  spa1h?: number;
  spa2h?: number;
  spa3h?: number;
  spa1q?: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const r = (v: number, n = 1) => Math.round(v * 10 ** n) / 10 ** n;

function floodStage(h: number | undefined, m: StationMeta): { level: 0 | 1 | 2 | 3; label: string } {
  if (h === undefined) return { level: 0, label: 'Normal' };
  if (m.spa3h !== undefined && h >= m.spa3h) return { level: 3, label: 'Flood danger (3rd degree SPA)' };
  if (m.spa2h !== undefined && h >= m.spa2h) return { level: 2, label: 'Flood alert (2nd degree SPA)' };
  if (m.spa1h !== undefined && h >= m.spa1h) return { level: 1, label: 'Flood watch (1st degree SPA)' };
  return { level: 0, label: 'Normal' };
}

/**
 * Prague river gauges (Vltava, Berounka, Botič, Rokytka, etc.) from ČHMÚ Hydrology Open Data (CC BY 4.0).
 * 10-minute water level (cm), flow (m³/s), water temperature (°C) and official flood stage thresholds. No key required.
 */
export default defineAdapter({
  id: 'chmi-vltava',
  intervalMs: 10 * 60e3,
  staleAfterMs: 60 * 60e3,
  async poll(ctx) {
    let stations = ctx.cacheGet<StationMeta[]>('stations');
    if (!stations) {
      const m = await ctx.json<any>(META_URL, { timeoutMs: 20e3 });
      const cols: string[] = String(m?.data?.data?.header ?? '').split(',');
      const ix = (k: string) => cols.indexOf(k);
      const iId = ix('objID'),
        iName = ix('STATION_NAME'),
        iStream = ix('STREAM_NAME'),
        iLat = ix('GEOGR1'),
        iLon = ix('GEOGR2');
      const i1h = ix('SPA1H'),
        i2h = ix('SPA2H'),
        i3h = ix('SPA3H'),
        i1q = ix('SPA1Q');
      stations = [];
      for (const row of m?.data?.data?.values ?? []) {
        const lat = +row[iLat],
          lon = +row[iLon];
        if (!row[iId] || !Number.isFinite(lat) || !Number.isFinite(lon) || !inBounds(lat, lon)) continue;
        stations.push({
          id: String(row[iId]),
          name: String(row[iName] ?? ''),
          stream: String(row[iStream] ?? ''),
          lat,
          lon,
          spa1h: num(row[i1h]),
          spa2h: num(row[i2h]),
          spa3h: num(row[i3h]),
          spa1q: num(row[i1q]),
        });
      }
      if (!stations.length) throw new Error('no CHMI hydrology stations in Prague bounds');
      ctx.cacheSet('stations', stations, 12 * 3600e3);
    }

    const res = await Promise.allSettled(
      stations.map((s) => ctx.json<any>(`${DATA_BASE}${s.id}.json`, { timeoutMs: 15e3 }).then((d) => ({ s, d }))),
    );

    const out: Entity[] = [];
    const events: CityEvent[] = [];
    let primary:
      | {
          levelCm?: number;
          flowM3s?: number;
          tempC?: number;
          change3hCm?: number;
          stage: number;
          station: string;
          t: number;
        }
      | undefined;

    for (const item of res) {
      if (item.status !== 'fulfilled') continue;
      const { s, d } = item.value;
      const list: any[] = d?.objList?.[0]?.tsList ?? [];
      const series = (id: string) =>
        list.find((x) => x.tsConID === id)?.tsData as { dt: string; value: number }[] | undefined;
      const hArr = series('H'),
        qArr = series('Q'),
        tArr = series('TH');
      const hLast = hArr?.at(-1),
        qLast = qArr?.at(-1),
        tLast = tArr?.at(-1);
      const t = ts(hLast?.dt ?? qLast?.dt);
      if (!t || Date.now() - t > 6 * 3600e3) continue;

      const levelCm = num(hLast?.value);
      const flowM3s = num(qLast?.value) !== undefined ? r(qLast!.value, 2) : undefined;
      const tempC = num(tLast?.value) !== undefined ? r(tLast!.value, 1) : undefined;
      // 10-minute intervals -> 18 samples ago is ~3 hours earlier
      const prev3h = hArr && hArr.length > 18 ? num(hArr[hArr.length - 19]?.value) : undefined;
      const change3hCm = levelCm !== undefined && prev3h !== undefined ? r(levelCm - prev3h, 1) : undefined;
      const st = floodStage(levelCm, s);
      const trend =
        change3hCm === undefined ? st.label : `${st.label} (${change3hCm > 0 ? '+' : ''}${change3hCm} cm / 3h)`;

      out.push({
        id: 'chmi-vltava:' + s.id,
        kind: 'gauge',
        source: 'chmi-vltava',
        basis: 'observed',
        label: `${s.stream} – ${s.name}`,
        lat: s.lat,
        lon: s.lon,
        t,
        props: {
          readings: readings([
            ['Water level', levelCm, 'cm'],
            ['Flow', flowM3s, 'm³/s'],
            ['Water temp', tempC, '°C'],
            ['3h change', change3hCm, 'cm'],
            ['Flood watch (1st SPA)', s.spa1h, 'cm'],
          ]),
          status: trend,
          river: s.stream,
          floodStage: st.level,
          url: 'https://hydro.chmi.cz/hppsoldv/hpps_act_rain.php',
        },
      });

      if (s.id === '0-203-1-200100' || (!primary && /Vltava/i.test(s.stream))) {
        primary = { levelCm, flowM3s, tempC, change3hCm, stage: st.level, station: `${s.stream} (${s.name})`, t };
      }

      if (st.level > 0) {
        events.push({
          id: `chmi-vltava:flood:${s.id}`,
          kind: 'flood',
          source: 'chmi-vltava',
          title: `${st.label}: ${s.stream} at ${s.name} (${levelCm} cm)`,
          detail:
            flowM3s !== undefined
              ? `Flow ${flowM3s} m³/s · 1st degree threshold ${s.spa1h} cm.`
              : `1st degree threshold ${s.spa1h} cm.`,
          lat: s.lat,
          lon: s.lon,
          place: s.name,
          t,
          severity: st.level,
          basis: 'observed',
          expires: Date.now() + 30 * 60e3,
          props: { river: s.stream, levelCm, flowM3s, stage: st.level },
        });
      }
    }

    if (!out.length) throw new Error('no CHMI hydrology observations loaded');
    ctx.setEntities(out);
    ctx.setEvents(events);
    if (primary) ctx.env('river', primary, primary.t, 'observed');
  },
});

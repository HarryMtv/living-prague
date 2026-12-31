import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';

const LOCS_URL = 'https://api.golemio.cz/v2/bicyclecounters?limit=200';
const DET_URL = 'https://api.golemio.cz/v2/bicyclecounters/detections';
const TMP_URL = 'https://api.golemio.cz/v2/bicyclecounters/temperatures';

interface CounterLoc {
  id: string;
  name: string;
  lat: number;
  lon: number;
  route?: string;
}

/**
 * Live Prague Camea bicycle counters (1 h and 24 h cyclist counts + street temperature) via Golemio.
 * Source id includes "count" so it automatically maps to the engine's Bike & traffic counters layer.
 */
export default defineAdapter({
  id: 'prague-bike-counters',
  intervalMs: 5 * 60e3,
  staleAfterMs: 30 * 60e3,
  requires: ['GOLEMIO_API_KEY'],
  async poll(ctx) {
    const token = ctx.secret('GOLEMIO_API_KEY')!;
    const headers = { 'X-Access-Token': token };

    let locs = ctx.cacheGet<CounterLoc[]>('locs');
    if (!locs) {
      const d = await ctx.json<any>(LOCS_URL, { headers, timeoutMs: 15e3 });
      locs = [];
      for (const f of d?.features ?? []) {
        const p = f.properties,
          [lon, lat] = f.geometry?.coordinates ?? [];
        if (!p?.id || lat == null || lon == null || !inBounds(lat, lon)) continue;
        locs.push({
          id: String(p.id),
          name: String(p.name ?? p.id),
          lat,
          lon,
          route: p.route ? String(p.route) : undefined,
        });
      }
      if (!locs.length) throw new Error('no Prague bicycle counters');
      ctx.cacheSet('locs', locs, 6 * 3600e3);
    }

    const now = Date.now();
    const iso = (t: number) => new Date(t).toISOString();
    const [d1h, d24h, dTmp] = await Promise.all([
      ctx.json<any[]>(`${DET_URL}?from=${iso(now - 3600e3)}&to=${iso(now)}&aggregate=true&limit=500`, {
        headers,
        timeoutMs: 15e3,
      }),
      ctx.json<any[]>(`${DET_URL}?from=${iso(now - 24 * 3600e3)}&to=${iso(now)}&aggregate=true&limit=500`, {
        headers,
        timeoutMs: 15e3,
      }),
      ctx
        .json<any[]>(`${TMP_URL}?from=${iso(now - 2 * 3600e3)}&to=${iso(now)}&aggregate=true&limit=200`, {
          headers,
          timeoutMs: 15e3,
        })
        .catch(() => []),
    ]);

    const sumBy = (rows: any[]) => {
      const m = new Map<string, { v: number; t: number }>();
      for (const r of rows ?? []) {
        const lid = String(r.locations_id ?? ''),
          v = Number(r.value);
        if (!lid || !Number.isFinite(v)) continue;
        const cur = m.get(lid) ?? { v: 0, t: 0 };
        cur.v += v;
        cur.t = Math.max(cur.t, ts(r.measured_to) ?? 0);
        m.set(lid, cur);
      }
      return m;
    };

    const h1 = sumBy(d1h),
      h24 = sumBy(d24h);
    const temps = new Map<string, number>();
    for (const r of dTmp ?? []) {
      if (r.id && typeof r.value === 'number' && Number.isFinite(r.value))
        temps.set(String(r.id), Math.round(r.value * 10) / 10);
    }

    const out: Entity[] = [];
    for (const c of locs) {
      const a = h1.get(c.id),
        b = h24.get(c.id),
        temp = temps.get(c.id);
      if (!a && !b && temp === undefined) continue;
      const t = Math.max(a?.t ?? 0, b?.t ?? 0) || now;
      out.push({
        id: 'prague-bike-counters:' + c.id,
        kind: 'sensor',
        source: 'prague-bike-counters',
        basis: 'observed',
        label: `${c.name} bike counter`,
        lat: c.lat,
        lon: c.lon,
        t,
        expires: now + 30 * 60e3,
        props: {
          readings: readings([
            ['Cyclists (1 h)', a?.v, ''],
            ['Cyclists (24 h)', b?.v, ''],
            ['Sensor temp', temp, '°C'],
          ]),
          status: c.route ? `Cycle route ${c.route}` : undefined,
        },
      });
    }
    if (!out.length) throw new Error('no recent Prague bicycle counter detections');
    ctx.setEntities(out);
  },
});

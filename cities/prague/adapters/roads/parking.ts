import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';

const LOTS_BASE = 'https://api.golemio.cz/v3/parking';
const MEAS_URL = 'https://api.golemio.cz/v3/parking-measurements?limit=500';
const SOURCES = ['tsk-offstreet', 'greencenter'];

interface Lot {
  id: string;
  name: string;
  lat: number;
  lon: number;
  source: string;
  address?: string;
  url?: string;
}

function centroid(geom: any): [number, number] | null {
  if (!geom?.coordinates) return null;
  if (geom.type === 'Point') return [geom.coordinates[1], geom.coordinates[0]];
  const pts: [number, number][] = [];
  const walk = (a: any) => {
    if (Array.isArray(a) && typeof a[0] === 'number' && typeof a[1] === 'number') pts.push([a[1], a[0]]);
    else if (Array.isArray(a)) for (const x of a) walk(x);
  };
  walk(geom.coordinates);
  if (!pts.length) return null;
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

/**
 * Live Prague P+R and municipal off-street parking occupancy via Golemio Parking v3.
 * Free API key from https://api.golemio.cz/api-keys as GOLEMIO_API_KEY.
 */
export default defineAdapter({
  id: 'prague-parking',
  intervalMs: 2 * 60e3,
  staleAfterMs: 20 * 60e3,
  requires: ['GOLEMIO_API_KEY'],
  async poll(ctx) {
    const token = ctx.secret('GOLEMIO_API_KEY')!;
    const headers = { 'X-Access-Token': token };

    let lots = ctx.cacheGet<Lot[]>('lots');
    if (!lots) {
      const lists = await Promise.all(
        SOURCES.map((src) =>
          ctx
            .json<any>(`${LOTS_BASE}?primarySource=${src}&limit=200`, { headers, timeoutMs: 15e3 })
            .catch(() => ({ features: [] })),
        ),
      );
      lots = [];
      for (const d of lists) {
        for (const f of d?.features ?? []) {
          const p = f.properties,
            c = centroid(f.geometry);
          if (!p?.id || !c || !inBounds(c[0], c[1])) continue;
          lots.push({
            id: String(p.id),
            name: String(p.name ?? p.id),
            lat: c[0],
            lon: c[1],
            source: String(p.primary_source ?? p.source ?? ''),
            address: p.address?.address_formatted ?? undefined,
            url: p.web_url ?? 'https://parking.praha.eu/',
          });
        }
      }
      if (!lots.length) throw new Error('no Prague parking lots returned');
      ctx.cacheSet('lots', lots, 6 * 3600e3);
    }

    const meas = await ctx.json<any[]>(MEAS_URL, { headers, timeoutMs: 15e3 });
    const byId = new Map<string, any>((meas ?? []).map((m) => [String(m.parking_id), m]));

    const out: Entity[] = [];
    let totalFree = 0,
      totalCap = 0,
      newest = 0;
    for (const lot of lots) {
      const m = byId.get(lot.id);
      if (!m || (m.free_spot_number == null && m.total_spot_number == null)) continue;
      const t = ts(m.last_updated) ?? Date.now();
      if (Date.now() - t > 6 * 3600e3) continue;
      const free = typeof m.free_spot_number === 'number' ? m.free_spot_number : undefined;
      const total = typeof m.total_spot_number === 'number' ? m.total_spot_number : undefined;
      const occ =
        typeof m.occupied_spot_number === 'number'
          ? m.occupied_spot_number
          : free != null && total != null
            ? Math.max(0, total - free)
            : undefined;
      if (free != null) totalFree += free;
      if (total != null) totalCap += total;
      newest = Math.max(newest, t);
      const status = free === 0 ? 'Full' : free != null && total != null ? `${free} / ${total} free` : undefined;
      out.push({
        id: 'prague-parking:' + lot.id,
        kind: 'parking',
        source: 'prague-parking',
        basis: 'observed',
        label: lot.name,
        lat: lot.lat,
        lon: lot.lon,
        t,
        expires: Date.now() + 20 * 60e3,
        props: {
          readings: readings([
            ['Free spaces', free, ''],
            ['Occupied', occ, ''],
            ['Capacity', total, ''],
          ]),
          free,
          capacity: total,
          status,
          address: lot.address,
          url: lot.url,
        },
      });
    }
    if (!out.length) throw new Error('no live Prague parking measurements');
    ctx.setEntities(out);
    ctx.env('parking', { lots: out.length, free: totalFree, capacity: totalCap }, newest || Date.now(), 'observed');
  },
});

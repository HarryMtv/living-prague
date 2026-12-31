import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';

const BASE = 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_tg/cs';
type Info = [id: string, name: string, lat: number, lon: number, capacity: number];
let info: Info[] | undefined,
  infoAt = 0;

/** nextbike Praha stations (GBFS v2). Regenerates roughly once a minute; no key needed. */
export default defineAdapter({
  id: 'nextbike',
  intervalMs: 60e3,
  async poll(ctx) {
    if (!info || Date.now() - infoAt > 6 * 3600e3) {
      const d = await ctx.json<any>(`${BASE}/station_information.json`);
      info = (d?.data?.stations ?? []).map((s: any): Info => [
        String(s.station_id),
        String(s.name ?? ''),
        +s.lat,
        +s.lon,
        Number(s.capacity) || 0,
      ]);
      infoAt = Date.now();
    }
    const s = await ctx.json<any>(`${BASE}/station_status.json`);
    const by = new Map<string, any>((s?.data?.stations ?? []).map((x: any) => [String(x.station_id), x]));
    const feed = ts(s?.last_updated) ?? Date.now();
    const out: Entity[] = [];
    for (const [id, name, lat, lon, capacity] of info!) {
      const x = by.get(id);
      if (!x || !x.is_installed || !lat || !inBounds(lat, lon)) continue;
      const bikes = Number(x.num_bikes_available) || 0;
      const docks = Number(x.num_docks_available) || 0;
      const t = x.last_reported > 1e9 ? (ts(x.last_reported) ?? feed) : feed;
      const out0 = !x.is_renting && !x.is_returning;
      out.push({
        id: 'nextbike:' + id,
        kind: 'bikeshare',
        source: 'nextbike',
        label: name.replace(/^P\d+-/, ''),
        lat,
        lon,
        t,
        basis: 'observed',
        expires: Date.now() + 15 * 60e3,
        props: {
          bikes,
          ebikes: 0,
          docks,
          capacity: capacity || bikes + docks,
          status: out0
            ? 'Out of service'
            : !x.is_renting
              ? 'Returns only'
              : !x.is_returning
                ? 'Rentals only'
                : undefined,
          url: 'https://www.nextbikeczech.com/en/praha/',
        },
      });
    }
    if (!out.length) throw new Error('no nextbike Praha stations in feed');
    ctx.setEntities(out);
  },
});

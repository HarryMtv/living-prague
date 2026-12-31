import { defineAdapter, plain, ts } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent, type Entity } from '../../../../shared/model.ts';

const GARDENS_URL = 'https://api.golemio.cz/v2/gardens?limit=60';

interface VenueDef {
  id: string;
  name: string;
  lat: number;
  lon: number;
  capacity?: number;
  kind: string;
  url?: string;
}

export const PRAGUE_VENUES: VenueDef[] = [
  {
    id: 'o2-arena',
    name: 'O2 arena',
    lat: 50.1048,
    lon: 14.4935,
    capacity: 18000,
    kind: 'Arena',
    url: 'https://www.o2arena.cz/',
  },
  {
    id: 'letna',
    name: 'epet ARENA (Letná)',
    lat: 50.0998,
    lon: 14.4159,
    capacity: 18887,
    kind: 'Stadium',
    url: 'https://sparta.cz/',
  },
  {
    id: 'eden',
    name: 'Fortuna Arena (Eden)',
    lat: 50.0675,
    lon: 14.4718,
    capacity: 19370,
    kind: 'Stadium',
    url: 'https://www.slavia.cz/',
  },
  {
    id: 'dolicek',
    name: 'Ďolíček Stadium',
    lat: 50.0669,
    lon: 14.4543,
    capacity: 6300,
    kind: 'Stadium',
    url: 'https://www.bohemians.cz/',
  },
  {
    id: 'juliska',
    name: 'Stadion Juliska',
    lat: 50.1112,
    lon: 14.3895,
    capacity: 8150,
    kind: 'Stadium',
    url: 'https://www.fkdukla.cz/',
  },
  {
    id: 'narodni-divadlo',
    name: 'Národní divadlo',
    lat: 50.0811,
    lon: 14.4136,
    capacity: 986,
    kind: 'Theatre',
    url: 'https://www.narodni-divadlo.cz/',
  },
  {
    id: 'rudolfinum',
    name: 'Rudolfinum',
    lat: 50.09,
    lon: 14.4159,
    capacity: 1148,
    kind: 'Concert hall',
    url: 'https://www.rudolfinum.cz/',
  },
  {
    id: 'obecni-dum',
    name: 'Obecní dům',
    lat: 50.0876,
    lon: 14.4281,
    capacity: 1200,
    kind: 'Concert hall',
    url: 'https://www.obecnidum.cz/',
  },
  {
    id: 'statni-opera',
    name: 'Státní opera',
    lat: 50.0803,
    lon: 14.4328,
    capacity: 1014,
    kind: 'Opera',
    url: 'https://www.narodni-divadlo.cz/',
  },
  {
    id: 'forum-karlin',
    name: 'Forum Karlín',
    lat: 50.0914,
    lon: 14.4472,
    capacity: 3000,
    kind: 'Concert hall',
    url: 'https://www.forumkarlin.cz/',
  },
  {
    id: 'narodni-muzeum',
    name: 'Národní muzeum',
    lat: 50.0791,
    lon: 14.4307,
    kind: 'Museum',
    url: 'https://www.nm.cz/',
  },
  {
    id: 'dox',
    name: 'DOX Centre for Contemporary Art',
    lat: 50.1069,
    lon: 14.4473,
    kind: 'Museum',
    url: 'https://www.dox.cz/',
  },
];

const HOME_CLUBS: [RegExp, VenueDef][] = [
  [/sparta\s*prag|sparta\s*praha/i, PRAGUE_VENUES[1]],
  [/slavia\s*prag|slavia\s*praha/i, PRAGUE_VENUES[2]],
  [/bohemians/i, PRAGUE_VENUES[3]],
  [/dukla\s*prag|dukla\s*praha/i, PRAGUE_VENUES[4]],
];

/** Prague major venues plus historic city gardens from Golemio (optional key). */
const venues = defineAdapter({
  id: 'prague-venues',
  intervalMs: 12 * 3600e3,
  optional: ['GOLEMIO_API_KEY'],
  async poll(ctx) {
    const now = Date.now();
    const out: Entity[] = PRAGUE_VENUES.map((v) => ({
      id: 'venues:' + v.id,
      kind: 'venue',
      source: 'prague-venues',
      basis: 'observed',
      label: v.name,
      lat: v.lat,
      lon: v.lon,
      t: now,
      props: { venue: v.id, type: v.kind, capacity: v.capacity, url: v.url },
    }));

    const token = ctx.secret('GOLEMIO_API_KEY');
    if (token) {
      try {
        const d = await ctx.json<any>(GARDENS_URL, { headers: { 'X-Access-Token': token }, timeoutMs: 15e3 });
        for (const f of d?.features ?? []) {
          const p = f.properties,
            [lon, lat] = f.geometry?.coordinates ?? [];
          if (!p?.id || lat == null || lon == null || !inBounds(lat, lon)) continue;
          out.push({
            id: 'prague-venues:garden:' + p.id,
            kind: 'venue',
            source: 'prague-venues',
            basis: 'observed',
            label: String(p.name ?? p.id),
            lat,
            lon,
            t: now,
            props: {
              venue: 'garden-' + p.id,
              type: 'Historic garden',
              status: plain(p.description, 160) || undefined,
              url: p.url || undefined,
            },
          });
        }
      } catch (e: any) {
        ctx.log('Golemio gardens unavailable: ' + e.message);
      }
    }
    ctx.setEntities(out);
  },
});

const LEAGUES = ['cze.1', 'uefa.champions', 'uefa.europa', 'uefa.europa.conf'];

/** Live and upcoming Prague home football matches (Sparta, Slavia, Bohemians, Dukla) via public ESPN scoreboards (no key). */
const sports = defineAdapter({
  id: 'prague-sports',
  intervalMs: 10 * 60e3,
  staleAfterMs: 60 * 60e3,
  async poll(ctx) {
    const res = await Promise.allSettled(
      LEAGUES.map((lg) =>
        ctx.json<any>(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard`, { timeoutMs: 15e3 }),
      ),
    );
    const out: CityEvent[] = [],
      now = Date.now();
    for (const item of res) {
      if (item.status !== 'fulfilled') continue;
      for (const e of item.value?.events ?? []) {
        const comp = e.competitions?.[0];
        const home = (comp?.competitors ?? []).find((c: any) => c.homeAway === 'home');
        const away = (comp?.competitors ?? []).find((c: any) => c.homeAway === 'away');
        if (!home || !away) continue;
        const hName = String(home.team?.displayName ?? home.team?.name ?? '');
        const aName = String(away.team?.displayName ?? away.team?.name ?? '');
        const match = HOME_CLUBS.find(([rx]) => rx.test(hName));
        if (!match) continue;
        const venue = match[1];
        const start = ts(e.date);
        const st = comp?.status?.type;
        const live = st?.state === 'in',
          post = st?.state === 'post';
        const score = live || post ? `${home.score ?? 0}–${away.score ?? 0}` : undefined;
        out.push({
          id: 'prague-sports:' + e.id,
          kind: 'sports',
          source: 'prague-sports',
          title: `${hName} vs ${aName}${score ? ` (${score})` : ''}`,
          detail: plain(st?.detail || st?.description || '', 120) || undefined,
          lat: venue.lat,
          lon: venue.lon,
          place: venue.name,
          t: start ?? now,
          start,
          end: start ? start + 2.5 * 3600e3 : undefined,
          severity: live ? 2 : 1,
          basis: live || post ? 'observed' : 'scheduled',
          url: e.links?.[0]?.href,
          expires: now + 60 * 60e3,
          props: {
            venue: venue.id,
            state: live ? 'live' : post ? 'post' : 'pre',
            score,
          },
        });
      }
    }
    ctx.setEvents(out);
  },
});

export default [venues, sports];

import { defineAdapter, plain, ts, xmlAll, xmlText } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent, type Entity } from '../../../../shared/model.ts';

const ALERTS_RSS = 'https://pid.cz/feed/rss-mimoradnosti';
const STOPS_URL = 'https://data.pid.cz/stops/json/stops.json';

const LINE_COLOR: Record<string, string> = {
  A: '#00A562',
  B: '#F8B322',
  C: '#CF003D',
};

function alertColor(routes: string[]): string | undefined {
  for (const r of routes) if (LINE_COLOR[r]) return LINE_COLOR[r];
  if (routes.some((r) => /^S\d|^R\d/i.test(r))) return '#251E62';
  if (routes.some((r) => /^\d{1,2}$/.test(r) && +r <= 49)) return '#7A0603';
  return '#007DA8';
}

function alertSeverity(routes: string[], title: string): CityEvent['severity'] {
  if (routes.some((r) => r === 'A' || r === 'B' || r === 'C') || /\bmetro\b/i.test(title)) return 2;
  if (routes.some((r) => /^S\d|^R\d|^[1-3]?\d$/i.test(r)) || /přeruš|zastav|uzavř/i.test(title)) return 1;
  return 0;
}

export default defineAdapter([
  {
    id: 'pid-alerts',
    intervalMs: 3 * 60e3,
    staleAfterMs: 20 * 60e3,
    async poll(ctx) {
      const xml = await ctx.text(ALERTS_RSS, { timeoutMs: 15e3 });
      const now = Date.now(),
        out: CityEvent[] = [];
      for (const item of xmlAll(xml, 'item')) {
        const title = plain(xmlText(item.inner, 'title'), 160);
        if (!title) continue;
        const guid = xmlText(item.inner, 'guid') || xmlText(item.inner, 'link') || title;
        const link = xmlText(item.inner, 'link') || undefined;
        const desc = plain(xmlText(item.inner, 'description'), 300) || undefined;
        const from = xmlText(item.inner, 'dateFrom'),
          to = xmlText(item.inner, 'dateTo');
        const start = from ? ts(/^\d+$/.test(from) ? +from : from) : undefined;
        const end = to ? ts(/^\d+$/.test(to) ? +to : to) : undefined;
        const routes = [
          ...new Set(
            xmlAll(item.inner, 'line')
              .map((l) => plain(l.inner, 20))
              .filter(Boolean),
          ),
        ];
        out.push({
          id: 'pid-alerts:' + guid.replace(/[^a-zA-Z0-9_-]/g, '_'),
          kind: 'transit-alert',
          source: 'pid-alerts',
          title,
          detail: desc,
          t: start ?? now,
          start,
          end,
          severity: alertSeverity(routes, title),
          basis: 'observed',
          url: link,
          expires: now + 15 * 60e3,
          props: {
            routes: routes.slice(0, 12),
            color: alertColor(routes),
          },
        });
      }
      ctx.setEvents(out);
    },
  },
  {
    id: 'pid-stations',
    intervalMs: 6 * 3600e3,
    staleAfterMs: 24 * 3600e3,
    async poll(ctx) {
      const d = await ctx.json<any>(STOPS_URL, { timeoutMs: 30e3, maxBytes: 30e6 });
      const at = ts(d?.generatedAt) ?? Date.now();
      const out: Entity[] = [];
      for (const g of d?.stopGroups ?? []) {
        const avgLat = Number(g.avgLat),
          avgLon = Number(g.avgLon);
        if (!avgLat || !avgLon || !inBounds(avgLat, avgLon)) continue;
        const stops: any[] = g.stops ?? [];
        const metroLines = new Set<string>(),
          trainLines = new Set<string>();
        const metroCoords: [number, number][] = [],
          trainCoords: [number, number][] = [];
        let accessible = false;
        for (const s of stops) {
          if (s.wheelchairAccess === 'possible') accessible = true;
          let hasMetro = false,
            hasTrain = false;
          for (const l of s.lines ?? []) {
            if (l.type === 'metro' && l.name) {
              metroLines.add(String(l.name));
              hasMetro = true;
            } else if (l.type === 'train' && l.name) {
              trainLines.add(String(l.name));
              hasTrain = true;
            }
          }
          const slat = Number(s.lat),
            slon = Number(s.lon);
          if (slat && slon) {
            if (hasMetro) metroCoords.push([slat, slon]);
            if (hasTrain) trainCoords.push([slat, slon]);
          }
        }
        if (!metroLines.size && !trainLines.size) continue;
        // Prefer exact Metro / rail platform coordinates over stopGroup average (bus terminals can be 150 m away)
        const pts = metroCoords.length ? metroCoords : trainCoords;
        const lat = pts.length ? pts.reduce((a, p) => a + p[0], 0) / pts.length : avgLat;
        const lon = pts.length ? pts.reduce((a, p) => a + p[1], 0) / pts.length : avgLon;
        const lines = [...metroLines, ...trainLines];
        const modes = [...(metroLines.size ? ['subway'] : []), ...(trainLines.size ? ['commuter'] : [])];
        const colors = [
          ...new Set(
            [...metroLines]
              .map((m) => LINE_COLOR[m])
              .filter(Boolean)
              .concat(trainLines.size ? ['#251E62'] : []),
          ),
        ];
        // Use g.cis (unique per stopGroup) rather than g.node, because Metro + rail interchange pairs share g.node
        const uid = g.cis ?? g.uniqueName ?? g.node;
        out.push({
          id: `pid-stations:${uid}`,
          kind: 'station',
          source: 'pid-stations',
          label: String(g.name),
          lat,
          lon,
          t: at,
          basis: 'observed',
          props: {
            stopId: g.cis != null ? `c${g.cis}` : g.node != null ? `n${g.node}` : '',
            lines: lines.slice(0, 12),
            names: [...metroLines].map((m) => `Metro ${m}`).concat(trainLines.size ? ['Rail'] : []),
            colors,
            color: colors[0],
            modes,
            accessible,
            town: g.municipality || 'Praha',
          },
        });
      }
      // Keep Metro stations temporarily closed for reconstruction visible (e.g. Flora on Line A)
      if (!out.some((e) => e.label === 'Flora' && (e.props.modes as string[] | undefined)?.includes('subway'))) {
        const fg = (d?.stopGroups ?? []).find((g: any) => g.name === 'Flora' && g.municipality === 'Praha');
        out.push({
          id: `pid-stations:${fg?.cis ?? 'metro-flora'}`,
          kind: 'station',
          source: 'pid-stations',
          label: 'Flora',
          lat: 50.07795,
          lon: 14.46082,
          t: at,
          basis: 'observed',
          props: {
            stopId: fg?.cis != null ? `c${fg.cis}` : 'n118',
            lines: ['A'],
            names: ['Metro A'],
            colors: [LINE_COLOR.A],
            color: LINE_COLOR.A,
            modes: ['subway'],
            accessible: false,
            status: 'Closed for reconstruction',
            town: 'Praha',
          },
        });
      }
      if (!out.length) throw new Error('no PID stations in bounds');
      ctx.setEntities(out);
    },
  },
]);

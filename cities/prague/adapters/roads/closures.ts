import { defineAdapter, plain, ts, xmlAll, xmlText } from '../../../../server/src/core/adapter.ts';
import type { CityEvent } from '../../../../shared/model.ts';

const VYLUKY_RSS = 'https://pid.cz/feed/rss-vyluky';

/** True when at least one affected line is a Prague city line (Metro A/B/C, trams 1–99, city buses 100–299 / 901–915, ferries P1–P7, Prague S-trains). */
function isPragueWork(routes: string[], title: string): boolean {
  if (
    /\bPraha\b|\bPrague\b|Žižkov|Vinohrad|Smíchov|Karlín|Holešovic|Dejvic|Vršovic|Nusl|Vysočan|Libeň|Břevnov|Modřan|Barrandov|Anděl|Florenc|Muzeum|Hradčan|Malostran/i.test(
      title,
    )
  )
    return true;
  return routes.some((r) => /^[ABC]$|^P[1-7]$|^LD$|^[1-9]\d?$|^1\d\d$|^2\d\d$|^90\d$|^91[0-5]$|^S[1-9]\d?$/.test(r));
}

/**
 * Planned Prague transit track works, street closures and detours from ROPID / PID RSS (keyless, CC BY 4.0).
 */
export default defineAdapter({
  id: 'pid-works',
  intervalMs: 15 * 60e3,
  staleAfterMs: 2 * 3600e3,
  async poll(ctx) {
    const xml = await ctx.text(VYLUKY_RSS, { timeoutMs: 20e3 });
    const now = Date.now(),
      out: CityEvent[] = [];
    for (const item of xmlAll(xml, 'item')) {
      const title = plain(xmlText(item.inner, 'title'), 160);
      if (!title) continue;
      const from = xmlText(item.inner, 'dateFrom'),
        to = xmlText(item.inner, 'dateTo');
      const start = from ? ts(/^\d+$/.test(from) ? +from : from) : undefined;
      const end = to ? ts(/^\d+$/.test(to) ? +to : to) : undefined;
      if (end && end < now) continue;
      if (start && start > now + 14 * 86400e3) continue;
      const routes = [
        ...new Set(
          xmlAll(item.inner, 'line')
            .map((l) => plain(l.inner, 20))
            .filter(Boolean),
        ),
      ];
      if (!isPragueWork(routes, title)) continue;
      const guid = xmlText(item.inner, 'guid') || xmlText(item.inner, 'link') || title;
      const link = xmlText(item.inner, 'link') || undefined;
      const dateStr = plain(xmlText(item.inner, 'date'), 80);
      const prio = Number(xmlText(item.inner, 'priority')) || 2;
      const active = !start || start <= now;
      out.push({
        id: 'pid-works:' + guid.replace(/[^a-zA-Z0-9_-]/g, '_'),
        kind: 'construction',
        source: 'pid-works',
        title,
        detail:
          [dateStr, routes.length ? `Lines: ${routes.slice(0, 10).join(', ')}` : ''].filter(Boolean).join(' · ') ||
          undefined,
        t: start ?? now,
        start,
        end,
        severity: active && prio === 1 ? 1 : 0,
        basis: active ? 'observed' : 'scheduled',
        url: link,
        expires: now + 60 * 60e3,
        props: {
          routes: routes.slice(0, 12),
          priority: prio,
        },
      });
      if (out.length >= 40) break;
    }
    ctx.setEvents(out);
  },
});

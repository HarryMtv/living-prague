import { defineAdapter, plain, ts, xmlAll, xmlText } from '../../../../server/src/core/adapter.ts';
import type { CityEvent } from '../../../../shared/model.ts';

const CAP_INDEX = 'https://opendata.chmi.cz/meteorology/weather/alerts/cap/';

function isPragueArea(infoXml: string): boolean {
  for (const area of xmlAll(infoXml, 'area')) {
    const desc = xmlText(area.inner, 'areaDesc');
    if (/Hlavní město Praha|\bPraha\b|\bPrague\b/i.test(desc)) return true;
    for (const geo of xmlAll(area.inner, 'geocode')) {
      const n = xmlText(geo.inner, 'valueName'),
        v = xmlText(geo.inner, 'value');
      if ((n === 'CISORP' && v === '1100') || (n === 'EMMA_ID' && /^CZ01/.test(v))) return true;
    }
  }
  return false;
}

function mapSeverity(sev: string): CityEvent['severity'] {
  if (/Extreme/i.test(sev)) return 3;
  if (/Severe/i.test(sev)) return 2;
  if (/Moderate/i.test(sev)) return 1;
  return 0;
}

/**
 * Official Czech Hydrometeorological Institute (ČHMÚ) SIVS CAP 1.2 weather warnings for Prague.
 * Keyless open data (CC BY 4.0). Skips "None" / no-warning placeholder blocks.
 */
export default defineAdapter({
  id: 'chmi-alerts',
  intervalMs: 10 * 60e3,
  staleAfterMs: 60 * 60e3,
  async poll(ctx) {
    const indexHtml = await ctx.text(CAP_INDEX, { timeoutMs: 20e3 });
    const files = [
      ...indexHtml.matchAll(
        /href="(alert_cap_50_[^"]+\.xml)"[^>]*>[^<]+<\/a>\s+(\d{2}-[A-Za-z]{3}-\d{4}\s+\d{2}:\d{2})/g,
      ),
    ]
      .map((m) => ({ file: m[1], dt: Date.parse(m[2] + ' UTC') }))
      .filter((x) => Number.isFinite(x.dt))
      .sort((a, b) => b.dt - a.dt);
    if (!files.length) throw new Error('no SIVS CAP files in CHMI directory');

    const latest = files[0].file;
    const xml = await ctx.text(CAP_INDEX + latest, { timeoutMs: 30e3, maxBytes: 15e6 });
    const identifier = xmlText(xml, 'identifier') || latest;
    const sent = ts(xmlText(xml, 'sent')) ?? Date.now();
    const now = Date.now();

    // CAP files often repeat each warning in both cs and en; prefer en when both exist for the same event+onset
    const byKey = new Map<string, { lang: string; ev: CityEvent }>();
    for (const info of xmlAll(xml, 'info')) {
      const response = xmlText(info.inner, 'responseType');
      const event = plain(xmlText(info.inner, 'event'), 140);
      if (!event || /^None$/i.test(response) || /^Žádná výstraha|^No warning/i.test(event)) continue;
      if (!isPragueArea(info.inner)) continue;

      const onset = ts(xmlText(info.inner, 'onset')) ?? ts(xmlText(info.inner, 'effective'));
      const expires = ts(xmlText(info.inner, 'expires'));
      if (expires && expires < now) continue;

      const lang = xmlText(info.inner, 'language') || 'cs';
      const sev = xmlText(info.inner, 'severity');
      const urgency = xmlText(info.inner, 'urgency');
      const certainty = xmlText(info.inner, 'certainty');
      const desc = plain(xmlText(info.inner, 'description'), 400);
      const instr = plain(xmlText(info.inner, 'instruction'), 240);
      const web = xmlText(info.inner, 'web') || 'https://vystrahy-cr.chmi.cz/';
      const kind: CityEvent['kind'] = /povod|flood|voda/i.test(event)
        ? 'flood'
        : /smog|ovzduš|air/i.test(event)
          ? 'air-quality'
          : 'weather-alert';

      const key = `${onset ?? 0}:${expires ?? 0}:${sev}:${kind}`;
      const existing = byKey.get(key);
      if (existing && existing.lang.startsWith('en') && !lang.startsWith('en')) continue;

      byKey.set(key, {
        lang,
        ev: {
          id: `chmi-alerts:${identifier.slice(-16)}:${key}`,
          kind,
          source: 'chmi-alerts',
          title: event,
          detail: [desc, instr].filter(Boolean).join(' · ') || undefined,
          place: 'Hlavní město Praha',
          t: sent,
          start: onset,
          end: expires,
          severity: mapSeverity(sev),
          basis: /Observed/i.test(certainty) ? 'observed' : 'estimated',
          url: web,
          expires: expires ?? now + 6 * 3600e3,
          props: {
            event,
            severity: sev || undefined,
            urgency: urgency || undefined,
            certainty: certainty || undefined,
            office: 'ČHMÚ',
          },
        },
      });
    }
    ctx.setEvents([...byKey.values()].map((x) => x.ev));
  },
});

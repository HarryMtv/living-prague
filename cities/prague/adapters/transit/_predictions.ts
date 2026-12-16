import type { Basis } from '../../../../shared/model.ts';
import { ts, type AdapterContext } from '../../../../server/src/core/adapter.ts';

const BOARDS_URL = 'https://api.golemio.cz/v2/pid/departureboards';

const METRO_COLOR: Record<string, string> = {
  A: '#00A562',
  B: '#F8B322',
  C: '#CF003D',
};

export interface Prediction {
  route: string;
  name: string;
  color: string;
  headsign: string;
  dir: number;
  minutes: number | null;
  t: number | null;
  status: string;
  track?: string;
  basis: Basis;
}

export function routeColor(short: string, routeType?: number): string {
  if (METRO_COLOR[short]) return METRO_COLOR[short];
  if (routeType === 0 || routeType === 7) return '#7A0603';
  if (routeType === 2) return '#251E62';
  if (routeType === 4) return '#00B3CB';
  if (routeType === 11) return '#80166F';
  return '#007DA8';
}

export function parseDepartures(data: any, now = Date.now(), limit = 16): Prediction[] {
  const out: Prediction[] = [];
  for (const d of data?.departures ?? []) {
    if (d?.trip?.is_canceled) continue;
    const short = String(d?.route?.short_name ?? '').trim();
    const rtype = d?.route?.type != null ? Number(d.route.type) : undefined;
    const dest = String(d?.trip?.headsign ?? '').trim();
    const plat = d?.stop?.platform_code ? String(d.stop.platform_code).trim() : '';
    const dep = d?.departure_timestamp ?? {};
    const live = ts(dep.predicted);
    const plan = ts(dep.scheduled);
    const t = live ?? plan;
    if (t == null || t < now - 45e3) continue;
    const delayAvail = Boolean(d?.delay?.is_available);
    const delayMin = typeof d?.delay?.minutes === 'number' ? d.delay.minutes : 0;
    const status = delayAvail && delayMin >= 2 ? `+${delayMin} min` : '';
    const mins = dep.minutes === '<1' ? 0 : Math.max(0, Math.round((t - now) / 60e3));
    const lineLabel = short && dest ? `${short} · ${dest}` : dest || short;
    out.push({
      route: short,
      name: short,
      color: routeColor(short, rtype),
      headsign: plat ? `${lineLabel} (${plat})` : lineLabel,
      dir: 0,
      minutes: mins,
      t,
      status,
      track: plat || undefined,
      basis: delayAvail ? 'estimated' : 'scheduled',
    });
  }
  return out.sort((a, b) => (a.t ?? 0) - (b.t ?? 0)).slice(0, limit);
}

/** Live PID departure board for one Prague station/node (Golemio /v2/pid/departureboards). */
export async function stopPredictions(ctx: AdapterContext, stopId: string, limit = 16): Promise<Prediction[]> {
  const token = ctx.secret('GOLEMIO_API_KEY');
  if (!token) return [];
  const m = /^([nc]?)(\d{1,10})$/.exec(stopId);
  if (!m) throw new Error('bad stop id');
  const param = m[1] === 'c' ? 'cisIds' : 'aswIds';
  const url = `${BOARDS_URL}?${param}=${m[2]}&limit=${Math.min(24, limit + 4)}&minutesBefore=0&minutesAfter=90&preferredTimezone=Europe_Prague`;
  const data = await ctx.json<any>(url, { headers: { 'X-Access-Token': token }, timeoutMs: 12e3 });
  return parseDepartures(data, Date.now(), limit);
}

/** Engine hook for /api/predictions?stop=<stopId>. */
export const PREDICTIONS = {
  adapter: 'pid-vehicles',
  run: (ctx: AdapterContext, stop: string) => stopPredictions(ctx, stop),
};

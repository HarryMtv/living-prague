import type { Route, RouteMode, RouteStep } from '../../../shared/route.ts';
import { userAgent } from './http.ts';

/**
 * Walking routes. The page asks /api/route; this asks whichever router the deployment is set to use, and gives back the
 * same small shape (shared/route.ts) whatever answered, so a router of our own, baked from the city's streets, can replace
 * the borrowed one later without the page noticing.
 *
 * Today there is one kind: anything that speaks the OSRM HTTP API. By default that is the FOSSGIS walking router behind
 * openstreetmap.de, which is free and fine for a person or two but asks heavy users to run their own. A public deployment
 * should run OSRM (or anything OSRM-compatible) next to this server and point ROUTER_URL at it.
 */
export interface RouteProvider {
  id: string;
  credit: string;
  route(from: LatLon, to: LatLon, mode: RouteMode, signal: AbortSignal): Promise<Route>;
}
export interface LatLon {
  lat: number;
  lon: number;
}

export class RouteError extends Error {
  constructor(
    msg: string,
    public status = 502,
  ) {
    super(msg);
  }
}

const DEFAULT_URL = 'https://routing.openstreetmap.de/routed-foot';

/** An OSRM server: `${url}/route/v1/${profile}/lon,lat;lon,lat`. */
export function osrm(url = DEFAULT_URL, profile = 'foot', fetcher: typeof fetch = fetch): RouteProvider {
  const base = url.replace(/\/+$/, ''),
    host = (() => {
      try {
        return new URL(base).host;
      } catch {
        return base;
      }
    })();
  return {
    id: 'osrm',
    credit:
      base === DEFAULT_URL
        ? 'FOSSGIS routing (OSRM), © OpenStreetMap contributors'
        : `OSRM at ${host}, © OpenStreetMap contributors`,
    async route(a, b, mode, signal) {
      const u = `${base}/route/v1/${encodeURIComponent(profile)}/${a.lon.toFixed(6)},${a.lat.toFixed(6)};${b.lon.toFixed(6)},${b.lat.toFixed(6)}?overview=full&geometries=geojson&steps=true&alternatives=false`;
      const r = await fetcher(u, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        headers: { 'user-agent': userAgent(), accept: 'application/json' },
        redirect: 'error',
      });
      if (r.status === 429) throw new RouteError('router busy', 429);
      const j: any = await r.json().catch(() => null);
      if (!j) throw new RouteError(`router answered ${r.status} without JSON`);
      if (j.code === 'NoRoute' || j.code === 'NoSegment') throw new RouteError('no route', 404);
      if (!r.ok || j.code !== 'Ok' || !j.routes?.[0]) throw new RouteError(`router said ${j.code ?? r.status}`);
      return fromOsrm(j.routes[0], mode, this.credit);
    },
  };
}

/** OSRM's route object → ours. Exported for the tests. */
export function fromOsrm(rt: any, mode: RouteMode, by: string): Route {
  const line: number[] = [];
  for (const c of rt.geometry?.coordinates ?? [])
    if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      line.push(+c[0].toFixed(6), +c[1].toFixed(6));
  const steps: RouteStep[] = [];
  for (const leg of rt.legs ?? [])
    for (const s of leg.steps ?? []) {
      const m = s.maneuver ?? {},
        loc = m.location;
      if (!Array.isArray(loc) || !Number.isFinite(loc[0]) || !Number.isFinite(loc[1])) continue;
      steps.push({
        kind: String(m.type ?? 'continue'),
        ...(m.modifier ? { mod: String(m.modifier) } : {}),
        name: String(s.name ?? '').slice(0, 80),
        dist: Math.round(s.distance ?? 0),
        dur: Math.round(s.duration ?? 0),
        lon: +loc[0].toFixed(6),
        lat: +loc[1].toFixed(6),
        ...(Number.isFinite(m.bearing_after) ? { brg: m.bearing_after } : {}),
        ...(Number.isInteger(m.exit) ? { exit: m.exit } : {}),
      });
    }
  if (line.length < 4) throw new RouteError('router gave an empty line');
  return { mode, dist: Math.round(rt.distance ?? 0), dur: Math.round(rt.duration ?? 0), line, steps, by };
}

/** The router this deployment uses: ROUTER (osrm), ROUTER_URL, ROUTER_PROFILE. Off with ROUTER=off. */
export function routeProvider(env = process.env): RouteProvider | null {
  const kind = (env.ROUTER ?? 'osrm').trim().toLowerCase();
  if (kind === 'off' || kind === 'none') return null;
  if (kind !== 'osrm') {
    console.warn(`ROUTER=${kind} is not known; walking routes are off`);
    return null;
  }
  return osrm(env.ROUTER_URL || DEFAULT_URL, env.ROUTER_PROFILE || 'foot');
}

/** "lat,lon" → LatLon, or null. */
export function parseLatLon(s: string | null): LatLon | null {
  const m = /^(-?\d{1,2}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)$/.exec((s ?? '').trim());
  if (!m) return null;
  const lat = +m[1],
    lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

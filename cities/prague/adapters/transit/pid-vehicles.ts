import { defineAdapter, type AdapterContext } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity, type EntityKind } from '../../../../shared/model.ts';
import { toX, toZ } from '../../../../shared/geo.ts';
import { gtfsRoutes, vehiclePositions, type GtfsRoute } from '../../../../server/src/adapters/transit/_gtfs.ts';

const JSON_URL = 'https://api.golemio.cz/v2/vehiclepositions?includeNotTracking=false&limit=3000';
const GTFS_RT_URL = 'https://api.golemio.cz/v2/vehiclepositions/gtfsrt/vehicle_positions.pb';
const GTFS_URL = 'https://data.pid.cz/PID_GTFS.zip';
const STOPS_URL = 'https://data.pid.cz/stops/json/stops.json';
const OCC = [
  'EMPTY',
  'MANY_SEATS_AVAILABLE',
  'FEW_SEATS_AVAILABLE',
  'STANDING_ROOM_ONLY',
  'CRUSHED_STANDING_ROOM_ONLY',
  'FULL',
  'NOT_ACCEPTING_PASSENGERS',
];

/** PID GTFS route_type -> renderer vehicle kind (includes funicular 7 and trolleybus 11). */
export function pidKind(t: number | undefined): EntityKind {
  if (t == null) return 'bus';
  if (t === 1 || (t >= 400 && t < 500)) return 'subway';
  if (t === 0 || t === 5 || t === 7 || t === 12 || (t >= 900 && t < 1000)) return 'lightrail';
  if (t === 2 || (t >= 100 && t < 200)) return 'commuter';
  if (t === 4 || (t >= 1000 && t < 1100)) return 'ferry';
  return 'bus';
}

const DEFAULT_COLOR: Record<string, string> = {
  A: '#00A562',
  B: '#F8B322',
  C: '#CF003D',
};

function fallbackColor(kind: EntityKind, short: string, routeType?: number): string {
  if (DEFAULT_COLOR[short]) return DEFAULT_COLOR[short];
  if (kind === 'lightrail') return '#7A0603';
  if (kind === 'commuter') return '#251E62';
  if (kind === 'ferry') return '#00B3CB';
  if (routeType === 11) return '#80166F';
  return '#007DA8';
}

type StopRef = { name: string; lat: number; lon: number };

let routes: { at: number; r: Record<string, GtfsRoute> } | undefined;
let stops: { at: number; m: Map<string, StopRef> } | undefined;

async function ensureStops(ctx: AdapterContext, now: number) {
  if (stops && now - stops.at < 6 * 3600e3) return stops.m;
  try {
    const d = await ctx.json<any>(STOPS_URL, { timeoutMs: 30e3, maxBytes: 30e6 });
    const m = new Map<string, StopRef>();
    for (const g of d?.stopGroups ?? []) {
      const name = String(g.name ?? '');
      for (const s of g.stops ?? []) {
        const lat = Number(s.lat),
          lon = Number(s.lon);
        if (!lat || !lon) continue;
        for (const id of s.gtfsIds ?? []) m.set(String(id), { name, lat, lon });
      }
    }
    if (m.size) stops = { at: now, m };
  } catch {
    stops = { at: now - 5.5 * 3600e3, m: stops?.m ?? new Map() };
  }
  return stops?.m ?? new Map<string, StopRef>();
}

async function ensureRoutes(ctx: AdapterContext, now: number) {
  if (routes && now - routes.at < 24 * 3600e3) return routes.r;
  const r = await ctx
    .buffer(GTFS_URL, { timeoutMs: 60e3, maxBytes: 80e6 })
    .then(gtfsRoutes)
    .catch(() => undefined);
  routes = r ? { at: now, r } : { at: now - 23 * 3600e3, r: routes?.r ?? {} };
  return routes.r;
}

/**
 * Snap a vehicle reporting state_position === "at_stop" to its exact PID platform coordinate.
 * Prague's DPP DORIS telemetry fires on stop approach (typically 30–110 m before the platform pole) and holds
 * that coordinate while boarding; snapping within 160 m aligns stopped trams/buses/trains with the real stop.
 */
export function snapAtStop(
  lat: number,
  lon: number,
  state: string | undefined,
  stop: StopRef | undefined,
): { lat: number; lon: number; snapped: boolean } {
  if (state !== 'at_stop' || !stop) return { lat, lon, snapped: false };
  const d = Math.hypot(toX(lon) - toX(stop.lon), toZ(lat) - toZ(stop.lat));
  if (d <= 160) return { lat: stop.lat, lon: stop.lon, snapped: true };
  return { lat, lon, snapped: false };
}

/**
 * Live Prague Integrated Transport (PID) vehicles via Golemio Vehicle Positions v2 JSON
 * (with automatic GTFS-RT fallback). Uses stops.json to snap "at_stop" vehicles to exact platform coordinates
 * and enriches vehicle cards with headsign, current/next stop name, and live delay.
 */
export default defineAdapter({
  id: 'pid-vehicles',
  intervalMs: 12e3,
  staleAfterMs: 90e3,
  requires: ['GOLEMIO_API_KEY'],
  async poll(ctx) {
    const token = ctx.secret('GOLEMIO_API_KEY');
    if (!token) throw new Error('GOLEMIO_API_KEY missing');
    const now = Date.now();
    const [stopMap, routeMap] = await Promise.all([ensureStops(ctx, now), ensureRoutes(ctx, now)]);

    try {
      const fc = await ctx.json<any>(JSON_URL, {
        headers: { 'X-Access-Token': token },
        timeoutMs: 15e3,
        maxBytes: 12e6,
      });
      const out: Entity[] = [];
      for (const f of fc?.features ?? []) {
        const coords = f?.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const rawLon = Number(coords[0]),
          rawLat = Number(coords[1]);
        if (!inBounds(rawLat, rawLon, 0.05)) continue;
        const p = f.properties ?? {},
          trip = p.trip ?? {},
          gtfs = trip.gtfs ?? {},
          lp = p.last_position ?? {};
        if (lp.is_canceled) continue;
        const t = lp.origin_timestamp ? Date.parse(lp.origin_timestamp) || now : now;
        if (now - t > 10 * 60e3) continue;
        const routeId = gtfs.route_id ? String(gtfs.route_id) : '';
        const routeType = gtfs.route_type != null ? Number(gtfs.route_type) : routeMap[routeId]?.type;
        const kind = pidKind(routeType);
        const rail = kind !== 'bus' && kind !== 'ferry';
        const short = String(gtfs.route_short_name ?? routeMap[routeId]?.short ?? routeId);
        const name = routeMap[routeId]?.name || short;
        const state = typeof lp.state_position === 'string' ? lp.state_position : undefined;
        const lastStop = lp.last_stop?.id ? stopMap.get(String(lp.last_stop.id)) : undefined;
        const nextStop = lp.next_stop?.id ? stopMap.get(String(lp.next_stop.id)) : undefined;
        const pos = snapAtStop(rawLat, rawLon, state, lastStop);
        const status = state === 'at_stop' ? 'STOPPED_AT' : state === 'on_track' ? 'IN_TRANSIT_TO' : undefined;
        const stopName = state === 'at_stop' ? lastStop?.name : (nextStop?.name ?? lastStop?.name);
        const delayS = typeof lp.delay?.actual === 'number' ? lp.delay.actual : null;
        const delayMin = delayS != null && Math.abs(delayS) >= 60 ? Math.round(delayS / 60) : null;
        const to = gtfs.trip_headsign
          ? `${gtfs.trip_headsign}${delayMin && delayMin > 0 ? ` (+${delayMin} min)` : ''}`
          : undefined;
        const vid = String(trip.vehicle_registration_number ?? trip.gtfs?.trip_id ?? '');
        if (!vid) continue;
        const id = `pid-vehicles:${routeType ?? 'x'}-${vid}`;
        const label =
          kind === 'subway'
            ? `Metro ${short}`
            : kind === 'lightrail'
              ? `Tram ${short}`
              : kind === 'commuter'
                ? `Train ${short}`
                : kind === 'ferry'
                  ? `Ferry ${short}`
                  : short
                    ? `Bus ${short}`
                    : 'PID';
        const cars = kind === 'subway' ? 5 : kind === 'lightrail' ? 2 : kind === 'commuter' ? 4 : undefined;
        const bearing = typeof lp.bearing === 'number' && Number.isFinite(lp.bearing) ? lp.bearing : undefined;
        const speedKmh = typeof lp.speed === 'number' && Number.isFinite(lp.speed) ? lp.speed : undefined;
        out.push({
          id,
          kind,
          source: 'pid-vehicles',
          basis: 'observed',
          label,
          lat: pos.lat,
          lon: pos.lon,
          heading: bearing,
          speed: speedKmh != null ? speedKmh / 3.6 : undefined,
          t,
          expires: now + 90e3,
          props: {
            route: rail ? routeId || short : short || routeId,
            routeName: name || undefined,
            agency: 'PID',
            vehicle: trip.vehicle_registration_number ? String(trip.vehicle_registration_number) : undefined,
            color: routeMap[routeId]?.color ?? fallbackColor(kind, short, routeType),
            cars,
            trip: gtfs.trip_id ? String(gtfs.trip_id) : undefined,
            to,
            status,
            stop: stopName,
          },
        });
      }
      if (out.length) {
        ctx.setEntities(out);
        return;
      }
    } catch {
      /* fall back to GTFS-RT protobuf */
    }

    // Fallback: binary GTFS-RT feed
    const buf = await ctx.buffer(GTFS_RT_URL, { headers: { 'X-Access-Token': token }, timeoutMs: 15e3 });
    const d = vehiclePositions(buf);
    const out: Entity[] = [];
    for (const v of d.vehicles) {
      if (!v.id || !inBounds(v.lat, v.lon, 0.05)) continue;
      const t = v.t ?? d.t ?? now;
      if (now - t > 10 * 60e3) continue;
      const r = v.route ? routeMap[v.route] : undefined;
      const kind = pidKind(r?.type);
      const rail = kind !== 'bus' && kind !== 'ferry';
      const short = r?.short ?? v.route ?? '';
      const name = r?.name || short;
      const label =
        kind === 'subway'
          ? `Metro ${short}`
          : kind === 'lightrail'
            ? `Tram ${short}`
            : kind === 'commuter'
              ? `Train ${short}`
              : kind === 'ferry'
                ? `Ferry ${short}`
                : short
                  ? `Bus ${short}`
                  : 'PID';
      const cars = kind === 'subway' ? 5 : kind === 'lightrail' ? 2 : kind === 'commuter' ? 4 : undefined;
      out.push({
        id: `pid-vehicles:${v.id}`,
        kind,
        source: 'pid-vehicles',
        basis: 'observed',
        label,
        lat: v.lat,
        lon: v.lon,
        heading: v.bearing,
        speed: v.speed,
        t,
        expires: now + 90e3,
        props: {
          route: rail ? v.route : short || v.route,
          routeName: name || undefined,
          agency: 'PID',
          vehicle: v.label ?? v.id,
          color: r?.color ?? fallbackColor(kind, short, r?.type),
          cars,
          trip: v.trip,
          stop: v.stop ? (stopMap.get(v.stop)?.name ?? v.stop) : undefined,
          occupancy: v.occupancy == null ? undefined : OCC[v.occupancy]?.toLowerCase().replace(/_/g, ' '),
        },
      });
    }
    ctx.setEntities(out);
  },
});

/**
 * A walking route and the arithmetic of following one. The server fills a Route from whichever router it is set to use
 * (server/src/core/route.ts); the browser turns it into the local frame and asks, fix by fix, where along it the visitor is.
 * Nothing here knows about a city, a router or a screen.
 */

export type RouteMode = 'foot';

/** One manoeuvre: where it happens, what it is, and the stretch that follows it until the next one. */
export interface RouteStep {
  /** OSRM's manoeuvre type: depart, turn, continue, new name, fork, end of road, roundabout, rotary, arrive, … */
  kind: string;
  /** left, right, slight left, sharp right, straight, uturn */
  mod?: string;
  /** the street walked after the manoeuvre, or '' */
  name: string;
  /** metres and seconds of the stretch after the manoeuvre */
  dist: number;
  dur: number;
  lat: number;
  lon: number;
  /** compass bearing after the manoeuvre, degrees */
  brg?: number;
  /** roundabout exit */
  exit?: number;
}

export interface Route {
  mode: RouteMode;
  /** metres, seconds */
  dist: number;
  dur: number;
  /** the whole line, [lon, lat, lon, lat, …] */
  line: number[];
  steps: RouteStep[];
  /** which router answered, for the credit line */
  by: string;
}

/** A polyline in the local frame (metres x east, z south) with the distance walked to each vertex. */
export interface Track {
  x: number[];
  z: number[];
  cum: number[];
  len: number;
}

export function track(xz: number[]): Track {
  const x: number[] = [],
    z: number[] = [],
    cum: number[] = [];
  let s = 0;
  for (let i = 0; i + 1 < xz.length; i += 2) {
    // drop repeated vertices: they make zero-length segments with no direction
    if (x.length && Math.hypot(xz[i] - x[x.length - 1], xz[i + 1] - z[z.length - 1]) < 0.01) continue;
    if (x.length) s += Math.hypot(xz[i] - x[x.length - 1], xz[i + 1] - z[z.length - 1]);
    x.push(xz[i]);
    z.push(xz[i + 1]);
    cum.push(s);
  }
  return { x, z, cum, len: s };
}

export interface Snap {
  along: number;
  off: number;
  seg: number;
  x: number;
  z: number;
}

/** The point of segments [i0, i1) nearest to (px, pz). */
function nearest(t: Track, px: number, pz: number, i0: number, i1: number): Snap {
  let best: Snap = { along: 0, off: Infinity, seg: 0, x: t.x[0] ?? px, z: t.z[0] ?? pz };
  if (t.x.length === 1) return { along: 0, off: Math.hypot(px - t.x[0], pz - t.z[0]), seg: 0, x: t.x[0], z: t.z[0] };
  for (let i = Math.max(0, i0); i < Math.min(i1, t.x.length - 1); i++) {
    const ax = t.x[i],
      az = t.z[i],
      dx = t.x[i + 1] - ax,
      dz = t.z[i + 1] - az,
      l2 = dx * dx + dz * dz;
    const f = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0,
      qx = ax + dx * f,
      qz = az + dz * f,
      d = Math.hypot(px - qx, pz - qz);
    if (d < best.off) best = { along: t.cum[i] + Math.sqrt(l2) * f, off: d, seg: i, x: qx, z: qz };
  }
  return best;
}

/**
 * Where on the route a position is. With a hint (the last place along it) the search looks a little behind and further ahead
 * first, so a route that doubles back on itself, or passes the same corner twice, does not make the visitor jump; it falls
 * back to the whole line when the visitor is nowhere near that window.
 */
export function snap(t: Track, px: number, pz: number, hint?: number, near = 40): Snap {
  if (!t.x.length) return { along: 0, off: Infinity, seg: 0, x: px, z: pz };
  if (hint != null) {
    const lo = segAt(t, hint - 60),
      hi = segAt(t, hint + 400) + 1,
      s = nearest(t, px, pz, lo, hi);
    if (s.off <= near) return s;
  }
  return nearest(t, px, pz, 0, t.x.length - 1);
}

/** Index of the segment that holds the point `along` metres in. */
export function segAt(t: Track, along: number): number {
  let lo = 0,
    hi = t.cum.length - 1;
  if (along <= 0) return 0;
  if (along >= t.len) return Math.max(0, hi - 1);
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (t.cum[m] <= along) lo = m;
    else hi = m;
  }
  return lo;
}

/** The point `along` metres in. */
export function pointAt(t: Track, along: number): [number, number] {
  if (t.x.length < 2) return [t.x[0] ?? 0, t.z[0] ?? 0];
  const i = segAt(t, along),
    l = t.cum[i + 1] - t.cum[i],
    f = l > 0 ? Math.max(0, Math.min(1, (along - t.cum[i]) / l)) : 0;
  return [t.x[i] + (t.x[i + 1] - t.x[i]) * f, t.z[i] + (t.z[i + 1] - t.z[i]) * f];
}

/** Compass bearing of the route `along` metres in, looking `ahead` further on so a kink in the line does not swing it. */
export function bearingAt(t: Track, along: number, ahead = 25): number {
  if (t.x.length < 2) return 0;
  const [ax, az] = pointAt(t, along),
    [bx, bz] = pointAt(t, Math.min(t.len, along + ahead));
  if (Math.hypot(bx - ax, bz - az) < 0.5) {
    const i = segAt(t, along);
    return compass(t.x[i + 1] - t.x[i], t.z[i + 1] - t.z[i]);
  }
  return compass(bx - ax, bz - az);
}
/** x east, z south → degrees clockwise from north */
export const compass = (dx: number, dz: number) => ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

/** How far along the route each manoeuvre is, found in order so that each lies at or after the one before. */
export function stepsAlong(t: Track, pts: [number, number][]): number[] {
  const out: number[] = [];
  let last = 0;
  for (let k = 0; k < pts.length; k++) {
    if (k === 0) {
      out.push(0);
      continue;
    }
    if (k === pts.length - 1) {
      out.push(t.len);
      continue;
    }
    const s = snap(t, pts[k][0], pts[k][1], last, 25);
    last = Math.max(last, s.along);
    out.push(last);
  }
  return out;
}

export interface Guidance {
  /** index of the next manoeuvre still ahead, or steps.length - 1 for the arrival */
  next: number;
  /** metres to it, and to the end */
  toNext: number;
  left: number;
  /** seconds to the end at the route's own pace */
  eta: number;
  arrived: boolean;
}

/** Where the visitor stands in the list of manoeuvres. A manoeuvre is behind once it is within `passed` metres. */
export function guide(
  r: Pick<Route, 'dist' | 'dur'>,
  len: number,
  at: number[],
  along: number,
  passed = 8,
  arrive = 18,
): Guidance {
  const left = Math.max(0, len - along),
    pace = r.dist > 0 ? r.dur / r.dist : 0.8;
  let next = at.length - 1;
  for (let k = 1; k < at.length; k++)
    if (at[k] - along > passed) {
      next = k;
      break;
    }
  return { next, toNext: Math.max(0, (at[next] ?? len) - along), left, eta: left * pace, arrived: left <= arrive };
}

/** Is a fix far enough off the line to look again? Allows for the fix's own uncertainty, but not without limit. */
export const offRoute = (off: number, accuracy: number) => off > Math.min(70, Math.max(30, accuracy * 1.2 + 10));

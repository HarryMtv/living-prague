import { describe, expect, it } from 'vite-plus/test';
import { bearingAt, guide, offRoute, pointAt, snap, stepsAlong, track } from '../shared/route.ts';
import { fromOsrm, osrm, parseLatLon, routeProvider, RouteError } from '../server/src/core/route.ts';

// an L: 100 m east, then 100 m north (z is south, so north is -z), then back 100 m west alongside the first leg
const L = track([0, 0, 100, 0, 100, -100]);
const U = track([0, 0, 100, 0, 100, -20, 0, -20]);

describe('track and snap', () => {
  it('measures the line and drops repeated points', () => {
    expect(L.len).toBe(200);
    expect(track([0, 0, 0, 0, 10, 0]).x).toEqual([0, 10]);
  });
  it('finds the nearest point and the distance walked to it', () => {
    const s = snap(L, 50, 6);
    expect(s.along).toBeCloseTo(50);
    expect(s.off).toBeCloseTo(6);
    expect(snap(L, 104, -50).along).toBeCloseTo(150);
  });
  it('stays on the leg it was on when a route passes close to itself', () => {
    // (50, -10) is 10 m from the first leg and 10 m from the return leg of the U; walking the return leg, it belongs there
    expect(snap(U, 50, -10, 160).along).toBeCloseTo(170);
    expect(snap(U, 50, -10, 40).along).toBeCloseTo(50);
  });
  it('gives points and compass bearings along the way', () => {
    expect(pointAt(L, 150)).toEqual([100, -50]);
    expect(pointAt(L, L.len)).toEqual([100, -100]);
    expect(bearingAt(L, 20)).toBeCloseTo(90);
    expect(bearingAt(L, 150)).toBeCloseTo(0);
    expect(bearingAt(U, 150)).toBeCloseTo(270);
    // a degenerate track (e.g. identical start and end points) must not yield NaN
    expect(bearingAt(track([5, 5, 5, 5]), 0)).toBe(0);
  });
});

describe('guidance', () => {
  const at = stepsAlong(L, [
    [0, 0],
    [100, 0],
    [100, -100],
  ]);
  it('places each manoeuvre along the route', () => {
    expect(at).toEqual([0, 100, 200]);
    const long = track([0, 0, 800, 0, 800, -100]);
    expect(
      stepsAlong(long, [
        [0, 0],
        [800, 0],
        [800, -100],
      ]),
    ).toEqual([0, 800, 900]);
  });
  it('counts down to the next turn, then to the end', () => {
    const r = { dist: 200, dur: 150 };
    let g = guide(r, L.len, at, 30);
    expect(g.next).toBe(1);
    expect(g.toNext).toBe(70);
    expect(g.left).toBe(170);
    expect(g.eta).toBeCloseTo(127.5);
    expect(g.arrived).toBe(false);
    g = guide(r, L.len, at, 95);
    expect(g.next).toBe(2); // within 8 m the turn is behind
    g = guide(r, L.len, at, 190);
    expect(g.arrived).toBe(true);
  });
  it('allows for a fix’s uncertainty, within limits', () => {
    expect(offRoute(20, 5)).toBe(false);
    expect(offRoute(35, 5)).toBe(true);
    expect(offRoute(55, 40)).toBe(false);
    expect(offRoute(75, 400)).toBe(true);
  });
});

const OSRM = {
  code: 'Ok',
  routes: [
    {
      distance: 412.3,
      duration: 297.1,
      geometry: {
        coordinates: [
          [14.42, 50.08],
          [14.421, 50.08],
          [14.421, 50.081],
        ],
      },
      legs: [
        {
          steps: [
            {
              name: 'Národní',
              distance: 72,
              duration: 52,
              maneuver: { type: 'depart', location: [14.42, 50.08], bearing_after: 91 },
            },
            {
              name: 'Spálená',
              distance: 111,
              duration: 80,
              maneuver: { type: 'turn', modifier: 'left', location: [14.421, 50.08], bearing_after: 2 },
            },
            { name: '', distance: 0, duration: 0, maneuver: { type: 'arrive', location: [14.421, 50.081] } },
          ],
        },
      ],
    },
  ],
};

describe('router', () => {
  it('turns an OSRM route into ours', () => {
    const r = fromOsrm(OSRM.routes[0], 'foot', 'test');
    expect(r).toMatchObject({ mode: 'foot', dist: 412, dur: 297, by: 'test' });
    expect(r.line).toHaveLength(6);
    expect(r.steps.map((s) => [s.kind, s.mod, s.name])).toEqual([
      ['depart', undefined, 'Národní'],
      ['turn', 'left', 'Spálená'],
      ['arrive', undefined, ''],
    ]);
    expect(r.steps[1].brg).toBe(2);
    const dirty = fromOsrm(
      { ...OSRM.routes[0], geometry: { coordinates: [null, 'bad', [14.42, 50.08], [14.421, 50.08]] } },
      'foot',
      'test',
    );
    expect(dirty.line).toEqual([14.42, 50.08, 14.421, 50.08]);
  });
  it('asks the configured server and reports no route as such', async () => {
    let asked = '';
    const ok = osrm('https://osrm.example/', 'walking', (async (u: string) => {
      asked = u;
      return new Response(JSON.stringify(OSRM));
    }) as any);
    const r = await ok.route(
      { lat: 50.08, lon: 14.42 },
      { lat: 50.081, lon: 14.421 },
      'foot',
      new AbortController().signal,
    );
    expect(asked).toMatch(
      /^https:\/\/osrm\.example\/route\/v1\/walking\/14\.420000,50\.080000;14\.421000,50\.081000\?/,
    );
    expect(r.steps).toHaveLength(3);
    const none = osrm(
      'https://osrm.example',
      'foot',
      (async () => new Response(JSON.stringify({ code: 'NoRoute' }), { status: 400 })) as any,
    );
    await expect(
      none.route({ lat: 0, lon: 0 }, { lat: 0, lon: 0 }, 'foot', new AbortController().signal),
    ).rejects.toMatchObject({ status: 404 });
    expect(new RouteError('x')).toBeInstanceOf(Error);
  });
  it('is chosen by the environment', () => {
    expect(routeProvider({})?.id).toBe('osrm');
    expect(routeProvider({ ROUTER: 'off' })).toBeNull();
    expect(routeProvider({ ROUTER: 'graph' })).toBeNull();
  });
  it('reads only plain coordinates', () => {
    expect(parseLatLon('50.0755,14.4378')).toEqual({ lat: 50.0755, lon: 14.4378 });
    expect(parseLatLon(' 50.1,14.2 ')).toEqual({ lat: 50.1, lon: 14.2 });
    for (const s of ['', '50.07', '50,14,1', 'abc,def', '95,14', '50.1, 14.2', '1e2,3', null])
      expect(parseLatLon(s)).toBeNull();
  });
});

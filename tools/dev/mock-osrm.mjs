// A stand-in OSRM server for trying walking routes offline: an L-shaped route from A to B (east or west first, then north or south)
// with depart, turn and arrive. Run it, then start the server with ROUTER_URL=http://127.0.0.1:5999 (see docs/adr/005).
import { createServer } from 'node:http';
createServer((req, res) => {
  const m = /route\/v1\/[^/]+\/([-\d.]+),([-\d.]+);([-\d.]+),([-\d.]+)/.exec(req.url ?? '');
  if (!m) {
    res.writeHead(400).end('{}');
    return;
  }
  const [a, b, c, d] = m.slice(1).map(Number),
    k = [c, b];
  const mlon = 111320 * Math.cos((b * Math.PI) / 180),
    d1 = Math.abs(c - a) * mlon,
    d2 = Math.abs(d - b) * 110574;
  const coords = [];
  for (let i = 0; i <= 20; i++) coords.push([a + ((c - a) * i) / 20, b]);
  for (let i = 1; i <= 20; i++) coords.push([c, b + ((d - b) * i) / 20]);
  const turn = c - a > 0 === d - b > 0 ? 'left' : 'right';
  const body = {
    code: 'Ok',
    routes: [
      {
        distance: d1 + d2,
        duration: (d1 + d2) / 1.3,
        geometry: { coordinates: coords },
        legs: [
          {
            steps: [
              {
                name: 'Národní',
                distance: d1,
                duration: d1 / 1.3,
                maneuver: { type: 'depart', location: [a, b], bearing_after: c > a ? 90 : 270 },
              },
              {
                name: 'Spálená',
                distance: d2,
                duration: d2 / 1.3,
                maneuver: { type: 'turn', modifier: turn, location: k, bearing_after: d > b ? 0 : 180 },
              },
              { name: '', distance: 0, duration: 0, maneuver: { type: 'arrive', location: [c, d] } },
            ],
          },
        ],
      },
    ],
  };
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}).listen(5999, '127.0.0.1');

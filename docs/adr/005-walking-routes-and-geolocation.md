# 005 — Walking Routes, Geolocation & Guidance

- **Status:** Accepted
- **Date:** 2026-12-20
- **Files:** `shared/route.ts`, `server/src/core/route.ts`, `server/src/main.ts` (`/api/route`, `permissions-policy`), `web/src/live/nav.ts`, `web/src/ui/navbar.ts`, `tests/route.test.ts`

## Context
Visitors asked to walk from where they are to a place they picked in the model, and to be led there. The baked tiles carry
roads only as ground meshes, so there is no street graph in the browser or on the server yet.

## Decision
**Hybrid router behind one endpoint.** The page asks `GET /api/route?from=lat,lon&to=lat,lon&mode=foot` and gets the small
`Route` shape of `shared/route.ts` (line, steps, distance, duration, credit). The server asks a provider
(`server/src/core/route.ts`). Today the only provider is anything that speaks the OSRM HTTP API: by default the FOSSGIS
walking router (`https://routing.openstreetmap.de/routed-foot`), or a self-hosted OSRM via `ROUTER_URL` / `ROUTER_PROFILE`.
A router of our own, baked from the OSM roads that `bake.py` already reads, can be added as another provider without any
change in the page. `ROUTER=off` turns routing off (the endpoint answers 503).

**Guidance runs in the browser.** `navigator.geolocation.watchPosition` (asked for only when the visitor presses
"Show where I am" or "Walk here"), fixes are turned into the local frame, snapped to the route (`snap` with a search window
around the last position, so routes that pass the same corner twice do not jump), and `guide` gives the next manoeuvre, the
distance to it and what is left. Two fixes in a row clear of the line (`offRoute`: 30–70 m depending on the fix's accuracy)
ask for a new route, at most every 12 s. The camera flies to the walker, then follows and turns to face the way on.

## Gotchas & Operational Notes
- **`permissions-policy` must allow `geolocation=(self)`.** It used to say `geolocation=()`, which makes the browser refuse
  silently with PERMISSION_DENIED, no prompt. A proxy in front (Caddy, Cloudflare) must not set it back.
- **Geolocation needs a secure context**: https, or `localhost` in development. A LAN IP over http (testing on a phone via
  `http://192.168.x.x:5173`) will not work: use a tunnel with https.
- **The public FOSSGIS router is for light use.** A public deployment should run OSRM (foot profile, Czech extract) next to
  the server and set `ROUTER_URL`. Answers are cached 5 min by ends rounded to ~1 m, at most 3 requests go out at once, and
  the endpoint is in the `lookup` rate-limit class.
- **Camera hand-over is in frame time.** The follow starts when the fly-in has run (`flyIn`, decremented by `dt`), not on a
  `setTimeout`: on slow devices a timer fired mid-flight and the walk lost the camera at once. Any `rig.follow` that is not
  ours afterwards means the visitor took the camera; the bar offers "Back to me".
- **`Nav` wraps `rig.onUser` lazily** (on the first walk), because `App` sets `rig.onUser` after `Nav` is built.
- **Testing at a desk:** `window.lb.nav.simulate()` walks a planned route at four times walking pace. Playwright can also set
  `geolocation` on the context (`tools/dev/mock-osrm.mjs` stands in for a router offline).
- Points outside `city.json` bounds (+0.02°) are refused (422); the bar then offers a preview from the map centre instead.

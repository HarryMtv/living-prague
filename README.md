# Living Prague

**A miniature Prague that runs on the real city's data.** Metro trains, trams, buses, ferries, planes, weather and the Vltava move and change as they really do.

Made for Prague by **[Alaventus team](https://alaventus.com/)**. Built on [Living Boston](https://github.com/RealMithrandir/living-boston) · Part of [Living World](https://world.pja.fyi).

## What is in it

- **Official 3D Prague.** 223,730 buildings from the official IPR Praha 3D city model (CC BY 4.0) with pitched roofs, spires, towers, domes and landmarks, plus Overture Maps & OpenStreetMap across Greater Prague (32 × 32 km) on a 10 m digital terrain model.
- **Live PID public transit.** Metro A, B, C, trams, buses, trolleybuses, regional S-trains and Vltava ferries positioned via Golemio / PID, snapped to baked multi-branch tracks and exact platforms, with **all 58 Metro stations** and 81 railway stations offering live **PID departure boards** on click.
- **Live sky, river & environment.** ADS-B aircraft around Václav Havel Airport (`LKPR`), METAR + Open-Meteo weather driving sky/rain/snow/fog, live **RainViewer / ČHMÚ precipitation radar**, 18 ČHMÚ hydrological gauges along the Vltava & tributaries, ČHMÚ severe weather alerts, 14 Prague air-quality stations, nextbike Praha (~1,600 stations), P+R parking lots, 40 bicycle counters, planned works, venues & home football matches.
- **Building cards & Wikipedia.** Click any Prague building for its OSM/RÚIAN address, year built, height, IPR heritage age survey, NPÚ Památkový katalog link, and on-demand Wikipedia summaries & Wikimedia Commons photos.
- **The ground in the past & Prague through the centuries.** 26 historical plans (1791–1944) and aerial orthophotos (1938–2025) from IPR Praha draped over 3D terrain, plus a `1790–2026` year slider that grows Prague's buildings in their year of construction.
- **Under the city.** Toggleable Vltava `Q20` / `Q100` / `2002` flood zones, PPO flood barriers, road tunnels (Blanka, Strahov, Mrázovka) and underground Metro/rail tunnels (`U` key X-ray view).
- **Walk there.** Share your location, pick any place and get a walking route drawn through the 3D city, with turn-by-turn guidance and re-routing (routes by OSRM / OpenStreetMap).
- **Bilingual UI (EN / CS) & ambient mode.** Instant Czech (*Živá Praha*) / English switcher, 48-hour playback history, and configurable auto-ambient mode after inactivity.

Full feature catalog and data source registry: [docs/PRAGUE.md](docs/PRAGUE.md) · [cities/prague/DATA_SOURCES.md](cities/prague/DATA_SOURCES.md).

## Run it

Needs Node 22.22.1+ and pnpm.

```sh
git clone https://github.com/HarryMtv/living-prague && cd living-prague
pnpm install
cp .env.example .env          # optionally add a free GOLEMIO_API_KEY
pnpm run dev                  # http://localhost:5173
```

`CITY` defaults to `prague`. Without `GOLEMIO_API_KEY`, all keyless feeds (3D city, aircraft, weather, radar, ČHMÚ alerts & Vltava gauges, nextbike, PID stations & alerts, sky, earthquakes, wildlife) still run; add a free token from [api.golemio.cz](https://api.golemio.cz/api-keys) for live PID vehicle positions, departure boards, P+R parking, bike counters, and air quality stations.

**Build for production:**

```sh
pnpm run build && pnpm start  # http://localhost:8787
```

**Verify:**

```sh
pnpm run check
pnpm run typecheck
pnpm test
```

## Architecture & Docs

- [ARCHITECTURE.md](ARCHITECTURE.md) — core engine, Three.js WebGL 2 renderer, baked binary tiles, SSE server.
- [docs/PRAGUE.md](docs/PRAGUE.md) — Prague features, endpoints, and data licenses.
- [docs/adr/README.md](docs/adr/README.md) — architectural decisions and operational notes.
- [docs/DEPLOY.md](docs/DEPLOY.md) — Docker + Cloudflare Tunnel / Caddy deployment guide.

## Honest caveats

- Street-level cars, lit building windows, and stylized trees/lamps are simulated (clearly labeled as *simulated*).
- Aviation altitude above 250 m is vertically compressed for readability.
- An independent experiment by Alaventus team — not affiliated with or endorsed by the City of Prague, PID/ROPID, IPR Praha, ČHMÚ, or any data provider. Walking routes are a convenience for exploring the city on foot, not for safety or travel decisions: look up, not at the screen.

## License

Code is [MIT](LICENSE). Data keeps its own licenses (CC BY 4.0 for IPR Praha, PID/Golemio, ČHMÚ, Open-Meteo; ODbL for OpenStreetMap & Overture).

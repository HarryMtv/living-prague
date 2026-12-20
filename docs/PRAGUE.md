# Living Prague — Features & Data Sources

**Living Prague** is a real-time 3D miniature of Greater Prague built on the **Living Boston** engine. All Prague-specific configuration, data adapters, and source records live in `cities/prague/` and are activated via `CITY=prague` in `.env`.

---

## 1. Current Functionality

### 3D City & Terrain (Baked Offline)
- **Coverage:** 32 × 32 km around Prague centre (`50.0755° N, 14.4378° E`; bounds `49.9316–50.2194° N, 14.2138–14.6618° E`), including the historic core, the Vltava valley, and Václav Havel Airport (`LKPR`).
- **Baked geometry (`web/public/city/`, 4,708 compressed tiles):**
  - **223,730 official IPR Praha 3D buildings** (8.79 million triangles across 517 1 km tiles from `budovy_ipr_4326/SceneServer`, CC BY 4.0) with real pitched roofs, spires, towers, domes, and courtyards, matched with OSM landmark names & building classes (gilded dome for National Theatre, mirror glass for Dancing House, white spires for historic towers, white structure for Žižkov & Petřín towers) and vertex-clustered mid/far skyline LODs.
  - Overture Maps + OSM buildings seamlessly fill outer suburbs beyond Prague's municipal boundary.
  - Digital terrain model from AWS Terrarium elevation tiles (162–506 m elevation range).
  - ~617,000 trees, ~60,400 street lamps, ~195,000 road segments, ~3,310 bridges, and 335 airport runway/taxiway segments.
  - Baked public transit route geometry from `PID_GTFS.zip`: **88 rail/metro/tram routes** and **387 bus routes**, so live vehicles snap smoothly onto their tracks and streets.
  - **The Ground in the Past (`web/public/city/past/maps.json`, 26 layers spanning 1791–2025):** Draped directly onto the 3D terrain via the Time drawer (`T`), relayed live from IPR Praha ImageServers with 30-day HTTP caching:
    - **9 georeferenced historic plans (1791–1944, transparent PNG32):** Herget (1791), Jüttner (1816), Mayr (1869), 1884, 1889, Royal Capital orientation plan (1909), Greater Prague elevation plan (1920), 1938, and 1944.
    - **17 historical aerial orthophotos (1938–2025, JPEG):** 1938 (B&W), 1945 Allied wartime survey (25 cm), 1953, 1966, 1975, 1988–89, 1996 (first full color), August 2002 Vltava flood survey, and high-res 10–20 cm surveys from 2003 through 2025.
  - **Building Cards with Wikipedia (`web/public/city/r/`, 1,082 compressed tiles):** Clicking any Prague building opens its record:
    - **265,000+ buildings** with Czech OSM/RÚIAN street addresses, building use, floor counts, and **73,900+ years built**.
    - **4,300+ architectural & heritage records** with architects, architectural styles, Czech Cultural Monument status, and direct links to the Czech National Heritage Institute (*NPÚ Památkový katalog*).
    - **16,000+ buildings linked to Wikipedia & Wikimedia Commons**, relaying on-demand article summaries (English preferred, Czech fallback) and credited Commons photos via `/city/wiki/`.
    - **IPR Praha Heritage Building Age Survey (`ppr_stari_budov_body`):** 3,874 architecturally researched historic centre buildings (Old Town, New Town, Malá Strana, Hradčany) with exact dating, architects, and architectural styles (Romanesque through Contemporary).
  - **Prague Through the Centuries (`web/public/city/years/`, `T` → *The city in a year*):** Per-vertex construction years baked across near (`b`), mid (`m`), and far (`l`) 3D tiles so dragging the `1790–2026` slider (or clicking **Play from 1790**) grows Prague's buildings in their year of construction while automatically matching the historical map or orthophoto underneath.
  - **Under-the-City Overlays (`web/public/city/o/`, toggleable in `L` → *Under the city*):**
    - **Vltava & Berounka Flood Lines:** Official IPR Praha `Q20` (20-year), `Q100` (100-year with PPO barriers), and `Q2002` (August 2002 flood extent) outlines.
    - **Flood Protection Barriers (`PPO`):** 171 line runs of Prague's permanent and mobile flood walls along the Vltava.
    - **Road & Rail Tunnels:** 99 road tunnel runs (Blanka Tunnel Complex — Brusnický, Dejvický, Bubenečský — plus Strahov, Mrázovka, Zlíchov, Letná, Těšnov, Lochkov, Cholupice) and 660 underground Metro A/B/C & railway tunnel runs from OpenStreetMap.
- **Camera & Navigation:**
  - **Walking routes:** “Show where I am” (browser geolocation, asked for only on that click) and “Walk here” on any place, building, station or event card. The route is drawn over the city and the walk is guided turn by turn (EN / CS), with re-routing when you stray and the camera walking with you. Routes come from an OSRM server via `/api/route` (FOSSGIS by default, `ROUTER_URL` for your own). See [ADR-005](adr/005-walking-routes-and-geolocation.md).
  - Metric units (`°C`, `km/h`, `m`, 24-hour clock) and `Europe/Prague` time zone.
  - Opening panorama over the Vltava, Charles Bridge, and Prague Castle, plus 11 saved camera views (Old Town, Prague Castle, Old Town Square, Wenceslas Square, Vyšehrad, Vinohrady & Žižkov, Karlín, Smíchov & Anděl, Letná & Holešovice, Václav Havel Airport, Whole city).
  - Water and square labels (`Vltava`, `Berounka`, `Botič`, and major Prague squares).
  - **Bilingual UI (English / Čeština):** Built-in Czech localization (`web/src/ui/i18n.ts`) translating the masthead (*Živá Praha*), live activity feed, all drawers (Search, Layers, Places, Time/History, Sources, Settings, About), vehicle/station/building/Wikipedia cards, and Czech date/time formatting (`cs-CZ`), with a 1-click **`CS` / `EN`** button in the toolbar and a **Language / Jazyk** selector in Settings (`localStorage: lb.lang`, auto-detects `cs`/`sk` browser locales).
  - Keyboard shortcuts: `/` search, `L` layers, `P` places, `T` time & 48-hour playback, `U` underground view, `M` ambient mode, `H` hide UI, `?` about; double-click any moving vehicle to ride along.

### Live Public Transit & Micromobility
- **Live PID Fleet (Metro, Trams, Buses, Trolleybuses, S-Trains, Ferries):**
  - ~700–900 active vehicles at peak hours via Golemio GTFS-RT, snapped to baked PID route shapes.
  - Multi-car consists and distinct procedural 3D silhouettes: 5-car Metro A/B/C trains (`#00A562`, `#F8B322`, `#CF003D`), 2-car trams with roof pantographs (`#7A0603`), 4-car regional S-trains with electric locomotives (`#251E62`), compact buses/trolleybuses with visible wheels and scaled proportions (`#007DA8` / `#80166F`), and Vltava ferries (`#00B3CB`).
- **Metro & Rail Stations & Live Departure Boards:** 139 clickable Prague Metro (all 58 stations on lines A/B/C, including closed-for-reconstruction stations) and railway stations with exact platform coordinates, served lines, colours, wheelchair accessibility, map labels, and live on-demand **PID departure boards** (`/api/predictions` via Golemio `/v2/pid/departureboards`) showing upcoming Metro, tram, S-train, and bus departures with platforms and real-time delays (refreshed every 30 s).
- **Operational Service Alerts:** Live PID operational disruptions (delays, closures, detours) with affected lines and timeframes.
- **Bikeshare:** ~1,600 live **nextbike Praha** stations showing available bikes, free docks, capacity, and operational status.
- **P+R Parking, Bike Counters & Planned Works:**
  - **Live P+R & Municipal Parking (`prague-parking`):** Real-time free/occupied spot counts for Prague's P+R lots and garages (`P+R Opatov`, `P+R Kotlářka`, `Letná`, `P+R Skalka 2`, etc.) via Golemio Parking v3.
  - **Live Bicycle Counters (`prague-bike-counters`):** 40 Camea cycle-path counters across Prague reporting 1-hour & 24-hour cyclist volumes and street-level temperatures.
  - **Planned Street & Track Works (`pid-works`):** Active and upcoming Prague transit works and detours from ROPID / PID RSS (keyless).
- **Venues, Historic Gardens & Home Matches (`prague-venues`, `prague-sports`):**
  - 12 major Prague stadiums, concert halls, theatres & museums (O2 arena, epet ARENA, Fortuna Arena, Národní divadlo, Rudolfinum, Obecní dům, Forum Karlín, etc.) plus historic Prague gardens from Golemio `/v2/gardens`.
  - Live and upcoming Prague home football matches (Sparta, Slavia, Bohemians, Dukla) across Czech First League & UEFA competitions via ESPN public scoreboards (keyless), linked to their stadiums.

### Live Weather, River Hydrology & Air Quality
- **Observed Weather (`LKPR` + Open-Meteo):** Real METAR observations from Václav Havel Airport Prague (temperature, dew point, humidity, wind, gusts, pressure, visibility, cloud base) blended with Open-Meteo for upper cloud layers, precipitation rate, and snow depth. Dynamically drives sky colour, sun/moon lighting, clouds, rain, snow, fog, and night street lighting. Also renders `LKPR` as a clickable weather station sensor.
- **Forecast & Weather History:** 48-hour hourly forecast and 10-day historical precipitation/snow summary.
- **Live Precipitation Radar (`radar`):** Keyless RainViewer / ČHMÚ CZRAD & OPERA composite radar (`512×512` transparent RGBA PNG, 13 frames over the last 2 hours) draped over Prague in 3D via `L` → *Harbor & sky* → *Precipitation radar*.
- **Severe Weather & Flood Warnings:** Official ČHMÚ SIVS CAP 1.2 alerts filtered to `Hlavní město Praha` (`CZ01100`).
- **Vltava & Tributary River Gauges:** 18 live ČHMÚ hydrological gauges across Prague (Vltava at Zbraslav & Praha-Chuchle, Berounka at Radotín, Botič, Rokytka, Dalejský potok, etc.) reporting 10-minute water level (cm), discharge (m³/s), water temperature (°C), 3-hour trend, and automatic flood events when 1st/2nd/3rd degree flood thresholds (`SPA1–SPA3`) are exceeded.
- **Air Quality & UV:** City-wide European AQI, PM2.5, PM10, O₃, NO₂, and UV index from Open-Meteo CAMS, enriched with **14 live Prague monitoring stations** (Golemio / ČHMÚ) showing hourly pollutant readings and Czech air quality index categories (`1A`–`3B`).

### Worldwide Engine Feeds & Simulation
- **Aviation:** Live ADS-B aircraft within 40 nm of `LKPR`, accurate runway elevation (`groundM: 380`, `geoidM: 44`), runway use inference (`06/24`, `12/30`), and privacy filtering (military, police, medical, LADD/PIA excluded).
- **Sky & Space:** Real-time solar/lunar ephemeris, planets, overhead satellites (CelesTrak SGP4), ISS/Tiangong/Hubble passes, and NASA JPL asteroid close approaches.
- **Earth & Nature:** Regional and major global earthquakes (USGS) and recent 48-hour wildlife observations (iNaturalist).
- **Vessels:** AIS river vessels via Open Waters AIS (when broadcasting inside Prague bounds).
- **Simulated Visual Context:** Procedural street-level car traffic (density shaped by time of day), procedural building windows, and stylized trees/street lamps.
- **Intelligence Rules (`cities/prague/rules.ts`):** Rule-based cross-source observations (no LLM) correlating ČHMÚ weather warnings/storms with PID disruptions, Vltava flood stages/rapid rises with ferry alerts, elevated PM10/PM2.5 with calm wind, Metro A/B/C disruptions, rare heavy aircraft & active runways/low visibility at `LKPR`, visible ISS passes under clear skies, regional earthquakes, and empty nextbike station clusters.
- **Loading Screen & Tests:** Custom Prague skyline SVG (`cities/prague/boot.svg` featuring Petřín Tower, Prague Castle & St. Vitus, Charles Bridge, Týn Church, and Žižkov Tower over the Vltava) plus 14 Prague-specific unit tests (`cities/prague/tests/prague.test.ts`, 70 total passing tests) and auto-generated source report (`cities/prague/DATA_SOURCES.md`).
- **History & Playback:** Server records compressed 15-second snapshots into SQLite (`data/living.db`) for up to 48 hours of time playback and 30 days of event history.

---

## 2. Data Sources

### Prague-Specific Live & Static Feeds (`cities/prague/`)

| ID | Description | Provider | Endpoint | Auth | Poll Interval | License |
|---|---|---|---|---|---|---|
| `pid-vehicles` | Live Metro, tram, bus, trolleybus, S-train, and ferry positions | Operator ICT (Golemio) & ROPID | `https://api.golemio.cz/v2/vehiclepositions/gtfsrt/vehicle_positions.pb`<br>`https://data.pid.cz/PID_GTFS.zip` | Free key (`GOLEMIO_API_KEY`) | 20 s (GTFS daily) | CC BY 4.0 |
| `pid-alerts` | Live operational transit disruptions & delays | ROPID / PID | `https://pid.cz/feed/rss-mimoradnosti` | None | 3 min | CC BY 4.0 |
| `pid-stations` | All 58 Metro (A/B/C) & 81 railway stations | ROPID / PID | `https://data.pid.cz/stops/json/stops.json` | None | 6 h | CC BY 4.0 |
| `pid-departures` | Live station departure boards (`/api/predictions`) | Operator ICT (Golemio) & ROPID | `https://api.golemio.cz/v2/pid/departureboards` | Free key (`GOLEMIO_API_KEY`) | On-demand (25 s cache) | CC BY 4.0 |
| `nextbike` | ~1,600 nextbike Praha bikeshare stations (GBFS v2) | nextbike Czech Republic | `https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_tg/cs/station_status.json` | None | 60 s | Open GBFS feed |
| `weather-now` | Observed airport METAR (`LKPR`) + Open-Meteo current model | AviationWeather.gov & Open-Meteo | `https://aviationweather.gov/api/data/metar?ids=LKPR&format=json`<br>`https://api.open-meteo.com/v1/forecast` | None | 5 min | Public domain / CC BY 4.0 |
| `weather-forecast` | 48-hour hourly forecast & 10-day precipitation/snow history | Open-Meteo | `https://api.open-meteo.com/v1/forecast` | None | 30 min | CC BY 4.0 |
| `radar` | Live precipitation radar mosaic draped in 3D | RainViewer / ČHMÚ CZRAD & OPERA | `https://api.rainviewer.com/public/weather-maps.json` | None | 5 min | Free public API |
| `air-quality` | City CAMS AQI/UV + 14 observed Prague air stations | Open-Meteo CAMS & Golemio / ČHMÚ | `https://air-quality-api.open-meteo.com/v1/air-quality`<br>`https://api.golemio.cz/v2/airqualitystations` | Optional (`GOLEMIO_API_KEY`) | 20 min | CC BY 4.0 |
| `chmi-alerts` | Official SIVS CAP 1.2 weather & flood warnings for Prague | ČHMÚ | `https://opendata.chmi.cz/meteorology/weather/alerts/cap/` | None | 10 min | CC BY 4.0 |
| `chmi-vltava` | 18 river gauges (Vltava, Berounka, Botič, Rokytka) + flood stages | ČHMÚ | `https://opendata.chmi.cz/hydrology/now/data/`<br>`https://opendata.chmi.cz/hydrology/now/metadata/meta1.json` | None | 10 min | CC BY 4.0 |
| `prague-parking` | Live Prague P+R & municipal parking occupancy | Golemio & TSK Praha | `https://api.golemio.cz/v3/parking-measurements` | Free key (`GOLEMIO_API_KEY`) | 2 min | CC BY 4.0 |
| `prague-bike-counters` | 40 live bicycle counters (1 h / 24 h) & street temps | Golemio & TSK Praha (Camea) | `https://api.golemio.cz/v2/bicyclecounters/detections` | Free key (`GOLEMIO_API_KEY`) | 5 min | CC BY 4.0 |
| `pid-works` | Planned Prague track works, closures & detours | ROPID / PID | `https://pid.cz/feed/rss-vyluky` | None | 15 min | CC BY 4.0 |
| `prague-venues` | 12 major Prague venues + historic city gardens | Curated & Golemio / Praha.eu | `https://api.golemio.cz/v2/gardens` | Optional (`GOLEMIO_API_KEY`) | 12 h | CC BY 4.0 |
| `prague-sports` | Prague home football matches (Czech First League & UEFA) | ESPN public scoreboards | `https://site.api.espn.com/apis/site/v2/sports/soccer/cze.1/scoreboard` | None | 10 min | Public scoreboard feed |

### Baked Map & Geodata Sources (Build-Time Only)

| Source | Provider | Endpoint / Dataset | Purpose | License |
|---|---|---|---|---|
| Official 3D Buildings of Prague (`budovy_ipr_4326`) | IPR Praha / Geoportál Praha | `https://tiles.arcgis.com/tiles/gq83QRPZyW6Vjlnn/arcgis/rest/services/budovy_ipr_4326/SceneServer/layers/0` | 223,730 official 3D building meshes (Draco I3S 1.7) across municipal Prague | CC BY 4.0 |
| OSM Středočeský kraj (with Prague) | OpenStreetMap / Geofabrik | `https://download.geofabrik.de/europe/czech-republic/stredocesky/stredocesky-latest.osm.pbf` | Roads, bridges, rail, land use, waterways, POIs, street lamps, named buildings | ODbL 1.0 |
| Overture Maps Buildings & Water | Overture Maps Foundation | Public Overture release (`fetch_overture.py`) | Building footprints, heights, and water polygons | ODbL / CDLA |
| Elevation Grid (DTM) | AWS Terrain Tiles (Terrarium) | Zoom 13 Terrarium tiles (`fill_dtm.py`) | 10 m terrain elevation grid | Open / multiple public DEMs |
| PID Static GTFS | ROPID / PID | `https://data.pid.cz/PID_GTFS.zip` | Transit track/route shapes (`shapes.json`) | CC BY 4.0 |
| Historical Aerial Orthophotos (1938–2025) | IPR Praha / VGHMÚř Dobruška | `https://gp-dc.iprpraha.cz/arcgis/rest/services/ort/ort_hist_*/ImageServer` | 17 historical aerial photo eras relayed via `/city/past/` (`past/maps.json`) | CC BY 4.0 / Archival |
| Historic Plans of Prague (1791–1944) | IPR Praha / Geoportál Praha | `https://gs-pub.praha.eu/imgs/rest/services/arch/plan_*/ImageServer` | 9 georeferenced historic atlases relayed as transparent PNG32 (`past/maps.json`) | CC BY 4.0 |
| Prague Building Cards & Wikipedia | Wikidata, Wikipedia, Wikimedia Commons & OSM/RÚIAN | `https://query.wikidata.org/sparql`<br>`https://en.wikipedia.org/api/rest_v1/page/summary/`<br>`https://cs.wikipedia.org/api/rest_v1/page/summary/` | 265k+ building addresses/facts, 4.3k+ heritage/architect records, 16k+ Wikipedia/Commons links (`r/*.json.gz`, `/city/wiki/`) | CC0 / CC BY-SA 4.0 / ODbL |
| Vltava Flood Zones & PPO Barriers | IPR Praha / Geoportál Praha | `https://gp-dc.iprpraha.cz/arcgis/rest/services/app_limity_v2/zaplavova_uzemi/MapServer` | Official `Q20`, `Q100`, `Q2002` flood lines & PPO flood barriers (`o/*.json.gz`) | CC BY 4.0 |
| Prague Heritage Building Age Survey (`Stáří budov PPR`) | IPR Praha / Geoportál Praha | `https://gp-dc.iprpraha.cz/arcgis/rest/services/app_ppr/ppr_stari_budov_body/MapServer/1` | 3,874 researched historic centre building ages, styles & architects (`r/*.json.gz`, `years/`) | CC BY 4.0 |

### Built-In Worldwide Engine Feeds (`server/src/adapters/`)

| ID | Description | Provider | Auth | Poll / Update | License |
|---|---|---|---|---|---|
| `aircraft` | Live ADS-B aircraft around `LKPR` (40 nm radius) | adsb.fi (fallback: adsb.lol) | None (optional `ADSB_LOL_API_KEY`) | Continuous | Non-commercial (`adsb.fi`) / ODbL (`adsb.lol`) |
| `openwaters` | AIS vessels inside city bounds | Open Waters AIS | None (optional `OPENWATERS_TOKEN`) | 20 s | Free personal use / ODbL |
| `celestrak` | Overhead satellites & ISS/Tiangong/Hubble passes | CelesTrak + local SGP4 | None | 30 s (elements 6 h) | Free with attribution |
| `astronomy` | Sun, Moon, planets, meteor showers, eclipses | Local computation (Meeus / IMO) | None | 2 min | Built-in |
| `jpl-close-approaches` | Near-Earth asteroid close approaches | NASA JPL CNEOS | None | Daily | Public domain |
| `usgs-earthquakes` | Earthquakes within 400 km + significant global | USGS | None | Minutes | Public domain |
| `inaturalist` | Recent wildlife sightings (48 h, privacy-rounded) | iNaturalist | None | Periodic | Per observation (mostly CC BY-NC) |
| `ebird` / `aisstream` / `aishub` | Optional dormant feeds (birds & extra AIS) | Cornell Lab / AIS networks | Key required | Dormant by default | Provider terms |

---

## 3. Running, Testing & Configuration

### Environment Variables (`.env`)
```env
CITY=prague
GOLEMIO_API_KEY=<free token from https://api.golemio.cz/api-keys>
```
Without `GOLEMIO_API_KEY`, the app still runs with all keyless feeds (3D city, aircraft, weather, forecasts, ČHMÚ alerts, Vltava gauges, Nextbike, PID alerts, Metro/rail stations, CAMS air quality, sky, earthquakes, wildlife); `pid-vehicles` stays dormant and `air-quality` uses CAMS model values only.

### Useful Commands
```sh
npm run dev                                        # Dev server with hot reload (http://localhost:5173)
npm run build && npm start                         # Production build & server (http://localhost:8787)
npm run typecheck                                  # TypeScript verification
npm test                                           # Run Vitest suite (engine + Prague config & tiles)
npm run probe -- '^(nextbike|pid-|weather-|air-quality|chmi-)' 30   # Live-test Prague adapters
```

---

## 4. Not Yet Implemented (Planned)

See [PRAGUE_PLAN.md](PRAGUE_PLAN.md) for the roadmap:
- **Stage 4 (Optional media for deployment):** Social preview & fallback media (`cities/prague/static/media/social.jpg`, `poster.jpg`, `preview.mp4` via `tools/dev/`).

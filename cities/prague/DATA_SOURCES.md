# Data sources

Generated 2026-12-16 14:05 UTC by `npm run registry` from the registry files and a running server. Do not edit by hand; edit the registry.

**32 sources investigated.** 18 integrated with no credentials, 7 integrated but waiting for a key, 7 baked into the city, 0 verified but not integrated, 0 restricted by terms or access, 0 unavailable, 0 rejected. At generation time 21 adapters were healthy and 0 were failing.

Classes: *live*, *near-real-time*, *scheduled*, *historical*, *static*, *simulated*. "Age" is how old the newest observation was when we last heard from the source. Full fields (endpoints, limits, licenses, caveats) are in the registry files and in the app under data sources.

## Waiting for a key

| Source | What it adds | To activate |
|---|---|---|
| Prague P+R and municipal off-street parking occupancy | GeoJSON + JSON real-time occupancy | set GOLEMIO_API_KEY in .env |
| Prague live bicycle counters and street temperatures | GeoJSON + JSON time-series detections | set GOLEMIO_API_KEY in .env |
| PID live public transport vehicles (Metro, Tram, Bus, Rail, Ferry) | Golemio Vehicle Positions v2 GeoJSON (GTFS-RT fallback) + PID stops.json | set GOLEMIO_API_KEY in .env |
| PID live station departure boards (Metro, Tram, S-Train, Bus) | Golemio PID Departure Boards v2 JSON (on-demand via /api/predictions) | set GOLEMIO_API_KEY in .env |
| Birds | JSON | EBIRD_API_KEY |
| AIS Stream | AIS position and static messages over websocket | AISSTREAM_API_KEY (free at aisstream.io) |
| AISHub data exchange | Latest vessel positions JSON | AISHUB_USERNAME (run and share an AIS receiver) |

## Integrated (18)

| Source | Provider | Class | State | Age | Response | License | Known limitations |
|---|---|---|---|---|---|---|---|
| [Live aircraft positions (adsb.fi, fallback adsb.lol)](https://github.com/adsbfi/opendata) | adsb.fi / adsb.lol | live | ok | 0 s | 71 ms | adsb.fi: personal, non-commercial use, must cite and link a… | PIA, LADD, military, government, police, medical and unowned rotorcraft are withheld. Private aircraft carry a salted id and no registratio… |
| [Prague home football matches (Czech First League & UEFA)](https://site.api.espn.com/apis/site/v2/sports/soccer/cze.1/scoreboard) | ESPN public scoreboards | live | ok | – | 0.2-0.8 s HTTP | Public scoreboard feed | Empty list between matchdays or during winter/summer league breaks. |
| [Prague major stadiums, theatres, concert halls and historic gardens](https://api.golemio.cz/docs/public-openapi/) | Curated Prague venues & Golemio / Praha… | static | ok | 0 s | 0.3-1 s HTTP | CC BY 4.0 (Golemio & Praha.eu) | Historic gardens require optional GOLEMIO_API_KEY; major stadiums and halls work keyless. |
| [Earthquakes](https://earthquake.usgs.gov/fdsnws/event/1/) | USGS | live | ok | – | 217 ms | US Government work, public domain | Small events can appear hours later, after review. |
| [ČHMÚ river gauges (Vltava, Berounka, Botič, Rokytka)](https://opendata.chmi.cz/) | Czech Hydrometeorological Institute (ČH… | live | ok | 26 min | 0.5-2 s HTTP | CC BY 4.0 (ČHMÚ) | Not every small creek station reports discharge or water temperature. |
| [ČHMÚ SIVS weather and flood warnings (Prague)](https://opendata.chmi.cz/) | Czech Hydrometeorological Institute (ČH… | live | ok | – | 0.3-1.5 s HTTP | CC BY 4.0 (ČHMÚ) | Empty event list when no active warnings are issued for Prague. |
| [Prague 48-hour forecast and 10-day history](https://open-meteo.com/en/docs) | Open-Meteo | scheduled | ok | 0 s | 0.2-0.8 s HTTP | CC BY 4.0 (Open-Meteo) | Model forecast, not station observations. |
| [Prague air quality and UV (Open-Meteo CAMS + Golemio/ČHMÚ stations)](https://api.golemio.cz/docs/public-openapi/) | Open-Meteo CAMS & Operator ICT / Golemi… | near-real-time | ok | 56 min | 0.3-1 s HTTP | CC BY 4.0 (Open-Meteo, Golemio & ČHMÚ) | Individual station pins appear when GOLEMIO_API_KEY is set; city-wide CAMS AQI and UV work keyless. |
| [Prague current weather (LKPR METAR + Open-Meteo)](https://aviationweather.gov/data/api/) | AviationWeather.gov (LKPR) & Open-Meteo | live | ok | 31 min | 0.2-1 s HTTP | Public domain (METAR) & CC BY 4.0 (Open-Meteo) | Replaces the engine's model-only weather-now with observed airport conditions. |
| [Wildlife seen in the last 48 h](https://api.inaturalist.org/v2/docs/) | iNaturalist | near-real-time | ok | 30 min | 0.69 to 1.2 s | per observation, mostly CC BY-NC | People excluded by taxon. Positions rounded to 100 m, obscured ones to 0.1 degree and kept obscured. No observer names; photos only when CC… |
| [PID planned track works, street closures and detours](https://pid.cz/o-systemu/opendata/) | ROPID / Prague Integrated Transport (PI… | scheduled | ok | 3 d | 0.3-1 s HTTP | CC BY 4.0 / ROPID Open Data | Area-wide notices without stop coordinates; text is in Czech. |
| [Asteroid close approaches](https://ssd-api.jpl.nasa.gov/doc/cad.html) | NASA JPL CNEOS | scheduled | ok | 8 h | 0.36 to 0.64 s | US Government work, public domain | Sizes are a range inferred from brightness. |
| [Moon, planets, meteor showers, eclipses](https://www.imo.net/) | Computed (Meeus; JPL approximate elemen… | scheduled | ok | 0 s | – | own computation | Moon 0.02 degree, planets a few arcminutes; planet magnitudes rough. |
| [Satellites overhead and ISS/Tiangong/Hubble passes](https://celestrak.org/NORAD/documentation/gp-data-formats.php) | CelesTrak + local SGP4 | live | ok | 0 s | 0.46 to 3.8 s | free, credit CelesTrak (as commonly published by the provid… | Basis is estimated. Near-Earth orbits only. Elements refreshed every 6 h (limit 1 per 2 h). Reboosts shift passes by seconds to minutes unt… |
| [nextbike Praha bikeshare stations](https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_tg/gbfs.json) | nextbike Czech Republic | live | ok | 23 s | 101 ms | Open GBFS feed; attribution to nextbike | Stations with 0 bikes remain visible to show available docks. |
| [PID Metro and Rail stations](https://pid.cz/o-systemu/opendata/) | ROPID / Prague Integrated Transport (PI… | static | ok | 6 h | 0.5-2 s HTTP | CC BY 4.0 / ROPID Open Data | Street tram and bus stops are excluded to keep the station layer legible. |
| [PID operational service alerts and disruptions](https://pid.cz/o-systemu/opendata/) | ROPID / Prague Integrated Transport (PI… | live | ok | 32 min | 295 ms | CC BY 4.0 / ROPID Open Data | Area-wide notices without stop coordinates; text is in Czech. |
| [Open Waters AIS](https://openwaters.io/api/ais/) | Open Waters | live | ok | 9 s | 103 ms | Free personal use, beta, no SLA. Volunteer-receiver data CC… | Depends on volunteer receivers near the harbor; one station supplies most positions. Aids to navigation and base stations are dropped. Boat… |

## Baked into the city (7)

| Source | Provider | License | Result | Limitations |
|---|---|---|---|---|
| [Georeferenced Historic Plans of Prague (1791–1944)](https://dveprahy.cz/) | IPR Praha (Geoportál Praha) | CC BY 4.0 (IPR Praha) | 9 historic plans (Herget 1791, Jüttner 1816, Mayr 1869, 1884, 1889, 1909, 1920, 1938, 1944) indexed in past/maps.json with exact … | 18th and 19th century plans cover the historic city core only; transparent PNG32 blends seamlessly at plan edges. |
| [Historical Aerial Orthophotos of Prague (1938–2025)](https://dveprahy.cz/) | IPR Praha / VGHMÚř Dobruška | CC BY 4.0 (IPR Praha) / archival VGHMÚř Dobruška … | 17 aerial orthophoto eras (1938, 1945 Allied survey, 1953, 1966, 1975, 1988, 1996, 2002 flood, 2003–2025) indexed in past/maps.js… | Cold ImageServer instances can take 2–5 s on the first tile request; subsequent tiles return in ~100–400 ms and cache for 30 days. |
| [Official 3D building model of Prague (Budovy 3D hl. m. Prahy)](https://geoportalpraha.cz/cs/data/otevrena-data/seznam) | IPR Praha (Prague Institute of Planning… | CC BY 4.0 (data base © IPR Praha) | Baked 223,730 official 3D buildings (8.79M triangles) across 517 tiles, matched with OSM landmark names | Overture Maps and OpenStreetMap fill outer suburbs beyond municipal Prague. |
| [Prague Building Cards (OSM/RÚIAN Addresses, Czech Heritage & Wikipedia/Wikimedia)](https://www.wikidata.org/) | OpenStreetMap / RÚIAN, Wikidata, Wikipe… | CC0 (Wikidata), ODbL 1.0 (OSM), CC BY-SA 4.0 (Wik… | 265k+ buildings matched with OSM/RÚIAN addresses, uses, floors, years built, architects, styles, NPÚ Památkový katalog links, and… | English Wikipedia is preferred when available, with Czech Wikipedia as fallback for local landmarks. |
| [Prague Heritage Building Age Survey (Stáří budov PPR) & City-in-a-Year Layer](https://geoportalpraha.cz/cs/data/otevrena-data/seznam) | IPR Praha (Geoportál Praha), OpenStreet… | CC BY 4.0 (IPR Praha), ODbL 1.0 (OSM), CC0 (Wikid… | Baked per-vertex building ages across near/mid/far LOD tiles (years/meta.json, 1790–2026) powering the Time panel year slider | Buildings without a recorded construction year remain visible at all years. |
| [Vltava Flood Zones (Q20, Q100, Q2002) & Flood Protection Barriers (PPO)](https://geoportalpraha.cz/cs/data/otevrena-data/seznam) | IPR Praha (Geoportál Praha) | CC BY 4.0 (IPR Praha) | Baked Q20 (310 lines), Q100 (166 lines), Q2002 (113 lines), PPO flood barriers (171 lines), plus 99 road tunnel runs (Blanka/Stra… | Q100 and Q2002 reflect flood extents with Prague's post-2002 mobile/permanent PPO flood barriers. |
| [PID static GTFS route shapes (baked)](https://pid.cz/o-systemu/opendata/) | ROPID / Prague Integrated Transport (PI… | CC BY 4.0 / ROPID Open Data | Baked 88 rail/metro/tram routes and 387 bus routes into shapes.json | Re-bake to pick up major route geometry changes. |

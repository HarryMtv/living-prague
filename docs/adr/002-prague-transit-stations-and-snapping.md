# 002 — Prague Transit, Stations, Snapping & Departure Boards

- **Status:** Accepted
- **Date:** 2026-12-16
- **Files:**
  - `cities/prague/adapters/transit/pid-service.ts`
  - `cities/prague/adapters/transit/pid-vehicles.ts`
  - `cities/prague/adapters/transit/_predictions.ts`
  - `cities/prague/bake/shapes.py`
  - `web/src/live/world.ts`
  - `web/src/main.ts`

## Context & Decisions

### 1. Station IDs: Use `g.cis`, NEVER `g.node`
In PID `stops.json`, Metro + railway interchange pairs share the same tariff node `g.node` even though they are separate `stopGroups` at different coordinates. Keying entities on `g.node` caused 6 major Metro stations (*Hlavní nádraží*, *Náměstí Republiky*, *Hradčanská*, *Nádraží Holešovice*, *Kačerov*, *Nádraží Veleslavín*) and 4 rail stations to overwrite each other.
- **Decision:** Key stations on `pid-stations:${g.cis ?? g.uniqueName ?? g.node}` (`g.cis` is 100% unique across all 138 Prague metro/rail stopGroups) and pass `stopId: c<cis>` to `/api/predictions` (`cisIds=` on Golemio `/v2/pid/departureboards`).

### 2. Station Coordinates: Average Only Metro/Rail Platforms
`g.avgLat` / `g.avgLon` averages all bus and tram bays in a stop group, shifting Metro stations up to ~150–164 m toward bus terminals (e.g. *Anděl*, *Zličín*, *Černý Most*).
- **Decision:** Average only stops serving `type === 'metro'` (or `type === 'train'` for rail-only stations).

### 3. Temporarily Closed Metro Stations (`Flora`)
During long reconstructions, PID removes active `type: "metro"` lines from that station's `stops.json` entry (leaving only surface tram/bus stops).
- **Decision:** `pid-stations` checks whether `Flora` is present as a subway station and inserts a fallback station with `status: 'Closed for reconstruction'` until it automatically reappears in `stops.json`.

### 4. Medallion Visibility Priority & Map Labels
In `web/src/live/world.ts`, screen-space occlusion (`occ`) previously had no tie-breaker among `state === 0` marks, so dense `nextbike` docks, parking lots, bike counters, and venues near Metro entrances hid Metro icons. Furthermore, `layers.ts` had `far: 5.5` m/px for stations, hiding them at medium/overview zoom.
- **Decision:**
  - Add `pri` to `Mark` and sort `this.order` by `(b.state - a.state) || ((b.pri ?? 0) - (a.pri ?? 0))`.
  - Subway stations get `pri = 3`, `far = 18` m/px; rail stations get `pri = 2`, `far = 11` m/px; venues get `pri = 1`.
  - `web/src/main.ts` dynamically appends live Metro stations to cartographic `Labels` (`rank: 36`, `hi: 4.5`) deduplicated against existing district/square labels.

### 5. Vehicle Telemetry & Stop Snapping (`pid-vehicles.ts` & `shapes.py`)
DPP DORIS tram telemetry frequently reports `state_position === 'at_stop'` 20–130 m short of the actual platform. Also, single-branch GTFS shapes left side branches unmapped.
- **Decision:**
  - Poll Golemio `/v2/vehiclepositions?includeNotTracking=false&limit=3000` (12 s interval, GTFS-RT protobuf fallback).
  - Snap `at_stop` vehicles within 160 m to exact platform coordinates from `stops.json` (`snapAtStop()`).
  - Bake up to 4 full branches per direction in `cities/prague/bake/shapes.py` (455 rail/tram branches, 20 m tram resampling, underground Metro/rail tunnel points for X-ray mode).

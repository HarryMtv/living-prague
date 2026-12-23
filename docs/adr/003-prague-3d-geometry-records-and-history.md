# 003 — Prague 3D Tiles, Building Cards, Overlays & Historical Views

- **Status:** Accepted
- **Date:** 2026-12-16
- **Files:**
  - `cities/prague/bake/` (`pastmaps.py`, `fetch_wiki.py`, `records.py`, `overlays.py`, `years.ts`)
  - `server/src/main.ts`
  - `web/vite.config.ts`
  - `web/src/live/pastmaps.ts`
  - `web/src/ui/app.ts`, `web/src/ui/clock.ts`

## Context & Decisions

### 1. Official 3D Geometry + Outer Suburbs
Prague uses 223,730 official 3D building meshes from IPR Praha (`budovy_ipr_4326/SceneServer`, CC BY 4.0) with real pitched roofs, towers, spires, and domes across municipal Prague, seamlessly supplemented by Overture Maps + OSM outside city boundaries.

### 2. Historical Maps & Aerial Orthophotos (`past/maps.json`)
26 layers (9 historic plans 1791–1944 as PNG32 + 17 aerial orthophotos 1938–2025 as JPEG) are relayed from IPR Praha ImageServers via `/city/past/<id>/<z>/<x>/<y>` with 30-day HTTP caching.
- **Server relay (`server/src/main.ts`):** Supports Web Mercator `{bbox}` substitution (in addition to `{z}/{x}/{y}`) and uses `relay = new Gate(6, 64)` so parallel map tiles don't drop with 503.
- **Vite dev proxy (`web/vite.config.ts`):** Must proxy `/city/past`, `/city/tours`, and `/city/wiki` to `http://localhost:8787` (and NOT return a local static 404 for them), and serve `.json.gz` with `application/json` content-type.
- **Lit/fogged shader (`web/src/live/pastmaps.ts`):** Uses `ShaderMaterial` with `lit()` + `fog()` + night dimming (NOT unlit `MeshBasicMaterial`, which glowed neon white at night), `SEG = 10`, `+0.2 m` height lift, `polygonOffsetFactor: -0.5, polygonOffsetUnits: -2`, `renderOrder = 2` to prevent z-fighting and building clipping. Note: import `U as ENV_U` to avoid shadowing the local UV array `const U: number[] = []`.

### 3. Building Cards & Wikipedia (`r/*.json.gz`)
265k+ buildings combine OSM/RÚIAN addresses, NPÚ Památkový katalog links, IPR Praha heritage building ages (`ppr_stari_budov_body/MapServer/1`, 3,863 historic centre matches), and 19k+ Wikidata/Wikipedia/Commons entries.
- **Czech Wikipedia fallback (`server/src/main.ts`):** `/city/wiki/<QID>.json` supports an optional `cs:` title prefix in `r/wiki.json` so buildings without an English Wikipedia article fall back to Czech Wikipedia.
- **Tile-index ordering invariant (`cities/prague/bake/records.py`):** Building tiles must be loaded in numeric `(tx, ty)` order and each tile must record its explicit `(offset, count)` slice into the flat `RECS` array. Mixing lexicographic filename order (`sorted(glob.glob(...))`) when building `all_boxes`/`RECS` with numeric tuple order (`sorted(TILES.items())`) when writing `r/<tx>_<ty>.json.gz` shifts records across almost every tile (and cascades into `years.ts`). Always re-run `years.ts` whenever `r/*.json.gz` changes.

### 4. Under-the-City Baked Overlays (`o/*.json.gz`)
6 overlays baked from IPR Praha (`zaplavova_uzemi/MapServer`: `flood-q20`, `flood-q100`, `flood-2002`, `flood-barriers`) and OSM (`tunnels` — Blanka/Strahov/Mrázovka/etc., `rail-tunnels` — Metro A/B/C & rail).
- **UI gotcha (`web/src/ui/app.ts`):** Exclude `l.overlay` from `.ly.none` dimming in `renderLayers()`, because baked overlays have 0 live entities.

### 5. "Prague Through the Centuries" (`years/`) & Playback Stability
Per-vertex construction years (`1790–2026`) are baked across `b`/`m`/`l` LOD tiles.
- **Ground map toggle:** `Historical map on the ground` (`yearMap`) defaults to **`false`** so scrubbing/playing years grows 3D buildings cleanly without covering the city in orthophotos unless enabled.
- **Async race guard:** `pastReq` monotonic counter prevents slow historical-map lookups from overwriting newer years during `Play from 1790`.
- **Time drawer flicker fix:** `clock.onChange` only re-renders `renderTime()` when `isLive | preview | lightOffset == null` changes (not on every 250 ms playback tick), and `clock.ts` guards against seeking when recorded history is `< 30 s`.

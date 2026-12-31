# Design: Prague Noise Map, Land Price Map & Livability Index Heatmaps

- **Date:** 2026-12-31
- **Status:** Validated (Brainstorming complete; ready for implementation planning)
- **Related:** [ADR-008: Crime Safety Heatmap Layer](../adr/008-crime-safety-heatmap-layer.md)

---

## 1. Understanding Summary

- **What is being built:** Two new terrain-draped heatmap layers for Prague — **Noise Map** (day/night dB, airport noise zones, quiet areas) and **Land Price Map** (official IPR Praha building-plot prices in CZK/m²) — plus a combined **Livability Index** layer uniting Safety, Noise, and Land Prices into one interactive gradient.
- **Layer coexistence:** Mutually exclusive active heatmap on the map (only one of Safety, Noise, Land Prices, or Livability active at a time), sharing one top-left HUD bar (`#heatmapbar`).
- **Livability UX:** 3–4 preset profiles (*Balanced*, *Quiet & safe*, *Value for money*) plus expandable weight sliders for live tuning, and a unified inspection card on terrain click showing all three factors.
- **Audience & purpose:** Prague residents comparing neighborhoods to live in, newcomers, urbanists, and explorers wanting a fast visual overview of environmental quality and cost directly in 3D.
- **Key constraints:** Engine code (`web/`, `server/`, `shared/`) stays strictly city-agnostic; full EN/CS localization (`web/src/ui/i18n.ts`); strict adherence to ADR-008 rendering invariants (`renderOrder = 3`, Vltava water mask, night attenuation, `flipY = false`).
- **Explicit non-goals:** Real-time noise sensors, scraping commercial real-estate portals (e.g. Sreality), simultaneous blending of two separate heatmap gradients, or additional datasets (traffic crashes, urban heat islands, demographics) in this first iteration.

---

## 2. Assumptions & Non-Functional Requirements

- **Performance:** Zero network and GPU cost while no heatmap layer is active. Switching metrics, presets, or dragging Livability weight sliders re-rasterizes the `512×512 DataTexture` purely client-side with zero network calls (target: `< 16–30 ms` per update; `< 5 ms` for Livability weight blending).
- **Asset size & storage:** Each baked dataset is a compact static JSON (`~60–150 KB` raw) tracked in `cities/prague/static/city/<id>/data.json`, decoupled from the 200 MB 3D tile archive.
- **Data sources & coverage:** Official IPR Praha / Geoportál Praha open datasets baked via stdlib Python scripts in `cities/prague/bake/`. Areas outside municipal Prague (or parks/water without valuation) render transparently and display a clear "No data" status in the inspection card.
- **Reliability & privacy:** All data is aggregated/public (no PII). Missing or malformed `data.json` files fail silently (`unavailable = true`) without console errors so other cities remain unaffected.
- **Maintenance:** Noise (~5-year cycle) and land prices (annual cycle) are re-baked manually when IPR Praha publishes updates.

---

## 3. Decision Log

| # | Decision | Alternatives Considered | Rationale |
|---|---|---|---|
| 1 | **Shared 3D terrain-drape surface + independent per-layer JSONs** | Unified monolithic `atlas/data.json`; copy-pasting `CrimeHeatmap` 3 times | Keeps update cycles independent (monthly crime vs. yearly prices vs. 5-year noise), stays city-agnostic, and eliminates WebGL/shader/HUD duplication. |
| 2 | **200 m regular grid (dense arrays) for Noise & Land Prices** | Point list `[x, z, ...]` (as in `crime.py`); raw polygons | ~3× smaller JSON for continuous polygon datasets, $O(1)$ coordinate lookup for picking and Livability sampling, leaves `crime/data.json` 100% untouched. |
| 3 | **Embed RLE water mask per JSON** | Separate `/city/heatmaps/water.json` fetch | ~20 KB overhead keeps each layer self-contained with a single lazy fetch (YAGNI). |
| 4 | **Fixed dB thresholds for Noise (`45–75` day, `40–65` night)** | Percentile normalization | Ensures 65 dB always represents the same physical/WHO noise severity rather than shifting across subsets. |
| 5 | **Safety baseline in Livability = `perCapita` + `serious`** | `harm` or `raw` counts | Fairer comparison between dense residential districts and the tourist core. |
| 6 | **Dynamic weight renormalization for missing factors in Livability** | Masking out cells missing any factor | Allows suburban cells (e.g. with crime & noise but no land valuation) to still show a valid score, with transparent "No data" per factor in the card. |
| 7 | **Livability requires `>= 2` available base layers** | Show Livability even with 1 layer | A composite index with 1 input is redundant; silently hiding it keeps other cities clean. |
| 8 | **Preserve ADR-008 click priority (`en.mpp < 5` for buildings)** | Heatmap always intercepts terrain clicks | Keeps close-up building inspection working seamlessly while overview clicks inspect heatmap cells. |

---

## 4. Final Design

### 4.1 Architecture & Components

1. **Shared 3D Surface (`web/src/live/heatmap-surface.ts`)**
   - Owns a single lazily allocated `256×256` terrain-following mesh (`height(x, z) + 1.0 m`, `renderOrder = 3`, `depthWrite: false`, `polygonOffset`), one `ShaderMaterial` using `COMMON_FRAG` (`REFLCLIP`, `fog()`, `uNight`), one reusable `512×512 DataTexture` (`RGBAFormat`, `LinearFilter`, `NoColorSpace`, `flipY = false`), and one 48-segment terrain-following selection `LineLoop` (`renderOrder = 44`).
   - Rebuilds mesh vertices only when `bounds` change; re-uploads `DataTexture` in place on raster changes; releases all GPU resources in `dispose()`.

2. **Layer Registry & Coordinator (`web/src/live/layers.ts`, `web/src/live/heatmaps.ts`)**
   - Adds three off-by-default layers in `City life` next to `crime-heatmap`:
     - `noise-heatmap` (*Noise map*)
     - `price-heatmap` (*Land prices*)
     - `livability-heatmap` (*Livability index*)
   - `HeatmapManager` enforces mutual exclusion: turning on any heatmap turns off the others and calls `saveLayers()`.
   - Base layers (`crime`, `noise`, `prices`) lazily fetch `/city/<id>/data.json` once with `AbortController` and in-flight promise deduplication.
   - `livability` lazily fetches all base layers in parallel (`Promise.allSettled`) and requires no dedicated JSON file.

3. **Unified HUD (`web/src/ui/heatmapbar.ts`)**
   - Replaces `#crimebar` with `#heatmapbar` in the top-left slot (collapsed by default at `≤ 760 px`; hidden when any drawer, `.ambient`, `.bare`, or `body.walking` is active).
   - Renders the active layer's controls, color ramp legend, source/period caption, and disclaimer.

---

### 4.2 Data Formats & Bake Pipelines

1. **Noise Map (`cities/prague/bake/noise.py` → `cities/prague/static/city/noise/data.json`)**
   - **Verified live source:** `https://gp-dc.iprpraha.cz/arcgis/rest/services/app_limity_v2/hluk_ovzdusi/MapServer` — layers `14` (day 6:00–22:00), `15` (night 22:00–6:00), `5` (Ruzyně airport noise zones), `6` (quiet areas).
   - **Schema (`v: 1`):** `bounds`, `cols`, `rows`, `cellM: 200`, `source: "IPR Praha"`, `period`, `water` (RLE mask from `crime_water.json`), plus dense arrays:
     - `day`: band midpoint dB (`0` = no data, `45..80`),
     - `night`: band midpoint dB (`0`, `40..75`),
     - `flags`: bitmask (`1` = airport noise zone, `2` = quiet area).
   - **Size:** ~60–90 KB raw (~15 KB gzip).

2. **Land Price Map (`cities/prague/bake/prices.py` → `cities/prague/static/city/prices/data.json`)**
   - **Source:** Official IPR Praha *Cenová mapa stavebních pozemků*. Supports `--input <geojson|gpkg|zip>` (Geoportál Praha open-data export, mirroring `crime.py --csv`) and optional `--url` for ArcGIS REST.
   - **Schema (`v: 1`):** `bounds`, `cols`, `rows`, `cellM: 200`, `source: "IPR Praha"`, `year`, `currency: "CZK"`, `water`, dense array `price` (integer `CZK/m²`, `0` = unvalued/outside city), and precomputed `p05`, `p10`, `p50`, `p90`, `p98`.
   - **Size:** ~70–100 KB raw (~20 KB gzip).

3. **Serving & Caching**
   - `crime/data.json` remains unchanged.
   - `server/src/main.ts` and `web/vite.config.ts` serve `city/(crime|noise|prices)/data.json` with `Cache-Control: public, max-age=60, must-revalidate` and the existing `web/public/city` → `cities/<id>/static/city` / `dist/city` fallback.

---

### 4.3 Math, Livability & Color Ramps

All rasterization and picking math lives in pure, DOM/Three-free modules (`noise-math.ts`, `prices-math.ts`, `livability-math.ts`):

- **Noise (`noise-math.ts`):**
  - Modes: *Day (6–22)*, *Night (22–6)*, *Peak (day/night)* + optional toggles for *Airport noise zones* and *Quiet areas*.
  - Normalization: fixed WHO/EU bands (`45–75 dB` day, `40–65 dB` night); bilinear interpolation from the 200 m grid into `512×512` + water mask cutout.
  - Palette: calm teal (quiet) → yellow → orange → crimson (loud).
- **Land Prices (`prices-math.ts`):**
  - Metrics: *Price / m² (log scale)* (default) and *vs. city median (%)*.
  - Normalization: `log(price)` clamped to `p05..p98`.
  - Palette: cool blue-green (more affordable) → warm amber → rich terracotta-gold (premium).
- **Livability (`livability-math.ts`):**
  - Each available base layer is cached once as a `Float32Array(512×512)` positive comfort score in `[0..1]` (`NaN` where no data):
    - *Safety:* `1 - crimeNorm` (`perCapita`, `serious` preset),
    - *Quiet:* `1 - noiseNorm` (`0.5 * day + 0.5 * night`),
    - *Affordability:* `1 - priceNorm` (lower price → higher score).
  - Weighted mean across factors present at each pixel (renormalized by sum of present weights); slider re-blend takes ~2–4 ms.
  - Profiles: *Balanced* (`35/35/30`), *Quiet & safe* (`45/45/10`), *Value for money* (`25/25/50`), persisted in `localStorage` (`lb.livability.*`).
  - Palette: muted terracotta-red (lower) → warm amber → fresh emerald-teal (higher).

---

### 4.4 UX, Picking, Error Handling & Testing

- **Click inspection card:**
  - *Noise:* day/night dB, qualitative level, *Quiet area* / *Airport zone* badges.
  - *Prices:* `CZK/m²`, delta vs. city median (`±X%`), valuation year.
  - *Livability:* overall score (`0–100`) + 3-factor breakdown (honestly showing *No data* for uncovered factors).
- **Localization:** All new strings wired through `web/src/ui/i18n.ts` with natural Czech translations (avoiding homonym key collisions).
- **Error handling:** Strict `validNoiseData()` / `validPriceData()` validators; silent unavailability on 404/malformed payloads; `AbortController` + active-layer re-check after `await` to prevent ghost layers during rapid toggling.
- **Verification & tests:**
  - Unit tests in `tests/heatmaps.test.ts` (alongside existing `tests/crime.test.ts`) covering N/S orientation, dB thresholds, log price scaling, 2- and 3-layer Livability blending, and NaN/water safety.
  - Update `tests/rendering-invariants.test.ts` to assert invariants on `heatmap-surface.ts`.
  - Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run verify:scene` (day & night visual check).

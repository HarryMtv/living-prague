# 006 — Ground Tile Sections, Near `det` Raster Layer, 3D Traffic & Free Camera

- **Status:** Accepted
- **Date:** 2026-12-27
- **Files:**
  - `web/src/engine/tiles.ts`
  - `web/src/engine/det.worker.ts`
  - `web/src/engine/ground.ts`
  - `web/src/engine/buildings.ts`
  - `web/src/engine/camera.ts`
  - `web/src/live/traffic3d.ts`
  - `web/src/live/fleet.ts`
  - `web/src/live/world.ts`

## Context
Adding first-person (`Fly` / `Walk`) camera modes and street-level detail exposed several non-obvious properties of the baked tile format (`LBT2`), WebGL2 derivative precision at close range, and production server caching.

## Ground Tile (`g/*.bin.gz`) Section Map

Do **not** assume parks, grass, or urban landuse live in `bp` (base). In baked `g` tiles:

| Section | Arrays | Render Order | What It Actually Contains |
|---|---|---|---|
| **Base (`base`)** | `bp`, `ba`, `bi` | `0` | Only base terrain (`0 = land`) and coastal/river walls (`21 = seawall`). Coarse ~31 m DTM grid. |
| **Overlay (`overlay`)** | `op`, `oa`, `oi` | `1` | **All landuse & surface polygons and ribbons:** urban zones (`10–15`, `18–21`, `36`), **parks / woods / grass / pitches / cemeteries / playgrounds (`1–9`, `22–26`)**, parking / plazas / sidewalks / footpaths (`16`, `17`, `27`, `28`, `40`), roads (`29–34`, `39`), and rail/tramways (`35`, where `info == 1` is street tramway and `info == 0` is heavy rail). |
| **Water (`water`)** | `wp`, `wa`, `wi` | `4` | Inland water polygons (Vltava, canals, ponds) rendered with planar reflections & waves. |
| **Structures (`structure`)** | `sp`, `sa`, `si` | `6` | 3D bridges, viaducts, and elevated decks with side skirts. |

Other tile kinds in `web/public/city/`:
- `f/` — 4 km far ground (`bp`, `wp`, `op` masked by 16-bit `gmask` as 1 km `g` tiles load).
- `b/` — 1 km near full buildings (`p`, `a`, `i`, plus CPU-retained `info` array of per-building 3D AABBs `[x0, z1, x1, z0, y0, y1, nameIdx]` in quarter-metres and `names`).
- `m/` — 1 km mid-LOD buildings.
- `l/` — 4 km far skyline buildings (masked by `bmask`).
- `t/` — 1 km trees (`t`) and street lamps (`l`).

## Decisions & Gotchas

### 1. Near Raster `det` Layer (`web/src/engine/det.worker.ts`)
- For the 4 closest `g` tiles when zoomed in (`cp.y < 1100 || dist < 2800`), `det.worker.ts` rasterizes `bp` + **all** `op` layers (urban zones → parks/grass → plazas/sidewalks → roads → rails + lane/curb/rail details) onto an `OffscreenCanvas` (`2048×2048` on `high`, `1024×1024` on `medium`/`low`) plus an independent **3-channel RGB surface mask** (`1024×1024` on `high`, `512×512` on `medium`/`low`: `R = veg`, `G = pave`, `B = road/rail`).
- **Gotcha — independent RGB mask channels with `LinearMipmapLinearFilter`:** Never pack classes into a single 1-channel `RedFormat` texture with `NearestFilter` (which creates 2 m staircase artifacts along diagonal roads at night) or with `LinearFilter` (which creates false green halos between `0` land and `128` footpaths). Keeping `veg`, `pave`, and `road/rail` in separate RGB channels with `LinearMipmapLinearFilter` gives smooth anti-aliased edges and zero halos.
- **Gotcha — no `ctx.stroke()` on triangle meshes:** Calling `ctx.stroke()` on 20k+ triangles in `OffscreenCanvas` stalls the worker for seconds; use `ctx.fill()` only for polygon batches and `ctx.stroke()` only for road lane/curb/rail line arrays.
- **Gotcha — `groundMaterial('base')` instead of `.clone()`:** Never call `this.mats.base.clone()` for per-tile `det` materials — Three.js `cloneUniforms()` warns on render-target textures (`uShadowMap`, `uReflTex`) and detaches shared `U` uniform references. Construct a fresh `groundMaterial('base')` which shares `U` by reference and reuses the compiled shader program.

### 2. Building Facade Precision (`web/src/engine/buildings.ts`)
- Computing surface normals from `dFdx(vP)` loses float32 mantissa precision when `vP ≈ 500–700 m` and the camera is `< 10 m` from a wall, causing window hashes and tangents to speckle pixel-by-pixel.
- Always compute `vRel = w.xyz - cameraPosition` in `VERT` and derive `N = normalize(cross(dFdx(vRel), dFdy(vRel)))` and `px` from `vRel`.

### 3. 3D Street Traffic & Road-Corridor Collisions (`traffic3d.ts`, `tiles.ts`)
- `extractRoads()` extracts traffic-bearing road segments (`mat 30–32`, `info < 250`) from `s.op` + `s.sp` using a `k += 3` triangle step (not `k += 6`, because clipped road caps can have odd triangle counts).
- `Traffic3D` stitches segments into a directed lane graph using a tight continuation threshold (`1.35 m`) before falling back to `3.6 m` (for lane-count changes only), preventing cars from jumping sideways into parallel lanes.
- `collideWalk()` checks `onRoad(x, z, 2.4)` first and insets building AABBs (`t.info`, skipping complexes `> 85 m`) so rotated/L-shaped Prague building AABBs never create invisible walls on streets.

### 4. Free Camera, Keyboard Layout & Underground Metro
- `CameraRig` (`camera.ts`) and `App.key()` (`app.ts`) normalize physical `e.code` (`KeyW/A/S/D/F/G`, `Space`, `ShiftLeft/Right`) so movement works on Russian, Czech, and English keyboard layouts, and ignore only text inputs (not range sliders or checkboxes).
- Prague metro shapes (`L991`, `L992`, `L993` in `shapes.json.gz`) are baked at surface elevation with `u = 1`. `fleet.ts` lowers underground subway cars by `-8 m` and hides `ghost` underground cars in `Fly`/`Walk` unless X-ray (`U`) is enabled, while keeping them visible from `Orbit`.
- **Gotcha — trams (`lightrail`) must never enter `ghost` mode:** Legacy baked `shapes.json.gz` had `u = 1` on street tram stretches passing over Metro tunnels (e.g. Karlovo náměstí), turning trams solid red via `ghostMat`. Both `fleet.ts` (`t.kind !== 'lightrail'`) and `cities/prague/bake/shapes.py` (`underground_flags`) exclude `lightrail` from underground ghost rendering.
- **Production server HTML cache (`server/src/main.ts`):** `dist/index.html` is cached in memory (`indexHtml ??= ...`) on first request. Always restart `pnpm start` after `pnpm run build` so the new Vite asset hash is served.

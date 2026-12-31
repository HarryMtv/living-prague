# 007 — GLB Landmarks, Prague Facade Atlas (`uFacade`) & Building Grounding

- **Status:** Accepted
- **Date:** 2026-12-27
- **Files:**
  - `web/src/engine/landmarks.ts`
  - `web/src/engine/facade.ts`
  - `web/src/engine/buildings.ts`
  - `web/src/engine/tiles.ts`
  - `web/src/engine/tile.worker.ts`
  - `server/src/main.ts`
  - `web/public/city/landmarks/manifest.json`
  - `cities/prague/bake/build_sample_landmark.ts`

## Context
Baked Prague building tiles (`web/public/city/b/*.bin.gz`) already contain 223,730 official IPR Praha 3D buildings (`budovy_ipr_4326`, CC BY 4.0) with real pitched roofs and spires, but they are untextured single-material meshes:
1. Iconic Prague landmarks (St. Vitus Cathedral, Charles Bridge, National Theatre, Old Town Hall & Orloj, Dancing House, etc.) needed dedicated 3D models with real architectural geometry and per-landmark materials/textures, without rebaking the 4,708 city tiles.
2. Regular buildings used purely procedural window rectangles in `buildings.ts`, which lacked architectural variety and risked pixel aliasing at grazing angles.
3. On steep Prague hills (notably Prague Castle / Hradčany above `Jižní zahrady`), elevation mismatches and `min_height` offsets between IPR Praha 3D meshes and the AWS Terrarium DTM caused some large wings to float ~15–20 m above the courtyard or slope.

## Decisions

### 1. City-Agnostic `.glb` Landmark Streaming (`web/src/engine/landmarks.ts`)
- **Manifest-driven:** `City.init()` fetches `/city/landmarks/manifest.json` (optional; ignored for cities without custom GLBs). Each `LandmarkSpec` specifies `id`, `name`, `file`, position (`lat`/`lon` or exact `x`/`z`), optional `y` / `yOffset`, `rotY` (degrees), `scale`, `maxDist`, `hideNames` (regexes matching `head.names` in `b` tiles), and `hideBox` (`[halfW, halfD, maxH]`).
- **Custom engine shader wrapper (`wrapGlbMaterial`):** Because `Engine` uses **no Three.js lights** and renders in `LinearSRGBColorSpace` + `NoToneMapping`, every loaded GLTF `MeshStandardMaterial` is wrapped in a `ShaderMaterial` sharing `U` (`COMMON_VERT`/`COMMON_FRAG`). It supports `map`, `normalMap` (cotangent-frame TBN via `dFdx`/`dFdy`), `emissiveMap`, `vertexColors`, `roughness`, `metalness`, `alphaTest`, `REFLCLIP` (Vltava water reflections), winter snow dusting, `uXray`, and automatic nighttime glow for untextured `lamp` / `window` / `glass` materials.
- **Shadow pass compatibility (`glbDepthMaterial`):** Static city tiles use `pos4` in `depthMaterial`, whereas GLB meshes use standard `position`. Every GLB mesh sets `userData.depth = glbDepthMaterial` (with `polygonOffset`) and is pushed into `city.casters` when visible. `Landmarks.onChange` increments `city.built` so `Engine.shadow()` immediately refreshes the shadow map when a GLB loads or evicts.
- **OSM/IPR baked cutout (`cutoutTile`):** Before uploading `b` and `m` tiles to the GPU, `cutoutTile()` degenerates triangle indices (`0, 0, 0`) whose centroids fall inside either a matching named AABB (`hideNames`) or the rotated OBB (`hideBox` + `rotY`). This cleanly removes the underlying baked box without touching vertex buffers or `yr4`.
- **VRAM lifecycle (`evict`):** Distant GLB landmarks (`d > maxDist * 1.45` and unused for > 900 frames) are removed from the scene and all geometries, materials, and textures are disposed (`state` resets to `0`; re-entering range reloads from browser HTTP cache).
- **Current Prague catalog (`web/public/city/landmarks/manifest.json`):** 10 CC0 1.0 Public Domain models from `alexwohlbruck/landmarks` (St. Vitus Cathedral, Charles Bridge, Dancing House, Municipal House, National Theatre, Old Town Hall & Orloj, Petřín Tower, Powder Tower, Týn Church, Žižkov TV Tower), plus 1 procedural bundled model for **Vila Tomia Okamury / „Takešiho hrad“** (`cities/prague/bake/build_vila_okamury.ts` → `cities/prague/static/landmarks/prague-vila-tomia-okamury.glb`, copied on startup by `server/src/core/landmarks.ts` via `"local": true`), and the standalone sample GLB builder (`cities/prague/bake/build_sample_landmark.ts`).

### 2. Server MIME & CSP Requirements (`server/src/main.ts`)
- Added `.glb` (`model/gltf-binary`) and `.gltf` (`model/gltf+json`) to `MIME`, and short revalidation (`max-age=60, must-revalidate`) for `city/landmarks/manifest.json`.
- **Critical CSP invariant:** `GLTFLoader` decodes embedded PNG/WebP/JPEG textures inside `.glb` files via `fetch(blob:...)` → `createImageBitmap`. `CSP` **must** include `blob:` in `connect-src` (`connect-src 'self' blob: ...`), or embedded GLB textures silently fail to load.

### 3. Mipmapped Prague Facade Texture Atlas (`web/src/engine/facade.ts`, `buildings.ts`)
- Instead of noisy per-pixel procedural bricks/mullions, `getFacadeAtlas()` bakes a single shared **`1024×512` `CanvasTexture`** once at startup (4×2 grid of `256×256` bays with GPU mipmaps and `anisotropy = 8`) covering 8 Prague architectural styles: Old Town plaster, XIX-c. tenement, Baroque pediment, Neoclassical arch, Czech panelák, glass curtain wall, industrial loft, and civic palace.
- **Channel packing:** `R` = subtle wall/ornament shade, `G` = glass mask, `B` = light frame/trim/sill/lintel mask, `A` = window reveal AO.
- **Zero-seam mipmap sampling:** `buildings.ts` samples `uFacade` with `textureGrad(uFacade, uv, dFdx(vec2(fu, -fv)) * vec2(.25, .5), dFdy(vec2(fu, -fv)) * vec2(.25, .5))` using continuous `(fu, -fv)` derivatives so `fract()` tile boundaries never trigger coarse-mipmap seam lines.

### 4. Off-Thread Floating Building Grounding & Slope Skirts (`tile.worker.ts`, `buildings.ts`)
- **Off-thread grounding (`groundFloatingBuildings` in `tile.worker.ts`):** `City` posts `heightData` + terrain bounds to each tile worker once. On `b` and `m` tiles, the worker runs Union-Find connected components bottom-up: large unsupported wings (`span > 10 m`, `minY > avgGH + 4.5 m`) are dropped onto `avgGH - 1.5 m` (shifting both `y` and `vH`), while roofs, upper tiers, and interior roof chimneys/turrets inside a dropped footprint's AABB inherit the exact same `drop`.
- **Per-vertex slope skirt (`buildings.ts` `VERT` & `depthMaterial`):** Any foundation bottom vertex (`vH < 0.05`) samples `uHeight` in the vertex shader and extends downward to `min(w.y, gh - 2.5)` while decreasing `vH` by the same `drop`, keeping all upper stories and windows perfectly level on steep slopes.

## Gotchas & Operational Notes
- **glTF `baseColorFactor` color space & night lighting:** glTF 2.0 `baseColorFactor` values are linear (`0.06` for dark sandstone), while the engine's shaders (`buildings.ts`) operate in sRGB-like albedo space (`0.30..0.85`). Always call `baseCol.convertLinearToSRGB()` for untextured GLB materials in `wrapGlbMaterial()`, and rely on `lit()` for walls/roofs — **never** add flat emissive floodlight to walls, or monuments will glow unnaturally at night compared to neighboring buildings.
- **Cutout precision:** In `cutoutTile()`, apply `hideBox` only as a fallback when `!matchedNamed`, and keep `hideNames` AABB padding tight (`±0.5 m`) so adjacent Old Town buildings (like `Týnská škola`) are never clipped.
- **Adding a new `.glb` landmark:** Drop `<name>.glb` into `web/public/city/landmarks/` and add an entry to `web/public/city/landmarks/manifest.json` (no code changes needed). Note that Mapbox/Open Landmarks `bearing` is clockwise from North, so Three.js `rotY = -bearing`.
- **UV-less GLB models:** Models without `TEXCOORD_0` (e.g. Open Landmarks palette meshes) work cleanly because `GLB_VERT`/`GLB_FRAG` guard `vUv = uv` behind `#if defined(USE_MAP) || defined(USE_EMISSIVE_MAP) || defined(USE_NORMAL_MAP)`, and missing vertex normals are auto-computed via `computeVertexNormals()`.
- **Do not use `texture2D(uFacade, ...)` with `fract()` UVs** in `buildings.ts`; always keep `textureGrad` with continuous derivatives to avoid 1-px seams between window bays.
- **Visual verification:** After any shader or engine edit, run `pnpm test` (includes `tests/rendering-invariants.test.ts`) and `pnpm run verify:scene` (headless Chromium check across 4 Prague viewpoints with 0 WebGL2/GLSL/CSP/Worker errors), and inspect screenshots in both day and night lighting.
- **Restart `pnpm start` after `pnpm run build`** (`server/src/main.ts` caches `dist/index.html` and serves small files `< 400 KB` from its in-memory `BodyCache`).

# Architecture Decision Records (ADR)

This folder records non-obvious architectural decisions, engine constraints, data-source quirks, and operational gotchas for **Living Prague** (built on the Living Boston engine).

## Index

| ADR | Title | Key Topic |
|---|---|---|
| [001](001-sqlite-adapter-state-cache.md) | Slow-Adapter SQLite State Cache (`state:<id>`) | Why editing a slow adapter (`intervalMs >= 5 min`) requires clearing `kv` in `data/living.db` before restarting |
| [002](002-prague-transit-stations-and-snapping.md) | Prague Transit, Stations, Snapping & Departure Boards | `g.cis` vs `g.node` collisions, platform coordinates, `World` occlusion priority, `snapAtStop()`, multi-branch shapes, `/api/predictions` |
| [003](003-prague-3d-geometry-records-and-history.md) | Prague 3D Tiles, Building Cards, Overlays & History | IPR I3S 3D model, Wikipedia `cs:` fallback, `{bbox}` tile relay, Vite dev proxy, `pastmaps` shader, `years` playback guards |
| [004](004-ui-localization-ambient-and-rendering-gotchas.md) | UI Localization (`EN`/`CS`), Ambient Mode & Weather Radar | `i18n.ts` homonyms, `.ambient` CSS visibility & auto-ambient timer, RainViewer zoom-7 radar choice |
| [005](005-walking-routes-and-geolocation.md) | Walking Routes, Geolocation & Guidance | `/api/route` provider (OSRM now, own graph later), `permissions-policy: geolocation=(self)`, https-only geolocation, frame-time camera hand-over, `lb.nav.simulate()` |
| [006](006-ground-tile-sections-det-raster-and-free-camera.md) | Ground Tile Sections, Near `det` Raster, 3D Traffic & Free Camera | `bp` vs `op` material layout (parks/grass are in `op`), `det.worker.ts` + `NearestFilter` mask, `vRel` normal precision, `Traffic3D` lane stitching, `onRoad` collision clearance, underground metro `-8 m`, `index.html` server cache |
| [007](007-glb-landmarks-facade-atlas-and-building-grounding.md) | GLB Landmarks, Prague Facade Atlas & Building Grounding | `Landmarks` GLB loader + custom `U` shader wrapper, `cutoutTile` OBB/named cuts, `blob:` CSP for embedded textures, VRAM eviction, `uFacade` mipmapped atlas + `textureGrad`, `tile.worker.ts` `groundFloatingBuildings` + slope skirt |
| [008](008-crime-safety-heatmap-layer.md) | Crime Safety Heatmap Layer, ČSÚ SLDB 2021 Population Join & Static `/city/` Fallback | Terrain-draped heatmap mesh (`renderOrder = 3`, `COMMON_FRAG`), `flipY = false` 512×512 `DataTexture`, pure rasterizer (`log1p`/`p98`), lazy loading + silent 404, ČSÚ ArcGIS ZSJ/grid population join, tracked static `/city/` asset serving |
| [009](009-vite-plus-and-pnpm.md) | Vite+ Toolchain (`vite-plus@1.12.0`) and pnpm | Single root `vite.config.ts`, Node 22.22.1+, pnpm lockfile, `vp staged` pre-commit hook, five disabled Oxlint rules and toolchain pitfalls |
| [010](010-multi-heatmap-layers-and-livability.md) | Multi-Heatmap Layers (Noise, Land Prices, Livability) on One Shared Surface | Shared `HeatmapSurface` + `HeatmapManager` mutual exclusion, dense 200 m noise/price grids with water masks, livability comfort blending, `#heatmapbar`, stdlib bakers |

## When to Add a New ADR

Add a short numbered ADR (`00N-short-slug.md`) and list it above whenever you:
- hit a non-obvious engine/caching/rendering bug whose root cause took investigation;
- make a Prague-specific data or shader choice (e.g. choosing one public API or tile zoom over another);
- introduce a convention or invariant that future sessions must preserve.

### Template

```markdown
# NNN — Short Title

- **Status:** Accepted
- **Date:** YYYY-MM-DD
- **Files:** `path/to/file.ts`

## Context
What problem, constraint, or bug led to this decision?

## Decision
What we chose and why.

## Gotchas & Operational Notes
Anything a future agent or developer must remember when changing this area.
```

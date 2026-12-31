# AGENTS.md — Session Guide for Living Prague

Read this file at the start of every session before making changes.

## 1. Required Context to Check First

- [ARCHITECTURE.md](ARCHITECTURE.md) — core engine design (baked tiles, Three.js renderer, SSE server, adapters).
- [docs/adr/README.md](docs/adr/README.md) — **Architectural Decision Records & gotchas** (read the relevant ADR before editing adapters, transit, 3D tiles/history, or UI!).
- [docs/PRAGUE.md](docs/PRAGUE.md) — full catalog of implemented Prague features and data sources.

## 2. Project & Environment

- **Active city:** `CITY=prague` (default when unset, also configured in `.env` together with `GOLEMIO_API_KEY`). Keep engine code (`shared/`, `server/`, `web/`) city-agnostic.
- **Host OS:** Windows (`pwsh`) with WSL Ubuntu for Python bake scripts (venv at `/home/harry/.cache/living-world-venv`).
- **Toolchain:** Node 22.22.1+ and pnpm (pinned by `packageManager`); `vite-plus` (`vp`) runs build, dev, tests, lint, format, and the pre-commit hook. `pnpm install` runs `prepare` (`vp config --no-agent`) to install `.vite-hooks/pre-commit` (`vp staged`) into `.vite-hooks/_`.
- **Workspace layout:**
  - `shared/` — city config loader (`city.ts`), geo projection (`geo.ts`), data model (`model.ts`), units (`units.ts`).
  - `server/` — plain Node HTTP + SSE server, SQLite history/cache (`core/db.ts`, `core/runtime.ts`), worldwide adapters (`adapters/`).
  - `web/` — zero-framework TypeScript UI (`ui/app.ts`, `ui/i18n.ts`, `ui/clock.ts`, `style.css`), Three.js WebGL 2 engine (`engine/`), live client layers (`live/`).
  - `cities/prague/` — `city.json`, Prague adapters (`adapters/`), registry (`registry/`), intelligence rules (`rules.ts`), Python/TS bake pipeline (`bake/`), `boot.svg`, tests (`tests/prague.test.ts`).
  - `web/public/city/` — baked Prague binary tiles, `shapes.json.gz`, `past/maps.json`, `r/`, `o/`, `years/`.
  - `data/living.db` — runtime SQLite database (48 h replay frames, 30 d events, slow-adapter cache `kv`).

## 3. Essential Commands (PowerShell)

```powershell
# Format/lint/typecheck, Vitest suite, and production build
$env:CITY='prague'; pnpm run check
$env:CITY='prague'; pnpm run typecheck
$env:CITY='prague'; pnpm test
$env:CITY='prague'; pnpm run build

# Lint and format
$env:CITY='prague'; pnpm run lint
$env:CITY='prague'; pnpm run fmt
$env:CITY='prague'; pnpm run fmt:check

# Live-test one or more adapters (bypasses SQLite cache; no -- before arguments)
$env:CITY='prague'; pnpm run probe '^pid-stations$' 25

# Clear cached output of a slow adapter (intervalMs >= 5 min) in SQLite before restarting server
node -e "const D = require('better-sqlite3'); const db = new D('data/living.db'); console.log(db.prepare('DELETE FROM kv WHERE k = ?').run('state:<adapter-id>').changes); db.close();"

# Dev & production servers
pnpm run dev                  # Vite (http://localhost:5173) + API server (http://localhost:8787)
pnpm run build && pnpm start  # Production server on http://localhost:8787
```

The pre-commit hook installed by `pnpm install` runs `vp check --fix` on staged `.ts`/`.mjs`/`.css`/`.json` files. If it is missing in a worktree, run `pnpm install` there; do not bypass it with failing checks.

## 4. Critical Invariants & Gotchas

1. **Slow-adapter SQLite cache (see [ADR-001](docs/adr/001-sqlite-adapter-state-cache.md)):**
   Any adapter with `intervalMs >= 5 min` caches its last output in `data/living.db` (`kv` key `state:<id>`). Restarting the server reloads that cache and delays the next live poll until `intervalMs` expires! Whenever you modify a slow adapter (e.g. `pid-stations`, `prague-venues`, `air-quality`, `weather-forecast`), delete `state:<id>` from `data/living.db` so the next restart fetches fresh data.
2. **PID station IDs & Metro visibility (see [ADR-002](docs/adr/002-prague-transit-stations-and-snapping.md)):**
   Always key `pid-stations` on `g.cis` (never `g.node`, which collides between Metro and rail interchanges). Keep Metro `pri = 3` and `far = 18` in `web/src/live/world.ts` so `nextbike` / parkings / counters never occlude Metro stations.
3. **Vite dev proxy & `.json.gz` (see [ADR-003](docs/adr/003-prague-3d-geometry-records-and-history.md)):**
   `/city/past`, `/city/tours`, and `/city/wiki` are served dynamically by the Node server (`:8787`), not from `web/public/city/`. Keep their proxy rules in `vite.config.ts`.
4. **UI localization (`EN` / `CS`) (see [ADR-004](docs/adr/004-ui-localization-ambient-and-rendering-gotchas.md)):**
   Every new user-facing string in `web/src/ui/` must be wired through `web/src/ui/i18n.ts` with a natural Czech translation. Avoid reusing homonym dictionary keys (`Clear`, `Stop`, `Underground`) for different meanings.
5. **PowerShell quoting:**
   Avoid complex escaped quotes inside `node -e "..."` in PowerShell; use parameterized SQL (`?`) or write temporary scripts to the scratch folder.
6. **Verification before replying:**
   Always run `pnpm run check` (format, lint, types) and `pnpm test` (which includes `tests/rendering-invariants.test.ts`), plus `pnpm run build` for UI/engine edits or `pnpm run probe` for adapter edits. After shader or 3D engine changes, also restart `pnpm start` and run `pnpm run verify:scene` to verify 0 WebGL2/GLSL/CSP/Worker errors and visually inspect key viewpoints (both day and night when lighting is touched).
7. **Ground tile sections, near `det` raster, GLB landmarks & prod HTML cache (see [ADR-006](docs/adr/006-ground-tile-sections-det-raster-and-free-camera.md) & [ADR-007](docs/adr/007-glb-landmarks-facade-atlas-and-building-grounding.md)):**
   In `g/*.bin.gz`, `bp` only holds base terrain (`0`) and seawalls (`21`); **all parks, woods, grass, yards, plazas, sidewalks, roads, and rails live in `op`**. Keep the 3-channel RGB `uDetMask` (`R=veg, G=pave, B=road/rail`) with `LinearMipmapLinearFilter`, use `groundMaterial('base')` (not `.clone()`), keep `blob:` in `connect-src` CSP and `convertLinearToSRGB()` for untextured GLB `baseColorFactor`, never render `lightrail` trams in `ghost` mode, and remember `server/src/main.ts` caches `dist/index.html` in memory — restart `pnpm start` after every `pnpm run build`.
8. **Keep ADRs current:**
   Whenever you discover a new non-obvious architectural nuance, API quirk, or caching/rendering gotcha, document it in `docs/adr/` and add it to `docs/adr/README.md`.

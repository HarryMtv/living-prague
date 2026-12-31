# Design: Hide Unsupported Fork Layers in the Layers Panel

- **Date:** 2026-12-31
- **Status:** Validated (ready for implementation)
- **Scope:** `shared/city.ts`, `cities/prague/city.json`, `web/src/live/layers.ts`, `web/src/ui/app.ts`, `cities/prague/tests/prague.test.ts`

## 1. Understanding Summary

- **What is being built:** A city-configurable mechanism to hide unsupported layers inherited from the parent project (Living Boston) from the Layers drawer UI, while keeping their definitions, translations, and routing intact for future expansion.
- **Why it exists:** Living Prague currently renders 15 grayed-out layer toggles that have no Prague data adapters and cannot affect the map, adding visual noise to the Layers drawer.
- **Who it is for:** End users of Living Prague (cleaner UI) and developers who may add adapters for those layers later.
- **Key constraints:**
  - Engine code (`shared/`, `server/`, `web/`) must remain city-agnostic; Prague's hidden layer list lives in `cities/prague/city.json`.
  - A hidden layer must automatically reappear in the UI if a future adapter starts emitting live entities/events for it (`count > 0`), or when removed from `hiddenLayers` in `city.json`.
- **Explicit non-goals:**
  - Do not delete the 15 layers from `LAYERS`, `i18n.ts`, or `shared/model.ts`.
  - Do not rename or regroup existing layers.
  - Do not hide layers that have a Prague adapter even when they currently have 0 items (`ev`, `counters`, `sports`, `weatheralerts`, `wildlife`, `air-sensors`, `sea`, `transitalerts`) or layers that are simply off by default (`radar`).

## 2. Audit of Unsupported Layers in Living Prague

Verified against `cities/prague/adapters/`, `server/src/adapters/`, `cities/prague/rules.ts`, and `web/public/city/o/meta.json`:

| Group | Layer ID | Label | Reason |
|---|---|---|---|
| Under the city | `groundwater` | Groundwater wells | No `groundwater*` adapter |
| Harbor & sky | `marine` | Notices to mariners | No `marine`/`port-call`/`bridge` adapter |
| Harbor & sky | `cameras` | Public webcams | No `camera` adapter |
| Streets | `roads` | Closures & incidents | No `traffic`/`road-closure`/`snow-emergency`/`flight-delay` adapter (`pid-works` emits `construction`) |
| Streets | `speed` | Observed road speeds | No `roadsegment`/`sign` adapter |
| Streets | `crashes` | Past crashes | No `crash` adapter |
| City life | `stage` | Concerts, theater & film | No `concert`/`theater`/`film`/`fireworks`/`parade`/`festival` adapter |
| City life | `culture` | Museums, talks & campus | No `museum`/`lecture`/`university` adapter |
| City life | `community` | Neighborhood events & markets | No `community`/`market`/`demonstration`/`news`/`other` adapter |
| City life | `art` | Public art | No `art` adapter |
| City life | `311` | 311 requests | No `311` adapter |
| City life | `dev` | Development & permits | No `development`/`permit`/`business` adapter |
| City life | `meetings` | Public meetings | No `public-meeting` adapter |
| City life | `outages` | Outages & water mains | No `power-outage`/`water-main`/`internet-outage` adapter |
| City life | `safety` | Published safety reports | No `crime-report`/`fire-report` adapter (Prague uses `crime-heatmap`) |

Layers that appeared gray in the UI screenshot **but remain visible** because they work in Prague:
- `radar` (*Precipitation radar*) — active RainViewer layer, defaults to `on: false`.
- `ev` (*EV charging & parking*) — backed by `prague-parking` (requires `GOLEMIO_API_KEY`).
- `counters` (*Bike & traffic counters*) — backed by `prague-bike-counters` (requires `GOLEMIO_API_KEY`).
- `sports` (*Games & matches*) — backed by `prague-sports` (0 items between matchdays / winter break).

## 3. Assumptions & Non-Functional Requirements

- **UX edge cases:**
  - The `Clear / All` (`Vypnout vše / Vše`) button in the Layers drawer operates strictly on visible layers.
  - Empty groups (e.g. `Under the city` before `/city/o/meta.json` loads) are omitted rather than rendering an empty `<fieldset>`.
  - Existing `localStorage` (`lb.layers`) entries remain compatible without migration.
- **Performance:** O(N) filtering over ~35–40 layers inside `renderLayers()`, zero network overhead, no FPS impact.
- **Reliability & compatibility:** Omitting `hiddenLayers` in `city.json` defaults to showing all layers; auto-showing when `count > 0` protects against config drift when new adapters are added.
- **Maintenance:** Unit tests validate both `isLayerVisible` behavior and `city.json` ↔ `LAYERS` consistency.

## 4. Decision Log

| Decision | Alternatives Considered | Why Chosen |
|---|---|---|
| Hide only the 15 layers with no Prague adapter; keep adapter-backed layers visible when `count === 0` | Dynamically hide any layer with 0 items; hide layers requiring an unset API key | Users still see real capabilities (seasonal sports, weather alerts, parking/counters) instead of a shifting list |
| Configure `hiddenLayers?: string[]` in `city.json` + auto-show on `count > 0` | Adapter-declared `kinds` sent over SSE; collapsible `<details>` section in UI | Minimal complexity (YAGNI), preserves city-agnostic engine, no protocol changes, safe auto-show fallback |
| Scope `Clear / All` and empty-group hiding to visible layers only | Toggle entire `LAYERS` array | Prevents button state mismatch (`Clear` shown when all visible layers are off) and empty group headings |

## 5. Final Design

### 5.1 City Schema (`shared/city.ts`)

Add an optional field on `City`:

```ts
/** layer ids hidden in the Layers panel when they have no live data (retained in LAYERS for future adapters) */
hiddenLayers?: string[];
```

### 5.2 Prague Config (`cities/prague/city.json`)

```json
"hiddenLayers": [
  "groundwater",
  "marine",
  "cameras",
  "roads",
  "speed",
  "crashes",
  "stage",
  "culture",
  "community",
  "art",
  "311",
  "dev",
  "meetings",
  "outages",
  "safety"
]
```

### 5.3 Visibility Helper (`web/src/live/layers.ts`)

```ts
const HIDDEN = new Set(CITY.hiddenLayers ?? []);

export function isLayerVisible(l: Layer, count: number, hidden: ReadonlySet<string> = HIDDEN): boolean {
  return !hidden.has(l.id) || count > 0 || !!l.overlay;
}
```

### 5.4 Layers Drawer (`web/src/ui/app.ts`)

In `renderLayers()`:
1. Compute `cnt` from `this.live.entities` and `this.live.events` as before.
2. Compute `visible = LAYERS.filter((l) => isLayerVisible(l, cnt.get(l.id) ?? 0))`.
3. Derive `gs = [...new Set(visible.map((l) => l.group))]` so empty groups are automatically omitted.
4. Update the `Clear / All` button to check and toggle `l.on` only for `visible` layers.
5. Render each group's rows from `visible.filter((l) => l.group === g)`.

### 5.5 Testing Strategy

Add unit tests in `cities/prague/tests/prague.test.ts`:
- `isLayerVisible` unit tests: hidden with `count === 0` → `false`; hidden with `count > 0` → `true`; hidden overlay → `true`; non-hidden with `count === 0` → `true`.
- Prague config consistency test: every ID in `CITY.hiddenLayers` exists in `LAYERS`, has no duplicates, and does not include known active Prague layers (`rail`, `commuter`, `bus`, `air`, `sea`, `traffic`, `stations`, `transitalerts`, `buoys`, `sky`, `weatheralerts`, `clouds`, `radar`, `construction`, `bikes`, `ev`, `counters`, `sports`, `venues`, `crime-heatmap`, `wildlife`, `air-sensors`, `infra`).

Verification commands after implementation:
- `CITY=prague pnpm run check`
- `CITY=prague pnpm test`
- `CITY=prague pnpm run build`

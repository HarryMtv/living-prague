# 004 — UI Localization (`EN`/`CS`), Ambient Mode & Weather Radar

- **Status:** Accepted
- **Date:** 2026-12-16
- **Files:**
  - `web/src/ui/i18n.ts`
  - `web/src/ui/app.ts`
  - `web/src/ui/dom.ts`
  - `web/src/style.css`
  - `cities/prague/adapters/env/weather.ts`

## Context & Decisions

### 1. Bilingual UI (`en` / `cs`) Without Reload
- `web/src/ui/i18n.ts` holds the `CS` dictionary, `t()`, `getLang()`, `setLang()`, `onLang()`, `uiLocale()`, and Prague-aware helpers (`cityTitle()`, `searchHint()`, `aboutLead()`, etc.).
- Persisted in `localStorage` (`lb.lang`); auto-detects `cs`/`sk` browser language on first visit, otherwise defaults to `en` (preserving Boston compatibility).
- Switching via the toolbar `CS`/`EN` button or `Settings → Language / Jazyk` updates `document.documentElement.lang`, `document.title`, and re-renders masthead, status bar, feed, open drawer, and active card immediately without reload.
- **Homonym gotcha:** Never map ambiguous single English words to one Czech key in `CS`:
  - `'Clear'` = weather *Jasno* (Layers clear button uses explicit `'Vypnout vše'`).
  - `'Stop'` = transit noun *Zastávka* (year playback button uses explicit `'Zastavit'`).
  - `'Underground'` = vehicle position *V podzemí* (Layers/Controls toggle uses explicit `'Podzemí'`).
- **Node/Vitest safety:** All `localStorage`, `navigator`, and `document` accesses in `i18n.ts` are guarded so tests run cleanly in Node.

### 2. Ambient Mode Drawers & Auto-Ambient Timer
- **CSS bug fixed (`web/src/style.css`):** `.ambient` must hide `.rail`, `.feedbox`, `.status`, `.tbar` — NOT `.drawer` or `.panel`. Otherwise clicking rail buttons in ambient mode opens invisible, unclickable drawers. While `.drawer:not([hidden])` or `.panel:not([hidden])` is open, `.rail` stays visible and `.idle` auto-hide pauses.
- **Auto-ambient inactivity timer (`web/src/ui/app.ts`):** Configurable in Settings (`Off` / `1` / `3` / `5` / `15` min, stored in `lb.autoAmbient`). When triggered automatically (`setAmbient(true, true)`), it skips `requestFullscreen()` (avoiding browser gesture-policy errors), sets `.idle` immediately, and does not trigger if `document.hidden` or year playback is running.

### 3. Live Precipitation Radar (`radar`)
- `cities/prague/adapters/env/weather.ts` uses **RainViewer** (keyless, ČHMÚ CZRAD & OPERA mosaic), specifically **zoom 7 tile `(69, 43)`** (`512×512` clean transparent RGBA PNG covering all of Greater Prague, 13 frames).
- **Why not zoom 8 or direct ČHMÚ PNGs:** RainViewer returns a `"Zoom Level Not Supported"` image at zoom 8, and direct ČHMÚ radar PNGs include baked-in map borders and vertical cross-section sidebars that distort when draped over 3D terrain.

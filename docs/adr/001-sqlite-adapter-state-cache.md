# 001 — Slow-Adapter SQLite State Cache (`state:<id>`)

- **Status:** Accepted (engine behavior)
- **Date:** 2026-12-16
- **Files:** `server/src/core/runtime.ts`, `server/src/core/db.ts`, `server/src/main.ts`

## Context

To avoid blanking the map or hammering slow external APIs on server restart, `Runner` (`server/src/core/runtime.ts`) treats any polling adapter with `intervalMs >= 5 * 60e3` (5 minutes) as a **slow adapter** (`this.slow`).

On every successful poll of a slow adapter, `Runner` persists its full output (`ent`, `ev`, `env`, `at`, `newest`) into `data/living.db` in the `kv` table under key `state:<adapter-id>`.

On server startup, `Runner.restore()` reloads `state:<adapter-id>` into the in-memory `Store` and schedules the next live poll for:

```text
wait = max(0, lastSuccess + adapter.intervalMs - now)
```

For adapters with long intervals (e.g. `pid-stations` at 6 h, `prague-venues` at 12 h, `weather-forecast` at 30 min, `air-quality` at 20 min), **restarting the server does NOT re-run the adapter** — it restores the pre-edit cached output from `data/living.db` until the interval expires.

## Decision

Keep the engine's startup cache intact (it makes normal restarts instant and polite to upstream providers), and follow an explicit cache-invalidation procedure whenever modifying a slow adapter.

## Gotchas & Operational Notes

1. **After editing any adapter with `intervalMs >= 5 min`**, delete its cached state row from `data/living.db` before restarting the server:
   ```powershell
   node -e "const D = require('better-sqlite3'); const db = new D('data/living.db'); console.log(db.prepare('DELETE FROM kv WHERE k = ?').run('state:pid-stations').changes); db.close();"
   ```
   Replace `state:pid-stations` with `state:<adapter-id>` (or delete `LIKE 'state:%'` to force-refresh all slow adapters).
2. **`pnpm run probe` bypasses `data/living.db`** — so `probe` can show the new output while the running server still serves stale cached entities from SQLite. Always check `/api/sources` or `/api/near` on `localhost:8787` if live UI doesn't reflect an adapter change.
3. **City isolation guard:** `data/living.db` stores `kv('city') = CITY.id`. Starting the server with a different `CITY` against the same `DATA_DIR` intentionally exits with an error so cities never mix history.

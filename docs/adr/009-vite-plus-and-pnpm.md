# 009 — Vite+ Toolchain (`vite-plus@1.12.0`) and pnpm

- **Status:** Accepted
- **Date:** 2026-12-31
- **Files:** `vite.config.ts`, `package.json`, `pnpm-workspace.yaml`, `.vite-hooks/pre-commit`, `Dockerfile`, `.github/workflows/check.yml`, `.gitattributes`

## Context

The project used npm (`package-lock.json`), separate `web/vite.config.ts` and `vitest.config.ts` files, no linter or
formatter, and no pre-commit hook. We wanted one toolchain for development, build, tests, linting, formatting and git hooks,
consistent locally, in CI and in Docker.

## Decision

- **One tool, one config.** `vite-plus@^1.12.0` (the `vp` CLI) provides Vite 8 build/dev, Vitest 5 tests, Oxlint type-aware
  linting, Oxfmt formatting and `vp staged` hooks. A single root `vite.config.ts` holds the build, server, `city` plugin,
  `test`, `lint`, `fmt` and `staged` sections. `web/vite.config.ts` and `vitest.config.ts` are deleted; tests import
  `'vite-plus/test'` instead of `'vitest'`.
- **Node 22.22.1+.** `engines.node` is `^22.22.1 || ^24.11.0 || >=26.0.0`. Node 20 is no longer supported: `vite-plus` 1.x
  requires `^22.18.0 || ^24.11.0 || >=26.0.0`, `vp staged` requires 22.22.1+, and pnpm 11 crashes on Node 20.19.
- **pnpm everywhere.** `packageManager` pins `pnpm@11.29.1`; `pnpm-workspace.yaml` allows builds for `better-sqlite3` and
  `esbuild`. `package-lock.json` is replaced by `pnpm-lock.yaml`. `.gitattributes` sets `* text=auto eol=lf` because Oxfmt
  rejects CRLF and Windows is a supported host. Docker enables corepack and runs `pnpm install --frozen-lockfile`; CI uses
  `pnpm/action-setup` and the same frozen install.
- **Scripts.** `dev` and `dev:web` run `vp dev`; `build` runs `pnpm run typecheck && vp build`; `test` runs `vp test run`;
  `lint`, `fmt`, `fmt:check` and `check` wrap `vp lint`, `vp fmt`, `vp fmt --check` and `vp check`. `check` has type-aware
  linting, `typeCheck: true` and `denyWarnings: true`, so warnings fail it. `prepare` runs `vp config --no-agent` (it does not
  edit `AGENTS.md` and exits 0 without `.git` or without git installed).
- **Pre-commit hook.** `.vite-hooks/pre-commit` contains `vp staged`; the `staged` config runs `vp check --fix` on
  `*.{ts,mts,js,mjs,css,json}`. `pnpm install`'s `prepare` installs the dispatcher into `.vite-hooks/_` and sets
  `core.hooksPath`.
- **Formatting.** The whole TS/MJS/CSS/JSON codebase was formatted once in its own commit. Oxfmt ignores generated/static
  directories (`dist`, `web/public`, `data`, `.geo`, `private`, `web/static`, `cities/*/static`,
  `cities/*/registry/_status.json`) and `pnpm-lock.yaml`, plus `**/*.md`, `**/*.yml`, `**/*.yaml`, `**/*.html`; without the
  latter ignores it would rewrite Markdown, YAML and `web/index.html`.
- **Bake folders are outside lint, format and typecheck.** `cities/*/bake/**` contains the Python bake pipeline and four
  hand-written TypeScript bake helpers (`cities/boston/bake/years.ts`, `cities/prague/bake/years.ts`,
  `cities/prague/bake/build_sample_landmark.ts`, `cities/prague/bake/build_vila_okamury.ts`). They were already outside
  `tsconfig.json` before the migration (both `years.ts` files run as steps of `pnpm run bake`, the two `build_*.ts` by hand),
  so this migration excludes them from Oxfmt/Oxlint and leaves them untouched; code added there gets no `pnpm run check` coverage. Revisit that separately if bake scripts should
  share the app's toolchain.
- **Linting.** Oxlint's default correctness set runs with the `vite-plus/oxlint-plugin` rule
  `vite-plus/prefer-vite-plus-imports: error`; `tools/dev/**` turns off `no-eval` and `unicorn/no-thenable`. Five rules are
  intentionally off:
  - `typescript/no-base-to-string` and `typescript/restrict-template-expressions`: entity props are `Record<string, unknown>`
    by design, so the rules only make noise.
  - `typescript/no-meaningless-void-operator`, `unicorn/prefer-string-starts-ends-with` and `unicorn/no-useless-spread`:
    their autofixes can change behaviour or loop with another rule; fixing them by hand would edit business logic.
- **Inline suppressions with reasons.** Unused-looking private fields that are kept for side effects get a reasoned
  `oxlint-disable-next-line` comment (for example `modeTick` in `web/src/engine/engine.ts`), as do published constants and
  string-array sorts where the default behaviour is intended.

## Gotchas & Operational Notes

- **Lint autofixes can change behaviour.** Never blindly apply `vp lint --fix` to business logic. Without the copy
  `[...this.lines.children]` in `web/src/live/nav.ts`, the removal loop skips elements; `/^Green/.test(p.route)` tolerates
  `undefined`, while `startsWith` throws. The relevant rules are disabled in `vite.config.ts`.
- **Do not delete the "unused" `modeTick`** in `web/src/engine/engine.ts`: it registers a per-frame handler that fades between
  display modes. Its lint finding is suppressed; deleting it breaks the smooth mode transition.
- **Formatting can touch shader strings.** In the migration prototype the minified code matched for all TS/MJS files, but
  after formatter or engine changes run `pnpm run verify:scene` with tiles and check day/night screenshots.
- **The hook silently does nothing in a worktree where `pnpm install` was never run.** `.vite-hooks/_` is created only by the
  `prepare` script, so the commit succeeds and CI catches the failure. Run `pnpm install` in every worktree; if the hook
  misbehaves locally, `pnpm exec vp hooks disable` turns it off while CI remains the safeguard.
- **The hook can let through a file that needs a second formatting pass.** A later `pnpm run check` (CI) can then fail;
  running `pnpm run fmt` again fixes it.
- **Two `vp build` runs at once in one directory fail** with "Found another Vite build process". Run the per-city builds one
  after another. `pnpm run build` works while `pnpm run dev` is running.
- **No `--` before script arguments under pnpm.** pnpm passes `--` literally to the script, unlike npm, so use
  `pnpm run probe '^pid-stations$' 25` and `pnpm run new-city lisbon ...`.
- **`new-city` output is not Oxfmt-formatted.** Run `pnpm run fmt` after generating or editing `city.json`.
- **Tests load the `city` plugin too, and `closeBundle` fires when a dev or test server closes.** Keep the `isBuild` check in
  `vite.config.ts`; without it `pnpm test` copies the current city's static files into `dist/`.
- **`vitest.config.ts` must not return.** While it exists, the `test` section in `vite.config.ts` is ignored.
- **Windows is untested for the hook.** Run `pnpm install`, `pnpm run check` and a test commit first; CI remains authoritative.

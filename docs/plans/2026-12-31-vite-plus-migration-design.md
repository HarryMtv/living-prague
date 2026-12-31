# Design: Миграция на Vite+ (`vite-plus@1.12.0`), линтинг, форматирование и `pnpm`

- **Date:** 2026-12-31
- **Status:** Approved Design (ready for implementation planning)
- **Target Toolchain:** `vite-plus@^1.12.0` (`vp` CLI: Vite 8 / Rolldown, Vitest, Oxlint, Oxfmt, staged hooks) + `pnpm`

---

## 1. Understanding Summary

- **Что делаем:** переводим проект `living-prague` на последнюю версию **Vite+** (`vite-plus@1.12.0`), объединяя сборку (`dev`/`build`), тестирование (`test`), линтинг (`Oxlint`), форматирование (`Oxfmt`) и pre-commit хуки (`staged`) в едином корневом `vite.config.ts`, а также переводим весь проект (локально, CI, Docker) на **pnpm**.
- **Зачем:** заменить разрозненные инструменты (`vite`, `vitest`, отсутствие линтера/форматтера) на единый быстрый Rust-тулчейн с автоматическим контролем качества кода с первого дня.
- **Для кого:** для разработчиков и AI-агентов, работающих с репозиторием на macOS, Windows+WSL и в Linux CI/Docker.
- **Ключевые ограничения:**
  - Сохраняются привычные `package.json`-скрипты (`dev`, `dev:web`, `build`, `test`, `typecheck` + новые `lint`, `fmt`, `fmt:check`, `check`) как обёртки над `vp`.
  - Вся кодовая база форматируется через `vp fmt` и доводится до 0 ошибок `vp lint` / `vp check` сразу, чтобы CI был строгим и зелёным с первого дня.
  - Настраивается автоматический pre-commit хук через секцию `staged` в Vite+.
  - `pnpm` становится единственным пакетным менеджером (`pnpm-lock.yaml` обновляется, `package-lock.json` удаляется, `.github/workflows/check.yml` и `Dockerfile` переводятся на `pnpm`).
  - Полностью сохраняются все инварианты движка и Праги: выбор города через `CITY=<id>`, кастомный плагин `city` (инлайнинг `__CITY__`, подстановка `%CITY_*` в `index.html`, раздача gzip-тайлов `/city`, прокси `/api`, `/city/past`, `/city/tours`, `/city/wiki`), city-agnostic разделение.
- **Явные не-цели (Non-goals):**
  - Без изменений бизнес-логики, 3D-шейдеров, адаптеров данных, Python bake-скриптов и структуры `web/public/city`.
  - Сервер продолжает запускаться через `tsx` (не переводится на `vp pack`).
  - ESLint и Prettier не добавляются — используются только встроенные `Oxlint` и `Oxfmt`.

---

## 2. Non-Functional Requirements & Assumptions

- **Производительность:** `vp check` (Oxfmt + Oxlint + type-aware) выполняется за секунды; время `vp build` и `vp test` не деградирует.
- **Совместимость:** поддержка Node `20.19` и `22` (матрица CI), работа на macOS, Windows/WSL и Linux, мультигородская матрица `cities/*/city.json`.
- **Безопасность и воспроизводимость:** установка в CI и Docker только через `pnpm install --frozen-lockfile`; сохранение существующих CSP/заголовков и явного `allowBuilds` в `pnpm-workspace.yaml`.
- **Надёжность:** 0 регрессий в `typecheck`, `test` (включая `tests/rendering-invariants.test.ts`), `build`, Docker-образе и healthcheck.
- **Допущения:**
  - Локальная установка глобального `vp` не требуется — CLI поставляется как dev-зависимость `vite-plus` и вызывается через `pnpm` / `node_modules/.bin/vp`.
  - Линтинг и форматирование покрывают JS/TS/CSS/JSON исходного кода, исключая сгенерированные и тяжёлые директории (`dist/`, `web/public/`, `data/`, `.geo/`, `private/`, `cities/*/bake/`).
  - Совместимость `lint.options.typeCheck: true` в `vite-plus@1.12.0` с `typescript@^7.0.2` проверяется в ходе реализации; явный скрипт `typecheck` (`tsc --noEmit -p tsconfig.json`) сохраняется.

---

## 3. Decision Log

| # | Решение | Рассмотренные альтернативы | Почему выбрано |
|---|---|---|---|
| 1 | Полный перевод на `vite-plus@1.12.0` с сохранением `package.json`-скриптов как обёрток над `vp` и обновлением CI/Docker | (a) Только локально без CI/Docker; (b) Полный отказ от `package.json`-скриптов в пользу прямых вызовов `vp` | Обеспечивает консистентность локальной среды, CI и Docker, не ломая привычные команды и существующие скрипты |
| 2 | Сразу отформатировать всю кодовую базу (`vp fmt`) и исправить все ошибки линтинга | (a) Форматировать только новые/изменённые файлы; (b) Warnings без блокировки CI | Единый стиль по всему репозиторию и строгий зелёный `vp check` в CI с первого дня |
| 3 | Сбалансированный строгий профиль Oxlint (`recommended` + `typeAware` + `typeCheck`) | (a) Только базовый `recommended` без type-aware; (b) Максимальный `pedantic`/`perf` | Ловит реальные баги и проблемы с типами без шума от избыточных стилистических правил |
| 4 | Настроить pre-commit хук через Vite+ `staged` (`vp check --fix`) | Без git-хуков (только ручные проверки и CI) | Автоматически поддерживает формат и чистоту кода до попадания в коммит без Husky/lint-staged |
| 5 | Перевести проект на `pnpm` везде (локально, CI, Docker) и удалить `package-lock.json` | (a) Оставить `npm` основным; (b) Держать оба lock-файла | Один источник правды для зависимостей (`pnpm-lock.yaml`), быстрее установка и нативная интеграция с `pnpm-workspace.yaml` |
| 6 | Единый корневой `vite.config.ts` со статическим объектом `defineConfig({...})` (Подход A) | (a) Два конфига: корневой + `web/vite.config.ts` (Подход B); (b) Вынести `web` в отдельный workspace-пакет (Подход C) | Идиоматичный Vite+ («один конфиг на всё»), `vp dev`/`build`/`test`/`check` работают без `--config`, статический объект гарантирует чтение `lint`/`fmt`/`staged`, без лишней сложности монорепо |

---

## 4. Final Design

### 4.1. Зависимости и скрипты (`package.json` + `pnpm`)

- **Зависимости:**
  - Удалить `vite` и `vitest` из `devDependencies`.
  - Добавить `vite-plus: "^1.12.0"` в `devDependencies`.
  - Добавить `"packageManager": "pnpm@<version>"` в `package.json`.
  - Удалить `package-lock.json`; перегенерировать `pnpm-lock.yaml`.
  - В `pnpm-workspace.yaml` проверить и при необходимости дополнить `allowBuilds` (для `better-sqlite3`, `esbuild` и нативных модулей `vite-plus`).
- **Скрипты в `package.json`:**
  - `dev`: `concurrently -k -n server,web "tsx watch --clear-screen=false server/src/main.ts" "vp dev"`
  - `dev:server`: `tsx watch --clear-screen=false server/src/main.ts`
  - `dev:web`: `vp dev`
  - `build`: `pnpm run typecheck && vp build`
  - `start`: `NODE_ENV=production tsx server/src/main.ts`
  - `typecheck`: `tsc --noEmit -p tsconfig.json`
  - `test`: `vp test run`
  - `lint`: `vp lint`
  - `fmt`: `vp fmt`
  - `fmt:check`: `vp fmt --check`
  - `check`: `vp check`
  - `prepare`: безопасная настройка git-хуков Vite+ (`vp config` с пропуском, если нет `.git` или `CI=true`).
- **Тесты:** перевести импорты в тестовых файлах с `'vitest'` на `'vite-plus/test'`.

### 4.2. Единый корневой `vite.config.ts`

Удаляем `web/vite.config.ts` и `vitest.config.ts`, заменяем их одним корневым `vite.config.ts` (`import { defineConfig, type Plugin } from 'vite-plus'`):

- **Пути:**
  - `repo = fileURLToPath(new URL('.', import.meta.url))`
  - `webRoot = join(repo, 'web')`
  - `out = join(repo, 'dist')`
  - `root: webRoot`, `publicDir: join(webRoot, 'static')`, `build: { outDir: out, emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1200 }`
  - `server`: `{ port: 5173, host: true, proxy: { '/api': 'http://localhost:8787', '/city/past': 'http://localhost:8787', '/city/tours': 'http://localhost:8787', '/city/wiki': 'http://localhost:8787' } }`
- **Плагин `city`:**
  - Переносится без потери функциональности (инлайнинг `boot.svg`, schema.org JSON-LD, `%CITY_*`, middleware для gzip-тайлов `/city` и статики города, `closeBundle` копирование `cityStatic`).
  - В хуке `config(_, { mode })` возвращает:
    ```ts
    define: { __CITY__: mode === 'test' ? 'undefined' : JSON.stringify(CITY) }
    ```
    чтобы тесты по-прежнему читали `city.json` с диска через `shared/city.ts`.
- **Секция `test`:**
  ```ts
  test: {
    root: repo,
    include: ['tests/**/*.test.ts', `cities/${cityId()}/tests/**/*.test.ts`],
    testTimeout: 15000,
  }
  ```
- **Секция `lint` (Oxlint):**
  - `options: { typeAware: true, typeCheck: true }`
  - `ignorePatterns: ['dist/**', 'web/public/**', 'data/**', '.geo/**', 'private/**', 'cities/*/bake/**']`
  - Точечные правила (например, игнор неиспользуемых аргументов с префиксом `_`) без отключения критичных проверок.
- **Секция `fmt` (Oxfmt):**
  - `singleQuote: true`, `semi: true`, `printWidth: 120`, `trailingComma: 'all'`, `tabWidth: 2`
  - `ignorePatterns: ['dist/**', 'web/public/**', 'data/**', '.geo/**', 'private/**', 'cities/*/bake/**', 'web/static/**', 'cities/*/static/**', 'pnpm-lock.yaml']`
- **Секция `staged`:**
  ```ts
  staged: {
    '*.{ts,mts,js,mjs,css,json}': 'vp check --fix',
  }
  ```
- **`tsconfig.json`:** добавить `"vite.config.ts"` в `include`.

### 4.3. CI (GitHub Actions) и Docker

- **`.github/workflows/check.yml`:**
  - Добавить `pnpm/action-setup` перед `actions/setup-node`, переключить `cache: pnpm`.
  - Заменить `npm ci` → `pnpm install --frozen-lockfile`.
  - Добавить шаг `pnpm run check` (`vp check`), перевести остальные шаги на `pnpm run typecheck`, `pnpm test`, `pnpm run build`.
- **`Dockerfile`:**
  - В `build`-стейдже включить `corepack enable` (для `pnpm` из `packageManager`).
  - Копировать `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` (вместо `package-lock.json`).
  - Устанавливать зависимости через `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm install --frozen-lockfile`.
  - Скопировать `vite.config.ts` в `/app/` перед `pnpm run build`.
  - Заменить `npm prune --omit=dev` на `pnpm prune --prod`.

### 4.4. Граничные случаи и риски

1. **Конфликт `root: webRoot` и `test.root: repo`:** проверяется прогоном `CITY=prague pnpm test` (должны запускаться и `tests/**/*.test.ts`, и `cities/prague/tests/**/*.test.ts`, а `__CITY__` в тестах должен быть `undefined`).
2. **`typeCheck: true` с TypeScript 7.0.2:** проверяем работу `vp check` на текущем `tsconfig.json`; при несовместимости оставляем `typeAware: true` + `tsc --noEmit` в `typecheck` и CI.
3. **Нативные бинарники в `pnpm`:** проверить `allowBuilds` в `pnpm-workspace.yaml` для `better-sqlite3` и бинарников `vite-plus`.
4. **Git-хуки в CI/Docker:** `prepare` не должен падать без `.git` и не должен запускаться при `pnpm prune --prod`.
5. **Чистота diff:** массовое форматирование (`vp fmt`) и фиксы линтинга отделяем логически от миграции конфигов.

### 4.5. Верификация и документация

- Проверки:
  - `CITY=prague pnpm run check`
  - `CITY=prague pnpm run typecheck`
  - `CITY=prague pnpm test`
  - `CITY=prague pnpm run build` + проверка `dist/index.html` (нет `%CITY_*`, корректный `<title>`)
  - Проверка `vp dev` (прокси `/api`, `/city/past`, `/city/tours`, `/city/wiki` и gzip-тайлы `/city`)
  - Проверка pre-commit хука (`vp staged`)
- Документация:
  - Обновить команды (`npm` → `pnpm`, `web/vite.config.ts` → `vite.config.ts`, `lint`/`fmt`/`check`) в `AGENTS.md` и `CONTRIBUTING.md`.
  - Добавить ADR `docs/adr/009-vite-plus-and-pnpm.md` и внести его в `docs/adr/README.md`.

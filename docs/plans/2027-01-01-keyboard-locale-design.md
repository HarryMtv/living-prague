# Дизайн: Клавиатурная навигация и шорткаты в любой раскладке

## 1. Резюме понимания (Understanding Summary)

- **Что делаем:** Исправляем обработку клавиатурных событий в `web/src/engine/camera.ts` и `web/src/ui/app.ts`, чтобы управление камерой и все UI-шорткаты работали стабильно в любой раскладке клавиатуры (EN, RU, CS QWERTZ, AZERTY, Dvorak, греческая, иврит, арабская, CJK IME и др.).
- **Зачем:** Сейчас зум камеры (`-`/`=`) и большинство UI-шорткатов (`L`, `P`, `T`, `M`, `H`, `U`, `N`, `/`, `?`) зависят от `e.key` и перестают работать вне английской раскладки.
- **Для кого:** Пользователи Living Prague на macOS, Windows и Linux, работающие с нелатинскими или локальными латинскими раскладками.
- **Ключевые ограничения:**
  - Навигация камеры (`WASD`, `Q/E`, `R/V`, `C`, зум `-`/`=`, `Space`, `Shift`, стрелки, Numpad `+`/`-`) — всегда по физическому положению (`e.code`).
  - UI-шорткаты (`L`, `P`, `T`, `M`, `H`, `U`, `N`, `F`, `G`, `/`, `?`, `Esc`) — приоритет у символа (`e.key`), fallback на физический `e.code`.
  - Поддержка Numpad (`+`, `-`, `/`), игнорирование IME-композиции (`e.isComposing`), исправление опечатки `Q E, R F` → `Q E, R V` в справке Controls.
- **Явные non-goals:**
  - Не меняем набор самих горячих клавиш и не добавляем пользовательский ремаппинг.
  - Не используем экспериментальный `navigator.keyboard.getLayoutMap()` и не переписываем отображаемые подписи клавиш под раскладку.
  - Не меняем поведение ввода текста в `input`/`textarea` и навигации по списку поиска (`Enter`/`ArrowDown`).

## 2. Допущения и нефункциональные требования (Assumptions & NFRs)

- **Производительность:** Обработка `keydown`/`keyup` за O(1), без аллокаций в рендер-цикле.
- **Надёжность:** Залипание клавиш при смене раскладки или модификаторов исключено — `keyup` удаляет физический код из `this.keys` без фильтрации по модификаторам, `blur` очищает `this.keys`.
- **Совместимость:** Используем только стандартные поля `KeyboardEvent` (`code`, `key`, `shiftKey`, `ctrlKey`, `altKey`, `metaKey`, `isComposing`) для Chrome, Firefox и Safari.
- **Безопасность и приватность:** Изменения полностью клиентские, без новых разрешений и сетевых запросов.
- **Поддерживаемость:** Чистый модуль без зависимостей от DOM/Three.js, покрытый unit-тестами в Vitest.

## 3. Журнал решений (Decision Log)

| # | Решение | Рассмотренные альтернативы | Причина выбора |
|---|---|---|---|
| 1 | Исправить и навигацию камеры (включая зум), и все UI-шорткаты | Только камера; только UI-шорткаты | Обеспечивает целостный UX во всём приложении без «наполовину сломанной» клавиатуры в неанглийских раскладках |
| 2 | Камера — строго по `e.code`; UI-шорткаты — `e.key` с fallback на `e.code` | Всё строго по `e.code`; fallback только для нелатиницы | Сохраняет эргономику WASD/зума на любой раскладке, при этом уважает печатные буквы/символы на локальных латинских раскладках (CS, AZERTY) |
| 3 | Включить поддержку Numpad, защиту от IME (`isComposing`) и фикс `Q E, R V` в справке Controls | Не трогать тексты/справку; динамически локализовать подсказки клавиш | Минимальный полезный объём без расползания скоупа, попутно убирает фактическую ошибку в справке |
| 4 | Вынести логику в чистый модуль `web/src/keys.ts` (`cameraKey`, `uiShortcut`) | Локальные правки в `camera.ts`/`app.ts`; единый `KeyboardManager` | Единый источник правды и простая unit-тестируемость в Vitest без избыточной абстракции (YAGNI) |
| 5 | Ограничить `e.code` fallback для букв не-ASCII символами и пропустить `Slash` fallback при `e.key === '-' \| '_'` | Безусловный fallback на `e.code` | Исключает двойные срабатывания на Dvorak/AZERTY и предотвращает открытие поиска по клавише `-` в чешской раскладке QWERTZ |

## 4. Финальный дизайн

### Модуль `web/src/keys.ts`

Чистый модуль без зависимостей от DOM/Three.js:

- **`KeyLike`**: минимальное подмножество `KeyboardEvent` (`code`, `key`, `shiftKey?`, `ctrlKey?`, `metaKey?`, `altKey?`, `isComposing?`).
- **`cameraKey(e: Pick<KeyLike, 'code'>): string | null`**:
  - `KeyA`–`KeyZ` → `'a'`..`'z'`
  - `Space` → `'space'`
  - `ShiftLeft` | `ShiftRight` → `'shift'`
  - `ArrowUp` | `ArrowDown` | `ArrowLeft` | `ArrowRight` → `'arrowup'`..`'arrowright'`
  - `Minus` | `NumpadSubtract` → `'-'`
  - `Equal` | `NumpadAdd` → `'='`
  - Всё остальное → `null`.
- **`uiShortcut(e: KeyLike): UiShortcut | null`**:
  - Возвращает `null` при `e.isComposing || e.metaKey || e.ctrlKey || e.altKey`.
  - `e.code === 'Escape' || e.key === 'Escape'` → `'escape'`.
  - Символьное совпадение по `e.key`: `'/'` → `'search'`, `'?'` → `'about'`, строчная ASCII-буква из `{ l, p, t, m, h, u, n, f, g }` → соответствующее действие.
  - Fallback по `e.code`:
    - `NumpadDivide` → `'search'`.
    - `Slash` (если `e.key !== '-' && e.key !== '_'`) → `e.shiftKey ? 'about' : 'search'`.
    - `KeyL`/`KeyP`/`KeyT`/`KeyM`/`KeyH`/`KeyU`/`KeyN`/`KeyF`/`KeyG` (только если `!/^[\x20-\x7e]$/.test(e.key)`) → соответствующее действие.

### Интеграция

- `web/src/engine/camera.ts`:
  - Заменить локальный `normKey` на `cameraKey` из `../keys`.
  - В `keydown`: пропускать текстовые инпуты и `e.isComposing || e.metaKey || e.ctrlKey || e.altKey`; добавлять `k = cameraKey(e)` в `this.keys` (сохраняя `preventDefault()` для `space`/стрелок вне `orbit`).
  - В `keyup`: удалять `cameraKey(e)` из `this.keys` без проверки модификаторов.
  - В орбитальном зуме использовать `(K('-') ? 1 : 0) - (K('=') ? 1 : 0)`.
- `web/src/ui/app.ts` (и при необходимости `web/src/ui/i18n.ts`):
  - В `App.key(e)`: игнорировать `e.isComposing`; в текстовом инпуте обрабатывать `Escape` по `e.code === 'Escape' || e.key === 'Escape'`; далее выполнять `switch (uiShortcut(e))` с `e.preventDefault()` для `'search'` и проверкой `this.opts.back()` для `'escape'`.
  - Исправить `'Q E, R F'` → `'Q E, R V'` в справке Controls (и обновить словарь `i18n.ts`, если ключ там присутствует).

### Тестирование и верификация

- Новый файл `tests/keys.test.ts` (Vitest): матрица раскладок EN, RU, CS QWERTZ, AZERTY, Numpad, модификаторы, IME (`isComposing`).
- Проверка перед завершением: `CITY=prague pnpm run check`, `pnpm test`, `pnpm run build`.

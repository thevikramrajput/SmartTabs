# BetterTab → DevTab: Existing Features & Codebase Audit (Phase 0)

> **Audit Scope:** Read-only inspection of the local BetterTab repository (`manifest_version: 3`, `version: 1.0.1`, upstream: `https://github.com/rahul-codes-insta/better-tab`). No application source files, modules, or assets were modified during Phase 0.
>
> **Workspace Layout Note:** The extension root containing `manifest.json`, `js/`, `assets/`, `vendor/`, `LICENSE`, and `README.md` sits inside a nested directory: `BetterTab/BetterTab/`. No `.git` repository is currently initialized in either folder. Total unpacked size is **~19.17 MB** (14.85 MB is `vendor/ort/ort-wasm-simd-threaded.wasm`).

---

## 1. Executive Summary

BetterTab is a remarkably clean, dependency-free **Manifest V3 Chrome extension** built with plain HTML, CSS, and native ES modules (no React, no TypeScript, no bundler/build step). It overrides `newtab.html`, provides a local-only **3D Wallpaper Engine** powered by ONNX Runtime Web + Depth Anything V2 Small, registers **14 widget types**, includes a built-in **Notes** overlay, supports **up to 5 modes/profiles** (`Chill` and `Work` by default), includes a unified **app + web/AI search bar** with 15 engines, tracks **Keep watching** progress across Prime Video, Netflix, and JioHotstar via content scripts, and implements a **File System Access API in-place updater**.

Because the architecture is already modular and relies on declarative schemas (`SETTINGS` in `app.js`, `WIDGET_TYPES` across `widgets*.js`, `ENGINES` in `search.js`), transforming it into **DevTab** can be done incrementally with **no framework rewrite**.

**Critical findings to address before/during Phase 1:**
1. **Branding & Self-Updater Coupling:** `updates.js` hardcodes `REPO = 'rahul-codes-insta/better-tab'` and `RELEASE_ZIP = 'BetterTab.zip'`, and `updater.js` enforces `m.name === 'BetterTab'` in 4 places. Renaming `manifest.json` to `DevTab` without updating/gating the updater will break update checks and could confuse users.
2. **Real Bugs Identified (Documented in Section 9):**
   - `exportBackup()` omits stripping `wx:coords` (GPS coordinates) and includes `watch:*` records that `checkBackup()` silently discards on import.
   - To-do & App Folder drag-and-drop have an `indexOf` bug when dropping an item onto itself (moves item to second-to-last); App Folder reorder also drops app IDs belonging to other modes.
   - To-do double-click edit blindly flips `it.done` assuming the first click toggled it.
   - Popular apps sheet untick removes an app without deleting `icon:<id>` from storage.
   - Dock right-click menu `"Move to …"` only targets the first other mode even when 3–5 modes exist.
   - `normalize()` mutates `state` in place, so `state !== got.state` in `boot()` skips persisting migration flags unless `notesAdded` was also false.
   - GitHub contributions cache uses raw `localStorage` instead of `store.js`, and `title="${x.date}"` is interpolated into `innerHTML` without escaping.
   - `pomodoro` runs a `250ms` interval repainting unconditionally even when paused, only advances one phase if a timer expires while the tab is closed, and plays the chime retroactively hours later.
   - Multiple `ResizeObserver` instances across widgets and `settings-ui.js` are never disconnected on refresh/unmount.
3. **Repository Hygiene:** `assets/fonts/` includes 7 unused static `.woff2` font files (~122 KB) alongside the 2 variable font files actually referenced by `styles.css` and `engine.css`.

---

## 2. Existing Application Architecture

### 2.1 Entry Points & Runtime Surfaces

| Surface | Entry File | Script(s) | Purpose |
| --- | --- | --- | --- |
| New Tab page | `newtab.html` | `js/app.js` (`type="module"`) | Primary UI: wallpaper layers, clock/date/weather, topbar, widgets layer, search, Keep watching, dock/drawer, dialogs, settings drawer, engine iframe overlay. |
| 3D Wallpaper Engine | `engine.html` | `js/engine.js` (`type="module"`) | Opened standalone or via iframe (`engine.html?overlay=1`) inside `#engineOverlay`. Runs ONNX Runtime Web WASM depth estimation and foreground brush touch-up. |
| Background Service Worker | `js/background.js` | Classic script (MV3 SW) | Handles `gmail-slot` messages from extension pages to query `mail.google.com/mail/u/<N>/feed/atom` without triggering browser HTTP Basic auth popups; registers a `declarativeNetRequest` session rule stripping `www-authenticate` header. |
| Content Script — Prime Video | `manifest.json` | `js/watch-prime.js` | Tracks watch progress on `primevideo.com` and 11 `amazon.*/gp/video/*` domains (`document_idle`). |
| Content Script — Netflix | `manifest.json` | `js/watch-core.js`, `js/watch-netflix.js` | Tracks watch progress on `www.netflix.com/*` (`document_idle`). |
| Content Script — JioHotstar | `manifest.json` | `js/watch-core.js`, `js/watch-hotstar.js` | Tracks watch progress on `*.hotstar.com/*` and `*.jiohotstar.com/*` (`document_idle`). |

### 2.2 Initialization Sequence (`boot()` in `js/app.js`)

1. `quiet-errors.js` executes first (imported at line 1 of both `app.js` and `engine.js`) to suppress expected network/abort unhandled rejections from polluting `chrome://extensions`.
2. Removes legacy storage keys `watch:youtube` and `gacc:seen`.
3. Loads `state` from `store.get('state')`, runs `normalize(got.state?.profiles ? got.state : freshState())`, persists if `state !== got.state || firstNotes`.
4. Preloads all cached app icons across **all modes** (`icon:<id>`) into in-memory `iconCache` Map so folder widgets render immediately.
5. Sets `document.body.dataset.mode = state.activeProfile`.
6. Calls `applyTypeStyle()`, `initSettings()`, `applyWallpaper()`, `applyNight()`, `applyWidgetsShown()`, `applySearchOn()`, `searchUI.refresh()`, `tick()`, `renderProfiles()`.
7. Awaits `renderDock()` and `renderContinue()`.
8. Calls `showWidgetsFirst()` (measures dock stack position to set widget bounds and removes `.w-hold`).
9. Triggers async background tasks: `refreshWeather()`, `addGoogleFolder()`, 1500 ms fallback timers for `showClockFirst()` and `showWidgetsFirst()`, `showUpdate()` (1500 ms delay), and `sayUpdated()` (900 ms delay).
10. Marks `booted = true` after 600 ms (suppresses entrance animations during first paint).
11. Checks `location.hash === '#notes'` to open Notes overlay if launched via built-in Notes tile.
12. Registers `store.onChange(...)` listener to synchronize multiple open tabs and live `watch:*` updates.
13. Wraps `boot().catch(showRecovery)` with a recovery modal offering raw JSON backup download and non-destructive reset (`broken:state` backup).

### 2.3 State Management & Migrations

- **Single root state object** `state` in `app.js` persisted under `chrome.storage.local` key `'state'` with a **60 ms debounced write** (`save()`) and `selfWrite` flag (cleared 50 ms after write) to prevent self-triggered `onChange` feedback loops.
- **Schema version:** `state.v = 2`.
- **Profiles / Modes:** `state.profiles` array (default: `chill`, `work`; max `MAX_MODES = 5`). Each profile stores: `{ id, name, apps[], widgets[], wallpaper, showSearch, showWatch, wallClocks }`.
- **Per-wallpaper clock settings:** `profile.wallClocks[wallpaperId]` stores `top`, `showDate`, and `CLOCK_KEYS` (`clock24`, `clockMini`, `clockScale`, `clockWeight`, `clockColor`, `clockCustom`, `clockFade`). Stashed on `save()` and mode/wallpaper switches.
- **Split modes (`settings.splitModes`):** When enabled, `state.modeSettings[modeId]` stores each inactive mode's settings, while `SHARED_KEYS` (`searchEngine`, `searchApps`, `searchNewTab`, `searchRemember`, `searchAnywhere`, `searchHints`, `modesOn`, `splitModes`, `showAdvanced`, `brandfetchId`, `weatherLoc`, `builtinClockTop`, `updateCheck`) remain global.
- **Inline migrations inside `normalize()` + `migrate()`:**
  - `v < 2` ("Person 1 / Person 2" profiles) → `chill` / `work` profiles.
  - `wxLocSet`: converts legacy `weatherOn && !weatherLoc` to `{ auto: true }`.
  - `notesAdded`: injects built-in Notes app once per mode, and always refreshes `a.url = NOTES_URL`.
  - `showSearch` / `showWatch`: migrated from legacy global booleans onto each profile.
  - `prairieDefault` / `duskDefault`: migrated `builtin` / `prairie` → `dusk` with `clockFade: 30`.
  - `p.clock` → `p.wallClocks[wallpaperId]`.
  - Filters unknown widget types via `isKnownWidget(w.type)` (prevents boot crash on newer/edited backups).

### 2.4 Settings Management

- **Global settings:** Declarative schema `SETTINGS` array in `js/app.js` rendered by `js/settings-ui.js` (`buildSettings()`).
- Supported control types: `toggle`, `segment`, `slider`, `text`, `buttons`, `custom`, `group`.
- Supports `advanced: true` visibility toggle, `when: () => boolean` conditional display, `off: () => boolean` inert/dimmed state, dynamic `hint` functions, and `tidyHints()` (auto-collapses 3+ line hints into a top-layer Popover `ⓘ` tooltip via `ResizeObserver`).
- **Per-widget settings:** Each widget type exposes optional `settings(w, ctx)`, `chips(w)`, and `connect` descriptor rendered inside a shared floating popup (`menu`) in `js/widgets.js`.

### 2.5 Widget Registration & Lifecycle

- **Registry:** `WIDGET_TYPES` exported from `js/widgets.js`, populated by merging:
  - Core types defined in `widgets.js`: `todo`, `worldclock`, `folder`, `pinterest`.
  - `extraWidgets` from `widgets-more.js`: `pomodoro`, `notes`, `capture`, `calendar`, `agenda`, `github`, `forecast`.
  - `teamWidgets` from `team-widgets.js`: `gitlab`, `jira`.
  - `googleWidgets` from `google-widget.js`: `gaccounts`.
- **No explicit `unmount()` hook:** Cleanup relies on polling `if (!body.isConnected) return clearInterval(timer);` inside intervals, and `ResizeObserver` / `document` listeners are not explicitly torn down on `refresh(w)`.
- **Grid & Placement Engine (`createWidgetLayer` in `widgets.js`):**
  - Default mode: **snap-to-grid**. Screens `< 1600px` wide use a fixed `LAPTOP_COLS = 14`; wider screens compute columns dynamically so a `2×2` widget is ~20% of viewport height.
  - Supports 4 sizes: `2x2`, `2x4`, `4x2`, `4x4` (legacy `s`, `m`, `l`, `xl`, `6x4` auto-mapped).
  - Enforces per-mode cell capacity (`capacity()` measured as if Keep watching were off).
  - Supports horizontal scrolling with edge fade masks when window narrows below grid width (`hbar` custom scrollbar + Shift/horizontal wheel).
  - Free-placement mode (`settings.widgetsFree`): positions stored as viewport fractions `{ x, y }`.
  - Interactions: drag via header/14px border or 300 ms press-and-hold anywhere non-interactive; Escape cancels drag; right-click context menu (`Settings`, `Appearance`, `Move to …`, `Remove widget`, plus sticky-note colour swatches and folder `Add app`).

### 2.6 Error Handling

- `js/quiet-errors.js` defines `note()` (uses `console.debug('[BetterTab]', ...)` so Chrome doesn't surface handled errors in `chrome://extensions`) and suppresses `unhandledrejection` matching `/abort|network|failed to fetch|load failed|timed? ?out|decode|not ?allowed|quota|offline/i`.
- `showRecovery()` in `app.js` provides a full-screen recovery dialog if `boot()` throws.
- `ui-dialog.js` replaces native `alert()` / `confirm()` with frosted `<dialog>` modals (`uiConfirm`, `uiAlert`).
- Most network errors in widgets are caught and converted to inline empty/error states, though several fetches lack `AbortController` timeouts (noted in Section 9).

### 2.7 Backup, Restore & Update Mechanism

- **Export (`exportBackup` in `app.js`):** Calls `store.getAll()`, removes keys matching `/^(pinterest|gitlab|jira|gacc|upd):/` and `popicons`, strips `w.data.url` from `agenda` widgets, wraps with `{ betterTab: 1, ...all }`, and downloads `bettertab-backup.json`. Does **not** include IndexedDB wallpapers or `wx:coords` stripping (see bug list).
- **Import (`checkBackup` / `importBackup` in `app.js`):** Strictly allowlists `state` (validating modes/apps/known widgets), `notes`, and `icon:*` data URLs (`< 3 MB` each). Ignores all auth tokens, update records, caches, and unknown keys so untrusted backup files cannot redirect the updater.
- **Update Check (`js/updates.js`):** Queries `https://api.github.com/repos/rahul-codes-insta/better-tab/releases/latest` at most once every 24 h (respecting `updateCheck` setting and `upd:dismissed`). Validates asset name === `BetterTab.zip` and release URL prefix.
- **In-Place Updater (`js/updater.js` + `js/unzip.js`):** Uses File System Access API (`showDirectoryPicker`) + Web Locks (`bettertab-update`) + safe `DecompressionStream('deflate-raw')` zip extraction (`MAX_ENTRIES = 2000`, `MAX_TOTAL = 200 MB`). Writes to `.bettertab-staging`, backs up to `.bettertab-backup`, swaps with `manifest.json` last, rolls back on error, records `upd:just`, and calls `chrome.runtime.reload()`. Refuses folders containing `.git` or where `manifest.json` `name !== 'BetterTab'`.

---

## 3. File & Module Dependency Map

### 3.1 JavaScript Module Graph (`BetterTab/BetterTab/js/`)

| Module | Lines | Size | Imports | Imported By | Role |
| --- | ---: | ---: | --- | --- | --- |
| `app.js` | 2,932 | 136 KB | `quiet-errors`, `store`, `icons`, `weather`, `settings-ui`, `ui-dialog`, `widgets`, `search`, `motion`, `notes`, `timefmt`, `google-widget`, `updates`, `updater`, `palette`, `wallstore` | `newtab.html` | Main orchestrator, state, clock, dock, wallpapers, settings schema, weather header, Keep watching, updater UI |
| `widgets.js` | 2,134 | 110 KB | `ui-dialog`, `pinterest`, `widgets-more`, `team-widgets`, `google-widget`, `timefmt`, `settings-ui` | `app.js` | Widget registry, grid/free layout engine, drag-and-drop, shared settings/appearance/picker/context menus, `todo`, `worldclock`, `folder`, `pinterest` |
| `widgets-more.js` | 1,030 | 58.6 KB | `ui-dialog`, `store`, `notes`, `weather`, `timefmt` | `widgets.js` | `pomodoro`, `notes`, `capture`, `calendar`, `agenda`, `github`, `forecast` |
| `engine.js` | 588 | 24.2 KB | `quiet-errors`, `../vendor/ort/ort.wasm.min.mjs`, `store`, `wallstore`, `palette` | `engine.html` | 3D Wallpaper Engine UI, ONNX depth estimation, Otsu threshold, brush editor, save layers |
| `team-widgets.js` | 570 | 30.9 KB | `store` | `widgets.js` | `gitlab` and `jira` widgets + shared `listShell`/`runList` |
| `icons.js` | 492 | 19.8 KB | *(none)* | `app.js` | Multi-stage app icon resolver (App Store → PWA/touch → Brandfetch → site logo → Google favicon → Chrome `_favicon` → letter tile) & canvas tile renderer |
| `settings-ui.js` | 308 | 13.7 KB | *(none)* | `app.js`, `widgets.js` | Declarative settings renderer & `tidyHints` popover manager |
| `updater.js` | 293 | 14.5 KB | `unzip`, `updates`, `store` | `app.js` | In-place File System Access API updater with staging/rollback |
| `notes.js` | 259 | 12.3 KB | `store`, `ui-dialog`, `motion`, `timefmt` | `app.js`, `widgets-more.js` | Full-screen Notes overlay app, starring, FLIP list animation |
| `search.js` | 236 | 12.3 KB | *(none)* | `app.js` | Unified app + web/AI search bar (15 engines) |
| `watch-prime.js` | 202 | 8.1 KB | *(none — standalone CS)* | `manifest.json` | Prime Video watch progress tracker (does NOT use `watch-core.js`) |
| `google-widget.js` | 192 | 14.7 KB | `store`, `quiet-errors` | `app.js`, `widgets.js` | Gmail multi-account Atom feed reader + `gaccounts` widget |
| `pinterest.js` | 182 | 9.0 KB | `store` | `widgets.js` | Pinterest public RSS parser + OAuth v5 client |
| `weather.js` | 170 | 9.9 KB | *(none)* | `app.js`, `widgets-more.js` | Open-Meteo current/forecast/geocode client + mono & colour SVG icons |
| `watch-hotstar.js` | 136 | 7.0 KB | *(uses `window.BetterTabWatch`)* | `manifest.json` | JioHotstar watch tracker & browse-card artwork learner |
| `watch-core.js` | 111 | 4.9 KB | *(none — standalone CS)* | `manifest.json` | Shared tracker core for Netflix & JioHotstar |
| `updates.js` | 111 | 5.4 KB | `store`, `quiet-errors` | `app.js`, `updater.js` | Daily GitHub release checker & semver comparator |
| `wallstore.js` | 102 | 4.0 KB | *(none)* | `app.js`, `engine.js` | IndexedDB wallpaper CRUD & Cache Storage ONNX model download/load |
| `unzip.js` | 78 | 3.7 KB | *(none)* | `updater.js` | Bounded streaming zip reader using `DecompressionStream` |
| `ui-dialog.js` | 70 | 3.5 KB | *(none)* | `app.js`, `notes.js`, `widgets.js`, `widgets-more.js` | In-app `uiConfirm` / `uiAlert` modal with injected `<style>` |
| `watch-netflix.js` | 67 | 2.7 KB | *(uses `window.BetterTabWatch`)* | `manifest.json` | Netflix watch tracker & browse boxart learner |
| `palette.js` | 63 | 3.3 KB | *(none)* | `app.js`, `engine.js` | Canvas dominant-color palette extractor (5 colors) + clock fill helpers |
| `motion.js` | 51 | 2.1 KB | *(none)* | `app.js`, `notes.js` | FLIP (`measure`/`play`/`flip`), `exit`, and `reducedMotion()` |
| `background.js` | 47 | 2.5 KB | *(none — MV3 SW)* | `manifest.json` | Gmail feed proxy + `declarativeNetRequest` `www-authenticate` removal |
| `store.js` | 46 | 1.5 KB | *(none)* | most modules | Thin wrapper over `chrome.storage.local` with `localStorage` fallback |
| `timefmt.js` | 24 | 1.4 KB | *(none)* | `app.js`, `notes.js`, `widgets.js`, `widgets-more.js` | Global 12/24h time formatter (`setClock24`, `use24`, `fmtTime`) |
| `quiet-errors.js` | 23 | 1.2 KB | *(none)* | `app.js`, `engine.js`, `google-widget.js`, `updates.js` | Debug logger & expected `unhandledrejection` filter |

```mermaid
flowchart TD
  newtab["newtab.html"] --> app["app.js"]
  engineHtml["engine.html"] --> engine["engine.js"]
  manifest["manifest.json"] --> bg["background.js (MV3 SW)"]
  manifest --> wp["watch-prime.js"]
  manifest --> wc["watch-core.js"]
  wc --> wn["watch-netflix.js"]
  wc --> wh["watch-hotstar.js"]

  app --> widgets["widgets.js"]
  app --> search["search.js"]
  app --> notes["notes.js"]
  app --> icons["icons.js"]
  app --> weather["weather.js"]
  app --> settingsUi["settings-ui.js"]
  app --> wallstore["wallstore.js"]
  app --> updates["updates.js"]
  app --> updater["updater.js"]
  app --> gwidget["google-widget.js"]
  app --> palette["palette.js"]
  app --> motion["motion.js"]
  app --> uiDialog["ui-dialog.js"]
  app --> timefmt["timefmt.js"]
  app --> store["store.js"]
  app --> quiet["quiet-errors.js"]

  widgets --> wmore["widgets-more.js"]
  widgets --> team["team-widgets.js"]
  widgets --> pin["pinterest.js"]
  widgets --> gwidget
  widgets --> settingsUi
  widgets --> uiDialog
  widgets --> timefmt

  wmore --> notes
  wmore --> weather
  wmore --> timefmt
  wmore --> store
  wmore --> uiDialog

  team --> store
  pin --> store
  gwidget --> store
  gwidget --> quiet
  updater --> unzip["unzip.js"]
  updater --> updates
  updater --> store
  updates --> store
  updates --> quiet

  engine --> ort["vendor/ort/ort.wasm.min.mjs"]
  engine --> wallstore
  engine --> palette
  engine --> store
  engine --> quiet
```

### 3.2 CSS, Assets & Vendor Files

- `styles.css` — 181 KB, ~2,767 lines (single stylesheet covering the entire new tab, dock, drawer, settings, widget layer, all 14 widgets, Notes, updates, recovery).
- `engine.css` — 10.5 KB, 161 lines (3D Wallpaper Engine UI).
- `assets/fonts/` — Variable fonts used: `inter-latin-wght-normal.woff2` (48 KB), `oswald-latin-wght-normal.woff2` (28 KB). Unused static weight files (7 files, ~122 KB): `inter-latin-{400,500,600}-normal.woff2`, `oswald-latin-{200,400,500,600}-normal.woff2`.
- `assets/` built-in wallpapers (~3.8 MB): `wallpaper.jpg` / `wallpaper-fg.webp` / `wallpaper-thumb.jpg` (Mountains), `wallpaper-dusk.*` (Dusk), `wallpaper-glen.*` (Glen), `wallpaper-mist.*` (Mist).
- `assets/` branding & UI: `favicon.png`, `icon16.png`, `icon32.png`, `icon48.png`, `icon128.png`, `logo.png` (121 KB), `notes-icon.svg`, `screenshot.jpg` (84 KB, README only).
- `vendor/ort/`: `ort.wasm.min.mjs` (54 KB), `ort-wasm-simd-threaded.mjs` (25 KB), `ort-wasm-simd-threaded.wasm` (**14.85 MB**), `NOTICE.txt` (MIT License, Microsoft Corporation, ONNX Runtime Web 1.31.1).

---

## 4. Storage & Data Persistence Analysis

### 4.1 `chrome.storage.local` Keys (via `js/store.js` or direct content script calls)

| Key / Pattern | Owner Module(s) | Contents | Exported in Backup? | Restored by Import? |
| --- | --- | --- | --- | --- |
| `state` | `app.js`, `engine.js`, `watch-*.js` (read) | Root schema (`v`, `activeProfile`, `settings`, `modeSettings`, `settingsMode`, `profiles[]`, migration flags) | Yes (strips `agenda` `data.url`) | Yes (validated) |
| `notes` | `notes.js`, `widgets-more.js` | `{ list: [{ id, title, body, at, star }], current }` | Yes | Yes (validated) |
| `icon:<appId>` | `app.js` | Base64 PNG data URL (`data:image/png;base64,...`) | Yes | Yes (`< 3 MB`, regex validated) |
| `popicons` | `app.js` | Cached icons for Popular apps sheet (14-day TTL) | No (stripped) | No |
| `wx:cache` | `app.js` | Last header weather `{ temp, code, isDay, unit, locKey, name, at }` | Yes *(unintended)* | No (ignored) |
| `wx:coords` | `app.js` | Last browser GPS coords `{ lat, lon }` | **Yes *(privacy bug — not stripped)*** | No (ignored) |
| `watch:prime` | `watch-prime.js`, `app.js` | Last Prime Video title/episode/poster/progress/url/dismissedAt | Yes *(unintended)* | No (ignored) |
| `watch:netflix` | `watch-netflix.js`, `app.js` | Last Netflix progress record | Yes *(unintended)* | No (ignored) |
| `watch:netflix-art` | `watch-netflix.js` | Map of normalized Netflix title → boxart URL (max 300) | Yes *(unintended)* | No (ignored) |
| `watch:hotstar` | `watch-hotstar.js`, `app.js` | Last JioHotstar progress record | Yes *(unintended)* | No (ignored) |
| `watch:hotstar-cards` | `watch-hotstar.js` | Map of content/show ID → `{ title, img, season, episode, at }` (max 400) | Yes *(unintended)* | No (ignored) |
| `gacc:list`, `gacc:at` | `google-widget.js` | Cached Gmail accounts `[{ index, email }]` + timestamp | No (`gacc:` stripped) | No |
| `gitlab:auth` | `team-widgets.js` | Plaintext `{ host, token, user }` | No (`gitlab:` stripped) | No |
| `jira:auth` | `team-widgets.js` | Plaintext `{ site, email, token, me }` | No (`jira:` stripped) | No |
| `pinterest:auth` | `pinterest.js` | Plaintext `{ appId, secret, token, refresh, expiresAt, username }` | No (`pinterest:` stripped) | No |
| `pinterest:following` | `pinterest.js` | Cached RSS feed list for followed people/boards (6h TTL) | No (`pinterest:` stripped) | No |
| `upd:last`, `upd:dismissed`, `upd:just` | `updates.js`, `updater.js` | Update check cache, dismissed version, post-update toast flag | No (`upd:` stripped) | No |
| `broken:state` | `app.js` (`showRecovery`) | Snapshot of damaged `state` saved before recovery reset | Yes *(unintended)* | No |
| Legacy removed on boot | `app.js` | `watch:youtube`, `gacc:seen` | — | — |

### 4.2 IndexedDB Databases

| DB Name | Version | Object Store | Owner | Contents |
| --- | ---: | --- | --- | --- |
| `bettertab` | 1 | `wallpapers` (`keyPath: 'id'`) | `js/wallstore.js` | User photos & 3D wallpapers: `{ id, name, createdAt, kind?, bg: Blob, fg: Blob\|null, thumb: Blob, clockTop?, clockFade? }` |
| `bettertab-updater` | 1 | `handles` (`key: 'folder'`) | `js/updater.js` | Persisted `FileSystemDirectoryHandle` for in-place updates |

### 4.3 Cache Storage & `localStorage`

| Mechanism | Key / Cache Name | Owner | Contents |
| --- | --- | --- | --- |
| Cache Storage | `bettertab-engine-v2` | `js/wallstore.js` | Cached ~27 MB ONNX model (`depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx`) |
| `localStorage` | `gh:<username>` | `js/widgets-more.js` | GitHub contributions cache (30 min TTL) — **inconsistent:** bypasses `store.js` |
| In-memory `Map` only | `icsCache`, `wxCache`, `memo` (GitLab/Jira), `pinMemo`, `feedCache` | `widgets-more.js`, `team-widgets.js`, `widgets.js`, `pinterest.js` | Lost on every new tab open |

> **Compatibility Warning for DevTab:** Keep IndexedDB `bettertab` (or migrate gently), `chrome.storage.local` key `'state'`, `'notes'`, `'icon:*'`, and Cache Storage `bettertab-engine-v2` readable so existing BetterTab users never lose data.

---

## 5. Existing Feature Inventory

| # | Feature | Source Files | How It Works | Storage | Deps / Perms | Status | UI Needs | Func Needs | Regression Risk |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | New Tab replacement & layout | `manifest.json`, `newtab.html`, `styles.css`, `app.js` | Overrides `chrome_url_overrides.newtab` with layered wallpaper, clock, widgets, search, Keep watching, dock. | `state` | `storage` | Works | Redesign to minimal, dense DevTab layout | Keep responsive behavior & keyboard nav | High (layout changes affect widget bounds) |
| 2 | Hero & mini clock + date | `app.js`, `timefmt.js`, `palette.js`, `styles.css` | Oswald variable font clock sits between `wallBg` and `wallFg`; supports topbar mini mode, 12/24h (synced globally via `timefmt.js`), size, weight, fade, auto/palette/custom color, per-wallpaper position (`wallClocks`). | `state.profiles[].wallClocks`, `state.settings` | None | Works | Integrate into DevTab theme system | Keep wallpaper-aware contrast & position math | High (depends on wallpaper `naturalWidth/Height`) |
| 3 | Header weather readout | `app.js`, `weather.js` | Optional temperature + icon next to date, via Open-Meteo; auto geolocation or city search; 15 min cache. | `state.settings.weather*`, `wx:cache`, `wx:coords` | `geolocation`, network | Works | Match DevTab typography | Surface offline/stale timestamp | Low |
| 4 | Night mode | `app.js`, `styles.css` | Topbar moon toggle adds `body.night` dim overlay. | `state.settings.night` | None | Works | Pair with full dark/light/system theme system | Clarify Night dim vs Light/Dark theme | Low |
| 5 | Built-in & uploaded wallpapers | `app.js`, `wallstore.js`, `assets/wallpaper*` | 4 built-in layered scenes (`dusk`, `glen`, `mist`, `builtin` Mountains) + plain photo upload resized via `OffscreenCanvas` (3840px JPEG + 360px thumb). Crossfade transition with ghost clones. | IndexedDB `bettertab` | `unlimitedStorage` | Works | Categories, favourites, previews, brightness/position/rotation | Validate file errors cleanly; preserve IDs | Medium |
| 6 | 3D Wallpaper Engine | `engine.html`, `engine.css`, `engine.js`, `wallstore.js`, `palette.js`, `vendor/ort/*` | Optional ~27 MB Hugging Face ONNX model (Depth Anything V2 Small), client-side WASM depth map, Otsu threshold, softness, foreground brush add/erase, saves `bg`/`fg`/`thumb` + clock look. | Cache `bettertab-engine-v2`, IDB `bettertab` | CSP `'wasm-unsafe-eval'`, network (once) | Works | Theme alignment, clearer loading/error states | Update `postMessage` event names carefully | Medium |
| 7 | App Dock & Drawer | `app.js`, `dev-helpers.js`, `styles.css`, `newtab.html` | Bar (scrollable) or Drawer (fixed count + expandable grid) modes; drag reorder, arrow keys, `Delete` opens editor, right-click menu with dynamic multi-mode `Move to…` submenu (`moveDockAppToMode()`), hover tooltip. | `state.profiles[].apps`, `icon:<id>` | `favicon` | Works (Phase 4 fixed `swap-mode`) | Complete | Clean up `icon:<id>` on untick/null-overwrite | High |
| 8 | Add / Edit App & Icon Pipeline | `app.js`, `icons.js`, `newtab.html` | Modal editor + quick add in `+` sheet; Popular picks (Chill/Work sets + Notes). 6-step icon resolver (App Store → PWA/touch → Brandfetch → site logo → Google favicon → Chrome `_favicon` → letter tile). | `state.profiles[].apps`, `icon:<id>`, `popicons` | `<all_urls>`, `favicon` | Works (minor storage leak on untick popular app) | Compact form & better feedback | Clean up `icon:<id>` on untick/null-overwrite | Medium |
| 9 | Unified Search Bar & AI Launcher | `search.js`, `ai-router.js`, `ai-assistant.js`, `app.js`, `styles.css`, `devtab.css` | 15 engines + Phase 6 explicit slash-command launchers (`/gpt`, `/claude`, `/gemini`, `/perplexity`, `/gh`, `/yt`, `/g`) and local DevTab commands (`/ai`, `/tasks`, `/overdue`, `/projects`, `/task`). Ordinary queries stay standard search. Optional opt-in AI Assistant drawer (lazy-loaded, disabled by default). | `state.settings.search*`, `state.settings.ai*`, `ai:config`, `ai:history`, `profile.showSearch` | None | Works | Complete (Phase 6) | Keep AI opt-in & backend proxy option documented | Medium |
| 10 | Modes / Profiles | `app.js`, `styles.css` | Default `Chill` and `Work`, up to 5 modes (`MAX_MODES = 5`), animated pill thumb switcher, compact mobile collapse, optional `splitModes` separate settings. | `state.profiles`, `state.activeProfile`, `state.modeSettings` | None | Works | Better profile manager UI, per-profile shortcuts & accents | Guard `switchMode` if `'chill'` ever renamed/removed | High |
| 11 | Widget Layer (Grid + Free) | `widgets.js`, `widget-layout.js`, `styles.css`, `devtab.css` | 14 registered types, 14-col laptop grid (dynamic on wide), 4 sizes, 3–4 themes per widget, snap or free mode, cross-mode move, horizontal scroll with fade masks. **Phase 2:** Hold & drag with live displacement reflow (`planMove`), discoverable `.w-drag-handle`, keyboard Arrow repositioning, context menu `Position…` submenu, `aria-live` announcer, edge auto-scroll, safe cancel. | `state.profiles[].widgets` (`gx`, `gy`, `size`, `dock`, `x`, `y`) | None | Works | Complete (Phase 2) | Add optional `unmount()` hook in Phase 3 | High |
| 12 | Built-in Notes App Overlay | `notes.js`, `styles.css`, `devtab.css`, `assets/notes-icon.svg` | Modal overlay opened via dock tile (`#notes`) or Notes widget; multi-note list, star pinning, FLIP animations, live search (`Ctrl/⌘+F`), autosave status & `pagehide` flush, markdown shortcuts (`Tab`, `Ctrl/⌘+B/I/K`), `Cmd/Ctrl+N`, `Cmd/Ctrl+D`, `Esc`, cross-tab sync, auto-drops blank notes, `addNoteFromCapture()`. | `notes` | None | Works | Complete (Phase 3) | Preserve existing `notes` schema | Low |
| 13 | Keep Watching Integrations | `watch-core.js`, `watch-prime.js`, `watch-netflix.js`, `watch-hotstar.js`, `app.js` | Content scripts record progress (>5 min videos, 1%–95%, <21 days old); dock-width horizontal cards with progress bar & dismiss button; per-service & per-mode toggles; checks widget room before enabling. | `watch:prime`, `watch:netflix`, `watch:netflix-art`, `watch:hotstar`, `watch:hotstar-cards` | `<all_urls>` / match patterns | Works (fragile DOM selectors on SPAs) | Compact optional card style | Keep optional & off/quiet in Work/dev modes by default | Low |
| 14 | Dynamic Settings Panel | `settings-ui.js`, `personalisation.js`, `app.js`, `styles.css`, `devtab.css` | Phase 2 sidebar + search + active pane; Phase 5 **New Tab Favicon** (`DevTab Default`/`Custom Icon`/`Browser Default`), **Look Presets** (up to 6), **Wallpaper brightness**, safe category/personalisation resets (non-destructive), `Show widgets` toggle, popover `ⓘ` hints. | `state.settings`, `state.lookPresets`, `custom:favicon` | None | Works | Complete (Phase 5) | Keep schema extensible | Medium |
| 15 | Backup & Restore | `app.js` | JSON export/import with strict allowlist validation and 3 MB icon cap. | All allowlisted keys | None | Works (bug: `wx:coords` & `watch:*` leak in export) | Export options + clear exclusion warnings | Strip `wx:coords`/caches; include Projects & new data | Medium |
| 16 | Update Checker & In-Place Updater | `updates.js`, `updater.js`, `unzip.js`, `app.js` | Daily GitHub releases check, dismissal, toast UI, safe File System Access API staged swap with rollback & Web Lock. | `upd:*`, IDB `bettertab-updater` | Network, File System Access API | Works (hardcoded to upstream BetterTab!) | Rebrand or gate behind config flag | Do not auto-pull upstream BetterTab over DevTab | High |
| 17 | Recovery Screen | `app.js` (`showRecovery`) | Shown if `boot()` throws; exports raw storage dump or resets `state` (backing up to `broken:state`). | `broken:state` | None | Works | Rebrand to DevTab | Keep intact | Low |
| 18 | In-app Dialogs | `ui-dialog.js` | Promise-based `uiConfirm` / `uiAlert` `<dialog>` modals with self-injected CSS. | None | None | Works | Move hardcoded dark CSS to theme tokens | Support light theme | Low |

---

## 6. Existing Widget Registry & Inventory (14 Registered Types)

| # | Type ID | Display Name | Source File | Default Size | Supported Sizes | Theme Options | Data Shape / Key Fields | Integration / Storage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `todo` | To-do | `widgets.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` | `own` (Default white), `glass`, `dark`, `clear` | `{ items: [{ id, text, done, star }], title, completed, starFirst, newOnTop, count, progress }` | Local (`state`) |
| 2 | `worldclock` | World clock | `widgets.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ clocks: [{ tz, label? }], local, date, seconds, diff, workHours, layout, format }` | Local (`Intl`) |
| 3 | `folder` | App folder | `widgets.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` *(dynamicSize)* | `glass`, `dark`, `clear` | `{ ids: string[], title?, compact?, showName?, hideNames?, newTab?, size? }` | Local (`state`, references `profile.apps`) |
| 4 | `pinterest` | Pinterest | `widgets.js` + `pinterest.js` | `4x4` | `2x2`, `4x2`, `4x4` *(default all except `2x4`)* | `own`, `glass`, `dark`, `clear` | `{ source: 'links'\|'account', links[], count, layout, every, titles, showSource }` | Public RSS + optional OAuth v5 (`pinterest:auth`, `pinterest:following`); Phase 7 added `safeHttpUrl()` + `noopener noreferrer` |
| 5 | `pomodoro` | Pomodoro | `widgets-more.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ focus, short, long, every, round, day, today, run: { phase, left, running, endsAt? }, chime, goal, task, ring, showDots, showTask, autoBreak, autoFocus }` | Local (`state`) |
| 6 | `notes` | Notes | `widgets-more.js` + `notes.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ show: 'all'\|'starred', snippets, times }` | Reads shared `notes` storage key |
| 7 | `capture` | Sticky note | `widgets-more.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` | `glass`, `dark`, `clear` + 8 pastel `--note` colors | `{ text, color, at }` *(migrates legacy `draft`/`notes`)* | Local (`state`) |
| 8 | `calendar` | Calendar | `widgets-more.js` | `2x2` | `2x2`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ marks: { 'YYYY-MM-DD': true }, view: 'week'\|'month', monday }` | Local (`state`) |
| 9 | `agenda` | Events | `widgets-more.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ url?, places? }` | External ICS feed (in-memory `icsCache` 10 min TTL; `url` stripped on backup) |
| 10 | `github` | GitHub | `widgets-more.js`, `dev-helpers.js` | `4x2` | `2x4`, `4x2`, `4x4` | `own` (Default white), `glass`, `dark`, `clear` | `{ user?, view?: 'contrib'\|'repos'\|'both', showUser?, showStreak? }` | Public contributions + optional unauthenticated GitHub REST API (`ghcache:*` via `store.js`, 30m TTL, safe DOM, `429`/timeout handling) |
| 11 | `forecast` | Weather | `widgets-more.js` + `weather.js` | `2x2` | `2x2`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ mode: 'today'\|'days', place?: { name, lat, lon } }` | Open-Meteo Forecast & Geocoding API (in-memory `wxCache` 15 min TTL) |
| 12 | `gitlab` | GitLab | `team-widgets.js`, `dev-helpers.js` | `4x2` | `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ view, project, branch, mineOnly, labels, hideDrafts, every, showProject, showAuthor, showLabels, showTime }` | GitLab REST API v4 (`gitlab:auth` PAT, `safeHttpUrl`, `escapeRegExp`, 12s timeout, `429` handling) |
| 13 | `jira` | Jira | `team-widgets.js` | `4x2` | `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ view, jql, projects, sort, hideDone, group, every, showStatus, showPriority, showDue, showAssignee }` | Jira Cloud REST API v3 (`jira:auth` email+API token, `safeHttpUrl`, 12s timeout, `429` handling) |
| 14 | `gaccounts` | Gmail accounts | `google-widget.js` + `background.js` | `2x2` | `2x2`, `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ open: 'gmail'\|'drive'\|'account'\|'calendar', hidden[], showDomain, newTab }` | Gmail Atom feed via SW (`gacc:list`, `gacc:at`, 60 s throttle) |
| 15 | `projects` | Projects | `projects-widget.js`, `dev-helpers.js` | `4x2` | `2x4`, `4x2`, `4x4` | `own`, `glass`, `dark`, `clear` | `{ projects: [{ id, name, desc, status, stack[], repoUrl, liveUrl, startDate, deadline, progress, notes, updatedAt }], statusFilter }` | Local-first (`state.profiles[].widgets`) |

---

## 7. Permissions & Security Analysis

### 7.1 Manifest Permissions (`manifest.json`)

| Permission | Used By | Necessity & Risk |
| --- | --- | --- |
| `storage` | `store.js`, `watch-*.js` | Required. Low risk. |
| `unlimitedStorage` | `wallstore.js` (IDB wallpapers & 27 MB model), `icon:*` | Required for large photos/ONNX model. Low risk. |
| `favicon` | `icons.js` (`/_favicon/` fallback) | Required for local favicon cache. Low risk. |
| `geolocation` | `weather.js` | Optional at runtime (only requested when user clicks "Use my location"). Low risk. |
| `identity` | `pinterest.js` (`chrome.identity.launchWebAuthFlow`) | Used only for Pinterest account OAuth. Could be considered for `optional_permissions` on CWS. |
| `declarativeNetRequestWithHostAccess` | `background.js` (session rule removing `www-authenticate` on Gmail atom feed) | Required for silent multi-account Gmail slot detection without HTTP Basic auth prompts. Medium scope. |
| `host_permissions: ["<all_urls>"]` | `icons.js` (arbitrary site scan), `widgets-more.js` (ICS feeds, GitHub), `team-widgets.js` (self-hosted GitLab/Jira), `pinterest.js`, `weather.js`, `updates.js`, `wallstore.js`, `google-widget.js`, streaming CS | **Broadest permission in the extension.** High scrutiny on Chrome Web Store review. For DevTab, evaluate scoping optional permissions later where practical without breaking icon discovery or self-hosted GitLab/Jira. |

### 7.2 Content Security Policy

```json
"extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"
```
- No remote scripts, no `unsafe-inline`, no `unsafe-eval`.
- `'wasm-unsafe-eval'` is strictly required by ONNX Runtime Web (`vendor/ort/ort-wasm-simd-threaded.wasm`). Must be preserved while the 3D Wallpaper Engine is supported.

### 7.3 Credentials, External Data & Injection Risks

1. **Plaintext Tokens in `chrome.storage.local`:** `gitlab:auth`, `jira:auth`, and `pinterest:auth` store API tokens / OAuth client secrets unencrypted in extension-local storage. Properly excluded from `exportBackup()` and ignored by `checkBackup()`. Document clearly in DevTab's GitHub OAuth/PAT settings too.
2. **Backup Privacy Gap (`wx:coords`):** `exportBackup()` forgets to strip `wx:coords` (user GPS latitude/longitude) and leaks `watch:*` viewing history and `wx:cache` into exported JSON.
3. **Unescaped HTML Interpolation:**
   - `widgets-more.js:750`: `grid.innerHTML = shown.map((x) => \`<i class="l${Math.min(4, x.level)}" title="${x.date}"></i>\`).join('')` — `x.date` comes from scraped GitHub HTML and should be escaped or set via `setAttribute`.
   - `team-widgets.js:51`: `createLabel` is escaped with `esc()`. Most other widgets safely use `textContent`.
4. **URL Validation:** `normalizeUrl()` in `icons.js` checks `/^https?:$/`. `agenda` checks `/^https:\/\//i` (after converting `webcal:`). In `agenda`, `a.href = ev.url` (`widgets-more.js:610`) trusts the `URL:` field inside an arbitrary `.ics` file without checking protocol (`javascript:` could slip in if clicked!). Same in `team-widgets.js` (`x.web_url`, `x.target_url` from self-hosted GitLab) and `pinterest.js` (`p.link` from RSS `<link>`).
5. **Updater Trust Boundary:** `updates.js` restricts downloads strictly to `https://github.com/rahul-codes-insta/better-tab/releases/download/.../BetterTab.zip`. `updater.js` validates zip path traversal (`partsOf()`), entry count, total inflated bytes, `.git` absence, and `manifest.json` name/version. **In DevTab, disable auto-checking upstream BetterTab until DevTab's own release repo is explicitly configured.**
6. **External `img` referrer policies:** Pinterest uses `referrerPolicy="no-referrer"`, Keep watching posters use `no-referrer`, Brandfetch uses `strict-origin-when-cross-origin`. Good privacy hygiene.

---

## 8. Existing Integrations & Limitations

| Integration | Endpoint / Method | Current Capabilities | Limitations |
| --- | --- | --- | --- |
| Icon discovery | iTunes Search API, target site HTML/manifest, Brandfetch CDN, Google S2 favicons, Chrome `_favicon` | Automatic icon + app name lookup, PNG tile normalization | Brandfetch requires user client ID; requires `<all_urls>` host access; App Store fuzzy match can occasionally pick wrong icon |
| Weather | Open-Meteo `forecast` & `geocoding-api` (no key) | Current temp/code, 7-day forecast, hourly strip, feels/humidity/wind/UV, sunrise/sunset, city search, geolocation | Header readout doesn't persist stale-state UI; `wxCache` in `forecast` widget is in-memory only |
| Gmail accounts | `mail.google.com/mail/u/<N>/feed/atom` via SW | Lists signed-in Gmail slots (up to 10) with quick links to Gmail/Drive/Account/Calendar | Only detects accounts, does not show unread counts or messages; relies on undocumented Atom feed behavior |
| GitHub contributions | Scrapes `github.com/users/<user>/contributions` HTML | Total contributions, day streak, responsive heatmap grid | Fragile HTML scraping; no avatar, repos, stars, PRs, issues, or activity; only `4x2`; cache in `localStorage`; no timeout |
| GitLab | REST API v4 (`/api/v4/...`) with `PRIVATE-TOKEN` | To review, My MRs, Assigned MRs, Issues, To-dos, Pipelines; custom host support; label/branch/draft filters | No OAuth; in-memory `memo` only; no timeout; regex unescaped in `glProject` |
| Jira | Cloud REST API v3 (`/rest/api/3/search/jql`) with Basic auth | My issues, My sprint, Team sprint, Reported, Watching, custom JQL; status grouping, priority/due badges | Cloud-only token flow (Basic email+token); in-memory `memo` only; no timeout |
| Calendar (ICS) | Direct `fetch()` of `.ics` URL (Google/Outlook/iCloud) | Weekly strip + selected-day event list, live/soon indicator dot, organizer/location | Single feed only; no `RRULE` recurrence expansion; no persistent cache; no `URL:` protocol check; no timeout; no Google/Outlook OAuth |
| Pinterest | Public `.rss` feeds + optional OAuth v5 | Grid/single/slides modes, board/profile RSS without login, followed accounts via user developer app | OAuth requires users to create their own Pinterest developer app and enter secret |
| Keep Watching | DOM/meta scraping CS on Prime Video, Netflix, JioHotstar | Title, season/episode, poster, progress bar, resume URL, dismiss | Fragile against streaming SPA DOM updates; `watch-prime.js` duplicates `watch-core.js` logic; polling intervals run on browse pages too |
| 3D Wallpaper Engine | Hugging Face ONNX download + `ort.wasm.min.mjs` | Local depth estimation, foreground cutout, brush editing, clock look saving | 27 MB model download + 14.85 MB bundled WASM; single-threaded WASM (no COOP/COEP) |
| GitHub Updater | `api.github.com/repos/rahul-codes-insta/better-tab/releases/latest` | Daily check, toast notice, File System Access API staged update | Coupled to upstream BetterTab repo and `manifest.name === 'BetterTab'` |

---

## 9. Potential Performance Issues, Bugs & Technical Debt

### 9.1 Bugs Found in Existing Code

| Severity | File & Line(s) | Bug Description | Impact |
| --- | --- | --- | --- |
| **High** | `js/app.js:1763` | `exportBackup()` does not strip `wx:coords` (GPS coordinates) and exports `watch:*`, `wx:cache`, `broken:state` even though `checkBackup()` drops them on import. | Privacy leak in exported JSON backups; misleading backup contents. |
| **High** | `js/updates.js:10`, `js/updater.js:62,207,270,284` | Hardcoded upstream repo (`rahul-codes-insta/better-tab`), zip name (`BetterTab.zip`), and `manifest.name === 'BetterTab'` checks. | Renaming extension to `DevTab` breaks update checks and in-place updates; could pull upstream BetterTab alerts. |
| **Medium** | `js/widgets.js:182–188` | To-do `dblclick` blindly flips `it.done = !it.done` assuming the first click toggled it. | Synthetic dblclick or rapid multi-click can invert task completion state unexpectedly. |
| **Medium** | `js/widgets.js:199–206` | To-do drag-drop onto itself does not guard `arr.indexOf(it) === -1` after removing `moved`. | `splice(-1, 0, moved)` moves the dropped task to second-to-last instead of leaving it in place. |
| **Medium** | `js/widgets.js:489–491` | App folder drag-drop computes `const ids = mine().filter(...)` and assigns `d.ids = ids`. | Silently deletes IDs of apps belonging to other modes (violates comment at line 439). Also lacks self-drop guard. |
| **Medium** | `js/widgets-more.js:610` | Events (`agenda`) widget sets `a.href = ev.url` directly from external ICS feed without verifying `http:`/`https:` scheme. | Malicious ICS feed could inject `javascript:` link. |
| **Medium** | `js/widgets-more.js:750` | GitHub widget interpolates `x.date` from scraped HTML directly into `title="${x.date}"` inside `innerHTML`. | Potential attribute injection / XSS if upstream HTML changes unexpectedly. |
| **Medium** | `js/app.js:862, 902` | Dock context menu `swap-mode` uses `state.profiles.find((p) => p.id !== state.activeProfile)`. | When 3–5 modes exist, dock apps can only be moved to the first other mode (unlike widgets which have a submenu). |
| **Medium** | `js/widgets-more.js:239–268` | Pomodoro `finish()` only advances one phase if timer expired while tab was closed, plays chime retroactively hours later, and never resets `d.today` if tab stays open past midnight. | Inaccurate timer recovery & unexpected sound when opening a tab hours later. |
| **Low** | `js/app.js:1320` | Unticking an app in the Popular apps sheet removes it from `profile().apps` without calling `store.remove('icon:' + app.id)` or clearing `iconCache`. | Orphaned base64 icon data accumulates in `chrome.storage.local`. |
| **Low** | `js/app.js:1046–1050` | Editing an app and saving while `draft.icon` is `null` overwrites `app.icon = null` without clearing `icon:<id>`. | Orphaned icon storage entry until re-fetched. |
| **Low** | `js/app.js:2847` | `if (state !== got.state || firstNotes)` misses persisting in-place migrations performed by `normalize()` when `notesAdded` was already true. | Migrations re-run on every new tab load until another save occurs. |
| **Low** | `js/team-widgets.js:175` | `glProject()` builds `new RegExp(...)` from unescaped `host` string. | Dots match any character; malformed host regex could throw. |
| **Low** | `js/app.js:676`, `js/widgets.js:115, 2044` | Unescaped `app.id` / `w.id` / `host` interpolated in `querySelector` / `querySelectorAll` (e.g. `app.js:1150`). | Minor fragility with special IDs (`CSS.escape` already used in `showIcon`). |
| **Low** | `js/widgets-more.js:137, 149` | GitHub contributions cache uses `localStorage` directly instead of `store.js`. | Inconsistent storage layer; skipped by `store.getAll()`/`store.clear()` in extension fallback contexts. |
| **Low** | `js/widgets-more.js:554` | `agenda` defines local `dayKey` shadowing module-level `dayKey` with different format (`YYYY-M-D` vs `YYYY-MM-DD`). | Confusing and bug-prone if shared later. |
| **Low** | `js/app.js:1898` | Deleting the currently active custom mode hardcodes `switchMode('chill')`. | Fragile if default mode IDs ever change. |

### 9.2 Performance Bottlenecks

1. **Eager Bundle Loading on Every New Tab:** `app.js` (136 KB) statically imports `widgets.js` (110 KB), `widgets-more.js` (58 KB), `team-widgets.js` (31 KB), `pinterest.js`, `google-widget.js`, `updater.js`, `unzip.js`, and `styles.css` (181 KB) — even when a user has zero widgets mounted. Lazy-loading heavy widget modules and updater/unzip can cut new-tab startup parsing significantly.
2. **Unconditional Pomodoro Interval:** `setInterval(..., 250)` calls `paint()` (DOM text/style/SVG updates) 4×/sec even when the timer is paused.
3. **Uncleaned `ResizeObserver` & Listener Leaks:** `pomodoro`, `notes`, `calendar`, `github`, `todo`, `engine.js`, and `settings-ui.js` create `ResizeObserver`s without calling `.disconnect()` when widgets are replaced by `refresh(w)` or mode switches. `pomoSkip` Map and `notesWidgets` Set retain stale refs until next invocation.
4. **In-Memory-Only Integration Caches:** `icsCache`, `wxCache`, GitLab/Jira `memo`, `pinMemo`, and Pinterest `feedCache` vanish on every new tab load, causing repeated network calls across tabs.
5. **Missing Request Timeouts:** `fetch()` calls in `weather.js`, `widgets-more.js` (ICS, GitHub), `team-widgets.js` (GitLab, Jira), and `pinterest.js` lack `AbortController` timeouts (unlike `icons.js`, `background.js`, `google-widget.js`, `updates.js`).
6. **Streaming Content Script Polling:** `watch-prime.js`, `watch-netflix.js`, and `watch-hotstar.js` run `setInterval` loops every 1–4 s on browse/watch pages continuously.
7. **Unused Static Fonts:** 7 static `.woff2` files (~122 KB) in `assets/fonts/` are unused; only the 2 variable `.woff2` files are loaded.
8. **Duplicate Logic:** `watch-prime.js` duplicates `alive()`, `clean()`, `norm()`, `parseEpisode()`, `mainVideo()`, and `save()` from `watch-core.js` instead of sharing `watch-core.js`.
9. **Grid Packing O(N²):** `renderGrid()` rebuilds `takenBy(placed)` from scratch inside the loop (fine for <20 widgets; easy to maintain incrementally later).
10. **First-Paint Hold Delay:** Clock and widgets stay hidden (`.clock-hold`, `.w-hold`) until wallpapers/fonts/dock settle (up to 1500 ms fallback).

---

## 10. Proposed DevTab Implementation Roadmap (Aligned with Existing Architecture)

Keep the **vanilla ES module MV3 architecture** (no framework migration). Gradually extract/introduce focused modules inside `js/` while preserving all imports and storage compatibility:

| Phase | Goal | Key Additions / Changes |
| --- | --- | --- |
| **Phase 1 — Foundation & Branding** | DevTab identity, design tokens, theme system | Rebrand user-facing strings & icons/logos (`manifest.json`, `newtab.html`, `engine.html`, `README.md`, keep MIT `LICENSE` + upstream attribution). Disable/gate upstream `updates.js`/`updater.js` auto-pull. Introduce CSS design tokens (`--bg`, `--surface`, `--border`, `--text`, `--accent`, etc.) supporting Dark / Light / System / custom accent across `styles.css`, `engine.css`, and `ui-dialog.js`. Add `js/core/migrations.js` wrapper (versioned, non-destructive) & fix backup privacy leak (`wx:coords`, `watch:*`). |
| **Phase 2 — UI Redesign** | Minimal, dense developer dashboard | Refine homepage hierarchy, compact widget chrome, refined dock/drawer, cleaner tabbed/searchable settings panel, improved responsive breakpoints & keyboard focus styles. |
| **Phase 3 — Productivity Upgrade** | Upgrade existing productivity tools + command palette | **To-do:** multiple lists, priorities, due dates, categories, descriptions, overdue indicators, filtering/sorting, quick-add (fix dblclick & DnD bugs). **Notes:** search, rename, pin/star, timestamps, quick capture. **Pomodoro:** multi-phase catch-up on reopen, midnight reset, browser notification option, focus mode, daily stats, stop 250ms loop when paused. **Calendar/Events:** multiple ICS feeds, persistent cache, `RRULE` recurrence expansion, `URL:` protocol check, today/week overview (keep architecture ready for future OAuth). **Command Palette:** Raycast-inspired launcher + configurable non-conflicting shortcuts. |
| **Phase 4 — Developer Workspace** | Enhanced GitHub & new Project Tracker + folders | **GitHub widget:** avatar, contribution graph, total, streak, public/pinned repos, stars, language, activity, open PRs/issues, optional fine-grained PAT auth (never hardcoded), rate-limit handling, persistent cache via `store.js`, fix XSS escaping, more sizes. **Developer Project Tracker (new widget `projects`):** CRUD, repo/deployment URLs, category, status (`Planning`/`Active`/`Paused`/`Completed`/`Archived`), dates, progress %, stack tags, notes, links, card/list views, search & filters, clean empty onboarding. **App Folders:** custom icon/color, drag-and-drop between folders, preserve cross-mode app IDs, dock `"Move to …"` submenu for >2 modes. |
| **Phase 5 — Personalisation** | Wallpaper manager, profiles & themes | Wallpaper categories, favourites, previews, restore defaults, brightness/position/rotation controls, improved 3D Engine loading/error states, per-profile layouts & shortcuts, **Settings → Favicon** (`DevTab Default`, `Custom Icon` upload, `Browser Default` fallback), remove unused static fonts. |
| **Phase 6 — AI & Integrations** | AI search launcher & integration hardening | AI slash shortcuts (`/gpt`, `/claude`, `/gemini`, `/perplexity`, `/github`, `/youtube`, `/google`), custom shortcuts, search history toggle & preferences, persistent caches + `AbortController` timeouts across GitLab/Jira/Calendar/Weather/GitHub, optional `js/watch-prime.js` refactor onto `watch-core.js`. |
| **Phase 7 — QA & Release** | Regression testing, perf & GitHub release prep | Full manual/viewport/console/SW verification, lazy-load heavy modules, review manifest permissions, update `README.md` / `ARCHITECTURE.md` / `CHANGELOG.md`, screenshots, prepare release package. |

---

## 11. Feature Preservation Checklist

All items below **must remain functional** throughout the DevTab transformation unless explicitly approved for removal:

- [ ] Custom Chrome MV3 new-tab replacement (`chrome_url_overrides.newtab`)
- [ ] Hero clock behind wallpaper foreground cutout + topbar mini clock mode
- [ ] Date readout + 12/24-hour global format (`timefmt.js`)
- [ ] Clock position, size, weight, fade, auto/dark/white/wallpaper-palette/custom color (per wallpaper per mode)
- [ ] Light-wallpaper automatic dark-text contrast detection (`wall-light-top` / `wall-light-bottom`)
- [ ] Header weather readout (Open-Meteo, °C/°F, geolocation or city search)
- [ ] Night mode dim toggle
- [ ] Built-in layered wallpapers (Dusk, Glen, Mist, Mountains) + user photo upload + wallpaper blur + crossfade
- [ ] 3D Wallpaper Engine (downloadable ONNX Depth Anything V2 Small model, removal, depth/softness sliders, brush add/erase, save layered wallpaper)
- [ ] App dock (Bar & Drawer styles), drag-to-reorder, keyboard navigation, tooltips, context menu, open in new tab, scale & count sliders
- [ ] Add/edit/remove apps, automatic 6-step icon discovery (incl. optional Brandfetch client ID), custom URL/file icons, Popular picks sheet
- [ ] Built-in Notes app overlay (`#notes` tile, starring, FLIP animations, shortcuts, cross-tab sync)
- [ ] Unified search bar (15 engines, fuzzy app match, type-anywhere `/`, Shift+Enter, per-mode visibility)
- [ ] Modes/Profiles (Chill, Work, up to 5 modes, animated switcher, compact mobile collapse, optional `splitModes`)
- [ ] All 14 existing widget types:
  - [ ] `todo` (To-do)
  - [ ] `worldclock` (World clock)
  - [ ] `folder` (App folder — Expanded & Compact popup layouts)
  - [ ] `pinterest` (Pinterest — RSS links & OAuth v5 account mode)
  - [ ] `pomodoro` (Pomodoro — edge ring, dots, task, presets, auto-advance, chime)
  - [ ] `notes` (Notes preview widget)
  - [ ] `capture` (Sticky note — 8 pastel colors)
  - [ ] `calendar` (Calendar — weekly/monthly + marked days)
  - [ ] `agenda` (Events — ICS calendar feed)
  - [ ] `github` (GitHub contributions graph)
  - [ ] `forecast` (Weather forecast widget)
  - [ ] `gitlab` (GitLab widget — MRs, issues, to-dos, pipelines, self-hosted host)
  - [ ] `jira` (Jira widget — sprint/issues/JQL, status grouping, badges)
  - [ ] `gaccounts` (Gmail accounts via MV3 background SW + DNR rule)
- [ ] Widget grid & free placement, snap-to-grid toggle, horizontal scroll with fade masks, cross-mode move, appearance themes (Default/Glass/Dark/Clear)
- [ ] Keep Watching streaming integrations (Prime Video, Netflix, JioHotstar) — optional, configurable per service & per mode
- [ ] Dynamic declarative settings panel with Advanced toggle and popover `ⓘ` hints
- [ ] Backup export/import (with strict allowlist validation) and Reset everything
- [ ] Recovery dialog (`showRecovery`) if `boot()` fails

---

## 12. Files Likely to Require Modification (and Branding Classification)

### A. User-Facing Branding & Metadata (Phase 1)
- `manifest.json` — `name`, `description` (review icons; keep `permissions`, `content_security_policy`, `content_scripts`, `chrome_url_overrides`).
- `newtab.html` — `<title>`, labels/copy (keep DOM IDs or update cleanly alongside `app.js`).
- `engine.html` — branding/copy.
- `assets/icon16.png`, `assets/icon32.png`, `assets/icon48.png`, `assets/icon128.png`, `assets/favicon.png`, `assets/logo.png` — new DevTab icon system.
- `js/app.js` — user-facing `"BetterTab"` strings (About section lines 1696/1710/1720, Reset dialog line 1779, Update card lines 2762/2785/2798–2799/2835, Recovery dialog lines 2913/2921, backup filename line 1772).
- `js/quiet-errors.js` — console debug prefix `[BetterTab]` → `[DevTab]`.
- `js/pinterest.js` (line 114), `js/widgets.js` (line 835) — error text mentioning `BetterTab`.
- `README.md` — rebrand to DevTab while **preserving upstream attribution** to BetterTab / Rahul Codes (`https://github.com/rahul-codes-insta/better-tab`).
- `LICENSE` — **DO NOT REMOVE.** Keep original MIT License and `Copyright (c) 2026 Rahul Codes`.

### B. Internal Compatibility References (Preserve or Migrate Carefully)
- `js/wallstore.js` — `DB_NAME = 'bettertab'`, `CACHE = 'bettertab-engine-v2'` (keep reading existing DB/cache so user wallpapers and downloaded 27 MB model survive!).
- `js/app.js` — `exportBackup()` field `{ betterTab: 1 }` (maintain backward-compatible import in `checkBackup()`).
- `js/app.js` & `js/engine.js` — `postMessage` types `bettertab-engine-close` and `bettertab-engine-saved` (update together only if changing both sides).
- `js/watch-core.js`, `js/watch-netflix.js`, `js/watch-hotstar.js`, `js/watch-prime.js` — globals `window.BetterTabWatch`, `__betterTab*` (internal content-script guards; safe to keep or rename atomically).
- `js/updates.js` & `js/updater.js` — `REPO`, `RELEASE_ZIP`, `DB = 'bettertab-updater'`, `STAGING`/`BACKUP`, `UPDATE_LOCK`, and 4 `m.name !== 'BetterTab'` checks (**disable or redirect cleanly** so DevTab never checks/pulls upstream BetterTab releases).

### C. Architecture, Theme & Feature Work (Phases 1–6)
- `styles.css`, `engine.css`, `js/ui-dialog.js` — CSS design tokens, light/dark/system themes, compact DevTab UI.
- `js/app.js` — theme settings, backup fix (`wx:coords`), `swap-mode` submenu, popular-app icon cleanup, `normalize()` persistence fix, command palette hook, DevTab `projects` widget onboarding.
- `js/widgets.js` — `todo` upgrade (and dblclick/DnD bug fixes), `folder` upgrade (and cross-mode ID bug fix), `ResizeObserver` cleanup / `unmount()` hook, new `projects` widget registration.
- `js/widgets-more.js` — `pomodoro` upgrade (multi-phase catch-up, notifications, focus mode, midnight reset, efficient timer), `agenda` upgrade (multiple ICS feeds, persistent cache, `RRULE`, protocol check, timeout), `github` upgrade (full developer widget, `store.js` cache, XSS fix, optional PAT), `forecast` persistent cache & timeout.
- `js/notes.js` — search, rename, quick capture, pin enhancements.
- `js/search.js` — AI slash shortcuts (`/gpt`, `/claude`, `/gemini`, `/perplexity`, `/github`, etc.), custom shortcuts, history settings.
- `js/team-widgets.js` — persistent cache, `AbortController` timeouts, `glProject` regex escape fix.
- `js/watch-prime.js` — optional refactor onto `js/watch-core.js` (Phase 6).
- New modules (introduced incrementally in Phases 3–6): e.g. `js/projects.js` (or `js/widgets/projects.js`), `js/command-palette.js`, `js/github-api.js`, `js/core/migrations.js`.
- `assets/fonts/` — optionally prune the 7 unused static `.woff2` files in Phase 5/7.

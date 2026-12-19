# Changelog

## Phase 7 — Final QA, Security Audit, Performance & Release Prep (2026-12-19)

### Fixed
- **Pinterest RSS URL sanitization (`js/widgets.js`):** Validated external RSS `p.link` and `p.img` strictly with `safeHttpUrl()` and added `rel="noopener noreferrer"` before rendering pin cards.

### Release & Documentation
- Created `docs/PHASE7_IMPLEMENTATION_PLAN.md`, `docs/SECURITY_AUDIT.md`, `docs/PERFORMANCE_AUDIT.md`, `docs/INSTALLATION.md`, `docs/PRIVACY.md`, `docs/RELEASE_CHECKLIST.md`, and `docs/PHASE7_QA_REPORT.md`.
- Updated `README.md` and `docs/EXISTING_FEATURES_AUDIT.md`.
- Built and independently validated release candidate archive: `dist/DevTab-1.0.1-rc1.zip` (`72` files, `8.07 MB`, excludes `docs/`, `.gitignore`, and 7 unused static `.woff2` fonts; preserves `LICENSE` and `vendor/ort/NOTICE.txt`).
- Retained version `1.0.1` pending final manual Google Chrome QA pass.

## Phase 6 — AI Intelligence & Integrations (2026-12-19)

### Added
- Docs: `docs/PHASE6_IMPLEMENTATION_PLAN.md`, `docs/PHASE6_QA_REPORT.md`, `docs/AI_PRIVACY_AND_SECURITY.md`, `docs/AI_PROVIDER_SETUP.md`.
- `js/ai-service.js` — Provider-independent AI service layer (`OpenAI-compatible`, `Google Gemini`, `Custom HTTPS / localhost`) with strict endpoint validation, `AbortController` `25s` timeout + manual cancel, `401`/`403`/`429` error handling, token usage tracking, unconfigured fallback (zero fake replies), and separate `ai:config` / `ai:history` local storage (excluded from backups).
- `js/ai-router.js` — Explicit slash-command router for external AI/web launchers (`/gpt`, `/claude`, `/gemini`, `/perplexity`/`/px`, `/github`/`/gh`, `/youtube`/`/yt`, `/google`/`/g`) and local DevTab commands (`/ai`, `/tasks`, `/overdue`, `/projects`, `/task`), plus `TASK_DRAFT:` parser.
- `js/ai-context.js` — Strict opt-in context minimiser (all 4 source flags default `false`; never dumps full state or secret ICS URLs).
- `js/ai-assistant.js` — Lazy-loaded compact slide-over AI drawer (zero startup cost when AI is disabled) with safe DOM code-block rendering (`textContent` only), quick productivity & developer workflow chips, **Stop** cancel control, and explicit **Approve & Save / Discard** draft task cards.
- **`Settings → AI` (`js/app.js`, `devtab.css`):** Opt-in enable toggle (`aiEnabled: false` default), provider/model/endpoint/key setup, **Test connection**, usage counter, per-source context toggles, opt-in conversation history, **Clear history**, and **Disconnect provider**.
- `widgets.addTodoDraft(draft)` bridge in `js/widgets.js` for approved AI task drafts.
- Search bar slash-command hook in `js/search.js` (ordinary searches remain untouched).

### Compatibility & Security
- Zero hardcoded API keys, zero new permissions, zero new dependencies, zero `innerHTML` for AI output or prompts.
- All 15 widget types, `state`, `notes`, `icon:*`, IndexedDB `bettertab` v1, Cache Storage `bettertab-engine-v2`, `LICENSE`, Rahul Codes attribution, and Phases 1–5 features remain intact.

## Phase 5 — Personalisation & Customisation (2026-12-19)

### Added
- `docs/PHASE5_IMPLEMENTATION_PLAN.md` & `docs/PHASE5_QA_REPORT.md`.
- `js/personalisation.js` — Pure, unit-testable helpers for New Tab Favicon validation (raster magic bytes + strict active-content SVG sanitization), dynamic `<link rel="icon">` management, wallpaper file validation (`JPG`/`PNG`/`WebP`, `<= 25 MB`), safe personalisation resets, and lightweight Look Presets.
- **`Settings → Appearance → New Tab Favicon` (`js/app.js`, `devtab.css`):**
  - **DevTab Default** (`default`, existing/new default): official `assets/favicon.png`.
  - **Custom Icon** (`custom`): upload PNG/ICO/SVG/JPG/WebP (`<= 512 KB`) stored in `chrome.storage.local` under `custom:favicon` (separate from `state`), live thumbnail preview, Replace/Reset buttons, safe magic-byte + SVG active-content checks, cross-tab sync, and automatic fallback to DevTab Default if missing/corrupt.
  - **Browser Default** (`browser`): removes custom `link[rel~="icon"]` elements from `newtab.html` so Chrome chooses its own fallback appearance (explicitly documented as browser-controlled).
- **Look Presets (`Settings → Appearance`):** Save, apply, and delete up to 6 reusable snapshots of `{ theme, accentColor, faviconMode, wallBlur, wallBrightness, barStyle, barScale }`, completely separate from Chill/Work modes.
- **Wallpaper brightness slider (`Settings → Wallpaper`, Advanced):** `50–130%` (default `100%`) composed cleanly with `--wall-blur`.
- **Wallpaper upload pre-validation:** Checks allowed MIME/extension, non-empty size, and `<= 25 MB` cap with clear user error messages before decoding.
- **Safe non-destructive resets** (with confirmation modals):
  - **Reset appearance** (`theme`, `accentColor`, `faviconMode`).
  - **Reset wallpaper effects** (`wallBlur`, `wallBrightness`).
  - **Reset search preferences** (`searchEngine`, `searchApps`, `searchNewTab`, `searchRemember`, `searchAnywhere`, `searchHints`).
  - **Reset personalisation** (appearance, wallpaper effects, bar style/count/size, widget visibility, productivity strip, night mode) — **never deletes tasks, notes, projects, apps, wallpapers, or integrations**.
- **Widget visibility toggle** surfaced inside `Settings → Widgets` (`Show widgets`).

### Compatibility Preserved
- Existing storage keys (`state`, `notes`, `icon:*`), IndexedDB `bettertab` v1, Cache Storage `bettertab-engine-v2`, all 15 widget types, all 15 search engines, Chill/Work modes, 3D Wallpaper Engine, `LICENSE`, Rahul Codes attribution, zero new permissions, and updater isolation remain intact.
- `custom:favicon` is strictly excluded from `exportBackup()`'s allowlist; `faviconMode`, `wallBrightness`, and `lookPresets` round-trip safely inside `state`.

## Phase 4 — Developer Workspace (2026-12-19)

### Added
- `docs/PHASE4_IMPLEMENTATION_PLAN.md` — Pre-implementation audit and plan for Developer Workspace.
- `docs/PHASE4_QA_REPORT.md` — Phase 4 automated test report, security notes, and manual Chrome checklist.
- `js/dev-helpers.js` — Pure, unit-testable Developer Workspace helpers (`escapeRegExp`, `isValidGhUsername`, `safeGhDate`, `parseGitHubRepos`, `parseGitHubProfile`, `reorderFolderIds`, `moveDockAppToMode`, `PROJECT_STATUSES`, `normalizeProject`, `filterProjects`, `statusLabelOf`).
- `js/projects-widget.js` — New local-first **Projects** widget (`type: 'projects'`, sizes `2x4`/`4x2`/`4x4`): add/edit/delete projects, status (`Planning`, `In Progress`, `On Hold`, `Completed`), stack tags, safe `http:`/`https:` repo & live URLs, start date & deadline, optional user-entered progress (`0–100%`, omitted if unset), notes, search, status filter, clean empty state, and automatic backup/restore persistence inside `state.profiles[].widgets`.
- **GitHub widget (`js/widgets-more.js`):** Optional **Repos** and **Both** views via public unauthenticated GitHub REST API (no fake data, graceful `403`/`429` rate-limit messages), inline **Refresh** button with last-updated tooltip, `10s` `AbortController` timeout, `2x4`/`4x2`/`4x4` size support, and disconnected `ResizeObserver`.

### Fixed
- **GitHub XSS & storage (`js/widgets-more.js`, `js/dev-helpers.js`):** Replaced raw `innerHTML` `title="${x.date}"` interpolation with safe DOM creation (`createElement` + `setAttribute` + `safeGhDate`); migrated cache from raw `localStorage` (`gh:*`) to `store.js` (`ghcache:*`, excluded from backups) with one-time cleanup of old `localStorage` entries.
- **GitLab & Jira hardening (`js/team-widgets.js`):** Validated all row/action URLs via `safeHttpUrl()` (unsafe URLs render as non-clickable `.tw-nolink` rows), escaped host in `glProject()` with `escapeRegExp()`, added `12s` `AbortController` timeouts, `429` rate-limit messages, and last-updated tooltip on Refresh.
- **App Folder cross-mode drop bug (`js/widgets.js`):** Fixed HTML5 drop overwrite (`d.ids = mine().filter(...)`) with `reorderFolderIds()`, preserving hidden app IDs from other modes, deduplicating, and guarding self-drops/invalid drops.
- **Dock multi-mode `swap-mode` bug (`js/app.js`):** Replaced single hardcoded target mode with dynamic target handling across 2–5 modes (in-place submenu when >2 modes, hidden when only 1 mode) using safe `moveDockAppToMode()`.

### Compatibility Preserved
- All 14 existing widget types preserved (now **15** with `projects`), `state`, `notes`, `icon:*`, IndexedDB `bettertab`, Cache Storage `bettertab-engine-v2`, `LICENSE`, Rahul Codes attribution, zero new permissions, and updater isolation remain intact.

## Phase 3 — Productivity Upgrade (2026-12-19)

### Added
- `js/productivity.js` — Pure, unit-testable helper module for safe URL validation (`safeHttpUrl`), To-do normalization/due/filter/safe-reorder helpers, timestamp-based Pomodoro catch-up & midnight rollover engine (`pomoAdvance`, `pomoNextTickMs`), Notes filtering (`filterNotes`), and local-only productivity overview stats (`computeProductivityStats`).
- **To-do widget (`js/widgets.js`):**
  - Optional task priority (`Low` / `Medium` / `High`), due dates with `Today` / `Tomorrow` / `Xd overdue` badges, categories, and expandable descriptions via compact inline editor.
  - `All` / `Active` / `Done` filter bar with completion counter (`done/total`) and per-filter empty states.
  - Optional **Sort by priority** setting and **Filters** chip.
  - 5-second non-blocking **Undo** bar after deleting a task.
  - `doneAt` day-key recording for daily completed-task statistics.
- **Pomodoro widget (`js/widgets-more.js`):**
  - Total daily focus duration display (`todayMinutes`), inline session-completion notice banner, and brief `document.title` completion cue (no extra `notifications` permission added).
  - Visibility-aware catch-up and cleanup (disconnects `ResizeObserver`, clears timers on unmount/hide).
- **Notes overlay (`js/notes.js`) & Notes widget (`js/widgets-more.js`):**
  - Live search bar with clear button and empty state in both the overlay (`Ctrl/⌘+F`) and widget header.
  - Subtle `Saving…` / `Saved` indicator and flush-on-`pagehide`/`visibilitychange`.
  - Lightweight markdown-friendly shortcuts (`Tab` indents 2 spaces, `Ctrl/⌘+B` bold, `Ctrl/⌘+I` italic, `Ctrl/⌘+K` inline code).
  - Exported `addNoteFromCapture()` for Quick Capture integration.
- **Quick Capture / Sticky note (`js/widgets-more.js`):**
  - Compact hover/focus action bar with **+ To-do**, **→ Note**, **Recent** history drawer (last 5 promoted snippets with restore/delete), `Saving…`/`Saved` cue, and `Ctrl/⌘+Enter` save flush.
- **Calendar & Agenda (`js/widgets-more.js`):**
  - **Today** jump button on both Calendar and Agenda.
  - Agenda **Refresh** button, last-updated tooltip, `10s` `AbortController` timeout, and error **Retry** action.
- **Optional Productivity Overview (`js/app.js`, `devtab.css`):**
  - `Settings → Widgets → Show productivity overview` (`productivityStrip: false` default): ultra-compact local-only topbar summary pill showing tasks done today, tasks remaining, overdue count, and focus sessions/minutes.

### Fixed
- **To-do `dblclick` blind toggle** (`js/widgets.js`): now only undoes completion if the first click of the double-click actually toggled it.
- **To-do self-drop / `-1` splice bug** (`js/widgets.js`): replaced with safe `reorderArray()` and `stopPropagation()` so task reordering never triggers widget-level dragging.
- **Pomodoro 250ms idle repaint loop, single-phase catch-up, retroactive chime & midnight rollover** (`js/widgets-more.js`, `js/productivity.js`): replaced with second-aligned `setTimeout` active only while running, timestamp-driven multi-phase catch-up with `maxSteps = 20` cap, `liveGraceMs = 15000` chime gating, and completion-timestamp midnight rollover.
- **Agenda unsafe URL protocol XSS risk** (`js/widgets-more.js`, `js/productivity.js`): validates `ev.url` strictly with `safeHttpUrl()` (`http:` / `https:` only); unsafe schemes render as non-clickable rows. Also normalized `icsCache` keys via `safeHttpUrl()`.
- **Leaked `ResizeObserver` instances** in To-do, Pomodoro, Notes widget, and Calendar widget (now disconnected when `!body.isConnected`).

### Compatibility Preserved
- Existing storage keys (`state`, `notes`, `icon:*`), IndexedDB `bettertab`, Cache Storage `bettertab-engine-v2`, all 14 widget types, manifest permissions (zero new permissions), and updater isolation remain intact.
- All new fields are optional with safe defaults; legacy BetterTab backups and tasks/notes continue working without destructive migration.

## Phase 2 — UI Redesign & Widget Drag & Drop (2026-12-19)

### Added
- `devtab.css` — Dedicated Phase 2 design system layered after `styles.css` with spacing/radius tokens, crisp topbar/search/dock/drawer/widget polish, accessible focus indicators, responsive breakpoints (`1280×720`, `1366×768`, `1440×900`, `1920×1080`, narrow split-screen), and `prefers-reduced-motion` support.
- `js/widget-layout.js` — Pure, unit-testable grid layout & rearrangement planner (`CELLS`, `cellsOf`, `rectsOverlap`, `takenBy`, `fitsAt`, `nearestSpot`, `planMove`, `stepMove`).
- **Hold & Drag Widget Rearrangement** in `js/widgets.js`:
  - Discoverable `.w-drag-handle` button on every widget (including floating hover/focus handle pill on `no-name` widgets).
  - Pointer-event drag with activation delay (`HOLD = 240 ms` on widget body, `LIFT = 5 px` on handle/header/14px border) that preserves clicks/inputs/scrollbars inside widgets.
  - Live non-destructive reflow preview (`.w-displaced` CSS transform glide + accent-dashed `.w-slot` destination placeholder) with swap-first then nearest-free placement.
  - Horizontal edge auto-scroll via `requestAnimationFrame` only while dragging near scrollable edges.
  - Safe cancellation on `Escape`, `pointercancel`, `window` `blur`, and hidden `visibilitychange`.
  - **Accessibility & non-drag alternatives:** keyboard Arrow key repositioning on focused `.w-drag-handle`, right-click **Position…** submenu (`Move left` / `Move right` / `Move up` / `Move down`), and `aria-live="polite"` status announcer (`.w-sr-status`).
  - Reuses existing `gx`, `gy`, `size`, `dock`, `x`, `y`, and `save()` persistence without overwriting widget `data`, configs, or per-mode layouts.
- **Redesigned Settings navigation** in `js/settings-ui.js`: two-column layout with category sidebar (`role="tablist"` + Arrow key navigation), live search/filter box, active category pane, clear empty state, and responsive horizontal tab bar on narrow windows (`<= 720px`). Preserves the declarative `SETTINGS` schema unchanged.

### Changed
- `newtab.html` links `devtab.css` after `styles.css`.
- `js/app.js` calls `settingsUI.refresh()` when the Advanced toggle changes so active section and search results stay in sync.
- Standardized widget theme surfaces (`glass`, `dark`, `clear`) to respect Dark, Light, and System themes and accent colours.

### QA Gate Fixes (Phase 2)
- Fixed floating `.w-head` drag-handle pill overlapping top-right controls on `no-name` widgets (`notes` `.nw-new`, `pomodoro` `.pm-skip`, `calendar` `.cal-gear`, `gitlab`/`jira` `.tw-refresh`, `gaccounts` `.gm-refresh`) by moving it to a compact top-center horizontal grabber pill (`devtab.css`).
- Fixed CSS specificity collision where `styles.css` `dialog.settings.show-adv .s-section.adv` and `.s-custom` / `.s-row.adv` `!important` rules kept inactive advanced sections visible across all tabs and prevented Settings search from hiding non-matching rows (`devtab.css`, `js/settings-ui.js`).
- Fixed Settings search ignoring `when: () => false` (`hidden`) rows and failing to expand/restore `.s-group` collapsibles containing matching nested settings (`js/settings-ui.js`).
- Fixed `dialog.settings` retaining desktop `margin: 24px 24px 24px auto` at `<= 720px`, pushing the dialog off-screen on narrow windows (`devtab.css`).
- Fixed `holdToLift()` leaving its capturing `click` suppressor active on `window` when a drag was cancelled (`Escape`/`pointercancel`/`blur`/`visibilitychange`), and prevented the 240ms hold timer from hijacking native HTML5 drag (`js/widgets.js`).
- Cached grid geometry during active drag, replaced O(n) `list.find()` inside `applyDisplacement()` with a `Map`, added an `ended` re-entrancy guard in `startMove()`, and wired `aria-controls` / `aria-labelledby` between Settings tabs and panels (`js/widgets.js`, `js/settings-ui.js`).

### Compatibility Preserved
- All 14 widget types, `state`, `notes`, `icon:*`, IndexedDB `bettertab`, Cache Storage `bettertab-engine-v2`, `LICENSE`, upstream attribution, and updater isolation remain intact.

## Phase 1 — Foundation & Branding (2026-12-19)

### Added
- `js/theme.js` — Shared theme & accent helper (`Dark`, `Light`, `System` OS preference, hex validation, luminance-based `--accent-contrast`, `watchSystemTheme`).
- **Settings → Appearance** section in `js/app.js` with Theme selector and Accent colour presets + custom picker (`theme: 'dark'`, `accentColor: '#6366f1'` safe defaults).
- DevTab brand assets: `assets/logo.png` (512×512), `assets/icon128.png`, `assets/icon48.png`, `assets/icon32.png`, `assets/icon16.png`, `assets/favicon.png`, and `assets/devtab-logo.svg`.
- `docs/EXISTING_FEATURES_AUDIT.md` — Complete Phase 0 audit and feature preservation checklist.

### Changed
- Rebranded user-facing metadata and copy from BetterTab to **DevTab** in `manifest.json`, `newtab.html`, `engine.html`, `js/app.js`, `js/quiet-errors.js`, `js/pinterest.js`, `js/widgets.js`, `js/updates.js`, `js/updater.js`, and `README.md`.
- Introduced reusable CSS design tokens (`--bg`, `--surface`, `--surface-elevated`, `--surface-card`, `--text`, `--text-secondary`, `--muted`, `--border`, `--border-subtle`, `--divider`, `--accent`, `--accent-contrast`, `--accent-soft`, `--accent-hover`, `--hover-bg`, `--hover-bg-strong`, `--focus-ring`, `--shadow-sm/md/lg`, `--backdrop`) across `styles.css`, `engine.css`, and `js/ui-dialog.js` with `[data-theme="dark"]` and `[data-theme="light"]` definitions.
- Wired `js/engine.js` to apply the active theme and accent colour inside the 3D Wallpaper Engine overlay.

### Security & Privacy
- **Isolated upstream updater:** `REPO` cleared in `js/updates.js` (`UPDATES_CONFIGURED = false`), `checkForUpdate()` returns `null` with zero network calls, `canUpdateInPlace()` returns `false`, and `installUpdate()` throws if invoked. No upstream BetterTab release checks or downloads occur.
- **Fixed backup privacy leaks:** `exportBackup()` in `js/app.js` now uses a strict allowlist exporting only `state` (with secret `agenda` ICS URLs removed), `notes`, and validated `icon:*` data URLs (`< 3 MB`). Excludes `wx:coords`, `wx:cache`, all `watch:*` records, `broken:state`, `popicons`, `gacc:*`, `gitlab:*`, `jira:*`, `pinterest:*`, `upd:*`, and any other unknown keys.

### QA Gate Fixes (Phase 1)
- Fixed Light-theme contrast defects in `styles.css` (`.w-menu` header/inputs/buttons/chips/stepper/city editor/Pinterest button, `.drawer`, `.dock-arrow`, `.empty b`, `.s-group-head`, `.adv` dot, `.engine-dd` / `.btn.engine-remove`, `.as-own` form, `.sr-results` / `.sr-menu` / `.sr-opt` / `.sr-app`, `.s-select`, `.w-icon` / `.w-count`, `.cc-swatch` active ring/focus outline, `.menu .ctx-title`) and `engine.css` (`.logo`, range track, `.check input`, `.progress`, `.cc-swatch`).
- Recorded **Settings → Favicon** (`DevTab Default` / `Custom Icon` / `Browser Default`) on the Phase 5 personalisation roadmap (not yet implemented).

### Compatibility Preserved
- `LICENSE` kept intact (`MIT License`, `Copyright (c) 2026 Rahul Codes`).
- Internal storage identifiers untouched: `chrome.storage.local` keys (`state`, `notes`, `icon:*`), IndexedDB `bettertab`, Cache Storage `bettertab-engine-v2`, `postMessage` types (`bettertab-engine-close`, `bettertab-engine-saved`), and content-script globals (`window.BetterTabWatch`, `__betterTab*`).
- `checkBackup()` remains backward-compatible with BetterTab JSON backups as well as DevTab backups (`devTab: 1`).

# DevTab — Phase 4 Implementation Plan: Developer Workspace

> **Pre-implementation audit completed:** 2026-12-19. No `.git` repository exists in either `BetterTab/` or `BetterTab/BetterTab/`. No new extension permissions or npm dependencies are required.

---

## 1. Current Implementation & Existing Defects

### 1.1 GitHub Widget (`js/widgets-more.js`)
- **Current:** Scrapes public `github.com/users/<user>/contributions` HTML; caches in raw `localStorage` under `gh:<user>` (30-minute TTL); `4x2` only; displays total contributions, streak, and heatmap grid.
- **Defects & gaps:**
  1. **Security (XSS):** `grid.innerHTML = shown.map((x) => \`<i class="l${Math.min(4, x.level)}" title="${x.date}"></i>\`).join('')` interpolates scraped `x.date` directly into HTML without escaping or safe DOM APIs.
  2. **Storage inconsistency:** Uses raw `localStorage` instead of `js/store.js` (`chrome.storage.local` key `ghcache:<user>`, automatically excluded from `exportBackup()`'s strict allowlist).
  3. **Reliability:** No `AbortController` timeout on fetch; no inline Refresh button; no cached/stale timestamp display; no `429`/rate-limit message; no profile/public repo access; `ResizeObserver` never disconnected on unmount; only `4x2` size supported.

### 1.2 GitLab & Jira Widgets (`js/team-widgets.js`)
- **Current:** REST API integration using `PRIVATE-TOKEN` (`gitlab:auth`) and Basic email+API token (`jira:auth`), excluded from backups, 15m auto-refresh, in-memory `memo` cache, `listShell` + `runList`.
- **Defects & gaps:**
  1. **URL safety:** `a.href = r.url` accepts API-returned URLs (`x.web_url`, `x.target_url`, `${auth.site}/browse/${it.key}`) without verifying `http:`/`https:` protocol via `safeHttpUrl()`.
  2. **Regex safety:** `glProject()` constructs `new RegExp('^' + host + '/')` without escaping regex metacharacters in `host`.
  3. **Timeouts & rate limits:** `gl()` and `jira()` lack `AbortController` timeouts (`12s`) and explicit `429` rate-limit messages.
  4. **Status clarity:** No subtle last-updated timestamp tooltip on the refresh button; `onCreate` / `Open Jira` doesn't guard `safeHttpUrl(a.site)`.
  5. **Observer/interval safety:** Interval properly checks `!body.isConnected`; keep untouched & preserve all existing views/settings.

### 1.3 Developer Project Tracker
- **Current:** Does **not** exist in the repository (`WIDGET_TYPES` has 14 types; none track software projects).
- **Proposed:** Add a lightweight, local-first **`projects`** widget (`Projects`) registered in `WIDGET_TYPES` (making 15 total widget types, preserving all 14 existing ones). Stored directly in `w.data.projects` inside `state.profiles[].widgets` so backup export/import, Chill/Work isolation, and drag-and-drop work automatically.

### 1.4 App Folder Cross-Mode Drop Bug (`js/widgets.js:489-491`)
- **Defect:** Inside `folder.mount()`, the HTML5 reorder `drop` handler computes `const ids = mine().filter(...)` and overwrites `d.ids = ids`. Because `mine()` filters out app IDs belonging to other modes, reordering inside a folder moved between Chill and Work **silently deletes** the other mode's app IDs. It also lacks a self-drop guard (`dragId === id`) and duplicate protection.

### 1.5 Dock Multi-Mode `swap-mode` Bug (`js/app.js:902-903, 941-947`)
- **Defect:** Dock context menu `"Move to …"` always grabs `state.profiles.find((p) => p.id !== state.activeProfile)` (only the first other mode). With 3–5 modes, users cannot choose the destination mode; with `modesOn()` false (single mode) or only 1 profile, `other` can be `undefined` and throw on `other.name` / `other.apps.push(...)`. Also lacks duplicate/empty checks and does not show a clean submenu like widgets do (`Move to…`).

---

## 2. Proposed Changes

1. **New pure helper module: `js/dev-helpers.js`**
   - `escapeRegExp(s)` — safe regex escaping for `glProject()`.
   - `reorderFolderIds(allIds, visibleIds, fromId, targetId, after)` — safe folder reorder preserving hidden cross-mode IDs, deduplicating, guarding self-drop/invalid IDs.
   - `moveDockAppToMode(sourceProfile, targetProfile, appId)` — safe cross-mode app transfer preventing duplicates, missing source/target crashes, and unrelated-mode mutations.
   - `normalizeProject(p)` / `projectProgress(p)` / `PROJECT_STATUSES` — schema validation (`Planning`, `In Progress`, `On Hold`, `Completed`), strict `safeHttpUrl()` check for `repoUrl`/`liveUrl`, safe tags/dates/notes.
   - `filterProjects(list, query, status)` — case-insensitive search + status filter.
   - `parseGitHubRepos(raw)` — safe normalization of public GitHub API repo records (`name`, `html_url`, `description`, `language`, `stargazers_count`, `updated_at`, `fork`), rejecting unsafe URLs.
   - `safeGhDate(s)` — validates `YYYY-MM-DD` for contribution cell titles.
   - `isValidGhUsername(u)` — strict GitHub username validator.

2. **GitHub Widget Upgrade (`js/widgets-more.js`)**
   - Build contribution grid cells strictly with `document.createElement('i')` + `className` + `setAttribute('title', safeGhDate(x.date))` — **zero `innerHTML` interpolation of external strings**.
   - Migrate cache from `localStorage` (`gh:<user>`) to `store.js` (`ghcache:<user>`, 30m TTL, auto-excluded from backup allowlist) with one-time cleanup of old `localStorage` entry on read.
   - Add optional public profile + top public repositories view (`d.view`: `'contrib' | 'repos' | 'both'`), using unauthenticated GitHub REST API (`api.github.com/users/<user>` & `/repos?sort=updated&per_page=8`) — **never invents fake data**, handles `403`/`429` rate limits gracefully with reset hint, and caches safely for 30 min.
   - Add inline Refresh button, last-updated tooltip, `10s` `AbortController` timeout, `Disconnect` state, `2x4`/`4x2`/`4x4` size support, and disconnected `ResizeObserver`.

3. **GitLab & Jira Hardening (`js/team-widgets.js`)**
   - Validate all row/action URLs via `safeHttpUrl()` (`x.web_url`, `x.target_url`, Jira browse URL, Open GitLab/Jira). Non-HTTP(S) links render as non-clickable `<div class="tw-row tw-nolink">`.
   - Escape host inside `glProject()` with `escapeRegExp()`.
   - Add `12s` `AbortController` timeouts and clear `429` rate-limit messages.
   - Add last-updated timestamp tooltip on the refresh button inside `listShell`.
   - Preserve all existing views, auth keys (`gitlab:auth`, `jira:auth`), and settings.

4. **New Widget: Developer Project Tracker (`js/projects-widget.js`, registered in `js/widgets.js`)**
   - Widget ID: `projects`, Display name: `Projects`, sizes: `2x4`, `4x2`, `4x4`.
   - Local-first CRUD stored inside `w.data.projects` (zero external account required, persists automatically across reloads and backup/restore).
   - Fields: `name`, `desc`, `status` (`planning`, `in_progress`, `on_hold`, `completed`), `stack` (comma-separated tags), `repoUrl`, `liveUrl`, `startDate`, `deadline`, `progress` (optional integer `0–100` shown **only** when explicitly provided by user — never fabricated!), `notes`.
   - Search, status filter pills, compact card/list layout, inline quick add/edit form inside widget, confirm-guarded delete, safe `safeHttpUrl()` links to Repo & Live deployment, clean onboarding empty state (no hardcoded personal projects!).

5. **App Folder Cross-Mode Fix (`js/widgets.js`)**
   - Replace `mine().filter(...)` overwrite in `folder.mount()` `drop` handler with `reorderFolderIds(d.ids, mine(), dragId, id, after)` so hidden cross-mode app IDs remain preserved in place, duplicates are removed, and self-drops/invalid drops are no-ops.

6. **Dock Multi-Mode `swap-mode` Fix (`js/app.js`)**
   - Dynamically populate `Move to …` for 2 modes, or show a clean submenu listing all other modes when 3–5 modes exist; hide item when only 1 mode is enabled.
   - Use `moveDockAppToMode(profile(), target, menuApp.id)` to prevent duplicates, crashes, or cross-mode corruption.

7. **Styling & Accessibility (`devtab.css`)**
   - Consistent styling for GitHub refresh/repos/rate-limit states, Project Tracker compact cards/form/filters, non-link `.tw-nolink` rows, Dark/Light/System theme contrast, `--accent`, visible focus rings, and `prefers-reduced-motion`.

---

## 3. Files Expected to Change / Create

- **Create:** `docs/PHASE4_IMPLEMENTATION_PLAN.md`, `js/dev-helpers.js`, `js/projects-widget.js`, `docs/PHASE4_QA_REPORT.md`
- **Modify:** `js/widgets-more.js`, `js/team-widgets.js`, `js/widgets.js`, `js/app.js`, `devtab.css`, `docs/EXISTING_FEATURES_AUDIT.md`, `docs/CHANGELOG.md`
- **Untouched:** `manifest.json` (no new permissions), `LICENSE`, `js/updates.js`, `js/updater.js`, `js/wallstore.js`, `js/engine.js`, content scripts, Phase 3 `js/productivity.js`/`js/notes.js`.

---

## 4. Security & Compatibility Considerations

- **No unsafe HTML injection:** All API-provided GitHub/GitLab/Jira strings and user-entered project fields use `textContent` / `setAttribute`.
- **Strict URL validation:** Every external link passes `safeHttpUrl()` (`http:` or `https:` only).
- **Backup privacy preserved:** `ghcache:*`, `gitlab:auth`, `jira:auth` remain strictly excluded from `exportBackup()`'s allowlist; `projects` inside `state.profiles[].widgets` round-trips cleanly.
- **Backward compatibility:** Existing 14 widget types, `state`, `notes`, `icon:*`, IndexedDB `bettertab`, Cache Storage `bettertab-engine-v2`, legacy BetterTab backups, Chill/Work isolation, and Phases 1–3 features are 100% preserved.

---

## 5. Verification Plan

1. `node --check` on all JS files (`32` total).
2. CSS brace balance on `styles.css`, `engine.css`, `devtab.css`.
3. Manifest & icon integrity validation.
4. Unit & regression tests covering `js/dev-helpers.js` (GitHub date/username/repo sanitizer, `escapeRegExp`, `reorderFolderIds` cross-mode preservation/self-drop/dedup/invalid drop, `moveDockAppToMode` 2–5 modes/empty/duplicate/isolation, Project Tracker CRUD/validation/filter/progress) + Phases 1–3 regressions (`productivity.js`, `widget-layout.js`, `theme.js`, `updates.js`/`updater.js`, `exportBackup`/`checkBackup`).
5. Clearly documented manual Chrome verification checklist in `docs/PHASE4_QA_REPORT.md`.

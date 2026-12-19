# DevTab — Phase 5 Implementation Plan: Personalisation & Customisation

> **Audit date:** 2026-12-19. No `.git` repository exists in `BetterTab/` or `BetterTab/BetterTab/`. No new extension permissions or npm dependencies are required.

---

## 1. Existing Personalisation Architecture & Gaps

| Area | Current State | Gaps / Opportunities |
|---|---|---|
| **Theme & Accent** (`js/theme.js`, `js/app.js`) | `Dark`, `Light`, `System` OS preference + 6 accent presets & custom hex color picker in `Settings → Appearance`. Applied dynamically to `newtab.html` and `engine.html`. | Add safe **Reset Appearance** action without touching tasks/notes/projects/integrations. |
| **New Tab Favicon** (`newtab.html:7`) | Hardcoded `<link rel="icon" type="image/png" href="assets/favicon.png">`. | **Missing:** `Settings → Appearance → New Tab Favicon` (`DevTab Default`, `Custom Icon`, `Browser Default`). |
| **Wallpapers** (`js/app.js`, `js/wallstore.js`) | 4 built-in layered scenes (`dusk`, `glen`, `mist`, `builtin` Mountains), photo upload (resized via `OffscreenCanvas` to 3840px JPEG + 360px thumb), IndexedDB `bettertab`, 3D Wallpaper Engine (`bettertab-engine-v2`), `wallBlur` slider. | `photoWallpaper()` lacks explicit file-type & file-size validation (`<= 25 MB`) and readable error messages before decoding. Add **Wallpaper brightness** adjustment (`wallBrightness`: `50–130%`, default `100%`) and **Reset wallpaper to default** button. |
| **Widgets** (`js/app.js`, `js/widgets.js`) | `widgetsFree`, `productivityStrip`, per-widget appearance (`own`/`glass`/`dark`/`clear`), sizes (`2x2`/`2x4`/`4x2`/`4x4`), hold-and-drag rearrangement, `widgetsShown` topbar toggle. | Surface `widgetsShown` toggle & safe **Reset personalisation** controls inside Settings clearly; no conflicting layout systems. |
| **Search** (`js/search.js`, `js/app.js`) | 15 engines, `searchEngine`, `searchRemember`, `searchApps`, `searchNewTab`, `searchAnywhere`, `searchHints`, per-mode `showSearch`. | Keep all 15 engines untouched; ensure **Reset search preferences** option doesn't erase user data. |
| **Safe Resets** (`js/app.js`) | Only full destructive `Reset everything` exists in Backup! | **Missing:** Non-destructive **Reset Appearance**, **Reset Personalisation**, and clear feedback toast/status confirming saves & resets without deleting tasks, notes, projects, apps, or integrations. |
| **Customisation Presets** | Chill/Work modes (`state.profiles`) already separate wallpapers, apps, widgets, and optional `splitModes`. | Add lightweight **Personalisation Presets** (`state.lookPresets`, max 6 saved snapshots of `{ theme, accentColor, wallBlur, wallBrightness, faviconMode, barScale, barStyle }`) allowing quick Save / Apply / Delete without interfering with Chill/Work modes! |

---

## 2. Custom Favicon Design (`Settings → Appearance → New Tab Favicon`)

- **Setting key:** `state.settings.faviconMode`: `'default' | 'custom' | 'browser'` (default: `'default'`).
- **Storage for custom icon image:** Separate `chrome.storage.local` key **`custom:favicon`** holding a validated data URL (`<= 512 KB`).
  - Why separate from `state`? Avoids rewriting up to 512 KB on every 60 ms debounced `save()` call!
  - Why not alter IndexedDB `bettertab` schema? Preserves `DB_VERSION = 1` with zero upgrade lock risk across open tabs!
- **Supported formats & strict security validation (`js/personalisation.js`):**
  - **Allowed MIME types:** `image/png`, `image/x-icon`, `image/vnd.microsoft.icon`, `image/jpeg`, `image/webp`, `image/svg+xml`.
  - **Size limit:** `512 KB` (`524,288` bytes).
  - **Active-content SVG protection:** Rejects any SVG containing `<script`, `foreignObject`, `<iframe`, `<object`, `<embed`, `javascript:`, `vbscript:`, `data:text/html`, or inline `on*=` event handler attributes! Also rejects external `http(s):` `href`/`xlink:href` inside SVGs to prevent tracking/remote fetches.
  - **Magic-byte/header validation** for raster images (`PNG`, `ICO`, `JPEG`, `WebP`) to prevent misnamed HTML/JS files.
- **Behavior of all 3 options:**
  1. **DevTab Default (`default`):** Sets `<link rel="icon" type="image/png" href="assets/favicon.png">`.
  2. **Custom Icon (`custom`):** Applies the validated data URL from `custom:favicon` via `<link rel="icon">`. Shows thumbnail preview, Replace button, and Reset button. If `custom:favicon` is missing/corrupt, falls back safely to `assets/favicon.png` and shows a non-alarming inline message.
  3. **Browser Default (`browser`):** **Removes** all `link[rel~="icon"]` tags from `newtab.html`'s `<head>` so Chrome chooses its own fallback favicon. UI copy explicitly states: *"Removes DevTab’s favicon so your browser chooses its own fallback appearance."* (Never promises a specific Chrome icon.)
- **Scope:** Applied dynamically on `newtab.html` only (never touches `engine.html` or manifest icons). Survives browser restart via `state.settings.faviconMode` + `custom:favicon`.

---

## 3. Files to Create / Modify

- **Create:**
  - `docs/PHASE5_IMPLEMENTATION_PLAN.md`
  - `js/personalisation.js` (pure favicon validator, SVG sanitizer, wallpaper file validator, safe personalisation reset helpers, customisation preset helpers)
  - `docs/PHASE5_QA_REPORT.md`
- **Modify:**
  - `js/app.js` (add `faviconMode: 'default'`, `wallBrightness: 100`, `applyFavicon()`, `renderFaviconControl()`, wallpaper file validation & brightness slider, safe category/personalisation reset buttons with confirmation, lightweight Look Presets custom control)
  - `devtab.css` (styles for favicon picker/preview, brightness rule, Look Presets list, reset feedback badge, responsive & Light/Dark contrast)
  - `docs/CHANGELOG.md`, `docs/EXISTING_FEATURES_AUDIT.md`
- **Untouched:** `manifest.json` (zero new permissions), `LICENSE`, `js/wallstore.js` (IDB `bettertab` v1 & Cache `bettertab-engine-v2` preserved), `js/updates.js`, `js/updater.js`, `js/widgets*.js`, `js/notes.js`, `js/productivity.js`, `js/team-widgets.js`, `js/projects-widget.js`.

---

## 4. Backup & Privacy Considerations
- `exportBackup()` continues using its strict allowlist (`state`, `notes`, `icon:*`).
- `custom:favicon` is local to this device unless we later add opt-in media backup (keeps backup JSON small and safe; documented clearly in UI). `state.settings.faviconMode` and `state.lookPresets` round-trip cleanly inside `state`.
- Existing BetterTab JSON backups without `faviconMode`, `wallBrightness`, or `lookPresets` load with safe defaults (`'default'`, `100`, `[]`).

---

## 5. Verification Plan
1. `node --check` on all `33` JS files.
2. CSS brace balance on `styles.css`, `engine.css`, `devtab.css`.
3. Manifest & icon integrity check.
4. Automated unit tests for `js/personalisation.js` (favicon mode switching, raster magic-byte validation, SVG XSS/script/event/external-href rejection, size limit, missing-file fallback, wallpaper file validation, safe reset preserving tasks/notes/projects/integrations, Look Presets CRUD/cap).
5. Dynamic DOM-mock test verifying `<link rel="icon">` add/update/remove across all 3 favicon modes.
6. Backup export/import compatibility test + Phases 1–4 regression tests.
7. Manual Chrome verification checklist in `docs/PHASE5_QA_REPORT.md`.

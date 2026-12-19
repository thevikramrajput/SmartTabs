# DevTab — Phase 5 QA Report: Personalisation & Customisation

**Date:** 2026-12-19
**Automated Status:** `PASS` (`33/33` JS syntax OK, `3/3` CSS balanced, `9/9` Phase 5 + Phases 1–4 regression tests PASS)
**Browser Verification:** Pending manual Chrome verification (remote debugging unavailable in this environment)

---

## 1. Summary of Implementation
- Added **`js/personalisation.js`** (pure, unit-testable validation, favicon applier, safe resets, Look Presets).
- Implemented **`Settings → Appearance → New Tab Favicon`**:
  - **DevTab Default** (`assets/favicon.png`) — default for existing and new installs.
  - **Custom Icon** — validates PNG/ICO/SVG/JPG/WebP (`<= 512 KB`, raster magic bytes, strict SVG sanitization), stores separately under `chrome.storage.local` key `custom:favicon`, renders thumbnail preview + Upload/Replace/Reset controls, falls back safely to DevTab Default if missing/corrupt, syncs across open tabs.
  - **Browser Default** — removes all `link[rel~="icon"]` elements from `newtab.html`'s `<head>` so Chrome determines its own fallback icon (explicitly documented as browser-controlled; never promises a specific icon).
- Added **Look Presets** (up to 6 reusable snapshots of theme, accent, favicon mode, wallpaper blur/brightness, bar style/size — separate from Chill/Work modes).
- Added **Wallpaper brightness** slider (`50–130%`) and explicit **wallpaper file validation** (`JPG`/`PNG`/`WebP`, `<= 25 MB`).
- Added **`Show widgets`** toggle in `Settings → Widgets`.
- Added **safe, non-destructive reset controls** (with confirmation modals): Reset Appearance, Reset Wallpaper Effects, Reset Search Preferences, and Reset Personalisation — **none** delete tasks, notes, projects, apps, wallpapers, or integrations.

---

## 2. Files Created & Modified
- **Created:**
  - `docs/PHASE5_IMPLEMENTATION_PLAN.md`
  - `docs/PHASE5_QA_REPORT.md`
  - `js/personalisation.js`
- **Modified:**
  - `js/app.js` (`DEFAULT_SETTINGS`: `faviconMode: 'default'`, `wallBrightness: 100`; `applyFavicon()`, `renderFaviconControl()`, `renderLookPresets()`, wallpaper validation, brightness slider, safe resets, `Show widgets` toggle, cross-tab `custom:favicon` sync)
  - `devtab.css` (`.wall` brightness filter composition, `.fav-*` controls, `.lp-*` preset list)
  - `docs/CHANGELOG.md`
  - `docs/EXISTING_FEATURES_AUDIT.md`

---

## 3. Security & Compatibility
- **SVG active-content blocking:** Rejects `<script>`, `<foreignObject>`, `<iframe>`/`<object>`/`<embed>`/`<applet>`/`<link>`/`<meta>`, inline `on*=` attributes, `javascript:`/`vbscript:`/`data:text/html`, external `http(s):` `href`/`xlink:href`, and CSS `@import`.
- **Raster magic-byte verification:** Rejects misnamed non-image files (e.g., HTML saved as `.png`).
- **Storage compatibility:** `state`, `notes`, `icon:*`, IndexedDB `bettertab` v1, and Cache Storage `bettertab-engine-v2` are untouched. `custom:favicon` lives in its own key (no 60 ms `state` rewrite bloat) and is excluded from `exportBackup()`'s strict allowlist.
- **No new permissions or dependencies:** `manifest.json` unchanged (`DevTab 1.0.1`, MV3, `6` perms).

---

## 4. Automated Test Results

| Check | Result |
|---|---|
| `node --check` on all `33` `js/*.js` files | **PASS** — `errors: 0` |
| CSS brace balance | **PASS** — `styles.css: 1568/1568`, `engine.css: 91/91`, `devtab.css: 288/288` |
| Manifest & icons validation | **PASS** — `DevTab 1.0.1 mv3`, `6` perms, `4/4` valid RGBA PNGs |
| Favicon mode normalization & safe data URL check | **PASS** |
| Favicon raster magic bytes, empty/oversized/bad extension rejection | **PASS** |
| SVG XSS/script/event/foreignObject/external-href/CSS `@import` rejection | **PASS** |
| `applyFaviconToHead()` across Default / Custom / missing-custom fallback / Browser Default | **PASS** |
| `validateWallpaperFile()` MIME/size/empty checks | **PASS** |
| `resetSettingsKeys()` preserves unrelated settings & data | **PASS** |
| Look Presets create/apply/blank rejection | **PASS** |
| Backup privacy (`custom:favicon`, `ghcache:*`, `wx:coords`, auth excluded) & Phase 5 round-trip | **PASS** |
| Phases 1–4 regressions (`theme`, `updates`/`updater`, `widget-layout`, `productivity`, `dev-helpers`) | **PASS** |
| **Suite total** | **`9 passed, 0 failed`** |

---

## 5. Known Limitations
- **Live Chrome visual verification not executed** (remote debugging unavailable in this environment).
- **Custom favicon is device-local:** `custom:favicon` is intentionally excluded from JSON backups to keep exports small and privacy-safe; `faviconMode` is included in `state` and falls back to DevTab Default cleanly if imported on another machine without a local custom icon.
- **SVG favicon rendering varies by browser:** Chromium supports SVG data-URL favicons, though PNG/ICO remain most universally sharp at `16×16`.
- **Browser Default appearance:** Removing DevTab's `<link rel="icon">` delegates fallback display entirely to Chrome.

---

## 6. Manual Chrome Verification Checklist
1. Reload unpacked extension at `chrome://extensions` and open New Tab (verify zero console/SW errors).
2. **`Settings → Appearance → New Tab Favicon`:**
   - Confirm **DevTab Default** shows the official DevTab tab icon.
   - Switch to **Custom Icon**, upload a valid PNG/ICO/SVG (<= 512 KB), confirm preview and browser tab icon update live and persist across reload & Chrome restart.
   - Try uploading an invalid file (e.g., `.txt` or SVG containing `<script>`) and confirm a clear error appears without breaking the active icon.
   - Click **Reset** and confirm it returns to DevTab Default.
   - Switch to **Browser Default** and confirm DevTab's custom icon is removed from `<head>` (inspect Elements → `<head>`).
3. **Look Presets:** Save a preset (e.g. Light + Sky + 90% brightness), change theme/accent, click the preset to restore it, delete the preset, confirm Chill/Work modes remain unaffected.
4. **Wallpaper:** Enable Advanced → adjust **Wallpaper blur** & **Wallpaper brightness**; try uploading a valid photo and verify invalid files show a clear error; confirm 3D Wallpaper Engine still opens.
5. **Safe Resets:** Click **Reset appearance** and **Reset personalisation**; verify tasks, notes, projects, apps, and integrations remain completely intact.
6. **Cross-tab sync & Backup:** Open two New Tab pages, switch favicon mode in Tab 1, confirm Tab 2 updates; export backup and verify `faviconMode`/`wallBrightness`/`lookPresets` are present while `custom:favicon` is excluded.

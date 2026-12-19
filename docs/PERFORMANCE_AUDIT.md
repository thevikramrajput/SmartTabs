# DevTab — Performance Audit Report (Phase 7)

**Date:** 2026-12-19 | **Methodology:** Static code audit, timer/observer inventory, asset-size measurement. *(Runtime Chrome DevTools profiling / Lighthouse measurements were NOT executed in this environment because remote debugging is unavailable.)*

---

## 1. Size & Asset Breakdown (Source Tree)

| Component | Files | Size | Notes |
|---|---:|---:|---|
| `vendor/ort/` (ONNX Runtime Web WASM) | 4 | 14.93 MB | Required for 3D Wallpaper Engine (`ort-wasm-simd-threaded.wasm` = 14.85 MB) |
| `assets/` (wallpapers, icons, fonts) | 30 | 4.52 MB | Includes 7 unused static `.woff2` files (~122 KB) excluded from release ZIP |
| `js/` (37 ES modules) | 37 | 672 KB | Zero build step, zero npm deps |
| CSS (`styles.css`, `devtab.css`, `engine.css`) | 3 | 237 KB | Clean layered design tokens |
| HTML (`newtab.html`, `engine.html`) | 2 | 18 KB | Minimal markup |
| `docs/` + `README.md` + `LICENSE` | 12 | 134 KB | `docs/` excluded from release ZIP |
| **Total source** | — | **19.56 MB** | Release ZIP is smaller after excluding `docs/` & unused fonts |

## 2. Runtime Timer & Observer Audit
- **Pomodoro (`widgets-more.js`):** Phase 3 eliminated the `250ms` idle repaint loop → replaced with second-aligned `setTimeout` active **only while running** (`0` ticks when paused!).
- **AI Assistant (`ai-assistant.js`):** **Lazy-loaded** via dynamic `import('./ai-assistant.js')` only when enabled/opened → **zero startup cost** when `aiEnabled: false` (default).
- **Widget Drag & Drop (`widgets.js`):** Phase 2 QA fixed redundant `grid()` calls on every `pointermove` and O(n) `list.find()` in `applyDisplacement()`; auto-scroll `requestAnimationFrame` runs **only while dragging near a scrollable edge**.
- **Observers:** `ResizeObserver` instances in To-do, Pomodoro, Notes widget, Calendar, and GitHub all call `ro.disconnect()` when `!body.isConnected`.
- **Remaining intervals (all bounded/guarded):**
  - Header weather refresh (`app.js`): every `WX_TTL` (15m).
  - GitLab/Jira (`team-widgets.js`): every `5–30m` (stops when `!body.isConnected`).
  - World clock (`widgets.js`): every `1s` (with seconds) or `10s` (stops when `!body.isConnected`).
  - Pinterest (`widgets.js`): feed refresh + slideshow tick (stops when `!body.isConnected`).
  - Content scripts (`watch-*.js`): run only on Prime Video, Netflix, and JioHotstar matching pages.

## 3. Initial Load Hygiene
- Single `<script type="module" src="js/app.js">` entry; `styles.css` + `devtab.css` load locally with zero external render-blocking CSS/fonts.
- Built-in clock and widget layer hold until positioned (`clock-hold` / `w-hold`) to avoid layout jump (with 1500 ms safety fallback).
- External APIs (weather, ICS, GitHub, GitLab, Jira) are cached and never block initial render.

## 4. Limitations
- Live FPS, LCP, memory heap snapshot, and idle CPU% measurements require manual inspection inside Chrome DevTools (`Performance` / `Memory` panels).

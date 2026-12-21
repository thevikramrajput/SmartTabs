# DevTab 2.0 — Phase 2 QA Report: Resizable Widgets & Advanced Layout Management

**Date:** 2026-12-21 | **Branch:** `devtab-2.0`
**Automated Status:** `PASS` (`38/38` JS syntax OK, `3/3` CSS balanced, `10/10` unit/guard tests + `9/9` sequence/corruption assertions + `9/9` regression modules PASS)
**Live Chrome Verification:** **Not executed** (Chrome remote debugging unavailable in this environment)

---

## 1. Automated Test Results

| Check | Result |
|---|---|
| `node --check` on all `38` `js/*.js` files | **PASS** — `errors: 0` |
| CSS brace balance | **PASS** — `styles.css: 1568/1568`, `engine.css: 91/91`, `devtab.css: 373/373` |
| `manifest.json` integrity | **PASS** — `version: "1.0.1"`, `6` permissions, strict CSP unchanged |
| `git diff --check` | **PASS** — zero whitespace/conflict errors |
| All 15 widget types resize constraints | **PASS** — valid `min/max`, `github`/`gitlab`/`jira`/`projects` `minW >= 3`, `pomodoro` `maxW <= 4`, compact `folder` `resizable: false` |
| `sanitizeDim()` validation | **PASS** — rejects `NaN`, `Infinity`, `-3`, `0`, `'4'`, `null`; clamps valid integers |
| `cellsOf()` & `hasCustomSize()` legacy/corruption handling | **PASS** — preserves `size` presets; safely ignores corrupted `cw`/`rh` |
| `effectiveCells()` non-destructive viewport clamping | **PASS** — clamps display on `4×4` grid while keeping saved `6×5` intact for desktop |
| `snapResizeDims()` across `320px–1920px` | **PASS** — snaps cleanly via `pitch`/`pitchY`/`gap`/`gapY` across all 9 target widths |
| `planResize()` collision & boundary validation | **PASS** — blocks neighbor overlap, right/bottom grid overflow, compact folders; clamps to min/max; maps `nearestPreset()` |
| `stepResize()` keyboard steps | **PASS** — `±1` / `Shift ±2` arrows, stops at neighbors and min/max |
| `planMove()` drag-and-drop with custom `cw`/`rh` | **PASS** — displacements respect custom spans with zero overlap |
| Chill/Work independence & backup JSON round-trip | **PASS** — resizing Chill leaves Work untouched; JSON round-trips `cw`/`rh` |
| `widgets.js` source safety guards | **PASS** — `activeInteraction`, `.w-resize-handle` exclusion in `enableDrag`, `lostpointercapture`, `pointercancel`, `visibilitychange`, `requestAnimationFrame(paintFrame)`, `resetWidgetSize`, preset clearing (`delete w.cw; delete w.rh;`) |
| Full drag/resize sequence & extreme clamping simulation | **PASS** — `9/9` assertions (Move A → Resize A → Move B → Resize B → Blocked → Move B → Resize A → Reset A → Corrupted/Oversized values) |
| Phase 1 & DevTab 1.0 module regressions | **PASS** — `9/9` (`keep-watching-layout`, `theme`, `updates`, `productivity`, `dev-helpers`, `personalisation`, `ai-service`, `ai-router`, `ai-context`) |

---

## 2. Known Limitations & Unverified Behaviour
- **Live Chrome rendering not executed:** Real pointer capture behavior, visual readout pill placement, internal widget CSS reflow at intermediate odd cell spans (e.g., `3×3` or `5×3`), and animation feel require manual Chrome verification.
- **No bottom-left resize handle:** Only the bottom-right corner handle is implemented in Phase 2 (as planned, to avoid complicating anchor math or conflicting with left-edge content).
- **Compact App Folders (`data.compact === true`):** Intentionally non-resizable (`2×2` fixed); tooltip explains why.
- **Internal CSS rules for legacy preset classes:** Custom spans map to the nearest preset class (`2x2`, `2x4`, `4x2`, `4x4`) via `nearestPreset()`. Highly unusual ratios (e.g. `6×2` Calendar or `3×5` Notes) should be checked visually in Chrome for subtle padding or font-size tweaks.

---

## 3. Manual Chrome Verification Checklist
1. Open `chrome://extensions` and click **Reload (↻)** on DevTab (loaded from `C:\Users\vikra\Downloads\Projects\BetterTab\BetterTab` on branch `devtab-2.0`).
2. **All major widget categories:** Add and resize at least one widget from each group:
   - Productivity: **To-do**, **Notes**, **Pomodoro**, **Calendar**, **Agenda**, **Quick Capture / Sticky note**
   - Developer tools: **GitHub**, **GitLab**, **Jira**, **Projects**
   - General: **Weather**, **World clock**, **App folder** (both normal and compact), **Pinterest**, **Gmail accounts**
   - Confirm content remains visible, scrollable, clickable, and To-do's `+` button does not overlap the bottom-right resize corner.
3. **Drag vs Resize isolation sequence:** Move A → Resize A → Move B → Resize B → click interactive controls inside A → scroll inside A → resize browser window → repeat. Confirm drag never triggers resize and resize never triggers drag.
4. **Grid boundaries & collisions:** Try dragging a corner handle past the right/bottom edges and into a neighboring widget; verify red blocked highlight, live size readout pill, and clean revert on release.
5. **Cancellation:** Press `Escape` mid-resize, or switch tabs / blur the window mid-resize; confirm widget reverts to previous size with no stuck cursor or text-selection lock.
6. **Presets & Reset size:** Right-click a custom-resized widget → **Appearance** → verify **Custom size** readout + **Reset size** button, and verify selecting a preset (`2×2`, `4×2`, etc.) clears custom dimensions.
7. **Keyboard accessibility:** Press `Tab` to focus a widget's corner resize handle, test Arrow keys (`±1`), `Shift + Arrow` (`±2`), and `Escape` revert.
8. **Chill / Work mode isolation & persistence:** Resize widgets differently in **Chill** vs **Work**, switch modes back and forth, refresh the page, and fully restart Chrome.
9. **Responsive widths:** Resize window through `1920px`, `1600px`, `1366px`, `1280px`, `1024px`, `768px`, `480px`, `375px`, and `320px`; confirm no horizontal overflow and desktop sizes restore when widening back.
10. **Themes & Reduced Motion:** Check Dark, Light, and System themes (and accent color) on hover/focus/active resize states.
11. **Backup & Restore:** Export a backup JSON with resized widgets, verify `cw`/`rh` are present and secrets remain excluded, then re-import.

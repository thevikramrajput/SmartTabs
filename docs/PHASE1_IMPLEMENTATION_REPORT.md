# DevTab 2.0 — Phase 1 Implementation Report: Adaptive Keep Watching Layout

**Branch:** `devtab-2.0` (branched from `main` at `9c8de2b`)
**Release candidate untouched:** `main` (`9c8de2b`) and `dist/DevTab-1.0.1-rc1.zip` (`8,462,439` bytes) preserved intact.
**Scope:** Adaptive Keep Watching Layout only. Zero new permissions, zero new dependencies, zero `manifest.json` changes, zero unrelated widget or storage changes.

---

## 1. Files Changed & Created
- **Created:** [js/keep-watching-layout.js](../js/keep-watching-layout.js) — Pure, DOM-free layout calculator (`computeKeepWatchingLayout(containerWidth, itemCount)`).
- **Modified:** [js/app.js](../js/app.js) — Added `applyKeepWatchingLayout()`, updated `updateContinueEdges()` to apply responsive CSS variables and only activate edge-fade masks/arrows when genuinely scrollable, observed `continueEl` via `ResizeObserver` (`requestAnimationFrame`), and called `applyKeepWatchingLayout()` in `renderContinue()`.
- **Modified:** [devtab.css](../devtab.css) — Replaced fixed `330px` left-aligned card sizing with CSS-variable-driven centering (`single` / `fit` modes) and left-aligned horizontal scroll (`scroll` mode), proportional `16:10` thumbnails, group-aligned `"Keep watching"` kicker, compact `< 480px` rules, and `prefers-reduced-motion` support.
- **Created:** `docs/PHASE1_IMPLEMENTATION_REPORT.md`, `docs/PHASE1_QA_REPORT.md`.

## 2. Implementation Decisions
1. **Pure calculation module:** Extracting `computeKeepWatchingLayout()` enables deterministic testing of `0, 1, 2, 3, 4, 6` items across `320px–1920px` in Node without browser globals.
2. **Three explicit layout modes:**
   - `single` (1 item): centered card up to `400px` (`340px` on narrower containers), bounded strictly to `containerWidth`.
   - `fit` (2+ items when `availPerCard >= minFit`): centered row (`justify-content: center`), dynamic card width up to `370px` (2 cards) / `340px` (3 cards) / `320px` (4+ cards), zero overflow arrows or fade masks.
   - `scroll` (overflow): left-aligned snap scrolling (`justify-content: flex-start`) so left cards are never clipped, with edge fade masks and arrows only when `scrollWidth - clientWidth > 4`.
3. **Aligned kicker label:** `.continue-label` matches `--kw-group-w` and centers via `margin: 0 auto 8px`, keeping the `"Keep watching"` label visually aligned with the card group across all item counts.
4. **Zero CLS / clean boundaries:** `ResizeObserver` runs on `continueEl` inside `requestAnimationFrame`; `watch-core.js`, `watch-prime.js`, `watch-netflix.js`, `watch-hotstar.js`, `dockTopWithoutWatch()`, and `roomForWatch()` remain intact.

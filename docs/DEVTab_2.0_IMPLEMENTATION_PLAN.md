# DevTab 2.0 — Implementation Plan

> **Branch rule:** Do **not** modify `main` (`1.0.1-rc1`). Create branch `devtab-2.0` once this plan is approved.
> **Permission approval gate:** No new permissions (`sidePanel`, `activeTab`, `scripting`, optional `tabs`) will be added to `manifest.json` until explicitly approved before Phase 6.

---

## Phase Sequence & Approval Gates

Each phase is independently testable and stops for approval before the next begins.

### Phase 1 — Adaptive Keep Watching Layout *(No new permissions)* — **COMPLETED (`cbc28bb`)**
- **Dependencies:** None.
- **Affected files:** `js/keep-watching-layout.js`, `devtab.css`, `js/app.js`, `docs/PHASE1_IMPLEMENTATION_REPORT.md`, `docs/PHASE1_QA_REPORT.md`.
- **Changes:**
  - Center cards dynamically when they fit; enable smooth overflow scrolling with edge-fade masks when wider than viewport.
  - Dynamic card width/height calculation (`computeKeepWatchingLayout` + `ResizeObserver` on `#continue`) handling 1, 2, 3, and 4+ cards without CLS or overlap.
  - Preserve Netflix, Prime Video, and JioHotstar cards, dismissal, Night mode dim, and widget bounds calculation.
- **Risks:** Widget-area bottom boundary (`getBounds()`) could shift slightly on resize → guard with `ResizeObserver` & regression checks.
- **Acceptance criteria:** Automated checks green (`9/9`); manual Chrome verification documented in `docs/PHASE1_QA_REPORT.md`.

### Phase 2 — Resizable Widgets & Advanced Layout Management *(No new permissions)* — **COMPLETED**
- **Dependencies:** None (reuses `js/widget-layout.js`).
- **Affected files:** `js/widget-layout.js`, `js/widgets.js`, `devtab.css`, `docs/PHASE2_IMPLEMENTATION_REPORT.md`, `docs/PHASE2_QA_REPORT.md`.
- **Changes:**
  - Added optional `cw`/`rh` cell span properties (backward-compatible with `w.size`, sanitized on read) and per-widget-type `WIDGET_RESIZE_CONSTRAINTS` across all 15 widget types.
  - Added distinct bottom-right `.w-resize-handle` (separate from `.w-drag-handle`), live rAF grid-snap preview, blocked-collision feedback, non-destructive `effectiveCells()` viewport clamping, persistence per mode (`Chill` / `Work`), keyboard Arrow/`Shift+Arrow`/`Escape` resize, and **Appearance → Custom size / Reset size**.
  - Kept existing hold-and-drag, context menu **Size** presets, compact App Folder lock, folder app-count guard, and internal widget controls working.
- **Risks:** Widget internals (e.g., Pomodoro ring, Calendar month header, Notes trim) at unusual odd spans → manual Chrome inspection checklist in `docs/PHASE2_QA_REPORT.md`.
- **Acceptance criteria:** Automated checks green (`38/38` JS syntax, `3/3` CSS, `10/10` unit/guard tests, `9/9` sequence/corruption assertions, `9/9` regressions); manual Chrome verification pending.

### Phase 3 — YouTube Keep Watching *(No new permissions — uses existing `<all_urls>`? No, needs `content_scripts` match `*://www.youtube.com/*` in `manifest.json`)*
- **Dependencies:** Phase 1 (adaptive card layout supports multi-item YouTube list cleanly).
- **Affected files:** **New** `js/watch-youtube.js`, `manifest.json` (add YouTube content script entry — ask approval!), `js/app.js` (remove `store.remove('watch:youtube')`, add YouTube to `WATCH_SERVICES`, handle `watch:youtube-list` multi-card rendering + remove/clear history, add `watchYouTube` toggle in `Settings → Keep watching`), `devtab.css`.
- **Risks:** YouTube SPA navigation (`yt-navigate-finish`) & ad video elements (`ad-showing` class) → ignore ads & videos < 60s, debounce saves, guard `chrome.runtime?.id`.
- **Acceptance criteria:** Tracks real watched videos locally (never claims full Google account watch history); shows thumbnail/title/channel/%/resume `&t=`; supports single-item delete & Clear history; handles private/unavailable thumbnails; Netflix/Prime/Hotstar unaffected.

### Phase 4 — Advanced Spotify Widget *(SUPERSEDED — see [PHASE4_SPOTIFY_IMPLEMENTATION_PLAN.md](./PHASE4_SPOTIFY_IMPLEMENTATION_PLAN.md))*
> **SUPERSEDED:** Per-user Client ID, direct extension PKCE, and `docs/SPOTIFY_SETUP.md` have been replaced by the hosted Vercel + Supabase architecture (Phases 4.1–4.6).
- **Dependencies:** None (benefits from Phase 2 resizing for `4x4` playlist browser).
- **Affected files:** **New** `js/spotify-api.js`, **New** `js/spotify-widget.js`, `js/widgets.js` (register `spotify`, 16th type), `devtab.css`, `docs/SPOTIFY_SETUP.md`.
- **Changes:**
  - PKCE OAuth (`chrome.identity.launchWebAuthFlow`, zero client secret), token refresh, `spotify:auth` storage (excluded from backups).
  - Playback controls (play/pause, prev/next, seek, volume), artwork/title/artist/album, active device display, recently played tracks, playlist browser + playback trigger.
  - Graceful honest fallback for Free accounts, no active device, `403`/`429`, or Personal Tier 5-user limits (never simulates playback; no remote Web Playback SDK script so CSP stays strict).
- **Risks:** Spotify 2025–2026 Personal Tier restrictions (Premium required for app owner; max 5 users). Clearly documented in `docs/SPOTIFY_SETUP.md`.
- **Acceptance criteria:** PKCE flow & refresh verified via mocked tests + documented manual test; real HTTP errors/empty device handled cleanly; zero secrets in repo.

### Phase 5 — Smart AI Search Submission *(No new permissions)*
- **Dependencies:** None.
- **Affected files:** `js/ai-router.js`, `js/search.js`, `js/app.js` (`Settings → Search → Auto-submit AI searches`).
- **Changes:**
  - Capability table per destination (`autoUrl`, `prefillOnly`, `clipboardFallback`, `devtabPanel`).
  - One-shot submission guard (never sends a query twice).
  - Clear inline hint telling users when a destination supports native auto-submit vs prefill fallback (no brittle primary DOM selectors).
  - Toggleable setting (`searchAutoSubmit: true` default) + full preservation of normal web/app search.
- **Risks:** Third-party AI web apps change URL params without notice → capability table stays declarative and falls back gracefully.
- **Acceptance criteria:** Pressing Enter never double-submits; disabling toggle reverts to prefill/standard behavior; ordinary searches untouched.

### Phase 6 — Persistent Agentic AI Assistant *(Requires approval for `"sidePanel"` + `"activeTab"` + `"scripting"` — and optionally `"tabs"`)*
- **Dependencies:** Phase 5 (shared AI routing); reuses existing `js/ai-service.js`, `js/ai-context.js`, `js/ai-router.js`.
- **Affected files:**
  - `manifest.json` (`minimum_chrome_version: "114"`, `"sidePanel"`, `"activeTab"`, `"scripting"`, `"side_panel": { "default_path": "sidepanel.html" }`)
  - **New** `sidepanel.html`, `js/sidepanel.js`, `js/ai-conversations.js`, `js/ai-tools.js`, `js/page-context.js`, `sidepanel.css` (reusing `devtab.css` tokens)
  - `js/background.js` (strictly validated message router for Side Panel open, tab context requests, sender verification)
  - `js/app.js` (optional "Open in Side Panel" trigger, shared conversation store & task/note tool bridge)
- **Changes:**
  - Persistent Side Panel across browsing sessions with open/close/minimize guidance.
  - Multi-conversation persistent history (`ai:conversations`, backup-excluded) with tab-scoped/global threads, create/rename/delete/search/export/retention config.
  - Strict opt-in webpage context extraction (skips password/payment/sensitive fields, respects incognito, visible sharing indicator, Clear context button).
  - Tool-based agent architecture with explicit confirmation cards for write/external actions and clear epistemic labels (`From webpage`, `External`, `Inference`, `Unavailable`).
  - Full prompt-injection hardening (webpage text delimited as untrusted data; zero JS execution; API keys never leave extension origin).
- **Acceptance criteria:** Works persistently across webpages; tab context isolated per tab; zero API keys in content scripts; confirmed write actions only; Phases 1–7 regression tests remain green.

---

## Summary of Proposed New Permissions (Approval Required Before Phase 3 / Phase 6)

| Phase | Addition | Purpose | Approval Needed? |
|---|---|---|---|
| Phase 3 | Content script match `*://www.youtube.com/*` | Track watched YouTube videos locally for Keep Watching | Yes (manifest change) |
| Phase 6 | `"sidePanel"` (`minimum_chrome_version: "114"`) | Persistent AI Assistant panel across browsing | Yes |
| Phase 6 | `"activeTab"` + `"scripting"` | Explicit user-triggered webpage context extraction (minimal!) | Yes |
| Phase 6 *(optional)* | `"tabs"` | Automatic tab title/URL refresh on tab switch without click | Optional — ask user |

**No new npm dependencies, no external DevTab backend, and no weakening of CSP are required for Phases 1–5.** (Multi-user production AI proxy remains optional and documented.)

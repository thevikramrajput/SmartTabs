# DevTab 2.0 — QA & Verification Plan

> **Status:** Planning Only. Executed incrementally as each phase is approved and implemented.
> **Honesty rule:** Always distinguish **Automated (Node/unit/mocked)** tests from **Manual Google Chrome** verification. Never claim browser tests passed unless actually executed.

---

## 1. Per-Phase Test Matrix

### Phase 1 — Adaptive Keep Watching Layout
- **Automated:** Pure layout helper unit tests (1, 2, 3, 4+ items across `320px`, `480px`, `720px`, `1024px`, `1366px`, `1920px`), CSS brace balance, `node --check`.
- **Manual Chrome:** Visual centering with 1 card and 2 cards, horizontal overflow arrows/fade masks with 4+ cards, browser window resizing, Night mode opacity, Netflix/Prime/Hotstar regression, widget grid bottom clearance.

### Phase 2 — Resizable Widgets
- **Automated:** Unit tests for `cw`/`rh` clamping (`[2..6] × [2..4]`), legacy `w.size` compatibility, collision avoidance (`widget-layout.js`), boundary clamping, Chill/Work isolation, backup export/import round-trip.
- **Manual Chrome:** Bottom-right corner resize with mouse/touch, keyboard Arrow-key resize on focused handle, coexistence with hold-and-drag, internal widget reflow (To-do, Pomodoro ring, Calendar, Notes, GitHub, Projects), persistence across reload & Chrome restart.

### Phase 3 — YouTube Keep Watching
- **Automated:** Unit tests for URL parsing/video ID extraction, thumbnail `safeHttpUrl()` validation, deduplication, cap (`<= 10`), progress filtering (`1%–95%`), individual delete, clear history, ad exclusion logic, backup privacy exclusion (`watch:youtube`, `watch:youtube-list`).
- **Manual Chrome:** Watch a real YouTube video >60s, confirm card appears with thumbnail/channel/%/resume `&t=`, switch videos via SPA navigation, delete one item, clear history, verify incognito/disabled toggle records nothing, verify Prime/Netflix/Hotstar unaffected.

### Phase 4 — Advanced Spotify Widget
> **SUPERSEDED:** Direct PKCE / Client ID test expectations below are superseded by [PHASE4_SPOTIFY_IMPLEMENTATION_PLAN.md](./PHASE4_SPOTIFY_IMPLEMENTATION_PLAN.md) (Phases 4.1–4.6).
- **Automated (MOCKED HTTP):** PKCE code verifier/challenge (`S256`) + `state` verification, token refresh, play/pause/prev/next/seek/volume request formatting, recently played & playlist parsing, `401`/`403` (Free account)/`404` (no active device)/`429` rate-limit fallbacks, `safeHttpUrl()` on artwork/links, backup exclusion of `spotify:auth`.
- **Manual Chrome (requires user Spotify Client ID + Premium):** Real PKCE sign-in, active device playback control, playlist selection, disconnecting clears `spotify:auth`, Free account or no active device shows honest fallback.

### Phase 5 — Smart AI Search Submission
- **Automated:** Router tests for ChatGPT, Claude, Gemini, Perplexity, `/ai`, ordinary searches, `searchAutoSubmit: false` toggle, one-shot double-submit prevention.
- **Manual Chrome:** Press Enter with each AI destination, verify single navigation/submission, verify Gemini clipboard fallback notice, verify ordinary Google/GitHub search & app launching unchanged.

### Phase 6 — Persistent Agentic AI Assistant
- **Automated (MOCKED provider + DOM-mock):** Multi-conversation CRUD/rename/delete/search/export/retention cap, tab-isolated context map (`onRemoved`/origin change clear), sensitive field exclusion (`password`, `cc-*`, hidden), prompt-injection delimiter wrapping, sender validation in `background.js`, tool-call confirmation gating (`create_todo_task`, `create_note` require approval), epistemic tags, backup exclusion of `ai:conversations`.
- **Manual Chrome (Chrome 114+):** Open Side Panel, navigate across 3 websites verifying context updates & tab isolation, clear context, test prompt injection on a local test HTML page, create/rename/search/export/delete conversations, verify API keys never appear in content-script dev console, verify incognito behavior.

---

## 2. Continuous Regression Gate (Every Phase)
1. `node --check` on all `js/*.js` files (`0` errors).
2. CSS brace balance across `styles.css`, `engine.css`, `devtab.css` (and `sidepanel.css` once added).
3. `manifest.json` MV3 & icon validation (confirm only approved permissions exist).
4. Static secret scan (`sk-`, `AIza`, `ghp_`, `glpat-`, Spotify secrets) & `eval`/`outerHTML` scan (`0` hits).
5. Full **DevTab 1.0 (Phases 1–7)** automated regression suite (`theme`, `updates`/`updater`, `widget-layout`, `productivity`, `dev-helpers`, `personalisation`, `ai-service`/`ai-router`/`ai-context`, `exportBackup`/`checkBackup`).
